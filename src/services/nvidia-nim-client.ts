import {
  TEXT_ROLES,
  type MangaBubble,
  type TextRole,
} from '../core/types/project-profile';
import {
  buildGlossaryInstruction,
  CloudApiHttpError,
  cropBubbleToCompactJpegBase64,
  describeSourceLanguage,
  describeTargetLanguage,
  extractAndTranslateCropsWithGeminiVision,
  fetchWithTimeout,
  isFailoverStatusError,
  translateWithGeminiTextApi,
  type GeminiTextInputItem,
  type GeminiTranslatedItem,
  type GeminiVisionCropItem,
  type SourceLanguageOption,
  type TargetLanguageOption,
} from './gemini-text-translator';

const NVIDIA_API_KEY_STORAGE = 'manga-typer.nvidia-api-key.v1';
const CLOUD_PROVIDER_STORAGE = 'manga-typer.cloud-provider.v1';
const NVIDIA_MODEL_STORAGE = 'manga-typer.nvidia-model.v1';
const NVIDIA_CUSTOM_MODEL_STORAGE = 'manga-typer.nvidia-custom-model.v1';
const NVIDIA_PROXY_URL_STORAGE = 'manga-typer.nvidia-proxy-url.v1';

/**
 * In-memory sticky session flag: if Gemini returns HTTP 429 (quota exhausted) in `auto-fallback` mode,
 * skip straight to NVIDIA NIM for the rest of the session instead of waiting for Gemini to fail on every box.
 */
let geminiQuotaExhaustedInSession = false;

export function isGeminiQuotaExhaustedInSession(): boolean {
  return geminiQuotaExhaustedInSession;
}

export function resetGeminiQuotaSessionState(): void {
  geminiQuotaExhaustedInSession = false;
}

function isQuota429Error(err: unknown): boolean {
  if (err instanceof CloudApiHttpError && err.provider === 'gemini' && err.status === 429) {
    return true;
  }
  return err instanceof Error && /\b429\b/.test(err.message);
}
/** Default Vite CORS proxy (`/nvidia-api` -> `https://integrate.api.nvidia.com`) */
const DEFAULT_NVIDIA_PROXY_BASE = '/nvidia-api';

export function loadNvidiaProxyUrl(): string {
  if (typeof window === 'undefined' || !window.localStorage) return '';
  try {
    return window.localStorage.getItem(NVIDIA_PROXY_URL_STORAGE) ?? '';
  } catch {
    return '';
  }
}

export function saveNvidiaProxyUrl(proxyUrl: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const trimmed = proxyUrl.trim().replace(/\/+$/, '');
    if (trimmed) {
      window.localStorage.setItem(NVIDIA_PROXY_URL_STORAGE, trimmed);
    } else {
      window.localStorage.removeItem(NVIDIA_PROXY_URL_STORAGE);
    }
  } catch {
    // Ignore storage quota issues
  }
}

export function resolveNvidiaChatEndpoint(customProxyUrl?: string): string {
  const base = (customProxyUrl ?? loadNvidiaProxyUrl()).trim().replace(/\/+$/, '');
  if (!base) {
    return `${DEFAULT_NVIDIA_PROXY_BASE}/v1/chat/completions`;
  }
  if (base.endsWith('/chat/completions')) return base;
  if (base.endsWith('/v1')) return `${base}/chat/completions`;
  return `${base}/v1/chat/completions`;
}

export const DEFAULT_NVIDIA_VISION_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b' as const;
export const DEFAULT_NVIDIA_TEXT_MODEL = 'nvidia/riva-translate-4b-instruct-v2' as const;

export const NVIDIA_VISION_TIMEOUT_MS = 45_000;
export const NVIDIA_TEXT_TIMEOUT_MS = 20_000;

export interface NvidiaSpeedTestResult {
  ok: boolean;
  model: string;
  latencyMs: number;
  status?: number;
  message: string;
}

