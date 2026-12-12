import { useCallback, useEffect, useRef, useState } from 'react';
import type { Language } from '../types.ts';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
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
  message?: string;
}

interface SpeechRecognitionInstanceLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: ((this: SpeechRecognitionInstanceLike, ev: Event) => void) | null;
  onresult: ((this: SpeechRecognitionInstanceLike, ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((this: SpeechRecognitionInstanceLike, ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: ((this: SpeechRecognitionInstanceLike, ev: Event) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionConstructorLike = new () => SpeechRecognitionInstanceLike;

function getSpeechRecognitionConstructor(): SpeechRecognitionConstructorLike | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructorLike;
    webkitSpeechRecognition?: SpeechRecognitionConstructorLike;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export type VoiceSearchErrorCode =
  | 'unsupported'
  | 'not-allowed'
  | 'no-speech'
  | 'network'
  | 'unknown';

interface UseVoiceSearchOptions {
  lang: Language;
  onInterimResult?: (transcript: string) => void;
  onFinalResult: (transcript: string) => void;
  onError?: (code: VoiceSearchErrorCode) => void;
}

export interface UseVoiceSearchResult {
  isSupported: boolean;
  isListening: boolean;
  interimTranscript: string;
  recognitionLang: 'km-KH' | 'en-US';
  startListening: () => void;
  stopListening: () => void;
  toggleListening: () => void;
}

/**
 * Standard one-off Web Speech Recognition hook for search-bar voice search
 * supporting Khmer (km-KH) and English (en-US).
 */
export function useVoiceSearch({
  lang,
  onInterimResult,
  onFinalResult,
  onError,
}: UseVoiceSearchOptions): UseVoiceSearchResult {
  const [isListening, setIsListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');

  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const latestTranscriptRef = useRef('');
  const finalizedRef = useRef(false);
  const fallbackAttemptedRef = useRef(false);

  const onInterimRef = useRef(onInterimResult);
  const onFinalRef = useRef(onFinalResult);
  const onErrorRef = useRef(onError);
  onInterimRef.current = onInterimResult;
  onFinalRef.current = onFinalResult;
  onErrorRef.current = onError;

  const isSupported = getSpeechRecognitionConstructor() !== null;
  const recognitionLang: 'km-KH' | 'en-US' = lang === 'km' ? 'km-KH' : 'en-US';

  const stopListening = useCallback(() => {
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      try {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        rec.stop();
      } catch {
        // Ignore stop errors
      }
    }
    setIsListening(false);
    setInterimTranscript('');
  }, []);

  const launchRecognition = useCallback((targetLang: 'km-KH' | 'en-US') => {
    const SpeechRecCtor = getSpeechRecognitionConstructor();
    if (!SpeechRecCtor) {
      onErrorRef.current?.('unsupported');
      return;
    }

    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.abort();
      } catch {
        // Ignore abort errors
      }
      recognitionRef.current = null;
    }

    const recognition = new SpeechRecCtor();
    recognition.lang = targetLang;
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    latestTranscriptRef.current = '';
    finalizedRef.current = false;

    recognition.onstart = () => {
      setIsListening(true);
      setInterimTranscript('');
    };

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      let finalChunk = '';
      let interimChunk = '';

      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        const piece = res?.[0]?.transcript ?? '';
        if (res?.isFinal) {
          finalChunk += piece;
        } else {
          interimChunk += piece;
        }
      }

      const combined = (finalChunk || interimChunk).normalize('NFC').trim();
      if (!combined) return;

      latestTranscriptRef.current = combined;
      setInterimTranscript(combined);
      onInterimRef.current?.(combined);

      if (finalChunk.trim()) {
        finalizedRef.current = true;
        const finalText = finalChunk.normalize('NFC').trim();
        onFinalRef.current(finalText);
      }
    };

    recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
      const errCode = (event.error || '').toLowerCase();

      // If browser rejects km-KH locale, seamlessly retry once with en-US
      if (
        (errCode === 'language-not-supported' || errCode === 'service-not-allowed') &&
        targetLang === 'km-KH' &&
        !fallbackAttemptedRef.current
      ) {
        fallbackAttemptedRef.current = true;
        launchRecognition('en-US');
        return;
      }

      if (errCode === 'aborted') {
        setIsListening(false);
        return;
      }

      setIsListening(false);
      setInterimTranscript('');

      if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
        onErrorRef.current?.('not-allowed');
      } else if (errCode === 'no-speech') {
        onErrorRef.current?.('no-speech');
      } else if (errCode === 'network') {
        onErrorRef.current?.('network');
      } else {
        onErrorRef.current?.('unknown');
      }
    };

    recognition.onend = () => {
      recognitionRef.current = null;
      setIsListening(false);
      const pending = latestTranscriptRef.current.trim();
      if (!finalizedRef.current && pending) {
        finalizedRef.current = true;
        onFinalRef.current(pending);
      }
      setInterimTranscript('');
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setIsListening(false);
      onErrorRef.current?.('unknown');
    }
  }, []);

  const startListening = useCallback(() => {
    fallbackAttemptedRef.current = false;
    launchRecognition(recognitionLang);
  }, [launchRecognition, recognitionLang]);

  const toggleListening = useCallback(() => {
    if (isListening) {
      stopListening();
    } else {
      startListening();
    }
  }, [isListening, startListening, stopListening]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // Ignore cleanup errors
        }
        recognitionRef.current = null;
      }
    };
  }, []);

  return {
    isSupported,
    isListening,
    interimTranscript,
    recognitionLang,
    startListening,
    stopListening,
    toggleListening,
  };
}
