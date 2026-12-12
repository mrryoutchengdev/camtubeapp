import { useSyncExternalStore } from 'react';
import type { YouTubeVideo } from '../types.ts';
import { resolveApiUrl } from './api.ts';

export interface OfflineDownloadRecord {
  videoId: string;
  video: YouTubeVideo;
  mimeType: string;
  mediaKind: 'video' | 'audio' | 'bookmark';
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

export interface ActiveOfflineDownloadItem {
  video: YouTubeVideo;
  progress: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;
let initialized = false;
let recordsSnapshot: OfflineDownloadRecord[] = [];
let activeDownloadsSnapshot: ActiveOfflineDownloadItem[] = [];
const activeVideosMap = new Map<string, YouTubeVideo>();
const taskStates = new Map<string, DownloadTaskState>();
const activeControllers = new Map<string, AbortController>();
const listeners = new Set<() => void>();

const IDLE_STATE: DownloadTaskState = { status: 'idle', progress: 0 };

function rebuildActiveDownloadsSnapshot(): void {
  const list: ActiveOfflineDownloadItem[] = [];
  for (const [videoId, video] of activeVideosMap.entries()) {
    const state = taskStates.get(videoId);
    if (state?.status === 'downloading') {
      list.push({ video, progress: state.progress });
    }
  }
  activeDownloadsSnapshot = list;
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

const CONNECT_TIMEOUT_MS = 12_000;
const CHUNK_STALL_TIMEOUT_MS = 15_000;
const THUMBNAIL_TIMEOUT_MS = 4_000;
const RANGE_SLICE_BYTES = 1_572_864; // 1.5 MB per Range slice for 206 endpoints
const MIN_VALID_MEDIA_BYTES = 1_024;
const MAX_CLIENT_DOWNLOAD_BYTES = 160 * 1024 * 1024;

function isUserAbortError(err: unknown, outerSignal?: AbortSignal): boolean {
  if (outerSignal?.aborted) return true;
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  outerSignal?: AbortSignal
): Promise<Response> {
  if (outerSignal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const localController = new AbortController();
  let timedOut = false;
  const onOuterAbort = () => localController.abort();
  outerSignal?.addEventListener('abort', onOuterAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    localController.abort();
  }, timeoutMs);

  try {
    return await fetch(url, {
      ...init,
      signal: localController.signal,
    });
  } catch (err) {
    if (outerSignal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (timedOut) {
      throw new Error('Download connection timed out');
    }
    throw err;
  } finally {
    clearTimeout(timer);
    outerSignal?.removeEventListener('abort', onOuterAbort);
  }
}

async function readChunkWithStallTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  stallMs: number,
  outerSignal: AbortSignal
): Promise<ReadableStreamReadResult<Uint8Array>> {
  if (outerSignal.aborted) {
    await reader.cancel().catch(() => {});
    throw new DOMException('Aborted', 'AbortError');
  }

  let stallTimer: ReturnType<typeof setTimeout> | null = null;
  let onAbort: (() => void) | null = null;

  try {
    return await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => {
        stallTimer = setTimeout(() => {
          void reader.cancel().catch(() => {});
          reject(new Error('Download stream stalled'));
        }, stallMs);
        onAbort = () => {
          void reader.cancel().catch(() => {});
          reject(new DOMException('Aborted', 'AbortError'));
        };
        outerSignal.addEventListener('abort', onAbort, { once: true });
      }),
    ]);
  } finally {
    if (stallTimer) clearTimeout(stallTimer);
    if (onAbort) outerSignal.removeEventListener('abort', onAbort);
  }
}

function parseContentRangeTotal(header: string | null): number {
  if (!header) return 0;
  const match = header.match(/bytes\s+\d+-\d+\/(\d+)/i);
  if (!match) return 0;
  const total = Number.parseInt(match[1], 10);
  return Number.isFinite(total) && total > 0 ? total : 0;
}

function computeStreamPercent(receivedBytes: number, totalBytes: number, currentFloor: number): number {
  if (totalBytes > 0) {
    const ratio = Math.min(1, Math.max(0, receivedBytes / totalBytes));
    // Map real byte transfer across 2% -> 95% (leaving 96-100% for Blob + IndexedDB commit)
    const raw = Math.round(2 + ratio * 93);
    return Math.min(95, Math.max(currentFloor, raw));
  }
  // Unknown Content-Length: smooth asymptotic climb from 2% up to 95% as chunks arrive
  const curve = 1 - Math.exp(-receivedBytes / (2.8 * 1024 * 1024));
  const raw = Math.round(2 + curve * 93);
  return Math.min(95, Math.max(currentFloor, raw));
}

