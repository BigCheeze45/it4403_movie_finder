const PROXY_BASE = 'https://moviefinder.bigcheeze.app/';
const TMDB_API_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p';
const CACHE_PREFIX = 'mf_api_cache_v1:';
const CACHE_TTL_MS = 10 * 60 * 1000;

const memoryCache = new Map();

export function buildTmdbUrl(endpointPath, params = {}) {
  const normalizedPath = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`;
  const tmdbUrl = new URL(`${TMDB_API_BASE}${normalizedPath}`);

  if (!Object.prototype.hasOwnProperty.call(params, 'language')) {
    tmdbUrl.searchParams.set('language', 'en-US');
  }

  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      tmdbUrl.searchParams.set(key, String(value));
    }
  });

  return tmdbUrl.toString();
}

export function buildProxyUrl(tmdbEndpointUrl) {
  return `${PROXY_BASE}?url=${encodeURIComponent(tmdbEndpointUrl)}`;
}

function readCache(key) {
  const now = Date.now();
  const inMemory = memoryCache.get(key);
  if (inMemory && now - inMemory.timestamp < CACHE_TTL_MS) {
    return inMemory.data;
  }

  try {
    const raw = sessionStorage.getItem(`${CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (now - parsed.timestamp < CACHE_TTL_MS) {
      memoryCache.set(key, parsed);
      return parsed.data;
    }
    sessionStorage.removeItem(`${CACHE_PREFIX}${key}`);
  } catch {
    // Ignore storage quota or serialization errors
  }

  return null;
}

function writeCache(key, data) {
  const entry = { timestamp: Date.now(), data };
  memoryCache.set(key, entry);
  try {
    sessionStorage.setItem(`${CACHE_PREFIX}${key}`, JSON.stringify(entry));
  } catch {
    // Ignore sessionStorage quota issues
  }
}

export async function tmdbRequest(endpointPath, params = {}, { signal, skipCache = false } = {}) {
  const tmdbUrl = buildTmdbUrl(endpointPath, params);
  if (!skipCache) {
    const cached = readCache(tmdbUrl);
    if (cached) return cached;
  }

  if (signal?.aborted) {
    throw new DOMException('The operation was aborted.', 'AbortError');
  }

  const proxyUrl = buildProxyUrl(tmdbUrl);
  const data = await new Promise((resolve, reject) => {
    let jqXhr = null;
    const onAbort = () => {
      jqXhr?.abort();
    };

    jqXhr = $.ajax({
      url: proxyUrl,
      method: 'GET',
      dataType: 'json',
      headers: {
        Accept: 'application/json',
      },
    });

    signal?.addEventListener('abort', onAbort, { once: true });

    jqXhr
      .done((response) => {
        resolve(response);
      })
      .fail((xhr, textStatus, errorThrown) => {
        if (textStatus === 'abort' || signal?.aborted) {
          reject(new DOMException('The operation was aborted.', 'AbortError'));
          return;
        }

        let details = xhr.status ? `HTTP ${xhr.status}` : (errorThrown || textStatus || 'Network error');
        let errBody = xhr.responseJSON;
        if (!errBody && xhr.responseText) {
          try {
            errBody = JSON.parse(xhr.responseText);
          } catch {
            // Keep status code message
          }
        }
        if (errBody && (errBody.status_message || errBody.error)) {
          details = errBody.status_message || errBody.error;
        }

        const err = new Error(`TMDB proxy request failed: ${details}`);
        err.status = xhr.status;
        reject(err);
      })
      .always(() => {
        signal?.removeEventListener('abort', onAbort);
      });
  });

  writeCache(tmdbUrl, data);
  return data;
}

export function getImageUrl(path, size = 'w500') {
  if (!path) return null;
  return `${TMDB_IMAGE_BASE}/${size}${path}`;
}

export function getTrendingMovies(timeWindow = 'day', page = 1, signal) {
  return tmdbRequest(`/trending/movie/${timeWindow}`, { page }, { signal });
}

export function getMovieFeed(category = 'popular', page = 1, signal) {
  return tmdbRequest(`/movie/${category}`, { page }, { signal });
}

export function discoverMoviesByGenre(genreId, page = 1, signal) {
  return tmdbRequest(
    '/discover/movie',
    {
      with_genres: genreId,
      sort_by: 'popularity.desc',
      include_adult: 'false',
      page,
    },
    { signal },
  );
}

export function getMovieGenres(signal) {
  return tmdbRequest('/genre/movie/list', {}, { signal });
}

export function searchTmdb(scope, query, page = 1, signal) {
  const endpointMap = {
    multi: '/search/multi',
    movie: '/search/movie',
    person: '/search/person',
  };
  const endpoint = endpointMap[scope] || '/search/multi';
  return tmdbRequest(
    endpoint,
    {
      query,
      include_adult: 'false',
      page,
    },
    { signal },
  );
}

export function getMovieDetails(movieId, signal) {
  return tmdbRequest(
    `/movie/${movieId}`,
    {
      append_to_response: 'credits,videos',
    },
    { signal },
  );
}

export function getPersonDetails(personId, signal) {
  return tmdbRequest(
    `/person/${personId}`,
    {
      append_to_response: 'movie_credits',
    },
    { signal },
  );
}
