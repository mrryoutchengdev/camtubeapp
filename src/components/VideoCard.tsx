import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Download,
  ListPlus,
  Loader2,
  MoreVertical,
  Share2,
  Trash2,
} from 'lucide-react';
import { formatCompactNumber, formatTimeAgo, t } from '../lib/i18n.ts';
import {
  cancelVideoDownload,
  deleteDownloadedVideo,
  downloadVideoForOffline,
  useVideoDownloadState,
} from '../lib/offlineDownloads.ts';
import type { Language, YouTubeVideo } from '../types.ts';
import { VideoThumbnail } from './VideoThumbnail.tsx';

export interface ChannelNavigationTarget {
  channelId: string;
  channelTitle: string;
  channelAvatarUrl?: string;
  subscriberCount?: string;
  uploadsPlaylistId?: string;
}

interface VideoCardProps {
  lang: Language;
  video: YouTubeVideo;
  isInWatchLater: boolean;
  onSelect: (video: YouTubeVideo) => void;
  onSelectChannel?: (channel: ChannelNavigationTarget) => void;
  onToggleWatchLater: (video: YouTubeVideo) => void;
  onOpenPlaylistModal: (video: YouTubeVideo) => void;
  onShare: (video: YouTubeVideo) => void;
  onNotify?: (msg: string, tone?: 'success' | 'error') => void;
}

