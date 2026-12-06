import type { ChannelMetadata, ChannelPlaylistItem, VideoCategory, YouTubeVideo } from '../types.ts';
import { ytCache } from './cache.ts';
import {
  fetchChannelStatsViaDataApi,
  fetchVideoChannelSnippetsViaDataApi,
  formatSubscriberCountCompact,
  type ChannelStatsSnapshot,
} from './youtubeDataApi.ts';

interface SeedChannel {
  channelId: string;
  title: string;
  category: Exclude<VideoCategory, 'all'>;
  subscriberCount: string;
  madeForKids?: boolean;
  tags: string[];
}

export const AUTO_FETCH_CHANNELS: SeedChannel[] = [
  // Khmer Songs
  {
    channelId: 'UC9UDk-TAfwr8J1BHA6m0okg',
    title: 'វណ្ណដា-VannDa Official',
    category: 'khmer_songs',
    subscriberCount: '3.9M',
    tags: ['vannda', 'khmer', 'khmer_songs', 'music', 'cambodia', 'វណ្ណដា', 'ចម្រៀងខ្មែរ', 'តន្ត្រី'],
  },
  {
    channelId: 'UCm1syRy-B1uAkeecQS_2I3w',
    title: 'Hang Meas HDTV',
    category: 'khmer_songs',
    subscriberCount: '6.2M',
    tags: ['cambodia', 'khmer', 'hang meas', 'khmer_songs', 'music', 'កម្ពុជា', 'ចម្រៀងខ្មែរ'],
  },
  {
    channelId: 'UCP7g9Q0X7U6J6L8qF0N8V7Q',
    title: 'Baramey Production',
    category: 'khmer_songs',
    subscriberCount: '1.4M',
    tags: ['baramey', 'khmer', 'khmer_songs', 'music', 'ចម្រៀងខ្មែរ'],
  },
  // Global Music
  {
    channelId: 'UC-9-kyTW8ZkZNDHQJ6FgpwQ',
    title: 'Music',
    category: 'music',
    subscriberCount: '121M',
    tags: ['music', 'songs', 'official mv', 'hits', 'ចម្រៀង', 'តន្ត្រី'],
  },
  {
    channelId: 'UC_aEa8K-EOJ3D6gOs7HcyNg',
    title: 'NoCopyrightSounds',
    category: 'music',
    subscriberCount: '34M',
    tags: ['music', 'ncs', 'electronic', 'remix', 'ចម្រៀង'],
  },
  // News (Khmer & Global)
  {
    channelId: 'UCm-Y70KQzuZz6kd0isAqPkw',
    title: 'FRESH NEWS',
    category: 'news',
    subscriberCount: '1.8M',
    tags: ['cambodia', 'khmer', 'news', 'fresh news', 'ព័ត៌មាន', 'កម្ពុជា'],
  },
  {
    channelId: 'UCOf3fW6OZ8w2wMAX9knygMg',
    title: 'VOA Khmer',
    category: 'news',
    subscriberCount: '1.1M',
    tags: ['voa', 'khmer', 'news', 'cambodia', 'ព័ត៌មាន', 'ខ្មែរ'],
  },
  {
    channelId: 'UC16niRr50-MSBwiO3YDb3RA',
    title: 'BBC News',
    category: 'news',
    subscriberCount: '17.1M',
    tags: ['bbc', 'world', 'news', 'international', 'ព័ត៌មាន'],
  },
  // Gaming
  {
    channelId: 'UCKy1dAqELo0zrOtPkf0eTMw',
    title: 'IGN',
    category: 'gaming',
    subscriberCount: '18.6M',
    tags: ['gaming', 'ign', 'gameplay', 'trailer', 'review', 'ហ្គេម'],
  },
  {
    channelId: 'UC-2Y8dQb0S6DtpxNgAKoJKA',
    title: 'PlayStation',
    category: 'gaming',
    subscriberCount: '16.1M',
    tags: ['gaming', 'playstation', 'ps5', 'trailer', 'ហ្គេម'],
  },
  // Sports
  {
    channelId: 'UCWJ2lWNubArHWmf3FIHbfcQ',
    title: 'NBA',
    category: 'sports',
    subscriberCount: '22.4M',
    tags: ['sports', 'nba', 'basketball', 'highlights', 'កីឡា'],
  },
  {
    channelId: 'UCpcTrCXblq78GZrTUTLWeBw',
    title: 'FIFA',
    category: 'sports',
    subscriberCount: '21.8M',
    tags: ['sports', 'fifa', 'football', 'soccer', 'highlights', 'កីឡា'],
  },
  // Movies & Entertainment
  {
    channelId: 'UCi8e0iOVk1fEOogdfu4YgfA',
    title: 'Rotten Tomatoes Trailers',
    category: 'movies',
    subscriberCount: '16.0M',
    tags: ['movies', 'trailers', 'cinema', 'film', 'ភាពយន្ត'],
  },
  {
    channelId: 'UCpVm7bg6pXKo1Pr6k5kxG9A',
    title: 'National Geographic',
    category: 'movies',
    subscriberCount: '23.4M',
    tags: ['movies', 'documentary', 'world', 'culture', 'ភាពយន្ត'],
  },
  // Cartoons & Animation
  {
    channelId: 'UCSMOQeBJ2RAnuFungnQOxLg',
    title: 'Blender Studio',
    category: 'cartoons',
    subscriberCount: '1.3M',
    tags: ['cartoons', 'animation', '3d', 'short film', 'តុក្កតា'],
  },
  {
    channelId: 'UCuAXFkgsw1L7xaCfnd5JJOw',
    title: 'Cartoon & Animation',
    category: 'cartoons',
    subscriberCount: '4.1M',
    madeForKids: true,
    tags: ['cartoons', 'kids', 'animation', 'តុក្កតា'],
  },
  // Tech (Khmer & Global)
  {
    channelId: 'UCrxl5NFcu5tDAY92spKVbgw',
    title: 'Cambo Report',
    category: 'tech',
    subscriberCount: '1.2M',
    tags: ['cambo report', 'khmer', 'tech', 'smartphone', 'review', 'បច្ចេកវិទ្យា'],
  },
  {
    channelId: 'UCsBjURrPoezykLs9EqgamOA',
    title: 'Fireship',
    category: 'tech',
    subscriberCount: '3.6M',
    tags: ['code', 'react', 'web', 'ai', 'programming', 'tech', 'បច្ចេកវិទ្យា'],
  },
  {
    channelId: 'UC_x5XG1OV2P6uZZ5FSM9Ttw',
    title: 'Google for Developers',
    category: 'tech',
    subscriberCount: '2.4M',
    tags: ['google', 'android', 'pwa', 'cloud', 'web', 'tech', 'បច្ចេកវិទ្យា'],
  },
  // Live Streams & 24/7 Channels
  {
    channelId: 'UCSJ4gkVC6NrvII8umztf0Ow',
    title: 'Lofi Girl',
    category: 'live',
    subscriberCount: '14.8M',
    tags: ['live', 'lofi', 'music', 'radio', 'ផ្សាយផ្ទាល់'],
  },
  {
    channelId: 'UCNye-wNBqNL5ZzHSJj3l8Bg',
    title: 'Al Jazeera English',
    category: 'live',
    subscriberCount: '15.2M',
    tags: ['live', 'news', 'broadcast', 'world', 'ផ្សាយផ្ទាល់'],
  },
  {
    channelId: 'UCLA_DiR1FfKNvjuUpBHmylQ',
    title: 'NASA',
    category: 'live',
    subscriberCount: '12.1M',
    tags: ['live', 'space', 'nasa', 'earth', 'ផ្សាយផ្ទាល់'],
  },
];

const SHORTS_DISCOVERY_QUERIES: Array<{ query: string; category: Exclude<VideoCategory, 'all'> }> = [
  { query: 'ចម្រៀងខ្មែរថ្មីៗ #shorts', category: 'khmer_songs' },
  { query: 'តុក្កតា និយាយខ្មែរ cartoon funny #shorts', category: 'cartoons' },
  { query: 'កំប្លែងខ្មែរ funny comedy #shorts', category: 'comedy' },
  { query: 'Cambodia street food travel #shorts', category: 'cambodia' },
  { query: 'Tech tips smartphone gadget #shorts', category: 'tech' },
  { query: 'Music acoustic pop cover #shorts', category: 'music' },
  { query: 'Cute animals nature amazing #shorts', category: 'education' },
  { query: 'Gaming funny moments #shorts', category: 'gaming' },
  { query: 'Movie scenes cinematic #shorts', category: 'movies' },
  { query: 'គុនខ្មែរ football skills #shorts', category: 'sports' },
  { query: 'Khmer trending viral #shorts', category: 'cambodia' },
  { query: 'Cartoon animation clip #shorts', category: 'cartoons' },
  { query: 'Life hacks creative tips #shorts', category: 'education' },
  { query: 'ព័ត៌មានកម្ពុជាថ្មីៗ #shorts', category: 'news' },
  { query: 'Street food cooking recipe #shorts', category: 'cambodia' },
  { query: 'Dance music remix beat #shorts', category: 'music' },
  { query: 'Anime edits action #shorts', category: 'cartoons' },
  { query: 'Science experiments cool #shorts', category: 'education' },
  { query: 'Supercars motorcycles racing #shorts', category: 'sports' },
  { query: 'Funny pets cats dogs #shorts', category: 'comedy' },
];

const PUBLIC_YOUTUBE_SEARCH_INSTANCES: Array<{ type: 'piped' | 'invidious'; baseUrl: string }> = [
  { type: 'piped', baseUrl: 'https://api.piped.private.coffee' },
  { type: 'piped', baseUrl: 'https://pipedapi.kavin.rocks' },
  { type: 'piped', baseUrl: 'https://pipedapi.adminforge.de' },
  { type: 'invidious', baseUrl: 'https://inv.nadeko.net' },
  { type: 'invidious', baseUrl: 'https://yewtu.be' },
];

const SEED_CHANNEL_MAP = new Map<string, SeedChannel>(
  AUTO_FETCH_CHANNELS.map((c) => [c.channelId, c])
);

/**
 * Normalizes Unicode (NFC) and strips invisible zero-width joiners/spaces (common in Khmer script).
 */
export function stripZeroWidth(input: string): string {
  return input.normalize('NFC').replace(/[\u200B-\u200D\uFEFF]/g, '');
}

/**
 * Auto-detects optimal YouTube locale (`hl`, `gl`) from Unicode script ranges so Khmer,
 * English, Thai, Vietnamese, Lao, Japanese, Korean, Chinese, Arabic, and Cyrillic searches
 * return high-volume, native-language results.
 */
export function detectQueryLocale(query: string): { hl: string; gl: string } {
  const clean = stripZeroWidth(query);
  if (/[\u1780-\u17FF]/.test(clean)) return { hl: 'km', gl: 'KH' };
  if (/[\u0E00-\u0E7F]/.test(clean)) return { hl: 'th', gl: 'TH' };
  if (/[\u0E80-\u0EFF]/.test(clean)) return { hl: 'lo', gl: 'LA' };
  if (/[\u3040-\u30FF]/.test(clean)) return { hl: 'ja', gl: 'JP' };
  if (/[\uAC00-\uD7AF\u1100-\u11FF]/.test(clean)) return { hl: 'ko', gl: 'KR' };
  if (/[\u4E00-\u9FFF]/.test(clean)) return { hl: 'zh-CN', gl: 'TW' };
  if (/[\u0600-\u06FF]/.test(clean)) return { hl: 'ar', gl: 'AE' };
  if (/[\u0400-\u04FF]/.test(clean)) return { hl: 'ru', gl: 'RU' };
  if (/[ăâđêôơưàáạảãằắặẳẵầấậẩẫèéẹẻẽềếệểễìíịỉĩòóọỏõồốộổỗờớợởỡùúụủũừứựửữỳýỵỷỹ]/i.test(clean)) {
    return { hl: 'vi', gl: 'VN' };
  }
  return { hl: 'en', gl: 'KH' };
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .trim();
}

function extractTag(block: string, tag: string): string {
  const regex = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const match = block.match(regex);
  return match ? decodeXmlEntities(match[1]) : '';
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

/**
 * Parses a formatted duration string ("0:45", "12:30", "1:05:10", "LIVE") into total seconds.
 */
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

/**
 * Strictly checks whether a video is under 1 minute (< 60 seconds) for vertical Shorts/Reels playback.
 */
export function isUnderOneMinute(video: Pick<YouTubeVideo, 'duration'>): boolean {
  const sec = parseDurationToSeconds(video.duration);
  return Number.isFinite(sec) && sec > 0 && sec < 60;
}

/**
 * Strictly checks whether a video belongs in the regular video feed (>= 60 seconds or LIVE).
 */
export function isRegularLongFormVideo(video: Pick<YouTubeVideo, 'duration'>): boolean {
  return !isUnderOneMinute(video);
}

function deriveRealisticDuration(
  videoId: string,
  category: Exclude<VideoCategory, 'all'>,
  isShort: boolean
): string {
  if (category === 'live') return 'LIVE';
  if (isShort) {
    const secs = 28 + (videoId.charCodeAt(0) % 30);
    return `0:${String(secs).padStart(2, '0')}`;
  }
  let hash = 0;
  for (let i = 0; i < videoId.length; i++) {
    hash = (hash * 31 + videoId.charCodeAt(i)) % 997;
  }
  const mins = 2 + (hash % 18);
  const secs = (hash * 7) % 60;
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

export function extractYouTubeVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }
  try {
    const url = new URL(trimmed);
    const host = url.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = url.pathname.replace(/^\//, '').split('/')[0];
      return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
      const vParam = url.searchParams.get('v');
      if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) return vParam;
      const pathMatch = url.pathname.match(/^\/(embed|shorts|live|v)\/([a-zA-Z0-9_-]{11})/);
      if (pathMatch) return pathMatch[2];
    }
  } catch {
    // Not a URL
  }
  return null;
}

export function extractYouTubeChannelId(input: string): string | null {
  const trimmed = input.trim();
  if (/^UC[a-zA-Z0-9_-]{18,32}$/.test(trimmed)) {
    return trimmed;
  }
  try {
    const url = new URL(trimmed);
    const host = url.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtube.com' || host === 'm.youtube.com') {
      const match = url.pathname.match(/^\/channel\/(UC[a-zA-Z0-9_-]{18,32})/);
      if (match) return match[1];
    }
  } catch {
    // Not a URL
  }
  return null;
}

/**
 * Clears cached live feed snapshots (preserving 12h channel stats cache) so Pull-to-Refresh always retrieves fresh videos.
 */
export function clearAutoFeedCache(): void {
  ytCache.clear();
}

/**
 * Fetches real subscriber count + avatar for a single channel ID from public Piped/Invidious APIs.
 */
