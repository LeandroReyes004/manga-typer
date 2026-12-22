import { describe, expect, it } from 'vitest';
import type { MangaBubble } from '../core/types/project-profile';
import {
  assessOcrReadingQuality,
  shouldSkipBubbleInPageInpaint,
} from './ocr-quality';

function makeBubble(patch: Partial<MangaBubble>): MangaBubble {
  return {
    id: 'b1',
    bbox: { x: 10, y: 10, width: 100, height: 60 },
    shape: 'rectangle',
    role: 'dialogue',
    sourceText: 'HELLO',
    translatedText: '',
    ...patch,
  };
}

describe('ocr-quality assessment and short-SFX cleaning guard', () => {
  it('accepts clean high-confidence English dialogue and normal ordinals/numbers', () => {
    expect(
      assessOcrReadingQuality({
        text: 'CHAPTER 77 — 3rd PALACE.',
        ocrConfidence: 0.94,
        role: 'dialogue',
        sourceLang: 'en',
      }).status,
    ).toBe('ok');
  });

  it('flags empty readings, low confidence, and English digit/case OCR glitches', () => {
    expect(
      assessOcrReadingQuality({ text: '', ocrConfidence: 0.95, role: 'dialogue', sourceLang: 'en' })
        .status,
    ).toBe('uncertain');

    expect(
      assessOcrReadingQuality({ text: '8', ocrConfidence: 0.2, role: 'dialogue', sourceLang: 'en' })
        .status,
    ).toBe('uncertain');

    expect(
      assessOcrReadingQuality({
        text: 'ATTEMPT 1O ASSASSINATE 1HE FAMILY',
        ocrConfidence: 0.93,
        role: 'dialogue',
        sourceLang: 'en',
      }).status,
    ).toBe('uncertain');

    expect(
      assessOcrReadingQuality({
        text: 'TO THINK YOU SiiLL HavE STkENGTH',
        ocrConfidence: 0.89,
        role: 'dialogue',
        sourceLang: 'en',
      }).status,
    ).toBe('uncertain');
  });

  it('marks 1-2 char low-confidence SFX as uncertain and skips them from page cleaning until approved', () => {
    const q = assessOcrReadingQuality({
      text: 'S',
      ocrConfidence: 0.79,
      role: 'sfx',
      sourceLang: 'en',
    });
    expect(q.status).toBe('uncertain');
    expect(q.reason).toContain('SFX corto');

    const unapprovedSfx = makeBubble({
      role: 'sfx',
      sourceText: 'S',
      ocrConfidence: 0.79,
      ocrStatus: q.status,
    });
    expect(shouldSkipBubbleInPageInpaint(unapprovedSfx)).toBe(true);

    // Once user approves the short SFX, page cleaning includes it
    const approvedSfx = makeBubble({
      ...unapprovedSfx,
      ocrStatus: 'approved',
    });
    expect(shouldSkipBubbleInPageInpaint(approvedSfx)).toBe(false);

    // Normal high-confidence multi-letter SFX ("WHOOSH") is NOT skipped
    const strongSfxQ = assessOcrReadingQuality({
      text: 'WHOOSH',
      ocrConfidence: 0.91,
      role: 'sfx',
      sourceLang: 'en',
    });
    expect(strongSfxQ.status).toBe('ok');
  });
});
