import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Check,
  Clock,
  Loader2,
  Play,
  RefreshCw,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import { formatCompactNumber, t } from '../lib/i18n.ts';
import type {
  Language,
  RatingState,
  SubscriptionRecord,
  VideoInteractionRecord,
  WatchLaterRecord,
  YouTubeVideo,
} from '../types.ts';
import type { ChannelNavigationTarget } from './VideoCard.tsx';

interface ShortsPlayerViewProps {
  lang: Language;
  shorts: YouTubeVideo[];
  initialVideoId?: string | null;
  hasActiveMiniPlayer?: boolean;
  refreshing?: boolean;
  loadingMore?: boolean;
  hasMore?: boolean;
  interactions: Record<string, VideoInteractionRecord>;
  subscriptions: SubscriptionRecord[];
  watchLater: WatchLaterRecord[];
  onRate: (video: YouTubeVideo, rating: RatingState) => Promise<void>;
  onToggleSubscribe: (video: YouTubeVideo) => Promise<void>;
  onToggleWatchLater: (video: YouTubeVideo) => void;
  onSelectChannel?: (channel: ChannelNavigationTarget) => void;
  onRefreshShorts?: () => Promise<void> | void;
  onLoadMoreShorts?: () => Promise<void> | void;
}

const PULL_THRESHOLD = 62;

