export type Language = 'km' | 'en';

export type VideoCategory =
  | 'all'
  | 'music'
  | 'khmer_songs'
  | 'karaoke'
  | 'sports'
  | 'movies'
  | 'cartoons'
  | 'news'
  | 'gaming'
  | 'comedy'
  | 'tech'
  | 'education'
  | 'cambodia'
  | 'live'
  | 'kids';

export type QuotaBucketName = 'search_list' | 'videos_insert' | 'batch_stats' | 'general_units';

export type RatingState = 'like' | 'dislike' | 'none';

export interface YouTubeVideo {
  id: string;
  title: string;
  titleKm: string;
  description: string;
  descriptionKm: string;
  channelId: string;
  channelTitle: string;
  channelAvatarUrl: string;
  uploadsPlaylistId: string;
  subscriberCount: string;
  thumbnailUrl: string;
  publishedAt: string;
  duration: string;
  viewCount: number;
  likeCount: number;
  category: Exclude<VideoCategory, 'all'>;
  madeForKids: boolean;
  isShort?: boolean;
  tags: string[];
}

export interface QuotaBucketStatus {
  bucket: QuotaBucketName;
  labelEn: string;
  labelKm: string;
  used: number;
  limit: number;
  unitLabel: 'calls' | 'units';
  percent: number;
  circuitBreakerTripped: boolean;
}

export type YouTubeApiKeyStatus = 'active' | 'quota_exceeded' | 'error' | 'disabled';

export interface YouTubeApiKeySummary {
  id: string;
  label: string;
  maskedKey: string;
  status: YouTubeApiKeyStatus;
  lastErrorCode: number | null;
  lastErrorMessage: string;
  errorCount: number;
  requestCount: number;
  lastUsedAt: string | null;
  cooldownUntil: string | null;
  createdAt: string;
}

export type GeminiApiKeySource = 'env_primary' | 'env_fallback' | 'db_fallback';

export type GeminiApiKeyStatus = 'active' | 'quota_exceeded' | 'error' | 'disabled';

export interface GeminiApiKeySummary {
  id: string;
  source: GeminiApiKeySource;
  priority: number;
  label: string;
  maskedKey: string;
  status: GeminiApiKeyStatus;
  lastErrorCode: number | null;
  lastErrorMessage: string;
  errorCount: number;
  requestCount: number;
  dailyRequestCount: number;
  dailyUsageDate: string;
  lastUsedAt: string | null;
  cooldownUntil: string | null;
  createdAt: string;
}

export type VoiceAssistantPhase = 'idle' | 'listening' | 'thinking' | 'speaking';

export type VoiceAssistantNavigationTarget =
  | 'home'
  | 'shorts'
  | 'subscriptions'
  | 'playlists'
  | 'settings'
  | 'library'
  | 'back';

export type VoiceAssistantPlaybackAction =
  | 'play'
  | 'resume'
  | 'pause'
  | 'stop'
  | 'next'
  | 'previous'
  | 'play_video';

export type VoiceAssistantAction =
  | {
      type: 'search_content';
      query: string;
      autoPlayTopResult?: boolean;
    }
  | {
      type: 'control_media_playback';
      action: VoiceAssistantPlaybackAction;
      videoIndex?: number;
      videoTitleHint?: string;
    }
  | {
      type: 'navigate_app';
      destination: VoiceAssistantNavigationTarget;
    };

export interface VoiceAssistantAppContext {
  activeTab: string;
  activeChannelTitle?: string;
  activeVideoTitle?: string;
  isVideoPlaying?: boolean;
  isPlayerMinimized?: boolean;
  visibleVideoTitles?: string[];
}

export interface VoiceAssistantTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  searchQuery?: string;
  actions?: VoiceAssistantAction[];
  timestamp: string;
}

export interface VoiceAssistantApiResponse {
  ok: true;
  replyKhmer: string;
  searchQuery?: string;
  actions: VoiceAssistantAction[];
  keySource: GeminiApiKeySource;
  attempts: number;
}

export interface ServerQuotaLog {
  id: string;
  quotaDatePt: string;
  bucketName: QuotaBucketName;
  endpoint: string;
  unitsUsed: number;
  cacheHit: boolean;
  timestamp: string;
  source: 'youtube_data_api' | 'youtube_auto_feed' | 'cache' | 'fallback_catalog';
}

export interface QuotaSummaryResponse {
  quotaDatePt: string;
  resetTimeCambodia: string;
  nextResetInSeconds: number;
  isDst: boolean;
  autoFeedActive: boolean;
  circuitBreakerActive: boolean;
  manualCircuitBreaker: boolean;
  buckets: QuotaBucketStatus[];
  cacheStats: {
    hits: number;
    misses: number;
    hitRatePercent: number;
    activeKeys: number;
    estimatedUnitsSaved: number;
  };
  recentLogs: ServerQuotaLog[];
}

export interface WatchHistoryRecord {
  id: string;
  videoId: string;
  title: string;
  channelId: string;
  channelTitle: string;
  thumbnailUrl: string;
  duration: string;
  watchedAt: string;
}

export interface WatchLaterRecord {
  id: string;
  videoId: string;
  title: string;
  channelId: string;
  channelTitle: string;
  thumbnailUrl: string;
  duration: string;
  addedAt: string;
}

export interface SearchHistoryRecord {
  id: string;
  query: string;
  searchedAt: string;
}

export interface VideoCommentRecord {
  id: string;
  videoId: string;
  ownerId: string;
  authorName: string;
  content: string;
  createdAt: string;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  avatarUrl: string;
  role: 'user' | 'admin';
  language: Language;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlaylistRecord {
  id: string;
  ownerId: string;
  title: string;
  description: string;
  category: VideoCategory;
  coverImageUrl: string;
  isPublic: boolean;
  videoCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlaylistItemRecord {
  id: string;
  playlistId: string;
  ownerId: string;
  videoId: string;
  title: string;
  channelId: string;
  channelTitle: string;
  thumbnailUrl: string;
  duration: string;
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface VideoInteractionRecord {
  id: string;
  ownerId: string;
  videoId: string;
  videoTitle: string;
  channelId: string;
  rating: RatingState;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SubscriptionRecord {
  id: string;
  ownerId: string;
  channelId: string;
  channelTitle: string;
  channelAvatarUrl: string;
  subscriberCount: string;
  uploadsPlaylistId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FirestoreQuotaLogRecord {
  id: string;
  ownerId: string;
  quotaDatePt: string;
  bucketName: QuotaBucketName;
  endpoint: string;
  unitsUsed: number;
  cacheHit: boolean;
  createdAt?: unknown;
}

export type ChannelContentTab = 'all' | 'long_videos' | 'shorts' | 'vlogs' | 'playlists';

export type ChannelSortOrder = 'latest' | 'popular' | 'oldest';

export interface ChannelPlaylistItem {
  id: string;
  title: string;
  thumbnailUrl: string;
  videoCount: number;
  publishedAt?: string;
  videos?: YouTubeVideo[];
}

export interface ChannelMetadata {
  channelId: string;
  channelTitle: string;
  avatarUrl: string;
  bannerUrl?: string;
  subscriberCount: string;
  totalVideoCount: number;
  description?: string;
  uploadsPlaylistId: string;
}

export interface ChannelFullResponse {
  channel: ChannelMetadata;
  items: YouTubeVideo[];
  playlists: ChannelPlaylistItem[];
  nextPageToken?: string | null;
  hasMore: boolean;
  totalFetched: number;
  cacheHit: boolean;
  cacheKey: string;
  quotaLog?: ServerQuotaLog;
}