function isRetryableNvidiaError(err: unknown): boolean {
  if (err instanceof CloudApiHttpError) {
    return err.status === 429 || err.status === 503 || err.status === 502 || err.status === 504;
  }
  if (err instanceof Error) {
    return /tiempo de espera agotado|AbortError|\b429\b|\b503\b/i.test(err.message);
  }
  return false;
}

/**
 * Sends a tiny minimal ping (`max_tokens: 16`) to the active NVIDIA NIM model
 * to measure real round-trip latency or detect model saturation.
 */
export async function testNvidiaModelSpeed(options: {
  apiKey: string;
  model?: NvidiaModelId;
  customModel?: string;
  task: 'vision' | 'text';
  proxyUrl?: string;
}): Promise<NvidiaSpeedTestResult> {
  const apiKey = options.apiKey.trim();
  const effectiveModel = resolveEffectiveNvidiaModel(
    options.task,
    options.model,
    options.customModel,
  );

  if (!apiKey) {
    return {
      ok: false,
      model: effectiveModel,
      latencyMs: 0,
      message: 'Falta tu NVIDIA NIM API Key (nvapi-...).',
    };
  }

  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const timeoutMs = options.task === 'vision' ? NVIDIA_VISION_TIMEOUT_MS : NVIDIA_TEXT_TIMEOUT_MS;

  try {
    const response = await fetchWithTimeout(
      resolveNvidiaChatEndpoint(options.proxyUrl),
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: effectiveModel,
          temperature: 0,
          max_tokens: 16,
          chat_template_kwargs: { enable_thinking: false },
          messages: [{ role: 'user', content: 'Respond only with OK.' }],
        }),
      },
      timeoutMs,
      'NVIDIA NIM',
    );

    const endedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const latencyMs = Math.max(1, Math.round(endedAt - startedAt));

    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const errBody = (await response.json()) as {
          detail?: string;
          error?: { message?: string };
        };
        detail = errBody.error?.message || errBody.detail || detail;
      } catch {
        // keep status text
      }
      const saturatedHint =
        response.status === 429 || response.status === 503
          ? 'Modelo saturado o límite temporal en NVIDIA NIM'
          : detail;
      return {
        ok: false,
        model: effectiveModel,
        latencyMs,
        status: response.status,
        message: `${saturatedHint} (${response.status})`,
      };
    }

    return {
      ok: true,
      model: effectiveModel,
      latencyMs,
      status: response.status,
      message: `Conectado en ${latencyMs} ms`,
    };
  } catch (err) {
    const endedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const latencyMs = Math.max(1, Math.round(endedAt - startedAt));
    return {
      ok: false,
      model: effectiveModel,
      latencyMs,
      message:
        err instanceof Error
          ? `${err.message} (posible saturación del modelo en NVIDIA)`
          : 'Error de red al probar NVIDIA NIM.',
    };
  }
}

export type CloudApiProvider = 'gemini' | 'nvidia' | 'auto-fallback';

export type NvidiaModelId =
  | typeof DEFAULT_NVIDIA_VISION_MODEL
  | typeof DEFAULT_NVIDIA_TEXT_MODEL;

export const NVIDIA_MODEL_LABELS: Record<NvidiaModelId, string> = {
  'nvidia/nemotron-3.5-super-vl-120b-a12b':
    'nvidia/nemotron-3.5-super-vl-120b-a12b (Visión Multimodal / OCR + Traducción)',
  'nvidia/riva-translate-4b-instruct-v2':
    'nvidia/riva-translate-4b-instruct-v2 (Traducción Rápida 37 idiomas)',
};

export function loadNvidiaApiKey(): string {
  if (typeof window === 'undefined' || !window.localStorage) return '';
  try {
    return window.localStorage.getItem(NVIDIA_API_KEY_STORAGE) ?? '';
  } catch {
    return '';
  }
}

export function saveNvidiaApiKey(apiKey: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const trimmed = apiKey.trim();
    if (trimmed) {
      window.localStorage.setItem(NVIDIA_API_KEY_STORAGE, trimmed);
    } else {
      window.localStorage.removeItem(NVIDIA_API_KEY_STORAGE);
    }
  } catch {
    // Ignore storage quota issues
  }
}

