import { searchTmdb } from './api.js';
import { escapeHtml } from './icons.js';
import {
  clearRecentSearches,
  getLoggedTmdbIdSet,
  loadRecentSearches,
  saveRecentSearch,
} from './storage.js';
import {
  buildHashForRoute,
  createMovieCard,
  createPersonCard,
  renderSkeletonCards,
  setBanner,
} from './utils.js';

const searchState = {
  query: '',
  scope: 'movie',
  page: 1,
  totalPages: 1,
  totalResults: 0,
  items: [],
  loading: false,
  abortController: null,
  debounceTimer: null,
};

const dom = {
  panelSearch: document.getElementById('panel-search'),
  searchForm: document.getElementById('search-form'),
  searchInput: document.getElementById('search-input'),
  searchClearBtn: document.getElementById('search-clear-btn'),
  scopeButtons: Array.from(document.querySelectorAll('[data-scope]')),
  recentSearches: document.getElementById('recent-searches'),
  searchMeta: document.getElementById('search-meta'),
  searchStatus: document.getElementById('search-status'),
  searchGrid: document.getElementById('search-grid'),
  searchLoadMore: document.getElementById('search-load-more'),
};

export function renderRecentSearches() {
  const recent = loadRecentSearches();
  if (!recent.length) {
    dom.recentSearches.innerHTML = '';
    return;
  }

  const chips = recent
    .map(
      (q) =>
        `<button type="button" class="recent-chip" data-recent-query="${escapeHtml(q)}">${escapeHtml(q)}</button>`,
    )
    .join('');

  dom.recentSearches.innerHTML = `
    <span class="recent-label">Recent:</span>
    <div class="recent-chips">${chips}</div>
    <button type="button" class="recent-clear" id="clear-recent-btn">Clear</button>
  `;
}

export function renderSearchEmptyPrompt() {
  dom.searchMeta.textContent = '';
  setBanner(dom.searchStatus, '');
  dom.searchLoadMore.hidden = true;
  dom.searchGrid.innerHTML = `
    <div class="empty-state">
      <h3>Search the TMDB Catalog</h3>
      <p>Type a film title, actor, director, or composer above. Switch between All, Movies, and People at any time.</p>
      <div class="empty-suggestions">
        <button type="button" class="pill-btn" data-recent-query="Christopher Nolan">Christopher Nolan</button>
        <button type="button" class="pill-btn" data-recent-query="Hans Zimmer">Hans Zimmer</button>
        <button type="button" class="pill-btn" data-recent-query="Greta Gerwig">Greta Gerwig</button>
        <button type="button" class="pill-btn" data-recent-query="Spirited Away">Spirited Away</button>
      </div>
    </div>
  `;
}

export function renderSearchResults() {
  const loggedIds = getLoggedTmdbIdSet();
  const items = searchState.items;

  if (!items.length) {
    dom.searchMeta.textContent = `No matching results for "${searchState.query}"`;
    dom.searchGrid.innerHTML = `
      <div class="empty-state">
        <h3>No matches found</h3>
        <p>Try a broader query or switch the search filter between All, Movies, and People.</p>
      </div>
    `;
    dom.searchLoadMore.hidden = true;
    return;
  }

  const scopeLabel = searchState.scope === 'multi'
    ? 'movies & people'
    : searchState.scope === 'movie'
      ? 'movies'
      : 'people';

  dom.searchMeta.textContent = `Showing ${items.length} ${scopeLabel} for "${searchState.query}"`;

  const fragment = document.createDocumentFragment();
  items.forEach((item) => {
    const type = item.media_type || (searchState.scope === 'person' ? 'person' : 'movie');
    if (type === 'person') {
      fragment.appendChild(createPersonCard(item));
    } else if (type === 'movie') {
      fragment.appendChild(createMovieCard(item, loggedIds));
    }
  });

  dom.searchGrid.replaceChildren(fragment);

  const hasMore = searchState.page < searchState.totalPages;
  dom.searchLoadMore.hidden = !hasMore;
  dom.searchLoadMore.disabled = searchState.loading;
  dom.searchLoadMore.textContent = searchState.loading ? 'Loading...' : 'Load More Results';
}

