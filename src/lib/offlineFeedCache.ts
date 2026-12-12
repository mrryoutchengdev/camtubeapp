/**
 * Persistent Offline Feed & Channel Snapshot Cache (IndexedDB + LocalStorage)
 * ---------------------------------------------------------------------------
 * Stores recently loaded Home feeds (by category), Shorts, and Channel pages
 * without short TTL expiry so CamTubeApp remains populated and browsable even
 * when opened completely offline.
 */

import type { ChannelFullResponse, VideoCategory, YouTubeVideo } from '../types.ts';

const DB_NAME = 'camtube_offline_feed_v1';
const DB_VERSION = 1;
const STORE_NAME = 'snapshots';

const LS_HOME_KEY = 'camtube_offline_home_snapshot_v1';
const LS_SHORTS_KEY = 'camtube_offline_shorts_snapshot_v1';

const MAX_HOME_VIDEOS = 120;
const MAX_CATEGORY_VIDEOS = 60;
const MAX_SHORTS_VIDEOS = 60;

let dbPromise: Promise<IDBDatabase | null> | null = null;
const memorySnapshots = new Map<string, unknown>();

function openFeedDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function putSnapshot<T>(key: string, data: T): Promise<void> {
  memorySnapshots.set(key, data);
  const db = await openFeedDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put({ key, data, updatedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function getSnapshot<T>(key: string): Promise<T | null> {
  if (memorySnapshots.has(key)) {
    return memorySnapshots.get(key) as T;
  }
  const db = await openFeedDb();
  if (!db) return null;
  const result = await new Promise<T | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => {
        const row = req.result as { key: string; data: T } | undefined;
        resolve(row?.data ?? null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  if (result !== null) {
    memorySnapshots.set(key, result);
  }
  return result;
}

function dedupeVideos(items: YouTubeVideo[], maxItems: number): YouTubeVideo[] {
  const seen = new Set<string>();
  const out: YouTubeVideo[] = [];
  for (const item of items) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
    if (out.length >= maxItems) break;
  }
  return out;
}

function readLocalStorageVideos(key: string): YouTubeVideo[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as YouTubeVideo[]) : [];
  } catch {
    return [];
  }
}

function writeLocalStorageVideos(key: string, items: YouTubeVideo[], limit: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(items.slice(0, limit)));
  } catch {
    // Ignore quota failures
  }
}

export async function saveOfflineHomeFeedSnapshot(
  category: VideoCategory,
  videos: YouTubeVideo[]
): Promise<void> {
  if (!Array.isArray(videos) || videos.length === 0) return;

  const existingAll =
    (await getSnapshot<YouTubeVideo[]>('home:all')) ?? readLocalStorageVideos(LS_HOME_KEY);
  const mergedAll = dedupeVideos([...videos, ...existingAll], MAX_HOME_VIDEOS);
  writeLocalStorageVideos(LS_HOME_KEY, mergedAll, 48);
  await putSnapshot('home:all', mergedAll);

  if (category !== 'all') {
    const catKey = `home:cat:${category}`;
    const existingCat = (await getSnapshot<YouTubeVideo[]>(catKey)) ?? [];
    const mergedCat = dedupeVideos([...videos, ...existingCat], MAX_CATEGORY_VIDEOS);
    await putSnapshot(catKey, mergedCat);
  }
}

export async function loadOfflineHomeFeedSnapshot(
  category: VideoCategory,
  query = ''
): Promise<YouTubeVideo[]> {
  const [catItems, allItems] = await Promise.all([
    category !== 'all' ? getSnapshot<YouTubeVideo[]>(`home:cat:${category}`) : Promise.resolve(null),
    getSnapshot<YouTubeVideo[]>('home:all'),
  ]);

  const fallbackLs = readLocalStorageVideos(LS_HOME_KEY);
  const allPool = dedupeVideos([...(allItems ?? []), ...fallbackLs], MAX_HOME_VIDEOS);

  const trimmed = query.trim().toLowerCase();
  if (trimmed) {
    const terms = trimmed.split(/\s+/).filter(Boolean);
    const matches = allPool.filter((v) => {
      const hay = `${v.title} ${v.titleKm} ${v.channelTitle} ${v.description} ${v.category}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
    if (matches.length > 0) return matches;
    // Partial term match fallback when offline
    const softMatches = allPool.filter((v) => {
      const hay = `${v.title} ${v.titleKm} ${v.channelTitle}`.toLowerCase();
      return terms.some((t) => hay.includes(t));
    });
    return softMatches;
  }

  if (category !== 'all') {
    const exactCat = dedupeVideos(
      [...(catItems ?? []), ...allPool.filter((v) => v.category === category)],
      MAX_CATEGORY_VIDEOS
    );
    if (exactCat.length > 0) return exactCat;
  }

  return allPool;
}

export async function saveOfflineShortsSnapshot(shorts: YouTubeVideo[]): Promise<void> {
  if (!Array.isArray(shorts) || shorts.length === 0) return;
  const existing =
    (await getSnapshot<YouTubeVideo[]>('shorts:all')) ?? readLocalStorageVideos(LS_SHORTS_KEY);
  const merged = dedupeVideos(
    [...shorts.map((s) => ({ ...s, isShort: true })), ...existing],
    MAX_SHORTS_VIDEOS
  );
  writeLocalStorageVideos(LS_SHORTS_KEY, merged, 36);
  await putSnapshot('shorts:all', merged);
}

export async function loadOfflineShortsSnapshot(): Promise<YouTubeVideo[]> {
  const fromIdb = await getSnapshot<YouTubeVideo[]>('shorts:all');
  const fromLs = readLocalStorageVideos(LS_SHORTS_KEY);
  return dedupeVideos([...(fromIdb ?? []), ...fromLs], MAX_SHORTS_VIDEOS);
}

export async function saveOfflineChannelSnapshot(
  channelId: string,
  payload: ChannelFullResponse
): Promise<void> {
  if (!channelId || !payload) return;
  await putSnapshot(`channel:${channelId}`, payload);
}

export async function loadOfflineChannelSnapshot(
  channelId: string
): Promise<ChannelFullResponse | null> {
  if (!channelId) return null;
  return getSnapshot<ChannelFullResponse>(`channel:${channelId}`);
}
