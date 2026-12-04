import { useCallback, useEffect, useRef, useState } from 'react';
import { resolveApiUrl } from '../lib/api.ts';
import type { Language } from '../types.ts';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  readonly length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike extends Event {
  readonly resultIndex: number;
  readonly results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike extends Event {
  readonly error: string;
  readonly message?: string;
}

interface SpeechRecognitionInstanceLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: ((event: Event) => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: ((event: Event) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionConstructorLike = new () => SpeechRecognitionInstanceLike;

interface WindowWithSpeechRecognition extends Window {
  SpeechRecognition?: SpeechRecognitionConstructorLike;
  webkitSpeechRecognition?: SpeechRecognitionConstructorLike;
}

export type VoiceSearchErrorCode =
  | 'unsupported'
  | 'not-allowed'
  | 'no-speech'
  | 'audio-capture'
  | 'network'
  | 'unknown';

export interface UseVoiceSearchOptions {
  lang: Language;
  onInterimResult?: (transcript: string) => void;
  onFinalResult: (transcript: string) => void;
  onError?: (code: VoiceSearchErrorCode) => void;
}

export interface UseVoiceSearchResult {
  isSupported: boolean;
  isSpeechOutputSupported: boolean;
  /** True when standard one-off search-bar voice input is actively listening */
  isListening: boolean;
  /** True when continuous AI Voice Assistant mode (in App Settings) is toggled ON */
  aiAssistantEnabled: boolean;
  /** True when either one-off search or continuous AI assistant has an active mic session */
  isActivelyListening: boolean;
  /** True when AI Voice Response (TTS spoken reply) is toggled ON */
  audioOutputEnabled: boolean;
  isSpeaking: boolean;
  interimTranscript: string;
  recognitionLang: 'km-KH' | 'en-US';
  startListening: () => void;
  stopListening: () => void;
  toggleListening: () => void;
  toggleAiAssistant: () => void;
  stopAiAssistant: () => void;
  speak: (text: string, overrideLang?: 'km-KH' | 'en-US') => void;
  stopSpeaking: () => void;
  toggleAudioOutput: (previewText?: string) => void;
}

function getSpeechRecognitionConstructor(): SpeechRecognitionConstructorLike | null {
  if (typeof window === 'undefined') return null;
  const win = window as WindowWithSpeechRecognition;
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function hasSpeechSynthesisSupport(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.speechSynthesis !== 'undefined' &&
    typeof window.SpeechSynthesisUtterance !== 'undefined'
  );
}

function mapErrorCode(rawError: string): VoiceSearchErrorCode {
  switch (rawError) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'not-allowed';
    case 'no-speech':
      return 'no-speech';
    case 'audio-capture':
      return 'audio-capture';
    case 'network':
      return 'network';
    default:
      return 'unknown';
  }
}

export function useVoiceSearch({
  lang,
  onInterimResult,
  onFinalResult,
  onError,
}: UseVoiceSearchOptions): UseVoiceSearchResult {
  // All voice listening & response modes strictly default to OFF initially
  const [isListening, setIsListening] = useState(false);
  const [aiAssistantEnabled, setAiAssistantEnabled] = useState(false);
  const [isActivelyListening, setIsActivelyListening] = useState(false);
  const [audioOutputEnabled, setAudioOutputEnabled] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');

  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const activeModeRef = useRef<'none' | 'one-off' | 'continuous'>('none');
  const aiAssistantEnabledRef = useRef(false);
  const audioOutputEnabledRef = useRef(false);
  const isSpeakingRef = useRef(false);
  const latestTranscriptRef = useRef('');
  const committedFinalRef = useRef(false);
  const lastDispatchedRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });
  const onInterimRef = useRef(onInterimResult);
  const onFinalRef = useRef(onFinalResult);
  const onErrorRef = useRef(onError);

  aiAssistantEnabledRef.current = aiAssistantEnabled;
  audioOutputEnabledRef.current = audioOutputEnabled;
  isSpeakingRef.current = isSpeaking;
  onInterimRef.current = onInterimResult;
  onFinalRef.current = onFinalResult;
  onErrorRef.current = onError;

  const isSupported = getSpeechRecognitionConstructor() !== null;
  const isSpeechOutputSupported = hasSpeechSynthesisSupport();
  const recognitionLang: 'km-KH' | 'en-US' = lang === 'km' ? 'km-KH' : 'en-US';

  const clearRestartTimer = useCallback(() => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  const abortActiveRecognition = useCallback(() => {
    clearRestartTimer();
    const active = recognitionRef.current;
    if (active) {
      recognitionRef.current = null;
      try {
        active.onstart = null;
        active.onresult = null;
        active.onerror = null;
        active.onend = null;
        active.abort();
      } catch {
        // Ignore cleanup errors
      }
    }
    setIsActivelyListening(false);
  }, [clearRestartTimer]);

  const stopSpeaking = useCallback(() => {
    if (hasSpeechSynthesisSupport()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore synthesis cancel errors
      }
    }
    isSpeakingRef.current = false;
    setIsSpeaking(false);
  }, []);

  // Forward ref so speech synthesis end can seamlessly resume continuous AI listening
  const startRecognitionSessionRef = useRef<(mode: 'one-off' | 'continuous') => void>(() => {});

  const speak = useCallback(
    (text: string, overrideLang?: 'km-KH' | 'en-US') => {
      const cleaned = text.normalize('NFC').trim();
      if (!cleaned || !hasSpeechSynthesisSupport()) return;

      const targetLocale =
        overrideLang ?? (/[\u1780-\u17FF]/.test(cleaned) ? 'km-KH' : recognitionLang);
      const langPrefix = targetLocale.startsWith('km') ? 'km' : 'en';

      try {
        // Pause active continuous recognition while speaking so the mic doesn't capture its own reply
        if (aiAssistantEnabledRef.current) {
          abortActiveRecognition();
        }

        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(cleaned);
        utterance.lang = targetLocale;
        utterance.rate = 1;
        utterance.pitch = 1;

        const voices = window.speechSynthesis.getVoices();
        if (voices.length > 0) {
          const preferredVoice =
            voices.find((v) => v.lang.toLowerCase() === targetLocale.toLowerCase()) ||
            voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix));
          if (preferredVoice) {
            utterance.voice = preferredVoice;
          }
        }

        const finishSpeaking = () => {
          isSpeakingRef.current = false;
          setIsSpeaking(false);
          if (aiAssistantEnabledRef.current) {
            clearRestartTimer();
            restartTimerRef.current = window.setTimeout(() => {
              if (aiAssistantEnabledRef.current && !isSpeakingRef.current) {
                startRecognitionSessionRef.current('continuous');
              }
            }, 350);
          }
        };

        utterance.onstart = () => {
          isSpeakingRef.current = true;
          setIsSpeaking(true);
        };
        utterance.onend = finishSpeaking;
        utterance.onerror = finishSpeaking;

        isSpeakingRef.current = true;
        setIsSpeaking(true);
        window.speechSynthesis.speak(utterance);
      } catch {
        isSpeakingRef.current = false;
        setIsSpeaking(false);
      }
    },
    [abortActiveRecognition, clearRestartTimer, recognitionLang]
  );

  const commitFinalTranscript = useCallback(
    (transcript: string, mode: 'one-off' | 'continuous') => {
      const cleaned = transcript.normalize('NFC').trim();
      if (!cleaned) return;

      // Prevent duplicate rapid-fire dispatches for the same spoken phrase
      const now = Date.now();
      if (
        lastDispatchedRef.current.text.toLowerCase() === cleaned.toLowerCase() &&
        now - lastDispatchedRef.current.at < 2200
      ) {
        return;
      }
      lastDispatchedRef.current = { text: cleaned, at: now };

      const speakLocalFallback = (queryText: string) => {
        if (!audioOutputEnabledRef.current) return;
        const hasKhmerChars = /[\u1780-\u17FF]/.test(queryText);
        const hasLatinChars = /[a-zA-Z]/.test(queryText);
        const replyInKhmer = hasKhmerChars || (lang === 'km' && !hasLatinChars);
        if (replyInKhmer) {
          speak(`បាទ អូខេ ${queryText}រៀបចំរួចហើយ`, 'km-KH');
        } else {
          speak(`Okay, ${queryText} is ready`, 'en-US');
        }
      };

      // Standard one-off search bar voice search executes a single search without activating AI assistant or spoken replies
      if (mode === 'one-off') {
        onFinalRef.current(cleaned);
        return;
      }

      // Continuous AI Voice Assistant resolves intent server-side (prioritizing process.env.GEMINI_API_KEY)
      void (async () => {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 2500);
        try {
          const res = await fetch(resolveApiUrl('/api/ai/voice-intent'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ transcript: cleaned, lang }),
            signal: controller.signal,
          });
          if (res.ok) {
            const data = (await res.json()) as {
              searchQuery?: string;
              spokenReply?: string;
              replyLang?: 'km-KH' | 'en-US';
            };
            const finalQuery = data.searchQuery?.trim() || cleaned;
            onFinalRef.current(finalQuery);
            if (audioOutputEnabledRef.current) {
              if (data.spokenReply?.trim()) {
                speak(data.spokenReply.trim(), data.replyLang);
              } else {
                speakLocalFallback(finalQuery);
              }
            }
            return;
          }
        } catch {
          // Gracefully fall back to local search & confirmation reply
        } finally {
          window.clearTimeout(timer);
        }

        onFinalRef.current(cleaned);
        speakLocalFallback(cleaned);
      })();
    },
    [lang, speak]
  );

  const commitFinalRef = useRef(commitFinalTranscript);
  commitFinalRef.current = commitFinalTranscript;

  const startRecognitionSession = useCallback(
    (mode: 'one-off' | 'continuous') => {
      const RecognitionCtor = getSpeechRecognitionConstructor();
      if (!RecognitionCtor) {
        if (mode === 'continuous') {
          aiAssistantEnabledRef.current = false;
          setAiAssistantEnabled(false);
        }
        setIsListening(false);
        setIsActivelyListening(false);
        onErrorRef.current?.('unsupported');
        return;
      }

      stopSpeaking();
      abortActiveRecognition();

      activeModeRef.current = mode;
      const recognition = new RecognitionCtor();
      recognition.lang = recognitionLang;
      recognition.continuous = mode === 'continuous';
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      latestTranscriptRef.current = '';
      committedFinalRef.current = false;
      setInterimTranscript('');

      recognition.onstart = () => {
        setIsActivelyListening(true);
        if (mode === 'one-off') {
          setIsListening(true);
        }
      };

      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        let finalChunk = '';
        let interimChunk = '';

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          const transcript = result?.[0]?.transcript ?? '';
          if (result.isFinal) {
            finalChunk += transcript;
          } else {
            interimChunk += transcript;
          }
        }

        const combined = (finalChunk || interimChunk).normalize('NFC').replace(/\s+/g, ' ').trim();
        if (!combined) return;

        latestTranscriptRef.current = combined;
        setInterimTranscript(combined);
        onInterimRef.current?.(combined);

        if (finalChunk.trim()) {
          if (mode === 'one-off') {
            if (!committedFinalRef.current) {
              committedFinalRef.current = true;
              commitFinalRef.current(combined, 'one-off');
              try {
                recognition.stop();
              } catch {
                // Ignore stop errors
              }
            }
          } else {
            // Continuous AI Voice Assistant mode: search immediately and clear interim buffer for next command
            latestTranscriptRef.current = '';
            setInterimTranscript('');
            commitFinalRef.current(combined, 'continuous');
          }
        }
      };

      recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
        const errCode = event.error || '';
        if (errCode === 'aborted') {
          setIsActivelyListening(false);
          if (mode === 'one-off') setIsListening(false);
          return;
        }

        const mapped = mapErrorCode(errCode);
        // In continuous mode, silent timeout ('no-speech') is normal — keep listening automatically
        if (mode === 'continuous' && mapped === 'no-speech') {
          return;
        }

        if (mode === 'continuous' && (mapped === 'not-allowed' || mapped === 'audio-capture')) {
          aiAssistantEnabledRef.current = false;
          setAiAssistantEnabled(false);
          activeModeRef.current = 'none';
        }

        setIsActivelyListening(false);
        if (mode === 'one-off') setIsListening(false);
        onErrorRef.current?.(mapped);
      };

      recognition.onend = () => {
        recognitionRef.current = null;
        setIsActivelyListening(false);

        if (mode === 'one-off') {
          setIsListening(false);
          const pending = latestTranscriptRef.current.trim();
          if (pending && !committedFinalRef.current) {
            committedFinalRef.current = true;
            commitFinalRef.current(pending, 'one-off');
          }
          setInterimTranscript('');
          // If AI Voice Assistant was also enabled in background, resume it after one-off search ends
          if (aiAssistantEnabledRef.current && !isSpeakingRef.current) {
            clearRestartTimer();
            restartTimerRef.current = window.setTimeout(() => {
              if (aiAssistantEnabledRef.current && !isSpeakingRef.current) {
                startRecognitionSessionRef.current('continuous');
              }
            }, 400);
          } else {
            activeModeRef.current = 'none';
          }
          return;
        }

        // Continuous mode: auto-restart listening while AI Voice Assistant toggle stays ON
        setInterimTranscript('');
        if (aiAssistantEnabledRef.current && !isSpeakingRef.current) {
          clearRestartTimer();
          restartTimerRef.current = window.setTimeout(() => {
            if (aiAssistantEnabledRef.current && !isSpeakingRef.current) {
              startRecognitionSessionRef.current('continuous');
            }
          }, 350);
        }
      };

      recognitionRef.current = recognition;

      try {
        recognition.start();
      } catch {
        recognitionRef.current = null;
        setIsActivelyListening(false);
        if (mode === 'one-off') {
          setIsListening(false);
        } else {
          aiAssistantEnabledRef.current = false;
          setAiAssistantEnabled(false);
        }
        onErrorRef.current?.('unknown');
      }
    },
    [abortActiveRecognition, clearRestartTimer, recognitionLang, stopSpeaking]
  );

  startRecognitionSessionRef.current = startRecognitionSession;

  // Restart continuous AI Voice Assistant session smoothly if user switches language (km <-> en)
  useEffect(() => {
    if (aiAssistantEnabledRef.current && activeModeRef.current === 'continuous' && !isSpeakingRef.current) {
      startRecognitionSession('continuous');
    }
  }, [recognitionLang, startRecognitionSession]);

  // One-off search bar microphone controls
  const stopListening = useCallback(() => {
    if (activeModeRef.current === 'one-off') {
      abortActiveRecognition();
      activeModeRef.current = 'none';
    }
    setIsListening(false);
    setInterimTranscript('');
    if (aiAssistantEnabledRef.current && !isSpeakingRef.current) {
      clearRestartTimer();
      restartTimerRef.current = window.setTimeout(() => {
        if (aiAssistantEnabledRef.current && !isSpeakingRef.current) {
          startRecognitionSessionRef.current('continuous');
        }
      }, 300);
    }
  }, [abortActiveRecognition, clearRestartTimer]);

  const startListening = useCallback(() => {
    startRecognitionSession('one-off');
  }, [startRecognitionSession]);

  const toggleListening = useCallback(() => {
    if (isListening) {
      stopListening();
    } else {
      startListening();
    }
  }, [isListening, startListening, stopListening]);

  // Continuous AI Voice Assistant toggle (in App Settings)
  const stopAiAssistant = useCallback(() => {
    aiAssistantEnabledRef.current = false;
    setAiAssistantEnabled(false);
    if (activeModeRef.current === 'continuous') {
      abortActiveRecognition();
      activeModeRef.current = 'none';
    }
    setInterimTranscript('');
  }, [abortActiveRecognition]);

  const toggleAiAssistant = useCallback(() => {
    if (aiAssistantEnabledRef.current) {
      stopAiAssistant();
      return;
    }
    if (!getSpeechRecognitionConstructor()) {
      onErrorRef.current?.('unsupported');
      return;
    }
    aiAssistantEnabledRef.current = true;
    setAiAssistantEnabled(true);
    setIsListening(false);
    startRecognitionSession('continuous');
  }, [startRecognitionSession, stopAiAssistant]);

  // AI Voice Response toggle (TTS spoken replies)
  const toggleAudioOutput = useCallback(
    (previewText?: string) => {
      if (!hasSpeechSynthesisSupport()) {
        onErrorRef.current?.('unsupported');
        return;
      }
      if (audioOutputEnabledRef.current || isSpeakingRef.current) {
        audioOutputEnabledRef.current = false;
        setAudioOutputEnabled(false);
        stopSpeaking();
        return;
      }
      audioOutputEnabledRef.current = true;
      setAudioOutputEnabled(true);
      const spokenText =
        previewText?.trim() ||
        (lang === 'km'
          ? 'បាទ អូខេ ជំនួយការសំឡេងរៀបចំរួចហើយ'
          : 'Okay, AI voice response is ready');
      speak(spokenText, lang === 'km' ? 'km-KH' : 'en-US');
    },
    [lang, speak, stopSpeaking]
  );

  // Clean up recognition & synthesis on unmount
  useEffect(() => {
    return () => {
      aiAssistantEnabledRef.current = false;
      clearRestartTimer();
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // Ignore cleanup errors
        }
        recognitionRef.current = null;
      }
      if (hasSpeechSynthesisSupport()) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }, [clearRestartTimer]);

  return {
    isSupported,
    isSpeechOutputSupported,
    isListening,
    aiAssistantEnabled,
    isActivelyListening,
    audioOutputEnabled,
    isSpeaking,
    interimTranscript,
    recognitionLang,
    startListening,
    stopListening,
    toggleListening,
    toggleAiAssistant,
    stopAiAssistant,
    speak,
    stopSpeaking,
    toggleAudioOutput,
  };
}
