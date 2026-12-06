import React, { useEffect, useRef, useState } from 'react';
import { Check, Clock, ListPlus, MoreVertical, Share2 } from 'lucide-react';
import { formatCompactNumber, formatTimeAgo, t } from '../lib/i18n.ts';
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
}) => {
  const copy = t(lang);
  const [menuOpen, setMenuOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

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
        className="w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF0000] sm:rounded-xl overflow-hidden cursor-pointer"
      >
        <VideoThumbnail
          src={video.thumbnailUrl}
          alt={displayTitle}
          videoId={video.id}
          duration={video.duration}
          className="w-full aspect-video sm:rounded-xl"
        />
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
          <div ref={menuRef} className="relative shrink-0 -mr-1.5 -mt-1">
            <button
              type="button"
              onClick={(e) => {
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
                className="absolute right-0 top-9 z-40 w-56 rounded-xl bg-white dark:bg-[#282828] border border-[#E5E5E5] dark:border-[#3F3F3F] shadow-xl py-1.5"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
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
                  onClick={() => {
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
                  onClick={() => {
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
