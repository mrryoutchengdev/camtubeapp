import React, { useEffect, useMemo, useState } from 'react';
import { BellOff, Tv } from 'lucide-react';
import { fetchChannelUploads } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import type {
  Language,
  ServerQuotaLog,
  SubscriptionRecord,
  WatchLaterRecord,
  YouTubeVideo,
} from '../types.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { VideoCard } from './VideoCard.tsx';

interface SubscriptionsViewProps {
  lang: Language;
  subscriptions: SubscriptionRecord[];
  watchLater: WatchLaterRecord[];
  onUnsubscribe: (channelId: string) => Promise<void>;
  onWatchVideo: (video: YouTubeVideo) => void;
  onToggleWatchLater: (video: YouTubeVideo) => void;
  onOpenPlaylistModal: (video: YouTubeVideo) => void;
  onShare: (video: YouTubeVideo) => void;
  onQuotaEvent?: (log?: ServerQuotaLog) => void;
}

export const SubscriptionsView: React.FC<SubscriptionsViewProps> = ({
  lang,
  subscriptions,
  watchLater,
  onUnsubscribe,
  onWatchVideo,
  onToggleWatchLater,
  onOpenPlaylistModal,
  onShare,
  onQuotaEvent,
}) => {
  const copy = t(lang);
  const [selectedChannelId, setSelectedChannelId] = useState<string>('all');
  const [feedVideos, setFeedVideos] = useState<YouTubeVideo[]>([]);
  const [loading, setLoading] = useState(false);
  const [unsubscribeTarget, setUnsubscribeTarget] = useState<SubscriptionRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const watchLaterIdSet = useMemo(
    () => new Set(watchLater.map((w) => w.videoId)),
    [watchLater]
  );

  // Reset filter if the selected channel was unsubscribed
  useEffect(() => {
    if (
      selectedChannelId !== 'all' &&
      !subscriptions.some((s) => s.channelId === selectedChannelId)
    ) {
      setSelectedChannelId('all');
    }
  }, [subscriptions, selectedChannelId]);

  // Fetch uploads for either all subscribed channels or the selected channel
  useEffect(() => {
    if (subscriptions.length === 0) {
      setFeedVideos([]);
      return;
    }

    const targets =
      selectedChannelId === 'all'
        ? subscriptions.slice(0, 6)
        : subscriptions.filter((s) => s.channelId === selectedChannelId);

    let active = true;
    setLoading(true);
    Promise.allSettled(
      targets.map((sub) =>
        fetchChannelUploads(sub.channelId, { channelTitle: sub.channelTitle })
      )
    )
      .then((results) => {
        if (!active) return;
        const merged: YouTubeVideo[] = [];
        const seen = new Set<string>();
        for (const res of results) {
          if (res.status === 'fulfilled') {
            onQuotaEvent?.(res.value.quotaLog);
            for (const video of res.value.items) {
              if (!seen.has(video.id)) {
                seen.add(video.id);
                merged.push(video);
              }
            }
          }
        }
        merged.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
        setFeedVideos(merged);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [subscriptions, selectedChannelId]);

  const selectedSub = subscriptions.find((s) => s.channelId === selectedChannelId) ?? null;

  const handleConfirmUnsubscribe = async () => {
    if (!unsubscribeTarget) return;
    setBusy(true);
    try {
      await onUnsubscribe(unsubscribeTarget.channelId);
      setUnsubscribeTarget(null);
    } finally {
      setBusy(false);
    }
  };

  if (subscriptions.length === 0) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <div className="w-16 h-16 rounded-full bg-[#F2F2F2] dark:bg-[#272727] flex items-center justify-center mx-auto">
          <Tv className="w-8 h-8 text-[#606060] dark:text-[#AAAAAA]" />
        </div>
        <h1 className="text-xl font-bold text-[#0F0F0F] dark:text-[#F1F1F1]">
          {copy.navSubscriptions}
        </h1>
        <p className="text-sm text-[#606060] dark:text-[#AAAAAA] max-w-md mx-auto leading-relaxed">
          {copy.emptySubscriptions}
        </p>
      </div>
    );
  }

  return (
    <div className="w-full max-w-[1440px] mx-auto pb-8">
      {/* Horizontal Row of Subscribed Channel Avatars (Authentic YouTube Subscriptions Bar) */}
      <div className="sticky top-header-safe z-10 bg-white/95 dark:bg-[#0F0F0F]/95 backdrop-blur-sm border-b border-[#E5E5E5] dark:border-[#272727]">
        <div className="flex items-center gap-4 overflow-x-auto no-scrollbar px-4 sm:px-6 py-3">
          {/* "All" Avatar Button */}
          <button
            type="button"
            onClick={() => setSelectedChannelId('all')}
            className="flex flex-col items-center gap-1.5 shrink-0 w-16 cursor-pointer group"
          >
            <div
              className={`w-14 h-14 rounded-full flex items-center justify-center text-xs font-bold transition-all ${
                selectedChannelId === 'all'
                  ? 'bg-[#0F0F0F] dark:bg-[#F1F1F1] text-white dark:text-[#0F0F0F] ring-2 ring-[#FF0000] ring-offset-2 ring-offset-white dark:ring-offset-[#0F0F0F]'
                  : 'bg-[#F2F2F2] dark:bg-[#272727] text-[#0F0F0F] dark:text-[#F1F1F1] group-hover:bg-[#E5E5E5] dark:group-hover:bg-[#3F3F3F]'
              }`}
            >
              {copy.allChannels}
            </div>
            <span
              className={`text-[11px] truncate max-w-full ${
                selectedChannelId === 'all'
                  ? 'font-semibold text-[#0F0F0F] dark:text-[#F1F1F1]'
                  : 'text-[#606060] dark:text-[#AAAAAA]'
              }`}
            >
              {copy.allChannels}
            </span>
          </button>

          {/* Subscribed Channel Avatars */}
          {subscriptions.map((sub) => {
            const active = selectedChannelId === sub.channelId;
            return (
              <button
                key={sub.channelId}
                type="button"
                onClick={() => setSelectedChannelId(sub.channelId)}
                className="flex flex-col items-center gap-1.5 shrink-0 w-16 cursor-pointer group"
              >
                <div
                  className={`w-14 h-14 rounded-full overflow-hidden bg-[#272727] flex items-center justify-center text-sm font-bold text-white transition-all ${
                    active
                      ? 'ring-2 ring-[#FF0000] ring-offset-2 ring-offset-white dark:ring-offset-[#0F0F0F]'
                      : 'opacity-85 group-hover:opacity-100'
                  }`}
                >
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
                </div>
                <span
                  className={`text-[11px] truncate max-w-full ${
                    active
                      ? 'font-semibold text-[#0F0F0F] dark:text-[#F1F1F1]'
                      : 'text-[#606060] dark:text-[#AAAAAA]'
                  }`}
                >
                  {sub.channelTitle}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected Channel Header Bar */}
      {selectedSub && (
        <div className="px-4 sm:px-6 pt-4 pb-2 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-bold text-[#0F0F0F] dark:text-[#F1F1F1] truncate">
              {selectedSub.channelTitle}
            </h2>
            {selectedSub.subscriberCount && (
              <p className="text-xs text-[#606060] dark:text-[#AAAAAA]">
                {selectedSub.subscriberCount}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setUnsubscribeTarget(selectedSub)}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-full bg-[#F2F2F2] dark:bg-[#272727] hover:bg-red-50 dark:hover:bg-red-950/40 text-xs font-medium text-[#0F0F0F] dark:text-[#F1F1F1] hover:text-[#FF0000] transition-colors shrink-0 cursor-pointer"
          >
            <BellOff className="w-3.5 h-3.5" />
            <span>{copy.unsubscribe}</span>
          </button>
        </div>
      )}

      {/* Filtered Video Feed */}
      <div className="sm:px-6 pt-3 sm:pt-5">
        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-y-2 sm:gap-x-4 sm:gap-y-7">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={`sub-skel-${i}`} className="space-y-3">
                <div className="w-full aspect-video sm:rounded-xl bg-[#E5E5E5] dark:bg-[#272727] animate-pulse" />
                <div className="px-3 sm:px-0 flex gap-3">
                  <div className="w-9 h-9 rounded-full bg-[#E5E5E5] dark:bg-[#272727] animate-pulse shrink-0" />
                  <div className="flex-1 space-y-2">
                    <div className="h-4 rounded bg-[#E5E5E5] dark:bg-[#272727] animate-pulse w-5/6" />
                    <div className="h-3 rounded bg-[#E5E5E5] dark:bg-[#272727] animate-pulse w-1/2" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : feedVideos.length === 0 ? (
          <p className="py-12 text-center text-sm text-[#606060] dark:text-[#AAAAAA]">
            {copy.noVideosFound}
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-y-2 sm:gap-x-4 sm:gap-y-7">
            {feedVideos.map((video) => (
              <VideoCard
                key={video.id}
                lang={lang}
                video={video}
                isInWatchLater={watchLaterIdSet.has(video.id)}
                onSelect={onWatchVideo}
                onSelectChannel={(ch) => setSelectedChannelId(ch.channelId)}
                onToggleWatchLater={onToggleWatchLater}
                onOpenPlaylistModal={onOpenPlaylistModal}
                onShare={onShare}
              />
            ))}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(unsubscribeTarget)}
        title={copy.unsubscribe}
        message={copy.confirmUnsubscribeMsg}
        confirmLabel={copy.confirm}
        cancelLabel={copy.cancel}
        loading={busy}
        onConfirm={() => void handleConfirmUnsubscribe()}
        onCancel={() => setUnsubscribeTarget(null)}
      />
    </div>
  );
};
