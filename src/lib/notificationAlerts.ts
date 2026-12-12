import { useSyncExternalStore } from 'react';
import type { YouTubeVideo } from '../types.ts';

export type PersistentNotificationKind = 'upload' | 'channel' | 'download' | 'system';
export type PersistentNotificationTone = 'info' | 'success' | 'error';

export interface PersistentNotificationAlert {
  id: string;
  kind: PersistentNotificationKind;
  title: string;
  message: string;
  tone: PersistentNotificationTone;
  createdAt: string;
  read: boolean;
  video?: YouTubeVideo;
  channelTitle?: string;
  channelAvatarUrl?: string;
  thumbnailUrl?: string;
}

const ALERTS_STORAGE_KEY = 'camtube_persistent_notifications_v1';
const DISMISSED_IDS_STORAGE_KEY = 'camtube_dismissed_notification_ids_v1';
const MAX_STORED_ALERTS = 80;
const MAX_DISMISSED_IDS = 400;

let alertsSnapshot: PersistentNotificationAlert[] = [];
let dismissedIds = new Set<string>();
let hydrated = false;
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  });
}

function hydrateOnce(): void {
  if (hydrated) return;
  hydrated = true;
  if (typeof window === 'undefined') return;
  try {
    const rawAlerts = window.localStorage.getItem(ALERTS_STORAGE_KEY);
    if (rawAlerts) {
      const parsed = JSON.parse(rawAlerts) as unknown;
      if (Array.isArray(parsed)) {
        alertsSnapshot = parsed
          .filter(
            (item): item is PersistentNotificationAlert =>
              Boolean(item) &&
              typeof item === 'object' &&
              typeof (item as PersistentNotificationAlert).id === 'string' &&
              typeof (item as PersistentNotificationAlert).message === 'string'
          )
          .map((item) => ({
            ...item,
            read: Boolean(item.read),
          }))
          .slice(0, MAX_STORED_ALERTS);
      }
    }
  } catch {
    alertsSnapshot = [];
  }

  try {
    const rawDismissed = window.localStorage.getItem(DISMISSED_IDS_STORAGE_KEY);
    if (rawDismissed) {
      const parsed = JSON.parse(rawDismissed) as unknown;
      if (Array.isArray(parsed)) {
        dismissedIds = new Set(
          parsed.filter((v): v is string => typeof v === 'string').slice(-MAX_DISMISSED_IDS)
        );
      }
    }
  } catch {
    dismissedIds = new Set();
  }
}

function persistState(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      ALERTS_STORAGE_KEY,
      JSON.stringify(alertsSnapshot.slice(0, MAX_STORED_ALERTS))
    );
    window.localStorage.setItem(
      DISMISSED_IDS_STORAGE_KEY,
      JSON.stringify(Array.from(dismissedIds).slice(-MAX_DISMISSED_IDS))
    );
  } catch {
    // Ignore storage quota errors
  }
}