export const ShortsPlayerView: React.FC<ShortsPlayerViewProps> = ({
  lang,
  shorts,
  initialVideoId,
  hasActiveMiniPlayer = false,
  refreshing = false,
  loadingMore = false,
  hasMore = false,
  interactions,
  subscriptions,
  watchLater,
  onRate,
  onToggleSubscribe,
  onToggleWatchLater,
  onSelectChannel,
  onRefreshShorts,
  onLoadMoreShorts,
}) => {
  const copy = t(lang);
  const [activeIndex, setActiveIndex] = useState(() => {
    if (!initialVideoId) return 0;
    const idx = shorts.findIndex((s) => s.id === initialVideoId);
    return idx >= 0 ? idx : 0;
  });
  const [manualPlayId, setManualPlayId] = useState<string | null>(initialVideoId ?? null);
  const [pullDistance, setPullDistance] = useState(0);
  const [readyShortIds, setReadyShortIds] = useState<Record<string, boolean>>({});

  const containerRef = useRef<HTMLDivElement | null>(null);
  const slideRefs = useRef<Array<HTMLElement | null>>([]);
  const pullStartYRef = useRef<number | null>(null);
  const lastLoadTriggerKeyRef = useRef<string>('');
  const lastLoadAttemptAtRef = useRef<number>(0);

  // Scroll to initial Short when selected from the Home Shorts shelf or Search
  useEffect(() => {
    if (!initialVideoId) return;
    const idx = shorts.findIndex((s) => s.id === initialVideoId);
    if (idx >= 0) {
      setActiveIndex(idx);
      setManualPlayId(initialVideoId);
      const target = slideRefs.current[idx];
      if (target) {
        target.scrollIntoView({ behavior: 'auto', block: 'start' });
      }
    }
  }, [initialVideoId, shorts]);

  // Reset activeIndex safely if shorts refreshed
  useEffect(() => {
    if (shorts.length > 0 && activeIndex >= shorts.length) {
      setActiveIndex(0);
    }
  }, [activeIndex, shorts.length]);

  // Track which vertical Short card is centered in viewport
  useEffect(() => {
    const root = containerRef.current;
    if (!root || shorts.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.65) {
            const idx = Number(entry.target.getAttribute('data-short-index'));
            if (!Number.isNaN(idx)) {
              setActiveIndex(idx);
            }
          }
        }
      },
      { root, threshold: 0.65 }
    );

    slideRefs.current.forEach((node) => {
      if (node) observer.observe(node);
    });

    return () => observer.disconnect();
  }, [shorts]);

  // Seamless Infinite Scroll: keep Shorts buffer stocked continuously (never stop after 1-2 items)
  useEffect(() => {
    if (!hasMore || loadingMore || refreshing || !onLoadMoreShorts) return;
    if (shorts.length === 0) return;

    const needsMoreBuffer = shorts.length < 15 || activeIndex >= shorts.length - 5;
    if (!needsMoreBuffer) return;

    const triggerKey = `${shorts.length}:${activeIndex}`;
    const now = Date.now();
    if (
      lastLoadTriggerKeyRef.current !== triggerKey &&
      now - lastLoadAttemptAtRef.current >= 900
    ) {
      lastLoadTriggerKeyRef.current = triggerKey;
      lastLoadAttemptAtRef.current = now;
      void onLoadMoreShorts();
    }
  }, [activeIndex, hasMore, loadingMore, onLoadMoreShorts, refreshing, shorts.length]);

  // Touch Pull-to-Refresh at the top of the Shorts scroll container
  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (refreshing || !onRefreshShorts) {
      pullStartYRef.current = null;
      return;
    }
    const scrollTop = containerRef.current?.scrollTop ?? 0;
    if (scrollTop > 4) {
      pullStartYRef.current = null;
      return;
    }
    pullStartYRef.current = e.touches[0]?.clientY ?? null;
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (pullStartYRef.current === null || refreshing) return;
    const scrollTop = containerRef.current?.scrollTop ?? 0;
    if (scrollTop > 4) {
      pullStartYRef.current = null;
      setPullDistance(0);
      return;
    }
    const currentY = e.touches[0]?.clientY ?? pullStartYRef.current;
    const delta = currentY - pullStartYRef.current;
    if (delta > 10) {
      setPullDistance(Math.min(92, delta * 0.45));
    } else {
      setPullDistance(0);
    }
  };

  const handleTouchEnd = () => {
    if (pullStartYRef.current === null) return;
    const reached = pullDistance >= PULL_THRESHOLD;
    pullStartYRef.current = null;
    setPullDistance(0);
    if (reached && onRefreshShorts) {
      lastLoadTriggerKeyRef.current = '';
      lastLoadAttemptAtRef.current = 0;
      setActiveIndex(0);
      containerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      void onRefreshShorts();
    }
  };

  const handleRefreshButtonClick = () => {
    if (refreshing || !onRefreshShorts) return;
    lastLoadTriggerKeyRef.current = '';
    lastLoadAttemptAtRef.current = 0;
    setActiveIndex(0);
    containerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    void onRefreshShorts();
  };

  if (shorts.length === 0) {
    return (
      <div className="h-[calc(100dvh-8rem)] flex flex-col items-center justify-center gap-3 text-sm text-[#606060] dark:text-[#AAAAAA]">
        <p>{refreshing ? copy.refreshingFeed : copy.noVideosFound}</p>
        {onRefreshShorts && (
          <button
            type="button"
            disabled={refreshing}
            onClick={handleRefreshButtonClick}
            className="inline-flex items-center gap-2 min-h-[38px] px-4 rounded-full bg-[#FF0000] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{copy.refreshShorts}</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="relative w-full h-shorts-safe bg-black lg:bg-transparent">
      {/* Pull-to-Refresh floating indicator */}
      {(pullDistance > 8 || refreshing) && (
        <div
          role="status"
          className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-30 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-black/80 backdrop-blur-md border border-white/15 text-xs font-medium text-white shadow-lg"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 text-[#FF0000] transition-transform ${
              refreshing
                ? 'animate-spin'
                : pullDistance >= PULL_THRESHOLD
                  ? 'rotate-180'
                  : ''
            }`}
          />
          <span>
            {refreshing
              ? copy.refreshingFeed
              : pullDistance >= PULL_THRESHOLD
                ? copy.releaseToRefresh
                : copy.pullToRefresh}
          </span>
        </div>
      )}

      {/* Subtle Refresh Shorts action button (Desktop + quick mobile tap parity) */}
      {onRefreshShorts && (
        <button
          type="button"
          onClick={handleRefreshButtonClick}
          disabled={refreshing}
          aria-label={copy.refreshShorts}
          title={copy.refreshShorts}
          className="absolute top-3 right-3 z-20 w-10 h-10 rounded-full bg-black/55 hover:bg-black/80 border border-white/15 text-white flex items-center justify-center backdrop-blur-sm transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin text-[#FF0000]' : ''}`} />
        </button>
      )}

      <div
        ref={containerRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        className="h-full w-full overflow-y-auto snap-y snap-mandatory no-scrollbar"
      >
        {shorts.map((video, idx) => {
          const isActive = idx === activeIndex;
          const shouldEmbed = isActive && (!hasActiveMiniPlayer || manualPlayId === video.id);
          const rating = interactions[video.id]?.rating ?? 'none';
          const isSub = subscriptions.some((s) => s.channelId === video.channelId);
          const isWL = watchLater.some((w) => w.videoId === video.id);
          const displayTitle = lang === 'km' && video.titleKm ? video.titleKm : video.title;
          const cleanSubCount =
            video.subscriberCount && video.subscriberCount.toLowerCase() !== 'youtube'
              ? `${video.subscriberCount} ${copy.subscribersSuffix}`
              : '';
          const embedUrl = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(
            video.id
          )}?autoplay=1&mute=0&controls=0&modestbranding=1&playsinline=1&rel=0&iv_load_policy=3&fs=0&disablekb=1&showinfo=0&autohide=1&cc_load_policy=0&loop=1&playlist=${encodeURIComponent(video.id)}`;

          return (
            <section
              key={video.id}
              ref={(el) => {
                slideRefs.current[idx] = el;
              }}
              data-short-index={idx}
              className="snap-start h-full w-full flex items-center justify-center lg:py-4"
            >
              <div className="relative w-full h-full lg:h-full lg:w-auto lg:aspect-[9/16] lg:max-h-[calc(100dvh-6rem)] lg:rounded-2xl overflow-hidden bg-black shadow-2xl">
                {/* Active Short iframe vs Poster Thumbnail (Uncropped original proportions + loading veil + shield hides YouTube controls/badges) */}
                {shouldEmbed ? (
                  <div className="absolute inset-0 flex items-center justify-center overflow-hidden bg-black">
                    <iframe
                      src={embedUrl}
                      title={displayTitle}
                      tabIndex={-1}
                      onLoad={() => {
                        window.setTimeout(() => {
                          setReadyShortIds((prev) =>
                            prev[video.id] ? prev : { ...prev, [video.id]: true }
                          );
                        }, 650);
                      }}
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      className={`w-full h-full border-0 pointer-events-none select-none object-contain transition-opacity duration-200 ${
                        readyShortIds[video.id] ? 'opacity-100 visible' : 'opacity-0 invisible'
                      }`}
                    />
                    {/* Clean poster veil during initial iframe boot so native YouTube play button/title never flashes */}
                    {!readyShortIds[video.id] && (
                      <div className="absolute inset-0 z-[4] bg-black pointer-events-none flex items-center justify-center">
                        <img
                          src={video.thumbnailUrl}
                          alt={displayTitle}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-contain opacity-90"
                        />
                      </div>
                    )}
                    {/* Non-interactive full-frame shield preventing any accidental native YouTube badge/link taps */}
                    <div className="absolute inset-0 z-[5] bg-transparent" aria-hidden="true" />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveIndex(idx);
                      setManualPlayId(video.id);
                    }}
                    className="w-full h-full relative cursor-pointer bg-black flex items-center justify-center"
                  >
                    <img
                      src={video.thumbnailUrl}
                      alt={displayTitle}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain opacity-85"
                    />
                    <div className="absolute inset-0 flex items-center justify-center">
                      <div className="w-14 h-14 rounded-full bg-black/65 text-white flex items-center justify-center">
                        <Play className="w-6 h-6 fill-current ml-0.5" />
                      </div>
                    </div>
                  </button>
                )}

                {/* Subtle bottom gradient for readable overlay */}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-black/90 via-black/45 to-transparent" />

                {/* Bottom-left Clickable Channel & Title Overlay */}
                <div className="absolute bottom-4 left-3.5 right-18 z-10 space-y-2 text-white">
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() =>
                        onSelectChannel?.({
                          channelId: video.channelId,
                          channelTitle: video.channelTitle,
                          channelAvatarUrl: video.channelAvatarUrl,
                          subscriberCount:
                            video.subscriberCount &&
                            video.subscriberCount.toLowerCase() !== 'youtube'
                              ? video.subscriberCount
                              : '',
                          uploadsPlaylistId: video.uploadsPlaylistId,
                        })
                      }
                      className="flex items-center gap-2 min-w-0 text-left cursor-pointer hover:opacity-90"
                    >
                      <div className="w-9 h-9 rounded-full overflow-hidden bg-[#272727] border border-white/20 shrink-0 flex items-center justify-center text-xs font-bold">
                        {video.channelAvatarUrl ? (
                          <img
                            src={video.channelAvatarUrl}
                            alt={video.channelTitle}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          video.channelTitle.slice(0, 1).toUpperCase()
                        )}
                      </div>
                      <div className="min-w-0">
                        <span className="text-sm font-semibold truncate drop-shadow block">
                          {video.channelTitle}
                        </span>
                        {cleanSubCount && (
                          <span className="text-[11px] text-white/75 truncate block tabular-nums">
                            {cleanSubCount}
                          </span>
                        )}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => void onToggleSubscribe(video)}
                      className={`inline-flex items-center gap-1.5 min-h-[34px] px-3.5 rounded-full text-xs font-semibold transition-colors shrink-0 cursor-pointer ${
                        isSub
                          ? 'bg-white/20 text-white backdrop-blur-sm hover:bg-white/30'
                          : 'bg-white text-[#0F0F0F] hover:bg-white/90'
                      }`}
                    >
                      {isSub && <Bell className="w-3.5 h-3.5" />}
                      <span>{isSub ? copy.subscribed : copy.subscribe}</span>
                    </button>
                  </div>
                  <p className="text-sm font-medium leading-snug line-clamp-2 drop-shadow">
                    {displayTitle}
                  </p>
                </div>

                {/* Right-side Vertical Action Rail (Clean: Like, Dislike, Watch Later) */}
                <div className="absolute bottom-5 right-2.5 z-10 flex flex-col items-center gap-4 text-white">
                  <button
                    type="button"
                    onClick={() => void onRate(video, rating === 'like' ? 'none' : 'like')}
                    className="flex flex-col items-center gap-1 cursor-pointer"
                  >
                    <span
                      className={`w-11 h-11 rounded-full flex items-center justify-center backdrop-blur-sm transition-colors ${
                        rating === 'like'
                          ? 'bg-[#FF0000] text-white'
                          : 'bg-black/50 hover:bg-black/70 text-white'
                      }`}
                    >
                      <ThumbsUp className={`w-5 h-5 ${rating === 'like' ? 'fill-current' : ''}`} />
                    </span>
                    <span className="text-[11px] font-medium tabular-nums drop-shadow">
                      {formatCompactNumber(video.likeCount + (rating === 'like' ? 1 : 0))}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void onRate(video, rating === 'dislike' ? 'none' : 'dislike')}
                    className="flex flex-col items-center gap-1 cursor-pointer"
                  >
                    <span
                      className={`w-11 h-11 rounded-full flex items-center justify-center backdrop-blur-sm transition-colors ${
                        rating === 'dislike'
                          ? 'bg-white text-[#0F0F0F]'
                          : 'bg-black/50 hover:bg-black/70 text-white'
                      }`}
                    >
                      <ThumbsDown
                        className={`w-5 h-5 ${rating === 'dislike' ? 'fill-current' : ''}`}
                      />
                    </span>
                    <span className="text-[11px] font-medium drop-shadow">{copy.dislike}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleWatchLater(video)}
                    className="flex flex-col items-center gap-1 cursor-pointer"
                  >
                    <span
                      className={`w-11 h-11 rounded-full flex items-center justify-center backdrop-blur-sm transition-colors ${
                        isWL
                          ? 'bg-white text-[#0F0F0F]'
                          : 'bg-black/50 hover:bg-black/70 text-white'
                      }`}
                    >
                      {isWL ? <Check className="w-5 h-5" /> : <Clock className="w-5 h-5" />}
                    </span>
                    <span className="text-[11px] font-medium drop-shadow">
                      {isWL ? copy.savedWatchLater : copy.watchLater}
                    </span>
                  </button>
                </div>
              </div>
            </section>
          );
        })}

        {/* Infinite Scroll Bottom Loading Indicator */}
        {(loadingMore || hasMore) && (
          <div className="snap-start h-24 w-full flex items-center justify-center gap-2 text-xs font-medium text-white/80">
            {loadingMore ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-[#FF0000]" />
                <span>{copy.loadingMoreShorts}</span>
              </>
            ) : onLoadMoreShorts ? (
              <button
                type="button"
                onClick={() => void onLoadMoreShorts()}
                className="px-4 py-2 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs font-semibold cursor-pointer"
              >
                {copy.loadMoreVideos}
              </button>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
};
