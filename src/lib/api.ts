import type {
  ChannelContentTab,
  ChannelFullResponse,
  ChannelSortOrder,
  PlaylistItemRecord,
  PlaylistRecord,
  QuotaSummaryResponse,
  RatingState,
  SearchHistoryRecord,
  ServerQuotaLog,
  SubscriptionRecord,
  VideoCategory,
  VideoCommentRecord,
  VideoInteractionRecord,
  WatchHistoryRecord,
  WatchLaterRecord,
  YouTubeVideo,
} from '../types.ts';
import {
  TRENDING_SEARCH_KEYWORDS,
  detectVideoLanguage,
  inferVideoSemanticCategory,
  rankBilingualSuggestions,
  scoreRelatedVideoMatch,
} from '../config/trendingKeywords.ts';
import { isNativeOrWebViewEnvironment } from './localProfile.ts';
import { ensureInitialized as loadOfflineDownloadsList } from './offlineDownloads.ts';
import {
  loadOfflineChannelSnapshot,
  loadOfflineHomeFeedSnapshot,
  loadOfflineShortsSnapshot,
  saveOfflineChannelSnapshot,
  saveOfflineHomeFeedSnapshot,
  saveOfflineShortsSnapshot,
} from './offlineFeedCache.ts';
import { enqueueOfflineAction, type OfflineActionType } from './offlineQueue.ts';
import { offlineStore } from './offlineStore.ts';
import {
  clearSwrCache,
  dedupeInflight,
  getSwrEntry,
  getSwrEntryIgnoreExpiry,
  setSwrEntry,
} from './swrCache.ts';

const DEVICE_KEY_STORAGE = 'camtube_device_profile_id';
const LEGACY_DEVICE_KEY_STORAGE = 'khmtube_device_profile_id';
const API_BASE_OVERRIDE_STORAGE = 'camtube_api_base_url';
const CACHED_KEYWORDS_STORAGE = 'camtube_feed_keywords_cache_v1';
const DEFAULT_HOSTED_API_BASE = 'https://camtubeapp.vercel.app';
const MAX_CLIENT_KEYWORDS = 500;

const DEFAULT_CLIENT_KEYWORDS: string[] = [
  ...TRENDING_SEARCH_KEYWORDS,
  'ចម្រៀងខ្មែរថ្មីៗ ២០២៦',
  'ព័ត៌មានកម្ពុជាថ្ងៃនេះ',
  'គុនខ្មែរ',
  'G-Devith official MV',
  'Tena Khimphun song',
  'Baramey Production official',
  'Rasmey Hang Meas official',
  'Khmer remix nonstop',
  'Kun Khmer boxing fight',
  'Khmer movie recap',
];

const CATEGORY_FALLBACK_QUERIES: Record<VideoCategory, string> = {
  all: 'ចម្រៀងខ្មែរថ្មីៗ ២០២៦ Khmer new song',
  trending: 'កំពុងល្បី នៅកម្ពុជា trending cambodia',
  khmer_songs: 'ចម្រៀងខ្មែរ ថ្មីៗ khmer song mv 2026',
  kun_khmer: 'ការប្រកួតគុនខ្មែរ ថ្មីៗ kun khmer full match',
  khmer_drama: 'រឿងភាគខ្មែរ ពេញរឿង full',
  dubbed_drama: 'រឿងភាគចិន ថៃ និយាយខ្មែរ ពេញរឿង',
  cartoons: 'វីដេអូតុក្កតា និយាយខ្មែរ full episode',
  news: 'ព័ត៌មានខ្មែរ ថ្មីៗ ថ្ងៃនេះ cambodia news today',
  comedy: 'វីដេអូកំប្លែងខ្មែរ ផ្ទុះសំណើច khmer comedy',
  football: 'Cambodia Premier League football match highlights',
  gaming: 'Gaming gameplay trailer mobile legends pubg khmer',
  tech: 'Tech smartphone review khmer',
  food: 'Phnom Penh street food ម្ហូបខ្មែរ',
  travel: 'Cambodia travel Angkor Wat ទេសចរណ៍ខ្មែរ',
  education: 'Podcast ខ្មែរ ចែករំលែកចំណេះដឹង',
  music: 'Top global music hits lofi chill',
  drama: 'រឿងភាគខ្មែរ ពេញរឿង full រឿងភាគថៃ រឿងភាគចិន និយាយខ្មែរ',
  karaoke: 'ខារ៉ាអូខេ ចម្រៀងខ្មែរ ភ្លេងសុទ្ធ Khmer Karaoke popular',
  sports: 'គុនខ្មែរ Kun Khmer football highlights 2026',
  movies: 'ភាពយន្ត និយាយខ្មែរ រឿងកុនខ្មែរ សម្រាយរឿង full movie',
  live: 'Lofi chill live radio 24/7',
  cambodia: 'Cambodia travel Angkor Wat Phnom Penh street food',
  kids: 'Kids learning songs cartoon animation',
};

const CATEGORY_STRICT_FALLBACK_POOLS: Partial<Record<Exclude<VideoCategory, 'all'>, string[]>> = {
  trending: [
    'កំពុងល្បី នៅកម្ពុជា trending cambodia',
    'ចម្រៀងខ្មែរល្បីៗ ក្នុង TikTok 2026 VannDa official',
    'Hang Meas HDTV official Galaxy Navatra Town Production',
    'ព័ត៌មានខ្មែរ ថ្មីៗ ថ្ងៃនេះ cambodia viral',
  ],
  khmer_songs: [
    'ចម្រៀងខ្មែរ ថ្មីៗ khmer song mv 2026',
    'VannDa official Hang Meas HDTV Galaxy Navatra Town Production',
    'ចម្រៀងខ្មែរល្បីៗ ក្នុង TikTok 2026 ចម្រៀងមនោសញ្ចេតនា',
    'ចម្រៀង មរតកដើម Remix ចម្រៀងបុរាណ និងសម័យ អកកេះ',
  ],
  kun_khmer: [
    'ការប្រកួតគុនខ្មែរ ថ្មីៗ kun khmer full match',
    'គុនខ្មែរ Kun Khmer fight highlights 2026',
    'ប្រដាល់គុនខ្មែរ Town Boxing Bayon TV CNC full match',
    'Kun Khmer championship Cambodia boxing fight',
  ],
  khmer_drama: [
    'រឿងភាគខ្មែរ ពេញរឿង full',
    'រឿងភាគខ្មែរ ថ្មីៗ Hang Meas PNN TV full episode',
    'រឿងភាគខ្មែរ បុរាណ និងសម័យ Bayon TV CTN',
  ],
  dubbed_drama: [
    'រឿងភាគចិន ថៃ និយាយខ្មែរ ពេញរឿង',
    'រឿងភាគចិន និយាយខ្មែរ ពេញរឿង full episode',
    'រឿងភាគថៃ និយាយខ្មែរ ពេញរឿង Khmer dubbed',
  ],
  cartoons: [
    'វីដេអូតុក្កតា និយាយខ្មែរ full episode',
    'តុក្កតា និយាយខ្មែរ ពេញរឿង',
    'តុក្កតា anime និយាយខ្មែរ full',
    'Cartoon full episodes animation',
  ],
  news: [
    'ព័ត៌មានខ្មែរ ថ្មីៗ ថ្ងៃនេះ cambodia news today',
    'ព័ត៌មានជាតិ និងអន្តរជាតិក្តៅៗ Fresh News CNC BTV',
    'ព័ត៌មានកម្ពុជាថ្ងៃនេះ PNN News Hang Meas News',
    'VOA Khmer RFA Khmer Cambodia news today',
  ],
  comedy: [
    'វីដេអូកំប្លែងខ្មែរ ផ្ទុះសំណើច khmer comedy',
    'កំប្លែងពែកមី កំប្លែងនាយក្រឹម CTN comedy full',
    'កំប្លែងខ្មែរ ថ្មីៗ Khmer funny comedy show',
  ],
  football: [
    'Cambodia Premier League football match highlights',
    'បាល់ទាត់កម្ពុជា Cambodia football highlights',
    'Football match highlights Premier League Champions League',
  ],
  gaming: [
    'Gaming gameplay trailer mobile legends pubg khmer',
    'Mobile Legends Cambodia gameplay highlights MLBB Khmer',
    'PUBG Mobile Khmer gameplay highlights',
  ],
  tech: [
    'Tech smartphone review khmer',
    'រីវីវទូរស័ព្ទ ថ្មីៗ Cambo Report Khmer tech',
    'បច្ចេកវិទ្យា ថ្មីៗ smartphone review 2026',
  ],
  food: [
    'Phnom Penh street food ម្ហូបខ្មែរ',
    'ម្ហូបខ្មែរ ឆ្ងាញ់ៗ Khmer cooking recipe street food',
    'Cambodia street food review Phnom Penh food vlog',
  ],
  travel: [
    'Cambodia travel Angkor Wat ទេសចរណ៍ខ្មែរ',
    'ទេសចរណ៍កម្ពុជា Siem Reap Koh Rong Kampot travel vlog',
    'ដំណើរកម្សាន្ត នៅកម្ពុជា travel guide',
  ],
  education: [
    'Podcast ខ្មែរ ចែករំលែកចំណេះដឹង',
    'ចំណេះដឹងទូទៅ Khmer podcast motivation learning',
    'រៀនភាសាអង់គ្លេស Khmer educational tutorial',
  ],
  music: [
    'Top global music hits lofi chill',
    'Top global pop music hits official MV 2026',
    'Lofi chill study beats relaxing music mix',
  ],
  drama: [
    'រឿងភាគខ្មែរ ពេញរឿង full',
    'រឿងភាគថៃ និយាយខ្មែរ ពេញរឿង',
    'រឿងភាគចិន និយាយខ្មែរ ពេញរឿង',
  ],
  karaoke: [
    'ខារ៉ាអូខេ ចម្រៀងខ្មែរ ភ្លេងសុទ្ធ Khmer Karaoke',
    'ភ្លេងសុទ្ធ ខារ៉ាអូខេ ពិរោះៗ ពេញនិយម Khmer Karaoke',
    'Khmer Karaoke រាំវង់ ភ្លេងសុទ្ធ សម្លេងច្បាស់',
  ],
  movies: [
    'រឿងកុនខ្មែរ ភាពយន្ត និយាយខ្មែរ ពេញរឿង full movie',
    'សម្រាយរឿង ភាពយន្តល្បីៗ Khmer movie recap',
    'Official movie trailer 2026 action film cinema',
  ],
};

