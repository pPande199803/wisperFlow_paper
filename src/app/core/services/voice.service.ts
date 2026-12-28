import { Injectable, signal, effect, inject, PLATFORM_ID } from '@angular/core';
import { BehaviorSubject, Observable, fromEvent, interval, Subscription } from 'rxjs';
import { map, distinctUntilChanged } from 'rxjs/operators';
import { VoiceState, VoiceRecordingState, TranscriptionResult } from '../models/voice-state.model';

@Injectable({ providedIn: 'root' })
export class VoiceService {
  private platformId = inject(PLATFORM_ID);

  // MediaRecorder state
  private mediaRecorder: MediaRecorder | null = null;
  private audioChunks: Blob[] = [];
  private stream: MediaStream | null = null;
  private startTime: number = 0;
  private timerSubscription: Subscription | null = null;
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private microphone: MediaStreamAudioSourceNode | null = null;
  private animationFrameId: number = 0;
  private recorderMimeType = 'audio/webm';

  // Signals for reactive state
  readonly voiceState = signal<VoiceState>({
    status: 'idle',
    duration: 0,
    audioLevel: 0,
    transcript: '',
    enhancedText: '',
    error: null,
    isProcessing: false,
  });

  readonly isSupported = signal<boolean>(false);

  constructor() {
    // Check browser support
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      this.isSupported.set(
        !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) &&
        !!(window.MediaRecorder || (window as any).MediaRecorder)
      );
    }
  }

  async startRecording(): Promise<void> {
    if (!this.isSupported()) {
      this.voiceState.update((s) => ({ ...s, error: 'Voice recording is not supported in this browser' }));
      return;
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.setupAudioAnalysis();
      const options: MediaRecorderOptions = {};
      if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) {
        options.mimeType = 'audio/webm;codecs=opus';
      } else if (MediaRecorder.isTypeSupported('audio/webm')) {
        options.mimeType = 'audio/webm';
      } else if (MediaRecorder.isTypeSupported('audio/mp4')) {
        options.mimeType = 'audio/mp4';
      }
      this.recorderMimeType = options.mimeType || 'audio/webm';
      this.mediaRecorder = new MediaRecorder(this.stream, options);
      this.audioChunks = [];
      this.mediaRecorder.ondataavailable = (event: BlobEvent) => {
        if (event.data.size > 0) { this.audioChunks.push(event.data); }
      };
      this.mediaRecorder.onstop = async () => {
        this.stopAudioAnalysis();
        if (this.stream) {
          this.stream.getTracks().forEach((track) => track.stop());
          this.stream = null;
        }
        this.voiceState.update((s) => ({ ...s, status: 'processing', isProcessing: true }));
      };
      this.mediaRecorder.onerror = (event: Event) => {
        console.error('MediaRecorder error:', event);
        this.voiceState.update((s) => ({ ...s, status: 'error', error: 'Recording error occurred' }));
      };
      this.mediaRecorder.start(100);
      this.startTime = Date.now();
      this.voiceState.update((s) => ({
        ...s,
        status: 'recording',
        duration: 0,
        audioLevel: 0,
        transcript: '',
        enhancedText: '',
        error: null,
        isProcessing: false
      }));
      this.timerSubscription = interval(1000).subscribe(() => {
        if (this.startTime > 0) {
          const duration = Math.floor((Date.now() - this.startTime) / 1000);
          this.voiceState.update((s) => ({ ...s, duration }));
        }
      });
      this.monitorAudioLevel();
    } catch (err: any) {
      console.error('Microphone access error:', err);
      this.voiceState.update((s) => ({ ...s, status: 'error', error: err?.message || 'Failed to access microphone' }));
    }
  }

  pauseRecording(): void {
    if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
      this.mediaRecorder.pause();
      this.voiceState.update((s) => ({ ...s, status: 'paused' }));
      if (this.timerSubscription) { this.timerSubscription.unsubscribe(); }
    }
  }

  resumeRecording(): void {
    if (this.mediaRecorder && this.mediaRecorder.state === 'paused') {
      this.mediaRecorder.resume();
      this.voiceState.update((s) => ({ ...s, status: 'recording' }));
      this.startTimer();
    }
  }

  stopRecording(): Promise<Blob | null> {
    return new Promise((resolve) => {
      if (!this.mediaRecorder) { resolve(null); return; }
      const handler = () => {
        const mimeType = this.mediaRecorder?.mimeType || this.recorderMimeType || 'audio/webm';
        const audioBlob = new Blob(this.audioChunks, { type: mimeType });
        this.audioChunks = [];
        this.mediaRecorder = null;
        this.timerSubscription?.unsubscribe();
        this.timerSubscription = null;
        resolve(audioBlob);
      };
      if (this.mediaRecorder.state === 'inactive') {
        handler();
      } else {
        this.mediaRecorder.onstop = handler;
        this.stopAudioAnalysis();
        this.timerSubscription?.unsubscribe();
        this.timerSubscription = null;
        if (this.stream) {
          this.stream.getTracks().forEach((track) => track.stop());
          this.stream = null;
        }
        this.mediaRecorder.stop();
      }
      this.voiceState.update((s) => ({ ...s, status: 'processing', isProcessing: true }));
    });
  }

  getAudioBlob(): Blob | null {
    if (this.audioChunks.length > 0) {
      const mimeType = this.mediaRecorder?.mimeType || this.recorderMimeType || 'audio/webm';
      return new Blob(this.audioChunks, { type: mimeType });
    }
    return null;
  }

  isRecording(): boolean {
    return this.mediaRecorder?.state === 'recording' || this.mediaRecorder?.state === 'paused';
  }

  reset(): void {
    this.cancelRecording();
  }

  cancelRecording(): void {
    if (this.mediaRecorder) {
      this.mediaRecorder.ondataavailable = null;
      this.mediaRecorder.onstop = null;
      this.mediaRecorder.onerror = null;
      if (this.mediaRecorder.state !== 'inactive') {
        this.mediaRecorder.stop();
      }
    }

    this.stopAudioAnalysis();
    this.cancelAnimationFrame();
    this.audioChunks = [];
    this.mediaRecorder = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.timerSubscription?.unsubscribe();
    this.timerSubscription = null;
    this.startTime = 0;
    this.voiceState.set({
      status: 'idle', duration: 0, audioLevel: 0,
      transcript: '', enhancedText: '', error: null, isProcessing: false,
    });
  }

  setTranscript(text: string): void {
    this.voiceState.update((s) => ({ ...s, transcript: text, status: 'completed', isProcessing: false }));
  }

  updateLiveTranscript(text: string): void {
    this.voiceState.update((s) => ({ ...s, transcript: text }));
  }

  setEnhancedText(text: string): void {
    this.voiceState.update((s) => ({ ...s, enhancedText: text }));
  }

  setError(message: string): void {
    this.voiceState.update((s) => ({ ...s, status: 'error', error: message, isProcessing: false }));
  }

  clearError(): void {
    this.voiceState.update((s) => ({ ...s, error: null }));
  }

  private setupAudioAnalysis(): void {
    if (typeof window === 'undefined') return;
    this.audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
    this.analyser = this.audioContext.createAnalyser();
    this.analyser.fftSize = 256;
    this.microphone = this.audioContext.createMediaStreamSource(this.stream!);
    this.microphone.connect(this.analyser);
  }

  private stopAudioAnalysis(): void {
    this.cancelAnimationFrame();
    if (this.audioContext && this.audioContext.state !== 'closed') {
      this.audioContext.close();
    }
    this.audioContext = null;
    this.analyser = null;
    this.microphone = null;
  }

  private cancelAnimationFrame(): void {
    if (this.animationFrameId) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = 0;
    }
  }

  private monitorAudioLevel(): void {
    if (!this.analyser) return;
    const bufferLength = this.analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);
    const updateLevel = () => {
      if (!this.analyser) return;
      this.analyser.getByteTimeDomainData(dataArray);
      let sum = 0;
      for (let i = 0; i < bufferLength; i++) {
        sum += Math.abs(dataArray[i] - 128);
      }
      const rms = Math.sqrt(sum / bufferLength);
      const level = Math.min(rms / 128, 1);
      this.voiceState.update((s) => ({ ...s, audioLevel: level }));
      this.animationFrameId = requestAnimationFrame(updateLevel);
    };
    updateLevel();
  }

  private startTimer(): void {
    this.startTime = Date.now() - this.voiceState().duration * 1000;
    this.timerSubscription = interval(1000).subscribe(() => {
      if (this.startTime > 0) {
        const duration = Math.floor((Date.now() - this.startTime) / 1000);
        this.voiceState.update((s) => ({ ...s, duration }));
      }
    });
  }
}