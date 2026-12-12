import type { IncomingSharePayload } from './shareTarget.ts';

export type DeepLinkTab = 'home' | 'shorts' | 'subscriptions' | 'playlists' | 'you';

export type ParsedDeepLink =
  | {
      kind: 'video';
      videoId: string;
      isShort: boolean;
      startSeconds?: number;
      rawUrl: string;
    }
  | {
      kind: 'channel';
      channelId?: string;
      handle?: string;
      rawUrl: string;
    }
  | {
      kind: 'playlist';
      playlistId: string;
      rawUrl: string;
    }
  | {
      kind: 'search';
      query: string;
      rawUrl: string;
    }
  | {
      kind: 'tab';
      tab: DeepLinkTab;
      playlistsSection?: 'playlists' | 'offline';
      rawUrl: string;
    }
  | {
      kind: 'share';
      payload: IncomingSharePayload;
    };

interface AndroidDeepLinkBridge {
  consumePendingDeepLink?: () => string;
}

interface CapacitorAppPluginLike {
  addListener?: (
    eventName: 'appUrlOpen',
    listenerFunc: (data: { url?: string }) => void
  ) => Promise<{ remove: () => Promise<void> | void }> | { remove: () => Promise<void> | void };
  getLaunchUrl?: () => Promise<{ url?: string } | null | undefined>;
}

declare global {
  interface Window {
    CamTubeDeepLink?: AndroidDeepLinkBridge;
    __camtubeOnDeepLink?: (url: string) => void;
    Capacitor?: {
      Plugins?: {
        App?: CapacitorAppPluginLike;
        [key: string]: unknown;
      };
    };
  }
}

const YOUTUBE_VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const YOUTUBE_CHANNEL_ID_RE = /^UC[a-zA-Z0-9_-]{18,32}$/;
const YOUTUBE_PLAYLIST_ID_RE = /^[a-zA-Z0-9_-]{10,64}$/;
const YOUTUBE_HANDLE_RE = /^@[a-zA-Z0-9._-]{2,64}$/;

const SUPPORTED_APP_LINK_HOSTS = new Set([
  'camtubeapp.vercel.app',
  'www.camtubeapp.vercel.app',
  'camtube.vercel.app',
  'www.camtube.vercel.app',
]);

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

function isAllowedHostOrOrigin(parsed: URL): boolean {
  const protocol = parsed.protocol.toLowerCase();
  if (protocol === 'com.camtube.webapp:') {
    return true;
  }
  if (protocol !== 'https:' && protocol !== 'http:') {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (SUPPORTED_APP_LINK_HOSTS.has(host)) {
    return true;
  }
  if (typeof window !== 'undefined' && window.location?.hostname) {
    return host === window.location.hostname.toLowerCase();
  }
  return false;
}

/**
 * Parses an incoming CamTube App Link or web route URL
 * (supporting both https://camtubeapp.vercel.app and https://camtube.vercel.app)
 * into a structured in-app navigation target.
 */
export function parseCamTubeDeepLink(rawUrl: string | null | undefined): ParsedDeepLink | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    if (trimmed.startsWith('/')) {
      const origin =
        typeof window !== 'undefined' && window.location?.origin
          ? window.location.origin
          : 'https://camtubeapp.vercel.app';
      parsed = new URL(trimmed, origin);
    } else {
      parsed = new URL(trimmed);
    }
  } catch {
    return null;
  }

  if (!isAllowedHostOrOrigin(parsed)) {
    return null;
  }

  const normalizedUrl = parsed.toString();
  const pathSegments = parsed.pathname
    .split('/')
    .filter(Boolean)
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    });
  const firstSeg = (pathSegments[0] || '').toLowerCase();
  const secondSeg = pathSegments[1] || '';

  // 1. Web Share Target route forwarded via App Link
  if (firstSeg === 'share-target') {
    const title = parsed.searchParams.get('title') || '';
    const text = parsed.searchParams.get('text') || '';
    const url = parsed.searchParams.get('url') || '';
    if (title || text || url) {
      return {
        kind: 'share',
        payload: { title, text, url, source: 'android' },
      };
    }
  }

  const startSeconds = parseStartSeconds(
    parsed.searchParams.get('t') || parsed.searchParams.get('start')
  );

  // 2. Watch / Video query parameter: /watch?v=<id> or /?v=<id>
  const watchV = (parsed.searchParams.get('v') || '').trim();
  if (YOUTUBE_VIDEO_ID_RE.test(watchV)) {
    return {
      kind: 'video',
      videoId: watchV,
      isShort: firstSeg === 'shorts',
      startSeconds,
      rawUrl: normalizedUrl,
    };
  }

  // 3. Path-based Video / Short URLs: /shorts/<id>, /video/<id>, /watch/<id>, /embed/<id>, /live/<id>, /v/<id>
  if (
    (firstSeg === 'shorts' ||
      firstSeg === 'video' ||
      firstSeg === 'watch' ||
      firstSeg === 'embed' ||
      firstSeg === 'live' ||
      firstSeg === 'v') &&
    YOUTUBE_VIDEO_ID_RE.test(secondSeg)
  ) {
    return {
      kind: 'video',
      videoId: secondSeg,
      isShort: firstSeg === 'shorts',
      startSeconds,
      rawUrl: normalizedUrl,
    };
  }

  // 4. Playlist URL: /playlist?list=<id> or /playlist/<id>
  const listParam = (parsed.searchParams.get('list') || '').trim();
  if (YOUTUBE_PLAYLIST_ID_RE.test(listParam)) {
    return {
      kind: 'playlist',
      playlistId: listParam,
      rawUrl: normalizedUrl,
    };
  }
  if (firstSeg === 'playlist' && YOUTUBE_PLAYLIST_ID_RE.test(secondSeg)) {
    return {
      kind: 'playlist',
      playlistId: secondSeg,
      rawUrl: normalizedUrl,
    };
  }

  // 5. Channel URLs: /channel/UC... or /@handle
  if (firstSeg === 'channel' && YOUTUBE_CHANNEL_ID_RE.test(secondSeg)) {
    return {
      kind: 'channel',
      channelId: secondSeg,
      rawUrl: normalizedUrl,
    };
  }
  if (pathSegments[0] && YOUTUBE_HANDLE_RE.test(pathSegments[0])) {
    return {
      kind: 'channel',
      handle: pathSegments[0],
      rawUrl: normalizedUrl,
    };
  }

  // 6. Search URLs: /search?q=..., /results?search_query=..., /?q=...
  const queryParam = (
    parsed.searchParams.get('q') ||
    parsed.searchParams.get('search_query') ||
    ''
  ).trim();
  if (queryParam) {
    return {
      kind: 'search',
      query: queryParam.slice(0, 120),
      rawUrl: normalizedUrl,
    };
  }

  // 7. In-app section routes
  if (firstSeg === 'shorts') {
    return { kind: 'tab', tab: 'shorts', rawUrl: normalizedUrl };
  }
  if (firstSeg === 'subscriptions' || firstSeg === 'channels') {
    return { kind: 'tab', tab: 'subscriptions', rawUrl: normalizedUrl };
  }
  if (firstSeg === 'playlists') {
    return {
      kind: 'tab',
      tab: 'playlists',
      playlistsSection: 'playlists',
      rawUrl: normalizedUrl,
    };
  }
  if (firstSeg === 'offline' || firstSeg === 'downloads') {
    return {
      kind: 'tab',
      tab: 'playlists',
      playlistsSection: 'offline',
      rawUrl: normalizedUrl,
    };
  }
  if (
    firstSeg === 'you' ||
    firstSeg === 'profile' ||
    firstSeg === 'library' ||
    firstSeg === 'history' ||
    firstSeg === 'account'
  ) {
    return { kind: 'tab', tab: 'you', rawUrl: normalizedUrl };
  }
  if (firstSeg === 'home') {
    return { kind: 'tab', tab: 'home', rawUrl: normalizedUrl };
  }

  return null;
}

