import { getInMemoryOAuthToken } from './firebase.ts';
import { isNativeOrWebViewEnvironment } from './localProfile.ts';

export type OfflineActionType =
  | 'rate_video'
  | 'save_interaction'
  | 'subscribe_channel'
  | 'unsubscribe_channel'
  | 'save_subscription'
  | 'remove_subscription'
  | 'watch_later_add'
  | 'watch_later_remove'
  | 'post_comment'
  | 'delete_comment'
  | 'watch_history_add'
  | 'watch_history_remove'
  | 'watch_history_clear'
  | 'search_history_add'
  | 'search_history_remove'
  | 'search_history_clear'
  | 'playlist_create'
  | 'playlist_update'
  | 'playlist_delete'
  | 'playlist_item_add'
  | 'playlist_item_update'
  | 'playlist_item_remove';

export interface QueuedOfflineAction {
  id: string;
  actionType: OfflineActionType;
  dedupeKey?: string;
  url: string;
  method: 'POST' | 'PATCH' | 'DELETE';
  headers: Record<string, string>;
  body?: string;
  attachYouTubeToken?: boolean;
  createdAt: number;
  retryCount: number;
  lastError?: string;
}

export interface OfflineQueueSnapshot {
  pendingCount: number;
  isSyncing: boolean;
  lastSyncedAt: number | null;
  lastSyncedCount: number;
}

export interface FlushOfflineQueueResult {
  syncedCount: number;
  remainingCount: number;
  failedCount: number;
}

const DB_NAME = 'camtube_offline_queue_db';
const DB_VERSION = 1;
const STORE_NAME = 'actions';
const MAX_RETRIES = 8;

type QueueListener = (snapshot: OfflineQueueSnapshot) => void;

const listeners = new Set<QueueListener>();
let activeFlushPromise: Promise<FlushOfflineQueueResult> | null = null;
let autoSyncStarted = false;
let currentSnapshot: OfflineQueueSnapshot = {
  pendingCount: 0,
  isSyncing: false,
  lastSyncedAt: null,
  lastSyncedCount: 0,
};

function makeActionId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `oa_${rand}`;
}

function emitSnapshot(partial?: Partial<OfflineQueueSnapshot>): void {
  if (partial) {
    currentSnapshot = { ...currentSnapshot, ...partial };
  }
  const snap = { ...currentSnapshot };
  for (const listener of listeners) {
    try {
      listener(snap);
    } catch {
      // Ignore subscriber errors
    }
  }
}

function openQueueDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('by_createdAt', 'createdAt', { unique: false });
          store.createIndex('by_dedupeKey', 'dedupeKey', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function sanitizeHeaders(headers?: HeadersInit): {
  cleanHeaders: Record<string, string>;
  attachYouTubeToken: boolean;
} {
  const cleanHeaders: Record<string, string> = {};
  let attachYouTubeToken = false;

  if (!headers) return { cleanHeaders, attachYouTubeToken };

  const entries: Array<[string, string]> =
    headers instanceof Headers
      ? Array.from(headers.entries())
      : Array.isArray(headers)
        ? headers
        : Object.entries(headers);

  for (const [rawKey, value] of entries) {
    const key = rawKey.toLowerCase();
    // Never persist short-lived OAuth tokens in IndexedDB; re-attach from memory on replay
    if (key === 'x-youtube-access-token') {
      attachYouTubeToken = true;
      continue;
    }
    if (key === 'authorization') {
      continue;
    }
    cleanHeaders[rawKey] = String(value);
  }

  return { cleanHeaders, attachYouTubeToken };
}

export async function getPendingOfflineActions(): Promise<QueuedOfflineAction[]> {
  const db = await openQueueDB();
  if (!db) return [];

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (Array.isArray(req.result) ? req.result : []) as QueuedOfflineAction[];
        rows.sort((a, b) => a.createdAt - b.createdAt);
        resolve(rows);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function getPendingOfflineCount(): Promise<number> {
  const actions = await getPendingOfflineActions();
  emitSnapshot({ pendingCount: actions.length });
  return actions.length;
}

export async function enqueueOfflineAction(input: {
  actionType: OfflineActionType;
  dedupeKey?: string;
  url: string;
  method: 'POST' | 'PATCH' | 'DELETE';
  headers?: HeadersInit;
  body?: string;
}): Promise<QueuedOfflineAction | null> {
  const db = await openQueueDB();
  if (!db) return null;

  const { cleanHeaders, attachYouTubeToken } = sanitizeHeaders(input.headers);
  const record: QueuedOfflineAction = {
    id: makeActionId(),
    actionType: input.actionType,
    dedupeKey: input.dedupeKey,
    url: input.url,
    method: input.method,
    headers: cleanHeaders,
    body: input.body,
    attachYouTubeToken,
    createdAt: Date.now(),
    retryCount: 0,
  };

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);

      if (record.dedupeKey) {
        const index = store.index('by_dedupeKey');
        const range = IDBKeyRange.only(record.dedupeKey);
        const cursorReq = index.openCursor(range);
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (cursor) {
            cursor.delete();
            cursor.continue();
          } else {
            store.put(record);
          }
        };
        cursorReq.onerror = () => {
          store.put(record);
        };
      } else {
        store.put(record);
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });

  await getPendingOfflineCount();
  return record;
}

