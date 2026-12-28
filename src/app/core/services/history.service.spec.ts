import { TestBed } from '@angular/core/testing';
import { HistoryService } from './history.service';

describe('HistoryService', () => {
  let historyService: HistoryService;

  beforeEach(() => {
    localStorage.removeItem('wisperflow_documents');
    localStorage.removeItem('wisperflow_active_document');
    TestBed.configureTestingModule({ providers: [HistoryService] });
    historyService = TestBed.inject(HistoryService);
  });

  afterEach(() => {
    localStorage.removeItem('wisperflow_documents');
    localStorage.removeItem('wisperflow_active_document');
  });

  it('resets word and character counts when page content is cleared', () => {
    historyService.createDocument({ title: 'Clear test', content: 'three words here' });

    historyService.setActiveContent('');

    const document = historyService.getActiveDocument();
    expect(document?.content).toBe('');
    expect(document?.wordCount).toBe(0);
    expect(document?.characterCount).toBe(0);
  });
});