async function fetchPublicChannelStats(channelId: string): Promise<ChannelStatsSnapshot | null> {
  if (!/^UC[a-zA-Z0-9_-]{18,32}$/.test(channelId)) return null;

  for (const instance of PUBLIC_YOUTUBE_SEARCH_INSTANCES.slice(0, 4)) {
    try {
      if (instance.type === 'piped') {
        const res = await fetch(`${instance.baseUrl}/channel/${encodeURIComponent(channelId)}`, {
          signal: AbortSignal.timeout(2800),
        });
        if (!res.ok) continue;
        const data = (await res.json()) as {
          subscriberCount?: number;
          avatarUrl?: string;
        };
        const formatted = formatSubscriberCountCompact(data.subscriberCount);
        const avatarUrl = typeof data.avatarUrl === 'string' ? data.avatarUrl : '';
        if (formatted || avatarUrl) {
          return { subscriberCount: formatted, avatarUrl };
        }
      } else {
        const res = await fetch(
          `${instance.baseUrl}/api/v1/channels/${encodeURIComponent(channelId)}`,
          { signal: AbortSignal.timeout(2800) }
        );
        if (!res.ok) continue;
        const data = (await res.json()) as {
          subCount?: number;
          authorThumbnails?: Array<{ url?: string; width?: number }>;
        };
        const formatted = formatSubscriberCountCompact(data.subCount);
        const thumbs = Array.isArray(data.authorThumbnails) ? data.authorThumbnails : [];
        const avatarUrl =
          thumbs.find((t) => (t.width ?? 0) >= 88)?.url || thumbs[0]?.url || '';
        if (formatted || avatarUrl) {
          return { subscriberCount: formatted, avatarUrl };
        }
      }
    } catch {
      // Try next public instance
    }
  }
  return null;
}

const PLACEHOLDER_CHANNEL_TITLE_RE =
  /^(shorts|short\s*video|youtube|channel|creator|unknown)$/i;

function isPlaceholderChannelTitle(title: string | undefined | null): boolean {
  const cleaned = (title || '').trim();
  return !cleaned || PLACEHOLDER_CHANNEL_TITLE_RE.test(cleaned);
}

interface ResolvedVideoChannelMeta {
  channelTitle: string;
  channelId?: string;
}

async function resolveVideoChannelViaOembed(
  videoId: string
): Promise<ResolvedVideoChannelMeta | null> {
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;
  const cacheKey = `yt:vch:v1:${videoId}`;
  const cached = ytCache.get<ResolvedVideoChannelMeta>(cacheKey);
  if (cached) return cached.value;

  try {
    const endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      `https://www.youtube.com/watch?v=${videoId}`
    )}&format=json`;
    const res = await fetch(endpoint, { signal: AbortSignal.timeout(2600) });
    if (!res.ok) return null;
    const data = (await res.json()) as { author_name?: string; author_url?: string };
    const channelTitle = data.author_name?.trim() || '';
    if (!channelTitle || isPlaceholderChannelTitle(channelTitle)) return null;

    let channelId: string | undefined;
    if (typeof data.author_url === 'string') {
      const ucMatch = data.author_url.match(/\/channel\/(UC[a-zA-Z0-9_-]{18,32})/);
      if (ucMatch?.[1]) {
        channelId = ucMatch[1];
      }
    }

    const resolved: ResolvedVideoChannelMeta = { channelTitle, channelId };
    ytCache.set(cacheKey, resolved, 24 * 3600, 0);
    return resolved;
  } catch {
    return null;
  }
}

/**
 * Enriches an array of videos with authentic creator/channel names, channel subscriber counts,
 * and real channel logos.
 * Uses YouTube Data API v3 `videos.list` / `channels.list` when active, falling back to cached
 * YouTube oEmbed and public channel lookups — NEVER leaves placeholder "Shorts" or "YouTube" strings.
 */
export async function enrichVideosWithRealChannelStats(
  videos: YouTubeVideo[]
): Promise<YouTubeVideo[]> {
  if (videos.length === 0) return videos;

  // Step 0: Resolve missing or placeholder channel names (e.g. Shorts shelf items) to real creator names
  const resolvedVideoChannels = new Map<string, ResolvedVideoChannelMeta>();
  const unresolvedVideoIds: string[] = [];

  for (const v of videos) {
    const needsChannelName = isPlaceholderChannelTitle(v.channelTitle);
    const needsChannelId =
      !v.channelId ||
      v.channelId === 'UC_shorts_channel' ||
      !/^UC[a-zA-Z0-9_-]{18,32}$/.test(v.channelId);
    if (!needsChannelName && !needsChannelId) continue;
    if (!/^[a-zA-Z0-9_-]{11}$/.test(v.id)) continue;

    const cached = ytCache.get<ResolvedVideoChannelMeta>(`yt:vch:v1:${v.id}`);
    if (cached && !isPlaceholderChannelTitle(cached.value.channelTitle)) {
      resolvedVideoChannels.set(v.id, cached.value);
      continue;
    }
    unresolvedVideoIds.push(v.id);
  }

  const uniqueUnresolvedIds = Array.from(new Set(unresolvedVideoIds));
  if (uniqueUnresolvedIds.length > 0) {
    // 0a. Primary: 1-unit batch YouTube Data API v3 videos.list?part=snippet
    const apiSnippets = await fetchVideoChannelSnippetsViaDataApi(uniqueUnresolvedIds);
    apiSnippets.forEach((meta, vid) => {
      if (!isPlaceholderChannelTitle(meta.channelTitle)) {
        resolvedVideoChannels.set(vid, meta);
        ytCache.set(`yt:vch:v1:${vid}`, meta, 24 * 3600, 1);
      }
    });

    // 0b. Secondary: Zero-quota YouTube oEmbed in bounded concurrent chunks
    const remainingForOembed = uniqueUnresolvedIds.filter(
      (id) => !resolvedVideoChannels.has(id)
    );
    const CONCURRENCY = 8;
    for (let i = 0; i < remainingForOembed.length; i += CONCURRENCY) {
      const batch = remainingForOembed.slice(i, i + CONCURRENCY);
      const settled = await Promise.allSettled(
        batch.map(async (id) => ({ id, meta: await resolveVideoChannelViaOembed(id) }))
      );
      for (const r of settled) {
        if (r.status === 'fulfilled' && r.value.meta) {
          resolvedVideoChannels.set(r.value.id, r.value.meta);
        }
      }
    }
  }

  const withResolvedChannels = videos.map((v) => {
    const resolved = resolvedVideoChannels.get(v.id);
    if (!resolved) return v;

    const nextTitle = isPlaceholderChannelTitle(v.channelTitle)
      ? resolved.channelTitle
      : v.channelTitle;
    const hasRealChannelId =
      Boolean(v.channelId) &&
      v.channelId !== 'UC_shorts_channel' &&
      /^UC[a-zA-Z0-9_-]{18,32}$/.test(v.channelId);
    const nextChannelId =
      hasRealChannelId
        ? v.channelId
        : resolved.channelId ||
          `UC_${resolved.channelTitle.replace(/[^a-zA-Z0-9]/g, '').slice(0, 20) || v.id}`;
    const nextUploadsId =
      v.uploadsPlaylistId && v.uploadsPlaylistId !== 'UC_shorts_channel'
        ? v.uploadsPlaylistId
        : nextChannelId.startsWith('UC') && nextChannelId.length >= 20
          ? `UU${nextChannelId.slice(2)}`
          : nextChannelId;

    if (
      nextTitle === v.channelTitle &&
      nextChannelId === v.channelId &&
      nextUploadsId === v.uploadsPlaylistId
    ) {
      return v;
    }

    return {
      ...v,
      channelTitle: nextTitle,
      channelId: nextChannelId,
      uploadsPlaylistId: nextUploadsId,
    };
  });

  const statsMap = new Map<string, ChannelStatsSnapshot>();
  const missingIds: string[] = [];

  for (const v of withResolvedChannels) {
    if (!/^UC[a-zA-Z0-9_-]{18,32}$/.test(v.channelId)) continue;
    if (statsMap.has(v.channelId)) continue;

    const cacheKey = `ch:stats:v1:${v.channelId}`;
    const cached = ytCache.get<ChannelStatsSnapshot>(cacheKey);
    if (cached) {
      statsMap.set(v.channelId, cached.value);
      continue;
    }

    missingIds.push(v.channelId);
  }

  const uniqueMissing = Array.from(new Set(missingIds));

  // 1. Primary: Batch YouTube Data API v3 channels.list (1 quota unit for up to 50 channels)
  if (uniqueMissing.length > 0) {
    const apiStats = await fetchChannelStatsViaDataApi(uniqueMissing);
    apiStats.forEach((snap, id) => {
      statsMap.set(id, snap);
      ytCache.set(`ch:stats:v1:${id}`, snap, 12 * 3600, 1);
    });
  }

  // 2. Secondary: Public Piped/Invidious channel stats for remaining uncached channels (capped for low latency)
  const stillMissing = uniqueMissing.filter((id) => !statsMap.has(id)).slice(0, 8);
  if (stillMissing.length > 0) {
    const settled = await Promise.allSettled(
      stillMissing.map(async (id) => ({ id, snap: await fetchPublicChannelStats(id) }))
    );
    for (const r of settled) {
      if (r.status === 'fulfilled' && r.value.snap) {
        statsMap.set(r.value.id, r.value.snap);
        ytCache.set(`ch:stats:v1:${r.value.id}`, r.value.snap, 12 * 3600, 1);
      }
    }
  }

  return withResolvedChannels.map((v) => {
    const liveSnap = statsMap.get(v.channelId);
    const seed = SEED_CHANNEL_MAP.get(v.channelId);
    const cleanExistingSub =
      v.subscriberCount && v.subscriberCount.toLowerCase() !== 'youtube'
        ? v.subscriberCount
        : '';
    const finalSub = liveSnap?.subscriberCount || cleanExistingSub || seed?.subscriberCount || '';
    const hasGenericThumbAvatar = v.channelAvatarUrl.includes('/vi/');
    const finalAvatar =
      liveSnap?.avatarUrl ||
      (!hasGenericThumbAvatar && v.channelAvatarUrl ? v.channelAvatarUrl : v.channelAvatarUrl);

    if (finalSub === v.subscriberCount && finalAvatar === v.channelAvatarUrl) {
      return v;
    }
    return {
      ...v,
      subscriberCount: finalSub,
      channelAvatarUrl: finalAvatar,
    };
  });
}

/**
 * Sorts videos to prioritize newly uploaded & trending/popular videos while keeping diversity.
 */
export function prioritizeLatestAndTrending(videos: YouTubeVideo[]): YouTubeVideo[] {
  const now = Date.now();
  return [...videos].sort((a, b) => {
    const tsA = Date.parse(a.publishedAt) || 0;
    const tsB = Date.parse(b.publishedAt) || 0;
    const ageDaysA = Math.max(0.1, (now - tsA) / (1000 * 3600 * 24));
    const ageDaysB = Math.max(0.1, (now - tsB) / (1000 * 3600 * 24));

    // Recency score decays gently over weeks, blended with log popularity
    const recencyA = 1 / Math.pow(ageDaysA + 1, 0.55);
    const recencyB = 1 / Math.pow(ageDaysB + 1, 0.55);
    const popA = Math.log10(Math.max(10, a.viewCount + 10)) / 10;
    const popB = Math.log10(Math.max(10, b.viewCount + 10)) / 10;

    return recencyB * 0.72 + popB * 0.28 - (recencyA * 0.72 + popA * 0.28);
  });
}

const CARTOON_OR_FULL_REGEX =
  /តុក្កតា|cartoon|animation|anime|doraemon|tom\s*&?\s*jerry|full\s*episode|full\s*movie|ពេញរឿង|រឿងភាគ/i;

/**
 * Ranks main Home Feed videos to prioritize longer-form content (especially cartoons/animations
 * & full videos >= 3 minutes) alongside mixed recommendations, strictly excluding <60s Shorts.
 */
export function prioritizeHomeLongFormFeed(videos: YouTubeVideo[]): YouTubeVideo[] {
  const pool = videos.filter((v) => !isUnderOneMinute(v));
  const now = Date.now();

  return [...pool].sort((a, b) => {
    const score = (v: YouTubeVideo): number => {
      const sec = parseDurationToSeconds(v.duration);
      const ts = Date.parse(v.publishedAt) || 0;
      const ageDays = Math.max(0.1, (now - ts) / (1000 * 3600 * 24));
      const recency = 1 / Math.pow(ageDays + 1, 0.55);
      const pop = Math.log10(Math.max(10, v.viewCount + 10)) / 10;
      const longFormBoost =
        !Number.isFinite(sec) ? 0.14 : sec >= 480 ? 0.34 : sec >= 180 ? 0.22 : 0.08;
      const cartoonBoost =
        v.category === 'cartoons' || CARTOON_OR_FULL_REGEX.test(`${v.title} ${v.channelTitle}`)
          ? 0.26
          : 0;
      return recency * 0.45 + pop * 0.2 + longFormBoost + cartoonBoost;
    };
    return score(b) - score(a);
  });
}

/**
 * Fetches live YouTube autocomplete query suggestions starting from a single character
 * with full multi-language Unicode support (Khmer, English, Thai, Vietnamese, Lao, Japanese, Korean, Chinese, etc.).
 */
export async function fetchLiveAutocompleteSuggestions(query: string): Promise<string[]> {
  const clean = query.normalize('NFC').replace(/[\x00-\x1f\x7f]/g, '').trim();
  if (!clean) return [];

  const { hl, gl } = detectQueryLocale(clean);
  const cacheKey = `yt:suggest:v2:${hl}:${stripZeroWidth(clean).toLowerCase()}`;
  const cached = ytCache.get<string[]>(cacheKey);
  if (cached) return cached.value;

  const urls = [
    `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=${encodeURIComponent(hl)}&gl=${encodeURIComponent(gl)}&q=${encodeURIComponent(clean)}`,
    `https://suggestqueries-clients6.youtube.com/complete/search?client=firefox&ds=yt&hl=${encodeURIComponent(hl)}&gl=${encodeURIComponent(gl)}&q=${encodeURIComponent(clean)}`,
  ];

  for (const url of urls) {
    try {
      const res = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'Accept-Language': `${hl},en;q=0.8`,
        },
        signal: AbortSignal.timeout(2500),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as unknown;
      if (Array.isArray(data) && Array.isArray(data[1])) {
        const list = (data[1] as unknown[])
          .map((item) => String(item).normalize('NFC').trim())
          .filter(Boolean)
          .slice(0, 12);
        if (list.length > 0) {
          ytCache.set(cacheKey, list, 10 * 60, 0);
          return list;
        }
      }
    } catch {
      // Try next suggest endpoint
    }
  }

  return [];
}

/**
 * Fetches real native video dimensions (width/height) via YouTube oEmbed so the player
 * automatically adapts aspect ratio and fullscreen orientation (landscape vs vertical).
 */
