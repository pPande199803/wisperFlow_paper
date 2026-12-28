import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { TranscriptionResult, ImprovementResult } from '../models/voice-state.model';

@Injectable({ providedIn: 'root' })
export class GrokService {
  private readonly apiUrl = this.resolveApiUrl();

  constructor(private http: HttpClient) {}

  private resolveApiUrl(): string {
    if (typeof window === 'undefined') return '/api/voice';

    const hostname = window.location.hostname.toLowerCase();
    const isLoopback = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname);
    const isPrivateNetwork =
      /^(10|192\.168)\.\d{1,3}\.\d{1,3}$/.test(hostname) ||
      /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(hostname);

    return isLoopback || isPrivateNetwork
      ? '/api/voice'
      : 'https://wisper-flow-paper.vercel.app/api/voice';
  }

  private getAudioFilename(audioBlob: Blob): string {
    const type = audioBlob.type.toLowerCase();
    if (type.includes('mp4')) return 'recording.mp4';
    if (type.includes('mpeg') || type.includes('mp3')) return 'recording.mp3';
    if (type.includes('ogg')) return 'recording.ogg';
    if (type.includes('wav')) return 'recording.wav';
    return 'recording.webm';
  }

  /**
   * Send audio to backend for transcription
   */
  transcribeAudio(audioBlob: Blob, language: string): Observable<TranscriptionResult> {
    const formData = new FormData();
    formData.append('audio', audioBlob, this.getAudioFilename(audioBlob));
    formData.append('language', language);

    return this.http.post<TranscriptionResult>(`${this.apiUrl}/transcribe`, formData);
  }

  /**
   * Send text to backend for AI enhancement
   */
  improveText(
    text: string,
    tone: string,
    language: string,
    customInstructions?: string
  ): Observable<ImprovementResult> {
    const body = {
      text,
      tone,
      language,
      customInstructions,
    };
    return this.http.post<ImprovementResult>(`${this.apiUrl}/improve`, body);
  }

  transliterateText(text: string, language: string): Observable<{ text: string }> {
    return this.http.post<{ text: string }>(`${this.apiUrl}/transliterate`, {
      text,
      language
    });
  }

  /**
   * Combined process: transcribe audio then improve
   */
  processAudio(
    audioBlob: Blob,
    tone: string,
    language: string,
    customInstructions?: string
  ): Observable<{ transcription: TranscriptionResult; improvement: ImprovementResult }> {
    const formData = new FormData();
    formData.append('audio', audioBlob, this.getAudioFilename(audioBlob));
    formData.append('tone', tone);
    formData.append('language', language);
    if (customInstructions) {
      formData.append('customInstructions', customInstructions);
    }

    return this.http.post<{
      transcription: TranscriptionResult;
      improvement: ImprovementResult;
    }>(`${this.apiUrl}/process`, formData);
  }
}