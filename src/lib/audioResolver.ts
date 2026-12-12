/**
 * Zero-config client-side rotating Piped & Invidious audio stream resolver.
 * Races batches of public instances in parallel with automatic rotation and cooldowns
 * so HTML5 <audio> resolves fast without freezing and plays reliably on lock screen.
 */

export interface DirectAudioCandidate {
  url: string;
  origin: string;
  provider: 'piped' | 'invidious';
}

interface RawAudioFormat {
  itag?: number | string;
  url?: string;
  mimeType?: string;
  type?: string;
  bitrate?: number | string;
}

const STATIC_PIPED_APIS = [
  'https://api.piped.private.coffee',
  'https://pipedapi.kavin.rocks',
  'https://pipedapi-libre.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://pipedapi.leptons.xyz',
  'https://pipedapi.drgns.space',
  'https://pipedapi.ducks.party',
  'https://pipedapi.nosebs.ru',
];

const STATIC_INVIDIOUS_APIS = [
  'https://invidious.ducks.party',
  'https://inv.nadeko.net',
  'https://invidious.nerdvpn.de',
  'https://invidious.tiekoetter.com',
  'https://inv.perditum.com',
  'https://yt.artemislena.eu',
  'https://yewtu.be',
];

const COOLDOWN_MS = 5 * 60 * 1000;
const DISCOVERY_TTL_MS = 30 * 60 * 1000;
const INSTANCE_TIMEOUT_MS = 3200;

const failedOrigins = new Map<string, number>();
const resolvedCache = new Map<string, { candidate: DirectAudioCandidate; expiresAt: number }>();

let pipedCursor = 0;
let invidiousCursor = 0;
let discoveredPipedHosts: string[] = [];
let discoveredInvidiousHosts: string[] = [];
let discoveryLastFetchedAt = 0;
let discoveryPromise: Promise<void> | null = null;

function isCoolingDown(origin: string): boolean {
  const until = failedOrigins.get(origin);
  if (!until) return false;
  if (Date.now() >= until) {
    failedOrigins.delete(origin);
    return false;
  }
  return true;
}

export function markAudioOriginFailed(origin: string): void {
  failedOrigins.set(origin, Date.now() + COOLDOWN_MS);
}

export function markAudioOriginHealthy(origin: string): void {
  failedOrigins.delete(origin);
}

function getStreamExpiry(url: string): number {
  const fallback = Date.now() + 15 * 60 * 1000;
  try {
    const parsed = new URL(url);
    const exp = Number.parseInt(parsed.searchParams.get('expire') || '', 10);
    if (Number.isFinite(exp) && exp > 1_600_000_000) {
      return Math.min(fallback, exp * 1000 - 90_000);
    }
  } catch {
    // Ignore parse failure
  }
  return fallback;
}

function pickPreferredAudioUrl(formats: RawAudioFormat[]): string | null {
  const audioOnly = formats.filter((f) => {
    const mime = f.mimeType || f.type || '';
    const itagNum = Number.parseInt(String(f.itag ?? 0), 10);
    return (
      typeof f.url === 'string' &&
      f.url.startsWith('http') &&
      mime.startsWith('audio/') &&
      (!Number.isFinite(itagNum) || itagNum >= 0)
    );
  });
  if (audioOnly.length === 0) return null;

  // Prefer itag 140 (128kbps AAC in MP4 container — universal iOS Safari & Android Chrome lock-screen support)
  const itag140 = audioOnly.find((f) => Number.parseInt(String(f.itag ?? 0), 10) === 140);
  if (itag140?.url) return itag140.url;

  const mp4 = audioOnly
    .filter((f) => (f.mimeType || f.type || '').includes('audio/mp4'))
    .sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0));
  if (mp4[0]?.url) return mp4[0].url;

  return audioOnly.sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0))[0]?.url ?? null;
}

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal, cache: 'no-store' });
  } finally {
    window.clearTimeout(timer);
  }
}

async function refreshLiveInstanceLists(): Promise<void> {
  if (Date.now() - discoveryLastFetchedAt < DISCOVERY_TTL_MS) return;
  if (discoveryPromise) return discoveryPromise;

  discoveryPromise = (async () => {
    const [pipedRes, invRes] = await Promise.allSettled([
      fetchWithTimeout('https://piped-instances.kavin.rocks/', 2500).then((r) =>
        r.ok ? (r.json() as Promise<Array<{ api_url?: string }>>) : []
      ),
      fetchWithTimeout('https://api.invidious.io/instances.json?sort_by=type,users', 2500).then(
        (r) =>
          r.ok
            ? (r.json() as Promise<Array<[string, { type?: string; api?: boolean }]>>)
            : []
      ),
    ]);

    if (pipedRes.status === 'fulfilled' && Array.isArray(pipedRes.value)) {
      discoveredPipedHosts = pipedRes.value
        .map((x) => (x?.api_url || '').trim().replace(/\/+$/, ''))
        .filter((u) => u.startsWith('https://'))
        .slice(0, 10);
    }

    if (invRes.status === 'fulfilled' && Array.isArray(invRes.value)) {
      discoveredInvidiousHosts = invRes.value
        .filter(([, info]) => info?.type === 'https' && info?.api)
        .map(([host]) => `https://${host.replace(/\/+$/, '')}`)
        .slice(0, 8);
    }

    discoveryLastFetchedAt = Date.now();
  })().finally(() => {
    discoveryPromise = null;
  });

  return discoveryPromise;
}