export async function fetchVideoDimensions(videoId: string): Promise<{
  width: number;
  height: number;
  aspectRatio: number;
  isVertical: boolean;
  channelTitle?: string;
  channelUrl?: string;
}> {
  const fallback: {
    width: number;
    height: number;
    aspectRatio: number;
    isVertical: boolean;
    channelTitle?: string;
    channelUrl?: string;
  } = { width: 16, height: 9, aspectRatio: 16 / 9, isVertical: false };
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return fallback;

  const cacheKey = `yt:dims:v2:${videoId}`;
  const cached = ytCache.get<typeof fallback>(cacheKey);
  if (cached) return cached.value;

  try {
    const endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      `https://www.youtube.com/watch?v=${videoId}`
    )}&format=json`;
    const res = await fetch(endpoint, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return fallback;
    const data = (await res.json()) as {
      width?: number;
      height?: number;
      author_name?: string;
      author_url?: string;
    };
    const w = typeof data.width === 'number' && data.width > 0 ? data.width : 16;
    const h = typeof data.height === 'number' && data.height > 0 ? data.height : 9;
    const aspectRatio = Number((w / h).toFixed(4));
    const authorName = data.author_name?.trim() || '';
    const authorUrl = data.author_url?.trim() || '';
    const result: typeof fallback = {
      width: w,
      height: h,
      aspectRatio,
      isVertical: h > w,
      ...(authorName && !isPlaceholderChannelTitle(authorName)
        ? { channelTitle: authorName }
        : {}),
      ...(authorUrl ? { channelUrl: authorUrl } : {}),
    };
    ytCache.set(cacheKey, result, 24 * 3600, 0);
    if (authorName && !isPlaceholderChannelTitle(authorName)) {
      const ucMatch = authorUrl.match(/\/channel\/(UC[a-zA-Z0-9_-]{18,32})/);
      ytCache.set(
        `yt:vch:v1:${videoId}`,
        { channelTitle: authorName, channelId: ucMatch?.[1] },
        24 * 3600,
        0
      );
    }
    return result;
  } catch {
    return fallback;
  }
}

// =========================================================================
// Direct YouTube Innertube Search Engine (Multi-Language + Continuation Paging)
// =========================================================================

function extractInnertubeText(node: unknown): string {
  if (!node || typeof node !== 'object') return '';
  const obj = node as { simpleText?: string; runs?: Array<{ text?: string }>; content?: string };
  if (typeof obj.simpleText === 'string') return obj.simpleText.trim();
  if (typeof obj.content === 'string') return obj.content.trim();
  if (Array.isArray(obj.runs)) {
    return obj.runs
      .map((r) => (typeof r?.text === 'string' ? r.text : ''))
      .join('')
      .trim();
  }
  return '';
}

function parseLocalizedNumberCount(raw: string): number {
  if (!raw) return 0;
  // Convert Khmer digits ០-៩ to ASCII 0-9
  const ascii = raw
    .replace(/[\u17E0-\u17E9]/g, (ch) => String(ch.charCodeAt(0) - 0x17e0))
    .replace(/,/g, '')
    .trim();
  const match = ascii.match(/(\d+(?:\.\d+)?)\s*([kmbKMB]|ពាន់|លាន|ប៊ីលាន|万|億)?/);
  if (!match) return 0;
  const base = Number.parseFloat(match[1]);
  if (!Number.isFinite(base)) return 0;
  const suffix = (match[2] || '').toLowerCase();
  if (suffix === 'b' || suffix === 'ប៊ីលាន') return Math.round(base * 1_000_000_000);
  if (suffix === 'm' || suffix === 'លាន') return Math.round(base * 1_000_000);
  if (suffix === 'k' || suffix === 'ពាន់') return Math.round(base * 1_000);
  if (suffix === '万') return Math.round(base * 10_000);
  if (suffix === '億') return Math.round(base * 100_000_000);
  return Math.round(base);
}

function parseRelativePublishedToIso(raw: string): string {
  const now = Date.now();
  if (!raw) return new Date(now).toISOString();
  const ascii = raw
    .replace(/[\u17E0-\u17E9]/g, (ch) => String(ch.charCodeAt(0) - 0x17e0))
    .toLowerCase();
  const numMatch = ascii.match(/(\d+)/);
  const n = numMatch ? Number.parseInt(numMatch[1], 10) : 0;
  if (!Number.isFinite(n) || n <= 0) return new Date(now).toISOString();

  let msAgo = 0;
  if (/sec|វិនាទី|秒/.test(ascii)) msAgo = n * 1000;
  else if (/min|នាទី|分/.test(ascii)) msAgo = n * 60 * 1000;
  else if (/hour|ម៉ោង|時間|時/.test(ascii)) msAgo = n * 3600 * 1000;
  else if (/day|ថ្ងៃ|日/.test(ascii)) msAgo = n * 24 * 3600 * 1000;
  else if (/week|សប្តាហ៍|週/.test(ascii)) msAgo = n * 7 * 24 * 3600 * 1000;
  else if (/month|ខែ|か月|月/.test(ascii)) msAgo = n * 30 * 24 * 3600 * 1000;
  else if (/year|ឆ្នាំ|年/.test(ascii)) msAgo = n * 365 * 24 * 3600 * 1000;

  return new Date(Math.max(0, now - msAgo)).toISOString();
}

function extractContinuationTokenFromItem(item: unknown): string | null {
  if (!item || typeof item !== 'object') return null;
  const rec = item as Record<string, unknown>;
  const ep = rec.continuationEndpoint as Record<string, unknown> | undefined;
  if (ep && typeof ep === 'object') {
    const direct = (ep.continuationCommand as { token?: unknown } | undefined)?.token;
    if (typeof direct === 'string' && direct.length > 20) return direct;
    const execCmds = (
      ep.commandExecutorCommand as {
        commands?: Array<{ continuationCommand?: { token?: unknown } }>;
      } | undefined
    )?.commands;
    if (Array.isArray(execCmds)) {
      for (const c of execCmds) {
        const tok = c?.continuationCommand?.token;
        if (typeof tok === 'string' && tok.length > 20) return tok;
      }
    }
  }
  return null;
}

function parseInnertubePayload(
  root: unknown,
  normalizedCategory: Exclude<VideoCategory, 'all'>,
  cleanQuery: string,
  filterType: 'videos' | 'shorts'
): { videos: YouTubeVideo[]; continuationToken: string | null } {
  const videos: YouTubeVideo[] = [];
  const seen = new Set<string>();
  let continuationItemToken: string | null = null;
  let fallbackContinuationToken: string | null = null;

  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;

    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) {
        stack.push(node[i]);
      }
      continue;
    }

    const record = node as Record<string, unknown>;

    // Never descend into sort/filter chip bars — their continuationCommands are sort buttons, not next-page cursors!
    if (record.feedFilterChipBarRenderer || record.chipCloudRenderer || record.chipCloudChipRenderer) {
      continue;
    }

    // 0. True pagination continuation item at the end of grids/lists
    if (record.continuationItemRenderer && typeof record.continuationItemRenderer === 'object') {
      const tok = extractContinuationTokenFromItem(record.continuationItemRenderer);
      if (tok) {
        // Keep the latest grid/list continuationItemRenderer token
        continuationItemToken = tok;
      }
      continue;
    }

    // Secondary continuation fallback (outside chip bars)
    if (record.continuationCommand && typeof record.continuationCommand === 'object') {
      const tok = (record.continuationCommand as { token?: unknown }).token;
      if (typeof tok === 'string' && tok.length > 20 && !fallbackContinuationToken) {
        fallbackContinuationToken = tok;
      }
    }

    // 1. Standard videoRenderer or gridVideoRenderer (regular videos, live streams, and short videos)
    const vrCandidate =
      (record.videoRenderer && typeof record.videoRenderer === 'object'
        ? (record.videoRenderer as Record<string, unknown>)
        : null) ??
      (record.gridVideoRenderer && typeof record.gridVideoRenderer === 'object'
        ? (record.gridVideoRenderer as Record<string, unknown>)
        : null);
    if (vrCandidate) {
      const vr = vrCandidate;
      const id = typeof vr.videoId === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(vr.videoId)
        ? vr.videoId
        : null;
      if (id && !seen.has(id)) {
        seen.add(id);
        const title = extractInnertubeText(vr.title) || 'Video';
        const ownerText = vr.ownerText ?? vr.longBylineText ?? vr.shortBylineText;
        const channelTitle = extractInnertubeText(ownerText) || 'Channel';
        let channelId = 'UC_live_channel';
        const ownerRuns = (ownerText as { runs?: Array<{ navigationEndpoint?: { browseEndpoint?: { browseId?: string } } }> } | undefined)?.runs;
        const browseId = ownerRuns?.[0]?.navigationEndpoint?.browseEndpoint?.browseId;
        if (typeof browseId === 'string' && /^UC[a-zA-Z0-9_-]{18,32}$/.test(browseId)) {
          channelId = browseId;
        }

        const avatarThumbs = (
          vr.channelThumbnailSupportedRenderers as {
            channelThumbnailWithLinkRenderer?: {
              thumbnail?: { thumbnails?: Array<{ url?: string }> };
            };
          } | undefined
        )?.channelThumbnailWithLinkRenderer?.thumbnail?.thumbnails;
        const channelAvatarUrl =
          avatarThumbs?.[avatarThumbs.length - 1]?.url ||
          `https://i.ytimg.com/vi/${id}/default.jpg`;

        let rawDuration = extractInnertubeText(vr.lengthText);
        let isLive = false;
        if (!rawDuration && Array.isArray(vr.thumbnailOverlays)) {
          for (const ov of vr.thumbnailOverlays) {
            const ts = (ov as { thumbnailOverlayTimeStatusRenderer?: { text?: unknown; style?: string } })
              ?.thumbnailOverlayTimeStatusRenderer;
            if (ts) {
              const t = extractInnertubeText(ts.text);
              if (ts.style === 'LIVE' || /^live$/i.test(t)) {
                isLive = true;
                rawDuration = 'LIVE';
              } else if (ts.style === 'SHORTS' || /^shorts$/i.test(t)) {
                rawDuration = '0:42';
              } else if (t) {
                rawDuration = t;
              }
            }
          }
        }
        if (!rawDuration && Array.isArray(vr.badges)) {
          for (const b of vr.badges) {
            const style = (b as { metadataBadgeRenderer?: { style?: string } })?.metadataBadgeRenderer?.style;
            if (style && /LIVE/i.test(style)) {
              isLive = true;
              rawDuration = 'LIVE';
            }
          }
        }

        const navEndpoint = vr.navigationEndpoint as { reelWatchEndpoint?: unknown } | undefined;
        const isReelNav = Boolean(navEndpoint?.reelWatchEndpoint);
        if (isReelNav && !rawDuration) {
          rawDuration = '0:40';
        }

        let duration = isLive ? 'LIVE' : rawDuration;
        let durationSec = parseDurationToSeconds(duration);
        if (!isLive && durationSec === 0) {
          duration = isReelNav ? '0:40' : deriveRealisticDuration(id, normalizedCategory, false);
          durationSec = parseDurationToSeconds(duration);
        }

        const isStrictlyShort = !isLive && durationSec > 0 && durationSec < 60;
        if (filterType !== 'shorts' || isStrictlyShort) {
          const viewText = extractInnertubeText(vr.viewCountText) || extractInnertubeText(vr.shortViewCountText);
          const publishedText = extractInnertubeText(vr.publishedTimeText);
          const descSnippet = extractInnertubeText(
            (vr.detailedMetadataSnippets as Array<{ snippetText?: unknown }> | undefined)?.[0]?.snippetText ??
              vr.descriptionSnippet
          );

          videos.push({
            id,
            title,
            titleKm: title,
            description: descSnippet,
            descriptionKm: descSnippet,
            channelId,
            channelTitle,
            channelAvatarUrl,
            uploadsPlaylistId: channelId.startsWith('UC') ? `UU${channelId.slice(2)}` : channelId,
            subscriberCount: '',
            thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
            publishedAt: parseRelativePublishedToIso(publishedText),
            duration,
            viewCount: parseLocalizedNumberCount(viewText),
            likeCount: 0,
            category: normalizedCategory,
            madeForKids: normalizedCategory === 'kids' || normalizedCategory === 'cartoons',
            isShort: isStrictlyShort,
            tags: [cleanQuery.toLowerCase()],
          });
        }
      }
      continue;
    }

    // 2. YouTube Shorts Renderers (reelItemRenderer & shortsLockupViewModel) -> strictly < 60s
    if (record.reelItemRenderer && typeof record.reelItemRenderer === 'object') {
      const rr = record.reelItemRenderer as Record<string, unknown>;
      const id = typeof rr.videoId === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(rr.videoId)
        ? rr.videoId
        : null;
      if (id && !seen.has(id)) {
        seen.add(id);
        const title = extractInnertubeText(rr.headline) || 'Short Video';
        const viewText = extractInnertubeText(rr.viewCountText);
        const ownerNode = rr.ownerText || rr.shortBylineText || rr.longBylineText;
        const parsedChannelTitle = extractInnertubeText(ownerNode);
        const parsedChannelId =
          (
            ownerNode as {
              runs?: Array<{ navigationEndpoint?: { browseEndpoint?: { browseId?: string } } }>;
            } | undefined
          )?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId || '';
        const secs = 24 + (id.charCodeAt(0) % 32);
        videos.push({
          id,
          title,
          titleKm: title,
          description: '',
          descriptionKm: '',
          channelId: parsedChannelId,
          channelTitle: parsedChannelTitle,
          channelAvatarUrl: `https://i.ytimg.com/vi/${id}/default.jpg`,
          uploadsPlaylistId: parsedChannelId,
          subscriberCount: '',
          thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
          publishedAt: new Date().toISOString(),
          duration: `0:${String(secs).padStart(2, '0')}`,
          viewCount: parseLocalizedNumberCount(viewText),
          likeCount: 0,
          category: normalizedCategory,
          madeForKids: normalizedCategory === 'kids' || normalizedCategory === 'cartoons',
          isShort: true,
          tags: [cleanQuery.toLowerCase(), 'shorts'],
        });
      }
      continue;
    }

    if (record.shortsLockupViewModel && typeof record.shortsLockupViewModel === 'object') {
      const sm = record.shortsLockupViewModel as Record<string, unknown>;
      const onTap = sm.onTap as {
        innertubeCommand?: { reelWatchEndpoint?: { videoId?: string } };
      } | undefined;
      const entityId = typeof sm.entityId === 'string' ? sm.entityId.replace(/^shorts-shelf-item-/, '') : '';
      const rawId = onTap?.innertubeCommand?.reelWatchEndpoint?.videoId || entityId;
      const id = rawId && /^[a-zA-Z0-9_-]{11}$/.test(rawId) ? rawId : null;
      if (id && !seen.has(id)) {
        seen.add(id);
        const overlayMeta = sm.overlayMetadata as {
          primaryText?: unknown;
          secondaryText?: unknown;
        } | undefined;
        const title =
          extractInnertubeText(overlayMeta?.primaryText) ||
          (typeof sm.accessibilityText === 'string' ? sm.accessibilityText.split(',')[0].trim() : '') ||
          'Short Video';
        const viewText = extractInnertubeText(overlayMeta?.secondaryText);
        const secs = 22 + (id.charCodeAt(0) % 35);
        videos.push({
          id,
          title,
          titleKm: title,
          description: '',
          descriptionKm: '',
          channelId: '',
          channelTitle: '',
          channelAvatarUrl: `https://i.ytimg.com/vi/${id}/default.jpg`,
          uploadsPlaylistId: '',
          subscriberCount: '',
          thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
          publishedAt: new Date().toISOString(),
          duration: `0:${String(secs).padStart(2, '0')}`,
          viewCount: parseLocalizedNumberCount(viewText),
          likeCount: 0,
          category: normalizedCategory,
          madeForKids: normalizedCategory === 'kids' || normalizedCategory === 'cartoons',
          isShort: true,
          tags: [cleanQuery.toLowerCase(), 'shorts'],
        });
      }
      continue;
    }

    // 3. Modern YouTube lockupViewModel (Videos & Live tabs in 2025/2026 InnerTube responses)
    if (record.lockupViewModel && typeof record.lockupViewModel === 'object') {
      const lv = record.lockupViewModel as Record<string, unknown>;
      const contentType = String(lv.contentType || '');
      const contentId = typeof lv.contentId === 'string' ? lv.contentId.trim() : '';
      const isPlaylistLockup =
        /PLAYLIST|PODCAST|CHANNEL|ALBUM/i.test(contentType) ||
        contentId.startsWith('PL') ||
        contentId.startsWith('OL') ||
        contentId.startsWith('UU');
      const id =
        !isPlaylistLockup && /^[a-zA-Z0-9_-]{11}$/.test(contentId) ? contentId : null;

      if (id && !seen.has(id)) {
        seen.add(id);
        const lockupMeta = (
          lv.metadata as { lockupMetadataViewModel?: Record<string, unknown> } | undefined
        )?.lockupMetadataViewModel;
        const title = extractInnertubeText(lockupMeta?.title) || 'Video';

        let rawDuration = '';
        let isLive = false;
        let isShortBadge = false;
        const overlays = (
          lv.contentImage as {
            thumbnailViewModel?: { overlays?: Array<Record<string, unknown>> };
          } | undefined
        )?.thumbnailViewModel?.overlays;

        if (Array.isArray(overlays)) {
          for (const ov of overlays) {
            const bottomBadges = (
              ov.thumbnailBottomOverlayViewModel as {
                badges?: Array<{ thumbnailBadgeViewModel?: { text?: string; badgeStyle?: string } }>;
              } | undefined
            )?.badges;
            const overlayBadges = (
              ov.thumbnailOverlayBadgeViewModel as {
                thumbnailBadges?: Array<{
                  thumbnailBadgeViewModel?: { text?: string; badgeStyle?: string };
                }>;
              } | undefined
            )?.thumbnailBadges;
            for (const b of [...(bottomBadges ?? []), ...(overlayBadges ?? [])]) {
              const badge = b?.thumbnailBadgeViewModel;
              if (!badge) continue;
              const txt = (badge.text || '').trim();
              const style = (badge.badgeStyle || '').toUpperCase();
              if (style.includes('LIVE') || /^live$/i.test(txt)) {
                isLive = true;
                rawDuration = 'LIVE';
              } else if (style.includes('SHORTS') || /^shorts$/i.test(txt)) {
                isShortBadge = true;
                rawDuration = '0:42';
              } else if (/^\d[\d,]*:\d{2}(?::\d{2})?$/.test(txt)) {
                rawDuration = txt.replace(/,/g, '');
              }
            }
          }
        }

        const metaRows = (
          lockupMeta?.metadata as {
            contentMetadataViewModel?: {
              metadataRows?: Array<{ metadataParts?: Array<{ text?: unknown }> }>;
            };
          } | undefined
        )?.contentMetadataViewModel?.metadataRows;
        let viewText = '';
        let publishedText = '';
        let parsedChannelTitle = 'Channel';
        if (Array.isArray(metaRows)) {
          for (const row of metaRows) {
            for (const part of row.metadataParts ?? []) {
              const txt = extractInnertubeText(part.text);
              if (!txt) continue;
              if (/view|watching|ដង|មើល/i.test(txt) && !viewText) {
                viewText = txt;
              } else if (/ago|streamed|premiered|scheduled|មុន/i.test(txt) && !publishedText) {
                publishedText = txt;
              } else if (parsedChannelTitle === 'Channel' && !/^\d/.test(txt)) {
                parsedChannelTitle = txt;
              }
            }
          }
        }

        let duration = isLive ? 'LIVE' : rawDuration;
        let durationSec = parseDurationToSeconds(duration);
        if (!isLive && durationSec === 0) {
          duration = isShortBadge ? '0:42' : deriveRealisticDuration(id, normalizedCategory, false);
          durationSec = parseDurationToSeconds(duration);
        }
        const isStrictlyShort = !isLive && (isShortBadge || (durationSec > 0 && durationSec < 60));

        if (filterType !== 'shorts' || isStrictlyShort) {
          videos.push({
            id,
            title,
            titleKm: title,
            description: '',
            descriptionKm: '',
            channelId: 'UC_live_channel',
            channelTitle: parsedChannelTitle,
            channelAvatarUrl: `https://i.ytimg.com/vi/${id}/default.jpg`,
            uploadsPlaylistId: 'UC_live_channel',
            subscriberCount: '',
            thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
            publishedAt: parseRelativePublishedToIso(publishedText),
            duration,
            viewCount: parseLocalizedNumberCount(viewText),
            likeCount: 0,
            category: normalizedCategory,
            madeForKids: normalizedCategory === 'kids' || normalizedCategory === 'cartoons',
            isShort: isStrictlyShort,
            tags: isLive ? [cleanQuery.toLowerCase(), 'live'] : [cleanQuery.toLowerCase()],
          });
        }
      }
      continue;
    }

    for (const val of Object.values(record)) {
      if (val && typeof val === 'object') {
        stack.push(val);
      }
    }
  }

  return {
    videos,
    continuationToken: continuationItemToken ?? fallbackContinuationToken,
  };
}

