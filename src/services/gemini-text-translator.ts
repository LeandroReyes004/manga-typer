import {
  TEXT_ROLES,
  type BubbleShape,
  type MangaBubble,
  type TextRole,
} from '../core/types/project-profile';

const GEMINI_API_KEY_STORAGE = 'manga-typer.gemini-api-key.v1';
export const GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
export const GEMINI_MAX_OUTPUT_TOKENS = 8192;
export const GEMINI_TEXT_TIMEOUT_MS = 25_000;
export const GEMINI_VISION_TIMEOUT_MS = 45_000;
export const CLOUD_API_TIMEOUT_MS = 18_000;

export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = CLOUD_API_TIMEOUT_MS,
  providerLabel = 'API IA',
): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(
        `${providerLabel}: tiempo de espera agotado (${Math.round(timeoutMs / 1000)}s).`,
      );
    }
    throw err;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export type SourceLanguageOption = 'auto' | 'ja' | 'ko' | 'en';
export type TargetLanguageOption = 'es-neutral' | 'es-es' | 'en';

export const SOURCE_LANGUAGE_LABELS: Record<SourceLanguageOption, string> = {
  auto: 'Auto-detectar',
  ja: 'Japonés (Manga)',
  ko: 'Coreano (Manhwa)',
  en: 'Inglés (Scan/Cómic)',
};

export const TARGET_LANGUAGE_LABELS: Record<TargetLanguageOption, string> = {
  'es-neutral': 'Español (Neutro/Latino)',
  'es-es': 'Español (España)',
  en: 'Inglés',
};

export class CloudApiHttpError extends Error {
  readonly status: number;
  readonly provider: 'gemini' | 'nvidia';

  constructor(provider: 'gemini' | 'nvidia', status: number, message: string) {
    super(message);
    this.name = 'CloudApiHttpError';
    this.status = status;
    this.provider = provider;
  }
}

export function isFailoverStatusError(err: unknown): boolean {
  if (err instanceof CloudApiHttpError) {
    return err.status === 429 || err.status === 503 || err.status === 502 || err.status === 504;
  }
  if (err instanceof Error) {
    return /\b(429|503)\b/.test(err.message);
  }
  return false;
}

async function fetchGeminiWith503Retry(
  url: string,
  init: RequestInit,
  timeoutMs = GEMINI_TEXT_TIMEOUT_MS,
  retryDelayMs = 1200,
): Promise<Response> {
  const first = await fetchWithTimeout(url, init, timeoutMs, 'Gemini');
  if (first.status !== 503) {
    return first;
  }
  await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
  return fetchWithTimeout(url, init, timeoutMs, 'Gemini');
}

export interface GeminiGenerateContentResponse {
  candidates?: Array<{
    finishReason?: string;
    content?: {
      parts?: Array<{
        text?: string;
        thought?: boolean;
      }>;
    };
  }>;
}

/**
 * Extracts final non-thought text from a Gemini `generateContent` response and
 * fails fast with a clear message if output was truncated by `MAX_TOKENS`.
 */
export function extractGeminiResponseText(
  payload: GeminiGenerateContentResponse,
  contextLabel = GEMINI_MODEL,
): string {
  const candidate = payload.candidates?.[0];
  if (!candidate) {
    throw new Error(`${contextLabel} devolvió una respuesta vacía.`);
  }

  if (candidate.finishReason === 'MAX_TOKENS') {
    throw new Error(
      `${contextLabel} alcanzó el límite de salida (MAX_TOKENS) y la respuesta JSON quedó incompleta. Reduce la cantidad de globos por lote o intenta de nuevo.`,
    );
  }

  const parts = candidate.content?.parts ?? [];
  const visibleText = parts
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text as string)
    .join('')
    .trim();

  if (!visibleText) {
    throw new Error(`${contextLabel} devolvió una respuesta vacía.`);
  }

  return visibleText;
}

