import { Component, signal, inject, HostListener, AfterViewInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { VoiceService } from '../../core/services/voice.service';
import { GrokService } from '../../core/services/grok.service';
import { WritingPreferencesService } from '../../core/services/writing-preferences.service';

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly 0: { readonly transcript: string };
}

interface SpeechRecognitionEventLike extends Event {
  readonly resultIndex: number;
  readonly results: {
    readonly length: number;
    readonly [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike extends Event {
  readonly error: string;
  readonly message: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

interface WindowWithSpeechRecognition extends Window {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
}

@Component({
  selector: 'app-voice-recorder',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './voice-recorder.component.html',
  styleUrl: './voice-recorder.component.css'
})
export class VoiceRecorderComponent implements AfterViewInit {
  readonly voiceService = inject(VoiceService);
  private grokService = inject(GrokService);
  private preferences = inject(WritingPreferencesService);

  readonly voiceState = this.voiceService.voiceState.asReadonly();
  readonly isSupported = this.voiceService.isSupported.asReadonly();

  readonly waveformBars = signal<Array<{ height: number }>>(this.generateWaveformBars(20));

  readonly language = this.preferences.language;
  readonly romanizeIndianLanguages = this.preferences.romanizeIndianLanguages;
  readonly tone = this.preferences.tone;
  readonly aiEnhanced = this.preferences.aiEnhanced;
  readonly customInstructions = this.preferences.customInstructions;

  private animationFrameId: number = 0;
  private waveformInterval: any = null;
  private speechRecognition: SpeechRecognitionLike | null = null;
  private speechRecognitionSessionId = '';
  private finalSpeechResults: string[] = [];
  private liveTranscript = '';
  private stoppingSpeechRecognition = false;
  private liveRecognitionFailed = false;
  private liveFallbackInterval: number | null = null;
  private liveFallbackInFlight = false;
  private liveFallbackStarted = false;
  private liveFallbackGeneration = 0;
  private speechRecognitionWatchdog: number | null = null;

  ngAfterViewInit(): void {
    this.startWaveformAnimation();
  }

  @HostListener('document:keydown.space', ['$event'])
  handleSpaceKey(event: Event) {
    if (!(event instanceof KeyboardEvent)) return;
    const target = event.target as HTMLElement;
    const isInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;
    if (!isInput) {
      event.preventDefault();
      this.toggleRecording();
    }
  }

  cancelRecording(): void {
    this.stopLiveGroqFallback();
    this.liveFallbackGeneration += 1;
    this.stoppingSpeechRecognition = true;
    this.clearSpeechRecognitionWatchdog();
    this.speechRecognition?.abort();
    this.speechRecognition = null;
    this.publishLiveTranscript('', true, true);
    this.voiceService.cancelRecording();
    this.liveTranscript = '';
    this.finalSpeechResults = [];
  }

  dismissError(): void {
    this.voiceService.reset();
  }

  @HostListener('document:keydown.escape', ['$event'])
  handleEscapeKey(event: Event) {
    const status = this.voiceState().status;
    if (status === 'recording' || status === 'paused') {
      this.cancelRecording();
    }
  }

  getAudioLevelPercent(): number {
    return Math.round((this.voiceState()?.audioLevel || 0) * 100);
  }

  selectedLanguageName(): string {
    const languageNames: Record<string, string> = {
      en: 'English',
      hi: 'हिन्दी',
      mr: 'मराठी'
    };
    const languageName = languageNames[this.language()] || this.language();
    return this.romanizeIndianLanguages() && ['hi', 'mr'].includes(this.language())
      ? `${languageName} · English letters`
      : languageName;
  }

  private generateWaveformBars(count: number): Array<{ height: number }> {
    return Array.from({ length: count }, () => ({ height: Math.random() * 40 + 10 }));
  }

  private startWaveformAnimation(): void {
    this.waveformInterval = setInterval(() => {
      if (this.voiceState().status === 'recording') {
        this.waveformBars.update((bars) =>
          bars.map(() => ({ height: Math.random() * 60 + 20 }))
        );
      }
    }, 100);
  }

  toggleRecording(): void {
    if (this.isSupported() === false) return;
    const state = this.voiceState();
    if (state.status === 'recording' || state.status === 'paused') {
      this.stopAndProcess();
    } else {
      this.startRecording();
    }
  }

  async startRecording(): Promise<void> {
    await this.voiceService.startRecording();
    if (this.voiceState().status === 'recording') {
      this.startLiveSpeechRecognition();
    }
  }

  async stopAndProcess(): Promise<void> {
    this.stopLiveGroqFallback();
    this.liveFallbackGeneration += 1;
    const liveTranscript = await this.stopLiveSpeechRecognition();
    const audioBlob = await this.voiceService.stopRecording();
    if (!audioBlob || audioBlob.size === 0) {
      const message = 'No audio was captured. Check microphone access and try again.';
      console.error(message);
      this.voiceService.setError(message);
      return;
    }

    if (liveTranscript && !this.liveFallbackStarted) {
      try {
        const outputTranscript = await this.toOutputScript(liveTranscript);
        this.publishLiveTranscript(outputTranscript, true);
        // console.info('[VoiceRecorder] Transcript:', outputTranscript);
        this.voiceService.setTranscript(outputTranscript);
      } catch (error: unknown) {
        this.reportProcessingError('Transliteration failed', error);
      }
      return;
    }

    if (this.aiEnhanced()) {
      this.processWithAI(audioBlob);
    } else {
      this.transcribeOnly(audioBlob);
    }
  }

  private startLiveSpeechRecognition(): void {
    const speechWindow = window as WindowWithSpeechRecognition;
    const Recognition = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    this.speechRecognitionSessionId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    this.finalSpeechResults = [];
    this.liveTranscript = '';
    this.stoppingSpeechRecognition = false;
    this.liveRecognitionFailed = false;
    this.liveFallbackStarted = false;
    this.liveFallbackGeneration += 1;

    if (!Recognition) {
      console.info('[VoiceRecorder] Live speech recognition is unavailable; transcription will run after Stop.');
      this.startLiveGroqFallback();
      return;
    }

    const recognition = new Recognition();
    recognition.lang = this.getSpeechRecognitionLanguage(this.language());
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      this.clearSpeechRecognitionWatchdog();
      const interimResults: string[] = [];
      for (let index = 0; index < event.results.length; index += 1) {
        const result = event.results[index];
        const transcript = result[0].transcript.trim();
        if (!transcript) continue;

        if (result.isFinal) {
          this.finalSpeechResults[index] = transcript;
        } else {
          interimResults.push(transcript);
        }
      }

      const finalTranscript = this.getFinalSpeechTranscript();
      this.liveTranscript = [finalTranscript, interimResults.join(' ')]
        .filter(Boolean)
        .join(' ')
        .trim();
      if (!this.liveTranscript) return;

      this.voiceService.updateLiveTranscript(this.liveTranscript);
      this.publishLiveTranscript(this.liveTranscript, false);
      // console.info('[VoiceRecorder] Live transcript:', this.liveTranscript);
    };
    recognition.onerror = (event) => {
      if (event.error === 'aborted' && this.stoppingSpeechRecognition) return;
      console.error('[VoiceRecorder] Live speech recognition error:', event.error, event.message);
      if (event.error !== 'no-speech') {
        this.liveRecognitionFailed = true;
        this.startLiveGroqFallback();
      }
    };
    recognition.onend = () => {
      if (
        this.stoppingSpeechRecognition ||
        this.liveRecognitionFailed ||
        this.voiceState().status !== 'recording' ||
        this.speechRecognition !== recognition
      ) {
        return;
      }

      window.setTimeout(() => {
        if (
          !this.stoppingSpeechRecognition &&
          !this.liveRecognitionFailed &&
          this.voiceState().status === 'recording' &&
          this.speechRecognition === recognition
        ) {
          try {
            recognition.start();
          } catch (error) {
            this.liveRecognitionFailed = true;
            console.error('[VoiceRecorder] Could not restart live speech recognition:', error);
          }
        }
      }, 100);
    };

    this.speechRecognition = recognition;
    try {
      recognition.start();
      this.speechRecognitionWatchdog = window.setTimeout(() => {
        this.speechRecognitionWatchdog = null;
        if (!this.liveTranscript && !this.stoppingSpeechRecognition) {
          this.startLiveGroqFallback();
        }
      }, 6000);
    } catch (error) {
      this.liveRecognitionFailed = true;
      this.speechRecognition = null;
      console.error('[VoiceRecorder] Could not start live speech recognition:', error);
    }
  }

  private getSpeechRecognitionLanguage(language: string): string {
    const languages: Record<string, string> = {
      en: 'en-US',
      hi: 'hi-IN',
      mr: 'mr-IN'
    };
    return languages[language] || language;
  }

  private getFinalSpeechTranscript(): string {
    return this.finalSpeechResults.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  }

  private stopLiveSpeechRecognition(): Promise<string> {
    this.stoppingSpeechRecognition = true;
    this.clearSpeechRecognitionWatchdog();
    const recognition = this.speechRecognition;
    if (!recognition) return Promise.resolve(this.getFinalSpeechTranscript());

    return new Promise((resolve) => {
      let finished = false;
      let timeoutId = 0;
      const finish = () => {
        if (finished) return;
        finished = true;
        window.clearTimeout(timeoutId);
        if (this.speechRecognition === recognition) this.speechRecognition = null;
        resolve(this.getFinalSpeechTranscript());
      };

      recognition.onend = finish;
      timeoutId = window.setTimeout(finish, 2000);
      try {
        recognition.stop();
      } catch (error) {
        console.error('[VoiceRecorder] Could not stop live speech recognition:', error);
        finish();
      }
    });
  }

  private publishLiveTranscript(text: string, isFinal: boolean, cancelled = false): void {
    document.dispatchEvent(
      new CustomEvent('voice-live-transcription', {
        detail: {
          sessionId: this.speechRecognitionSessionId,
          text,
          final: isFinal,
          cancelled
        }
      })
    );
  }

  private startLiveGroqFallback(): void {
    if (this.liveFallbackInterval !== null) return;

    this.liveFallbackStarted = true;
    this.liveFallbackInterval = window.setInterval(() => {
      void this.transcribeRecordingSnapshot();
    }, 4000);
  }

  private stopLiveGroqFallback(): void {
    if (this.liveFallbackInterval !== null) {
      window.clearInterval(this.liveFallbackInterval);
      this.liveFallbackInterval = null;
    }
  }

  private async transcribeRecordingSnapshot(): Promise<void> {
    if (this.liveFallbackInFlight) return;
    const audioBlob = this.voiceService.getAudioBlob();
    if (!audioBlob || audioBlob.size < 2048) return;

    this.liveFallbackInFlight = true;
    const generation = this.liveFallbackGeneration;
    try {
      const result = await this.grokService
        .transcribeAudio(audioBlob, this.language())
        .toPromise();
      const transcript = result?.text?.trim();
      if (transcript && generation === this.liveFallbackGeneration) {
        this.liveTranscript = transcript;
        this.voiceService.updateLiveTranscript(transcript);
        this.publishLiveTranscript(transcript, false);
        console.info('[VoiceRecorder] Live transcript (Groq):', transcript);
      }
    } catch (error: unknown) {
      console.error('[VoiceRecorder] Live Groq transcription failed:', error);
    } finally {
      this.liveFallbackInFlight = false;
    }
  }

  private clearSpeechRecognitionWatchdog(): void {
    if (this.speechRecognitionWatchdog !== null) {
      window.clearTimeout(this.speechRecognitionWatchdog);
      this.speechRecognitionWatchdog = null;
    }
  }

  pauseRecording(): void {
    this.voiceService.pauseRecording();
  }

  resumeRecording(): void {
    this.voiceService.resumeRecording();
  }

  private async transcribeOnly(audioBlob: Blob): Promise<void> {
    try {
      const result = await this.grokService.transcribeAudio(audioBlob, this.language()).toPromise();
      const transcript = result?.text?.trim();
      if (!transcript) {
        throw new Error('No speech was detected in the recording.');
      }

      const outputTranscript = await this.toOutputScript(transcript);
      console.info('[VoiceRecorder] Transcript:', outputTranscript);
      this.voiceService.setTranscript(outputTranscript);
      this.publishLiveTranscript(outputTranscript, true);
    } catch (error: unknown) {
      this.reportProcessingError('Transcription failed', error);
    }
  }

  private async processWithAI(audioBlob: Blob): Promise<void> {
    try {
      const result = await this.grokService.processAudio(
        audioBlob,
        this.tone(),
        this.language(),
        this.customInstructions()
      ).toPromise();
      const transcript = result?.transcription?.text?.trim();
      if (!result || !transcript) {
        throw new Error('No speech was detected in the recording.');
      }

      const outputTranscript = await this.toOutputScript(transcript);
      console.info('[VoiceRecorder] Transcript:', outputTranscript);
      this.voiceService.setEnhancedText(result.improvement.improved);
      this.voiceService.setTranscript(outputTranscript);
      this.publishLiveTranscript(outputTranscript, true);
    } catch (error: unknown) {
      if (
        error instanceof HttpErrorResponse &&
        error.status === 404 &&
        error.url?.endsWith('/process')
      ) {
        console.warn(
          '[VoiceRecorder] Combined processing endpoint is unavailable; retrying with transcription only.'
        );
        await this.transcribeOnly(audioBlob);
        return;
      }
      this.reportProcessingError('Audio processing failed', error);
    }
  }

  private reportProcessingError(context: string, error: unknown): void {
    console.error(`[VoiceRecorder] ${context}:`, error);

    if (error instanceof HttpErrorResponse) {
      const responseMessage = typeof error.error === 'string'
        ? error.error.slice(0, 200)
        : typeof error.error?.error === 'string'
          ? error.error.error
          : typeof error.error?.message === 'string'
            ? error.error.message
            : '';
      const requestUrl = error.url ? ` at ${error.url}` : '';
      const message = error.status === 0
        ? `${context}: Could not reach the backend. Check that the server is running.`
        : `${context} (HTTP ${error.status})${requestUrl}${responseMessage ? `: ${responseMessage}` : ''}`;
      this.voiceService.setError(message);
      return;
    }

    this.voiceService.setError(
      error instanceof Error ? `${context}: ${error.message}` : context
    );
  }

  private async toOutputScript(transcript: string): Promise<string> {
    if (!this.romanizeIndianLanguages() || !['hi', 'mr'].includes(this.language())) {
      return transcript;
    }

    const result = await this.grokService
      .transliterateText(transcript, this.language())
      .toPromise();
    const output = result?.text?.trim();
    if (!output) {
      throw new Error('The transliteration service returned no text.');
    }
    return output;
  }

  formatTime(seconds: number): string {
    const m = Math.floor(seconds / 60).toString().padStart(2, '0');
    const s = (seconds % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  }

  ngOnDestroy(): void {
    this.stopLiveGroqFallback();
    this.clearSpeechRecognitionWatchdog();
    this.speechRecognition?.abort();
    if (this.voiceService.isRecording()) this.voiceService.cancelRecording();
    clearInterval(this.waveformInterval);
    cancelAnimationFrame(this.animationFrameId);
  }
}