export function loadCloudProvider(): CloudApiProvider {
  if (typeof window === 'undefined' || !window.localStorage) return 'auto-fallback';
  try {
    const saved = window.localStorage.getItem(CLOUD_PROVIDER_STORAGE);
    if (saved === 'gemini' || saved === 'nvidia' || saved === 'auto-fallback') {
      return saved;
    }
  } catch {
    // Ignore
  }
  return 'auto-fallback';
}

export function saveCloudProvider(provider: CloudApiProvider): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(CLOUD_PROVIDER_STORAGE, provider);
  } catch {
    // Ignore
  }
}

export function loadNvidiaModel(): NvidiaModelId {
  if (typeof window === 'undefined' || !window.localStorage) {
    return DEFAULT_NVIDIA_VISION_MODEL;
  }
  try {
    const saved = window.localStorage.getItem(NVIDIA_MODEL_STORAGE);
    if (saved === DEFAULT_NVIDIA_VISION_MODEL || saved === DEFAULT_NVIDIA_TEXT_MODEL) {
      return saved;
    }
  } catch {
    // Ignore retired IDs gracefully
  }
  return DEFAULT_NVIDIA_VISION_MODEL;
}

export function saveNvidiaModel(model: NvidiaModelId): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(NVIDIA_MODEL_STORAGE, model);
  } catch {
    // Ignore
  }
}

export function loadNvidiaCustomModel(): string {
  if (typeof window === 'undefined' || !window.localStorage) return '';
  try {
    return window.localStorage.getItem(NVIDIA_CUSTOM_MODEL_STORAGE) ?? '';
  } catch {
    return '';
  }
}

export function saveNvidiaCustomModel(customModel: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const trimmed = customModel.trim();
    if (trimmed) {
      window.localStorage.setItem(NVIDIA_CUSTOM_MODEL_STORAGE, trimmed);
    } else {
      window.localStorage.removeItem(NVIDIA_CUSTOM_MODEL_STORAGE);
    }
  } catch {
    // Ignore
  }
}

/**
 * Resolves the effective NVIDIA model ID:
 * - Non-empty custom model ID always takes priority.
 * - Otherwise, Vision crops use `nvidia/nemotron-3.5-super-vl-120b-a12b`
 *   and plain-text translation uses `nvidia/riva-translate-4b-instruct-v2`.
 */
export function resolveEffectiveNvidiaModel(
  task: 'vision' | 'text',
  _selectedModel?: NvidiaModelId,
  customModel?: string,
): string {
  const trimmedCustom = (customModel ?? '').trim();
  if (trimmedCustom) {
    return trimmedCustom;
  }
  return task === 'vision' ? DEFAULT_NVIDIA_VISION_MODEL : DEFAULT_NVIDIA_TEXT_MODEL;
}

function parseJsonFromLlmContent(raw: string): unknown {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    const arrayStart = cleaned.indexOf('[');
    const arrayEnd = cleaned.lastIndexOf(']');
    if (arrayStart >= 0 && arrayEnd > arrayStart) {
      return JSON.parse(cleaned.slice(arrayStart, arrayEnd + 1));
    }
    const objStart = cleaned.indexOf('{');
    const objEnd = cleaned.lastIndexOf('}');
    if (objStart >= 0 && objEnd > objStart) {
      return JSON.parse(cleaned.slice(objStart, objEnd + 1));
    }
    throw new Error('NVIDIA NIM no devolvió un JSON válido.');
  }
}

function extractItemArray(parsed: unknown): unknown[] {
  if (Array.isArray(parsed)) return parsed;
  if (typeof parsed === 'object' && parsed !== null) {
    const rec = parsed as Record<string, unknown>;
    if (Array.isArray(rec.items)) return rec.items;
    if (Array.isArray(rec.translations)) return rec.translations;
    if (Array.isArray(rec.bubbles)) return rec.bubbles;
    if (typeof rec.id === 'string') return [rec];
  }
  return [];
}

