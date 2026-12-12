import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Clock,
  Download,
  Flame,
  FolderPlus,
  Home,
  Info,
  ListVideo,
  Loader2,
  Menu,
  Mic,
  MicOff,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Sun,
  Tv,
  WifiOff,
  X,
} from 'lucide-react';
import { ChannelPageView } from './components/ChannelPageView.tsx';
import { LanguageFlagSwitch } from './components/FlagIcon.tsx';
import { HomePlaybackWidget } from './components/HomePlaybackWidget.tsx';
import { LibraryView } from './components/LibraryView.tsx';
import {
  NotificationBellButton,
  PersistentNotificationDock,
} from './components/NotificationBellCenter.tsx';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton.tsx';
import { PlaylistsView } from './components/PlaylistsView.tsx';
import { ShortsPlayerView } from './components/ShortsPlayerView.tsx';
import { SubscriptionsView } from './components/SubscriptionsView.tsx';
import { VideoCard, type ChannelNavigationTarget } from './components/VideoCard.tsx';
import { VideoPlayerView } from './components/VideoPlayerView.tsx';
import { VideoThumbnail } from './components/VideoThumbnail.tsx';
import { TRENDING_SEARCH_KEYWORDS, rankBilingualSuggestions } from './config/trendingKeywords.ts';
import { useOnlineStatus } from './hooks/useOnlineStatus.ts';
import { useStatusBarTheme } from './hooks/useStatusBarTheme.ts';
import { useVoiceSearch, type VoiceSearchErrorCode } from './hooks/useVoiceSearch.ts';
import {
  addLocalPlaylistItem,
  addToWatchLater,
  captureClientSearchKeyword,
  clearClientChannelCache,
  clearClientFeedCache,
  clearSearchHistory,
  clearWatchHistory,
  createLocalPlaylist,
  fetchChannelUploads,
  fetchLocalState,
  fetchSearchSuggestions,
  fetchShortsPage,
  fetchVideoById,
  fetchYouTubePlaylistItems,
  getLocalAutocompleteSuggestions,
  getOrCreateClientUserKey,
  isRegularLongFormVideo,
  isVideoShortUnderOneMinute,
  proxySubscribeChannel,
  proxyUnsubscribeChannel,
  proxyVideoRating,
  recordSearchHistory,
  recordWatchHistory,
  removeFromWatchLater,
  removeLocalSubscription,
  removeSearchHistoryItem,
  removeWatchHistoryItem,
  resolveApiUrl,
  saveLocalInteraction,
  saveLocalSubscription,
  searchVideos,
  stripZeroWidth,
} from './lib/api.ts';
import {
  getPersonalizedInterestKeywords,
  recordLikeInterest,
  recordSearchInterest,
  recordSubscribeInterest,
  recordWatchInterest,
} from './lib/interestTracker.ts';
import {
  addPersistentNotification,
  syncChannelUploadNotifications,
} from './lib/notificationAlerts.ts';
import { useOfflineDownloads } from './lib/offlineDownloads.ts';
import { startOfflineQueueAutoSync } from './lib/offlineQueue.ts';
import { lockAppToPortrait } from './lib/orientationLock.ts';
import {
  consumeAndroidPendingDeepLink,
  parseCamTubeDeepLink,
  readDeepLinkFromLocation,
  subscribeCapacitorAppUrlOpen,
} from './lib/deepLinks.ts';
import {
  consumeAndroidPendingShare,
  parseIncomingSharePayload,
  readPwaShareFromLocation,
  type IncomingSharePayload,
} from './lib/shareTarget.ts';
import { clearWatchProgress } from './lib/watchProgress.ts';
import { CATEGORY_LABELS, formatCompactNumber, HOME_CATEGORY_CHIPS, t } from './lib/i18n.ts';
import type {
  ChannelContentTab,
  ChannelMetadata,
  ChannelPlaylistItem,
  ChannelSortOrder,
  Language,
  PlaylistRecord,
  RatingState,
  SearchHistoryRecord,
  SubscriptionRecord,
  VideoCategory,
  VideoInteractionRecord,
  WatchHistoryRecord,
  WatchLaterRecord,
  YouTubeVideo,
} from './types.ts';

type ActiveTab = 'home' | 'shorts' | 'subscriptions' | 'playlists' | 'you';

interface ChannelReturnSnapshot {
  activeTab: ActiveTab;
  wasFullWatchOpen: boolean;
  previousChannel: ChannelNavigationTarget | null;
}

const CHANNEL_NOTIFY_STORAGE_KEY = 'camtube_channel_notifications_v1';

const AUTOPLAY_STORAGE_KEY = 'camtube_autoplay';
const LEGACY_AUTOPLAY_STORAGE_KEY = 'khmtube_autoplay';
const BGPLAY_STORAGE_KEY = 'camtube_bg_play';
const THEME_STORAGE_KEY = 'camtube_theme';
const LEGACY_THEME_STORAGE_KEY = 'khmtube_theme';

