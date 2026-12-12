import type { ChannelMetadata, ChannelPlaylistItem, VideoCategory, YouTubeVideo } from '../types.ts';
import { apiKeyManager } from './apiKeyManager.ts';

interface YouTubeSearchListResponse {
  nextPageToken?: string;
  items?: Array<{
    id?: { videoId?: string };
    snippet?: {
      title?: string;
      description?: string;
      channelId?: string;
      channelTitle?: string;
      publishedAt?: string;
      liveBroadcastContent?: string;
      thumbnails?: {
        maxres?: { url?: string };
        high?: { url?: string };
        medium?: { url?: string };
        default?: { url?: string };
      };
    };
  }>;
}

interface YouTubeVideosListResponse {
  nextPageToken?: string;
  items?: Array<{
    id?: string;
    snippet?: {
      title?: string;
      description?: string;
      channelId?: string;
      channelTitle?: string;
      publishedAt?: string;
      tags?: string[];
      liveBroadcastContent?: string;
      thumbnails?: {
        maxres?: { url?: string };
        high?: { url?: string };
        medium?: { url?: string };
        default?: { url?: string };
      };
    };
    contentDetails?: {
      duration?: string;
    };
    statistics?: {
      viewCount?: string;
      likeCount?: string;
    };
    status?: {
      madeForKids?: boolean;
    };
  }>;
}

interface YouTubeChannelsListResponse {
  items?: Array<{
    id?: string;
    snippet?: {
      title?: string;
      description?: string;
      thumbnails?: {
        high?: { url?: string };
        medium?: { url?: string };
        default?: { url?: string };
      };
    };
    contentDetails?: {
      relatedPlaylists?: {
        uploads?: string;
      };
    };
    statistics?: {
      subscriberCount?: string;
      videoCount?: string;
      hiddenSubscriberCount?: boolean;
    };
    brandingSettings?: {
      image?: {
        bannerExternalUrl?: string;
      };
    };
  }>;
}

interface YouTubePlaylistItemsListResponse {
  nextPageToken?: string;
  items?: Array<{
    snippet?: {
      resourceId?: {
        videoId?: string;
      };
    };
    contentDetails?: {
      videoId?: string;
    };
  }>;
}

interface YouTubePlaylistsListResponse {
  nextPageToken?: string;
  items?: Array<{
    id?: string;
    snippet?: {
      title?: string;
      publishedAt?: string;
      thumbnails?: {
        maxres?: { url?: string };
        high?: { url?: string };
        medium?: { url?: string };
        default?: { url?: string };
      };
    };
    contentDetails?: {
      itemCount?: number;
    };
  }>;
}

export interface ChannelStatsSnapshot {
  subscriberCount: string;
  avatarUrl: string;
}

const CATEGORY_TO_YOUTUBE_ID: Partial<Record<Exclude<VideoCategory, 'all'>, string>> = {
  music: '10',
  khmer_songs: '10',
  karaoke: '10',
  news: '25',
  gaming: '20',
  sports: '17',
  kun_khmer: '17',
  football: '17',
  movies: '24',
  drama: '24',
  khmer_drama: '24',
  dubbed_drama: '24',
  cartoons: '1',
  comedy: '23',
  tech: '28',
  food: '26',
  travel: '19',
  education: '27',
};

