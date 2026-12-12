/**
 * CamTubeApp Multi-Layer Client SWR Cache (L1 Memory + L2 IndexedDB)
 * -------------------------------------------------------------------------
 * Provides instant 0ms perceived loads from L1 RAM and ~2ms persistent hits
 * from IndexedDB across reloads/app restarts, with Stale-While-Revalidate
 * (freshTtlMs + staleTtlMs) and in-flight request deduplication.
 */

interface SwrRecord<T = unknown> {
  key: string;
  data: T;
  savedAt: number;
  freshUntil: number;
  staleUntil: number;
}

export interface SwrReadResult<T> {
  data: T;
  isFresh: boolean;
}

const DB_NAME = 'camtube_swr_cache_v1';
const DB_VERSION = 1;
const STORE_NAME = 'entries';
const MAX_MEMORY_ENTRIES = 160;
const MAX_IDB_ENTRIES = 220;

const memoryCache = new Map<string, SwrRecord>();
const inflightMap = new Map<string, Promise<unknown>>();
let dbPromise: Promise<IDBDatabase | null> | null = null;
let writeCounter = 0;

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          store.createIndex('savedAt', 'savedAt', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

function setMemoryEntry<T>(record: SwrRecord<T>): void {
  if (memoryCache.has(record.key)) {
    memoryCache.delete(record.key);
  } else if (memoryCache.size >= MAX_MEMORY_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey) memoryCache.delete(oldestKey);
  }
  memoryCache.set(record.key, record);
}

async function readFromIdb<T>(key: string): Promise<SwrRecord<T> | null> {
  const db = await openCacheDb();
  if (!db) return null;
  return new Promise<SwrRecord<T> | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as SwrRecord<T> | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeToIdb<T>(record: SwrRecord<T>): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });

  writeCounter += 1;
  if (writeCounter % 25 === 0) {
    void pruneIdbIfOversized(db);
  }
}

async function pruneIdbIfOversized(db: IDBDatabase): Promise<void> {
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const countReq = store.count();
    countReq.onsuccess = () => {
      const total = countReq.result || 0;
      if (total <= MAX_IDB_ENTRIES) return;
      const toDelete = total - Math.floor(MAX_IDB_ENTRIES * 0.75);
      const index = store.index('savedAt');
      let deleted = 0;
      const cursorReq = index.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor || deleted >= toDelete) return;
        cursor.delete();
        deleted += 1;
        cursor.continue();
      };
    };
  } catch {
    // Ignore background prune failures
  }
}

export async function getSwrEntry<T>(key: string): Promise<SwrReadResult<T> | null> {
  const now = Date.now();
  const mem = memoryCache.get(key) as SwrRecord<T> | undefined;
  if (mem) {
    if (now < mem.staleUntil) {
      return { data: mem.data, isFresh: now < mem.freshUntil };
    }
    memoryCache.delete(key);
  }

  const persisted = await readFromIdb<T>(key);
  if (!persisted) return null;
  if (now >= persisted.staleUntil) {
    return null;
  }

  setMemoryEntry(persisted);
  return { data: persisted.data, isFresh: now < persisted.freshUntil };
}

export async function getSwrEntryIgnoreExpiry<T>(key: string): Promise<T | null> {
  const mem = memoryCache.get(key) as SwrRecord<T> | undefined;
  if (mem) {
    return mem.data;
  }
  const persisted = await readFromIdb<T>(key);
  if (!persisted) return null;
  setMemoryEntry(persisted);
  return persisted.data;
}

export function setSwrEntry<T>(
  key: string,
  data: T,
  freshTtlMs = 5 * 60_000,
  staleTtlMs = 15 * 60_000
): void {
  const now = Date.now();
  const record: SwrRecord<T> = {
    key,
    data,
    savedAt: now,
    freshUntil: now + freshTtlMs,
    staleUntil: now + Math.max(freshTtlMs, staleTtlMs),
  };
  setMemoryEntry(record);
  void writeToIdb(record);
}

export async function clearSwrCache(prefix?: string): Promise<void> {
  if (!prefix) {
    memoryCache.clear();
  } else {
    for (const key of Array.from(memoryCache.keys())) {
      if (key.startsWith(prefix)) {
        memoryCache.delete(key);
      }
    }
  }

  const db = await openCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      if (!prefix) {
        store.clear();
      } else {
        const cursorReq = store.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor) return;
          if (typeof cursor.key === 'string' && cursor.key.startsWith(prefix)) {
            cursor.delete();
          }
          cursor.continue();
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function dedupeInflight<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const existing = inflightMap.get(key) as Promise<T> | undefined;
  if (existing) return existing;

  const promise = fetcher().finally(() => {
    if (inflightMap.get(key) === promise) {
      inflightMap.delete(key);
    }
  });
  inflightMap.set(key, promise);
  return promise;
}
