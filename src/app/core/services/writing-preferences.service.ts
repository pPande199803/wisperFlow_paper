import { Injectable, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class WritingPreferencesService {
  readonly language = signal<string>('en');
  readonly romanizeIndianLanguages = signal<boolean>(false);
  readonly tone = signal<string>('professional');
  readonly aiEnhanced = signal<boolean>(true);
  readonly customInstructions = signal<string>('');
}