function filterClientVideosForCategory(items: YouTubeVideo[], category: VideoCategory): YouTubeVideo[] {
  if (category === 'all' || items.length === 0) return items;
  const KARAOKE_RE =
    /(karaoke|ខារ៉ាអូខេ|ភ្លេងសុទ្ធ|pleng\s*sot|instrumental|sing\s*along|backing\s*track|ការ៉ាអូខេ|ភ្លេង\s*សុទ្ធ)/i;
  const CARTOON_RE =
    /(cartoon|តុក្កតា|animation|animated|anime|tom\s*(and|&)\s*jerry|doraemon|oggy|disney|pixar|peppa|និទានរឿង)/i;
  const DRAMA_RE =
    /(movie|film|cinema|trailer|ភាពយន្ត|រឿងកុន|រឿងភាគ|សម្រាយរឿង|ពេញរឿង|និយាយខ្មែរ|dubbed|recap|drama|series|lakorn|ភាគទី)/i;
  const KUN_KHMER_RE =
    /(គុនខ្មែរ|kun\s*khmer|ប្រដាល់|boxing|town\s*boxing|mas\s*fight|kickboxing|knockout)/i;
  const NEWS_RE =
    /(fresh\s*news|voa\s*khmer|rfa\s*khmer|bbc\s*news|breaking\s*news|ព័ត៌មាន|cambodia\s*news|cnc\s*news|btv\s*news|pnn\s*news|ក្តៅៗ)/i;
  const textOf = (v: YouTubeVideo) => `${v.title} ${v.titleKm} ${v.channelTitle} ${v.description}`.toLowerCase();

  let filtered = items;
  if (category === 'trending') {
    filtered = [...items].sort((a, b) => {
      const aKh = detectVideoLanguage(a) === 'km' ? 1 : 0;
      const bKh = detectVideoLanguage(b) === 'km' ? 1 : 0;
      if (aKh !== bKh) return bKh - aKh;
      return (b.viewCount || 0) - (a.viewCount || 0);
    });
  } else if (category === 'karaoke') {
    const strict = items.filter((v) => KARAOKE_RE.test(textOf(v)) && !CARTOON_RE.test(textOf(v)) && !NEWS_RE.test(textOf(v)));
    filtered = strict.length >= 4 ? strict : items.filter((v) => !CARTOON_RE.test(textOf(v)) && !NEWS_RE.test(textOf(v)));
  } else if (category === 'khmer_songs' || category === 'music') {
    const strict = items.filter(
      (v) =>
        !KARAOKE_RE.test(textOf(v)) &&
        !CARTOON_RE.test(textOf(v)) &&
        !NEWS_RE.test(textOf(v)) &&
        !KUN_KHMER_RE.test(textOf(v)) &&
        !/(សម្រាយរឿង|full\s*movie|official\s*trailer|ភាពយន្ត|រឿងភាគ)/i.test(textOf(v))
    );
    filtered = strict.length >= 4 ? strict : items.filter((v) => !CARTOON_RE.test(textOf(v)) && !NEWS_RE.test(textOf(v)));
  } else if (category === 'kun_khmer') {
    const strict = items.filter((v) => KUN_KHMER_RE.test(textOf(v)) && !CARTOON_RE.test(textOf(v)) && !KARAOKE_RE.test(textOf(v)));
    filtered = strict.length >= 4 ? strict : items.filter((v) => !CARTOON_RE.test(textOf(v)) && !KARAOKE_RE.test(textOf(v)));
  } else if (category === 'khmer_drama' || category === 'dubbed_drama' || category === 'drama' || category === 'movies') {
    const strict = items.filter((v) => DRAMA_RE.test(textOf(v)) && !KARAOKE_RE.test(textOf(v)) && !CARTOON_RE.test(textOf(v)) && !NEWS_RE.test(textOf(v)) && !KUN_KHMER_RE.test(textOf(v)));
    filtered = strict.length >= 4 ? strict : items.filter((v) => !KARAOKE_RE.test(textOf(v)) && !CARTOON_RE.test(textOf(v)) && !NEWS_RE.test(textOf(v)));
  } else if (category === 'cartoons') {
    const strict = items.filter((v) => CARTOON_RE.test(textOf(v)) && !KARAOKE_RE.test(textOf(v)) && !NEWS_RE.test(textOf(v)));
    filtered = strict.length >= 4 ? strict : items.filter((v) => !KARAOKE_RE.test(textOf(v)) && !NEWS_RE.test(textOf(v)));
  } else if (category === 'news') {
    const strict = items.filter((v) => NEWS_RE.test(textOf(v)) && !CARTOON_RE.test(textOf(v)) && !KARAOKE_RE.test(textOf(v)));
    filtered = strict.length >= 4 ? strict : items.filter((v) => !CARTOON_RE.test(textOf(v)) && !KARAOKE_RE.test(textOf(v)));
  }

  return filtered.map((v) => ({ ...v, category }));
}

const PUBLIC_YOUTUBE_SEARCH_INSTANCES: Array<{ type: 'piped' | 'invidious'; baseUrl: string }> = [
  { type: 'piped', baseUrl: 'https://api.piped.private.coffee' },
  { type: 'piped', baseUrl: 'https://pipedapi.kavin.rocks' },
  { type: 'piped', baseUrl: 'https://pipedapi.adminforge.de' },
  { type: 'invidious', baseUrl: 'https://inv.nadeko.net' },
  { type: 'invidious', baseUrl: 'https://yewtu.be' },
];

const clientFeedMemoryCache = new Map<string, { expiresAt: number; payload: SearchResponse }>();
const clientChannelPageCache = new Map<
  string,
  { expiresAt: number; payload: ChannelFullResponse }
>();
const CLIENT_CHANNEL_CACHE_TTL_MS = 10 * 60_000;
const CLIENT_CHANNEL_CACHE_MAX_ENTRIES = 120;

function normalizeBaseUrl(raw: string | undefined | null): string {
  if (!raw) return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^/\s]+/i.test(trimmed)) return '';
  return trimmed;
}

/**
 * Resolves the live backend base URL consistently for both Web and Android builds.
 * - If `VITE_API_BASE_URL` is provided at build time (e.g., via CI/CD secrets), both Web
 *   and Android APK point to that exact API backend.
 * - On Capacitor Android WebView without `VITE_API_BASE_URL`, falls back to the hosted
 *   CamTube API backend so mobile builds always fetch live YouTube feeds.
 * - On same-origin full-stack web servers without `VITE_API_BASE_URL`, uses relative `/api`.
 */
export function getApiBaseUrl(): string {
  const envBase = normalizeBaseUrl(
    (import.meta.env as Record<string, string | undefined>).VITE_API_BASE_URL
  );
  if (typeof window !== 'undefined') {
    try {
      const override = normalizeBaseUrl(window.localStorage.getItem(API_BASE_OVERRIDE_STORAGE));
      if (override) return override;
    } catch {
      // Ignore storage errors
    }
  }
  if (envBase) {
    return envBase;
  }
  if (isNativeOrWebViewEnvironment()) {
    return DEFAULT_HOSTED_API_BASE;
  }
  return '';
}

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = getApiBaseUrl();
  if (!base) return path;
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

/**
 * Aggressively clears all in-memory feed caches and wipes any cached API or search
 * responses from WebView / PWA CacheStorage so Pull-to-Refresh always loads fresh videos.
 */
export async function clearClientFeedCache(): Promise<void> {
  clientFeedMemoryCache.clear();
  clientChannelPageCache.clear();
  await clearSwrCache();
  if (typeof window === 'undefined' || !('caches' in window)) return;
  try {
    const cacheNames = await window.caches.keys();
    await Promise.all(
      cacheNames.map(async (cacheName) => {
        const cache = await window.caches.open(cacheName);
        const requests = await cache.keys();
        await Promise.all(
          requests
            .filter((req) => {
              const u = req.url.toLowerCase();
              return (
                u.includes('/api/') ||
                u.includes('/search?') ||
                u.includes('/feeds/videos.xml')
              );
            })
            .map((req) => cache.delete(req))
        );
      })
    );
  } catch {
    // Ignore CacheStorage restrictions in private WebViews
  }
}

/**
 * Returns an auto-generated non-secret device key stored in localStorage for
 * zero-config local SQLite & offline persistence (no user login required).
 */
