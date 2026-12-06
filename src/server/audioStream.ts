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
  itag?: number;
  url?: string;
  mimeType?: string;
  type?: string;
  bitrate?: number;
  contentLength?: string | number;
  approxDurationMs?: string | number;
}

function setAudioCorsHeaders(res: Response): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type, Accept');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length, Content-Type');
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
    return typeof f.url === 'string' && f.url.startsWith('http') && mime.startsWith('audio/');
  });
  if (audioOnly.length === 0) return null;

  // Prefer itag 140 (128kbps AAC-LC in MP4 container — universal native iOS/Android/Desktop <audio> support)
  const itag140 = audioOnly.find((f) => f.itag === 140);
  if (itag140) return itag140;

  // Next prefer any audio/mp4 (AAC / m4a) sorted by bitrate descending
  const mp4Audio = audioOnly
    .filter((f) => (f.mimeType || f.type || '').includes('audio/mp4'))
    .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
  if (mp4Audio.length > 0) return mp4Audio[0];

  return audioOnly.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0] ?? null;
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

async function resolveViaRotatingPiped(videoId: string): Promise<ResolvedAudioStream | null> {
  const pool = rotateInstances(await getPipedPool(), pipedRotationCursor++);
  for (const base of pool.slice(0, 6)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch(`${base}/streams/${encodeURIComponent(videoId)}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CamTube/1.0)' },
        signal: controller.signal,
      });
      if (!res.ok) {
        markInstanceFailed(base);
        continue;
      }
      const data = (await res.json()) as {
        livestream?: boolean;
        duration?: number;
        audioStreams?: AdaptiveFormatLike[];
      };
      if (data?.livestream) return null;
      const chosen = pickBestAudioFormat(data?.audioStreams ?? []);
      if (chosen?.url) {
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
      }
      markInstanceFailed(base);
    } catch {
      markInstanceFailed(base);
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

async function resolveViaRotatingInvidious(videoId: string): Promise<ResolvedAudioStream | null> {
  const pool = rotateInstances(await getInvidiousPool(), invidiousRotationCursor++);
  for (const base of pool.slice(0, 6)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch(`${base}/api/v1/videos/${encodeURIComponent(videoId)}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CamTube/1.0)' },
        signal: controller.signal,
      });
      if (!res.ok) {
        markInstanceFailed(base);
        continue;
      }
      const data = (await res.json()) as {
        liveNow?: boolean;
        lengthSeconds?: number;
        adaptiveFormats?: AdaptiveFormatLike[];
      };
      if (data?.liveNow) return null;
      const chosen = pickBestAudioFormat(data?.adaptiveFormats ?? []);
      if (chosen?.url) {
        markInstanceHealthy(base);
        return {
          url: chosen.url,
          mimeType: (chosen.mimeType || chosen.type || 'audio/mp4').split(';')[0].trim() || 'audio/mp4',
          contentLength: Number.parseInt(String(chosen.contentLength ?? '0'), 10) || 0,
          durationSeconds: Number(data?.lengthSeconds) || 0,
          userAgent: 'Mozilla/5.0 (compatible; CamTube/1.0)',
          sourceOrigin: base,
          expiresAt: computeStreamExpiry(chosen.url),
        };
      }
      markInstanceFailed(base);
    } catch {
      markInstanceFailed(base);
    } finally {
      clearTimeout(timer);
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
    const timer = setTimeout(() => controller.abort(), 6000);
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

export async function resolveYouTubeAudioStream(
  videoId: string,
  forceRefresh = false
): Promise<ResolvedAudioStream | null> {
  if (!forceRefresh) {
    const cached = STREAM_CACHE.get(videoId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached;
    }
  }

  // Zero-config rotation: try rotating Piped -> rotating Invidious -> direct Innertube
  const resolved =
    (await resolveViaRotatingPiped(videoId)) ??
    (await resolveViaRotatingInvidious(videoId)) ??
    (await resolveViaInnertube(videoId));

  if (resolved) {
    if (STREAM_CACHE.size > 300) {
      const oldestKey = STREAM_CACHE.keys().next().value;
      if (oldestKey) STREAM_CACHE.delete(oldestKey);
    }
    STREAM_CACHE.set(videoId, resolved);
  }
  return resolved;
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

  const fetchUpstream = async (target: ResolvedAudioStream, r: { start: number; end: number }) => {
    const controller = new AbortController();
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
    }
  };

  try {
    let upstream = await fetchUpstream(stream, range);
    // Rotate to a fresh instance once if upstream returns 403/410
    if (upstream.status === 403 || upstream.status === 410) {
      if (stream.sourceOrigin !== 'https://www.youtube.com') {
        markInstanceFailed(stream.sourceOrigin);
      }
      const refreshed = await resolveYouTubeAudioStream(videoId, true);
      if (refreshed) {
        stream = refreshed;
        range = parseByteRange(rangeHeader, stream.contentLength);
        upstream = await fetchUpstream(stream, range);
      }
    }

    if (!upstream.ok && upstream.status !== 206) {
      res.status(502).json({ error: 'Upstream audio stream error.' });
      return;
    }

    const buffer = Buffer.from(await upstream.arrayBuffer());
    const upstreamContentRange = upstream.headers.get('content-range');
    const upstreamContentType = upstream.headers.get('content-type') || stream.mimeType;

    res.setHeader('Content-Type', upstreamContentType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'no-store');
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
    }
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
    const mime = (f.mimeType || f.type || '').toLowerCase();
    return mime.includes('video/mp4') || mime.startsWith('video/');
  });
  if (muxed.length === 0) return null;

  // Prefer itag 18 (360p H.264 + AAC progressive MP4 — universal playback & fast mobile storage)
  const itag18 = muxed.find((f) => f.itag === 18);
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

