import { Component, signal, inject, effect, HostListener, AfterViewInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { VoiceService } from '../../core/services/voice.service';
import { HistoryService } from '../../core/services/history.service';
import { Document } from '../../core/models/document.model';
import { SettingsComponent } from '../settings/settings.component';
import { TextEditorComponent } from '../text-editor/text-editor.component';
import { VoiceRecorderComponent } from '../voice-recorder/voice-recorder.component';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [
    CommonModule,
    SettingsComponent,
    TextEditorComponent,
    VoiceRecorderComponent
  ],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.css'
})
export class DashboardComponent implements AfterViewInit {
  private voiceService = inject(VoiceService);
  private historyService = inject(HistoryService);
  private isMobileViewport = typeof window !== 'undefined' && window.innerWidth <= 1024;

  readonly voiceState = this.voiceService.voiceState.asReadonly();
  readonly isSupported = this.voiceService.isSupported.asReadonly();

  // UI signals
  readonly showSidebar = signal<boolean>(
    typeof window === 'undefined' || window.innerWidth > 1024
  );
  readonly activeDoc = signal<Document | null>(null);
  readonly isNewDocument = signal<boolean>(false);
  readonly newDocTitle = signal<string>('');

  constructor() {
    effect(() => {
      const doc = this.historyService.getActiveDocument();
      this.activeDoc.set(doc || null);
    });
  }

  ngAfterViewInit(): void {
    // Ensure we have an active document
    if (!this.activeDoc()) {
      this.createNewDocument();
    }
  }

  @HostListener('document:keydown.space', ['$event'])
  handleSpaceKey(event: Event) {
    if (!(event instanceof KeyboardEvent)) return;
    const target = event.target as HTMLElement;
    const isInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;
    if (!isInput) {
      event.preventDefault();
    }
  }

  @HostListener('document:keydown.escape', ['$event'])
  handleEscapeKey(event: Event) {
    if (window.innerWidth <= 1024 && this.showSidebar()) {
      this.closeSettings();
    }
  }

  @HostListener('window:resize')
  handleViewportResize(): void {
    const isMobileViewport = window.innerWidth <= 1024;
    if (isMobileViewport === this.isMobileViewport) return;

    this.isMobileViewport = isMobileViewport;
    this.showSidebar.set(!isMobileViewport);
  }

  toggleSettings(): void {
    this.showSidebar.update((isOpen) => !isOpen);
  }

  closeSettings(): void {
    this.showSidebar.set(false);
  }

  createNewDocument(): void {
    this.isNewDocument.set(true);
    this.newDocTitle.set('');
  }

  saveNewDocument(title: string): void {
    if (!title.trim()) title = 'Untitled Document';
    const doc = this.historyService.createDocument({
      title: title.trim(),
      language: 'en',
      tone: 'professional'
    });
    this.activeDoc.set(doc);
    this.isNewDocument.set(false);
  }

  cancelNewDocument(): void {
    this.isNewDocument.set(false);
    if (!this.activeDoc()) {
      this.createNewDocument();
    }
  }

  clearCurrentPage(): void {
    const doc = this.activeDoc();
    if (!doc?.content || !confirm('Clear all text from this page? This cannot be undone.')) {
      return;
    }
    this.historyService.setActiveContent('');
  }

  deleteCurrentDocument(): void {
    const doc = this.activeDoc();
    if (doc && confirm(`Delete "${doc.title}"?`)) {
      this.historyService.deleteDocument(doc.id);
      const remaining = this.historyService.getDocuments();
      if (remaining.length > 0) {
        this.historyService.setActiveDocument(remaining[0].id);
      } else {
        this.historyService.setActiveDocument(null);
        this.createNewDocument();
      }
    }
  }

  exportAsTXT(): void {
    const doc = this.activeDoc();
    if (!doc) return;
    const blob = new Blob([doc.content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${doc.title}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  exportAsPDF(): void {
    const doc = this.activeDoc();
    if (!doc) return;
    // Simple PDF export using window.print
    const printWindow = window.open('', '_blank');
    if (printWindow) {
      printWindow.document.write(`
        <html>
        <head>
          <title>${doc.title}</title>
          <style>
            body { font-family: 'Courier New', monospace; font-size: 14px; line-height: 1.8; color: #2d241c; padding: 40px; }
            .header { border-bottom: 1px solid #8a7a66; padding-bottom: 20px; margin-bottom: 40px; }
            .title { font-size: 24px; font-weight: bold; margin-bottom: 10px; }
            .date { font-size: 12px; color: #8a7a66; font-family: 'Courier New', monospace; }
            .content { white-space: pre-wrap; }
          </style>
        </head>
        <body>
          <div class="header">
            <div class="title">${doc.title}</div>
            <div class="date">${new Date(doc.updatedAt).toLocaleDateString()}</div>
          </div>
          <div class="content">${doc.content.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</div>
        </body>
        </html>
      `);
      printWindow.document.close();
      printWindow.print();
    }
  }

  copyText(): void {
    const doc = this.activeDoc();
    if (!doc) return;
    navigator.clipboard.writeText(doc.content).then(() => {
      // Show temporary toast
      const toast = document.createElement('div');
      toast.textContent = 'Copied to clipboard';
      toast.style.cssText = 'position:fixed; top:20px; left:50%; transform:translateX(-50%); background:#1a1a1a; color:#fff; padding:12px 24px; border-radius:8px; z-index:10000; box-shadow:0 4px 20px rgba(0,0,0,0.3);';
      document.body.appendChild(toast);
      setTimeout(() => document.body.removeChild(toast), 2000);
    });
  }

  getWordCount(): number {
    const doc = this.activeDoc();
    if (!doc) return 0;
    const text = doc.content;
    if (!text.trim()) return 0;
    return text.trim().split(/\s+/).length;
  }

  getCharacterCount(): number {
    const doc = this.activeDoc();
    if (!doc) return 0;
    return doc.content.length;
  }

  formatTime(seconds: number): string {
    const m = Math.floor(seconds / 60).toString().padStart(2, '0');
    const s = (seconds % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  }
}