export function getOrCreateClientUserKey(): string {
  try {
    const existing =
      window.localStorage.getItem(DEVICE_KEY_STORAGE) ||
      window.localStorage.getItem(LEGACY_DEVICE_KEY_STORAGE);
    if (existing && /^[a-zA-Z0-9_-]{4,128}$/.test(existing)) {
      window.localStorage.setItem(DEVICE_KEY_STORAGE, existing);
      return existing;
    }
    const generated =
      'device_' +
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '')
        : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`);
    window.localStorage.setItem(DEVICE_KEY_STORAGE, generated);
    return generated;
  } catch {
    return 'device_session_default';
  }
}

export interface SearchResponse {
  items: YouTubeVideo[];
  shorts?: YouTubeVideo[];
  nextPageToken?: string | null;
  hasMore?: boolean;
  activeKeywords?: string[];
  cacheHit: boolean;
  cacheKey: string;
  circuitBreakerFallback: boolean;
  offlineError?: boolean;
  source: 'youtube_data_api' | 'youtube_auto_feed' | 'cache' | 'fallback_catalog';
  quotaLog?: ServerQuotaLog;
}

export interface PaginatedVideosResponse {
  items: YouTubeVideo[];
  hasMore: boolean;
  nextPage: number | null;
}

export interface SearchSuggestionsResponse {
  query: string;
  suggestions: string[];
  videos: YouTubeVideo[];
}

export interface VideoDimensionsMeta {
  width: number;
  height: number;
  aspectRatio: number;
  isVertical: boolean;
  channelTitle?: string;
  channelUrl?: string;
}

const videoDimensionsCache = new Map<string, VideoDimensionsMeta>();

export function parseDurationToSeconds(duration?: string): number {
  if (!duration) return 0;
  const trimmed = duration.trim().toUpperCase();
  if (!trimmed || trimmed === 'LIVE') return Number.POSITIVE_INFINITY;
  const parts = trimmed.split(':').map((p) => Number.parseInt(p, 10));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

export function stripZeroWidth(input: string): string {
  return input.normalize('NFC').replace(/[\u200B-\u200D\uFEFF]/g, '');
}

export function isVideoShortUnderOneMinute(video: Pick<YouTubeVideo, 'duration'>): boolean {
  const sec = parseDurationToSeconds(video.duration);
  return Number.isFinite(sec) && sec > 0 && sec < 60;
}

export function isRegularLongFormVideo(video: Pick<YouTubeVideo, 'duration'>): boolean {
  return !isVideoShortUnderOneMinute(video);
}

export function getLocalAutocompleteSuggestions(rawQuery: string): string[] {
  const pool = [...TRENDING_SEARCH_KEYWORDS, ...getCachedClientKeywords()];
  return rankBilingualSuggestions(rawQuery, pool, 10);
}

export async function fetchSearchSuggestions(
  rawQuery: string,
  signal?: AbortSignal
): Promise<SearchSuggestionsResponse> {
  const clean = rawQuery.normalize('NFC').trim();
  if (!clean) {
    return { query: '', suggestions: [], videos: [] };
  }

  const swrKey = `suggest:${clean.toLowerCase()}`;
  const cached = await getSwrEntry<SearchSuggestionsResponse>(swrKey);
  if (cached) {
    if (!cached.isFresh) {
      void dedupeInflight(swrKey, async () => {
        const refreshed = await fetchJsonOrNull<SearchSuggestionsResponse>(
          `/api/youtube/suggest?q=${encodeURIComponent(clean)}`,
          { cache: 'default', timeoutMs: 4000 }
        );
        if (refreshed && (refreshed.suggestions.length > 0 || refreshed.videos.length > 0)) {
          setSwrEntry(swrKey, refreshed, 5 * 60_000, 15 * 60_000);
        }
      });
    }
    return cached.data;
  }

  const remote = await fetchJsonOrNull<SearchSuggestionsResponse>(
    `/api/youtube/suggest?q=${encodeURIComponent(clean)}`,
    { cache: 'default', signal, timeoutMs: 4000 }
  );
  if (remote && (remote.suggestions.length > 0 || remote.videos.length > 0)) {
    setSwrEntry(swrKey, remote, 5 * 60_000, 15 * 60_000);
    return remote;
  }

  return {
    query: clean,
    suggestions: getLocalAutocompleteSuggestions(clean),
    videos: [],
  };
}

export async function fetchVideoDimensions(
  videoId: string,
  isShortHint = false
): Promise<VideoDimensionsMeta> {
  const cached = videoDimensionsCache.get(videoId);
  if (cached) return cached;

  const swrKey = `meta:${videoId}`;
  const persisted = await getSwrEntry<VideoDimensionsMeta>(swrKey);
  if (persisted) {
    videoDimensionsCache.set(videoId, persisted.data);
    return persisted.data;
  }

  const fallback: VideoDimensionsMeta = isShortHint
    ? { width: 9, height: 16, aspectRatio: 9 / 16, isVertical: true }
    : { width: 16, height: 9, aspectRatio: 16 / 9, isVertical: false };

  const remote = await fetchJsonOrNull<VideoDimensionsMeta>(
    `/api/youtube/meta/${encodeURIComponent(videoId)}`,
    { cache: 'default', timeoutMs: 3500 }
  );
  if (remote && typeof remote.aspectRatio === 'number' && remote.aspectRatio > 0) {
    videoDimensionsCache.set(videoId, remote);
    setSwrEntry(swrKey, remote, 30 * 60_000, 120 * 60_000);
    return remote;
  }
  return fallback;
}

export interface LocalLibraryState {
  playlists: PlaylistRecord[];
  interactions: Record<string, VideoInteractionRecord>;
  subscriptions: SubscriptionRecord[];
  history: WatchHistoryRecord[];
  searchHistory: SearchHistoryRecord[];
  watchLater: WatchLaterRecord[];
}

async function fetchJsonOrNull<T>(
  path: string,
  init?: RequestInit & { timeoutMs?: number }
): Promise<T | null> {
  const timeoutMs = init?.timeoutMs ?? 10000;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? window.setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const targetUrl = resolveApiUrl(path);
    const { timeoutMs: _omit, ...fetchInit } = init ?? {};
    const res = await fetch(targetUrl, {
      ...fetchInit,
      signal: fetchInit.signal ?? controller?.signal,
    });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    if (timer !== null) window.clearTimeout(timer);
  }
}

function isCapturableClientKeyword(raw: string): boolean {
  const clean = raw
    .normalize('NFC')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length < 2 || clean.length > 100) return false;
  if (/^https?:\/\//i.test(clean)) return false;
  if (/(?:youtube\.com|youtu\.be)\//i.test(clean)) return false;
  if (/^UC[a-zA-Z0-9_-]{18,32}$/.test(clean)) return false;
  if (
    /^[a-zA-Z0-9_-]{11}$/.test(clean) &&
    /[0-9_-]/.test(clean) &&
    /[A-Z]/.test(clean) &&
    /[a-z]/.test(clean)
  ) {
    return false;
  }
  return true;
}

function getCachedClientKeywords(): string[] {
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(CACHED_KEYWORDS_STORAGE);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          const clean = parsed.map((k) => String(k).normalize('NFC').trim()).filter(Boolean);
          if (clean.length > 0) return clean;
        }
      }
    } catch {
      // Ignore parse errors
    }
  }
  return [...DEFAULT_CLIENT_KEYWORDS];
}

function saveCachedClientKeywords(keywords: string[]): void {
  if (typeof window === 'undefined' || keywords.length === 0) return;
  try {
    const seen = new Set<string>();
    const deduped: string[] = [];
    for (const item of keywords) {
      const clean = item
        .normalize('NFC')
        .replace(/[\x00-\x1f\x7f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 100);
      if (!clean) continue;
      const norm = clean.toLowerCase();
      if (!seen.has(norm)) {
        seen.add(norm);
        deduped.push(clean);
      }
      if (deduped.length >= MAX_CLIENT_KEYWORDS) break;
    }
    window.localStorage.setItem(CACHED_KEYWORDS_STORAGE, JSON.stringify(deduped));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Automatically captures every user search query (Khmer Unicode & English) on Web, Android, and iOS:
 * - Appends it immediately to the local dynamic keyword cache if not already present.
 * - Syncs it to the backend's `data/feed_keywords.json` via `/api/feed-keywords/capture`.
 */
export function captureClientSearchKeyword(rawQuery: string): void {
  if (!isCapturableClientKeyword(rawQuery)) return;
  const clean = rawQuery
    .normalize('NFC')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  const existing = getCachedClientKeywords();
  const exists = existing.some((kw) => kw.normalize('NFC').toLowerCase() === clean.toLowerCase());
  if (!exists) {
    saveCachedClientKeywords([...existing, clean]);
  }

  void fetchJsonOrNull<{ keywords?: string[] }>('/api/feed-keywords/capture', {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: clean }),
    timeoutMs: 4500,
  }).then((res) => {
    if (res && Array.isArray(res.keywords) && res.keywords.length > 0) {
      saveCachedClientKeywords(res.keywords);
    }
  });
}

function pickRandomKeywords(pool: string[], count = 2): string[] {
  const copy = [...pool];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, Math.max(1, Math.min(count, copy.length)));
}

async function syncKeywordsFromServer(): Promise<string[]> {
  const remote = await fetchJsonOrNull<{ keywords?: string[] }>(
    `/api/feed-keywords?_t=${Date.now()}`,
    { cache: 'no-store', timeoutMs: 4500 }
  );
  if (remote && Array.isArray(remote.keywords) && remote.keywords.length > 0) {
    const merged = [...remote.keywords, ...getCachedClientKeywords()];
    saveCachedClientKeywords(merged);
    return getCachedClientKeywords();
  }
  return getCachedClientKeywords();
}

function formatDurationSeconds(rawSeconds: number): string {
  if (!Number.isFinite(rawSeconds) || rawSeconds <= 0) return '0:00';
  const total = Math.floor(rawSeconds);
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function extractVideoIdFromUrl(rawUrl: string): string | null {
  const match = rawUrl.match(/(?:v=|\/shorts\/|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
  return match ? match[1] : null;
}

function extractChannelIdFromUrl(rawUrl: string): string {
  const match = rawUrl.match(/\/channel\/([a-zA-Z0-9_-]+)/);
  return match ? match[1] : 'UC_live_channel';
}

function normalizeLiveVideoItem(raw: {
  id: string;
  title: string;
  channelId: string;
  channelTitle: string;
  channelAvatarUrl?: string;
  thumbnailUrl?: string;
  durationSec?: number;
  viewCount?: number;
  publishedAt?: string;
  description?: string;
  category: VideoCategory;
  isShort?: boolean;
}): YouTubeVideo {
  const id = raw.id;
  const durationSec =
    typeof raw.durationSec === 'number' && raw.durationSec > 0 ? raw.durationSec : 240;
  const channelId = raw.channelId || 'UC_live_channel';
  return {
    id,
    title: raw.title || 'YouTube Video',
    titleKm: raw.title || 'YouTube Video',
    description: raw.description || '',
    descriptionKm: raw.description || '',
    channelId,
    channelTitle: raw.channelTitle || 'YouTube',
    channelAvatarUrl: raw.channelAvatarUrl || '',
    uploadsPlaylistId: channelId.startsWith('UC') ? `UU${channelId.slice(2)}` : channelId,
    thumbnailUrl: raw.thumbnailUrl || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    publishedAt: raw.publishedAt || new Date().toISOString(),
    duration: formatDurationSeconds(durationSec),
    viewCount: typeof raw.viewCount === 'number' && raw.viewCount >= 0 ? raw.viewCount : 0,
    likeCount: 0,
    subscriberCount: '',
    category: raw.category === 'all' ? 'music' : raw.category,
    tags: [],
    madeForKids: raw.category === 'kids',
    isShort: durationSec > 0 && durationSec < 60,
  };
}

async function queryPublicYouTubeSearch(
  searchQuery: string,
  category: VideoCategory,
  filterType: 'videos' | 'shorts' = 'videos'
): Promise<YouTubeVideo[]> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return [];
  }

  for (const instance of PUBLIC_YOUTUBE_SEARCH_INSTANCES) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? window.setTimeout(() => controller.abort(), 5500) : null;

    try {
      if (instance.type === 'piped') {
        const url = `${instance.baseUrl}/search?q=${encodeURIComponent(searchQuery)}&filter=videos`;
        const res = await fetch(url, {
          cache: 'no-store',
          signal: controller?.signal,
        });
        if (!res.ok) continue;
        const data = (await res.json()) as {
          items?: Array<{
            type?: string;
            url?: string;
            title?: string;
            thumbnail?: string;
            uploaderName?: string;
            uploaderUrl?: string;
            uploaderAvatar?: string;
            duration?: number;
            views?: number;
            uploaded?: number;
            shortDescription?: string;
            isShort?: boolean;
          }>;
        };
        const rawItems = Array.isArray(data?.items) ? data.items : [];
        const parsed: YouTubeVideo[] = [];
        for (const item of rawItems) {
          if (item.type && item.type !== 'stream') continue;
          const videoId = item.url ? extractVideoIdFromUrl(item.url) : null;
          if (!videoId) continue;
          const publishedAt =
            typeof item.uploaded === 'number' && item.uploaded > 0
              ? new Date(item.uploaded).toISOString()
              : new Date().toISOString();
          const durationSec = typeof item.duration === 'number' && item.duration > 0 ? item.duration : 240;
          const isStrictlyShort = durationSec > 0 && durationSec < 60;
          if (filterType === 'shorts' && !isStrictlyShort) continue;
          parsed.push(
            normalizeLiveVideoItem({
              id: videoId,
              title: item.title || 'YouTube Video',
              channelId: item.uploaderUrl ? extractChannelIdFromUrl(item.uploaderUrl) : 'UC_live',
              channelTitle: item.uploaderName || 'YouTube',
              channelAvatarUrl: item.uploaderAvatar || '',
              thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
              durationSec,
              viewCount: typeof item.views === 'number' ? item.views : 0,
              publishedAt,
              description: item.shortDescription || '',
              category,
              isShort: isStrictlyShort,
            })
          );
        }
        if (parsed.length > 0) return parsed;
      } else {
        const url = `${instance.baseUrl}/api/v1/search?q=${encodeURIComponent(searchQuery)}&type=video`;
        const res = await fetch(url, {
          cache: 'no-store',
          signal: controller?.signal,
        });
        if (!res.ok) continue;
        const rawItems = (await res.json()) as Array<{
          type?: string;
          videoId?: string;
          title?: string;
          author?: string;
          authorId?: string;
          lengthSeconds?: number;
          viewCount?: number;
          published?: number;
          description?: string;
        }>;
        if (!Array.isArray(rawItems)) continue;
        const parsed: YouTubeVideo[] = [];
        for (const item of rawItems) {
          if (item.type && item.type !== 'video') continue;
          const videoId =
            item.videoId && /^[a-zA-Z0-9_-]{11}$/.test(item.videoId) ? item.videoId : null;
          if (!videoId) continue;
          const publishedAt =
            typeof item.published === 'number' && item.published > 0
              ? new Date(item.published * 1000).toISOString()
              : new Date().toISOString();
          const durationSec =
            typeof item.lengthSeconds === 'number' && item.lengthSeconds > 0
              ? item.lengthSeconds
              : 240;
          const isStrictlyShort = durationSec > 0 && durationSec < 60;
          if (filterType === 'shorts' && !isStrictlyShort) continue;
          parsed.push(
            normalizeLiveVideoItem({
              id: videoId,
              title: item.title || 'YouTube Video',
              channelId: item.authorId || 'UC_live',
              channelTitle: item.author || 'YouTube',
              thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
              durationSec,
              viewCount: typeof item.viewCount === 'number' ? item.viewCount : 0,
              publishedAt,
              description: item.description || '',
              category,
              isShort: isStrictlyShort,
            })
          );
        }
        if (parsed.length > 0) return parsed;
      }
    } catch {
      // Try next public live YouTube search instance
    } finally {
      if (timer !== null) window.clearTimeout(timer);
    }
  }

  return [];
}

async function fetchLiveFallbackVideos(
  query: string,
  category: VideoCategory,
  options?: { pageToken?: string | null; random?: boolean; refresh?: boolean; interests?: string[] }
): Promise<SearchResponse | null> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return null;
  }

  const trimmedQuery = query.normalize('NFC').trim();
  const pageMatch = options?.pageToken?.match(/(?:fallback|live)_(\d+)/);
  const currentPage = pageMatch ? Math.max(1, Number.parseInt(pageMatch[1], 10)) : 1;

  const usePersonalizedDiscovery = !trimmedQuery && category === 'all';
  const keywordPool = getCachedClientKeywords();
  const cleanInterests = (options?.interests ?? [])
    .map((k) => k.normalize('NFC').trim())
    .filter(Boolean)
    .slice(0, 2);

  let pickedKeywords: string[] = [];
  if (usePersonalizedDiscovery) {
    if (currentPage > 1) {
      const k1 = keywordPool[(currentPage * 3) % keywordPool.length];
      const k2 = keywordPool[(currentPage * 3 + 5) % keywordPool.length];
      const k3 = keywordPool[(currentPage * 3 + 11) % keywordPool.length];
      pickedKeywords = [k1, k2, k3].filter(Boolean);
    } else {
      const cartoonSeed = 'វីដេអូតុក្កតា និយាយខ្មែរ full episode';
      const discoveryPicks = pickRandomKeywords(keywordPool, 6).filter(
        (kw) =>
          kw.toLowerCase() !== cartoonSeed.toLowerCase() &&
          !cleanInterests.some((i) => i.toLowerCase() === kw.toLowerCase())
      );
      pickedKeywords = [cartoonSeed, ...cleanInterests.slice(0, 1), ...discoveryPicks.slice(0, 4)];
    }
  }

  const strictPool = category !== 'all' ? CATEGORY_STRICT_FALLBACK_POOLS[category] : undefined;
  const searchTerms = trimmedQuery
    ? currentPage === 1
      ? [trimmedQuery, `${trimmedQuery} ថ្មីៗ`, `${trimmedQuery} full`, `${trimmedQuery} official`]
      : [
          `${trimmedQuery} ${['2026', 'official', 'mix', 'HD', 'live', 'playlist'][(currentPage - 2) % 6]}`,
          `${trimmedQuery} ${['new', 'full', 'remix', 'video', '2025', 'best'][(currentPage - 2) % 6]}`,
        ]
    : pickedKeywords.length > 0
      ? pickedKeywords
      : strictPool && strictPool.length > 0
        ? [
            strictPool[((currentPage - 1) * 2) % strictPool.length],
            strictPool[((currentPage - 1) * 2 + 1) % strictPool.length],
            ...(currentPage === 1 ? [strictPool[2 % strictPool.length]] : []),
          ]
        : [
            CATEGORY_FALLBACK_QUERIES[category] || 'វីដេអូតុក្កតា និយាយខ្មែរ full episode',
            `${CATEGORY_FALLBACK_QUERIES[category] || 'Khmer music MV 2026'} full`,
            `${CATEGORY_FALLBACK_QUERIES[category] || 'Cambodia'} 2026`,
          ];

  const [settled, shortsSettled] = await Promise.all([
    Promise.allSettled(searchTerms.map((term) => queryPublicYouTubeSearch(term, category))),
    trimmedQuery
      ? queryPublicYouTubeSearch(`${trimmedQuery} #shorts`, category, 'shorts').catch(() => [])
      : Promise.resolve([] as YouTubeVideo[]),
  ]);

  const regularItemsRaw: YouTubeVideo[] = [];
  const detectedShorts: YouTubeVideo[] = [];
  const seen = new Set<string>();

  settled.forEach((result) => {
    if (result.status !== 'fulfilled') return;
    for (const video of result.value) {
      if (!seen.has(video.id)) {
        seen.add(video.id);
        if (isVideoShortUnderOneMinute(video)) {
          detectedShorts.push({ ...video, isShort: true });
        } else {
          regularItemsRaw.push({ ...video, isShort: false });
        }
      }
    }
  });

  const regularItems = !trimmedQuery
    ? filterClientVideosForCategory(regularItemsRaw, category)
    : regularItemsRaw;

  if (category === 'all' && (options?.refresh || options?.random)) {
    for (let i = regularItems.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [regularItems[i], regularItems[j]] = [regularItems[j], regularItems[i]];
    }
  }

  if (regularItems.length === 0 && detectedShorts.length === 0) return null;

  // Strictly keep >= 60s in regular feed and < 60s in Shorts
  const orderedItems =
    !trimmedQuery && category === 'all'
      ? [...regularItems].sort((a, b) => {
          const sa = parseDurationToSeconds(a.duration);
          const sb = parseDurationToSeconds(b.duration);
          const aLong = sa >= 180 ? 1 : 0;
          const bLong = sb >= 180 ? 1 : 0;
          return bLong - aLong;
        })
      : regularItems;

  const matchedShorts = [
    ...shortsSettled.filter(isVideoShortUnderOneMinute).map((s) => ({ ...s, isShort: true })),
    ...detectedShorts,
  ].filter((v, idx, arr) => arr.findIndex((x) => x.id === v.id) === idx);

  const hasMoreFallback = currentPage < 100;

  return {
    items: orderedItems.slice(0, 80),
    shorts: matchedShorts.slice(0, 24),
    nextPageToken: hasMoreFallback ? `fallback_${currentPage + 1}` : null,
    hasMore: hasMoreFallback,
    activeKeywords: pickedKeywords,
    cacheHit: false,
    cacheKey: `live_public:${searchTerms.join('|')}:${currentPage}:${Date.now()}`,
    circuitBreakerFallback: false,
    source: 'youtube_auto_feed',
  };
}

