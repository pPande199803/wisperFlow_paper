import { Injectable, signal, inject, effect } from '@angular/core';
import { Document, CreateDocumentRequest, UpdateDocumentRequest } from '../models/document.model';

const STORAGE_KEY = 'wisperflow_documents';
const ACTIVE_DOC_KEY = 'wisperflow_active_document';

@Injectable({ providedIn: 'root' })
export class HistoryService {
  private documents = signal<Document[]>(this.loadDocuments());
  private activeDocId = signal<string | null>(this.loadActiveDocId());

  readonly allDocuments = this.documents.asReadonly();
  readonly activeDocumentId = this.activeDocId.asReadonly();

  constructor() {
    // Save to localStorage whenever documents change
    effect(() => {
      const docs = this.documents();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(docs));
    });

    effect(() => {
      const id = this.activeDocId();
      if (id) {
        localStorage.setItem(ACTIVE_DOC_KEY, id);
      }
    });
  }

  /**
   * Get all documents sorted by updatedAt descending
   */
  getDocuments(): Document[] {
    return [...this.documents()].sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  }

  /**
   * Get a document by ID
   */
  getDocument(id: string): Document | undefined {
    return this.documents().find((d) => d.id === id);
  }

  /**
   * Get the active document
   */
  getActiveDocument(): Document | undefined {
    const id = this.activeDocId();
    if (!id) return undefined;
    return this.documents().find((d) => d.id === id);
  }

  /**
   * Create a new document
   */
  createDocument(request: CreateDocumentRequest): Document {
    const now = new Date();
    const doc: Document = {
      id: this.generateId(),
      title: request.title || 'Untitled Document',
      content: request.content || '',
      createdAt: now,
      updatedAt: now,
      wordCount: this.countWords(request.content || ''),
      characterCount: (request.content || '').length,
      language: request.language || 'en',
      tone: request.tone || 'professional',
      aiEnhanced: false,
      customInstructions: request.customInstructions || '',
    };

    this.documents.update((docs) => [...docs, doc]);
    this.activeDocId.set(doc.id);
    return doc;
  }

  /**
   * Update an existing document
   */
  updateDocument(id: string, updates: UpdateDocumentRequest): Document | undefined {
    const docs = this.documents();
    const index = docs.findIndex((d) => d.id === id);
    if (index === -1) return undefined;

    const existing = docs[index];
    const content = updates.content ?? existing.content;
    const updated: Document = {
      ...existing,
      ...updates,
      updatedAt: new Date(),
      wordCount: this.countWords(content),
      characterCount: content.length,
    };

    docs[index] = updated;
    this.documents.set([...docs]);
    return updated;
  }

  /**
   * Delete a document
   */
  deleteDocument(id: string): boolean {
    const docs = this.documents();
    const index = docs.findIndex((d) => d.id === id);
    if (index === -1) return false;

    docs.splice(index, 1);
    this.documents.set([...docs]);

    if (this.activeDocId() === id) {
      this.activeDocId.set(docs.length > 0 ? docs[0].id : null);
    }
    return true;
  }

  /**
   * Set active document
   */
  setActiveDocument(id: string | null): void {
    this.activeDocId.set(id);
  }

  /**
   * Set content of active document
   */
  setActiveContent(content: string): void {
    const id = this.activeDocId();
    if (!id) return;
    this.updateDocument(id, { content });
  }

  /**
   * Count words in text
   */
  private countWords(text: string): number {
    if (!text.trim()) return 0;
    return text.trim().split(/\s+/).length;
  }

  /**
   * Generate unique ID
   */
  private generateId(): string {
    return `doc_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  /**
   * Load documents from localStorage
   */
  private loadDocuments(): Document[] {
    if (typeof localStorage === 'undefined') return [];
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return parsed.map((d: any) => ({
        ...d,
        createdAt: new Date(d.createdAt),
        updatedAt: new Date(d.updatedAt),
      }));
    } catch {
      return [];
    }
  }

  /**
   * Load active document ID from localStorage
   */
  private loadActiveDocId(): string | null {
    if (typeof localStorage === 'undefined') return null;
    try {
      return localStorage.getItem(ACTIVE_DOC_KEY);
    } catch {
      return null;
    }
  }
}