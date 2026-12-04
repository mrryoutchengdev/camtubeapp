import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Compass,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  Pause,
  Play,
  Radio,
  Search,
  Send,
  SkipBack,
  SkipForward,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { fetchKhmerTtsAudioBlob, sendKhmerVoiceAssistantPrompt } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import type {
  Language,
  VoiceAssistantAction,
  VoiceAssistantAppContext,
  VoiceAssistantPhase,
  VoiceAssistantTurn,
} from '../types.ts';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
}

interface SpeechRecognitionInstanceLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: ((this: SpeechRecognitionInstanceLike, ev: Event) => void) | null;
  onend: ((this: SpeechRecognitionInstanceLike, ev: Event) => void) | null;
  onerror: ((this: SpeechRecognitionInstanceLike, ev: SpeechRecognitionErrorEventLike) => void) | null;
  onresult: ((this: SpeechRecognitionInstanceLike, ev: SpeechRecognitionEventLike) => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstanceLike;

const SESSION_TURNS_KEY = 'camtube_khmer_ai_turns_v1';

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function findNativeKhmerVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;
  return (
    voices.find((v) => v.lang.toLowerCase().startsWith('km')) ||
    voices.find((v) => /khmer|cambodia/i.test(v.name)) ||
    null
  );
}

function loadPersistedTurns(): VoiceAssistantTurn[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.sessionStorage.getItem(SESSION_TURNS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is VoiceAssistantTurn =>
          Boolean(item && typeof item === 'object' && typeof item.text === 'string')
      )
      .slice(-20);
  } catch {
    return [];
  }
}

function formatActionLabel(action: VoiceAssistantAction, lang: Language): {
  icon: React.ReactNode;
  label: string;
} {
  if (action.type === 'search_content') {
    return {
      icon: <Search className="w-3 h-3 text-[#FF0000] shrink-0" />,
      label: action.autoPlayTopResult
        ? lang === 'km'
          ? `ចាក់: ${action.query}`
          : `Play: ${action.query}`
        : lang === 'km'
          ? `ស្វែងរក: ${action.query}`
          : `Search: ${action.query}`,
    };
  }
  if (action.type === 'control_media_playback') {
    switch (action.action) {
      case 'pause':
        return {
          icon: <Pause className="w-3 h-3 text-[#FF0000] shrink-0" />,
          label: lang === 'km' ? 'ផ្អាកវីដេអូ' : 'Paused playback',
        };
      case 'stop':
        return {
          icon: <Square className="w-3 h-3 text-[#FF0000] shrink-0" />,
          label: lang === 'km' ? 'បញ្ឈប់វីដេអូ' : 'Stopped playback',
        };
      case 'next':
        return {
          icon: <SkipForward className="w-3 h-3 text-[#FF0000] shrink-0" />,
          label: lang === 'km' ? 'វីដេអូបន្ទាប់' : 'Next video',
        };
      case 'previous':
        return {
          icon: <SkipBack className="w-3 h-3 text-[#FF0000] shrink-0" />,
          label: lang === 'km' ? 'វីដេអូមុន' : 'Previous video',
        };
      default:
        return {
          icon: <Play className="w-3 h-3 text-[#FF0000] shrink-0" />,
          label:
            action.action === 'play_video' && action.videoIndex
              ? lang === 'km'
                ? `ចាក់វីដេអូទី ${action.videoIndex}`
                : `Play video #${action.videoIndex}`
              : lang === 'km'
                ? 'ចាក់វីដេអូ'
                : 'Playing media',
        };
    }
  }
  const destLabels: Record<string, { km: string; en: string }> = {
    home: { km: 'ទំព័រដើម', en: 'Home' },
    shorts: { km: 'វីដេអូខ្លី', en: 'Shorts' },
    subscriptions: { km: 'ការជាវ', en: 'Subscriptions' },
    playlists: { km: 'បញ្ជីចាក់', en: 'Playlists' },
    settings: { km: 'ការកំណត់', en: 'Settings' },
    library: { km: 'បណ្ណាល័យ', en: 'Library' },
    back: { km: 'ត្រឡប់ក្រោយ', en: 'Back' },
  };
  const target = destLabels[action.destination] ?? { km: action.destination, en: action.destination };
  return {
    icon: <Compass className="w-3 h-3 text-[#FF0000] shrink-0" />,
    label: lang === 'km' ? `ទៅកាន់ ${target.km}` : `Go to ${target.en}`,
  };
}

interface KhmerVoiceAssistantModalProps {
  lang: Language;
  isOpen: boolean;
  isFullWatchOpen: boolean;
  hasActiveMiniPlayer: boolean;
  appContext: VoiceAssistantAppContext;
  onOpen: () => void;
  onClose: () => void;
  onExecuteAction: (action: VoiceAssistantAction) => void;
  onBeforeStartListening?: () => void;
}

const SAMPLE_PROMPTS_KM = [
  'ស្វែងរក និងចាក់ចម្រៀងវណ្ណដា',
  'ផ្អាកវីដេអូ ឬប្តូរទៅវីដេអូបន្ទាប់',
  'បើកទំព័រការជាវ ឬការកំណត់',
];