function subscribe(listener: () => void): () => void {
  hydrateOnce();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Adds a Telegram-style persistent notification alert that stays in the
 * Notification Bell panel and alert dock until manually dismissed by the user.
 */
export function addPersistentNotification(input: {
  id?: string;
  kind?: PersistentNotificationKind;
  title?: string;
  message: string;
  tone?: PersistentNotificationTone;
  video?: YouTubeVideo;
  channelTitle?: string;
  channelAvatarUrl?: string;
  thumbnailUrl?: string;
}): PersistentNotificationAlert | null {
  hydrateOnce();
  const cleanMessage = input.message.trim();
  if (!cleanMessage) return null;

  const id =
    input.id ||
    `notif_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

  // If this exact deterministic ID was manually dismissed earlier, keep it dismissed
  if (input.id && dismissedIds.has(input.id)) {
    return null;
  }

  // Deduplicate identical messages by moving them to top with fresh unread status
  const duplicateIdx = alertsSnapshot.findIndex((item) =>
    input.id
      ? item.id === input.id
      : item.kind === (input.kind ?? 'system') && item.message === cleanMessage
  );

  const alert: PersistentNotificationAlert = {
    id,
    kind: input.kind ?? 'system',
    title: input.title?.trim() || '',
    message: cleanMessage,
    tone: input.tone ?? 'info',
    createdAt: new Date().toISOString(),
    read: false,
    video: input.video,
    channelTitle: input.channelTitle,
    channelAvatarUrl: input.channelAvatarUrl,
    thumbnailUrl: input.thumbnailUrl,
  };

  if (duplicateIdx >= 0) {
    const updated = [...alertsSnapshot];
    updated.splice(duplicateIdx, 1);
    alertsSnapshot = [alert, ...updated].slice(0, MAX_STORED_ALERTS);
  } else {
    alertsSnapshot = [alert, ...alertsSnapshot].slice(0, MAX_STORED_ALERTS);
  }

  persistState();
  emit();
  return alert;
}

/**
 * Syncs latest uploads from subscribed channels or feed updates directly into
 * the Telegram-style Notification Center (skipping manually dismissed IDs).
 */
export function syncChannelUploadNotifications(
  videos: YouTubeVideo[],
  newUploadLabel: string
): number {
  hydrateOnce();
  let added = 0;
  const nextAlerts = [...alertsSnapshot];
  const existingIds = new Set(nextAlerts.map((a) => a.id));

  for (const video of videos.slice(0, 15)) {
    const id = `upload_${video.id}`;
    if (dismissedIds.has(id) || existingIds.has(id)) continue;
    nextAlerts.unshift({
      id,
      kind: 'upload',
      title: video.channelTitle || newUploadLabel,
      message: video.titleKm || video.title,
      tone: 'info',
      createdAt: video.publishedAt || new Date().toISOString(),
      read: false,
      video,
      channelTitle: video.channelTitle,
      channelAvatarUrl: video.channelAvatarUrl,
      thumbnailUrl: video.thumbnailUrl,
    });
    existingIds.add(id);
    added += 1;
  }

  if (added > 0) {
    alertsSnapshot = nextAlerts.slice(0, MAX_STORED_ALERTS);
    persistState();
    emit();
  }
  return added;
}

export function markNotificationRead(id: string): void {
  hydrateOnce();
  let changed = false;
  const next = alertsSnapshot.map((item) => {
    if (item.id === id && !item.read) {
      changed = true;
      return { ...item, read: true };
    }
    return item;
  });
  if (changed) {
    alertsSnapshot = next;
    persistState();
    emit();
  }
}

export function markAllNotificationsRead(): void {
  hydrateOnce();
  let changed = false;
  const next = alertsSnapshot.map((item) => {
    if (!item.read) {
      changed = true;
      return { ...item, read: true };
    }
    return item;
  });
  if (changed) {
    alertsSnapshot = next;
    persistState();
    emit();
  }
}

/**
 * Manually dismisses a single notification alert by ID.
 */
export function dismissNotificationAlert(id: string): void {
  hydrateOnce();
  const next = alertsSnapshot.filter((a) => a.id !== id);
  dismissedIds.add(id);
  if (next.length !== alertsSnapshot.length) {
    alertsSnapshot = next;
    persistState();
    emit();
  } else {
    persistState();
  }
}

/**
 * Manually dismisses all currently active notification alerts.
 */
export function dismissAllNotificationAlerts(): void {
  hydrateOnce();
  if (alertsSnapshot.length === 0) return;
  for (const item of alertsSnapshot) {
    dismissedIds.add(item.id);
  }
  alertsSnapshot = [];
  persistState();
  emit();
}

export function usePersistentNotifications(): PersistentNotificationAlert[] {
  return useSyncExternalStore(
    subscribe,
    () => {
      hydrateOnce();
      return alertsSnapshot;
    },
    () => []
  );
}
