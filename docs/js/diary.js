import { getImageUrl, searchTmdb } from './api.js';
import {
  calendarIcon,
  editIcon,
  escapeHtml,
  filmPlaceholderSvg,
  renderStarBar,
  repeatIcon,
  starIcon,
  trashIcon,
} from './icons.js';
import {
  computeDiaryStats,
  deleteDiaryEntry,
  filterAndSortEntries,
  findEntryByTmdbId,
  getTodayIsoDate,
  importDiaryEntriesFromJson,
  loadDiaryEntries,
  serializeDiaryEntriesToCsv,
  upsertDiaryEntry,
} from './storage.js';
import {
  closeDialogCleanly,
  formatDateReadable,
  formatYear,
  openDialogCleanly,
  showToast,
} from './utils.js';

const MIN_AUTOCOMPLETE_CHARS = 3;
const AUTOCOMPLETE_DEBOUNCE_MS = 280;

const diaryState = {
  query: '',
  ratingFilter: 'all',
  sortBy: 'date_desc',
  pendingDeleteId: null,
  lookupAbortController: null,
  lookupDebounceTimer: null,
  activeLookupIndex: -1,
};

const dom = {
  diaryCountPill: document.getElementById('diary-count-pill'),
  diaryAddBtn: document.getElementById('diary-add-btn'),
  diaryExportBtn: document.getElementById('diary-export-btn'),
  diaryExportMenu: document.getElementById('diary-export-menu'),
  diaryImportInput: document.getElementById('diary-import-input'),
  statTotal: document.getElementById('stat-total'),
  statAvgRating: document.getElementById('stat-avg-rating'),
  statMonth: document.getElementById('stat-month'),
  statRewatches: document.getElementById('stat-rewatches'),
  diaryFilterInput: document.getElementById('diary-filter-input'),
  diaryRatingFilter: document.getElementById('diary-rating-filter'),
  diarySortSelect: document.getElementById('diary-sort-select'),
  diaryList: document.getElementById('diary-list'),

  diaryDialog: document.getElementById('diary-dialog'),
  diaryDialogTitle: document.getElementById('diary-dialog-title'),
  diaryForm: document.getElementById('diary-form'),
  diaryEntryId: document.getElementById('diary-entry-id'),
  diaryTmdbId: document.getElementById('diary-tmdb-id'),
  diaryPosterPath: document.getElementById('diary-poster-path'),
  diaryReleaseYear: document.getElementById('diary-release-year'),
  diaryLookupGroup: document.getElementById('diary-movie-lookup-group'),
  diaryTitleInput: document.getElementById('diary-title-input'),
  diaryLookupResults: document.getElementById('diary-lookup-results'),
  diaryDateInput: document.getElementById('diary-date-input'),
  diaryRatingInput: document.getElementById('diary-rating-input'),
  diaryStarPicker: document.getElementById('diary-star-picker'),
  diaryRatingOutput: document.getElementById('diary-rating-output'),
  diaryTagsInput: document.getElementById('diary-tags-input'),
  diaryRewatchInput: document.getElementById('diary-rewatch-input'),
  diaryNotesInput: document.getElementById('diary-notes-input'),
  diaryNotesCount: document.getElementById('diary-notes-count'),
};

export function updateDiaryCountPill() {
  const entries = loadDiaryEntries();
  dom.diaryCountPill.textContent = String(entries.length);
}