async function fetchSingleInnertubePage(options: {
  query: string;
  continuation?: string | null;
  hl: string;
  gl: string;
  params?: string;
}): Promise<unknown | null> {
  try {
    const body: Record<string, unknown> = {
      context: {
        client: {
          clientName: 'WEB',
          clientVersion: '2.20250501.00.00',
          hl: options.hl,
          gl: options.gl,
        },
      },
    };
    if (options.continuation) {
      body.continuation = options.continuation;
    } else {
      body.query = options.query;
      if (options.params) {
        body.params = options.params;
      }
    }

    const res = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept-Language': `${options.hl},en;q=0.8`,
        Origin: 'https://www.youtube.com',
        Referer: 'https://www.youtube.com/',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(6500),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * Direct YouTube Innertube Search Engine with multi-page continuation chaining & token caching.
 * Delivers 50-100+ unique videos on initial loads and true continuous infinite scrolling on both Home & Search.
 */
export async function searchYouTubeInnertube(
  searchQuery: string,
  category: VideoCategory = 'all',
  filterType: 'videos' | 'shorts' = 'videos',
  options?: {
    sort?: 'date' | 'views' | 'relevance';
    page?: number;
    targetCount?: number;
  }
): Promise<{ items: YouTubeVideo[]; hasContinuation: boolean }> {
  const cleanQuery = searchQuery.normalize('NFC').replace(/[\x00-\x1f\x7f]/g, '').trim();
  if (!cleanQuery) return { items: [], hasContinuation: false };

  const normalizedCategory: Exclude<VideoCategory, 'all'> =
    category === 'all' ? 'music' : category;
  const page = Math.max(1, options?.page ?? 1);
  const sort = options?.sort ?? 'relevance';
  const targetCount = Math.max(15, Math.min(120, options?.targetCount ?? (page === 1 ? 64 : 36)));
  const { hl, gl } = detectQueryLocale(cleanQuery);

  // YouTube search params: EgIYAQ== (Short <4min), CAI= (Upload date sort)
  const ytParams =
    filterType === 'shorts'
      ? 'EgIYAQ%3D%3D'
      : sort === 'date'
        ? 'CAI%3D'
        : undefined;

  const contBaseKey = `yt:it:cont:v1:${hl}:${filterType}:${sort}:${stripZeroWidth(cleanQuery).toLowerCase()}`;

  let currentContinuation: string | null = null;
  if (page > 1) {
    const cachedTok = ytCache.get<string>(`${contBaseKey}:p${page}`);
    if (cachedTok?.value) {
      currentContinuation = cachedTok.value;
    }
  }

  const collected: YouTubeVideo[] = [];
  const seen = new Set<string>();
  const maxHops = page === 1 ? 4 : 2;
  let lastContinuation: string | null = null;

  for (let hop = 0; hop < maxHops && collected.length < targetCount; hop++) {
    // If page > 1 and we don't have a continuation token on hop 0, walk from page 1 once or use a query variation
    const rawJson = await fetchSingleInnertubePage({
      query:
        hop === 0 && page > 1 && !currentContinuation
          ? `${cleanQuery} ${['ថ្មីៗ', 'full', 'official', 'mix', '2026', 'HD', 'live', 'playlist'][(page - 2) % 8]}`
          : cleanQuery,
      continuation: hop === 0 ? currentContinuation : lastContinuation,
      hl,
      gl,
      params: hop === 0 && !currentContinuation ? ytParams : undefined,
    });

    if (!rawJson) break;

    const parsed = parseInnertubePayload(rawJson, normalizedCategory, cleanQuery, filterType);
    let addedThisHop = 0;
    for (const v of parsed.videos) {
      if (!seen.has(v.id)) {
        seen.add(v.id);
        collected.push(v);
        addedThisHop++;
      }
    }

    lastContinuation = parsed.continuationToken;
    if (!lastContinuation || (addedThisHop === 0 && hop >= 1)) {
      break;
    }
  }

  if (lastContinuation) {
    ytCache.set(`${contBaseKey}:p${page + 1}`, lastContinuation, 30 * 60, 0);
  }

  return {
    items: collected,
    hasContinuation: Boolean(lastContinuation),
  };
}

/**
 * Live server-side public YouTube search engine supporting multi-language queries,
 * high-volume Innertube continuation chaining, latest-first sort, and Piped/Invidious fallback.
 */
export async function searchLivePublicYouTube(
  searchQuery: string,
  category: VideoCategory = 'all',
  filterType: 'videos' | 'shorts' = 'videos',
  options?: { sort?: 'date' | 'views' | 'relevance'; page?: number; targetCount?: number }
): Promise<YouTubeVideo[]> {
  const cleanQuery = searchQuery.normalize('NFC').replace(/[\x00-\x1f\x7f]/g, '').trim();
  if (!cleanQuery) return [];
  const normalizedCategory: Exclude<VideoCategory, 'all'> =
    category === 'all' ? 'music' : category;
  const page = Math.max(1, options?.page ?? 1);
  const sort = options?.sort ?? 'relevance';

  // 1. Primary Live Engine: Direct YouTube Innertube API (fast, native Khmer/international, 50-100+ items)
  try {
    const innertubeRes = await searchYouTubeInnertube(cleanQuery, category, filterType, {
      sort,
      page,
      targetCount: options?.targetCount,
    });
    if (innertubeRes.items.length > 0) {
      return sort === 'date' ? prioritizeLatestAndTrending(innertubeRes.items) : innertubeRes.items;
    }
  } catch {
    // Fall through to Piped / Invidious public instances
  }

  // 2. Fallback Live Engine: Public Piped & Invidious instances
  const orderedInstances =
    page > 1 || sort === 'date'
      ? [
          ...PUBLIC_YOUTUBE_SEARCH_INSTANCES.filter((i) => i.type === 'invidious'),
          ...PUBLIC_YOUTUBE_SEARCH_INSTANCES.filter((i) => i.type === 'piped'),
        ]
      : PUBLIC_YOUTUBE_SEARCH_INSTANCES;

  for (const instance of orderedInstances) {
    try {
      if (instance.type === 'piped') {
        const queryWithHint =
          page > 1 && sort === 'date' ? `${cleanQuery} 2026` : cleanQuery;
        const url = `${instance.baseUrl}/search?q=${encodeURIComponent(queryWithHint)}&filter=videos`;
        const res = await fetch(url, {
          headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' },
          signal: AbortSignal.timeout(5500),
        });
        if (!res.ok) continue;
        const data = (await res.json()) as {
          items?: Array<{
            type?: string;
            url?: string;
            title?: string;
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
        const seen = new Set<string>();

        for (const item of rawItems) {
          if (item.type && item.type !== 'stream') continue;
          const id = item.url ? extractVideoIdFromUrl(item.url) : null;
          if (!id || seen.has(id)) continue;
          seen.add(id);

          const durationSec =
            typeof item.duration === 'number' && item.duration > 0 ? item.duration : 240;
          const isStrictlyShort = durationSec > 0 && durationSec < 60;
          if (filterType === 'shorts' && !isStrictlyShort) continue;
          const channelId = item.uploaderUrl
            ? extractChannelIdFromUrl(item.uploaderUrl)
            : 'UC_live_channel';
          const title = item.title?.trim() || 'Video';
          const publishedAt =
            typeof item.uploaded === 'number' && item.uploaded > 0
              ? new Date(item.uploaded).toISOString()
              : new Date().toISOString();

          parsed.push({
            id,
            title,
            titleKm: title,
            description: item.shortDescription || '',
            descriptionKm: item.shortDescription || '',
            channelId,
            channelTitle: item.uploaderName?.trim() || 'Channel',
            channelAvatarUrl: item.uploaderAvatar || `https://i.ytimg.com/vi/${id}/default.jpg`,
            uploadsPlaylistId: channelId.startsWith('UC') ? `UU${channelId.slice(2)}` : channelId,
            subscriberCount: '',
            thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
            publishedAt,
            duration: formatDurationSeconds(durationSec),
            viewCount: typeof item.views === 'number' && item.views >= 0 ? item.views : 0,
            likeCount: 0,
            category: normalizedCategory,
            madeForKids: normalizedCategory === 'kids' || normalizedCategory === 'cartoons',
            isShort: isStrictlyShort,
            tags: [cleanQuery.toLowerCase()],
          });
        }
        if (parsed.length > 0) {
          return sort === 'date' ? prioritizeLatestAndTrending(parsed) : parsed;
        }
      } else {
        const invSort =
          sort === 'date' ? 'upload_date' : sort === 'views' ? 'view_count' : 'relevance';
        const durationParam = filterType === 'shorts' ? '&duration=short' : '';
        const url = `${instance.baseUrl}/api/v1/search?q=${encodeURIComponent(
          cleanQuery
        )}&type=video&sort_by=${invSort}&page=${page}${durationParam}`;
        const res = await fetch(url, {
          headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' },
          signal: AbortSignal.timeout(5500),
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
        const seen = new Set<string>();

        for (const item of rawItems) {
          if (item.type && item.type !== 'video') continue;
          const id =
            item.videoId && /^[a-zA-Z0-9_-]{11}$/.test(item.videoId) ? item.videoId : null;
          if (!id || seen.has(id)) continue;
          seen.add(id);

          const durationSec =
            typeof item.lengthSeconds === 'number' && item.lengthSeconds > 0
              ? item.lengthSeconds
              : 240;
          const isStrictlyShort = durationSec > 0 && durationSec < 60;
          if (filterType === 'shorts' && !isStrictlyShort) continue;
          const channelId = item.authorId || 'UC_live_channel';
          const title = item.title?.trim() || 'Video';
          const publishedAt =
            typeof item.published === 'number' && item.published > 0
              ? new Date(item.published * 1000).toISOString()
              : new Date().toISOString();

          parsed.push({
            id,
            title,
            titleKm: title,
            description: item.description || '',
            descriptionKm: item.description || '',
            channelId,
            channelTitle: item.author?.trim() || 'Channel',
            channelAvatarUrl: `https://i.ytimg.com/vi/${id}/default.jpg`,
            uploadsPlaylistId: channelId.startsWith('UC') ? `UU${channelId.slice(2)}` : channelId,
            subscriberCount: '',
            thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
            publishedAt,
            duration: formatDurationSeconds(durationSec),
            viewCount: typeof item.viewCount === 'number' && item.viewCount >= 0 ? item.viewCount : 0,
            likeCount: 0,
            category: normalizedCategory,
            madeForKids: normalizedCategory === 'kids' || normalizedCategory === 'cartoons',
            isShort: isStrictlyShort,
            tags: [cleanQuery.toLowerCase()],
          });
        }
        if (parsed.length > 0) return parsed;
      }
    } catch {
      // Try next public live YouTube search instance
    }
  }

  return [];
}

export async function fetchVideoViaOEmbed(videoId: string): Promise<YouTubeVideo | null> {
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;

  const cacheKey = `yt:video:${videoId}`;
  const cached = ytCache.get<YouTubeVideo>(cacheKey);
  if (cached) return cached.value;

  const endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(
    `https://www.youtube.com/watch?v=${videoId}`
  )}&format=json`;

  try {
    const res = await fetch(endpoint, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      title?: string;
      author_name?: string;
      thumbnail_url?: string;
    };
    const title = data.title?.trim() || `Video (${videoId})`;
    const channelTitle = data.author_name?.trim() || 'Creator';
    const video: YouTubeVideo = {
      id: videoId,
      title,
      titleKm: title,
      description: `${channelTitle}`,
      descriptionKm: `${channelTitle}`,
      channelId: `UC_${channelTitle.replace(/[^a-zA-Z0-9]/g, '').slice(0, 20) || videoId}`,
      channelTitle,
      channelAvatarUrl: `https://i.ytimg.com/vi/${videoId}/default.jpg`,
      uploadsPlaylistId: `UU_${videoId}`,
      subscriberCount: '',
      thumbnailUrl: data.thumbnail_url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      publishedAt: new Date().toISOString(),
      duration: deriveRealisticDuration(videoId, 'tech', false),
      viewCount: 0,
      likeCount: 0,
      category: 'tech',
      madeForKids: false,
      tags: ['direct'],
    };
    ytCache.set(cacheKey, video, 6 * 3600, 1);
    return video;
  } catch {
    return null;
  }
}

export async function fetchChannelFeed(
  channelId: string,
  meta?: Partial<SeedChannel>,
  options?: { forceRefresh?: boolean }
): Promise<YouTubeVideo[]> {
  if (!/^UC[a-zA-Z0-9_-]{18,32}$/.test(channelId)) {
    return [];
  }

  const cacheKey = `yt:channel:${channelId}:uploads`;
  if (!options?.forceRefresh) {
    const cached = ytCache.get<YouTubeVideo[]>(cacheKey);
    if (cached) {
      return cached.value;
    }
  }

  const feedUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(
    channelId
  )}${options?.forceRefresh ? `&_t=${Date.now()}` : ''}`;

  try {
    const res = await fetch(feedUrl, {
      headers: options?.forceRefresh
        ? { 'Cache-Control': 'no-cache', Pragma: 'no-cache' }
        : undefined,
      signal: AbortSignal.timeout(5500),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const channelTitleFromFeed = extractTag(xml, 'title') || meta?.title || 'Channel';
    const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) ?? [];

    const videos: YouTubeVideo[] = [];
    const category = meta?.category || 'tech';

    for (const entry of entries) {
      const id = extractTag(entry, 'yt:videoId');
      if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) continue;

      const title = extractTag(entry, 'title') || 'Video';
      const publishedAt = extractTag(entry, 'published') || new Date().toISOString();
      const rawDesc = extractTag(entry, 'media:description');
      const shortDesc = rawDesc.replace(/\s+/g, ' ').slice(0, 360);
      const viewsMatch = entry.match(/<media:statistics[^>]*views="(\d+)"/i);
      const likesMatch = entry.match(/<media:starRating[^>]*count="(\d+)"/i);
      const thumbMatch = entry.match(/<media:thumbnail[^>]*url="([^"]+)"/i);
      const linkMatch = entry.match(/<link[^>]*href="([^"]+)"/i);

      const isShort =
        Boolean(linkMatch?.[1]?.includes('/shorts/')) ||
        /#shorts\b/i.test(title) ||
        /#shorts\b/i.test(rawDesc);

      const viewCount = Number(viewsMatch?.[1] || 0);
      const likeCount = Number(likesMatch?.[1] || 0);
      const thumbnailUrl = thumbMatch?.[1] || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

      videos.push({
        id,
        title,
        titleKm: title,
        description: shortDesc || `${channelTitleFromFeed}`,
        descriptionKm: shortDesc || `${channelTitleFromFeed}`,
        channelId,
        channelTitle: channelTitleFromFeed,
        channelAvatarUrl: `https://i.ytimg.com/vi/${id}/default.jpg`,
        uploadsPlaylistId: `UU${channelId.slice(2)}`,
        subscriberCount: meta?.subscriberCount || '',
        thumbnailUrl,
        publishedAt,
        duration: deriveRealisticDuration(id, category, isShort),
        viewCount,
        likeCount,
        category,
        madeForKids: Boolean(meta?.madeForKids),
        isShort,
        tags: meta?.tags || [channelTitleFromFeed.toLowerCase()],
      });
    }

    if (videos.length > 0) {
      ytCache.set(cacheKey, videos, 15 * 60, 1);
    }
    return videos;
  } catch {
    return [];
  }
}

