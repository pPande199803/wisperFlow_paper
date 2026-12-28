export interface Document {
  id: string;
  title: string;
  content: string;
  createdAt: Date;
  updatedAt: Date;
  wordCount: number;
  characterCount: number;
  language: string;
  tone: string;
  aiEnhanced: boolean;
  customInstructions: string;
}

export interface CreateDocumentRequest {
  title: string;
  content?: string;
  language?: string;
  tone?: string;
  customInstructions?: string;
}

export interface UpdateDocumentRequest {
  title?: string;
  content?: string;
  language?: string;
  tone?: string;
  aiEnhanced?: boolean;
  customInstructions?: string;
}