const CATEGORY_SEARCH_HINTS: Record<VideoCategory, string> = {
  all: 'ចម្រៀងខ្មែរថ្មីៗ ព័ត៌មានកម្ពុជា trending new 2026',
  trending: 'កំពុងល្បី នៅកម្ពុជា trending cambodia',
  khmer_songs: 'ចម្រៀងខ្មែរ ថ្មីៗ khmer song mv 2026',
  kun_khmer: 'ការប្រកួតគុនខ្មែរ ថ្មីៗ kun khmer full match',
  khmer_drama: 'រឿងភាគខ្មែរ ពេញរឿង full',
  dubbed_drama: 'រឿងភាគចិន ថៃ និយាយខ្មែរ ពេញរឿង',
  drama: 'រឿងភាគខ្មែរ ពេញរឿង full',
  karaoke: 'ខារ៉ាអូខេ ចម្រៀងខ្មែរ ភ្លេងសុទ្ធ Khmer Karaoke popular',
  music: 'Top global music hits lofi chill',
  news: 'ព័ត៌មានខ្មែរ ថ្មីៗ ថ្ងៃនេះ cambodia news today',
  gaming: 'Gaming gameplay trailer mobile legends pubg khmer',
  football: 'Cambodia Premier League football match highlights',
  sports: 'Cambodia Premier League football match highlights',
  movies: 'ភាពយន្ត និយាយខ្មែរ រឿងកុនខ្មែរ សម្រាយរឿង full movie',
  cartoons: 'វីដេអូតុក្កតា និយាយខ្មែរ full episode',
  comedy: 'វីដេអូកំប្លែងខ្មែរ ផ្ទុះសំណើច khmer comedy',
  tech: 'Tech smartphone review khmer',
  food: 'Phnom Penh street food ម្ហូបខ្មែរ',
  travel: 'Cambodia travel Angkor Wat ទេសចរណ៍ខ្មែរ',
  live: 'live radio music news stream 24/7',
  cambodia: 'Cambodia travel Angkor Wat ទេសចរណ៍ខ្មែរ',
  education: 'Podcast ខ្មែរ ចែករំលែកចំណេះដឹង',
  kids: 'វីដេអូតុក្កតា និយាយខ្មែរ full episode',
};

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .trim();
}

export function formatSubscriberCountCompact(raw: number | string | undefined): string {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num <= 0) return '';
  if (num >= 1_000_000_000) return `${(num / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}B`;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(Math.floor(num));
}

export function formatIso8601Duration(iso?: string, liveBroadcastContent?: string): string {
  if (liveBroadcastContent === 'live') return 'LIVE';
  if (!iso) return '';
  const match = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!match) return '';
  const hours = Number(match[1] || 0);
  const mins = Number(match[2] || 0);
  const secs = Number(match[3] || 0);
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function parseIsoDurationSeconds(iso?: string): number {
  if (!iso) return 0;
  const match = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!match) return 0;
  return Number(match[1] || 0) * 3600 + Number(match[2] || 0) * 60 + Number(match[3] || 0);
}

/**
 * Batch-fetches authentic subscriber counts and channel avatars via YouTube Data API v3
 * `channels.list` (only 1 quota unit for up to 50 channels).
 */
export async function fetchChannelStatsViaDataApi(
  channelIds: string[]
): Promise<Map<string, ChannelStatsSnapshot>> {
  const result = new Map<string, ChannelStatsSnapshot>();
  if (!apiKeyManager.hasActiveKeys() || channelIds.length === 0) return result;

  const validIds = Array.from(
    new Set(channelIds.filter((id) => /^UC[a-zA-Z0-9_-]{18,32}$/.test(id)))
  ).slice(0, 50);
  if (validIds.length === 0) return result;

  const apiRes = await apiKeyManager.executeWithYouTubeApiKey<YouTubeChannelsListResponse>(
    'channels',
    {
      part: 'snippet,statistics',
      id: validIds.join(','),
      maxResults: '50',
    }
  );

  if (!apiRes.ok || !Array.isArray(apiRes.data.items)) return result;

  for (const ch of apiRes.data.items) {
    const id = ch.id?.trim();
    if (!id) continue;
    const subCount = ch.statistics?.hiddenSubscriberCount
      ? ''
      : formatSubscriberCountCompact(ch.statistics?.subscriberCount);
    const avatarUrl =
      ch.snippet?.thumbnails?.medium?.url ||
      ch.snippet?.thumbnails?.default?.url ||
      ch.snippet?.thumbnails?.high?.url ||
      '';
    result.set(id, { subscriberCount: subCount, avatarUrl });
  }

  return result;
}