interface OfflineQueueMeta {
  actionType: OfflineActionType;
  dedupeKey?: string;
}

/**
 * Executes a mutation API request and automatically stores failed/offline requests
 * in the IndexedDB Offline Actions Queue for automatic resync when online.
 */
async function mutateWithOfflineQueue<T>(
  url: string,
  init: {
    method: 'POST' | 'PATCH' | 'DELETE';
    headers?: Record<string, string>;
    body?: string;
  },
  queueMeta: OfflineQueueMeta
): Promise<{ data: T | null; queued: boolean }> {
  // On standalone Android APK, persist user library mutations instantly in local offlineStore.
  if (isNativeOrWebViewEnvironment()) {
    return { data: null, queued: false };
  }

  const targetUrl = resolveApiUrl(url);

  const shouldQueue = async (): Promise<{ data: null; queued: boolean }> => {
    const record = await enqueueOfflineAction({
      actionType: queueMeta.actionType,
      dedupeKey: queueMeta.dedupeKey,
      url: targetUrl,
      method: init.method,
      headers: init.headers,
      body: init.body,
    });
    return { data: null, queued: Boolean(record) };
  };

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return shouldQueue();
  }

  try {
    const res = await fetch(targetUrl, init);
    if (res.ok) {
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        return { data: (await res.json()) as T, queued: false };
      }
      return { data: null, queued: false };
    }

    // Retryable server/gateway failure -> enqueue for automatic resync
    if (res.status >= 500 || res.status === 408 || res.status === 429) {
      return shouldQueue();
    }

    return { data: null, queued: false };
  } catch {
    // Network error / offline drop -> store in IndexedDB offline actions queue
    return shouldQueue();
  }
}

const CLIENT_SHORTS_FALLBACK_QUERIES: Array<{ query: string; category: Exclude<VideoCategory, 'all'> }> = [
  { query: 'ចម្រៀងខ្មែរថ្មីៗ #shorts', category: 'khmer_songs' },
  { query: 'តុក្កតា cartoon funny #shorts', category: 'cartoons' },
  { query: 'កំប្លែងខ្មែរ comedy #shorts', category: 'comedy' },
  { query: 'Cambodia street food travel #shorts', category: 'cambodia' },
  { query: 'Tech tips smartphone #shorts', category: 'tech' },
  { query: 'Music acoustic cover #shorts', category: 'music' },
  { query: 'Cute animals nature #shorts', category: 'education' },
  { query: 'Gaming funny moments #shorts', category: 'gaming' },
  { query: 'គុនខ្មែរ football skills #shorts', category: 'sports' },
];