export function renderDiaryView() {
  const allEntries = loadDiaryEntries();
  updateDiaryCountPill();

  const stats = computeDiaryStats(allEntries);
  dom.statTotal.textContent = String(stats.total);
  dom.statAvgRating.textContent = stats.avgRating ? `${stats.avgRating} / 5` : '--';
  dom.statMonth.textContent = String(stats.watchedThisMonth);
  dom.statRewatches.textContent = String(stats.rewatches);

  if (allEntries.length === 0) {
    dom.diaryList.innerHTML = `
      <div class="empty-state">
        <h3>Your film diary is empty</h3>
        <p>Log movies you have watched along with dates, ratings, tags, and thoughts.</p>
        <div class="empty-suggestions">
          <button type="button" class="btn btn-primary" id="empty-log-btn">Log Your First Film</button>
        </div>
      </div>
    `;
    return;
  }

  const visibleEntries = filterAndSortEntries(allEntries, {
    query: diaryState.query,
    ratingFilter: diaryState.ratingFilter,
    sortBy: diaryState.sortBy,
  });

  if (visibleEntries.length === 0) {
    dom.diaryList.innerHTML = `
      <div class="empty-state">
        <h3>No matching diary logs</h3>
        <p>Clear or adjust your search and rating filters to see your entries.</p>
      </div>
    `;
    return;
  }

  const fragment = document.createDocumentFragment();
  visibleEntries.forEach((entry) => {
    const posterUrl = getImageUrl(entry.posterPath, 'w185');
    const item = document.createElement('article');
    item.className = 'diary-card';
    const isConfirmingDelete = diaryState.pendingDeleteId === entry.id;

    const tagsHtml = Array.isArray(entry.tags) && entry.tags.length
      ? `<div class="diary-tags">${entry.tags.map((tag) => `<span class="tag-pill">${escapeHtml(tag)}</span>`).join('')}</div>`
      : '';

    item.innerHTML = `
      <div class="diary-poster">
        ${posterUrl
        ? `<img src="${posterUrl}" alt="${escapeHtml(entry.title)} poster" loading="lazy">`
        : filmPlaceholderSvg('No Poster')
      }
      </div>

      <div class="diary-content">
        <div class="diary-top-row">
          <div>
            <h3 class="diary-title">
              ${entry.tmdbId
        ? `<button type="button" class="link-heading-btn" data-open-movie="${entry.tmdbId}">${escapeHtml(entry.title)}</button>`
        : escapeHtml(entry.title)
      }
              ${entry.releaseYear ? `<span class="diary-year">(${escapeHtml(entry.releaseYear)})</span>` : ''}
            </h3>
            <div class="diary-meta-line">
              <span class="meta-inline">${calendarIcon()} <time datetime="${escapeHtml(entry.watchedDate)}">${formatDateReadable(entry.watchedDate)}</time></span>
              <span class="meta-inline">${renderStarBar(entry.rating)} <strong>${Number(entry.rating).toFixed(1)}</strong></span>
              ${entry.rewatch ? `<span class="rewatch-badge">${repeatIcon()} Rewatch</span>` : ''}
            </div>
          </div>

          <div class="diary-card-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-edit-entry="${entry.id}" aria-label="Edit ${escapeHtml(entry.title)}">
              ${editIcon()}<span>Edit</span>
            </button>
            ${isConfirmingDelete
        ? `<button type="button" class="btn btn-danger btn-sm" data-confirm-delete="${entry.id}">Confirm Delete</button>
                   <button type="button" class="btn btn-ghost btn-sm" data-cancel-delete="${entry.id}">Cancel</button>`
        : `<button type="button" class="btn btn-ghost btn-sm" data-request-delete="${entry.id}" aria-label="Delete ${escapeHtml(entry.title)}">
                    ${trashIcon()}<span>Delete</span>
                   </button>`
      }
          </div>
        </div>

        ${entry.notes
        ? `<p class="diary-notes">${escapeHtml(entry.notes)}</p>`
        : '<p class="diary-notes is-empty">No written notes for this screening.</p>'
      }
        ${tagsHtml}
      </div>
    `;

    fragment.appendChild(item);
  });

  dom.diaryList.replaceChildren(fragment);
}

function ensureDiaryStarPickerButtons() {
  if (dom.diaryStarPicker.children.length === 5) return;

  let html = '';
  for (let i = 1; i <= 5; i += 1) {
    html += `
      <button
        type="button"
        class="star-picker-btn is-empty"
        role="radio"
        aria-checked="false"
        aria-label="${i} ${i === 1 ? 'star' : 'stars'}"
        data-star-value="${i}"
      >
        ${starIcon(false)}
      </button>
    `;
  }
  dom.diaryStarPicker.innerHTML = html;
}