function mapVideoResource(
  item: NonNullable<YouTubeVideosListResponse['items']>[number],
  fallbackCategory: Exclude<VideoCategory, 'all'>
): YouTubeVideo | null {
  const id = item.id?.trim();
  if (!id || !/^[a-zA-Z0-9_-]{6,32}$/.test(id)) return null;

  const snippet = item.snippet;
  const title = decodeHtmlEntities(snippet?.title || 'Video');
  const description = decodeHtmlEntities(snippet?.description || '').slice(0, 500);
  const channelId = snippet?.channelId || `UC_${id}`;
  const channelTitle = decodeHtmlEntities(snippet?.channelTitle || 'Channel');
  const thumbs = snippet?.thumbnails;
  const thumbnailUrl =
    thumbs?.high?.url ||
    thumbs?.medium?.url ||
    thumbs?.default?.url ||
    `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

  const duration = formatIso8601Duration(
    item.contentDetails?.duration,
    snippet?.liveBroadcastContent
  );
  const durationSec = parseIsoDurationSeconds(item.contentDetails?.duration);

  const isShort =
    duration !== '' && duration !== 'LIVE' && durationSec > 0 && durationSec < 60;

  return {
    id,
    title,
    titleKm: title,
    description,
    descriptionKm: description,
    channelId,
    channelTitle,
    channelAvatarUrl: `https://i.ytimg.com/vi/${id}/default.jpg`,
    uploadsPlaylistId: channelId.startsWith('UC') ? `UU${channelId.slice(2)}` : `UU_${id}`,
    subscriberCount: '',
    thumbnailUrl,
    publishedAt: snippet?.publishedAt || new Date().toISOString(),
    duration,
    viewCount: Number(item.statistics?.viewCount || 0),
    likeCount: Number(item.statistics?.likeCount || 0),
    category: fallbackCategory,
    madeForKids: Boolean(item.status?.madeForKids),
    isShort,
    tags: Array.isArray(snippet?.tags) ? snippet.tags.slice(0, 12) : [fallbackCategory],
  };
}

export async function fetchVideosByIdsViaDataApi(
  ids: string[],
  fallbackCategory: Exclude<VideoCategory, 'all'> = 'music'
): Promise<{ items: YouTubeVideo[]; keyMasked?: string } | null> {
  if (!apiKeyManager.hasActiveKeys() || ids.length === 0) return null;

  const result = await apiKeyManager.executeWithYouTubeApiKey<YouTubeVideosListResponse>(
    'videos',
    {
      part: 'snippet,contentDetails,statistics,status',
      id: ids.slice(0, 50).join(','),
    }
  );

  if (!result.ok) return null;

  const mapped: YouTubeVideo[] = [];
  for (const item of result.data.items ?? []) {
    const v = mapVideoResource(item, fallbackCategory);
    if (v) mapped.push(v);
  }
  return { items: mapped, keyMasked: result.maskedKey };
}