export async function fetchShortsPage(options?: {
  refresh?: boolean;
  page?: number;
  excludeIds?: string[];
}): Promise<PaginatedVideosResponse> {
  const page = Math.max(1, options?.page ?? 1);
  const hasExcludes = Boolean(options?.excludeIds && options.excludeIds.length > 0);
  const canUseSwr = !options?.refresh && page === 1 && !hasExcludes;
  const swrKey = `shorts:p${page}`;

  const fetchRemoteShorts = async (): Promise<PaginatedVideosResponse | null> => {
    const params: string[] = [`page=${page}`];
    if (options?.refresh) {
      params.push('refresh=1');
      params.push(`_t=${Date.now()}`);
    }
    if (options?.excludeIds && options.excludeIds.length > 0) {
      params.push(`exclude=${encodeURIComponent(options.excludeIds.slice(-200).join(','))}`);
    }

    const data = await fetchJsonOrNull<{
      items: YouTubeVideo[];
      hasMore?: boolean;
      nextPage?: number | null;
    }>(`/api/youtube/shorts?${params.join('&')}`, {
      cache: options?.refresh ? 'no-store' : 'default',
      timeoutMs: 15000,
      headers: options?.refresh ? { 'Cache-Control': 'no-cache', Pragma: 'no-cache' } : undefined,
    });

    if (data && Array.isArray(data.items) && data.items.length > 0) {
      const strictShorts = data.items
        .filter((item) => isVideoShortUnderOneMinute(item))
        .map((item) => ({ ...item, isShort: true }));
      if (strictShorts.length > 0) {
        const normalized: PaginatedVideosResponse = {
          items: strictShorts,
          hasMore: Boolean(data.hasMore ?? data.nextPage),
          nextPage: data.nextPage ?? (data.hasMore ? page + 1 : null),
        };
        void saveOfflineShortsSnapshot(strictShorts);
        if (canUseSwr) {
          setSwrEntry(swrKey, normalized, 5 * 60_000, 15 * 60_000);
        }
        return normalized;
      }
    }
    return null;
  };

  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (isOffline) {
    const excludeSet = new Set(options?.excludeIds ?? []);
    const cachedShorts = await loadOfflineShortsSnapshot();
    const filteredCached = cachedShorts.filter((s) => !excludeSet.has(s.id));
    if (filteredCached.length > 0) {
      return { items: filteredCached, hasMore: false, nextPage: null };
    }
    const staleSwr = await getSwrEntryIgnoreExpiry<PaginatedVideosResponse>(swrKey);
    if (staleSwr && staleSwr.items.length > 0) {
      return {
        items: staleSwr.items.filter((s) => !excludeSet.has(s.id)),
        hasMore: false,
        nextPage: null,
      };
    }
    return { items: [], hasMore: false, nextPage: null };
  }

  if (canUseSwr) {
    const cached = await getSwrEntry<PaginatedVideosResponse>(swrKey);
    if (cached) {
      if (!cached.isFresh) {
        void dedupeInflight(swrKey, () => fetchRemoteShorts());
      }
      return cached.data;
    }
  }

  const remoteResult = await fetchRemoteShorts();
  if (remoteResult) {
    return remoteResult;
  }

  // Live mixed all-category (<60s) YouTube Shorts fallback rotating 3 diverse categories per page
  const total = CLIENT_SHORTS_FALLBACK_QUERIES.length;
  const seed = options?.refresh ? Math.floor(Math.random() * total) : (page - 1) * 3;
  const specA = CLIENT_SHORTS_FALLBACK_QUERIES[seed % total];
  const specB = CLIENT_SHORTS_FALLBACK_QUERIES[(seed + 3) % total];
  const specC = CLIENT_SHORTS_FALLBACK_QUERIES[(seed + 6) % total];
  const excludeSet = new Set(options?.excludeIds ?? []);

  const [resA, resB, resC] = await Promise.all([
    queryPublicYouTubeSearch(specA.query, specA.category, 'shorts').catch(() => []),
    queryPublicYouTubeSearch(specB.query, specB.category, 'shorts').catch(() => []),
    queryPublicYouTubeSearch(specC.query, specC.category, 'shorts').catch(() => []),
  ]);

  const interleaved: YouTubeVideo[] = [];
  const maxLen = Math.max(resA.length, resB.length, resC.length);
  for (let i = 0; i < maxLen; i++) {
    if (resA[i]) interleaved.push(resA[i]);
    if (resB[i]) interleaved.push(resB[i]);
    if (resC[i]) interleaved.push(resC[i]);
  }

  const seen = new Set<string>(excludeSet);
  const filtered: YouTubeVideo[] = [];
  for (const item of interleaved) {
    if (seen.has(item.id) || !isVideoShortUnderOneMinute(item)) continue;
    seen.add(item.id);
    filtered.push({ ...item, isShort: true });
    if (filtered.length >= 24) break;
  }

  if (filtered.length > 0) {
    void saveOfflineShortsSnapshot(filtered);
    return {
      items: filtered,
      hasMore: page < 100,
      nextPage: page < 100 ? page + 1 : null,
    };
  }

  // Offline / unreachable fallback: return previously cached Shorts seamlessly
  const cachedShorts = await loadOfflineShortsSnapshot();
  const offlineFallbackShorts = cachedShorts.filter((s) => !excludeSet.has(s.id));
  return {
    items: offlineFallbackShorts,
    hasMore: false,
    nextPage: null,
  };
}

export async function fetchShorts(options?: { refresh?: boolean }): Promise<YouTubeVideo[]> {
  const res = await fetchShortsPage({ refresh: options?.refresh, page: 1 });
  return res.items;
}

export async function fetchRelatedVideosPage(options: {
  video: YouTubeVideo;
  page?: number;
  excludeIds?: string[];
}): Promise<PaginatedVideosResponse> {
  const page = Math.max(1, options.page ?? 1);
  const videoLang = detectVideoLanguage(options.video);
  const semanticCategory = inferVideoSemanticCategory(options.video);
  const swrKey = `related:v2:${options.video.id}:${videoLang}:${semanticCategory}:p${page}`;

  const fetchRemoteRelated = async (): Promise<PaginatedVideosResponse | null> => {
    const params: string[] = [
      `videoId=${encodeURIComponent(options.video.id)}`,
      `title=${encodeURIComponent(options.video.title.slice(0, 120))}`,
      `channelTitle=${encodeURIComponent((options.video.channelTitle || '').slice(0, 80))}`,
      `category=${encodeURIComponent(semanticCategory)}`,
      `videoLang=${encodeURIComponent(videoLang)}`,
      `page=${page}`,
    ];
    if (options.excludeIds && options.excludeIds.length > 0) {
      params.push(`exclude=${encodeURIComponent(options.excludeIds.slice(-100).join(','))}`);
    }

    const remote = await fetchJsonOrNull<PaginatedVideosResponse>(
      `/api/youtube/related?${params.join('&')}`,
      { cache: 'default' }
    );
    if (remote && Array.isArray(remote.items) && remote.items.length > 0) {
      if (page <= 2) {
        setSwrEntry(swrKey, remote, 5 * 60_000, 15 * 60_000);
      }
      return remote;
    }
    return null;
  };

  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const excludeSet = new Set<string>([options.video.id, ...(options.excludeIds ?? [])]);

  if (!isOffline) {
    if (page <= 2) {
      const cached = await getSwrEntry<PaginatedVideosResponse>(swrKey);
      if (cached) {
        if (!cached.isFresh) {
          void dedupeInflight(swrKey, () => fetchRemoteRelated());
        }
        return cached.data;
      }
    }

    const remote = await fetchRemoteRelated();
    if (remote) {
      return remote;
    }

    // Direct public search fallback for standalone WebViews when backend is unreachable
    const fallbackQuery =
      page === 1
        ? options.video.title.split(/\s+/).slice(0, 4).join(' ')
        : CATEGORY_FALLBACK_QUERIES[semanticCategory] ||
          pickRandomKeywords(getCachedClientKeywords(), 1)[0] ||
          'Khmer music MV 2026';
    const liveItems = await queryPublicYouTubeSearch(fallbackQuery, semanticCategory);
    const filtered = liveItems
      .filter((item) => !excludeSet.has(item.id) && isRegularLongFormVideo(item))
      .sort((a, b) => scoreRelatedVideoMatch(options.video, b) - scoreRelatedVideoMatch(options.video, a))
      .slice(0, 20);
    if (filtered.length > 0) {
      return {
        items: filtered,
        hasMore: page < 40,
        nextPage: page < 40 ? page + 1 : null,
      };
    }
  }

  // Offline / unreachable fallback: prioritize offline-downloaded videos first, then cached feed videos
  const [downloads, cachedHome] = await Promise.all([
    loadOfflineDownloadsList().catch(() => []),
    loadOfflineHomeFeedSnapshot('all').catch(() => []),
  ]);
  const offlinePool: YouTubeVideo[] = [];
  const seenOffline = new Set<string>(excludeSet);
  for (const rec of downloads) {
    if (rec?.video?.id && !seenOffline.has(rec.video.id)) {
      seenOffline.add(rec.video.id);
      offlinePool.push(rec.video);
    }
  }
  for (const item of cachedHome) {
    if (item?.id && !seenOffline.has(item.id) && isRegularLongFormVideo(item)) {
      seenOffline.add(item.id);
      offlinePool.push(item);
    }
  }
  return {
    items: offlinePool.slice(0, 20),
    hasMore: false,
    nextPage: null,
  };
}

