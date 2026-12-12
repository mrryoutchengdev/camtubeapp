import type { Request, Response } from 'express';

interface ResolvedAudioStream {
  url: string;
  mimeType: string;
  contentLength: number;
  durationSeconds: number;
  userAgent: string;
  sourceOrigin: string;
  expiresAt: number;
}

const STREAM_CACHE = new Map<string, ResolvedAudioStream>();
const STREAM_CACHE_TTL_MS = 20 * 60 * 1000;
const INSTANCE_COOLDOWN_MS = 5 * 60 * 1000;
const INSTANCE_DISCOVERY_TTL_MS = 45 * 60 * 1000;
const MAX_CHUNK_BYTES = 1_572_864; // 1.5 MB per range chunk (Vercel 4.5 MB safe & fast iOS/Android seeking)

const ANDROID_VR_UA =
  'com.google.android.apps.youtube.vr.oculus/1.56.21 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip';

const IOS_UA =
  'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)';

const STATIC_PIPED_INSTANCES = [
  'https://api.piped.private.coffee',
  'https://pipedapi.kavin.rocks',
  'https://pipedapi-libre.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://pipedapi.leptons.xyz',
  'https://pipedapi.drgns.space',
  'https://pipedapi.ducks.party',
  'https://pipedapi.nosebs.ru',
];

const STATIC_INVIDIOUS_INSTANCES = [
  'https://invidious.ducks.party',
  'https://inv.nadeko.net',
  'https://invidious.nerdvpn.de',
  'https://invidious.tiekoetter.com',
  'https://inv.perditum.com',
  'https://yt.artemislena.eu',
  'https://yewtu.be',
];

const instanceCooldowns = new Map<string, number>();
let pipedRotationCursor = 0;
let invidiousRotationCursor = 0;

let discoveredPiped: { hosts: string[]; fetchedAt: number } = { hosts: [], fetchedAt: 0 };
let discoveredInvidious: { hosts: string[]; fetchedAt: number } = { hosts: [], fetchedAt: 0 };

interface AdaptiveFormatLike {
  itag?: number | string;
  url?: string;
  mimeType?: string;
  type?: string;
  bitrate?: number | string;
  contentLength?: string | number;
  clen?: string | number;
  approxDurationMs?: string | number;
}

