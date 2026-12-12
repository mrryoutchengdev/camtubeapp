import { useCallback, useEffect, useRef } from 'react';
import {
  markAudioOriginFailed,
  resolveDirectAudioStream,
} from '../lib/audioResolver.ts';
import {
  addNativeMediaActionListener,
  isNativeAndroidMediaSessionAvailable,
  requestNativeNotificationPermission,
  setNativeBackgroundPlaybackEnabled,
  stopNativeMediaSession,
  syncNativeMediaMetadata,
  syncNativePlaybackState,
} from '../lib/nativeMediaSession.ts';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
}

interface NavigatorWithAudioSession extends Navigator {
  audioSession?: { type: string };
}

export interface BackgroundAudioControls {
  play: (seekToSeconds?: number) => Promise<boolean>;
  pause: () => void;
  resetForTrackSwitch: () => void;
  seekTo: (seconds: number) => void;
  setPlaybackRate: (rate: number) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getBufferedRatio: () => number;
  isReady: () => boolean;
}

export interface BackgroundMediaSessionOptions {
  enabled: boolean;
  videoId: string | null;
  audioUrl: string | null;
  nextVideoId?: string | null;
  nextAudioUrl?: string | null;
  isPlaying: boolean;
  isBuffering?: boolean;
  isUserPaused: () => boolean;
  title: string;
  artist: string;
  album?: string;
  artwork: MediaImage[];
  duration: number;
  currentTime: number;
  playbackRate: number;
  canPlayPrevious: boolean;
  onAudioActiveChange: (active: boolean) => void;
  onAudioTimeUpdate: (currentTime: number, duration: number) => void;
  onAudioBufferedChange?: (ratio: number) => void;
  onAudioBufferingChange?: (buffering: boolean) => void;
  onAudioEnded: () => void;
  onAudioError?: () => void;
  onPlaybackStateSync?: (playing: boolean) => void;
  onPlay: () => void;
  onPause: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onSeekBy: (deltaSeconds: number) => void;
  onSeekTo: (targetSeconds: number) => void;
  onVisibilityChange?: (hidden: boolean, audioActive: boolean) => void;
}

const RETRY_BACKOFF_MS = [900, 2200, 4500, 8000] as const;
const MAX_STALL_RECOVERY_ATTEMPTS = 4;

function setSessionAction(action: MediaSessionAction, handler: MediaSessionActionHandler | null) {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.setActionHandler(action, handler);
  } catch {
    // Ignore actions unsupported on a specific browser/OS (e.g. 'stop' on iOS Safari)
  }
}

function setMediaPlaybackState(state: MediaSessionPlaybackState) {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.playbackState = state;
  } catch {
    // Ignore
  }
}

function syncMediaPositionState(duration: number, position: number, playbackRate: number) {
  if (
    typeof navigator === 'undefined' ||
    !('mediaSession' in navigator) ||
    typeof navigator.mediaSession.setPositionState !== 'function'
  ) {
    return;
  }
  if (!Number.isFinite(duration) || duration <= 0) return;
  const safePos = Math.max(0, Math.min(duration, Number.isFinite(position) ? position : 0));
  const safeRate = Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
  try {
    navigator.mediaSession.setPositionState({
      duration,
      playbackRate: safeRate,
      position: safePos,
    });
  } catch {
    // Ignore invalid position state
  }
}

function computeBufferedRatio(el: HTMLAudioElement | null, fallbackDuration: number): number {
  if (!el) return 0;
  const dur =
    Number.isFinite(el.duration) && el.duration > 0 ? el.duration : fallbackDuration;
  if (!Number.isFinite(dur) || dur <= 0 || el.buffered.length === 0) return 0;
  try {
    const ct = Number.isFinite(el.currentTime) ? el.currentTime : 0;
    for (let i = 0; i < el.buffered.length; i += 1) {
      const start = el.buffered.start(i);
      const end = el.buffered.end(i);
      if (ct >= start - 0.5 && ct <= end + 0.5) {
        return Math.max(0, Math.min(1, end / dur));
      }
    }
    const lastEnd = el.buffered.end(el.buffered.length - 1);
    return Math.max(0, Math.min(1, lastEnd / dur));
  } catch {
    return 0;
  }
}

function buildRefreshProxyUrl(baseUrl: string, attempt: number): string {
  try {
    const parsed = new URL(baseUrl, window.location.origin);
    parsed.searchParams.set('refresh', '1');
    parsed.searchParams.set('retry', String(attempt));
    return parsed.toString();
  } catch {
    const sep = baseUrl.includes('?') ? '&' : '?';
    return `${baseUrl}${sep}refresh=1&retry=${attempt}`;
  }
}

/**
 * Streams real extracted audio directly through a standard HTML5 <audio> element
 * bound to the Web + Native Android Media Session API, with proactive next-track
 * preloading, automatic buffer-underrun & network-drop recovery, and strict
 * play/pause/buffering state synchronization.
 */