export async function searchVideos(
  query: string,
  category: VideoCategory,
  options?: { pageToken?: string | null; refresh?: boolean; random?: boolean; interests?: string[] }
): Promise<SearchResponse> {
  const trimmedQuery = query.normalize('NFC').trim();
  const cleanInterests = (options?.interests ?? [])
    .map((k) => k.normalize('NFC').trim())
    .filter(Boolean)
    .slice(0, 3);
  const bypassCache = Boolean(options?.refresh || options?.random);
  const memKey = `${trimmedQuery.toLowerCase()}|${category}|${options?.pageToken ?? ''}|${cleanInterests.join(',')}`;
  const swrKey = `feed:${memKey}`;

  const fetchFromBackend = async (): Promise<SearchResponse | null> => {
    const queryParts: string[] = [];
    if (trimmedQuery) {
      queryParts.push(`q=${encodeURIComponent(trimmedQuery)}`);
    }
    queryParts.push(`category=${encodeURIComponent(category)}`);
    if (options?.pageToken) {
      queryParts.push(`pageToken=${encodeURIComponent(options.pageToken)}`);
    }
    if (!trimmedQuery && cleanInterests.length > 0) {
      queryParts.push(`interests=${encodeURIComponent(cleanInterests.join('|'))}`);
    }
    if (options?.refresh) queryParts.push('refresh=1');
    if (options?.random) queryParts.push('random=1');
    if (bypassCache) queryParts.push(`_t=${Date.now()}`);

    const remote = await fetchJsonOrNull<SearchResponse>(
      `/api/youtube/search?${queryParts.join('&')}`,
      {
        cache: bypassCache ? 'no-store' : 'default',
        timeoutMs: 16000,
        headers: bypassCache ? { 'Cache-Control': 'no-cache', Pragma: 'no-cache' } : undefined,
      }
    );

    if (remote && Array.isArray(remote.items) && remote.items.length > 0) {
      if (Array.isArray(remote.activeKeywords) && remote.activeKeywords.length > 0) {
        saveCachedClientKeywords([...remote.activeKeywords, ...getCachedClientKeywords()]);
      }
      // Always persist latest feed & shorts to offline IndexedDB/LocalStorage snapshot cache
      if (!trimmedQuery) {
        void saveOfflineHomeFeedSnapshot(category, remote.items);
      } else {
        void saveOfflineHomeFeedSnapshot('all', remote.items.slice(0, 24));
      }
      if (Array.isArray(remote.shorts) && remote.shorts.length > 0) {
        void saveOfflineShortsSnapshot(remote.shorts);
      }
      if (!bypassCache) {
        clientFeedMemoryCache.set(memKey, {
          expiresAt: Date.now() + 5 * 60_000,
          payload: remote,
        });
        setSwrEntry(swrKey, remote, 5 * 60_000, 15 * 60_000);
      }
      return remote;
    }
    return null;
  };

  const buildOfflineSearchResponse = async (): Promise<SearchResponse> => {
    const [downloads, cachedSnapshot, cachedShorts, staleSwr] = await Promise.all([
      loadOfflineDownloadsList().catch(() => []),
      loadOfflineHomeFeedSnapshot(category, trimmedQuery).catch(() => []),
      loadOfflineShortsSnapshot().catch(() => []),
      getSwrEntryIgnoreExpiry<SearchResponse>(swrKey).catch(() => null),
    ]);

    const seen = new Set<string>();
    const combined: YouTubeVideo[] = [];
    const lowerTerms = trimmedQuery.toLowerCase().split(/\s+/).filter(Boolean);

    const matchesQuery = (v: YouTubeVideo) => {
      if (lowerTerms.length === 0) return true;
      const hay = `${v.title} ${v.titleKm} ${v.channelTitle} ${v.description} ${v.category}`.toLowerCase();
      return lowerTerms.some((term) => hay.includes(term));
    };

    // Prioritize offline-downloaded videos FIRST so instantly playable media is front and center
    for (const rec of downloads) {
      if (rec?.video?.id && !seen.has(rec.video.id) && matchesQuery(rec.video)) {
        seen.add(rec.video.id);
        combined.push(rec.video);
      }
    }

    for (const item of [...cachedSnapshot, ...(staleSwr?.items ?? [])]) {
      if (item?.id && !seen.has(item.id) && isRegularLongFormVideo(item)) {
        seen.add(item.id);
        combined.push(item);
      }
    }

    // If browsing Home/categories offline with zero exact category matches, show all saved/cached items
    if (combined.length === 0 && !trimmedQuery) {
      for (const rec of downloads) {
        if (rec?.video?.id && !seen.has(rec.video.id)) {
          seen.add(rec.video.id);
          combined.push(rec.video);
        }
      }
      const allCached = await loadOfflineHomeFeedSnapshot('all').catch(() => []);
      for (const item of allCached) {
        if (item?.id && !seen.has(item.id) && isRegularLongFormVideo(item)) {
          seen.add(item.id);
          combined.push(item);
        }
      }
    }

    const matchedOfflineShorts = trimmedQuery
      ? cachedShorts.filter((s) => matchesQuery(s))
      : cachedShorts.slice(0, 12);

    return {
      items: combined,
      shorts: matchedOfflineShorts,
      nextPageToken: null,
      hasMore: false,
      cacheHit: true,
      cacheKey: `offline:${trimmedQuery}:${category}:${Date.now()}`,
      circuitBreakerFallback: false,
      offlineError: combined.length === 0,
      source: 'youtube_auto_feed',
    };
  };

  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (isOffline) {
    return buildOfflineSearchResponse();
  }

  if (bypassCache) {
    clientFeedMemoryCache.clear();
  } else {
    const cached = clientFeedMemoryCache.get(memKey);
    if (cached && cached.expiresAt > Date.now()) {
      return { ...cached.payload, cacheHit: true };
    }
    // L1/L2 IndexedDB Stale-While-Revalidate: return immediately (0ms) and silently refresh if stale
    const swr = await getSwrEntry<SearchResponse>(swrKey);
    if (swr) {
      clientFeedMemoryCache.set(memKey, {
        expiresAt: Date.now() + 60_000,
        payload: swr.data,
      });
      if (!swr.isFresh) {
        void dedupeInflight(swrKey, () => fetchFromBackend());
      }
      return { ...swr.data, cacheHit: true };
    }
  }

  // Sync admin-managed & auto-collected data/feed_keywords.json from backend on refresh
  if (options?.refresh) {
    void syncKeywordsFromServer();
  }

  // 1. Primary: Live CamTube backend API (Edge Cached + YouTube Data API v3 pool + Innertube)
  const remote = await dedupeInflight(bypassCache ? `${swrKey}:${Date.now()}` : swrKey, () =>
    fetchFromBackend()
  );
  if (remote) {
    return remote;
  }

  // 2. Secondary Live Fallback: Direct live YouTube search using dynamic JSON keywords
  const liveFallback = await fetchLiveFallbackVideos(query, category, options);
  if (liveFallback && liveFallback.items.length > 0) {
    if (!trimmedQuery) {
      void saveOfflineHomeFeedSnapshot(category, liveFallback.items);
    } else {
      void saveOfflineHomeFeedSnapshot('all', liveFallback.items.slice(0, 24));
    }
    if (Array.isArray(liveFallback.shorts) && liveFallback.shorts.length > 0) {
      void saveOfflineShortsSnapshot(liveFallback.shorts);
    }
    return liveFallback;
  }

  // 3. Offline / Network-drop fallback: serve offline downloaded videos + cached IndexedDB feeds seamlessly
  return buildOfflineSearchResponse();
}

export function clearClientChannelCache(channelId?: string): void {
  if (!channelId) {
    clientChannelPageCache.clear();
    void clearSwrCache('channel:');
    return;
  }
  const prefix = `${channelId}|`;
  for (const key of Array.from(clientChannelPageCache.keys())) {
    if (key.startsWith(prefix)) {
      clientChannelPageCache.delete(key);
    }
  }
  void clearSwrCache(`channel:${prefix}`);
}

export async function fetchChannelUploads(
  channelId: string,
  options?: {
    channelTitle?: string;
    pageToken?: string;
    tab?: Exclude<ChannelContentTab, 'playlists'>;
    sort?: ChannelSortOrder;
    refresh?: boolean;
  }
): Promise<ChannelFullResponse> {
  const tab = options?.tab ?? 'all';
  const sort = options?.sort ?? 'latest';
  const cacheKey = `${channelId}|${tab}|${sort}|${options?.pageToken || 'p1'}`;
  const swrKey = `channel:${cacheKey}`;

  const fetchChannelFromBackend = async (): Promise<ChannelFullResponse | null> => {
    const params = new URLSearchParams({ tab, sort });
    if (options?.channelTitle) params.set('channelTitle', options.channelTitle);
    if (options?.pageToken) params.set('pageToken', options.pageToken);
    if (options?.refresh) {
      params.set('refresh', '1');
      params.set('_t', String(Date.now()));
    }

    const remote = await fetchJsonOrNull<ChannelFullResponse>(
      `/api/youtube/channel/${encodeURIComponent(channelId)}/uploads?${params.toString()}`,
      {
        cache: options?.refresh ? 'no-store' : 'default',
        timeoutMs: 15000,
      }
    );
    if (remote && Array.isArray(remote.items)) {
      const fallbackChannel = {
        channelId,
        channelTitle:
          remote.channel?.channelTitle ||
          remote.items[0]?.channelTitle ||
          options?.channelTitle ||
          'Channel',
        avatarUrl: remote.channel?.avatarUrl || remote.items[0]?.channelAvatarUrl || '',
        bannerUrl: remote.channel?.bannerUrl || '',
        subscriberCount: remote.channel?.subscriberCount || remote.items[0]?.subscriberCount || '',
        totalVideoCount: Math.max(remote.channel?.totalVideoCount || 0, remote.items.length),
        description: remote.channel?.description || '',
        uploadsPlaylistId:
          remote.channel?.uploadsPlaylistId ||
          (channelId.startsWith('UC') ? `UU${channelId.slice(2)}` : channelId),
      };
      const normalized: ChannelFullResponse = {
        ...remote,
        channel: fallbackChannel,
        playlists: Array.isArray(remote.playlists) ? remote.playlists : [],
        nextPageToken: remote.nextPageToken ?? null,
        hasMore: Boolean(remote.hasMore && remote.nextPageToken),
        totalFetched: remote.items.length,
      };
      if (normalized.items.length > 0 || normalized.hasMore) {
        if (clientChannelPageCache.size >= CLIENT_CHANNEL_CACHE_MAX_ENTRIES) {
          const oldestKey = clientChannelPageCache.keys().next().value;
          if (oldestKey) clientChannelPageCache.delete(oldestKey);
        }
        clientChannelPageCache.set(cacheKey, {
          expiresAt: Date.now() + CLIENT_CHANNEL_CACHE_TTL_MS,
          payload: normalized,
        });
        setSwrEntry(swrKey, normalized, 5 * 60_000, 15 * 60_000);
        if (!options?.pageToken && tab === 'all' && sort === 'latest') {
          void saveOfflineChannelSnapshot(channelId, normalized);
        }
      }
      return normalized;
    }
    return null;
  };

  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

  if (!isOffline) {
    if (options?.refresh) {
      clearClientChannelCache(channelId);
    } else {
      const cached = clientChannelPageCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return { ...cached.payload, cacheHit: true };
      }
      const swr = await getSwrEntry<ChannelFullResponse>(swrKey);
      if (swr) {
        clientChannelPageCache.set(cacheKey, {
          expiresAt: Date.now() + 2 * 60_000,
          payload: swr.data,
        });
        if (!swr.isFresh) {
          void dedupeInflight(swrKey, () => fetchChannelFromBackend());
        }
        return { ...swr.data, cacheHit: true };
      }
    }

    const normalized = await dedupeInflight(
      options?.refresh ? `${swrKey}:${Date.now()}` : swrKey,
      () => fetchChannelFromBackend()
    );
    if (normalized) {
      return normalized;
    }

    // Only fall back to public live search on initial all/latest fetch when backend is unreachable
    if (!options?.pageToken && tab === 'all' && sort === 'latest') {
      const liveChannelItems = await queryPublicYouTubeSearch(
        options?.channelTitle || channelId,
        'all'
      );
      if (liveChannelItems.length > 0) {
        const fallbackPayload: ChannelFullResponse = {
          channel: {
            channelId,
            channelTitle: liveChannelItems[0]?.channelTitle || options?.channelTitle || 'Channel',
            avatarUrl: liveChannelItems[0]?.channelAvatarUrl || '',
            bannerUrl: '',
            subscriberCount: liveChannelItems[0]?.subscriberCount || '',
            totalVideoCount: liveChannelItems.length,
            description: '',
            uploadsPlaylistId: channelId.startsWith('UC') ? `UU${channelId.slice(2)}` : channelId,
          },
          items: liveChannelItems,
          playlists: [],
          nextPageToken: null,
          hasMore: false,
          totalFetched: liveChannelItems.length,
          cacheHit: false,
          cacheKey: `live:channel:${channelId}`,
        };
        void saveOfflineChannelSnapshot(channelId, fallbackPayload);
        return fallbackPayload;
      }
    }
  }

  // Offline / unreachable fallback: return persistent cached channel snapshot or matching cached videos
  const persistedChannel =
    (await getSwrEntryIgnoreExpiry<ChannelFullResponse>(swrKey).catch(() => null)) ??
    (await loadOfflineChannelSnapshot(channelId).catch(() => null));
  if (persistedChannel && persistedChannel.items.length > 0) {
    return { ...persistedChannel, nextPageToken: null, hasMore: false, cacheHit: true };
  }

  const [downloads, cachedHome] = await Promise.all([
    loadOfflineDownloadsList().catch(() => []),
    loadOfflineHomeFeedSnapshot('all').catch(() => []),
  ]);
  const channelMatches: YouTubeVideo[] = [];
  const seenCh = new Set<string>();
  const targetTitleLower = (options?.channelTitle || '').toLowerCase();
  for (const v of [...downloads.map((d) => d.video), ...cachedHome]) {
    if (!v?.id || seenCh.has(v.id)) continue;
    if (
      v.channelId === channelId ||
      (targetTitleLower && v.channelTitle.toLowerCase() === targetTitleLower)
    ) {
      seenCh.add(v.id);
      channelMatches.push(v);
    }
  }

  return {
    channel: {
      channelId,
      channelTitle: channelMatches[0]?.channelTitle || options?.channelTitle || 'Channel',
      avatarUrl: channelMatches[0]?.channelAvatarUrl || '',
      bannerUrl: '',
      subscriberCount: channelMatches[0]?.subscriberCount || '',
      totalVideoCount: channelMatches.length,
      description: '',
      uploadsPlaylistId: channelId.startsWith('UC') ? `UU${channelId.slice(2)}` : channelId,
    },
    items: channelMatches,
    playlists: [],
    nextPageToken: null,
    hasMore: false,
    totalFetched: channelMatches.length,
    cacheHit: channelMatches.length > 0,
    cacheKey: `offline:channel:${channelId}:${tab}:${sort}`,
  };
}

