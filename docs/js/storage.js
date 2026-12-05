const DIARY_STORAGE_KEY = 'movie_finder_diary_v1';
const RECENT_SEARCHES_KEY = 'movie_finder_recent_searches_v1';
const MAX_RECENT_SEARCHES = 8;

function generateId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `entry_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function getTodayIsoDate() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function loadDiaryEntries() {
  try {
    const raw = localStorage.getItem(DIARY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveDiaryEntries(entries) {
  try {
    localStorage.setItem(DIARY_STORAGE_KEY, JSON.stringify(entries));
    return true;
  } catch {
    return false;
  }
}

export function upsertDiaryEntry(payload) {
  const entries = loadDiaryEntries();
  const nowIso = new Date().toISOString();

  const normalizedTags = Array.isArray(payload.tags)
    ? payload.tags
    : String(payload.tags || '')
      .split(',')
      .map((tag) => tag.trim())
      .filter(Boolean);

  if (payload.id) {
    const index = entries.findIndex((item) => item.id === payload.id);
    if (index !== -1) {
      entries[index] = {
        ...entries[index],
        ...payload,
        tags: normalizedTags,
        rating: Number(payload.rating) || 3,
        rewatch: Boolean(payload.rewatch),
        updatedAt: nowIso,
      };
      saveDiaryEntries(entries);
      return entries[index];
    }
  }

  const newEntry = {
    id: generateId(),
    tmdbId: payload.tmdbId ? Number(payload.tmdbId) : null,
    title: String(payload.title || '').trim(),
    releaseYear: payload.releaseYear ? String(payload.releaseYear) : '',
    posterPath: payload.posterPath || '',
    watchedDate: payload.watchedDate || getTodayIsoDate(),
    rating: Number(payload.rating) || 3,
    rewatch: Boolean(payload.rewatch),
    tags: normalizedTags,
    notes: String(payload.notes || '').trim(),
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  entries.unshift(newEntry);
  saveDiaryEntries(entries);
  return newEntry;
}

export function deleteDiaryEntry(entryId) {
  const entries = loadDiaryEntries();
  const filtered = entries.filter((item) => item.id !== entryId);
  saveDiaryEntries(filtered);
  return filtered;
}

export function findEntryByTmdbId(tmdbId) {
  if (!tmdbId) return null;
  const numericId = Number(tmdbId);
  return loadDiaryEntries().find((item) => Number(item.tmdbId) === numericId) || null;
}

export function getLoggedTmdbIdSet() {
  const ids = new Set();
  loadDiaryEntries().forEach((item) => {
    if (item.tmdbId) {
      ids.add(Number(item.tmdbId));
    }
  });
  return ids;
}

export function computeDiaryStats(entries) {
  const total = entries.length;
  if (total === 0) {
    return {
      total: 0,
      avgRating: null,
      watchedThisMonth: 0,
      rewatches: 0,
    };
  }

  const now = new Date();
  const currentMonthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  let ratingSum = 0;
  let watchedThisMonth = 0;
  let rewatches = 0;

  entries.forEach((entry) => {
    ratingSum += Number(entry.rating) || 0;
    if (entry.watchedDate && entry.watchedDate.startsWith(currentMonthPrefix)) {
      watchedThisMonth += 1;
    }
    if (entry.rewatch) {
      rewatches += 1;
    }
  });

  return {
    total,
    avgRating: (ratingSum / total).toFixed(1),
    watchedThisMonth,
    rewatches,
  };
}

export function filterAndSortEntries(entries, { query = '', ratingFilter = 'all', sortBy = 'date_desc' } = {}) {
  const normalizedQuery = query.trim().toLowerCase();

  const filtered = entries.filter((entry) => {
    if (ratingFilter === 'rewatch' && !entry.rewatch) return false;
    if (ratingFilter === '4' && Number(entry.rating) < 4) return false;
    if (ratingFilter === '3' && Number(entry.rating) < 3) return false;

    if (!normalizedQuery) return true;
    const haystack = [
      entry.title,
      entry.notes,
      entry.releaseYear,
      ...(Array.isArray(entry.tags) ? entry.tags : []),
    ]
      .join(' ')
      .toLowerCase();

    return haystack.includes(normalizedQuery);
  });

  return filtered.sort((a, b) => {
    switch (sortBy) {
      case 'date_asc':
        return (a.watchedDate || '').localeCompare(b.watchedDate || '');
      case 'rating_desc':
        return (Number(b.rating) || 0) - (Number(a.rating) || 0);
      case 'rating_asc':
        return (Number(a.rating) || 0) - (Number(b.rating) || 0);
      case 'title_asc':
        return (a.title || '').localeCompare(b.title || '');
      case 'date_desc':
      default:
        return (b.watchedDate || '').localeCompare(a.watchedDate || '') ||
          (b.createdAt || '').localeCompare(a.createdAt || '');
    }
  });
}

export function loadSampleDiaryEntries() {
  const existing = loadDiaryEntries();
  if (existing.length > 0) return existing;

  const today = getTodayIsoDate();
  const sampleEntries = [
    {
      id: generateId(),
      tmdbId: 693134,
      title: 'Dune: Part Two',
      releaseYear: '2024',
      posterPath: '/1pdfLvkbY9ohJlCjQH2CZjjYVvJ.jpg',
      watchedDate: today,
      rating: 4.5,
      rewatch: false,
      tags: ['imax', 'sci-fi', 'score'],
      notes: 'Massive scale and sound design. Hans Zimmer score paired with Greig Fraser cinematography gives every desert sequence real weight.',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    {
      id: generateId(),
      tmdbId: 27205,
      title: 'Inception',
      releaseYear: '2010',
      posterPath: '/oYuLEt3zVCKq57qu2F8dT7NIa6f.jpg',
      watchedDate: '2026-11-18',
      rating: 5,
      rewatch: true,
      tags: ['thriller', 'heist', 'nolan'],
      notes: 'Still remarkably tight pacing across nested timelines. Every cross-cut in the final act lands with clarity.',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ];

  saveDiaryEntries(sampleEntries);
  return sampleEntries;
}

export function importDiaryEntriesFromJson(jsonText) {
  const parsed = JSON.parse(jsonText);
  if (!Array.isArray(parsed)) {
    throw new Error('Expected a JSON array of diary entries.');
  }

  const existing = loadDiaryEntries();
  const existingIds = new Set(existing.map((e) => e.id));
  const imported = [];

  parsed.forEach((raw) => {
    if (!raw || typeof raw.title !== 'string' || !raw.title.trim()) return;
    const id = raw.id && !existingIds.has(raw.id) ? String(raw.id) : generateId();
    existingIds.add(id);

    imported.push({
      id,
      tmdbId: raw.tmdbId ? Number(raw.tmdbId) : null,
      title: raw.title.trim(),
      releaseYear: raw.releaseYear ? String(raw.releaseYear) : '',
      posterPath: raw.posterPath ? String(raw.posterPath) : '',
      watchedDate: raw.watchedDate || getTodayIsoDate(),
      rating: Math.min(5, Math.max(0.5, Number(raw.rating) || 3)),
      rewatch: Boolean(raw.rewatch),
      tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
      notes: raw.notes ? String(raw.notes) : '',
      createdAt: raw.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  });

  const merged = [...imported, ...existing];
  saveDiaryEntries(merged);
  return imported.length;
}

export function loadRecentSearches() {
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveRecentSearch(query) {
  const trimmed = String(query || '').trim();
  if (!trimmed) return loadRecentSearches();

  const existing = loadRecentSearches().filter(
    (item) => item.toLowerCase() !== trimmed.toLowerCase(),
  );
  const updated = [trimmed, ...existing].slice(0, MAX_RECENT_SEARCHES);
  try {
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage quota issues
  }
  return updated;
}

export function clearRecentSearches() {
  try {
    localStorage.removeItem(RECENT_SEARCHES_KEY);
  } catch {
    // Ignore storage issues
  }
  return [];
}
