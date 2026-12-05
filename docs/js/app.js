import {
  discoverMoviesByGenre,
  getImageUrl,
  getMovieDetails,
  getMovieFeed,
  getMovieGenres,
  getPersonDetails,
  getTrendingMovies,
  searchTmdb,
} from './api.js';
import {
  calendarIcon,
  checkIcon,
  clockIcon,
  editIcon,
  escapeHtml,
  filmPlaceholderSvg,
  personPlaceholderSvg,
  plusIcon,
  renderStarBar,
  repeatIcon,
  starIcon,
  trashIcon,
} from './icons.js';
import {
  clearRecentSearches,
  computeDiaryStats,
  deleteDiaryEntry,
  filterAndSortEntries,
  findEntryByTmdbId,
  getLoggedTmdbIdSet,
  getTodayIsoDate,
  importDiaryEntriesFromJson,
  loadDiaryEntries,
  loadRecentSearches,
  saveRecentSearch,
  serializeDiaryEntriesToCsv,
  upsertDiaryEntry,
} from './storage.js';

const FEED_LABELS = {
  trending_day: { title: 'Trending Today', subtitle: 'Top films rising across TMDB in the last 24 hours' },
  trending_week: { title: 'Trending This Week', subtitle: 'Most talked-about films over the past 7 days' },
  popular: { title: 'Popular Movies', subtitle: 'Currently popular releases on TMDB' },
  top_rated: { title: 'Top Rated Classics', subtitle: 'Highest-rated feature films on TMDB' },
  now_playing: { title: 'Now Playing', subtitle: 'Films currently screening in theaters' },
};

const VALID_TABS = new Set(['trending', 'search', 'diary']);

const state = {
  activeTab: 'trending',
  trending: {
    feed: 'trending_day',
    genreId: null,
    genreName: '',
    page: 1,
    totalPages: 1,
    items: [],
    genres: [],
    loading: false,
    initialized: false,
    abortController: null,
  },
  search: {
    query: '',
    scope: 'movie',
    page: 1,
    totalPages: 1,
    totalResults: 0,
    items: [],
    loading: false,
    abortController: null,
    debounceTimer: null,
  },
  diary: {
    query: '',
    ratingFilter: 'all',
    sortBy: 'date_desc',
    pendingDeleteId: null,
  },
  modalHistory: [],
  detailAbortController: null,
  lookupAbortController: null,
  lastFocusedElement: null,
};

const dom = {
  tabButtons: Array.from(document.querySelectorAll('[data-tab]')),
  tabPanels: Array.from(document.querySelectorAll('[data-panel]')),
  diaryCountPill: document.getElementById('diary-count-pill'),

  trendingHero: document.getElementById('trending-hero'),
  trendingHeading: document.getElementById('trending-heading'),
  trendingSubheading: document.getElementById('trending-subheading'),
  feedButtons: Array.from(document.querySelectorAll('[data-feed]')),
  genreStrip: document.getElementById('genre-strip'),
  trendingStatus: document.getElementById('trending-status'),
  trendingGrid: document.getElementById('trending-grid'),
  trendingLoadMore: document.getElementById('trending-load-more'),

  searchForm: document.getElementById('search-form'),
  searchInput: document.getElementById('search-input'),
  searchClearBtn: document.getElementById('search-clear-btn'),
  scopeButtons: Array.from(document.querySelectorAll('[data-scope]')),
  recentSearches: document.getElementById('recent-searches'),
  searchMeta: document.getElementById('search-meta'),
  searchStatus: document.getElementById('search-status'),
  searchGrid: document.getElementById('search-grid'),
  searchLoadMore: document.getElementById('search-load-more'),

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

  detailDialog: document.getElementById('detail-dialog'),
  detailDialogBody: document.getElementById('detail-dialog-body'),

  diaryDialog: document.getElementById('diary-dialog'),
  diaryDialogTitle: document.getElementById('diary-dialog-title'),
  diaryForm: document.getElementById('diary-form'),
  diaryEntryId: document.getElementById('diary-entry-id'),
  diaryTmdbId: document.getElementById('diary-tmdb-id'),
  diaryPosterPath: document.getElementById('diary-poster-path'),
  diaryReleaseYear: document.getElementById('diary-release-year'),
  diaryTitleInput: document.getElementById('diary-title-input'),
  diaryLookupBtn: document.getElementById('diary-lookup-btn'),
  diaryLookupResults: document.getElementById('diary-lookup-results'),
  diarySelectedPreview: document.getElementById('diary-selected-preview'),
  diaryDateInput: document.getElementById('diary-date-input'),
  diaryRatingInput: document.getElementById('diary-rating-input'),
  diaryStarPicker: document.getElementById('diary-star-picker'),
  diaryRatingOutput: document.getElementById('diary-rating-output'),
  diaryTagsInput: document.getElementById('diary-tags-input'),
  diaryRewatchInput: document.getElementById('diary-rewatch-input'),
  diaryNotesInput: document.getElementById('diary-notes-input'),
  diaryNotesCount: document.getElementById('diary-notes-count'),

  toastRegion: document.getElementById('toast-region'),
};

