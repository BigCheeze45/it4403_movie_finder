import { getImageUrl, getMovieDetails, getPersonDetails } from './api.js';
import {
  arrowLeftIcon,
  clockIcon,
  escapeHtml,
  filmPlaceholderSvg,
  personPlaceholderSvg,
  starIcon,
} from './icons.js';
import { findEntryByTmdbId } from './storage.js';
import {
  VALID_TABS,
  buildHashForRoute,
  closeDialogCleanly,
  formatDateReadable,
  formatRuntime,
  formatYear,
  openDialogCleanly,
  parseRouteFromHash,
} from './utils.js';
import {
  bindTrendingEvents,
  ensureTrendingLoaded,
  refreshTrendingIfPopulated,
} from './trending.js';
import {
  applySearchRoute,
  bindSearchEvents,
  getSearchRouteParams,
  onSearchTabActivated,
  refreshSearchIfPopulated,
  runSearch,
} from './search.js';
import {
  bindDiaryEvents,
  openDiaryFormModal,
  renderDiaryView,
  updateDiaryCountPill,
} from './diary.js';

const appState = {
  activeTab: 'trending',
  modalHistory: [],
  detailAbortController: null,
};

const dom = {
  detailDialog: document.getElementById('detail-dialog'),
  detailDialogBody: document.getElementById('detail-dialog-body'),
};

function navigateToTab(tab, { pushHistory = true, searchParams = null } = {}) {
  const targetTab = VALID_TABS.has(tab) ? tab : 'trending';
  appState.activeTab = targetTab;

  $('[data-tab]').each(function () {
    const $btn = $(this);
    const active = $btn.attr('data-tab') === targetTab;
    $btn.toggleClass('is-active', active).attr('aria-selected', String(active));
  });

  $('[data-panel]').each(function () {
    const $panel = $(this);
    const active = $panel.attr('data-panel') === targetTab;
    $panel.toggleClass('is-active', active).prop('hidden', !active);
  });

  if (pushHistory) {
    const nextHash = buildHashForRoute(
      targetTab,
      searchParams || (targetTab === 'search' ? getSearchRouteParams() : {}),
    );
    if (window.location.hash !== nextHash) {
      window.history.pushState({ tab: targetTab }, '', nextHash);
    }
  }

  if (targetTab === 'trending') {
    ensureTrendingLoaded();
  } else if (targetTab === 'search') {
    onSearchTabActivated();
  } else if (targetTab === 'diary') {
    renderDiaryView();
  }
}

function refreshActiveViewsAfterDiaryChange() {
  updateDiaryCountPill();
  if (appState.activeTab === 'diary') {
    renderDiaryView();
  }
  if (appState.activeTab === 'trending') {
    refreshTrendingIfPopulated();
  }
  if (appState.activeTab === 'search') {
    refreshSearchIfPopulated();
  }
}

function extractKeyCrew(crewList = []) {
  const jobPriority = new Map([
    ['Director', 0],
    ['Co-Director', 0],
    ['Screenplay', 1],
    ['Writer', 1],
    ['Story', 1],
    ['Original Music Composer', 2],
    ['Music', 2],
    ['Director of Photography', 3],
    ['Cinematography', 3],
  ]);

  const byPerson = new Map();
  crewList.forEach((member, index) => {
    const priority = jobPriority.get(member.job);
    if (priority === undefined) return;

    const existing = byPerson.get(member.id);
    if (existing) {
      if (!existing.jobs.includes(member.job)) {
        existing.jobs.push(member.job);
      }
      if (priority < existing.priority) {
        existing.priority = priority;
      }
    } else {
      byPerson.set(member.id, {
        id: member.id,
        name: member.name,
        profile_path: member.profile_path,
        jobs: [member.job],
        priority,
        firstIndex: index,
      });
    }
  });

  return Array.from(byPerson.values())
    .map((person) => ({
      ...person,
      jobs: [...person.jobs].sort(
        (a, b) => (jobPriority.get(a) ?? 99) - (jobPriority.get(b) ?? 99),
      ),
    }))
    .sort((a, b) => a.priority - b.priority || a.firstIndex - b.firstIndex)
    .slice(0, 12);
}