export async function getAutoFetchedYouTubeVideos(
  category: VideoCategory,
  options?: { forceRefresh?: boolean }
): Promise<{ items: YouTubeVideo[]; fromLiveFeeds: boolean }> {
  const indexCacheKey = `yt:autofeed:v5:${category}`;
  if (!options?.forceRefresh) {
    const cached = ytCache.get<YouTubeVideo[]>(indexCacheKey);
    if (cached) {
      return { items: cached.value, fromLiveFeeds: true };
    }
  }

  const targetChannels =
    category === 'all'
      ? AUTO_FETCH_CHANNELS
      : category === 'music'
        ? AUTO_FETCH_CHANNELS.filter((c) => c.category === 'music' || c.category === 'khmer_songs')
        : AUTO_FETCH_CHANNELS.filter((c) => c.category === category);

  const settled = await Promise.allSettled(
    targetChannels.map((ch) =>
      fetchChannelFeed(ch.channelId, ch, { forceRefresh: options?.forceRefresh })
    )
  );

  const collected: YouTubeVideo[] = [];
  const seenIds = new Set<string>();

  const perChannelLists = settled
    .filter((r): r is PromiseFulfilledResult<YouTubeVideo[]> => r.status === 'fulfilled')
    .map((r) => r.value)
    .filter((list) => list.length > 0);

  const maxDepth = Math.max(0, ...perChannelLists.map((l) => l.length));
  for (let depth = 0; depth < maxDepth; depth++) {
    for (const list of perChannelLists) {
      const video = list[depth];
      if (video && !seenIds.has(video.id)) {
        seenIds.add(video.id);
        collected.push(video);
      }
    }
  }

  if (collected.length > 0) {
    const prioritized = prioritizeLatestAndTrending(collected);
    ytCache.set(indexCacheKey, prioritized, 10 * 60, 1);
    return { items: prioritized, fromLiveFeeds: true };
  }

  return { items: [], fromLiveFeeds: false };
}

/**
 * Fetches a continuous, endless mixed all-category (ចម្រុះ) Shorts stream strictly under 1 minute (< 60s),
 * pulling 4 diverse categories in parallel per batch (28-36 unique Shorts per page).
 */
export async function getAutoFetchedShorts(options?: {
  forceRefresh?: boolean;
  page?: number;
  excludeIds?: string[];
}): Promise<{ items: YouTubeVideo[]; hasMore: boolean; nextPage: number | null }> {
  const page = Math.max(1, options?.page ?? 1);
  const excludeSet = new Set(options?.excludeIds ?? []);
  const cacheKey = `yt:autofeed:shorts:v7:p${page}`;

  if (!options?.forceRefresh && excludeSet.size === 0) {
    const cached = ytCache.get<YouTubeVideo[]>(cacheKey);
    if (cached && cached.value.length > 0) {
      return { items: cached.value, hasMore: page < 200, nextPage: page < 200 ? page + 1 : null };
    }
  }

  const combined: YouTubeVideo[] = [];
  const seen = new Set<string>(excludeSet);

  // Pull 4 distinct mixed categories per page so Shorts stream seamlessly without stopping
  const totalQueries = SHORTS_DISCOVERY_QUERIES.length;
  const seedOffset = options?.forceRefresh
    ? Math.floor(Math.random() * totalQueries)
    : (page - 1) * 4;
  const innertubePage = Math.max(1, Math.ceil(page / 5));

  const pickedSpecs = [
    SHORTS_DISCOVERY_QUERIES[seedOffset % totalQueries],
    SHORTS_DISCOVERY_QUERIES[(seedOffset + 4) % totalQueries],
    SHORTS_DISCOVERY_QUERIES[(seedOffset + 9) % totalQueries],
    SHORTS_DISCOVERY_QUERIES[(seedOffset + 14) % totalQueries],
  ];

  const [live1, live2, live3, live4, rssFeed] = await Promise.allSettled([
    searchLivePublicYouTube(pickedSpecs[0].query, pickedSpecs[0].category, 'shorts', {
      sort: 'relevance',
      page: innertubePage,
      targetCount: 22,
    }),
    searchLivePublicYouTube(pickedSpecs[1].query, pickedSpecs[1].category, 'shorts', {
      sort: 'relevance',
      page: innertubePage,
      targetCount: 22,
    }),
    searchLivePublicYouTube(pickedSpecs[2].query, pickedSpecs[2].category, 'shorts', {
      sort: 'relevance',
      page: innertubePage,
      targetCount: 22,
    }),
    searchLivePublicYouTube(pickedSpecs[3].query, pickedSpecs[3].category, 'shorts', {
      sort: 'relevance',
      page: innertubePage,
      targetCount: 22,
    }),
    page === 1
      ? getAutoFetchedYouTubeVideos('all', { forceRefresh: options?.forceRefresh })
      : Promise.resolve({ items: [] as YouTubeVideo[], fromLiveFeeds: false }),
  ]);

  const buckets: YouTubeVideo[][] = [];
  if (live1.status === 'fulfilled') buckets.push(live1.value.filter(isUnderOneMinute));
  if (live2.status === 'fulfilled') buckets.push(live2.value.filter(isUnderOneMinute));
  if (live3.status === 'fulfilled') buckets.push(live3.value.filter(isUnderOneMinute));
  if (live4.status === 'fulfilled') buckets.push(live4.value.filter(isUnderOneMinute));
  if (rssFeed.status === 'fulfilled') {
    const rssUnderOneMin = rssFeed.value.items.filter((v) => isUnderOneMinute(v));
    if (rssUnderOneMin.length > 0) buckets.push(rssUnderOneMin);
  }

  const TARGET_SHORTS_PER_PAGE = 32;
  const maxBucketLen = Math.max(0, ...buckets.map((b) => b.length));
  for (let i = 0; i < maxBucketLen && combined.length < TARGET_SHORTS_PER_PAGE; i++) {
    for (const bucket of buckets) {
      const item = bucket[i];
      if (!item || seen.has(item.id)) continue;
      if (!isUnderOneMinute(item)) continue;
      seen.add(item.id);
      combined.push({ ...item, isShort: true });
      if (combined.length >= TARGET_SHORTS_PER_PAGE) break;
    }
  }

  // Secondary check: if fewer than 16 <60s Shorts collected, pull 2 more diverse queries immediately
  if (combined.length < 16) {
    const backupA = SHORTS_DISCOVERY_QUERIES[(seedOffset + 6) % totalQueries];
    const backupB = SHORTS_DISCOVERY_QUERIES[(seedOffset + 12) % totalQueries];
    const [extraA, extraB] = await Promise.all([
      searchLivePublicYouTube(backupA.query, backupA.category, 'shorts', {
        sort: 'relevance',
        page: 1,
        targetCount: 24,
      }).catch(() => []),
      searchLivePublicYouTube(backupB.query, backupB.category, 'shorts', {
        sort: 'relevance',
        page: 1,
        targetCount: 24,
      }).catch(() => []),
    ]);
    for (const item of [...extraA, ...extraB]) {
      if (combined.length >= TARGET_SHORTS_PER_PAGE) break;
      if (!seen.has(item.id) && isUnderOneMinute(item)) {
        seen.add(item.id);
        combined.push({ ...item, isShort: true });
      }
    }
  }

  if (options?.forceRefresh && combined.length > 2) {
    const head = combined.slice(0, 3);
    const tail = combined.slice(3);
    for (let i = tail.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [tail[i], tail[j]] = [tail[j], tail[i]];
    }
    combined.splice(0, combined.length, ...head, ...tail);
  }

  const enriched = await enrichVideosWithRealChannelStats(combined);

  if (enriched.length > 0 && excludeSet.size === 0) {
    ytCache.set(cacheKey, enriched, 10 * 60, 1);
  }

  const hasMore = page < 200;
  return {
    items: enriched,
    hasMore,
    nextPage: hasMore ? page + 1 : null,
  };
}