export function useBackgroundMediaSession(options: BackgroundMediaSessionOptions) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const audioActiveRef = useRef(false);
  const loadedTrackKeyRef = useRef<string | null>(null);
  const currentOriginRef = useRef<string | null>(null);
  const triedOriginsRef = useRef<Set<string>>(new Set());
  const failoverAttemptRef = useRef(0);
  const failoverInFlightRef = useRef(false);
  const recoveryTimerRef = useRef<number | null>(null);
  const recoveryAttemptRef = useRef(0);
  const loadGenerationRef = useRef(0);
  const programmaticPauseRef = useRef(false);
  const pendingSeekRef = useRef<number | null>(null);
  const lastAudioTimeRef = useRef(0);
  const lastAudioProgressAtRef = useRef(Date.now());
  const lastBufferedRatioRef = useRef(-1);
  const lastPositionSyncRef = useRef(0);
  const lastTimeUpdateEmitRef = useRef(0);
  const lastNativePositionSyncRef = useRef(0);
  const lastNativeSyncedPosValRef = useRef(-1);
  const warmedNextUrlRef = useRef<string | null>(null);

  const optsRef = useRef(options);
  optsRef.current = options;

  const clearRecoveryTimer = useCallback(() => {
    if (recoveryTimerRef.current !== null) {
      window.clearTimeout(recoveryTimerRef.current);
      recoveryTimerRef.current = null;
    }
  }, []);

  const setAudioActive = useCallback((next: boolean) => {
    if (audioActiveRef.current !== next) {
      audioActiveRef.current = next;
      optsRef.current.onAudioActiveChange(next);
    }
  }, []);

  // Declare iOS 16.4+ playback audio session so <audio> plays on lock screen & mute switch
  useEffect(() => {
    try {
      const nav = navigator as NavigatorWithAudioSession;
      if (nav.audioSession) {
        nav.audioSession.type = 'playback';
      }
    } catch {
      // Ignore unsupported audioSession
    }
  }, []);

  const syncWakeLock = useCallback(async (hold: boolean) => {
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator) || !navigator.wakeLock) {
      return;
    }
    try {
      if (hold && !document.hidden) {
        if (!wakeLockRef.current || wakeLockRef.current.released) {
          wakeLockRef.current = await navigator.wakeLock.request('screen');
        }
      } else if (wakeLockRef.current && !wakeLockRef.current.released) {
        await wakeLockRef.current.release();
        wakeLockRef.current = null;
      }
    } catch {
      // Ignore Wake Lock restrictions
    }
  }, []);

  useEffect(() => {
    return () => {
      clearRecoveryTimer();
      void syncWakeLock(false);
    };
  }, [clearRecoveryTimer, syncWakeLock]);

  const applyAndPlaySource = useCallback(
    async (srcUrl: string, originTag: string, seekToSeconds?: number): Promise<boolean> => {
      const el = audioRef.current;
      if (!el || !optsRef.current.enabled) {
        setAudioActive(false);
        return false;
      }

      const gen = ++loadGenerationRef.current;
      clearRecoveryTimer();

      try {
        currentOriginRef.current = originTag;
        const changingSrc = el.getAttribute('src') !== srcUrl;
        if (changingSrc) {
          programmaticPauseRef.current = true;
          el.preload = 'auto';
          el.src = srcUrl;
          el.load();
          programmaticPauseRef.current = false;
        }
        el.muted = false;
        el.volume = 1;
        el.playbackRate = optsRef.current.playbackRate || 1;

        if (
          typeof seekToSeconds === 'number' &&
          Number.isFinite(seekToSeconds) &&
          seekToSeconds > 0.35
        ) {
          pendingSeekRef.current = seekToSeconds;
          if (el.readyState >= 1 && Math.abs(el.currentTime - seekToSeconds) > 0.35) {
            try {
              el.currentTime = seekToSeconds;
              pendingSeekRef.current = null;
            } catch {
              // Will align on loadedmetadata/canplay
            }
          }
        } else {
          pendingSeekRef.current = null;
        }

        await el.play();
        if (gen !== loadGenerationRef.current || !optsRef.current.enabled) {
          return false;
        }

        if (
          pendingSeekRef.current !== null &&
          Number.isFinite(pendingSeekRef.current) &&
          el.readyState >= 1
        ) {
          const target = pendingSeekRef.current;
          pendingSeekRef.current = null;
          if (Math.abs(el.currentTime - target) > 0.5) {
            try {
              el.currentTime = target;
            } catch {
              // Ignore seek error
            }
          }
        }

        recoveryAttemptRef.current = 0;
        lastAudioProgressAtRef.current = Date.now();
        lastAudioTimeRef.current = el.currentTime;
        setAudioActive(true);
        optsRef.current.onAudioBufferingChange?.(false);
        setMediaPlaybackState('playing');
        const dur =
          Number.isFinite(el.duration) && el.duration > 0 ? el.duration : optsRef.current.duration;
        syncMediaPositionState(dur, el.currentTime, el.playbackRate);
        void syncWakeLock(true);
        return true;
      } catch (err) {
        if (gen !== loadGenerationRef.current) {
          // Superseded by a newer track switch or explicit pause — never clobber active state
          return false;
        }
        const errName = err instanceof Error ? err.name : '';
        if (errName === 'AbortError') {
          return false;
        }
        setAudioActive(false);
        return false;
      }
    },
    [clearRecoveryTimer, setAudioActive, syncWakeLock]
  );

  // Automatically rotate to the next healthy public Piped / Invidious instance on failure
  const rotateToNextInstance = useCallback(
    async (resumeSeconds = 0): Promise<boolean> => {
      const videoId = optsRef.current.videoId;
      if (
        !videoId ||
        !optsRef.current.enabled ||
        optsRef.current.isUserPaused() ||
        optsRef.current.audioUrl?.startsWith('blob:') ||
        (typeof navigator !== 'undefined' && navigator.onLine === false)
      ) {
        return false;
      }
      if (failoverInFlightRef.current || failoverAttemptRef.current >= 4) {
        return false;
      }

      failoverInFlightRef.current = true;
      failoverAttemptRef.current += 1;
      try {
        if (currentOriginRef.current && currentOriginRef.current !== 'proxy') {
          triedOriginsRef.current.add(currentOriginRef.current);
          markAudioOriginFailed(currentOriginRef.current);
        }

        const nextCandidate = await resolveDirectAudioStream(videoId, triedOriginsRef.current);
        if (
          optsRef.current.videoId !== videoId ||
          !optsRef.current.enabled ||
          optsRef.current.isUserPaused()
        ) {
          return false;
        }
        if (!nextCandidate) {
          return false;
        }
        triedOriginsRef.current.add(nextCandidate.origin);
        return await applyAndPlaySource(nextCandidate.url, nextCandidate.origin, resumeSeconds);
      } finally {
        failoverInFlightRef.current = false;
      }
    },
    [applyAndPlaySource]
  );

  // Automatic exponential-backoff stream recovery on network drop, stall, or upstream 5xx/error
  const scheduleStreamRecovery = useCallback(
    (reason: 'stall' | 'error' | 'online') => {
      const el = audioRef.current;
      const videoId = optsRef.current.videoId;
      const baseAudioUrl = optsRef.current.audioUrl;
      if (!el || !videoId || !baseAudioUrl || !optsRef.current.enabled || optsRef.current.isUserPaused()) {
        return;
      }
      if (baseAudioUrl.startsWith('blob:')) {
        // Local IndexedDB media blob does not need remote network failover
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        optsRef.current.onAudioBufferingChange?.(true);
        return;
      }
      if (recoveryTimerRef.current !== null && reason !== 'online') {
        return;
      }

      clearRecoveryTimer();
      if (reason === 'online') {
        recoveryAttemptRef.current = 0;
        failoverAttemptRef.current = 0;
      }

      const attempt = recoveryAttemptRef.current;
      if (attempt >= MAX_STALL_RECOVERY_ATTEMPTS) {
        setAudioActive(false);
        optsRef.current.onAudioBufferingChange?.(false);
        optsRef.current.onAudioError?.();
        return;
      }

      const delayMs =
        reason === 'online'
          ? 250
          : RETRY_BACKOFF_MS[Math.min(attempt, RETRY_BACKOFF_MS.length - 1)];

      optsRef.current.onAudioBufferingChange?.(true);
      recoveryTimerRef.current = window.setTimeout(() => {
        recoveryTimerRef.current = null;
        const currentEl = audioRef.current;
        if (
          !currentEl ||
          !optsRef.current.enabled ||
          optsRef.current.videoId !== videoId ||
          optsRef.current.isUserPaused()
        ) {
          return;
        }

        const resumePos =
          Number.isFinite(currentEl.currentTime) && currentEl.currentTime > 0.5
            ? currentEl.currentTime
            : optsRef.current.currentTime > 0.5
              ? optsRef.current.currentTime
              : 0;

        recoveryAttemptRef.current += 1;

        void (async () => {
          // Attempt 1: try fresh server proxy resolution first (uses parallel Innertube/Piped/Invidious)
          if (attempt === 0 || reason === 'online') {
            const refreshedProxyUrl = buildRefreshProxyUrl(baseAudioUrl, recoveryAttemptRef.current);
            const ok = await applyAndPlaySource(refreshedProxyUrl, 'proxy', resumePos);
            if (ok) return;
          }

          // Subsequent attempts: rotate directly through client-side Piped/Invidious mirrors
          const rotated = await rotateToNextInstance(resumePos);
          if (rotated) return;

          // Final fallback: retry server proxy with force refresh before escalating
          const retryUrl = buildRefreshProxyUrl(baseAudioUrl, recoveryAttemptRef.current + 10);
          const recovered = await applyAndPlaySource(retryUrl, 'proxy', resumePos);
          if (!recovered && recoveryAttemptRef.current >= MAX_STALL_RECOVERY_ATTEMPTS) {
            setAudioActive(false);
            optsRef.current.onAudioBufferingChange?.(false);
            optsRef.current.onAudioError?.();
          }
        })();
      }, delayMs);
    },
    [applyAndPlaySource, clearRecoveryTimer, rotateToNextInstance, setAudioActive]
  );

  const play = useCallback(
    async (seekToSeconds?: number): Promise<boolean> => {
      const el = audioRef.current;
      if (!el || !optsRef.current.enabled || !optsRef.current.audioUrl) {
        setAudioActive(false);
        return false;
      }

      setMediaPlaybackState('playing');
      const activeSrc = el.getAttribute('src') || optsRef.current.audioUrl;
      const originTag = currentOriginRef.current || 'proxy';
      const ok = await applyAndPlaySource(activeSrc, originTag, seekToSeconds);
      if (ok) return true;

      if (el.error) {
        return await rotateToNextInstance(seekToSeconds ?? 0);
      }
      return false;
    },
    [applyAndPlaySource, rotateToNextInstance, setAudioActive]
  );

  const pause = useCallback(() => {
    loadGenerationRef.current += 1;
    clearRecoveryTimer();
    const el = audioRef.current;
    if (el) {
      programmaticPauseRef.current = true;
      el.pause();
      programmaticPauseRef.current = false;
    }
    setMediaPlaybackState('paused');
    if (el) {
      const dur =
        Number.isFinite(el.duration) && el.duration > 0 ? el.duration : optsRef.current.duration;
      syncMediaPositionState(dur, el.currentTime, el.playbackRate);
    }
    void syncWakeLock(false);
  }, [clearRecoveryTimer, syncWakeLock]);

  // Cleanly reset <audio> when switching tracks WITHOUT emitting a spurious pause event to the new video
  const resetForTrackSwitch = useCallback(() => {
    loadGenerationRef.current += 1;
    clearRecoveryTimer();
    pendingSeekRef.current = null;
    recoveryAttemptRef.current = 0;
    failoverAttemptRef.current = 0;
    const el = audioRef.current;
    if (el) {
      programmaticPauseRef.current = true;
      el.pause();
      programmaticPauseRef.current = false;
    }
    setAudioActive(false);
  }, [clearRecoveryTimer, setAudioActive]);

  const seekTo = useCallback((seconds: number) => {
    const el = audioRef.current;
    if (!el || !Number.isFinite(seconds)) return;
    try {
      const dur =
        Number.isFinite(el.duration) && el.duration > 0 ? el.duration : optsRef.current.duration;
      const clamped = Math.max(0, Math.min(dur > 0 ? dur : seconds, seconds));
      if (el.readyState >= 1) {
        el.currentTime = clamped;
        pendingSeekRef.current = null;
      } else {
        pendingSeekRef.current = clamped;
      }
      lastAudioTimeRef.current = clamped;
      lastAudioProgressAtRef.current = Date.now();
      syncMediaPositionState(dur, clamped, el.playbackRate);
    } catch {
      pendingSeekRef.current = seconds;
    }
  }, []);

  const setPlaybackRate = useCallback((rate: number) => {
    const el = audioRef.current;
    if (el && Number.isFinite(rate) && rate > 0) {
      const clamped = Math.max(0.25, Math.min(4, rate));
      if (Math.abs(el.playbackRate - clamped) > 0.001) {
        el.playbackRate = clamped;
      }
      const dur =
        Number.isFinite(el.duration) && el.duration > 0 ? el.duration : optsRef.current.duration;
      syncMediaPositionState(dur, el.currentTime, clamped);
    }
  }, []);

  const controlsRef = useRef<BackgroundAudioControls>({
    play,
    pause,
    resetForTrackSwitch,
    seekTo,
    setPlaybackRate,
    getCurrentTime: () => audioRef.current?.currentTime ?? 0,
    getDuration: () => {
      const d = audioRef.current?.duration ?? 0;
      return Number.isFinite(d) && d > 0 ? d : 0;
    },
    getBufferedRatio: () => computeBufferedRatio(audioRef.current, optsRef.current.duration),
    isReady: () => audioActiveRef.current,
  });
  controlsRef.current.play = play;
  controlsRef.current.pause = pause;
  controlsRef.current.resetForTrackSwitch = resetForTrackSwitch;
  controlsRef.current.seekTo = seekTo;
  controlsRef.current.setPlaybackRate = setPlaybackRate;
  controlsRef.current.getBufferedRatio = () =>
    computeBufferedRatio(audioRef.current, optsRef.current.duration);

  // Load new real audio stream whenever track changes or background audio is toggled
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;

    if (!options.enabled || !options.audioUrl || !options.videoId) {
      loadGenerationRef.current += 1;
      clearRecoveryTimer();
      programmaticPauseRef.current = true;
      el.pause();
      el.removeAttribute('src');
      el.load();
      programmaticPauseRef.current = false;
      loadedTrackKeyRef.current = null;
      currentOriginRef.current = null;
      triedOriginsRef.current = new Set();
      failoverAttemptRef.current = 0;
      recoveryAttemptRef.current = 0;
      pendingSeekRef.current = null;
      lastBufferedRatioRef.current = -1;
      setAudioActive(false);
      return;
    }

    const trackKey = `${options.videoId}|${options.audioUrl}`;
    if (loadedTrackKeyRef.current !== trackKey) {
      const isLocalBlob = options.audioUrl.startsWith('blob:');
      const wasLoaded = loadedTrackKeyRef.current !== null;
      loadedTrackKeyRef.current = trackKey;
      currentOriginRef.current = isLocalBlob ? 'offline-blob' : 'proxy';
      triedOriginsRef.current = new Set();
      failoverAttemptRef.current = 0;
      recoveryAttemptRef.current = 0;
      pendingSeekRef.current = null;
      lastBufferedRatioRef.current = -1;
      lastAudioProgressAtRef.current = Date.now();
      clearRecoveryTimer();
      setAudioActive(false);

      programmaticPauseRef.current = true;
      el.preload = 'auto';
      el.src = options.audioUrl;
      el.playbackRate = optsRef.current.playbackRate || 1;
      el.muted = false;
      el.volume = 1;
      el.load();
      programmaticPauseRef.current = false;

      if (!optsRef.current.isUserPaused()) {
        const resumeAt = !wasLoaded && optsRef.current.currentTime > 0.5 ? optsRef.current.currentTime : 0;
        setMediaPlaybackState('playing');
        const expectedTrackKey = trackKey;
        void applyAndPlaySource(
          options.audioUrl,
          isLocalBlob ? 'offline-blob' : 'proxy',
          resumeAt
        ).then((ok) => {
          if (
            ok ||
            isLocalBlob ||
            loadedTrackKeyRef.current !== expectedTrackKey ||
            !optsRef.current.enabled ||
            optsRef.current.isUserPaused()
          ) {
            return;
          }
          // Immediate mirror rotation on lock-screen/background track switch if primary proxy failed
          void rotateToNextInstance(resumeAt).then((rotated) => {
            if (
              !rotated &&
              loadedTrackKeyRef.current === expectedTrackKey &&
              optsRef.current.enabled &&
              !optsRef.current.isUserPaused()
            ) {
              scheduleStreamRecovery('error');
            }
          });
        });
      }
    }
  }, [
    options.audioUrl,
    options.enabled,
    options.videoId,
    applyAndPlaySource,
    clearRecoveryTimer,
    rotateToNextInstance,
    scheduleStreamRecovery,
    setAudioActive,
  ]);

  // Proactive next-track audio warm-up so transitions have near-zero buffering delay
  useEffect(() => {
    const nextUrl = options.nextAudioUrl;
    if (
      !options.enabled ||
      !options.isPlaying ||
      !nextUrl ||
      nextUrl.startsWith('blob:') ||
      warmedNextUrlRef.current === nextUrl ||
      (typeof navigator !== 'undefined' && navigator.onLine === false)
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (!optsRef.current.enabled || optsRef.current.isUserPaused()) return;
      warmedNextUrlRef.current = nextUrl;
      void fetch(nextUrl, { method: 'HEAD', cache: 'no-store' }).catch(() => {});
    }, 2800);
    return () => window.clearTimeout(timer);
  }, [options.enabled, options.isPlaying, options.nextAudioUrl, options.nextVideoId]);

  // Keep playbackRate synced to <audio>
  useEffect(() => {
    setPlaybackRate(options.playbackRate);
  }, [options.playbackRate, setPlaybackRate]);

  // Bind native HTML5 <audio> events (buffering, progress, stall recovery, network reconnect, ended)
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;

    const emitBuffered = () => {
      if (!audioActiveRef.current) return;
      const ratio = computeBufferedRatio(el, optsRef.current.duration);
      if (lastBufferedRatioRef.current < 0 || Math.abs(ratio - lastBufferedRatioRef.current) >= 0.02) {
        lastBufferedRatioRef.current = ratio;
        optsRef.current.onAudioBufferedChange?.(ratio);
      }
    };

    const onLoadedMetadata = () => {
      if (pendingSeekRef.current !== null && Number.isFinite(pendingSeekRef.current)) {
        const target = pendingSeekRef.current;
        pendingSeekRef.current = null;
        try {
          const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : target;
          el.currentTime = Math.max(0, Math.min(dur, target));
        } catch {
          // Ignore seek error
        }
      }
      emitBuffered();
    };

    const onPlaying = () => {
      if (!optsRef.current.enabled) return;
      clearRecoveryTimer();
      recoveryAttemptRef.current = 0;
      lastAudioProgressAtRef.current = Date.now();
      lastAudioTimeRef.current = el.currentTime;
      setAudioActive(true);
      optsRef.current.onAudioBufferingChange?.(false);
      setMediaPlaybackState('playing');
      optsRef.current.onPlaybackStateSync?.(true);
      emitBuffered();
    };

    const onCanPlay = () => {
      emitBuffered();
      if (
        optsRef.current.enabled &&
        !optsRef.current.isUserPaused() &&
        !el.ended &&
        el.paused &&
        !programmaticPauseRef.current
      ) {
        void el.play().catch(() => {});
      }
    };

    const onWaiting = () => {
      if (!optsRef.current.enabled || optsRef.current.isUserPaused() || el.ended) return;
      if (audioActiveRef.current) {
        optsRef.current.onAudioBufferingChange?.(true);
      }
    };

    const onPause = () => {
      if (el.ended || programmaticPauseRef.current) return;
      // On screen lock or background execution, resist involuntary OS pause unless user explicitly pressed Pause
      if (
        document.hidden &&
        optsRef.current.enabled &&
        !optsRef.current.isUserPaused() &&
        optsRef.current.audioUrl
      ) {
        setMediaPlaybackState('playing');
        void el.play().catch(() => {
          setMediaPlaybackState('paused');
          optsRef.current.onPlaybackStateSync?.(false);
        });
        return;
      }
      // If paused involuntarily due to a buffer underrun while user intends playback, recover instead of pausing UI
      if (
        optsRef.current.enabled &&
        !optsRef.current.isUserPaused() &&
        el.readyState < 3 &&
        el.networkState !== HTMLMediaElement.NETWORK_NO_SOURCE
      ) {
        scheduleStreamRecovery('stall');
        return;
      }
      // Keep Media Session & app UI strictly synchronized on genuine pause (lock screen / Bluetooth / headphone unplug / audio focus loss)
      setMediaPlaybackState('paused');
      if (audioActiveRef.current) {
        optsRef.current.onPlaybackStateSync?.(false);
      }
    };

    const onStalled = () => {
      if (
        optsRef.current.enabled &&
        !optsRef.current.isUserPaused() &&
        !el.ended &&
        el.readyState < 3
      ) {
        optsRef.current.onAudioBufferingChange?.(true);
        void el.play().catch(() => {});
        scheduleStreamRecovery('stall');
      }
    };

    const onProgress = () => {
      emitBuffered();
    };

    const onTimeUpdate = () => {
      if (!audioActiveRef.current) return;
      const ct = el.currentTime;
      if (Math.abs(ct - lastAudioTimeRef.current) > 0.05) {
        lastAudioTimeRef.current = ct;
        lastAudioProgressAtRef.current = Date.now();
        recoveryAttemptRef.current = 0;
        clearRecoveryTimer();
        optsRef.current.onAudioBufferingChange?.(false);
      }
      const now = Date.now();
      const minGapMs = document.hidden ? 2000 : 1000;
      if (now - lastTimeUpdateEmitRef.current < minGapMs) return;
      lastTimeUpdateEmitRef.current = now;
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
      optsRef.current.onAudioTimeUpdate(ct, dur);
      emitBuffered();
    };

    const onEnded = () => {
      if (!optsRef.current.enabled) return;
      clearRecoveryTimer();
      setMediaPlaybackState('playing');
      optsRef.current.onAudioEnded();
    };

    const onError = () => {
      if (!optsRef.current.enabled || !optsRef.current.videoId || programmaticPauseRef.current) {
        return;
      }
      scheduleStreamRecovery('error');
    };

    const onOnline = () => {
      if (
        !optsRef.current.enabled ||
        !optsRef.current.videoId ||
        optsRef.current.isUserPaused() ||
        el.ended
      ) {
        return;
      }
      if (el.paused || el.readyState < 3 || el.error) {
        scheduleStreamRecovery('online');
      }
    };

    el.addEventListener('loadedmetadata', onLoadedMetadata);
    el.addEventListener('playing', onPlaying);
    el.addEventListener('canplay', onCanPlay);
    el.addEventListener('canplaythrough', onCanPlay);
    el.addEventListener('waiting', onWaiting);
    el.addEventListener('pause', onPause);
    el.addEventListener('stalled', onStalled);
    el.addEventListener('progress', onProgress);
    el.addEventListener('timeupdate', onTimeUpdate);
    el.addEventListener('ended', onEnded);
    el.addEventListener('error', onError);
    window.addEventListener('online', onOnline);

    // Lightweight buffer-underrun & frozen-clock watchdog (catches silent network stalls)
    const stallWatchdog = window.setInterval(() => {
      if (
        !optsRef.current.enabled ||
        !audioActiveRef.current ||
        optsRef.current.isUserPaused() ||
        el.ended ||
        programmaticPauseRef.current
      ) {
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return;
      }
      const now = Date.now();
      const ct = el.currentTime;
      if (Math.abs(ct - lastAudioTimeRef.current) > 0.05) {
        lastAudioTimeRef.current = ct;
        lastAudioProgressAtRef.current = now;
        return;
      }
      const stalledForMs = now - lastAudioProgressAtRef.current;
      if (stalledForMs >= 4500 && (el.readyState < 3 || !el.paused)) {
        // First nudge playback gently if buffer actually exists ahead
        if (el.readyState >= 3 && el.paused) {
          void el.play().catch(() => scheduleStreamRecovery('stall'));
        } else {
          scheduleStreamRecovery('stall');
        }
      }
    }, 2000);

    return () => {
      window.clearInterval(stallWatchdog);
      el.removeEventListener('loadedmetadata', onLoadedMetadata);
      el.removeEventListener('playing', onPlaying);
      el.removeEventListener('canplay', onCanPlay);
      el.removeEventListener('canplaythrough', onCanPlay);
      el.removeEventListener('waiting', onWaiting);
      el.removeEventListener('pause', onPause);
      el.removeEventListener('stalled', onStalled);
      el.removeEventListener('progress', onProgress);
      el.removeEventListener('timeupdate', onTimeUpdate);
      el.removeEventListener('ended', onEnded);
      el.removeEventListener('error', onError);
      window.removeEventListener('online', onOnline);
    };
  }, [clearRecoveryTimer, scheduleStreamRecovery, setAudioActive]);

  // Unlock real <audio> stream on first user gesture if browser blocked initial autoplay
  useEffect(() => {
    const unlock = () => {
      if (
        optsRef.current.enabled &&
        optsRef.current.audioUrl &&
        !optsRef.current.isUserPaused() &&
        !audioActiveRef.current
      ) {
        void play(optsRef.current.currentTime > 0.5 ? optsRef.current.currentTime : undefined);
      }
    };
    window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
    window.addEventListener('touchstart', unlock, { capture: true, passive: true });
    window.addEventListener('click', unlock, { capture: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock, { capture: true });
      window.removeEventListener('touchstart', unlock, { capture: true });
      window.removeEventListener('click', unlock, { capture: true });
    };
  }, [play]);

  // 1. Media Session Metadata ONLY (never recreated on play/pause toggles!)
  useEffect(() => {
    const artworkList = options.artwork;
    const bestArtworkUrl =
      [...artworkList]
        .reverse()
        .find((item) => typeof item?.src === 'string' && /^https?:\/\//i.test(item.src))?.src || '';

    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: options.title,
          artist: options.artist,
          album: options.album ?? 'CamTubeApp',
          artwork: artworkList,
        });
      } catch {
        // Ignore partial MediaSession support
      }
    }

    // Mirror metadata + artwork bitmap URL to native Android MediaSessionCompat
    if (isNativeAndroidMediaSessionAvailable() && options.title) {
      syncNativeMediaMetadata({
        title: options.title,
        artist: options.artist,
        album: options.album ?? 'CamTubeApp',
        artworkUrl: bestArtworkUrl,
        duration: options.duration,
      });
    }
  }, [options.album, options.artist, options.artwork, options.title, options.videoId]);

  // 1b. Sync native Android background keep-alive preference & notification permission
  useEffect(() => {
    if (!isNativeAndroidMediaSessionAvailable()) return;
    setNativeBackgroundPlaybackEnabled(options.enabled);
    if (options.enabled && options.isPlaying) {
      requestNativeNotificationPermission();
    }
  }, [options.enabled, options.isPlaying]);

  // 1c. Shut down native Android MediaPlaybackService cleanly when player unmounts
  useEffect(() => {
    return () => {
      stopNativeMediaSession();
    };
  }, []);

  // 2. Media Session Action Handlers ONLY (registered once, never torn down on play/pause!)
  useEffect(() => {
    const hasWebMediaSession = typeof navigator !== 'undefined' && 'mediaSession' in navigator;

    if (hasWebMediaSession) {
      setSessionAction('play', () => {
        setMediaPlaybackState('playing');
        optsRef.current.onPlay();
      });
      setSessionAction('pause', () => {
        setMediaPlaybackState('paused');
        optsRef.current.onPause();
      });
      setSessionAction('stop', () => {
        setMediaPlaybackState('paused');
        optsRef.current.onPause();
      });
      setSessionAction('nexttrack', () => optsRef.current.onNext());
      setSessionAction('previoustrack', () => {
        if (optsRef.current.canPlayPrevious) {
          optsRef.current.onPrevious();
        } else {
          optsRef.current.onSeekTo(0);
        }
      });
      setSessionAction('seekbackward', (d) => optsRef.current.onSeekBy(-(d.seekOffset || 10)));
      setSessionAction('seekforward', (d) => optsRef.current.onSeekBy(d.seekOffset || 10));
      setSessionAction('seekto', (d) => {
        if (typeof d.seekTime === 'number') optsRef.current.onSeekTo(d.seekTime);
      });
    }

    // Bidirectional hardware/Bluetooth/lock-screen controls from native Android MediaSessionCompat
    const removeNativeListener = addNativeMediaActionListener((event) => {
      switch (event.action) {
        case 'play':
          setMediaPlaybackState('playing');
          optsRef.current.onPlay();
          break;
        case 'pause':
        case 'stop':
          setMediaPlaybackState('paused');
          optsRef.current.onPause();
          break;
        case 'nexttrack':
          optsRef.current.onNext();
          break;
        case 'previoustrack':
          if (optsRef.current.canPlayPrevious) {
            optsRef.current.onPrevious();
          } else {
            optsRef.current.onSeekTo(0);
          }
          break;
        case 'seekto':
          if (typeof event.seekTime === 'number' && Number.isFinite(event.seekTime)) {
            optsRef.current.onSeekTo(event.seekTime);
          }
          break;
        case 'seekforward':
          optsRef.current.onSeekBy(event.seekOffset || 10);
          break;
        case 'seekbackward':
          optsRef.current.onSeekBy(-(event.seekOffset || 10));
          break;
        default:
          break;
      }
    });

    return () => {
      removeNativeListener();
      if (hasWebMediaSession) {
        (
          [
            'play',
            'pause',
            'stop',
            'nexttrack',
            'previoustrack',
            'seekbackward',
            'seekforward',
            'seekto',
          ] as MediaSessionAction[]
        ).forEach((action) => setSessionAction(action, null));
      }
    };
  }, []);

  // 3. Media Session PlaybackState ONLY (instant 1:1 sync with app Play/Pause/Buffering & Track Switch without resetting controls!)
  useEffect(() => {
    const activePlayback = options.isPlaying || (Boolean(options.isBuffering) && !options.isUserPaused());
    setMediaPlaybackState(activePlayback ? 'playing' : 'paused');
    syncMediaPositionState(options.duration, options.currentTime, options.playbackRate);
    if (isNativeAndroidMediaSessionAvailable()) {
      lastNativePositionSyncRef.current = Date.now();
      lastNativeSyncedPosValRef.current = options.currentTime;
      syncNativePlaybackState({
        isPlaying: options.isPlaying,
        isBuffering: Boolean(options.isBuffering) && !options.isUserPaused(),
        position: options.currentTime,
        duration: options.duration,
        playbackRate: options.playbackRate,
        canPlayPrevious: true,
      });
    }
  }, [
    options.videoId,
    options.title,
    options.duration,
    options.isPlaying,
    options.isBuffering,
    options.canPlayPrevious,
    options.playbackRate,
  ]);

  // Keep lock-screen scrub bar synced via MediaSession setPositionState (~1.5s web, ~2.5s or seek jump native)
  useEffect(() => {
    if (options.duration <= 0 || options.currentTime < 0 || options.currentTime > options.duration) {
      return;
    }
    const now = Date.now();
    if (now - lastPositionSyncRef.current >= 1500) {
      lastPositionSyncRef.current = now;
      syncMediaPositionState(options.duration, options.currentTime, options.playbackRate);
    }

    if (isNativeAndroidMediaSessionAvailable()) {
      const jumped =
        lastNativeSyncedPosValRef.current < 0 ||
        Math.abs(options.currentTime - lastNativeSyncedPosValRef.current) > 2.2;
      if (jumped || now - lastNativePositionSyncRef.current >= 2500) {
        lastNativePositionSyncRef.current = now;
        lastNativeSyncedPosValRef.current = options.currentTime;
        syncNativePlaybackState({
          isPlaying: options.isPlaying,
          isBuffering: Boolean(options.isBuffering) && !options.isUserPaused(),
          position: options.currentTime,
          duration: options.duration,
          playbackRate: options.playbackRate,
          canPlayPrevious: options.canPlayPrevious,
        });
      }
    }
  }, [
    options.currentTime,
    options.duration,
    options.playbackRate,
    options.isPlaying,
    options.isBuffering,
    options.canPlayPrevious,
  ]);

  // Screen lock / unlock: NEVER pause <audio> on document.hidden; keep <audio>.play() & MediaSession synced
  useEffect(() => {
    const onVisibilityChange = (event: Event) => {
      if (document.hidden) {
        if (optsRef.current.enabled && !optsRef.current.isUserPaused()) {
          event.stopImmediatePropagation();
          const el = audioRef.current;
          if (el && optsRef.current.audioUrl) {
            el.muted = false;
            el.volume = 1;
            if (el.paused) {
              void el.play().catch(() => {});
            }
          }
          setMediaPlaybackState('playing');
          syncNativePlaybackState({
            isPlaying: true,
            isBuffering: Boolean(optsRef.current.isBuffering),
            position: optsRef.current.currentTime,
            duration: optsRef.current.duration,
            playbackRate: optsRef.current.playbackRate,
            canPlayPrevious: optsRef.current.canPlayPrevious,
          });
        } else {
          setMediaPlaybackState('paused');
        }
        optsRef.current.onVisibilityChange?.(true, audioActiveRef.current);
      } else {
        if (!optsRef.current.isUserPaused()) {
          void syncWakeLock(true);
        }
        // Reconcile lock-screen & app state when returning to foreground
        const el = audioRef.current;
        if (el && audioActiveRef.current) {
          const actuallyPlaying = !el.paused && !el.ended;
          if (!actuallyPlaying && !optsRef.current.isUserPaused() && el.readyState < 3) {
            // Still buffering — recover smoothly rather than flipping UI to paused
            scheduleStreamRecovery('stall');
          } else {
            setMediaPlaybackState(actuallyPlaying ? 'playing' : 'paused');
            syncNativePlaybackState({
              isPlaying: actuallyPlaying,
              isBuffering: false,
              position: el.currentTime,
              duration:
                Number.isFinite(el.duration) && el.duration > 0
                  ? el.duration
                  : optsRef.current.duration,
              playbackRate: el.playbackRate || optsRef.current.playbackRate,
              canPlayPrevious: optsRef.current.canPlayPrevious,
            });
            optsRef.current.onPlaybackStateSync?.(actuallyPlaying);
          }
        }
        optsRef.current.onVisibilityChange?.(false, audioActiveRef.current);
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange, { capture: true });
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange, { capture: true });
    };
  }, [scheduleStreamRecovery, syncWakeLock]);

  return { audioRef, controls: controlsRef };
}
