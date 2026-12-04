import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  Mic,
  Search,
  Send,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { fetchKhmerTtsAudioBlob, sendKhmerVoiceAssistantPrompt } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import type { Language, VoiceAssistantPhase, VoiceAssistantTurn } from '../types.ts';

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

interface KhmerVoiceAssistantModalProps {
  lang: Language;
  isOpen: boolean;
  showLauncher: boolean;
  hasActiveMiniPlayer: boolean;
  onOpen: () => void;
  onClose: () => void;
  onSearchVideos: (query: string) => void;
}

const SAMPLE_PROMPTS_KM = [
  'ស្វែងរកចម្រៀងវណ្ណដាថ្មីៗ',
  'រករឿងកំប្លែងខ្មែរសើចសប្បាយ',
  'សួស្តី តើអ្នកអាចជួយអ្វីបានខ្លះ?',
];

const SAMPLE_PROMPTS_EN = [
  'Find VannDa Khmer songs',
  'Search Khmer comedy videos',
  'Hello! What can you help me with?',
];

export const KhmerVoiceAssistantModal: React.FC<KhmerVoiceAssistantModalProps> = ({
  lang,
  isOpen,
  showLauncher,
  hasActiveMiniPlayer,
  onOpen,
  onClose,
  onSearchVideos,
}) => {
  const copy = t(lang);
  const [speechLang, setSpeechLang] = useState<'km-KH' | 'en-US'>(lang === 'en' ? 'en-US' : 'km-KH');
  const [phase, setPhase] = useState<VoiceAssistantPhase>('idle');
  const [muted, setMuted] = useState<boolean>(false);
  const [interimTranscript, setInterimTranscript] = useState<string>('');
  const [textInput, setTextInput] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [turns, setTurns] = useState<VoiceAssistantTurn[]>([]);

  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioObjectUrlRef = useRef<string | null>(null);
  const requestAbortRef = useRef<AbortController | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const turnsRef = useRef<VoiceAssistantTurn[]>([]);
  const mutedRef = useRef<boolean>(muted);
  const finalCapturedRef = useRef<string>('');

  const speechSupported = Boolean(getSpeechRecognitionCtor());

  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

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

  const stopSpeaking = useCallback(() => {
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
    setPhase((prev) => (prev === 'speaking' ? 'idle' : prev));
  }, []);

  const stopRecognition = useCallback(() => {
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
    setPhase((prev) => (prev === 'listening' ? 'idle' : prev));
  }, []);

  const speakKhmerReply = useCallback(
    async (text: string) => {
      const clean = text.trim();
      if (!clean || mutedRef.current) {
        setPhase('idle');
        return;
      }

      stopSpeaking();
      setPhase('speaking');

      // 1. Prefer native Khmer browser voice when installed for instant zero-latency TTS
      const nativeKhmerVoice = findNativeKhmerVoice();
      if (nativeKhmerVoice && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          const utterance = new SpeechSynthesisUtterance(clean);
          utterance.lang = nativeKhmerVoice.lang || 'km-KH';
          utterance.voice = nativeKhmerVoice;
          utterance.rate = 0.98;
          utterance.onend = () => setPhase((prev) => (prev === 'speaking' ? 'idle' : prev));
          utterance.onerror = () => setPhase((prev) => (prev === 'speaking' ? 'idle' : prev));
          window.speechSynthesis.speak(utterance);
          return;
        } catch {
          // Fall through to server audio playback handler
        }
      }

      // 2. Audio playback handler using server-side Khmer TTS for browsers without a local km-KH voice
      const controller = new AbortController();
      ttsAbortRef.current = controller;
      const wavBlob = await fetchKhmerTtsAudioBlob(clean, controller.signal);
      if (controller.signal.aborted || mutedRef.current) {
        setPhase('idle');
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
            setPhase((prev) => (prev === 'speaking' ? 'idle' : prev));
          };
          audio.onerror = () => {
            if (audioObjectUrlRef.current === objectUrl) {
              URL.revokeObjectURL(objectUrl);
              audioObjectUrlRef.current = null;
            }
            audioRef.current = null;
            setPhase((prev) => (prev === 'speaking' ? 'idle' : prev));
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
          utterance.onend = () => setPhase((prev) => (prev === 'speaking' ? 'idle' : prev));
          utterance.onerror = () => setPhase((prev) => (prev === 'speaking' ? 'idle' : prev));
          window.speechSynthesis.speak(utterance);
          return;
        } catch {
          // Ignore synthesis failure
        }
      }

      setPhase('idle');
    },
    [stopSpeaking]
  );

  const processUserPrompt = useCallback(
    async (rawText: string) => {
      const cleaned = rawText.normalize('NFC').trim();
      if (!cleaned) return;

      stopSpeaking();
      setErrorMessage(null);
      setInterimTranscript('');

      const userTurn: VoiceAssistantTurn = {
        id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        role: 'user',
        text: cleaned,
        timestamp: new Date().toISOString(),
      };

      const historySnapshot = turnsRef.current.slice(-6).map((item) => ({
        role: item.role,
        text: item.text,
      }));

      setTurns((prev) => [...prev, userTurn]);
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
          signal: controller.signal,
        });

        if (controller.signal.aborted) return;

        const assistantTurn: VoiceAssistantTurn = {
          id: `a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          role: 'assistant',
          text: result.replyKhmer,
          searchQuery: result.searchQuery,
          timestamp: new Date().toISOString(),
        };

        setTurns((prev) => [...prev, assistantTurn]);

        if (result.searchQuery) {
          onSearchVideos(result.searchQuery);
        }

        if (!mutedRef.current) {
          void speakKhmerReply(result.replyKhmer);
        } else {
          setPhase('idle');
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
        setPhase('idle');
      } finally {
        if (requestAbortRef.current === controller) {
          requestAbortRef.current = null;
        }
      }
    },
    [lang, onSearchVideos, speakKhmerReply, speechLang, stopSpeaking]
  );

  const startListening = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setErrorMessage(copy.voiceSearchUnsupported);
      return;
    }

    stopSpeaking();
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
        } else if (code === 'no-speech') {
          setErrorMessage(copy.voiceSearchNoSpeech);
        } else if (code !== 'aborted') {
          setErrorMessage(copy.voiceSearchError);
        }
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
          setPhase((prev) => (prev === 'listening' ? 'idle' : prev));
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setErrorMessage(copy.voiceSearchError);
      setPhase('idle');
    }
  }, [
    copy.voiceSearchDenied,
    copy.voiceSearchError,
    copy.voiceSearchNoSpeech,
    copy.voiceSearchUnsupported,
    processUserPrompt,
    speechLang,
    stopRecognition,
    stopSpeaking,
  ]);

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
      stopSpeaking();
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
        stopSpeaking();
      }
      return next;
    });
  };

  const handleTextSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = textInput.trim();
    if (!cleaned || phase === 'thinking') return;
    setTextInput('');
    void processUserPrompt(cleaned);
  };

  const handleCloseModal = useCallback(() => {
    stopRecognition();
    stopSpeaking();
    if (requestAbortRef.current) {
      requestAbortRef.current.abort();
      requestAbortRef.current = null;
    }
    setPhase('idle');
    onClose();
  }, [onClose, stopRecognition, stopSpeaking]);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      stopRecognition();
      stopSpeaking();
      if (requestAbortRef.current) {
        requestAbortRef.current.abort();
      }
    };
  }, [stopRecognition, stopSpeaking]);

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleCloseModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleCloseModal, isOpen]);

  const statusLabel =
    phase === 'listening'
      ? copy.aiVoiceListening
      : phase === 'thinking'
        ? copy.aiVoiceThinking
        : phase === 'speaking'
          ? copy.aiVoiceSpeaking
          : copy.aiVoiceReady;

  const samplePrompts = lang === 'km' ? SAMPLE_PROMPTS_KM : SAMPLE_PROMPTS_EN;

  return (
    <>
      {/* Floating Launcher Button (visible when modal is closed & player is not full-screen) */}
      {!isOpen && showLauncher && (
        <button
          type="button"
          onClick={onOpen}
          aria-label={copy.aiVoiceTitle}
          title={copy.aiVoiceTitle}
          className={`fixed right-4 lg:right-6 z-40 inline-flex items-center gap-2.5 min-h-[48px] px-3.5 sm:px-4 rounded-full bg-[#FF0000] hover:bg-[#D90000] active:scale-[0.97] text-white shadow-[0_10px_28px_rgba(255,0,0,0.35)] border border-white/15 transition-all duration-150 cursor-pointer ${
            hasActiveMiniPlayer ? 'bottom-36 lg:bottom-24' : 'bottom-18 lg:bottom-6'
          }`}
        >
          <span className="relative flex items-center justify-center w-6 h-6">
            <Mic className="w-5 h-5" />
          </span>
          <span className="text-xs sm:text-sm font-semibold tracking-tight pr-0.5">
            {lang === 'km' ? 'ជំនួយការ AI' : 'AI Voice'}
          </span>
        </button>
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
              handleCloseModal();
            }
          }}
        >
          <div className="w-full sm:w-[410px] max-h-[86dvh] sm:max-h-[620px] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#181818] border-t sm:border border-[#E5E5E5] dark:border-[#2F2F2F] shadow-2xl overflow-hidden">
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
                      stopSpeaking();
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

                {/* Close Modal */}
                <button
                  type="button"
                  onClick={handleCloseModal}
                  aria-label={lang === 'km' ? 'បិទ' : 'Close'}
                  className="w-9 h-9 rounded-full flex items-center justify-center text-[#606060] dark:text-[#AAAAAA] hover:bg-[#F2F2F2] dark:hover:bg-[#272727] transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Visual State Status Strip */}
            <div
              role="status"
              aria-live="polite"
              className={`px-4 py-2.5 border-b border-[#EFEFEF] dark:border-[#262626] flex items-center justify-between gap-3 transition-colors ${
                phase === 'listening'
                  ? 'bg-[#FF0000]/8 dark:bg-[#FF0000]/15'
                  : phase === 'thinking'
                    ? 'bg-amber-500/8 dark:bg-amber-500/12'
                    : phase === 'speaking'
                      ? 'bg-emerald-500/8 dark:bg-emerald-500/12'
                      : 'bg-[#FAFAFA] dark:bg-[#141414]'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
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
                  <span className="w-2.5 h-2.5 rounded-full bg-[#CCCCCC] dark:bg-[#4A4A4A] shrink-0" />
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

              {phase === 'speaking' && (
                <button
                  type="button"
                  onClick={stopSpeaking}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-600/15 hover:bg-emerald-600/25 text-emerald-700 dark:text-emerald-300 text-xs font-semibold shrink-0 cursor-pointer"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>{copy.aiVoiceStopSpeaking}</span>
                </button>
              )}

              {phase === 'idle' && muted && (
                <span className="text-[11px] font-medium text-[#606060] dark:text-[#AAAAAA] shrink-0">
                  {copy.aiVoiceMutedState}
                </span>
              )}
            </div>

            {/* Live Transcript Conversation Area */}
            <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3 min-h-[220px]">
              {turns.length === 0 && !interimTranscript && (
                <div className="py-4 text-center space-y-3">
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
                        className="w-full min-h-[40px] px-3.5 py-2 rounded-xl bg-[#F2F2F2] dark:bg-[#242424] hover:bg-[#E8E8E8] dark:hover:bg-[#303030] text-left text-xs sm:text-sm text-[#0F0F0F] dark:text-[#F1F1F1] transition-colors cursor-pointer"
                      >
                        “{prompt}”
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {turns.map((turn) => {
                const isUser = turn.role === 'user';
                return (
                  <div
                    key={turn.id}
                    className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} gap-1`}
                  >
                    <span className="text-[10px] font-medium text-[#606060] dark:text-[#AAAAAA] px-1">
                      {isUser ? copy.aiVoiceYou : copy.aiVoiceAssistantLabel}
                    </span>
                    <div
                      className={`max-w-[86%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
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

                          {turn.searchQuery && (
                            <button
                              type="button"
                              onClick={() => {
                                onSearchVideos(turn.searchQuery!);
                                handleCloseModal();
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white dark:bg-[#181818] border border-[#E0E0E0] dark:border-[#3A3A3A] text-[11px] font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] hover:border-[#FF0000] transition-colors cursor-pointer"
                            >
                              <Search className="w-3 h-3 text-[#FF0000]" />
                              <span className="truncate max-w-[180px]">{turn.searchQuery}</span>
                            </button>
                          )}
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

                {/* Primary Microphone Trigger Button */}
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