function showToast(message, variant = 'info') {
  const toast = document.createElement('div');
  toast.className = `toast toast-${variant}`;
  toast.textContent = message;
  dom.toastRegion.appendChild(toast);

  window.setTimeout(() => {
    toast.classList.add('is-leaving');
    window.setTimeout(() => toast.remove(), 220);
  }, 3200);
}

function formatYear(dateString) {
  if (!dateString || dateString.length < 4) return 'N/A';
  return dateString.slice(0, 4);
}

function formatRuntime(minutes) {
  const total = Number(minutes);
  if (!total || total <= 0) return null;
  const hrs = Math.floor(total / 60);
  const mins = total % 60;
  return hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
}

function formatDateReadable(isoDate) {
  if (!isoDate) return 'Unknown date';
  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function buildHashForRoute(tab, extra = {}) {
  if (tab === 'search') {
    const params = new URLSearchParams();
    if (extra.q) params.set('q', extra.q);
    if (extra.scope && extra.scope !== 'movie') params.set('scope', extra.scope);
    const qs = params.toString();
    return qs ? `#/search?${qs}` : '#/search';
  }
  return `#/${tab}`;
}

function parseRouteFromHash() {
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

function navigateToTab(tab, { pushHistory = true, searchParams = null } = {}) {
  const targetTab = VALID_TABS.has(tab) ? tab : 'trending';
  state.activeTab = targetTab;

  dom.tabButtons.forEach((btn) => {
    const active = btn.dataset.tab === targetTab;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  dom.tabPanels.forEach((panel) => {
    const active = panel.dataset.panel === targetTab;
    panel.classList.toggle('is-active', active);
    panel.hidden = !active;
  });

  if (pushHistory) {
    const nextHash = buildHashForRoute(
      targetTab,
      searchParams || (targetTab === 'search' ? { q: state.search.query, scope: state.search.scope } : {}),
    );
    if (window.location.hash !== nextHash) {
      window.history.pushState({ tab: targetTab }, '', nextHash);
    }
  }

  if (targetTab === 'trending' && !state.trending.initialized) {
    loadTrendingInitial();
  } else if (targetTab === 'search') {
    renderRecentSearches();
    if (!state.search.query && state.search.items.length === 0) {
      renderSearchEmptyPrompt();
    }
  } else if (targetTab === 'diary') {
    renderDiaryView();
  }
}

function renderSkeletonCards(container, count = 10) {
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

function setBanner(element, message, type = 'error') {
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

function createMovieCard(movie, loggedIds) {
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

function createPersonCard(person) {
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

function renderTrendingHero(movie) {
  if (!movie) {
    dom.trendingHero.innerHTML = '';
    return;
  }

  const backdropUrl = getImageUrl(movie.backdrop_path || movie.poster_path, 'w1280');
  const year = formatYear(movie.release_date);
  const score = typeof movie.vote_average === 'number' && movie.vote_average > 0
    ? `${movie.vote_average.toFixed(1)} / 10`
    : 'Not Rated';
  const isLogged = Boolean(findEntryByTmdbId(movie.id));

  dom.trendingHero.innerHTML = `
    <article class="hero-card">
      ${backdropUrl
      ? `<div class="hero-backdrop" style="background-image: url('${backdropUrl}')" aria-hidden="true"></div>`
      : ''
    }
      <div class="hero-scrim" aria-hidden="true"></div>
      <div class="hero-content">
        <span class="hero-eyebrow">Spotlight Feature</span>
        <h2 class="hero-title">${escapeHtml(movie.title)}</h2>
        <div class="hero-meta">
          <span>${year}</span>
          <span class="meta-separator" aria-hidden="true"></span>
          <span class="hero-rating">${starIcon(true)} ${score}</span>
        </div>
        <p class="hero-overview">${escapeHtml(movie.overview || 'Explore cast, crew, and details on TMDB.')}</p>
        <div class="hero-actions">
          <button type="button" class="btn btn-primary" data-open-movie="${movie.id}">Details</button>
          <button
            type="button"
            class="btn btn-secondary"
            data-quick-log="${movie.id}"
            data-movie-title="${escapeHtml(movie.title)}"
            data-movie-year="${year}"
            data-movie-poster="${escapeHtml(movie.poster_path || '')}"
          >
            ${isLogged ? 'Update Diary Entry' : 'Log to Diary'}
          </button>
        </div>
      </div>
    </article>
  `;
}

function renderGenreStrip() {
  const { genres, genreId } = state.trending;
  if (!genres.length) {
    dom.genreStrip.innerHTML = '';
    return;
  }

  const buttons = [
    `<button type="button" class="genre-chip ${genreId === null ? 'is-active' : ''}" data-genre-id="">All Genres</button>`,
    ...genres.slice(0, 14).map(
      (g) =>
        `<button type="button" class="genre-chip ${Number(genreId) === g.id ? 'is-active' : ''}" data-genre-id="${g.id}" data-genre-name="${escapeHtml(g.name)}">${escapeHtml(g.name)}</button>`,
    ),
  ];

  dom.genreStrip.innerHTML = buttons.join('');
}

function updateTrendingHeadings() {
  if (state.trending.genreId) {
    dom.trendingHeading.textContent = `${state.trending.genreName} Movies`;
    dom.trendingSubheading.textContent = 'Sorted by current popularity on TMDB';
    return;
  }
  const meta = FEED_LABELS[state.trending.feed] || FEED_LABELS.trending_day;
  dom.trendingHeading.textContent = meta.title;
  dom.trendingSubheading.textContent = meta.subtitle;
}

function renderTrendingGrid() {
  const loggedIds = getLoggedTmdbIdSet();
  const items = state.trending.items;

  if (!items.length) {
    dom.trendingHero.innerHTML = '';
    dom.trendingGrid.innerHTML = '<div class="empty-state"><h3>No films found</h3><p>Try choosing another discovery feed or genre filter.</p></div>';
    dom.trendingLoadMore.hidden = true;
    return;
  }

  renderTrendingHero(items[0]);

  const fragment = document.createDocumentFragment();
  items.forEach((movie) => {
    fragment.appendChild(createMovieCard(movie, loggedIds));
  });
  dom.trendingGrid.replaceChildren(fragment);

  const hasMore = state.trending.page < state.trending.totalPages;
  dom.trendingLoadMore.hidden = !hasMore;
  dom.trendingLoadMore.disabled = state.trending.loading;
  dom.trendingLoadMore.textContent = state.trending.loading ? 'Loading...' : 'Load More Films';
}

async function fetchTrendingFeed({ append = false } = {}) {
  if (state.trending.abortController) {
    state.trending.abortController.abort();
  }
  const controller = new AbortController();
  state.trending.abortController = controller;
  state.trending.loading = true;
  setBanner(dom.trendingStatus, '');

  const targetPage = append ? state.trending.page + 1 : 1;
  if (!append) {
    renderSkeletonCards(dom.trendingGrid, 12);
    dom.trendingLoadMore.hidden = true;
  } else {
    dom.trendingLoadMore.disabled = true;
    dom.trendingLoadMore.textContent = 'Loading...';
  }

  try {
    let response;
    if (state.trending.genreId) {
      response = await discoverMoviesByGenre(state.trending.genreId, targetPage, controller.signal);
    } else if (state.trending.feed === 'trending_day') {
      response = await getTrendingMovies('day', targetPage, controller.signal);
    } else if (state.trending.feed === 'trending_week') {
      response = await getTrendingMovies('week', targetPage, controller.signal);
    } else {
      response = await getMovieFeed(state.trending.feed, targetPage, controller.signal);
    }

    const results = Array.isArray(response.results) ? response.results : [];
    state.trending.page = response.page || targetPage;
    state.trending.totalPages = Math.min(response.total_pages || 1, 20);
    state.trending.items = append ? [...state.trending.items, ...results] : results;
    state.trending.loading = false;
    updateTrendingHeadings();
    renderTrendingGrid();
  } catch (err) {
    if (err.name === 'AbortError') return;
    state.trending.loading = false;
    if (!append) {
      dom.trendingHero.innerHTML = '';
      dom.trendingGrid.innerHTML = '';
    }
    setBanner(
      dom.trendingStatus,
      `Unable to load movies from TMDB proxy. ${err.message || 'Check your connection or proxy origin settings.'}`,
      'error',
    );
    dom.trendingLoadMore.hidden = true;
  }
}

async function loadTrendingInitial() {
  state.trending.initialized = true;
  fetchTrendingFeed({ append: false });

  try {
    const genreRes = await getMovieGenres();
    if (Array.isArray(genreRes.genres)) {
      state.trending.genres = genreRes.genres;
      renderGenreStrip();
    }
  } catch {
    // Genres are progressive enhancement; feed still works if genre fetch fails
  }
}

function renderRecentSearches() {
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

function renderSearchEmptyPrompt() {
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

function renderSearchResults() {
  const loggedIds = getLoggedTmdbIdSet();
  const items = state.search.items;

  if (!items.length) {
    dom.searchMeta.textContent = `No matching results for "${state.search.query}"`;
    dom.searchGrid.innerHTML = `
      <div class="empty-state">
        <h3>No matches found</h3>
        <p>Try a broader query or switch the search filter between All, Movies, and People.</p>
      </div>
    `;
    dom.searchLoadMore.hidden = true;
    return;
  }

  const scopeLabel = state.search.scope === 'multi'
    ? 'movies & people'
    : state.search.scope === 'movie'
      ? 'movies'
      : 'people';

  dom.searchMeta.textContent = `Showing ${items.length} ${scopeLabel} for "${state.search.query}"`;

  const fragment = document.createDocumentFragment();
  items.forEach((item) => {
    const type = item.media_type || (state.search.scope === 'person' ? 'person' : 'movie');
    if (type === 'person') {
      fragment.appendChild(createPersonCard(item));
    } else if (type === 'movie') {
      fragment.appendChild(createMovieCard(item, loggedIds));
    }
  });

  dom.searchGrid.replaceChildren(fragment);

  const hasMore = state.search.page < state.search.totalPages;
  dom.searchLoadMore.hidden = !hasMore;
  dom.searchLoadMore.disabled = state.search.loading;
  dom.searchLoadMore.textContent = state.search.loading ? 'Loading...' : 'Load More Results';
}

async function runSearch({ append = false, recordHistory = false } = {}) {
  const query = state.search.query.trim();
  dom.searchClearBtn.hidden = query.length === 0;

  if (!query) {
    if (state.search.abortController) {
      state.search.abortController.abort();
    }
    state.search.items = [];
    renderSearchEmptyPrompt();
    return;
  }

  if (recordHistory) {
    saveRecentSearch(query);
    renderRecentSearches();
    const nextHash = buildHashForRoute('search', { q: query, scope: state.search.scope });
    if (window.location.hash !== nextHash) {
      window.history.replaceState({ tab: 'search' }, '', nextHash);
    }
  }

  if (state.search.abortController) {
    state.search.abortController.abort();
  }
  const controller = new AbortController();
  state.search.abortController = controller;
  state.search.loading = true;
  setBanner(dom.searchStatus, '');

  const targetPage = append ? state.search.page + 1 : 1;
  if (!append) {
    renderSkeletonCards(dom.searchGrid, 10);
    dom.searchLoadMore.hidden = true;
  } else {
    dom.searchLoadMore.disabled = true;
    dom.searchLoadMore.textContent = 'Loading...';
  }

  try {
    const response = await searchTmdb(state.search.scope, query, targetPage, controller.signal);
    const rawResults = Array.isArray(response.results) ? response.results : [];
    const filteredResults = rawResults.filter((item) => {
      if (state.search.scope === 'multi') {
        return item.media_type === 'movie' || item.media_type === 'person';
      }
      return true;
    });

    state.search.page = response.page || targetPage;
    state.search.totalPages = Math.min(response.total_pages || 1, 20);
    state.search.totalResults = response.total_results || filteredResults.length;
    state.search.items = append ? [...state.search.items, ...filteredResults] : filteredResults;
    state.search.loading = false;
    renderSearchResults();
  } catch (err) {
    if (err.name === 'AbortError') return;
    state.search.loading = false;
    if (!append) {
      dom.searchGrid.innerHTML = '';
    }
    setBanner(dom.searchStatus, `Search failed: ${err.message}`, 'error');
    dom.searchLoadMore.hidden = true;
  }
}

function updateDiaryCountPill() {
  const entries = loadDiaryEntries();
  dom.diaryCountPill.textContent = String(entries.length);
}

function renderDiaryView() {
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
    query: state.diary.query,
    ratingFilter: state.diary.ratingFilter,
    sortBy: state.diary.sortBy,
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
    const isConfirmingDelete = state.diary.pendingDeleteId === entry.id;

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

function refreshActiveViewsAfterDiaryChange() {
  updateDiaryCountPill();
  if (state.activeTab === 'diary') {
    renderDiaryView();
  }
  if (state.activeTab === 'trending' && state.trending.items.length) {
    renderTrendingGrid();
  }
  if (state.activeTab === 'search' && state.search.items.length) {
    renderSearchResults();
  }
}

function openDialogCleanly(dialogEl) {
  state.lastFocusedElement = document.activeElement;
  if (!dialogEl.open) {
    dialogEl.showModal();
  }
}

function closeDialogCleanly(dialogEl) {
  if (dialogEl.open) {
    dialogEl.close();
  }
  if (state.lastFocusedElement && typeof state.lastFocusedElement.focus === 'function') {
    state.lastFocusedElement.focus();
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
  if (state.modalHistory.length <= 1) return '';
  return `
    <div class="detail-nav-bar">
      <button type="button" class="btn btn-ghost btn-sm" id="detail-back-btn">Back</button>
    </div>
  `;
}

async function openMovieModal(movieId, { pushHistory = true } = {}) {
  if (pushHistory) {
    state.modalHistory.push({ type: 'movie', id: movieId });
  }

  if (state.detailAbortController) {
    state.detailAbortController.abort();
  }
  const controller = new AbortController();
  state.detailAbortController = controller;

  dom.detailDialogBody.innerHTML = `
    ${renderModalBackHeader()}
    <div class="detail-loading">
      <p>Loading film details...</p>
    </div>
  `;
  openDialogCleanly(dom.detailDialog);

  try {
    const movie = await getMovieDetails(movieId, controller.signal);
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
            <h2 id="detail-dialog-title">${escapeHtml(movie.title)}</h2>
            ${movie.tagline ? `<p class="detail-tagline">${escapeHtml(movie.tagline)}</p>` : ''}

            <div class="detail-facts">
              <span>${year}</span>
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
    state.modalHistory.push({ type: 'person', id: personId });
  }

  if (state.detailAbortController) {
    state.detailAbortController.abort();
  }
  const controller = new AbortController();
  state.detailAbortController = controller;

  dom.detailDialogBody.innerHTML = `
    ${renderModalBackHeader()}
    <div class="detail-loading">
      <p>Loading person profile...</p>
    </div>
  `;
  openDialogCleanly(dom.detailDialog);

  try {
    const person = await getPersonDetails(personId, controller.signal);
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

function updateSelectedMoviePreview({ title, releaseYear, posterPath, tmdbId }) {
  if (!tmdbId && !posterPath) {
    dom.diarySelectedPreview.hidden = true;
    dom.diarySelectedPreview.innerHTML = '';
    return;
  }

  const posterUrl = getImageUrl(posterPath, 'w185');
  dom.diarySelectedPreview.hidden = false;
  dom.diarySelectedPreview.innerHTML = `
    <div class="preview-thumb">
      ${posterUrl ? `<img src="${posterUrl}" alt="${escapeHtml(title)} poster">` : filmPlaceholderSvg('No Poster')}
    </div>
    <div class="preview-meta">
      <strong>${escapeHtml(title)}</strong>
      <span>${releaseYear ? `Released ${escapeHtml(releaseYear)} • ` : ''}Linked to TMDB #${escapeHtml(tmdbId)}</span>
    </div>
    <button type="button" class="btn btn-ghost btn-sm" id="clear-linked-movie">Unlink</button>
  `;
}

function renderDiaryStarPicker(activeRating, previewRating = null) {
  const displayRating = previewRating !== null ? previewRating : Number(activeRating) || 0;
  const full = Math.floor(displayRating);
  const hasHalf = displayRating - full >= 0.5;
  const currentRounded = Math.round(Number(activeRating) || 0);

  let html = '';
  for (let i = 1; i <= 5; i += 1) {
    let stateClass = 'is-empty';
    let filled = false;
    if (i <= full) {
      stateClass = 'is-full';
      filled = true;
    } else if (i === full + 1 && hasHalf) {
      stateClass = 'is-half';
      filled = true;
    }

    html += `
      <button
        type="button"
        class="star-picker-btn ${stateClass}"
        role="radio"
        aria-checked="${i === currentRounded}"
        aria-label="${i} ${i === 1 ? 'star' : 'stars'}"
        data-star-value="${i}"
      >
        ${starIcon(filled)}
      </button>
    `;
  }
  dom.diaryStarPicker.innerHTML = html;
}

function setDiaryRating(ratingValue) {
  const numeric = Math.min(5, Math.max(0.5, Number(ratingValue) || 4));
  dom.diaryRatingInput.value = String(numeric);
  dom.diaryRatingOutput.value = `${numeric.toFixed(1)} / 5.0`;
  renderDiaryStarPicker(numeric);
}

function openDiaryFormModal({ entry = null, prefillMovie = null } = {}) {
  dom.diaryForm.reset();
  dom.diaryLookupResults.hidden = true;
  dom.diaryLookupResults.innerHTML = '';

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
    updateSelectedMoviePreview(source);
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
    updateSelectedMoviePreview(prefillMovie);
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
    dom.diarySelectedPreview.hidden = true;
    dom.diarySelectedPreview.innerHTML = '';
  }

  setDiaryRating(initialRating);
  dom.diaryNotesCount.textContent = String(dom.diaryNotesInput.value.length);
  openDialogCleanly(dom.diaryDialog);
  dom.diaryTitleInput.focus();
}

async function runDiaryTmdbLookup() {
  const query = dom.diaryTitleInput.value.trim();
  if (!query) {
    showToast('Type a film title first to match with TMDB.', 'info');
    return;
  }

  if (state.lookupAbortController) {
    state.lookupAbortController.abort();
  }
  const controller = new AbortController();
  state.lookupAbortController = controller;

  dom.diaryLookupResults.hidden = false;
  dom.diaryLookupResults.innerHTML = '<div class="lookup-status">Searching TMDB...</div>';

  try {
    const res = await searchTmdb('movie', query, 1, controller.signal);
    const matches = (res.results || []).slice(0, 6);
    if (!matches.length) {
      dom.diaryLookupResults.innerHTML = '<div class="lookup-status">No TMDB matches found. You can still save your entry manually.</div>';
      return;
    }

    dom.diaryLookupResults.innerHTML = matches
      .map((movie) => {
        const thumb = getImageUrl(movie.poster_path, 'w185');
        const year = formatYear(movie.release_date);
        return `
          <button
            type="button"
            class="lookup-option"
            data-pick-tmdb-id="${movie.id}"
            data-pick-title="${escapeHtml(movie.title)}"
            data-pick-year="${year}"
            data-pick-poster="${escapeHtml(movie.poster_path || '')}"
          >
            ${thumb ? `<img src="${thumb}" alt="" loading="lazy">` : ''}
            <span class="lookup-option-text">
              <strong>${escapeHtml(movie.title)}</strong>
              <span>${year}</span>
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

async function handleImportDiary(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const count = importDiaryEntriesFromJson(text);
    refreshActiveViewsAfterDiaryChange();
    showToast(`Imported ${count} diary ${count === 1 ? 'entry' : 'entries'}.`, 'success');
  } catch (err) {
    showToast(`Import failed: ${err.message}`, 'error');
  } finally {
    dom.diaryImportInput.value = '';
  }
}

function bindEvents() {
  // Primary tab & brand navigation
  document.addEventListener('click', (event) => {
    const navTrigger = event.target.closest('[data-tab], [data-nav]');
    if (navTrigger) {
      event.preventDefault();
      const target = navTrigger.dataset.tab || navTrigger.dataset.nav;
      navigateToTab(target);
      return;
    }

    const closeBtn = event.target.closest('[data-close-dialog]');
    if (closeBtn) {
      const dialogId = closeBtn.dataset.closeDialog;
      const dialogEl = document.getElementById(dialogId);
      if (dialogEl) closeDialogCleanly(dialogEl);
      return;
    }

    const movieTrigger = event.target.closest('[data-open-movie]');
    if (movieTrigger) {
      state.modalHistory = [];
      openMovieModal(Number(movieTrigger.dataset.openMovie), { pushHistory: true });
      return;
    }

    const personTrigger = event.target.closest('[data-open-person]');
    if (personTrigger) {
      state.modalHistory = [];
      openPersonModal(Number(personTrigger.dataset.openPerson), { pushHistory: true });
      return;
    }

    const modalMovieTrigger = event.target.closest('[data-modal-movie]');
    if (modalMovieTrigger) {
      openMovieModal(Number(modalMovieTrigger.dataset.modalMovie), { pushHistory: true });
      return;
    }

    const modalPersonTrigger = event.target.closest('[data-modal-person]');
    if (modalPersonTrigger) {
      openPersonModal(Number(modalPersonTrigger.dataset.modalPerson), { pushHistory: true });
      return;
    }

    const quickLogBtn = event.target.closest('[data-quick-log]');
    if (quickLogBtn) {
      const prefillMovie = {
        tmdbId: Number(quickLogBtn.dataset.quickLog),
        title: quickLogBtn.dataset.movieTitle || '',
        releaseYear: quickLogBtn.dataset.movieYear === 'N/A' ? '' : (quickLogBtn.dataset.movieYear || ''),
        posterPath: quickLogBtn.dataset.moviePoster || '',
      };
      if (dom.detailDialog.open) {
        closeDialogCleanly(dom.detailDialog);
      }
      openDiaryFormModal({ prefillMovie });
      return;
    }

    const recentBtn = event.target.closest('[data-recent-query]');
    if (recentBtn) {
      const q = recentBtn.dataset.recentQuery;
      dom.searchInput.value = q;
      state.search.query = q;
      runSearch({ append: false, recordHistory: true });
      return;
    }

    if (event.target.id === 'clear-recent-btn') {
      clearRecentSearches();
      renderRecentSearches();
      return;
    }

    if (event.target.id === 'detail-back-btn') {
      if (state.modalHistory.length > 1) {
        state.modalHistory.pop();
        const prev = state.modalHistory[state.modalHistory.length - 1];
        if (prev.type === 'movie') {
          openMovieModal(prev.id, { pushHistory: false });
        } else {
          openPersonModal(prev.id, { pushHistory: false });
        }
      }
      return;
    }

    const creditFilterBtn = event.target.closest('[data-credit-filter]');
    if (creditFilterBtn && dom.detailDialogBody._personRecord) {
      const filter = creditFilterBtn.dataset.creditFilter;
      dom.detailDialogBody.querySelectorAll('[data-credit-filter]').forEach((btn) => {
        btn.classList.toggle('is-active', btn === creditFilterBtn);
      });
      const container = document.getElementById('person-filmography-container');
      if (container) {
        container.innerHTML = renderPersonCredits(dom.detailDialogBody._personRecord, filter);
      }
    }
  });

  // Trending feed pills
  dom.feedButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.trending.feed = btn.dataset.feed;
      state.trending.genreId = null;
      state.trending.genreName = '';
      dom.feedButtons.forEach((item) => item.classList.toggle('is-active', item === btn));
      renderGenreStrip();
      fetchTrendingFeed({ append: false });
    });
  });

  // Genre filter chips
  dom.genreStrip.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-genre-id]');
    if (!chip) return;
    const rawId = chip.dataset.genreId;
    state.trending.genreId = rawId ? Number(rawId) : null;
    state.trending.genreName = chip.dataset.genreName || '';
    renderGenreStrip();
    fetchTrendingFeed({ append: false });
  });

  dom.trendingLoadMore.addEventListener('click', () => {
    fetchTrendingFeed({ append: true });
  });

  // Search events
  dom.searchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    window.clearTimeout(state.search.debounceTimer);
    state.search.query = dom.searchInput.value;
    runSearch({ append: false, recordHistory: true });
  });

  dom.searchInput.addEventListener('input', () => {
    state.search.query = dom.searchInput.value;
    dom.searchClearBtn.hidden = state.search.query.trim().length === 0;
    window.clearTimeout(state.search.debounceTimer);
    state.search.debounceTimer = window.setTimeout(() => {
      runSearch({ append: false, recordHistory: false });
    }, 380);
  });

  dom.searchClearBtn.addEventListener('click', () => {
    dom.searchInput.value = '';
    state.search.query = '';
    runSearch({ append: false, recordHistory: false });
    dom.searchInput.focus();
  });

  dom.scopeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.search.scope = btn.dataset.scope;
      dom.scopeButtons.forEach((item) => item.classList.toggle('is-active', item === btn));
      if (state.search.query.trim()) {
        runSearch({ append: false, recordHistory: true });
      }
    });
  });

  dom.searchLoadMore.addEventListener('click', () => {
    runSearch({ append: true, recordHistory: false });
  });

  // Diary controls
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
    handleImportDiary(file);
  });

  dom.diaryFilterInput.addEventListener('input', () => {
    state.diary.query = dom.diaryFilterInput.value;
    renderDiaryView();
  });

  dom.diaryRatingFilter.addEventListener('change', () => {
    state.diary.ratingFilter = dom.diaryRatingFilter.value;
    renderDiaryView();
  });

  dom.diarySortSelect.addEventListener('change', () => {
    state.diary.sortBy = dom.diarySortSelect.value;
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
      state.diary.pendingDeleteId = reqDeleteBtn.dataset.requestDelete;
      renderDiaryView();
      return;
    }

    const cancelDeleteBtn = event.target.closest('[data-cancel-delete]');
    if (cancelDeleteBtn) {
      state.diary.pendingDeleteId = null;
      renderDiaryView();
      return;
    }

    const confirmDeleteBtn = event.target.closest('[data-confirm-delete]');
    if (confirmDeleteBtn) {
      deleteDiaryEntry(confirmDeleteBtn.dataset.confirmDelete);
      state.diary.pendingDeleteId = null;
      refreshActiveViewsAfterDiaryChange();
      showToast('Diary entry removed.', 'info');
    }
  });

  // Diary modal interactions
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

  dom.diaryLookupBtn.addEventListener('click', runDiaryTmdbLookup);

  dom.diaryLookupResults.addEventListener('click', (event) => {
    const option = event.target.closest('[data-pick-tmdb-id]');
    if (!option) return;
    const tmdbId = Number(option.dataset.pickTmdbId);
    const title = option.dataset.pickTitle;
    const releaseYear = option.dataset.pickYear === 'N/A' ? '' : option.dataset.pickYear;
    const posterPath = option.dataset.pickPoster || '';

    dom.diaryTmdbId.value = String(tmdbId);
    dom.diaryTitleInput.value = title;
    dom.diaryReleaseYear.value = releaseYear;
    dom.diaryPosterPath.value = posterPath;
    dom.diaryLookupResults.hidden = true;
    updateSelectedMoviePreview({ title, releaseYear, posterPath, tmdbId });
  });

  dom.diarySelectedPreview.addEventListener('click', (event) => {
    if (event.target.id !== 'clear-linked-movie') return;
    dom.diaryTmdbId.value = '';
    dom.diaryPosterPath.value = '';
    dom.diaryReleaseYear.value = '';
    dom.diarySelectedPreview.hidden = true;
    dom.diarySelectedPreview.innerHTML = '';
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
    refreshActiveViewsAfterDiaryChange();
    showToast(
      dom.diaryEntryId.value ? `Updated "${saved.title}" in your diary.` : `Logged "${saved.title}" to your diary.`,
      'success',
    );
  });

  // Close dialogs on backdrop click
  [dom.detailDialog, dom.diaryDialog].forEach((dialogEl) => {
    dialogEl.addEventListener('click', (event) => {
      if (event.target === dialogEl) {
        closeDialogCleanly(dialogEl);
      }
    });
  });

  // Browser Back / Forward support via History API
  window.addEventListener('popstate', () => {
    const route = parseRouteFromHash();
    if (route.tab === 'search') {
      state.search.query = route.q;
      state.search.scope = route.scope;
      dom.searchInput.value = route.q;
      dom.scopeButtons.forEach((btn) => btn.classList.toggle('is-active', btn.dataset.scope === route.scope));
    }
    navigateToTab(route.tab, { pushHistory: false });
    if (route.tab === 'search' && route.q) {
      runSearch({ append: false, recordHistory: false });
    }
  });
}

function init() {
  bindEvents();
  updateDiaryCountPill();

  const initialRoute = parseRouteFromHash();
  if (initialRoute.tab === 'search') {
    state.search.query = initialRoute.q;
    state.search.scope = initialRoute.scope;
    dom.searchInput.value = initialRoute.q;
    dom.scopeButtons.forEach((btn) => btn.classList.toggle('is-active', btn.dataset.scope === initialRoute.scope));
  }

  navigateToTab(initialRoute.tab, { pushHistory: false });
  if (initialRoute.tab === 'search' && initialRoute.q) {
    runSearch({ append: false, recordHistory: false });
  }
}

init();