async function deleteOfflineAction(id: string): Promise<void> {
  const db = await openQueueDB();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function updateOfflineAction(action: QueuedOfflineAction): Promise<void> {
  const db = await openQueueDB();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(action);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearOfflineQueue(): Promise<void> {
  const db = await openQueueDB();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });

  emitSnapshot({ pendingCount: 0 });
}

/**
 * Replays all queued offline actions in FIFO order when the browser is online.
 * Safe to call repeatedly; concurrent calls share the active flush promise.
 */
export function flushOfflineQueue(): Promise<FlushOfflineQueueResult> {
  if (activeFlushPromise) return activeFlushPromise;

  activeFlushPromise = (async (): Promise<FlushOfflineQueueResult> => {
    if (typeof window === 'undefined' || isNativeOrWebViewEnvironment()) {
      const remaining = await getPendingOfflineCount();
      return { syncedCount: 0, remainingCount: remaining, failedCount: 0 };
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const remaining = await getPendingOfflineCount();
      return { syncedCount: 0, remainingCount: remaining, failedCount: 0 };
    }

    const actions = await getPendingOfflineActions();
    if (actions.length === 0) {
      emitSnapshot({ pendingCount: 0, isSyncing: false });
      return { syncedCount: 0, remainingCount: 0, failedCount: 0 };
    }

    emitSnapshot({ pendingCount: actions.length, isSyncing: true });

    let syncedCount = 0;
    let failedCount = 0;

    for (const action of actions) {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        break;
      }

      const headers: Record<string, string> = { ...action.headers };
      if (action.attachYouTubeToken) {
        const token = getInMemoryOAuthToken();
        if (token) {
          headers['x-youtube-access-token'] = token;
        }
      }

      try {
        const res = await fetch(action.url, {
          method: action.method,
          headers,
          body: action.body,
        });

        if (res.ok || res.status === 404 || res.status === 409) {
          await deleteOfflineAction(action.id);
          syncedCount += 1;
          continue;
        }

        if (res.status >= 400 && res.status < 500) {
          // Non-retryable client validation error; drop so it doesn't block later actions
          await deleteOfflineAction(action.id);
          failedCount += 1;
          continue;
        }

        // 5xx server error: increment retry count and stop flushing for now
        failedCount += 1;
        const nextRetry = action.retryCount + 1;
        if (nextRetry >= MAX_RETRIES) {
          await deleteOfflineAction(action.id);
        } else {
          await updateOfflineAction({
            ...action,
            retryCount: nextRetry,
            lastError: `HTTP ${res.status}`,
          });
        }
        break;
      } catch (err) {
        // Network still unreachable: keep item queued and abort current flush pass
        failedCount += 1;
        const nextRetry = action.retryCount + 1;
        await updateOfflineAction({
          ...action,
          retryCount: Math.min(nextRetry, MAX_RETRIES),
          lastError: err instanceof Error ? err.message : 'Network error',
        });
        break;
      }
    }

    const remainingActions = await getPendingOfflineActions();
    emitSnapshot({
      pendingCount: remainingActions.length,
      isSyncing: false,
      lastSyncedAt: syncedCount > 0 ? Date.now() : currentSnapshot.lastSyncedAt,
      lastSyncedCount: syncedCount > 0 ? syncedCount : currentSnapshot.lastSyncedCount,
    });

    return {
      syncedCount,
      remainingCount: remainingActions.length,
      failedCount,
    };
  })().finally(() => {
    activeFlushPromise = null;
  });

  return activeFlushPromise;
}

export function getOfflineQueueSnapshot(): OfflineQueueSnapshot {
  return { ...currentSnapshot };
}

export function subscribeOfflineQueue(listener: QueueListener): () => void {
  listeners.add(listener);
  listener({ ...currentSnapshot });
  void getPendingOfflineCount();
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Starts automatic resync listeners (window 'online' + foreground resume + initial check).
 */
export function startOfflineQueueAutoSync(
  onSynced?: (result: FlushOfflineQueueResult) => void
): () => void {
  if (typeof window === 'undefined') return () => {};

  const triggerSync = () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    void flushOfflineQueue().then((result) => {
      if (result.syncedCount > 0 && onSynced) {
        onSynced(result);
      }
    });
  };

  const handleOnline = () => {
    triggerSync();
  };

  const handleVisibility = () => {
    if (document.visibilityState === 'visible') {
      triggerSync();
    }
  };

  window.addEventListener('online', handleOnline);
  document.addEventListener('visibilitychange', handleVisibility);

  // Initial check on mount in case actions were queued before closing the app
  if (!autoSyncStarted) {
    autoSyncStarted = true;
    triggerSync();
  } else {
    void getPendingOfflineCount();
  }

  return () => {
    window.removeEventListener('online', handleOnline);
    document.removeEventListener('visibilitychange', handleVisibility);
    autoSyncStarted = false;
  };
}
