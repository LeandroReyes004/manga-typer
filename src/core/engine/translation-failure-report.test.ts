import { describe, expect, it } from 'vitest';
import type { MangaBubble } from '../types/project-profile';
import {
  buildTranslationFailureReport,
  classifyTranslationApiError,
  sanitizeApiErrorMessage,
  type TranslationFailurePageInput,
} from './translation-failure-report';

function makeBubble(
  id: string,
  sourceText: string,
  translatedText = '',
): MangaBubble {
  return {
    id,
    bbox: { x: 10, y: 10, width: 120, height: 60 },
    shape: 'ellipse',
    role: 'dialogue',
    sourceText,
    translatedText,
  };
}

describe('translation-failure-report', () => {
  it('classifies missing key, invalid key (401/403), quota (429) and network errors', () => {
    expect(
      classifyTranslationApiError(new Error('Falta API Key de Gemini en Ajustes IA')).category,
    ).toBe('missing_key');
    expect(
      classifyTranslationApiError(new Error('Gemini API (403): API_KEY_INVALID')).category,
    ).toBe('invalid_key');
    expect(
      classifyTranslationApiError(new Error('NVIDIA NIM (401): Unauthorized')).category,
    ).toBe('invalid_key');
    expect(
      classifyTranslationApiError(new Error('Gemini API (429): RESOURCE_EXHAUSTED quota exceeded'))
        .category,
    ).toBe('quota_exceeded');
    expect(
      classifyTranslationApiError(new Error('Tiempo de espera agotado (timeout 20s)')).category,
    ).toBe('timeout_or_network');
  });

  it('redacts any accidental API keys or Bearer tokens from error messages', () => {
    const raw =
      'Request failed for https://example.test?key=AIzaSySecretKeyValue1234567890 with Bearer nvapi-SecretTokenValue1234567890 and AQ.AbcDefGhIjKlMnOpQrStUvWxYz123';
    const sanitized = sanitizeApiErrorMessage(raw);
    expect(sanitized).not.toContain('AIzaSySecretKeyValue1234567890');
    expect(sanitized).not.toContain('nvapi-SecretTokenValue1234567890');
    expect(sanitized).not.toContain('AQ.AbcDefGhIjKlMnOpQrStUvWxYz123');
    expect(sanitized).toContain('[CLAVE-OCULTA]');
  });

  it('counts exact untranslated bubbles on active page and across ALL chapter pages (no fixed limit)', () => {
    const pages: TranslationFailurePageInput[] = Array.from({ length: 75 }, (_, idx) => ({
      id: `p-${idx + 1}`,
      fileName: `${String(idx + 1).padStart(2, '0')}.jpg`,
      balloons:
        idx === 0
          ? [
              makeBubble('b1', 'Hello', 'Hola'),
              makeBubble('b2', 'Wait!', ''),
              makeBubble('b3', 'Run!', ''),
              makeBubble('b4', '   ', ''), // empty OCR text: not counted as pending
            ]
          : idx < 50
            ? [makeBubble(`b-${idx}-1`, 'Line', '')] // 49 pages with 1 pending each
            : [makeBubble(`b-${idx}-1`, 'Done', 'Listo')], // 25 pages already translated
    }));

    const report = buildTranslationFailureReport({
      pages,
      activePageId: 'p-1',
      operationLabel: 'Traducir página',
      rawError: new Error('Gemini API (401): API key not valid'),
      preservedLocalWork: true,
    });

    expect(report).not.toBeNull();
    expect(report!.category).toBe('invalid_key');
    expect(report!.preservedLocalWork).toBe(true);
    expect(report!.pageUntranslatedCount).toBe(2);
    expect(report!.pageTotalWithTextCount).toBe(3);
    expect(report!.chapterUntranslatedCount).toBe(51); // 2 on p-1 + 49 on p-2..p-50
    expect(report!.chapterPagesWithPendingCount).toBe(50);
    expect(report!.totalPages).toBe(75);
  });

  it('detects partial API responses and returns null when all bubbles were translated', () => {
    const completePages: TranslationFailurePageInput[] = [
      {
        id: 'p-1',
        fileName: '01.jpg',
        balloons: [makeBubble('b1', 'Hi', 'Hola'), makeBubble('b2', '', '')],
      },
    ];
    expect(
      buildTranslationFailureReport({
        pages: completePages,
        activePageId: 'p-1',
        operationLabel: 'Traducir página',
      }),
    ).toBeNull();

    const partialPages: TranslationFailurePageInput[] = [
      {
        id: 'p-1',
        fileName: '01.jpg',
        balloons: [
          makeBubble('b1', 'Hi', 'Hola'),
          makeBubble('b2', 'Missing one', ''),
          makeBubble('b3', 'Missing two', ''),
        ],
      },
    ];
    const partialReport = buildTranslationFailureReport({
      pages: partialPages,
      activePageId: 'p-1',
      operationLabel: 'Traducir página',
    });
    expect(partialReport).not.toBeNull();
    expect(partialReport!.category).toBe('partial_response');
    expect(partialReport!.pageUntranslatedCount).toBe(2);
    expect(partialReport!.chapterUntranslatedCount).toBe(2);
  });
});