function renderModalBackHeader() {
  if (appState.modalHistory.length <= 1) return '';
  const previousItem = appState.modalHistory[appState.modalHistory.length - 2];
  const label = previousItem?.label ? `Back to ${previousItem.label}` : 'Back';
  return `
    <div class="detail-nav-bar">
      <button type="button" class="detail-back-btn" id="detail-back-btn">
        ${arrowLeftIcon()}
        <span>${escapeHtml(label)}</span>
      </button>
    </div>
  `;
}

async function openMovieModal(movieId, { pushHistory = true } = {}) {
  if (pushHistory) {
    appState.modalHistory.push({ type: 'movie', id: movieId, label: '' });
  }

  if (appState.detailAbortController) {
    appState.detailAbortController.abort();
  }
  const controller = new AbortController();
  appState.detailAbortController = controller;

  const surface = dom.detailDialog.querySelector('.modal-surface');
  if (surface) surface.scrollTop = 0;

  dom.detailDialogBody.innerHTML = `
    ${renderModalBackHeader()}
    <div class="detail-loading">
      <p>Loading film details...</p>
    </div>
  `;
  openDialogCleanly(dom.detailDialog);

  try {
    const movie = await getMovieDetails(movieId, controller.signal);
    const currentHistoryItem = appState.modalHistory[appState.modalHistory.length - 1];
    if (currentHistoryItem && currentHistoryItem.type === 'movie' && currentHistoryItem.id === movieId) {
      currentHistoryItem.label = movie.title || '';
    }
    const backdropUrl = getImageUrl(movie.backdrop_path, 'w1280');
    const posterUrl = getImageUrl(movie.poster_path, 'w500');
    const year = formatYear(movie.release_date);
    const runtime = formatRuntime(movie.runtime);
    const score = typeof movie.vote_average === 'number' && movie.vote_average > 0
      ? `${movie.vote_average.toFixed(1)} / 10`
      : 'Not Rated';
    const genres = Array.isArray(movie.genres) ? movie.genres.map((g) => g.name) : [];
    const cast = Array.isArray(movie.credits?.cast) ? movie.credits.cast.slice(0, 12) : [];
    const keyCrew = extractKeyCrew(movie.credits?.crew || []);
    const trailer = (movie.videos?.results || []).find(
      (v) => v.site === 'YouTube' && (v.type === 'Trailer' || v.type === 'Teaser'),
    );
    const existingLog = findEntryByTmdbId(movie.id);

    dom.detailDialogBody.innerHTML = `
      ${renderModalBackHeader()}
      <div class="detail-hero">
        ${backdropUrl
        ? `<div class="detail-backdrop" style="background-image: url('${backdropUrl}')" aria-hidden="true"></div>`
        : ''
      }
        <div class="detail-backdrop-scrim" aria-hidden="true"></div>
        <div class="detail-header-grid">
          <div class="detail-poster">
            ${posterUrl
        ? `<img src="${posterUrl}" alt="${escapeHtml(movie.title)} poster">`
        : filmPlaceholderSvg('No Poster')
      }
          </div>

          <div class="detail-headline">
            <h2 id="detail-dialog-title">${escapeHtml(movie.title)}${year !== 'N/A' ? ` <span class="detail-year">(${escapeHtml(year)})</span>` : ''}</h2>
            ${movie.tagline ? `<p class="detail-tagline">${escapeHtml(movie.tagline)}</p>` : ''}

            <div class="detail-facts">
              ${runtime ? `<span class="meta-inline">${clockIcon()} ${runtime}</span>` : ''}
              <span class="meta-inline">${starIcon(true)} ${score} (${Number(movie.vote_count || 0).toLocaleString()} votes)</span>
            </div>

            ${genres.length
        ? `<div class="detail-genres">${genres.map((name) => `<span class="tag-pill">${escapeHtml(name)}</span>`).join('')}</div>`
        : ''
      }

            <div class="detail-cta-row">
              <button
                type="button"
                class="btn btn-primary"
                data-quick-log="${movie.id}"
                data-movie-title="${escapeHtml(movie.title)}"
                data-movie-year="${year}"
                data-movie-poster="${escapeHtml(movie.poster_path || '')}"
              >
                ${existingLog ? 'Edit Diary Entry' : 'Log to Diary'}
              </button>
              ${trailer
        ? `<a class="btn btn-secondary" href="https://www.youtube.com/watch?v=${encodeURIComponent(trailer.key)}" target="_blank" rel="noopener noreferrer">Watch Trailer</a>`
        : ''
      }
            </div>
          </div>
        </div>
      </div>

      <div class="detail-sections">
        <section class="detail-section">
          <h3>Synopsis</h3>
          <p class="detail-overview">${escapeHtml(movie.overview || 'No synopsis available.')}</p>
        </section>

        ${keyCrew.length
        ? `<section class="detail-section">
                <h3>Key Crew</h3>
                <div class="people-chip-grid">
                  ${keyCrew
          .map(
            (person) => `
                      <button type="button" class="person-chip" data-modal-person="${person.id}">
                        <span class="person-chip-name">${escapeHtml(person.name)}</span>
                        <span class="person-chip-role">${escapeHtml(person.jobs.join(' / '))}</span>
                      </button>
                    `,
          )
          .join('')}
                </div>
              </section>`
        : ''
      }

        ${cast.length
        ? `<section class="detail-section">
                <h3>Top Cast</h3>
                <div class="cast-grid">
                  ${cast
          .map((actor) => {
            const img = getImageUrl(actor.profile_path, 'w185');
            return `
                        <button type="button" class="cast-card" data-modal-person="${actor.id}">
                          <div class="cast-avatar">
                            ${img ? `<img src="${img}" alt="${escapeHtml(actor.name)}" loading="lazy">` : personPlaceholderSvg()}
                          </div>
                          <div class="cast-info">
                            <strong>${escapeHtml(actor.name)}</strong>
                            <span>${escapeHtml(actor.character || 'Cast')}</span>
                          </div>
                        </button>
                      `;
          })
          .join('')}
                </div>
              </section>`
        : ''
      }
      </div>
    `;
  } catch (err) {
    if (err.name === 'AbortError') return;
    dom.detailDialogBody.innerHTML = `
      ${renderModalBackHeader()}
      <div class="detail-error">
        <h2 id="detail-dialog-title">Unable to load movie</h2>
        <p>${escapeHtml(err.message)}</p>
      </div>
    `;
  }
}

