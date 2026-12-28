import { Component, EventEmitter, inject, effect, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule, FormBuilder, Validators } from '@angular/forms';
import { VoiceService } from '../../core/services/voice.service';
import { HistoryService } from '../../core/services/history.service';
import { Document } from '../../core/models/document.model';
import { WritingPreferencesService } from '../../core/services/writing-preferences.service';

@Component({
  selector: 'app-settings',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule],
  templateUrl: './settings.component.html',
  styleUrl: './settings.component.css'
})
export class SettingsComponent {
  @Output() readonly closeSettings = new EventEmitter<void>();

  private voiceService = inject(VoiceService);
  private historyService = inject(HistoryService);
  private fb = inject(FormBuilder);
  private preferences = inject(WritingPreferencesService);

  readonly voiceState = this.voiceService.voiceState.asReadonly();

  // Settings signals
  readonly language = this.preferences.language;
  readonly romanizeIndianLanguages = this.preferences.romanizeIndianLanguages;
  readonly tone = this.preferences.tone;
  readonly aiEnhanced = this.preferences.aiEnhanced;
  readonly customInstructions = this.preferences.customInstructions;

  // Form for custom instructions
  settingsForm = this.fb.group({
    language: ['en'],
    tone: ['professional'],
    aiEnhanced: [true],
    customInstructions: ['']
  });

  // Available options
  readonly languages = [
    { code: 'en', name: 'English', native: 'English' },
    { code: 'hi', name: 'Hindi', native: 'हिन्दी' },
    { code: 'mr', name: 'Marathi', native: 'मराठी' }
  ];

  readonly tones = [
    { value: 'professional', label: 'Professional', icon: '💼' },
    { value: 'casual', label: 'Casual', icon: '😊' },
    { value: 'friendly', label: 'Friendly', icon: '🤗' },
    { value: 'formal', label: 'Formal', icon: '📋' }
  ];

  // Recent documents
  readonly recentDocuments = this.historyService.allDocuments;

  constructor() {
    // Sync form values with signals
    effect(() => {
      this.settingsForm.patchValue({
        language: this.language(),
        tone: this.tone(),
        aiEnhanced: this.aiEnhanced(),
        customInstructions: this.customInstructions()
      }, { emitEvent: false });
    });

    // Listen to form changes
    this.settingsForm.valueChanges.subscribe(() => {
      const val = this.settingsForm.value;
      if (val.language) this.language.set(val.language);
      if (val.tone) this.tone.set(val.tone);
      if (typeof val.aiEnhanced === 'boolean') this.aiEnhanced.set(val.aiEnhanced);
      if (val.customInstructions) this.customInstructions.set(val.customInstructions);
    });
  }

  selectLanguage(code: string): void {
    this.language.set(code);
    this.settingsForm.patchValue({ language: code });
  }

  toggleRomanizedScript(event: Event): void {
    const input = event.target;
    if (input instanceof HTMLInputElement) {
      this.romanizeIndianLanguages.set(input.checked);
    }
  }

  selectTone(tone: string): void {
    this.tone.set(tone);
    this.settingsForm.patchValue({ tone: tone });
  }

  toggleAIEnhanced(): void {
    this.aiEnhanced.update(v => !v);
    this.settingsForm.patchValue({ aiEnhanced: this.aiEnhanced() });
  }

  getLanguageFlag(code: string): string {
    const languageFlags: Record<string, string> = {
      en: '🇺🇸',
      hi: '🇮🇳',
      mr: '🇮🇳'
    };
    return languageFlags[code] || '🌐';
  }

  openDocument(doc: Document): void {
    this.historyService.setActiveDocument(doc.id);
  }

  getDocumentTitle(doc: { title: string }): string {
    return doc.title || 'Untitled';
  }

  getDocumentPreview(doc: { content: string }): string {
    const content = doc.content || '';
    return content.length > 80 ? `${content.substring(0, 80)}...` : content;
  }

  getDocumentDate(doc: { updatedAt: Date }): string {
    return new Date(doc.updatedAt).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  getToneIcon(tone: string): string {
    const toneMap: Record<string, string> = {
      professional: '💼',
      casual: '😊',
      friendly: '🤗',
      formal: '📋'
    };
    return toneMap[tone] || '📝';
  }

  isLanguageSelected(code: string): boolean {
    return this.language() === code;
  }

  isToneSelected(tone: string): boolean {
    return this.tone() === tone;
  }
}