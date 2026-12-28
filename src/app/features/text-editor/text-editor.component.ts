import { Component, signal, effect, inject, HostListener, AfterViewInit, OnDestroy, ElementRef, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HistoryService } from '../../core/services/history.service';
import { VoiceService } from '../../core/services/voice.service';
import { Document } from '../../core/models/document.model';

interface LiveTranscriptionUpdate {
  sessionId: string;
  text: string;
  final: boolean;
  cancelled?: boolean;
}

function isLiveTranscriptionUpdate(value: unknown): value is LiveTranscriptionUpdate {
  if (typeof value !== 'object' || value === null) return false;
  const update = value as Partial<LiveTranscriptionUpdate>;
  return typeof update.sessionId === 'string'
    && typeof update.text === 'string'
    && typeof update.final === 'boolean'
    && (update.cancelled === undefined || typeof update.cancelled === 'boolean');
}

@Component({
  selector: 'app-text-editor',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './text-editor.component.html',
  styleUrl: './text-editor.component.css'
})
export class TextEditorComponent implements AfterViewInit, OnDestroy {
  @ViewChild('editorContent') editorContent!: ElementRef<HTMLElement>;

  private historyService = inject(HistoryService);
  private voiceService = inject(VoiceService);

  // Signals
  readonly content = signal<string>('');
  readonly title = signal<string>('Untitled Document');
  readonly isTyping = signal<boolean>(false);
  readonly cursorPosition = signal<number>(0);
  readonly currentDate = new Date();

  // Typing animation state
  private typingTimeout: any = null;
  private readonly typingSpeed = 30; // ms per character
  private liveTypingTimer: number | null = null;
  private liveTypingGeneration = 0;

  constructor() {
    // Sync with history service active document
    effect(() => {
      const doc = this.historyService.getActiveDocument();
      if (doc) {
        this.title.set(doc.title);
        this.content.set(doc.content);
      }
    });

    // Auto-save content to history service
    effect(() => {
      const c = this.content();
      const doc = this.historyService.getActiveDocument();
      if (doc && doc.content !== c) {
        this.historyService.setActiveContent(c);
      }
    });
  }

  ngAfterViewInit(): void {
    this.focusEditor();
  }

  @HostListener('window:keydown.space', ['$event'])
  handleSpaceKey(event: Event) {
    // Space to start/stop recording only if editor is not focused
    if (document.activeElement !== this.editorContent?.nativeElement) {
      event.preventDefault();
      // This will be handled by the voice recorder component via a global service
    }
  }

  @HostListener('window:keydown.escape', ['$event'])
  handleEscapeKey(event: Event) {
    // Voice recording is cancelled by the recorder component.
  }

  @HostListener('document:voice-transcription', ['$event'])
  handleVoiceTranscription(event: Event): void {
    if (event instanceof CustomEvent && typeof event.detail === 'string') {
      this.insertTextAtCursor(event.detail);
    }
  }

  @HostListener('document:voice-live-transcription', ['$event'])
  handleLiveTranscription(event: Event): void {
    if (!(event instanceof CustomEvent) || !isLiveTranscriptionUpdate(event.detail)) return;

    const update = event.detail;
    const editor = this.editorContent.nativeElement;
    let transcriptElement = Array.from(
      editor.querySelectorAll<HTMLElement>('[data-live-transcription]')
    ).find((element) => element.dataset['liveTranscription'] === update.sessionId);

    if (update.cancelled) {
      this.clearLiveTypingAnimation();
      this.setTypingActivity(false);
      if (transcriptElement) {
        const previousSibling = transcriptElement.previousSibling;
        transcriptElement.remove();
        if (previousSibling instanceof Text && previousSibling.data === ' ') {
          previousSibling.remove();
        }
      }
      return;
    }

    if (!transcriptElement) {
      transcriptElement = document.createElement('span');
      transcriptElement.dataset['liveTranscription'] = update.sessionId;

      const selection = window.getSelection();
      const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
      if (range && editor.contains(range.commonAncestorContainer)) {
        range.deleteContents();
        range.insertNode(transcriptElement);
        range.setStartAfter(transcriptElement);
        range.collapse(true);
        selection?.removeAllRanges();
        selection?.addRange(range);
      } else {
        const separator = editor.innerText && !/\s$/.test(editor.innerText) ? ' ' : '';
        if (separator) editor.appendChild(document.createTextNode(separator));
        editor.appendChild(transcriptElement);
      }
    }

    if (update.final) {
      this.clearLiveTypingAnimation();
      this.setTypingActivity(false);
      transcriptElement.textContent = update.text;
      transcriptElement.replaceWith(document.createTextNode(update.text));
      this.content.set(editor.innerHTML);
    } else {
      this.typeLiveText(transcriptElement, update.text);
    }
  }

