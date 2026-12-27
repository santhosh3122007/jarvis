import type { JarvisSettings } from '../shared/types';

interface SpeechRecognitionAlternative {
  transcript: string;
}

interface SpeechRecognitionResult {
  0: SpeechRecognitionAlternative;
  isFinal: boolean;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResult>;
  resultIndex?: number;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event?: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export interface ListenCallbacks {
  onInterim?: (transcript: string) => void;
  onFinal?: (transcript: string) => void;
  onStateChange?: (listening: boolean) => void;
  onError?: (error: string) => void;
}

class VoiceService {
  private recognition: SpeechRecognitionLike | null = null;
  private listening = false;
  private speaking = false;

  public isRecognitionSupported(): boolean {
    return getSpeechRecognitionCtor() !== null;
  }

  public isSynthesisSupported(): boolean {
    return typeof window !== 'undefined' && 'speechSynthesis' in window;
  }

  public isListening(): boolean {
    return this.listening;
  }

  public isSpeaking(): boolean {
    return this.speaking;
  }

  public speak(
    text: string,
    settings: JarvisSettings,
    onSpeakingChange?: (speaking: boolean) => void
  ): void {
    if (!settings.speakReplies || !this.isSynthesisSupported() || !text.trim()) {
      this.speaking = false;
      onSpeakingChange?.(false);
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = settings.ttsLocale || settings.inputLocale || 'en-US';
      utterance.rate = Math.max(0.5, Math.min(2.0, settings.speechRate * 2));
      utterance.pitch = Math.max(0.5, Math.min(2.0, settings.pitch));
      utterance.onstart = () => {
        this.speaking = true;
        onSpeakingChange?.(true);
      };
      utterance.onend = () => {
        this.speaking = false;
        onSpeakingChange?.(false);
      };
      utterance.onerror = () => {
        this.speaking = false;
        onSpeakingChange?.(false);
      };
      window.speechSynthesis.speak(utterance);
    } catch {
      this.speaking = false;
      onSpeakingChange?.(false);
    }
  }

  public stopSpeaking(): void {
    this.speaking = false;
    if (this.isSynthesisSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
  }

  public startListening(locale: string, callbacks: ListenCallbacks): boolean {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return false;

    try {
      this.stopListening();
      const rec = new Ctor();
      rec.lang = locale || 'en-US';
      rec.interimResults = true;
      rec.continuous = false;

      let latestFinal = '';
      let latestInterim = '';

      rec.onresult = (event) => {
        let interim = '';
        let finalText = '';
        const start = event.resultIndex ?? 0;
        for (let i = start; i < event.results.length; i++) {
          const res = event.results[i];
          const text = res?.[0]?.transcript || '';
          if (res?.isFinal) {
            finalText += text;
          } else {
            interim += text;
          }
        }
        if (interim) {
          latestInterim = interim.trim();
          callbacks.onInterim?.(latestInterim);
        }
        if (finalText) {
          latestFinal = (latestFinal + ' ' + finalText).trim();
          callbacks.onInterim?.(latestFinal);
        }
      };

      rec.onerror = (event) => {
        const err = event?.error || 'unknown';
        if (err !== 'no-speech' && err !== 'aborted') {
          callbacks.onError?.(err);
        }
        this.listening = false;
        this.recognition = null;
        callbacks.onStateChange?.(false);
      };

      rec.onend = () => {
        const finalTranscript = latestFinal.trim();
        this.listening = false;
        this.recognition = null;
        callbacks.onStateChange?.(false);
        if (finalTranscript) {
          callbacks.onFinal?.(finalTranscript);
        }
      };

      this.recognition = rec;
      this.listening = true;
      callbacks.onStateChange?.(true);
      rec.start();
      return true;
    } catch {
      this.listening = false;
      this.recognition = null;
      callbacks.onStateChange?.(false);
      return false;
    }
  }

  public stopListening(): void {
    const rec = this.recognition;
    this.recognition = null;
    this.listening = false;
    if (rec) {
      try {
        rec.stop();
      } catch {
        // Ignore
      }
    }
  }
}

export const voiceService = new VoiceService();