function buildRotatedPool(
  dynamicHosts: string[],
  staticHosts: string[],
  cursor: number,
  excludeOrigins: Set<string>
): string[] {
  const merged = Array.from(new Set([...dynamicHosts, ...staticHosts])).filter(
    (h) => !excludeOrigins.has(h)
  );
  if (merged.length <= 1) return merged;
  const healthy = merged.filter((h) => !isCoolingDown(h));
  const active = healthy.length > 0 ? healthy : merged;
  const start = cursor % active.length;
  return [...active.slice(start), ...active.slice(0, start)];
}

async function queryInstance(
  videoId: string,
  target: { origin: string; provider: 'piped' | 'invidious' }
): Promise<DirectAudioCandidate> {
  const endpoint =
    target.provider === 'piped'
      ? `${target.origin}/streams/${encodeURIComponent(videoId)}`
      : `${target.origin}/api/v1/videos/${encodeURIComponent(videoId)}`;

  const res = await fetchWithTimeout(endpoint, INSTANCE_TIMEOUT_MS);
  if (!res.ok) {
    markAudioOriginFailed(target.origin);
    throw new Error(`HTTP ${res.status}`);
  }

  if (target.provider === 'piped') {
    const data = (await res.json()) as {
      livestream?: boolean;
      audioStreams?: RawAudioFormat[];
    };
    if (data?.livestream) throw new Error('livestream');
    const url = pickPreferredAudioUrl(data?.audioStreams ?? []);
    if (!url) {
      markAudioOriginFailed(target.origin);
      throw new Error('no audio');
    }
    markAudioOriginHealthy(target.origin);
    return { url, origin: target.origin, provider: 'piped' };
  }

  const data = (await res.json()) as {
    liveNow?: boolean;
    adaptiveFormats?: RawAudioFormat[];
  };
  if (data?.liveNow) throw new Error('livestream');
  const url = pickPreferredAudioUrl(data?.adaptiveFormats ?? []);
  if (!url) {
    markAudioOriginFailed(target.origin);
    throw new Error('no audio');
  }
  markAudioOriginHealthy(target.origin);
  return { url, origin: target.origin, provider: 'invidious' };
}

/**
 * Resolves a playable audio stream URL by racing batches of public Piped & Invidious instances
 * in parallel so audio playback never freezes waiting on dead mirrors.
 */
export async function resolveDirectAudioStream(
  videoId: string,
  excludeOrigins: Set<string> = new Set()
): Promise<DirectAudioCandidate | null> {
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;

  if (excludeOrigins.size === 0) {
    const cached = resolvedCache.get(videoId);
    if (cached && cached.expiresAt > Date.now() && !isCoolingDown(cached.candidate.origin)) {
      return cached.candidate;
    }
  }

  // Keep instance discovery strictly non-blocking so playback starts immediately
  void refreshLiveInstanceLists().catch(() => {});

  const pipedPool = buildRotatedPool(
    discoveredPipedHosts,
    STATIC_PIPED_APIS,
    pipedCursor++,
    excludeOrigins
  );
  const invidiousPool = buildRotatedPool(
    discoveredInvidiousHosts,
    STATIC_INVIDIOUS_APIS,
    invidiousCursor++,
    excludeOrigins
  );

  // Interleave Piped & Invidious and race in parallel batches of 3 for sub-second failover
  const queue: Array<{ origin: string; provider: 'piped' | 'invidious' }> = [];
  const maxLen = Math.max(pipedPool.length, invidiousPool.length);
  for (let i = 0; i < maxLen && queue.length < 9; i++) {
    if (pipedPool[i]) queue.push({ origin: pipedPool[i], provider: 'piped' });
    if (invidiousPool[i]) queue.push({ origin: invidiousPool[i], provider: 'invidious' });
  }

  for (let i = 0; i < queue.length; i += 3) {
    const batch = queue.slice(i, i + 3);
    try {
      const winner = await Promise.any(batch.map((target) => queryInstance(videoId, target)));
      resolvedCache.set(videoId, { candidate: winner, expiresAt: getStreamExpiry(winner.url) });
      return winner;
    } catch {
      // Entire batch failed — immediately try next batch
    }
  }

  return null;
}