async function fetchThumbnailAsDataUrl(
  thumbnailUrl: string,
  videoId?: string,
  outerSignal?: AbortSignal
): Promise<string | undefined> {
  const candidates = Array.from(
    new Set(
      [
        thumbnailUrl,
        videoId ? `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg` : '',
        videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : '',
      ].filter((u) => Boolean(u) && /^https?:\/\//i.test(u))
    )
  );
  for (const url of candidates) {
    if (outerSignal?.aborted) return undefined;
    try {
      const res = await fetchWithTimeout(url, { mode: 'cors' }, THUMBNAIL_TIMEOUT_MS, outerSignal);
      if (!res.ok) continue;
      const blob = await res.blob();
      if (blob.size < 100 || blob.size > 768 * 1024) continue;
      const dataUrl = await new Promise<string | undefined>((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () =>
          resolve(typeof reader.result === 'string' ? reader.result : undefined);
        reader.onerror = () => resolve(undefined);
        reader.readAsDataURL(blob);
      });
      if (dataUrl) return dataUrl;
    } catch {
      // Try next thumbnail candidate
    }
  }
  return undefined;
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
  activeVideosMap.delete(videoId);
  const alreadySaved = recordsSnapshot.some((r) => r.videoId === videoId);
  taskStates.set(videoId, alreadySaved ? { status: 'saved', progress: 100 } : IDLE_STATE);
  rebuildActiveDownloadsSnapshot();
  emitChange();
}

interface DownloadedMediaPayload {
  blob: Blob;
  mimeType: string;
  mediaKind: 'video' | 'audio';
}

async function downloadFromEndpoint(
  url: string,
  fallbackKind: 'video' | 'audio',
  outerSignal: AbortSignal,
  onProgress: (receivedBytes: number, totalBytes: number) => void
): Promise<DownloadedMediaPayload> {
  const firstRes = await fetchWithTimeout(
    url,
    { cache: 'no-store' },
    CONNECT_TIMEOUT_MS,
    outerSignal
  );

  if (!firstRes.ok && firstRes.status !== 206) {
    throw new Error(`HTTP ${firstRes.status}`);
  }

  const rawContentType =
    firstRes.headers.get('content-type') ||
    (fallbackKind === 'audio' ? 'audio/mp4' : 'video/mp4');
  const mimeType =
    rawContentType.split(';')[0].trim() ||
    (fallbackKind === 'audio' ? 'audio/mp4' : 'video/mp4');

  // Guard against HTML/JSON error responses accidentally returning 200
  if (mimeType.startsWith('text/html') || mimeType === 'application/json') {
    throw new Error('Unexpected non-media response');
  }

  const mediaKindHeader = (firstRes.headers.get('x-camtube-media-kind') || '').toLowerCase();
  const mediaKind: 'video' | 'audio' =
    mediaKindHeader === 'audio' ||
    mimeType.startsWith('audio/') ||
    (mediaKindHeader !== 'video' && fallbackKind === 'audio')
      ? 'audio'
      : 'video';

  const rangeTotal = parseContentRangeTotal(firstRes.headers.get('content-range'));
  const contentLengthHeader = firstRes.headers.get('content-length');
  const headerLen = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : 0;
  const totalBytes =
    rangeTotal > 0
      ? rangeTotal
      : firstRes.status === 200 && Number.isFinite(headerLen) && headerLen > 0
        ? headerLen
        : 0;

  if (totalBytes > MAX_CLIENT_DOWNLOAD_BYTES) {
    throw new Error('Video exceeds the 160 MB offline storage limit');
  }

  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;

  const consumeResponseStream = async (res: Response): Promise<number> => {
    let sliceBytes = 0;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      try {
        while (true) {
          const { done, value } = await readChunkWithStallTimeout(
            reader,
            CHUNK_STALL_TIMEOUT_MS,
            outerSignal
          );
          if (done) break;
          if (value && value.byteLength > 0) {
            chunks.push(value);
            sliceBytes += value.byteLength;
            receivedBytes += value.byteLength;
            onProgress(receivedBytes, totalBytes);
            if (receivedBytes > MAX_CLIENT_DOWNLOAD_BYTES) {
              await reader.cancel().catch(() => {});
              throw new Error('Video exceeds the 160 MB offline storage limit');
            }
          }
        }
      } finally {
        reader.releaseLock();
      }
      return sliceBytes;
    }

    const buf = await res.arrayBuffer();
    if (buf.byteLength > 0) {
      const arr = new Uint8Array(buf);
      chunks.push(arr);
      sliceBytes += arr.byteLength;
      receivedBytes += arr.byteLength;
      onProgress(receivedBytes, totalBytes);
    }
    return sliceBytes;
  };

  // Emit initial progress as soon as headers arrive so UI immediately advances past connecting state
  onProgress(0, totalBytes);
  const firstSliceBytes = await consumeResponseStream(firstRes);

  // If the endpoint returned a 206 Partial Content slice (e.g. /api/youtube/audio/:id),
  // fetch remaining Range slices sequentially with smooth chunk progress until full file completes.
  if (firstRes.status === 206 && totalBytes > 0 && firstSliceBytes > 0 && receivedBytes < totalBytes) {
    while (!outerSignal.aborted && receivedBytes < totalBytes) {
      const start = receivedBytes;
      const end = Math.min(totalBytes - 1, start + RANGE_SLICE_BYTES - 1);
      let sliceRes: Response | null = null;
      let lastSliceErr: Error | null = null;

      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const candidate = await fetchWithTimeout(
            url,
            {
              cache: 'no-store',
              headers: { Range: `bytes=${start}-${end}` },
            },
            CONNECT_TIMEOUT_MS,
            outerSignal
          );
          if (candidate.ok || candidate.status === 206) {
            sliceRes = candidate;
            break;
          }
          lastSliceErr = new Error(`HTTP ${candidate.status}`);
        } catch (err) {
          if (isUserAbortError(err, outerSignal)) throw err;
          lastSliceErr = err instanceof Error ? err : new Error('Slice download failed');
        }
      }

      if (!sliceRes) {
        throw lastSliceErr || new Error('Failed to fetch remaining media slice');
      }

      const added = await consumeResponseStream(sliceRes);
      if (added <= 0) break;
    }
  }

  if (receivedBytes < MIN_VALID_MEDIA_BYTES) {
    throw new Error('Empty media stream');
  }

  // Reject heavily truncated downloads so we automatically fall over to the next healthy source
  if (totalBytes > 0 && receivedBytes < Math.floor(totalBytes * 0.9)) {
    throw new Error('Incomplete media stream');
  }

  return {
    blob: new Blob(chunks as BlobPart[], { type: mimeType }),
    mimeType,
    mediaKind,
  };
}