export async function searchVideosViaDataApi(options: {
  query: string;
  category: VideoCategory;
  pageToken?: string;
  maxResults?: number;
  order?: 'relevance' | 'date' | 'viewCount';
  videoDuration?: 'any' | 'short' | 'medium' | 'long';
  publishedAfter?: string;
  forceSearch?: boolean;
}): Promise<{
  items: YouTubeVideo[];
  nextPageToken?: string;
  keyMasked: string;
} | null> {
  if (!apiKeyManager.hasActiveKeys()) {
    return null;
  }

  const maxResults = Math.min(50, Math.max(10, options.maxResults ?? 50));
  const targetCategory: Exclude<VideoCategory, 'all'> =
    options.category === 'all' ? 'music' : options.category;
  const trimmedQuery = options.query.normalize('NFC').trim();

  // Case 1: Browsing All or Trending (Region KH) without a search query -> use videos.list chart=mostPopular (1 quota unit)
  if (
    !options.forceSearch &&
    !trimmedQuery &&
    (options.category === 'all' || options.category === 'trending')
  ) {
    const ytCategoryId = undefined;
    const params: Record<string, string> = {
      part: 'snippet,contentDetails,statistics,status',
      chart: 'mostPopular',
      regionCode: 'KH',
      maxResults: String(maxResults),
    };
    if (ytCategoryId) params.videoCategoryId = ytCategoryId;
    if (options.pageToken && options.pageToken !== 'first') {
      params.pageToken = options.pageToken;
    }

    let popularRes = await apiKeyManager.executeWithYouTubeApiKey<YouTubeVideosListResponse>(
      'videos',
      params
    );

    if (popularRes.ok && (!popularRes.data.items || popularRes.data.items.length === 0)) {
      popularRes = await apiKeyManager.executeWithYouTubeApiKey<YouTubeVideosListResponse>(
        'videos',
        { ...params, regionCode: 'US' }
      );
    }

    if (popularRes.ok && popularRes.data.items && popularRes.data.items.length > 0) {
      const mapped = popularRes.data.items
        .map((item) => mapVideoResource(item, targetCategory))
        .filter((v): v is YouTubeVideo => Boolean(v));

      if (mapped.length > 0) {
        return {
          items: mapped,
          nextPageToken: popularRes.data.nextPageToken,
          keyMasked: popularRes.maskedKey,
        };
      }
    }
  }

  // Case 2: Keyword search, Latest/Trending discovery, or Shorts search
  const normalizedTerm = (trimmedQuery || CATEGORY_SEARCH_HINTS[options.category]).normalize('NFC');
  const searchParams: Record<string, string> = {
    part: 'snippet',
    type: 'video',
    videoEmbeddable: 'true',
    safeSearch: 'moderate',
    maxResults: String(maxResults),
    q: normalizedTerm,
  };

  if (/[\u1780-\u17FF]/.test(normalizedTerm)) {
    searchParams.relevanceLanguage = 'km';
    searchParams.regionCode = 'KH';
  } else if (/[\u0E00-\u0E7F]/.test(normalizedTerm)) {
    searchParams.relevanceLanguage = 'th';
    searchParams.regionCode = 'TH';
  } else if (/[\u0E80-\u0EFF]/.test(normalizedTerm)) {
    searchParams.relevanceLanguage = 'lo';
    searchParams.regionCode = 'LA';
  } else if (/[\u3040-\u30FF]/.test(normalizedTerm)) {
    searchParams.relevanceLanguage = 'ja';
    searchParams.regionCode = 'JP';
  } else if (/[\uAC00-\uD7AF\u1100-\u11FF]/.test(normalizedTerm)) {
    searchParams.relevanceLanguage = 'ko';
    searchParams.regionCode = 'KR';
  } else if (/[\u4E00-\u9FFF]/.test(normalizedTerm)) {
    searchParams.relevanceLanguage = 'zh-Hans';
    searchParams.regionCode = 'TW';
  } else if (/[\u0600-\u06FF]/.test(normalizedTerm)) {
    searchParams.relevanceLanguage = 'ar';
    searchParams.regionCode = 'AE';
  } else if (/[\u0400-\u04FF]/.test(normalizedTerm)) {
    searchParams.relevanceLanguage = 'ru';
    searchParams.regionCode = 'RU';
  } else if (/[ăâđêôơưàáạảãằắặẳẵầấậẩẫèéẹẻẽềếệểễìíịỉĩòóọỏõồốộổỗờớợởỡùúụủũừứựửữỳýỵỷỹ]/i.test(normalizedTerm)) {
    searchParams.relevanceLanguage = 'vi';
    searchParams.regionCode = 'VN';
  }

  if (options.order) {
    searchParams.order = options.order;
  }
  if (options.videoDuration && options.videoDuration !== 'any') {
    searchParams.videoDuration = options.videoDuration;
  }
  if (options.publishedAfter) {
    searchParams.publishedAfter = options.publishedAfter;
  }
  if (options.category === 'live' && !trimmedQuery) {
    searchParams.eventType = 'live';
  }
  if (options.pageToken && options.pageToken !== 'first') {
    searchParams.pageToken = options.pageToken;
  }

  const searchRes = await apiKeyManager.executeWithYouTubeApiKey<YouTubeSearchListResponse>(
    'search',
    searchParams
  );

  if (!searchRes.ok || !searchRes.data.items) {
    return null;
  }

  const videoIds = searchRes.data.items
    .map((item) => item.id?.videoId?.trim() || '')
    .filter((id) => /^[a-zA-Z0-9_-]{6,32}$/.test(id));

  if (videoIds.length === 0) {
    return {
      items: [],
      nextPageToken: searchRes.data.nextPageToken,
      keyMasked: searchRes.maskedKey,
    };
  }

  // Batch enrich statistics + duration in 1 unit call
  const enriched = await fetchVideosByIdsViaDataApi(videoIds, targetCategory);
  if (enriched && enriched.items.length > 0) {
    return {
      items: enriched.items,
      nextPageToken: searchRes.data.nextPageToken,
      keyMasked: searchRes.maskedKey,
    };
  }

  const snippetMapped: YouTubeVideo[] = [];
  for (const item of searchRes.data.items) {
    const id = item.id?.videoId?.trim();
    if (!id) continue;
    const title = decodeHtmlEntities(item.snippet?.title || 'Video');
    const desc = decodeHtmlEntities(item.snippet?.description || '');
    const channelId = item.snippet?.channelId || `UC_${id}`;
    snippetMapped.push({
      id,
      title,
      titleKm: title,
      description: desc,
      descriptionKm: desc,
      channelId,
      channelTitle: decodeHtmlEntities(item.snippet?.channelTitle || 'Channel'),
      channelAvatarUrl: `https://i.ytimg.com/vi/${id}/default.jpg`,
      uploadsPlaylistId: channelId.startsWith('UC') ? `UU${channelId.slice(2)}` : `UU_${id}`,
      subscriberCount: '',
      thumbnailUrl:
        item.snippet?.thumbnails?.high?.url ||
        item.snippet?.thumbnails?.medium?.url ||
        `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      publishedAt: item.snippet?.publishedAt || new Date().toISOString(),
      duration: item.snippet?.liveBroadcastContent === 'live' ? 'LIVE' : '',
      viewCount: 0,
      likeCount: 0,
      category: targetCategory,
      madeForKids: false,
      isShort: options.videoDuration === 'short' || /#shorts\b/i.test(title),
      tags: [targetCategory],
    });
  }

  return {
    items: snippetMapped,
    nextPageToken: searchRes.data.nextPageToken,
    keyMasked: searchRes.maskedKey,
  };
}

export async function fetchChannelUploadsViaDataApi(
  rawChannelId: string,
  options?: { pageToken?: string; maxPages?: number }
): Promise<{
  channel: ChannelMetadata | null;
  items: YouTubeVideo[];
  playlists: ChannelPlaylistItem[];
  nextPageToken: string | null;
  hasMore: boolean;
  keyMasked: string;
} | null> {
  const trimmedId = rawChannelId.trim();
  const isHandle = /^@[a-zA-Z0-9._-]{2,80}$/.test(trimmedId);
  const isCanonicalUc = /^UC[a-zA-Z0-9_-]{18,32}$/.test(trimmedId);
  if (!apiKeyManager.hasActiveKeys() || (!isCanonicalUc && !isHandle)) {
    return null;
  }

  let channelId = trimmedId;
  let channelMeta: ChannelMetadata | null = null;
  let uploadsPlaylistId = isCanonicalUc ? `UU${trimmedId.slice(2)}` : '';
  let keyMasked = '';

  // 1. Fetch authentic channel metadata on page 1 (or resolve @handle to UC... & uploads playlist ID)
  if (!options?.pageToken || isHandle) {
    const chParams: Record<string, string> = {
      part: 'snippet,statistics,contentDetails,brandingSettings',
      maxResults: '1',
    };
    if (isHandle) {
      chParams.forHandle = trimmedId;
    } else {
      chParams.id = trimmedId;
    }
    const chRes = await apiKeyManager.executeWithYouTubeApiKey<YouTubeChannelsListResponse>(
      'channels',
      chParams
    );
    if (chRes.ok) {
      keyMasked = chRes.maskedKey;
      const ch = chRes.data.items?.[0];
      if (ch) {
        if (typeof ch.id === 'string' && /^UC[a-zA-Z0-9_-]{18,32}$/.test(ch.id)) {
          channelId = ch.id;
        }
        uploadsPlaylistId =
          ch.contentDetails?.relatedPlaylists?.uploads ||
          (channelId.startsWith('UC') ? `UU${channelId.slice(2)}` : uploadsPlaylistId);
        channelMeta = {
          channelId,
          channelTitle: decodeHtmlEntities(ch.snippet?.title || 'Channel'),
          avatarUrl:
            ch.snippet?.thumbnails?.high?.url ||
            ch.snippet?.thumbnails?.medium?.url ||
            ch.snippet?.thumbnails?.default?.url ||
            '',
          bannerUrl: ch.brandingSettings?.image?.bannerExternalUrl || '',
          subscriberCount: ch.statistics?.hiddenSubscriberCount
            ? ''
            : formatSubscriberCountCompact(ch.statistics?.subscriberCount),
          totalVideoCount: Math.max(0, Number(ch.statistics?.videoCount || 0)),
          description: decodeHtmlEntities(ch.snippet?.description || '').slice(0, 400),
          uploadsPlaylistId,
        };
      }
    }
  }

  if (!uploadsPlaylistId) {
    return null;
  }

  // 2. Paginate the channel's complete uploads playlist (50 videos/page, 1 unit/page) for fast background & infinite scroll
  const maxPages = Math.min(5, Math.max(1, options?.maxPages ?? 1));
  const videoIds: string[] = [];
  const seenIds = new Set<string>();
  let cursorToken: string | undefined = options?.pageToken;
  let nextPageToken: string | null = null;

  for (let page = 0; page < maxPages; page++) {
    const params: Record<string, string> = {
      part: 'contentDetails',
      playlistId: uploadsPlaylistId,
      maxResults: '50',
    };
    if (cursorToken) {
      params.pageToken = cursorToken;
    }

    const plRes = await apiKeyManager.executeWithYouTubeApiKey<YouTubePlaylistItemsListResponse>(
      'playlistItems',
      params
    );
    if (!plRes.ok || !Array.isArray(plRes.data.items)) {
      if (page === 0) break;
      break;
    }
    keyMasked = plRes.maskedKey;

    for (const item of plRes.data.items) {
      const vid = (item.contentDetails?.videoId || item.snippet?.resourceId?.videoId || '').trim();
      if (/^[a-zA-Z0-9_-]{6,32}$/.test(vid) && !seenIds.has(vid)) {
        seenIds.add(vid);
        videoIds.push(vid);
      }
    }

    nextPageToken = plRes.data.nextPageToken || null;
    if (!nextPageToken) break;
    cursorToken = nextPageToken;
  }

  // Fallback to channel search if uploads playlist returned 0
  if (videoIds.length === 0 && !options?.pageToken) {
    const searchRes = await apiKeyManager.executeWithYouTubeApiKey<YouTubeSearchListResponse>(
      'search',
      {
        part: 'snippet',
        channelId,
        type: 'video',
        order: 'date',
        maxResults: '50',
      }
    );
    if (searchRes.ok && Array.isArray(searchRes.data.items)) {
      keyMasked = searchRes.maskedKey;
      for (const item of searchRes.data.items) {
        const vid = item.id?.videoId?.trim() || '';
        if (/^[a-zA-Z0-9_-]{6,32}$/.test(vid) && !seenIds.has(vid)) {
          seenIds.add(vid);
          videoIds.push(vid);
        }
      }
      nextPageToken = searchRes.data.nextPageToken || null;
    }
  }

  // 3. Batch-enrich every video ID in chunks of 50 (preserving durations, Shorts <60s, views, likes)
  const enrichedItems: YouTubeVideo[] = [];
  for (let i = 0; i < videoIds.length; i += 50) {
    const chunk = videoIds.slice(i, i + 50);
    const enriched = await fetchVideosByIdsViaDataApi(chunk, 'music');
    if (enriched?.items) {
      for (const v of enriched.items) {
        enrichedItems.push({
          ...v,
          channelAvatarUrl: channelMeta?.avatarUrl || v.channelAvatarUrl,
          subscriberCount: channelMeta?.subscriberCount || v.subscriberCount,
        });
      }
    }
  }

  // 4. Fetch channel playlists on initial load (page 1)
  const playlists: ChannelPlaylistItem[] = [];
  if (!options?.pageToken) {
    const plsRes = await apiKeyManager.executeWithYouTubeApiKey<YouTubePlaylistsListResponse>(
      'playlists',
      {
        part: 'snippet,contentDetails',
        channelId,
        maxResults: '50',
      }
    );
    if (plsRes.ok && Array.isArray(plsRes.data.items)) {
      for (const pl of plsRes.data.items) {
        const pid = pl.id?.trim();
        if (!pid) continue;
        const thumbs = pl.snippet?.thumbnails;
        playlists.push({
          id: pid,
          title: decodeHtmlEntities(pl.snippet?.title || 'Playlist'),
          thumbnailUrl:
            thumbs?.high?.url || thumbs?.medium?.url || thumbs?.default?.url || '',
          videoCount: Math.max(0, Number(pl.contentDetails?.itemCount || 0)),
          publishedAt: pl.snippet?.publishedAt,
        });
      }
    }
  }

  if (enrichedItems.length === 0 && !channelMeta) {
    return null;
  }

  return {
    channel: channelMeta,
    items: enrichedItems,
    playlists,
    nextPageToken,
    hasMore: Boolean(nextPageToken),
    keyMasked,
  };
}

export async function fetchPlaylistItemsViaDataApi(
  playlistId: string
): Promise<YouTubeVideo[] | null> {
  if (!apiKeyManager.hasActiveKeys() || !/^[a-zA-Z0-9_-]{8,64}$/.test(playlistId)) {
    return null;
  }

  const videoIds: string[] = [];
  const seen = new Set<string>();
  let pageToken: string | undefined;

  for (let page = 0; page < 3; page++) {
    const params: Record<string, string> = {
      part: 'contentDetails',
      playlistId,
      maxResults: '50',
    };
    if (pageToken) params.pageToken = pageToken;

    const res = await apiKeyManager.executeWithYouTubeApiKey<YouTubePlaylistItemsListResponse>(
      'playlistItems',
      params
    );
    if (!res.ok || !Array.isArray(res.data.items)) break;

    for (const item of res.data.items) {
      const vid = (item.contentDetails?.videoId || item.snippet?.resourceId?.videoId || '').trim();
      if (/^[a-zA-Z0-9_-]{6,32}$/.test(vid) && !seen.has(vid)) {
        seen.add(vid);
        videoIds.push(vid);
      }
    }
    pageToken = res.data.nextPageToken;
    if (!pageToken) break;
  }

  if (videoIds.length === 0) return [];

  const collected: YouTubeVideo[] = [];
  for (let i = 0; i < videoIds.length; i += 50) {
    const chunk = videoIds.slice(i, i + 50);
    const enriched = await fetchVideosByIdsViaDataApi(chunk, 'music');
    if (enriched?.items) collected.push(...enriched.items);
  }
  return collected;
}

export async function fetchVideoChannelSnippetsViaDataApi(
  videoIds: string[]
): Promise<Map<string, { channelId: string; channelTitle: string }>> {
  const result = new Map<string, { channelId: string; channelTitle: string }>();
  if (!apiKeyManager.hasActiveKeys()) return result;

  const unique = Array.from(
    new Set(videoIds.filter((id) => /^[a-zA-Z0-9_-]{11}$/.test(id)))
  );
  if (unique.length === 0) return result;

  for (let i = 0; i < unique.length; i += 50) {
    const chunk = unique.slice(i, i + 50);
    const res = await apiKeyManager.executeWithYouTubeApiKey<YouTubeVideosListResponse>('videos', {
      part: 'snippet',
      id: chunk.join(','),
      maxResults: '50',
    });
    if (!res.ok || !Array.isArray(res.data.items)) continue;
    for (const item of res.data.items) {
      const vid = item.id?.trim();
      const channelId = item.snippet?.channelId?.trim() || '';
      const channelTitle = decodeHtmlEntities(item.snippet?.channelTitle || '').trim();
      if (vid && channelTitle) {
        result.set(vid, { channelId, channelTitle });
      }
    }
  }

  return result;
}

