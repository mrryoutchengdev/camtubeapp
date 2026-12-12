import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  Check,
  ChevronUp,
  Clock,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  SkipForward,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { fetchVideoDimensions } from '../lib/api.ts';
import { formatCompactNumber, t } from '../lib/i18n.ts';
import {
  loadYouTubeIframeApi,
  YTPlayerState,
  type YTPlayerInstance,
} from '../lib/youtubeIframeApi.ts';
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

interface ShortPlayerHandle {
  activateImmediately: (muted: boolean) => void;
  pauseImmediately: () => void;
  togglePlayPause: () => void;
  replayFromStart: (muted: boolean) => void;
}

interface ShortSlidePlayerProps {
  video: YouTubeVideo;
  displayTitle: string;
  aspectRatio?: number;
  isActive: boolean;
  canPlay: boolean;
  loopMode: boolean;
  muted: boolean;
  onRegisterHandle: (videoId: string, handle: ShortPlayerHandle | null) => void;
  onVideoEnded: (videoId: string) => void;
  onVideoError: (videoId: string) => void;
  onResolvedChannelName?: (videoId: string, channelName: string) => void;
  onRequestUnmuteFeedback?: () => void;
}

const PULL_THRESHOLD = 62;
const PRELOAD_AHEAD_COUNT = 3;
const PRELOAD_BEHIND_COUNT = 1;
const DEFAULT_SHORT_ASPECT_RATIO = 9 / 16;
const COVER_OVERSCAN = 1.02;

function computeCoverFrameSize(
  containerWidth: number,
  containerHeight: number,
  videoRatio: number
): { width: number; height: number } | null {
  if (containerWidth <= 0 || containerHeight <= 0) return null;
  const safeVideoRatio =
    Number.isFinite(videoRatio) && videoRatio > 0.2 && videoRatio < 4
      ? videoRatio
      : DEFAULT_SHORT_ASPECT_RATIO;
  const containerRatio = containerWidth / containerHeight;

  // Portrait mobile screens: sizing width to at least 16:9 of overscanned height lets YouTube
  // fill 100% of the viewport cleanly for 9:16, 4:5, 1:1, and 16:9 Shorts with zero side/top bars.
  if (containerRatio <= DEFAULT_SHORT_ASPECT_RATIO) {
    const height = Math.ceil(containerHeight * COVER_OVERSCAN);
    const width = Math.ceil(
      Math.max(containerWidth * COVER_OVERSCAN, height * Math.max(safeVideoRatio, 16 / 9))
    );
    return { width, height };
  }

  // Wider mobile, tablet, or desktop screens: scale to cover full width & height edge-to-edge
  if (containerRatio > safeVideoRatio) {
    const width = Math.ceil(containerWidth * COVER_OVERSCAN);
    const height = Math.ceil(Math.max(containerHeight * COVER_OVERSCAN, width / safeVideoRatio));
    return { width, height };
  }

  const height = Math.ceil(containerHeight * COVER_OVERSCAN);
  const width = Math.ceil(Math.max(containerWidth * COVER_OVERSCAN, height * safeVideoRatio));
  return { width, height };
}
const PLACEHOLDER_CHANNEL_NAME_RE =
  /^(shorts|short\s*video|youtube|channel|creator|unknown)$/i;

function isPlaceholderChannelName(value: string | undefined | null): boolean {
  const cleaned = (value || '').trim();
  return !cleaned || PLACEHOLDER_CHANNEL_NAME_RE.test(cleaned);
}

/**
 * Persistent per-Short YouTube IFrame Player that stays mounted across the
 * [activeIndex - 1 .. activeIndex + 3] preload window.
 *
 * - While upcoming (`!isActive`), silently pre-boots and pre-buffers the video
 *   stream (muted) then pauses cleanly at 0s so the first frame and initial
 *   media segments are already resident in memory.
 * - The instant it becomes active (via swipe, Auto-Next, or clicking Next),
 *   it starts playback immediately with zero reload delay and no spinner.
 */