function renderDiaryStarPicker(activeRating, previewRating = null) {
  ensureDiaryStarPickerButtons();

  const displayRating = previewRating !== null ? previewRating : Number(activeRating) || 0;
  const full = Math.floor(displayRating);
  const hasHalf = displayRating - full >= 0.5;
  const currentRounded = Math.round(Number(activeRating) || 0);

  Array.from(dom.diaryStarPicker.children).forEach((btn, idx) => {
    const starNum = idx + 1;
    let filled = false;
    btn.classList.remove('is-full', 'is-half', 'is-empty');

    if (starNum <= full) {
      btn.classList.add('is-full');
      filled = true;
    } else if (starNum === full + 1 && hasHalf) {
      btn.classList.add('is-half');
      filled = true;
    } else {
      btn.classList.add('is-empty');
    }

    btn.setAttribute('aria-checked', String(starNum === currentRounded));
    const svg = btn.querySelector('svg');
    if (svg) {
      svg.setAttribute('fill', filled ? 'currentColor' : 'none');
    }
  });
}

function setDiaryRating(ratingValue) {
  const numeric = Math.min(5, Math.max(0.5, Number(ratingValue) || 4));
  dom.diaryRatingInput.value = String(numeric);
  dom.diaryRatingOutput.value = `${numeric.toFixed(1)} / 5.0`;
  renderDiaryStarPicker(numeric);
}

function closeDiaryLookupResults() {
  dom.diaryLookupResults.hidden = true;
  dom.diaryLookupResults.innerHTML = '';
  diaryState.activeLookupIndex = -1;
  dom.diaryTitleInput.setAttribute('aria-expanded', 'false');
  dom.diaryTitleInput.removeAttribute('aria-activedescendant');
}

function cancelPendingDiaryLookup() {
  window.clearTimeout(diaryState.lookupDebounceTimer);
  diaryState.lookupDebounceTimer = null;
  if (diaryState.lookupAbortController) {
    diaryState.lookupAbortController.abort();
    diaryState.lookupAbortController = null;
  }
}

function getLookupOptionButtons() {
  return Array.from(dom.diaryLookupResults.querySelectorAll('[data-pick-tmdb-id]'));
}

function setActiveLookupOption(nextIndex) {
  const options = getLookupOptionButtons();
  if (!options.length) {
    diaryState.activeLookupIndex = -1;
    dom.diaryTitleInput.removeAttribute('aria-activedescendant');
    return;
  }

  diaryState.activeLookupIndex = nextIndex;
  options.forEach((btn, idx) => {
    const isActive = idx === nextIndex;
    btn.classList.toggle('is-active', isActive);
    btn.setAttribute('aria-selected', String(isActive));
  });

  if (nextIndex >= 0 && options[nextIndex]) {
    dom.diaryTitleInput.setAttribute('aria-activedescendant', options[nextIndex].id);
    options[nextIndex].scrollIntoView({ block: 'nearest' });
  } else {
    dom.diaryTitleInput.removeAttribute('aria-activedescendant');
  }
}

function selectDiaryLookupOption(option) {
  const tmdbId = Number(option.dataset.pickTmdbId);
  const title = option.dataset.pickTitle;
  const releaseYear = option.dataset.pickYear === 'N/A' ? '' : option.dataset.pickYear;
  const posterPath = option.dataset.pickPoster || '';

  dom.diaryTmdbId.value = String(tmdbId);
  dom.diaryTitleInput.value = title;
  dom.diaryReleaseYear.value = releaseYear;
  dom.diaryPosterPath.value = posterPath;
  closeDiaryLookupResults();
}