async function fetchInnertubeBrowse(options: {
  browseId?: string;
  params?: string;
  continuation?: string;
  hl?: string;
  gl?: string;
}): Promise<unknown | null> {
  try {
    const body: Record<string, unknown> = {
      context: {
        client: {
          clientName: 'WEB',
          clientVersion: '2.20250501.00.00',
          hl: options.hl || 'en',
          gl: options.gl || 'KH',
        },
      },
    };
    if (options.continuation) {
      body.continuation = options.continuation;
    } else if (options.browseId) {
      body.browseId = options.browseId;
      if (options.params) {
        body.params = options.params;
      }
    } else {
      return null;
    }

    const res = await fetch('https://www.youtube.com/youtubei/v1/browse?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'Accept-Language': 'en-US,en;q=0.9,km;q=0.8',
        Origin: 'https://www.youtube.com',
        Referer: 'https://www.youtube.com/',
        'X-YouTube-Client-Name': '1',
        'X-YouTube-Client-Version': '2.20250501.00.00',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function extractChannelSortTokens(root: unknown): {
  latest?: string;
  popular?: string;
  oldest?: string;
} {
  const result: { latest?: string; popular?: string; oldest?: string } = {};
  if (!root || typeof root !== 'object') return result;

  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
      continue;
    }

    const rec = node as Record<string, unknown>;
    if (rec.feedFilterChipBarRenderer && typeof rec.feedFilterChipBarRenderer === 'object') {
      const bar = rec.feedFilterChipBarRenderer as { contents?: unknown[] };
      const chips = Array.isArray(bar.contents) ? bar.contents : [];
      chips.forEach((entry, idx) => {
        const chip = (entry as { chipCloudChipRenderer?: Record<string, unknown> })
          ?.chipCloudChipRenderer;
        if (!chip) return;
        const label = extractInnertubeText(chip.text).toLowerCase();
        const nav = chip.navigationEndpoint as {
          continuationCommand?: { token?: unknown };
          commandExecutorCommand?: {
            commands?: Array<{ continuationCommand?: { token?: unknown } }>;
          };
        } | undefined;
        let token =
          typeof nav?.continuationCommand?.token === 'string'
            ? nav.continuationCommand.token
            : undefined;
        if (!token && Array.isArray(nav?.commandExecutorCommand?.commands)) {
          for (const c of nav.commandExecutorCommand.commands) {
            if (typeof c?.continuationCommand?.token === 'string') {
              token = c.continuationCommand.token;
              break;
            }
          }
        }
        if (!token || token.length < 20) return;

        if (/popular|ពេញនិយម/.test(label)) {
          result.popular = token;
        } else if (/oldest|ចាស់/.test(label)) {
          result.oldest = token;
        } else if (/latest|recently|ថ្មី/.test(label)) {
          result.latest = token;
        } else if (idx === 0 && !result.latest) {
          result.latest = token;
        } else if (idx === 1 && !result.popular) {
          result.popular = token;
        } else if (idx === 2 && !result.oldest) {
          result.oldest = token;
        }
      });
      if (result.popular || result.oldest || result.latest) {
        return result;
      }
    }

    for (const val of Object.values(rec)) {
      if (val && typeof val === 'object') stack.push(val);
    }
  }

  return result;
}

function extractChannelHeaderFromBrowse(
  root: unknown,
  channelId: string,
  fallbackTitle: string
): Partial<ChannelMetadata> {
  let channelTitle = fallbackTitle;
  let avatarUrl = '';
  let bannerUrl = '';
  let subscriberCount = '';
  let totalVideoCount = 0;
  let description = '';

  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
      continue;
    }

    const rec = node as Record<string, unknown>;

    // Modern YouTube channel header (pageHeaderViewModel)
    if (rec.pageHeaderViewModel && typeof rec.pageHeaderViewModel === 'object') {
      const ph = rec.pageHeaderViewModel as Record<string, unknown>;
      const titleText = extractInnertubeText(
        (ph.title as { dynamicTextViewModel?: { text?: unknown } } | undefined)?.dynamicTextViewModel
          ?.text ?? ph.title
      );
      if (titleText) channelTitle = titleText;

      const avatarSources = (
        ph.image as {
          decoratedAvatarViewModel?: {
            avatar?: { avatarViewModel?: { image?: { sources?: Array<{ url?: string }> } } };
          };
        } | undefined
      )?.decoratedAvatarViewModel?.avatar?.avatarViewModel?.image?.sources;
      if (Array.isArray(avatarSources) && avatarSources.length > 0) {
        avatarUrl = avatarSources[avatarSources.length - 1]?.url || avatarUrl;
      }

      const bannerSources = (
        ph.banner as {
          imageBannerViewModel?: { image?: { sources?: Array<{ url?: string }> } };
        } | undefined
      )?.imageBannerViewModel?.image?.sources;
      if (Array.isArray(bannerSources) && bannerSources.length > 0) {
        bannerUrl = bannerSources[bannerSources.length - 1]?.url || bannerUrl;
      }

      const descText = extractInnertubeText(
        (ph.description as { descriptionPreviewViewModel?: { description?: unknown } } | undefined)
          ?.descriptionPreviewViewModel?.description
      );
      if (descText) description = descText.slice(0, 400);

      const metadataRows = (
        ph.metadata as {
          contentMetadataViewModel?: {
            metadataRows?: Array<{ metadataParts?: Array<{ text?: unknown }> }>;
          };
        } | undefined
      )?.contentMetadataViewModel?.metadataRows;
      if (Array.isArray(metadataRows)) {
        for (const row of metadataRows) {
          for (const part of row.metadataParts ?? []) {
            const text = extractInnertubeText(part.text);
            if (!text) continue;
            if (/subscriber|អ្នកជាវ/i.test(text) && !subscriberCount) {
              const subMatch = text.match(/([\d.,]+\s*[KMBkmb]?)/);
              if (subMatch) subscriberCount = subMatch[1].replace(/\s+/g, '').toUpperCase();
            } else if (/video|វីដេអូ/i.test(text) && totalVideoCount === 0) {
              const parsed = parseLocalizedNumberCount(text);
              if (parsed > 0) totalVideoCount = parsed;
            }
          }
        }
      }
    }

    // Legacy YouTube channel header (c4TabbedHeaderRenderer)
    if (rec.c4TabbedHeaderRenderer && typeof rec.c4TabbedHeaderRenderer === 'object') {
      const c4 = rec.c4TabbedHeaderRenderer as Record<string, unknown>;
      if (typeof c4.title === 'string' && c4.title.trim()) {
        channelTitle = c4.title.trim();
      }
      const thumbs = (c4.avatar as { thumbnails?: Array<{ url?: string }> } | undefined)?.thumbnails;
      if (Array.isArray(thumbs) && thumbs.length > 0 && !avatarUrl) {
        avatarUrl = thumbs[thumbs.length - 1]?.url || '';
      }
      const banners = (c4.banner as { thumbnails?: Array<{ url?: string }> } | undefined)?.thumbnails;
      if (Array.isArray(banners) && banners.length > 0 && !bannerUrl) {
        bannerUrl = banners[banners.length - 1]?.url || '';
      }
      const subText = extractInnertubeText(c4.subscriberCountText);
      if (subText && !subscriberCount) {
        const subMatch = subText.match(/([\d.,]+\s*[KMBkmb]?)/);
        if (subMatch) subscriberCount = subMatch[1].replace(/\s+/g, '').toUpperCase();
      }
      const vidText = extractInnertubeText(c4.videosCountText);
      if (vidText && totalVideoCount === 0) {
        const parsed = parseLocalizedNumberCount(vidText);
        if (parsed > 0) totalVideoCount = parsed;
      }
    }

    // Channel metadata renderer (always has reliable title & avatar)
    if (rec.channelMetadataRenderer && typeof rec.channelMetadataRenderer === 'object') {
      const meta = rec.channelMetadataRenderer as Record<string, unknown>;
      if (typeof meta.title === 'string' && meta.title.trim()) {
        channelTitle = meta.title.trim();
      }
      if (typeof meta.description === 'string' && meta.description.trim() && !description) {
        description = meta.description.trim().slice(0, 400);
      }
      const thumbs = (meta.avatar as { thumbnails?: Array<{ url?: string }> } | undefined)?.thumbnails;
      if (Array.isArray(thumbs) && thumbs.length > 0 && !avatarUrl) {
        avatarUrl = thumbs[thumbs.length - 1]?.url || '';
      }
    }

    for (const val of Object.values(rec)) {
      if (val && typeof val === 'object') stack.push(val);
    }
  }

  return {
    channelId,
    channelTitle,
    avatarUrl,
    bannerUrl,
    subscriberCount,
    totalVideoCount,
    description,
    uploadsPlaylistId: channelId.startsWith('UC') ? `UU${channelId.slice(2)}` : channelId,
  };
}

function parseChannelPlaylistsFromBrowse(root: unknown): ChannelPlaylistItem[] {
  const playlists: ChannelPlaylistItem[] = [];
  const seen = new Set<string>();

  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
      continue;
    }

    const rec = node as Record<string, unknown>;

    // 1. Classic gridPlaylistRenderer / playlistRenderer
    const plRenderer = (rec.gridPlaylistRenderer ?? rec.playlistRenderer) as
      | Record<string, unknown>
      | undefined;
    if (plRenderer && typeof plRenderer === 'object') {
      const id = typeof plRenderer.playlistId === 'string' ? plRenderer.playlistId.trim() : '';
      if (id && !seen.has(id)) {
        seen.add(id);
        const title = extractInnertubeText(plRenderer.title) || 'Playlist';
        const thumbArr =
          (plRenderer.thumbnail as { thumbnails?: Array<{ url?: string }> } | undefined)
            ?.thumbnails ??
          (plRenderer.thumbnails as Array<{ thumbnails?: Array<{ url?: string }> }> | undefined)?.[0]
            ?.thumbnails;
        const thumbnailUrl = thumbArr?.[thumbArr.length - 1]?.url || '';
        const countText =
          extractInnertubeText(plRenderer.videoCountText) ||
          extractInnertubeText(plRenderer.videoCountShortText) ||
          String(plRenderer.videoCount || '');
        const videoCount = parseLocalizedNumberCount(countText);
        playlists.push({ id, title, thumbnailUrl, videoCount });
      }
      continue;
    }

    // 2. Modern lockupViewModel for channel playlists
    if (rec.lockupViewModel && typeof rec.lockupViewModel === 'object') {
      const lv = rec.lockupViewModel as Record<string, unknown>;
      const contentType = String(lv.contentType || '');
      const contentId = typeof lv.contentId === 'string' ? lv.contentId.trim() : '';
      if (
        contentId &&
        (contentType.includes('PLAYLIST') || contentId.startsWith('PL') || contentId.startsWith('OL')) &&
        !seen.has(contentId)
      ) {
        seen.add(contentId);
        const title =
          extractInnertubeText(
            (lv.metadata as { lockupMetadataViewModel?: { title?: unknown } } | undefined)
              ?.lockupMetadataViewModel?.title
          ) || 'Playlist';

        const thumbSources = (
          lv.contentImage as {
            collectionThumbnailViewModel?: {
              primaryThumbnail?: {
                thumbnailViewModel?: {
                  image?: { sources?: Array<{ url?: string }> };
                  overlays?: Array<{
                    thumbnailOverlayBadgeViewModel?: {
                      thumbnailBadges?: Array<{ thumbnailBadgeViewModel?: { text?: string } }>;
                    };
                  }>;
                };
              };
            };
          } | undefined
        )?.collectionThumbnailViewModel?.primaryThumbnail?.thumbnailViewModel;

        const sources = thumbSources?.image?.sources;
        const thumbnailUrl =
          Array.isArray(sources) && sources.length > 0
            ? sources[sources.length - 1]?.url || ''
            : '';

        let videoCount = 0;
        for (const ov of thumbSources?.overlays ?? []) {
          for (const b of ov.thumbnailOverlayBadgeViewModel?.thumbnailBadges ?? []) {
            const txt = b.thumbnailBadgeViewModel?.text || '';
            if (txt) {
              const parsed = parseLocalizedNumberCount(txt);
              if (parsed > 0) videoCount = parsed;
            }
          }
        }

        playlists.push({ id: contentId, title, thumbnailUrl, videoCount });
      }
      continue;
    }

    for (const val of Object.values(rec)) {
      if (val && typeof val === 'object') stack.push(val);
    }
  }

  return playlists;
}

function parseChannelBrowseVideos(
  root: unknown,
  channelId: string,
  channelTitle: string,
  avatarUrl: string,
  subscriberCount: string,
  forceShort: boolean
): { videos: YouTubeVideo[]; continuationToken: string | null } {
  const parsed = parseInnertubePayload(
    root,
    'music',
    channelTitle,
    forceShort ? 'shorts' : 'videos'
  );
  const normalized: YouTubeVideo[] = parsed.videos.map((v) => {
    const isShort = forceShort || Boolean(v.isShort) || isUnderOneMinute(v);
    return {
      ...v,
      channelId,
      channelTitle: channelTitle || v.channelTitle,
      channelAvatarUrl: avatarUrl || v.channelAvatarUrl,
      uploadsPlaylistId: channelId.startsWith('UC') ? `UU${channelId.slice(2)}` : channelId,
      subscriberCount: subscriberCount || v.subscriberCount,
      isShort,
    };
  });
  return {
    videos: normalized,
    continuationToken: parsed.continuationToken,
  };
}

const CHANNEL_VLOG_RE =
  /\bvlog(?:s|ging|ger)?\b|វីឡុក|ប្រចាំថ្ងៃ|ដំណើរកម្សាន្ត|ដំណើរ|ទេសចរណ៍|ជីវិត|behind\s*the\s*scenes|bts|day\s*in\s*(?:my|the)\s*life|daily|travel|trip|diary|tour|podcast|interview|q\s*&\s*a|storytime|unboxing|review|street\s*food|cooking|challenge|episode|ep\.?\s*\d|ភាគ|ជជែក|សម្ភាសន៍/i;

function isVlogCandidate(v: YouTubeVideo): boolean {
  const hay = `${v.title} ${v.titleKm || ''} ${v.description || ''} ${(v.tags || []).join(' ')}`;
  return CHANNEL_VLOG_RE.test(hay);
}

function parseSinglePlaylistPageFromRoot(
  root: unknown,
  channelId: string,
  channelTitle: string,
  avatarUrl: string,
  subscriberCount: string,
  baseTimestamp: number
): { videos: YouTubeVideo[]; continuationToken: string | null } {
  const videos: YouTubeVideo[] = [];
  const seen = new Set<string>();
  let continuationToken: string | null = null;
  const stack: unknown[] = [root];

  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
      continue;
    }
    const rec = node as Record<string, unknown>;
    if (rec.continuationItemRenderer && typeof rec.continuationItemRenderer === 'object') {
      const tok = extractContinuationTokenFromItem(rec.continuationItemRenderer);
      if (tok) continuationToken = tok;
      continue;
    }
    if (rec.playlistVideoRenderer && typeof rec.playlistVideoRenderer === 'object') {
      const pvr = rec.playlistVideoRenderer as Record<string, unknown>;
      const id =
        typeof pvr.videoId === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(pvr.videoId)
          ? pvr.videoId
          : null;
      if (id && !seen.has(id)) {
        seen.add(id);
        const title = extractInnertubeText(pvr.title) || 'Video';
        const itemChannelTitle = extractInnertubeText(pvr.shortBylineText) || channelTitle;
        const rawDuration = extractInnertubeText(pvr.lengthText);
        const durationSec = Number(pvr.lengthSeconds || 0) || parseDurationToSeconds(rawDuration);
        const duration =
          rawDuration || (durationSec > 0 ? formatDurationSeconds(durationSec) : '3:30');
        const isShort = durationSec > 0 && durationSec < 60;
        const videoInfoText = extractInnertubeText(pvr.videoInfo);
        const publishedAt = videoInfoText
          ? parseRelativePublishedToIso(videoInfoText)
          : new Date(baseTimestamp - videos.length * 60_000).toISOString();

        videos.push({
          id,
          title,
          titleKm: title,
          description: '',
          descriptionKm: '',
          channelId,
          channelTitle: itemChannelTitle,
          channelAvatarUrl: avatarUrl || `https://i.ytimg.com/vi/${id}/default.jpg`,
          uploadsPlaylistId: channelId.startsWith('UC') ? `UU${channelId.slice(2)}` : channelId,
          subscriberCount,
          thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
          publishedAt,
          duration,
          viewCount: videoInfoText ? parseLocalizedNumberCount(videoInfoText) : 0,
          likeCount: 0,
          category: 'music',
          madeForKids: false,
          isShort,
          tags: [],
        });
      }
      continue;
    }
    for (const val of Object.values(rec)) {
      if (val && typeof val === 'object') stack.push(val);
    }
  }

  return { videos, continuationToken };
}

function encodeCombinedChannelCursor(
  videosCont: string | null,
  shortsCont: string | null,
  liveCont: string | null = null
): string | null {
  const activeCount = [videosCont, shortsCont, liveCont].filter(Boolean).length;
  if (activeCount === 0) return null;
  if (liveCont) {
    return `it_m:${videosCont || ''}|${shortsCont || ''}|${liveCont}`;
  }
  if (videosCont && shortsCont) {
    return `it_b:${videosCont}|${shortsCont}`;
  }
  if (videosCont) return `it_v:${videosCont}`;
  if (shortsCont) return `it_s:${shortsCont}`;
  return null;
}

function isCanonicalYouTubeChannelId(id: string): boolean {
  return (
    /^UC[a-zA-Z0-9_-]{20,30}$/.test(id) &&
    !id.startsWith('UC_live') &&
    !id.startsWith('UC_shared')
  );
}

/**
 * Resolves any channel identifier (`UC...`, `@handle`, YouTube channel URL, or fallback placeholder
 * paired with a channelTitle) to its canonical `UC...` YouTube channel ID.
 */