function renderPersonCredits(person, filter = 'all') {
  const castCredits = (person.movie_credits?.cast || []).map((item) => ({
    ...item,
    creditRole: item.character ? `as ${item.character}` : 'Actor',
    creditType: 'cast',
  }));

  const crewMap = new Map();
  (person.movie_credits?.crew || []).forEach((item) => {
    const key = item.id;
    const existing = crewMap.get(key);
    if (existing) {
      if (item.job && !existing.jobs.includes(item.job)) {
        existing.jobs.push(item.job);
      }
    } else {
      crewMap.set(key, {
        ...item,
        jobs: item.job ? [item.job] : ['Crew'],
        creditType: 'crew',
      });
    }
  });

  const crewCredits = Array.from(crewMap.values()).map((item) => ({
    ...item,
    creditRole: item.jobs.join(', '),
  }));

  let combined;
  if (filter === 'crew') {
    combined = crewCredits;
  } else if (filter === 'cast') {
    combined = castCredits;
  } else {
    combined = [...crewCredits, ...castCredits];
  }

  const deduped = new Map();
  combined.forEach((credit) => {
    if (!credit.id || !credit.title) return;
    const existing = deduped.get(credit.id);
    if (existing) {
      if (!existing.creditRole.includes(credit.creditRole)) {
        existing.creditRole = `${existing.creditRole} / ${credit.creditRole}`;
      }
    } else {
      deduped.set(credit.id, { ...credit });
    }
  });

  const sorted = Array.from(deduped.values())
    .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))
    .slice(0, 24);

  if (!sorted.length) {
    return '<p class="muted-text">No movie credits available in this category.</p>';
  }

  return `
    <div class="filmography-grid">
      ${sorted
      .map((movie) => {
        const poster = getImageUrl(movie.poster_path, 'w185');
        const year = formatYear(movie.release_date);
        return `
            <button type="button" class="credit-card" data-modal-movie="${movie.id}">
              <div class="credit-poster">
                ${poster ? `<img src="${poster}" alt="${escapeHtml(movie.title)}" loading="lazy">` : filmPlaceholderSvg('No Poster')}
              </div>
              <div class="credit-info">
                <strong>${escapeHtml(movie.title)}</strong>
                <span class="credit-year">${year}</span>
                <span class="credit-role">${escapeHtml(movie.creditRole)}</span>
              </div>
            </button>
          `;
      })
      .join('')}
    </div>
  `;
}