function parseItagNumber(itag: number | string | undefined): number {
  if (typeof itag === 'number') return Number.isFinite(itag) ? itag : 0;
  if (typeof itag === 'string') {
    const n = Number.parseInt(itag, 10);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function parseContentLength(f: AdaptiveFormatLike): number {
  const raw = f.contentLength ?? f.clen;
  if (raw === undefined || raw === null) return 0;
  const parsed = Number.parseInt(String(raw), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function parseBitrate(bitrate: number | string | undefined): number {
  if (typeof bitrate === 'number') return Number.isFinite(bitrate) ? bitrate : 0;
  if (typeof bitrate === 'string') {
    const n = Number.parseInt(bitrate, 10);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function parseTotalFromContentRange(header: string | null): number {
  if (!header) return 0;
  const m = header.match(/\/(\d+)$/);
  if (!m) return 0;
  const n = Number.parseInt(m[1], 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function setAudioCorsHeaders(res: Response): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type, Accept');
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Content-Range, Accept-Ranges, Content-Length, Content-Type, X-CamTube-Media-Kind, Content-Disposition'
  );
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
}

function isInstanceCoolingDown(origin: string): boolean {
  const until = instanceCooldowns.get(origin);
  if (!until) return false;
  if (Date.now() >= until) {
    instanceCooldowns.delete(origin);
    return false;
  }
  return true;
}

function markInstanceFailed(origin: string): void {
  instanceCooldowns.set(origin, Date.now() + INSTANCE_COOLDOWN_MS);
}

function markInstanceHealthy(origin: string): void {
  instanceCooldowns.delete(origin);
}

function rotateInstances(hosts: string[], cursor: number): string[] {
  if (hosts.length <= 1) return hosts;
  const healthy = hosts.filter((h) => !isInstanceCoolingDown(h));
  const pool = healthy.length > 0 ? healthy : hosts;
  const offset = cursor % pool.length;
  return [...pool.slice(offset), ...pool.slice(0, offset)];
}

function computeStreamExpiry(streamUrl: string): number {
  const defaultExp = Date.now() + STREAM_CACHE_TTL_MS;
  try {
    const u = new URL(streamUrl);
    const expireParam = Number.parseInt(u.searchParams.get('expire') || '', 10);
    if (Number.isFinite(expireParam) && expireParam > 1_600_000_000) {
      return Math.min(defaultExp, expireParam * 1000 - 90_000);
    }
  } catch {
    // Ignore URL parse error
  }
  return defaultExp;
}

function pickBestAudioFormat(formats: AdaptiveFormatLike[]): AdaptiveFormatLike | null {
  const audioOnly = formats.filter((f) => {
    const mime = f.mimeType || f.type || '';
    const itag = parseItagNumber(f.itag);
    return (
      typeof f.url === 'string' &&
      f.url.startsWith('http') &&
      mime.startsWith('audio/') &&
      itag >= 0
    );
  });
  if (audioOnly.length === 0) return null;

  // Prefer itag 140 (128kbps AAC-LC in MP4 container — universal native iOS/Android/Desktop <audio> support)
  const itag140 = audioOnly.find((f) => parseItagNumber(f.itag) === 140);
  if (itag140) return itag140;

  // Next prefer any audio/mp4 (AAC / m4a) sorted by bitrate descending
  const mp4Audio = audioOnly
    .filter((f) => (f.mimeType || f.type || '').includes('audio/mp4'))
    .sort((a, b) => parseBitrate(b.bitrate) - parseBitrate(a.bitrate));
  if (mp4Audio.length > 0) return mp4Audio[0];

  return audioOnly.sort((a, b) => parseBitrate(b.bitrate) - parseBitrate(a.bitrate))[0] ?? null;
}

async function getPipedPool(): Promise<string[]> {
  if (
    Date.now() - discoveredPiped.fetchedAt < INSTANCE_DISCOVERY_TTL_MS &&
    discoveredPiped.hosts.length > 0
  ) {
    return discoveredPiped.hosts;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch('https://piped-instances.kavin.rocks/', { signal: controller.signal });
    if (res.ok) {
      const list = (await res.json()) as Array<{ api_url?: string }>;
      const live = list
        .map((item) => (item?.api_url || '').trim().replace(/\/+$/, ''))
        .filter((url) => url.startsWith('https://'))
        .slice(0, 10);
      const merged = Array.from(new Set([...live, ...STATIC_PIPED_INSTANCES]));
      discoveredPiped = { hosts: merged, fetchedAt: Date.now() };
      return merged;
    }
  } catch {
    // Fallback to static pool
  } finally {
    clearTimeout(timer);
  }
  return STATIC_PIPED_INSTANCES;
}

async function getInvidiousPool(): Promise<string[]> {
  if (
    Date.now() - discoveredInvidious.fetchedAt < INSTANCE_DISCOVERY_TTL_MS &&
    discoveredInvidious.hosts.length > 0
  ) {
    return discoveredInvidious.hosts;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch('https://api.invidious.io/instances.json?sort_by=type,users', {
      signal: controller.signal,
    });
    if (res.ok) {
      const list = (await res.json()) as Array<[string, { type?: string; api?: boolean }]>;
      const live = list
        .filter(([, info]) => info?.type === 'https' && info?.api)
        .map(([host]) => `https://${host.replace(/\/+$/, '')}`)
        .slice(0, 8);
      const merged = Array.from(new Set([...live, ...STATIC_INVIDIOUS_INSTANCES]));
      discoveredInvidious = { hosts: merged, fetchedAt: Date.now() };
      return merged;
    }
  } catch {
    // Fallback to static pool
  } finally {
    clearTimeout(timer);
  }
  return STATIC_INVIDIOUS_INSTANCES;
}

async function queryPipedOrigin(base: string, videoId: string): Promise<ResolvedAudioStream> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(`${base}/streams/${encodeURIComponent(videoId)}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CamTube/1.0)' },
      signal: controller.signal,
    });
    if (!res.ok) {
      markInstanceFailed(base);
      throw new Error(`Piped HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      livestream?: boolean;
      duration?: number;
      audioStreams?: AdaptiveFormatLike[];
    };
    if (data?.livestream) throw new Error('livestream');
    const chosen = pickBestAudioFormat(data?.audioStreams ?? []);
    if (!chosen?.url) {
      markInstanceFailed(base);
      throw new Error('no audio stream');
    }
    markInstanceHealthy(base);
    return {
      url: chosen.url,
      mimeType: (chosen.mimeType || 'audio/mp4').split(';')[0].trim() || 'audio/mp4',
      contentLength: Number(chosen.contentLength) || 0,
      durationSeconds: Number(data?.duration) || 0,
      userAgent: 'Mozilla/5.0 (compatible; CamTube/1.0)',
      sourceOrigin: base,
      expiresAt: computeStreamExpiry(chosen.url),
    };
  } catch (err) {
    if (!(err instanceof Error && err.message === 'livestream')) {
      markInstanceFailed(base);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveViaRotatingPiped(videoId: string): Promise<ResolvedAudioStream | null> {
  const pool = rotateInstances(await getPipedPool(), pipedRotationCursor++).slice(0, 6);
  for (let i = 0; i < pool.length; i += 3) {
    const batch = pool.slice(i, i + 3);
    try {
      return await Promise.any(batch.map((base) => queryPipedOrigin(base, videoId)));
    } catch {
      // Try next parallel batch
    }
  }
  return null;
}

async function queryInvidiousOrigin(base: string, videoId: string): Promise<ResolvedAudioStream> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(`${base}/api/v1/videos/${encodeURIComponent(videoId)}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CamTube/1.0)' },
      signal: controller.signal,
    });
    if (!res.ok) {
      markInstanceFailed(base);
      throw new Error(`Invidious HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      liveNow?: boolean;
      lengthSeconds?: number;
      adaptiveFormats?: AdaptiveFormatLike[];
    };
    if (data?.liveNow) throw new Error('livestream');
    const chosen = pickBestAudioFormat(data?.adaptiveFormats ?? []);
    if (!chosen?.url) {
      markInstanceFailed(base);
      throw new Error('no audio stream');
    }
    markInstanceHealthy(base);
    return {
      url: chosen.url,
      mimeType: (chosen.mimeType || chosen.type || 'audio/mp4').split(';')[0].trim() || 'audio/mp4',
      contentLength: parseContentLength(chosen),
      durationSeconds: Number(data?.lengthSeconds) || 0,
      userAgent: 'Mozilla/5.0 (compatible; CamTube/1.0)',
      sourceOrigin: base,
      expiresAt: computeStreamExpiry(chosen.url),
    };
  } catch (err) {
    if (!(err instanceof Error && err.message === 'livestream')) {
      markInstanceFailed(base);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveViaRotatingInvidious(videoId: string): Promise<ResolvedAudioStream | null> {
  const pool = rotateInstances(await getInvidiousPool(), invidiousRotationCursor++).slice(0, 6);
  for (let i = 0; i < pool.length; i += 3) {
    const batch = pool.slice(i, i + 3);
    try {
      return await Promise.any(batch.map((base) => queryInvidiousOrigin(base, videoId)));
    } catch {
      // Try next parallel batch
    }
  }
  return null;
}

async function resolveViaInnertube(videoId: string): Promise<ResolvedAudioStream | null> {
  const clients: Array<{
    ua: string;
    headers: Record<string, string>;
    client: Record<string, unknown>;
  }> = [
    {
      ua: ANDROID_VR_UA,
      headers: {
        'X-YouTube-Client-Name': '28',
        'X-YouTube-Client-Version': '1.56.21',
      },
      client: {
        clientName: 'ANDROID_VR',
        clientVersion: '1.56.21',
        deviceMake: 'Oculus',
        deviceModel: 'Quest 3',
        androidSdkVersion: 32,
        hl: 'en',
        gl: 'US',
      },
    },
    {
      ua: IOS_UA,
      headers: {
        'X-YouTube-Client-Name': '5',
        'X-YouTube-Client-Version': '20.10.4',
      },
      client: {
        clientName: 'IOS',
        clientVersion: '20.10.4',
        deviceMake: 'Apple',
        deviceModel: 'iPhone16,2',
        osName: 'iPhone',
        osVersion: '18.3.2.22D82',
        hl: 'en',
        gl: 'US',
      },
    },
  ];

  for (const cfg of clients) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': cfg.ua,
          ...cfg.headers,
        },
        body: JSON.stringify({
          videoId,
          context: { client: cfg.client },
          contentCheckOk: true,
          racyCheckOk: true,
        }),
        signal: controller.signal,
      });
      if (!res.ok) continue;

      const data = (await res.json()) as {
        playabilityStatus?: { status?: string };
        streamingData?: { adaptiveFormats?: AdaptiveFormatLike[] };
        videoDetails?: { isLiveContent?: boolean; lengthSeconds?: string };
      };
      if (data?.videoDetails?.isLiveContent) return null;
      if (data?.playabilityStatus?.status !== 'OK') continue;

      const chosen = pickBestAudioFormat(data?.streamingData?.adaptiveFormats ?? []);
      if (!chosen?.url) continue;

      const cleanMime = (chosen.mimeType || 'audio/mp4').split(';')[0].trim() || 'audio/mp4';
      const contentLength = Number.parseInt(String(chosen.contentLength ?? '0'), 10) || 0;
      const durationSeconds =
        Math.round((Number.parseInt(String(chosen.approxDurationMs ?? '0'), 10) || 0) / 1000) ||
        Number.parseInt(String(data?.videoDetails?.lengthSeconds ?? '0'), 10) ||
        0;

      return {
        url: chosen.url,
        mimeType: cleanMime,
        contentLength,
        durationSeconds,
        userAgent: cfg.ua,
        sourceOrigin: 'https://www.youtube.com',
        expiresAt: computeStreamExpiry(chosen.url),
      };
    } catch {
      // Try next client
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}

const IN_FLIGHT_RESOLVES = new Map<string, Promise<ResolvedAudioStream | null>>();

export async function resolveYouTubeAudioStream(
  videoId: string,
  forceRefresh = false
): Promise<ResolvedAudioStream | null> {
  if (!forceRefresh) {
    const cached = STREAM_CACHE.get(videoId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached;
    }
    const existing = IN_FLIGHT_RESOLVES.get(videoId);
    if (existing) return existing;
  }

  const task = (async (): Promise<ResolvedAudioStream | null> => {
    const requireNonNull = async (p: Promise<ResolvedAudioStream | null>): Promise<ResolvedAudioStream> => {
      const val = await p;
      if (!val) throw new Error('unresolved');
      return val;
    };

    // Race Innertube + parallel Piped + parallel Invidious concurrently with a 5.5s ceiling
    let resolveTimer: ReturnType<typeof setTimeout> | null = null;
    let resolved: ResolvedAudioStream | null = null;
    try {
      resolved = await Promise.race([
        Promise.any([
          requireNonNull(resolveViaInnertube(videoId)),
          requireNonNull(resolveViaRotatingPiped(videoId)),
          requireNonNull(resolveViaRotatingInvidious(videoId)),
        ]),
        new Promise<null>((resolve) => {
          resolveTimer = setTimeout(() => resolve(null), 5_500);
        }),
      ]);
    } catch {
      resolved = null;
    } finally {
      if (resolveTimer) clearTimeout(resolveTimer);
    }

    if (resolved) {
      if (STREAM_CACHE.size > 300) {
        const oldestKey = STREAM_CACHE.keys().next().value;
        if (oldestKey) STREAM_CACHE.delete(oldestKey);
      }
      STREAM_CACHE.set(videoId, resolved);
    }
    return resolved;
  })();

  if (!forceRefresh) {
    IN_FLIGHT_RESOLVES.set(videoId, task);
  }
  try {
    return await task;
  } finally {
    if (IN_FLIGHT_RESOLVES.get(videoId) === task) {
      IN_FLIGHT_RESOLVES.delete(videoId);
    }
  }
}

function parseByteRange(
  rangeHeader: string | undefined,
  totalLength: number
): { start: number; end: number; isPartial: boolean } {
  if (totalLength <= 0) {
    if (rangeHeader) {
      const m = rangeHeader.match(/bytes=(\d+)-(\d*)/i);
      if (m) {
        const start = Number.parseInt(m[1], 10);
        const rawEnd = m[2] ? Number.parseInt(m[2], 10) : start + MAX_CHUNK_BYTES - 1;
        return {
          start,
          end: Math.min(rawEnd, start + MAX_CHUNK_BYTES - 1),
          isPartial: true,
        };
      }
    }
    return { start: 0, end: MAX_CHUNK_BYTES - 1, isPartial: true };
  }

  if (rangeHeader) {
    const m = rangeHeader.match(/bytes=(\d+)-(\d*)/i);
    if (m) {
      const start = Math.min(Number.parseInt(m[1], 10), Math.max(0, totalLength - 1));
      const requestedEnd = m[2]
        ? Math.min(Number.parseInt(m[2], 10), totalLength - 1)
        : totalLength - 1;
      const chunkEnd = Math.min(requestedEnd, start + MAX_CHUNK_BYTES - 1);
      return { start, end: Math.max(start, chunkEnd), isPartial: true };
    }
  }

  if (totalLength <= MAX_CHUNK_BYTES) {
    return { start: 0, end: totalLength - 1, isPartial: false };
  }
  return { start: 0, end: MAX_CHUNK_BYTES - 1, isPartial: true };
}

export async function handleYouTubeAudioStream(req: Request, res: Response): Promise<void> {
  setAudioCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const videoId = req.params.videoId?.trim() || '';
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    res.status(400).json({ error: 'Invalid videoId.' });
    return;
  }

  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
  let stream = await resolveYouTubeAudioStream(videoId, forceRefresh);
  if (!stream) {
    res.status(404).json({ error: 'Audio stream currently unavailable across public instances.' });
    return;
  }

  const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
  let range = parseByteRange(rangeHeader, stream.contentLength);

  if (req.method === 'HEAD') {
    res.setHeader('Content-Type', stream.mimeType);
    res.setHeader('Accept-Ranges', 'bytes');
    if (stream.contentLength > 0) {
      res.setHeader('Content-Length', String(stream.contentLength));
    }
    res.status(200).end();
    return;
  }

  const fetchUpstream = async (
    target: ResolvedAudioStream,
    r: { start: number; end: number },
    clientSignal: AbortSignal
  ) => {
    const controller = new AbortController();
    const onClientAbort = () => controller.abort();
    clientSignal.addEventListener('abort', onClientAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), 14000);
    try {
      return await fetch(target.url, {
        headers: {
          'User-Agent': target.userAgent,
          Range: `bytes=${r.start}-${r.end}`,
        },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
      clientSignal.removeEventListener('abort', onClientAbort);
    }
  };

  const clientAbort = new AbortController();
  const onResClose = () => {
    if (!res.writableEnded) {
      clientAbort.abort();
    }
  };
  res.on('close', onResClose);

  try {
    let upstream: globalThis.Response | null = null;
    try {
      upstream = await fetchUpstream(stream, range, clientAbort.signal);
    } catch {
      upstream = null;
    }

    // Rotate to a fresh mirror/client if upstream failed, timed out, or returned 403/410/5xx
    if (
      !clientAbort.signal.aborted &&
      (!upstream ||
        upstream.status === 403 ||
        upstream.status === 410 ||
        upstream.status >= 500)
    ) {
      if (stream.sourceOrigin !== 'https://www.youtube.com') {
        markInstanceFailed(stream.sourceOrigin);
      }
      const refreshed = await resolveYouTubeAudioStream(videoId, true);
      if (refreshed) {
        stream = refreshed;
        range = parseByteRange(rangeHeader, stream.contentLength);
        try {
          upstream = await fetchUpstream(stream, range, clientAbort.signal);
        } catch {
          upstream = null;
        }
      }
    }

    if (clientAbort.signal.aborted) {
      return;
    }

    if (!upstream || (!upstream.ok && upstream.status !== 206)) {
      res.status(502).json({ error: 'Upstream audio stream error.' });
      return;
    }

    const upstreamContentRange = upstream.headers.get('content-range');
    const upstreamContentLength = upstream.headers.get('content-length');
    const upstreamContentType = upstream.headers.get('content-type') || stream.mimeType;

    res.setHeader('Content-Type', upstreamContentType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=600');

    if (upstream.body) {
      const expectedLength = upstreamContentLength
        ? Number.parseInt(upstreamContentLength, 10)
        : Math.max(0, range.end - range.start + 1);
      if (Number.isFinite(expectedLength) && expectedLength > 0) {
        res.setHeader('Content-Length', String(expectedLength));
      }

      if (range.isPartial || upstream.status === 206) {
        const total =
          stream.contentLength > 0
            ? stream.contentLength
            : range.start + Math.max(1, expectedLength);
        const actualEnd = range.start + Math.max(0, expectedLength - 1);
        res.setHeader(
          'Content-Range',
          upstreamContentRange || `bytes ${range.start}-${actualEnd}/${total}`
        );
        res.status(206);
      } else {
        res.status(200);
      }

      const reader = upstream.body.getReader();
      try {
        while (true) {
          if (clientAbort.signal.aborted) {
            await reader.cancel().catch(() => {});
            break;
          }
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            if (!res.write(Buffer.from(value))) {
              await new Promise<void>((resolve) => {
                res.once('drain', resolve);
                clientAbort.signal.addEventListener('abort', () => resolve(), { once: true });
              });
            }
          }
        }
      } finally {
        reader.releaseLock();
      }
      if (!res.writableEnded) {
        res.end();
      }
      return;
    }

    const buffer = Buffer.from(await upstream.arrayBuffer());
    res.setHeader('Content-Length', String(buffer.byteLength));
    if (range.isPartial || upstream.status === 206) {
      const total = stream.contentLength > 0 ? stream.contentLength : range.start + buffer.byteLength;
      const actualEnd = range.start + Math.max(0, buffer.byteLength - 1);
      res.setHeader(
        'Content-Range',
        upstreamContentRange || `bytes ${range.start}-${actualEnd}/${total}`
      );
      res.status(206).send(buffer);
      return;
    }

    res.status(200).send(buffer);
  } catch {
    if (!res.headersSent) {
      res.status(504).json({ error: 'Audio stream request timed out.' });
    } else if (!res.writableEnded) {
      res.end();
    }
  } finally {
    res.off('close', onResClose);
  }
}

// ============================================================================
// Progressive MP4 Video Download Stream Proxy (for Offline Local Device Storage)
// ============================================================================

interface ResolvedDownloadStream {
  url: string;
  mimeType: string;
  mediaKind: 'video' | 'audio';
  contentLength: number;
  userAgent: string;
  sourceOrigin: string;
  expiresAt: number;
}

const DOWNLOAD_STREAM_CACHE = new Map<string, ResolvedDownloadStream>();
const MAX_DOWNLOAD_BYTES = 160 * 1024 * 1024; // 160 MB safety cap

interface ProgressiveFormatLike extends AdaptiveFormatLike {
  videoOnly?: boolean;
  quality?: string;
  qualityLabel?: string;
  height?: number;
  audioChannels?: number;
}

function pickBestProgressiveVideoFormat(
  formats: ProgressiveFormatLike[]
): ProgressiveFormatLike | null {
  const muxed = formats.filter((f) => {
    if (typeof f.url !== 'string' || !f.url.startsWith('http')) return false;
    if (f.videoOnly === true) return false;
    const itag = parseItagNumber(f.itag);
    // Reject invalid/synthetic proxy streams (e.g. itag: -1 / contentLength: -1 Odysee redirects)
    if (itag < 0) return false;
    const rawLen = Number(f.contentLength ?? f.clen ?? 0);
    if (Number.isFinite(rawLen) && rawLen < 0) return false;
    const mime = (f.mimeType || f.type || '').toLowerCase();
    return mime.includes('video/mp4') || mime.startsWith('video/');
  });
  if (muxed.length === 0) return null;

  // Prefer itag 18 (360p H.264 + AAC progressive MP4 — universal playback & fast mobile storage)
  const itag18 = muxed.find((f) => parseItagNumber(f.itag) === 18);
  if (itag18) return itag18;

  // Next prefer 360p–720p MP4 progressive streams
  const mp4Muxed = muxed
    .filter((f) => (f.mimeType || f.type || '').toLowerCase().includes('video/mp4'))
    .sort((a, b) => {
      const ha = Number(a.height) || Number.parseInt(a.qualityLabel || a.quality || '0', 10) || 360;
      const hb = Number(b.height) || Number.parseInt(b.qualityLabel || b.quality || '0', 10) || 360;
      const scoreA = ha >= 360 && ha <= 720 ? 1000 - Math.abs(ha - 480) : 500 - Math.abs(ha - 480);
      const scoreB = hb >= 360 && hb <= 720 ? 1000 - Math.abs(hb - 480) : 500 - Math.abs(hb - 480);
      return scoreB - scoreA;
    });
  return mp4Muxed[0] ?? muxed[0] ?? null;
}

async function queryPipedDownloadOrigin(
  base: string,
  videoId: string
): Promise<ResolvedDownloadStream> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3200);
  try {
    const res = await fetch(`${base}/streams/${encodeURIComponent(videoId)}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CamTube/1.0)' },
      signal: controller.signal,
    });
    if (!res.ok) {
      markInstanceFailed(base);
      throw new Error(`Piped HTTP ${res.status}`);
    }
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('json')) {
      markInstanceFailed(base);
      throw new Error('Piped non-JSON');
    }
    const data = (await res.json()) as {
      livestream?: boolean;
      videoStreams?: ProgressiveFormatLike[];
      audioStreams?: AdaptiveFormatLike[];
    };
    if (data?.livestream) throw new Error('livestream');
    const chosenVideo = pickBestProgressiveVideoFormat(data?.videoStreams ?? []);
    if (chosenVideo?.url) {
      markInstanceHealthy(base);
      return {
        url: chosenVideo.url,
        mimeType: (chosenVideo.mimeType || 'video/mp4').split(';')[0].trim() || 'video/mp4',
        mediaKind: 'video',
        contentLength: parseContentLength(chosenVideo),
        userAgent: 'Mozilla/5.0 (compatible; CamTube/1.0)',
        sourceOrigin: base,
        expiresAt: computeStreamExpiry(chosenVideo.url),
      };
    }
    const chosenAudio = pickBestAudioFormat(data?.audioStreams ?? []);
    if (chosenAudio?.url) {
      markInstanceHealthy(base);
      return {
        url: chosenAudio.url,
        mimeType: (chosenAudio.mimeType || 'audio/mp4').split(';')[0].trim() || 'audio/mp4',
        mediaKind: 'audio',
        contentLength: parseContentLength(chosenAudio),
        userAgent: 'Mozilla/5.0 (compatible; CamTube/1.0)',
        sourceOrigin: base,
        expiresAt: computeStreamExpiry(chosenAudio.url),
      };
    }
    markInstanceFailed(base);
    throw new Error('no playable stream');
  } catch (err) {
    if (!(err instanceof Error && err.message === 'livestream')) {
      markInstanceFailed(base);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveDownloadViaPiped(videoId: string): Promise<ResolvedDownloadStream | null> {
  const pool = rotateInstances(await getPipedPool(), pipedRotationCursor++).slice(0, 5);
  if (pool.length === 0) return null;
  try {
    return await Promise.any(pool.map((base) => queryPipedDownloadOrigin(base, videoId)));
  } catch {
    return null;
  }
}

async function queryInvidiousDownloadOrigin(
  base: string,
  videoId: string
): Promise<ResolvedDownloadStream> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3200);
  try {
    const res = await fetch(`${base}/api/v1/videos/${encodeURIComponent(videoId)}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CamTube/1.0)' },
      signal: controller.signal,
    });
    if (!res.ok) {
      markInstanceFailed(base);
      throw new Error(`Invidious HTTP ${res.status}`);
    }
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('json')) {
      markInstanceFailed(base);
      throw new Error('Invidious non-JSON');
    }
    const data = (await res.json()) as {
      liveNow?: boolean;
      formatStreams?: ProgressiveFormatLike[];
      adaptiveFormats?: AdaptiveFormatLike[];
    };
    if (data?.liveNow) throw new Error('livestream');
    const chosenVideo = pickBestProgressiveVideoFormat(data?.formatStreams ?? []);
    if (chosenVideo?.url) {
      markInstanceHealthy(base);
      return {
        url: chosenVideo.url,
        mimeType:
          (chosenVideo.mimeType || chosenVideo.type || 'video/mp4').split(';')[0].trim() ||
          'video/mp4',
        mediaKind: 'video',
        contentLength: parseContentLength(chosenVideo),
        userAgent: 'Mozilla/5.0 (compatible; CamTube/1.0)',
        sourceOrigin: base,
        expiresAt: computeStreamExpiry(chosenVideo.url),
      };
    }
    const chosenAudio = pickBestAudioFormat(data?.adaptiveFormats ?? []);
    if (chosenAudio?.url) {
      markInstanceHealthy(base);
      return {
        url: chosenAudio.url,
        mimeType:
          (chosenAudio.mimeType || chosenAudio.type || 'audio/mp4').split(';')[0].trim() ||
          'audio/mp4',
        mediaKind: 'audio',
        contentLength: parseContentLength(chosenAudio),
        userAgent: 'Mozilla/5.0 (compatible; CamTube/1.0)',
        sourceOrigin: base,
        expiresAt: computeStreamExpiry(chosenAudio.url),
      };
    }
    markInstanceFailed(base);
    throw new Error('no playable stream');
  } catch (err) {
    if (!(err instanceof Error && err.message === 'livestream')) {
      markInstanceFailed(base);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveDownloadViaInvidious(videoId: string): Promise<ResolvedDownloadStream | null> {
  const pool = rotateInstances(await getInvidiousPool(), invidiousRotationCursor++).slice(0, 5);
  if (pool.length === 0) return null;
  try {
    return await Promise.any(pool.map((base) => queryInvidiousDownloadOrigin(base, videoId)));
  } catch {
    return null;
  }
}

async function resolveDownloadViaInnertube(videoId: string): Promise<ResolvedDownloadStream | null> {
  const clients = [
    {
      ua: ANDROID_VR_UA,
      headers: { 'X-YouTube-Client-Name': '28', 'X-YouTube-Client-Version': '1.62.27' },
      client: {
        clientName: 'ANDROID_VR',
        clientVersion: '1.62.27',
        deviceMake: 'Oculus',
        deviceModel: 'Quest 3',
        androidSdkVersion: 32,
        hl: 'en',
        gl: 'US',
      },
    },
    {
      ua: IOS_UA,
      headers: { 'X-YouTube-Client-Name': '5', 'X-YouTube-Client-Version': '20.10.4' },
      client: {
        clientName: 'IOS',
        clientVersion: '20.10.4',
        deviceMake: 'Apple',
        deviceModel: 'iPhone16,2',
        osName: 'iPhone',
        osVersion: '18.3.2.22D82',
        hl: 'en',
        gl: 'US',
      },
    },
    {
      ua: 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip',
      headers: { 'X-YouTube-Client-Name': '3', 'X-YouTube-Client-Version': '20.10.38' },
      client: {
        clientName: 'ANDROID',
        clientVersion: '20.10.38',
        osName: 'Android',
        osVersion: '14',
        androidSdkVersion: 34,
        hl: 'en',
        gl: 'US',
      },
    },
  ];

  const attempt = async (cfg: (typeof clients)[number]): Promise<ResolvedDownloadStream> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3200);
    try {
      const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': cfg.ua,
          ...cfg.headers,
        },
        body: JSON.stringify({
          videoId,
          context: { client: cfg.client },
          contentCheckOk: true,
          racyCheckOk: true,
        }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const data = (await res.json()) as {
        playabilityStatus?: { status?: string };
        streamingData?: {
          formats?: ProgressiveFormatLike[];
          adaptiveFormats?: AdaptiveFormatLike[];
        };
        videoDetails?: { isLiveContent?: boolean };
      };
      if (data?.videoDetails?.isLiveContent) throw new Error('livestream');
      if (data?.playabilityStatus?.status !== 'OK') throw new Error('not ok');

      const chosenVideo = pickBestProgressiveVideoFormat(data?.streamingData?.formats ?? []);
      if (chosenVideo?.url) {
        return {
          url: chosenVideo.url,
          mimeType: (chosenVideo.mimeType || 'video/mp4').split(';')[0].trim() || 'video/mp4',
          mediaKind: 'video',
          contentLength: parseContentLength(chosenVideo),
          userAgent: cfg.ua,
          sourceOrigin: 'https://www.youtube.com',
          expiresAt: computeStreamExpiry(chosenVideo.url),
        };
      }

      const chosenAudio = pickBestAudioFormat(data?.streamingData?.adaptiveFormats ?? []);
      if (chosenAudio?.url) {
        return {
          url: chosenAudio.url,
          mimeType: (chosenAudio.mimeType || 'audio/mp4').split(';')[0].trim() || 'audio/mp4',
          mediaKind: 'audio',
          contentLength: parseContentLength(chosenAudio),
          userAgent: cfg.ua,
          sourceOrigin: 'https://www.youtube.com',
          expiresAt: computeStreamExpiry(chosenAudio.url),
        };
      }
      throw new Error('no url');
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    return await Promise.any(clients.map((cfg) => attempt(cfg)));
  } catch {
    return null;
  }
}

export async function resolveYouTubeDownloadStream(
  videoId: string,
  forceRefresh = false
): Promise<ResolvedDownloadStream | null> {
  if (!forceRefresh) {
    const cached = DOWNLOAD_STREAM_CACHE.get(videoId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached;
    }
  }

  const requireNonNull = async (
    p: Promise<ResolvedDownloadStream | null>
  ): Promise<ResolvedDownloadStream> => {
    const val = await p;
    if (!val) throw new Error('unresolved');
    return val;
  };

  // Race keyless public Invidious + Innertube + Piped concurrently with a strict 5.5s ceiling
  // so healthy videos resolve in < 1s and restricted/live videos fail cleanly without hanging the UI.
  let resolveTimer: ReturnType<typeof setTimeout> | null = null;
  let resolved: ResolvedDownloadStream | null = null;
  try {
    resolved = await Promise.race([
      Promise.any([
        requireNonNull(resolveDownloadViaInvidious(videoId)),
        requireNonNull(resolveDownloadViaInnertube(videoId)),
        requireNonNull(resolveDownloadViaPiped(videoId)),
      ]),
      new Promise<null>((resolve) => {
        resolveTimer = setTimeout(() => resolve(null), 5_500);
      }),
    ]);
  } catch {
    resolved = null;
  } finally {
    if (resolveTimer) clearTimeout(resolveTimer);
  }

  if (resolved) {
    if (DOWNLOAD_STREAM_CACHE.size > 200) {
      const oldestKey = DOWNLOAD_STREAM_CACHE.keys().next().value;
      if (oldestKey) DOWNLOAD_STREAM_CACHE.delete(oldestKey);
    }
    DOWNLOAD_STREAM_CACHE.set(videoId, resolved);
  }

  return resolved;
}

const DOWNLOAD_UPSTREAM_SLICE_BYTES = 1_572_864; // 1.5 MB slices avoid YouTube CDN throttling

async function fetchDownloadSlice(
  stream: ResolvedDownloadStream,
  start: number,
  end: number,
  clientSignal: AbortSignal
): Promise<globalThis.Response> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  clientSignal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), 14_000);
  try {
    return await fetch(stream.url, {
      headers: {
        'User-Agent': stream.userAgent,
        Range: `bytes=${start}-${end}`,
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
    clientSignal.removeEventListener('abort', onAbort);
  }
}

export async function handleYouTubeVideoDownload(req: Request, res: Response): Promise<void> {
  setAudioCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const rawVideoId =
    (typeof req.params.videoId === 'string' && req.params.videoId.trim()) ||
    (typeof req.query.videoId === 'string' && req.query.videoId.trim()) ||
    (typeof req.query.id === 'string' && req.query.id.trim()) ||
    '';
  const videoId = rawVideoId;
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    res.status(400).json({ error: 'Invalid videoId.' });
    return;
  }

  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
  const asAttachment = req.query.attachment === '1' || req.query.attachment === 'true';
  const rawTitle = typeof req.query.title === 'string' ? req.query.title : videoId;
  const safeFileBase =
    rawTitle
      .replace(/[^\p{L}\p{N}\s_-]+/gu, '')
      .trim()
      .replace(/\s+/g, '_')
      .slice(0, 64) || videoId;

  let stream = await resolveYouTubeDownloadStream(videoId, forceRefresh);
  if (!stream) {
    res.status(404).json({ error: 'Offline download stream currently unavailable for this video.' });
    return;
  }

  if (stream.contentLength > MAX_DOWNLOAD_BYTES) {
    res.status(413).json({ error: 'Video exceeds the 160 MB offline download limit.' });
    return;
  }

  const ext = stream.mediaKind === 'video' ? 'mp4' : 'm4a';
  res.setHeader('X-CamTube-Media-Kind', stream.mediaKind);

  if (req.method === 'HEAD') {
    res.setHeader('Content-Type', stream.mimeType);
    res.setHeader('Accept-Ranges', 'bytes');
    if (stream.contentLength > 0) {
      res.setHeader('Content-Length', String(stream.contentLength));
    }
    res.status(200).end();
    return;
  }

  const clientAbort = new AbortController();
  const onResClose = () => {
    if (!res.writableEnded) {
      clientAbort.abort();
    }
  };
  res.on('close', onResClose);

  // Helper to stream a ReadableStream into Express res with per-chunk stall timeout & abort-safe drain
  const pipeResponseBody = async (
    body: ReadableStream<Uint8Array>,
    onBytes: (count: number) => boolean
  ): Promise<number> => {
    const reader = body.getReader();
    let written = 0;
    try {
      while (true) {
        if (clientAbort.signal.aborted) {
          await reader.cancel().catch(() => {});
          break;
        }
        let stallTimer: ReturnType<typeof setTimeout> | null = null;
        const readResult = await Promise.race([
          reader.read(),
          new Promise<never>((_, reject) => {
            stallTimer = setTimeout(() => reject(new Error('Upstream stream stalled')), 14_000);
          }),
        ]).finally(() => {
          if (stallTimer) clearTimeout(stallTimer);
        });
        const { done, value } = readResult;
        if (done) break;
        if (value && value.byteLength > 0) {
          written += value.byteLength;
          if (!onBytes(value.byteLength)) {
            await reader.cancel().catch(() => {});
            break;
          }
          if (!res.write(Buffer.from(value))) {
            await new Promise<void>((resolve) => {
              const doneDrain = () => {
                clientAbort.signal.removeEventListener('abort', doneDrain);
                res.off('drain', doneDrain);
                resolve();
              };
              res.once('drain', doneDrain);
              clientAbort.signal.addEventListener('abort', doneDrain, { once: true });
            });
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
    return written;
  };

  try {
    // Support explicit client Range header pass-through (1.5 MB max slice)
    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
    const requestedSlice = rangeHeader
      ? parseByteRange(rangeHeader, stream.contentLength)
      : { start: 0, end: DOWNLOAD_UPSTREAM_SLICE_BYTES - 1, isPartial: false };

    let firstUpstream: globalThis.Response | null = null;
    try {
      firstUpstream = await fetchDownloadSlice(
        stream,
        requestedSlice.start,
        requestedSlice.end,
        clientAbort.signal
      );
    } catch {
      firstUpstream = null;
    }

    // Retry with a refreshed stream or audio fallback if first slice failed/blocked
    if (
      !clientAbort.signal.aborted &&
      (!firstUpstream ||
        (!firstUpstream.ok && firstUpstream.status !== 206) ||
        !firstUpstream.body)
    ) {
      if (stream.sourceOrigin !== 'https://www.youtube.com') {
        markInstanceFailed(stream.sourceOrigin);
      }
      const refreshed =
        (await resolveYouTubeDownloadStream(videoId, true)) ??
        (await resolveYouTubeAudioStream(videoId, true).then((a) =>
          a
            ? {
                url: a.url,
                mimeType: a.mimeType,
                mediaKind: 'audio' as const,
                contentLength: a.contentLength,
                userAgent: a.userAgent,
                sourceOrigin: a.sourceOrigin,
                expiresAt: a.expiresAt,
              }
            : null
        ));
      if (refreshed) {
        stream = refreshed;
        try {
          firstUpstream = await fetchDownloadSlice(
            stream,
            requestedSlice.start,
            requestedSlice.end,
            clientAbort.signal
          );
        } catch {
          firstUpstream = null;
        }
      }
    }

    if (clientAbort.signal.aborted) {
      return;
    }

    if (!firstUpstream || (!firstUpstream.ok && firstUpstream.status !== 206) || !firstUpstream.body) {
      res.status(502).json({ error: 'Upstream video download error.' });
      return;
    }

    const totalFromRange = parseTotalFromContentRange(firstUpstream.headers.get('content-range'));
    const sliceLenHeader = Number.parseInt(firstUpstream.headers.get('content-length') || '0', 10) || 0;
    const totalLength =
      totalFromRange > 0
        ? totalFromRange
        : firstUpstream.status === 200 && sliceLenHeader > 0
          ? sliceLenHeader
          : stream.contentLength;

    if (totalLength > MAX_DOWNLOAD_BYTES) {
      clientAbort.abort();
      res.status(413).json({ error: 'Video exceeds the 160 MB offline download limit.' });
      return;
    }

    const contentType = firstUpstream.headers.get('content-type') || stream.mimeType;
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('X-CamTube-Media-Kind', stream.mediaKind);
    if (asAttachment) {
      res.setHeader('Content-Disposition', `attachment; filename="${safeFileBase}.${ext}"`);
    }

    // If client explicitly asked for a byte Range, return 206 for just that slice
    if (rangeHeader && (firstUpstream.status === 206 || requestedSlice.isPartial)) {
      if (sliceLenHeader > 0) {
        res.setHeader('Content-Length', String(sliceLenHeader));
      }
      const cr =
        firstUpstream.headers.get('content-range') ||
        `bytes ${requestedSlice.start}-${requestedSlice.start + Math.max(0, sliceLenHeader - 1)}/${totalLength || '*'}`;
      res.setHeader('Content-Range', cr);
      res.status(206);
      res.flushHeaders?.();
      await pipeResponseBody(firstUpstream.body, () => true);
      if (!res.writableEnded) res.end();
      return;
    }

    // Full download: emit exact Content-Length immediately & flush headers so browser progress starts at 1% -> 100% smoothly!
    if (totalLength > 0) {
      res.setHeader('Content-Length', String(totalLength));
    }
    res.status(200);
    res.flushHeaders?.();

    let totalSent = 0;
    const checkCap = (n: number) => {
      totalSent += n;
      return totalSent <= MAX_DOWNLOAD_BYTES;
    };

    const firstWritten = await pipeResponseBody(firstUpstream.body, checkCap);

    // If upstream served a 206 slice and there are remaining bytes, loop fast 1.5 MB Range slices to completion!
    if (
      !clientAbort.signal.aborted &&
      firstUpstream.status === 206 &&
      totalLength > 0 &&
      firstWritten > 0
    ) {
      let nextOffset = firstWritten;
      while (
        !clientAbort.signal.aborted &&
        nextOffset < totalLength &&
        totalSent < MAX_DOWNLOAD_BYTES
      ) {
        const sliceEnd = Math.min(totalLength - 1, nextOffset + DOWNLOAD_UPSTREAM_SLICE_BYTES - 1);
        let sliceRes: globalThis.Response | null = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const r = await fetchDownloadSlice(stream, nextOffset, sliceEnd, clientAbort.signal);
            if ((r.ok || r.status === 206) && r.body) {
              sliceRes = r;
              break;
            }
          } catch {
            if (clientAbort.signal.aborted) break;
          }
        }
        if (!sliceRes?.body) {
          break;
        }
        const chunkBytes = await pipeResponseBody(sliceRes.body, checkCap);
        if (chunkBytes <= 0) break;
        nextOffset += chunkBytes;
      }
    }

    if (!res.writableEnded) {
      res.end();
    }
  } catch {
    if (!res.headersSent) {
      res.status(504).json({ error: 'Offline download request timed out.' });
    } else if (!res.writableEnded) {
      res.end();
    }
  } finally {
    res.off('close', onResClose);
  }
}

export const handleOfflineMediaStream = handleYouTubeVideoDownload;
