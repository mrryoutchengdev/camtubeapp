import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Loader2,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react';
import type { Language, YouTubeVideo } from '../types.ts';
import { t } from '../lib/i18n.ts';
import {
  triggerWidgetPlayNext,
  triggerWidgetPlayPrevious,
  triggerWidgetSeekBy,
  triggerWidgetSeekTo,
  triggerWidgetTogglePlayPause,
  usePlaybackSnapshot,
} from '../lib/playbackController.ts';
import { VideoThumbnail } from './VideoThumbnail.tsx';

const FLOATING_HEAD_POS_KEY = 'camtube_floating_play_head_pos_v1';
const BUBBLE_SIZE = 56;
const EDGE_MARGIN = 10;

interface BubblePosition {
  x: number;
  y: number;
}

interface HomePlaybackWidgetProps {
  lang: Language;
  fallbackVideo: YouTubeVideo | null;
  queueVideos: YouTubeVideo[];
  collapsedToBubble: boolean;
  expandedControls: boolean;
  onExpandedControlsChange: (expanded: boolean) => void;
  onStartVideo: (video: YouTubeVideo) => void;
  onOpenFullScreen: (video: YouTubeVideo) => void;
  onCollapseToBubble: () => void;
  onRestoreFromBubble: () => void;
}

function formatSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

function clampPosition(pos: BubblePosition): BubblePosition {
  if (typeof window === 'undefined') return { x: 16, y: 180 };
  const maxX = Math.max(EDGE_MARGIN, window.innerWidth - BUBBLE_SIZE - EDGE_MARGIN);
  const maxY = Math.max(EDGE_MARGIN + 56, window.innerHeight - BUBBLE_SIZE - 84);
  return {
    x: Math.min(maxX, Math.max(EDGE_MARGIN, Math.round(pos.x))),
    y: Math.min(maxY, Math.max(EDGE_MARGIN + 56, Math.round(pos.y))),
  };
}

function loadInitialBubblePosition(): BubblePosition {
  if (typeof window === 'undefined') return { x: 16, y: 180 };
  try {
    const raw = window.localStorage.getItem(FLOATING_HEAD_POS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<BubblePosition>;
      if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
        return clampPosition({ x: parsed.x, y: parsed.y });
      }
    }
  } catch {
    // Ignore storage errors
  }
  return clampPosition({
    x: window.innerWidth - BUBBLE_SIZE - 14,
    y: window.innerHeight - BUBBLE_SIZE - 132,
  });
}

