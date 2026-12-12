import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  HardDrive,
  Headphones,
  ListOrdered,
  ListPlus,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  Play,
  Repeat,
  Shuffle,
  SkipBack,
  SkipForward,
  Subtitles,
  ThumbsDown,
  ThumbsUp,
  WifiOff,
  X,
} from 'lucide-react';
import { scoreRelatedVideoMatch } from '../config/trendingKeywords.ts';
import {
  fetchChannelUploads,
  fetchRelatedVideosPage,
  fetchVideoDimensions,
  isVideoShortUnderOneMinute,
  resolveApiUrl,
} from '../lib/api.ts';
import {
  useBackgroundMediaSession,
  type BackgroundAudioControls,
} from '../hooks/useBackgroundMediaSession.ts';
import { useOnlineStatus } from '../hooks/useOnlineStatus.ts';
import { formatCompactNumber, formatTimeAgo, t } from '../lib/i18n.ts';
import {
  cancelVideoDownload,
  deleteDownloadedVideo,
  downloadVideoForOffline,
  getOfflineVideoBlobUrl,
  useVideoDownloadState,
} from '../lib/offlineDownloads.ts';
import { allowVideoLandscape, restoreAppPortrait } from '../lib/orientationLock.ts';
import {
  clearPlaybackSnapshot,
  publishPlaybackSnapshot,
  registerPlaybackHandlers,
} from '../lib/playbackController.ts';
import {
  flushWatchProgress,
  getWatchProgressEntry,
  recordWatchProgress,
} from '../lib/watchProgress.ts';
import type { Language, RatingState, YouTubeVideo } from '../types.ts';
import type { ChannelNavigationTarget } from './VideoCard.tsx';
import { VideoThumbnail } from './VideoThumbnail.tsx';

import {
  loadYouTubeIframeApi,
  type YTPlayerInstance,
} from '../lib/youtubeIframeApi.ts';

export type VideoZoomMode = 'original' | 'fill';
export type PlaybackMode = 'sequential' | 'repeat_all' | 'shuffle';
const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;
const PLAYBACK_MODE_STORAGE_KEY = 'camtube_playback_mode';
const PLAYBACK_MODES: readonly PlaybackMode[] = ['sequential', 'repeat_all', 'shuffle'];

declare global {
  interface Window {
    webkitAudioContext?: typeof AudioContext;
  }
}

function formatMediaTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

interface VideoPlayerViewProps {
  lang: Language;
  video: YouTubeVideo;
  currentRating: RatingState;
  isSubscribed: boolean;
  isInWatchLater: boolean;
  recommendedVideos: YouTubeVideo[];
  autoPlay: boolean;
  backgroundPlay: boolean;
  minimized: boolean;
  canPlayPrevious: boolean;
  onToggleAutoPlay: () => void;
  onToggleBackgroundPlay: () => void;
  onMinimize: () => void;
  onGoHome: () => void;
  onExpand: () => void;
  onClose: () => void;
  onSelectVideo: (video: YouTubeVideo) => void;
  onPlayPrevious: () => void;
  onSelectChannel: (channel: ChannelNavigationTarget) => void;
  onRate: (video: YouTubeVideo, nextRating: RatingState) => Promise<void>;
  onToggleSubscribe: (video: YouTubeVideo) => Promise<void>;
  onToggleWatchLater: (video: YouTubeVideo) => void;
  onOpenPlaylistModal: (video: YouTubeVideo) => void;
  onOpenOfflineDownloads?: () => void;
  onNotify?: (msg: string, tone?: 'success' | 'error') => void;
}

const MINI_DISMISS_THRESHOLD_PX = 56;
const MINI_DISMISS_VELOCITY_PX_MS = 0.45;
const STAGE_COLLAPSE_THRESHOLD_PX = 64;

