import { getImageUrl } from './api.js';
import {
  checkIcon,
  editIcon,
  escapeHtml,
  filmPlaceholderSvg,
  personPlaceholderSvg,
  plusIcon,
} from './icons.js';

export const VALID_TABS = new Set(['trending', 'search', 'diary']);

let lastFocusedElement = null;

export function showToast(message, variant = 'info') {
  const $toastRegion = $('#toast-region');
  if (!$toastRegion.length) return;

  $('<div>')
    .addClass(`toast toast-${variant}`)
    .text(message)
    .hide()
    .appendTo($toastRegion)
    .fadeIn(180)
    .delay(3000)
    .fadeOut(220, function () {
      $(this).remove();
    });
}

export function formatYear(dateString) {
  if (!dateString || dateString.length < 4) return 'N/A';
  return dateString.slice(0, 4);
}

export function formatRuntime(minutes) {
  const total = Number(minutes);
  if (!total || total <= 0) return null;
  const hrs = Math.floor(total / 60);
  const mins = total % 60;
  return hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
}

export function formatDateReadable(isoDate) {
  if (!isoDate) return 'Unknown date';
  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function buildHashForRoute(tab, extra = {}) {
  if (tab === 'search') {
    const params = new URLSearchParams();
    if (extra.q) params.set('q', extra.q);
    if (extra.scope && extra.scope !== 'movie') params.set('scope', extra.scope);
    const qs = params.toString();
    return qs ? `#/search?${qs}` : '#/search';
  }
  return `#/${tab}`;
}

export function parseRouteFromHash() {
  const rawHash = window.location.hash || '#/trending';
  const cleaned = rawHash.replace(/^#\/?/, '');
  const [pathPart, queryPart = ''] = cleaned.split('?');
  const tab = VALID_TABS.has(pathPart) ? pathPart : 'trending';
  const params = new URLSearchParams(queryPart);

  return {
    tab,
    q: params.get('q') || '',
    scope: ['multi', 'movie', 'person'].includes(params.get('scope'))
      ? params.get('scope')
      : 'movie',
  };
}

export function renderSkeletonCards(container, count = 10) {
  const fragment = document.createDocumentFragment();
  for (let i = 0; i < count; i += 1) {
    const card = document.createElement('div');
    card.className = 'media-card skeleton-card';
    card.innerHTML = `
      <div class="card-media skeleton-shimmer"></div>
      <div class="card-body">
        <div class="skeleton-line is-wide skeleton-shimmer"></div>
        <div class="skeleton-line is-short skeleton-shimmer"></div>
      </div>
    `;
    fragment.appendChild(card);
  }
  container.replaceChildren(fragment);
}

export function setBanner(element, message, type = 'error') {
  if (!message) {
    element.hidden = true;
    element.textContent = '';
    element.className = 'status-banner';
    return;
  }
  element.hidden = false;
  element.className = `status-banner is-${type}`;
  element.innerHTML = `<span>${escapeHtml(message)}</span>`;
}

function syncModalScrollLock() {
  const hasOpenModal = Boolean(document.querySelector('.modal-dialog[open]'));
  document.documentElement.classList.toggle('is-modal-open', hasOpenModal);
  document.body?.classList.toggle('is-modal-open', hasOpenModal);
}

export function openDialogCleanly(dialogEl) {
  lastFocusedElement = document.activeElement;
  if (!dialogEl.dataset.scrollLockBound) {
    dialogEl.dataset.scrollLockBound = 'true';
    dialogEl.addEventListener('close', syncModalScrollLock);
  }
  if (!dialogEl.open) {
    dialogEl.showModal();
  }
  syncModalScrollLock();
}

export function closeDialogCleanly(dialogEl) {
  if (dialogEl.open) {
    dialogEl.close();
  }
  syncModalScrollLock();
  if (lastFocusedElement && typeof lastFocusedElement.focus === 'function') {
    lastFocusedElement.focus();
  }
}

export function createMovieCard(movie, loggedIds) {
  const card = document.createElement('article');
  card.className = 'media-card';
  const posterUrl = getImageUrl(movie.poster_path, 'w342');
  const year = formatYear(movie.release_date);
  const isLogged = loggedIds.has(Number(movie.id));

  card.innerHTML = `
    <button type="button" class="card-trigger" data-open-movie="${movie.id}" aria-label="View details for ${escapeHtml(movie.title)}">
      <div class="card-media">
        ${posterUrl
      ? `<img src="${posterUrl}" alt="${escapeHtml(movie.title)} poster" loading="lazy" decoding="async">`
      : filmPlaceholderSvg('No Poster')
    }
        ${isLogged
      ? `<span class="logged-badge" title="Logged in your diary">${checkIcon()}<span>Logged</span></span>`
      : ''
    }
      </div>
      <div class="card-body">
        <h3 class="card-title">${escapeHtml(movie.title)}</h3>
        <div class="card-meta">
          <time datetime="${escapeHtml(movie.release_date || '')}">${year}</time>
        </div>
      </div>
    </button>
    <div class="card-quick-actions">
      <button
        type="button"
        class="quick-log-btn ${isLogged ? 'is-logged' : ''}"
        data-quick-log="${movie.id}"
        data-movie-title="${escapeHtml(movie.title)}"
        data-movie-year="${year}"
        data-movie-poster="${escapeHtml(movie.poster_path || '')}"
      >
        ${isLogged ? `${editIcon()}<span>Edit Log</span>` : `${plusIcon()}<span>Log Film</span>`}
      </button>
    </div>
  `;

  return card;
}

export function createPersonCard(person) {
  const card = document.createElement('article');
  card.className = 'media-card person-card';
  const profileUrl = getImageUrl(person.profile_path, 'w342');
  const knownFor = Array.isArray(person.known_for)
    ? person.known_for
      .map((work) => work.title || work.name)
      .filter(Boolean)
      .slice(0, 2)
      .join(', ')
    : '';
  const department = person.known_for_department || 'Film Crew';

  card.innerHTML = `
    <button type="button" class="card-trigger" data-open-person="${person.id}" aria-label="View profile for ${escapeHtml(person.name)}">
      <div class="card-media">
        ${profileUrl
      ? `<img src="${profileUrl}" alt="${escapeHtml(person.name)}" loading="lazy" decoding="async">`
      : personPlaceholderSvg()
    }
        <span class="dept-badge">${escapeHtml(department)}</span>
      </div>
      <div class="card-body">
        <h3 class="card-title">${escapeHtml(person.name)}</h3>
        <p class="card-submeta">${knownFor ? `Known for: ${escapeHtml(knownFor)}` : escapeHtml(department)}</p>
      </div>
    </button>
  `;

  return card;
}
