import { useSyncExternalStore } from 'react';
import type { YouTubeVideo } from '../types.ts';
import { resolveApiUrl } from './api.ts';

export interface OfflineDownloadRecord {
  videoId: string;
  video: YouTubeVideo;
  mimeType: string;
  mediaKind: 'video' | 'audio';
  sizeBytes: number;
  downloadedAt: string;
  thumbnailDataUrl?: string;
}

export interface DownloadTaskState {
  status: 'idle' | 'downloading' | 'saved' | 'error';
  progress: number;
  error?: string;
}

const DB_NAME = 'camtube_offline_media_v1';
const DB_VERSION = 1;
const META_STORE = 'metadata';
const BLOB_STORE = 'blobs';
const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

let dbPromise: Promise<IDBDatabase> | null = null;
let initialized = false;
let recordsSnapshot: OfflineDownloadRecord[] = [];
const taskStates = new Map<string, DownloadTaskState>();
const activeControllers = new Map<string, AbortController>();
const listeners = new Set<() => void>();

const IDLE_STATE: DownloadTaskState = { status: 'idle', progress: 0 };

function emitChange(): void {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  void ensureInitialized();
  return () => {
    listeners.delete(listener);
  };
}

function openDownloadsDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'videoId' });
      }
      if (!db.objectStoreNames.contains(BLOB_STORE)) {
        db.createObjectStore(BLOB_STORE, { keyPath: 'videoId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('Failed to open offline downloads database'));
    };
  });
  return dbPromise;
}