export function openDiaryFormModal({ entry = null, prefillMovie = null } = {}) {
  cancelPendingDiaryLookup();
  dom.diaryForm.reset();
  closeDiaryLookupResults();

  let source = entry;
  if (!source && prefillMovie && prefillMovie.tmdbId) {
    source = findEntryByTmdbId(prefillMovie.tmdbId);
  }

  let initialRating = 4;
  if (source) {
    dom.diaryDialogTitle.textContent = 'Edit Diary Entry';
    dom.diaryEntryId.value = source.id;
    dom.diaryTmdbId.value = source.tmdbId || '';
    dom.diaryPosterPath.value = source.posterPath || '';
    dom.diaryReleaseYear.value = source.releaseYear || '';
    dom.diaryTitleInput.value = source.title || '';
    dom.diaryDateInput.value = source.watchedDate || getTodayIsoDate();
    initialRating = source.rating || 4;
    dom.diaryTagsInput.value = Array.isArray(source.tags) ? source.tags.join(', ') : '';
    dom.diaryRewatchInput.checked = Boolean(source.rewatch);
    dom.diaryNotesInput.value = source.notes || '';
  } else if (prefillMovie) {
    dom.diaryDialogTitle.textContent = 'Log a Film';
    dom.diaryEntryId.value = '';
    dom.diaryTmdbId.value = prefillMovie.tmdbId || '';
    dom.diaryPosterPath.value = prefillMovie.posterPath || '';
    dom.diaryReleaseYear.value = prefillMovie.releaseYear || '';
    dom.diaryTitleInput.value = prefillMovie.title || '';
    dom.diaryDateInput.value = getTodayIsoDate();
    dom.diaryTagsInput.value = '';
    dom.diaryRewatchInput.checked = false;
    dom.diaryNotesInput.value = '';
  } else {
    dom.diaryDialogTitle.textContent = 'Log a Film';
    dom.diaryEntryId.value = '';
    dom.diaryTmdbId.value = '';
    dom.diaryPosterPath.value = '';
    dom.diaryReleaseYear.value = '';
    dom.diaryTitleInput.value = '';
    dom.diaryDateInput.value = getTodayIsoDate();
    dom.diaryTagsInput.value = '';
    dom.diaryRewatchInput.checked = false;
    dom.diaryNotesInput.value = '';
  }

  setDiaryRating(initialRating);
  dom.diaryNotesCount.textContent = String(dom.diaryNotesInput.value.length);
  openDialogCleanly(dom.diaryDialog);
  dom.diaryTitleInput.focus();
}

async function runDiaryTmdbLookup() {
  const query = dom.diaryTitleInput.value.trim();
  if (query.length < MIN_AUTOCOMPLETE_CHARS) {
    cancelPendingDiaryLookup();
    closeDiaryLookupResults();
    return;
  }

  if (diaryState.lookupAbortController) {
    diaryState.lookupAbortController.abort();
  }
  const controller = new AbortController();
  diaryState.lookupAbortController = controller;

  dom.diaryLookupResults.hidden = false;
  dom.diaryTitleInput.setAttribute('aria-expanded', 'true');
  diaryState.activeLookupIndex = -1;
  dom.diaryTitleInput.removeAttribute('aria-activedescendant');
  dom.diaryLookupResults.innerHTML = '<div class="lookup-status">Searching TMDB...</div>';

  try {
    const res = await searchTmdb('movie', query, 1, controller.signal);
    if (controller.signal.aborted || dom.diaryTitleInput.value.trim() !== query) return;

    const matches = (res.results || []).slice(0, 6);
    if (!matches.length) {
      dom.diaryLookupResults.innerHTML = '<div class="lookup-status">No TMDB matches found. You can still save your entry manually.</div>';
      return;
    }

    dom.diaryLookupResults.innerHTML = matches
      .map((movie, index) => {
        const thumb = getImageUrl(movie.poster_path, 'w185');
        const year = formatYear(movie.release_date);
        const yearLabel = year !== 'N/A' ? year : 'Year unknown';
        return `
          <button
            type="button"
            id="diary-lookup-option-${index}"
            class="lookup-option"
            role="option"
            aria-selected="false"
            tabindex="-1"
            data-pick-tmdb-id="${movie.id}"
            data-pick-title="${escapeHtml(movie.title)}"
            data-pick-year="${year}"
            data-pick-poster="${escapeHtml(movie.poster_path || '')}"
          >
            ${thumb ? `<img src="${thumb}" alt="" loading="lazy">` : '<span class="lookup-option-fallback" aria-hidden="true">No img</span>'}
            <span class="lookup-option-text">
              <strong>${escapeHtml(movie.title)}</strong>
              <span>${yearLabel}</span>
            </span>
          </button>
        `;
      })
      .join('');
  } catch (err) {
    if (err.name === 'AbortError') return;
    dom.diaryLookupResults.innerHTML = `<div class="lookup-status">Lookup failed: ${escapeHtml(err.message)}</div>`;
  }
}

function toggleExportMenu(forceOpen = null) {
  const isOpen = !dom.diaryExportMenu.hidden;
  const nextOpen = forceOpen !== null ? forceOpen : !isOpen;
  dom.diaryExportMenu.hidden = !nextOpen;
  dom.diaryExportBtn.setAttribute('aria-expanded', String(nextOpen));
}

