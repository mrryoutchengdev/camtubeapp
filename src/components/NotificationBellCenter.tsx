import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Bell,
  BellRing,
  CheckCheck,
  CheckCircle2,
  Download,
  Play,
  RefreshCw,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import type { Language, YouTubeVideo } from '../types.ts';
import { formatTimeAgo, t } from '../lib/i18n.ts';
import {
  dismissAllNotificationAlerts,
  dismissNotificationAlert,
  markAllNotificationsRead,
  markNotificationRead,
  usePersistentNotifications,
  type PersistentNotificationAlert,
} from '../lib/notificationAlerts.ts';
import { VideoThumbnail } from './VideoThumbnail.tsx';

type NotificationFilter = 'all' | 'uploads' | 'system';

interface NotificationBellButtonProps {
  lang: Language;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRefreshNotifications: () => Promise<void> | void;
  refreshing?: boolean;
  onWatchVideo: (video: YouTubeVideo) => void;
}

/**
 * Header Notification Bell button + Full-Screen Edge-to-Edge Telegram-Style Notification Center.
 * Routes all new video uploads, channel updates, and system alerts into one live full-screen feed
 * with an unread badge count on the bell icon. Alerts persist until manually dismissed by the user.
 */
export const NotificationBellButton: React.FC<NotificationBellButtonProps> = ({
  lang,
  open,
  onOpenChange,
  onRefreshNotifications,
  refreshing = false,
  onWatchVideo,
}) => {
  const copy = t(lang);
  const alerts = usePersistentNotifications();
  const [filter, setFilter] = useState<NotificationFilter>('all');

  const unreadCount = useMemo(
    () => alerts.filter((a) => !a.read).length,
    [alerts]
  );

  // Badge shows unread count (or total active undismissed count if all marked read)
  const badgeCount = unreadCount > 0 ? unreadCount : alerts.length;

  const filteredAlerts = useMemo(() => {
    if (filter === 'uploads') {
      return alerts.filter((a) => a.kind === 'upload' || a.kind === 'channel');
    }
    if (filter === 'system') {
      return alerts.filter((a) => a.kind === 'system' || a.kind === 'download');
    }
    return alerts;
  }, [alerts, filter]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onOpenChange(false);
    };
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('keydown', handleKey);
    };
  }, [open, onOpenChange]);

  return (
    <>
      <button
        type="button"
        onClick={() => onOpenChange(!open)}
        aria-label={copy.notificationsTitle}
        aria-expanded={open}
        title={copy.notificationsTitle}
        className={`relative w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
          open || badgeCount > 0
            ? 'bg-[#F2F2F2] dark:bg-[#272727] text-[#0F0F0F] dark:text-[#F1F1F1]'
            : 'text-[#0F0F0F] dark:text-[#F1F1F1] hover:bg-[#F2F2F2] dark:hover:bg-[#272727]'
        }`}
      >
        {badgeCount > 0 ? (
          <BellRing className="w-5 h-5 text-[#FF0000]" />
        ) : (
          <Bell className="w-5 h-5" />
        )}
        {badgeCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#FF0000] text-white text-[10px] font-bold flex items-center justify-center tabular-nums shadow-xs">
            {badgeCount > 99 ? '99+' : badgeCount}
          </span>
        )}
      </button>

      {/* Full-Screen Edge-to-Edge Telegram-Style Notification Center (Similar to Search Page) */}
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={copy.notificationsTitle}
          className="fixed inset-0 z-50 w-full h-dvh rounded-none bg-white dark:bg-[#0F0F0F] flex flex-col overflow-hidden"
        >
          {/* Edge-to-Edge Top App Bar */}
          <div className="pt-safe border-b border-[#E5E5E5] dark:border-[#272727] bg-white dark:bg-[#0F0F0F] shrink-0">
            <div className="h-14 px-2 sm:px-4 flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  aria-label={copy.backToExplore}
                  className="w-10 h-10 rounded-full flex items-center justify-center text-[#0F0F0F] dark:text-[#F1F1F1] hover:bg-[#F2F2F2] dark:hover:bg-[#272727] cursor-pointer shrink-0"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <div className="flex items-center gap-2 min-w-0">
                  <h2 className="text-base font-bold text-[#0F0F0F] dark:text-[#F1F1F1] truncate">
                    {copy.notificationsTitle}
                  </h2>
                  {badgeCount > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-[#FF0000] text-white text-[11px] font-bold tabular-nums shrink-0">
                      {badgeCount}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => void onRefreshNotifications()}
                  disabled={refreshing}
                  aria-label={copy.notificationsRefresh}
                  title={copy.notificationsRefresh}
                  className="w-9 h-9 rounded-full flex items-center justify-center text-[#606060] dark:text-[#AAAAAA] hover:bg-[#F2F2F2] dark:hover:bg-[#272727] cursor-pointer disabled:opacity-50 shrink-0"
                >
                  <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin text-[#FF0000]' : ''}`} />
                </button>

                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={() => markAllNotificationsRead()}
                    aria-label={lang === 'km' ? 'សម្គាល់ថាបានអានទាំងអស់' : 'Mark all read'}
                    title={lang === 'km' ? 'សម្គាល់ថាបានអានទាំងអស់' : 'Mark all read'}
                    className="w-9 h-9 rounded-full flex items-center justify-center text-[#606060] dark:text-[#AAAAAA] hover:bg-[#F2F2F2] dark:hover:bg-[#272727] cursor-pointer shrink-0"
                  >
                    <CheckCheck className="w-4 h-4" />
                  </button>
                )}

                {alerts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => dismissAllNotificationAlerts()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F2F2F2] dark:bg-[#272727] hover:bg-[#E5E5E5] dark:hover:bg-[#383838] text-xs font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{copy.notificationsDismissAll}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Telegram-Style Edge-to-Edge Category Filter Bar */}
            <div className="grid grid-cols-3 border-t border-[#F0F0F0] dark:border-[#1E1E1E]">
              {(
                [
                  { id: 'all', label: lang === 'km' ? 'ទាំងអស់' : 'All', count: alerts.length },
                  {
                    id: 'uploads',
                    label: lang === 'km' ? 'វីដេអូ & ឆានែល' : 'Uploads',
                    count: alerts.filter((a) => a.kind === 'upload' || a.kind === 'channel').length,
                  },
                  {
                    id: 'system',
                    label: lang === 'km' ? 'ប្រព័ន្ធ' : 'Alerts',
                    count: alerts.filter((a) => a.kind === 'system' || a.kind === 'download').length,
                  },
                ] as const
              ).map((tab) => {
                const active = filter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilter(tab.id)}
                    className={`relative py-2.5 px-2 text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      active
                        ? 'text-[#FF0000]'
                        : 'text-[#606060] dark:text-[#AAAAAA] hover:text-[#0F0F0F] dark:hover:text-white'
                    }`}
                  >
                    <span className="truncate">{tab.label}</span>
                    {tab.count > 0 && (
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${
                          active
                            ? 'bg-[#FF0000]/12 text-[#FF0000]'
                            : 'bg-[#F2F2F2] dark:bg-[#272727] text-[#606060] dark:text-[#AAAAAA]'
                        }`}
                      >
                        {tab.count}
                      </span>
                    )}
                    {active && (
                      <span className="absolute bottom-0 inset-x-4 h-0.5 bg-[#FF0000]" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Telegram-Style Full-Width Feed List */}
          <div className="flex-1 overflow-y-auto divide-y divide-[#EFEFEF] dark:divide-[#222222] bg-white dark:bg-[#0F0F0F]">
            {filteredAlerts.length === 0 ? (
              <div className="h-full min-h-[260px] flex flex-col items-center justify-center px-6 text-center space-y-3">
                <div className="w-16 h-16 rounded-full bg-[#F2F2F2] dark:bg-[#1E1E1E] flex items-center justify-center">
                  <Bell className="w-8 h-8 text-[#909090]" />
                </div>
                <p className="text-sm font-medium text-[#606060] dark:text-[#AAAAAA] max-w-xs">
                  {copy.notificationsEmpty}
                </p>
              </div>
            ) : (
              filteredAlerts.map((alert) => {
                const senderTitle =
                  alert.title ||
                  alert.channelTitle ||
                  (alert.kind === 'upload'
                    ? copy.notificationsNewUpload
                    : alert.kind === 'download'
                      ? copy.offlineDownloadsTitle
                      : 'CamTube');

                return (
                  <div
                    key={alert.id}
                    onClick={() => {
                      markNotificationRead(alert.id);
                      if (alert.video) {
                        onOpenChange(false);
                        onWatchVideo(alert.video);
                      }
                    }}
                    className={`w-full px-4 py-3.5 flex items-start gap-3 transition-colors ${
                      alert.video ? 'cursor-pointer' : ''
                    } ${
                      !alert.read
                        ? 'bg-[#FF0000]/[0.03] dark:bg-[#FF0000]/[0.06] hover:bg-[#FF0000]/[0.06] dark:hover:bg-[#FF0000]/[0.1]'
                        : 'hover:bg-[#F8F8F8] dark:hover:bg-[#1A1A1A]'
                    }`}
                  >
                    {/* Left Circular Telegram-Style Sender Avatar / Category Icon */}
                    <div className="relative shrink-0 mt-0.5">
                      {alert.channelAvatarUrl ? (
                        <img
                          src={alert.channelAvatarUrl}
                          alt={senderTitle}
                          referrerPolicy="no-referrer"
                          className="w-11 h-11 rounded-full object-cover bg-[#212121]"
                        />
                      ) : (
                        <span
                          className={`w-11 h-11 rounded-full flex items-center justify-center ${
                            alert.tone === 'error'
                              ? 'bg-red-500/15 text-[#FF0000]'
                              : alert.tone === 'success' || alert.kind === 'download'
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                : alert.kind === 'upload' || alert.kind === 'channel'
                                  ? 'bg-[#FF0000]/12 text-[#FF0000]'
                                  : 'bg-[#F2F2F2] dark:bg-[#272727] text-[#0F0F0F] dark:text-[#F1F1F1]'
                          }`}
                        >
                          {alert.tone === 'error' ? (
                            <AlertCircle className="w-5 h-5" />
                          ) : alert.kind === 'download' ? (
                            <Download className="w-5 h-5" />
                          ) : alert.tone === 'success' ? (
                            <CheckCircle2 className="w-5 h-5" />
                          ) : alert.kind === 'upload' || alert.kind === 'channel' ? (
                            <Tv className="w-5 h-5" />
                          ) : (
                            <BellRing className="w-5 h-5" />
                          )}
                        </span>
                      )}
                      {!alert.read && (
                        <span
                          aria-label="Unread"
                          className="absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full bg-[#FF0000] ring-2 ring-white dark:ring-[#0F0F0F]"
                        />
                      )}
                    </div>

                    {/* Center Sender Header + Message Preview */}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs sm:text-sm font-bold text-[#0F0F0F] dark:text-[#F1F1F1] truncate">
                          {senderTitle}
                        </p>
                        <span className="text-[11px] text-[#888888] shrink-0 tabular-nums">
                          {formatTimeAgo(alert.createdAt, lang)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs sm:text-sm text-[#333333] dark:text-[#CCCCCC] leading-snug break-words line-clamp-2">
                        {alert.message}
                      </p>
                    </div>

                    {/* Right Video Thumbnail Preview (for Uploads) + Manual Dismiss (X) */}
                    <div className="flex items-center gap-2 shrink-0">
                      {alert.video && (
                        <div className="relative w-20 sm:w-24 aspect-video rounded-md overflow-hidden bg-[#212121] shrink-0">
                          <VideoThumbnail
                            src={alert.thumbnailUrl || alert.video.thumbnailUrl}
                            alt={alert.message}
                            videoId={alert.video.id}
                            className="w-full h-full"
                          />
                          <span className="absolute inset-0 bg-black/25 flex items-center justify-center">
                            <Play className="w-4 h-4 text-white fill-current" />
                          </span>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          dismissNotificationAlert(alert.id);
                        }}
                        aria-label={copy.notificationsDismiss}
                        title={copy.notificationsDismiss}
                        className="w-8 h-8 rounded-full flex items-center justify-center text-[#606060] dark:text-[#AAAAAA] hover:bg-[#E5E5E5] dark:hover:bg-[#333333] hover:text-[#0F0F0F] dark:hover:text-white shrink-0 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {alerts.length > 0 && (
            <div className="px-4 py-2.5 pb-safe border-t border-[#E5E5E5] dark:border-[#272727] bg-[#FAFAFA] dark:bg-[#161616] text-xs text-[#606060] dark:text-[#AAAAAA] shrink-0">
              {copy.notificationsPersistentHint}
            </div>
          )}
        </div>
      )}
    </>
  );
};

interface PersistentNotificationDockProps {
  lang: Language;
  onWatchVideo: (video: YouTubeVideo) => void;
  onOpenNotificationCenter: () => void;
  bottomOffsetMode: 'none' | 'compact-player' | 'expanded-player';
}

/**
 * Edge-to-Edge Full-Width Persistent Toast Alert Banner (Zero Side Margins, Zero Outer Corner Rounding).
 * Alerts remain on the interface until manually dismissed by the user via the Dismiss (×) button.
 */
export const PersistentNotificationDock: React.FC<PersistentNotificationDockProps> = ({
  lang,
  onWatchVideo,
  onOpenNotificationCenter,
  bottomOffsetMode,
}) => {
  const copy = t(lang);
  const alerts = usePersistentNotifications();

  if (alerts.length === 0) return null;

  // Show the 2 most recent undismissed alerts flush across 100% screen width
  const visibleAlerts: PersistentNotificationAlert[] = alerts.slice(0, 2);
  const extraCount = alerts.length - visibleAlerts.length;

  const bottomPositionClass =
    bottomOffsetMode === 'expanded-player'
      ? 'bottom-[calc(3.5rem+max(0.5rem,var(--safe-area-bottom))+144px)] lg:bottom-[144px]'
      : bottomOffsetMode === 'compact-player'
        ? 'bottom-[calc(3.5rem+max(0.5rem,var(--safe-area-bottom))+58px)] lg:bottom-[58px]'
        : 'bottom-nav-flush lg:bottom-0';

  return (
    <div
      role="region"
      aria-label={copy.notificationsTitle}
      className={`fixed left-0 right-0 w-full z-40 flex flex-col pointer-events-none ${bottomPositionClass}`}
    >
      {extraCount > 0 && (
        <div className="w-full pointer-events-auto rounded-none border-t border-x-0 border-[#E5E5E5] dark:border-[#2E2E2E] bg-[#F8F8F8]/98 dark:bg-[#1B1B1B]/98 px-4 py-1.5 flex items-center justify-between text-[11px] font-semibold text-[#606060] dark:text-[#CCCCCC]">
          <button
            type="button"
            onClick={onOpenNotificationCenter}
            className="hover:text-[#0F0F0F] dark:hover:text-white cursor-pointer"
          >
            +{extraCount} {copy.notificationsTitle}
          </button>
          <button
            type="button"
            onClick={() => dismissAllNotificationAlerts()}
            className="text-[#FF0000] hover:underline cursor-pointer"
          >
            {copy.notificationsDismissAll}
          </button>
        </div>
      )}

      {visibleAlerts.map((alert) => (
        <div
          key={alert.id}
          role="alert"
          className={`w-full pointer-events-auto rounded-none border-t border-x-0 px-4 py-2.5 flex items-center gap-3 backdrop-blur-md shadow-sm ${
            alert.tone === 'error'
              ? 'border-[#B30000] bg-[#CC0000]/96 text-white'
              : 'border-[#E5E5E5] dark:border-[#2E2E2E] bg-white/98 dark:bg-[#1D1D1D]/98 text-[#0F0F0F] dark:text-[#F1F1F1]'
          }`}
        >
          <span className="shrink-0">
            {alert.tone === 'error' ? (
              <AlertCircle className="w-4 h-4 text-white" />
            ) : alert.tone === 'success' || alert.kind === 'download' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-500" />
            ) : (
              <BellRing className="w-4 h-4 text-[#FF0000]" />
            )}
          </span>

          <button
            type="button"
            onClick={() => {
              markNotificationRead(alert.id);
              if (alert.video) {
                onWatchVideo(alert.video);
              } else {
                onOpenNotificationCenter();
              }
            }}
            className="min-w-0 flex-1 text-left cursor-pointer"
          >
            {alert.title && (
              <p
                className={`text-[11px] font-semibold truncate ${
                  alert.tone === 'error'
                    ? 'text-white/85'
                    : 'text-[#606060] dark:text-[#AAAAAA]'
                }`}
              >
                {alert.title}
              </p>
            )}
            <p className="text-xs sm:text-sm font-medium leading-snug break-words line-clamp-2">
              {alert.message}
            </p>
          </button>

          <button
            type="button"
            onClick={() => dismissNotificationAlert(alert.id)}
            aria-label={copy.notificationsDismiss}
            title={copy.notificationsDismiss}
            className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
              alert.tone === 'error'
                ? 'text-white/90 hover:bg-white/15'
                : 'text-[#606060] dark:text-[#AAAAAA] hover:bg-[#F2F2F2] dark:hover:bg-[#333333]'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
};