  private typeLiveText(element: HTMLElement, text: string): void {
    this.setTypingActivity(true, false);
    this.clearLiveTypingAnimation();
    const currentText = Array.from(element.textContent || '');
    const targetText = Array.from(text);
    let prefixLength = 0;

    while (
      prefixLength < currentText.length &&
      prefixLength < targetText.length &&
      currentText[prefixLength] === targetText[prefixLength]
    ) {
      prefixLength += 1;
    }

    element.textContent = targetText.slice(0, prefixLength).join('');
    const generation = this.liveTypingGeneration;
    let index = prefixLength;

    const typeNextCharacter = (): void => {
      if (generation !== this.liveTypingGeneration) return;
      if (index >= targetText.length) {
        this.liveTypingTimer = null;
        this.setTypingActivity(false);
        return;
      }

      element.append(document.createTextNode(targetText[index]));
      index += 1;
      this.liveTypingTimer = window.setTimeout(typeNextCharacter, this.typingSpeed);
    };

    typeNextCharacter();
  }

  private clearLiveTypingAnimation(): void {
    this.liveTypingGeneration += 1;
    if (this.liveTypingTimer !== null) {
      window.clearTimeout(this.liveTypingTimer);
      this.liveTypingTimer = null;
    }
  }

  focusEditor(): void {
    setTimeout(() => {
      this.editorContent?.nativeElement.focus();
    }, 100);
  }

  onContentChange(event: Event): void {
    const target = event.target as HTMLElement;
    this.content.set(target.innerHTML);
    this.cursorPosition.set(target.innerText.length);
    this.setTypingActivity(true);
  }

  private setTypingActivity(isTyping: boolean, debounce = true): void {
    this.isTyping.set(isTyping);
    clearTimeout(this.typingTimeout);
    this.typingTimeout = isTyping && debounce
      ? setTimeout(() => this.isTyping.set(false), 500)
      : null;
  }

  onTitleChange(event: Event): void {
    const target = event.target as HTMLElement;
    this.title.set(target.innerText);
  }

  onPaste(event: ClipboardEvent): void {
    event.preventDefault();
    const text = event.clipboardData?.getData('text') || '';
    document.execCommand('insertText', false, text);
  }

  insertTextAtCursor(text: string): void {
    const editor = this.editorContent.nativeElement;
    const selection = window.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;

    if (!selection || !range || !editor.contains(range.commonAncestorContainer)) {
      const separator = editor.innerText && !/\s$/.test(editor.innerText) ? ' ' : '';
      const textNode = document.createTextNode(`${separator}${text}`);
      editor.appendChild(textNode);
      this.content.set(editor.innerHTML);
      editor.focus();
      return;
    }

    range.deleteContents();
    const textNode = document.createTextNode(text);
    range.insertNode(textNode);
    range.setStartAfter(textNode);
    range.setEndAfter(textNode);
    selection.removeAllRanges();
    selection.addRange(range);

    this.content.set(editor.innerHTML);
    this.focusEditor();
  }

  insertTranscription(text: string): void {
    this.insertTextAtCursor(text);
  }

  getWordCount(): number {
    const text = this.content();
    if (!text.trim()) return 0;
    return text.trim().split(/\s+/).length;
  }

  getCharacterCount(): number {
    return this.content().length;
  }

  formatTime(seconds: number): string {
    const m = Math.floor(seconds / 60).toString().padStart(2, '0');
    const s = (seconds % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  }

  ngOnDestroy(): void {
    this.clearLiveTypingAnimation();
    clearTimeout(this.typingTimeout);
  }
}