function handleExportDiary(format = 'json') {
  toggleExportMenu(false);
  const entries = loadDiaryEntries();
  if (!entries.length) {
    showToast('Your diary is empty. Log a film before exporting.', 'info');
    return;
  }

  const isCsv = format === 'csv';
  const payload = isCsv
    ? `\uFEFF${serializeDiaryEntriesToCsv(entries)}`
    : JSON.stringify(entries, null, 2);
  const mimeType = isCsv ? 'text/csv;charset=utf-8' : 'application/json';
  const extension = isCsv ? 'csv' : 'json';

  const blob = new Blob([payload], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = `movie-finder-diary-${getTodayIsoDate()}.${extension}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
  showToast(`Exported ${entries.length} diary entries as ${extension.toUpperCase()}.`, 'success');
}

async function handleImportDiary(file, onDiaryChange) {
  if (!file) return;
  try {
    const text = await file.text();
    const count = importDiaryEntriesFromJson(text);
    onDiaryChange?.();
    showToast(`Imported ${count} diary ${count === 1 ? 'entry' : 'entries'}.`, 'success');
  } catch (err) {
    showToast(`Import failed: ${err.message}`, 'error');
  } finally {
    dom.diaryImportInput.value = '';
  }
}

export function bindDiaryEvents({ onDiaryChange } = {}) {
  dom.diaryAddBtn.addEventListener('click', () => openDiaryFormModal());
  dom.diaryExportBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    toggleExportMenu();
  });
  dom.diaryExportMenu.addEventListener('click', (event) => {
    const option = event.target.closest('[data-export-format]');
    if (!option) return;
    handleExportDiary(option.dataset.exportFormat);
  });
  document.addEventListener('click', (event) => {
    if (!dom.diaryExportMenu.hidden && !event.target.closest('.export-menu-wrap')) {
      toggleExportMenu(false);
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !dom.diaryExportMenu.hidden) {
      toggleExportMenu(false);
      dom.diaryExportBtn.focus();
    }
  });
  dom.diaryImportInput.addEventListener('change', (event) => {
    const file = event.target.files?.[0];
    handleImportDiary(file, onDiaryChange);
  });

  dom.diaryFilterInput.addEventListener('input', () => {
    diaryState.query = dom.diaryFilterInput.value;
    renderDiaryView();
  });

  dom.diaryRatingFilter.addEventListener('change', () => {
    diaryState.ratingFilter = dom.diaryRatingFilter.value;
    renderDiaryView();
  });

  dom.diarySortSelect.addEventListener('change', () => {
    diaryState.sortBy = dom.diarySortSelect.value;
    renderDiaryView();
  });

  dom.diaryList.addEventListener('click', (event) => {
    if (event.target.id === 'empty-log-btn') {
      openDiaryFormModal();
      return;
    }

    const editBtn = event.target.closest('[data-edit-entry]');
    if (editBtn) {
      const entry = loadDiaryEntries().find((item) => item.id === editBtn.dataset.editEntry);
      if (entry) openDiaryFormModal({ entry });
      return;
    }

    const reqDeleteBtn = event.target.closest('[data-request-delete]');
    if (reqDeleteBtn) {
      diaryState.pendingDeleteId = reqDeleteBtn.dataset.requestDelete;
      renderDiaryView();
      return;
    }

    const cancelDeleteBtn = event.target.closest('[data-cancel-delete]');
    if (cancelDeleteBtn) {
      diaryState.pendingDeleteId = null;
      renderDiaryView();
      return;
    }

    const confirmDeleteBtn = event.target.closest('[data-confirm-delete]');
    if (confirmDeleteBtn) {
      deleteDiaryEntry(confirmDeleteBtn.dataset.confirmDelete);
      diaryState.pendingDeleteId = null;
      onDiaryChange?.();
      showToast('Diary entry removed.', 'info');
    }
  });

  dom.diaryStarPicker.addEventListener('click', (event) => {
    const starBtn = event.target.closest('[data-star-value]');
    if (!starBtn) return;
    setDiaryRating(Number(starBtn.dataset.starValue));
  });

  dom.diaryStarPicker.addEventListener('mouseover', (event) => {
    const starBtn = event.target.closest('[data-star-value]');
    if (!starBtn) return;
    renderDiaryStarPicker(dom.diaryRatingInput.value, Number(starBtn.dataset.starValue));
  });

  dom.diaryStarPicker.addEventListener('mouseleave', () => {
    renderDiaryStarPicker(dom.diaryRatingInput.value);
  });

  dom.diaryStarPicker.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = Math.min(5, Math.floor(Number(dom.diaryRatingInput.value) || 0) + 1);
      setDiaryRating(next);
      dom.diaryStarPicker.querySelector(`[data-star-value="${next}"]`)?.focus();
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      event.preventDefault();
      const next = Math.max(1, Math.ceil(Number(dom.diaryRatingInput.value) || 1) - 1);
      setDiaryRating(next);
      dom.diaryStarPicker.querySelector(`[data-star-value="${next}"]`)?.focus();
    }
  });

  dom.diaryNotesInput.addEventListener('input', () => {
    dom.diaryNotesCount.textContent = String(dom.diaryNotesInput.value.length);
  });

  dom.diaryTitleInput.addEventListener('input', () => {
    cancelPendingDiaryLookup();
    dom.diaryTmdbId.value = '';
    dom.diaryPosterPath.value = '';
    dom.diaryReleaseYear.value = '';
    const query = dom.diaryTitleInput.value.trim();
    if (query.length < MIN_AUTOCOMPLETE_CHARS) {
      closeDiaryLookupResults();
      return;
    }

    diaryState.lookupDebounceTimer = window.setTimeout(() => {
      runDiaryTmdbLookup();
    }, AUTOCOMPLETE_DEBOUNCE_MS);
  });

  dom.diaryTitleInput.addEventListener('keydown', (event) => {
    if (dom.diaryLookupResults.hidden) return;
    const options = getLookupOptionButtons();

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeDiaryLookupResults();
      return;
    }

    if (!options.length) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      const next = (diaryState.activeLookupIndex + 1) % options.length;
      setActiveLookupOption(next);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      const next = diaryState.activeLookupIndex <= 0 ? options.length - 1 : diaryState.activeLookupIndex - 1;
      setActiveLookupOption(next);
    } else if (event.key === 'Enter' && diaryState.activeLookupIndex >= 0) {
      event.preventDefault();
      const activeOption = options[diaryState.activeLookupIndex];
      if (activeOption) {
        selectDiaryLookupOption(activeOption);
      }
    }
  });

  dom.diaryLookupResults.addEventListener('click', (event) => {
    const option = event.target.closest('[data-pick-tmdb-id]');
    if (!option) return;
    selectDiaryLookupOption(option);
    dom.diaryTitleInput.focus();
  });

  dom.diaryForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const title = dom.diaryTitleInput.value.trim();
    if (!title) return;

    const saved = upsertDiaryEntry({
      id: dom.diaryEntryId.value || null,
      tmdbId: dom.diaryTmdbId.value ? Number(dom.diaryTmdbId.value) : null,
      posterPath: dom.diaryPosterPath.value || '',
      releaseYear: dom.diaryReleaseYear.value || '',
      title,
      watchedDate: dom.diaryDateInput.value || getTodayIsoDate(),
      rating: Number(dom.diaryRatingInput.value),
      tags: dom.diaryTagsInput.value,
      rewatch: dom.diaryRewatchInput.checked,
      notes: dom.diaryNotesInput.value,
    });

    closeDialogCleanly(dom.diaryDialog);
    onDiaryChange?.();
    showToast(
      dom.diaryEntryId.value ? `Updated "${saved.title}" in your diary.` : `Logged "${saved.title}" to your diary.`,
      'success',
    );
  });

  dom.diaryDialog.addEventListener('click', (event) => {
    if (!dom.diaryLookupResults.hidden && !event.target.closest('#diary-movie-lookup-group')) {
      closeDiaryLookupResults();
    }
    if (event.target === dom.diaryDialog) {
      closeDialogCleanly(dom.diaryDialog);
    }
  });

  dom.diaryDialog.addEventListener('cancel', (event) => {
    if (!dom.diaryLookupResults.hidden) {
      event.preventDefault();
      closeDiaryLookupResults();
      dom.diaryTitleInput.focus();
    }
  });

  dom.diaryDialog.addEventListener('close', () => {
    cancelPendingDiaryLookup();
    closeDiaryLookupResults();
  });
}