export default function App() {
  const [lang, setLang] = useState<Language>('km');
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved =
        window.localStorage.getItem(THEME_STORAGE_KEY) ??
        window.localStorage.getItem(LEGACY_THEME_STORAGE_KEY);
      return saved === null ? true : saved === 'dark';
    } catch {
      return true;
    }
  });
  const [autoPlay, setAutoPlay] = useState<boolean>(() => {
    try {
      const saved =
        window.localStorage.getItem(AUTOPLAY_STORAGE_KEY) ??
        window.localStorage.getItem(LEGACY_AUTOPLAY_STORAGE_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [backgroundPlay, setBackgroundPlay] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem(BGPLAY_STORAGE_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [activeTab, setActiveTab] = useState<ActiveTab>('home');
  const [playlistsSection, setPlaylistsSection] = useState<'playlists' | 'offline'>('playlists');
  const [playlistsSectionTick, setPlaylistsSectionTick] = useState<number>(0);
  const [sidebarExpanded, setSidebarExpanded] = useState<boolean>(true);
  const isOnline = useOnlineStatus();
  const offlineDownloads = useOfflineDownloads();

  // Home Feed, Dynamic JSON Keywords, Channel Filter, Infinite Scroll & Pull-to-Refresh State
  const [searchInput, setSearchInput] = useState('');
  const [committedQuery, setCommittedQuery] = useState('');
  const [category, setCategory] = useState<VideoCategory>('all');
  const [activeChannelFilter, setActiveChannelFilter] = useState<ChannelNavigationTarget | null>(
    null
  );
  const [channelMeta, setChannelMeta] = useState<ChannelMetadata | null>(null);
  const [channelVideos, setChannelVideos] = useState<YouTubeVideo[]>([]);
  const [channelPlaylists, setChannelPlaylists] = useState<ChannelPlaylistItem[]>([]);
  const [channelTab, setChannelTab] = useState<ChannelContentTab>('all');
  const [channelSort, setChannelSort] = useState<ChannelSortOrder>('latest');
  const [channelNextPageToken, setChannelNextPageToken] = useState<string | null>(null);
  const [channelHasMore, setChannelHasMore] = useState(false);
  const [loadingChannel, setLoadingChannel] = useState(false);
  const [loadingMoreChannel, setLoadingMoreChannel] = useState(false);
  const [channelRefreshTick, setChannelRefreshTick] = useState(0);
  const channelVideosRef = useRef<YouTubeVideo[]>([]);
  channelVideosRef.current = channelVideos;
  const channelPagesCacheRef = useRef<
    Map<
      string,
      {
        videos: YouTubeVideo[];
        nextPageToken: string | null;
        hasMore: boolean;
        cachedAt: number;
      }
    >
  >(new Map());
  const channelMetaCacheRef = useRef<
    Map<
      string,
      {
        meta: ChannelMetadata;
        playlists: ChannelPlaylistItem[];
        cachedAt: number;
      }
    >
  >(new Map());
  const activeChannelQueryKeyRef = useRef<string>('');
  const lastConsumedChannelRefreshTickRef = useRef<number>(0);
  const channelBatchInFlightRef = useRef<boolean>(false);
  const [channelNotifications, setChannelNotifications] = useState<Record<string, boolean>>(() => {
    try {
      const raw = window.localStorage.getItem(CHANNEL_NOTIFY_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as Record<string, boolean>;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  });
  const channelReturnStackRef = useRef<ChannelReturnSnapshot[]>([]);
  const [searchShorts, setSearchShorts] = useState<YouTubeVideo[]>([]);
  const [videos, setVideos] = useState<YouTubeVideo[]>([]);
  const videosRef = useRef<YouTubeVideo[]>([]);
  videosRef.current = videos;
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [hasMoreVideos, setHasMoreVideos] = useState(false);
  const [loadingMoreVideos, setLoadingMoreVideos] = useState(false);
  const [refreshingFeed, setRefreshingFeed] = useState(false);
  const [pullDistance, setPullDistance] = useState(0);
  const pullStartYRef = useRef<number | null>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const skipNextFeedEffectRef = useRef(false);
  const [categoryClickTick, setCategoryClickTick] = useState(0);

  const [shorts, setShorts] = useState<YouTubeVideo[]>([]);
  const shortsRef = useRef<YouTubeVideo[]>([]);
  shortsRef.current = shorts;
  const [shortsPage, setShortsPage] = useState<number>(1);
  const [hasMoreShorts, setHasMoreShorts] = useState<boolean>(true);
  const [loadingMoreShorts, setLoadingMoreShorts] = useState<boolean>(false);
  const [refreshingShorts, setRefreshingShorts] = useState<boolean>(false);
  const [initialShortId, setInitialShortId] = useState<string | null>(null);
  const [loadingVideos, setLoadingVideos] = useState(true);

  // Persistent Player & Track History Stack
  const [activeVideo, setActiveVideo] = useState<YouTubeVideo | null>(null);
  const activeVideoRef = useRef<YouTubeVideo | null>(null);
  activeVideoRef.current = activeVideo;
  const [playHistoryStack, setPlayHistoryStack] = useState<YouTubeVideo[]>([]);
  const [playerMinimized, setPlayerMinimized] = useState(false);
  const [playerBubbleMode, setPlayerBubbleMode] = useState(false);
  const [playerBarExpanded, setPlayerBarExpanded] = useState(false);
  const [notificationCenterOpen, setNotificationCenterOpen] = useState(false);

  // Real-Time Autocomplete, Instant Results, Search Overlay (Mobile) & Dropdown (Desktop)
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [searchDropdownOpen, setSearchDropdownOpen] = useState(false);
  const [highlightedSearchIdx, setHighlightedSearchIdx] = useState(-1);
  const [instantSuggestions, setInstantSuggestions] = useState<string[]>([]);
  const [instantVideos, setInstantVideos] = useState<YouTubeVideo[]>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const desktopSearchRef = useRef<HTMLDivElement | null>(null);
  const mobileSearchInputRef = useRef<HTMLInputElement | null>(null);
  const isComposingRef = useRef(false);

  // Zero-Config Local Persistence (SQLite + IndexedDB Offline Queue + LocalStorage APK fallback)
  const [playlists, setPlaylists] = useState<PlaylistRecord[]>([]);
  const [interactions, setInteractions] = useState<Record<string, VideoInteractionRecord>>({});
  const [subscriptions, setSubscriptions] = useState<SubscriptionRecord[]>([]);
  const [watchHistory, setWatchHistory] = useState<WatchHistoryRecord[]>([]);
  const [searchHistory, setSearchHistory] = useState<SearchHistoryRecord[]>([]);
  const [watchLater, setWatchLater] = useState<WatchLaterRecord[]>([]);

  // Shared "Add to Playlist" Modal
  const [playlistModalVideo, setPlaylistModalVideo] = useState<YouTubeVideo | null>(null);
  const [quickPlaylistTitle, setQuickPlaylistTitle] = useState('');
  const [savingToPlaylist, setSavingToPlaylist] = useState(false);

  // Persistent Notification Bell State (Never auto-dismissed — user manually dismisses)
  const [refreshingNotifications, setRefreshingNotifications] = useState(false);

  const copy = t(lang);
  const [clientUserKey] = useState<string>(() => getOrCreateClientUserKey());

  const notify = useCallback((message: string, tone: 'success' | 'error' = 'success') => {
    const lower = message.toLowerCase();
    const isDownloadMsg =
      lower.includes('offline') ||
      lower.includes('download') ||
      message.includes('ក្រៅបណ្តាញ') ||
      message.includes('ទាញយក');
    addPersistentNotification({
      message,
      tone,
      kind: isDownloadMsg ? 'download' : 'system',
    });
  }, []);

  const handleRefreshNotifications = useCallback(
    async (forceRefresh = false) => {
      const enabledChannelIds = Array.from(
        new Set([
          ...Object.entries(channelNotifications)
            .filter(([, enabled]) => Boolean(enabled))
            .map(([channelId]) => channelId),
          ...subscriptions.map((s) => s.channelId),
        ])
      ).slice(0, 20);

      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

      if (enabledChannelIds.length === 0) {
        // When user has no subscriptions yet, surface latest fresh videos from active feed as new upload notifications
        const freshCandidates = videosRef.current.slice(0, 5);
        if (freshCandidates.length > 0) {
          syncChannelUploadNotifications(freshCandidates, t(lang).notificationsNewUpload);
        }
        return;
      }

      setRefreshingNotifications(true);
      try {
        const url = resolveApiUrl(
          `/api/youtube/notifications?channels=${encodeURIComponent(enabledChannelIds.join(','))}${
            forceRefresh ? '&refresh=1' : ''
          }`
        );
        const res = await fetch(url, { cache: forceRefresh ? 'no-store' : 'default' });
        if (!res.ok) return;
        const data = (await res.json()) as { items?: YouTubeVideo[] };
        if (Array.isArray(data.items) && data.items.length > 0) {
          syncChannelUploadNotifications(data.items, t(lang).notificationsNewUpload);
        }
      } catch {
        // Ignore transient network errors when checking notifications
      } finally {
        setRefreshingNotifications(false);
      }
    },
    [channelNotifications, lang, subscriptions]
  );

  // Automatic Telegram-style channel upload sync (on launch, subscription change, and every 3 minutes online)
  useEffect(() => {
    if (!isOnline) return;
    if (subscriptions.length === 0 && Object.keys(channelNotifications).length === 0 && videos.length === 0) {
      return;
    }
    void handleRefreshNotifications(false);
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void handleRefreshNotifications(false);
      }
    }, 180_000);
    return () => window.clearInterval(interval);
  }, [isOnline, subscriptions.length, channelNotifications, videos.length, handleRefreshNotifications]);

  const isFullWatchOpen = Boolean(activeVideo && !playerMinimized);

  // Sync Tailwind dark class, native Capacitor StatusBar icons/background, and PWA theme-color
  // When watching a video, force pure black status bar so player pins flush to top with zero white gap
  useStatusBarTheme(darkMode, isFullWatchOpen);
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
  }, [darkMode]);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  // Keep the app interface locked in portrait mode whenever not watching an expanded video
  useEffect(() => {
    if (isFullWatchOpen) return;
    lockAppToPortrait();
    const enforcePortrait = () => {
      if (!document.hidden) {
        lockAppToPortrait();
      }
    };
    window.addEventListener('orientationchange', enforcePortrait);
    document.addEventListener('visibilitychange', enforcePortrait);
    return () => {
      window.removeEventListener('orientationchange', enforcePortrait);
      document.removeEventListener('visibilitychange', enforcePortrait);
    };
  }, [isFullWatchOpen, activeTab]);

  // Focus mobile search input when overlay opens
  useEffect(() => {
    if (mobileSearchOpen) {
      window.setTimeout(() => mobileSearchInputRef.current?.focus(), 40);
    }
  }, [mobileSearchOpen]);

  // Load local SQLite / offlineStore persisted state
  const refreshLocalState = useCallback(async () => {
    try {
      const state = await fetchLocalState(clientUserKey);
      setWatchHistory(state.history ?? []);
      setSearchHistory(state.searchHistory ?? []);
      setWatchLater(state.watchLater ?? []);
      setPlaylists(state.playlists ?? []);
      setInteractions(state.interactions ?? {});
      setSubscriptions(state.subscriptions ?? []);
    } catch (err) {
      console.error('Failed loading local state:', err);
    }
  }, [clientUserKey]);

  useEffect(() => {
    void refreshLocalState();
  }, [refreshLocalState]);

  // Automatic Offline Actions Queue resync when browser comes back online
  useEffect(() => {
    return startOfflineQueueAutoSync((result) => {
      if (result.syncedCount > 0) {
        void refreshLocalState();
        notify(`${t(lang).offlineSyncedToast} (${result.syncedCount})`, 'success');
      }
    });
  }, [lang, refreshLocalState]);

  // Close desktop Recent Searches dropdown on outside click
  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (
        desktopSearchRef.current &&
        !desktopSearchRef.current.contains(event.target as Node)
      ) {
        setSearchDropdownOpen(false);
        setHighlightedSearchIdx(-1);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, []);

  // Automatically detect any video under 1 minute (< 60s) from feeds/search and merge into Shorts
  const mergeDetectedShorts = useCallback((candidates: YouTubeVideo[]) => {
    const shortMatches = candidates.filter((v) => isVideoShortUnderOneMinute(v));
    if (shortMatches.length === 0) return;
    setShorts((prev) => {
      const seen = new Set(prev.map((s) => s.id));
      const additions: YouTubeVideo[] = [];
      for (const item of shortMatches) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          additions.push({ ...item, isShort: true });
        }
      }
      return additions.length > 0 ? [...prev, ...additions] : prev;
    });
  }, []);

  // Unified Web & Android Feed Loader (always fetches fresh randomized live feed on Home launch)
  useEffect(() => {
    if (skipNextFeedEffectRef.current) {
      skipNextFeedEffectRef.current = false;
      return;
    }

    let active = true;
    setLoadingVideos(true);
    setNextPageToken(null);
    setHasMoreVideos(false);

    const isFreshHomeDiscovery = !committedQuery && category === 'all';
    const personalizedInterests = isFreshHomeDiscovery
      ? getPersonalizedInterestKeywords(2, false)
      : undefined;
    searchVideos(
      committedQuery,
      category,
      isFreshHomeDiscovery
        ? { refresh: true, random: true, interests: personalizedInterests }
        : { refresh: true }
    )
      .then((res) => {
        if (!active) return;
        // Strictly separate regular videos (>= 60s / LIVE) from Shorts (< 60s) on Home/Search
        const regularItems = res.items.filter((v) => isRegularLongFormVideo(v));
        const detectedShortsMap = new Map<string, YouTubeVideo>();
        for (const candidate of [...(res.shorts ?? []), ...res.items]) {
          if (isVideoShortUnderOneMinute(candidate) && !detectedShortsMap.has(candidate.id)) {
            detectedShortsMap.set(candidate.id, { ...candidate, isShort: true });
          }
        }
        const strictShorts = Array.from(detectedShortsMap.values());

        setVideos(regularItems);
        setSearchShorts(committedQuery ? strictShorts : []);
        mergeDetectedShorts(strictShorts);
        setNextPageToken(res.nextPageToken ?? null);
        setHasMoreVideos(Boolean(res.hasMore && res.nextPageToken));
      })
      .catch((err) => {
        if (!active) return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
        notify(err instanceof Error ? err.message : 'Failed loading videos', 'error');
      })
      .finally(() => {
        if (active) setLoadingVideos(false);
      });
    return () => {
      active = false;
    };
  }, [committedQuery, category, categoryClickTick, mergeDetectedShorts]);

  // Dedicated Full Channel Loader (paginated per tab & sort with in-memory cache so switching tabs/returning never refetches)
  useEffect(() => {
    if (!activeChannelFilter) return;

    const CHANNEL_CACHE_TTL_MS = 10 * 60_000;
    const channelId = activeChannelFilter.channelId;
    const isExplicitRefresh =
      channelRefreshTick > 0 && channelRefreshTick !== lastConsumedChannelRefreshTickRef.current;
    if (isExplicitRefresh) {
      lastConsumedChannelRefreshTickRef.current = channelRefreshTick;
    }

    const cachedMetaEntry = !isExplicitRefresh ? channelMetaCacheRef.current.get(channelId) : undefined;
    const hasFreshMeta = Boolean(
      cachedMetaEntry && Date.now() - cachedMetaEntry.cachedAt < CHANNEL_CACHE_TTL_MS
    );

    // If user switched to Playlists tab and channel metadata/playlists are already loaded, avoid redundant fetches
    if (channelTab === 'playlists' && hasFreshMeta && cachedMetaEntry) {
      setChannelMeta(cachedMetaEntry.meta);
      setChannelPlaylists(cachedMetaEntry.playlists);
      setLoadingChannel(false);
      return;
    }

    const effectiveTab: Exclude<ChannelContentTab, 'playlists'> =
      channelTab === 'playlists' ? 'all' : channelTab;
    const cacheKey = `${channelId}|${effectiveTab}|${channelSort}`;
    activeChannelQueryKeyRef.current = cacheKey;

    if (!isExplicitRefresh) {
      if (hasFreshMeta && cachedMetaEntry) {
        setChannelMeta(cachedMetaEntry.meta);
        setChannelPlaylists(cachedMetaEntry.playlists);
      }
      const cachedPage = channelPagesCacheRef.current.get(cacheKey);
      if (cachedPage && Date.now() - cachedPage.cachedAt < CHANNEL_CACHE_TTL_MS) {
        setChannelVideos(cachedPage.videos);
        setChannelNextPageToken(cachedPage.nextPageToken);
        setChannelHasMore(cachedPage.hasMore);
        setLoadingChannel(false);
        return;
      }

      // If the complete catalog for this channel+tab is already cached in another sort order, sort ALL fetched videos instantaneously!
      const altSorts: ChannelSortOrder[] = ['latest', 'popular', 'oldest'];
      for (const alt of altSorts) {
        if (alt === channelSort) continue;
        const completeCandidate = channelPagesCacheRef.current.get(`${channelId}|${effectiveTab}|${alt}`);
        if (
          completeCandidate &&
          !completeCandidate.hasMore &&
          completeCandidate.videos.length > 0 &&
          Date.now() - completeCandidate.cachedAt < CHANNEL_CACHE_TTL_MS
        ) {
          const sortedAll = [...completeCandidate.videos].sort((a, b) => {
            if (channelSort === 'popular') return (b.viewCount || 0) - (a.viewCount || 0);
            if (channelSort === 'oldest') {
              return (Date.parse(a.publishedAt) || 0) - (Date.parse(b.publishedAt) || 0);
            }
            return (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0);
          });
          channelPagesCacheRef.current.set(cacheKey, {
            videos: sortedAll,
            nextPageToken: null,
            hasMore: false,
            cachedAt: completeCandidate.cachedAt,
          });
          setChannelVideos(sortedAll);
          setChannelNextPageToken(null);
          setChannelHasMore(false);
          setLoadingChannel(false);
          return;
        }
      }
    }

    let active = true;
    setLoadingChannel(true);
    setChannelVideos([]);
    if (!hasFreshMeta || isExplicitRefresh) {
      setChannelPlaylists([]);
      setChannelMeta(null);
    }
    setChannelNextPageToken(null);
    setChannelHasMore(false);

    const mergeChannelMeta = (
      prevMeta: ChannelMetadata | null,
      incoming: ChannelMetadata,
      loadedCount: number
    ): ChannelMetadata => ({
      channelId,
      channelTitle: incoming.channelTitle || prevMeta?.channelTitle || activeChannelFilter.channelTitle,
      avatarUrl: incoming.avatarUrl || prevMeta?.avatarUrl || activeChannelFilter.channelAvatarUrl || '',
      bannerUrl: incoming.bannerUrl || prevMeta?.bannerUrl || '',
      subscriberCount:
        incoming.subscriberCount || prevMeta?.subscriberCount || activeChannelFilter.subscriberCount || '',
      totalVideoCount: Math.max(
        prevMeta?.totalVideoCount || 0,
        incoming.totalVideoCount || 0,
        loadedCount
      ),
      description: incoming.description || prevMeta?.description || '',
      uploadsPlaylistId:
        incoming.uploadsPlaylistId ||
        prevMeta?.uploadsPlaylistId ||
        activeChannelFilter.uploadsPlaylistId ||
        (channelId.startsWith('UC') ? `UU${channelId.slice(2)}` : channelId),
    });

    (async () => {
      try {
        let res = await fetchChannelUploads(channelId, {
          channelTitle: activeChannelFilter.channelTitle,
          tab: effectiveTab,
          sort: channelSort,
          refresh: isExplicitRefresh,
        });
        if (!active) return;

        const seenIds = new Set<string>();
        const collected: YouTubeVideo[] = [];
        for (const item of res.items) {
          if (!seenIds.has(item.id)) {
            seenIds.add(item.id);
            collected.push(item);
          }
        }

        let nextCursor = res.nextPageToken ?? null;
        let moreAvailable = Boolean(res.hasMore && res.nextPageToken);
        let latestMeta = mergeChannelMeta(
          hasFreshMeta && cachedMetaEntry ? cachedMetaEntry.meta : null,
          res.channel,
          collected.length
        );
        const resolvedPlaylists =
          res.playlists.length > 0
            ? res.playlists
            : hasFreshMeta && cachedMetaEntry
              ? cachedMetaEntry.playlists
              : [];

        // If a filtered tab (e.g. long_videos/vlogs) returned 0 items on page 1 but more pages exist, auto-advance up to 2 pages
        for (
          let extra = 0;
          extra < 2 && collected.length === 0 && moreAvailable && nextCursor && active;
          extra += 1
        ) {
          res = await fetchChannelUploads(channelId, {
            channelTitle: activeChannelFilter.channelTitle,
            tab: effectiveTab,
            sort: channelSort,
            pageToken: nextCursor,
          });
          if (!active) return;
          for (const item of res.items) {
            if (!seenIds.has(item.id)) {
              seenIds.add(item.id);
              collected.push(item);
            }
          }
          nextCursor = res.nextPageToken ?? null;
          moreAvailable = Boolean(res.hasMore && res.nextPageToken);
          latestMeta = mergeChannelMeta(latestMeta, res.channel, collected.length);
        }

        if (!active) return;

        if (collected.length > 0 || moreAvailable || effectiveTab !== 'all' || channelSort !== 'latest') {
          setChannelMeta(latestMeta);
          setChannelPlaylists(resolvedPlaylists);
          setChannelVideos(collected);
          setChannelNextPageToken(nextCursor);
          setChannelHasMore(moreAvailable);

          channelMetaCacheRef.current.set(channelId, {
            meta: latestMeta,
            playlists: resolvedPlaylists,
            cachedAt: Date.now(),
          });
          channelPagesCacheRef.current.set(cacheKey, {
            videos: collected,
            nextPageToken: nextCursor,
            hasMore: moreAvailable,
            cachedAt: Date.now(),
          });
          if (collected.length > 0) {
            mergeDetectedShorts(collected);
          }
          return;
        }

        // Live search fallback only if direct All/Latest channel fetch returned 0 items with no pagination token
        const searchFallback = await searchVideos(activeChannelFilter.channelTitle, 'all', {
          refresh: true,
        });
        if (!active) return;
        const mergedFallbackMap = new Map<string, YouTubeVideo>();
        for (const item of [...searchFallback.items, ...(searchFallback.shorts ?? [])]) {
          if (!mergedFallbackMap.has(item.id)) {
            mergedFallbackMap.set(item.id, item);
          }
        }
        const allFallback = Array.from(mergedFallbackMap.values());
        const fallbackMeta = mergeChannelMeta(latestMeta, res.channel, allFallback.length);
        setChannelVideos(allFallback);
        setChannelMeta(fallbackMeta);
        setChannelPlaylists(resolvedPlaylists);
        channelMetaCacheRef.current.set(channelId, {
          meta: fallbackMeta,
          playlists: resolvedPlaylists,
          cachedAt: Date.now(),
        });
        channelPagesCacheRef.current.set(cacheKey, {
          videos: allFallback,
          nextPageToken: null,
          hasMore: false,
          cachedAt: Date.now(),
        });
        mergeDetectedShorts(allFallback);
      } catch (err) {
        if (!active) return;
        notify(err instanceof Error ? err.message : 'Failed loading channel videos', 'error');
      } finally {
        if (active) setLoadingChannel(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [activeChannelFilter, channelTab, channelSort, channelRefreshTick, mergeDetectedShorts]);

  const handleLoadMoreChannelVideos = useCallback(async () => {
    if (
      !activeChannelFilter ||
      channelTab === 'playlists' ||
      loadingChannel ||
      loadingMoreChannel ||
      channelBatchInFlightRef.current ||
      !channelHasMore ||
      !channelNextPageToken
    ) {
      return;
    }

    const channelId = activeChannelFilter.channelId;
    const effectiveTab: Exclude<ChannelContentTab, 'playlists'> = channelTab;
    const requestKey = `${channelId}|${effectiveTab}|${channelSort}`;
    channelBatchInFlightRef.current = true;
    setLoadingMoreChannel(true);
    try {
      let cursorToken: string | null = channelNextPageToken;
      let cursorHasMore = true;
      const baseList = channelVideosRef.current;
      const existingIds = new Set(baseList.map((v) => v.id));
      const newAdditions: YouTubeVideo[] = [];
      let highestServerTotal = channelMeta?.totalVideoCount || 0;

      // Auto-skip up to 2 duplicate/empty filtered pages so Infinite Scroll continues smoothly
      for (let attempt = 0; attempt < 3 && cursorToken && cursorHasMore; attempt += 1) {
        const res = await fetchChannelUploads(channelId, {
          channelTitle: activeChannelFilter.channelTitle,
          tab: effectiveTab,
          sort: channelSort,
          pageToken: cursorToken,
        });
        if (activeChannelQueryKeyRef.current !== requestKey) return;

        highestServerTotal = Math.max(highestServerTotal, res.channel?.totalVideoCount || 0);
        for (const item of res.items) {
          if (!existingIds.has(item.id)) {
            existingIds.add(item.id);
            newAdditions.push(item);
          }
        }
        cursorToken = res.nextPageToken ?? null;
        cursorHasMore = Boolean(res.hasMore && res.nextPageToken);
        if (newAdditions.length > 0) break;
      }

      if (activeChannelQueryKeyRef.current !== requestKey) return;

      const combined = newAdditions.length > 0 ? [...baseList, ...newAdditions] : baseList;
      if (newAdditions.length > 0) {
        setChannelVideos(combined);
        mergeDetectedShorts(newAdditions);
      }
      setChannelNextPageToken(cursorToken);
      setChannelHasMore(cursorHasMore);

      channelPagesCacheRef.current.set(requestKey, {
        videos: combined,
        nextPageToken: cursorToken,
        hasMore: cursorHasMore,
        cachedAt: Date.now(),
      });

      setChannelMeta((metaPrev) => {
        if (!metaPrev) return metaPrev;
        const updatedMeta = {
          ...metaPrev,
          totalVideoCount: Math.max(metaPrev.totalVideoCount, highestServerTotal, combined.length),
        };
        const existingMetaCache = channelMetaCacheRef.current.get(channelId);
        channelMetaCacheRef.current.set(channelId, {
          meta: updatedMeta,
          playlists: existingMetaCache?.playlists ?? channelPlaylists,
          cachedAt: Date.now(),
        });
        return updatedMeta;
      });
    } catch {
      if (activeChannelQueryKeyRef.current === requestKey) {
        setChannelHasMore(false);
      }
    } finally {
      channelBatchInFlightRef.current = false;
      setLoadingMoreChannel(false);
    }
  }, [
    activeChannelFilter,
    channelHasMore,
    channelMeta,
    channelNextPageToken,
    channelPlaylists,
    channelSort,
    channelTab,
    loadingChannel,
    loadingMoreChannel,
    mergeDetectedShorts,
  ]);

  // Progressive on-demand channel pagination: Page 1 renders immediately, and subsequent pages
  // load incrementally via IntersectionObserver in ChannelPageView without background main-thread loops.

  // Continuous Infinite Scroll for BOTH Home Feed and Search Results (auto-skips duplicate/Shorts-only pages)
  const handleLoadMoreVideos = useCallback(async () => {
    if (loadingVideos || loadingMoreVideos || !hasMoreVideos || !nextPageToken) return;
    setLoadingMoreVideos(true);
    try {
      const effectiveQuery = activeChannelFilter
        ? activeChannelFilter.channelTitle
        : committedQuery;
      const effectiveCategory: VideoCategory = activeChannelFilter ? 'all' : category;
      const existingIds = new Set(videosRef.current.map((v) => v.id));

      let cursorToken: string | null = nextPageToken;
      let cursorHasMore = true;
      const collectedRegular: YouTubeVideo[] = [];
      const collectedShorts: YouTubeVideo[] = [];

      for (let attempt = 0; attempt < 4 && cursorToken && cursorHasMore; attempt += 1) {
        const res = await searchVideos(effectiveQuery, effectiveCategory, {
          pageToken: cursorToken,
        });
        for (const item of res.items) {
          if (isVideoShortUnderOneMinute(item)) {
            collectedShorts.push({ ...item, isShort: true });
          } else if (!existingIds.has(item.id) && isRegularLongFormVideo(item)) {
            existingIds.add(item.id);
            collectedRegular.push(item);
          }
        }
        for (const s of res.shorts ?? []) {
          if (isVideoShortUnderOneMinute(s)) {
            collectedShorts.push({ ...s, isShort: true });
          }
        }
        cursorToken = res.nextPageToken ?? null;
        cursorHasMore = Boolean(res.hasMore && res.nextPageToken);
        if (collectedRegular.length >= 6) break;
      }

      if (collectedRegular.length > 0) {
        setVideos((prev) => {
          const seen = new Set(prev.map((v) => v.id));
          const additions = collectedRegular.filter((item) => !seen.has(item.id));
          return [...prev, ...additions];
        });
      }
      if (collectedShorts.length > 0) {
        mergeDetectedShorts(collectedShorts);
        if (committedQuery && !activeChannelFilter) {
          setSearchShorts((prev) => {
            const seen = new Set(prev.map((s) => s.id));
            const additions = collectedShorts.filter((s) => !seen.has(s.id));
            return additions.length > 0 ? [...prev, ...additions] : prev;
          });
        }
      }
      setNextPageToken(cursorToken);
      setHasMoreVideos(cursorHasMore);
    } catch {
      setHasMoreVideos(false);
    } finally {
      setLoadingMoreVideos(false);
    }
  }, [
    activeChannelFilter,
    category,
    committedQuery,
    hasMoreVideos,
    loadingMoreVideos,
    loadingVideos,
    mergeDetectedShorts,
    nextPageToken,
  ]);

  // Dual Infinite Scroll trigger (IntersectionObserver + passive window scroll fallback) for Home & Search
  useEffect(() => {
    const isShowingHome = activeTab === 'home' && (!activeVideo || playerMinimized);
    if (!isShowingHome || !hasMoreVideos || loadingVideos || loadingMoreVideos) return;
    const node = loadMoreSentinelRef.current;

    const triggerIfNearBottom = () => {
      if (node) {
        const rect = node.getBoundingClientRect();
        if (rect.top <= window.innerHeight + 800) {
          void handleLoadMoreVideos();
          return true;
        }
      }
      const docHeight = document.documentElement.scrollHeight;
      if (docHeight > 0 && window.innerHeight + window.scrollY >= docHeight - 900) {
        void handleLoadMoreVideos();
        return true;
      }
      return false;
    };

    if (triggerIfNearBottom()) {
      return;
    }

    let observer: IntersectionObserver | null = null;
    if (node && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            void handleLoadMoreVideos();
          }
        },
        { rootMargin: '800px 0px' }
      );
      observer.observe(node);
    }

    const onScroll = () => {
      triggerIfNearBottom();
    };
    window.addEventListener('scroll', onScroll, { passive: true });

    return () => {
      observer?.disconnect();
      window.removeEventListener('scroll', onScroll);
    };
  }, [
    activeTab,
    activeVideo,
    handleLoadMoreVideos,
    hasMoreVideos,
    loadingMoreVideos,
    loadingVideos,
    playerMinimized,
    videos.length,
  ]);

  // Aggressive Pull-to-Refresh: Purges all caches, clears active search/channel filter, and fetches fresh randomized live videos
  const handleRefreshHomeFeed = useCallback(async () => {
    if (refreshingFeed) return;
    setRefreshingFeed(true);

    if (committedQuery !== '' || category !== 'all' || activeChannelFilter !== null) {
      skipNextFeedEffectRef.current = true;
      setSearchInput('');
      setCommittedQuery('');
      setSearchShorts([]);
      setCategory('all');
      setActiveChannelFilter(null);
    }

    try {
      await clearClientFeedCache();
      const personalizedInterests = getPersonalizedInterestKeywords(2, true);
      const [feedRes, shortsRes] = await Promise.all([
        searchVideos('', 'all', { refresh: true, random: true, interests: personalizedInterests }),
        fetchShortsPage({ refresh: true, page: 1 }).catch(() => null),
      ]);
      const regularOnly = feedRes.items.filter((v) => isRegularLongFormVideo(v));
      setVideos(regularOnly);
      setSearchShorts([]);
      setNextPageToken(feedRes.nextPageToken ?? null);
      setHasMoreVideos(Boolean(feedRes.hasMore && feedRes.nextPageToken));
      if (shortsRes && shortsRes.items.length > 0) {
        const underOneMin = shortsRes.items.filter((v) => isVideoShortUnderOneMinute(v));
        if (underOneMin.length > 0) {
          setShorts(underOneMin);
        }
        setShortsPage(shortsRes.nextPage ?? 2);
        setHasMoreShorts(shortsRes.hasMore);
      }
      mergeDetectedShorts([...feedRes.items, ...(feedRes.shorts ?? [])]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed refreshing feed', 'error');
    } finally {
      setRefreshingFeed(false);
    }
  }, [activeChannelFilter, category, committedQuery, mergeDetectedShorts, refreshingFeed]);

  // Pull-to-Refresh for Shorts Tab (purges caches & loads brand-new mixed <60s Shorts)
  const handleRefreshShorts = useCallback(async () => {
    if (refreshingShorts) return;
    setRefreshingShorts(true);
    try {
      await clearClientFeedCache();
      const res = await fetchShortsPage({ refresh: true, page: 1 });
      const underOneMin = res.items.filter((v) => isVideoShortUnderOneMinute(v));
      if (underOneMin.length > 0) {
        setShorts(underOneMin);
      }
      setShortsPage(res.nextPage ?? 2);
      setHasMoreShorts(Boolean(res.hasMore));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed refreshing Shorts', 'error');
    } finally {
      setRefreshingShorts(false);
    }
  }, [refreshingShorts]);

  // Infinite Scroll for Shorts Tab (auto-loads continuous stream of fresh mixed <60s Shorts)
  const handleLoadMoreShorts = useCallback(async () => {
    if (loadingMoreShorts || refreshingShorts || !hasMoreShorts) return;
    setLoadingMoreShorts(true);
    try {
      const excludeIds = shortsRef.current.map((s) => s.id);
      const res = await fetchShortsPage({ page: shortsPage, excludeIds });
      const underOneMin = res.items.filter((v) => isVideoShortUnderOneMinute(v));
      if (underOneMin.length > 0) {
        setShorts((prev) => {
          const seen = new Set(prev.map((v) => v.id));
          const additions = underOneMin.filter((item) => !seen.has(item.id));
          return additions.length > 0 ? [...prev, ...additions] : prev;
        });
      }
      setShortsPage(res.nextPage ?? shortsPage + 1);
      setHasMoreShorts(Boolean(res.hasMore));
    } catch {
      // Keep hasMoreShorts true on transient network failure so user can keep scrolling/retrying
    } finally {
      setLoadingMoreShorts(false);
    }
  }, [hasMoreShorts, loadingMoreShorts, refreshingShorts, shortsPage]);

  // Touch gesture handlers for Pull-to-Refresh on Home Feed, Search Results & Channel Feed
  const PULL_THRESHOLD = 64;
  const handleHomeTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (refreshingFeed || window.scrollY > 2) {
      pullStartYRef.current = null;
      return;
    }
    pullStartYRef.current = e.touches[0]?.clientY ?? null;
  };

  const handleHomeTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (pullStartYRef.current === null || refreshingFeed) return;
    if (window.scrollY > 2) {
      pullStartYRef.current = null;
      setPullDistance(0);
      return;
    }
    const currentY = e.touches[0]?.clientY ?? pullStartYRef.current;
    const delta = currentY - pullStartYRef.current;
    if (delta > 8) {
      setPullDistance(Math.min(96, delta * 0.45));
    } else {
      setPullDistance(0);
    }
  };

  const handleHomeTouchEnd = () => {
    if (pullStartYRef.current === null) return;
    const reached = pullDistance >= PULL_THRESHOLD;
    pullStartYRef.current = null;
    setPullDistance(0);
    if (reached) {
      void handleRefreshHomeFeed();
    }
  };

  // Load fresh live mixed-category (<60s) Shorts feed identically on Web, Android, iOS & Desktop
  useEffect(() => {
    let active = true;
    fetchShortsPage({ refresh: true, page: 1 })
      .then((res) => {
        if (!active) return;
        const underOneMin = res.items.filter((v) => isVideoShortUnderOneMinute(v));
        const nextItems = underOneMin.length > 0 ? underOneMin : res.items;
        setShorts((prev) => {
          const seen = new Set(nextItems.map((s) => s.id));
          const extra = prev.filter((s) => !seen.has(s.id) && isVideoShortUnderOneMinute(s));
          return [...nextItems, ...extra];
        });
        setShortsPage(res.nextPage ?? 2);
        setHasMoreShorts(res.hasMore);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleWatchVideo = useCallback(
    (video: YouTubeVideo) => {
      recordWatchInterest(video);
      const prev = activeVideoRef.current;
      if (prev && prev.id !== video.id) {
        setPlayHistoryStack((stack) => [...stack.slice(-24), prev]);
      }
      // Immediately clear stale modal, search overlay, Short, and channel state before loading the new stream
      setPlaylistModalVideo(null);
      setSearchDropdownOpen(false);
      setMobileSearchOpen(false);
      setInitialShortId(null);
      setActiveChannelFilter(null);
      setNotificationCenterOpen(false);
      setActiveVideo(video);
      setPlayerMinimized(false);
      setPlayerBubbleMode(false);
      setActiveTab('home');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      void recordWatchHistory(clientUserKey, video)
        .then((updated) => setWatchHistory(updated))
        .catch((err) => console.error('Watch history save error:', err));
    },
    [clientUserKey]
  );

  const handlePlayPreviousVideo = useCallback(() => {
    setPlayHistoryStack((stack) => {
      if (stack.length === 0) return stack;
      const previous = stack[stack.length - 1];
      setActiveVideo(previous);
      void recordWatchHistory(clientUserKey, previous)
        .then((updated) => setWatchHistory(updated))
        .catch(() => {});
      return stack.slice(0, -1);
    });
  }, [clientUserKey]);

  const handleSelectChannel = useCallback(
    (channel: ChannelNavigationTarget) => {
      if (activeChannelFilter?.channelId === channel.channelId) {
        if (activeVideo && !playerMinimized) {
          setPlayerMinimized(true);
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      channelReturnStackRef.current.push({
        activeTab,
        wasFullWatchOpen: Boolean(activeVideo && !playerMinimized),
        previousChannel: activeChannelFilter,
      });

      if (activeVideo) {
        setPlayerMinimized(true);
      }
      setChannelTab('all');
      setChannelSort('latest');
      setChannelRefreshTick(0);
      lastConsumedChannelRefreshTickRef.current = 0;
      setActiveChannelFilter(channel);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [activeChannelFilter, activeTab, activeVideo, playerMinimized]
  );

  const handleRefreshChannel = useCallback(() => {
    if (!activeChannelFilter) return;
    const channelId = activeChannelFilter.channelId;
    const prefix = `${channelId}|`;
    for (const key of Array.from(channelPagesCacheRef.current.keys())) {
      if (key.startsWith(prefix)) {
        channelPagesCacheRef.current.delete(key);
      }
    }
    channelMetaCacheRef.current.delete(channelId);
    clearClientChannelCache(channelId);
    setChannelRefreshTick((n) => n + 1);
  }, [activeChannelFilter]);

  const handleBackFromChannel = useCallback(() => {
    const prev = channelReturnStackRef.current.pop();
    if (prev?.previousChannel) {
      setActiveChannelFilter(prev.previousChannel);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setActiveChannelFilter(null);
    if (prev?.wasFullWatchOpen && activeVideo) {
      setPlayerMinimized(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (prev?.activeTab) {
      setActiveTab(prev.activeTab);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [activeVideo]);

  const handleToggleChannelNotifications = useCallback(
    async (channel: ChannelNavigationTarget) => {
      const currentlyEnabled = Boolean(channelNotifications[channel.channelId]);
      const nextEnabled = !currentlyEnabled;
      setChannelNotifications((prev) => {
        const updated = { ...prev, [channel.channelId]: nextEnabled };
        try {
          window.localStorage.setItem(CHANNEL_NOTIFY_STORAGE_KEY, JSON.stringify(updated));
        } catch {
          // Ignore storage errors
        }
        return updated;
      });

      // Turning notifications ON also subscribes the user if not subscribed yet
      const alreadySub = subscriptions.some((s) => s.channelId === channel.channelId);
      if (nextEnabled && !alreadySub) {
        try {
          recordSubscribeInterest(channel.channelTitle);
          const [, saved] = await Promise.all([
            proxySubscribeChannel(channel.channelId),
            saveLocalSubscription(clientUserKey, {
              channelId: channel.channelId,
              channelTitle: channel.channelTitle,
              channelAvatarUrl: channel.channelAvatarUrl || '',
              subscriberCount: channel.subscriberCount || '',
              uploadsPlaylistId:
                channel.uploadsPlaylistId ||
                (channel.channelId.startsWith('UC')
                  ? `UU${channel.channelId.slice(2)}`
                  : channel.channelId),
            }),
          ]);
          setSubscriptions((prev) => [
            saved,
            ...prev.filter((s) => s.channelId !== channel.channelId),
          ]);
        } catch {
          // Non-fatal
        }
      }

      addPersistentNotification({
        kind: 'channel',
        title: channel.channelTitle,
        channelTitle: channel.channelTitle,
        channelAvatarUrl: channel.channelAvatarUrl,
        message: nextEnabled ? copy.channelNotifyOn : copy.channelNotifyOff,
        tone: 'success',
      });
    },
    [channelNotifications, clientUserKey, copy.channelNotifyOff, copy.channelNotifyOn, subscriptions]
  );

  const handleOpenShort = useCallback((shortId: string, shortObj?: YouTubeVideo) => {
    // Keep Miniplayer persistent when navigating to Shorts; clear stale overlays & modals
    if (activeVideoRef.current) {
      setPlayerMinimized(true);
    }
    setPlaylistModalVideo(null);
    setSearchDropdownOpen(false);
    setMobileSearchOpen(false);
    setActiveChannelFilter(null);
    if (shortObj) {
      setShorts((prev) =>
        prev.some((s) => s.id === shortObj.id) ? prev : [{ ...shortObj, isShort: true }, ...prev]
      );
    }
    setInitialShortId(shortId);
    setActiveTab('shorts');
  }, []);

  const handleRemoveHistoryItem = async (videoId: string) => {
    try {
      const updated = await removeWatchHistoryItem(clientUserKey, videoId);
      setWatchHistory(updated);
      clearWatchProgress(videoId);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed removing history item', 'error');
    }
  };

  const handleClearHistory = async () => {
    try {
      await clearWatchHistory(clientUserKey);
      setWatchHistory([]);
      clearWatchProgress();
      notify(copy.toastDeleted, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed clearing history', 'error');
    }
  };

  const watchLaterIdSet = useMemo(
    () => new Set(watchLater.map((w) => w.videoId)),
    [watchLater]
  );

  const handleToggleWatchLater = useCallback(
    async (video: YouTubeVideo) => {
      const exists = watchLaterIdSet.has(video.id);
      try {
        if (exists) {
          const updated = await removeFromWatchLater(clientUserKey, video.id);
          setWatchLater(updated);
          notify(copy.toastRemovedWatchLater, 'success');
        } else {
          const updated = await addToWatchLater(clientUserKey, video);
          setWatchLater(updated);
          notify(copy.toastSavedWatchLater, 'success');
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Watch Later failed', 'error');
      }
    },
    [clientUserKey, copy.toastRemovedWatchLater, copy.toastSavedWatchLater, watchLaterIdSet]
  );

  const handleToggleWatchLaterCard = useCallback(
    (video: YouTubeVideo) => {
      void handleToggleWatchLater(video);
    },
    [handleToggleWatchLater]
  );

  const handleOpenPlaylistModalCard = useCallback((video: YouTubeVideo) => {
    setPlaylistModalVideo(video);
  }, []);

  const handleRemoveWatchLaterById = async (videoId: string) => {
    try {
      const updated = await removeFromWatchLater(clientUserKey, videoId);
      setWatchLater(updated);
      notify(copy.toastRemovedWatchLater, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed removing Watch Later item', 'error');
    }
  };

  const handleShareVideo = useCallback(
    (video: YouTubeVideo) => {
      const shareTitle = lang === 'km' && video.titleKm ? video.titleKm : video.title;
      const shareText = `${shareTitle} — ${video.channelTitle}`;
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        void navigator.share({ title: shareTitle, text: shareText }).catch(() => {});
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        void navigator.clipboard
          .writeText(shareText)
          .then(() => notify(copy.toastLinkCopied, 'success'))
          .catch(() => {});
      }
    },
    [copy.toastLinkCopied, lang]
  );

  const handleToggleLanguage = () => {
    setLang((prev) => (prev === 'km' ? 'en' : 'km'));
  };

  const handleToggleAutoPlay = () => {
    setAutoPlay((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(AUTOPLAY_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      notify(next ? copy.autoPlayEnabledToast : copy.autoPlayDisabledToast, 'success');
      return next;
    });
  };

  const handleToggleBackgroundPlay = () => {
    setBackgroundPlay((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(BGPLAY_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      notify(next ? copy.backgroundPlayEnabledToast : copy.backgroundPlayDisabledToast, 'success');
      return next;
    });
  };

  const handleGoHomeFromPlayer = useCallback(() => {
    setPlayerMinimized(true);
    setActiveTab('home');
    setActiveChannelFilter(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const filteredRecentSearches = searchHistory
    .filter((item) => {
      const needle = stripZeroWidth(searchInput).trim().toLowerCase();
      if (!needle) return true;
      return stripZeroWidth(item.query).toLowerCase().includes(needle);
    })
    .slice(0, 8);

  // Real-time 1-character multi-language autocomplete & instant video suggestions (Khmer Unicode ZWSP-safe + English + Intl)
  useEffect(() => {
    const query = searchInput.normalize('NFC').trim();
    if (!query || (!searchDropdownOpen && !mobileSearchOpen)) {
      setInstantSuggestions([]);
      setInstantVideos([]);
      setLoadingSuggestions(false);
      return;
    }

    const needle = stripZeroWidth(query).toLowerCase();

    // 1. Instant 0ms bilingual local text suggestions (Khmer NFC + zero-width stripped + multi-token ranked)
    const localTexts = getLocalAutocompleteSuggestions(query);
    const historyMatches = searchHistory.map((h) => h.query);
    const mergedLocalSuggestions = rankBilingualSuggestions(
      query,
      [...historyMatches, ...localTexts, ...TRENDING_SEARCH_KEYWORDS],
      10
    );
    setInstantSuggestions(mergedLocalSuggestions);

    // 2. Instant 0ms matching videos from loaded Home & Shorts feeds
    const poolMap = new Map<string, YouTubeVideo>();
    for (const v of [...videosRef.current, ...shortsRef.current]) {
      if (!poolMap.has(v.id)) poolMap.set(v.id, v);
    }
    const localVideoMatches = Array.from(poolMap.values())
      .filter((v) => {
        const hay = stripZeroWidth(`${v.title} ${v.titleKm ?? ''} ${v.channelTitle}`).toLowerCase();
        return hay.includes(needle);
      })
      .sort((a, b) => {
        const aTitle = stripZeroWidth(`${a.title} ${a.titleKm ?? ''}`).toLowerCase();
        const bTitle = stripZeroWidth(`${b.title} ${b.titleKm ?? ''}`).toLowerCase();
        const aStarts = aTitle.startsWith(needle) ? 0 : 1;
        const bStarts = bTitle.startsWith(needle) ? 0 : 1;
        return aStarts - bStarts;
      })
      .slice(0, 8);
    setInstantVideos(localVideoMatches);

    // 3. Debounced live server autocomplete & matching videos (160ms)
    const controller = new AbortController();
    setLoadingSuggestions(true);
    const timer = window.setTimeout(() => {
      void fetchSearchSuggestions(query, controller.signal)
        .then((res) => {
          if (controller.signal.aborted) return;
          const nextSug = rankBilingualSuggestions(
            query,
            [...res.suggestions, ...mergedLocalSuggestions],
            10
          );
          if (nextSug.length < 10) {
            const seen = new Set(nextSug.map((s) => stripZeroWidth(s).trim().toLowerCase()));
            for (const s of [...res.suggestions, ...mergedLocalSuggestions]) {
              const k = stripZeroWidth(s).trim().toLowerCase();
              if (k && !seen.has(k)) {
                seen.add(k);
                nextSug.push(s);
              }
              if (nextSug.length >= 10) break;
            }
          }
          setInstantSuggestions(nextSug.slice(0, 10));

          const nextVids: YouTubeVideo[] = [];
          const vidIds = new Set<string>();
          for (const v of [...res.videos, ...localVideoMatches]) {
            if (!vidIds.has(v.id)) {
              vidIds.add(v.id);
              nextVids.push(v);
            }
          }
          setInstantVideos(nextVids.slice(0, 8));
        })
        .catch(() => {
          // Keep instant local matches cleanly
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setLoadingSuggestions(false);
          }
        });
    }, 160);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [mobileSearchOpen, searchDropdownOpen, searchHistory, searchInput]);

  // Combined keyboard-navigable search options for desktop dropdown
  const activeSearchOptions = React.useMemo<
    Array<{ type: 'recent' | 'suggestion'; id: string; query: string }>
  >(() => {
    const trimmed = searchInput.normalize('NFC').trim();
    if (!trimmed) {
      return filteredRecentSearches.map((item) => ({
        type: 'recent' as const,
        id: item.id,
        query: item.query,
      }));
    }
    const items: Array<{ type: 'recent' | 'suggestion'; id: string; query: string }> = [];
    const seen = new Set<string>();
    for (const h of filteredRecentSearches.slice(0, 3)) {
      const k = h.query.normalize('NFC').trim().toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        items.push({ type: 'recent', id: h.id, query: h.query });
      }
    }
    for (const s of instantSuggestions) {
      const k = s.normalize('NFC').trim().toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        items.push({ type: 'suggestion', id: `sug_${k}`, query: s });
      }
    }
    return items.slice(0, 8);
  }, [filteredRecentSearches, instantSuggestions, searchInput]);

  const executeSearch = (rawQuery: string) => {
    const trimmed = rawQuery.normalize('NFC').trim();
    setSearchInput(trimmed);
    // Keep persistent Miniplayer playing uninterrupted when searching
    if (activeVideo) {
      setPlayerMinimized(true);
    }
    channelReturnStackRef.current = [];
    setActiveChannelFilter(null);
    setActiveTab('home');
    setCommittedQuery(trimmed);
    setSearchDropdownOpen(false);
    setMobileSearchOpen(false);
    setHighlightedSearchIdx(-1);
    if (trimmed.length > 0) {
      // Capture every unique search query (Khmer & English) for dynamic JSON keywords & personalized feed
      captureClientSearchKeyword(trimmed);
      recordSearchInterest(trimmed);
      void recordSearchHistory(clientUserKey, trimmed)
        .then((updated) => setSearchHistory(updated))
        .catch((err) => console.error('Search history save error:', err));
    }
  };

  const executeSearchRef = useRef(executeSearch);
  executeSearchRef.current = executeSearch;

  const handleWatchVideoRef = useRef(handleWatchVideo);
  handleWatchVideoRef.current = handleWatchVideo;

  const handleSelectChannelRef = useRef(handleSelectChannel);
  handleSelectChannelRef.current = handleSelectChannel;

  const langRef = useRef(lang);
  langRef.current = lang;

  const handleIncomingSharePayload = useCallback(
    async (rawPayload: IncomingSharePayload | null | undefined) => {
      const parsed = parseIncomingSharePayload(rawPayload);
      if (!parsed) return;

      const textCopy = t(langRef.current);

      if (parsed.kind === 'video') {
        notify(textCopy.sharedVideoOpening, 'success');
        const resolved = await fetchVideoById(parsed.videoId, {
          title: parsed.title,
          isShort: parsed.isShort,
        });
        if (parsed.isShort || resolved.isShort) {
          setActiveChannelFilter(null);
          if (activeVideoRef.current) {
            setPlayerMinimized(true);
          }
          setShorts((prev) => [
            { ...resolved, isShort: true },
            ...prev.filter((item) => item.id !== resolved.id),
          ]);
          setInitialShortId(resolved.id);
          setActiveTab('shorts');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          setActiveChannelFilter(null);
          handleWatchVideoRef.current(resolved);
        }
        return;
      }

      if (parsed.kind === 'channel') {
        notify(textCopy.sharedChannelOpening, 'success');
        if (parsed.channelId) {
          handleSelectChannelRef.current({
            channelId: parsed.channelId,
            channelTitle: parsed.title || parsed.handle || 'Channel',
          });
        } else if (parsed.handle) {
          executeSearchRef.current(parsed.handle);
        }
        return;
      }

      if (parsed.kind === 'playlist') {
        notify(textCopy.sharedPlaylistOpening, 'success');
        const playlistVideos = await fetchYouTubePlaylistItems(parsed.playlistId);
        if (playlistVideos.length > 0) {
          setActiveChannelFilter(null);
          handleWatchVideoRef.current(playlistVideos[0]);
        } else if (parsed.title) {
          executeSearchRef.current(parsed.title);
        } else {
          executeSearchRef.current(parsed.playlistId);
        }
        return;
      }

      notify(textCopy.sharedSearchOpening, 'success');
      executeSearchRef.current(parsed.query);
    },
    []
  );

  // Consume incoming shares from PWA Web Share Target URL params or Android ACTION_SEND intents
  useEffect(() => {
    window.__camtubeOnNativeShare = (payload: IncomingSharePayload) => {
      void handleIncomingSharePayload(payload);
    };

    const pwaShare = readPwaShareFromLocation();
    if (pwaShare) {
      void handleIncomingSharePayload(pwaShare);
    } else {
      const androidShare = consumeAndroidPendingShare();
      if (androidShare) {
        void handleIncomingSharePayload(androidShare);
      }
    }

    return () => {
      if (window.__camtubeOnNativeShare) {
        delete window.__camtubeOnNativeShare;
      }
    };
  }, [handleIncomingSharePayload]);

  const lastDeepLinkRef = useRef<{ url: string; at: number }>({ url: '', at: 0 });

  const handleIncomingDeepLinkUrl = useCallback(
    async (rawUrl: string | null | undefined) => {
      if (!rawUrl) return;
      const now = Date.now();
      if (lastDeepLinkRef.current.url === rawUrl && now - lastDeepLinkRef.current.at < 1500) {
        return;
      }
      const parsed = parseCamTubeDeepLink(rawUrl);
      if (!parsed) return;
      lastDeepLinkRef.current = { url: rawUrl, at: now };

      if (parsed.kind === 'share') {
        await handleIncomingSharePayload(parsed.payload);
        return;
      }

      if (parsed.kind === 'video') {
        const resolved = await fetchVideoById(parsed.videoId, {
          isShort: parsed.isShort,
        });
        if (parsed.isShort || resolved.isShort) {
          setActiveChannelFilter(null);
          if (activeVideoRef.current) {
            setPlayerMinimized(true);
          }
          setShorts((prev) => [
            { ...resolved, isShort: true },
            ...prev.filter((item) => item.id !== resolved.id),
          ]);
          setInitialShortId(resolved.id);
          setActiveTab('shorts');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          setActiveChannelFilter(null);
          handleWatchVideoRef.current(resolved);
        }
        return;
      }

      if (parsed.kind === 'channel') {
        if (parsed.channelId) {
          handleSelectChannelRef.current({
            channelId: parsed.channelId,
            channelTitle: parsed.handle || 'Channel',
          });
        } else if (parsed.handle) {
          executeSearchRef.current(parsed.handle);
        }
        return;
      }

      if (parsed.kind === 'playlist') {
        const playlistVideos = await fetchYouTubePlaylistItems(parsed.playlistId);
        if (playlistVideos.length > 0) {
          setActiveChannelFilter(null);
          handleWatchVideoRef.current(playlistVideos[0]);
        } else {
          executeSearchRef.current(parsed.playlistId);
        }
        return;
      }

      if (parsed.kind === 'search') {
        executeSearchRef.current(parsed.query);
        return;
      }

      if (parsed.kind === 'tab') {
        setActiveChannelFilter(null);
        if (activeVideoRef.current) {
          setPlayerMinimized(true);
        }
        if (parsed.tab === 'playlists' && parsed.playlistsSection) {
          setPlaylistsSection(parsed.playlistsSection);
          setPlaylistsSectionTick((n) => n + 1);
        }
        setActiveTab(parsed.tab);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [handleIncomingSharePayload]
  );

  // Consume incoming Android App Links (camtubeapp.vercel.app & camtube.vercel.app),
  // Capacitor appUrlOpen events, and direct deep-link web URLs
  useEffect(() => {
    window.__camtubeOnDeepLink = (url: string) => {
      void handleIncomingDeepLinkUrl(url);
    };

    const unsubscribeCapacitor = subscribeCapacitorAppUrlOpen((url) => {
      void handleIncomingDeepLinkUrl(url);
    });

    const androidDeepLink = consumeAndroidPendingDeepLink();
    if (androidDeepLink) {
      void handleIncomingDeepLinkUrl(androidDeepLink);
    } else {
      const locationDeepLink = readDeepLinkFromLocation();
      if (locationDeepLink) {
        void handleIncomingDeepLinkUrl(locationDeepLink);
      }
    }

    return () => {
      unsubscribeCapacitor();
      if (window.__camtubeOnDeepLink) {
        delete window.__camtubeOnDeepLink;
      }
    };
  }, [handleIncomingDeepLinkUrl]);

  const handleVoiceError = useCallback(
    (code: VoiceSearchErrorCode) => {
      const text = t(lang);
      if (code === 'unsupported') {
        notify(text.voiceSearchUnsupported, 'error');
      } else if (code === 'not-allowed') {
        notify(text.voiceSearchDenied, 'error');
      } else if (code === 'no-speech') {
        notify(text.voiceSearchNoSpeech, 'error');
      } else {
        notify(text.voiceSearchError, 'error');
      }
    },
    [lang]
  );

  const voiceSearch = useVoiceSearch({
    lang,
    onInterimResult: (transcript) => {
      setSearchInput(transcript);
    },
    onFinalResult: (transcript) => {
      executeSearchRef.current(transcript);
    },
    onError: handleVoiceError,
  });

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isComposingRef.current) return;
    if (voiceSearch.isListening) {
      voiceSearch.stopListening();
    }
    if (
      searchDropdownOpen &&
      highlightedSearchIdx >= 0 &&
      highlightedSearchIdx < activeSearchOptions.length
    ) {
      executeSearch(activeSearchOptions[highlightedSearchIdx].query);
      return;
    }
    executeSearch(searchInput);
  };

  const handleRemoveSearchHistory = async (id: string) => {
    try {
      const updated = await removeSearchHistoryItem(clientUserKey, id);
      setSearchHistory(updated);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed removing search item', 'error');
    }
  };

  const handleClearSearchHistory = async () => {
    try {
      await clearSearchHistory(clientUserKey);
      setSearchHistory([]);
      setSearchDropdownOpen(false);
      setHighlightedSearchIdx(-1);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed clearing search history', 'error');
    }
  };

  const handleRateVideo = async (video: YouTubeVideo, nextRating: RatingState) => {
    try {
      if (nextRating === 'like') {
        recordLikeInterest(video);
      }
      const [proxyRes, saved] = await Promise.all([
        proxyVideoRating(video.id, nextRating),
        saveLocalInteraction(clientUserKey, video, nextRating),
      ]);
      setInteractions((prev) => ({ ...prev, [video.id]: saved }));
      notify(
        proxyRes.queuedOffline
          ? copy.offlineQueuedToast
          : nextRating === 'like'
            ? copy.toastLiked
            : copy.toastDisliked,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Rating failed', 'error');
    }
  };

  const handleToggleSubscribeChannel = async (channel: ChannelNavigationTarget) => {
    const alreadySubscribed = subscriptions.some((s) => s.channelId === channel.channelId);
    try {
      if (alreadySubscribed) {
        const [proxyRes] = await Promise.all([
          proxyUnsubscribeChannel(channel.channelId),
          removeLocalSubscription(clientUserKey, channel.channelId),
        ]);
        setSubscriptions((prev) => prev.filter((s) => s.channelId !== channel.channelId));
        notify(
          proxyRes.queuedOffline ? copy.offlineQueuedToast : copy.toastUnsubscribed,
          'success'
        );
      } else {
        const payload = {
          channelId: channel.channelId,
          channelTitle: channel.channelTitle,
          channelAvatarUrl: channel.channelAvatarUrl || '',
          subscriberCount: channel.subscriberCount || '',
          uploadsPlaylistId:
            channel.uploadsPlaylistId ||
            (channel.channelId.startsWith('UC')
              ? `UU${channel.channelId.slice(2)}`
              : channel.channelId),
        };
        const [proxyRes, saved] = await Promise.all([
          proxySubscribeChannel(channel.channelId),
          saveLocalSubscription(clientUserKey, payload),
        ]);
        recordSubscribeInterest(channel.channelTitle);
        setSubscriptions((prev) => [saved, ...prev.filter((s) => s.channelId !== saved.channelId)]);
        notify(proxyRes.queuedOffline ? copy.offlineQueuedToast : copy.toastSubscribed, 'success');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Subscription action failed', 'error');
    }
  };

  const handleToggleSubscribe = async (video: YouTubeVideo) => {
    await handleToggleSubscribeChannel({
      channelId: video.channelId,
      channelTitle: video.channelTitle,
      channelAvatarUrl: video.channelAvatarUrl,
      subscriberCount: video.subscriberCount,
      uploadsPlaylistId: video.uploadsPlaylistId,
    });
  };

  const handleUnsubscribeFromList = async (channelId: string) => {
    try {
      await Promise.all([
        proxyUnsubscribeChannel(channelId),
        removeLocalSubscription(clientUserKey, channelId),
      ]);
      setSubscriptions((prev) => prev.filter((s) => s.channelId !== channelId));
      notify(copy.toastUnsubscribed, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unsubscribe failed', 'error');
    }
  };

  const handleSaveToExistingPlaylist = async (playlistId: string) => {
    if (!playlistModalVideo) return;
    setSavingToPlaylist(true);
    try {
      await addLocalPlaylistItem(clientUserKey, playlistId, playlistModalVideo, '');
      await refreshLocalState();
      setPlaylistModalVideo(null);
      notify(copy.toastAddedToPlaylist, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed saving video', 'error');
    } finally {
      setSavingToPlaylist(false);
    }
  };

  const handleQuickCreateAndSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = quickPlaylistTitle.trim();
    if (!title || !playlistModalVideo) return;
    setSavingToPlaylist(true);
    try {
      const created = await createLocalPlaylist(clientUserKey, {
        title,
        description: '',
        category: 'music',
        coverImageUrl: playlistModalVideo.thumbnailUrl,
        isPublic: false,
      });
      await addLocalPlaylistItem(clientUserKey, created.id, playlistModalVideo, '');
      await refreshLocalState();
      setQuickPlaylistTitle('');
      setPlaylistModalVideo(null);
      notify(copy.toastAddedToPlaylist, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed creating playlist', 'error');
    } finally {
      setSavingToPlaylist(false);
    }
  };

  // Authentic 5-Tab Navigation
  const navItems: Array<{ id: ActiveTab; label: string; icon: React.ReactNode }> = [
    { id: 'home', label: copy.navHome, icon: <Home className="w-5 h-5" /> },
    { id: 'shorts', label: copy.navShorts, icon: <Flame className="w-5 h-5" /> },
    { id: 'subscriptions', label: copy.navSubscriptions, icon: <Tv className="w-5 h-5" /> },
    { id: 'playlists', label: copy.navPlaylists, icon: <ListVideo className="w-5 h-5" /> },
    { id: 'you', label: copy.navAboutUs, icon: <Info className="w-5 h-5" /> },
  ];

  // Persistent Miniplayer: NEVER destroy activeVideo when switching across ANY tab,
  // while cleanly resetting stale modals, search overlays, and channel filter state.
  const handleNavSelect = (tab: ActiveTab) => {
    channelReturnStackRef.current = [];
    setPlaylistModalVideo(null);
    setSearchDropdownOpen(false);
    setMobileSearchOpen(false);
    setActiveChannelFilter(null);
    setActiveTab(tab);
    if (activeVideoRef.current) {
      setPlayerMinimized(true);
    }
    if (tab !== 'shorts') {
      setInitialShortId(null);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenOfflineDownloads = useCallback(() => {
    channelReturnStackRef.current = [];
    setPlaylistModalVideo(null);
    setSearchDropdownOpen(false);
    setMobileSearchOpen(false);
    setActiveChannelFilter(null);
    setPlaylistsSection('offline');
    setPlaylistsSectionTick((n) => n + 1);
    setActiveTab('playlists');
    if (activeVideoRef.current) {
      setPlayerMinimized(true);
    }
    setInitialShortId(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  // Unified Search Results (no 3-tab filter bar — shows mixed Shorts shelf + videos directly)
  const isSearchMode = Boolean(committedQuery && !activeChannelFilter);
  const combinedSearchShorts = React.useMemo(() => {
    if (!isSearchMode) return [];
    const map = new Map<string, YouTubeVideo>();
    for (const s of [...searchShorts, ...videos.filter((v) => isVideoShortUnderOneMinute(v))]) {
      if (!map.has(s.id) && isVideoShortUnderOneMinute(s)) {
        map.set(s.id, { ...s, isShort: true });
      }
    }
    return Array.from(map.values());
  }, [isSearchMode, searchShorts, videos]);

  // Regular Home & Search feed strictly excludes Shorts (< 60s), and seamlessly includes
  // offline downloaded videos when disconnected so Home never shows an empty screen offline.
  const displayedHomeVideos = React.useMemo(() => {
    const regular = videos.filter((v) => isRegularLongFormVideo(v));
    if (!isOnline && offlineDownloads.length > 0) {
      const seen = new Set<string>();
      const merged: YouTubeVideo[] = [];
      for (const rec of offlineDownloads) {
        if (!seen.has(rec.videoId)) {
          seen.add(rec.videoId);
          merged.push(rec.video);
        }
      }
      for (const v of regular) {
        if (!seen.has(v.id)) {
          seen.add(v.id);
          merged.push(v);
        }
      }
      return merged;
    }
    return regular;
  }, [videos, isOnline, offlineDownloads]);

  const offlineKnownVideos = React.useMemo(
    () => offlineDownloads.map((rec) => rec.video),
    [offlineDownloads]
  );

  const topFeedVideos = displayedHomeVideos.slice(0, 4);
  const restFeedVideos = displayedHomeVideos.slice(4);
  const showShortsShelf =
    !loadingVideos && !committedQuery && !activeChannelFilter && shorts.length > 0;
  const isChannelSubscribed = activeChannelFilter
    ? subscriptions.some((s) => s.channelId === activeChannelFilter.channelId)
    : false;

  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-white dark:bg-[#0F0F0F] text-[#0F0F0F] dark:text-[#F1F1F1] transition-colors">
      {/* Sticky High-Contrast Opaque Top App Bar (Hidden when Watch Player is open so video pins firmly to top with zero white gap) */}
      {!isFullWatchOpen && (
      <header className="sticky top-0 z-30 pt-safe bg-white dark:bg-[#0F0F0F] text-[#0F0F0F] dark:text-white border-b border-[#E5E5E5] dark:border-[#272727] shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:shadow-none">
        <div className="h-14 px-3 sm:px-4 flex items-center justify-between gap-3">
          {/* Left: Desktop Sidebar Hamburger + CamTube Red Play Logo */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSidebarExpanded((prev) => !prev)}
              aria-label="Toggle navigation sidebar"
              className="hidden lg:inline-flex items-center justify-center w-10 h-10 rounded-full hover:bg-[#F2F2F2] dark:hover:bg-[#272727] text-[#0F0F0F] dark:text-[#F1F1F1] transition-colors cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={() => {
                channelReturnStackRef.current = [];
                setActiveChannelFilter(null);
                setActiveTab('home');
                if (activeVideo) {
                  setPlayerMinimized(true);
                }
                void handleRefreshHomeFeed();
              }}
              className="inline-flex items-center gap-2 py-1 pr-1 cursor-pointer"
            >
              <img
                src="/logo.png"
                alt="CamTube"
                width={38}
                height={26}
                className="h-[26px] w-auto object-contain shrink-0 select-none"
              />
              <span className="text-lg font-extrabold tracking-tight text-[#0F0F0F] dark:text-white whitespace-nowrap">
                {copy.brand}
              </span>
            </button>
          </div>

          {/* Center: Desktop Search Bar + Real-Time Autocomplete & Instant Results Dropdown */}
          <div ref={desktopSearchRef} className="hidden md:block relative flex-1 max-w-xl mx-auto">
            <form onSubmit={handleSearchSubmit} className="flex items-center">
              <div className="relative flex-1">
                <input
                  type="text"
                  inputMode="text"
                  enterKeyHint="search"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  lang={lang}
                  role="combobox"
                  aria-expanded={
                    searchDropdownOpen &&
                    (!searchInput.trim() ||
                      activeSearchOptions.length > 0 ||
                      instantVideos.length > 0)
                  }
                  aria-autocomplete="list"
                  aria-controls="desktop-recent-searches"
                  value={searchInput}
                  onFocus={() => setSearchDropdownOpen(true)}
                  onCompositionStart={() => {
                    isComposingRef.current = true;
                  }}
                  onCompositionEnd={() => {
                    isComposingRef.current = false;
                  }}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSearchInput(val);
                    setSearchDropdownOpen(true);
                    setHighlightedSearchIdx(-1);
                    if (!val.trim() && committedQuery) {
                      setCommittedQuery('');
                      setSearchShorts([]);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || isComposingRef.current) return;
                    if (e.key === 'Escape') {
                      setSearchDropdownOpen(false);
                      setHighlightedSearchIdx(-1);
                      return;
                    }
                    if (!searchDropdownOpen || activeSearchOptions.length === 0) return;
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setHighlightedSearchIdx((prev) =>
                        prev < activeSearchOptions.length - 1 ? prev + 1 : 0
                      );
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setHighlightedSearchIdx((prev) =>
                        prev > 0 ? prev - 1 : activeSearchOptions.length - 1
                      );
                    }
                  }}
                  placeholder={
                    voiceSearch.isListening
                      ? lang === 'km'
                        ? copy.voiceListeningKm
                        : copy.voiceListeningEn
                      : copy.searchPlaceholder
                  }
                  className="w-full h-10 pl-4 pr-10 rounded-l-full border border-[#CCCCCC] dark:border-[#303030] bg-white dark:bg-[#121212] text-sm text-[#0F0F0F] dark:text-[#F1F1F1] placeholder:text-[#606060] dark:placeholder:text-[#888888] focus:outline-none focus:border-[#717171] dark:focus:border-[#606060]"
                />
                {searchInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchInput('');
                      setCommittedQuery('');
                      setSearchShorts([]);
                      setInstantSuggestions([]);
                      setInstantVideos([]);
                      setHighlightedSearchIdx(-1);
                    }}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full flex items-center justify-center text-[#606060] dark:text-[#AAAAAA] hover:bg-[#F2F2F2] dark:hover:bg-[#272727] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                aria-label={copy.searchBtn}
                className="h-10 px-5 rounded-r-full border border-l-0 border-[#CCCCCC] dark:border-[#303030] bg-[#F8F8F8] dark:bg-[#222222] hover:bg-[#F0F0F0] dark:hover:bg-[#303030] text-[#0F0F0F] dark:text-[#F1F1F1] flex items-center justify-center transition-colors cursor-pointer shrink-0"
              >
                <Search className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!voiceSearch.isListening) {
                    setSearchDropdownOpen(false);
                    setHighlightedSearchIdx(-1);
                  }
                  voiceSearch.toggleListening();
                }}
                aria-label={voiceSearch.isListening ? copy.voiceSearchStop : copy.voiceSearch}
                aria-pressed={voiceSearch.isListening}
                title={voiceSearch.isListening ? copy.voiceSearchStop : copy.voiceSearch}
                className={`relative ml-2 w-10 h-10 rounded-full flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                  voiceSearch.isListening
                    ? 'bg-[#FF0000] text-white shadow-sm'
                    : 'bg-[#F2F2F2] dark:bg-[#272727] text-[#0F0F0F] dark:text-[#F1F1F1] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F]'
                }`}
              >
                {voiceSearch.isListening && (
                  <span className="absolute inset-0 rounded-full bg-[#FF0000]/45 animate-ping" />
                )}
                {voiceSearch.isListening ? (
                  <MicOff className="w-4 h-4 relative z-10" />
                ) : (
                  <Mic className="w-4 h-4 relative z-10" />
                )}
              </button>
            </form>

            {voiceSearch.isListening && (
              <div
                role="status"
                className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 rounded-2xl border border-[#FF0000]/30 bg-white dark:bg-[#212121] px-4 py-3 shadow-2xl flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="relative flex h-3 w-3 shrink-0">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#FF0000] opacity-75" />
                    <span className="relative inline-flex rounded-full h-3 w-3 bg-[#FF0000]" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#FF0000]">
                      {lang === 'km' ? copy.voiceListeningKm : copy.voiceListeningEn}
                    </p>
                    <p className="text-sm font-medium text-[#0F0F0F] dark:text-[#F1F1F1] truncate">
                      {voiceSearch.interimTranscript || copy.voiceSpeakNow}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={voiceSearch.stopListening}
                  className="px-3 py-1 rounded-full bg-[#F2F2F2] dark:bg-[#333333] text-xs font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] shrink-0 cursor-pointer"
                >
                  {copy.cancel}
                </button>
              </div>
            )}

            {!voiceSearch.isListening &&
              searchDropdownOpen &&
              (!searchInput.trim() ||
                activeSearchOptions.length > 0 ||
                instantVideos.length > 0) && (
                <div
                  id="desktop-recent-searches"
                  role="listbox"
                  aria-label={
                    searchInput.trim() ? copy.instantSuggestions : copy.trendingSearchesTitle
                  }
                  className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 rounded-2xl border border-[#E5E5E5] dark:border-[#303030] bg-white dark:bg-[#212121] shadow-2xl overflow-hidden max-h-[75vh] overflow-y-auto"
                >
                  {activeSearchOptions.length > 0 && (
                    <>
                      <div className="flex items-center justify-between px-4 py-2 border-b border-[#E5E5E5] dark:border-[#303030]">
                        <span className="text-xs font-semibold text-[#606060] dark:text-[#AAAAAA] flex items-center gap-1.5">
                          <span>
                            {searchInput.trim() ? copy.instantSuggestions : copy.recentSearches}
                          </span>
                          {loadingSuggestions && (
                            <Loader2 className="w-3 h-3 animate-spin text-[#FF0000]" />
                          )}
                        </span>
                        {!searchInput.trim() && filteredRecentSearches.length > 0 && (
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => void handleClearSearchHistory()}
                            className="text-xs font-medium text-[#606060] dark:text-[#AAAAAA] hover:text-[#FF0000] cursor-pointer"
                          >
                            {copy.clearRecentSearches}
                          </button>
                        )}
                      </div>
                      <ul className="py-1">
                        {activeSearchOptions.map((item, idx) => {
                          const highlighted = idx === highlightedSearchIdx;
                          return (
                            <li
                              key={item.id}
                              role="option"
                              aria-selected={highlighted}
                              className={`flex items-center justify-between gap-2 px-2 ${
                                highlighted
                                  ? 'bg-[#F2F2F2] dark:bg-[#3F3F3F]'
                                  : 'hover:bg-[#F2F2F2] dark:hover:bg-[#333333]'
                              }`}
                            >
                              <button
                                type="button"
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => executeSearch(item.query)}
                                className="flex-1 min-w-0 min-h-[40px] flex items-center gap-3 px-2 text-left text-sm text-[#0F0F0F] dark:text-[#F1F1F1] cursor-pointer"
                              >
                                {item.type === 'recent' ? (
                                  <Clock className="w-4 h-4 text-[#606060] dark:text-[#AAAAAA] shrink-0" />
                                ) : (
                                  <Search className="w-4 h-4 text-[#606060] dark:text-[#AAAAAA] shrink-0" />
                                )}
                                <span className="truncate font-medium">{item.query}</span>
                              </button>
                              {item.type === 'recent' && (
                                <button
                                  type="button"
                                  aria-label={copy.removeSearchItem}
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    void handleRemoveSearchHistory(item.id);
                                  }}
                                  className="w-8 h-8 rounded-full flex items-center justify-center text-[#606060] dark:text-[#AAAAAA] hover:text-[#FF0000] cursor-pointer shrink-0"
                                >
                                  <X className="w-4 h-4" />
                                </button>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </>
                  )}

                  {!searchInput.trim() && (
                    <div
                      className={
                        activeSearchOptions.length > 0
                          ? 'border-t border-[#E5E5E5] dark:border-[#303030] p-3.5'
                          : 'p-3.5'
                      }
                    >
                      <div className="mb-2.5 flex items-center justify-between">
                        <span className="text-xs font-semibold text-[#0F0F0F] dark:text-[#F1F1F1]">
                          {copy.trendingSearchesTitle}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {TRENDING_SEARCH_KEYWORDS.map((keyword) => (
                          <button
                            key={keyword}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => executeSearch(keyword)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#F2F2F2] dark:bg-[#2E2E2E] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F] text-xs font-medium text-[#0F0F0F] dark:text-[#F1F1F1] transition-colors cursor-pointer text-left"
                          >
                            <Search className="w-3 h-3 text-[#606060] dark:text-[#AAAAAA] shrink-0" />
                            <span>{keyword}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {searchInput.trim().length > 0 && instantVideos.length > 0 && (
                    <div className="border-t border-[#E5E5E5] dark:border-[#303030]">
                      <div className="px-4 py-2 text-xs font-semibold text-[#606060] dark:text-[#AAAAAA]">
                        {copy.matchingVideos}
                      </div>
                      <div className="pb-1.5">
                        {instantVideos.map((vid) => {
                          const title = lang === 'km' && vid.titleKm ? vid.titleKm : vid.title;
                          return (
                            <button
                              key={vid.id}
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                setSearchDropdownOpen(false);
                                if (isVideoShortUnderOneMinute(vid)) {
                                  handleOpenShort(vid.id, vid);
                                } else {
                                  handleWatchVideo(vid);
                                }
                              }}
                              className="w-full px-3 py-1.5 flex items-center gap-3 text-left hover:bg-[#F2F2F2] dark:hover:bg-[#333333] transition-colors cursor-pointer"
                            >
                              <VideoThumbnail
                                src={vid.thumbnailUrl}
                                alt={title}
                                videoId={vid.id}
                                duration={vid.duration}
                                className="w-20 aspect-video rounded-md shrink-0"
                              />
                              <div className="min-w-0 flex-1">
                                <p className="text-xs sm:text-sm font-medium text-[#0F0F0F] dark:text-[#F1F1F1] line-clamp-1">
                                  {title}
                                </p>
                                <p className="text-[11px] text-[#606060] dark:text-[#AAAAAA] truncate">
                                  {vid.channelTitle}
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
          </div>

          {/* Right: Mobile Search & Voice Search Icons, PWA Install, Single Full-Size National Flag Toggle, Dark/Light Theme Toggle */}
          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setMobileSearchOpen(true)}
              aria-label={copy.searchBtn}
              className="md:hidden w-9 h-9 rounded-full flex items-center justify-center text-[#0F0F0F] dark:text-[#F1F1F1] hover:bg-[#F2F2F2] dark:hover:bg-[#272727] transition-colors cursor-pointer"
            >
              <Search className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={() => {
                if (voiceSearch.isListening) {
                  voiceSearch.stopListening();
                } else {
                  setMobileSearchOpen(true);
                  voiceSearch.startListening();
                }
              }}
              aria-label={voiceSearch.isListening ? copy.voiceSearchStop : copy.voiceSearch}
              aria-pressed={voiceSearch.isListening}
              title={voiceSearch.isListening ? copy.voiceSearchStop : copy.voiceSearch}
              className={`relative md:hidden w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                voiceSearch.isListening
                  ? 'bg-[#FF0000] text-white shadow-sm'
                  : 'text-[#0F0F0F] dark:text-[#F1F1F1] hover:bg-[#F2F2F2] dark:hover:bg-[#272727]'
              }`}
            >
              {voiceSearch.isListening && (
                <span className="absolute inset-0 rounded-full bg-[#FF0000]/45 animate-ping" />
              )}
              {voiceSearch.isListening ? (
                <MicOff className="w-4 h-4 relative z-10" />
              ) : (
                <Mic className="w-4 h-4 relative z-10" />
              )}
            </button>

            <div className="hidden sm:flex items-center">
              <PWAInstallButton lang={lang} />
            </div>

            <NotificationBellButton
              lang={lang}
              open={notificationCenterOpen}
              onOpenChange={setNotificationCenterOpen}
              refreshing={refreshingNotifications}
              onRefreshNotifications={() => handleRefreshNotifications(true)}
              onWatchVideo={handleWatchVideo}
            />

            <LanguageFlagSwitch lang={lang} onSelect={setLang} />

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              aria-label={copy.darkModeLabel}
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center text-[#0F0F0F] dark:text-[#F1F1F1] hover:bg-[#F2F2F2] dark:hover:bg-[#272727] transition-colors cursor-pointer"
            >
              {darkMode ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
            </button>
          </div>
        </div>
      </header>
      )}

      {/* Full-Screen Mobile Search Overlay (Safe Area Top + 1-Char Instant Autocomplete & Video Results) */}
      {mobileSearchOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-white dark:bg-[#0F0F0F] flex flex-col md:hidden"
        >
          <div className="pt-safe border-b border-[#E5E5E5] dark:border-[#272727]">
            <div className="h-14 px-2 flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (voiceSearch.isListening) {
                    voiceSearch.stopListening();
                  }
                  setMobileSearchOpen(false);
                }}
                aria-label={copy.backToExplore}
                className="w-10 h-10 rounded-full flex items-center justify-center text-[#0F0F0F] dark:text-[#F1F1F1] hover:bg-[#F2F2F2] dark:hover:bg-[#272727] cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <form onSubmit={handleSearchSubmit} className="flex-1 flex items-center gap-1.5">
                <div className="relative flex-1">
                  <input
                    ref={mobileSearchInputRef}
                    type="text"
                    inputMode="text"
                    enterKeyHint="search"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    lang={lang}
                    value={searchInput}
                    onCompositionStart={() => {
                      isComposingRef.current = true;
                    }}
                    onCompositionEnd={() => {
                      isComposingRef.current = false;
                    }}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSearchInput(val);
                      if (!val.trim() && committedQuery) {
                        setCommittedQuery('');
                        setSearchShorts([]);
                      }
                    }}
                    placeholder={
                      voiceSearch.isListening
                        ? lang === 'km'
                          ? copy.voiceListeningKm
                          : copy.voiceListeningEn
                        : copy.searchPlaceholder
                    }
                    className="w-full h-10 pl-4 pr-9 rounded-full bg-[#F2F2F2] dark:bg-[#272727] text-sm text-[#0F0F0F] dark:text-[#F1F1F1] placeholder:text-[#606060] dark:placeholder:text-[#AAAAAA] focus:outline-none"
                  />
                  {searchInput && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchInput('');
                        setCommittedQuery('');
                        setSearchShorts([]);
                        setInstantSuggestions([]);
                        setInstantVideos([]);
                      }}
                      aria-label="Clear"
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full flex items-center justify-center text-[#606060] dark:text-[#AAAAAA] hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={voiceSearch.toggleListening}
                  aria-label={voiceSearch.isListening ? copy.voiceSearchStop : copy.voiceSearch}
                  aria-pressed={voiceSearch.isListening}
                  className={`relative w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                    voiceSearch.isListening
                      ? 'bg-[#FF0000] text-white'
                      : 'bg-[#F2F2F2] dark:bg-[#272727] text-[#0F0F0F] dark:text-[#F1F1F1]'
                  }`}
                >
                  {voiceSearch.isListening && (
                    <span className="absolute inset-0 rounded-full bg-[#FF0000]/45 animate-ping" />
                  )}
                  {voiceSearch.isListening ? (
                    <MicOff className="w-4 h-4 relative z-10" />
                  ) : (
                    <Mic className="w-4 h-4 relative z-10" />
                  )}
                </button>
                <button
                  type="submit"
                  aria-label={copy.searchBtn}
                  className="w-10 h-10 rounded-full bg-[#F2F2F2] dark:bg-[#272727] flex items-center justify-center text-[#0F0F0F] dark:text-[#F1F1F1] shrink-0 cursor-pointer"
                >
                  <Search className="w-4 h-4" />
                </button>
              </form>
            </div>
          </div>

          {voiceSearch.isListening && (
            <div className="mx-3 mt-3 rounded-2xl border border-[#FF0000]/30 bg-[#FF0000]/5 dark:bg-[#FF0000]/10 px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="relative flex h-3 w-3 shrink-0">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#FF0000] opacity-75" />
                  <span className="relative inline-flex rounded-full h-3 w-3 bg-[#FF0000]" />
                </span>
                <p className="text-sm font-medium text-[#0F0F0F] dark:text-[#F1F1F1] truncate">
                  {voiceSearch.interimTranscript || copy.voiceSpeakNow}
                </p>
              </div>
              <button
                type="button"
                onClick={voiceSearch.stopListening}
                className="px-3 py-1 rounded-full bg-[#F2F2F2] dark:bg-[#333333] text-xs font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] shrink-0 cursor-pointer"
              >
                {copy.cancel}
              </button>
            </div>
          )}

          <div className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
            {activeSearchOptions.length > 0 && (
              <div className="space-y-1">
                <div className="flex items-center justify-between px-2 py-1">
                  <span className="text-xs font-semibold text-[#606060] dark:text-[#AAAAAA] flex items-center gap-1.5">
                    <span>
                      {searchInput.trim() ? copy.instantSuggestions : copy.recentSearches}
                    </span>
                    {loadingSuggestions && (
                      <Loader2 className="w-3 h-3 animate-spin text-[#FF0000]" />
                    )}
                  </span>
                  {!searchInput.trim() && filteredRecentSearches.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleClearSearchHistory()}
                      className="text-xs font-medium text-[#606060] dark:text-[#AAAAAA] hover:text-[#FF0000] cursor-pointer"
                    >
                      {copy.clearRecentSearches}
                    </button>
                  )}
                </div>
                {activeSearchOptions.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-xl hover:bg-[#F2F2F2] dark:hover:bg-[#272727] px-2"
                  >
                    <button
                      type="button"
                      onClick={() => executeSearch(item.query)}
                      className="flex-1 min-h-[46px] flex items-center gap-3 text-left text-sm text-[#0F0F0F] dark:text-[#F1F1F1] min-w-0 cursor-pointer"
                    >
                      {item.type === 'recent' ? (
                        <Clock className="w-4 h-4 text-[#606060] dark:text-[#AAAAAA] shrink-0" />
                      ) : (
                        <Search className="w-4 h-4 text-[#606060] dark:text-[#AAAAAA] shrink-0" />
                      )}
                      <span className="truncate font-medium">{item.query}</span>
                    </button>
                    {item.type === 'recent' && (
                      <button
                        type="button"
                        aria-label={copy.removeSearchItem}
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          void handleRemoveSearchHistory(item.id);
                        }}
                        className="w-9 h-9 rounded-full flex items-center justify-center text-[#606060] dark:text-[#AAAAAA] hover:text-[#FF0000] cursor-pointer shrink-0"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {!searchInput.trim() && (
              <div
                className={
                  activeSearchOptions.length > 0
                    ? 'pt-3 border-t border-[#E5E5E5] dark:border-[#272727] space-y-2.5'
                    : 'space-y-2.5'
                }
              >
                <p className="px-2 text-xs font-semibold text-[#0F0F0F] dark:text-[#F1F1F1]">
                  {copy.trendingSearchesTitle}
                </p>
                <div className="flex flex-wrap gap-2 px-1 pb-4">
                  {TRENDING_SEARCH_KEYWORDS.map((keyword) => (
                    <button
                      key={keyword}
                      type="button"
                      onClick={() => executeSearch(keyword)}
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 py-1.5 rounded-full bg-[#F2F2F2] dark:bg-[#272727] active:bg-[#E5E5E5] dark:active:bg-[#3F3F3F] text-xs font-medium text-[#0F0F0F] dark:text-[#F1F1F1] transition-colors cursor-pointer text-left"
                    >
                      <Search className="w-3.5 h-3.5 text-[#606060] dark:text-[#AAAAAA] shrink-0" />
                      <span>{keyword}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {searchInput.trim().length > 0 && instantVideos.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-[#E5E5E5] dark:border-[#272727]">
                <p className="px-2 text-xs font-semibold text-[#606060] dark:text-[#AAAAAA]">
                  {copy.matchingVideos}
                </p>
                <div className="space-y-1.5">
                  {instantVideos.map((vid) => {
                    const title = lang === 'km' && vid.titleKm ? vid.titleKm : vid.title;
                    return (
                      <button
                        key={vid.id}
                        type="button"
                        onClick={() => {
                          setMobileSearchOpen(false);
                          if (isVideoShortUnderOneMinute(vid)) {
                            handleOpenShort(vid.id, vid);
                          } else {
                            handleWatchVideo(vid);
                          }
                        }}
                        className="w-full p-2 rounded-xl flex items-center gap-3 text-left hover:bg-[#F2F2F2] dark:hover:bg-[#272727] transition-colors cursor-pointer"
                      >
                        <VideoThumbnail
                          src={vid.thumbnailUrl}
                          alt={title}
                          videoId={vid.id}
                          duration={vid.duration}
                          className="w-24 aspect-video rounded-lg shrink-0"
                        />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p className="text-xs font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] line-clamp-2 leading-snug">
                            {title}
                          </p>
                          <p className="text-[11px] text-[#606060] dark:text-[#AAAAAA] truncate">
                            {vid.channelTitle}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Body Layout: Collapsible Desktop Left Sidebar + Main Viewport */}
      <div className={isFullWatchOpen ? 'flex min-h-screen' : 'flex min-h-screen-header'}>
        {/* Collapsible Desktop Sidebar (Hidden on Mobile & Full Watch Page) */}
        {!isFullWatchOpen && (
          <aside
            className={`hidden lg:flex lg:flex-col lg:fixed lg:top-header-safe lg:bottom-0 lg:left-0 z-20 bg-white dark:bg-[#0F0F0F] border-r border-[#E5E5E5] dark:border-[#272727] transition-all duration-200 ${
              sidebarExpanded ? 'w-56 px-3 py-3' : 'w-[72px] px-1.5 py-3'
            }`}
          >
            <nav className="space-y-1">
              {navItems.map((item) => {
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavSelect(item.id)}
                    title={item.label}
                    className={`w-full rounded-xl transition-colors cursor-pointer ${
                      sidebarExpanded
                        ? 'flex items-center gap-4 min-h-[44px] px-3 text-sm'
                        : 'flex flex-col items-center justify-center gap-1 py-3 px-1 text-[10px]'
                    } ${
                      active
                        ? 'bg-[#F2F2F2] dark:bg-[#272727] font-semibold text-[#0F0F0F] dark:text-white'
                        : 'text-[#0F0F0F] dark:text-[#F1F1F1] hover:bg-[#F2F2F2] dark:hover:bg-[#272727]'
                    }`}
                  >
                    <span className={active ? 'text-[#FF0000]' : ''}>{item.icon}</span>
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* Quick Subscribed Channels in Expanded Desktop Sidebar */}
            {sidebarExpanded && subscriptions.length > 0 && (
              <div className="mt-5 pt-4 border-t border-[#E5E5E5] dark:border-[#272727] space-y-1 overflow-y-auto no-scrollbar">
                <p className="px-3 pb-1 text-xs font-semibold text-[#606060] dark:text-[#AAAAAA]">
                  {copy.navSubscriptions}
                </p>
                {subscriptions.slice(0, 8).map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() =>
                      handleSelectChannel({
                        channelId: sub.channelId,
                        channelTitle: sub.channelTitle,
                        channelAvatarUrl: sub.channelAvatarUrl,
                        subscriberCount: sub.subscriberCount,
                        uploadsPlaylistId: sub.uploadsPlaylistId,
                      })
                    }
                    className="w-full flex items-center gap-3 min-h-[40px] px-3 rounded-xl text-xs font-medium text-[#0F0F0F] dark:text-[#F1F1F1] hover:bg-[#F2F2F2] dark:hover:bg-[#272727] transition-colors cursor-pointer"
                  >
                    <span className="w-6 h-6 rounded-full overflow-hidden bg-[#272727] text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                      {sub.channelAvatarUrl ? (
                        <img
                          src={sub.channelAvatarUrl}
                          alt={sub.channelTitle}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        sub.channelTitle.slice(0, 1).toUpperCase()
                      )}
                    </span>
                    <span className="truncate">{sub.channelTitle}</span>
                  </button>
                ))}
              </div>
            )}
          </aside>
        )}

        {/* Main Viewport */}
        <main
          className={`flex-1 min-w-0 transition-all duration-200 ${
            !isFullWatchOpen && !activeChannelFilter && activeTab === 'shorts'
              ? 'pb-0'
              : !isFullWatchOpen &&
                  !playerBubbleMode &&
                  (activeVideo || displayedHomeVideos.length > 0 || watchHistory.length > 0)
                ? playerBarExpanded
                  ? 'pb-52 lg:pb-40'
                  : 'pb-32 lg:pb-20'
                : 'pb-20 lg:pb-6'
          } ${
            isFullWatchOpen ? 'lg:pl-0' : sidebarExpanded ? 'lg:pl-56' : 'lg:pl-[72px]'
          }`}
        >
          {/* Persistent Video Player (Never unmounts across tabs for uninterrupted 24/7 Miniplayer & Background Play) */}
          {activeVideo && (
            <VideoPlayerView
              lang={lang}
              video={activeVideo}
              currentRating={interactions[activeVideo.id]?.rating ?? 'none'}
              isSubscribed={subscriptions.some((s) => s.channelId === activeVideo.channelId)}
              isInWatchLater={watchLaterIdSet.has(activeVideo.id)}
              recommendedVideos={
                !isOnline && offlineKnownVideos.length > 0
                  ? [...offlineKnownVideos, ...videos.filter((v) => !offlineKnownVideos.some((o) => o.id === v.id))]
                  : videos
              }
              autoPlay={autoPlay}
              backgroundPlay={backgroundPlay}
              minimized={playerMinimized}
              canPlayPrevious={playHistoryStack.length > 0}
              onToggleAutoPlay={handleToggleAutoPlay}
              onToggleBackgroundPlay={handleToggleBackgroundPlay}
              onMinimize={() => setPlayerMinimized(true)}
              onGoHome={handleGoHomeFromPlayer}
              onExpand={() => {
                setPlayerMinimized(false);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onClose={() => {
                setActiveVideo(null);
                setPlayerMinimized(false);
              }}
              onSelectVideo={handleWatchVideo}
              onPlayPrevious={handlePlayPreviousVideo}
              onSelectChannel={handleSelectChannel}
              onRate={handleRateVideo}
              onToggleSubscribe={handleToggleSubscribe}
              onToggleWatchLater={(v) => void handleToggleWatchLater(v)}
              onOpenPlaylistModal={(v) => setPlaylistModalVideo(v)}
              onOpenOfflineDownloads={handleOpenOfflineDownloads}
              onNotify={notify}
            />
          )}

          {/* Active Tab Content (Visible when not in full Watch Page) */}
          {!isFullWatchOpen &&
            (activeChannelFilter ? (
              <ChannelPageView
                lang={lang}
                channelTarget={activeChannelFilter}
                channelMeta={channelMeta}
                videos={channelVideos}
                playlists={channelPlaylists}
                activeTab={channelTab}
                sortOrder={channelSort}
                loading={loadingChannel}
                loadingMore={loadingMoreChannel}
                backgroundLoading={false}
                hasMore={channelHasMore}
                isSubscribed={isChannelSubscribed}
                notificationsEnabled={Boolean(
                  channelNotifications[activeChannelFilter.channelId]
                )}
                watchLater={watchLater}
                onTabChange={setChannelTab}
                onSortChange={setChannelSort}
                onBack={handleBackFromChannel}
                onRefresh={handleRefreshChannel}
                onLoadMore={() => void handleLoadMoreChannelVideos()}
                onToggleSubscribe={() =>
                  void handleToggleSubscribeChannel({
                    ...activeChannelFilter,
                    channelTitle: channelMeta?.channelTitle || activeChannelFilter.channelTitle,
                    channelAvatarUrl:
                      channelMeta?.avatarUrl || activeChannelFilter.channelAvatarUrl,
                    subscriberCount:
                      channelMeta?.subscriberCount || activeChannelFilter.subscriberCount,
                  })
                }
                onToggleNotifications={() =>
                  void handleToggleChannelNotifications({
                    ...activeChannelFilter,
                    channelTitle: channelMeta?.channelTitle || activeChannelFilter.channelTitle,
                    channelAvatarUrl:
                      channelMeta?.avatarUrl || activeChannelFilter.channelAvatarUrl,
                    subscriberCount:
                      channelMeta?.subscriberCount || activeChannelFilter.subscriberCount,
                  })
                }
                onWatchVideo={handleWatchVideo}
                onOpenShort={handleOpenShort}
                onToggleWatchLater={(v) => void handleToggleWatchLater(v)}
                onOpenPlaylistModal={(v) => setPlaylistModalVideo(v)}
                onShare={handleShareVideo}
              />
            ) : activeTab === 'home' ? (
              <div
                onTouchStart={handleHomeTouchStart}
                onTouchMove={handleHomeTouchMove}
                onTouchEnd={handleHomeTouchEnd}
              >
                {/* Sticky Horizontal Category Chips Bar */}
                <div className="sticky top-header-safe z-10 bg-white/95 dark:bg-[#0F0F0F]/95 backdrop-blur-sm border-b border-[#E5E5E5] dark:border-[#272727]">
                  <div className="flex items-center gap-2 overflow-x-auto no-scrollbar px-3 sm:px-6 py-2.5">
                    {HOME_CATEGORY_CHIPS.map((cat) => {
                      const selected = !activeChannelFilter && !committedQuery && category === cat;
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => {
                            setVideos([]);
                            setLoadingVideos(true);
                            setActiveChannelFilter(null);
                            setSearchInput('');
                            setCommittedQuery('');
                            setSearchShorts([]);
                            setCategory(cat);
                            setCategoryClickTick((n) => n + 1);
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                          className={`min-h-[36px] px-4 rounded-full text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            selected
                              ? 'bg-[#0F0F0F] dark:bg-[#F1F1F1] text-white dark:text-[#0F0F0F] shadow-xs'
                              : 'bg-[#F2F2F2] dark:bg-[#272727] text-[#0F0F0F] dark:text-[#F1F1F1] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F]'
                          }`}
                        >
                          {CATEGORY_LABELS[cat][lang]}
                        </button>
                      );
                    })}

                    {/* Quick Randomized Feed Refresh Button */}
                    <button
                      type="button"
                      onClick={() => void handleRefreshHomeFeed()}
                      disabled={refreshingFeed}
                      aria-label={copy.refreshingFeed}
                      title={copy.pullToRefresh}
                      className="ml-auto inline-flex items-center justify-center w-8 h-8 rounded-full bg-[#F2F2F2] dark:bg-[#272727] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F] text-[#606060] dark:text-[#AAAAAA] transition-colors shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-4 h-4 ${refreshingFeed ? 'animate-spin text-[#FF0000]' : ''}`}
                      />
                    </button>
                  </div>
                </div>

                {/* Smooth Pull-to-Refresh Indicator */}
                {(pullDistance > 8 || refreshingFeed) && (
                  <div
                    style={{
                      height: refreshingFeed ? 48 : Math.max(32, Math.round(pullDistance * 0.72)),
                    }}
                    className="flex items-center justify-center gap-2 text-xs font-medium text-[#606060] dark:text-[#AAAAAA] transition-[height] duration-150 overflow-hidden"
                  >
                    <RefreshCw
                      className={`w-4 h-4 text-[#FF0000] transition-transform ${
                        refreshingFeed
                          ? 'animate-spin'
                          : pullDistance >= PULL_THRESHOLD
                            ? 'rotate-180'
                            : ''
                      }`}
                    />
                    <span>
                      {refreshingFeed
                        ? copy.refreshingFeed
                        : pullDistance >= PULL_THRESHOLD
                          ? copy.releaseToRefresh
                          : copy.pullToRefresh}
                    </span>
                  </div>
                )}

                {/* Unified media player widget is docked at the bottom above the navigation bar */}

                {/* Active Search Header (Unified Feed — No 3 Filter Tabs) */}
                {isSearchMode && (
                  <div className="px-3.5 sm:px-6 pt-4">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-xs sm:text-sm text-[#606060] dark:text-[#AAAAAA] truncate">
                        {lang === 'km' ? 'លទ្ធផលស្វែងរកសម្រាប់៖' : 'Search results for:'}{' '}
                        <span className="font-semibold text-[#0F0F0F] dark:text-[#F1F1F1]">
                          “{committedQuery}”
                        </span>
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setSearchInput('');
                          setCommittedQuery('');
                          setSearchShorts([]);
                        }}
                        className="text-xs font-semibold text-[#FF0000] hover:underline shrink-0 cursor-pointer"
                      >
                        {copy.clearSearch}
                      </button>
                    </div>
                  </div>
                )}

                {/* Subtle Offline Feed Strip when Disconnected */}
                {!isOnline && displayedHomeVideos.length > 0 && (
                  <div className="px-3.5 sm:px-6 pt-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-[#0F0F0F] dark:text-[#F1F1F1]">
                      <div className="flex items-center gap-2 min-w-0">
                        <WifiOff className="w-4 h-4 text-amber-500 shrink-0" />
                        <span className="truncate">{copy.offlineFeedNotice}</span>
                      </div>
                      <button
                        type="button"
                        onClick={handleOpenOfflineDownloads}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#0F0F0F] dark:bg-[#F1F1F1] text-white dark:text-[#0F0F0F] text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>
                          {copy.offlineBannerAction} ({offlineDownloads.length})
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Video Feed + Inline Shorts Shelf */}
                <div className="sm:px-6 pt-3 sm:pt-5 space-y-6">
                  {loadingVideos ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-y-2 sm:gap-x-4 sm:gap-y-7">
                      {Array.from({ length: 8 }).map((_, i) => (
                        <div key={i} className="space-y-3">
                          <div className="w-full aspect-video sm:rounded-xl bg-[#E5E5E5] dark:bg-[#272727] animate-pulse" />
                          <div className="px-3 sm:px-0 space-y-2 pb-3">
                            <div className="h-4 rounded bg-[#E5E5E5] dark:bg-[#272727] animate-pulse w-5/6" />
                            <div className="flex items-center gap-2.5">
                              <div className="w-8 h-8 rounded-full bg-[#E5E5E5] dark:bg-[#272727] animate-pulse shrink-0" />
                              <div className="h-3 rounded bg-[#E5E5E5] dark:bg-[#272727] animate-pulse w-1/2" />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : displayedHomeVideos.length === 0 && combinedSearchShorts.length === 0 ? (
                    <div className="py-16 px-4 text-center space-y-4">
                      {!isOnline ? (
                        <>
                          <WifiOff className="w-9 h-9 text-amber-500 mx-auto" />
                          <p className="text-sm font-semibold text-[#0F0F0F] dark:text-[#F1F1F1]">
                            {copy.offlineNotice}
                          </p>
                          <p className="text-xs sm:text-sm text-[#606060] dark:text-[#AAAAAA] max-w-md mx-auto">
                            {copy.offlineEmptyHint}
                          </p>
                          <div className="flex items-center justify-center gap-2.5 flex-wrap">
                            <button
                              type="button"
                              onClick={handleOpenOfflineDownloads}
                              className="inline-flex items-center gap-2 min-h-[40px] px-5 rounded-full bg-[#FF0000] hover:bg-[#CC0000] text-xs font-semibold text-white cursor-pointer"
                            >
                              <Download className="w-4 h-4" />
                              <span>{copy.offlineOpenSavedBtn}</span>
                            </button>
                          </div>
                        </>
                      ) : (
                        <>
                          <p className="text-sm text-[#606060] dark:text-[#AAAAAA]">
                            {copy.noVideosFound}
                          </p>
                          <div className="flex items-center justify-center gap-2.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => void handleRefreshHomeFeed()}
                              className="inline-flex items-center gap-2 min-h-[40px] px-5 rounded-full bg-[#FF0000] hover:bg-[#CC0000] text-xs font-semibold text-white cursor-pointer"
                            >
                              <RefreshCw className={`w-3.5 h-3.5 ${refreshingFeed ? 'animate-spin' : ''}`} />
                              <span>{lang === 'km' ? 'ផ្ទុកឡើងវិញ' : 'Retry'}</span>
                            </button>
                            {(committedQuery || activeChannelFilter || category !== 'all') && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSearchInput('');
                                  setCommittedQuery('');
                                  setSearchShorts([]);
                                  setActiveChannelFilter(null);
                                  setCategory('all');
                                }}
                                className="min-h-[40px] px-4 rounded-full bg-[#F2F2F2] dark:bg-[#272727] text-xs font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] cursor-pointer"
                              >
                                {copy.clearSearch}
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  ) : (
                    <>
                      {/* Matching <60s Shorts Row inside Unified Search Results */}
                      {isSearchMode && combinedSearchShorts.length > 0 && (
                        <section className="px-3 sm:px-0 pb-4 border-b border-[#E5E5E5] dark:border-[#272727]">
                          <div className="flex items-center justify-between mb-3">
                            <div className="flex items-center gap-2">
                              <span className="w-6 h-6 rounded-md bg-[#FF0000] text-white flex items-center justify-center">
                                <Flame className="w-3.5 h-3.5 fill-current" />
                              </span>
                              <h2 className="text-sm sm:text-base font-bold text-[#0F0F0F] dark:text-[#F1F1F1]">
                                {copy.shortsTitle}
                              </h2>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenShort(
                                  combinedSearchShorts[0].id,
                                  combinedSearchShorts[0]
                                )
                              }
                              className="text-xs font-semibold text-[#606060] dark:text-[#AAAAAA] hover:text-[#0F0F0F] dark:hover:text-white cursor-pointer"
                            >
                              {lang === 'km' ? 'មើលទាំងអស់' : 'View all'}
                            </button>
                          </div>
                          <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
                            {combinedSearchShorts.slice(0, 10).map((shortVideo) => {
                              const shortTitle =
                                lang === 'km' && shortVideo.titleKm
                                  ? shortVideo.titleKm
                                  : shortVideo.title;
                              return (
                                <button
                                  key={shortVideo.id}
                                  type="button"
                                  onClick={() => handleOpenShort(shortVideo.id, shortVideo)}
                                  className="group relative w-32 sm:w-40 aspect-[9/16] rounded-xl overflow-hidden bg-[#212121] shrink-0 text-left cursor-pointer"
                                >
                                  <img
                                    src={shortVideo.thumbnailUrl}
                                    alt={shortTitle}
                                    loading="lazy"
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                                  />
                                  <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-transparent" />
                                  <div className="absolute bottom-2 inset-x-2 space-y-0.5 text-white">
                                    <p className="text-xs font-semibold leading-snug line-clamp-2 drop-shadow">
                                      {shortTitle}
                                    </p>
                                    {shortVideo.viewCount > 0 && (
                                      <p className="text-[10px] text-white/80 tabular-nums">
                                        {formatCompactNumber(shortVideo.viewCount)} {copy.views}
                                      </p>
                                    )}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </section>
                      )}

                      {/* First Row of Videos */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-y-1 sm:gap-x-4 sm:gap-y-7">
                        {topFeedVideos.map((video) => (
                          <VideoCard
                            key={video.id}
                            lang={lang}
                            video={video}
                            isInWatchLater={watchLaterIdSet.has(video.id)}
                            onSelect={handleWatchVideo}
                            onSelectChannel={handleSelectChannel}
                            onToggleWatchLater={handleToggleWatchLaterCard}
                            onOpenPlaylistModal={handleOpenPlaylistModalCard}
                            onShare={handleShareVideo}
                            onNotify={notify}
                          />
                        ))}
                      </div>

                      {/* Horizontal Shorts Shelf */}
                      {showShortsShelf && (
                        <section className="px-3 sm:px-0 py-3 border-y border-[#E5E5E5] dark:border-[#272727]">
                          <div className="flex items-center justify-between mb-3.5">
                            <div className="flex items-center gap-2">
                              <span className="w-7 h-7 rounded-lg bg-[#FF0000] text-white flex items-center justify-center">
                                <Flame className="w-4 h-4 fill-current" />
                              </span>
                              <h2 className="text-base sm:text-lg font-bold text-[#0F0F0F] dark:text-[#F1F1F1]">
                                {copy.shortsTitle}
                              </h2>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleNavSelect('shorts')}
                              className="text-xs font-semibold text-[#606060] dark:text-[#AAAAAA] hover:text-[#0F0F0F] dark:hover:text-white cursor-pointer"
                            >
                              {lang === 'km' ? 'មើលទាំងអស់' : 'View all'}
                            </button>
                          </div>

                          <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
                            {shorts.map((shortVideo) => {
                              const shortTitle =
                                lang === 'km' && shortVideo.titleKm
                                  ? shortVideo.titleKm
                                  : shortVideo.title;
                              return (
                                <button
                                  key={shortVideo.id}
                                  type="button"
                                  onClick={() => handleOpenShort(shortVideo.id, shortVideo)}
                                  className="group relative w-36 sm:w-44 aspect-[9/16] rounded-xl overflow-hidden bg-[#212121] shrink-0 text-left cursor-pointer cv-card"
                                >
                                  <img
                                    src={shortVideo.thumbnailUrl}
                                    alt={shortTitle}
                                    loading="lazy"
                                    decoding="async"
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                                  />
                                  <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-transparent" />
                                  <div className="absolute bottom-2.5 inset-x-2.5 space-y-1 text-white">
                                    <p className="text-xs font-semibold leading-snug line-clamp-2 drop-shadow">
                                      {shortTitle}
                                    </p>
                                    <p className="text-[11px] text-white/80 tabular-nums">
                                      {formatCompactNumber(shortVideo.viewCount)} {copy.views}
                                    </p>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </section>
                      )}

                      {/* Remaining Videos Grid */}
                      {restFeedVideos.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-y-1 sm:gap-x-4 sm:gap-y-7">
                          {restFeedVideos.map((video) => (
                            <VideoCard
                              key={video.id}
                              lang={lang}
                              video={video}
                              isInWatchLater={watchLaterIdSet.has(video.id)}
                              onSelect={handleWatchVideo}
                              onSelectChannel={handleSelectChannel}
                              onToggleWatchLater={handleToggleWatchLaterCard}
                              onOpenPlaylistModal={handleOpenPlaylistModalCard}
                              onShare={handleShareVideo}
                              onNotify={notify}
                            />
                          ))}
                        </div>
                      )}

                      {/* Lightweight Skeletons while fetching next batch */}
                      {loadingMoreVideos && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-y-2 sm:gap-x-4 sm:gap-y-7">
                          {Array.from({ length: 4 }).map((_, i) => (
                            <div key={`home-more-skel-${i}`} className="space-y-3">
                              <div className="w-full aspect-video sm:rounded-xl bg-[#E5E5E5] dark:bg-[#272727] animate-pulse" />
                              <div className="px-3 sm:px-0 space-y-2 pb-3">
                                <div className="h-4 rounded bg-[#E5E5E5] dark:bg-[#272727] animate-pulse w-5/6" />
                                <div className="h-3 rounded bg-[#E5E5E5] dark:bg-[#272727] animate-pulse w-1/2" />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Infinite Scroll Sentinel & Load More Footer */}
                      <div
                        ref={loadMoreSentinelRef}
                        className="py-6 flex flex-col items-center justify-center gap-2"
                      >
                        {loadingMoreVideos ? (
                          <div className="inline-flex items-center gap-2 text-xs sm:text-sm font-medium text-[#606060] dark:text-[#AAAAAA]">
                            <Loader2 className="w-4 h-4 animate-spin text-[#FF0000]" />
                            <span>{copy.loadingMoreVideos}</span>
                          </div>
                        ) : hasMoreVideos ? (
                          <button
                            type="button"
                            onClick={() => void handleLoadMoreVideos()}
                            className="min-h-[40px] px-5 rounded-full bg-[#F2F2F2] dark:bg-[#272727] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F] text-xs font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] transition-colors cursor-pointer"
                          >
                            {copy.loadMoreVideos}
                          </button>
                        ) : (
                          <p className="text-xs text-[#606060] dark:text-[#AAAAAA]">
                            {copy.endOfFeed}
                          </p>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>
            ) : activeTab === 'shorts' ? (
              <ShortsPlayerView
                lang={lang}
                shorts={shorts}
                initialVideoId={initialShortId}
                hasActiveMiniPlayer={Boolean(activeVideo && playerMinimized)}
                refreshing={refreshingShorts}
                loadingMore={loadingMoreShorts}
                hasMore={hasMoreShorts}
                interactions={interactions}
                subscriptions={subscriptions}
                watchLater={watchLater}
                onRate={handleRateVideo}
                onToggleSubscribe={handleToggleSubscribe}
                onToggleWatchLater={(v) => void handleToggleWatchLater(v)}
                onSelectChannel={handleSelectChannel}
                onRefreshShorts={handleRefreshShorts}
                onLoadMoreShorts={handleLoadMoreShorts}
              />
            ) : activeTab === 'subscriptions' ? (
              <SubscriptionsView
                lang={lang}
                subscriptions={subscriptions}
                watchLater={watchLater}
                onUnsubscribe={handleUnsubscribeFromList}
                onWatchVideo={handleWatchVideo}
                onToggleWatchLater={(v) => void handleToggleWatchLater(v)}
                onOpenPlaylistModal={(v) => setPlaylistModalVideo(v)}
                onShare={handleShareVideo}
              />
            ) : activeTab === 'playlists' ? (
              <PlaylistsView
                lang={lang}
                userKey={clientUserKey}
                playlists={playlists}
                watchHistory={watchHistory}
                watchLater={watchLater}
                interactions={interactions}
                knownVideos={[...videos, ...shorts, ...offlineKnownVideos]}
                onRefreshLocalState={refreshLocalState}
                onWatchVideo={handleWatchVideo}
                onRemoveHistoryItem={(id) => void handleRemoveHistoryItem(id)}
                onClearHistory={() => void handleClearHistory()}
                onRemoveWatchLater={(id) => void handleRemoveWatchLaterById(id)}
                onNotify={notify}
                initialSection={playlistsSection}
                sectionSwitchTick={playlistsSectionTick}
              />
            ) : (
              <LibraryView
                lang={lang}
                darkMode={darkMode}
                autoPlay={autoPlay}
                backgroundPlay={backgroundPlay}
                onToggleAutoPlay={handleToggleAutoPlay}
                onToggleBackgroundPlay={handleToggleBackgroundPlay}
                onToggleDarkMode={() => setDarkMode((d) => !d)}
                onToggleLanguage={handleToggleLanguage}
              />
            ))}
        </main>
      </div>

      {/* Authentic 5-Tab Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Primary mobile navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-[#0F0F0F]/95 backdrop-blur-md border-t border-[#E5E5E5] dark:border-[#272727] pb-safe"
      >
        <div className="grid grid-cols-5 h-14">
          {navItems.map((item) => {
            const active = activeTab === item.id && !isFullWatchOpen;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavSelect(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] px-1 transition-colors cursor-pointer ${
                  active
                    ? 'text-[#0F0F0F] dark:text-white font-semibold'
                    : 'text-[#606060] dark:text-[#AAAAAA]'
                }`}
              >
                <span className={active ? 'text-[#FF0000]' : ''}>{item.icon}</span>
                <span className="text-[10px] leading-tight truncate max-w-full">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Shared "Save to Playlist" Modal */}
      {playlistModalVideo && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4"
        >
          <div className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-2xl bg-white dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#3F3F3F] p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-base font-bold text-[#0F0F0F] dark:text-[#F1F1F1]">
                {copy.addToPlaylistTitle}
              </h3>
              <button
                type="button"
                onClick={() => setPlaylistModalVideo(null)}
                aria-label="Close"
                className="w-9 h-9 rounded-full flex items-center justify-center text-[#606060] dark:text-[#AAAAAA] hover:bg-[#F2F2F2] dark:hover:bg-[#3F3F3F] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {playlists.length > 0 && (
              <div className="space-y-1.5 max-h-56 overflow-y-auto">
                {playlists.map((pl) => (
                  <button
                    key={pl.id}
                    type="button"
                    disabled={savingToPlaylist}
                    onClick={() => void handleSaveToExistingPlaylist(pl.id)}
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#F2F2F2] dark:bg-[#272727] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F] flex items-center justify-between gap-2 text-left text-sm font-medium text-[#0F0F0F] dark:text-[#F1F1F1] transition-colors cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2.5 min-w-0">
                      <ListVideo className="w-4 h-4 text-[#606060] dark:text-[#AAAAAA] shrink-0" />
                      <span className="truncate">{pl.title}</span>
                    </span>
                    <span className="text-xs text-[#606060] dark:text-[#AAAAAA] tabular-nums shrink-0">
                      {pl.videoCount}
                    </span>
                  </button>
                ))}
              </div>
            )}

            <form
              onSubmit={(e) => void handleQuickCreateAndSave(e)}
              className="pt-3 border-t border-[#E5E5E5] dark:border-[#3F3F3F] space-y-2.5"
            >
              <div className="flex items-center gap-2 text-xs font-semibold text-[#606060] dark:text-[#AAAAAA]">
                <FolderPlus className="w-4 h-4" />
                <span>{copy.createPlaylist}</span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={120}
                  value={quickPlaylistTitle}
                  onChange={(e) => setQuickPlaylistTitle(e.target.value)}
                  placeholder={copy.quickNewPlaylist}
                  className="flex-1 min-h-[40px] px-3.5 rounded-full bg-[#F2F2F2] dark:bg-[#0F0F0F] border border-[#D9D9D9] dark:border-[#3F3F3F] text-sm text-[#0F0F0F] dark:text-[#F1F1F1] outline-none focus:border-[#FF0000]"
                />
                <button
                  type="submit"
                  disabled={savingToPlaylist || !quickPlaylistTitle.trim()}
                  className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-[#FF0000] text-white disabled:opacity-40 cursor-pointer shrink-0"
                  aria-label={copy.createPlaylist}
                >
                  <Plus className="w-5 h-5" />
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Offline Banner & IndexedDB Offline Actions Queue Sync Indicator */}
      <OfflineIndicator
        lang={lang}
        offlineSavedCount={offlineDownloads.length}
        onOpenOfflineDownloads={handleOpenOfflineDownloads}
        onSyncComplete={(syncedCount) => {
          void refreshLocalState();
          notify(`${copy.offlineSyncedToast} (${syncedCount})`, 'success');
        }}
      />

      {/* Edge-to-Edge Collapsible Mini-Player Bar / Draggable Floating Play Head (Never stops audio on minimize!) */}
      {!isFullWatchOpen &&
        !(activeTab === 'shorts' && !activeChannelFilter) &&
        (activeVideo || displayedHomeVideos.length > 0 || watchHistory.length > 0) && (
          <HomePlaybackWidget
            lang={lang}
            fallbackVideo={
              activeVideo ??
              (watchHistory[0]
                ? {
                    id: watchHistory[0].videoId,
                    title: watchHistory[0].title,
                    titleKm: watchHistory[0].title,
                    description: '',
                    descriptionKm: '',
                    channelId: watchHistory[0].channelId,
                    channelTitle: watchHistory[0].channelTitle,
                    channelAvatarUrl: '',
                    uploadsPlaylistId: watchHistory[0].channelId.startsWith('UC')
                      ? `UU${watchHistory[0].channelId.slice(2)}`
                      : watchHistory[0].channelId,
                    subscriberCount: '',
                    thumbnailUrl: watchHistory[0].thumbnailUrl,
                    publishedAt: watchHistory[0].watchedAt,
                    duration: watchHistory[0].duration,
                    viewCount: 0,
                    likeCount: 0,
                    category: 'trending',
                    madeForKids: false,
                    tags: [],
                  }
                : displayedHomeVideos[0] ?? null)
            }
            queueVideos={displayedHomeVideos}
            collapsedToBubble={playerBubbleMode}
            expandedControls={playerBarExpanded}
            onExpandedControlsChange={setPlayerBarExpanded}
            onStartVideo={(v) => {
              handleWatchVideo(v);
              setPlayerMinimized(true);
            }}
            onOpenFullScreen={(v) => {
              if (activeVideo && activeVideo.id === v.id) {
                setPlayerMinimized(false);
                setPlayerBubbleMode(false);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              } else {
                handleWatchVideo(v);
              }
            }}
            onCollapseToBubble={() => {
              // Do NOT stop audio/video playback — keep playing continuously while collapsing to draggable floating head!
              setPlayerBarExpanded(false);
              setPlayerBubbleMode(true);
            }}
            onRestoreFromBubble={() => {
              setPlayerBubbleMode(false);
            }}
          />
        )}

      {/* Edge-to-Edge Full-Width Persistent Notification Toast Banner */}
      <PersistentNotificationDock
        lang={lang}
        onWatchVideo={handleWatchVideo}
        onOpenNotificationCenter={() => setNotificationCenterOpen(true)}
        bottomOffsetMode={
          !isFullWatchOpen &&
          !playerBubbleMode &&
          !(activeTab === 'shorts' && !activeChannelFilter) &&
          (activeVideo || displayedHomeVideos.length > 0 || watchHistory.length > 0)
            ? playerBarExpanded
              ? 'expanded-player'
              : 'compact-player'
            : 'none'
        }
      />
    </div>
  );
}