export interface GeminiTextInputItem {
  id: string;
  rawText: string;
  shape: BubbleShape;
}

export interface GeminiTranslatedItem {
  id: string;
  /** Contextually cleaned source text (fixes obvious OCR glitches like R/K, I/L, T/1 without altering proper nouns) */
  correctedSourceText?: string;
  translatedText: string;
  role: TextRole;
}

export interface GeminiVisionCropItem {
  id: string;
  rawText: string;
  translatedText: string;
  role: TextRole;
}

export interface GeminiTranslateOptions {
  apiKey: string;
  items: GeminiTextInputItem[];
  glossary: Record<string, string>;
  seriesTitle: string;
  sourceLang?: SourceLanguageOption;
  targetLang?: TargetLanguageOption;
}

export interface GeminiVisionCropsOptions {
  apiKey: string;
  image: HTMLImageElement;
  bubbles: MangaBubble[];
  glossary: Record<string, string>;
  seriesTitle: string;
  sourceLang?: SourceLanguageOption;
  targetLang?: TargetLanguageOption;
  maxCropWidth?: number;
}

export function loadGeminiApiKey(): string {
  if (typeof window === 'undefined' || !window.localStorage) return '';
  try {
    return window.localStorage.getItem(GEMINI_API_KEY_STORAGE) ?? '';
  } catch {
    return '';
  }
}

export function saveGeminiApiKey(apiKey: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const trimmed = apiKey.trim();
    if (trimmed) {
      window.localStorage.setItem(GEMINI_API_KEY_STORAGE, trimmed);
    } else {
      window.localStorage.removeItem(GEMINI_API_KEY_STORAGE);
    }
  } catch {
    // Ignore storage quota issues
  }
}

export function buildGlossaryInstruction(glossary: Record<string, string>): string {
  const lines = Object.entries(glossary)
    .filter(([k, v]) => k.trim() && v.trim())
    .map(([k, v]) => `- ${k} => ${v}`)
    .join('\n');
  return lines ? `\n\nGlosario obligatorio:\n${lines}` : '';
}

export function describeSourceLanguage(sourceLang: SourceLanguageOption): string {
  if (sourceLang === 'ja') return 'Japonés (manga, puede incluir lectura vertical y kanjis)';
  if (sourceLang === 'ko') return 'Coreano (manhwa / webtoon en hangul)';
  if (sourceLang === 'en') return 'Inglés (cómic / scan)';
  return 'Auto-detectar (japonés, coreano, chino o inglés)';
}

export function describeTargetLanguage(targetLang: TargetLanguageOption): string {
  if (targetLang === 'es-es') return 'Español de España natural';
  if (targetLang === 'en') return 'Inglés natural';
  return 'Español Neutro/Latinoamericano natural (sin modismos excesivos)';
}