function coerceRole(value: unknown): TextRole {
  const str = typeof value === 'string' ? value.toLowerCase().trim() : 'dialogue';
  return (TEXT_ROLES as readonly string[]).includes(str) ? (str as TextRole) : 'dialogue';
}

export interface NvidiaTranslateOptions {
  apiKey: string;
  model?: NvidiaModelId;
  customModel?: string;
  items: GeminiTextInputItem[];
  glossary: Record<string, string>;
  seriesTitle: string;
  sourceLang?: SourceLanguageOption;
  targetLang?: TargetLanguageOption;
}

export interface NvidiaVisionCropsOptions {
  apiKey: string;
  model?: NvidiaModelId;
  customModel?: string;
  image: HTMLImageElement;
  bubbles: MangaBubble[];
  glossary: Record<string, string>;
  seriesTitle: string;
  sourceLang?: SourceLanguageOption;
  targetLang?: TargetLanguageOption;
  maxCropWidth?: number;
}

/**
 * Translates plain OCR text + glossary via NVIDIA NIM (`/nvidia-api/v1/chat/completions`)
 * defaulting to `nvidia/riva-translate-4b-instruct-v2` (or custom model ID if provided).
 */
export async function translateWithNvidiaNim(
  options: NvidiaTranslateOptions,
): Promise<GeminiTranslatedItem[]> {
  const apiKey = options.apiKey.trim();
  if (!apiKey) {
    throw new Error(
      'Introduce tu NVIDIA NIM API Key (nvapi-...) en la configuración del Pipeline IA.',
    );
  }
  if (options.items.length === 0) return [];

  const sourceLang = options.sourceLang ?? 'auto';
  const targetLang = options.targetLang ?? 'es-neutral';
  const effectiveModel = resolveEffectiveNvidiaModel('text', options.model, options.customModel);

  const systemPrompt =
    `Eres un traductor editorial profesional de manga/manhwa para la serie "${options.seriesTitle}".\n` +
    `Idioma origen: ${describeSourceLanguage(sourceLang)}.\n` +
    `Idioma destino obligatorio: ${describeTargetLanguage(targetLang)}.\n` +
    'Responde ÚNICAMENTE con un objeto JSON válido con la estructura exacta:\n' +
    '{"items": [{"id": "<mismo id>", "translatedText": "<traducción concisa>", "role": "dialogue|shout|whisper|thought|narration|floating|sfx"}]}\n' +
    'Sin explicaciones adicionales ni bloques markdown.' +
    buildGlossaryInstruction(options.glossary);

  const response = await fetchWithTimeout(
    resolveNvidiaChatEndpoint(),
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: effectiveModel,
        temperature: 0.2,
        max_tokens: 1024,
        chat_template_kwargs: { enable_thinking: false },
        messages: [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content: JSON.stringify({
              sourceLanguage: sourceLang,
              targetLanguage: targetLang,
              bubbles: options.items,
            }),
          },
        ],
      }),
    },
    NVIDIA_TEXT_TIMEOUT_MS,
    'NVIDIA NIM',
  );

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const errBody = (await response.json()) as {
        detail?: string;
        error?: { message?: string };
      };
      detail = errBody.error?.message || errBody.detail || detail;
    } catch {
      // keep status text
    }
    throw new CloudApiHttpError(
      'nvidia',
      response.status,
      `NVIDIA NIM [${effectiveModel}] (${response.status}): ${detail}`,
    );
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error(`NVIDIA NIM (${effectiveModel}) devolvió una respuesta vacía.`);
  }

  const parsed = parseJsonFromLlmContent(content);
  const rawList = extractItemArray(parsed);

  const results: GeminiTranslatedItem[] = [];
  for (const entry of rawList) {
    if (typeof entry !== 'object' || entry === null) continue;
    const rec = entry as Record<string, unknown>;
    if (typeof rec.id !== 'string' || typeof rec.translatedText !== 'string') continue;
    results.push({
      id: rec.id,
      translatedText: rec.translatedText.trim(),
      role: coerceRole(rec.role),
    });
  }

  return results;
}