export async function fetchYouTubePlaylistItems(playlistId: string): Promise<YouTubeVideo[]> {
  const swrKey = `playlist:${playlistId}`;
  const fetchRemote = async (): Promise<YouTubeVideo[]> => {
    const remote = await fetchJsonOrNull<{ items?: YouTubeVideo[] }>(
      `/api/youtube/playlist/${encodeURIComponent(playlistId)}/items`,
      { cache: 'default' }
    );
    const items = Array.isArray(remote?.items) ? remote.items : [];
    if (items.length > 0) {
      setSwrEntry(swrKey, items, 10 * 60_000, 30 * 60_000);
    }
    return items;
  };

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return (await getSwrEntryIgnoreExpiry<YouTubeVideo[]>(swrKey)) ?? [];
  }

  const cached = await getSwrEntry<YouTubeVideo[]>(swrKey);
  if (cached) {
    if (!cached.isFresh) {
      void dedupeInflight(swrKey, () => fetchRemote());
    }
    return cached.data;
  }

  const remote = await dedupeInflight(swrKey, () => fetchRemote());
  if (remote.length > 0) return remote;
  return (await getSwrEntryIgnoreExpiry<YouTubeVideo[]>(swrKey)) ?? [];
}

export async function fetchVideoById(
  videoId: string,
  fallback?: { title?: string; isShort?: boolean }
): Promise<YouTubeVideo> {
  const cleanId = videoId.trim();
  const instantFallback: YouTubeVideo = {
    id: cleanId,
    title: fallback?.title || 'Shared Video',
    titleKm: fallback?.title || 'វីដេអូដែលបានចែករំលែក',
    description: '',
    descriptionKm: '',
    channelId: 'UC_shared',
    channelTitle: 'YouTube',
    channelAvatarUrl: '',
    uploadsPlaylistId: '',
    subscriberCount: '',
    thumbnailUrl: `https://i.ytimg.com/vi/${cleanId}/hqdefault.jpg`,
    publishedAt: new Date().toISOString(),
    duration: fallback?.isShort ? '0:45' : '0:00',
    viewCount: 0,
    likeCount: 0,
    category: 'music',
    madeForKids: false,
    tags: [],
    isShort: Boolean(fallback?.isShort),
  };

  if (!/^[a-zA-Z0-9_-]{11}$/.test(cleanId)) {
    return instantFallback;
  }

  const swrKey = `video:${cleanId}`;
  const fetchRemoteVideo = async (): Promise<YouTubeVideo | null> => {
    const remote = await fetchJsonOrNull<{ items?: YouTubeVideo[] }>(
      `/api/youtube/videos?ids=${encodeURIComponent(cleanId)}`,
      { cache: 'default', timeoutMs: 7000 }
    );
    const found = Array.isArray(remote?.items) ? remote.items[0] : null;
    if (found && found.id === cleanId) {
      const resolved: YouTubeVideo = {
        ...found,
        isShort: Boolean(fallback?.isShort || found.isShort),
      };
      setSwrEntry(swrKey, resolved, 10 * 60_000, 30 * 60_000);
      return resolved;
    }
    return null;
  };

  const cached = await getSwrEntry<YouTubeVideo>(swrKey);
  if (cached) {
    if (!cached.isFresh) {
      void dedupeInflight(swrKey, () => fetchRemoteVideo());
    }
    return {
      ...cached.data,
      isShort: Boolean(fallback?.isShort || cached.data.isShort),
    };
  }

  const fetched = await dedupeInflight(swrKey, () => fetchRemoteVideo());
  return fetched ?? instantFallback;
}

export async function proxyVideoRating(
  videoId: string,
  rating: RatingState
): Promise<{
  ok: boolean;
  syncedToYouTube: boolean;
  queuedOffline?: boolean;
  quotaLog?: ServerQuotaLog;
}> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };

  const { data: remote, queued } = await mutateWithOfflineQueue<{
    ok: boolean;
    syncedToYouTube: boolean;
    quotaLog?: ServerQuotaLog;
  }>(
    '/api/youtube/rate',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ videoId, rating }),
    },
    {
      actionType: 'rate_video',
      dedupeKey: `proxy_rate:${videoId}`,
    }
  );

  return remote ?? { ok: true, syncedToYouTube: false, queuedOffline: queued };
}

export async function proxySubscribeChannel(channelId: string): Promise<{
  ok: boolean;
  syncedToYouTube: boolean;
  queuedOffline?: boolean;
  quotaLog?: ServerQuotaLog;
}> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };

  const { data: remote, queued } = await mutateWithOfflineQueue<{
    ok: boolean;
    syncedToYouTube: boolean;
    quotaLog?: ServerQuotaLog;
  }>(
    '/api/youtube/subscribe',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ channelId }),
    },
    {
      actionType: 'subscribe_channel',
      dedupeKey: `proxy_sub:${channelId}`,
    }
  );

  return remote ?? { ok: true, syncedToYouTube: false, queuedOffline: queued };
}

export async function proxyUnsubscribeChannel(channelId: string): Promise<{
  ok: boolean;
  queuedOffline?: boolean;
  quotaLog?: ServerQuotaLog;
}> {
  const { data: remote, queued } = await mutateWithOfflineQueue<{
    ok: boolean;
    quotaLog?: ServerQuotaLog;
  }>(
    `/api/youtube/subscribe/${encodeURIComponent(channelId)}`,
    {
      method: 'DELETE',
    },
    {
      actionType: 'unsubscribe_channel',
      dedupeKey: `proxy_sub:${channelId}`,
    }
  );
  return remote ?? { ok: true, queuedOffline: queued };
}

export async function fetchQuotaSummary(): Promise<QuotaSummaryResponse> {
  const res = await fetch(resolveApiUrl('/api/youtube/quota'));
  if (!res.ok) {
    throw new Error('Failed to fetch quota metrics.');
  }
  return res.json();
}

export async function toggleCircuitBreaker(enabled: boolean): Promise<QuotaSummaryResponse> {
  const res = await fetch(resolveApiUrl('/api/youtube/quota/circuit-breaker'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
  if (!res.ok) {
    throw new Error('Failed to update circuit breaker state.');
  }
  return res.json();
}

export async function clearServerCache(): Promise<QuotaSummaryResponse> {
  const res = await fetch(resolveApiUrl('/api/youtube/cache/clear'), { method: 'POST' });
  if (!res.ok) {
    throw new Error('Failed to clear server cache.');
  }
  return res.json();
}

export async function uploadCoverImage(
  file: File
): Promise<{ url: string; mime: string; size: number }> {
  if (file.size > 2 * 1024 * 1024) {
    throw new Error('Image must be 2 MB or smaller.');
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Unable to read image file.'));
    reader.readAsDataURL(file);
  });

  if (!isNativeOrWebViewEnvironment()) {
    const remote = await fetchJsonOrNull<{ url: string; mime: string; size: number }>(
      '/api/uploads',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataUrl }),
      }
    );
    if (remote) return remote;
  }

  // Standalone APK / offline fallback: store validated image data URL directly
  return { url: dataUrl, mime: file.type || 'image/jpeg', size: file.size };
}

// =========================================================================
// SQLite Zero-Config Watch History & Library Persistence Client API
// (Automatically queues failed mutations in IndexedDB + falls back to offlineStore)
// =========================================================================
export async function fetchLocalState(userKey: string): Promise<LocalLibraryState> {
  if (isNativeOrWebViewEnvironment()) {
    return offlineStore.getLocalState(userKey);
  }
  const remote = await fetchJsonOrNull<LocalLibraryState>('/api/local/state', {
    headers: { 'x-user-key': userKey },
  });
  return remote ?? offlineStore.getLocalState(userKey);
}

export async function recordWatchHistory(
  userKey: string,
  video: YouTubeVideo
): Promise<WatchHistoryRecord[]> {
  const { data: remote } = await mutateWithOfflineQueue<{ items: WatchHistoryRecord[] }>(
    '/api/history',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-key': userKey,
      },
      body: JSON.stringify({
        videoId: video.id,
        title: video.title,
        channelId: video.channelId,
        channelTitle: video.channelTitle,
        thumbnailUrl: video.thumbnailUrl,
        duration: video.duration,
      }),
    },
    {
      actionType: 'watch_history_add',
      dedupeKey: `history:${userKey}:${video.id}`,
    }
  );
  if (remote) return remote.items;
  return offlineStore.recordWatchHistory(userKey, video);
}

export async function removeWatchHistoryItem(
  userKey: string,
  videoId: string
): Promise<WatchHistoryRecord[]> {
  const { data: remote } = await mutateWithOfflineQueue<{ items: WatchHistoryRecord[] }>(
    `/api/history/${encodeURIComponent(videoId)}`,
    {
      method: 'DELETE',
      headers: { 'x-user-key': userKey },
    },
    {
      actionType: 'watch_history_remove',
      dedupeKey: `history:${userKey}:${videoId}`,
    }
  );
  if (remote) return remote.items;
  return offlineStore.removeWatchHistoryItem(userKey, videoId);
}

export async function clearWatchHistory(userKey: string): Promise<void> {
  const { data: remote } = await mutateWithOfflineQueue<{ items: WatchHistoryRecord[] }>(
    '/api/history',
    {
      method: 'DELETE',
      headers: { 'x-user-key': userKey },
    },
    {
      actionType: 'watch_history_clear',
      dedupeKey: `history_clear:${userKey}`,
    }
  );
  if (!remote) {
    offlineStore.clearWatchHistory(userKey);
  }
}