export const VideoPlayerView: React.FC<VideoPlayerViewProps> = ({
  lang,
  video,
  currentRating,
  isSubscribed,
  isInWatchLater,
  recommendedVideos,
  autoPlay,
  backgroundPlay,
  minimized,
  canPlayPrevious,
  onToggleAutoPlay,
  onToggleBackgroundPlay,
  onMinimize,
  onGoHome,
  onExpand,
  onClose,
  onSelectVideo,
  onPlayPrevious,
  onSelectChannel,
  onRate,
  onToggleSubscribe,
  onToggleWatchLater,
  onOpenPlaylistModal,
  onOpenOfflineDownloads,
  onNotify,
}) => {
  const copy = t(lang);
  const isOnline = useOnlineStatus();
  const downloadState = useVideoDownloadState(video.id);
  const offlineVideoRef = useRef<HTMLVideoElement | null>(null);
  const [offlineMedia, setOfflineMedia] = useState<{
    videoId: string;
    url: string;
    mimeType: string;
    mediaKind: 'video' | 'audio';
  } | null>(null);
  const [offlineMediaCheckedId, setOfflineMediaCheckedId] = useState<string | null>(null);
  const isLocalVideoModeRef = useRef(false);

  // Refs for persistent YT.Player, fullscreen container & background keep-alive bridge
  const playerContainerRef = useRef<HTMLDivElement | null>(null);
  const ytHostRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const playerReadyRef = useRef(false);
  const loadedVideoIdRef = useRef<string | null>(null);
  const audioActiveRef = useRef(false);
  const audioControlsRef = useRef<BackgroundAudioControls | null>(null);
  const hideControlsTimerRef = useRef<number | null>(null);
  const zoomHudTimerRef = useRef<number | null>(null);
  const pauseVerifyTimerRef = useRef<number | null>(null);
  const videoRevealTimerRef = useRef<number | null>(null);
  const userPausedRef = useRef(!autoPlay);
  const isPlayingRef = useRef(autoPlay);
  const lastUserActionAtRef = useRef(0);
  const isSeekingRef = useRef(false);
  const lastAutoAdvanceVideoIdRef = useRef<string | null>(null);
  const consecutiveErrorCountRef = useRef<number>(0);
  const savedVolumeRef = useRef<number>(100);
  const lastVideoSyncSeekAtRef = useRef<number>(0);
  const lastLayoutTransitionAtRef = useRef<number>(0);
  const ytBufferingSinceRef = useRef<number | null>(null);
  const ytStallRecoveryCountRef = useRef<number>(0);
  const lastGoodTimeRef = useRef<number>(0);

  // Pinch-to-zoom ref (supports natural 2-finger zoom in both Original Aspect Ratio & Fullscreen views)
  const pinchRef = useRef<{ active: boolean; startDist: number; triggered: boolean }>({
    active: false,
    startDist: 0,
    triggered: false,
  });

  // Swipe-down miniplayer dismiss gesture state
  const [miniDragY, setMiniDragY] = useState(0);
  const [miniDragging, setMiniDragging] = useState(false);
  const [miniDismissing, setMiniDismissing] = useState(false);
  const miniGestureRef = useRef({
    active: false,
    engaged: false,
    startX: 0,
    startY: 0,
    startTime: 0,
    lastY: 0,
  });
  const suppressMiniClickRef = useRef(false);

  // Swipe-down expanded Watch Player stage gesture state (smoothly collapses to persistent Miniplayer)
  const [stageDragY, setStageDragY] = useState(0);
  const [stageDragging, setStageDragging] = useState(false);
  const stageGestureRef = useRef({
    active: false,
    engaged: false,
    startX: 0,
    startY: 0,
    startTime: 0,
    lastY: 0,
  });
  const suppressStageTapRef = useRef(false);

  // Playback state driven by YT.Player
  const [isPlaying, setIsPlaying] = useState(autoPlay);
  const [hasStartedPlaying, setHasStartedPlaying] = useState(false);
  const [hasEnded, setHasEnded] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedRatio, setBufferedRatio] = useState(0);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [playbackMode, setPlaybackMode] = useState<PlaybackMode>(() => {
    try {
      const saved = localStorage.getItem(PLAYBACK_MODE_STORAGE_KEY);
      if (saved === 'sequential' || saved === 'repeat_all' || saved === 'shuffle') return saved;
    } catch {
      // Ignore storage errors
    }
    return 'sequential';
  });
  const [playedVideoIds, setPlayedVideoIds] = useState<Set<string>>(() => new Set([video.id]));
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false);
  const [captionsEnabled, setCaptionsEnabled] = useState(false);

  // Dynamic native aspect ratio (auto-matches landscape 16:9 or vertical 9:16 videos)
  const [videoDims, setVideoDims] = useState<{
    width: number;
    height: number;
    aspectRatio: number;
    isVertical: boolean;
  }>(() => {
    const isVert = Boolean(video.isShort || isVideoShortUnderOneMinute(video));
    return isVert
      ? { width: 9, height: 16, aspectRatio: 9 / 16, isVertical: true }
      : { width: 16, height: 9, aspectRatio: 16 / 9, isVertical: false };
  });

  // Two distinct zoom states:
  // 1. inlineZoom: Zoom option for Original Aspect Ratio (standard player) — 'original' vs 'fill'
  // 2. fullscreenZoom: Zoom option for Fullscreen Mode — 'original' (native fit) vs 'fill' (edge-to-edge full cover)
  const [inlineZoom, setInlineZoom] = useState<VideoZoomMode>('original');
  const [fullscreenZoom, setFullscreenZoom] = useState<VideoZoomMode>('original');
  const [zoomHudText, setZoomHudText] = useState<string | null>(null);

  const [viewportSize, setViewportSize] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 720,
  }));

  // Metadata / UI state + Infinite Scroll Related Videos state
  const [channelVideos, setChannelVideos] = useState<YouTubeVideo[]>([]);
  const [extraRelatedVideos, setExtraRelatedVideos] = useState<YouTubeVideo[]>([]);
  const [relatedPage, setRelatedPage] = useState<number>(1);
  const [hasMoreRelated, setHasMoreRelated] = useState<boolean>(true);
  const [loadingMoreRelated, setLoadingMoreRelated] = useState<boolean>(false);
  const relatedSentinelRef = useRef<HTMLDivElement | null>(null);
  const [ratingBusy, setRatingBusy] = useState(false);
  const [subBusy, setSubBusy] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);

  // Keep latest callbacks/settings in refs so YT.Player event handlers never read stale closures
  const autoPlayRef = useRef(autoPlay);
  const backgroundPlayRef = useRef(backgroundPlay);
  const playbackRateRef = useRef(playbackRate);
  const captionsEnabledRef = useRef(captionsEnabled);
  autoPlayRef.current = autoPlay;
  backgroundPlayRef.current = backgroundPlay;
  playbackRateRef.current = playbackRate;
  captionsEnabledRef.current = captionsEnabled;
  isPlayingRef.current = isPlaying;

  // Ordered full queue pool prioritizing language- & category-matched related videos first,
  // followed by channel uploads and remaining feed items so Up Next & Auto-Play stay tightly aligned.
  const orderedQueuePool = useMemo(() => {
    const list: YouTubeVideo[] = [];
    const seenIds = new Set<string>();
    for (const v of [...extraRelatedVideos, ...channelVideos, ...recommendedVideos]) {
      if (!seenIds.has(v.id)) {
        seenIds.add(v.id);
        list.push(v);
      }
    }
    return list
      .map((item, idx) => ({
        item,
        idx,
        score: item.id === video.id ? -1 : scoreRelatedVideoMatch(video, item),
      }))
      .sort((a, b) => b.score - a.score || a.idx - b.idx)
      .map((entry) => entry.item);
  }, [channelVideos, extraRelatedVideos, recommendedVideos, video]);

  // Unplayed language/category-matched queue (prevents 2-song ping-pong loops while keeping relevance high)
  const upNextList = useMemo(() => {
    return orderedQueuePool.filter((v) => v.id !== video.id && !playedVideoIds.has(v.id));
  }, [orderedQueuePool, playedVideoIds, video.id]);

  const orderedQueueRef = useRef<YouTubeVideo[]>(orderedQueuePool);
  orderedQueueRef.current = orderedQueuePool;

  const upNextRef = useRef<YouTubeVideo[]>(upNextList);
  upNextRef.current = upNextList;

  const playedIdsRef = useRef<Set<string>>(playedVideoIds);
  playedIdsRef.current = playedVideoIds;

  const playbackModeRef = useRef<PlaybackMode>(playbackMode);
  playbackModeRef.current = playbackMode;

  const onSelectVideoRef = useRef(onSelectVideo);
  onSelectVideoRef.current = onSelectVideo;

  const videoRef = useRef<YouTubeVideo>(video);
  videoRef.current = video;

  // Record every active video ID in playedVideoIds so sequential/shuffle playback never bounces back to an already-played song
  useEffect(() => {
    setPlayedVideoIds((prev) => {
      if (prev.has(video.id)) return prev;
      const next = new Set(prev);
      next.add(video.id);
      return next;
    });
  }, [video.id]);

  const handlePlayNext = useCallback(() => {
    const mode = playbackModeRef.current;
    const unplayed = upNextRef.current;
    const fullPool = orderedQueueRef.current;
    const currentId = videoRef.current.id;

    // Keep continuous playback intent active across track transitions (critical for lock-screen auto-play)
    userPausedRef.current = false;
    isPlayingRef.current = true;

    // 1. Pick from unplayed language/category-matched tracks first
    if (unplayed.length > 0) {
      const next =
        mode === 'shuffle'
          ? unplayed[Math.floor(Math.random() * unplayed.length)]
          : unplayed[0];
      if (next) {
        setPlayedVideoIds((prev) => {
          const updated = new Set(prev);
          updated.add(currentId);
          updated.add(next.id);
          return updated;
        });
        onSelectVideoRef.current(next);
        return;
      }
    }

    // 2. Repeat All: once every track in the queue has played, reset played history and restart cleanly from the beginning
    if (mode === 'repeat_all' && fullPool.length > 0) {
      const restartTrack = fullPool.find((v) => v.id !== currentId) ?? fullPool[0];
      if (restartTrack) {
        setPlayedVideoIds(new Set([restartTrack.id]));
        onSelectVideoRef.current(restartTrack);
        return;
      }
    }

    // 3. Sequential / Shuffle fallback when queue is exhausted: fetch fresh unplayed related tracks excluding all played IDs
    const excludeIds = Array.from(new Set([currentId, ...playedIdsRef.current]));
    void fetchRelatedVideosPage({
      video: videoRef.current,
      page: 1,
      excludeIds,
    })
      .then((res) => {
        const freshUnplayed = res.items.filter(
          (item) => item.id !== currentId && !playedIdsRef.current.has(item.id)
        );
        const candidate =
          mode === 'shuffle' && freshUnplayed.length > 0
            ? freshUnplayed[Math.floor(Math.random() * freshUnplayed.length)]
            : freshUnplayed[0];
        if (candidate) {
          setExtraRelatedVideos((prev) => {
            const seen = new Set(prev.map((v) => v.id));
            return [...prev, ...freshUnplayed.filter((item) => !seen.has(item.id))];
          });
          setPlayedVideoIds((prev) => {
            const updated = new Set(prev);
            updated.add(currentId);
            updated.add(candidate.id);
            return updated;
          });
          onSelectVideoRef.current(candidate);
          return;
        }
        // Final wrap if no additional remote tracks exist (only pick a different track, never loop current)
        if (fullPool.length > 1) {
          const candidates = fullPool.filter((v) => v.id !== currentId);
          const fallback =
            mode === 'shuffle'
              ? candidates[Math.floor(Math.random() * candidates.length)]
              : candidates[0];
          if (fallback) {
            setPlayedVideoIds(new Set([fallback.id]));
            onSelectVideoRef.current(fallback);
          }
        }
      })
      .catch(() => {});
  }, []);

  const handlePlayNextRef = useRef(handlePlayNext);
  handlePlayNextRef.current = handlePlayNext;

  const handlePlayPrevious = useCallback(() => {
    const leavingId = videoRef.current.id;
    setPlayedVideoIds((prev) => {
      if (!prev.has(leavingId)) return prev;
      const next = new Set(prev);
      next.delete(leavingId);
      return next;
    });
    onPlayPrevious();
  }, [onPlayPrevious]);

  // Show brief HUD toast for zoom, playback speed, or captions changes
  const flashHudMessage = useCallback((message: string) => {
    if (zoomHudTimerRef.current) {
      window.clearTimeout(zoomHudTimerRef.current);
    }
    setZoomHudText(message);
    zoomHudTimerRef.current = window.setTimeout(() => {
      setZoomHudText(null);
      zoomHudTimerRef.current = null;
    }, 1300);
  }, []);

  const flashZoomHud = useCallback(
    (mode: VideoZoomMode) => {
      const originalLabel = videoDims.isVertical
        ? lang === 'km'
          ? 'ទំហំដើម (9:16)'
          : 'Original Aspect Ratio (9:16)'
        : copy.zoomOriginalHud;
      flashHudMessage(mode === 'fill' ? copy.zoomFillHud : originalLabel);
    },
    [copy.zoomFillHud, copy.zoomOriginalHud, flashHudMessage, lang, videoDims.isVertical]
  );

  const applyZoomMode = useCallback(
    (mode: VideoZoomMode) => {
      if (isFullscreen) {
        setFullscreenZoom(mode);
      } else {
        setInlineZoom(mode);
      }
      flashZoomHud(mode);
    },
    [flashZoomHud, isFullscreen]
  );

  // Detect native video dimensions (landscape vs portrait) dynamically via YouTube oEmbed
  useEffect(() => {
    let active = true;
    const likelyVertical = Boolean(video.isShort || isVideoShortUnderOneMinute(video));
    setVideoDims(
      likelyVertical
        ? { width: 9, height: 16, aspectRatio: 9 / 16, isVertical: true }
        : { width: 16, height: 9, aspectRatio: 16 / 9, isVertical: false }
    );
    void fetchVideoDimensions(video.id, likelyVertical).then((dims) => {
      if (!active) return;
      const safeRatio =
        Number.isFinite(dims.aspectRatio) && dims.aspectRatio > 0.35 && dims.aspectRatio < 3
          ? dims.aspectRatio
          : likelyVertical
            ? 9 / 16
            : 16 / 9;
      setVideoDims({
        width: dims.width,
        height: dims.height,
        aspectRatio: safeRatio,
        isVertical: Boolean(dims.isVertical || safeRatio < 0.9),
      });
    });
    return () => {
      active = false;
    };
  }, [video.id, video.isShort, video.duration]);

  useEffect(() => {
    return () => {
      if (zoomHudTimerRef.current) {
        window.clearTimeout(zoomHudTimerRef.current);
      }
      if (pauseVerifyTimerRef.current) {
        window.clearTimeout(pauseVerifyTimerRef.current);
      }
      if (videoRevealTimerRef.current) {
        window.clearTimeout(videoRevealTimerRef.current);
      }
    };
  }, []);

  // Reset swipe states & guard against spurious WebView pauses whenever expanded/minimized/fullscreen changes
  useEffect(() => {
    lastLayoutTransitionAtRef.current = Date.now();
    if (!minimized) {
      setMiniDragY(0);
      setMiniDragging(false);
      setMiniDismissing(false);
      miniGestureRef.current.active = false;
      miniGestureRef.current.engaged = false;
    } else {
      setStageDragY(0);
      setStageDragging(false);
      stageGestureRef.current.active = false;
      stageGestureRef.current.engaged = false;
    }
  }, [minimized, isFullscreen]);

  // Initialize persistent privacy-enhanced IFrame Player ONCE on mount (zero YouTube UI, logos, or promos)
  useEffect(() => {
    let cancelled = false;
    const host = ytHostRef.current;
    if (!host) return;

    const originParam =
      typeof window !== 'undefined' && window.location?.origin?.startsWith('http')
        ? window.location.origin
        : undefined;

    void loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !ytHostRef.current) return;
        ytHostRef.current.innerHTML = '';
        const mountNode = document.createElement('div');
        mountNode.style.width = '100%';
        mountNode.style.height = '100%';
        ytHostRef.current.appendChild(mountNode);

        // Always read the latest selected videoId (prevents stale initialVideoId race condition)
        const mountVideoId = videoRef.current.id;
        loadedVideoIdRef.current = mountVideoId;

        const player = new YT.Player(mountNode, {
          videoId: mountVideoId,
          host: 'https://www.youtube-nocookie.com',
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: autoPlayRef.current ? 1 : 0,
            controls: 0,
            disablekb: 1,
            fs: 0,
            iv_load_policy: 3,
            modestbranding: 1,
            rel: 0,
            playsinline: 1,
            enablejsapi: 1,
            cc_load_policy: 0,
            showinfo: 0,
            autohide: 1,
            origin: originParam,
          },
          events: {
            onReady: (ev) => {
              if (cancelled) return;
              ytPlayerRef.current = ev.target;
              playerReadyRef.current = true;
              setIsBuffering(false);
              try {
                const iframeEl = ytHostRef.current?.querySelector('iframe');
                if (iframeEl) {
                  iframeEl.setAttribute(
                    'allow',
                    'autoplay; encrypted-media; picture-in-picture; fullscreen'
                  );
                  iframeEl.setAttribute('playsinline', '1');
                  iframeEl.setAttribute('webkit-playsinline', 'true');
                  iframeEl.setAttribute('tabindex', '-1');
                  iframeEl.style.pointerEvents = 'none';
                }
                const latestVideoId = videoRef.current.id;
                const switchedBeforeReady = loadedVideoIdRef.current !== latestVideoId;
                const savedProgress = getWatchProgressEntry(latestVideoId);
                const resumeAt =
                  savedProgress &&
                  savedProgress.progress >= 2 &&
                  savedProgress.progress < 95 &&
                  savedProgress.currentTime >= 3 &&
                  savedProgress.duration - savedProgress.currentTime > 5
                    ? Math.floor(savedProgress.currentTime)
                    : 0;

                if (switchedBeforeReady) {
                  loadedVideoIdRef.current = latestVideoId;
                  if (autoPlayRef.current || backgroundPlayRef.current) {
                    userPausedRef.current = false;
                    ev.target.loadVideoById(
                      resumeAt > 0
                        ? { videoId: latestVideoId, startSeconds: resumeAt }
                        : latestVideoId
                    );
                  } else {
                    userPausedRef.current = true;
                    ev.target.cueVideoById(
                      resumeAt > 0
                        ? { videoId: latestVideoId, startSeconds: resumeAt }
                        : latestVideoId
                    );
                  }
                }

                const dur = ev.target.getDuration();
                if (Number.isFinite(dur) && dur > 0) setDuration(dur);
                if (audioActiveRef.current) {
                  ev.target.mute();
                } else {
                  ev.target.unMute();
                  ev.target.setVolume(savedVolumeRef.current || 100);
                }
                if (resumeAt > 0) {
                  if (!switchedBeforeReady) {
                    ev.target.seekTo(resumeAt, true);
                  }
                  lastGoodTimeRef.current = resumeAt;
                  setCurrentTime(resumeAt);
                }
                if (autoPlayRef.current) {
                  userPausedRef.current = false;
                  if (!switchedBeforeReady) {
                    ev.target.playVideo();
                  }
                  void audioControlsRef.current?.play(resumeAt > 0 ? resumeAt : undefined);
                }
              } catch {
                // Ignore transient API errors
              }
            },
            onStateChange: (ev) => {
              if (cancelled) return;
              const state = ev.data;
              if (state === 1) {
                // PLAYING: Guard against race condition where user tapped Pause while buffering
                if (userPausedRef.current && Date.now() - lastUserActionAtRef.current < 1600) {
                  try {
                    ev.target.pauseVideo();
                  } catch {
                    // Ignore
                  }
                  isPlayingRef.current = false;
                  setIsPlaying(false);
                  setIsBuffering(false);
                  return;
                }
                userPausedRef.current = false;
                consecutiveErrorCountRef.current = 0;
                ytBufferingSinceRef.current = null;
                ytStallRecoveryCountRef.current = 0;
                isPlayingRef.current = true;
                setHasEnded(false);
                setIsPlaying(true);
                setIsBuffering(false);
                // Wait 280ms after YouTube fires PLAYING so native fade-out title bar/watermark never flashes
                if (videoRevealTimerRef.current) {
                  window.clearTimeout(videoRevealTimerRef.current);
                }
                videoRevealTimerRef.current = window.setTimeout(() => {
                  videoRevealTimerRef.current = null;
                  if (!cancelled && isPlayingRef.current) {
                    setHasStartedPlaying(true);
                  }
                }, 280);
                try {
                  if (audioActiveRef.current) {
                    ev.target.mute();
                  } else {
                    if (ev.target.isMuted?.()) ev.target.unMute();
                    const vol = ev.target.getVolume?.();
                    if (typeof vol === 'number' && vol > 10) {
                      savedVolumeRef.current = vol;
                    } else {
                      ev.target.setVolume?.(savedVolumeRef.current || 100);
                    }
                  }
                  const dur = ev.target.getDuration();
                  if (Number.isFinite(dur) && dur > 0) setDuration(dur);
                  if (playbackRateRef.current !== 1) {
                    ev.target.setPlaybackRate(playbackRateRef.current);
                  }
                } catch {
                  // Ignore
                }
              } else if (state === 2) {
                // PAUSED: When phone locks or minimized, mobile OS pauses the muted YouTube iframe while HTML5 <audio> keeps playing — do nothing!
                if (audioActiveRef.current && !userPausedRef.current) {
                  return;
                }
                // Resist spurious pauses triggered by DOM minimize/expand, fullscreen rotation, or tab switches
                const recentlyTransitionedLayout =
                  Date.now() - lastLayoutTransitionAtRef.current < 1800;
                const recentlyResumedByUser =
                  Date.now() - lastUserActionAtRef.current < 1600;
                if (
                  !userPausedRef.current &&
                  (backgroundPlayRef.current ||
                    recentlyTransitionedLayout ||
                    recentlyResumedByUser)
                ) {
                  try {
                    if (audioActiveRef.current) {
                      ev.target.mute();
                    } else {
                      ev.target.unMute();
                      ev.target.setVolume(savedVolumeRef.current || 100);
                    }
                    ev.target.playVideo();
                  } catch {
                    // Watchdog interval will retry
                  }
                  return;
                }
                isPlayingRef.current = false;
                setIsPlaying(false);
                setIsBuffering(false);
                try {
                  const ct = ev.target.getCurrentTime?.() ?? 0;
                  const dur = ev.target.getDuration?.() ?? 0;
                  if (Number.isFinite(ct) && ct >= 1 && Number.isFinite(dur) && dur > 0) {
                    recordWatchProgress(videoRef.current.id, ct, dur, { force: true });
                  }
                } catch {
                  // Ignore
                }
              } else if (state === 3) {
                // BUFFERING — keep isPlaying true while buffering so iframe never flashes hidden or desyncs MediaSession
                if (!userPausedRef.current && !audioActiveRef.current) {
                  if (ytBufferingSinceRef.current === null) {
                    ytBufferingSinceRef.current = Date.now();
                  }
                  setIsBuffering(true);
                }
              } else if (state === 0) {
                // ENDED — if HTML5 <audio> is active, let audio.onended control track end so audio isn't cut early
                if (audioActiveRef.current) {
                  const audioElTime = audioControlsRef.current?.getCurrentTime() ?? 0;
                  const audioElDur = audioControlsRef.current?.getDuration() ?? 0;
                  if (audioElDur > 0 && audioElTime < audioElDur - 1.5) {
                    return;
                  }
                }
                try {
                  const dur = ev.target.getDuration?.() ?? 0;
                  recordWatchProgress(
                    videoRef.current.id,
                    dur > 0 ? dur : 100,
                    dur > 0 ? dur : 100,
                    { completed: true }
                  );
                } catch {
                  recordWatchProgress(videoRef.current.id, 100, 100, { completed: true });
                }
                const shouldAutoAdvance =
                  (autoPlayRef.current || backgroundPlayRef.current) &&
                  lastAutoAdvanceVideoIdRef.current !== videoRef.current.id;
                if (shouldAutoAdvance) {
                  lastAutoAdvanceVideoIdRef.current = videoRef.current.id;
                  userPausedRef.current = false;
                  isPlayingRef.current = true;
                  setHasEnded(true);
                  handlePlayNextRef.current();
                } else {
                  isPlayingRef.current = false;
                  setHasEnded(true);
                  setIsPlaying(false);
                  setIsBuffering(false);
                  if (!autoPlayRef.current && !backgroundPlayRef.current) {
                    audioControlsRef.current?.pause();
                  }
                }
              }
            },
            onError: () => {
              if (cancelled) return;
              setIsBuffering(false);
              if (audioActiveRef.current) return;
              // 24/7 auto-skip unplayable/restricted embeds instead of stalling playback
              if (
                !userPausedRef.current &&
                (autoPlayRef.current || backgroundPlayRef.current) &&
                consecutiveErrorCountRef.current < 5
              ) {
                consecutiveErrorCountRef.current += 1;
                window.setTimeout(() => {
                  if (!cancelled && !userPausedRef.current) {
                    handlePlayNextRef.current();
                  }
                }, 500);
              }
            },
          },
        });

        // Immediately lock down iframe attributes before onReady fires so no native clicks/focus ever leak
        const createdIframe = ytHostRef.current?.querySelector('iframe');
        if (createdIframe) {
          createdIframe.setAttribute(
            'allow',
            'autoplay; encrypted-media; picture-in-picture; fullscreen'
          );
          createdIframe.setAttribute('playsinline', '1');
          createdIframe.setAttribute('webkit-playsinline', 'true');
          createdIframe.setAttribute('tabindex', '-1');
          createdIframe.style.pointerEvents = 'none';
          createdIframe.style.userSelect = 'none';
        }

        ytPlayerRef.current = player;
      })
      .catch(() => {
        if (!cancelled) setIsBuffering(false);
      });

    return () => {
      cancelled = true;
      playerReadyRef.current = false;
      loadedVideoIdRef.current = null;
      try {
        ytPlayerRef.current?.destroy();
      } catch {
        // Ignore cleanup errors
      }
      ytPlayerRef.current = null;
      audioControlsRef.current?.pause();
    };
  }, []);

  // Switch videos seamlessly on the EXISTING Player instance (never destroys iframe)
  useEffect(() => {
    lastAutoAdvanceVideoIdRef.current = null;
    consecutiveErrorCountRef.current = 0;
    ytBufferingSinceRef.current = null;
    ytStallRecoveryCountRef.current = 0;
    lastVideoSyncSeekAtRef.current = 0;
    lastGoodTimeRef.current = 0;
    isSeekingRef.current = false;
    suppressMiniClickRef.current = false;
    suppressStageTapRef.current = false;
    if (videoRevealTimerRef.current) {
      window.clearTimeout(videoRevealTimerRef.current);
      videoRevealTimerRef.current = null;
    }
    // Reset HTML5 <audio> without emitting a spurious pause event to the newly selected track
    audioControlsRef.current?.resetForTrackSwitch();
    setAvatarFailed(false);
    setHasStartedPlaying(false);
    setHasEnded(false);
    setCurrentTime(0);
    setDuration(0);
    setBufferedRatio(0);
    setIsBuffering(true);
    setSpeedMenuOpen(false);
    setMiniDismissing(false);
    setMiniDragging(false);
    setMiniDragY(0);
    setRatingBusy(false);
    setSubBusy(false);

    if (
      !isLocalVideoModeRef.current &&
      playerReadyRef.current &&
      ytPlayerRef.current &&
      loadedVideoIdRef.current !== video.id
    ) {
      loadedVideoIdRef.current = video.id;
      const savedProgress = getWatchProgressEntry(video.id);
      const resumeAt =
        savedProgress &&
        savedProgress.progress >= 2 &&
        savedProgress.progress < 95 &&
        savedProgress.currentTime >= 3 &&
        savedProgress.duration - savedProgress.currentTime > 5
          ? Math.floor(savedProgress.currentTime)
          : 0;
      try {
        if (autoPlayRef.current || backgroundPlayRef.current) {
          userPausedRef.current = false;
          isPlayingRef.current = true;
          lastUserActionAtRef.current = Date.now();
          ytPlayerRef.current.loadVideoById(
            resumeAt > 0 ? { videoId: video.id, startSeconds: resumeAt } : video.id
          );
          if (resumeAt > 0) {
            lastGoodTimeRef.current = resumeAt;
            setCurrentTime(resumeAt);
          }
          setIsPlaying(true);
        } else {
          userPausedRef.current = true;
          isPlayingRef.current = false;
          ytPlayerRef.current.cueVideoById(
            resumeAt > 0 ? { videoId: video.id, startSeconds: resumeAt } : video.id
          );
          if (resumeAt > 0) {
            lastGoodTimeRef.current = resumeAt;
            setCurrentTime(resumeAt);
          }
          setIsPlaying(false);
        }
      } catch {
        // Ignore load errors
      }
    }
    return () => {
      const closingVideoId = video.id;
      try {
        const localEl = offlineVideoRef.current;
        const useLocalVideo = isLocalVideoModeRef.current && localEl;
        const useAudio = !useLocalVideo && audioActiveRef.current && audioControlsRef.current;
        const ct = useLocalVideo
          ? localEl.currentTime
          : useAudio
            ? audioControlsRef.current!.getCurrentTime()
            : ytPlayerRef.current && playerReadyRef.current
              ? ytPlayerRef.current.getCurrentTime()
              : 0;
        const dur = useLocalVideo
          ? localEl.duration
          : useAudio
            ? audioControlsRef.current!.getDuration()
            : ytPlayerRef.current && playerReadyRef.current
              ? ytPlayerRef.current.getDuration()
              : 0;
        if (Number.isFinite(ct) && ct >= 1 && Number.isFinite(dur) && dur > 0) {
          recordWatchProgress(closingVideoId, ct, dur, { force: true });
        }
      } catch {
        // Ignore progress flush errors on switch/unmount
      }
    };
  }, [video.id]);

  // Poll playback progress, buffered fraction, stall recovery & lock-screen-safe state reconciliation at 1Hz
  useEffect(() => {
    let lastBuffered = -1;
    const timer = window.setInterval(() => {
      if (isLocalVideoModeRef.current) return;
      const player = ytPlayerRef.current;
      if (!player || !playerReadyRef.current || isSeekingRef.current) return;
      try {
        // When HTML5 <audio> is active, its timeupdate/progress/ended events are the authoritative clock
        if (audioActiveRef.current) {
          if (!document.hidden && !userPausedRef.current) {
            if (!player.isMuted?.()) player.mute();
            const ytState = player.getPlayerState();
            // Gently keep foreground video running if OS paused the muted iframe while screen is awake
            if (ytState === 2 || ytState === 5) {
              const audioTime = audioControlsRef.current?.getCurrentTime() ?? 0;
              if (Number.isFinite(audioTime) && audioTime > 0) {
                const ytTime = player.getCurrentTime();
                if (Math.abs(ytTime - audioTime) > 2.0) {
                  player.seekTo(audioTime, true);
                  lastVideoSyncSeekAtRef.current = Date.now();
                }
              }
              player.playVideo();
            }
          }
          return;
        }

        if (!document.hidden) {
          const frac = player.getVideoLoadedFraction();
          if (Number.isFinite(frac) && frac >= 0) {
            const clamped = Math.min(1, frac);
            if (lastBuffered < 0 || Math.abs(clamped - lastBuffered) >= 0.02) {
              lastBuffered = clamped;
              setBufferedRatio(clamped);
            }
          }
        }

        const ct = player.getCurrentTime();
        const dur = player.getDuration();
        if (Number.isFinite(ct) && ct >= 0) {
          if (ct > 0.25) lastGoodTimeRef.current = ct;
          setCurrentTime(ct);
        }
        if (Number.isFinite(dur) && dur > 0) setDuration(dur);
        if (Number.isFinite(ct) && ct >= 1 && Number.isFinite(dur) && dur > 0) {
          recordWatchProgress(videoRef.current.id, ct, dur);
        }

        // Seamless end-of-track auto-advance (fallback when HTML5 <audio> is inactive / LIVE)
        if (
          dur > 10 &&
          ct >= dur - 0.8 &&
          !userPausedRef.current &&
          (autoPlayRef.current || backgroundPlayRef.current) &&
          lastAutoAdvanceVideoIdRef.current !== videoRef.current.id
        ) {
          recordWatchProgress(videoRef.current.id, dur, dur, { completed: true });
          lastAutoAdvanceVideoIdRef.current = videoRef.current.id;
          setHasEnded(true);
          handlePlayNext();
          return;
        }

        if (Date.now() - lastUserActionAtRef.current > 1200) {
          const st = player.getPlayerState();
          if (st === 1) {
            ytBufferingSinceRef.current = null;
            ytStallRecoveryCountRef.current = 0;
            if (!isPlayingRef.current && !userPausedRef.current) {
              isPlayingRef.current = true;
              setIsPlaying(true);
              setIsBuffering(false);
            }
          } else if (st === 3 || st === -1 || st === 5) {
            // Prolonged buffering / unstarted stall recovery (e.g. after transient network drop)
            if (!userPausedRef.current && isPlayingRef.current && navigator.onLine !== false) {
              if (ytBufferingSinceRef.current === null) {
                ytBufferingSinceRef.current = Date.now();
              } else if (
                Date.now() - ytBufferingSinceRef.current >= 7500 &&
                ytStallRecoveryCountRef.current < 3
              ) {
                ytStallRecoveryCountRef.current += 1;
                ytBufferingSinceRef.current = Date.now();
                const resumeSec = Math.max(0, Math.floor(lastGoodTimeRef.current || ct || 0));
                if (ytStallRecoveryCountRef.current === 1) {
                  if (resumeSec > 0) player.seekTo(resumeSec, true);
                  player.playVideo();
                } else {
                  player.loadVideoById(
                    resumeSec > 0
                      ? { videoId: videoRef.current.id, startSeconds: resumeSec }
                      : videoRef.current.id
                  );
                }
              }
            }
          } else if (st === 2 && !userPausedRef.current && backgroundPlayRef.current) {
            player.unMute();
            if ((player.getVolume?.() ?? 0) < 10) player.setVolume(savedVolumeRef.current || 100);
            player.playVideo();
          } else if (
            st === 0 &&
            (autoPlayRef.current || backgroundPlayRef.current) &&
            lastAutoAdvanceVideoIdRef.current !== videoRef.current.id
          ) {
            lastAutoAdvanceVideoIdRef.current = videoRef.current.id;
            setHasEnded(true);
            handlePlayNext();
          } else if ((st === 2 || st === 0) && isPlayingRef.current) {
            isPlayingRef.current = false;
            setIsPlaying(false);
            setIsBuffering(false);
          }
        }
      } catch {
        // Ignore transient API polling errors
      }
    }, 1000);

    // Seamless auto-resume on network reconnection without manual restart
    const onNetworkOnline = () => {
      if (userPausedRef.current) return;
      const player = ytPlayerRef.current;
      if (!player || !playerReadyRef.current) return;
      try {
        const st = player.getPlayerState();
        if (st !== 1) {
          ytStallRecoveryCountRef.current = 0;
          ytBufferingSinceRef.current = Date.now();
          const resumeSec = Math.max(0, Math.floor(lastGoodTimeRef.current || 0));
          if (audioActiveRef.current) {
            player.mute();
          } else {
            player.unMute();
            player.setVolume(savedVolumeRef.current || 100);
          }
          if (st === -1 || st === 5) {
            player.loadVideoById(
              resumeSec > 0
                ? { videoId: videoRef.current.id, startSeconds: resumeSec }
                : videoRef.current.id
            );
          } else {
            if (resumeSec > 0) player.seekTo(resumeSec, true);
            player.playVideo();
          }
        }
      } catch {
        // Ignore transient reconnect errors
      }
    };

    window.addEventListener('online', onNetworkOnline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', onNetworkOnline);
    };
  }, [handlePlayNext]);

  // Immediately fetch language/category-matched related videos + channel uploads whenever active video changes
  useEffect(() => {
    let active = true;
    setExtraRelatedVideos([]);
    setRelatedPage(1);
    setHasMoreRelated(true);
    setLoadingMoreRelated(true);

    const excludeInit = Array.from(new Set([video.id, ...playedIdsRef.current]));
    void Promise.all([
      fetchChannelUploads(video.channelId, { channelTitle: video.channelTitle }).catch(() => ({
        items: [] as YouTubeVideo[],
      })),
      fetchRelatedVideosPage({
        video,
        page: 1,
        excludeIds: excludeInit,
      }).catch(() => ({
        items: [] as YouTubeVideo[],
        hasMore: true,
        nextPage: 2,
      })),
    ]).then(([chRes, relRes]) => {
      if (!active) return;
      setChannelVideos(chRes.items.filter((v) => v.id !== video.id));
      if (relRes.items.length > 0) {
        setExtraRelatedVideos(relRes.items.filter((v) => v.id !== video.id));
        setRelatedPage(relRes.nextPage ?? 2);
        setHasMoreRelated(Boolean(relRes.hasMore));
      } else {
        setRelatedPage(2);
        setHasMoreRelated(true);
      }
      setLoadingMoreRelated(false);
    });

    return () => {
      active = false;
    };
  }, [video.channelId, video.id]);

  // Infinite Scroll Loader for Watch Page Related / Up Next Videos
  const handleLoadMoreRelated = useCallback(async () => {
    if (loadingMoreRelated || !hasMoreRelated) return;
    setLoadingMoreRelated(true);
    try {
      const excludeIds = Array.from(
        new Set([
          video.id,
          ...playedIdsRef.current,
          ...orderedQueueRef.current.map((v) => v.id),
        ])
      );
      const res = await fetchRelatedVideosPage({
        video,
        page: relatedPage,
        excludeIds,
      });
      if (res.items.length > 0) {
        setExtraRelatedVideos((prev) => {
          const seen = new Set(prev.map((v) => v.id));
          const additions = res.items.filter((item) => !seen.has(item.id));
          return [...prev, ...additions];
        });
      }
      setRelatedPage(res.nextPage ?? relatedPage + 1);
      setHasMoreRelated(Boolean(res.hasMore && res.items.length > 0));
    } catch {
      setHasMoreRelated(false);
    } finally {
      setLoadingMoreRelated(false);
    }
  }, [hasMoreRelated, loadingMoreRelated, relatedPage, video]);

  // Observe sentinel at bottom of Up Next column for seamless Infinite Scroll
  useEffect(() => {
    if (minimized || isFullscreen || !hasMoreRelated) return;
    const node = relatedSentinelRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void handleLoadMoreRelated();
        }
      },
      { rootMargin: '280px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [handleLoadMoreRelated, hasMoreRelated, isFullscreen, minimized]);

  // Proactively keep Up Next queue stocked (even while minimized or screen locked) for 24/7 continuous auto-play
  useEffect(() => {
    if (upNextList.length <= 5 && hasMoreRelated && !loadingMoreRelated) {
      void handleLoadMoreRelated();
    }
  }, [handleLoadMoreRelated, hasMoreRelated, loadingMoreRelated, upNextList.length]);

  // Synchronize HTML5 <audio> master stream with YouTube video iframe (zero stutter, zero echo, seamless lock-screen playback)
  const handleAudioActiveChange = useCallback((active: boolean) => {
    audioActiveRef.current = active;
    const player = ytPlayerRef.current;
    if (active) {
      setIsBuffering(false);
      if (player && playerReadyRef.current) {
        try {
          if (player.getPlayerState() === 1) {
            setHasStartedPlaying(true);
          }
          player.mute();
          const ytTime = player.getCurrentTime();
          const audioTime = audioControlsRef.current?.getCurrentTime() ?? 0;
          // Prefer seeking lightweight HTML5 <audio> to match video frame rather than seeking video iframe (avoids video buffer flush)
          if (!document.hidden && Number.isFinite(ytTime) && ytTime > 0.35 && Math.abs(ytTime - audioTime) > 0.45) {
            audioControlsRef.current?.seekTo(ytTime);
          }
        } catch {
          // Ignore transient player sync errors
        }
      }
    } else if (player && playerReadyRef.current) {
      try {
        player.unMute();
        player.setVolume(savedVolumeRef.current || 100);
      } catch {
        // Ignore fallback unmute errors
      }
    }
  }, []);

  const handleAudioTimeUpdate = useCallback((ct: number, dur: number) => {
    if (!isSeekingRef.current) {
      if (Number.isFinite(ct) && ct >= 0) {
        if (ct > 0.25) lastGoodTimeRef.current = ct;
        setCurrentTime(ct);
      }
      if (Number.isFinite(dur) && dur > 0) setDuration(dur);
      if (Number.isFinite(ct) && ct >= 1 && Number.isFinite(dur) && dur > 0) {
        recordWatchProgress(videoRef.current.id, ct, dur);
      }
    }
    // Smooth, stutter-free foreground video-to-audio drift management:
    // - Never seek the YouTube iframe while it is buffering (prevents stutter-buffering loops)
    // - For small drift (0.45s..2.0s), nudge <audio> rate ±3% to converge smoothly without flushing video frames
    // - Only hard-seek video if drift > 2.0s AND at least 8s passed since the last sync seek
    if (!document.hidden && isPlayingRef.current && !userPausedRef.current) {
      const player = ytPlayerRef.current;
      if (player && playerReadyRef.current) {
        try {
          if (!player.isMuted?.()) player.mute();
          const ytState = player.getPlayerState();
          if (ytState === 3) return; // Never interrupt active video buffering

          const ytTime = player.getCurrentTime();
          if (!Number.isFinite(ytTime)) return;
          const drift = ytTime - ct;
          const absDrift = Math.abs(drift);
          const baseRate = playbackRateRef.current || 1;

          if (absDrift > 2.0 && ytState === 1) {
            const now = Date.now();
            if (now - lastVideoSyncSeekAtRef.current >= 8000) {
              lastVideoSyncSeekAtRef.current = now;
              audioControlsRef.current?.setPlaybackRate(baseRate);
              player.seekTo(ct, true);
            }
          } else if (absDrift >= 0.45 && absDrift <= 2.0 && ytState === 1) {
            const nudge = drift > 0 ? 1.03 : 0.97;
            audioControlsRef.current?.setPlaybackRate(baseRate * nudge);
          } else {
            audioControlsRef.current?.setPlaybackRate(baseRate);
          }
        } catch {
          // Ignore drift sync errors
        }
      }
    }
  }, []);

  const handleAudioBufferedChange = useCallback((ratio: number) => {
    if (audioActiveRef.current && Number.isFinite(ratio)) {
      setBufferedRatio(Math.max(0, Math.min(1, ratio)));
    }
  }, []);

  const handleAudioBufferingChange = useCallback((buffering: boolean) => {
    if (audioActiveRef.current) {
      setIsBuffering(buffering);
    }
  }, []);

  const handleAudioEnded = useCallback(() => {
    const dur = audioControlsRef.current?.getDuration() ?? 0;
    recordWatchProgress(videoRef.current.id, dur > 0 ? dur : 100, dur > 0 ? dur : 100, {
      completed: true,
    });
    setHasEnded(true);
    if (
      (autoPlayRef.current || backgroundPlayRef.current) &&
      lastAutoAdvanceVideoIdRef.current !== videoRef.current.id
    ) {
      lastAutoAdvanceVideoIdRef.current = videoRef.current.id;
      userPausedRef.current = false;
      isPlayingRef.current = true;
      setIsPlaying(true);
      handlePlayNext();
    } else {
      isPlayingRef.current = false;
      setIsPlaying(false);
    }
  }, [handlePlayNext]);

  // If a track's audio stream fails while the phone screen is locked, auto-skip so 24/7 playback never stalls
  const handleAudioError = useCallback(() => {
    if (
      document.hidden &&
      !userPausedRef.current &&
      (autoPlayRef.current || backgroundPlayRef.current) &&
      consecutiveErrorCountRef.current < 5 &&
      lastAutoAdvanceVideoIdRef.current !== videoRef.current.id
    ) {
      consecutiveErrorCountRef.current += 1;
      lastAutoAdvanceVideoIdRef.current = videoRef.current.id;
      handlePlayNext();
    }
  }, [handlePlayNext]);

  const handlePlaybackStateSync = useCallback((playing: boolean) => {
    if (playing) {
      if (userPausedRef.current && Date.now() - lastUserActionAtRef.current < 800) return;
      userPausedRef.current = false;
      isPlayingRef.current = true;
      setIsPlaying(true);
      setIsBuffering(false);
    } else {
      isPlayingRef.current = false;
      setIsPlaying(false);
      setIsBuffering(false);
      const player = ytPlayerRef.current;
      if (player && playerReadyRef.current) {
        try {
          if (player.getPlayerState() === 1) player.pauseVideo();
        } catch {
          // Ignore
        }
      }
    }
  }, []);

  const handleVisibilitySync = useCallback((hidden: boolean, audioActive: boolean) => {
    if (hidden || userPausedRef.current) return;
    const player = ytPlayerRef.current;
    if (!player || !playerReadyRef.current) return;
    try {
      if (audioActive) {
        const audioTime = audioControlsRef.current?.getCurrentTime() ?? 0;
        player.mute();
        if (Number.isFinite(audioTime) && audioTime > 0) {
          player.seekTo(audioTime, true);
        }
        player.playVideo();
      } else {
        player.unMute();
        player.setVolume(savedVolumeRef.current || 100);
        player.playVideo();
      }
    } catch {
      // Ignore unlock resync errors
    }
  }, []);

  const manualFullscreenRef = useRef(false);

  // Track viewport size & handle mobile physical rotation into/out of landscape video fullscreen
  useEffect(() => {
    const isCompactTouchDevice = () =>
      Math.min(window.innerWidth, window.innerHeight) <= 640 &&
      (window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window);

    const onResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      setViewportSize({ w, h });

      if (!minimized && !videoDims.isVertical && isCompactTouchDevice()) {
        if (w > h && !isFullscreen) {
          manualFullscreenRef.current = false;
          setIsFullscreen(true);
          setControlsVisible(true);
          setSpeedMenuOpen(false);
        } else if (h > w && isFullscreen && !manualFullscreenRef.current) {
          setIsFullscreen(false);
          setSpeedMenuOpen(false);
        }
      }
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, [isFullscreen, minimized, videoDims.isVertical]);

  // Allow independent landscape rotation while watching an expanded non-vertical video,
  // and immediately lock back to portrait when minimized, closed, or watching vertical videos.
  useEffect(() => {
    if (minimized) {
      manualFullscreenRef.current = false;
      if (isFullscreen) setIsFullscreen(false);
      restoreAppPortrait();
      flushWatchProgress();
      return;
    }
    if (isFullscreen) {
      allowVideoLandscape(!videoDims.isVertical);
    } else if (!videoDims.isVertical) {
      // Allow physical sensor landscape rotation on mobile while watching a regular video
      const isCompactTouch =
        Math.min(window.innerWidth, window.innerHeight) <= 640 &&
        (window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window);
      if (isCompactTouch) {
        allowVideoLandscape(false);
      } else {
        restoreAppPortrait();
      }
    } else {
      restoreAppPortrait();
    }
  }, [isFullscreen, minimized, videoDims.isVertical]);

  // Always restore portrait orientation lock when VideoPlayerView unmounts
  useEffect(() => {
    return () => {
      restoreAppPortrait();
    };
  }, []);

  // Sync native browser Fullscreen API & Escape key
  useEffect(() => {
    const onFsChange = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      const nativeFs = Boolean(document.fullscreenElement || doc.webkitFullscreenElement);
      if (!nativeFs && isFullscreen) {
        manualFullscreenRef.current = false;
        setIsFullscreen(false);
        restoreAppPortrait();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFullscreen) {
        manualFullscreenRef.current = false;
        setIsFullscreen(false);
        restoreAppPortrait();
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange as EventListener);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange as EventListener);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isFullscreen]);

  // Prevent background page scroll while in CSS/native fullscreen
  useEffect(() => {
    if (!isFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isFullscreen]);

  // Custom player transport controls (deterministic Play/Pause synced across local offline <video>, <audio> & YT iframe)
  const playMedia = useCallback(() => {
    if (pauseVerifyTimerRef.current) {
      window.clearTimeout(pauseVerifyTimerRef.current);
      pauseVerifyTimerRef.current = null;
    }
    userPausedRef.current = false;
    lastUserActionAtRef.current = Date.now();
    isPlayingRef.current = true;
    setHasEnded(false);
    setIsPlaying(true);

    if (isLocalVideoModeRef.current && offlineVideoRef.current) {
      const vid = offlineVideoRef.current;
      try {
        vid.playbackRate = playbackRateRef.current || 1;
        void vid.play().catch(() => {});
        if ('mediaSession' in navigator) {
          navigator.mediaSession.playbackState = 'playing';
        }
      } catch {
        // Ignore
      }
      return;
    }

    let ytCurrentTime: number | undefined;
    const player = ytPlayerRef.current;
    if (player && playerReadyRef.current) {
      try {
        ytCurrentTime = player.getCurrentTime();
        if (audioActiveRef.current) {
          player.mute();
        } else {
          player.unMute();
          if ((player.getVolume?.() ?? 0) < 10) player.setVolume(savedVolumeRef.current || 100);
        }
        player.playVideo();
        if (playbackRateRef.current !== 1) {
          player.setPlaybackRate(playbackRateRef.current);
        }
      } catch {
        // Ignore
      }
    }
    void audioControlsRef.current?.play(
      audioActiveRef.current ? undefined : ytCurrentTime
    );
  }, []);

  const pauseMedia = useCallback(() => {
    if (pauseVerifyTimerRef.current) {
      window.clearTimeout(pauseVerifyTimerRef.current);
      pauseVerifyTimerRef.current = null;
    }
    if (hideControlsTimerRef.current) {
      window.clearTimeout(hideControlsTimerRef.current);
      hideControlsTimerRef.current = null;
    }
    userPausedRef.current = true;
    lastUserActionAtRef.current = Date.now();
    isPlayingRef.current = false;
    setIsPlaying(false);
    setIsBuffering(false);
    setControlsVisible(true);

    if (isLocalVideoModeRef.current && offlineVideoRef.current) {
      const vid = offlineVideoRef.current;
      try {
        vid.pause();
        if (Number.isFinite(vid.currentTime) && vid.currentTime >= 1 && Number.isFinite(vid.duration) && vid.duration > 0) {
          recordWatchProgress(videoRef.current.id, vid.currentTime, vid.duration, { force: true });
        }
        if ('mediaSession' in navigator) {
          navigator.mediaSession.playbackState = 'paused';
        }
      } catch {
        // Ignore
      }
      return;
    }

    audioControlsRef.current?.pause();
    const player = ytPlayerRef.current;
    try {
      const useAudio = audioActiveRef.current && audioControlsRef.current;
      const ct = useAudio
        ? audioControlsRef.current!.getCurrentTime()
        : player && playerReadyRef.current
          ? player.getCurrentTime()
          : 0;
      const dur = useAudio
        ? audioControlsRef.current!.getDuration()
        : player && playerReadyRef.current
          ? player.getDuration()
          : 0;
      if (Number.isFinite(ct) && ct >= 1 && Number.isFinite(dur) && dur > 0) {
        recordWatchProgress(videoRef.current.id, ct, dur, { force: true });
      }
    } catch {
      // Ignore
    }
    if (player && playerReadyRef.current) {
      try {
        player.pauseVideo();
      } catch {
        // Ignore
      }
      // Verify pause stuck cleanly after 150ms (guards against buffering->playing transition)
      pauseVerifyTimerRef.current = window.setTimeout(() => {
        pauseVerifyTimerRef.current = null;
        if (!userPausedRef.current) return;
        const p = ytPlayerRef.current;
        if (!p || !playerReadyRef.current) return;
        try {
          if (p.getPlayerState() === 1) {
            p.pauseVideo();
          }
        } catch {
          // Ignore
        }
      }, 150);
    }
  }, []);

  const handleTogglePlayPause = useCallback(() => {
    if (isLocalVideoModeRef.current && offlineVideoRef.current) {
      if (!offlineVideoRef.current.paused) {
        pauseMedia();
      } else {
        playMedia();
      }
      return;
    }

    let playerState = -1;
    try {
      if (ytPlayerRef.current && playerReadyRef.current) {
        playerState = ytPlayerRef.current.getPlayerState();
      }
    } catch {
      // Ignore
    }
    const currentlyActive =
      isPlayingRef.current || playerState === 1 || (playerState === 3 && !userPausedRef.current);
    if (currentlyActive) {
      pauseMedia();
    } else {
      playMedia();
    }
  }, [pauseMedia, playMedia]);

  const handleSelectPlaybackRate = useCallback(
    (rate: number) => {
      setPlaybackRate(rate);
      setSpeedMenuOpen(false);
      if (isLocalVideoModeRef.current && offlineVideoRef.current) {
        try {
          offlineVideoRef.current.playbackRate = rate;
        } catch {
          // Ignore unsupported rate
        }
      }
      audioControlsRef.current?.setPlaybackRate(rate);
      const player = ytPlayerRef.current;
      if (player && playerReadyRef.current) {
        try {
          player.setPlaybackRate(rate);
        } catch {
          // Ignore unsupported rate
        }
      }
      flashHudMessage(`${copy.playbackSpeed} ${rate}x`);
    },
    [copy.playbackSpeed, flashHudMessage]
  );

  const applyCaptionsTrack = useCallback(
    (enable: boolean) => {
      const player = ytPlayerRef.current;
      if (!player || !playerReadyRef.current) return;
      try {
        if (enable) {
          player.loadModule?.('captions');
          player.loadModule?.('cc');
          const selectTrack = () => {
            try {
              const tracks = player.getOption?.('captions', 'tracklist') as
                | Array<{ languageCode?: string }>
                | undefined;
              const preferred =
                lang === 'km'
                  ? tracks?.find((tr) => tr.languageCode?.startsWith('km')) ??
                    tracks?.find((tr) => tr.languageCode?.startsWith('en')) ??
                    tracks?.[0]
                  : tracks?.find((tr) => tr.languageCode?.startsWith('en')) ??
                    tracks?.find((tr) => tr.languageCode?.startsWith('km')) ??
                    tracks?.[0];
              const trackOption = preferred ?? { languageCode: lang === 'km' ? 'km' : 'en' };
              player.setOption?.('captions', 'track', trackOption);
              player.setOption?.('cc', 'track', trackOption);
            } catch {
              // Ignore track option fallback errors
            }
          };
          selectTrack();
          window.setTimeout(selectTrack, 350);
        } else {
          player.setOption?.('captions', 'track', {});
          player.setOption?.('cc', 'track', {});
          player.unloadModule?.('captions');
          player.unloadModule?.('cc');
        }
      } catch {
        // Ignore caption API errors
      }
    },
    [lang]
  );

  const handleToggleCaptions = useCallback(() => {
    const next = !captionsEnabledRef.current;
    setCaptionsEnabled(next);
    applyCaptionsTrack(next);
    flashHudMessage(next ? copy.captionsOn : copy.captionsOff);
  }, [applyCaptionsTrack, copy.captionsOff, copy.captionsOn, flashHudMessage]);

  const handleSeekBy = useCallback((deltaSeconds: number) => {
    if (isLocalVideoModeRef.current && offlineVideoRef.current) {
      const vid = offlineVideoRef.current;
      const now = Number.isFinite(vid.currentTime) ? vid.currentTime : 0;
      const dur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 0;
      const target = Math.max(0, Math.min(dur > 0 ? dur : now + deltaSeconds, now + deltaSeconds));
      try {
        vid.currentTime = target;
        setCurrentTime(target);
        if (dur > 0) {
          recordWatchProgress(videoRef.current.id, target, dur, { force: true });
        }
      } catch {
        // Ignore
      }
      return;
    }

    const player = ytPlayerRef.current;
    const useAudio = audioActiveRef.current && audioControlsRef.current;
    try {
      const now = useAudio
        ? audioControlsRef.current!.getCurrentTime()
        : player && playerReadyRef.current
          ? player.getCurrentTime()
          : 0;
      const dur = useAudio
        ? audioControlsRef.current!.getDuration()
        : player && playerReadyRef.current
          ? player.getDuration()
          : 0;
      const target = Math.max(0, Math.min(dur > 0 ? dur : now + deltaSeconds, now + deltaSeconds));
      audioControlsRef.current?.seekTo(target);
      if (player && playerReadyRef.current) {
        player.seekTo(target, true);
      }
      setCurrentTime(target);
      if (dur > 0) {
        recordWatchProgress(videoRef.current.id, target, dur, { force: true });
      }
    } catch {
      // Ignore
    }
  }, []);

  const handleSeekTo = useCallback((targetSeconds: number) => {
    if (isLocalVideoModeRef.current && offlineVideoRef.current) {
      const vid = offlineVideoRef.current;
      const dur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 0;
      const clamped = Math.max(0, Math.min(dur > 0 ? dur : targetSeconds, targetSeconds));
      try {
        vid.currentTime = clamped;
        setCurrentTime(clamped);
        if (dur > 0) {
          recordWatchProgress(videoRef.current.id, clamped, dur, { force: true });
        }
      } catch {
        // Ignore
      }
      return;
    }

    const player = ytPlayerRef.current;
    const useAudio = audioActiveRef.current && audioControlsRef.current;
    try {
      const dur = useAudio
        ? audioControlsRef.current!.getDuration()
        : player && playerReadyRef.current
          ? player.getDuration()
          : 0;
      const clamped = Math.max(0, Math.min(dur > 0 ? dur : targetSeconds, targetSeconds));
      audioControlsRef.current?.seekTo(clamped);
      if (player && playerReadyRef.current) {
        player.seekTo(clamped, true);
      }
      setCurrentTime(clamped);
      if (dur > 0) {
        recordWatchProgress(videoRef.current.id, clamped, dur, { force: true });
      }
    } catch {
      // Ignore
    }
  }, []);

  const handleToggleFullscreen = useCallback(() => {
    const container = playerContainerRef.current as
      | (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> | void })
      | null;
    const doc = document as Document & {
      webkitExitFullscreen?: () => Promise<void> | void;
      webkitFullscreenElement?: Element | null;
    };

    if (!isFullscreen) {
      manualFullscreenRef.current = true;
      setIsFullscreen(true);
      setControlsVisible(true);
      setSpeedMenuOpen(false);
      const preferLandscape = !videoDims.isVertical;
      try {
        if (container?.requestFullscreen) {
          void container
            .requestFullscreen()
            .then(() => allowVideoLandscape(preferLandscape))
            .catch(() => allowVideoLandscape(preferLandscape));
        } else if (container?.webkitRequestFullscreen) {
          void Promise.resolve(container.webkitRequestFullscreen())
            .then(() => allowVideoLandscape(preferLandscape))
            .catch(() => allowVideoLandscape(preferLandscape));
        } else {
          allowVideoLandscape(preferLandscape);
        }
        allowVideoLandscape(preferLandscape);
      } catch {
        allowVideoLandscape(preferLandscape);
      }
    } else {
      manualFullscreenRef.current = false;
      setIsFullscreen(false);
      setSpeedMenuOpen(false);
      try {
        if (document.fullscreenElement && document.exitFullscreen) {
          void document
            .exitFullscreen()
            .finally(() => restoreAppPortrait())
            .catch(() => {});
        } else if (doc.webkitFullscreenElement && doc.webkitExitFullscreen) {
          void Promise.resolve(doc.webkitExitFullscreen())
            .finally(() => restoreAppPortrait())
            .catch(() => {});
        }
        restoreAppPortrait();
      } catch {
        restoreAppPortrait();
      }
    }
  }, [isFullscreen, videoDims.isVertical]);

  const applyPlaybackMode = useCallback(
    (nextMode: PlaybackMode) => {
      setPlaybackMode(nextMode);
      try {
        localStorage.setItem(PLAYBACK_MODE_STORAGE_KEY, nextMode);
      } catch {
        // Ignore storage errors
      }
      const modeLabel =
        nextMode === 'repeat_all'
          ? copy.playbackRepeatAll
          : nextMode === 'shuffle'
            ? copy.playbackShuffle
            : copy.playbackSequential;
      flashHudMessage(modeLabel);
    },
    [copy.playbackRepeatAll, copy.playbackSequential, copy.playbackShuffle, flashHudMessage]
  );

  const handleCyclePlaybackMode = useCallback(() => {
    const idx = PLAYBACK_MODES.indexOf(playbackModeRef.current);
    const nextMode = PLAYBACK_MODES[(idx + 1) % PLAYBACK_MODES.length];
    applyPlaybackMode(nextMode);
  }, [applyPlaybackMode]);

  const handleCloseToHomeClick = useCallback(() => {
    if (isFullscreen) {
      handleToggleFullscreen();
    }
    onGoHome();
  }, [handleToggleFullscreen, isFullscreen, onGoHome]);

  // Auto-hide minimal custom controls after 2.2 seconds while playing (paused while Speed menu is open)
  const scheduleHideControls = useCallback(() => {
    if (hideControlsTimerRef.current) {
      window.clearTimeout(hideControlsTimerRef.current);
      hideControlsTimerRef.current = null;
    }
    if (isPlayingRef.current && !speedMenuOpen) {
      hideControlsTimerRef.current = window.setTimeout(() => {
        setControlsVisible(false);
      }, 2200);
    }
  }, [speedMenuOpen]);

  useEffect(() => {
    if (!isPlaying || speedMenuOpen) {
      setControlsVisible(true);
      if (hideControlsTimerRef.current) {
        window.clearTimeout(hideControlsTimerRef.current);
        hideControlsTimerRef.current = null;
      }
    } else {
      scheduleHideControls();
    }
    return () => {
      if (hideControlsTimerRef.current) {
        window.clearTimeout(hideControlsTimerRef.current);
      }
    };
  }, [isPlaying, scheduleHideControls, speedMenuOpen]);

  const revealControls = () => {
    setControlsVisible(true);
    scheduleHideControls();
  };

  // Smooth Swipe-Down Miniplayer Dismiss Handlers (Touch + Pointer for Android, iOS & Web parity)
  const beginMiniDrag = (clientX: number, clientY: number) => {
    if (!minimized || miniDismissing) return;
    miniGestureRef.current = {
      active: true,
      engaged: false,
      startX: clientX,
      startY: clientY,
      startTime: performance.now(),
      lastY: clientY,
    };
  };

  const moveMiniDrag = (clientX: number, clientY: number) => {
    const g = miniGestureRef.current;
    if (!g.active || !minimized || miniDismissing) return;
    const dx = clientX - g.startX;
    const dy = clientY - g.startY;

    if (!g.engaged) {
      if (dy > 8 && dy > Math.abs(dx) * 1.15) {
        g.engaged = true;
        suppressMiniClickRef.current = true;
        setMiniDragging(true);
      } else if (Math.abs(dx) > 12 || dy < -12) {
        g.active = false;
        return;
      } else {
        return;
      }
    }

    g.lastY = clientY;
    setMiniDragY(Math.max(0, Math.min(180, dy)));
  };

  const endMiniDrag = () => {
    const g = miniGestureRef.current;
    if (!g.active) return;
    g.active = false;

    if (!g.engaged) {
      setMiniDragging(false);
      setMiniDragY(0);
      return;
    }

    const totalDy = Math.max(0, g.lastY - g.startY);
    const elapsed = Math.max(1, performance.now() - g.startTime);
    const velocity = totalDy / elapsed;

    setMiniDragging(false);

    if (totalDy >= MINI_DISMISS_THRESHOLD_PX || velocity >= MINI_DISMISS_VELOCITY_PX_MS) {
      setMiniDismissing(true);
      setMiniDragY(160);
      window.setTimeout(() => {
        suppressMiniClickRef.current = false;
        onClose();
      }, 170);
    } else {
      setMiniDragY(0);
      window.setTimeout(() => {
        suppressMiniClickRef.current = false;
      }, 60);
    }
  };

  const handleMiniExpand = () => {
    if (suppressMiniClickRef.current) return;
    onExpand();
  };

  // Smooth Swipe-Down Collapse on Expanded Watch Player Stage -> Persistent Miniplayer
  const beginStageDrag = (clientX: number, clientY: number) => {
    if (minimized || isFullscreen || isSeekingRef.current) return;
    stageGestureRef.current = {
      active: true,
      engaged: false,
      startX: clientX,
      startY: clientY,
      startTime: performance.now(),
      lastY: clientY,
    };
  };

  const moveStageDrag = (clientX: number, clientY: number) => {
    const g = stageGestureRef.current;
    if (!g.active || minimized || isFullscreen || isSeekingRef.current) return;
    const dx = clientX - g.startX;
    const dy = clientY - g.startY;

    if (!g.engaged) {
      if (dy > 14 && dy > Math.abs(dx) * 1.25) {
        g.engaged = true;
        suppressStageTapRef.current = true;
        setStageDragging(true);
      } else if (Math.abs(dx) > 16 || dy < -14) {
        g.active = false;
        return;
      } else {
        return;
      }
    }

    g.lastY = clientY;
    setStageDragY(Math.max(0, Math.min(200, dy * 0.72)));
  };

  const endStageDrag = () => {
    const g = stageGestureRef.current;
    if (!g.active) return;
    g.active = false;

    if (!g.engaged) {
      setStageDragging(false);
      setStageDragY(0);
      return;
    }

    const totalDy = Math.max(0, g.lastY - g.startY);
    const elapsed = Math.max(1, performance.now() - g.startTime);
    const velocity = totalDy / elapsed;

    setStageDragging(false);
    setStageDragY(0);

    if (totalDy >= STAGE_COLLAPSE_THRESHOLD_PX || velocity >= 0.5) {
      onMinimize();
    }

    window.setTimeout(() => {
      suppressStageTapRef.current = false;
    }, 80);
  };

  // Resolve local IndexedDB offline media blob whenever active video changes or finishes downloading
  useEffect(() => {
    let cancelled = false;
    let createdObjectUrl: string | null = null;

    setOfflineMedia(null);
    setOfflineMediaCheckedId(null);

    void getOfflineVideoBlobUrl(video.id).then((found) => {
      if (cancelled) {
        if (found?.url) URL.revokeObjectURL(found.url);
        return;
      }
      if (found) {
        createdObjectUrl = found.url;
        setOfflineMedia({
          videoId: video.id,
          url: found.url,
          mimeType: found.mimeType,
          mediaKind: found.mediaKind,
        });
      } else {
        setOfflineMedia(null);
      }
      setOfflineMediaCheckedId(video.id);
    });

    return () => {
      cancelled = true;
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
    };
  }, [video.id, downloadState.status]);

  const activeOfflineMedia = offlineMedia?.videoId === video.id ? offlineMedia : null;
  const isLocalVideoMode = Boolean(activeOfflineMedia && activeOfflineMedia.mediaKind === 'video');
  const isLocalAudioMode = Boolean(activeOfflineMedia && activeOfflineMedia.mediaKind === 'audio');
  const isOfflineUnavailable =
    !isOnline && offlineMediaCheckedId === video.id && !activeOfflineMedia;
  isLocalVideoModeRef.current = isLocalVideoMode;

  // Pause & mute YouTube IFrame whenever playing local IndexedDB media or offline
  useEffect(() => {
    if (isLocalVideoMode || isOfflineUnavailable || (!isOnline && isLocalAudioMode)) {
      const player = ytPlayerRef.current;
      if (player && playerReadyRef.current) {
        try {
          player.mute();
          player.pauseVideo();
        } catch {
          // Ignore
        }
      }
    }
    if (isOfflineUnavailable) {
      setIsBuffering(false);
      setIsPlaying(false);
      isPlayingRef.current = false;
    }
  }, [isLocalAudioMode, isLocalVideoMode, isOfflineUnavailable, isOnline]);

  // Real HTML5 <audio> streaming & Lock-Screen Media Session API integration
  const displayTitle = lang === 'km' && video.titleKm ? video.titleKm : video.title;
  const likeDisplayCount = video.likeCount + (currentRating === 'like' ? 1 : 0);
  const isLiveVideo = video.duration?.trim().toUpperCase() === 'LIVE';

  // Local IndexedDB <video> lock-screen Media Session binding (works 100% offline)
  useEffect(() => {
    if (!isLocalVideoMode || !activeOfflineMedia) return;
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;

    const artSrc = video.thumbnailUrl || '/pwa-512x512.png';
    try {
      if (typeof MediaMetadata !== 'undefined') {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: displayTitle,
          artist: video.channelTitle || 'CamTube',
          album: 'CamTube Offline',
          artwork: [{ src: artSrc, sizes: '512x512', type: 'image/jpeg' }],
        });
      }
      navigator.mediaSession.setActionHandler('play', () => playMedia());
      navigator.mediaSession.setActionHandler('pause', () => pauseMedia());
      navigator.mediaSession.setActionHandler('nexttrack', () => handlePlayNext());
      navigator.mediaSession.setActionHandler('previoustrack', () =>
        canPlayPrevious ? handlePlayPrevious() : handleSeekTo(0)
      );
      navigator.mediaSession.setActionHandler('seekbackward', (details) =>
        handleSeekBy(-(details.seekOffset || 10))
      );
      navigator.mediaSession.setActionHandler('seekforward', (details) =>
        handleSeekBy(details.seekOffset || 10)
      );
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number') handleSeekTo(details.seekTime);
      });
    } catch {
      // Ignore Media Session errors on unsupported platforms
    }
  }, [
    activeOfflineMedia,
    canPlayPrevious,
    displayTitle,
    handlePlayNext,
    handlePlayPrevious,
    handleSeekBy,
    handleSeekTo,
    isLocalVideoMode,
    pauseMedia,
    playMedia,
    video.channelTitle,
    video.thumbnailUrl,
  ]);

  // Auto-play local IndexedDB <video> when loaded and restore saved watch progress
  useEffect(() => {
    if (!isLocalVideoMode || !activeOfflineMedia) return;
    const vid = offlineVideoRef.current;
    if (!vid) return;

    const saved = getWatchProgressEntry(video.id);
    const resumeAt =
      saved &&
      saved.progress >= 2 &&
      saved.progress < 95 &&
      saved.currentTime >= 3 &&
      saved.duration - saved.currentTime > 5
        ? Math.floor(saved.currentTime)
        : 0;

    const onLoadedMetadata = () => {
      if (Number.isFinite(vid.duration) && vid.duration > 0) {
        setDuration(vid.duration);
        setBufferedRatio(1);
      }
      if (resumeAt > 0 && vid.duration > resumeAt + 2) {
        try {
          vid.currentTime = resumeAt;
          setCurrentTime(resumeAt);
        } catch {
          // Ignore seek errors
        }
      }
      vid.playbackRate = playbackRateRef.current || 1;
      if (autoPlayRef.current || backgroundPlayRef.current || !userPausedRef.current) {
        userPausedRef.current = false;
        isPlayingRef.current = true;
        setIsPlaying(true);
        setHasStartedPlaying(true);
        setIsBuffering(false);
        void vid.play().catch(() => {
          setIsPlaying(false);
          isPlayingRef.current = false;
        });
      } else {
        setIsBuffering(false);
        setHasStartedPlaying(true);
      }
    };

    const onPlaying = () => {
      isPlayingRef.current = true;
      setIsPlaying(true);
      setHasStartedPlaying(true);
      setHasEnded(false);
      setIsBuffering(false);
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'playing';
      }
    };

    const onPause = () => {
      if (vid.ended) return;
      isPlayingRef.current = false;
      setIsPlaying(false);
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'paused';
      }
    };

    const onTimeUpdate = () => {
      if (isSeekingRef.current) return;
      const ct = vid.currentTime;
      const dur = vid.duration;
      if (Number.isFinite(ct)) {
        lastGoodTimeRef.current = ct;
        setCurrentTime(ct);
      }
      if (Number.isFinite(dur) && dur > 0) {
        setDuration(dur);
        setBufferedRatio(1);
        if (ct >= 1) recordWatchProgress(video.id, ct, dur);
        try {
          if ('mediaSession' in navigator && typeof navigator.mediaSession.setPositionState === 'function') {
            navigator.mediaSession.setPositionState({
              duration: dur,
              playbackRate: vid.playbackRate || 1,
              position: Math.min(dur, Math.max(0, ct)),
            });
          }
        } catch {
          // Ignore position state errors
        }
      }
    };

    const onEnded = () => {
      if (Number.isFinite(vid.duration) && vid.duration > 0) {
        recordWatchProgress(video.id, vid.duration, vid.duration, { completed: true });
      }
      if (
        (autoPlayRef.current || backgroundPlayRef.current) &&
        lastAutoAdvanceVideoIdRef.current !== video.id
      ) {
        lastAutoAdvanceVideoIdRef.current = video.id;
        setHasEnded(true);
        handlePlayNextRef.current();
      } else {
        isPlayingRef.current = false;
        setHasEnded(true);
        setIsPlaying(false);
        setIsBuffering(false);
      }
    };

    vid.addEventListener('loadedmetadata', onLoadedMetadata);
    vid.addEventListener('playing', onPlaying);
    vid.addEventListener('pause', onPause);
    vid.addEventListener('timeupdate', onTimeUpdate);
    vid.addEventListener('ended', onEnded);

    if (vid.readyState >= 1) {
      onLoadedMetadata();
    }

    return () => {
      vid.removeEventListener('loadedmetadata', onLoadedMetadata);
      vid.removeEventListener('playing', onPlaying);
      vid.removeEventListener('pause', onPause);
      vid.removeEventListener('timeupdate', onTimeUpdate);
      vid.removeEventListener('ended', onEnded);
    };
  }, [activeOfflineMedia, isLocalVideoMode, video.id]);

  const handleSaveOfflineToggle = async () => {
    if (downloadState.status === 'downloading') {
      cancelVideoDownload(video.id);
      return;
    }
    if (downloadState.status === 'saved') {
      await deleteDownloadedVideo(video.id);
      onNotify?.(copy.offlineDeletedToast, 'success');
      return;
    }
    const res = await downloadVideoForOffline(video);
    if (res.ok) {
      onNotify?.(copy.offlineSavedToast, 'success');
    } else if (res.error !== 'Cancelled') {
      onNotify?.(copy.offlineDownloadFailedToast, 'error');
    }
  };

  const audioSessionEnabled = !isLocalVideoMode && (isLocalAudioMode || (backgroundPlay && isOnline));
  const audioStreamUrl = useMemo(() => {
    if (isLocalVideoMode) return null;
    if (isLocalAudioMode && activeOfflineMedia) return activeOfflineMedia.url;
    return backgroundPlay && !isLiveVideo && isOnline
      ? resolveApiUrl(`/api/youtube/audio/${encodeURIComponent(video.id)}`)
      : null;
  }, [activeOfflineMedia, backgroundPlay, isLiveVideo, isLocalAudioMode, isLocalVideoMode, isOnline, video.id]);

  const nextQueuedVideo = upNextList[0] ?? null;
  const nextIsLive = nextQueuedVideo?.duration?.trim().toUpperCase() === 'LIVE';
  const nextAudioStreamUrl = useMemo(
    () =>
      backgroundPlay && nextQueuedVideo && !nextIsLive && isOnline
        ? resolveApiUrl(`/api/youtube/audio/${encodeURIComponent(nextQueuedVideo.id)}`)
        : null,
    [backgroundPlay, isOnline, nextIsLive, nextQueuedVideo]
  );

  const mediaArtwork = useMemo<MediaImage[]>(
    () => [
      {
        src: `https://i.ytimg.com/vi/${video.id}/default.jpg`,
        sizes: '96x96',
        type: 'image/jpeg',
      },
      {
        src: `https://i.ytimg.com/vi/${video.id}/mqdefault.jpg`,
        sizes: '320x180',
        type: 'image/jpeg',
      },
      {
        src: video.thumbnailUrl || `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`,
        sizes: '480x360',
        type: 'image/jpeg',
      },
      {
        src: `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`,
        sizes: '512x512',
        type: 'image/jpeg',
      },
    ],
    [video.id, video.thumbnailUrl]
  );

  const { audioRef: bgAudioRef, controls: bgAudioControls } = useBackgroundMediaSession({
    enabled: audioSessionEnabled,
    videoId: audioSessionEnabled && !isLiveVideo ? video.id : null,
    audioUrl: audioStreamUrl,
    nextVideoId: audioSessionEnabled && nextQueuedVideo && !nextIsLive ? nextQueuedVideo.id : null,
    nextAudioUrl: nextAudioStreamUrl,
    isPlaying,
    isBuffering,
    isUserPaused: () => userPausedRef.current,
    title: displayTitle,
    artist: video.channelTitle,
    album: isLocalAudioMode ? 'CamTube Offline' : 'CamTube',
    artwork: mediaArtwork,
    duration,
    currentTime,
    playbackRate,
    canPlayPrevious,
    onAudioActiveChange: handleAudioActiveChange,
    onAudioTimeUpdate: handleAudioTimeUpdate,
    onAudioBufferedChange: handleAudioBufferedChange,
    onAudioBufferingChange: handleAudioBufferingChange,
    onAudioEnded: handleAudioEnded,
    onAudioError: handleAudioError,
    onPlaybackStateSync: handlePlaybackStateSync,
    onPlay: playMedia,
    onPause: pauseMedia,
    onNext: handlePlayNext,
    onPrevious: handlePlayPrevious,
    onSeekBy: handleSeekBy,
    onSeekTo: handleSeekTo,
    onVisibilityChange: handleVisibilitySync,
  });
  audioControlsRef.current = bgAudioControls.current;

  // Register imperative playback handlers & publish live state to the Home Screen Playback Widget
  useEffect(() => {
    registerPlaybackHandlers({
      play: playMedia,
      pause: pauseMedia,
      togglePlayPause: handleTogglePlayPause,
      playNext: handlePlayNext,
      playPrevious: handlePlayPrevious,
      seekBy: handleSeekBy,
      seekTo: handleSeekTo,
    });
    return () => {
      registerPlaybackHandlers(null);
    };
  }, [
    handlePlayNext,
    handlePlayPrevious,
    handleSeekBy,
    handleSeekTo,
    handleTogglePlayPause,
    pauseMedia,
    playMedia,
  ]);

  useEffect(() => {
    publishPlaybackSnapshot({
      video,
      isPlaying,
      isBuffering,
      currentTime,
      duration,
      canPlayPrevious,
      canPlayNext: upNextList.length > 0,
    });
  }, [video, isPlaying, isBuffering, currentTime, duration, canPlayPrevious, upNextList.length]);

  useEffect(() => {
    return () => {
      clearPlaybackSnapshot();
    };
  }, []);

  const handleRateClick = async (target: RatingState) => {
    if (ratingBusy) return;
    setRatingBusy(true);
    try {
      const next: RatingState = currentRating === target ? 'none' : target;
      await onRate(video, next);
    } finally {
      setRatingBusy(false);
    }
  };

  const handleSubClick = async () => {
    if (subBusy) return;
    setSubBusy(true);
    try {
      await onToggleSubscribe(video);
    } finally {
      setSubBusy(false);
    }
  };

  const handleChannelNavigation = () => {
    if (isFullscreen) {
      handleToggleFullscreen();
    }
    onSelectChannel({
      channelId: video.channelId,
      channelTitle: video.channelTitle,
      channelAvatarUrl: video.channelAvatarUrl,
      subscriberCount: video.subscriberCount,
      uploadsPlaylistId: video.uploadsPlaylistId,
    });
  };

  const progressPercent = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPercent = Math.min(100, bufferedRatio * 100);

  // Independent landscape video fallback: when a landscape video is in fullscreen on a
  // portrait-locked mobile browser/WebView that ignores screen.orientation.lock('landscape'),
  // rotate ONLY the video stage 90° into true fullscreen landscape.
  const useRotatedLandscapeStage =
    isFullscreen && !videoDims.isVertical && viewportSize.h > viewportSize.w;
  const effectiveStageWidth = useRotatedLandscapeStage ? viewportSize.h : viewportSize.w;
  const effectiveStageHeight = useRotatedLandscapeStage ? viewportSize.w : viewportSize.h;

  /**
   * Computes exact aspect-ratio containment geometry (`object-fit: contain` behavior for iframes)
   * so both vertical (9:16) and horizontal (16:9 / 4:3 / 21:9) videos render in their full
   * original proportions without cropping or cutting off subjects.
   */
  const clipBoxStyle = useMemo<React.CSSProperties | undefined>(() => {
    const targetRatio = Math.max(0.45, Math.min(2.4, videoDims.aspectRatio || 16 / 9));

    if (!isFullscreen) {
      if (!minimized && inlineZoom === 'original') {
        if (videoDims.isVertical || targetRatio < 16 / 9) {
          return {
            aspectRatio: `${targetRatio}`,
            height: '100%',
            maxWidth: '100%',
            maxHeight: '100%',
          };
        }
        return {
          aspectRatio: `${targetRatio}`,
          width: '100%',
          maxWidth: '100%',
          maxHeight: '100%',
        };
      }
      return undefined;
    }

    if (fullscreenZoom === 'fill') {
      return { width: '100%', height: '100%' };
    }

    const screenRatio = effectiveStageWidth / Math.max(1, effectiveStageHeight);
    if (screenRatio > targetRatio) {
      return {
        width: `${Math.floor(effectiveStageHeight * targetRatio)}px`,
        height: useRotatedLandscapeStage ? `${effectiveStageHeight}px` : '100dvh',
      };
    }
    return {
      width: useRotatedLandscapeStage ? `${effectiveStageWidth}px` : '100vw',
      height: `${Math.floor(effectiveStageWidth / targetRatio)}px`,
    };
  }, [
    effectiveStageHeight,
    effectiveStageWidth,
    fullscreenZoom,
    inlineZoom,
    isFullscreen,
    minimized,
    useRotatedLandscapeStage,
    videoDims.aspectRatio,
    videoDims.isVertical,
  ]);

  /**
   * Keeps the embedded YouTube frame at 1:1 uncropped dimensions in original mode (zero overscan)
   * while still supporting explicit pinch-to-zoom fill mode.
   */
  const videoFrameStyle = useMemo<React.CSSProperties>(() => {
    const targetRatio = Math.max(0.45, Math.min(2.4, videoDims.aspectRatio || 16 / 9));
    const transition = 'transform 200ms cubic-bezier(0.16, 1, 0.3, 1)';

    if (minimized) {
      return {
        width: '100%',
        height: '100%',
        transform: 'none',
      };
    }

    if (!isFullscreen) {
      return {
        width: '100%',
        height: '100%',
        transform: inlineZoom === 'fill' ? 'scale(1.18)' : 'none',
        transition,
      };
    }

    if (fullscreenZoom === 'original') {
      return {
        width: '100%',
        height: '100%',
        transform: 'none',
        transition,
      };
    }

    // Fullscreen Zoom Fill (explicit pinch-to-zoom): cover viewport cleanly at native ratio
    const screenRatio = effectiveStageWidth / Math.max(1, effectiveStageHeight);
    if (screenRatio > targetRatio) {
      return {
        width: useRotatedLandscapeStage ? `${effectiveStageWidth}px` : '100vw',
        height: `${Math.ceil(effectiveStageWidth / targetRatio)}px`,
        transform: 'none',
        transition,
      };
    }
    return {
      width: `${Math.ceil(effectiveStageHeight * targetRatio)}px`,
      height: useRotatedLandscapeStage ? `${effectiveStageHeight}px` : '100dvh',
      transform: 'none',
      transition,
    };
  }, [
    effectiveStageHeight,
    effectiveStageWidth,
    fullscreenZoom,
    inlineZoom,
    isFullscreen,
    minimized,
    useRotatedLandscapeStage,
    videoDims.aspectRatio,
  ]);

  const miniOpacity = miniDismissing
    ? 0
    : miniDragY > 0
      ? Math.max(0.18, 1 - miniDragY / 135)
      : 1;

  // Hide the raw YouTube iframe completely whenever loading, paused, or ended so ZERO native
  // YouTube play buttons, title bars, "More videos" pause drawers, or end-screen cards can appear.
  const hideNativeIframe = !hasStartedPlaying || !isPlaying || hasEnded;

  return (
    <div
      aria-hidden={minimized ? true : undefined}
      className={
        minimized
          ? 'fixed -left-[9999px] top-0 w-[320px] h-[180px] opacity-0 pointer-events-none overflow-hidden -z-50'
          : 'w-full max-w-[1440px] mx-auto pb-8 pt-0 mt-0 overflow-x-hidden'
      }
    >
      {/* Real HTML5 <audio> element bound directly to Media Session API for lock-screen playback (no loop so ended advances tracks) */}
      <audio
        ref={bgAudioRef}
        playsInline
        preload="auto"
        className="sr-only pointer-events-none"
        {...({ 'webkit-playsinline': 'true' } as Record<string, string>)}
      />

      <div
        className={
          minimized
            ? 'w-full h-full overflow-hidden'
            : 'grid grid-cols-1 lg:grid-cols-12 lg:gap-6 lg:px-6 items-start'
        }
      >
        {/* Primary Watch Column (kept mounted off-screen when minimized so playback stays live for the bottom widget) */}
        <div className={minimized ? 'w-full h-full' : 'lg:col-span-8 min-w-0'}>
          {useRotatedLandscapeStage && (
            <div aria-hidden="true" className="fixed inset-0 z-[99] bg-black" />
          )}
          {/* Persistent Top-Pinned Video Player Stage (Zero White Gap Padding, Seamless Black Safe Area) */}
          <div
            ref={playerContainerRef}
            onMouseMove={!minimized ? revealControls : undefined}
            onTouchStart={
              !minimized
                ? (e) => {
                    const target = e.target as HTMLElement | null;
                    if (target?.closest('input[type="range"]')) return;
                    // 2-finger pinch-to-zoom gesture (works in both Original & Fullscreen views)
                    if (e.touches.length === 2) {
                      const t0 = e.touches[0];
                      const t1 = e.touches[1];
                      pinchRef.current = {
                        active: true,
                        startDist: Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY),
                        triggered: false,
                      };
                      stageGestureRef.current.active = false;
                      return;
                    }
                    if (!isFullscreen) {
                      const touch = e.touches[0];
                      if (touch) beginStageDrag(touch.clientX, touch.clientY);
                    }
                  }
                : undefined
            }
            onTouchMove={
              !minimized
                ? (e) => {
                    if (pinchRef.current.active && e.touches.length === 2) {
                      const t0 = e.touches[0];
                      const t1 = e.touches[1];
                      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
                      const delta = dist - pinchRef.current.startDist;
                      if (!pinchRef.current.triggered && Math.abs(delta) > 28) {
                        pinchRef.current.triggered = true;
                        suppressStageTapRef.current = true;
                        applyZoomMode(delta > 0 ? 'fill' : 'original');
                      }
                      return;
                    }
                    if (!isFullscreen) {
                      const touch = e.touches[0];
                      if (touch) moveStageDrag(touch.clientX, touch.clientY);
                    }
                  }
                : undefined
            }
            onTouchEnd={
              !minimized
                ? () => {
                    if (pinchRef.current.active) {
                      pinchRef.current.active = false;
                      window.setTimeout(() => {
                        suppressStageTapRef.current = false;
                      }, 100);
                    }
                    if (!isFullscreen) endStageDrag();
                  }
                : undefined
            }
            onTouchCancel={
              !minimized
                ? () => {
                    pinchRef.current.active = false;
                    if (!isFullscreen) endStageDrag();
                  }
                : undefined
            }
            style={
              useRotatedLandscapeStage
                ? {
                    position: 'fixed',
                    top: '50%',
                    left: '50%',
                    width: `${viewportSize.h}px`,
                    height: `${viewportSize.w}px`,
                    transform: 'translate(-50%, -50%) rotate(90deg)',
                    transformOrigin: 'center center',
                  }
                : !minimized && !isFullscreen && stageDragY > 0
                  ? {
                      transform: `translate3d(0, ${stageDragY}px, 0) scale(${Math.max(
                        0.9,
                        1 - stageDragY / 900
                      )})`,
                      borderRadius: '16px',
                      transition: stageDragging
                        ? 'none'
                        : 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
                    }
                  : undefined
            }
            className={
              useRotatedLandscapeStage
                ? 'fixed z-[100] bg-black flex items-center justify-center overflow-hidden select-none'
                : isFullscreen
                  ? 'fixed inset-0 z-[100] w-screen h-dvh bg-black flex items-center justify-center overflow-hidden select-none'
                  : minimized
                    ? 'relative w-24 sm:w-28 aspect-video rounded-lg overflow-hidden bg-black shrink-0 shadow-sm'
                    : 'sticky top-0 z-30 w-full bg-black pt-safe lg:static lg:rounded-b-2xl overflow-hidden shadow-md select-none'
            }
          >
            <div
              className={
                isFullscreen
                  ? 'relative w-full h-full flex items-center justify-center overflow-hidden bg-black'
                  : minimized
                    ? 'relative w-full aspect-video flex items-center justify-center bg-black overflow-hidden'
                    : videoDims.isVertical
                      ? 'relative w-full h-[64dvh] sm:h-[68dvh] max-h-[620px] flex items-center justify-center bg-black overflow-hidden'
                      : 'relative w-full aspect-video flex items-center justify-center bg-black overflow-hidden'
              }
            >
              {/* Persistent Privacy-Enhanced IFrame Host (Hidden when local IndexedDB video/audio or offline fallback is active) */}
              <div
                style={clipBoxStyle}
                className={
                  isFullscreen || (!minimized && inlineZoom === 'original')
                    ? 'relative flex items-center justify-center overflow-hidden bg-black'
                    : 'absolute inset-0 flex items-center justify-center overflow-hidden bg-black'
                }
              >
                <div
                  ref={ytHostRef}
                  style={videoFrameStyle}
                  className={`pointer-events-none shrink-0 transition-opacity duration-200 [&>iframe]:w-full [&>iframe]:h-full [&>iframe]:object-contain [&>iframe]:border-0 [&>iframe]:pointer-events-none ${
                    hideNativeIframe || isLocalVideoMode || isOfflineUnavailable || (!isOnline && isLocalAudioMode)
                      ? 'opacity-0 invisible'
                      : 'opacity-100 visible'
                  }`}
                />

                {/* Local IndexedDB Offline HTML5 <video> Player (Zero Internet Required) */}
                {isLocalVideoMode && activeOfflineMedia && (
                  <video
                    ref={offlineVideoRef}
                    src={activeOfflineMedia.url}
                    playsInline
                    preload="auto"
                    poster={video.thumbnailUrl}
                    style={videoFrameStyle}
                    className="absolute inset-0 w-full h-full object-contain bg-black z-[4]"
                  />
                )}
              </div>

              {/* Opaque Clean Poster Shield (Also displays crisp artwork during offline audio-only playback) */}
              {(hideNativeIframe || (!isOnline && isLocalAudioMode)) && !isLocalVideoMode && !isOfflineUnavailable && (
                <div className="absolute inset-0 z-[5] bg-black pointer-events-none flex items-center justify-center">
                  <img
                    src={video.thumbnailUrl}
                    alt={displayTitle}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain opacity-90"
                  />
                  <div className="absolute inset-0 bg-black/35" />
                  {isLocalAudioMode && !minimized && (
                    <div className="absolute bottom-14 left-1/2 -translate-x-1/2 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/75 border border-white/15 text-[11px] font-semibold text-emerald-400 backdrop-blur-sm">
                      <HardDrive className="w-3.5 h-3.5 shrink-0" />
                      <span>{copy.offlineAudioOnlyLabel}</span>
                    </div>
                  )}
                </div>
              )}

              {/* Subtle Local Offline Playback Pill when playing from IndexedDB */}
              {(isLocalVideoMode || isLocalAudioMode) && !minimized && !isFullscreen && (
                <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-[15] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/70 border border-white/15 text-[11px] font-medium text-emerald-400 backdrop-blur-xs">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{copy.offlinePlayingLocal}</span>
                </div>
              )}

              {/* Friendly Offline Overlay when video is NOT downloaded and device is offline */}
              {isOfflineUnavailable && !minimized && (
                <div className="absolute inset-0 z-[25] bg-black/90 flex flex-col items-center justify-center text-center px-6 py-4 gap-3">
                  <div className="w-12 h-12 rounded-full bg-amber-500/20 text-amber-400 flex items-center justify-center">
                    <WifiOff className="w-6 h-6" />
                  </div>
                  <div className="space-y-1 max-w-sm">
                    <p className="text-sm sm:text-base font-bold text-white">
                      {copy.offlineNotSavedTitle}
                    </p>
                    <p className="text-xs text-white/75 leading-relaxed">
                      {copy.offlineNotSavedHint}
                    </p>
                  </div>
                  {onOpenOfflineDownloads && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenOfflineDownloads();
                      }}
                      className="inline-flex items-center gap-2 min-h-[38px] px-4 rounded-full bg-[#FF0000] hover:bg-[#CC0000] text-white text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <HardDrive className="w-4 h-4" />
                      <span>{copy.offlineOpenSavedBtn}</span>
                    </button>
                  )}
                </div>
              )}

              {/* Transient Zoom Feedback HUD (Pinch-to-zoom) */}
              {!minimized && zoomHudText && (
                <div
                  role="status"
                  className="pointer-events-none absolute top-14 left-1/2 -translate-x-1/2 z-30 px-3.5 py-1.5 rounded-lg bg-black/80 backdrop-blur-md border border-white/15 text-xs font-semibold text-white whitespace-nowrap shadow-lg"
                >
                  {zoomHudText}
                </div>
              )}

              {/* Original YouTube-Style Overlay Buttons with Red Progress Bar Pinned Flush to the Very Bottom Edge */}
              {!minimized && (
                <div
                  onClick={() => {
                    if (suppressStageTapRef.current) return;
                    if (speedMenuOpen) {
                      setSpeedMenuOpen(false);
                      return;
                    }
                    if (controlsVisible && isPlaying) {
                      setControlsVisible(false);
                    } else {
                      revealControls();
                    }
                  }}
                  className="absolute inset-0 z-10 flex flex-col justify-between"
                >
                  {/* Subtle contrast scrim when controls are visible or buffering */}
                  <div
                    className={`absolute inset-0 bg-gradient-to-b from-black/60 via-black/15 to-black/75 transition-opacity duration-200 pointer-events-none ${
                      controlsVisible || !isPlaying || isBuffering || speedMenuOpen
                        ? 'opacity-100'
                        : 'opacity-0'
                    }`}
                  />

                  {/* Minimal Top Navigation: Minimize (Left) & Close (Right) */}
                  <div
                    onClick={(e) => e.stopPropagation()}
                    onTouchStart={(e) => e.stopPropagation()}
                    onPointerDown={(e) => e.stopPropagation()}
                    className={`relative z-20 flex items-center justify-between gap-2 px-3 sm:px-4 pt-2.5 sm:pt-3 transition-opacity duration-200 ${
                      isFullscreen ? 'pt-safe' : ''
                    } ${controlsVisible || !isPlaying || speedMenuOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (isFullscreen) {
                          handleToggleFullscreen();
                        } else {
                          onMinimize();
                        }
                      }}
                      aria-label={isFullscreen ? copy.exitFullscreen : copy.minimizePlayer}
                      className="w-10 h-10 rounded-full bg-black/50 hover:bg-black/75 text-white flex items-center justify-center transition-colors shrink-0 cursor-pointer"
                    >
                      <ChevronDown className="w-5 h-5" />
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        handleCloseToHomeClick();
                      }}
                      aria-label={copy.closeToHome}
                      title={copy.closeToHome}
                      className="w-10 h-10 rounded-full bg-black/50 hover:bg-black/75 text-white flex items-center justify-center transition-colors shrink-0 cursor-pointer"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  {/* Original Center Controls: Previous + Play/Pause + Next */}
                  <div
                    onClick={(e) => e.stopPropagation()}
                    onTouchStart={(e) => e.stopPropagation()}
                    onPointerDown={(e) => e.stopPropagation()}
                    className={`relative z-20 flex items-center justify-center gap-6 sm:gap-9 transition-opacity duration-200 ${
                      controlsVisible || !isPlaying || isBuffering || speedMenuOpen
                        ? 'opacity-100'
                        : 'opacity-0 pointer-events-none'
                    }`}
                  >
                    {/* Previous Video (ថយក្រោយ) */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (canPlayPrevious) {
                          handlePlayPrevious();
                        } else {
                          handleSeekTo(0);
                        }
                        revealControls();
                      }}
                      aria-label={copy.playPrevious}
                      title={copy.playPrevious}
                      className="w-11 h-11 rounded-full bg-black/55 hover:bg-black/80 text-white flex items-center justify-center backdrop-blur-xs transition-colors cursor-pointer"
                    >
                      <SkipBack className="w-5 h-5 fill-current" />
                    </button>

                    {/* Center Play/Pause Button */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        handleTogglePlayPause();
                      }}
                      aria-label={isPlaying ? 'Pause' : 'Play'}
                      className="w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-black/65 hover:bg-black/85 text-white flex items-center justify-center backdrop-blur-sm border border-white/15 shadow-lg transition-colors cursor-pointer"
                    >
                      {isBuffering ? (
                        <Loader2 className="w-6 h-6 sm:w-7 sm:h-7 animate-spin" />
                      ) : isPlaying ? (
                        <Pause className="w-6 h-6 sm:w-7 sm:h-7 fill-current" />
                      ) : (
                        <Play className="w-6 h-6 sm:w-7 sm:h-7 fill-current ml-0.5" />
                      )}
                    </button>

                    {/* Next Video (បន្ត) */}
                    <button
                      type="button"
                      disabled={
                        upNextList.length === 0 &&
                        !(playbackMode === 'repeat_all' && orderedQueuePool.length > 1) &&
                        !hasMoreRelated
                      }
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        handlePlayNext();
                      }}
                      aria-label={copy.playNext}
                      title={copy.playNext}
                      className="w-11 h-11 rounded-full bg-black/55 hover:bg-black/80 text-white flex items-center justify-center backdrop-blur-xs transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <SkipForward className="w-5 h-5 fill-current" />
                    </button>
                  </div>

                  {/* Bottom Area: Timestamps + CC/Speed/Mode/Fullscreen Row ABOVE Flush Bottom Red Progress Bar */}
                  <div
                    onClick={(e) => e.stopPropagation()}
                    onTouchStart={(e) => e.stopPropagation()}
                    onPointerDown={(e) => e.stopPropagation()}
                    className={`relative z-20 flex flex-col justify-end ${isFullscreen ? 'pb-safe' : ''}`}
                  >
                    {/* Timestamps + CC + Speed + Playback Mode + Fullscreen Row */}
                    <div
                      className={`px-3 sm:px-4 pb-1 flex items-center justify-between gap-2 text-white transition-opacity duration-200 ${
                        controlsVisible || !isPlaying || speedMenuOpen
                          ? 'opacity-100'
                          : 'opacity-0 pointer-events-none'
                      }`}
                    >
                      <span className="text-[11px] sm:text-xs font-mono-tabular text-white/95 select-none pl-0.5 whitespace-nowrap">
                        {formatMediaTime(currentTime)} / {formatMediaTime(duration)}
                      </span>

                      <div className="flex items-center gap-0.5 sm:gap-1">
                        {/* Captions / Subtitles (CC) Toggle */}
                        <button
                          type="button"
                          onClick={handleToggleCaptions}
                          aria-pressed={captionsEnabled}
                          aria-label={copy.captions}
                          title={copy.captions}
                          className={`relative h-9 min-w-[36px] px-2 rounded-full hover:bg-white/15 flex items-center justify-center transition-colors cursor-pointer ${
                            captionsEnabled ? 'text-white' : 'text-white/80'
                          }`}
                        >
                          <Subtitles className="w-4 h-4" />
                          {captionsEnabled && (
                            <span className="absolute bottom-1.5 inset-x-2.5 h-0.5 rounded-full bg-[#FF0000]" />
                          )}
                        </button>

                        {/* Playback Speed (ល្បឿន) Selector */}
                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => setSpeedMenuOpen((open) => !open)}
                            aria-expanded={speedMenuOpen}
                            aria-label={copy.playbackSpeed}
                            title={copy.playbackSpeed}
                            className={`h-9 min-w-[38px] px-2 rounded-full hover:bg-white/15 flex items-center justify-center text-[11px] sm:text-xs font-semibold font-mono-tabular transition-colors cursor-pointer ${
                              playbackRate !== 1 || speedMenuOpen ? 'text-white bg-white/15' : 'text-white/90'
                            }`}
                          >
                            {playbackRate}x
                          </button>

                          {speedMenuOpen && (
                            <div
                              role="menu"
                              aria-label={copy.playbackSpeed}
                              className="absolute right-0 bottom-11 z-40 w-36 rounded-xl bg-[#161616]/95 backdrop-blur-md border border-white/15 shadow-2xl py-1.5 overflow-hidden"
                            >
                              <p className="px-3 py-1 text-[11px] font-semibold text-white/60 border-b border-white/10">
                                {copy.playbackSpeed}
                              </p>
                              <div className="max-h-52 overflow-y-auto py-0.5">
                                {PLAYBACK_RATES.map((rate) => {
                                  const selected = playbackRate === rate;
                                  return (
                                    <button
                                      key={rate}
                                      type="button"
                                      role="menuitemradio"
                                      aria-checked={selected}
                                      onClick={() => handleSelectPlaybackRate(rate)}
                                      className={`w-full px-3 py-1.5 text-left text-xs font-medium flex items-center justify-between transition-colors cursor-pointer ${
                                        selected
                                          ? 'bg-white/15 text-white font-semibold'
                                          : 'text-white/85 hover:bg-white/10'
                                      }`}
                                    >
                                      <span className="font-mono-tabular">
                                        {rate === 1 ? (lang === 'km' ? 'ធម្មតា (1x)' : 'Normal (1x)') : `${rate}x`}
                                      </span>
                                      {selected && <Check className="w-3.5 h-3.5 text-[#FF0000]" />}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Standard Playback Mode Toggle: Sequential -> Repeat All -> Shuffle */}
                        <button
                          type="button"
                          onClick={handleCyclePlaybackMode}
                          aria-label={`${copy.playbackMode}: ${
                            playbackMode === 'repeat_all'
                              ? copy.playbackRepeatAll
                              : playbackMode === 'shuffle'
                                ? copy.playbackShuffle
                                : copy.playbackSequential
                          }`}
                          title={
                            playbackMode === 'repeat_all'
                              ? copy.playbackRepeatAll
                              : playbackMode === 'shuffle'
                                ? copy.playbackShuffle
                                : copy.playbackSequential
                          }
                          className={`relative w-9 h-9 rounded-full hover:bg-white/15 flex items-center justify-center transition-colors cursor-pointer ${
                            playbackMode !== 'sequential' ? 'text-white bg-white/15' : 'text-white/85'
                          }`}
                        >
                          {playbackMode === 'repeat_all' ? (
                            <Repeat className="w-4 h-4" />
                          ) : playbackMode === 'shuffle' ? (
                            <Shuffle className="w-4 h-4" />
                          ) : (
                            <ListOrdered className="w-4 h-4" />
                          )}
                          {playbackMode !== 'sequential' && (
                            <span className="absolute bottom-1.5 inset-x-2.5 h-0.5 rounded-full bg-[#FF0000]" />
                          )}
                        </button>

                        {/* Fullscreen Toggle */}
                        <button
                          type="button"
                          onClick={handleToggleFullscreen}
                          aria-label={isFullscreen ? copy.exitFullscreen : copy.enterFullscreen}
                          title={isFullscreen ? copy.exitFullscreen : copy.enterFullscreen}
                          className="w-9 h-9 rounded-full hover:bg-white/15 flex items-center justify-center transition-colors cursor-pointer"
                        >
                          {isFullscreen ? (
                            <Minimize className="w-4 h-4" />
                          ) : (
                            <Maximize className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Red Playback Progress / Scrubbing Bar Pinned Flush to the Very Bottom Edge of the Video Frame */}
                    <div className="relative w-full h-3.5 flex items-end group">
                      <div
                        className={`w-full transition-all bg-white/30 overflow-hidden relative ${
                          controlsVisible || !isPlaying || speedMenuOpen
                            ? 'h-1 group-hover:h-1.5'
                            : 'h-[2.5px]'
                        }`}
                      >
                        <div
                          className="absolute inset-y-0 left-0 bg-white/45"
                          style={{ width: `${bufferedPercent}%` }}
                        />
                        <div
                          className="absolute inset-y-0 left-0 bg-[#FF0000]"
                          style={{ width: `${progressPercent}%` }}
                        />
                      </div>
                      <div
                        className={`pointer-events-none absolute bottom-0 -translate-x-1/2 w-3 h-3 rounded-full bg-[#FF0000] shadow ring-2 ring-white/90 transition-opacity duration-150 ${
                          controlsVisible || !isPlaying || speedMenuOpen ? 'opacity-100' : 'opacity-0'
                        }`}
                        style={{ left: `${progressPercent}%` }}
                      />
                      <input
                        type="range"
                        min={0}
                        max={duration > 0 ? duration : 100}
                        step={0.5}
                        value={Math.min(currentTime, duration > 0 ? duration : 100)}
                        aria-label="Seek timeline"
                        onMouseDown={() => {
                          isSeekingRef.current = true;
                          revealControls();
                        }}
                        onTouchStart={() => {
                          isSeekingRef.current = true;
                          revealControls();
                        }}
                        onChange={(e) => {
                          setCurrentTime(Number(e.target.value));
                        }}
                        onMouseUp={(e) => {
                          isSeekingRef.current = false;
                          handleSeekTo(Number((e.target as HTMLInputElement).value));
                          scheduleHideControls();
                        }}
                        onTouchEnd={(e) => {
                          isSeekingRef.current = false;
                          handleSeekTo(Number((e.target as HTMLInputElement).value));
                          scheduleHideControls();
                        }}
                        onKeyUp={(e) => {
                          handleSeekTo(Number((e.target as HTMLInputElement).value));
                        }}
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Old dark floating miniplayer controls removed — unified bottom widget controls playback */}

          {/* Crisp Opaque Watch Details Directly Below Sticky Player (Zero Overlap or Title Cut-Off) */}
          {!minimized && !isFullscreen && (
            <div className="relative z-10 bg-white dark:bg-[#0F0F0F] px-3.5 sm:px-5 lg:px-0 pt-3.5 pb-1 space-y-3">
              {/* Video Title & Metadata */}
              <div>
                <h1 className="text-base sm:text-xl font-bold text-[#0F0F0F] dark:text-[#F1F1F1] leading-snug">
                  {displayTitle}
                </h1>
                <p className="mt-1 text-xs text-[#606060] dark:text-[#AAAAAA] flex items-center gap-1.5 flex-wrap">
                  {video.viewCount > 0 && (
                    <span className="tabular-nums">
                      {formatCompactNumber(video.viewCount)} {copy.views}
                    </span>
                  )}
                  {video.viewCount > 0 && <span aria-hidden="true">·</span>}
                  <span>{formatTimeAgo(video.publishedAt, lang)}</span>
                </p>
              </div>

              {/* Clickable Channel Bar + Real Subscriber Count + Local Subscribe Button */}
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={handleChannelNavigation}
                  aria-label={`${copy.viewChannel}: ${video.channelTitle}`}
                  className="flex items-center gap-2.5 min-w-0 text-left group cursor-pointer rounded-xl pr-2 py-0.5 hover:bg-[#F2F2F2]/70 dark:hover:bg-[#272727]/70 transition-colors"
                >
                  <div className="w-9 h-9 rounded-full overflow-hidden bg-[#E5E5E5] dark:bg-[#272727] shrink-0 flex items-center justify-center text-sm font-bold group-hover:ring-2 group-hover:ring-[#FF0000]/70 transition-all">
                    {video.channelAvatarUrl && !avatarFailed ? (
                      <img
                        src={video.channelAvatarUrl}
                        alt={video.channelTitle}
                        referrerPolicy="no-referrer"
                        onError={() => setAvatarFailed(true)}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      video.channelTitle.slice(0, 1).toUpperCase()
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#0F0F0F] dark:text-[#F1F1F1] truncate group-hover:text-[#FF0000] transition-colors">
                      {video.channelTitle}
                    </p>
                    <p className="text-[11px] text-[#606060] dark:text-[#AAAAAA] truncate tabular-nums">
                      {video.subscriberCount && video.subscriberCount.toLowerCase() !== 'youtube'
                        ? `${video.subscriberCount} ${copy.subscribersSuffix}`
                        : copy.viewChannel}
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={subBusy}
                  onClick={() => void handleSubClick()}
                  className={`inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-full text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isSubscribed
                      ? 'bg-[#F2F2F2] dark:bg-[#272727] text-[#0F0F0F] dark:text-[#F1F1F1] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F]'
                      : 'bg-[#FF0000] text-white hover:bg-[#CC0000]'
                  }`}
                >
                  {isSubscribed && <Bell className="w-3.5 h-3.5 shrink-0" />}
                  <span>{isSubscribed ? copy.subscribed : copy.subscribe}</span>
                </button>
              </div>

              {/* Compact Action Controls: Like/Dislike, Save, Watch Later, Background Play, Auto-Play */}
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                <div className="inline-flex items-center rounded-full bg-[#F2F2F2] dark:bg-[#272727] overflow-hidden shrink-0">
                  <button
                    type="button"
                    disabled={ratingBusy}
                    onClick={() => void handleRateClick('like')}
                    className={`inline-flex items-center gap-1.5 min-h-[38px] pl-3.5 pr-3 text-xs font-medium transition-colors cursor-pointer ${
                      currentRating === 'like'
                        ? 'text-[#FF0000] dark:text-[#FF4E45]'
                        : 'text-[#0F0F0F] dark:text-[#F1F1F1] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F]'
                    }`}
                  >
                    <ThumbsUp
                      className={`w-4 h-4 shrink-0 ${currentRating === 'like' ? 'fill-current' : ''}`}
                    />
                    <span className="tabular-nums">
                      {likeDisplayCount > 0 ? formatCompactNumber(likeDisplayCount) : copy.like}
                    </span>
                  </button>
                  <span className="w-px h-5 bg-[#D9D9D9] dark:bg-[#3F3F3F]" aria-hidden="true" />
                  <button
                    type="button"
                    disabled={ratingBusy}
                    onClick={() => void handleRateClick('dislike')}
                    aria-label={copy.dislike}
                    className={`inline-flex items-center justify-center min-h-[38px] px-3 text-xs font-medium transition-colors cursor-pointer ${
                      currentRating === 'dislike'
                        ? 'text-[#FF0000] dark:text-[#FF4E45]'
                        : 'text-[#0F0F0F] dark:text-[#F1F1F1] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F]'
                    }`}
                  >
                    <ThumbsDown
                      className={`w-4 h-4 shrink-0 ${
                        currentRating === 'dislike' ? 'fill-current' : ''
                      }`}
                    />
                  </button>
                </div>

                {!isLiveVideo && (
                  <button
                    type="button"
                    onClick={() => void handleSaveOfflineToggle()}
                    disabled={!isOnline && downloadState.status === 'idle'}
                    className={`inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                      downloadState.status === 'saved'
                        ? 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-400 border border-emerald-600/30'
                        : downloadState.status === 'downloading'
                          ? 'bg-[#FF0000]/15 text-[#FF0000] dark:text-[#FF4E45] border border-[#FF0000]/30'
                          : 'bg-[#F2F2F2] dark:bg-[#272727] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F] text-[#0F0F0F] dark:text-[#F1F1F1]'
                    }`}
                  >
                    {downloadState.status === 'downloading' ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        <span className="tabular-nums">
                          {copy.downloadingOffline} {downloadState.progress}%
                        </span>
                      </>
                    ) : downloadState.status === 'saved' ? (
                      <>
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>{copy.savedOffline}</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-4 h-4 shrink-0" />
                        <span>{copy.saveOffline}</span>
                      </>
                    )}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onOpenPlaylistModal(video)}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-full bg-[#F2F2F2] dark:bg-[#272727] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F] text-xs font-medium text-[#0F0F0F] dark:text-[#F1F1F1] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ListPlus className="w-4 h-4 shrink-0" />
                  <span>{copy.saveToPlaylist}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onToggleWatchLater(video)}
                  className={`inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isInWatchLater
                      ? 'bg-[#0F0F0F] dark:bg-[#F1F1F1] text-white dark:text-[#0F0F0F]'
                      : 'bg-[#F2F2F2] dark:bg-[#272727] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F] text-[#0F0F0F] dark:text-[#F1F1F1]'
                  }`}
                >
                  {isInWatchLater ? (
                    <Check className="w-4 h-4 shrink-0" />
                  ) : (
                    <Clock className="w-4 h-4 shrink-0" />
                  )}
                  <span>{isInWatchLater ? copy.savedWatchLater : copy.watchLater}</span>
                </button>

                <button
                  type="button"
                  role="switch"
                  aria-checked={backgroundPlay}
                  onClick={onToggleBackgroundPlay}
                  className={`inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    backgroundPlay
                      ? 'bg-[#FF0000]/15 text-[#FF0000] dark:text-[#FF4E45] border border-[#FF0000]/30'
                      : 'bg-[#F2F2F2] dark:bg-[#272727] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F] text-[#0F0F0F] dark:text-[#F1F1F1]'
                  }`}
                >
                  <Headphones className="w-4 h-4 shrink-0" />
                  <span>{copy.backgroundPlay}</span>
                </button>

                <button
                  type="button"
                  role="switch"
                  aria-checked={autoPlay}
                  onClick={onToggleAutoPlay}
                  className="inline-flex items-center gap-2 min-h-[38px] px-3.5 rounded-full bg-[#F2F2F2] dark:bg-[#272727] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F] text-xs font-medium text-[#0F0F0F] dark:text-[#F1F1F1] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>{copy.autoPlay}</span>
                  <span
                    aria-hidden="true"
                    className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                      autoPlay ? 'bg-[#FF0000]' : 'bg-[#AAAAAA] dark:bg-[#555555]'
                    }`}
                  >
                    <span
                      className={`inline-block h-3 w-3 rounded-full bg-white transition-transform ${
                        autoPlay ? 'translate-x-3.5' : 'translate-x-0.5'
                      }`}
                    />
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Up Next / Related Videos — Immediately visible below player on mobile and right sidebar on desktop */}
        {!minimized && !isFullscreen && (
          <aside className="lg:col-span-4 px-3.5 sm:px-5 lg:px-0 mt-4 lg:mt-4 space-y-3 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm sm:text-base font-bold text-[#0F0F0F] dark:text-[#F1F1F1]">
                {copy.upNext}
              </h2>
              {/* Standard Playback Mode Selector: Sequential, Repeat All, Shuffle */}
              <div
                role="group"
                aria-label={copy.playbackMode}
                className="inline-flex items-center rounded-full bg-[#F2F2F2] dark:bg-[#272727] p-0.5"
              >
                {(
                  [
                    { id: 'sequential', label: copy.playbackSequential, Icon: ListOrdered },
                    { id: 'repeat_all', label: copy.playbackRepeatAll, Icon: Repeat },
                    { id: 'shuffle', label: copy.playbackShuffle, Icon: Shuffle },
                  ] as const
                ).map(({ id, label, Icon }) => {
                  const active = playbackMode === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => applyPlaybackMode(id)}
                      aria-pressed={active}
                      aria-label={label}
                      title={label}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#FF0000] text-white shadow-xs'
                          : 'text-[#606060] dark:text-[#AAAAAA] hover:text-[#0F0F0F] dark:hover:text-white'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="hidden sm:inline">{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="space-y-3">
              {upNextList.map((item) => {
                const title = lang === 'km' && item.titleKm ? item.titleKm : item.title;
                const cleanSub =
                  item.subscriberCount && item.subscriberCount.toLowerCase() !== 'youtube'
                    ? item.subscriberCount
                    : '';
                return (
                  <div
                    key={item.id}
                    className="cv-card group w-full flex items-start gap-3 text-left rounded-xl hover:bg-[#F2F2F2] dark:hover:bg-[#212121] p-1 -m-1 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectVideo(item)}
                      className="w-40 sm:w-44 aspect-video rounded-lg overflow-hidden shrink-0 cursor-pointer"
                    >
                      <VideoThumbnail
                        src={item.thumbnailUrl}
                        alt={title}
                        videoId={item.id}
                        duration={item.duration}
                        className="w-full h-full"
                      />
                    </button>
                    <div className="flex-1 min-w-0 py-0.5 space-y-1">
                      <button
                        type="button"
                        onClick={() => onSelectVideo(item)}
                        className="text-left w-full cursor-pointer"
                      >
                        <p className="text-xs sm:text-sm font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] line-clamp-2 leading-snug group-hover:text-[#FF0000] transition-colors">
                          {title}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          onSelectChannel({
                            channelId: item.channelId,
                            channelTitle: item.channelTitle,
                            channelAvatarUrl: item.channelAvatarUrl,
                            subscriberCount: cleanSub,
                            uploadsPlaylistId: item.uploadsPlaylistId,
                          });
                        }}
                        className="text-xs text-[#606060] dark:text-[#AAAAAA] hover:text-[#0F0F0F] dark:hover:text-white truncate block cursor-pointer"
                      >
                        {item.channelTitle}
                        {cleanSub ? ` · ${cleanSub}` : ''}
                      </button>
                      <p className="text-[11px] text-[#606060] dark:text-[#AAAAAA] truncate">
                        {item.viewCount > 0 ? (
                          <>
                            <span className="tabular-nums">
                              {formatCompactNumber(item.viewCount)} {copy.views}
                            </span>
                            <span aria-hidden="true"> · </span>
                          </>
                        ) : null}
                        {formatTimeAgo(item.publishedAt, lang)}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Infinite Scroll Sentinel for Up Next / Related Videos */}
            <div ref={relatedSentinelRef} className="py-4 flex items-center justify-center">
              {loadingMoreRelated ? (
                <div className="inline-flex items-center gap-2 text-xs font-medium text-[#606060] dark:text-[#AAAAAA]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#FF0000]" />
                  <span>{copy.loadingMoreRelated}</span>
                </div>
              ) : hasMoreRelated ? (
                <button
                  type="button"
                  onClick={() => void handleLoadMoreRelated()}
                  className="min-h-[36px] px-4 rounded-full bg-[#F2F2F2] dark:bg-[#272727] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F] text-xs font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] transition-colors cursor-pointer"
                >
                  {copy.loadMoreRelated}
                </button>
              ) : null}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