async function resolveDownloadViaPiped(videoId: string): Promise<ResolvedDownloadStream | null> {
  const pool = rotateInstances(await getPipedPool(), pipedRotationCursor++);
  for (const base of pool.slice(0, 6)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const res = await fetch(`${base}/streams/${encodeURIComponent(videoId)}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CamTube/1.0)' },
        signal: controller.signal,
      });
      if (!res.ok) {
        markInstanceFailed(base);
        continue;
      }
      const data = (await res.json()) as {
        livestream?: boolean;
        videoStreams?: ProgressiveFormatLike[];
      };
      if (data?.livestream) return null;
      const chosen = pickBestProgressiveVideoFormat(data?.videoStreams ?? []);
      if (chosen?.url) {
        markInstanceHealthy(base);
        return {
          url: chosen.url,
          mimeType: (chosen.mimeType || 'video/mp4').split(';')[0].trim() || 'video/mp4',
          mediaKind: 'video',
          contentLength: Number(chosen.contentLength) || 0,
          userAgent: 'Mozilla/5.0 (compatible; CamTube/1.0)',
          sourceOrigin: base,
          expiresAt: computeStreamExpiry(chosen.url),
        };
      }
    } catch {
      markInstanceFailed(base);
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

async function resolveDownloadViaInvidious(videoId: string): Promise<ResolvedDownloadStream | null> {
  const pool = rotateInstances(await getInvidiousPool(), invidiousRotationCursor++);
  for (const base of pool.slice(0, 6)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const res = await fetch(`${base}/api/v1/videos/${encodeURIComponent(videoId)}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CamTube/1.0)' },
        signal: controller.signal,
      });
      if (!res.ok) {
        markInstanceFailed(base);
        continue;
      }
      const data = (await res.json()) as {
        liveNow?: boolean;
        formatStreams?: ProgressiveFormatLike[];
      };
      if (data?.liveNow) return null;
      const chosen = pickBestProgressiveVideoFormat(data?.formatStreams ?? []);
      if (chosen?.url) {
        markInstanceHealthy(base);
        return {
          url: chosen.url,
          mimeType: (chosen.mimeType || chosen.type || 'video/mp4').split(';')[0].trim() || 'video/mp4',
          mediaKind: 'video',
          contentLength: Number.parseInt(String(chosen.contentLength ?? '0'), 10) || 0,
          userAgent: 'Mozilla/5.0 (compatible; CamTube/1.0)',
          sourceOrigin: base,
          expiresAt: computeStreamExpiry(chosen.url),
        };
      }
    } catch {
      markInstanceFailed(base);
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

async function resolveDownloadViaInnertube(videoId: string): Promise<ResolvedDownloadStream | null> {
  const clients = [
    {
      ua: ANDROID_VR_UA,
      headers: { 'X-YouTube-Client-Name': '28', 'X-YouTube-Client-Version': '1.56.21' },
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
  ];

  for (const cfg of clients) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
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
        streamingData?: { formats?: ProgressiveFormatLike[] };
        videoDetails?: { isLiveContent?: boolean };
      };
      if (data?.videoDetails?.isLiveContent) return null;
      if (data?.playabilityStatus?.status !== 'OK') continue;

      const chosen = pickBestProgressiveVideoFormat(data?.streamingData?.formats ?? []);
      if (!chosen?.url) continue;

      return {
        url: chosen.url,
        mimeType: (chosen.mimeType || 'video/mp4').split(';')[0].trim() || 'video/mp4',
        mediaKind: 'video',
        contentLength: Number.parseInt(String(chosen.contentLength ?? '0'), 10) || 0,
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

  let resolved =
    (await resolveDownloadViaInnertube(videoId)) ??
    (await resolveDownloadViaPiped(videoId)) ??
    (await resolveDownloadViaInvidious(videoId));

  // Fallback to audio-only MP4 if progressive muxed MP4 is unavailable for this video
  if (!resolved) {
    const audioFallback = await resolveYouTubeAudioStream(videoId, forceRefresh);
    if (audioFallback) {
      resolved = {
        url: audioFallback.url,
        mimeType: audioFallback.mimeType,
        mediaKind: 'audio',
        contentLength: audioFallback.contentLength,
        userAgent: audioFallback.userAgent,
        sourceOrigin: audioFallback.sourceOrigin,
        expiresAt: audioFallback.expiresAt,
      };
    }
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

export async function handleYouTubeVideoDownload(req: Request, res: Response): Promise<void> {
  setAudioCorsHeaders(res);
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Content-Range, Accept-Ranges, Content-Length, Content-Type, X-CamTube-Media-Kind, Content-Disposition'
  );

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
    if (stream.contentLength > 0) {
      res.setHeader('Content-Length', String(stream.contentLength));
    }
    res.status(200).end();
    return;
  }

  const controller = new AbortController();
  const abortOnClose = () => controller.abort();
  req.on('close', abortOnClose);
  const timer = setTimeout(() => controller.abort(), 90_000);

  try {
    let upstream = await fetch(stream.url, {
      headers: { 'User-Agent': stream.userAgent },
      signal: controller.signal,
    });

    if (upstream.status === 403 || upstream.status === 410) {
      const refreshed = await resolveYouTubeDownloadStream(videoId, true);
      if (refreshed) {
        stream = refreshed;
        upstream = await fetch(stream.url, {
          headers: { 'User-Agent': stream.userAgent },
          signal: controller.signal,
        });
      }
    }

    if (!upstream.ok || !upstream.body) {
      res.status(502).json({ error: 'Upstream video download error.' });
      return;
    }

    const upstreamLen = Number.parseInt(upstream.headers.get('content-length') || '0', 10) || stream.contentLength;
    if (upstreamLen > MAX_DOWNLOAD_BYTES) {
      controller.abort();
      res.status(413).json({ error: 'Video exceeds the 160 MB offline download limit.' });
      return;
    }

    res.setHeader('Content-Type', upstream.headers.get('content-type') || stream.mimeType);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-CamTube-Media-Kind', stream.mediaKind);
    if (upstreamLen > 0) {
      res.setHeader('Content-Length', String(upstreamLen));
    }
    if (asAttachment) {
      res.setHeader('Content-Disposition', `attachment; filename="${safeFileBase}.${ext}"`);
    }

    const reader = upstream.body.getReader();
    let totalSent = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalSent += value.byteLength;
        if (totalSent > MAX_DOWNLOAD_BYTES) {
          controller.abort();
          break;
        }
        if (!res.write(Buffer.from(value))) {
          await new Promise<void>((resolve) => res.once('drain', resolve));
        }
      }
    }
    res.end();
  } catch {
    if (!res.headersSent) {
      res.status(504).json({ error: 'Offline download request timed out.' });
    } else {
      res.end();
    }
  } finally {
    clearTimeout(timer);
    req.off('close', abortOnClose);
  }
}