export const HomePlaybackWidget: React.FC<HomePlaybackWidgetProps> = ({
  lang,
  fallbackVideo,
  queueVideos,
  collapsedToBubble,
  expandedControls,
  onExpandedControlsChange,
  onStartVideo,
  onOpenFullScreen,
  onCollapseToBubble,
  onRestoreFromBubble,
}) => {
  const copy = t(lang);
  const playback = usePlaybackSnapshot();

  // Draggable Messenger-style floating play head coordinates
  const [bubblePos, setBubblePos] = useState<BubblePosition>(() => loadInitialBubblePosition());
  const [draggingBubble, setDraggingBubble] = useState(false);
  const dragStateRef = useRef<{
    pointerId: number | null;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    moved: boolean;
  }>({
    pointerId: null,
    startClientX: 0,
    startClientY: 0,
    originX: 0,
    originY: 0,
    moved: false,
  });

  // Re-clamp bubble inside viewport on orientation change / resize
  useEffect(() => {
    const handleResize = () => {
      setBubblePos((prev) => clampPosition(prev));
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const activeOrFallback = playback.video ?? fallbackVideo;

  const nextFallbackVideo = useMemo(() => {
    if (queueVideos.length === 0) return null;
    if (!activeOrFallback) return queueVideos[0];
    const idx = queueVideos.findIndex((v) => v.id === activeOrFallback.id);
    if (idx >= 0 && idx + 1 < queueVideos.length) {
      return queueVideos[idx + 1];
    }
    return queueVideos.find((v) => v.id !== activeOrFallback.id) ?? queueVideos[0];
  }, [activeOrFallback, queueVideos]);

  const prevFallbackVideo = useMemo(() => {
    if (queueVideos.length === 0 || !activeOrFallback) return null;
    const idx = queueVideos.findIndex((v) => v.id === activeOrFallback.id);
    if (idx > 0) return queueVideos[idx - 1];
    return null;
  }, [activeOrFallback, queueVideos]);

  if (!activeOrFallback) {
    return null;
  }

  const isAttachedToLivePlayer = Boolean(playback.video && playback.hasController);
  const displayTitle =
    lang === 'km' && activeOrFallback.titleKm ? activeOrFallback.titleKm : activeOrFallback.title;
  const progressRatio =
    isAttachedToLivePlayer && playback.duration > 0
      ? Math.min(1, Math.max(0, playback.currentTime / playback.duration))
      : 0;
  const progressPct = progressRatio * 100;

  const handlePlayPause = () => {
    if (isAttachedToLivePlayer) {
      triggerWidgetTogglePlayPause();
    } else {
      onStartVideo(activeOrFallback);
    }
  };

  const handleSkipNext = () => {
    if (isAttachedToLivePlayer && playback.canPlayNext) {
      triggerWidgetPlayNext();
      return;
    }
    if (nextFallbackVideo) {
      onStartVideo(nextFallbackVideo);
    }
  };

  const handleSkipPrevious = () => {
    if (isAttachedToLivePlayer && playback.canPlayPrevious) {
      triggerWidgetPlayPrevious();
      return;
    }
    if (isAttachedToLivePlayer && playback.currentTime > 3) {
      triggerWidgetSeekTo(0);
      return;
    }
    if (prevFallbackVideo) {
      onStartVideo(prevFallbackVideo);
    }
  };

  const handleOpenFullPlayer = () => {
    onOpenFullScreen(activeOrFallback);
  };

  const canGoPrev =
    (isAttachedToLivePlayer && (playback.canPlayPrevious || playback.currentTime > 3)) ||
    Boolean(prevFallbackVideo);
  const canGoNext = (isAttachedToLivePlayer && playback.canPlayNext) || Boolean(nextFallbackVideo);

  // Draggable Messenger-style Floating Play/Pause Chat Head (keeps audio playing continuously!)
  if (collapsedToBubble) {
    const ringRadius = 26;
    const ringCircumference = 2 * Math.PI * ringRadius;
    const ringOffset = ringCircumference * (1 - progressRatio);

    return (
      <div
        role="region"
        aria-label={copy.homeWidgetTitle}
        style={{
          left: `${bubblePos.x}px`,
          top: `${bubblePos.y}px`,
          width: `${BUBBLE_SIZE}px`,
          height: `${BUBBLE_SIZE}px`,
          touchAction: 'none',
        }}
        onPointerDown={(e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest('[data-bubble-play-toggle="true"]')) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          dragStateRef.current = {
            pointerId: e.pointerId,
            startClientX: e.clientX,
            startClientY: e.clientY,
            originX: bubblePos.x,
            originY: bubblePos.y,
            moved: false,
          };
          setDraggingBubble(true);
        }}
        onPointerMove={(e) => {
          const drag = dragStateRef.current;
          if (drag.pointerId !== e.pointerId) return;
          const dx = e.clientX - drag.startClientX;
          const dy = e.clientY - drag.startClientY;
          if (!drag.moved && Math.hypot(dx, dy) >= 7) {
            drag.moved = true;
          }
          if (drag.moved) {
            setBubblePos(
              clampPosition({
                x: drag.originX + dx,
                y: drag.originY + dy,
              })
            );
          }
        }}
        onPointerUp={(e) => {
          const drag = dragStateRef.current;
          if (drag.pointerId !== e.pointerId) return;
          drag.pointerId = null;
          setDraggingBubble(false);
          if (drag.moved) {
            const finalPos = clampPosition({
              x: drag.originX + (e.clientX - drag.startClientX),
              y: drag.originY + (e.clientY - drag.startClientY),
            });
            setBubblePos(finalPos);
            try {
              window.localStorage.setItem(FLOATING_HEAD_POS_KEY, JSON.stringify(finalPos));
            } catch {
              // Ignore storage errors
            }
          } else {
            onRestoreFromBubble();
          }
        }}
        onPointerCancel={(e) => {
          if (dragStateRef.current.pointerId === e.pointerId) {
            dragStateRef.current.pointerId = null;
            setDraggingBubble(false);
          }
        }}
        className={`fixed z-50 select-none ${draggingBubble ? 'scale-105 cursor-grabbing' : 'cursor-grab'} transition-transform duration-150`}
      >
        {/* Circular Track Avatar + Live Progress Ring (Tap to restore mini-player bar) */}
        <div
          title={displayTitle}
          className={`relative w-14 h-14 rounded-full bg-[#181818] shadow-[0_6px_22px_rgba(0,0,0,0.42)] ring-2 ${
            playback.isPlaying ? 'ring-[#FF0000]' : 'ring-white/80 dark:ring-[#3A3A3A]'
          } overflow-hidden flex items-center justify-center`}
        >
          <VideoThumbnail
            src={activeOrFallback.thumbnailUrl}
            alt={displayTitle}
            videoId={activeOrFallback.id}
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
            {playback.isBuffering && playback.isPlaying ? (
              <Loader2 className="w-5 h-5 text-white animate-spin" />
            ) : playback.isPlaying ? (
              <Pause className="w-5 h-5 text-white fill-current drop-shadow" />
            ) : (
              <Play className="w-5 h-5 text-white fill-current ml-0.5 drop-shadow" />
            )}
          </div>

          {/* Circular Live Progress Ring */}
          <svg
            aria-hidden="true"
            viewBox="0 0 56 56"
            className="pointer-events-none absolute inset-0 w-full h-full -rotate-90"
          >
            <circle
              cx="28"
              cy="28"
              r={ringRadius}
              fill="none"
              stroke="rgba(255,255,255,0.22)"
              strokeWidth="2.5"
            />
            {progressRatio > 0 && (
              <circle
                cx="28"
                cy="28"
                r={ringRadius}
                fill="none"
                stroke="#FF0000"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
              />
            )}
          </svg>
        </div>

        {/* Direct 1-Tap Play/Pause Mini Badge on Bubble Corner */}
        <button
          type="button"
          data-bubble-play-toggle="true"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            handlePlayPause();
          }}
          aria-label={playback.isPlaying ? 'Pause' : 'Play'}
          title={playback.isPlaying ? 'Pause' : 'Play'}
          className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-[#FF0000] hover:bg-[#CC0000] text-white border-2 border-white dark:border-[#0F0F0F] shadow-md flex items-center justify-center cursor-pointer"
        >
          {playback.isPlaying ? (
            <Pause className="w-3 h-3 fill-current" />
          ) : (
            <Play className="w-3 h-3 fill-current ml-0.5" />
          )}
        </button>
      </div>
    );
  }

  // Edge-to-Edge Full-Width Collapsible Mini-Player Bar (Flush with Screen Edges, Zero Outer Rounding)
  return (
    <section
      aria-label={copy.homeWidgetTitle}
      className="fixed left-0 right-0 w-full bottom-nav-flush lg:bottom-0 z-40 rounded-none border-t border-b border-x-0 border-[#E5E5E5] dark:border-[#2A2A2A] bg-white/98 dark:bg-[#141414]/98 backdrop-blur-md shadow-[0_-2px_16px_rgba(0,0,0,0.08)]"
    >
      {/* Live Top Progress Hairline */}
      <div className="h-[2.5px] w-full bg-[#EAEAEA] dark:bg-[#262626] overflow-hidden">
        <div
          className="h-full bg-[#FF0000] transition-[width] duration-200"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {/* Default Compact Top Row: Thumbnail, Title, Play/Pause, Expand Toggle, and Hide-to-Bubble (X) */}
      <div className="px-3 py-2 flex items-center gap-2.5">
        <button
          type="button"
          onClick={handleOpenFullPlayer}
          className="relative w-14 sm:w-16 aspect-video rounded-md overflow-hidden bg-[#212121] shrink-0 cursor-pointer"
          aria-label={copy.homeWidgetOpenPlayer}
        >
          <VideoThumbnail
            src={activeOrFallback.thumbnailUrl}
            alt={displayTitle}
            videoId={activeOrFallback.id}
            className="w-full h-full"
          />
        </button>

        <button
          type="button"
          onClick={handleOpenFullPlayer}
          className="min-w-0 flex-1 text-left cursor-pointer"
        >
          <p className="text-xs sm:text-sm font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] truncate leading-snug">
            {displayTitle}
          </p>
          <p className="text-[11px] text-[#606060] dark:text-[#AAAAAA] truncate mt-0.5">
            {activeOrFallback.channelTitle}
          </p>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handlePlayPause}
            aria-label={playback.isPlaying ? 'Pause' : 'Play'}
            title={playback.isPlaying ? 'Pause' : 'Play'}
            className="w-9 h-9 rounded-full bg-[#FF0000] hover:bg-[#CC0000] text-white flex items-center justify-center shadow-xs transition-colors cursor-pointer"
          >
            {playback.isBuffering && playback.isPlaying ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : playback.isPlaying ? (
              <Pause className="w-4 h-4 fill-current" />
            ) : (
              <Play className="w-4 h-4 fill-current ml-0.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onExpandedControlsChange(!expandedControls)}
            aria-label={expandedControls ? copy.homeWidgetCompact : copy.homeWidgetExpanded}
            aria-expanded={expandedControls}
            title={expandedControls ? copy.homeWidgetCompact : copy.homeWidgetExpanded}
            className="w-8 h-8 rounded-full flex items-center justify-center text-[#606060] dark:text-[#AAAAAA] hover:bg-[#F2F2F2] dark:hover:bg-[#2A2A2A] transition-colors cursor-pointer"
          >
            {expandedControls ? (
              <ChevronDown className="w-4 h-4" />
            ) : (
              <ChevronUp className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={onCollapseToBubble}
            aria-label={copy.minimizePlayer}
            title={copy.minimizePlayer}
            className="w-8 h-8 rounded-full bg-[#F2F2F2] dark:bg-[#272727] hover:bg-[#E5E5E5] dark:hover:bg-[#383838] flex items-center justify-center text-[#0F0F0F] dark:text-[#F1F1F1] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Hidden by default: Expandable Extra Controls Drawer (Seek Bar, Prev/Next, -10s/+10s, Full Player) */}
      {expandedControls && (
        <div className="px-3.5 pb-2.5 pt-1.5 space-y-2 border-t border-[#EAEAEA] dark:border-[#242424]">
          {/* Interactive Progress Scrubber */}
          <div className="flex items-center gap-2.5">
            <span className="text-[11px] font-medium text-[#606060] dark:text-[#AAAAAA] tabular-nums w-9 shrink-0">
              {formatSeconds(playback.currentTime)}
            </span>
            <input
              type="range"
              min={0}
              max={playback.duration > 0 ? playback.duration : 100}
              step={1}
              value={playback.duration > 0 ? Math.min(playback.currentTime, playback.duration) : 0}
              disabled={!isAttachedToLivePlayer || playback.duration <= 0}
              onChange={(e) => {
                const nextSec = Number(e.target.value);
                if (Number.isFinite(nextSec)) {
                  triggerWidgetSeekTo(nextSec);
                }
              }}
              aria-label="Playback progress"
              className="flex-1 h-1.5 accent-[#FF0000] cursor-pointer disabled:opacity-40"
            />
            <span className="text-[11px] font-medium text-[#606060] dark:text-[#AAAAAA] tabular-nums w-9 text-right shrink-0">
              {playback.duration > 0
                ? formatSeconds(playback.duration)
                : activeOrFallback.duration || '0:00'}
            </span>
          </div>

          {/* Transport Controls: Prev, -10s, +10s, Next & Open Full Player */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleSkipPrevious}
                disabled={!canGoPrev}
                aria-label={copy.playPrevious}
                title={copy.playPrevious}
                className="w-8 h-8 rounded-lg bg-[#EFEFEF] dark:bg-[#272727] hover:bg-[#E5E5E5] dark:hover:bg-[#353535] flex items-center justify-center text-[#0F0F0F] dark:text-[#F1F1F1] disabled:opacity-35 transition-colors cursor-pointer"
              >
                <SkipBack className="w-3.5 h-3.5 fill-current" />
              </button>
              <button
                type="button"
                disabled={!isAttachedToLivePlayer}
                onClick={() => triggerWidgetSeekBy(-10)}
                aria-label={copy.rewind10}
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-[#EFEFEF] dark:bg-[#272727] hover:bg-[#E5E5E5] dark:hover:bg-[#353535] text-[11px] font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] disabled:opacity-40 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>-10s</span>
              </button>
              <button
                type="button"
                disabled={!isAttachedToLivePlayer}
                onClick={() => triggerWidgetSeekBy(10)}
                aria-label={copy.forward10}
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-[#EFEFEF] dark:bg-[#272727] hover:bg-[#E5E5E5] dark:hover:bg-[#353535] text-[11px] font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] disabled:opacity-40 transition-colors cursor-pointer"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>+10s</span>
              </button>
              <button
                type="button"
                onClick={handleSkipNext}
                disabled={!canGoNext}
                aria-label={copy.playNext}
                title={copy.playNext}
                className="w-8 h-8 rounded-lg bg-[#EFEFEF] dark:bg-[#272727] hover:bg-[#E5E5E5] dark:hover:bg-[#353535] flex items-center justify-center text-[#0F0F0F] dark:text-[#F1F1F1] disabled:opacity-35 transition-colors cursor-pointer"
              >
                <SkipForward className="w-3.5 h-3.5 fill-current" />
              </button>
            </div>

            <button
              type="button"
              onClick={handleOpenFullPlayer}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#EFEFEF] dark:bg-[#272727] hover:bg-[#E5E5E5] dark:hover:bg-[#353535] text-[11px] font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] transition-colors cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>{copy.homeWidgetOpenPlayer}</span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
