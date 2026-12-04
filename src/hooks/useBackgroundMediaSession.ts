import { useCallback, useEffect, useRef } from 'react';
import {
  markAudioOriginFailed,
  resolveDirectAudioStream,
} from '../lib/audioResolver.ts';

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
  seekTo: (seconds: number) => void;
  setPlaybackRate: (rate: number) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  isReady: () => boolean;
}

export interface BackgroundMediaSessionOptions {
  enabled: boolean;
  videoId: string | null;
  audioUrl: string | null;
  isPlaying: boolean;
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

/**
 * Streams real extracted audio directly through a standard HTML5 <audio> element
 * bound to the Media Session API, keeping lock-screen play/pause state strictly
 * synchronized without tearing down handlers or freezing during background playback.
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
  const lastPositionSyncRef = useRef(0);

  const optsRef = useRef(options);
  optsRef.current = options;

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
      void syncWakeLock(false);
    };
  }, [syncWakeLock]);

  const applyAndPlaySource = useCallback(
    async (srcUrl: string, originTag: string, seekToSeconds?: number): Promise<boolean> => {
      const el = audioRef.current;
      if (!el || !optsRef.current.enabled) {
        setAudioActive(false);
        return false;
      }
      try {
        currentOriginRef.current = originTag;
        if (el.getAttribute('src') !== srcUrl) {
          el.src = srcUrl;
          el.load();
        }
        el.muted = false;
        el.volume = 1;
        el.playbackRate = optsRef.current.playbackRate || 1;
        if (
          typeof seekToSeconds === 'number' &&
          Number.isFinite(seekToSeconds) &&
          seekToSeconds > 0 &&
          Math.abs(el.currentTime - seekToSeconds) > 0.35
        ) {
          try {
            el.currentTime = seekToSeconds;
          } catch {
            // Will align once metadata loads
          }
        }
        await el.play();
        setAudioActive(true);
        setMediaPlaybackState('playing');
        const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : optsRef.current.duration;
        syncMediaPositionState(dur, el.currentTime, el.playbackRate);
        void syncWakeLock(true);
        return true;
      } catch {
        setAudioActive(false);
        return false;
      }
    },
    [setAudioActive, syncWakeLock]
  );

  // Automatically rotate to the next healthy public Piped / Invidious instance on failure
  const rotateToNextInstance = useCallback(
    async (resumeSeconds = 0): Promise<boolean> => {
      const videoId = optsRef.current.videoId;
      if (!videoId || !optsRef.current.enabled || optsRef.current.isUserPaused()) {
        return false;
      }
      if (failoverInFlightRef.current || failoverAttemptRef.current >= 3) {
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
        if (optsRef.current.videoId !== videoId || !optsRef.current.enabled) {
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
    const el = audioRef.current;
    el?.pause();
    setMediaPlaybackState('paused');
    if (el) {
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : optsRef.current.duration;
      syncMediaPositionState(dur, el.currentTime, el.playbackRate);
    }
    void syncWakeLock(false);
  }, [syncWakeLock]);

  const seekTo = useCallback((seconds: number) => {
    const el = audioRef.current;
    if (!el || !Number.isFinite(seconds)) return;
    try {
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : optsRef.current.duration;
      const clamped = Math.max(0, Math.min(dur > 0 ? dur : seconds, seconds));
      el.currentTime = clamped;
      syncMediaPositionState(dur, clamped, el.playbackRate);
    } catch {
      // Ignore seek before metadata
    }
  }, []);

  const setPlaybackRate = useCallback((rate: number) => {
    const el = audioRef.current;
    if (el && Number.isFinite(rate) && rate > 0) {
      el.playbackRate = rate;
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : optsRef.current.duration;
      syncMediaPositionState(dur, el.currentTime, rate);
    }
  }, []);

  const controlsRef = useRef<BackgroundAudioControls>({
    play,
    pause,
    seekTo,
    setPlaybackRate,
    getCurrentTime: () => audioRef.current?.currentTime ?? 0,
    getDuration: () => {
      const d = audioRef.current?.duration ?? 0;
      return Number.isFinite(d) && d > 0 ? d : 0;
    },
    isReady: () => audioActiveRef.current,
  });
  controlsRef.current.play = play;
  controlsRef.current.pause = pause;
  controlsRef.current.seekTo = seekTo;
  controlsRef.current.setPlaybackRate = setPlaybackRate;

  // Load new real audio stream whenever track changes or background audio is toggled
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;

    if (!options.enabled || !options.audioUrl || !options.videoId) {
      el.pause();
      el.removeAttribute('src');
      el.load();
      loadedTrackKeyRef.current = null;
      currentOriginRef.current = null;
      triedOriginsRef.current = new Set();
      failoverAttemptRef.current = 0;
      setAudioActive(false);
      return;
    }

    const trackKey = `${options.videoId}|${options.audioUrl}`;
    if (loadedTrackKeyRef.current !== trackKey) {
      const wasLoaded = loadedTrackKeyRef.current !== null;
      loadedTrackKeyRef.current = trackKey;
      currentOriginRef.current = 'proxy';
      triedOriginsRef.current = new Set();
      failoverAttemptRef.current = 0;
      setAudioActive(false);

      el.src = options.audioUrl;
      el.playbackRate = optsRef.current.playbackRate || 1;
      el.muted = false;
      el.volume = 1;
      el.load();

      if (!optsRef.current.isUserPaused()) {
        const resumeAt = !wasLoaded && optsRef.current.currentTime > 0.5 ? optsRef.current.currentTime : 0;
        void applyAndPlaySource(options.audioUrl, 'proxy', resumeAt);
      }
    }
  }, [options.audioUrl, options.enabled, options.videoId, applyAndPlaySource, setAudioActive]);

  // Keep playbackRate synced to <audio>
  useEffect(() => {
    setPlaybackRate(options.playbackRate);
  }, [options.playbackRate, setPlaybackRate]);

  // Bind native HTML5 <audio> events (playing, pause, stalled, waiting, timeupdate, ended, error failover)
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;

    const onPlaying = () => {
      if (!optsRef.current.enabled) return;
      setAudioActive(true);
      setMediaPlaybackState('playing');
      optsRef.current.onPlaybackStateSync?.(true);
    };

    const onPause = () => {
      if (el.ended) return;
      // On screen lock, resist involuntary OS pause unless user explicitly pressed Pause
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
      // Keep Media Session & app UI strictly synchronized when paused (e.g. lock screen / Bluetooth / headphone unplug)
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
        void el.play().catch(() => {});
      }
    };

    const onTimeUpdate = () => {
      if (!audioActiveRef.current) return;
      const ct = el.currentTime;
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
      optsRef.current.onAudioTimeUpdate(ct, dur);
    };

    const onEnded = () => {
      if (!optsRef.current.enabled) return;
      setMediaPlaybackState('playing');
      optsRef.current.onAudioEnded();
    };

    const onError = () => {
      if (!optsRef.current.enabled || !optsRef.current.videoId) return;
      const resumePos = Number.isFinite(el.currentTime) && el.currentTime > 1 ? el.currentTime : 0;

      void rotateToNextInstance(resumePos).then((recovered) => {
        if (!recovered) {
          setAudioActive(false);
          optsRef.current.onAudioError?.();
        }
      });
    };

    el.addEventListener('playing', onPlaying);
    el.addEventListener('pause', onPause);
    el.addEventListener('stalled', onStalled);
    el.addEventListener('timeupdate', onTimeUpdate);
    el.addEventListener('ended', onEnded);
    el.addEventListener('error', onError);
    return () => {
      el.removeEventListener('playing', onPlaying);
      el.removeEventListener('pause', onPause);
      el.removeEventListener('stalled', onStalled);
      el.removeEventListener('timeupdate', onTimeUpdate);
      el.removeEventListener('ended', onEnded);
      el.removeEventListener('error', onError);
    };
  }, [rotateToNextInstance, setAudioActive]);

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
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: options.title,
        artist: options.artist,
        album: options.album ?? 'CamTube',
        artwork: options.artwork,
      });
    } catch {
      // Ignore partial MediaSession support
    }
  }, [options.album, options.artist, options.artwork, options.title]);

  // 2. Media Session Action Handlers ONLY (registered once, never torn down on play/pause!)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;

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
    setSessionAction(
      'previoustrack',
      options.canPlayPrevious ? () => optsRef.current.onPrevious() : null
    );
    setSessionAction('seekbackward', (d) => optsRef.current.onSeekBy(-(d.seekOffset || 10)));
    setSessionAction('seekforward', (d) => optsRef.current.onSeekBy(d.seekOffset || 10));
    setSessionAction('seekto', (d) => {
      if (typeof d.seekTime === 'number') optsRef.current.onSeekTo(d.seekTime);
    });

    return () => {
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
    };
  }, [options.canPlayPrevious]);

  // 3. Media Session PlaybackState ONLY (instant 1:1 sync with app Play/Pause without resetting controls!)
  useEffect(() => {
    setMediaPlaybackState(options.isPlaying ? 'playing' : 'paused');
    syncMediaPositionState(options.duration, options.currentTime, options.playbackRate);
  }, [options.isPlaying]);

  // Keep lock-screen scrub bar synced via MediaSession setPositionState (~1Hz)
  useEffect(() => {
    if (options.duration <= 0 || options.currentTime < 0 || options.currentTime > options.duration) {
      return;
    }
    const now = Date.now();
    if (now - lastPositionSyncRef.current < 900) return;
    lastPositionSyncRef.current = now;
    syncMediaPositionState(options.duration, options.currentTime, options.playbackRate);
  }, [options.currentTime, options.duration, options.playbackRate]);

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
          setMediaPlaybackState(actuallyPlaying ? 'playing' : 'paused');
          optsRef.current.onPlaybackStateSync?.(actuallyPlaying);
        }
        optsRef.current.onVisibilityChange?.(false, audioActiveRef.current);
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange, { capture: true });
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange, { capture: true });
    };
  }, [syncWakeLock]);

  return { audioRef, controls: controlsRef };
}
