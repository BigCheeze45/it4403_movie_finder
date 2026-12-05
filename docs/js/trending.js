import {
  discoverMoviesByGenre,
  getImageUrl,
  getMovieFeed,
  getMovieGenres,
  getTrendingMovies,
} from './api.js';
import { escapeHtml, starIcon } from './icons.js';
import { findEntryByTmdbId, getLoggedTmdbIdSet } from './storage.js';
import { createMovieCard, formatYear, renderSkeletonCards, setBanner } from './utils.js';

const FEED_LABELS = {
  trending_week: { title: 'Trending This Week', subtitle: 'Most talked-about films over the past 7 days' },
  popular: { title: 'Popular Movies', subtitle: 'Currently popular releases on TMDB' },
  top_rated: { title: 'Top Rated Classics', subtitle: 'Highest-rated feature films on TMDB' },
  now_playing: { title: 'Now Playing', subtitle: 'Films currently screening in theaters' },
};

const trendingState = {
  feed: 'trending_week',
  genreId: null,
  genreName: '',
  page: 1,
  totalPages: 1,
  items: [],
  genres: [],
  loading: false,
  initialized: false,
  abortController: null,
};

const dom = {
  trendingHero: document.getElementById('trending-hero'),
  trendingHeading: document.getElementById('trending-heading'),
  trendingSubheading: document.getElementById('trending-subheading'),
  feedButtons: Array.from(document.querySelectorAll('[data-feed]')),
  genreStrip: document.getElementById('genre-strip'),
  trendingStatus: document.getElementById('trending-status'),
  trendingGrid: document.getElementById('trending-grid'),
  trendingLoadMore: document.getElementById('trending-load-more'),
};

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
  const { genres, genreId } = trendingState;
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
  if (trendingState.genreId) {
    dom.trendingHeading.textContent = `${trendingState.genreName} Movies`;
    dom.trendingSubheading.textContent = 'Sorted by current popularity on TMDB';
    return;
  }
  const meta = FEED_LABELS[trendingState.feed] || FEED_LABELS.trending_week;
  dom.trendingHeading.textContent = meta.title;
  dom.trendingSubheading.textContent = meta.subtitle;
}

export function renderTrendingGrid() {
  const loggedIds = getLoggedTmdbIdSet();
  const items = trendingState.items;

  if (!items.length) {
    dom.trendingHero.innerHTML = '';
    dom.trendingGrid.innerHTML = '<div class="empty-state"><h3>No films found</h3><p>Try choosing another discovery feed or genre filter.</p></div>';
    dom.trendingLoadMore.hidden = true;
    return;
  }

  renderTrendingHero(items[0]);

  const fragment = document.createDocumentFragment();
  items.slice(1).forEach((movie) => {
    fragment.appendChild(createMovieCard(movie, loggedIds));
  });
  dom.trendingGrid.replaceChildren(fragment);

  const hasMore = trendingState.page < trendingState.totalPages;
  dom.trendingLoadMore.hidden = !hasMore;
  dom.trendingLoadMore.disabled = trendingState.loading;
  dom.trendingLoadMore.textContent = trendingState.loading ? 'Loading...' : 'Load More Films';
}

function dedupeMoviesById(movies) {
  const seenIds = new Set();
  return movies.filter((movie) => {
    const id = movie?.id;
    if (id === undefined || id === null || seenIds.has(id)) {
      return false;
    }
    seenIds.add(id);
    return true;
  });
}

async function fetchTrendingFeed({ append = false } = {}) {
  if (trendingState.abortController) {
    trendingState.abortController.abort();
  }
  const controller = new AbortController();
  trendingState.abortController = controller;
  trendingState.loading = true;
  setBanner(dom.trendingStatus, '');

  const targetPage = append ? trendingState.page + 1 : 1;
  if (!append) {
    renderSkeletonCards(dom.trendingGrid, 12);
    dom.trendingLoadMore.hidden = true;
  } else {
    dom.trendingLoadMore.disabled = true;
    dom.trendingLoadMore.textContent = 'Loading...';
  }

  try {
    let response;
    if (trendingState.genreId) {
      response = await discoverMoviesByGenre(trendingState.genreId, targetPage, controller.signal);
    } else if (trendingState.feed === 'trending_week') {
      response = await getTrendingMovies('week', targetPage, controller.signal);
    } else {
      response = await getMovieFeed(trendingState.feed, targetPage, controller.signal);
    }

    const results = Array.isArray(response.results) ? response.results : [];
    trendingState.page = response.page || targetPage;
    trendingState.totalPages = Math.min(response.total_pages || 1, 20);
    const combined = append ? [...trendingState.items, ...results] : results;
    trendingState.items = dedupeMoviesById(combined);
    trendingState.loading = false;
    updateTrendingHeadings();
    renderTrendingGrid();
  } catch (err) {
    if (err.name === 'AbortError') return;
    trendingState.loading = false;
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
  trendingState.initialized = true;
  fetchTrendingFeed({ append: false });

  try {
    const genreRes = await getMovieGenres();
    if (Array.isArray(genreRes.genres)) {
      trendingState.genres = genreRes.genres;
      renderGenreStrip();
    }
  } catch {
    // Genres are progressive enhancement; feed still works if genre fetch fails
  }
}

export function ensureTrendingLoaded() {
  if (!trendingState.initialized) {
    loadTrendingInitial();
  }
}

export function refreshTrendingIfPopulated() {
  if (trendingState.items.length) {
    renderTrendingGrid();
  }
}

export function bindTrendingEvents() {
  dom.feedButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      trendingState.feed = btn.dataset.feed;
      trendingState.genreId = null;
      trendingState.genreName = '';
      dom.feedButtons.forEach((item) => item.classList.toggle('is-active', item === btn));
      renderGenreStrip();
      fetchTrendingFeed({ append: false });
    });
  });

  dom.genreStrip.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-genre-id]');
    if (!chip) return;
    const rawId = chip.dataset.genreId;
    trendingState.genreId = rawId ? Number(rawId) : null;
    trendingState.genreName = chip.dataset.genreName || '';
    renderGenreStrip();
    fetchTrendingFeed({ append: false });
  });

  dom.trendingLoadMore.addEventListener('click', () => {
    fetchTrendingFeed({ append: true });
  });
}