/**
 * Consumes a pending Android ACTION_VIEW App Link URL stored by MainActivity
 * during a cold start before React hydrated.
 */
export function consumeAndroidPendingDeepLink(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.CamTubeDeepLink?.consumePendingDeepLink?.();
    if (!raw || typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    return trimmed || null;
  } catch {
    return null;
  }
}

/**
 * Checks whether the current browser/WebView URL contains a CamTube deep link route
 * (e.g., /watch?v=..., /shorts/..., /channel/..., /@handle, /search?q=..., /subscriptions).
 * Resets the address bar to `/` after capturing so refreshes do not re-trigger navigation.
 */
export function readDeepLinkFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  const { pathname, search, href } = window.location;
  if (pathname === '/share-target' || pathname === '/share-target/') {
    return null;
  }

  const parsed = parseCamTubeDeepLink(href);
  if (!parsed) return null;

  try {
    if (pathname !== '/' || search) {
      window.history.replaceState(window.history.state, '', '/');
    }
  } catch {
    // Ignore history API restrictions
  }

  return href;
}

/**
 * Subscribes to Capacitor's `App.appUrlOpen` event (and checks `App.getLaunchUrl()`)
 * whenever the Capacitor App plugin is registered at runtime.
 */
export function subscribeCapacitorAppUrlOpen(onUrl: (url: string) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const appPlugin = window.Capacitor?.Plugins?.App;
  if (!appPlugin) return () => {};

  let disposed = false;
  let removeHandle: (() => Promise<void> | void) | null = null;

  if (typeof appPlugin.addListener === 'function') {
    try {
      const maybePromise = appPlugin.addListener('appUrlOpen', (event) => {
        if (!disposed && event?.url) {
          onUrl(event.url);
        }
      });
      if (maybePromise && typeof (maybePromise as Promise<{ remove: () => void }>).then === 'function') {
        void (maybePromise as Promise<{ remove: () => Promise<void> | void }>).then((handle) => {
          if (disposed) {
            void handle?.remove?.();
          } else {
            removeHandle = handle?.remove ?? null;
          }
        });
      } else if (maybePromise && typeof (maybePromise as { remove?: () => void }).remove === 'function') {
        removeHandle = (maybePromise as { remove: () => void }).remove;
      }
    } catch {
      // Ignore if App plugin listener is unavailable
    }
  }

  if (typeof appPlugin.getLaunchUrl === 'function') {
    void appPlugin
      .getLaunchUrl()
      .then((res) => {
        if (!disposed && res?.url) {
          onUrl(res.url);
        }
      })
      .catch(() => {
        // Ignore launch URL lookup failure
      });
  }

  return () => {
    disposed = true;
    try {
      void removeHandle?.();
    } catch {
      // Ignore cleanup error
    }
  };
}