const ShortSlidePlayer: React.FC<ShortSlidePlayerProps> = React.memo(
  ({
    video,
    displayTitle,
    aspectRatio,
    isActive,
    canPlay,
    loopMode,
    muted,
    onRegisterHandle,
    onVideoEnded,
    onVideoError,
    onResolvedChannelName,
  }) => {
    const stageBoxRef = useRef<HTMLDivElement | null>(null);
    const hostRef = useRef<HTMLDivElement | null>(null);
    const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
      width: 0,
      height: 0,
    });
    const playerRef = useRef<YTPlayerInstance | null>(null);
    const isReadyRef = useRef(false);
    const isPrebufferedRef = useRef(false);
    const isPrimingRef = useRef(false);
    const endedDispatchedRef = useRef(false);
    const userPausedRef = useRef(false);
    const primeGuardTimerRef = useRef<number | null>(null);
    const autoplayRetryTimerRef = useRef<number | null>(null);
    const hudTimerRef = useRef<number | null>(null);

    const isActiveRef = useRef(isActive);
    const canPlayRef = useRef(canPlay);
    const loopModeRef = useRef(loopMode);
    const mutedRef = useRef(muted);
    const onVideoEndedRef = useRef(onVideoEnded);
    const onVideoErrorRef = useRef(onVideoError);
    const onResolvedChannelNameRef = useRef(onResolvedChannelName);

    isActiveRef.current = isActive;
    canPlayRef.current = canPlay;
    loopModeRef.current = loopMode;
    mutedRef.current = muted;
    onVideoEndedRef.current = onVideoEnded;
    onVideoErrorRef.current = onVideoError;
    onResolvedChannelNameRef.current = onResolvedChannelName;

    const [frameReady, setFrameReady] = useState(false);
    const [isPausedByUser, setIsPausedByUser] = useState(false);
    const [playPauseHud, setPlayPauseHud] = useState<'play' | 'pause' | null>(null);

    const flashHud = useCallback((kind: 'play' | 'pause') => {
      setPlayPauseHud(kind);
      if (hudTimerRef.current !== null) {
        window.clearTimeout(hudTimerRef.current);
      }
      hudTimerRef.current = window.setTimeout(() => {
        setPlayPauseHud(null);
      }, 480);
    }, []);

    const clearTimers = useCallback(() => {
      if (primeGuardTimerRef.current !== null) {
        window.clearTimeout(primeGuardTimerRef.current);
        primeGuardTimerRef.current = null;
      }
      if (autoplayRetryTimerRef.current !== null) {
        window.clearTimeout(autoplayRetryTimerRef.current);
        autoplayRetryTimerRef.current = null;
      }
    }, []);

    const startActivePlayback = useCallback(
      (player: YTPlayerInstance, shouldMute: boolean, seekToStart = true) => {
        endedDispatchedRef.current = false;
        userPausedRef.current = false;
        isPrimingRef.current = false;
        setIsPausedByUser(false);
        clearTimers();

        try {
          if (shouldMute) {
            player.mute();
          } else {
            player.unMute();
            player.setVolume(100);
          }
          if (seekToStart) {
            player.seekTo(0, true);
          }
          player.playVideo();
        } catch {
          // Ignore transient player API errors during mount
        }

        if (isPrebufferedRef.current) {
          setFrameReady(true);
        }

        // Autoplay safeguard: if browser policy blocks unmuted autoplay on initial load,
        // retry muted so the Short still begins playing immediately without stalling.
        if (!shouldMute) {
          autoplayRetryTimerRef.current = window.setTimeout(() => {
            if (!isActiveRef.current || !canPlayRef.current || userPausedRef.current) return;
            try {
              const state = player.getPlayerState();
              if (state !== YTPlayerState.PLAYING && state !== YTPlayerState.BUFFERING) {
                player.mute();
                player.playVideo();
              }
            } catch {
              // Ignore
            }
          }, 750);
        }
      },
      [clearTimers]
    );

    const pauseAndSilence = useCallback(
      (player: YTPlayerInstance) => {
        isPrimingRef.current = false;
        clearTimers();
        try {
          player.mute();
          player.pauseVideo();
        } catch {
          // Ignore
        }
      },
      [clearTimers]
    );

    // Register imperative controls so Next button clicks can trigger playback synchronously
    // inside the user gesture for zero-latency, unmuted instant switching.
    useEffect(() => {
      const handle: ShortPlayerHandle = {
        activateImmediately: (shouldMute: boolean) => {
          isActiveRef.current = true;
          canPlayRef.current = true;
          const player = playerRef.current;
          if (player && isReadyRef.current) {
            startActivePlayback(player, shouldMute, true);
          }
        },
        pauseImmediately: () => {
          isActiveRef.current = false;
          const player = playerRef.current;
          if (player && isReadyRef.current) {
            pauseAndSilence(player);
          }
        },
        togglePlayPause: () => {
          const player = playerRef.current;
          if (!player || !isReadyRef.current) return;
          try {
            const state = player.getPlayerState();
            if (state === YTPlayerState.PLAYING || state === YTPlayerState.BUFFERING) {
              userPausedRef.current = true;
              setIsPausedByUser(true);
              player.pauseVideo();
              flashHud('pause');
            } else {
              userPausedRef.current = false;
              setIsPausedByUser(false);
              if (mutedRef.current) {
                player.mute();
              } else {
                player.unMute();
              }
              player.playVideo();
              flashHud('play');
            }
          } catch {
            // Ignore
          }
        },
        replayFromStart: (shouldMute: boolean) => {
          const player = playerRef.current;
          if (player && isReadyRef.current) {
            startActivePlayback(player, shouldMute, true);
          }
        },
      };
      onRegisterHandle(video.id, handle);
      return () => {
        onRegisterHandle(video.id, null);
      };
    }, [flashHud, onRegisterHandle, pauseAndSilence, startActivePlayback, video.id]);

    // Mount persistent YT.Player once per Short while inside the preload window
    useEffect(() => {
      let disposed = false;
      const host = hostRef.current;
      if (!host) return;

      const mountEl = document.createElement('div');
      mountEl.className = 'w-full h-full';
      host.innerHTML = '';
      host.appendChild(mountEl);

      loadYouTubeIframeApi()
        .then((YT) => {
          if (disposed || !hostRef.current) return;

          const startActive = isActiveRef.current && canPlayRef.current;

          const player = new YT.Player(mountEl, {
            videoId: video.id,
            host: 'https://www.youtube-nocookie.com',
            width: '100%',
            height: '100%',
            playerVars: {
              autoplay: startActive ? 1 : 0,
              mute: startActive && !mutedRef.current ? 0 : 1,
              controls: 0,
              modestbranding: 1,
              playsinline: 1,
              rel: 0,
              iv_load_policy: 3,
              fs: 0,
              disablekb: 1,
              cc_load_policy: 0,
              enablejsapi: 1,
              loop: 0,
              origin: typeof window !== 'undefined' ? window.location.origin : undefined,
            },
            events: {
              onReady: ({ target }) => {
                if (disposed) return;
                playerRef.current = target;
                isReadyRef.current = true;

                // Report authentic creator/channel name directly from YouTube player metadata
                try {
                  const author = target.getVideoData?.()?.author?.trim();
                  if (author && !isPlaceholderChannelName(author)) {
                    onResolvedChannelNameRef.current?.(video.id, author);
                  }
                } catch {
                  // Ignore metadata read errors
                }

                // Ensure embedded iframe fills frame cleanly and never captures native clicks
                try {
                  const iframe = target.getIframe?.();
                  if (iframe) {
                    iframe.setAttribute('tabindex', '-1');
                    iframe.style.width = '100%';
                    iframe.style.height = '100%';
                    iframe.style.border = '0';
                    iframe.style.pointerEvents = 'none';
                  }
                } catch {
                  // Ignore iframe styling access issues
                }

                if (isActiveRef.current && canPlayRef.current) {
                  startActivePlayback(target, mutedRef.current, false);
                } else {
                  // Background stream pre-buffering for upcoming Shorts:
                  // Play muted briefly so manifest & initial video frames buffer, then pause at 0s.
                  isPrimingRef.current = true;
                  try {
                    target.mute();
                    target.playVideo();
                  } catch {
                    isPrimingRef.current = false;
                  }
                  primeGuardTimerRef.current = window.setTimeout(() => {
                    if (disposed || isActiveRef.current) return;
                    if (isPrimingRef.current) {
                      isPrimingRef.current = false;
                      isPrebufferedRef.current = true;
                      setFrameReady(true);
                      try {
                        target.pauseVideo();
                        target.seekTo(0, true);
                      } catch {
                        // Ignore
                      }
                    }
                  }, 2200);
                }
              },
              onStateChange: ({ data, target }) => {
                if (disposed) return;

                // Background pre-buffer completed: pause silently at 0s ready for instant playback
                if (!isActiveRef.current) {
                  if (data === YTPlayerState.PLAYING) {
                    isPrimingRef.current = false;
                    isPrebufferedRef.current = true;
                    setFrameReady(true);
                    if (primeGuardTimerRef.current !== null) {
                      window.clearTimeout(primeGuardTimerRef.current);
                      primeGuardTimerRef.current = null;
                    }
                    try {
                      target.mute();
                      target.pauseVideo();
                      target.seekTo(0, true);
                    } catch {
                      // Ignore
                    }
                  }
                  return;
                }

                // Active slide state handling
                if (data === YTPlayerState.PLAYING) {
                  isPrebufferedRef.current = true;
                  endedDispatchedRef.current = false;
                  setFrameReady(true);
                  setIsPausedByUser(false);
                  try {
                    const author = target.getVideoData?.()?.author?.trim();
                    if (author && !isPlaceholderChannelName(author)) {
                      onResolvedChannelNameRef.current?.(video.id, author);
                    }
                  } catch {
                    // Ignore metadata read errors
                  }
                } else if (data === YTPlayerState.ENDED) {
                  if (loopModeRef.current) {
                    // Loop mode enabled: restart seamlessly without flicker
                    endedDispatchedRef.current = false;
                    try {
                      target.seekTo(0, true);
                      target.playVideo();
                    } catch {
                      // Ignore
                    }
                  } else if (!endedDispatchedRef.current) {
                    // Seamless Auto-Next when Short finishes
                    endedDispatchedRef.current = true;
                    onVideoEndedRef.current(video.id);
                  }
                }
              },
              onError: () => {
                if (disposed) return;
                if (isActiveRef.current && !endedDispatchedRef.current) {
                  endedDispatchedRef.current = true;
                  onVideoErrorRef.current(video.id);
                }
              },
            },
          });

          playerRef.current = player;
        })
        .catch(() => {
          // IFrame API unavailable; poster remains clean
        });

      return () => {
        disposed = true;
        clearTimers();
        if (hudTimerRef.current !== null) {
          window.clearTimeout(hudTimerRef.current);
          hudTimerRef.current = null;
        }
        isReadyRef.current = false;
        isPrebufferedRef.current = false;
        isPrimingRef.current = false;
        const p = playerRef.current;
        playerRef.current = null;
        if (p) {
          try {
            p.destroy();
          } catch {
            // Ignore cleanup errors
          }
        }
      };
    }, [clearTimers, startActivePlayback, video.id]);

    // React to active / canPlay transitions on an already-mounted preloaded player (never restart on mute toggle!)
    useEffect(() => {
      const player = playerRef.current;
      if (!player || !isReadyRef.current) return;

      if (isActive && canPlay) {
        try {
          const state = player.getPlayerState();
          // Avoid restarting or seeking back to 0s if already playing or buffering
          if (state !== YTPlayerState.PLAYING && state !== YTPlayerState.BUFFERING) {
            startActivePlayback(player, mutedRef.current, true);
          } else {
            if (mutedRef.current) {
              player.mute();
            } else {
              player.unMute();
              player.setVolume(100);
            }
            if (state === YTPlayerState.PLAYING) {
              setFrameReady(true);
            }
          }
        } catch {
          startActivePlayback(player, mutedRef.current, true);
        }
      } else {
        pauseAndSilence(player);
      }
    }, [canPlay, isActive, pauseAndSilence, startActivePlayback]);

    // Sync mute toggle while active without interrupting or seeking playback
    useEffect(() => {
      const player = playerRef.current;
      if (!player || !isReadyRef.current || !isActive) return;
      try {
        if (muted) {
          player.mute();
        } else {
          player.unMute();
          player.setVolume(100);
        }
      } catch {
        // Ignore
      }
    }, [isActive, muted]);

    // Active Short watchdog: guards against missed ENDED events, prolonged buffering stalls, and network/tab drops
    useEffect(() => {
      if (!isActive || !canPlay) return;

      let stuckAtEndCount = 0;
      let bufferingSince = 0;
      let stallRecoveries = 0;
      let lastKnownTime = 0;

      const timer = window.setInterval(() => {
        const player = playerRef.current;
        if (!player || !isReadyRef.current || userPausedRef.current) return;
        try {
          const state = player.getPlayerState();
          const duration = player.getDuration();
          const currentTime = player.getCurrentTime();
          if (Number.isFinite(currentTime) && currentTime > 0.1) {
            lastKnownTime = currentTime;
          }

          if (state === YTPlayerState.PLAYING) {
            bufferingSince = 0;
            stallRecoveries = 0;
          } else if (
            (state === YTPlayerState.BUFFERING ||
              state === YTPlayerState.UNSTARTED ||
              state === YTPlayerState.CUED) &&
            navigator.onLine !== false
          ) {
            if (bufferingSince === 0) {
              bufferingSince = Date.now();
            } else if (Date.now() - bufferingSince >= 6500 && stallRecoveries < 3) {
              stallRecoveries += 1;
              bufferingSince = Date.now();
              if (lastKnownTime > 0.25) {
                player.seekTo(lastKnownTime, true);
              }
              player.playVideo();
            }
          }

          if (duration > 1 && currentTime >= duration - 0.16) {
            if (state === YTPlayerState.ENDED) {
              stuckAtEndCount += 2;
            } else {
              stuckAtEndCount += 1;
            }
            if (stuckAtEndCount >= 2) {
              stuckAtEndCount = 0;
              if (loopModeRef.current) {
                player.seekTo(0, true);
                player.playVideo();
              } else if (!endedDispatchedRef.current) {
                endedDispatchedRef.current = true;
                onVideoEndedRef.current(video.id);
              }
            }
          } else {
            stuckAtEndCount = 0;
          }
        } catch {
          // Ignore polling error
        }
      }, 350);

      const recoverOnResume = () => {
        if (document.hidden || userPausedRef.current || !isActiveRef.current || !canPlayRef.current) {
          return;
        }
        const player = playerRef.current;
        if (!player || !isReadyRef.current) return;
        try {
          const state = player.getPlayerState();
          if (state !== YTPlayerState.PLAYING) {
            if (mutedRef.current) {
              player.mute();
            } else {
              player.unMute();
              player.setVolume(100);
            }
            player.playVideo();
          }
        } catch {
          // Ignore
        }
      };

      window.addEventListener('online', recoverOnResume);
      document.addEventListener('visibilitychange', recoverOnResume);

      return () => {
        window.clearInterval(timer);
        window.removeEventListener('online', recoverOnResume);
        document.removeEventListener('visibilitychange', recoverOnResume);
      };
    }, [canPlay, isActive, video.id]);

    const handleSurfaceClick = () => {
      if (!isActive || !canPlay) return;
      const player = playerRef.current;
      if (!player || !isReadyRef.current) return;
      try {
        const state = player.getPlayerState();
        if (state === YTPlayerState.PLAYING || state === YTPlayerState.BUFFERING) {
          userPausedRef.current = true;
          setIsPausedByUser(true);
          player.pauseVideo();
          flashHud('pause');
        } else {
          userPausedRef.current = false;
          setIsPausedByUser(false);
          if (mutedRef.current) {
            player.mute();
          } else {
            player.unMute();
          }
          player.playVideo();
          flashHud('play');
        }
      } catch {
        // Ignore
      }
    };

    // Measure slide container continuously so YouTube iframe always fills edge-to-edge (object-fit: cover)
    useEffect(() => {
      const box = stageBoxRef.current;
      if (!box) return;

      const updateSize = () => {
        const rect = box.getBoundingClientRect();
        const w = Math.round(rect.width);
        const h = Math.round(rect.height);
        setStageSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
      };

      updateSize();

      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(updateSize);
        ro.observe(box);
        return () => ro.disconnect();
      }

      window.addEventListener('resize', updateSize);
      return () => window.removeEventListener('resize', updateSize);
    }, []);

    const showVideoLayer = frameReady && isActive && canPlay;
    const coverDims = computeCoverFrameSize(
      stageSize.width,
      stageSize.height,
      aspectRatio ?? DEFAULT_SHORT_ASPECT_RATIO
    );

    return (
      <div
        ref={stageBoxRef}
        className="absolute inset-0 overflow-hidden bg-black"
      >
        {/* Persistent YT.Player host scaled to cover 100% width & height without black side bars */}
        <div
          ref={hostRef}
          style={
            coverDims
              ? { width: `${coverDims.width}px`, height: `${coverDims.height}px` }
              : undefined
          }
          className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 min-w-full min-h-full pointer-events-none select-none transition-opacity duration-150 ${
            showVideoLayer ? 'opacity-100 visible' : 'opacity-0 invisible'
          }`}
        />

        {/* Crisp edge-to-edge poster thumbnail (object-cover, no loading spinner) */}
        {!showVideoLayer && (
          <div className="absolute inset-0 z-[4] bg-black pointer-events-none">
            <img
              src={video.thumbnailUrl}
              alt={displayTitle}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover opacity-95"
            />
          </div>
        )}

        {/* Interactive tap shield: toggles Play/Pause while blocking native YouTube link popouts */}
        <button
          type="button"
          onClick={handleSurfaceClick}
          aria-label={isPausedByUser ? 'Play Short' : 'Pause Short'}
          className="absolute inset-0 z-[5] bg-transparent cursor-pointer focus:outline-none"
        >
          {(playPauseHud || isPausedByUser) && isActive && canPlay && (
            <span className="pointer-events-none inline-flex items-center justify-center w-16 h-16 rounded-full bg-black/55 backdrop-blur-sm text-white shadow-lg transition-opacity">
              {playPauseHud === 'play' ? (
                <Play className="w-7 h-7 fill-current ml-0.5" />
              ) : (
                <Pause className="w-7 h-7 fill-current" />
              )}
            </span>
          )}
        </button>
      </div>
    );
  }
);

ShortSlidePlayer.displayName = 'ShortSlidePlayer';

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
  const [loopMode, setLoopMode] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [pullDistance, setPullDistance] = useState(0);
  const [resolvedChannelNames, setResolvedChannelNames] = useState<Record<string, string>>({});
  const [resolvedAspectRatios, setResolvedAspectRatios] = useState<Record<string, number>>({});

  const handleResolvedChannelName = useCallback((videoId: string, channelName: string) => {
    const cleaned = channelName.trim();
    if (!cleaned || isPlaceholderChannelName(cleaned)) return;
    setResolvedChannelNames((prev) =>
      prev[videoId] === cleaned ? prev : { ...prev, [videoId]: cleaned }
    );
  }, []);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const slideRefs = useRef<Map<string, HTMLElement>>(new Map());
  const lastAppliedInitialIdRef = useRef<string | null>(null);
  const playerHandlesRef = useRef<Map<string, ShortPlayerHandle>>(new Map());
  const prefetchedMetaIdsRef = useRef<Set<string>>(new Set());
  const pullStartYRef = useRef<number | null>(null);
  const lastLoadTriggerKeyRef = useRef<string>('');
  const lastLoadAttemptAtRef = useRef<number>(0);
  const programmaticScrollRef = useRef<{ targetVideoId: string; expiresAt: number } | null>(null);
  const pendingAdvanceAfterLoadRef = useRef(false);
  const consecutiveErrorSkipRef = useRef(0);

  const activeIndexRef = useRef(activeIndex);
  const shortsRef = useRef(shorts);
  const isMutedRef = useRef(isMuted);
  activeIndexRef.current = activeIndex;
  shortsRef.current = shorts;
  isMutedRef.current = isMuted;

  const registerPlayerHandle = useCallback(
    (videoId: string, handle: ShortPlayerHandle | null) => {
      if (handle) {
        playerHandlesRef.current.set(videoId, handle);
      } else {
        playerHandlesRef.current.delete(videoId);
      }
    },
    []
  );

  // Warm the YouTube IFrame API immediately when Shorts view opens
  useEffect(() => {
    void loadYouTubeIframeApi().catch(() => {});
  }, []);

  // Scroll to initial Short ONCE per distinct initialVideoId (never jumps back when more Shorts load)
  useEffect(() => {
    if (!initialVideoId) {
      lastAppliedInitialIdRef.current = null;
      return;
    }
    if (lastAppliedInitialIdRef.current === initialVideoId) return;
    const idx = shorts.findIndex((s) => s.id === initialVideoId);
    if (idx >= 0) {
      lastAppliedInitialIdRef.current = initialVideoId;
      setActiveIndex(idx);
      setManualPlayId(initialVideoId);
      programmaticScrollRef.current = { targetVideoId: initialVideoId, expiresAt: Date.now() + 500 };
      const target = slideRefs.current.get(initialVideoId);
      if (target) {
        target.scrollIntoView({ behavior: 'auto', block: 'start' });
      }
    }
  }, [initialVideoId, shorts]);

  // Reset activeIndex safely if shorts refreshed to a shorter list
  useEffect(() => {
    if (shorts.length > 0 && activeIndex >= shorts.length) {
      setActiveIndex(0);
    }
  }, [activeIndex, shorts.length]);

  // 1. Metadata & Asset Prefetching for the active Short and the next 2–3 Shorts in the queue
  useEffect(() => {
    if (shorts.length === 0) return;
    let active = true;

    const upcomingEnd = Math.min(shorts.length - 1, activeIndex + PRELOAD_AHEAD_COUNT);
    for (let i = activeIndex; i <= upcomingEnd; i += 1) {
      const targetShort = shorts[i];
      if (!targetShort || prefetchedMetaIdsRef.current.has(targetShort.id)) continue;
      prefetchedMetaIdsRef.current.add(targetShort.id);

      // Prefetch poster thumbnail into browser image cache
      if (targetShort.thumbnailUrl) {
        const posterImg = new Image();
        posterImg.referrerPolicy = 'no-referrer';
        posterImg.src = targetShort.thumbnailUrl;
      }

      // Prefetch channel avatar into browser image cache
      if (targetShort.channelAvatarUrl) {
        const avatarImg = new Image();
        avatarImg.referrerPolicy = 'no-referrer';
        avatarImg.src = targetShort.channelAvatarUrl;
      }

      // Prefetch server video metadata cache (also resolves authentic creator channelTitle & aspect ratio)
      void fetchVideoDimensions(targetShort.id, true)
        .then((meta) => {
          if (!active) return;
          if (meta.channelTitle && !isPlaceholderChannelName(meta.channelTitle)) {
            handleResolvedChannelName(targetShort.id, meta.channelTitle);
          }
          // Only override default 9:16 ratio when oEmbed explicitly confirms vertical dimensions
          if (meta.isVertical && meta.aspectRatio > 0.25 && meta.aspectRatio < 0.95) {
            setResolvedAspectRatios((prev) =>
              prev[targetShort.id] === meta.aspectRatio
                ? prev
                : { ...prev, [targetShort.id]: meta.aspectRatio }
            );
          }
        })
        .catch(() => {});
    }

    return () => {
      active = false;
    };
  }, [activeIndex, handleResolvedChannelName, shorts]);

  // Instant switch helper shared by Auto-Next, Next button, Previous button, and keyboard navigation
  const switchToShortIndex = useCallback(
    (targetIdx: number, behavior: ScrollBehavior = 'smooth') => {
      const list = shortsRef.current;
      if (list.length === 0) return;
      const clampedIdx = Math.max(0, Math.min(list.length - 1, targetIdx));
      const prevShort = list[activeIndexRef.current];
      const nextShort = list[clampedIdx];
      if (!nextShort) return;

      // Immediately silence previous player and activate preloaded next player synchronously
      if (prevShort && prevShort.id !== nextShort.id) {
        playerHandlesRef.current.get(prevShort.id)?.pauseImmediately();
      }
      const nextHandle = playerHandlesRef.current.get(nextShort.id);
      if (nextHandle) {
        nextHandle.activateImmediately(isMutedRef.current);
      }

      programmaticScrollRef.current = {
        targetVideoId: nextShort.id,
        expiresAt: Date.now() + 650,
      };
      setActiveIndex(clampedIdx);
      setManualPlayId(nextShort.id);

      const targetSlide = slideRefs.current.get(nextShort.id);
      if (targetSlide) {
        targetSlide.scrollIntoView({ behavior, block: 'start' });
      }
    },
    []
  );

  const switchToShortById = useCallback(
    (videoId: string, behavior: ScrollBehavior = 'smooth') => {
      const idx = shortsRef.current.findIndex((s) => s.id === videoId);
      if (idx >= 0) {
        switchToShortIndex(idx, behavior);
      }
    },
    [switchToShortIndex]
  );

  // Always-active Next Short handler (instant switch to preloaded next Short)
  const handleNextShort = useCallback(() => {
    const list = shortsRef.current;
    if (list.length === 0) return;

    const currentIdx = activeIndexRef.current;
    const nextIdx = currentIdx + 1;

    if (nextIdx < list.length) {
      consecutiveErrorSkipRef.current = 0;
      switchToShortIndex(nextIdx, 'smooth');
      return;
    }

    // At the end of currently loaded queue: proactively load more or seamlessly wrap
    if (hasMore && onLoadMoreShorts) {
      pendingAdvanceAfterLoadRef.current = true;
      const prevLen = list.length;
      void Promise.resolve(onLoadMoreShorts()).then(() => {
        if (!pendingAdvanceAfterLoadRef.current) return;
        const latest = shortsRef.current;
        if (latest.length > prevLen && activeIndexRef.current + 1 < latest.length) {
          pendingAdvanceAfterLoadRef.current = false;
          switchToShortIndex(activeIndexRef.current + 1, 'smooth');
        } else {
          pendingAdvanceAfterLoadRef.current = false;
          if (latest.length > 1) {
            switchToShortIndex(0, 'smooth');
          } else if (latest[0]) {
            playerHandlesRef.current.get(latest[0].id)?.replayFromStart(isMutedRef.current);
          }
        }
      });
      return;
    }

    if (list.length > 1) {
      switchToShortIndex(0, 'smooth');
    } else {
      const onlyShort = list[0];
      if (onlyShort) {
        playerHandlesRef.current.get(onlyShort.id)?.replayFromStart(isMutedRef.current);
      }
      if (onRefreshShorts && !refreshing) {
        void onRefreshShorts();
      }
    }
  }, [hasMore, onLoadMoreShorts, onRefreshShorts, refreshing, switchToShortIndex]);

  const handlePrevShort = useCallback(() => {
    const currentIdx = activeIndexRef.current;
    if (currentIdx > 0) {
      switchToShortIndex(currentIdx - 1, 'smooth');
    } else {
      const currentShort = shortsRef.current[0];
      if (currentShort) {
        playerHandlesRef.current.get(currentShort.id)?.replayFromStart(isMutedRef.current);
      }
    }
  }, [switchToShortIndex]);

  // If user or Auto-Next hit the end while a fresh page was loading, jump immediately once loaded
  useEffect(() => {
    if (!pendingAdvanceAfterLoadRef.current) return;
    if (activeIndexRef.current + 1 < shorts.length) {
      pendingAdvanceAfterLoadRef.current = false;
      switchToShortIndex(activeIndexRef.current + 1, 'smooth');
    }
  }, [shorts.length, switchToShortIndex]);

  // Seamless Auto-Next callback when the active Short finishes playing
  const handleShortEnded = useCallback(
    (endedVideoId: string) => {
      const current = shortsRef.current[activeIndexRef.current];
      if (!current || current.id !== endedVideoId) return;
      consecutiveErrorSkipRef.current = 0;
      handleNextShort();
    },
    [handleNextShort]
  );

  // Auto-skip unplayable/restricted Short without stalling the feed
  const handleShortError = useCallback(
    (failedVideoId: string) => {
      const current = shortsRef.current[activeIndexRef.current];
      if (!current || current.id !== failedVideoId) return;
      if (consecutiveErrorSkipRef.current >= 3) return;
      consecutiveErrorSkipRef.current += 1;
      window.setTimeout(() => {
        const stillCurrent = shortsRef.current[activeIndexRef.current];
        if (stillCurrent?.id === failedVideoId) {
          handleNextShort();
        }
      }, 350);
    },
    [handleNextShort]
  );

  // Track which vertical Short card is centered in viewport by unique videoId during manual swipes/scrolls
  useEffect(() => {
    const root = containerRef.current;
    if (!root || shorts.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.65) {
            const shortId = entry.target.getAttribute('data-short-id');
            if (!shortId) continue;
            const idx = shortsRef.current.findIndex((s) => s.id === shortId);
            if (idx < 0) continue;

            const lock = programmaticScrollRef.current;
            if (lock) {
              if (shortId === lock.targetVideoId) {
                programmaticScrollRef.current = null;
              } else if (Date.now() < lock.expiresAt) {
                continue;
              } else {
                programmaticScrollRef.current = null;
              }
            }

            if (idx !== activeIndexRef.current) {
              const prevShort = shortsRef.current[activeIndexRef.current];
              const nextShort = shortsRef.current[idx];
              if (prevShort && nextShort && prevShort.id !== nextShort.id) {
                playerHandlesRef.current.get(prevShort.id)?.pauseImmediately();
              }
              setActiveIndex(idx);
              if (nextShort) {
                setManualPlayId(nextShort.id);
              }
            }
          }
        }
      },
      { root, threshold: 0.65 }
    );

    slideRefs.current.forEach((node) => {
      observer.observe(node);
    });

    return () => observer.disconnect();
  }, [shorts]);

  // Keyboard shortcuts for instant desktop Shorts navigation (ArrowDown, ArrowUp, Space, L)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === 'ArrowDown' || e.key === 'PageDown') {
        e.preventDefault();
        handleNextShort();
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault();
        handlePrevShort();
      } else if (e.key === ' ' || e.code === 'Space') {
        e.preventDefault();
        const activeShort = shortsRef.current[activeIndexRef.current];
        if (activeShort) {
          playerHandlesRef.current.get(activeShort.id)?.togglePlayPause();
        }
      } else if (e.key === 'l' || e.key === 'L') {
        setLoopMode((prev) => !prev);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleNextShort, handlePrevShort]);

  // Seamless Infinite Scroll: keep Shorts buffer well-stocked ahead of the 3-video preload window
  useEffect(() => {
    if (!hasMore || loadingMore || refreshing || !onLoadMoreShorts) return;
    if (shorts.length === 0) return;

    const needsMoreBuffer = shorts.length < 15 || activeIndex >= shorts.length - 8;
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
    <div className="relative w-full h-shorts-safe bg-black overflow-hidden p-0 m-0">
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

      {/* Top-right Quick Actions (Mute/Unmute + Refresh Shorts) */}
      <div
        className="absolute top-3 right-3 z-20 flex items-center gap-2"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setIsMuted((prev) => !prev);
          }}
          aria-label={isMuted ? 'Unmute Shorts' : 'Mute Shorts'}
          title={isMuted ? 'Unmute' : 'Mute'}
          className="w-10 h-10 rounded-full bg-black/55 hover:bg-black/80 border border-white/15 text-white flex items-center justify-center backdrop-blur-sm transition-colors cursor-pointer"
        >
          {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
        </button>

        {onRefreshShorts && (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              handleRefreshButtonClick();
            }}
            disabled={refreshing}
            aria-label={copy.refreshShorts}
            title={copy.refreshShorts}
            className="w-10 h-10 rounded-full bg-black/55 hover:bg-black/80 border border-white/15 text-white flex items-center justify-center backdrop-blur-sm transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin text-[#FF0000]' : ''}`} />
          </button>
        )}
      </div>

      <div
        ref={containerRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        className="h-full w-full overflow-y-auto snap-y snap-mandatory no-scrollbar"
      >
        {shorts.map((video, idx) => {
          const isActive = idx === activeIndex;
          const inPreloadWindow =
            idx >= activeIndex - PRELOAD_BEHIND_COUNT &&
            idx <= activeIndex + PRELOAD_AHEAD_COUNT;
          const canPlay = !hasActiveMiniPlayer || manualPlayId === video.id;
          const rating = interactions[video.id]?.rating ?? 'none';
          const isSub = subscriptions.some((s) => s.channelId === video.channelId);
          const isWL = watchLater.some((w) => w.videoId === video.id);
          const displayTitle = lang === 'km' && video.titleKm ? video.titleKm : video.title;
          const displayChannelTitle = !isPlaceholderChannelName(video.channelTitle)
            ? video.channelTitle.trim()
            : resolvedChannelNames[video.id] || '';
          const enrichedVideo =
            displayChannelTitle && displayChannelTitle !== video.channelTitle
              ? { ...video, channelTitle: displayChannelTitle }
              : video;
          const cleanSubCount =
            video.subscriberCount && video.subscriberCount.toLowerCase() !== 'youtube'
              ? `${video.subscriberCount} ${copy.subscribersSuffix}`
              : '';

          return (
            <section
              key={video.id}
              ref={(el) => {
                if (el) {
                  slideRefs.current.set(video.id, el);
                } else {
                  slideRefs.current.delete(video.id);
                }
              }}
              data-short-id={video.id}
              className="snap-start h-full w-full p-0 m-0"
            >
              <div className="relative w-full h-full overflow-hidden bg-black p-0 m-0">
                {/* Active & Next 3 Preloaded Shorts mount persistent YT.Player instances for zero-delay edge-to-edge playback */}
                {inPreloadWindow ? (
                  <ShortSlidePlayer
                    video={enrichedVideo}
                    displayTitle={displayTitle}
                    aspectRatio={resolvedAspectRatios[video.id] ?? DEFAULT_SHORT_ASPECT_RATIO}
                    isActive={isActive}
                    canPlay={canPlay}
                    loopMode={loopMode}
                    muted={isMuted}
                    onRegisterHandle={registerPlayerHandle}
                    onVideoEnded={handleShortEnded}
                    onVideoError={handleShortError}
                    onResolvedChannelName={handleResolvedChannelName}
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => switchToShortById(video.id, 'smooth')}
                    className="w-full h-full relative cursor-pointer bg-black p-0 m-0"
                  >
                    <img
                      src={video.thumbnailUrl}
                      alt={displayTitle}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover opacity-90"
                    />
                  </button>
                )}

                {/* Tap-to-play overlay only when paused behind an active Miniplayer */}
                {isActive && !canPlay && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setManualPlayId(video.id);
                      playerHandlesRef.current
                        .get(video.id)
                        ?.activateImmediately(isMutedRef.current);
                    }}
                    aria-label="Play Short"
                    className="absolute inset-0 z-[8] flex items-center justify-center bg-black/25 cursor-pointer"
                  >
                    <div className="w-16 h-16 rounded-full bg-black/70 text-white flex items-center justify-center shadow-lg">
                      <Play className="w-7 h-7 fill-current ml-0.5" />
                    </div>
                  </button>
                )}

                {/* Subtle bottom gradient for readable overlay */}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-56 z-[6] bg-gradient-to-t from-black/90 via-black/45 to-transparent" />

                {/* Bottom-left Clickable Channel & Title Overlay */}
                <div
                  className="absolute bottom-4 left-3.5 right-18 z-10 space-y-2 text-white"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onSelectChannel?.({
                          channelId: enrichedVideo.channelId,
                          channelTitle: displayChannelTitle || enrichedVideo.channelTitle,
                          channelAvatarUrl: enrichedVideo.channelAvatarUrl,
                          subscriberCount:
                            enrichedVideo.subscriberCount &&
                            enrichedVideo.subscriberCount.toLowerCase() !== 'youtube'
                              ? enrichedVideo.subscriberCount
                              : '',
                          uploadsPlaylistId: enrichedVideo.uploadsPlaylistId,
                        });
                      }}
                      className="flex items-center gap-2 min-w-0 text-left cursor-pointer hover:opacity-90"
                    >
                      <div className="w-9 h-9 rounded-full overflow-hidden bg-[#272727] border border-white/20 shrink-0 flex items-center justify-center text-xs font-bold">
                        {video.channelAvatarUrl ? (
                          <img
                            src={video.channelAvatarUrl}
                            alt={displayChannelTitle || displayTitle}
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          (displayChannelTitle || displayTitle).slice(0, 1).toUpperCase()
                        )}
                      </div>
                      <div className="min-w-0">
                        {displayChannelTitle ? (
                          <span className="text-sm font-semibold truncate drop-shadow block">
                            {displayChannelTitle}
                          </span>
                        ) : (
                          <span className="block h-3.5 w-24 rounded bg-white/25 animate-pulse" />
                        )}
                        {cleanSubCount && (
                          <span className="text-[11px] text-white/75 truncate block tabular-nums">
                            {cleanSubCount}
                          </span>
                        )}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        void onToggleSubscribe(enrichedVideo);
                      }}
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

                {/* Right-side Vertical Action Rail (Prev, Like, Dislike, Watch Later, Loop, Always-Active Next) */}
                <div
                  className="absolute bottom-5 right-2.5 z-10 flex flex-col items-center gap-3 text-white"
                  onClick={(e) => e.stopPropagation()}
                >
                  {idx > 0 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        handlePrevShort();
                      }}
                      aria-label={copy.shortsPrev}
                      title={copy.shortsPrev}
                      className="flex flex-col items-center gap-0.5 cursor-pointer"
                    >
                      <span className="w-10 h-10 rounded-full bg-black/50 hover:bg-black/75 text-white flex items-center justify-center backdrop-blur-sm transition-colors">
                        <ChevronUp className="w-5 h-5" />
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      void onRate(video, rating === 'like' ? 'none' : 'like');
                    }}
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
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      void onRate(video, rating === 'dislike' ? 'none' : 'dislike');
                    }}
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
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onToggleWatchLater(video);
                    }}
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

                  {/* Loop Mode Toggle (Auto-Next is active when Loop is OFF) */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setLoopMode((prev) => !prev);
                    }}
                    aria-pressed={loopMode}
                    aria-label={loopMode ? copy.shortsLoop : copy.shortsAutoNext}
                    title={loopMode ? copy.shortsLoop : copy.shortsAutoNext}
                    className="flex flex-col items-center gap-1 cursor-pointer"
                  >
                    <span
                      className={`w-11 h-11 rounded-full flex items-center justify-center backdrop-blur-sm transition-colors ${
                        loopMode
                          ? 'bg-[#FF0000] text-white'
                          : 'bg-black/50 hover:bg-black/70 text-white'
                      }`}
                    >
                      <Repeat className="w-5 h-5" />
                    </span>
                    <span className="text-[11px] font-medium drop-shadow">
                      {loopMode ? copy.shortsLoop : copy.shortsAutoNext}
                    </span>
                  </button>

                  {/* Always-Active Next Short Button (triggers instant switch to preloaded next Short) */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      handleNextShort();
                    }}
                    aria-label={copy.shortsNext}
                    title={copy.shortsNext}
                    className="flex flex-col items-center gap-1 cursor-pointer active:scale-95 transition-transform"
                  >
                    <span className="w-11 h-11 rounded-full bg-white text-[#0F0F0F] hover:bg-white/90 flex items-center justify-center shadow-md transition-colors">
                      <SkipForward className="w-5 h-5 fill-current" />
                    </span>
                    <span className="text-[11px] font-semibold drop-shadow">{copy.shortsNext}</span>
                  </button>
                </div>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
};