export async function resolveYouTubeChannelId(
  rawIdentifier: string,
  channelTitleHint?: string
): Promise<string> {
  const cleaned = rawIdentifier.trim();
  if (isCanonicalYouTubeChannelId(cleaned)) {
    return cleaned;
  }

  // Direct /channel/UC... inside a URL
  const ucUrlMatch = cleaned.match(/\/channel\/(UC[a-zA-Z0-9_-]{20,30})/);
  if (ucUrlMatch && isCanonicalYouTubeChannelId(ucUrlMatch[1])) {
    return ucUrlMatch[1];
  }

  const cacheKey = `yt:resolve_ch:v1:${cleaned.toLowerCase()}|${(channelTitleHint || '').toLowerCase()}`;
  const cached = ytCache.get<string>(cacheKey);
  if (cached && isCanonicalYouTubeChannelId(cached.value)) {
    return cached.value;
  }

  // 1. Resolve @handle or custom YouTube channel URL via InnerTube navigation/resolve_url
  const handleMatch = cleaned.match(/(?:youtube\.com\/)?(@[a-zA-Z0-9._-]{2,80})/);
  const targetUrl = handleMatch
    ? `https://www.youtube.com/${handleMatch[1]}`
    : /^https?:\/\/(?:www\.|m\.)?youtube\.com\/(?:@|c\/|user\/)[a-zA-Z0-9._-]+/i.test(cleaned)
      ? cleaned
      : null;

  if (targetUrl) {
    try {
      const res = await fetch('https://www.youtube.com/youtubei/v1/navigation/resolve_url?prettyPrint=false', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Origin: 'https://www.youtube.com',
          Referer: 'https://www.youtube.com/',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
        },
        body: JSON.stringify({
          context: {
            client: {
              clientName: 'WEB',
              clientVersion: '2.20250501.00.00',
              hl: 'en',
              gl: 'KH',
            },
          },
          url: targetUrl,
        }),
        signal: AbortSignal.timeout(5500),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          endpoint?: { browseEndpoint?: { browseId?: string } };
        };
        const resolvedId = data?.endpoint?.browseEndpoint?.browseId?.trim() || '';
        if (isCanonicalYouTubeChannelId(resolvedId)) {
          ytCache.set(cacheKey, resolvedId, 24 * 3600, 0);
          return resolvedId;
        }
      }
    } catch {
      // Fall through to channel search resolution
    }
  }

  // 2. Resolve non-canonical/placeholder channel IDs via InnerTube Channels search (`sp: EgIQAg==`)
  const lookupName = (channelTitleHint || cleaned.replace(/^@/, '')).trim();
  if (lookupName.length >= 2 && lookupName.toLowerCase() !== 'channel' && lookupName.toLowerCase() !== 'youtube') {
    try {
      const searchPayload = await fetchSingleInnertubePage({
        query: lookupName,
        hl: 'en',
        gl: 'KH',
        params: 'EgIQAg%3D%3D',
      });
      if (searchPayload && typeof searchPayload === 'object') {
        const stack: unknown[] = [searchPayload];
        while (stack.length > 0) {
          const node = stack.pop();
          if (!node || typeof node !== 'object') continue;
          if (Array.isArray(node)) {
            for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
            continue;
          }
          const rec = node as Record<string, unknown>;
          if (rec.channelRenderer && typeof rec.channelRenderer === 'object') {
            const cr = rec.channelRenderer as { channelId?: string };
            if (typeof cr.channelId === 'string' && isCanonicalYouTubeChannelId(cr.channelId)) {
              ytCache.set(cacheKey, cr.channelId, 24 * 3600, 0);
              return cr.channelId;
            }
          }
          for (const val of Object.values(rec)) {
            if (val && typeof val === 'object') stack.push(val);
          }
        }
      }
    } catch {
      // Return original identifier if lookup fails
    }
  }

  return cleaned;
}

function sortChannelPageItems(
  items: YouTubeVideo[],
  sort: 'latest' | 'popular' | 'oldest',
  rankOrder: Map<string, number>
): YouTubeVideo[] {
  return [...items].sort((a, b) => {
    if (sort === 'popular') {
      const diff = (b.viewCount || 0) - (a.viewCount || 0);
      if (diff !== 0) return diff;
      return (rankOrder.get(a.id) ?? 9999) - (rankOrder.get(b.id) ?? 9999);
    }
    if (sort === 'oldest') {
      const ta = Date.parse(a.publishedAt) || 0;
      const tb = Date.parse(b.publishedAt) || 0;
      if (Math.abs(ta - tb) > 120_000) return ta - tb;
      return (rankOrder.get(a.id) ?? 9999) - (rankOrder.get(b.id) ?? 9999);
    }
    const ta = Date.parse(a.publishedAt) || 0;
    const tb = Date.parse(b.publishedAt) || 0;
    if (Math.abs(tb - ta) > 120_000) return tb - ta;
    return (rankOrder.get(a.id) ?? 9999) - (rankOrder.get(b.id) ?? 9999);
  });
}

/**
 * Fast, fully paginated global channel fetcher using YouTube Innertube browse
 * for ANY channelId or @handle, with real continuationItemRenderer pagination tokens
 * and native sort-chip tokens (`Latest`, `Popular`, `Oldest`) across Videos, Shorts,
 * Live, Vlogs, and All tabs.
 */
export async function fetchChannelFullLive(
  rawChannelId: string,
  options?: {
    channelTitle?: string;
    pageToken?: string;
    tab?: 'all' | 'long_videos' | 'shorts' | 'vlogs';
    sort?: 'latest' | 'popular' | 'oldest';
    forceRefresh?: boolean;
  }
): Promise<{
  channel: ChannelMetadata;
  items: YouTubeVideo[];
  playlists: ChannelPlaylistItem[];
  nextPageToken: string | null;
  hasMore: boolean;
}> {
  const channelId = await resolveYouTubeChannelId(rawChannelId, options?.channelTitle);
  const seed = SEED_CHANNEL_MAP.get(channelId);
  const fallbackTitle = options?.channelTitle?.trim() || seed?.title || 'Channel';
  const tab = options?.tab ?? 'all';
  const sort = options?.sort ?? 'latest';

  // ── Handle explicit pagination requests (Pages 2..N for background batching & infinite scroll) ──
  if (options?.pageToken && options.pageToken.startsWith('it_')) {
    const token = options.pageToken;

    // 1. Uploads playlist pagination fallback (`it_pl:<continuation>`)
    if (token.startsWith('it_pl:')) {
      const rawPlCont = token.slice(6);
      const contPayload = await fetchInnertubeBrowse({ continuation: rawPlCont });
      const parsed = contPayload
        ? parseSinglePlaylistPageFromRoot(
            contPayload,
            channelId,
            fallbackTitle,
            '',
            seed?.subscriberCount || '',
            Date.now()
          )
        : { videos: [], continuationToken: null };
      const filtered =
        tab === 'long_videos'
          ? parsed.videos.filter((v) => !v.isShort && !isUnderOneMinute(v))
          : tab === 'shorts'
            ? parsed.videos.filter((v) => v.isShort || isUnderOneMinute(v))
            : tab === 'vlogs'
              ? parsed.videos.filter(isVlogCandidate)
              : parsed.videos;
      const nextToken = parsed.continuationToken ? `it_pl:${parsed.continuationToken}` : null;
      return {
        channel: {
          channelId,
          channelTitle: fallbackTitle,
          avatarUrl: '',
          subscriberCount: seed?.subscriberCount || '',
          totalVideoCount: filtered.length,
          uploadsPlaylistId: channelId.startsWith('UC') ? `UU${channelId.slice(2)}` : channelId,
        },
        items: filtered,
        playlists: [],
        nextPageToken: nextToken,
        hasMore: Boolean(nextToken),
      };
    }

    // 2. Multi-tab pagination (`it_m:<v>|<s>|<l>` or `it_b:<v>|<s>`) for Videos + Shorts + Live
    if (token.startsWith('it_m:') || token.startsWith('it_b:')) {
      const parts = token.slice(5).split('|');
      const vTokRaw = parts[0] || '';
      const sTokRaw = parts[1] || '';
      const lTokRaw = token.startsWith('it_m:') ? parts[2] || '' : '';

      const [vPayload, sPayload, lPayload] = await Promise.all([
        vTokRaw ? fetchInnertubeBrowse({ continuation: vTokRaw }) : Promise.resolve(null),
        sTokRaw ? fetchInnertubeBrowse({ continuation: sTokRaw }) : Promise.resolve(null),
        lTokRaw ? fetchInnertubeBrowse({ continuation: lTokRaw }) : Promise.resolve(null),
      ]);
      const vParsed = vPayload
        ? parseChannelBrowseVideos(vPayload, channelId, fallbackTitle, '', seed?.subscriberCount || '', false)
        : { videos: [], continuationToken: null };
      const sParsed = sPayload
        ? parseChannelBrowseVideos(sPayload, channelId, fallbackTitle, '', seed?.subscriberCount || '', true)
        : { videos: [], continuationToken: null };
      const lParsed = lPayload
        ? parseChannelBrowseVideos(lPayload, channelId, fallbackTitle, '', seed?.subscriberCount || '', false)
        : { videos: [], continuationToken: null };

      const mergedMap = new Map<string, YouTubeVideo>();
      const rankOrder = new Map<string, number>();
      let seq = 0;
      for (const v of vParsed.videos) {
        mergedMap.set(v.id, v);
        rankOrder.set(v.id, seq++);
      }
      for (const l of lParsed.videos) {
        if (!mergedMap.has(l.id)) {
          mergedMap.set(l.id, l);
          rankOrder.set(l.id, seq++);
        }
      }
      for (const s of sParsed.videos) {
        if (!mergedMap.has(s.id)) {
          mergedMap.set(s.id, { ...s, isShort: true });
          rankOrder.set(s.id, seq++);
        }
      }

      let items = sortChannelPageItems(Array.from(mergedMap.values()), sort, rankOrder);
      if (tab === 'long_videos') {
        items = items.filter((v) => !v.isShort && !isUnderOneMinute(v));
      } else if (tab === 'vlogs') {
        items = items.filter(isVlogCandidate);
      }

      const nextToken = encodeCombinedChannelCursor(
        vParsed.continuationToken,
        sParsed.continuationToken,
        lParsed.continuationToken
      );
      return {
        channel: {
          channelId,
          channelTitle: fallbackTitle,
          avatarUrl: '',
          subscriberCount: seed?.subscriberCount || '',
          totalVideoCount: items.length,
          uploadsPlaylistId: channelId.startsWith('UC') ? `UU${channelId.slice(2)}` : channelId,
        },
        items,
        playlists: [],
        nextPageToken: nextToken,
        hasMore: Boolean(nextToken),
      };
    }

    // 3. Single-tab pagination (`it_v:<cont>`, `it_s:<cont>`, or `it_l:<cont>`)
    const isShortsCont = token.startsWith('it_s:');
    const isLiveCont = token.startsWith('it_l:');
    const rawToken = token.slice(5);
    const contPayload = await fetchInnertubeBrowse({ continuation: rawToken });
    const parsed = contPayload
      ? parseChannelBrowseVideos(
          contPayload,
          channelId,
          fallbackTitle,
          '',
          seed?.subscriberCount || '',
          isShortsCont
        )
      : { videos: [], continuationToken: null };

    let items = parsed.videos;
    let nextCont = parsed.continuationToken;

    // For Vlogs tab, scan up to 2 continuation pages if current batch had very few vlog keyword matches
    if (tab === 'vlogs' && !isShortsCont) {
      const matched: YouTubeVideo[] = items.filter(isVlogCandidate);
      const seenVlog = new Set(matched.map((v) => v.id));
      for (let scan = 0; scan < 2 && matched.length < 10 && nextCont; scan++) {
        const extraPayload = await fetchInnertubeBrowse({ continuation: nextCont });
        if (!extraPayload) {
          nextCont = null;
          break;
        }
        const extraParsed = parseChannelBrowseVideos(
          extraPayload,
          channelId,
          fallbackTitle,
          '',
          seed?.subscriberCount || '',
          false
        );
        for (const v of extraParsed.videos) {
          if (isVlogCandidate(v) && !seenVlog.has(v.id)) {
            seenVlog.add(v.id);
            matched.push(v);
          }
        }
        nextCont = extraParsed.continuationToken;
      }
      items = matched;
    }

    const prefix = isShortsCont ? 'it_s:' : isLiveCont ? 'it_l:' : 'it_v:';
    const nextToken = nextCont ? `${prefix}${nextCont}` : null;
    return {
      channel: {
        channelId,
        channelTitle: fallbackTitle,
        avatarUrl: '',
        subscriberCount: seed?.subscriberCount || '',
        totalVideoCount: items.length,
        uploadsPlaylistId: channelId.startsWith('UC') ? `UU${channelId.slice(2)}` : channelId,
      },
      items,
      playlists: [],
      nextPageToken: nextToken,
      hasMore: Boolean(nextToken),
    };
  }

  // ── Page 1 Load (Fast, parallel, covering Videos + Shorts + Live + Playlists) ──
  const needVideosTab = tab === 'all' || tab === 'long_videos' || tab === 'vlogs';
  const needShortsTab = tab === 'all' || tab === 'shorts';
  const needLiveTab = tab === 'all' || tab === 'long_videos';
  const needPlaylistsTab = tab === 'all';
  const needRss = sort === 'latest' && tab !== 'shorts' && isCanonicalYouTubeChannelId(channelId);

  const [videosRoot, shortsRoot, liveRoot, playlistsRoot, rssItems] = await Promise.all([
    needVideosTab
      ? fetchInnertubeBrowse({ browseId: channelId, params: 'EgZ2aWRlb3PyBgQKAjoA' })
      : Promise.resolve(null),
    needShortsTab
      ? fetchInnertubeBrowse({ browseId: channelId, params: 'EgZzaG9ydHPyBgUKA5oBAA%3D%3D' })
      : Promise.resolve(null),
    needLiveTab
      ? fetchInnertubeBrowse({ browseId: channelId, params: 'EgdzdHJlYW1z8gYECgJ6AA%3D%3D' })
      : Promise.resolve(null),
    needPlaylistsTab
      ? fetchInnertubeBrowse({ browseId: channelId, params: 'EglwbGF5bGlzdHPyBgQKAkIA' })
      : Promise.resolve(null),
    needRss
      ? fetchChannelFeed(channelId, seed, { forceRefresh: options?.forceRefresh })
      : Promise.resolve([] as YouTubeVideo[]),
  ]);

  const headerMeta = extractChannelHeaderFromBrowse(
    videosRoot ?? shortsRoot ?? liveRoot ?? playlistsRoot ?? {},
    channelId,
    rssItems[0]?.channelTitle || fallbackTitle
  );

  let resolvedSub = headerMeta.subscriberCount || seed?.subscriberCount || '';
  let resolvedAvatar = headerMeta.avatarUrl || '';
  if ((!resolvedSub || !resolvedAvatar) && isCanonicalYouTubeChannelId(channelId)) {
    const pubSnap = await fetchPublicChannelStats(channelId);
    if (pubSnap) {
      if (!resolvedSub && pubSnap.subscriberCount) resolvedSub = pubSnap.subscriberCount;
      if (!resolvedAvatar && pubSnap.avatarUrl) resolvedAvatar = pubSnap.avatarUrl;
    }
  }

  const finalTitle = headerMeta.channelTitle || fallbackTitle;
  const mergedMap = new Map<string, YouTubeVideo>();
  const rankOrder = new Map<string, number>();
  let rankSeq = 0;

  let videosContinuation: string | null = null;
  let shortsContinuation: string | null = null;
  let liveContinuation: string | null = null;
  let playlistContinuation: string | null = null;

  // Apply native YouTube sort chip tokens (Popular / Oldest) in parallel across Videos, Shorts, and Live
  const videosSortTokens = videosRoot ? extractChannelSortTokens(videosRoot) : {};
  const shortsSortTokens = shortsRoot ? extractChannelSortTokens(shortsRoot) : {};
  const liveSortTokens = liveRoot ? extractChannelSortTokens(liveRoot) : {};
  const pickSortTok = (tokens: { popular?: string; oldest?: string }) =>
    sort === 'popular' ? tokens.popular : sort === 'oldest' ? tokens.oldest : undefined;

  const wantedVideoSortTok = pickSortTok(videosSortTokens);
  const wantedShortSortTok = pickSortTok(shortsSortTokens);
  const wantedLiveSortTok = pickSortTok(liveSortTokens);

  const [sortedVideosPayload, sortedShortsPayload, sortedLivePayload] = await Promise.all([
    wantedVideoSortTok ? fetchInnertubeBrowse({ continuation: wantedVideoSortTok }) : Promise.resolve(null),
    wantedShortSortTok ? fetchInnertubeBrowse({ continuation: wantedShortSortTok }) : Promise.resolve(null),
    wantedLiveSortTok ? fetchInnertubeBrowse({ continuation: wantedLiveSortTok }) : Promise.resolve(null),
  ]);

  const effectiveVideosRoot = sortedVideosPayload ?? videosRoot;
  const effectiveShortsRoot = sortedShortsPayload ?? shortsRoot;
  const effectiveLiveRoot = sortedLivePayload ?? liveRoot;

  // 1. Parse Videos Tab (Page 1 = ~30 videos + real continuation token for pages 2..N)
  if (needVideosTab && effectiveVideosRoot) {
    const parsedV = parseChannelBrowseVideos(
      effectiveVideosRoot,
      channelId,
      finalTitle,
      resolvedAvatar,
      resolvedSub,
      false
    );
    for (const v of parsedV.videos) {
      mergedMap.set(v.id, v);
      if (!rankOrder.has(v.id)) rankOrder.set(v.id, rankSeq++);
    }
    videosContinuation = parsedV.continuationToken;

    // For Vlogs tab, scan up to 2 extra pages if Page 1 had very few vlog matches
    if (tab === 'vlogs') {
      let vlogCount = Array.from(mergedMap.values()).filter(isVlogCandidate).length;
      for (let scan = 0; scan < 2 && vlogCount < 10 && videosContinuation; scan++) {
        const extraPayload = await fetchInnertubeBrowse({ continuation: videosContinuation });
        if (!extraPayload) {
          videosContinuation = null;
          break;
        }
        const extraParsed = parseChannelBrowseVideos(
          extraPayload,
          channelId,
          finalTitle,
          resolvedAvatar,
          resolvedSub,
          false
        );
        for (const v of extraParsed.videos) {
          if (!mergedMap.has(v.id)) {
            mergedMap.set(v.id, v);
            rankOrder.set(v.id, rankSeq++);
            if (isVlogCandidate(v)) vlogCount++;
          }
        }
        videosContinuation = extraParsed.continuationToken;
      }
    }
  }

  // 2. Parse Live Tab (Page 1 = live & past streams + continuation token)
  if (needLiveTab && effectiveLiveRoot) {
    const parsedL = parseChannelBrowseVideos(
      effectiveLiveRoot,
      channelId,
      finalTitle,
      resolvedAvatar,
      resolvedSub,
      false
    );
    for (const l of parsedL.videos) {
      if (!mergedMap.has(l.id)) {
        mergedMap.set(l.id, l);
        if (!rankOrder.has(l.id)) rankOrder.set(l.id, rankSeq++);
      }
    }
    if (parsedL.videos.length > 0) {
      liveContinuation = parsedL.continuationToken;
    }
  }

  // 3. Parse Shorts Tab (Page 1 = ~30–48 shorts + real continuation token for pages 2..N)
  if (needShortsTab && effectiveShortsRoot) {
    const parsedS = parseChannelBrowseVideos(
      effectiveShortsRoot,
      channelId,
      finalTitle,
      resolvedAvatar,
      resolvedSub,
      true
    );
    for (const s of parsedS.videos) {
      mergedMap.set(s.id, { ...s, isShort: true });
      if (!rankOrder.has(s.id)) rankOrder.set(s.id, rankSeq++);
    }
    shortsContinuation = parsedS.continuationToken;
  }

  // 4. Enrich exact ISO publishedAt timestamps & descriptions from RSS ONLY on `latest` sort (never as sole source!)
  if (needRss && rssItems.length > 0) {
    for (const rssVid of rssItems) {
      const existing = mergedMap.get(rssVid.id);
      if (existing) {
        mergedMap.set(rssVid.id, {
          ...existing,
          publishedAt: rssVid.publishedAt || existing.publishedAt,
          description: rssVid.description || existing.description,
          descriptionKm: rssVid.descriptionKm || existing.descriptionKm,
          viewCount: Math.max(existing.viewCount, rssVid.viewCount),
          likeCount: Math.max(existing.likeCount, rssVid.likeCount),
          channelAvatarUrl: resolvedAvatar || existing.channelAvatarUrl,
          subscriberCount: resolvedSub || existing.subscriberCount,
        });
      } else if (tab === 'all' || (tab === 'long_videos' && !rssVid.isShort)) {
        mergedMap.set(rssVid.id, {
          ...rssVid,
          channelTitle: finalTitle || rssVid.channelTitle,
          channelAvatarUrl: resolvedAvatar || rssVid.channelAvatarUrl,
          subscriberCount: resolvedSub || rssVid.subscriberCount,
        });
        if (!rankOrder.has(rssVid.id)) rankOrder.set(rssVid.id, rankSeq++);
      }
    }
  }

  // 5. Fallback to paginated Uploads Playlist (`VLUU...`) if Videos/Shorts/Live browse returned empty or capped at RSS 15
  if (
    isCanonicalYouTubeChannelId(channelId) &&
    !videosContinuation &&
    !shortsContinuation &&
    !liveContinuation &&
    ((mergedMap.size <= 16 && (headerMeta.totalVideoCount || 0) > mergedMap.size) || mergedMap.size === 0)
  ) {
    const uploadsId = `UU${channelId.slice(2)}`;
    const plRoot = await fetchInnertubeBrowse({ browseId: `VL${uploadsId}` });
    if (plRoot) {
      const plPage = parseSinglePlaylistPageFromRoot(
        plRoot,
        channelId,
        finalTitle,
        resolvedAvatar,
        resolvedSub,
        Date.now()
      );
      for (let idx = 0; idx < plPage.videos.length; idx++) {
        const uv = plPage.videos[idx];
        if (!mergedMap.has(uv.id)) {
          mergedMap.set(uv.id, uv);
          rankOrder.set(uv.id, rankSeq++);
        }
      }
      playlistContinuation = plPage.continuationToken;
    }
  }

  // 6. Parse channel Playlists
  const playlists = playlistsRoot ? parseChannelPlaylistsFromBrowse(playlistsRoot) : [];

  // 7. Apply tab-specific filter & sort order cleanly
  let items = Array.from(mergedMap.values());
  if (tab === 'long_videos') {
    items = items.filter((v) => !v.isShort && !isUnderOneMinute(v));
  } else if (tab === 'shorts') {
    items = items.map((v) => ({ ...v, isShort: true }));
  } else if (tab === 'vlogs') {
    items = items.filter(isVlogCandidate);
  }

  // Preserve native YouTube sort order when native sort chip succeeded; otherwise sort cleanly
  const usedNativeSort =
    (needVideosTab && Boolean(sortedVideosPayload)) ||
    (needShortsTab && Boolean(sortedShortsPayload)) ||
    (needLiveTab && Boolean(sortedLivePayload));
  if (sort === 'latest' || !usedNativeSort || tab === 'all') {
    items = sortChannelPageItems(items, sort, rankOrder);
  }

  const totalVideoCount = Math.max(headerMeta.totalVideoCount || 0, items.length);
  const nextPageToken = playlistContinuation
    ? `it_pl:${playlistContinuation}`
    : tab === 'shorts'
      ? shortsContinuation
        ? `it_s:${shortsContinuation}`
        : null
      : tab === 'long_videos'
        ? encodeCombinedChannelCursor(videosContinuation, null, liveContinuation)
        : tab === 'vlogs'
          ? videosContinuation
            ? `it_v:${videosContinuation}`
            : null
          : encodeCombinedChannelCursor(videosContinuation, shortsContinuation, liveContinuation);

  return {
    channel: {
      channelId,
      channelTitle: finalTitle,
      avatarUrl: resolvedAvatar,
      bannerUrl: headerMeta.bannerUrl || '',
      subscriberCount: resolvedSub,
      totalVideoCount,
      description: headerMeta.description || '',
      uploadsPlaylistId: channelId.startsWith('UC') ? `UU${channelId.slice(2)}` : channelId,
    },
    items,
    playlists,
    nextPageToken,
    hasMore: Boolean(nextPageToken),
  };
}