async function readAllMetadataFromDb(): Promise<OfflineDownloadRecord[]> {
  try {
    const db = await openDownloadsDb();
    return await new Promise<OfflineDownloadRecord[]>((resolve, reject) => {
      const tx = db.transaction(META_STORE, 'readonly');
      const store = tx.objectStore(META_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? (req.result as OfflineDownloadRecord[]) : [];
        list.sort((a, b) => Date.parse(b.downloadedAt) - Date.parse(a.downloadedAt));
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function ensureInitialized(): Promise<OfflineDownloadRecord[]> {
  if (initialized) return recordsSnapshot;
  initialized = true;
  const list = await readAllMetadataFromDb();
  recordsSnapshot = list;
  for (const rec of list) {
    if (!activeControllers.has(rec.videoId)) {
      taskStates.set(rec.videoId, { status: 'saved', progress: 100 });
    }
  }
  emitChange();
  return list;
}

async function fetchThumbnailAsDataUrl(thumbnailUrl: string): Promise<string | undefined> {
  if (!thumbnailUrl || !/^https?:\/\//i.test(thumbnailUrl)) return undefined;
  try {
    const res = await fetch(thumbnailUrl, { mode: 'cors' });
    if (!res.ok) return undefined;
    const blob = await res.blob();
    if (blob.size > 512 * 1024) return undefined;
    return await new Promise<string | undefined>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () =>
        resolve(typeof reader.result === 'string' ? reader.result : undefined);
      reader.onerror = () => resolve(undefined);
      reader.readAsDataURL(blob);
    });
  } catch {
    return undefined;
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function isVideoDownloaded(videoId: string): boolean {
  return recordsSnapshot.some((r) => r.videoId === videoId);
}

export function getDownloadedVideoRecord(videoId: string): OfflineDownloadRecord | null {
  return recordsSnapshot.find((r) => r.videoId === videoId) ?? null;
}

export function cancelVideoDownload(videoId: string): void {
  const controller = activeControllers.get(videoId);
  if (controller) {
    controller.abort();
    activeControllers.delete(videoId);
  }
  const alreadySaved = recordsSnapshot.some((r) => r.videoId === videoId);
  taskStates.set(videoId, alreadySaved ? { status: 'saved', progress: 100 } : IDLE_STATE);
  emitChange();
}

export async function downloadVideoForOffline(
  video: YouTubeVideo
): Promise<{ ok: boolean; record?: OfflineDownloadRecord; error?: string }> {
  if (!video?.id || !VIDEO_ID_RE.test(video.id)) {
    return { ok: false, error: 'Invalid video ID' };
  }

  await ensureInitialized();

  // If already downloading, ignore duplicate trigger
  if (activeControllers.has(video.id)) {
    return { ok: false, error: 'Download already in progress' };
  }

  const controller = new AbortController();
  activeControllers.set(video.id, controller);
  taskStates.set(video.id, { status: 'downloading', progress: 1 });
  emitChange();

  try {
    const endpoint = resolveApiUrl(`/api/youtube/download/${encodeURIComponent(video.id)}`);
    const res = await fetch(endpoint, {
      signal: controller.signal,
      cache: 'no-store',
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const mimeType =
      (res.headers.get('content-type') || 'video/mp4').split(';')[0].trim() || 'video/mp4';
    const mediaKindHeader = (res.headers.get('x-camtube-media-kind') || '').toLowerCase();
    const mediaKind: 'video' | 'audio' =
      mediaKindHeader === 'audio' || mimeType.startsWith('audio/') ? 'audio' : 'video';
    const contentLengthHeader = res.headers.get('content-length');
    const totalBytes = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : 0;

    let blob: Blob;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let receivedBytes = 0;
      let lastEmit = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          receivedBytes += value.byteLength;
          const now = Date.now();
          if (now - lastEmit >= 120) {
            lastEmit = now;
            const pct =
              totalBytes > 0
                ? Math.min(98, Math.max(2, Math.round((receivedBytes / totalBytes) * 100)))
                : Math.min(95, Math.max(5, Math.round(receivedBytes / (250 * 1024)) * 5));
            taskStates.set(video.id, { status: 'downloading', progress: pct });
            emitChange();
          }
        }
      }

      if (receivedBytes < 1024) {
        throw new Error('Empty media stream');
      }
      blob = new Blob(chunks as BlobPart[], { type: mimeType });
    } else {
      blob = await res.blob();
      if (blob.size < 1024) {
        throw new Error('Empty media stream');
      }
    }

    const thumbnailDataUrl = await fetchThumbnailAsDataUrl(video.thumbnailUrl);
    const record: OfflineDownloadRecord = {
      videoId: video.id,
      video: {
        ...video,
        thumbnailUrl: thumbnailDataUrl || video.thumbnailUrl,
      },
      mimeType,
      mediaKind,
      sizeBytes: blob.size,
      downloadedAt: new Date().toISOString(),
      thumbnailDataUrl,
    };

    const db = await openDownloadsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([META_STORE, BLOB_STORE], 'readwrite');
      tx.objectStore(META_STORE).put(record);
      tx.objectStore(BLOB_STORE).put({ videoId: video.id, blob });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to write offline video'));
    });

    activeControllers.delete(video.id);
    recordsSnapshot = [record, ...recordsSnapshot.filter((r) => r.videoId !== video.id)];
    taskStates.set(video.id, { status: 'saved', progress: 100 });
    emitChange();

    return { ok: true, record };
  } catch (err) {
    activeControllers.delete(video.id);
    const aborted =
      (err instanceof DOMException && err.name === 'AbortError') ||
      (err instanceof Error && err.name === 'AbortError');
    if (aborted) {
      const alreadySaved = recordsSnapshot.some((r) => r.videoId === video.id);
      taskStates.set(video.id, alreadySaved ? { status: 'saved', progress: 100 } : IDLE_STATE);
      emitChange();
      return { ok: false, error: 'Cancelled' };
    }

    const message = err instanceof Error ? err.message : 'Download failed';
    taskStates.set(video.id, { status: 'error', progress: 0, error: message });
    emitChange();
    return { ok: false, error: message };
  }
}

export async function getOfflineVideoBlob(
  videoId: string
): Promise<{ blob: Blob; record: OfflineDownloadRecord } | null> {
  if (!VIDEO_ID_RE.test(videoId)) return null;
  await ensureInitialized();
  try {
    const db = await openDownloadsDb();
    const [record, blobRow] = await Promise.all([
      new Promise<OfflineDownloadRecord | undefined>((resolve, reject) => {
        const tx = db.transaction(META_STORE, 'readonly');
        const req = tx.objectStore(META_STORE).get(videoId);
        req.onsuccess = () => resolve(req.result as OfflineDownloadRecord | undefined);
        req.onerror = () => reject(req.error);
      }),
      new Promise<{ videoId: string; blob: Blob } | undefined>((resolve, reject) => {
        const tx = db.transaction(BLOB_STORE, 'readonly');
        const req = tx.objectStore(BLOB_STORE).get(videoId);
        req.onsuccess = () => resolve(req.result as { videoId: string; blob: Blob } | undefined);
        req.onerror = () => reject(req.error);
      }),
    ]);
    if (!record || !blobRow?.blob) return null;
    return { blob: blobRow.blob, record };
  } catch {
    return null;
  }
}

export async function getOfflineVideoBlobUrl(
  videoId: string
): Promise<{ url: string; mimeType: string; mediaKind: 'video' | 'audio'; record: OfflineDownloadRecord } | null> {
  const found = await getOfflineVideoBlob(videoId);
  if (!found) return null;
  const url = URL.createObjectURL(found.blob);
  return {
    url,
    mimeType: found.record.mimeType,
    mediaKind: found.record.mediaKind,
    record: found.record,
  };
}

export async function deleteDownloadedVideo(videoId: string): Promise<void> {
  cancelVideoDownload(videoId);
  try {
    const db = await openDownloadsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([META_STORE, BLOB_STORE], 'readwrite');
      tx.objectStore(META_STORE).delete(videoId);
      tx.objectStore(BLOB_STORE).delete(videoId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore delete failures
  }
  recordsSnapshot = recordsSnapshot.filter((r) => r.videoId !== videoId);
  taskStates.delete(videoId);
  emitChange();
}

export async function clearAllDownloadedVideos(): Promise<void> {
  for (const controller of activeControllers.values()) {
    controller.abort();
  }
  activeControllers.clear();
  try {
    const db = await openDownloadsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([META_STORE, BLOB_STORE], 'readwrite');
      tx.objectStore(META_STORE).clear();
      tx.objectStore(BLOB_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore clear failures
  }
  recordsSnapshot = [];
  taskStates.clear();
  emitChange();
}

function sanitizeExportFilename(title: string, ext: string): string {
  const safe = title
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return `${safe || 'camtube-video'}.${ext}`;
}

export async function exportDownloadedVideo(
  videoId: string
): Promise<{ ok: boolean; mode: 'share' | 'download' | 'error' }> {
  const found = await getOfflineVideoBlob(videoId);
  if (!found) return { ok: false, mode: 'error' };

  const ext = found.record.mimeType.includes('webm')
    ? 'webm'
    : found.record.mediaKind === 'audio'
      ? 'm4a'
      : 'mp4';
  const filename = sanitizeExportFilename(found.record.video.title, ext);

  try {
    if (typeof File !== 'undefined' && typeof navigator !== 'undefined' && navigator.share) {
      const file = new File([found.blob], filename, { type: found.record.mimeType });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: found.record.video.title,
        });
        return { ok: true, mode: 'share' };
      }
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false, mode: 'share' };
    }
    // Fall through to standard browser/Electron file download
  }

  try {
    const url = URL.createObjectURL(found.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return { ok: true, mode: 'download' };
  } catch {
    return { ok: false, mode: 'error' };
  }
}

export function useOfflineDownloads(): OfflineDownloadRecord[] {
  return useSyncExternalStore(
    subscribe,
    () => recordsSnapshot,
    () => recordsSnapshot
  );
}

export function useVideoDownloadState(videoId: string | null | undefined): DownloadTaskState {
  return useSyncExternalStore(
    subscribe,
    () => {
      if (!videoId) return IDLE_STATE;
      return taskStates.get(videoId) ?? IDLE_STATE;
    },
    () => IDLE_STATE
  );
}