async function openPersonModal(personId, { pushHistory = true } = {}) {
  if (pushHistory) {
    appState.modalHistory.push({ type: 'person', id: personId, label: '' });
  }

  if (appState.detailAbortController) {
    appState.detailAbortController.abort();
  }
  const controller = new AbortController();
  appState.detailAbortController = controller;

  const surface = dom.detailDialog.querySelector('.modal-surface');
  if (surface) surface.scrollTop = 0;

  dom.detailDialogBody.innerHTML = `
    ${renderModalBackHeader()}
    <div class="detail-loading">
      <p>Loading person profile...</p>
    </div>
  `;
  openDialogCleanly(dom.detailDialog);

  try {
    const person = await getPersonDetails(personId, controller.signal);
    const currentHistoryItem = appState.modalHistory[appState.modalHistory.length - 1];
    if (currentHistoryItem && currentHistoryItem.type === 'person' && currentHistoryItem.id === personId) {
      currentHistoryItem.label = person.name || '';
    }
    const profileUrl = getImageUrl(person.profile_path, 'w342');
    const birthMeta = [
      person.birthday ? `Born ${formatDateReadable(person.birthday)}` : null,
      person.place_of_birth || null,
    ]
      .filter(Boolean)
      .join(' in ');

    const defaultFilter =
      person.known_for_department && person.known_for_department !== 'Acting' ? 'crew' : 'all';

    dom.detailDialogBody.innerHTML = `
      ${renderModalBackHeader()}
      <div class="person-modal-header">
        <div class="person-modal-avatar">
          ${profileUrl ? `<img src="${profileUrl}" alt="${escapeHtml(person.name)}">` : personPlaceholderSvg()}
        </div>
        <div class="person-modal-headline">
          <span class="dept-pill">${escapeHtml(person.known_for_department || 'Film Contributor')}</span>
          <h2 id="detail-dialog-title">${escapeHtml(person.name)}</h2>
          ${birthMeta ? `<p class="muted-text">${escapeHtml(birthMeta)}</p>` : ''}
        </div>
      </div>

      <div class="detail-sections">
        <section class="detail-section">
          <h3>Biography</h3>
          <p class="detail-overview">${escapeHtml(person.biography || 'No biography available on TMDB.')}</p>
        </section>

        <section class="detail-section">
          <div class="filmography-header">
            <h3>Filmography</h3>
            <div class="segmented-control" role="group" aria-label="Filter filmography">
              <button type="button" class="segment-btn ${defaultFilter === 'all' ? 'is-active' : ''}" data-credit-filter="all">All</button>
              <button type="button" class="segment-btn ${defaultFilter === 'crew' ? 'is-active' : ''}" data-credit-filter="crew">Directing &amp; Crew</button>
              <button type="button" class="segment-btn ${defaultFilter === 'cast' ? 'is-active' : ''}" data-credit-filter="cast">Acting</button>
            </div>
          </div>
          <div id="person-filmography-container">
            ${renderPersonCredits(person, defaultFilter)}
          </div>
        </section>
      </div>
    `;

    dom.detailDialogBody.dataset.personId = String(person.id);
    dom.detailDialogBody._personRecord = person;
  } catch (err) {
    if (err.name === 'AbortError') return;
    dom.detailDialogBody.innerHTML = `
      ${renderModalBackHeader()}
      <div class="detail-error">
        <h2 id="detail-dialog-title">Unable to load profile</h2>
        <p>${escapeHtml(err.message)}</p>
      </div>
    `;
  }
}

