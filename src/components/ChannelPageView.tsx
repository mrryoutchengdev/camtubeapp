import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  BellOff,
  BellRing,
  Check,
  Film,
  Flame,
  ListVideo,
  Loader2,
  Play,
  RefreshCw,
  UserPlus,
  Video,
} from 'lucide-react';
import { fetchYouTubePlaylistItems, isVideoShortUnderOneMinute } from '../lib/api.ts';
import { formatCompactNumber, t } from '../lib/i18n.ts';
import type {
  ChannelContentTab,
  ChannelMetadata,
  ChannelPlaylistItem,
  ChannelSortOrder,
  Language,
  WatchLaterRecord,
  YouTubeVideo,
} from '../types.ts';
import { VideoCard, type ChannelNavigationTarget } from './VideoCard.tsx';

interface ChannelPageViewProps {
  lang: Language;
  channelTarget: ChannelNavigationTarget;
  channelMeta: ChannelMetadata | null;
  videos: YouTubeVideo[];
  playlists: ChannelPlaylistItem[];
  activeTab: ChannelContentTab;
  sortOrder: ChannelSortOrder;
  loading: boolean;
  loadingMore: boolean;
  backgroundLoading?: boolean;
  hasMore: boolean;
  isSubscribed: boolean;
  notificationsEnabled: boolean;
  watchLater: WatchLaterRecord[];
  onTabChange: (tab: ChannelContentTab) => void;
  onSortChange: (sort: ChannelSortOrder) => void;
  onBack: () => void;
  onRefresh: () => void;
  onLoadMore: () => void;
  onToggleSubscribe: () => void;
  onToggleNotifications: () => void;
  onWatchVideo: (video: YouTubeVideo) => void;
  onOpenShort: (shortId: string, shortObj?: YouTubeVideo) => void;
  onToggleWatchLater: (video: YouTubeVideo) => void;
  onOpenPlaylistModal: (video: YouTubeVideo) => void;
  onShare: (video: YouTubeVideo) => void;
}

const VLOG_KEYWORD_REGEX =
  /\bvlog(?:s|ging|ger)?\b|វីឡុក|ប្រចាំថ្ងៃ|ដំណើរកម្សាន្ត|ដំណើរ|ទេសចរណ៍|ជីវិត|behind\s*the\s*scenes|bts|day\s*in\s*(?:my|the)\s*life|daily|travel|trip|diary|tour|podcast|interview|q\s*&\s*a|storytime|unboxing|review|street\s*food|cooking|challenge|episode|ep\.?\s*\d|ភាគ|ជជែក|សម្ភាសន៍/i;

function isChannelShortVideo(video: YouTubeVideo): boolean {
  return Boolean(video.isShort) || isVideoShortUnderOneMinute(video);
}

function isChannelVlogVideo(video: YouTubeVideo): boolean {
  const hay = `${video.title} ${video.titleKm || ''} ${video.description || ''} ${(video.tags || []).join(' ')}`;
  return VLOG_KEYWORD_REGEX.test(hay);
}

function sortChannelVideos(items: YouTubeVideo[], sortOrder: ChannelSortOrder): YouTubeVideo[] {
  const copy = [...items];
  if (sortOrder === 'popular') {
    return copy.sort((a, b) => (b.viewCount || 0) - (a.viewCount || 0));
  }
  if (sortOrder === 'oldest') {
    return copy.sort((a, b) => {
      const ta = Date.parse(a.publishedAt) || 0;
      const tb = Date.parse(b.publishedAt) || 0;
      return ta - tb;
    });
  }
  return copy.sort((a, b) => {
    const ta = Date.parse(a.publishedAt) || 0;
    const tb = Date.parse(b.publishedAt) || 0;
    return tb - ta;
  });
}

