export interface IncomingSharePayload {
  title?: string;
  text?: string;
  url?: string;
  source?: 'pwa' | 'android';
}

export type ParsedShareTarget =
  | {
      kind: 'video';
      videoId: string;
      isShort: boolean;
      startSeconds?: number;
      rawUrl: string;
      title?: string;
    }
  | {
      kind: 'channel';
      channelId?: string;
      handle?: string;
      rawUrl: string;
      title?: string;
    }
  | {
      kind: 'playlist';
      playlistId: string;
      rawUrl: string;
      title?: string;
    }
  | {
      kind: 'search';
      query: string;
    };

interface AndroidShareBridge {
  consumePendingShare?: () => string;
}

declare global {
  interface Window {
    CamTubeShare?: AndroidShareBridge;
    __camtubeOnNativeShare?: (payload: IncomingSharePayload) => void;
  }
}

const YOUTUBE_VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const YOUTUBE_CHANNEL_ID_RE = /^UC[a-zA-Z0-9_-]{18,32}$/;
const YOUTUBE_PLAYLIST_ID_RE = /^[a-zA-Z0-9_-]{10,64}$/;
const YOUTUBE_HANDLE_RE = /^@[a-zA-Z0-9._-]{2,64}$/;

const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

function sanitizeText(raw: unknown, maxLen = 512): string {
  if (typeof raw !== 'string') return '';
  return raw
    .normalize('NFC')
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function parseStartSeconds(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const clean = raw.trim().toLowerCase();
  if (/^\d+$/.test(clean)) {
    const val = Number.parseInt(clean, 10);
    return Number.isFinite(val) && val > 0 ? val : undefined;
  }
  const match = clean.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
  if (!match) return undefined;
  const h = match[1] ? Number.parseInt(match[1], 10) : 0;
  const m = match[2] ? Number.parseInt(match[2], 10) : 0;
  const s = match[3] ? Number.parseInt(match[3], 10) : 0;
  const total = h * 3600 + m * 60 + s;
  return total > 0 ? total : undefined;
}

function extractHttpUrls(input: string): string[] {
  const matches = input.match(/https?:\/\/[^\s<>"'`]+/gi);
  if (!matches) return [];
  return matches.map((u) => u.replace(/[),.;!?]+$/, ''));
}

function parseSafeYouTubeUrl(candidate: string, title?: string): ParsedShareTarget | null {
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  // Strictly permit only http: / https: on allowlisted YouTube hosts
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_YOUTUBE_HOSTS.has(host)) {
    return null;
  }

  const pathSegments = parsed.pathname.split('/').filter(Boolean);
  const startSeconds = parseStartSeconds(
    parsed.searchParams.get('t') || parsed.searchParams.get('start')
  );

  // 1. Short share links: https://youtu.be/<videoId>
  if (host === 'youtu.be' || host === 'www.youtu.be') {
    const candidateId = pathSegments[0] || '';
    if (YOUTUBE_VIDEO_ID_RE.test(candidateId)) {
      return {
        kind: 'video',
        videoId: candidateId,
        isShort: false,
        startSeconds,
        rawUrl: parsed.toString(),
        title,
      };
    }
  }

  // 2. Standard watch URL: /watch?v=<videoId>
  const watchV = parsed.searchParams.get('v') || '';
  if (YOUTUBE_VIDEO_ID_RE.test(watchV)) {
    return {
      kind: 'video',
      videoId: watchV,
      isShort: false,
      startSeconds,
      rawUrl: parsed.toString(),
      title,
    };
  }

  // 3. Shorts / Embed / Live / V URLs: /shorts/<id>, /embed/<id>, /live/<id>, /v/<id>
  if (
    pathSegments.length >= 2 &&
    (pathSegments[0] === 'shorts' ||
      pathSegments[0] === 'embed' ||
      pathSegments[0] === 'live' ||
      pathSegments[0] === 'v')
  ) {
    const candidateId = pathSegments[1] || '';
    if (YOUTUBE_VIDEO_ID_RE.test(candidateId)) {
      return {
        kind: 'video',
        videoId: candidateId,
        isShort: pathSegments[0] === 'shorts',
        startSeconds,
        rawUrl: parsed.toString(),
        title,
      };
    }
  }

  // 4. Playlist URL: /playlist?list=<playlistId>
  const listId = parsed.searchParams.get('list') || '';
  if (YOUTUBE_PLAYLIST_ID_RE.test(listId)) {
    return {
      kind: 'playlist',
      playlistId: listId,
      rawUrl: parsed.toString(),
      title,
    };
  }

  // 5. Channel URL: /channel/UC... or /@handle
  if (pathSegments[0] === 'channel' && pathSegments[1] && YOUTUBE_CHANNEL_ID_RE.test(pathSegments[1])) {
    return {
      kind: 'channel',
      channelId: pathSegments[1],
      rawUrl: parsed.toString(),
      title,
    };
  }

  if (pathSegments[0] && YOUTUBE_HANDLE_RE.test(pathSegments[0])) {
    return {
      kind: 'channel',
      handle: pathSegments[0],
      rawUrl: parsed.toString(),
      title,
    };
  }

  return null;
}

/**
 * Safely parses incoming shared payloads from PWA Web Share Target query params
 * or Android ACTION_SEND text/plain intents.
 */
export function parseIncomingSharePayload(
  payload: IncomingSharePayload | null | undefined
): ParsedShareTarget | null {
  if (!payload) return null;

  const title = sanitizeText(payload.title, 200);
  const text = sanitizeText(payload.text, 1024);
  const url = sanitizeText(payload.url, 1024);

  if (!title && !text && !url) return null;

  // Collect candidate URLs in priority order (explicit url param first, then URLs embedded inside text/title)
  const candidates: string[] = [];
  if (url) candidates.push(url);
  for (const extracted of extractHttpUrls(text)) {
    candidates.push(extracted);
  }
  for (const extracted of extractHttpUrls(title)) {
    candidates.push(extracted);
  }

  for (const candidate of candidates) {
    const parsedYt = parseSafeYouTubeUrl(candidate, title || undefined);
    if (parsedYt) return parsedYt;
  }

  // Check if user directly shared a bare 11-char YouTube video ID
  if (YOUTUBE_VIDEO_ID_RE.test(text) && /[0-9_-]/.test(text) && /[a-zA-Z]/.test(text)) {
    return {
      kind: 'video',
      videoId: text,
      isShort: false,
      rawUrl: `https://www.youtube.com/watch?v=${text}`,
      title: title || undefined,
    };
  }

  // Fallback: treat non-URL shared text (or title when sharing a non-YouTube URL) as a safe search query
  const textWithoutUrls = text.replace(/https?:\/\/[^\s]+/gi, '').trim();
  const searchQuery = sanitizeText(title || textWithoutUrls || text, 120);
  if (!searchQuery) return null;

  return {
    kind: 'search',
    query: searchQuery,
  };
}

/**
 * Reads incoming Web Share Target GET parameters from the current location
 * (both `/share-target?url=...&text=...&title=...` and `/?url=...&text=...&title=...`),
 * then cleans the address bar via `history.replaceState` so page reloads do not replay it.
 */
export function readPwaShareFromLocation(): IncomingSharePayload | null {
  if (typeof window === 'undefined') return null;

  const { pathname, search } = window.location;
  const params = new URLSearchParams(search);
  const title = params.get('title') || '';
  const text = params.get('text') || '';
  const url = params.get('url') || '';

  const isShareRoute = pathname === '/share-target' || pathname === '/share-target/';
  const hasShareParams = Boolean(title.trim() || text.trim() || url.trim());

  if (!isShareRoute && !hasShareParams) {
    return null;
  }

  // Clean URL immediately so reloading the PWA does not re-open the same shared item
  try {
    params.delete('title');
    params.delete('text');
    params.delete('url');
    const remaining = params.toString();
    const nextUrl = remaining ? `/?${remaining}` : '/';
    window.history.replaceState(window.history.state, '', nextUrl);
  } catch {
    // Ignore history API restrictions
  }

  if (!hasShareParams) return null;

  return {
    title,
    text,
    url,
    source: 'pwa',
  };
}

/**
 * Consumes any pending Android `ACTION_SEND` shared text intent stored by MainActivity
 * during a cold start before the React WebView finished hydrating.
 */
export function consumeAndroidPendingShare(): IncomingSharePayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.CamTubeShare?.consumePendingShare?.();
    if (!raw || typeof raw !== 'string') return null;
    const parsed = JSON.parse(raw) as IncomingSharePayload;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      title: typeof parsed.title === 'string' ? parsed.title : '',
      text: typeof parsed.text === 'string' ? parsed.text : '',
      url: typeof parsed.url === 'string' ? parsed.url : '',
      source: 'android',
    };
  } catch {
    return null;
  }
}