export function cropBubbleToCompactJpegBase64(
  image: HTMLImageElement,
  bubble: MangaBubble,
  maxCropWidth = 384,
  jpegQuality = 0.82,
): string | null {
  const imgW = image.naturalWidth || image.width;
  const imgH = image.naturalHeight || image.height;

  const sx = Math.max(0, Math.min(imgW - 4, Math.round(bubble.bbox.x)));
  const sy = Math.max(0, Math.min(imgH - 4, Math.round(bubble.bbox.y)));
  const sw = Math.max(4, Math.min(imgW - sx, Math.round(bubble.bbox.width)));
  const sh = Math.max(4, Math.min(imgH - sy, Math.round(bubble.bbox.height)));
  if (sw < 6 || sh < 6) return null;

  const scale = sw > maxCropWidth ? maxCropWidth / sw : 1;
  const outW = Math.max(8, Math.round(sw * scale));
  const outH = Math.max(8, Math.round(sh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, sx, sy, sw, sh, 0, 0, outW, outH);

  const dataUrl = canvas.toDataURL('image/jpeg', jpegQuality);
  const commaIdx = dataUrl.indexOf(',');
  return commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
}

/**
 * Builds the `generateContent` request body for Gemini 3.5 Flash-Lite text translation.
 * Note: Gemini 3.5 Flash-Lite does not support custom `temperature`/`topP`/`topK` or
 * penalty parameters, and uses `thinkingConfig.thinkingLevel` instead.
 */
export function buildGeminiTextRequestBody(options: Omit<GeminiTranslateOptions, 'apiKey'>) {
  const sourceLang = options.sourceLang ?? 'auto';
  const targetLang = options.targetLang ?? 'es-neutral';

  const systemInstruction =
    `Eres un traductor editorial profesional de manga/manhwa para la serie "${options.seriesTitle}".\n` +
    `Idioma origen confirmado: ${describeSourceLanguage(sourceLang)}.\n` +
    `Idioma destino obligatorio: ${describeTargetLanguage(targetLang)}.\n` +
    'Reglas estrictas:\n' +
    '1. Recibirás texto extraído por OCR local (puede contener pequeños errores de lectura; corrígelos por contexto narrativo).\n' +
    '2. Devuelve `correctedSourceText` en el MISMO idioma origen corrigiendo únicamente errores evidentes de OCR (letras confundidas como R/K, I/L, T/1 o palabras pegadas). NO cambies nombres propios, NO inventes texto y si la lectura original ya es correcta devuélvela igual.\n' +
    '3. Traduce de forma natural, expresiva y concisa en `translatedText` para caber en globos de cómic.\n' +
    '4. Asigna automáticamente el rol tipográfico exacto a cada globo según texto y forma (`shape`): ' +
    'dialogue, shout, whisper, thought, narration, floating (texto flotante sin globo sobre arte) o sfx.\n' +
    '5. Respeta estrictamente el glosario de nombres y técnicas.\n' +
    '6. Conserva exactamente el mismo `id` recibido en cada objeto.' +
    buildGlossaryInstruction(options.glossary);

  return {
    system_instruction: {
      parts: [{ text: systemInstruction }],
    },
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: JSON.stringify({
              sourceLanguage: sourceLang,
              targetLanguage: targetLang,
              bubbles: options.items,
            }),
          },
        ],
      },
    ],
    generationConfig: {
      maxOutputTokens: GEMINI_MAX_OUTPUT_TOKENS,
      thinkingConfig: {
        thinkingLevel: 'MINIMAL',
        includeThoughts: false,
      },
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            id: { type: 'STRING' },
            correctedSourceText: { type: 'STRING' },
            translatedText: { type: 'STRING' },
            role: {
              type: 'STRING',
              enum: ['dialogue', 'shout', 'whisper', 'thought', 'narration', 'floating', 'sfx'],
            },
          },
          required: ['id', 'correctedSourceText', 'translatedText', 'role'],
        },
      },
    },
  };
}

/**
 * Lightweight text-only Gemini translator (never uploads images).
 */