function bindGlobalEvents() {
  $(document)
    .on('click', '[data-tab], [data-nav]', function (event) {
      event.preventDefault();
      const $trigger = $(this);
      const target = $trigger.attr('data-tab') || $trigger.attr('data-nav');
      navigateToTab(target);
    })
    .on('click', '[data-close-dialog]', function () {
      const dialogId = $(this).attr('data-close-dialog');
      const dialogEl = document.getElementById(dialogId);
      if (dialogEl) closeDialogCleanly(dialogEl);
    })
    .on('click', '[data-open-movie]', function () {
      appState.modalHistory = [];
      openMovieModal(Number($(this).attr('data-open-movie')), { pushHistory: true });
    })
    .on('click', '[data-open-person]', function () {
      appState.modalHistory = [];
      openPersonModal(Number($(this).attr('data-open-person')), { pushHistory: true });
    })
    .on('click', '[data-modal-movie]', function () {
      openMovieModal(Number($(this).attr('data-modal-movie')), { pushHistory: true });
    })
    .on('click', '[data-modal-person]', function () {
      openPersonModal(Number($(this).attr('data-modal-person')), { pushHistory: true });
    })
    .on('click', '[data-quick-log]', function () {
      const $btn = $(this);
      const rawYear = $btn.attr('data-movie-year');
      const prefillMovie = {
        tmdbId: Number($btn.attr('data-quick-log')),
        title: $btn.attr('data-movie-title') || '',
        releaseYear: rawYear === 'N/A' ? '' : (rawYear || ''),
        posterPath: $btn.attr('data-movie-poster') || '',
      };
      if (dom.detailDialog.open) {
        closeDialogCleanly(dom.detailDialog);
      }
      openDiaryFormModal({ prefillMovie });
    })
    .on('click', '#detail-back-btn', () => {
      if (appState.modalHistory.length > 1) {
        appState.modalHistory.pop();
        const prev = appState.modalHistory[appState.modalHistory.length - 1];
        if (prev.type === 'movie') {
          openMovieModal(prev.id, { pushHistory: false });
        } else {
          openPersonModal(prev.id, { pushHistory: false });
        }
      }
    })
    .on('click', '[data-credit-filter]', function () {
      if (!dom.detailDialogBody._personRecord) return;
      const $clicked = $(this);
      const filter = $clicked.attr('data-credit-filter');
      $(dom.detailDialogBody)
        .find('[data-credit-filter]')
        .each(function () {
          $(this).toggleClass('is-active', this === $clicked[0]);
        });
      $('#person-filmography-container').html(
        renderPersonCredits(dom.detailDialogBody._personRecord, filter),
      );
    });

  $(dom.detailDialog).on('click', function (event) {
    if (event.target === this) {
      closeDialogCleanly(this);
    }
  });

  $(window).on('popstate', () => {
    const route = parseRouteFromHash();
    if (route.tab === 'search') {
      applySearchRoute(route);
    }
    navigateToTab(route.tab, { pushHistory: false });
    if (route.tab === 'search' && route.q) {
      runSearch({ append: false, recordHistory: false });
    }
  });
}

function init() {
  bindTrendingEvents();
  bindSearchEvents();
  bindDiaryEvents({ onDiaryChange: refreshActiveViewsAfterDiaryChange });
  bindGlobalEvents();
  updateDiaryCountPill();

  const initialRoute = parseRouteFromHash();
  if (initialRoute.tab === 'search') {
    applySearchRoute(initialRoute);
  }

  navigateToTab(initialRoute.tab, { pushHistory: false });
  if (initialRoute.tab === 'search' && initialRoute.q) {
    runSearch({ append: false, recordHistory: false });
  }
}

$(init);