export async function runSearch({ append = false, recordHistory = false } = {}) {
  const query = searchState.query.trim();
  dom.searchClearBtn.hidden = query.length === 0;

  if (!query) {
    if (searchState.abortController) {
      searchState.abortController.abort();
    }
    searchState.items = [];
    renderSearchEmptyPrompt();
    return;
  }

  if (recordHistory) {
    saveRecentSearch(query);
    renderRecentSearches();
    const nextHash = buildHashForRoute('search', { q: query, scope: searchState.scope });
    if (window.location.hash !== nextHash) {
      window.history.replaceState({ tab: 'search' }, '', nextHash);
    }
  }

  if (searchState.abortController) {
    searchState.abortController.abort();
  }
  const controller = new AbortController();
  searchState.abortController = controller;
  searchState.loading = true;
  setBanner(dom.searchStatus, '');

  const targetPage = append ? searchState.page + 1 : 1;
  if (!append) {
    renderSkeletonCards(dom.searchGrid, 10);
    dom.searchLoadMore.hidden = true;
  } else {
    dom.searchLoadMore.disabled = true;
    dom.searchLoadMore.textContent = 'Loading...';
  }

  try {
    const response = await searchTmdb(searchState.scope, query, targetPage, controller.signal);
    const rawResults = Array.isArray(response.results) ? response.results : [];
    const filteredResults = rawResults.filter((item) => {
      if (searchState.scope === 'multi') {
        return item.media_type === 'movie' || item.media_type === 'person';
      }
      return true;
    });

    searchState.page = response.page || targetPage;
    searchState.totalPages = Math.min(response.total_pages || 1, 20);
    searchState.totalResults = response.total_results || filteredResults.length;
    searchState.items = append ? [...searchState.items, ...filteredResults] : filteredResults;
    searchState.loading = false;
    renderSearchResults();
  } catch (err) {
    if (err.name === 'AbortError') return;
    searchState.loading = false;
    if (!append) {
      dom.searchGrid.innerHTML = '';
    }
    setBanner(dom.searchStatus, `Search failed: ${err.message}`, 'error');
    dom.searchLoadMore.hidden = true;
  }
}

export function getSearchRouteParams() {
  return {
    q: searchState.query,
    scope: searchState.scope,
  };
}

export function applySearchRoute({ q = '', scope = 'movie' } = {}) {
  searchState.query = q;
  searchState.scope = scope;
  dom.searchInput.value = q;
  dom.scopeButtons.forEach((btn) => btn.classList.toggle('is-active', btn.dataset.scope === scope));
}

export function onSearchTabActivated() {
  renderRecentSearches();
  if (!searchState.query && searchState.items.length === 0) {
    renderSearchEmptyPrompt();
  }
}

export function refreshSearchIfPopulated() {
  if (searchState.items.length) {
    renderSearchResults();
  }
}

export function bindSearchEvents() {
  dom.searchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    window.clearTimeout(searchState.debounceTimer);
    searchState.query = dom.searchInput.value;
    runSearch({ append: false, recordHistory: true });
  });

  dom.searchInput.addEventListener('input', () => {
    searchState.query = dom.searchInput.value;
    dom.searchClearBtn.hidden = searchState.query.trim().length === 0;
    window.clearTimeout(searchState.debounceTimer);
    searchState.debounceTimer = window.setTimeout(() => {
      runSearch({ append: false, recordHistory: false });
    }, 380);
  });

  dom.searchClearBtn.addEventListener('click', () => {
    dom.searchInput.value = '';
    searchState.query = '';
    runSearch({ append: false, recordHistory: false });
    dom.searchInput.focus();
  });

  dom.scopeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      searchState.scope = btn.dataset.scope;
      dom.scopeButtons.forEach((item) => item.classList.toggle('is-active', item === btn));
      if (searchState.query.trim()) {
        runSearch({ append: false, recordHistory: true });
      }
    });
  });

  dom.searchLoadMore.addEventListener('click', () => {
    runSearch({ append: true, recordHistory: false });
  });

  dom.panelSearch.addEventListener('click', (event) => {
    const recentBtn = event.target.closest('[data-recent-query]');
    if (recentBtn) {
      const q = recentBtn.dataset.recentQuery;
      dom.searchInput.value = q;
      searchState.query = q;
      runSearch({ append: false, recordHistory: true });
      return;
    }

    if (event.target.closest('#clear-recent-btn')) {
      clearRecentSearches();
      renderRecentSearches();
    }
  });
}