export async function translateWithGeminiTextApi(
  options: GeminiTranslateOptions,
): Promise<GeminiTranslatedItem[]> {
  const apiKey = options.apiKey.trim();
  if (!apiKey) {
    throw new Error(
      'Introduce tu Gemini API Key en la configuración del Pipeline IA para usar Google Gemini.',
    );
  }

  if (options.items.length === 0) {
    return [];
  }

  const requestBody = buildGeminiTextRequestBody(options);

  const response = await fetchGeminiWith503Retry(
    `${GEMINI_ENDPOINT}?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody),
    },
    GEMINI_TEXT_TIMEOUT_MS,
  );

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const errBody = (await response.json()) as { error?: { message?: string } };
      if (errBody.error?.message) {
        detail = errBody.error.message;
      }
    } catch {
      // keep status text
    }
    throw new CloudApiHttpError('gemini', response.status, `Gemini API (${response.status}): ${detail}`);
  }

  const payload = (await response.json()) as GeminiGenerateContentResponse;
  const rawJsonText = extractGeminiResponseText(payload, GEMINI_MODEL);

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJsonText);
  } catch {
    throw new Error(`${GEMINI_MODEL} devolvió un JSON inválido o truncado al traducir.`);
  }
  const rawList = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' &&
        parsed !== null &&
        Array.isArray((parsed as { items?: unknown }).items)
      ? (parsed as { items: unknown[] }).items
      : [];

  const results: GeminiTranslatedItem[] = [];
  for (const entry of rawList) {
    if (typeof entry !== 'object' || entry === null) continue;
    const rec = entry as Record<string, unknown>;
    if (typeof rec.id !== 'string' || typeof rec.translatedText !== 'string') continue;
    const roleStr = typeof rec.role === 'string' ? rec.role : 'dialogue';
    const validRole: TextRole = (TEXT_ROLES as readonly string[]).includes(roleStr)
      ? (roleStr as TextRole)
      : 'dialogue';
    const correctedSourceText =
      typeof rec.correctedSourceText === 'string' && rec.correctedSourceText.trim().length > 0
        ? rec.correctedSourceText.trim()
        : undefined;
    results.push({
      id: rec.id,
      ...(correctedSourceText !== undefined ? { correctedSourceText } : {}),
      translatedText: rec.translatedText.trim(),
      role: validRole,
    });
  }

  return results;
}

export interface GeminiVisionCropInput {
  id: string;
  shape: BubbleShape;
  jpegBase64: string;
}

/**
 * Builds the `generateContent` multimodal request body for Gemini 3.5 Flash-Lite Vision crops.
 */
export function buildGeminiVisionRequestBody(options: {
  seriesTitle: string;
  glossary: Record<string, string>;
  sourceLang?: SourceLanguageOption;
  targetLang?: TargetLanguageOption;
  crops: GeminiVisionCropInput[];
}) {
  const sourceLang = options.sourceLang ?? 'auto';
  const targetLang = options.targetLang ?? 'es-neutral';

  const sourceHint =
    sourceLang === 'auto'
      ? 'Detecta automáticamente el idioma original visible en cada recorte.'
      : `El texto original en los recortes está en ${describeSourceLanguage(sourceLang)}. No pierdas tiempo adivinando el idioma.`;

  const parts: Array<
    { text: string } | { inline_data: { mime_type: string; data: string } }
  > = [
    {
      text:
        `Analiza estos ${options.crops.length} recortes individuales de globos/SFX de la obra "${options.seriesTitle}". ` +
        `${sourceHint} ` +
        `Para cada recorte identificado por su \`id\`, transcribe con exactitud el texto original (\`rawText\`), ` +
        `tradúcelo a ${describeTargetLanguage(targetLang)} (\`translatedText\`), y clasifica su rol (\`role\`).`,
    },
  ];

  options.crops.forEach((crop, idx) => {
    parts.push({
      text: `Globo #${idx + 1} — id: "${crop.id}", shape: "${crop.shape}"`,
    });
    parts.push({
      inline_data: {
        mime_type: 'image/jpeg',
        data: crop.jpegBase64,
      },
    });
  });

  const systemInstruction =
    `Eres un especialista en OCR y traducción editorial de manga/manhwa/webtoon para la serie "${options.seriesTitle}".\n` +
    `Idioma origen especificado: ${describeSourceLanguage(sourceLang)}.\n` +
    `Idioma destino obligatorio: ${describeTargetLanguage(targetLang)}.\n` +
    'Reglas:\n' +
    '1. Transcribe exactamente el texto visible en cada recorte (`rawText`), incluyendo onomatopeyas (SFX) si las hay.\n' +
    '2. Traduce de forma natural, concisa y expresiva para caber bien dentro del globo (`translatedText`).\n' +
    '3. Asigna el rol tipográfico exacto (`role`): dialogue, shout, whisper, thought, narration, floating (texto flotante sin globo sobre arte) o sfx.\n' +
    '4. Respeta estrictamente el glosario de nombres/técnicas.\n' +
    '5. Devuelve exactamente un objeto JSON por cada `id` enviado.' +
    buildGlossaryInstruction(options.glossary);

  return {
    system_instruction: {
      parts: [{ text: systemInstruction }],
    },
    contents: [
      {
        role: 'user',
        parts,
      },
    ],
    generationConfig: {
      maxOutputTokens: GEMINI_MAX_OUTPUT_TOKENS,
      thinkingConfig: {
        thinkingLevel: 'MINIMAL',
        includeThoughts: false,
      },
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            id: { type: 'STRING' },
            rawText: { type: 'STRING' },
            translatedText: { type: 'STRING' },
            role: {
              type: 'STRING',
              enum: ['dialogue', 'shout', 'whisper', 'thought', 'narration', 'floating', 'sfx'],
            },
          },
          required: ['id', 'rawText', 'translatedText', 'role'],
        },
      },
    },
  };
}

