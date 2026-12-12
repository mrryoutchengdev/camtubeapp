import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export type NativeMediaActionType =
  | 'play'
  | 'pause'
  | 'stop'
  | 'nexttrack'
  | 'previoustrack'
  | 'seekto'
  | 'seekbackward'
  | 'seekforward';

export interface NativeMediaActionEvent {
  action: NativeMediaActionType;
  seekTime?: number;
  seekOffset?: number;
}

export interface NativeMediaMetadataPayload {
  title: string;
  artist: string;
  album?: string;
  artworkUrl?: string;
  duration?: number;
}

export interface NativePlaybackStatePayload {
  isPlaying: boolean;
  isBuffering?: boolean;
  position: number;
  duration: number;
  playbackRate: number;
  canPlayPrevious: boolean;
}

interface CamTubeMediaSessionPlugin {
  requestNotificationPermission(): Promise<void>;
  setBackgroundPlaybackEnabled(options: { enabled: boolean }): Promise<void>;
  updateMetadata(options: NativeMediaMetadataPayload): Promise<void>;
  updatePlaybackState(options: NativePlaybackStatePayload): Promise<void>;
  stopSession(): Promise<void>;
  addListener(
    eventName: 'mediaAction',
    listenerFunc: (event: NativeMediaActionEvent) => void
  ): Promise<PluginListenerHandle>;
}

const CamTubeMediaSession = registerPlugin<CamTubeMediaSessionPlugin>('CamTubeMediaSession');

export function isNativeAndroidMediaSessionAvailable(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function requestNativeNotificationPermission(): void {
  if (!isNativeAndroidMediaSessionAvailable()) return;
  void CamTubeMediaSession.requestNotificationPermission().catch(() => {});
}

export function setNativeBackgroundPlaybackEnabled(enabled: boolean): void {
  if (!isNativeAndroidMediaSessionAvailable()) return;
  void CamTubeMediaSession.setBackgroundPlaybackEnabled({ enabled }).catch(() => {});
}

export function syncNativeMediaMetadata(payload: NativeMediaMetadataPayload): void {
  if (!isNativeAndroidMediaSessionAvailable()) return;
  void CamTubeMediaSession.updateMetadata({
    title: payload.title || 'CamTubeApp',
    artist: payload.artist || '',
    album: payload.album || 'CamTubeApp',
    artworkUrl: payload.artworkUrl || '',
    duration: Number.isFinite(payload.duration) && (payload.duration ?? 0) > 0 ? payload.duration : 0,
  }).catch(() => {});
}

export function syncNativePlaybackState(payload: NativePlaybackStatePayload): void {
  if (!isNativeAndroidMediaSessionAvailable()) return;
  const safeDuration =
    Number.isFinite(payload.duration) && payload.duration > 0 ? payload.duration : 0;
  const safePosition = Math.max(
    0,
    safeDuration > 0
      ? Math.min(safeDuration, Number.isFinite(payload.position) ? payload.position : 0)
      : Number.isFinite(payload.position)
        ? payload.position
        : 0
  );
  const safeRate =
    Number.isFinite(payload.playbackRate) && payload.playbackRate > 0 ? payload.playbackRate : 1;

  void CamTubeMediaSession.updatePlaybackState({
    isPlaying: Boolean(payload.isPlaying),
    isBuffering: Boolean(payload.isBuffering),
    position: safePosition,
    duration: safeDuration,
    playbackRate: safeRate,
    canPlayPrevious: Boolean(payload.canPlayPrevious),
  }).catch(() => {});
}

export function stopNativeMediaSession(): void {
  if (!isNativeAndroidMediaSessionAvailable()) return;
  void CamTubeMediaSession.stopSession().catch(() => {});
}

export function addNativeMediaActionListener(
  callback: (event: NativeMediaActionEvent) => void
): () => void {
  if (!isNativeAndroidMediaSessionAvailable()) {
    return () => {};
  }

  let disposed = false;
  let handle: PluginListenerHandle | null = null;

  void CamTubeMediaSession.addListener('mediaAction', (event) => {
    if (!disposed) {
      callback(event);
    }
  })
    .then((resolved) => {
      if (disposed) {
        void resolved.remove();
      } else {
        handle = resolved;
      }
    })
    .catch(() => {});

  return () => {
    disposed = true;
    if (handle) {
      void handle.remove();
      handle = null;
    }
  };
}
