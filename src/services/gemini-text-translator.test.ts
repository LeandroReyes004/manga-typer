import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildGeminiTextRequestBody,
  buildGeminiVisionRequestBody,
  extractGeminiResponseText,
  GEMINI_ENDPOINT,
  GEMINI_MAX_OUTPUT_TOKENS,
  GEMINI_MODEL,
  translateWithGeminiTextApi,
} from './gemini-text-translator';

describe('gemini-3.5-flash-lite generateContent migration', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('centralizes the model ID and keeps the generateContent endpoint', () => {
    expect(GEMINI_MODEL).toBe('gemini-3.5-flash-lite');
    expect(GEMINI_ENDPOINT).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
    );
    expect(GEMINI_MAX_OUTPUT_TOKENS).toBeGreaterThanOrEqual(8192);
  });

  it('omits unsupported sampling/penalty params and sets thinkingConfig MINIMAL for text & vision', () => {
    const textBody = buildGeminiTextRequestBody({
      items: [{ id: 'b1', rawText: '待っていたぞ', shape: 'ellipse' }],
      glossary: { 黒鉄: 'Kurogane' },
      seriesTitle: 'Kurogane',
      sourceLang: 'ja',
      targetLang: 'es-neutral',
    });

    const visionBody = buildGeminiVisionRequestBody({
      seriesTitle: 'Kurogane',
      glossary: { 黒鉄: 'Kurogane' },
      sourceLang: 'en',
      targetLang: 'es-neutral',
      crops: [{ id: 'b1', shape: 'ellipse', jpegBase64: 'AAAA' }],
    });

    for (const body of [textBody, visionBody]) {
      const cfg = body.generationConfig as Record<string, unknown>;
      expect(cfg).not.toHaveProperty('temperature');
      expect(cfg).not.toHaveProperty('topP');
      expect(cfg).not.toHaveProperty('topK');
      expect(cfg).not.toHaveProperty('frequencyPenalty');
      expect(cfg).not.toHaveProperty('presencePenalty');
      expect(cfg.maxOutputTokens).toBe(GEMINI_MAX_OUTPUT_TOKENS);
      expect(cfg.responseMimeType).toBe('application/json');
      expect(cfg.thinkingConfig).toEqual({
        thinkingLevel: 'MINIMAL',
        includeThoughts: false,
      });
      expect(body.contents[body.contents.length - 1].role).toBe('user');
    }
  });

  it('ignores thought parts and reports MAX_TOKENS truncation explicitly', () => {
    const visible = extractGeminiResponseText({
      candidates: [
        {
          finishReason: 'STOP',
          content: {
            parts: [
              { thought: true, text: 'internal reasoning...' },
              { text: '[{"id":"b1","translatedText":"Hola","role":"dialogue"}]' },
            ],
          },
        },
      ],
    });
    expect(visible).toBe('[{"id":"b1","translatedText":"Hola","role":"dialogue"}]');

    expect(() =>
      extractGeminiResponseText({
        candidates: [
          {
            finishReason: 'MAX_TOKENS',
            content: { parts: [{ text: '[{"id":"b1","translated' }] },
          },
        ],
      }),
    ).toThrow(/MAX_TOKENS/);
  });

  it('translates a dense page of 35 bubbles cleanly with maxOutputTokens=8192', async () => {
    const denseItems = Array.from({ length: 35 }, (_, idx) => ({
      id: `bubble-${idx + 1}`,
      rawText: `Original dialogue line #${idx + 1} with enough length to test full page JSON output.`,
      shape: (idx % 5 === 0 ? 'rectangle' : 'ellipse') as 'rectangle' | 'ellipse',
    }));

    const expectedResponse = denseItems.map((item, idx) => ({
      id: item.id,
      translatedText: `Línea traducida #${idx + 1} lista para maquetar en el globo.`,
      role: idx % 5 === 0 ? 'narration' : 'dialogue',
    }));

    let capturedUrl = '';
    let capturedBody: Record<string, unknown> = {};

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        capturedUrl = String(input);
        capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            candidates: [
              {
                finishReason: 'STOP',
                content: {
                  parts: [{ text: JSON.stringify(expectedResponse) }],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    );

    const translated = await translateWithGeminiTextApi({
      apiKey: 'dummy-test-key',
      items: denseItems,
      glossary: { Kurogane: 'Kurogane' },
      seriesTitle: 'Dense Page Test',
      sourceLang: 'en',
      targetLang: 'es-neutral',
    });

    expect(capturedUrl).toContain('models/gemini-3.5-flash-lite:generateContent');
    const genCfg = capturedBody.generationConfig as Record<string, unknown>;
    expect(genCfg.maxOutputTokens).toBe(8192);
    expect(genCfg).not.toHaveProperty('temperature');
    expect(translated).toHaveLength(35);
    expect(translated[0]).toEqual({
      id: 'bubble-1',
      translatedText: 'Línea traducida #1 lista para maquetar en el globo.',
      role: 'narration',
    });
    expect(translated[34].id).toBe('bubble-35');
  });
});