/**
 * Multimodal OCR + translation + role classification in 1 call via NVIDIA NIM
 * defaulting to `nvidia/nemotron-3.5-super-vl-120b-a12b` (or custom model ID if provided).
 */
export async function extractAndTranslateCropsWithNvidiaVision(
  options: NvidiaVisionCropsOptions,
): Promise<GeminiVisionCropItem[]> {
  const apiKey = options.apiKey.trim();
  if (!apiKey) {
    throw new Error(
      'Introduce tu NVIDIA NIM API Key (nvapi-...) para usar Nemotron 3.5 Super VL.',
    );
  }
  if (options.bubbles.length === 0) return [];

  const sourceLang = options.sourceLang ?? 'auto';
  const targetLang = options.targetLang ?? 'es-neutral';
  const maxCropWidth = options.maxCropWidth ?? 384;
  const effectiveModel = resolveEffectiveNvidiaModel('vision', options.model, options.customModel);

  const callSingleBatch = async (batch: MangaBubble[]): Promise<GeminiVisionCropItem[]> => {
    const contentParts: Array<
      | { type: 'text'; text: string }
      | { type: 'image_url'; image_url: { url: string } }
    > = [
      {
        type: 'text',
        text:
          `Eres un especialista en OCR y traducción editorial de manga/manhwa para "${options.seriesTitle}".\n` +
          `Idioma origen: ${describeSourceLanguage(sourceLang)}.\n` +
          `Idioma destino obligatorio: ${describeTargetLanguage(targetLang)}.` +
          buildGlossaryInstruction(options.glossary) +
          '\n\nPara cada recorte adjunto devuelve ÚNICAMENTE un JSON válido con formato:\n' +
          '{"items": [{"id": "<id exacto>", "rawText": "<texto original exacto>", "translatedText": "<traducción natural>", "role": "dialogue|shout|whisper|thought|narration|floating|sfx"}]}',
      },
    ];

    let attached = 0;
    for (const bubble of batch) {
      const b64 = cropBubbleToCompactJpegBase64(options.image, bubble, maxCropWidth, 0.82);
      if (!b64) continue;
      attached += 1;
      contentParts.push({
        type: 'text',
        text: `Globo #${attached} — id: "${bubble.id}", shape: "${bubble.shape}"`,
      });
      contentParts.push({
        type: 'image_url',
        image_url: { url: `data:image/jpeg;base64,${b64}` },
      });
    }

    if (attached === 0) return [];

    const sendVisionRequest = async () => {
      const response = await fetchWithTimeout(
        resolveNvidiaChatEndpoint(),
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: effectiveModel,
            temperature: 0.2,
            max_tokens: 1024,
            chat_template_kwargs: { enable_thinking: false },
            messages: [{ role: 'user', content: contentParts }],
          }),
        },
        NVIDIA_VISION_TIMEOUT_MS,
        'NVIDIA Vision',
      );

      if (!response.ok) {
        let detail = `HTTP ${response.status}`;
        try {
          const errBody = (await response.json()) as {
            detail?: string;
            error?: { message?: string };
          };
          detail = errBody.error?.message || errBody.detail || detail;
        } catch {
          // keep status text
        }
        throw new CloudApiHttpError(
          'nvidia',
          response.status,
          `NVIDIA Vision [${effectiveModel}] (${response.status}): ${detail}`,
        );
      }

      return response;
    };

    let response: Response;
    try {
      response = await sendVisionRequest();
    } catch (firstErr) {
      // 1 automatic lightweight retry on timeout or HTTP 429/503 for 120B Vision endpoints
      if (isRetryableNvidiaError(firstErr)) {
        await new Promise((r) => setTimeout(r, 1500));
        response = await sendVisionRequest();
      } else {
        throw firstErr;
      }
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error(`NVIDIA Vision (${effectiveModel}) devolvió una respuesta vacía.`);
    }

    const parsed = parseJsonFromLlmContent(content);
    const rawList = extractItemArray(parsed);

    const out: GeminiVisionCropItem[] = [];
    for (const entry of rawList) {
      if (typeof entry !== 'object' || entry === null) continue;
      const rec = entry as Record<string, unknown>;
      if (typeof rec.id !== 'string') continue;
      out.push({
        id: rec.id,
        rawText: typeof rec.rawText === 'string' ? rec.rawText.trim() : '',
        translatedText:
          typeof rec.translatedText === 'string' ? rec.translatedText.trim() : '',
        role: coerceRole(rec.role),
      });
    }
    return out;
  };

  try {
    return await callSingleBatch(options.bubbles);
  } catch (err) {
    if (
      options.bubbles.length > 1 &&
      err instanceof CloudApiHttpError &&
      err.status === 400
    ) {
      const merged: GeminiVisionCropItem[] = [];
      for (const bubble of options.bubbles) {
        const single = await callSingleBatch([bubble]);
        merged.push(...single);
      }
      return merged;
    }
    throw err;
  }
}

