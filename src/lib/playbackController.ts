import { useSyncExternalStore } from 'react';
import type { YouTubeVideo } from '../types.ts';

export interface PlaybackSnapshot {
  video: YouTubeVideo | null;
  isPlaying: boolean;
  isBuffering: boolean;
  currentTime: number;
  duration: number;
  canPlayPrevious: boolean;
  canPlayNext: boolean;
  hasController: boolean;
}

export interface PlaybackControlHandlers {
  play: () => void;
  pause: () => void;
  togglePlayPause: () => void;
  playNext: () => void;
  playPrevious: () => void;
  seekBy: (deltaSeconds: number) => void;
  seekTo: (targetSeconds: number) => void;
}

const EMPTY_SNAPSHOT: PlaybackSnapshot = {
  video: null,
  isPlaying: false,
  isBuffering: false,
  currentTime: 0,
  duration: 0,
  canPlayPrevious: false,
  canPlayNext: false,
  hasController: false,
};

let snapshot: PlaybackSnapshot = EMPTY_SNAPSHOT;
let activeHandlers: PlaybackControlHandlers | null = null;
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

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function registerPlaybackHandlers(handlers: PlaybackControlHandlers | null): void {
  activeHandlers = handlers;
  const hasController = Boolean(handlers);
  if (snapshot.hasController !== hasController) {
    snapshot = { ...snapshot, hasController };
    emit();
  }
}

export function publishPlaybackSnapshot(next: Omit<PlaybackSnapshot, 'hasController'>): void {
  const hasController = Boolean(activeHandlers);
  const sameVideo =
    snapshot.video?.id === next.video?.id &&
    snapshot.video?.title === next.video?.title &&
    snapshot.video?.titleKm === next.video?.titleKm &&
    snapshot.video?.thumbnailUrl === next.video?.thumbnailUrl &&
    snapshot.video?.channelTitle === next.video?.channelTitle;

  if (
    sameVideo &&
    snapshot.isPlaying === next.isPlaying &&
    snapshot.isBuffering === next.isBuffering &&
    Math.floor(snapshot.currentTime * 4) === Math.floor(next.currentTime * 4) &&
    Math.floor(snapshot.duration) === Math.floor(next.duration) &&
    snapshot.canPlayPrevious === next.canPlayPrevious &&
    snapshot.canPlayNext === next.canPlayNext &&
    snapshot.hasController === hasController
  ) {
    return;
  }
  snapshot = { ...next, hasController };
  emit();
}

export function clearPlaybackSnapshot(): void {
  activeHandlers = null;
  if (snapshot !== EMPTY_SNAPSHOT) {
    snapshot = EMPTY_SNAPSHOT;
    emit();
  }
}

export function triggerWidgetPlay(): boolean {
  if (!activeHandlers) return false;
  activeHandlers.play();
  return true;
}

export function triggerWidgetPause(): boolean {
  if (!activeHandlers) return false;
  activeHandlers.pause();
  return true;
}

export function triggerWidgetTogglePlayPause(): boolean {
  if (!activeHandlers) return false;
  activeHandlers.togglePlayPause();
  return true;
}

export function triggerWidgetPlayNext(): boolean {
  if (!activeHandlers) return false;
  activeHandlers.playNext();
  return true;
}

export function triggerWidgetPlayPrevious(): boolean {
  if (!activeHandlers) return false;
  activeHandlers.playPrevious();
  return true;
}

export function triggerWidgetSeekBy(deltaSeconds: number): boolean {
  if (!activeHandlers) return false;
  activeHandlers.seekBy(deltaSeconds);
  return true;
}

export function triggerWidgetSeekTo(targetSeconds: number): boolean {
  if (!activeHandlers) return false;
  activeHandlers.seekTo(targetSeconds);
  return true;
}

export function usePlaybackSnapshot(): PlaybackSnapshot {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => EMPTY_SNAPSHOT
  );
}