export async function recordSearchHistory(
  userKey: string,
  query: string
): Promise<SearchHistoryRecord[]> {
  const { data: remote } = await mutateWithOfflineQueue<{ items: SearchHistoryRecord[] }>(
    '/api/search-history',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-key': userKey,
      },
      body: JSON.stringify({ query }),
    },
    {
      actionType: 'search_history_add',
      dedupeKey: `search_add:${userKey}:${query.trim().toLowerCase()}`,
    }
  );
  if (remote) return remote.items;
  return offlineStore.recordSearchHistory(userKey, query);
}

export async function removeSearchHistoryItem(
  userKey: string,
  id: string
): Promise<SearchHistoryRecord[]> {
  const { data: remote } = await mutateWithOfflineQueue<{ items: SearchHistoryRecord[] }>(
    `/api/search-history/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
      headers: { 'x-user-key': userKey },
    },
    {
      actionType: 'search_history_remove',
      dedupeKey: `search_rm:${userKey}:${id}`,
    }
  );
  if (remote) return remote.items;
  return offlineStore.removeSearchHistoryItem(userKey, id);
}

export async function clearSearchHistory(userKey: string): Promise<void> {
  const { data: remote } = await mutateWithOfflineQueue<{ items: SearchHistoryRecord[] }>(
    '/api/search-history',
    {
      method: 'DELETE',
      headers: { 'x-user-key': userKey },
    },
    {
      actionType: 'search_history_clear',
      dedupeKey: `search_clear:${userKey}`,
    }
  );
  if (!remote) {
    offlineStore.clearSearchHistory(userKey);
  }
}

export async function addToWatchLater(
  userKey: string,
  video: YouTubeVideo
): Promise<WatchLaterRecord[]> {
  const { data: remote } = await mutateWithOfflineQueue<{ items: WatchLaterRecord[] }>(
    '/api/watch-later',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-key': userKey,
      },
      body: JSON.stringify({
        videoId: video.id,
        title: video.title,
        channelId: video.channelId,
        channelTitle: video.channelTitle,
        thumbnailUrl: video.thumbnailUrl,
        duration: video.duration,
      }),
    },
    {
      actionType: 'watch_later_add',
      dedupeKey: `watch_later:${userKey}:${video.id}`,
    }
  );
  if (remote) return remote.items;
  return offlineStore.addToWatchLater(userKey, video);
}

export async function removeFromWatchLater(
  userKey: string,
  videoId: string
): Promise<WatchLaterRecord[]> {
  const { data: remote } = await mutateWithOfflineQueue<{ items: WatchLaterRecord[] }>(
    `/api/watch-later/${encodeURIComponent(videoId)}`,
    {
      method: 'DELETE',
      headers: { 'x-user-key': userKey },
    },
    {
      actionType: 'watch_later_remove',
      dedupeKey: `watch_later:${userKey}:${videoId}`,
    }
  );
  if (remote) return remote.items;
  return offlineStore.removeFromWatchLater(userKey, videoId);
}

export async function fetchVideoComments(videoId: string): Promise<VideoCommentRecord[]> {
  if (isNativeOrWebViewEnvironment()) {
    return offlineStore.getComments(videoId);
  }
  const remote = await fetchJsonOrNull<{ items?: VideoCommentRecord[] }>(
    `/api/comments/${encodeURIComponent(videoId)}`
  );
  if (remote && Array.isArray(remote.items)) return remote.items;
  return offlineStore.getComments(videoId);
}

export async function postVideoComment(
  userKey: string,
  videoId: string,
  authorName: string,
  content: string
): Promise<VideoCommentRecord[]> {
  const { data: remote } = await mutateWithOfflineQueue<{ items: VideoCommentRecord[] }>(
    '/api/comments',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-key': userKey,
      },
      body: JSON.stringify({ videoId, authorName, content }),
    },
    {
      actionType: 'post_comment',
    }
  );
  if (remote) return remote.items;
  return offlineStore.postComment(userKey, videoId, authorName, content);
}

export async function deleteVideoComment(
  userKey: string,
  commentId: string
): Promise<VideoCommentRecord[]> {
  const { data: remote } = await mutateWithOfflineQueue<{ items: VideoCommentRecord[] }>(
    `/api/comments/${encodeURIComponent(commentId)}`,
    {
      method: 'DELETE',
      headers: { 'x-user-key': userKey },
    },
    {
      actionType: 'delete_comment',
      dedupeKey: `comment_del:${userKey}:${commentId}`,
    }
  );
  if (remote) return remote.items;
  return offlineStore.deleteComment(userKey, commentId);
}

export async function saveLocalInteraction(
  userKey: string,
  video: YouTubeVideo,
  rating: RatingState
): Promise<VideoInteractionRecord> {
  const { data: remote } = await mutateWithOfflineQueue<{ interaction: VideoInteractionRecord }>(
    '/api/local/interactions',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-key': userKey,
      },
      body: JSON.stringify({
        videoId: video.id,
        videoTitle: video.title,
        channelId: video.channelId,
        rating,
      }),
    },
    {
      actionType: 'save_interaction',
      dedupeKey: `local_interaction:${userKey}:${video.id}`,
    }
  );
  if (remote) return remote.interaction;
  return offlineStore.saveInteraction(userKey, video, rating);
}

export async function saveLocalSubscription(
  userKey: string,
  channel: {
    channelId: string;
    channelTitle: string;
    channelAvatarUrl: string;
    subscriberCount: string;
    uploadsPlaylistId: string;
  }
): Promise<SubscriptionRecord> {
  const { data: remote } = await mutateWithOfflineQueue<{ subscription: SubscriptionRecord }>(
    '/api/local/subscriptions',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-key': userKey,
      },
      body: JSON.stringify(channel),
    },
    {
      actionType: 'save_subscription',
      dedupeKey: `local_sub:${userKey}:${channel.channelId}`,
    }
  );
  if (remote) return remote.subscription;
  return offlineStore.saveSubscription(userKey, channel);
}

export async function removeLocalSubscription(userKey: string, channelId: string): Promise<void> {
  const { data: remote } = await mutateWithOfflineQueue<{ ok: boolean }>(
    `/api/local/subscriptions/${encodeURIComponent(channelId)}`,
    {
      method: 'DELETE',
      headers: { 'x-user-key': userKey },
    },
    {
      actionType: 'remove_subscription',
      dedupeKey: `local_sub:${userKey}:${channelId}`,
    }
  );
  if (!remote) {
    offlineStore.removeSubscription(userKey, channelId);
  }
}

export async function createLocalPlaylist(
  userKey: string,
  input: {
    title: string;
    description: string;
    category: VideoCategory;
    coverImageUrl: string;
    isPublic: boolean;
  }
): Promise<PlaylistRecord> {
  const { data: remote } = await mutateWithOfflineQueue<{ playlist: PlaylistRecord }>(
    '/api/local/playlists',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-key': userKey,
      },
      body: JSON.stringify(input),
    },
    {
      actionType: 'playlist_create',
    }
  );
  if (remote) return remote.playlist;
  return offlineStore.createPlaylist(userKey, input);
}

export async function updateLocalPlaylist(
  userKey: string,
  playlistId: string,
  input: {
    title: string;
    description: string;
    category: VideoCategory;
    coverImageUrl: string;
    isPublic: boolean;
  }
): Promise<PlaylistRecord> {
  const { data: remote } = await mutateWithOfflineQueue<{ playlist: PlaylistRecord }>(
    `/api/local/playlists/${encodeURIComponent(playlistId)}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'x-user-key': userKey,
      },
      body: JSON.stringify(input),
    },
    {
      actionType: 'playlist_update',
      dedupeKey: `playlist:${userKey}:${playlistId}`,
    }
  );
  if (remote) return remote.playlist;
  return offlineStore.updatePlaylist(userKey, playlistId, input);
}

export async function deleteLocalPlaylist(userKey: string, playlistId: string): Promise<void> {
  const { data: remote } = await mutateWithOfflineQueue<{ ok: boolean }>(
    `/api/local/playlists/${encodeURIComponent(playlistId)}`,
    {
      method: 'DELETE',
      headers: { 'x-user-key': userKey },
    },
    {
      actionType: 'playlist_delete',
      dedupeKey: `playlist:${userKey}:${playlistId}`,
    }
  );
  if (!remote) {
    offlineStore.deletePlaylist(userKey, playlistId);
  }
}

export async function fetchLocalPlaylistItems(
  userKey: string,
  playlistId: string
): Promise<PlaylistItemRecord[]> {
  if (isNativeOrWebViewEnvironment()) {
    return offlineStore.getPlaylistItems(userKey, playlistId);
  }
  const remote = await fetchJsonOrNull<{ items: PlaylistItemRecord[] }>(
    `/api/local/playlists/${encodeURIComponent(playlistId)}/items`,
    {
      headers: { 'x-user-key': userKey },
    }
  );
  if (remote) return remote.items;
  return offlineStore.getPlaylistItems(userKey, playlistId);
}

export async function addLocalPlaylistItem(
  userKey: string,
  playlistId: string,
  video: YouTubeVideo,
  notes: string
): Promise<{ items: PlaylistItemRecord[]; videoCount: number }> {
  const { data: remote } = await mutateWithOfflineQueue<{
    items: PlaylistItemRecord[];
    videoCount: number;
  }>(
    `/api/local/playlists/${encodeURIComponent(playlistId)}/items`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-key': userKey,
      },
      body: JSON.stringify({
        videoId: video.id,
        title: video.title,
        channelId: video.channelId,
        channelTitle: video.channelTitle,
        thumbnailUrl: video.thumbnailUrl,
        duration: video.duration,
        notes,
      }),
    },
    {
      actionType: 'playlist_item_add',
      dedupeKey: `pli_add:${userKey}:${playlistId}:${video.id}`,
    }
  );
  if (remote) return remote;
  return offlineStore.addPlaylistItem(userKey, playlistId, video, notes);
}

export async function updateLocalPlaylistItemNotes(
  userKey: string,
  playlistId: string,
  itemId: string,
  notes: string
): Promise<void> {
  const { data: remote } = await mutateWithOfflineQueue<{ ok: boolean }>(
    `/api/local/playlists/${encodeURIComponent(playlistId)}/items/${encodeURIComponent(itemId)}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'x-user-key': userKey,
      },
      body: JSON.stringify({ notes }),
    },
    {
      actionType: 'playlist_item_update',
      dedupeKey: `pli:${userKey}:${playlistId}:${itemId}`,
    }
  );
  if (!remote) {
    offlineStore.updatePlaylistItemNotes(userKey, playlistId, itemId, notes);
  }
}

export async function removeLocalPlaylistItem(
  userKey: string,
  playlistId: string,
  itemId: string
): Promise<{ ok: boolean; videoCount: number }> {
  const { data: remote } = await mutateWithOfflineQueue<{ ok: boolean; videoCount: number }>(
    `/api/local/playlists/${encodeURIComponent(playlistId)}/items/${encodeURIComponent(itemId)}`,
    {
      method: 'DELETE',
      headers: { 'x-user-key': userKey },
    },
    {
      actionType: 'playlist_item_remove',
      dedupeKey: `pli:${userKey}:${playlistId}:${itemId}`,
    }
  );
  if (remote) return remote;
  return offlineStore.removePlaylistItem(userKey, playlistId, itemId);
}
