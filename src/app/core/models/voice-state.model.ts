export type VoiceRecordingState = 'idle' | 'recording' | 'paused' | 'processing' | 'completed' | 'error';

export interface VoiceState {
  status: VoiceRecordingState;
  duration: number; // seconds
  audioLevel: number; // 0-1
  transcript: string;
  enhancedText: string;
  error: string | null;
  isProcessing: boolean;
}

export interface TranscriptionResult {
  text: string;
  confidence: number;
  language: string;
}

export interface ImprovementResult {
  original: string;
  improved: string;
  tone: string;
  language: string;
}