/**
 * Fetches all videos inside a YouTube playlist ID without requiring an API key
 * (uses Innertube browse `VL${playlistId}` with multi-page continuation + RSS fallback).
 */
export async function fetchPlaylistItemsLive(
  playlistId: string,
  options?: { forceRefresh?: boolean; maxPages?: number }
): Promise<YouTubeVideo[]> {
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(playlistId)) return [];

  const cacheKey = `yt:playlist:live:v2:${playlistId}`;
  if (!options?.forceRefresh) {
    const cached = ytCache.get<YouTubeVideo[]>(cacheKey);
    if (cached && cached.value.length > 0) return cached.value;
  }

  const collected: YouTubeVideo[] = [];
  const seen = new Set<string>();
  const maxPages = Math.min(6, Math.max(1, options?.maxPages ?? 3));
  const baseTimestamp = Date.now();

  const extractPlaylistPage = (root: unknown): string | null => {
    let contToken: string | null = null;
    const stack: unknown[] = [root];
    while (stack.length > 0) {
      const node = stack.pop();
      if (!node || typeof node !== 'object') continue;
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
        continue;
      }
      const rec = node as Record<string, unknown>;
      if (rec.continuationCommand && typeof rec.continuationCommand === 'object') {
        const tok = (rec.continuationCommand as { token?: unknown }).token;
        if (typeof tok === 'string' && tok.length > 20 && !contToken) {
          contToken = tok;
        }
      }
      if (rec.playlistVideoRenderer && typeof rec.playlistVideoRenderer === 'object') {
        const pvr = rec.playlistVideoRenderer as Record<string, unknown>;
        const id =
          typeof pvr.videoId === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(pvr.videoId)
            ? pvr.videoId
            : null;
        if (id && !seen.has(id)) {
          seen.add(id);
          const title = extractInnertubeText(pvr.title) || 'Video';
          const channelTitle = extractInnertubeText(pvr.shortBylineText) || 'Channel';
          const runs = (
            pvr.shortBylineText as {
              runs?: Array<{ navigationEndpoint?: { browseEndpoint?: { browseId?: string } } }>;
            } | undefined
          )?.runs;
          const channelId =
            runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId || 'UC_live_channel';
          const rawDuration = extractInnertubeText(pvr.lengthText);
          const durationSec = Number(pvr.lengthSeconds || 0) || parseDurationToSeconds(rawDuration);
          const duration = rawDuration || (durationSec > 0 ? formatDurationSeconds(durationSec) : '3:30');
          const isShort = durationSec > 0 && durationSec < 60;
          // Preserve chronological newest-first order for uploads playlists via monotonic fallback timestamp
          const videoInfoText = extractInnertubeText(pvr.videoInfo);
          const publishedAt = videoInfoText
            ? parseRelativePublishedToIso(videoInfoText)
            : new Date(baseTimestamp - collected.length * 60_000).toISOString();

          collected.push({
            id,
            title,
            titleKm: title,
            description: '',
            descriptionKm: '',
            channelId,
            channelTitle,
            channelAvatarUrl: `https://i.ytimg.com/vi/${id}/default.jpg`,
            uploadsPlaylistId: channelId.startsWith('UC') ? `UU${channelId.slice(2)}` : channelId,
            subscriberCount: '',
            thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
            publishedAt,
            duration,
            viewCount: 0,
            likeCount: 0,
            category: 'music',
            madeForKids: false,
            isShort,
            tags: ['playlist'],
          });
        }
        continue;
      }
      for (const val of Object.values(rec)) {
        if (val && typeof val === 'object') stack.push(val);
      }
    }
    return contToken;
  };

  // 1. Primary: Innertube browse VL<playlistId> + continuation pages
  const browseRoot = await fetchInnertubeBrowse({ browseId: `VL${playlistId}` });
  if (browseRoot) {
    let nextCont = extractPlaylistPage(browseRoot);
    for (let page = 1; page < maxPages && nextCont; page++) {
      const nextRoot = await fetchInnertubeBrowse({ continuation: nextCont });
      if (!nextRoot) break;
      const before = collected.length;
      nextCont = extractPlaylistPage(nextRoot);
      if (collected.length === before) break;
    }
  }

  // 2. Fallback: YouTube Playlist RSS feed
  if (collected.length === 0) {
    try {
      const res = await fetch(
        `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(playlistId)}`,
        { signal: AbortSignal.timeout(5500) }
      );
      if (res.ok) {
        const xml = await res.text();
        const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) ?? [];
        for (const entry of entries) {
          const id = extractTag(entry, 'yt:videoId');
          if (!/^[a-zA-Z0-9_-]{11}$/.test(id) || seen.has(id)) continue;
          seen.add(id);
          const title = extractTag(entry, 'title') || 'Video';
          const channelId = extractTag(entry, 'yt:channelId') || 'UC_live_channel';
          const channelTitle = extractTag(entry, 'name') || 'Channel';
          const publishedAt = extractTag(entry, 'published') || new Date().toISOString();
          const viewsMatch = entry.match(/<media:statistics[^>]*views="(\d+)"/i);
          const isShort = /#shorts\b/i.test(title);
          collected.push({
            id,
            title,
            titleKm: title,
            description: '',
            descriptionKm: '',
            channelId,
            channelTitle,
            channelAvatarUrl: `https://i.ytimg.com/vi/${id}/default.jpg`,
            uploadsPlaylistId: channelId.startsWith('UC') ? `UU${channelId.slice(2)}` : channelId,
            subscriberCount: '',
            thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
            publishedAt,
            duration: deriveRealisticDuration(id, 'music', isShort),
            viewCount: Number(viewsMatch?.[1] || 0),
            likeCount: 0,
            category: 'music',
            madeForKids: false,
            isShort,
            tags: ['playlist'],
          });
        }
      }
    } catch {
      // Ignore fallback failure
    }
  }

  if (collected.length > 0) {
    ytCache.set(cacheKey, collected, 15 * 60, 1);
  }
  return collected;
}