export async function downloadVideoForOffline(
  video: YouTubeVideo
): Promise<{ ok: boolean; record?: OfflineDownloadRecord; error?: string }> {
  if (!video?.id || !VIDEO_ID_RE.test(video.id)) {
    return { ok: false, error: 'Invalid video ID' };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, error: 'Offline' };
  }

  await ensureInitialized();

  // If already downloading, ignore duplicate trigger
  if (activeControllers.has(video.id)) {
    return { ok: false, error: 'Download already in progress' };
  }

  const controller = new AbortController();
  activeControllers.set(video.id, controller);
  activeVideosMap.set(video.id, video);

  let currentProgress = 1;
  let lastEmitTs = 0;
  const setProgress = (nextPct: number, force = false) => {
    const clamped = Math.min(100, Math.max(1, Math.round(nextPct)));
    const now = Date.now();
    if (!force && clamped === currentProgress) return;
    if (!force && clamped < 96 && now - lastEmitTs < 75 && clamped - currentProgress < 2) {
      return;
    }
    currentProgress = clamped;
    lastEmitTs = now;
    taskStates.set(video.id, { status: 'downloading', progress: currentProgress });
    rebuildActiveDownloadsSnapshot();
    emitChange();
  };

  setProgress(1, true);

  let hasReceivedHeaders = false;

  try {
    const encodedId = encodeURIComponent(video.id);
    // Always route offline media downloads through our CORS-enabled backend stream proxy
    // (never direct client-side YouTube fetches that fail CORS / signature checks).
    const candidates: Array<{
      label: string;
      url: string;
      fallbackKind: 'video' | 'audio';
    }> = [
      {
        label: 'offline-stream',
        url: resolveApiUrl(`/api/offline-stream?videoId=${encodedId}`),
        fallbackKind: 'video',
      },
      {
        label: 'audio-proxy',
        url: resolveApiUrl(`/api/youtube/audio/${encodedId}`),
        fallbackKind: 'audio',
      },
    ];

    let downloaded: DownloadedMediaPayload | null = null;

    for (const candidate of candidates) {
      if (controller.signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      let candidateFloor = Math.max(2, currentProgress);
      try {
        downloaded = await downloadFromEndpoint(
          candidate.url,
          candidate.fallbackKind,
          controller.signal,
          (receivedBytes, totalBytes) => {
            if (!hasReceivedHeaders) {
              hasReceivedHeaders = true;
              candidateFloor = Math.max(2, currentProgress);
              setProgress(candidateFloor, true);
              if (receivedBytes <= 0) return;
            }
            const nextPct = computeStreamPercent(receivedBytes, totalBytes, candidateFloor);
            if (nextPct > candidateFloor) {
              candidateFloor = nextPct;
            }
            setProgress(nextPct);
          }
        );
        break;
      } catch (err) {
        if (isUserAbortError(err, controller.signal)) {
          throw err;
        }
        hasReceivedHeaders = false;
      }
    }

    // Finalizing stage: cache thumbnail + commit media Blob (or silent offline bookmark if stream is restricted)
    setProgress(Math.max(currentProgress, downloaded ? 96 : 82), true);
    const thumbnailDataUrl = await fetchThumbnailAsDataUrl(
      video.thumbnailUrl,
      video.id,
      controller.signal
    );

    if (controller.signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    setProgress(99, true);

    const record: OfflineDownloadRecord = downloaded
      ? {
          videoId: video.id,
          video: {
            ...video,
            thumbnailUrl: thumbnailDataUrl || video.thumbnailUrl,
          },
          mimeType: downloaded.mimeType,
          mediaKind: downloaded.mediaKind,
          sizeBytes: downloaded.blob.size,
          downloadedAt: new Date().toISOString(),
          thumbnailDataUrl,
        }
      : {
          videoId: video.id,
          video: {
            ...video,
            thumbnailUrl: thumbnailDataUrl || video.thumbnailUrl,
          },
          mimeType: 'application/x-camtube-bookmark',
          mediaKind: 'bookmark',
          sizeBytes: Math.max(
            4_096,
            (thumbnailDataUrl ? thumbnailDataUrl.length : 0) +
              JSON.stringify(video).length
          ),
          downloadedAt: new Date().toISOString(),
          thumbnailDataUrl,
        };

    const db = await openDownloadsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([META_STORE, BLOB_STORE], 'readwrite');
      tx.objectStore(META_STORE).put(record);
      if (downloaded) {
        tx.objectStore(BLOB_STORE).put({ videoId: video.id, blob: downloaded.blob });
      } else {
        tx.objectStore(BLOB_STORE).delete(video.id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to write offline video'));
      tx.onabort = () => reject(tx.error || new Error('Offline storage quota exceeded'));
    });

    activeControllers.delete(video.id);
    activeVideosMap.delete(video.id);
    recordsSnapshot = [record, ...recordsSnapshot.filter((r) => r.videoId !== video.id)];
    taskStates.set(video.id, { status: 'saved', progress: 100 });
    rebuildActiveDownloadsSnapshot();
    emitChange();

    return { ok: true, record };
  } catch (err) {
    activeControllers.delete(video.id);
    activeVideosMap.delete(video.id);
    const alreadySaved = recordsSnapshot.some((r) => r.videoId === video.id);
    // Reset cleanly back to idle (or saved if previously downloaded) so the button never freezes
    taskStates.set(video.id, alreadySaved ? { status: 'saved', progress: 100 } : IDLE_STATE);
    rebuildActiveDownloadsSnapshot();
    emitChange();

    if (isUserAbortError(err, controller.signal)) {
      return { ok: false, error: 'Cancelled' };
    }

    const message = err instanceof Error ? err.message : 'Download failed';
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
  if (!found || found.record.mediaKind === 'bookmark') return null;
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
  activeVideosMap.clear();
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
  rebuildActiveDownloadsSnapshot();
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

export function useActiveOfflineDownloads(): ActiveOfflineDownloadItem[] {
  return useSyncExternalStore(
    subscribe,
    () => activeDownloadsSnapshot,
    () => activeDownloadsSnapshot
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