export interface UnifiedTextTranslateOptions {
  provider: CloudApiProvider;
  geminiApiKey: string;
  nvidiaApiKey: string;
  nvidiaModel: NvidiaModelId;
  nvidiaCustomModel?: string;
  items: GeminiTextInputItem[];
  glossary: Record<string, string>;
  seriesTitle: string;
  sourceLang: SourceLanguageOption;
  targetLang: TargetLanguageOption;
  onFallback?: (message: string) => void;
}

export interface UnifiedVisionCropsOptions {
  provider: CloudApiProvider;
  geminiApiKey: string;
  nvidiaApiKey: string;
  nvidiaModel: NvidiaModelId;
  nvidiaCustomModel?: string;
  image: HTMLImageElement;
  bubbles: MangaBubble[];
  glossary: Record<string, string>;
  seriesTitle: string;
  sourceLang: SourceLanguageOption;
  targetLang: TargetLanguageOption;
  maxCropWidth?: number;
  onFallback?: (message: string) => void;
}

/**
 * Unified text translator supporting Google Gemini, NVIDIA NIM, and Auto-Fallback (429 / 503).
 */
export async function translateWithUnifiedCloudApi(
  options: UnifiedTextTranslateOptions,
): Promise<GeminiTranslatedItem[]> {
  const hasGemini = options.geminiApiKey.trim().length > 0;
  const hasNvidia = options.nvidiaApiKey.trim().length > 0;

  if (options.provider === 'nvidia') {
    return translateWithNvidiaNim({
      apiKey: options.nvidiaApiKey,
      model: options.nvidiaModel,
      customModel: options.nvidiaCustomModel,
      items: options.items,
      glossary: options.glossary,
      seriesTitle: options.seriesTitle,
      sourceLang: options.sourceLang,
      targetLang: options.targetLang,
    });
  }

  if (options.provider === 'gemini') {
    return translateWithGeminiTextApi({
      apiKey: options.geminiApiKey,
      items: options.items,
      glossary: options.glossary,
      seriesTitle: options.seriesTitle,
      sourceLang: options.sourceLang,
      targetLang: options.targetLang,
    });
  }

  if ((!hasGemini || geminiQuotaExhaustedInSession) && hasNvidia) {
    return translateWithNvidiaNim({
      apiKey: options.nvidiaApiKey,
      model: options.nvidiaModel,
      customModel: options.nvidiaCustomModel,
      items: options.items,
      glossary: options.glossary,
      seriesTitle: options.seriesTitle,
      sourceLang: options.sourceLang,
      targetLang: options.targetLang,
    });
  }

  try {
    return await translateWithGeminiTextApi({
      apiKey: options.geminiApiKey,
      items: options.items,
      glossary: options.glossary,
      seriesTitle: options.seriesTitle,
      sourceLang: options.sourceLang,
      targetLang: options.targetLang,
    });
  } catch (err) {
    if (isQuota429Error(err)) {
      geminiQuotaExhaustedInSession = true;
    }
    if (hasNvidia && isFailoverStatusError(err)) {
      options.onFallback?.(
        geminiQuotaExhaustedInSession
          ? 'Cuota Gemini 429 — priorizando NVIDIA NIM durante esta sesión...'
          : 'Gemini devolvió 503 — cambiando automáticamente a NVIDIA NIM...',
      );
      return translateWithNvidiaNim({
        apiKey: options.nvidiaApiKey,
        model: options.nvidiaModel,
        customModel: options.nvidiaCustomModel,
        items: options.items,
        glossary: options.glossary,
        seriesTitle: options.seriesTitle,
        sourceLang: options.sourceLang,
        targetLang: options.targetLang,
      });
    }
    throw err;
  }
}