export const VideoCard: React.FC<VideoCardProps> = React.memo(({
  lang,
  video,
  isInWatchLater,
  onSelect,
  onSelectChannel,
  onToggleWatchLater,
  onOpenPlaylistModal,
  onShare,
  onNotify,
}) => {
  const copy = t(lang);
  const [menuOpen, setMenuOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const downloadState = useVideoDownloadState(video.id);
  const isLive = video.duration?.trim().toUpperCase() === 'LIVE';

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [menuOpen]);

  const handleSaveOfflineClick = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (downloadState.status === 'downloading') {
      cancelVideoDownload(video.id);
      setMenuOpen(false);
      return;
    }
    if (downloadState.status === 'saved') {
      await deleteDownloadedVideo(video.id);
      setMenuOpen(false);
      onNotify?.(copy.offlineDeletedToast, 'success');
      return;
    }
    setMenuOpen(false);
    const res = await downloadVideoForOffline(video);
    if (res.ok) {
      onNotify?.(copy.offlineSavedToast, 'success');
    } else if (res.error !== 'Cancelled') {
      onNotify?.(copy.offlineDownloadFailedToast, 'error');
    }
  };

  const displayTitle = lang === 'km' && video.titleKm ? video.titleKm : video.title;
  const timeAgo = formatTimeAgo(video.publishedAt, lang);
  const viewsText =
    video.viewCount > 0 ? `${formatCompactNumber(video.viewCount)} ${copy.views}` : null;
  const cleanSubCount =
    video.subscriberCount && video.subscriberCount.toLowerCase() !== 'youtube'
      ? `${video.subscriberCount} ${copy.subscribersSuffix}`
      : null;
  const secondaryMeta = [viewsText, timeAgo].filter(Boolean).join(' · ');
  const initial = (video.channelTitle || 'C').trim().slice(0, 1).toUpperCase();

  const handleChannelClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (onSelectChannel) {
      onSelectChannel({
        channelId: video.channelId,
        channelTitle: video.channelTitle,
        channelAvatarUrl: video.channelAvatarUrl,
        subscriberCount:
          video.subscriberCount && video.subscriberCount.toLowerCase() !== 'youtube'
            ? video.subscriberCount
            : '',
        uploadsPlaylistId: video.uploadsPlaylistId,
      });
    } else {
      onSelect(video);
    }
  };

  return (
    <article className="cv-card group flex flex-col">
      {/* Full-width edge-to-edge thumbnail on mobile, crisp rounded-xl on tablet/desktop */}
      <button
        type="button"
        onClick={() => onSelect(video)}
        className="relative w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF0000] sm:rounded-xl overflow-hidden cursor-pointer"
      >
        <VideoThumbnail
          src={video.thumbnailUrl}
          alt={displayTitle}
          videoId={video.id}
          duration={video.duration}
          className="w-full aspect-video sm:rounded-xl"
        />
        {downloadState.status === 'saved' && (
          <span className="absolute top-2 left-2 z-10 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/80 text-emerald-400 text-[10px] font-semibold backdrop-blur-xs">
            <CheckCircle2 className="w-3 h-3 shrink-0" />
            <span>{copy.savedOfflineBadge}</span>
          </span>
        )}
        {downloadState.status === 'downloading' && (
          <div className="absolute inset-x-0 bottom-0 z-10 bg-black/75 px-2.5 py-1.5 backdrop-blur-xs">
            <div className="flex items-center justify-between text-[10px] font-semibold text-white mb-1">
              <span className="inline-flex items-center gap-1">
                <Loader2 className="w-3 h-3 animate-spin text-[#FF0000]" />
                <span>{copy.downloadingOffline}</span>
              </span>
              <span className="tabular-nums">{downloadState.progress}%</span>
            </div>
            <div className="h-1 w-full rounded-full bg-white/25 overflow-hidden">
              <div
                className="h-full bg-[#FF0000] transition-[width] duration-150"
                style={{ width: `${Math.max(4, downloadState.progress)}%` }}
              />
            </div>
          </div>
        )}
      </button>

      {/* Locked Clean Hierarchy: Title strictly on top, Circular Channel Logo + Channel Info neatly below */}
      <div className="px-3 sm:px-0 pt-2.5 pb-4 sm:pb-1 space-y-2">
        {/* Top Row: Video Title + 3-Dot Context Menu */}
        <div className="flex items-start justify-between gap-2">
          <button
            type="button"
            onClick={() => onSelect(video)}
            className="flex-1 min-w-0 text-left cursor-pointer"
          >
            <h3 className="text-[15px] sm:text-sm font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] leading-snug line-clamp-2 group-hover:text-[#0F0F0F] dark:group-hover:text-white">
              {displayTitle}
            </h3>
          </button>

          {/* 3-Dot Context Menu */}
          <div
            ref={menuRef}
            onClick={(e) => e.stopPropagation()}
            className="relative shrink-0 -mr-1.5 -mt-1"
          >
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setMenuOpen((prev) => !prev);
              }}
              aria-label="More options"
              aria-expanded={menuOpen}
              className="w-8 h-8 rounded-full flex items-center justify-center text-[#606060] dark:text-[#AAAAAA] hover:text-[#0F0F0F] dark:hover:text-[#F1F1F1] hover:bg-[#F2F2F2] dark:hover:bg-[#272727] transition-colors cursor-pointer"
            >
              <MoreVertical className="w-4 h-4" />
            </button>

            {menuOpen && (
              <div
                role="menu"
                onClick={(e) => e.stopPropagation()}
                className="absolute right-0 top-9 z-40 w-64 rounded-xl bg-white dark:bg-[#282828] border border-[#E5E5E5] dark:border-[#3F3F3F] shadow-xl py-1.5"
              >
                {!isLive && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={(e) => void handleSaveOfflineClick(e)}
                    className="w-full min-h-[42px] px-3.5 py-2 flex items-center gap-3 text-left text-xs sm:text-sm text-[#0F0F0F] dark:text-[#F1F1F1] hover:bg-[#F2F2F2] dark:hover:bg-[#3F3F3F] transition-colors cursor-pointer"
                  >
                    {downloadState.status === 'downloading' ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin text-[#FF0000] shrink-0" />
                        <span className="truncate">
                          {copy.cancelDownload} ({downloadState.progress}%)
                        </span>
                      </>
                    ) : downloadState.status === 'saved' ? (
                      <>
                        <Trash2 className="w-4 h-4 text-[#FF0000] shrink-0" />
                        <span className="truncate">{copy.deleteOfflineItem}</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-4 h-4 shrink-0" />
                        <span className="truncate">{copy.saveOffline}</span>
                      </>
                    )}
                  </button>
                )}

                <button
                  type="button"
                  role="menuitem"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setMenuOpen(false);
                    onToggleWatchLater(video);
                  }}
                  className="w-full min-h-[42px] px-3.5 py-2 flex items-center gap-3 text-left text-xs sm:text-sm text-[#0F0F0F] dark:text-[#F1F1F1] hover:bg-[#F2F2F2] dark:hover:bg-[#3F3F3F] transition-colors cursor-pointer"
                >
                  {isInWatchLater ? (
                    <Check className="w-4 h-4 text-[#FF0000] shrink-0" />
                  ) : (
                    <Clock className="w-4 h-4 shrink-0" />
                  )}
                  <span className="truncate">
                    {isInWatchLater ? copy.removeWatchLater : copy.watchLater}
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setMenuOpen(false);
                    onOpenPlaylistModal(video);
                  }}
                  className="w-full min-h-[42px] px-3.5 py-2 flex items-center gap-3 text-left text-xs sm:text-sm text-[#0F0F0F] dark:text-[#F1F1F1] hover:bg-[#F2F2F2] dark:hover:bg-[#3F3F3F] transition-colors cursor-pointer"
                >
                  <ListPlus className="w-4 h-4 shrink-0" />
                  <span className="truncate">{copy.addToPlaylistTitle}</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setMenuOpen(false);
                    onShare(video);
                  }}
                  className="w-full min-h-[42px] px-3.5 py-2 flex items-center gap-3 text-left text-xs sm:text-sm text-[#0F0F0F] dark:text-[#F1F1F1] hover:bg-[#F2F2F2] dark:hover:bg-[#3F3F3F] transition-colors cursor-pointer"
                >
                  <Share2 className="w-4 h-4 shrink-0" />
                  <span className="truncate">{copy.share}</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Bottom Row: Circular Channel Logo aligned neatly beside Channel Name, Subscribers & Video Stats */}
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={handleChannelClick}
            aria-label={video.channelTitle}
            className="w-8 h-8 rounded-full overflow-hidden bg-[#E5E5E5] dark:bg-[#272727] shrink-0 flex items-center justify-center text-[11px] font-bold text-[#0F0F0F] dark:text-[#F1F1F1] cursor-pointer hover:ring-2 hover:ring-[#FF0000]/60 transition-all"
          >
            {video.channelAvatarUrl && !avatarFailed ? (
              <img
                src={video.channelAvatarUrl}
                alt={video.channelTitle}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => setAvatarFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <span>{initial}</span>
            )}
          </button>

          <div className="flex-1 min-w-0 text-left">
            <div className="flex items-center gap-1.5 min-w-0 text-xs text-[#606060] dark:text-[#AAAAAA]">
              <button
                type="button"
                onClick={handleChannelClick}
                className="font-medium text-[#3F3F3F] dark:text-[#D4D4D4] hover:text-[#0F0F0F] dark:hover:text-white transition-colors cursor-pointer truncate"
              >
                {video.channelTitle}
              </button>
              {cleanSubCount && (
                <>
                  <span aria-hidden="true" className="shrink-0">
                    ·
                  </span>
                  <span className="truncate tabular-nums shrink-0 text-[11px]">
                    {cleanSubCount}
                  </span>
                </>
              )}
            </div>
            {secondaryMeta && (
              <p className="text-[11px] text-[#606060] dark:text-[#9A9A9A] truncate tabular-nums leading-snug">
                {secondaryMeta}
              </p>
            )}
          </div>
        </div>
      </div>
    </article>
  );
});

VideoCard.displayName = 'VideoCard';