export const ChannelPageView: React.FC<ChannelPageViewProps> = ({
  lang,
  channelTarget,
  channelMeta,
  videos,
  playlists,
  activeTab,
  sortOrder,
  loading,
  loadingMore,
  backgroundLoading = false,
  hasMore,
  isSubscribed,
  notificationsEnabled,
  watchLater,
  onTabChange,
  onSortChange,
  onBack,
  onRefresh,
  onLoadMore,
  onToggleSubscribe,
  onToggleNotifications,
  onWatchVideo,
  onOpenShort,
  onToggleWatchLater,
  onOpenPlaylistModal,
  onShare,
}) => {
  const copy = t(lang);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [bannerFailed, setBannerFailed] = useState(false);
  const [selectedPlaylist, setSelectedPlaylist] = useState<ChannelPlaylistItem | null>(null);
  const [playlistVideos, setPlaylistVideos] = useState<YouTubeVideo[]>([]);
  const [loadingPlaylist, setLoadingPlaylist] = useState(false);
  const [visibleCount, setVisibleCount] = useState(24);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const loadMoreTriggeredRef = useRef(false);

  const watchLaterIdSet = useMemo(
    () => new Set(watchLater.map((w) => w.videoId)),
    [watchLater]
  );

  const handleSelectCardVideo = useCallback(
    (selected: YouTubeVideo) => {
      if (isChannelShortVideo(selected)) {
        onOpenShort(selected.id, selected);
      } else {
        onWatchVideo(selected);
      }
    },
    [onOpenShort, onWatchVideo]
  );

  // Reset image fallbacks & selected playlist when navigating to a different channel
  useEffect(() => {
    setAvatarFailed(false);
    setBannerFailed(false);
    setSelectedPlaylist(null);
    setPlaylistVideos([]);
    setVisibleCount(24);
  }, [channelTarget.channelId]);

  // Reset progressive DOM window when switching tabs or sort order
  useEffect(() => {
    setVisibleCount(24);
  }, [activeTab, sortOrder]);

  useEffect(() => {
    loadMoreTriggeredRef.current = false;
  }, [videos.length, activeTab, sortOrder, loadingMore, visibleCount]);

  const resolvedTitle = channelMeta?.channelTitle || channelTarget.channelTitle;
  const resolvedAvatar = channelMeta?.avatarUrl || channelTarget.channelAvatarUrl || '';
  const resolvedBanner = channelMeta?.bannerUrl || '';
  const rawSubCount = channelMeta?.subscriberCount || channelTarget.subscriberCount || '';
  const resolvedSubscribers =
    rawSubCount && rawSubCount.toLowerCase() !== 'youtube' ? rawSubCount : '';
  const totalVideoCount = Math.max(channelMeta?.totalVideoCount || 0, videos.length);

  // Categorize loaded items for playlist fallbacks without dropping items from server-paginated tabs
  const { longVideos, shortVideos, vlogVideos } = useMemo(() => {
    const longs: YouTubeVideo[] = [];
    const shorts: YouTubeVideo[] = [];
    const vlogs: YouTubeVideo[] = [];

    for (const v of videos) {
      if (isChannelShortVideo(v)) {
        shorts.push({ ...v, isShort: true });
      } else {
        longs.push(v);
      }
      if (isChannelVlogVideo(v)) {
        vlogs.push(v);
      }
    }

    return {
      longVideos: longs,
      shortVideos: shorts,
      vlogVideos: vlogs,
    };
  }, [videos]);

  // Build playlists list: real YouTube channel playlists + auto-grouped fallback collections when empty
  const displayPlaylists = useMemo<ChannelPlaylistItem[]>(() => {
    if (playlists.length > 0) return playlists;
    const auto: ChannelPlaylistItem[] = [];
    if (videos.length > 0) {
      auto.push({
        id: `auto_latest_${channelTarget.channelId}`,
        title: lang === 'km' ? 'វីដេអូទាំងអស់របស់ឆានែល' : 'All Channel Uploads',
        thumbnailUrl: videos[0].thumbnailUrl,
        videoCount: totalVideoCount,
        videos: sortChannelVideos(videos, 'latest'),
      });
    }
    if (longVideos.length > 0) {
      auto.push({
        id: `auto_popular_${channelTarget.channelId}`,
        title: lang === 'km' ? 'វីដេអូពេញនិយម' : 'Popular Long Videos',
        thumbnailUrl: sortChannelVideos(longVideos, 'popular')[0]?.thumbnailUrl || '',
        videoCount: longVideos.length,
        videos: sortChannelVideos(longVideos, 'popular'),
      });
    }
    if (shortVideos.length > 0) {
      auto.push({
        id: `auto_shorts_${channelTarget.channelId}`,
        title: lang === 'km' ? 'បណ្តុំវីដេអូខ្លី (Shorts)' : 'Shorts Collection',
        thumbnailUrl: shortVideos[0].thumbnailUrl,
        videoCount: shortVideos.length,
        videos: shortVideos,
      });
    }
    if (vlogVideos.length > 0) {
      auto.push({
        id: `auto_vlogs_${channelTarget.channelId}`,
        title: lang === 'km' ? 'វីឡុក និងរឿងរ៉ាវ' : 'Vlogs & Stories',
        thumbnailUrl: vlogVideos[0].thumbnailUrl,
        videoCount: vlogVideos.length,
        videos: vlogVideos,
      });
    }
    return auto;
  }, [channelTarget.channelId, lang, longVideos, playlists, shortVideos, totalVideoCount, videos, vlogVideos]);

  // Preserve exact server-paginated order (YouTube native Latest / Popular / Oldest) for every tab
  const activeVideoList = useMemo(() => {
    if (activeTab === 'long_videos') return longVideos;
    if (activeTab === 'shorts') {
      return shortVideos.length > 0 ? shortVideos : videos.map((v) => ({ ...v, isShort: true }));
    }
    return videos;
  }, [activeTab, longVideos, shortVideos, videos]);

  // Progressive DOM windowing: mount cards incrementally in batches of 24 to keep scrolling 60fps
  const visibleVideoList = useMemo(
    () => activeVideoList.slice(0, visibleCount),
    [activeVideoList, visibleCount]
  );
  const hasMoreLocalDom = visibleCount < activeVideoList.length;

  // Dual Infinite Scroll: expands local DOM window first, then triggers network pagination smoothly
  useEffect(() => {
    if ((!hasMore && !hasMoreLocalDom) || loading || loadingMore || activeTab === 'playlists') {
      return;
    }
    const node = sentinelRef.current;
    if (!node) return;

    const triggerAdvance = () => {
      if (loadMoreTriggeredRef.current) return;
      loadMoreTriggeredRef.current = true;
      if (hasMoreLocalDom) {
        setVisibleCount((prev) => prev + 24);
      } else if (hasMore) {
        onLoadMore();
      }
    };

    const observer =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              if (entries.some((e) => e.isIntersecting)) {
                triggerAdvance();
              }
            },
            { rootMargin: '600px 0px' }
          )
        : null;
    observer?.observe(node);

    const checkScrollNearBottom = () => {
      const el = sentinelRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.top <= window.innerHeight + 600) {
        triggerAdvance();
      }
    };

    window.addEventListener('scroll', checkScrollNearBottom, { passive: true });
    window.addEventListener('resize', checkScrollNearBottom, { passive: true });
    const initialCheckTimer = window.setTimeout(checkScrollNearBottom, 180);

    return () => {
      observer?.disconnect();
      window.removeEventListener('scroll', checkScrollNearBottom);
      window.removeEventListener('resize', checkScrollNearBottom);
      window.clearTimeout(initialCheckTimer);
    };
  }, [activeTab, hasMore, hasMoreLocalDom, loading, loadingMore, onLoadMore, sortOrder, visibleCount, videos.length]);

  const handleOpenPlaylist = async (pl: ChannelPlaylistItem) => {
    setSelectedPlaylist(pl);
    if (pl.videos && pl.videos.length > 0) {
      setPlaylistVideos(pl.videos);
      setLoadingPlaylist(false);
      return;
    }
    setLoadingPlaylist(true);
    setPlaylistVideos([]);
    try {
      const items = await fetchYouTubePlaylistItems(pl.id);
      setPlaylistVideos(items);
    } finally {
      setLoadingPlaylist(false);
    }
  };

  const tabs: Array<{
    id: ChannelContentTab;
    label: string;
    badge: string | null;
    icon: React.ReactNode;
  }> = [
    {
      id: 'all',
      label: copy.channelTabAll,
      badge: totalVideoCount > 0 ? totalVideoCount.toLocaleString() : null,
      icon: <Video className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'long_videos',
      label: copy.channelTabLongVideos,
      badge:
        !loading && (activeTab === 'long_videos' || (activeTab === 'all' && longVideos.length > 0))
          ? `${(activeTab === 'long_videos' ? activeVideoList.length : longVideos.length).toLocaleString()}${hasMore ? '+' : ''}`
          : null,
      icon: <Film className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'shorts',
      label: copy.channelTabShorts,
      badge:
        !loading && (activeTab === 'shorts' || (activeTab === 'all' && shortVideos.length > 0))
          ? `${(activeTab === 'shorts' ? activeVideoList.length : shortVideos.length).toLocaleString()}${hasMore ? '+' : ''}`
          : null,
      icon: <Flame className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'vlogs',
      label: copy.channelTabVlogs,
      badge:
        !loading && (activeTab === 'vlogs' || (activeTab === 'all' && vlogVideos.length > 0))
          ? `${(activeTab === 'vlogs' ? activeVideoList.length : vlogVideos.length).toLocaleString()}${hasMore ? '+' : ''}`
          : null,
      icon: <Play className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'playlists',
      label: copy.channelTabPlaylists,
      badge: displayPlaylists.length > 0 ? displayPlaylists.length.toLocaleString() : null,
      icon: <ListVideo className="w-4 h-4 shrink-0" />,
    },
  ];

  const loadedProgressLabel =
    activeTab === 'all'
      ? lang === 'km'
        ? `បានផ្ទុក ${activeVideoList.length.toLocaleString()} / ${totalVideoCount.toLocaleString()}`
        : `Loaded ${activeVideoList.length.toLocaleString()} / ${totalVideoCount.toLocaleString()}`
      : lang === 'km'
        ? `បានផ្ទុក ${activeVideoList.length.toLocaleString()}${hasMore ? '+' : ''}`
        : `Loaded ${activeVideoList.length.toLocaleString()}${hasMore ? '+' : ''}`;

  return (
    <div className="min-h-screen bg-white dark:bg-[#0F0F0F] text-[#0F0F0F] dark:text-[#F1F1F1]">
      {/* Contextual Top Return Bar (Back to exact previous view + Refresh) */}
      <div className="sticky top-header-safe z-20 bg-white/95 dark:bg-[#0F0F0F]/95 backdrop-blur-sm border-b border-[#E5E5E5] dark:border-[#272727]">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-12 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label={copy.channelBackPrevious}
            className="inline-flex items-center gap-2 min-h-[44px] -ml-2 px-3 rounded-xl text-sm font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] hover:bg-[#F2F2F2] dark:hover:bg-[#272727] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5 shrink-0" />
            <span>{copy.channelBackPrevious}</span>
          </button>

          <p className="text-sm font-bold text-[#0F0F0F] dark:text-[#F1F1F1] truncate flex-1 text-center sm:text-left">
            {resolvedTitle}
          </p>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            aria-label={copy.refreshingFeed}
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] -mr-2 rounded-xl text-[#606060] dark:text-[#AAAAAA] hover:bg-[#F2F2F2] dark:hover:bg-[#272727] hover:text-[#0F0F0F] dark:hover:text-white transition-colors shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-[#FF0000]' : ''}`} />
          </button>
        </div>
      </div>

      <div className="max-w-7xl mx-auto">
        {/* Optional Authentic Channel Banner */}
        {resolvedBanner && !bannerFailed && (
          <div className="px-3 sm:px-6 pt-4">
            <div className="w-full h-28 sm:h-44 lg:h-52 rounded-2xl overflow-hidden bg-[#F2F2F2] dark:bg-[#1E1E1E]">
              <img
                src={resolvedBanner}
                alt={resolvedTitle}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => setBannerFailed(true)}
                className="w-full h-full object-cover"
              />
            </div>
          </div>
        )}

        {/* Channel Profile Header: Avatar, Name, Unboxed Subscriber & Video Counts, Subscribe + Notification Bell */}
        <section className="px-4 sm:px-6 pt-5 pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4 min-w-0">
              <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full overflow-hidden bg-[#272727] text-white text-2xl font-bold flex items-center justify-center shrink-0 border border-[#E5E5E5] dark:border-[#303030]">
                {resolvedAvatar && !avatarFailed ? (
                  <img
                    src={resolvedAvatar}
                    alt={resolvedTitle}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    onError={() => setAvatarFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  resolvedTitle.slice(0, 1).toUpperCase()
                )}
              </div>

              <div className="min-w-0 space-y-1">
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#0F0F0F] dark:text-[#F1F1F1] truncate text-balance">
                  {resolvedTitle}
                </h1>

                {/* Clean Unboxed Metadata Row (Subscriber Count · True Total Videos · Dynamic Loaded Progress) */}
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs sm:text-sm text-[#606060] dark:text-[#AAAAAA] tabular-nums">
                  {resolvedSubscribers && (
                    <>
                      <span className="font-medium text-[#0F0F0F] dark:text-[#E5E5E5]">
                        {resolvedSubscribers} {copy.subscribersSuffix}
                      </span>
                      <span aria-hidden="true">·</span>
                    </>
                  )}
                  <span className="font-medium text-[#0F0F0F] dark:text-[#E5E5E5]">
                    {totalVideoCount.toLocaleString()} {copy.videosCount}
                  </span>
                  {!loading && activeTab !== 'playlists' && activeVideoList.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1.5">
                        {(backgroundLoading || loadingMore) && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF0000] shrink-0" />
                        )}
                        <span>{loadedProgressLabel}</span>
                      </span>
                    </>
                  )}
                </div>

                {channelMeta?.description && (
                  <p className="text-xs sm:text-sm text-[#606060] dark:text-[#AAAAAA] line-clamp-2 max-w-2xl">
                    {channelMeta.description}
                  </p>
                )}
              </div>
            </div>

            {/* Subscribe + Notification Bell Action Group */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onToggleSubscribe}
                aria-pressed={isSubscribed}
                className={`inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-full text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isSubscribed
                    ? 'bg-[#F2F2F2] dark:bg-[#272727] text-[#0F0F0F] dark:text-[#F1F1F1] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F]'
                    : 'bg-[#0F0F0F] dark:bg-[#F1F1F1] text-white dark:text-[#0F0F0F] hover:opacity-90'
                }`}
              >
                {isSubscribed ? (
                  <Check className="w-4 h-4 shrink-0" />
                ) : (
                  <UserPlus className="w-4 h-4 shrink-0" />
                )}
                <span>{isSubscribed ? copy.subscribed : copy.subscribe}</span>
              </button>

              <button
                type="button"
                onClick={onToggleNotifications}
                aria-label={copy.channelNotifyLabel}
                aria-pressed={notificationsEnabled}
                title={notificationsEnabled ? copy.channelNotifyOn : copy.channelNotifyOff}
                className={`inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-full border transition-colors shrink-0 cursor-pointer ${
                  notificationsEnabled
                    ? 'bg-[#FF0000] border-[#FF0000] text-white hover:bg-[#CC0000]'
                    : 'bg-[#F2F2F2] dark:bg-[#272727] border-transparent text-[#0F0F0F] dark:text-[#F1F1F1] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F]'
                }`}
              >
                {notificationsEnabled ? (
                  <BellRing className="w-5 h-5" />
                ) : isSubscribed ? (
                  <Bell className="w-5 h-5" />
                ) : (
                  <BellOff className="w-5 h-5" />
                )}
              </button>
            </div>
          </div>
        </section>

        {/* Channel Sorting Tabs: All, Long Videos, Shorts, Vlogs, Playlists */}
        <div className="border-b border-[#E5E5E5] dark:border-[#272727] px-3 sm:px-6">
          <div className="flex items-center justify-between gap-3">
            <nav
              role="tablist"
              aria-label={copy.channelVideosTitle}
              className="flex items-center gap-1 overflow-x-auto no-scrollbar"
            >
              {tabs.map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => {
                      onTabChange(tab.id);
                      if (tab.id !== 'playlists') {
                        setSelectedPlaylist(null);
                      }
                    }}
                    className={`relative inline-flex items-center gap-2 min-h-[44px] px-3.5 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isActive
                        ? 'text-[#0F0F0F] dark:text-white'
                        : 'text-[#606060] dark:text-[#AAAAAA] hover:text-[#0F0F0F] dark:hover:text-[#F1F1F1]'
                    }`}
                  >
                    {tab.icon}
                    <span>{tab.label}</span>
                    {tab.badge && (
                      <span className="text-xs font-medium opacity-70 tabular-nums">
                        ({tab.badge})
                      </span>
                    )}
                    {isActive && (
                      <span className="absolute bottom-0 inset-x-2 h-[2.5px] rounded-full bg-[#0F0F0F] dark:bg-white" />
                    )}
                  </button>
                );
              })}
            </nav>
          </div>
        </div>

        {/* Sort Control Row (Latest / Popular / Oldest) — triggers fresh paginated queries per tab & sort */}
        {activeTab !== 'playlists' && (
          <div className="px-4 sm:px-6 pt-4 flex items-center justify-between gap-3 flex-wrap">
            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#F2F2F2] dark:bg-[#1E1E1E]">
              {(
                [
                  { id: 'latest', label: copy.channelSortLatest },
                  { id: 'popular', label: copy.channelSortPopular },
                  { id: 'oldest', label: copy.channelSortOldest },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={loading && sortOrder === opt.id}
                  onClick={() => onSortChange(opt.id)}
                  className={`min-h-[36px] px-3.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-70 ${
                    sortOrder === opt.id
                      ? 'bg-white dark:bg-[#303030] text-[#0F0F0F] dark:text-white shadow-xs'
                      : 'text-[#606060] dark:text-[#AAAAAA] hover:text-[#0F0F0F] dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {!loading && (
              <p className="inline-flex items-center gap-1.5 text-xs text-[#606060] dark:text-[#AAAAAA] tabular-nums">
                {(backgroundLoading || loadingMore) && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF0000] shrink-0" />
                )}
                <span>
                  {loadedProgressLabel} {copy.videosCount}
                </span>
              </p>
            )}
          </div>
        )}

        {/* Main Content Viewport */}
        <div className="px-0 sm:px-6 pt-4 pb-12">
          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-y-2 sm:gap-x-4 sm:gap-y-7">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={`chan-skel-${i}`} className="space-y-3">
                  <div className="w-full aspect-video sm:rounded-xl bg-[#E5E5E5] dark:bg-[#272727] animate-pulse" />
                  <div className="px-3 sm:px-0 space-y-2 pb-3">
                    <div className="h-4 rounded bg-[#E5E5E5] dark:bg-[#272727] animate-pulse w-5/6" />
                    <div className="h-3 rounded bg-[#E5E5E5] dark:bg-[#272727] animate-pulse w-1/2" />
                  </div>
                </div>
              ))}
            </div>
          ) : activeTab === 'playlists' ? (
            /* PLAYLISTS TAB */
            <div className="px-3 sm:px-0 space-y-5">
              {selectedPlaylist ? (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#E5E5E5] dark:border-[#272727]">
                    <div className="flex items-center gap-2 min-w-0">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedPlaylist(null);
                          setPlaylistVideos([]);
                        }}
                        className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl bg-[#F2F2F2] dark:bg-[#272727] text-xs font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F] shrink-0 cursor-pointer"
                      >
                        <ArrowLeft className="w-4 h-4" />
                        <span>{copy.channelPlaylistBack}</span>
                      </button>
                      <h2 className="text-sm sm:text-base font-bold text-[#0F0F0F] dark:text-[#F1F1F1] truncate">
                        {selectedPlaylist.title}
                      </h2>
                    </div>
                    <span className="text-xs text-[#606060] dark:text-[#AAAAAA] tabular-nums shrink-0">
                      {(playlistVideos.length || selectedPlaylist.videoCount).toLocaleString()}{' '}
                      {copy.videosCount}
                    </span>
                  </div>

                  {loadingPlaylist ? (
                    <div className="py-12 flex items-center justify-center gap-2 text-sm text-[#606060] dark:text-[#AAAAAA]">
                      <Loader2 className="w-5 h-5 animate-spin text-[#FF0000]" />
                      <span>{copy.channelLoadingPlaylist}</span>
                    </div>
                  ) : playlistVideos.length === 0 ? (
                    <div className="py-12 text-center text-sm text-[#606060] dark:text-[#AAAAAA]">
                      {copy.channelEmptyTab}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-y-2 sm:gap-x-4 sm:gap-y-7">
                      {playlistVideos.map((vid) => (
                        <VideoCard
                          key={vid.id}
                          lang={lang}
                          video={vid}
                          isInWatchLater={watchLaterIdSet.has(vid.id)}
                          onSelect={handleSelectCardVideo}
                          onToggleWatchLater={onToggleWatchLater}
                          onOpenPlaylistModal={onOpenPlaylistModal}
                          onShare={onShare}
                        />
                      ))}
                    </div>
                  )}
                </div>
              ) : displayPlaylists.length === 0 ? (
                <div className="py-14 text-center text-sm text-[#606060] dark:text-[#AAAAAA]">
                  {copy.channelEmptyTab}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                  {displayPlaylists.map((pl) => (
                    <button
                      key={pl.id}
                      type="button"
                      onClick={() => void handleOpenPlaylist(pl)}
                      className="group text-left rounded-2xl overflow-hidden bg-white dark:bg-[#181818] border border-[#E5E5E5] dark:border-[#272727] hover:border-[#CCCCCC] dark:hover:border-[#3F3F3F] transition-colors cursor-pointer cv-card"
                    >
                      <div className="relative aspect-video bg-[#1E1E1E] overflow-hidden">
                        {pl.thumbnailUrl ? (
                          <img
                            src={pl.thumbnailUrl}
                            alt={pl.title}
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-[#AAAAAA]">
                            <ListVideo className="w-10 h-10" />
                          </div>
                        )}
                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-3 py-2 flex items-center justify-between text-white text-xs font-semibold tabular-nums">
                          <span className="inline-flex items-center gap-1.5">
                            <ListVideo className="w-3.5 h-3.5" />
                            <span>
                              {pl.videoCount.toLocaleString()} {copy.videosCount}
                            </span>
                          </span>
                          <Play className="w-3.5 h-3.5 fill-current opacity-90" />
                        </div>
                      </div>
                      <div className="p-3.5 space-y-1">
                        <h3 className="text-sm font-bold text-[#0F0F0F] dark:text-[#F1F1F1] line-clamp-2">
                          {pl.title}
                        </h3>
                        <p className="text-xs text-[#606060] dark:text-[#AAAAAA]">
                          {resolvedTitle}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : activeVideoList.length === 0 ? (
            <div className="py-16 px-4 text-center space-y-4">
              <p className="text-sm text-[#606060] dark:text-[#AAAAAA]">{copy.channelEmptyTab}</p>
              {hasMore && (
                <button
                  type="button"
                  onClick={onLoadMore}
                  disabled={loadingMore}
                  className="inline-flex items-center gap-2 min-h-[44px] px-5 rounded-full bg-[#F2F2F2] dark:bg-[#272727] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F] text-xs font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] cursor-pointer disabled:opacity-60"
                >
                  {loadingMore && <Loader2 className="w-4 h-4 animate-spin text-[#FF0000]" />}
                  <span>{copy.channelLoadAllMore}</span>
                </button>
              )}
            </div>
          ) : activeTab === 'shorts' ? (
            /* SHORTS TAB: Clean 9:16 Vertical Grid (progressively windowed) */
            <div className="px-3 sm:px-0 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
              {visibleVideoList.map((shortVideo) => {
                const shortTitle =
                  lang === 'km' && shortVideo.titleKm ? shortVideo.titleKm : shortVideo.title;
                return (
                  <button
                    key={shortVideo.id}
                    type="button"
                    onClick={() => onOpenShort(shortVideo.id, shortVideo)}
                    className="group relative w-full aspect-[9/16] rounded-xl overflow-hidden bg-[#181818] text-left cursor-pointer cv-card"
                  >
                    <img
                      src={shortVideo.thumbnailUrl}
                      alt={shortTitle}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent" />
                    <div className="absolute bottom-2.5 inset-x-2.5 space-y-0.5 text-white">
                      <p className="text-xs font-semibold leading-snug line-clamp-2 drop-shadow">
                        {shortTitle}
                      </p>
                      {shortVideo.viewCount > 0 && (
                        <p className="text-[11px] text-white/80 tabular-nums">
                          {formatCompactNumber(shortVideo.viewCount)} {copy.views}
                        </p>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            /* ALL / LONG VIDEOS / VLOGS GRID (progressively windowed; clicking any Short opens Shorts player) */
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-y-2 sm:gap-x-4 sm:gap-y-7">
              {visibleVideoList.map((video) => (
                <VideoCard
                  key={video.id}
                  lang={lang}
                  video={video}
                  isInWatchLater={watchLaterIdSet.has(video.id)}
                  onSelect={handleSelectCardVideo}
                  onToggleWatchLater={onToggleWatchLater}
                  onOpenPlaylistModal={onOpenPlaylistModal}
                  onShare={onShare}
                />
              ))}
            </div>
          )}

          {/* Lightweight Skeleton Row while loading next page */}
          {!loading && loadingMore && activeTab !== 'playlists' && (
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-y-2 sm:gap-x-4 sm:gap-y-7">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={`chan-more-skel-${i}`} className="space-y-3">
                  <div className="w-full aspect-video sm:rounded-xl bg-[#E5E5E5] dark:bg-[#272727] animate-pulse" />
                  <div className="px-3 sm:px-0 space-y-2 pb-3">
                    <div className="h-4 rounded bg-[#E5E5E5] dark:bg-[#272727] animate-pulse w-5/6" />
                    <div className="h-3 rounded bg-[#E5E5E5] dark:bg-[#272727] animate-pulse w-1/2" />
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Continuous Load More Sentinel & Button (progressively renders local chunks + fetches next pages on scroll) */}
          {!loading && activeTab !== 'playlists' && (hasMore || hasMoreLocalDom || loadingMore) && (
            <div ref={sentinelRef} className="pt-8 pb-4 flex flex-col items-center justify-center gap-2">
              {loadingMore ? (
                <div className="inline-flex items-center gap-2 text-xs font-medium text-[#606060] dark:text-[#AAAAAA] tabular-nums">
                  <Loader2 className="w-4 h-4 animate-spin text-[#FF0000]" />
                  <span>
                    {copy.loadingMoreVideos} ({loadedProgressLabel})
                  </span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (hasMoreLocalDom) {
                      setVisibleCount((prev) => prev + 24);
                    } else {
                      onLoadMore();
                    }
                  }}
                  className="inline-flex items-center gap-2 min-h-[44px] px-5 rounded-full bg-[#F2F2F2] dark:bg-[#272727] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F] text-xs font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] transition-colors cursor-pointer tabular-nums"
                >
                  <span>
                    {copy.channelLoadAllMore} ({loadedProgressLabel})
                  </span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