/**
 * Unified Vision Crops OCR + translation supporting Gemini 2.5 Flash,
 * NVIDIA Nemotron 3.5 Super VL 120B (or custom ID), and Auto-Fallback on HTTP 429 / 503.
 */
export async function extractAndTranslateCropsUnified(
  options: UnifiedVisionCropsOptions,
): Promise<GeminiVisionCropItem[]> {
  const hasGemini = options.geminiApiKey.trim().length > 0;
  const hasNvidia = options.nvidiaApiKey.trim().length > 0;

  if (options.provider === 'nvidia') {
    return extractAndTranslateCropsWithNvidiaVision({
      apiKey: options.nvidiaApiKey,
      model: options.nvidiaModel,
      customModel: options.nvidiaCustomModel,
      image: options.image,
      bubbles: options.bubbles,
      glossary: options.glossary,
      seriesTitle: options.seriesTitle,
      sourceLang: options.sourceLang,
      targetLang: options.targetLang,
      maxCropWidth: options.maxCropWidth,
    });
  }

  if (options.provider === 'gemini') {
    return extractAndTranslateCropsWithGeminiVision({
      apiKey: options.geminiApiKey,
      image: options.image,
      bubbles: options.bubbles,
      glossary: options.glossary,
      seriesTitle: options.seriesTitle,
      sourceLang: options.sourceLang,
      targetLang: options.targetLang,
      maxCropWidth: options.maxCropWidth,
    });
  }

  if ((!hasGemini || geminiQuotaExhaustedInSession) && hasNvidia) {
    return extractAndTranslateCropsWithNvidiaVision({
      apiKey: options.nvidiaApiKey,
      model: options.nvidiaModel,
      customModel: options.nvidiaCustomModel,
      image: options.image,
      bubbles: options.bubbles,
      glossary: options.glossary,
      seriesTitle: options.seriesTitle,
      sourceLang: options.sourceLang,
      targetLang: options.targetLang,
      maxCropWidth: options.maxCropWidth,
    });
  }

  try {
    return await extractAndTranslateCropsWithGeminiVision({
      apiKey: options.geminiApiKey,
      image: options.image,
      bubbles: options.bubbles,
      glossary: options.glossary,
      seriesTitle: options.seriesTitle,
      sourceLang: options.sourceLang,
      targetLang: options.targetLang,
      maxCropWidth: options.maxCropWidth,
    });
  } catch (err) {
    if (isQuota429Error(err)) {
      geminiQuotaExhaustedInSession = true;
    }
    if (hasNvidia && isFailoverStatusError(err)) {
      options.onFallback?.(
        geminiQuotaExhaustedInSession
          ? 'Cuota Gemini 429 — priorizando NVIDIA Nemotron VL durante esta sesión...'
          : 'Gemini Vision devolvió 503 — cambiando automáticamente a NVIDIA Nemotron VL...',
      );
      return extractAndTranslateCropsWithNvidiaVision({
        apiKey: options.nvidiaApiKey,
        model: options.nvidiaModel,
        customModel: options.nvidiaCustomModel,
        image: options.image,
        bubbles: options.bubbles,
        glossary: options.glossary,
        seriesTitle: options.seriesTitle,
        sourceLang: options.sourceLang,
        targetLang: options.targetLang,
        maxCropWidth: options.maxCropWidth,
      });
    }
    throw err;
  }
}