/**
 * High-accuracy single-call OCR + translation + role detection using Gemini Vision.
 */
export async function extractAndTranslateCropsWithGeminiVision(
  options: GeminiVisionCropsOptions,
): Promise<GeminiVisionCropItem[]> {
  const apiKey = options.apiKey.trim();
  if (!apiKey) {
    throw new Error(
      'Introduce tu Gemini API Key en la configuración del Pipeline IA para usar Gemini Vision Recortes.',
    );
  }

  if (options.bubbles.length === 0) {
    return [];
  }

  const maxCropWidth = options.maxCropWidth ?? 384;
  const crops: GeminiVisionCropInput[] = [];
  for (const bubble of options.bubbles) {
    const jpegBase64 = cropBubbleToCompactJpegBase64(options.image, bubble, maxCropWidth, 0.82);
    if (!jpegBase64) continue;
    crops.push({ id: bubble.id, shape: bubble.shape, jpegBase64 });
  }

  if (crops.length === 0) {
    return [];
  }

  const requestBody = buildGeminiVisionRequestBody({
    seriesTitle: options.seriesTitle,
    glossary: options.glossary,
    sourceLang: options.sourceLang,
    targetLang: options.targetLang,
    crops,
  });

  const response = await fetchGeminiWith503Retry(
    `${GEMINI_ENDPOINT}?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody),
    },
    GEMINI_VISION_TIMEOUT_MS,
  );

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const errBody = (await response.json()) as { error?: { message?: string } };
      if (errBody.error?.message) {
        detail = errBody.error.message;
      }
    } catch {
      // keep status text
    }
    throw new CloudApiHttpError(
      'gemini',
      response.status,
      `Gemini Vision Recortes (${response.status}): ${detail}`,
    );
  }

  const payload = (await response.json()) as GeminiGenerateContentResponse;
  const rawJsonText = extractGeminiResponseText(payload, `${GEMINI_MODEL} Vision`);

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJsonText);
  } catch {
    throw new Error(`${GEMINI_MODEL} Vision devolvió un JSON inválido o truncado.`);
  }
  const rawList = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' &&
        parsed !== null &&
        Array.isArray((parsed as { items?: unknown }).items)
      ? (parsed as { items: unknown[] }).items
      : [];

  const results: GeminiVisionCropItem[] = [];
  for (const entry of rawList) {
    if (typeof entry !== 'object' || entry === null) continue;
    const rec = entry as Record<string, unknown>;
    if (typeof rec.id !== 'string') continue;
    const roleStr = typeof rec.role === 'string' ? rec.role : 'dialogue';
    const validRole: TextRole = (TEXT_ROLES as readonly string[]).includes(roleStr)
      ? (roleStr as TextRole)
      : 'dialogue';

    results.push({
      id: rec.id,
      rawText: typeof rec.rawText === 'string' ? rec.rawText.trim() : '',
      translatedText:
        typeof rec.translatedText === 'string' ? rec.translatedText.trim() : '',
      role: validRole,
    });
  }

  return results;
}