const SAMPLE_PROMPTS_EN = [
  'Search and play VannDa songs',
  'Pause video or skip to next',
  'Open Subscriptions or Settings',
];

export const KhmerVoiceAssistantModal: React.FC<KhmerVoiceAssistantModalProps> = ({
  lang,
  isOpen,
  isFullWatchOpen,
  hasActiveMiniPlayer,
  appContext,
  onOpen,
  onClose,
  onExecuteAction,
  onBeforeStartListening,
}) => {
  const copy = t(lang);
  const [speechLang, setSpeechLang] = useState<'km-KH' | 'en-US'>(lang === 'en' ? 'en-US' : 'km-KH');
  const [continuousMode, setContinuousMode] = useState<boolean>(false);
  const [phase, setPhase] = useState<VoiceAssistantPhase>('idle');
  const [muted, setMuted] = useState<boolean>(false);
  const [interimTranscript, setInterimTranscript] = useState<string>('');
  const [textInput, setTextInput] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [turns, setTurns] = useState<VoiceAssistantTurn[]>(() => loadPersistedTurns());

  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioObjectUrlRef = useRef<string | null>(null);
  const requestAbortRef = useRef<AbortController | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  const turnsRef = useRef<VoiceAssistantTurn[]>(turns);
  const mutedRef = useRef<boolean>(muted);
  const continuousModeRef = useRef<boolean>(continuousMode);
  const appContextRef = useRef<VoiceAssistantAppContext>(appContext);
  const phaseRef = useRef<VoiceAssistantPhase>(phase);
  const finalCapturedRef = useRef<string>('');
  const startListeningRef = useRef<() => void>(() => {});
  const onExecuteActionRef = useRef(onExecuteAction);

  const speechSupported = Boolean(getSpeechRecognitionCtor());

  useEffect(() => {
    turnsRef.current = turns;
    try {
      window.sessionStorage.setItem(SESSION_TURNS_KEY, JSON.stringify(turns.slice(-20)));
    } catch {
      // Ignore storage quota restrictions
    }
  }, [turns]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    continuousModeRef.current = continuousMode;
  }, [continuousMode]);

  useEffect(() => {
    appContextRef.current = appContext;
  }, [appContext]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    onExecuteActionRef.current = onExecuteAction;
  }, [onExecuteAction]);

  useEffect(() => {
    setSpeechLang(lang === 'en' ? 'en-US' : 'km-KH');
  }, [lang]);

  // Warm up browser speech synthesis voices list
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.getVoices();
    const handleVoicesChanged = () => {
      window.speechSynthesis.getVoices();
    };
    window.speechSynthesis.addEventListener?.('voiceschanged', handleVoicesChanged);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', handleVoicesChanged);
    };
  }, []);

  // Auto-scroll live transcript to latest entry
  useEffect(() => {
    if (isOpen) {
      transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [turns, interimTranscript, phase, isOpen]);

  const clearRestartTimer = useCallback(() => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  const scheduleContinuousResume = useCallback(
    (delayMs = 400) => {
      clearRestartTimer();
      if (!continuousModeRef.current) return;
      restartTimerRef.current = window.setTimeout(() => {
        restartTimerRef.current = null;
        if (
          continuousModeRef.current &&
          phaseRef.current === 'idle' &&
          !recognitionRef.current
        ) {
          startListeningRef.current();
        }
      }, delayMs);
    },
    [clearRestartTimer]
  );

  const stopSpeaking = useCallback(
    (resumeIfContinuous = false) => {
      if (ttsAbortRef.current) {
        ttsAbortRef.current.abort();
        ttsAbortRef.current = null;
      }
      if (audioRef.current) {
        try {
          audioRef.current.pause();
          audioRef.current.currentTime = 0;
        } catch {
          // Ignore audio element cleanup errors
        }
        audioRef.current = null;
      }
      if (audioObjectUrlRef.current) {
        URL.revokeObjectURL(audioObjectUrlRef.current);
        audioObjectUrlRef.current = null;
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore synthesis cancel errors
        }
      }
      setPhase((prev) => {
        const next = prev === 'speaking' ? 'idle' : prev;
        phaseRef.current = next;
        return next;
      });
      if (resumeIfContinuous && continuousModeRef.current) {
        scheduleContinuousResume(350);
      }
    },
    [scheduleContinuousResume]
  );

  const stopRecognition = useCallback(() => {
    clearRestartTimer();
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      rec.onstart = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        // Ignore abort errors
      }
    }
    setInterimTranscript('');
    setPhase((prev) => {
      const next = prev === 'listening' ? 'idle' : prev;
      phaseRef.current = next;
      return next;
    });
  }, [clearRestartTimer]);

  const finishSpeakingCycle = useCallback(() => {
    setPhase((prev) => {
      const next = prev === 'speaking' ? 'idle' : prev;
      phaseRef.current = next;
      return next;
    });
    if (continuousModeRef.current) {
      scheduleContinuousResume(420);
    }
  }, [scheduleContinuousResume]);

  const speakKhmerReply = useCallback(
    async (text: string) => {
      const clean = text.trim();
      if (!clean || mutedRef.current) {
        phaseRef.current = 'idle';
        setPhase('idle');
        if (continuousModeRef.current) {
          scheduleContinuousResume(350);
        }
        return;
      }

      stopSpeaking(false);
      phaseRef.current = 'speaking';
      setPhase('speaking');

      // 1. Prefer native Khmer browser voice when installed for instant zero-latency TTS
      const nativeKhmerVoice = findNativeKhmerVoice();
      if (nativeKhmerVoice && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          const utterance = new SpeechSynthesisUtterance(clean);
          utterance.lang = nativeKhmerVoice.lang || 'km-KH';
          utterance.voice = nativeKhmerVoice;
          utterance.rate = 0.98;
          utterance.onend = () => finishSpeakingCycle();
          utterance.onerror = () => finishSpeakingCycle();
          window.speechSynthesis.speak(utterance);
          return;
        } catch {
          // Fall through to server audio playback handler
        }
      }

      // 2. Audio playback handler using server-side Khmer TTS for browsers without local km-KH voice
      const controller = new AbortController();
      ttsAbortRef.current = controller;
      const wavBlob = await fetchKhmerTtsAudioBlob(clean, controller.signal);
      if (controller.signal.aborted || mutedRef.current) {
        finishSpeakingCycle();
        return;
      }

      if (wavBlob) {
        try {
          const objectUrl = URL.createObjectURL(wavBlob);
          audioObjectUrlRef.current = objectUrl;
          const audio = new Audio(objectUrl);
          audioRef.current = audio;
          audio.onended = () => {
            if (audioObjectUrlRef.current === objectUrl) {
              URL.revokeObjectURL(objectUrl);
              audioObjectUrlRef.current = null;
            }
            audioRef.current = null;
            finishSpeakingCycle();
          };
          audio.onerror = () => {
            if (audioObjectUrlRef.current === objectUrl) {
              URL.revokeObjectURL(objectUrl);
              audioObjectUrlRef.current = null;
            }
            audioRef.current = null;
            finishSpeakingCycle();
          };
          await audio.play();
          return;
        } catch {
          // Fall through to default Web Speech synthesis
        }
      }

      // 3. Final fallback: default Web Speech synthesis
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          const utterance = new SpeechSynthesisUtterance(clean);
          utterance.lang = 'km-KH';
          utterance.rate = 0.98;
          utterance.onend = () => finishSpeakingCycle();
          utterance.onerror = () => finishSpeakingCycle();
          window.speechSynthesis.speak(utterance);
          return;
        } catch {
          // Ignore synthesis failure
        }
      }

      finishSpeakingCycle();
    },
    [finishSpeakingCycle, scheduleContinuousResume, stopSpeaking]
  );

  const processUserPrompt = useCallback(
    async (rawText: string) => {
      const cleaned = rawText.normalize('NFC').trim();
      if (!cleaned) {
        if (continuousModeRef.current) {
          scheduleContinuousResume(350);
        }
        return;
      }

      stopSpeaking(false);
      setErrorMessage(null);
      setInterimTranscript('');

      const userTurn: VoiceAssistantTurn = {
        id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        role: 'user',
        text: cleaned,
        timestamp: new Date().toISOString(),
      };

      const historySnapshot = turnsRef.current.slice(-10).map((item) => ({
        role: item.role,
        text: item.text,
      }));

      setTurns((prev) => [...prev, userTurn]);
      phaseRef.current = 'thinking';
      setPhase('thinking');

      if (requestAbortRef.current) {
        requestAbortRef.current.abort();
      }
      const controller = new AbortController();
      requestAbortRef.current = controller;

      try {
        const result = await sendKhmerVoiceAssistantPrompt({
          transcript: cleaned,
          lang: speechLang === 'en-US' ? 'en' : 'km',
          history: historySnapshot,
          appContext: appContextRef.current,
          signal: controller.signal,
        });

        if (controller.signal.aborted) return;

        const executedActions = Array.isArray(result.actions) ? result.actions : [];

        const assistantTurn: VoiceAssistantTurn = {
          id: `a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          role: 'assistant',
          text: result.replyKhmer,
          searchQuery: result.searchQuery,
          actions: executedActions.length > 0 ? executedActions : undefined,
          timestamp: new Date().toISOString(),
        };

        setTurns((prev) => [...prev, assistantTurn]);

        // Autonomously execute all Gemini-invoked function calls on CamTube
        for (const action of executedActions) {
          onExecuteActionRef.current(action);
        }

        if (!mutedRef.current) {
          void speakKhmerReply(result.replyKhmer);
        } else {
          phaseRef.current = 'idle';
          setPhase('idle');
          if (continuousModeRef.current) {
            scheduleContinuousResume(400);
          }
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        const msg =
          err instanceof Error
            ? err.message
            : lang === 'km'
              ? 'មានបញ្ហាក្នុងការទាក់ទងទៅជំនួយការ AI។ សូមសាកល្បងម្តងទៀត។'
              : 'Could not reach AI Voice Assistant. Please try again.';
        setErrorMessage(msg);
        phaseRef.current = 'idle';
        setPhase('idle');
        if (continuousModeRef.current) {
          scheduleContinuousResume(1200);
        }
      } finally {
        if (requestAbortRef.current === controller) {
          requestAbortRef.current = null;
        }
      }
    },
    [lang, scheduleContinuousResume, speakKhmerReply, speechLang, stopSpeaking]
  );

  const startListening = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setErrorMessage(copy.voiceSearchUnsupported);
      setContinuousMode(false);
      continuousModeRef.current = false;
      return;
    }

    onBeforeStartListening?.();
    stopSpeaking(false);
    stopRecognition();
    setErrorMessage(null);
    finalCapturedRef.current = '';

    try {
      const recognition = new Ctor();
      recognition.lang = speechLang;
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        phaseRef.current = 'listening';
        setPhase('listening');
        setInterimTranscript('');
      };

      recognition.onresult = (event) => {
        let interimText = '';
        let finalText = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = result[0]?.transcript ?? '';
          if (result.isFinal) {
            finalText += text;
          } else {
            interimText += text;
          }
        }
        const preview = (finalText || interimText).trim();
        if (preview) {
          setInterimTranscript(preview);
        }
        if (finalText.trim()) {
          finalCapturedRef.current = finalText.trim();
        }
      };

      recognition.onerror = (event) => {
        const code = event.error;
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setErrorMessage(copy.voiceSearchDenied);
          setContinuousMode(false);
          continuousModeRef.current = false;
          phaseRef.current = 'idle';
          setPhase('idle');
          setInterimTranscript('');
          return;
        }
        if (code === 'no-speech') {
          if (!continuousModeRef.current) {
            setErrorMessage(copy.voiceSearchNoSpeech);
          }
          phaseRef.current = 'idle';
          setPhase('idle');
          setInterimTranscript('');
          return;
        }
        if (code !== 'aborted') {
          setErrorMessage(copy.voiceSearchError);
        }
        phaseRef.current = 'idle';
        setPhase('idle');
        setInterimTranscript('');
      };

      recognition.onend = () => {
        recognitionRef.current = null;
        const captured = finalCapturedRef.current.trim();
        finalCapturedRef.current = '';
        if (captured) {
          void processUserPrompt(captured);
        } else {
          setInterimTranscript('');
          setPhase((prev) => {
            const next = prev === 'listening' ? 'idle' : prev;
            phaseRef.current = next;
            return next;
          });
          if (continuousModeRef.current) {
            scheduleContinuousResume(500);
          }
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setErrorMessage(copy.voiceSearchError);
      phaseRef.current = 'idle';
      setPhase('idle');
    }
  }, [
    copy.voiceSearchDenied,
    copy.voiceSearchError,
    copy.voiceSearchNoSpeech,
    copy.voiceSearchUnsupported,
    onBeforeStartListening,
    processUserPrompt,
    scheduleContinuousResume,
    speechLang,
    stopRecognition,
    stopSpeaking,
  ]);

  startListeningRef.current = startListening;

  // Toggle global continuous listening ON/OFF instantly from anywhere in the app
  const handleToggleContinuousMode = useCallback(() => {
    if (continuousModeRef.current) {
      continuousModeRef.current = false;
      setContinuousMode(false);
      stopRecognition();
      stopSpeaking(false);
      setErrorMessage(null);
      return;
    }

    if (!speechSupported) {
      setErrorMessage(copy.voiceSearchUnsupported);
      onOpen();
      return;
    }

    continuousModeRef.current = true;
    setContinuousMode(true);
    setErrorMessage(null);
    startListening();
  }, [copy.voiceSearchUnsupported, onOpen, speechSupported, startListening, stopRecognition, stopSpeaking]);

  // Restart active listening smoothly when user switches speechLang while in continuous mode
  useEffect(() => {
    if (continuousModeRef.current && phaseRef.current === 'listening') {
      stopRecognition();
      scheduleContinuousResume(200);
    }
  }, [speechLang, scheduleContinuousResume, stopRecognition]);

  const handleMicButtonClick = () => {
    if (phase === 'listening') {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          stopRecognition();
        }
      } else {
        stopRecognition();
      }
      return;
    }
    if (phase === 'speaking') {
      stopSpeaking(false);
      startListening();
      return;
    }
    if (phase === 'thinking') {
      return;
    }
    startListening();
  };

  const handleToggleMute = () => {
    setMuted((prev) => {
      const next = !prev;
      mutedRef.current = next;
      if (next) {
        stopSpeaking(true);
      }
      return next;
    });
  };

  const handleTextSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = textInput.trim();
    if (!cleaned || phase === 'thinking') return;
    setTextInput('');
    stopRecognition();
    void processUserPrompt(cleaned);
  };

  // Minimizing/closing the drawer preserves continuous listening & dialogue context!
  const handleMinimizeModal = useCallback(() => {
    onClose();
  }, [onClose]);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      continuousModeRef.current = false;
      stopRecognition();
      stopSpeaking(false);
      if (requestAbortRef.current) {
        requestAbortRef.current.abort();
      }
    };
  }, [stopRecognition, stopSpeaking]);

  // Close drawer on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleMinimizeModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleMinimizeModal, isOpen]);

  const statusLabel =
    phase === 'listening'
      ? copy.aiVoiceListening
      : phase === 'thinking'
        ? copy.aiVoiceThinking
        : phase === 'speaking'
          ? copy.aiVoiceSpeaking
          : continuousMode
            ? lang === 'km'
              ? 'ស្តាប់បន្តបន្ទាប់កំពុងបើក'
              : 'Continuous listening on'
            : copy.aiVoiceReady;

  const samplePrompts = lang === 'km' ? SAMPLE_PROMPTS_KM : SAMPLE_PROMPTS_EN;
  const latestAssistantTurn = [...turns].reverse().find((item) => item.role === 'assistant');

  const floatingBottomClass = hasActiveMiniPlayer
    ? 'bottom-36 lg:bottom-24'
    : isFullWatchOpen
      ? 'bottom-5 lg:bottom-6'
      : 'bottom-18 lg:bottom-6';

  return (
    <>
      {/* Persistent Global Floating Voice Dock (always accessible across tabs & watch view) */}
      {!isOpen && (
        <div
          className={`fixed right-3 sm:right-5 z-40 flex flex-col items-end gap-2 ${floatingBottomClass}`}
        >
          {/* Compact live hands-free status chip while Continuous Listening or AI speech is active */}
          {(continuousMode || phase !== 'idle') && (
            <button
              type="button"
              onClick={onOpen}
              className="max-w-[82vw] sm:max-w-[300px] rounded-2xl bg-[#161616]/95 text-white border border-white/15 shadow-2xl px-3.5 py-2 flex items-center gap-2.5 text-left backdrop-blur-md cursor-pointer hover:bg-[#222222] transition-colors"
            >
              {phase === 'listening' ? (
                <span className="relative flex h-2.5 w-2.5 shrink-0">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#FF0000] opacity-80" />
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#FF0000]" />
                </span>
              ) : phase === 'thinking' ? (
                <Loader2 className="w-3.5 h-3.5 text-amber-400 animate-spin shrink-0" />
              ) : phase === 'speaking' ? (
                <Volume2 className="w-3.5 h-3.5 text-emerald-400 animate-pulse shrink-0" />
              ) : (
                <Radio className="w-3.5 h-3.5 text-[#FF0000] shrink-0" />
              )}
              <span className="text-xs font-medium truncate">
                {phase === 'listening' && interimTranscript
                  ? interimTranscript
                  : phase === 'speaking' && latestAssistantTurn
                    ? latestAssistantTurn.text
                    : statusLabel}
              </span>
            </button>
          )}

          {/* Dual Quick-Access Control Pill: Instant Global Continuous Listening Toggle + Open Widget */}
          <div className="inline-flex items-center gap-1.5 p-1 rounded-full bg-white/95 dark:bg-[#1A1A1A]/95 border border-[#E2E2E2] dark:border-[#333333] shadow-[0_10px_30px_rgba(0,0,0,0.22)] backdrop-blur-md">
            {/* Global Continuous Listening Instant Toggle */}
            <button
              type="button"
              role="switch"
              aria-checked={continuousMode}
              onClick={handleToggleContinuousMode}
              aria-label={
                continuousMode
                  ? lang === 'km'
                    ? 'បិទការស្តាប់ជាបន្តបន្ទាប់ AI'
                    : 'Stop continuous AI listening'
                  : lang === 'km'
                    ? 'បើកការស្តាប់ជាបន្តបន្ទាប់ AI'
                    : 'Start continuous AI listening'
              }
              title={
                continuousMode
                  ? lang === 'km'
                    ? 'បិទការស្តាប់បន្តបន្ទាប់'
                    : 'Deactivate continuous listening'
                  : lang === 'km'
                    ? 'បើកការស្តាប់បន្តបន្ទាប់ (Hands-free)'
                    : 'Activate continuous listening'
              }
              className={`relative inline-flex items-center justify-center w-11 h-11 rounded-full transition-all cursor-pointer ${
                continuousMode
                  ? 'bg-[#FF0000] text-white shadow-[0_0_0_4px_rgba(255,0,0,0.22)]'
                  : 'bg-[#F2F2F2] dark:bg-[#2A2A2A] text-[#0F0F0F] dark:text-[#F1F1F1] hover:bg-[#E5E5E5] dark:hover:bg-[#383838]'
              }`}
            >
              {continuousMode && phase === 'listening' && (
                <span className="absolute inset-0 rounded-full bg-[#FF0000] animate-ping opacity-35" />
              )}
              {phase === 'thinking' ? (
                <Loader2 className="w-5 h-5 animate-spin relative z-10" />
              ) : continuousMode ? (
                <Mic className="w-5 h-5 relative z-10" />
              ) : (
                <MicOff className="w-4.5 h-4.5 relative z-10" />
              )}
            </button>

            {/* Open Full Assistant Widget & Transcript */}
            <button
              type="button"
              onClick={onOpen}
              aria-label={copy.aiVoiceTitle}
              title={copy.aiVoiceTitle}
              className="inline-flex items-center gap-2 min-h-[44px] pl-2.5 pr-3.5 rounded-full bg-[#FF0000] hover:bg-[#D90000] active:scale-[0.98] text-white text-xs sm:text-sm font-semibold transition-all cursor-pointer"
            >
              <Sparkles className="w-4 h-4 shrink-0" />
              <span>{lang === 'km' ? 'ជំនួយការ AI' : 'AI Voice'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Floating / Bottom-Sheet Khmer AI Voice Assistant Widget */}
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={copy.aiVoiceTitle}
          className="fixed inset-0 sm:inset-auto sm:bottom-6 sm:right-6 z-50 flex items-end sm:items-end justify-center sm:justify-end bg-black/55 sm:bg-transparent backdrop-blur-[2px] sm:backdrop-blur-none"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              handleMinimizeModal();
            }
          }}
        >
          <div className="w-full sm:w-[420px] max-h-[86dvh] sm:max-h-[640px] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#181818] border-t sm:border border-[#E5E5E5] dark:border-[#2F2F2F] shadow-2xl overflow-hidden">
            {/* Mobile Drag Handle */}
            <div className="sm:hidden flex justify-center pt-2.5 pb-1">
              <span className="w-10 h-1 rounded-full bg-[#D9D9D9] dark:bg-[#3F3F3F]" />
            </div>

            {/* Header */}
            <div className="px-4 py-3 border-b border-[#E5E5E5] dark:border-[#2A2A2A] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-full bg-[#FF0000]/12 dark:bg-[#FF0000]/20 text-[#FF0000] flex items-center justify-center shrink-0">
                  <Sparkles className="w-4.5 h-4.5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm sm:text-base font-bold text-[#0F0F0F] dark:text-[#F1F1F1] truncate">
                    {copy.aiVoiceTitle}
                  </h2>
                  <p className="text-[11px] text-[#606060] dark:text-[#AAAAAA] truncate">
                    {copy.aiVoiceSubtitle}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {/* Input STT Language Switch (km-KH / en-US) */}
                <div
                  role="group"
                  aria-label={copy.aiVoiceInputLang}
                  className="inline-flex items-center rounded-full bg-[#F2F2F2] dark:bg-[#272727] p-0.5 text-[11px] font-semibold"
                >
                  <button
                    type="button"
                    onClick={() => setSpeechLang('km-KH')}
                    className={`min-h-[30px] px-2.5 rounded-full transition-colors cursor-pointer ${
                      speechLang === 'km-KH'
                        ? 'bg-[#0F0F0F] dark:bg-[#F1F1F1] text-white dark:text-[#0F0F0F]'
                        : 'text-[#606060] dark:text-[#AAAAAA] hover:text-[#0F0F0F] dark:hover:text-white'
                    }`}
                  >
                    ខ្មែរ
                  </button>
                  <button
                    type="button"
                    onClick={() => setSpeechLang('en-US')}
                    className={`min-h-[30px] px-2.5 rounded-full transition-colors cursor-pointer ${
                      speechLang === 'en-US'
                        ? 'bg-[#0F0F0F] dark:bg-[#F1F1F1] text-white dark:text-[#0F0F0F]'
                        : 'text-[#606060] dark:text-[#AAAAAA] hover:text-[#0F0F0F] dark:hover:text-white'
                    }`}
                  >
                    EN
                  </button>
                </div>

                {/* Mute / Unmute Voice Output Toggle */}
                <button
                  type="button"
                  onClick={handleToggleMute}
                  aria-label={muted ? copy.aiVoiceUnmute : copy.aiVoiceMute}
                  title={muted ? copy.aiVoiceUnmute : copy.aiVoiceMute}
                  className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                    muted
                      ? 'bg-[#F2F2F2] dark:bg-[#272727] text-[#606060] dark:text-[#AAAAAA]'
                      : 'bg-[#FF0000]/12 text-[#FF0000] hover:bg-[#FF0000]/20'
                  }`}
                >
                  {muted ? <VolumeX className="w-4.5 h-4.5" /> : <Volume2 className="w-4.5 h-4.5" />}
                </button>

                {/* Clear Transcript */}
                {turns.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      stopSpeaking(false);
                      setTurns([]);
                      setErrorMessage(null);
                    }}
                    aria-label={copy.aiVoiceClear}
                    title={copy.aiVoiceClear}
                    className="w-9 h-9 rounded-full flex items-center justify-center text-[#606060] dark:text-[#AAAAAA] hover:bg-[#F2F2F2] dark:hover:bg-[#272727] transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}

                {/* Minimize / Close Drawer */}
                <button
                  type="button"
                  onClick={handleMinimizeModal}
                  aria-label={lang === 'km' ? 'បង្រួម' : 'Minimize'}
                  className="w-9 h-9 rounded-full flex items-center justify-center text-[#606060] dark:text-[#AAAAAA] hover:bg-[#F2F2F2] dark:hover:bg-[#272727] transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Visual State & Continuous Listening Control Strip */}
            <div
              role="status"
              aria-live="polite"
              className={`px-4 py-2.5 border-b border-[#EFEFEF] dark:border-[#262626] flex items-center justify-between gap-2.5 transition-colors ${
                phase === 'listening'
                  ? 'bg-[#FF0000]/8 dark:bg-[#FF0000]/15'
                  : phase === 'thinking'
                    ? 'bg-amber-500/8 dark:bg-amber-500/12'
                    : phase === 'speaking'
                      ? 'bg-emerald-500/8 dark:bg-emerald-500/12'
                      : 'bg-[#FAFAFA] dark:bg-[#141414]'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {phase === 'listening' ? (
                  <span className="relative flex h-3 w-3 shrink-0">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#FF0000] opacity-75" />
                    <span className="relative inline-flex rounded-full h-3 w-3 bg-[#FF0000]" />
                  </span>
                ) : phase === 'thinking' ? (
                  <Loader2 className="w-4 h-4 text-amber-600 dark:text-amber-400 animate-spin shrink-0" />
                ) : phase === 'speaking' ? (
                  <span className="inline-flex items-end gap-0.5 h-3.5 shrink-0" aria-hidden="true">
                    <span className="w-0.5 h-2 rounded-full bg-emerald-600 dark:bg-emerald-400 animate-pulse" />
                    <span className="w-0.5 h-3.5 rounded-full bg-emerald-600 dark:bg-emerald-400 animate-bounce" />
                    <span className="w-0.5 h-2.5 rounded-full bg-emerald-600 dark:bg-emerald-400 animate-pulse" />
                  </span>
                ) : (
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                      continuousMode ? 'bg-[#FF0000]' : 'bg-[#CCCCCC] dark:bg-[#4A4A4A]'
                    }`}
                  />
                )}

                <span
                  className={`text-xs sm:text-sm font-semibold truncate ${
                    phase === 'listening'
                      ? 'text-[#D90000] dark:text-[#FF5555]'
                      : phase === 'thinking'
                        ? 'text-amber-700 dark:text-amber-300'
                        : phase === 'speaking'
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-[#606060] dark:text-[#AAAAAA]'
                  }`}
                >
                  {statusLabel}
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {phase === 'speaking' && (
                  <button
                    type="button"
                    onClick={() => stopSpeaking(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-600/15 hover:bg-emerald-600/25 text-emerald-700 dark:text-emerald-300 text-xs font-semibold cursor-pointer"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    <span>{copy.aiVoiceStopSpeaking}</span>
                  </button>
                )}

                {/* Continuous Listening Switch inside Widget */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={continuousMode}
                  onClick={handleToggleContinuousMode}
                  className={`inline-flex items-center gap-1.5 min-h-[30px] pl-2.5 pr-1.5 rounded-full text-[11px] font-semibold transition-colors cursor-pointer ${
                    continuousMode
                      ? 'bg-[#FF0000]/15 text-[#D90000] dark:text-[#FF6B6B] border border-[#FF0000]/30'
                      : 'bg-white dark:bg-[#242424] text-[#606060] dark:text-[#AAAAAA] border border-[#E0E0E0] dark:border-[#363636]'
                  }`}
                >
                  <span>{lang === 'km' ? 'ស្តាប់បន្ត' : 'Hands-free'}</span>
                  <span
                    aria-hidden="true"
                    className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                      continuousMode ? 'bg-[#FF0000]' : 'bg-[#CCCCCC] dark:bg-[#444444]'
                    }`}
                  >
                    <span
                      className={`inline-block h-3 w-3 rounded-full bg-white transition-transform ${
                        continuousMode ? 'translate-x-3.5' : 'translate-x-0.5'
                      }`}
                    />
                  </span>
                </button>
              </div>
            </div>

            {/* Live Transcript Conversation Area */}
            <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3 min-h-[220px]">
              {turns.length === 0 && !interimTranscript && (
                <div className="py-3 text-center space-y-3">
                  <p className="text-sm font-medium text-[#0F0F0F] dark:text-[#F1F1F1] leading-relaxed">
                    {copy.aiVoiceWelcome}
                  </p>
                  <div className="flex flex-col gap-2 pt-1">
                    {samplePrompts.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        disabled={phase === 'thinking'}
                        onClick={() => void processUserPrompt(prompt)}
                        className="w-full min-h-[40px] px-3.5 py-2 rounded-xl bg-[#F2F2F2] dark:bg-[#242424] hover:bg-[#E8E8E8] dark:hover:bg-[#303030] text-left text-xs sm:text-sm text-[#0F0F0F] dark:text-[#F1F1F1] transition-colors cursor-pointer flex items-center gap-2"
                      >
                        <MessageSquare className="w-3.5 h-3.5 text-[#FF0000] shrink-0" />
                        <span>“{prompt}”</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {turns.map((turn) => {
                const isUser = turn.role === 'user';
                const turnActions = turn.actions ?? [];
                return (
                  <div
                    key={turn.id}
                    className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} gap-1`}
                  >
                    <span className="text-[10px] font-medium text-[#606060] dark:text-[#AAAAAA] px-1">
                      {isUser ? copy.aiVoiceYou : copy.aiVoiceAssistantLabel}
                    </span>
                    <div
                      className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                        isUser
                          ? 'bg-[#FF0000] text-white rounded-br-md'
                          : 'bg-[#F2F2F2] dark:bg-[#252525] text-[#0F0F0F] dark:text-[#F1F1F1] rounded-bl-md'
                      }`}
                    >
                      <p className="whitespace-pre-wrap break-words">{turn.text}</p>

                      {!isUser && (
                        <div className="mt-2 pt-2 border-t border-black/8 dark:border-white/10 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              if (muted) {
                                setMuted(false);
                                mutedRef.current = false;
                              }
                              void speakKhmerReply(turn.text);
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#606060] dark:text-[#BBBBBB] hover:text-[#FF0000] dark:hover:text-[#FF6666] cursor-pointer"
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                            <span>{copy.aiVoiceReplay}</span>
                          </button>

                          {turnActions.map((act, idx) => {
                            const { icon, label } = formatActionLabel(act, lang);
                            return (
                              <button
                                key={`${turn.id}_act_${idx}`}
                                type="button"
                                onClick={() => onExecuteAction(act)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white dark:bg-[#181818] border border-[#E0E0E0] dark:border-[#3A3A3A] text-[11px] font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] hover:border-[#FF0000] transition-colors cursor-pointer"
                              >
                                {icon}
                                <span className="truncate max-w-[190px]">{label}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Live Streaming Interim User Transcript */}
              {phase === 'listening' && interimTranscript && (
                <div className="flex flex-col items-end gap-1">
                  <span className="text-[10px] font-medium text-[#FF0000] px-1">
                    {copy.aiVoiceListening}
                  </span>
                  <div className="max-w-[86%] rounded-2xl rounded-br-md px-3.5 py-2.5 text-sm bg-[#FF0000]/12 dark:bg-[#FF0000]/20 text-[#0F0F0F] dark:text-[#F1F1F1] border border-[#FF0000]/30 italic">
                    {interimTranscript}
                  </div>
                </div>
              )}

              {/* Thinking Skeleton Bubble */}
              {phase === 'thinking' && (
                <div className="flex flex-col items-start gap-1">
                  <span className="text-[10px] font-medium text-[#606060] dark:text-[#AAAAAA] px-1">
                    {copy.aiVoiceAssistantLabel}
                  </span>
                  <div className="rounded-2xl rounded-bl-md px-3.5 py-2.5 bg-[#F2F2F2] dark:bg-[#252525] inline-flex items-center gap-2 text-xs font-medium text-[#606060] dark:text-[#AAAAAA]">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF0000]" />
                    <span>{copy.aiVoiceThinking}</span>
                  </div>
                </div>
              )}

              {/* Real Error Banner */}
              {errorMessage && (
                <div
                  role="alert"
                  className="rounded-xl bg-[#CC0000]/10 dark:bg-[#FF4E45]/15 border border-[#CC0000]/25 px-3 py-2.5 flex items-start gap-2 text-xs text-[#B30000] dark:text-[#FF8A84]"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{errorMessage}</span>
                </div>
              )}

              <div ref={transcriptEndRef} />
            </div>

            {/* Bottom Controls: Voice Mic Orb + Compact Text Fallback */}
            <div className="p-3.5 border-t border-[#E5E5E5] dark:border-[#2A2A2A] bg-[#FAFAFA] dark:bg-[#141414] space-y-2.5 pb-safe">
              <div className="flex items-center gap-2">
                <form onSubmit={handleTextSubmit} className="flex-1 flex items-center gap-1.5">
                  <input
                    type="text"
                    value={textInput}
                    maxLength={500}
                    disabled={phase === 'thinking'}
                    onChange={(e) => setTextInput(e.target.value)}
                    placeholder={copy.aiVoiceTextPlaceholder}
                    className="flex-1 min-h-[44px] px-3.5 rounded-full bg-white dark:bg-[#212121] border border-[#DADADA] dark:border-[#363636] text-sm text-[#0F0F0F] dark:text-[#F1F1F1] placeholder:text-[#767676] outline-none focus:border-[#FF0000] transition-colors"
                  />
                  {textInput.trim().length > 0 && (
                    <button
                      type="submit"
                      disabled={phase === 'thinking'}
                      aria-label={copy.aiVoiceSend}
                      className="w-11 h-11 rounded-full bg-[#0F0F0F] dark:bg-[#F1F1F1] text-white dark:text-[#0F0F0F] flex items-center justify-center shrink-0 hover:opacity-90 disabled:opacity-40 cursor-pointer"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  )}
                </form>

                {/* Primary Push-to-Talk / Stop Microphone Button */}
                <button
                  type="button"
                  disabled={phase === 'thinking' || !speechSupported}
                  onClick={handleMicButtonClick}
                  aria-label={phase === 'listening' ? copy.voiceSearchStop : copy.aiVoiceTapMic}
                  title={
                    !speechSupported
                      ? copy.voiceSearchUnsupported
                      : phase === 'listening'
                        ? copy.voiceSearchStop
                        : copy.aiVoiceTapMic
                  }
                  className={`relative w-12 h-12 rounded-full flex items-center justify-center shrink-0 transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                    phase === 'listening'
                      ? 'bg-[#FF0000] text-white shadow-[0_0_0_6px_rgba(255,0,0,0.22)]'
                      : 'bg-[#FF0000] hover:bg-[#D90000] text-white shadow-md active:scale-95'
                  }`}
                >
                  {phase === 'listening' && (
                    <span className="absolute inset-0 rounded-full bg-[#FF0000] animate-ping opacity-35" />
                  )}
                  {phase === 'thinking' ? (
                    <Loader2 className="w-5 h-5 animate-spin relative z-10" />
                  ) : phase === 'listening' ? (
                    <Square className="w-4.5 h-4.5 fill-current relative z-10" />
                  ) : (
                    <Mic className="w-5 h-5 relative z-10" />
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
