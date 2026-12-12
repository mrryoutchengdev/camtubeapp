import { useSyncExternalStore } from 'react';

export interface WatchProgressEntry {
  currentTime: number;
  duration: number;
  progress: number; // 0..100
  updatedAt: number;
}

const STORAGE_KEY = 'camtube_watch_progress_v1';
const MAX_STORED_ENTRIES = 300;
const PERSIST_THROTTLE_MS = 2500;

type Listener = () => void;

const listeners = new Set<Listener>();
let storeMap: Record<string, WatchProgressEntry> = loadInitialStore();
let lastPersistedAt = 0;
let pendingPersistTimer: number | null = null;

function loadInitialStore(): Record<string, WatchProgressEntry> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const cleaned: Record<string, WatchProgressEntry> = {};
    for (const [id, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (!id || !entry || typeof entry !== 'object') continue;
      const e = entry as Partial<WatchProgressEntry>;
      const progress = Number(e.progress);
      const currentTime = Number(e.currentTime);
      const duration = Number(e.duration);
      const updatedAt = Number(e.updatedAt) || Date.now();
      if (
        Number.isFinite(progress) &&
        progress > 0 &&
        progress <= 100 &&
        Number.isFinite(currentTime) &&
        currentTime >= 0 &&
        Number.isFinite(duration) &&
        duration > 0
      ) {
        cleaned[id] = { currentTime, duration, progress, updatedAt };
      }
    }
    return cleaned;
  } catch {
    return {};
  }
}

function flushToStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    const entries = Object.entries(storeMap);
    if (entries.length > MAX_STORED_ENTRIES) {
      entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
      storeMap = Object.fromEntries(entries.slice(0, MAX_STORED_ENTRIES));
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(storeMap));
    lastPersistedAt = Date.now();
  } catch {
    // Ignore quota or storage restriction errors
  }
}

function schedulePersist(force = false): void {
  if (typeof window === 'undefined') return;
  if (force || Date.now() - lastPersistedAt >= PERSIST_THROTTLE_MS) {
    if (pendingPersistTimer !== null) {
      window.clearTimeout(pendingPersistTimer);
      pendingPersistTimer = null;
    }
    flushToStorage();
    return;
  }
  if (pendingPersistTimer === null) {
    pendingPersistTimer = window.setTimeout(() => {
      pendingPersistTimer = null;
      flushToStorage();
    }, PERSIST_THROTTLE_MS);
  }
}

function emitChange(): void {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  });
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Records playback watch progress for a video so every thumbnail displays a
 * YouTube-style red progress bar along the bottom edge.
 */
export function recordWatchProgress(
  videoId: string | undefined | null,
  currentTime: number,
  duration: number,
  options?: { force?: boolean; completed?: boolean }
): void {
  if (!videoId || typeof videoId !== 'string') return;
  const cleanId = videoId.trim();
  if (!cleanId) return;

  const isCompleted = Boolean(options?.completed);
  if (!isCompleted && (!Number.isFinite(duration) || duration < 5)) return;
  if (!isCompleted && (!Number.isFinite(currentTime) || currentTime < 1)) return;

  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 100;
  const safeTime = isCompleted
    ? safeDuration
    : Math.max(0, Math.min(safeDuration, currentTime));
  const rawPercent = isCompleted ? 100 : (safeTime / safeDuration) * 100;
  // Snap near-complete playback to a full 100% bar cleanly
  const snappedPercent =
    isCompleted || rawPercent >= 96 || safeDuration - safeTime <= 2
      ? 100
      : Math.max(1, Math.round(rawPercent));

  const prev = storeMap[cleanId];
  const progressChanged = !prev || prev.progress !== snappedPercent;
  const timeDelta = prev ? Math.abs(prev.currentTime - safeTime) : Infinity;

  if (!progressChanged && timeDelta < 2 && !options?.force && !isCompleted) {
    return;
  }

  storeMap = {
    ...storeMap,
    [cleanId]: {
      currentTime: safeTime,
      duration: safeDuration,
      progress: snappedPercent,
      updatedAt: Date.now(),
    },
  };

  if (progressChanged) {
    emitChange();
  }
  schedulePersist(Boolean(options?.force || isCompleted));
}

export function getWatchProgressEntry(
  videoId: string | undefined | null
): WatchProgressEntry | null {
  if (!videoId) return null;
  return storeMap[videoId] ?? null;
}

export function getWatchProgress(videoId: string | undefined | null): number {
  if (!videoId) return 0;
  return storeMap[videoId]?.progress ?? 0;
}

export function flushWatchProgress(): void {
  if (pendingPersistTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(pendingPersistTimer);
    pendingPersistTimer = null;
  }
  flushToStorage();
}

export function clearWatchProgress(videoId?: string): void {
  if (!videoId) {
    if (Object.keys(storeMap).length === 0) return;
    storeMap = {};
    emitChange();
    schedulePersist(true);
    return;
  }
  if (!(videoId in storeMap)) return;
  const next = { ...storeMap };
  delete next[videoId];
  storeMap = next;
  emitChange();
  schedulePersist(true);
}

/**
 * Reactive hook returning watched percentage (0..100) for a given videoId.
 */
export function useWatchProgress(videoId: string | undefined | null): number {
  return useSyncExternalStore(
    subscribe,
    () => (videoId ? storeMap[videoId]?.progress ?? 0 : 0),
    () => 0
  );
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushWatchProgress);
  window.addEventListener('beforeunload', flushWatchProgress);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      flushWatchProgress();
    }
  });
}
