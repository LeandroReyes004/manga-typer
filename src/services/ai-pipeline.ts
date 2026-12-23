import type {
  BoundingBox,
  BubbleShape,
  MangaBubble,
  ProjectProfile,
  TextRole,
} from '../core/types/project-profile';
import { TEXT_ROLES } from '../core/types/project-profile';
import { autoCleanBalloonsOnCanvas } from './canvas-inpainter';
import { imageSrcToDataUrl } from './project-session-storage';
import {
  extractAndTranslateCropsWithGeminiVision,
  GEMINI_MODEL,
  loadGeminiApiKey,
  saveGeminiApiKey,
  type SourceLanguageOption,
  type TargetLanguageOption,
} from './gemini-text-translator';
import {
  assessOcrReadingQuality,
  shouldSkipBubbleInPageInpaint,
} from './ocr-quality';
import {
  loadCleanerMaskMode,
  loadCleanerMaskPaddingPx,
  loadCleanerSmartSkipWhite,
  loadLocalCleanerEngine,
  localInpaintService,
  saveCleanerMaskMode,
  saveCleanerMaskPaddingPx,
  saveCleanerSmartSkipWhite,
  saveLocalCleanerEngine,
  type CleanerMaskMode,
  type LocalCleanerEngine,
} from './local-inpaint-service';
import {
  localOcrService,
  type LocalOcrLanguage,
} from './local-ocr-service';
import {
  autoDetectAndReadPageNative,
  isNativeDetectorOcrAvailable,
  loadAutoDetectFilters,
  runNativeRapidOcrForBubbles,
  saveAutoDetectFilters,
  type AutoDetectFilterConfig,
} from './native-detector-ocr-service';
import {
  DEFAULT_NVIDIA_VISION_MODEL,
  extractAndTranslateCropsUnified,
  isGeminiQuotaExhaustedInSession,
  loadCloudProvider,
  loadNvidiaApiKey,
  loadNvidiaCustomModel,
  loadNvidiaModel,
  loadNvidiaProxyUrl,
  resetGeminiQuotaSessionState,
  resolveEffectiveNvidiaModel,
  saveCloudProvider,
  saveNvidiaApiKey,
  saveNvidiaCustomModel,
  saveNvidiaModel,
  saveNvidiaProxyUrl,
  translateWithUnifiedCloudApi,
  type CloudApiProvider,
  type NvidiaModelId,
} from './nvidia-nim-client';

const SOURCE_LANG_STORAGE = 'manga-typer.source-lang.v1';
const TARGET_LANG_STORAGE = 'manga-typer.target-lang.v1';

function loadSavedSourceLang(): SourceLanguageOption {
  if (typeof window === 'undefined' || !window.localStorage) return 'ja';
  const v = window.localStorage.getItem(SOURCE_LANG_STORAGE);
  return v === 'auto' || v === 'ja' || v === 'ko' || v === 'en' ? v : 'ja';
}

function loadSavedTargetLang(): TargetLanguageOption {
  if (typeof window === 'undefined' || !window.localStorage) return 'es-neutral';
  const v = window.localStorage.getItem(TARGET_LANG_STORAGE);
  return v === 'es-neutral' || v === 'es-es' || v === 'en' ? v : 'es-neutral';
}

export type {
  AutoDetectFilterConfig,
  CleanerMaskMode,
  CloudApiProvider,
  LocalCleanerEngine,
  NvidiaModelId,
  SourceLanguageOption,
  TargetLanguageOption,
};

export type AIPipelineMode = 'browser-hybrid' | 'backend-server' | 'local-demo';
export type HybridOcrEngine = 'rapidocr-native' | 'tesseract-local' | 'gemini-vision-crops';

export interface AIPipelineConfig {
  mode: AIPipelineMode;
  serverUrl: string;
  hybridOcrEngine: HybridOcrEngine;
  autoDetectFilters: AutoDetectFilterConfig;
  localCleanerEngine: LocalCleanerEngine;
  cleanerSmartSkipWhite: boolean;
  cleanerMaskPaddingPx: number;
  cleanerMaskMode: CleanerMaskMode;
  cloudProvider: CloudApiProvider;
  sourceLang: SourceLanguageOption;
  targetLang: TargetLanguageOption;
  geminiApiKey: string;
  nvidiaApiKey: string;
  nvidiaModel: NvidiaModelId;
  nvidiaCustomModel: string;
  nvidiaProxyUrl?: string;
}

export function resolveTesseractLang(
  sourceLang: SourceLanguageOption,
  profileSourceLang?: string,
): LocalOcrLanguage {
  if (sourceLang === 'ja') return 'jpn_vert';
  if (sourceLang === 'ko') return 'kor';
  if (sourceLang === 'en') return 'eng';
  if (profileSourceLang === 'ko') return 'kor';
  if (profileSourceLang === 'en') return 'eng';
  return 'jpn_vert';
}

export function createDefaultAIConfig(): AIPipelineConfig {
  const savedGemini = loadGeminiApiKey();
  const savedNvidia = loadNvidiaApiKey();
  const savedProvider = loadCloudProvider();
  const savedNvidiaModel = loadNvidiaModel();
  const savedNvidiaCustom = loadNvidiaCustomModel();
  const savedNvidiaProxy = loadNvidiaProxyUrl();
  const hasAnyCloudKey = Boolean(savedGemini || savedNvidia);

  return {
    mode: hasAnyCloudKey ? 'browser-hybrid' : 'local-demo',
    serverUrl: 'http://localhost:8000',
    hybridOcrEngine: isNativeDetectorOcrAvailable() ? 'rapidocr-native' : 'tesseract-local',
    autoDetectFilters: loadAutoDetectFilters(),
    localCleanerEngine: loadLocalCleanerEngine(),
    cleanerSmartSkipWhite: loadCleanerSmartSkipWhite(),
    cleanerMaskPaddingPx: loadCleanerMaskPaddingPx(),
    cleanerMaskMode: loadCleanerMaskMode(),
    cloudProvider: savedProvider,
    sourceLang: loadSavedSourceLang(),
    targetLang: loadSavedTargetLang(),
    geminiApiKey: savedGemini,
    nvidiaApiKey: savedNvidia,
    nvidiaModel: savedNvidiaModel,
    nvidiaCustomModel: savedNvidiaCustom,
    nvidiaProxyUrl: savedNvidiaProxy,
  };
}

export const DEFAULT_AI_PIPELINE_CONFIG: AIPipelineConfig = {
  mode: 'local-demo',
  serverUrl: 'http://localhost:8000',
  hybridOcrEngine: 'tesseract-local',
  autoDetectFilters: loadAutoDetectFilters(),
  localCleanerEngine: 'lama-manga-fp16',
  cleanerSmartSkipWhite: true,
  cleanerMaskPaddingPx: 10,
  cleanerMaskMode: 'text-smart',
  cloudProvider: 'gemini',
  sourceLang: 'ja',
  targetLang: 'es-neutral',
  geminiApiKey: '',
  nvidiaApiKey: '',
  nvidiaModel: DEFAULT_NVIDIA_VISION_MODEL,
  nvidiaCustomModel: '',
};

export interface BackendHealthStatus {
  online: boolean;
  geminiConfigured: boolean;
  geminiModel?: string;
  nvidiaConfigured?: boolean;
  nvidiaModel?: string;
  mangaOcrInstalled: boolean;
  lamaInstalled: boolean;
  error?: string;
}

export interface DetectedBubbleRegion {
  id?: string;
  bbox: BoundingBox;
  shape: BubbleShape;
  role: TextRole;
  sourceText: string;
  translatedText?: string;
  confidence: number;
}

export interface TranslatedBubbleResult {
  correctedSourceText?: string;
  translatedText: string;
  role?: TextRole;
}

export interface PipelineProgressEvent {
  stage: 'ocr' | 'inpaint' | 'translate' | 'complete';
  message: string;
  percent: number;
}

export interface SingleBubbleAutoOcrResult {
  sourceText: string;
  translatedText?: string;
  role?: TextRole;
  confidence?: number;
  ocrConfidence?: number;
  ocrStatus?: 'ok' | 'uncertain' | 'approved';
  ocrUncertainReason?: string;
  ocrLineBoxes?: BoundingBox[];
}

export interface IOcrProvider {
  readonly name: string;
  detectAndRead(
    imageDataUrl: string,
    width: number,
    height: number,
    existingBubbles?: MangaBubble[],
    imageElement?: HTMLImageElement,
    onProgress?: (event: PipelineProgressEvent) => void,
    isSamplePage?: boolean,
  ): Promise<DetectedBubbleRegion[]>;
}

export interface IInpaintProvider {
  readonly name: string;
  inpaintRegions(
    imageElement: HTMLImageElement,
    bubbles: MangaBubble[],
    onProgress?: (event: PipelineProgressEvent) => void,
  ): Promise<string>;
}

export interface ITranslationProvider {
  readonly name: string;
  translateBatch(
    bubbles: MangaBubble[],
    profile: ProjectProfile,
    onProgress?: (event: PipelineProgressEvent) => void,
  ): Promise<Record<string, TranslatedBubbleResult>>;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeServerUrl(url: string): string {
  return url.trim().replace(/\/+$/, '') || 'http://localhost:8000';
}

function buildDefaultSampleRegions(width: number, height: number): DetectedBubbleRegion[] {
  const sx = (ratio: number) => Math.round(width * ratio);
  const sy = (ratio: number) => Math.round(height * ratio);

  return [
    {
      bbox: { x: sx(0.56), y: sy(0.055), width: sx(0.34), height: sy(0.19) },
      shape: 'ellipse',
      role: 'dialogue',
      sourceText: '待っていたぞ、黒鉄…この瞬間をな！',
      confidence: 0.97,
    },
    {
      bbox: { x: sx(0.08), y: sy(0.085), width: sx(0.28), height: sy(0.15) },
      shape: 'cloud',
      role: 'thought',
      sourceText: 'まずい…気配が完全に消えている',
      confidence: 0.93,
    },
    {
      bbox: { x: sx(0.54), y: sy(0.39), width: sx(0.38), height: sy(0.20) },
      shape: 'spiky',
      role: 'shout',
      sourceText: '斬鉄・蒼焔閃っ！！',
      confidence: 0.99,
    },
    {
      bbox: { x: sx(0.07), y: sy(0.42), width: sx(0.30), height: sy(0.12) },
      shape: 'rectangle',
      role: 'narration',
      sourceText: 'その一撃は、夜の静寂を真っ二つに裂いた。',
      confidence: 0.96,
    },
    {
      bbox: { x: sx(0.14), y: sy(0.70), width: sx(0.30), height: sy(0.17) },
      shape: 'ellipse',
      role: 'whisper',
      sourceText: '…まだ、終わっていない',
      confidence: 0.91,
    },
  ];
}

function resolveTargetBubbles(
  width: number,
  height: number,
  existingBubbles?: MangaBubble[],
  isSamplePage = false,
): MangaBubble[] {
  if (existingBubbles && existingBubbles.length > 0) {
    return existingBubbles;
  }
  if (!isSamplePage) {
    throw new Error(
      'Dibuja primero los globos sobre tu imagen con "Nuevo Globo (N)" antes de ejecutar el Pipeline IA.',
    );
  }
  return buildDefaultSampleRegions(width, height).map((r, idx) => ({
    id: `bubble-${Date.now()}-${idx + 1}`,
    bbox: r.bbox,
    shape: r.shape,
    role: r.role,
    sourceText: '',
    translatedText: '',
    visible: true,
  }));
}

export async function checkBackendHealth(serverUrl: string): Promise<BackendHealthStatus> {
  const base = normalizeServerUrl(serverUrl);
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 4000);

  try {
    const res = await fetch(`${base}/api/health`, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        online: false,
        geminiConfigured: false,
        mangaOcrInstalled: false,
        lamaInstalled: false,
        error: `HTTP ${res.status}`,
      };
    }

    const data = (await res.json()) as {
      geminiConfigured?: boolean;
      geminiModel?: string;
      nvidiaConfigured?: boolean;
      nvidiaModel?: string;
      mangaOcrInstalled?: boolean;
      lamaInstalled?: boolean;
    };

    return {
      online: true,
      geminiConfigured: Boolean(data.geminiConfigured),
      geminiModel: data.geminiModel ?? GEMINI_MODEL,
      nvidiaConfigured: Boolean(data.nvidiaConfigured),
      nvidiaModel: data.nvidiaModel ?? 'nvidia/riva-translate-4b-instruct-v2',
      mangaOcrInstalled: Boolean(data.mangaOcrInstalled),
      lamaInstalled: Boolean(data.lamaInstalled),
    };
  } catch (err) {
    return {
      online: false,
      geminiConfigured: false,
      mangaOcrInstalled: false,
      lamaInstalled: false,
      error:
        err instanceof Error && err.name === 'AbortError'
          ? 'Tiempo de espera agotado'
          : 'Sin conexión con el servidor Python',
    };
  } finally {
    window.clearTimeout(timeout);
  }
}

export function formatGlossaryToText(glossary: Record<string, string>): string {
  return Object.entries(glossary)
    .map(([k, v]) => `${k} = ${v}`)
    .join('\n');
}

export function parseGlossaryText(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  const entries = raw
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const entry of entries) {
    const sepMatch = entry.match(/=>|=|:/);
    if (!sepMatch || sepMatch.index === undefined) continue;
    const key = entry.slice(0, sepMatch.index).trim();
    const val = entry.slice(sepMatch.index + sepMatch[0].length).trim();
    if (key && val) {
      out[key] = val;
    }
  }
  return out;
}

export class DemoOcrProvider implements IOcrProvider {
  readonly name = 'OCR Demo Offline';

  async detectAndRead(
    _imageDataUrl: string,
    width: number,
    height: number,
    existingBubbles?: MangaBubble[],
    _imageElement?: HTMLImageElement,
    _onProgress?: (event: PipelineProgressEvent) => void,
    isSamplePage = true,
  ): Promise<DetectedBubbleRegion[]> {
    await delay(320);
    if (existingBubbles && existingBubbles.length > 0) {
      return existingBubbles.map((b) => ({
        id: b.id,
        bbox: b.bbox,
        shape: b.shape,
        role: b.role,
        sourceText: b.sourceText || 'Texto de prueba',
        confidence: 0.9,
      }));
    }
    if (!isSamplePage) {
      throw new Error(
        'En una imagen subida debes dibujar los globos con "Nuevo Globo (N)" o activar el modo Híbrido Sin Python.',
      );
    }
    return buildDefaultSampleRegions(width, height);
  }
}

export class BrowserHybridOcrProvider implements IOcrProvider {
  readonly name = 'Tesseract.js Web Worker (Navegador)';
  private readonly lang: LocalOcrLanguage;

  constructor(lang: LocalOcrLanguage) {
    this.lang = lang;
  }

  async detectAndRead(
    _imageDataUrl: string,
    width: number,
    height: number,
    existingBubbles?: MangaBubble[],
    imageElement?: HTMLImageElement,
    onProgress?: (event: PipelineProgressEvent) => void,
    isSamplePage = false,
  ): Promise<DetectedBubbleRegion[]> {
    if (!imageElement) {
      throw new Error('Se requiere la imagen cargada para ejecutar OCR local en navegador.');
    }

    const targets = resolveTargetBubbles(width, height, existingBubbles, isSamplePage);

    const readings = await localOcrService.readBubbles(
      imageElement,
      targets,
      this.lang,
      (prog) => {
        onProgress?.({
          stage: 'ocr',
          message: prog.message,
          percent: Math.round(prog.percent * 0.48),
        });
      },
    );

    const readingById = new Map(readings.map((r) => [r.id, r]));
    return targets.map((b) => {
      const read = readingById.get(b.id);
      return {
        id: b.id,
        bbox: b.bbox,
        shape: b.shape,
        role: b.role,
        sourceText: read?.text || b.sourceText,
        confidence: read?.confidence ?? 0.85,
      };
    });
  }
}

export class BackendOcrProvider implements IOcrProvider {
  readonly name = 'FastAPI manga-ocr';
  private readonly endpoint: string;

  constructor(serverUrl: string) {
    this.endpoint = `${normalizeServerUrl(serverUrl)}/api/ocr`;
  }

  async detectAndRead(
    imageDataUrl: string,
    width: number,
    height: number,
    existingBubbles?: MangaBubble[],
  ): Promise<DetectedBubbleRegion[]> {
    const boxes =
      existingBubbles && existingBubbles.length > 0
        ? existingBubbles.map((b) => ({
            id: b.id,
            bbox: b.bbox,
            shape: b.shape,
            role: b.role,
          }))
        : undefined;

    const payloadImage = imageDataUrl.startsWith('data:')
      ? imageDataUrl
      : await imageSrcToDataUrl(imageDataUrl);

    const res = await fetch(this.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: payloadImage, width, height, boxes }),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`OCR API (${res.status}): ${detail || 'Error al ejecutar OCR'}`);
    }

    const data = (await res.json()) as { regions?: DetectedBubbleRegion[] };
    return data.regions ?? [];
  }
}

export class SmartCanvasInpaintProvider implements IInpaintProvider {
  readonly name = 'Auto-Limpieza Inteligente (Canvas)';

  async inpaintRegions(
    imageElement: HTMLImageElement,
    bubbles: MangaBubble[],
    onProgress?: (event: PipelineProgressEvent) => void,
  ): Promise<string> {
    onProgress?.({
      stage: 'inpaint',
      message: 'Limpiando globos y fondos en Canvas...',
      percent: 72,
    });
    return autoCleanBalloonsOnCanvas(imageElement, bubbles);
  }
}

export class LocalOnnxInpaintProvider implements IInpaintProvider {
  readonly name: string;
  private readonly engine: LocalCleanerEngine;
  private readonly smartSkipWhite: boolean;
  private readonly maskPaddingPx: number;
  private readonly maskMode: CleanerMaskMode;
  private readonly sourceLang?: SourceLanguageOption;
  private readonly onSkippedUnsafe?: (ids: string[]) => void;

  constructor(
    engine: LocalCleanerEngine,
    smartSkipWhite: boolean,
    maskPaddingPx = 10,
    maskMode: CleanerMaskMode = 'text-smart',
    onSkippedUnsafe?: (ids: string[]) => void,
    sourceLang?: SourceLanguageOption,
  ) {
    this.engine = engine;
    this.smartSkipWhite = smartSkipWhite;
    this.maskPaddingPx = maskPaddingPx;
    this.maskMode = maskMode;
    this.sourceLang = sourceLang;
    this.onSkippedUnsafe = onSkippedUnsafe;
    this.name =
      engine === 'lama-manga-fp16'
        ? 'LaMa-Manga FP16 Local'
        : engine === 'aot-manga'
          ? 'AOT-Manga Local (22 MB)'
          : engine === 'lama-manga-int8'
            ? 'LaMa-Manga INT8 Local'
            : 'Auto-Limpieza Inteligente (Canvas)';
  }

  async inpaintRegions(
    imageElement: HTMLImageElement,
    bubbles: MangaBubble[],
    onProgress?: (event: PipelineProgressEvent) => void,
  ): Promise<string> {
    const result = await localInpaintService.inpaintBalloons(imageElement, bubbles, {
      engine: this.engine,
      smartSkipWhite: this.smartSkipWhite,
      maskPaddingPx: this.maskPaddingPx,
      maskMode: this.maskMode,
      sourceLang: this.sourceLang,
      onProgress: (p) =>
        onProgress?.({
          stage: 'inpaint',
          message: p.message,
          percent: p.percent,
        }),
    });
    this.onSkippedUnsafe?.(result.skippedUnsafeIds);
    return result.dataUrl;
  }
}

export class BackendInpaintProvider implements IInpaintProvider {
  readonly name = 'FastAPI LaMa Inpainting';
  private readonly endpoint: string;

  constructor(serverUrl: string) {
    this.endpoint = `${normalizeServerUrl(serverUrl)}/api/inpaint`;
  }

  async inpaintRegions(
    imageElement: HTMLImageElement,
    bubbles: MangaBubble[],
    _onProgress?: (event: PipelineProgressEvent) => void,
  ): Promise<string> {
    const width = imageElement.naturalWidth || imageElement.width;
    const height = imageElement.naturalHeight || imageElement.height;

    const imgCanvas = document.createElement('canvas');
    imgCanvas.width = width;
    imgCanvas.height = height;
    imgCanvas.getContext('2d')!.drawImage(imageElement, 0, 0, width, height);

    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = width;
    maskCanvas.height = height;
    const maskCtx = maskCanvas.getContext('2d')!;
    maskCtx.fillStyle = '#000000';
    maskCtx.fillRect(0, 0, width, height);
    maskCtx.fillStyle = '#ffffff';

    for (const bubble of bubbles) {
      if (bubble.visible === false) continue;
      const { x, y, width: bw, height: bh } = bubble.bbox;
      if (bubble.shape === 'rectangle' || bubble.shape === 'caption') {
        maskCtx.fillRect(x + bw * 0.06, y + bh * 0.06, bw * 0.88, bh * 0.88);
      } else {
        const scale = bubble.shape === 'spiky' ? 0.36 : 0.42;
        maskCtx.beginPath();
        maskCtx.ellipse(x + bw / 2, y + bh / 2, bw * scale, bh * scale, 0, 0, Math.PI * 2);
        maskCtx.fill();
      }
    }

    const res = await fetch(this.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image: imgCanvas.toDataURL('image/png'),
        mask: maskCanvas.toDataURL('image/png'),
        boxes: bubbles.map((b) => ({
          id: b.id,
          bbox: b.bbox,
          shape: b.shape,
          role: b.role,
        })),
      }),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Inpaint API (${res.status}): ${detail || 'Error al ejecutar inpainting'}`);
    }

    const payload = (await res.json()) as { image?: string };
    if (!payload.image) {
      throw new Error('El servidor de inpainting no devolvió el campo `image`.');
    }
    return payload.image;
  }
}

const DEMO_DICTIONARY: Record<string, string> = {
  '待っていたぞ、黒鉄…この瞬間をな！': 'Te estaba esperando, Kurogane... ¡justo este instante!',
  'まずい…気配が完全に消えている': 'Maldición... su presencia ha desaparecido por completo.',
  '斬鉄・蒼焔閃っ！！': '¡Filo de Hierro: Destello Azul!!',
  'その一撃は、夜の静寂を真っ二つに裂いた。':
    'Aquella estocada partió en dos el silencio de la noche.',
  '…まだ、終わっていない': '...Esto todavía no termina.',
};

export class DemoTranslationProvider implements ITranslationProvider {
  readonly name = 'Traductor Demo Offline + Glosario';

  async translateBatch(
    bubbles: MangaBubble[],
    profile: ProjectProfile,
  ): Promise<Record<string, TranslatedBubbleResult>> {
    await delay(300);
    const out: Record<string, TranslatedBubbleResult> = {};

    for (const bubble of bubbles) {
      const src = bubble.sourceText.trim();
      if (!src) {
        out[bubble.id] = { translatedText: bubble.translatedText || 'Nuevo diálogo' };
        continue;
      }

      let translated = DEMO_DICTIONARY[src] ?? `[${profile.targetLang.toUpperCase()}] ${src}`;

      for (const [term, replacement] of Object.entries(profile.glossary)) {
        if (term && replacement && src.includes(term) && !translated.includes(replacement)) {
          translated = translated.replace(new RegExp(term, 'g'), replacement);
        }
      }

      out[bubble.id] = { translatedText: translated, role: bubble.role };
    }

    return out;
  }
}

export class UnifiedCloudTranslationProvider implements ITranslationProvider {
  readonly name = 'Cloud API Unificada (Gemini / NVIDIA NIM)';
  private readonly config: AIPipelineConfig;

  constructor(config: AIPipelineConfig) {
    this.config = config;
  }

  async translateBatch(
    bubbles: MangaBubble[],
    profile: ProjectProfile,
    onProgress?: (event: PipelineProgressEvent) => void,
  ): Promise<Record<string, TranslatedBubbleResult>> {
    // Send ALL visible, non-empty bubbles of the page in ONE single API request
    const activeItems = bubbles
      .filter((b) => b.visible !== false && (b.sourceText || b.translatedText).trim().length > 0)
      .map((b) => ({
        id: b.id,
        rawText: (b.sourceText || b.translatedText).trim(),
        shape: b.shape,
      }));

    if (activeItems.length === 0) {
      return {};
    }

    const translatedList = await translateWithUnifiedCloudApi({
      provider: this.config.cloudProvider,
      geminiApiKey: this.config.geminiApiKey,
      nvidiaApiKey: this.config.nvidiaApiKey,
      nvidiaModel: this.config.nvidiaModel,
      nvidiaCustomModel: this.config.nvidiaCustomModel,
      seriesTitle: profile.seriesTitle,
      sourceLang: this.config.sourceLang,
      targetLang: this.config.targetLang,
      glossary: profile.glossary,
      items: activeItems,
      onFallback: (msg) =>
        onProgress?.({ stage: 'translate', message: msg, percent: 88 }),
    });

    const out: Record<string, TranslatedBubbleResult> = {};
    for (const item of translatedList) {
      out[item.id] = {
        correctedSourceText: item.correctedSourceText,
        translatedText: item.translatedText,
        role: item.role,
      };
    }
    return out;
  }
}

export class BackendTranslationProvider implements ITranslationProvider {
  readonly name = 'FastAPI AI Backend';
  private readonly endpoint: string;
  private readonly config: AIPipelineConfig;

  constructor(serverUrl: string, config: AIPipelineConfig) {
    this.endpoint = `${normalizeServerUrl(serverUrl)}/api/translate`;
    this.config = config;
  }

  async translateBatch(
    bubbles: MangaBubble[],
    profile: ProjectProfile,
  ): Promise<Record<string, TranslatedBubbleResult>> {
    const backendProvider =
      this.config.cloudProvider === 'auto-fallback' ? 'auto' : this.config.cloudProvider;

    const res = await fetch(this.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        seriesTitle: profile.seriesTitle,
        sourceLang: this.config.sourceLang === 'auto' ? profile.sourceLang : this.config.sourceLang,
        targetLang: this.config.targetLang === 'en' ? 'en' : 'es',
        glossary: profile.glossary,
        provider: backendProvider,
        nvidiaModel: resolveEffectiveNvidiaModel(
          'text',
          this.config.nvidiaModel,
          this.config.nvidiaCustomModel,
        ),
        items: bubbles.map((b) => ({
          id: b.id,
          text: b.sourceText || b.translatedText,
          role: b.role,
        })),
      }),
    });

    if (!res.ok) {
      let message = `HTTP ${res.status}`;
      try {
        const errJson = (await res.json()) as { detail?: string };
        if (errJson.detail) message = errJson.detail;
      } catch {
        // fallback to status
      }
      throw new Error(`Traducción API: ${message}`);
    }

    const data = (await res.json()) as {
      items?: Array<{ id: string; translatedText: string; role?: string }>;
    };

    const out: Record<string, TranslatedBubbleResult> = {};
    for (const item of data.items ?? []) {
      const validRole =
        item.role && (TEXT_ROLES as readonly string[]).includes(item.role)
          ? (item.role as TextRole)
          : undefined;
      out[item.id] = {
        translatedText: item.translatedText,
        role: validRole,
      };
    }

    return out;
  }
}

export class AIPipelineOrchestrator {
  private config: AIPipelineConfig;
  /** Strict FIFO concurrency=1 queue for Auto-OCR on draw (avoids stacking Free Endpoint calls) */
  private autoOcrTail: Promise<void> = Promise.resolve();
  private pendingAutoOcrCount = 0;
  private lastSkippedUnsafeIds: string[] = [];

  constructor(config: AIPipelineConfig = createDefaultAIConfig()) {
    this.config = { ...config };
  }

  getLastSkippedUnsafeBubbleIds(): string[] {
    return [...this.lastSkippedUnsafeIds];
  }

  getPendingAutoOcrCount(): number {
    return this.pendingAutoOcrCount;
  }

  updateConfig(next: Partial<AIPipelineConfig>): void {
    const prevMode = this.config.mode;
    const prevEngine = this.config.hybridOcrEngine;
    const prevGeminiKey = this.config.geminiApiKey;
    this.config = { ...this.config, ...next };

    if (next.geminiApiKey !== undefined) {
      saveGeminiApiKey(next.geminiApiKey);
      if (next.geminiApiKey.trim() !== prevGeminiKey.trim()) {
        resetGeminiQuotaSessionState();
      }
    }
    if (next.nvidiaApiKey !== undefined) {
      saveNvidiaApiKey(next.nvidiaApiKey);
    }
    if (next.cloudProvider !== undefined) {
      saveCloudProvider(next.cloudProvider);
    }
    if (next.nvidiaModel !== undefined) {
      saveNvidiaModel(next.nvidiaModel);
    }
    if (next.nvidiaCustomModel !== undefined) {
      saveNvidiaCustomModel(next.nvidiaCustomModel);
    }
    if (next.nvidiaProxyUrl !== undefined) {
      saveNvidiaProxyUrl(next.nvidiaProxyUrl);
    }
    if (next.localCleanerEngine !== undefined) {
      saveLocalCleanerEngine(next.localCleanerEngine);
      if (next.localCleanerEngine === 'canvas-fast') {
        localInpaintService.terminate();
      }
    }
    if (next.cleanerSmartSkipWhite !== undefined) {
      saveCleanerSmartSkipWhite(next.cleanerSmartSkipWhite);
    }
    if (next.cleanerMaskPaddingPx !== undefined) {
      saveCleanerMaskPaddingPx(next.cleanerMaskPaddingPx);
    }
    if (next.cleanerMaskMode !== undefined) {
      saveCleanerMaskMode(next.cleanerMaskMode);
    }
    if (next.autoDetectFilters !== undefined) {
      saveAutoDetectFilters(next.autoDetectFilters);
    }
    if (next.sourceLang !== undefined && typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(SOURCE_LANG_STORAGE, next.sourceLang);
      } catch {
        // Ignore
      }
    }
    if (next.targetLang !== undefined && typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(TARGET_LANG_STORAGE, next.targetLang);
      } catch {
        // Ignore
      }
    }

    const leavingTesseract =
      (prevMode === 'browser-hybrid' && this.config.mode !== 'browser-hybrid') ||
      (prevEngine === 'tesseract-local' && this.config.hybridOcrEngine !== 'tesseract-local');
    if (leavingTesseract) {
      localOcrService.terminate();
    }
  }

  getConfig(): AIPipelineConfig {
    return { ...this.config };
  }

  releaseLocalOcrMemory(): void {
    localOcrService.terminate();
    localInpaintService.terminate();
  }

  private hasActiveCloudKey(): boolean {
    if (this.config.cloudProvider === 'gemini') {
      return this.config.geminiApiKey.trim().length > 0;
    }
    if (this.config.cloudProvider === 'nvidia') {
      return this.config.nvidiaApiKey.trim().length > 0;
    }
    return (
      this.config.geminiApiKey.trim().length > 0 ||
      this.config.nvidiaApiKey.trim().length > 0
    );
  }

  private getProviderDisplayLabel(): string {
    if (this.config.cloudProvider === 'nvidia') return 'NVIDIA NIM';
    if (this.config.cloudProvider === 'gemini') return GEMINI_MODEL;
    if (isGeminiQuotaExhaustedInSession() && this.config.nvidiaApiKey.trim()) {
      return 'NVIDIA NIM (Auto-Fallback)';
    }
    return 'Auto-Fallback (Gemini ↔ NVIDIA)';
  }

  private getOcrProvider(profile: ProjectProfile): IOcrProvider {
    if (this.config.mode === 'browser-hybrid') {
      const lang = resolveTesseractLang(this.config.sourceLang, profile.sourceLang);
      return new BrowserHybridOcrProvider(lang);
    }
    if (this.config.mode === 'backend-server') {
      return new BackendOcrProvider(this.config.serverUrl);
    }
    return new DemoOcrProvider();
  }

  private getInpaintProvider(): IInpaintProvider {
    if (this.config.mode === 'backend-server') {
      return new BackendInpaintProvider(this.config.serverUrl);
    }
    if (this.config.localCleanerEngine === 'canvas-fast') {
      return new SmartCanvasInpaintProvider();
    }
    return new LocalOnnxInpaintProvider(
      this.config.localCleanerEngine,
      this.config.cleanerSmartSkipWhite,
      this.config.cleanerMaskPaddingPx,
      this.config.cleanerMaskMode,
      (skippedIds) => {
        this.lastSkippedUnsafeIds = skippedIds;
      },
      this.config.sourceLang,
    );
  }

  private getTranslationProvider(): ITranslationProvider {
    if (this.config.mode === 'browser-hybrid') {
      return new UnifiedCloudTranslationProvider(this.config);
    }
    if (this.config.mode === 'backend-server') {
      return new BackendTranslationProvider(this.config.serverUrl, this.config);
    }
    return new DemoTranslationProvider();
  }

  async runSingleBubbleAutoOcr(
    imageElement: HTMLImageElement,
    imageDataUrl: string,
    bubble: MangaBubble,
    profile: ProjectProfile,
    onProgress?: (event: PipelineProgressEvent) => void,
  ): Promise<SingleBubbleAutoOcrResult> {
    this.pendingAutoOcrCount += 1;
    const queuePosition = this.pendingAutoOcrCount;

    if (queuePosition > 1) {
      onProgress?.({
        stage: 'ocr',
        message: `En cola Auto-OCR (${queuePosition} globos pendientes, 1 a la vez)...`,
        percent: 15,
      });
    }

    let resolveTask!: (val: SingleBubbleAutoOcrResult) => void;
    let rejectTask!: (err: unknown) => void;
    const taskPromise = new Promise<SingleBubbleAutoOcrResult>((resolve, reject) => {
      resolveTask = resolve;
      rejectTask = reject;
    });

    this.autoOcrTail = this.autoOcrTail
      .catch(() => {
        // Keep queue alive after previous task errors
      })
      .then(async () => {
        try {
          const result = await this.executeSingleBubbleAutoOcr(
            imageElement,
            imageDataUrl,
            bubble,
            profile,
            onProgress,
          );
          resolveTask(result);
        } catch (err) {
          rejectTask(err);
        } finally {
          this.pendingAutoOcrCount = Math.max(0, this.pendingAutoOcrCount - 1);
          if (this.pendingAutoOcrCount === 0) {
            onProgress?.({ stage: 'complete', message: 'OCR finalizado', percent: 100 });
          }
        }
      });

    return taskPromise;
  }

  private async executeSingleBubbleAutoOcr(
    imageElement: HTMLImageElement,
    imageDataUrl: string,
    bubble: MangaBubble,
    profile: ProjectProfile,
    onProgress?: (event: PipelineProgressEvent) => void,
  ): Promise<SingleBubbleAutoOcrResult> {
    const useVisionCrops =
      this.config.hybridOcrEngine === 'gemini-vision-crops' &&
      (this.config.mode === 'browser-hybrid' || this.hasActiveCloudKey());

    const queueSuffix =
      this.pendingAutoOcrCount > 1 ? ` (${this.pendingAutoOcrCount} en cola)` : '';

    if (useVisionCrops) {
      onProgress?.({
        stage: 'ocr',
        message: `${this.getProviderDisplayLabel()} leyendo recorte${queueSuffix}...`,
        percent: 45,
      });
      const items = await extractAndTranslateCropsUnified({
        provider: this.config.cloudProvider,
        geminiApiKey: this.config.geminiApiKey,
        nvidiaApiKey: this.config.nvidiaApiKey,
        nvidiaModel: this.config.nvidiaModel,
        nvidiaCustomModel: this.config.nvidiaCustomModel,
        image: imageElement,
        bubbles: [bubble],
        glossary: profile.glossary,
        seriesTitle: profile.seriesTitle,
        sourceLang: this.config.sourceLang,
        targetLang: this.config.targetLang,
        maxCropWidth: 384,
        onFallback: (msg) => onProgress?.({ stage: 'ocr', message: msg, percent: 60 }),
      });
      const match = items[0];
      return {
        sourceText: match?.rawText ?? '',
        translatedText: match?.translatedText,
        role: match?.role,
        confidence: 0.98,
      };
    }

    if (this.config.mode === 'backend-server') {
      const provider = new BackendOcrProvider(this.config.serverUrl);
      const res = await provider.detectAndRead(
        imageDataUrl,
        imageElement.naturalWidth,
        imageElement.naturalHeight,
        [bubble],
      );
      return {
        sourceText: res[0]?.sourceText ?? '',
        confidence: res[0]?.confidence,
      };
    }

    if (
      this.config.hybridOcrEngine === 'rapidocr-native' &&
      isNativeDetectorOcrAvailable()
    ) {
      const readings = await runNativeRapidOcrForBubbles(
        imageElement,
        [bubble],
        this.config.sourceLang,
        (prog) =>
          onProgress?.({
            stage: 'ocr',
            message: `${prog.message}${queueSuffix}`,
            percent: prog.percent,
          }),
      );
      const r = readings[0];
      const ocrText = r?.text ?? '';
      const ocrConf = Math.round((r?.confidence ?? 0) * 100) / 100;
      const quality = assessOcrReadingQuality({
        text: ocrText,
        ocrConfidence: ocrConf,
        role: bubble.role,
        sourceLang: this.config.sourceLang,
      });
      return {
        sourceText: ocrText,
        confidence: ocrConf,
        ocrConfidence: ocrConf,
        ocrStatus: quality.status,
        ocrUncertainReason: quality.reason,
        ocrLineBoxes: r?.lineBoxes && r.lineBoxes.length > 0 ? r.lineBoxes : undefined,
      };
    }

    const tessLang = resolveTesseractLang(this.config.sourceLang, profile.sourceLang);
    const readings = await localOcrService.readBubbles(
      imageElement,
      [bubble],
      tessLang,
      (prog) =>
        onProgress?.({
          stage: 'ocr',
          message: `${prog.message}${queueSuffix}`,
          percent: prog.percent,
        }),
    );
    const tr = readings[0];
    const tText = tr?.text ?? '';
    const tConf = Math.round((tr?.confidence ?? 0) * 100) / 100;
    const tQuality = assessOcrReadingQuality({
      text: tText,
      ocrConfidence: tConf,
      role: bubble.role,
      sourceLang: this.config.sourceLang,
    });
    return {
      sourceText: tText,
      confidence: tConf,
      ocrConfidence: tConf,
      ocrStatus: tQuality.status,
      ocrUncertainReason: tQuality.reason,
    };
  }

  async runAutoDetectPage(
    imageElement: HTMLImageElement,
    onProgress?: (event: PipelineProgressEvent) => void,
  ): Promise<{ bubbles: MangaBubble[]; skippedWatermarks: number }> {
    const { regions, skippedWatermarks } = await autoDetectAndReadPageNative(
      imageElement,
      this.config.sourceLang,
      this.config.autoDetectFilters,
      (p) => onProgress?.({ stage: 'ocr', message: p.message, percent: p.percent }),
    );
    const bubbles: MangaBubble[] = regions.map((r, idx) => ({
      id: `bubble-${Date.now()}-${idx + 1}`,
      bbox: r.bbox,
      shape: r.shape,
      role: r.role,
      sourceText: r.sourceText,
      translatedText: '',
      confidence: r.confidence,
      ocrConfidence: r.ocrConfidence,
      ocrStatus: r.ocrStatus,
      ocrUncertainReason: r.ocrUncertainReason,
      ocrLineBoxes: r.ocrLineBoxes,
      visible: true,
    }));
    return { bubbles, skippedWatermarks };
  }

  async runOcr(
    imageDataUrl: string,
    width: number,
    height: number,
    profile: ProjectProfile,
    existingBubbles?: MangaBubble[],
    imageElement?: HTMLImageElement,
    onProgress?: (event: PipelineProgressEvent) => void,
    isSamplePage = false,
  ): Promise<MangaBubble[]> {
    if (
      this.config.mode === 'browser-hybrid' &&
      this.config.hybridOcrEngine === 'gemini-vision-crops'
    ) {
      if (!imageElement) {
        throw new Error('Se requiere una imagen cargada para Vision Recortes.');
      }
      const targets = resolveTargetBubbles(width, height, existingBubbles, isSamplePage);
      onProgress?.({
        stage: 'ocr',
        message: `Enviando ${targets.length} recortes (≤384px) a ${this.getProviderDisplayLabel()}...`,
        percent: 45,
      });
      const visionItems = await extractAndTranslateCropsUnified({
        provider: this.config.cloudProvider,
        geminiApiKey: this.config.geminiApiKey,
        nvidiaApiKey: this.config.nvidiaApiKey,
        nvidiaModel: this.config.nvidiaModel,
        nvidiaCustomModel: this.config.nvidiaCustomModel,
        image: imageElement,
        bubbles: targets,
        glossary: profile.glossary,
        seriesTitle: profile.seriesTitle,
        sourceLang: this.config.sourceLang,
        targetLang: this.config.targetLang,
        maxCropWidth: 384,
        onFallback: (msg) => onProgress?.({ stage: 'ocr', message: msg, percent: 62 }),
      });

      const byId = new Map(visionItems.map((i) => [i.id, i]));
      return targets.map((b) => {
        const res = byId.get(b.id);
        return {
          ...b,
          sourceText: res?.rawText || b.sourceText,
          translatedText: res?.translatedText || b.translatedText,
          role: res?.role ?? b.role,
          confidence: 0.98,
        };
      });
    }

    if (
      this.config.mode === 'browser-hybrid' &&
      this.config.hybridOcrEngine === 'rapidocr-native' &&
      isNativeDetectorOcrAvailable()
    ) {
      if (!imageElement) {
        throw new Error('Se requiere una imagen cargada para RapidOCR nativo.');
      }
      // If user hasn't drawn boxes yet, automatically detect all bubbles/SFX/floating text!
      if (!existingBubbles || existingBubbles.length === 0) {
        const { bubbles: autoBubbles } = await this.runAutoDetectPage(imageElement, onProgress);
        return autoBubbles;
      }
      const readings = await runNativeRapidOcrForBubbles(
        imageElement,
        existingBubbles,
        this.config.sourceLang,
        (p) => onProgress?.({ stage: 'ocr', message: p.message, percent: p.percent }),
      );
      const byId = new Map(readings.map((r) => [r.id, r]));
      return existingBubbles.map((b) => {
        const r = byId.get(b.id);
        const ocrText = r?.text || b.sourceText;
        const ocrConf = Math.round((r?.confidence ?? b.ocrConfidence ?? b.confidence ?? 0) * 100) / 100;
        const quality = assessOcrReadingQuality({
          text: ocrText,
          ocrConfidence: ocrConf,
          role: b.role,
          sourceLang: this.config.sourceLang,
        });
        return {
          ...b,
          sourceText: ocrText,
          confidence: ocrConf,
          ocrConfidence: ocrConf,
          ocrStatus: b.ocrStatus === 'approved' ? 'approved' : quality.status,
          ocrUncertainReason: b.ocrStatus === 'approved' ? undefined : quality.reason,
          ocrLineBoxes:
            r?.lineBoxes && r.lineBoxes.length > 0 ? r.lineBoxes : b.ocrLineBoxes,
        };
      });
    }

    const provider = this.getOcrProvider(profile);
    const detected = await provider.detectAndRead(
      imageDataUrl,
      width,
      height,
      existingBubbles,
      imageElement,
      onProgress,
      isSamplePage,
    );

    return detected.map((item, idx) => {
      const existing = item.id ? existingBubbles?.find((b) => b.id === item.id) : undefined;
      return {
        id: existing?.id ?? item.id ?? `bubble-${Date.now()}-${idx + 1}`,
        bbox: item.bbox,
        shape: item.shape,
        role: item.role,
        sourceText: item.sourceText,
        translatedText: item.translatedText ?? existing?.translatedText ?? '',
        confidence: item.confidence,
        styleOverride: existing?.styleOverride,
        visible: existing?.visible ?? true,
      };
    });
  }

  /**
   * Re-reads ONLY the specified bubble(s) with Gemini Vision (on user demand),
   * preserving `rawOcrText` for comparison and marking them `approved`.
   */
  async rereadBubblesWithGeminiVision(
    imageElement: HTMLImageElement,
    targetBubbles: MangaBubble[],
    profile: ProjectProfile,
    onProgress?: (event: PipelineProgressEvent) => void,
  ): Promise<Map<string, Partial<MangaBubble>>> {
    if (targetBubbles.length === 0) return new Map();

    onProgress?.({
      stage: 'ocr',
      message: `${GEMINI_MODEL} Vision releyendo ${targetBubbles.length} globo(s) dudoso(s)...`,
      percent: 45,
    });

    const items = await extractAndTranslateCropsWithGeminiVision({
      apiKey: this.config.geminiApiKey,
      image: imageElement,
      bubbles: targetBubbles,
      glossary: profile.glossary,
      seriesTitle: profile.seriesTitle,
      sourceLang: this.config.sourceLang,
      targetLang: this.config.targetLang,
      maxCropWidth: 384,
    });

    const byId = new Map(items.map((i) => [i.id, i]));
    const patches = new Map<string, Partial<MangaBubble>>();
    for (const b of targetBubbles) {
      const res = byId.get(b.id);
      if (!res) continue;
      const nextSource = res.rawText || b.sourceText;
      const sourceChanged = Boolean(b.sourceText.trim()) && nextSource !== b.sourceText.trim();
      patches.set(b.id, {
        ...(sourceChanged ? { rawOcrText: b.rawOcrText ?? b.sourceText } : {}),
        sourceText: nextSource,
        translatedText: res.translatedText || b.translatedText,
        role: res.role ?? b.role,
        confidence: 0.98,
        ocrConfidence: 0.98,
        ocrStatus: 'approved',
        ocrUncertainReason: undefined,
      });
    }
    return patches;
  }

  async runInpaint(
    imageElement: HTMLImageElement,
    bubbles: MangaBubble[],
    onProgress?: (event: PipelineProgressEvent) => void,
  ): Promise<string> {
    this.lastSkippedUnsafeIds = [];
    const provider = this.getInpaintProvider();
    // Keep unapproved 1–2 char low-confidence SFX out of automatic page cleaning until user approves them
    const eligibleBubbles = bubbles.filter((b) => !shouldSkipBubbleInPageInpaint(b));
    return provider.inpaintRegions(imageElement, eligibleBubbles, onProgress);
  }

  async runSingleBubbleInpaint(
    imageElement: HTMLImageElement,
    existingInpaintedImage: HTMLImageElement | null,
    bubble: MangaBubble,
    onProgress?: (event: PipelineProgressEvent) => void,
  ): Promise<string> {
    return this.runBubblesInpaint(imageElement, existingInpaintedImage, [bubble], onProgress);
  }

  /**
   * Cleans ONLY the specified `targetBubbles` using the exact existing cleaner without modifying
   * any inpainting/mask algorithm. When `existingInpaintedImage` is provided (partially cleaned page),
   * previously cleaned bubbles remain intact on the output image.
   */
  async runBubblesInpaint(
    imageElement: HTMLImageElement,
    existingInpaintedImage: HTMLImageElement | null,
    targetBubbles: MangaBubble[],
    onProgress?: (event: PipelineProgressEvent) => void,
  ): Promise<string> {
    this.lastSkippedUnsafeIds = [];
    if (this.config.mode === 'backend-server') {
      const provider = new BackendInpaintProvider(this.config.serverUrl);
      return provider.inpaintRegions(
        existingInpaintedImage ?? imageElement,
        targetBubbles,
        onProgress,
      );
    }
    const result = await localInpaintService.inpaintBalloons(imageElement, targetBubbles, {
      engine: this.config.localCleanerEngine,
      smartSkipWhite: this.config.cleanerSmartSkipWhite,
      maskPaddingPx: this.config.cleanerMaskPaddingPx,
      maskMode: this.config.cleanerMaskMode,
      sourceLang: this.config.sourceLang,
      existingInpaintedImage,
      onProgress: (p) =>
        onProgress?.({
          stage: 'inpaint',
          message: p.message,
          percent: p.percent,
        }),
    });
    this.lastSkippedUnsafeIds = result.skippedUnsafeIds;
    return result.dataUrl;
  }

  async runTranslation(
    bubbles: MangaBubble[],
    profile: ProjectProfile,
    onProgress?: (event: PipelineProgressEvent) => void,
  ): Promise<MangaBubble[]> {
    const provider = this.getTranslationProvider();
    const translatedMap = await provider.translateBatch(bubbles, profile, onProgress);
    return bubbles.map((bubble) => {
      const res = translatedMap[bubble.id];
      if (!res) return bubble;
      const cleanedSource = res.correctedSourceText?.trim();
      const sourceChanged =
        Boolean(cleanedSource) &&
        bubble.sourceText.trim().length > 0 &&
        cleanedSource !== bubble.sourceText.trim();
      return {
        ...bubble,
        ...(sourceChanged
          ? {
              rawOcrText: bubble.rawOcrText ?? bubble.sourceText,
              sourceText: cleanedSource!,
            }
          : {}),
        translatedText: res.translatedText || bubble.translatedText,
        role: res.role ?? bubble.role,
      };
    });
  }

  async runFullPipeline(
    imageElement: HTMLImageElement,
    imageDataUrl: string,
    profile: ProjectProfile,
    existingBubbles: MangaBubble[],
    isSamplePage: boolean,
    onProgress?: (event: PipelineProgressEvent) => void,
  ): Promise<{ bubbles: MangaBubble[]; inpaintedUrl: string; translationError?: string }> {
    const width = imageElement.naturalWidth || imageElement.width;
    const height = imageElement.naturalHeight || imageElement.height;

    if (
      this.config.mode === 'browser-hybrid' &&
      this.config.hybridOcrEngine === 'gemini-vision-crops'
    ) {
      const targets = resolveTargetBubbles(width, height, existingBubbles, isSamplePage);

      onProgress?.({
        stage: 'ocr',
        message: `${this.getProviderDisplayLabel()} analizando ${targets.length} recortes (≤384px)...`,
        percent: 30,
      });

      const visionItems = await extractAndTranslateCropsUnified({
        provider: this.config.cloudProvider,
        geminiApiKey: this.config.geminiApiKey,
        nvidiaApiKey: this.config.nvidiaApiKey,
        nvidiaModel: this.config.nvidiaModel,
        nvidiaCustomModel: this.config.nvidiaCustomModel,
        image: imageElement,
        bubbles: targets,
        glossary: profile.glossary,
        seriesTitle: profile.seriesTitle,
        sourceLang: this.config.sourceLang,
        targetLang: this.config.targetLang,
        maxCropWidth: 384,
        onFallback: (msg) => onProgress?.({ stage: 'ocr', message: msg, percent: 50 }),
      });

      const byId = new Map(visionItems.map((i) => [i.id, i]));
      const processedBubbles = targets.map((b) => {
        const res = byId.get(b.id);
        return {
          ...b,
          sourceText: res?.rawText || b.sourceText,
          translatedText: res?.translatedText || b.translatedText,
          role: res?.role ?? b.role,
          confidence: 0.98,
        };
      });

      onProgress?.({
        stage: 'inpaint',
        message:
          this.config.localCleanerEngine === 'lama-manga-fp16'
            ? 'Limpiando fondos con LaMa-Manga FP16...'
            : this.config.localCleanerEngine === 'aot-manga'
              ? 'Limpiando fondos con AOT-Manga (ultra rápido)...'
              : this.config.localCleanerEngine === 'lama-manga-int8'
                ? 'Limpiando fondos con LaMa-Manga INT8...'
                : 'Auto-limpiando globos y fondos en Canvas...',
        percent: 72,
      });
      const inpaintedUrl = await this.runInpaint(imageElement, processedBubbles, onProgress);

      onProgress?.({
        stage: 'translate',
        message: 'Aplicando roles tipográficos y auto-fit...',
        percent: 92,
      });

      onProgress?.({ stage: 'complete', message: 'Pipeline completado', percent: 100 });
      return { bubbles: processedBubbles, inpaintedUrl };
    }

    const tessLang = resolveTesseractLang(this.config.sourceLang, profile.sourceLang);
    onProgress?.({
      stage: 'ocr',
      message:
        this.config.mode === 'browser-hybrid'
          ? this.config.hybridOcrEngine === 'rapidocr-native' && isNativeDetectorOcrAvailable()
            ? `Iniciando Auto-Detector + RapidOCR Nativo (${this.config.sourceLang.toUpperCase()})...`
            : `Iniciando OCR local en Web Worker (${tessLang})...`
          : this.config.mode === 'backend-server'
            ? 'Ejecutando manga-ocr en servidor FastAPI...'
            : 'Ejecutando OCR demo offline...',
      percent: 10,
    });

    const detectedBubbles = await this.runOcr(
      imageDataUrl,
      width,
      height,
      profile,
      existingBubbles.length > 0 ? existingBubbles : undefined,
      imageElement,
      onProgress,
      isSamplePage,
    );

    onProgress?.({
      stage: 'inpaint',
      message:
        this.config.mode === 'backend-server'
          ? 'Limpiando texto original con LaMa (FastAPI)...'
          : this.config.localCleanerEngine === 'lama-manga-fp16'
            ? 'Limpiando fondos con LaMa-Manga FP16...'
            : this.config.localCleanerEngine === 'aot-manga'
              ? 'Limpiando fondos con AOT-Manga (ultra rápido)...'
              : this.config.localCleanerEngine === 'lama-manga-int8'
                ? 'Limpiando fondos con LaMa-Manga INT8...'
                : 'Auto-limpiando globos y fondos en Canvas...',
      percent: 58,
    });
    const inpaintedUrl = await this.runInpaint(imageElement, detectedBubbles, onProgress);

    onProgress?.({
      stage: 'translate',
      message:
        this.config.mode === 'browser-hybrid'
          ? `Traduciendo solo texto con ${this.getProviderDisplayLabel()}...`
          : this.config.mode === 'backend-server'
            ? `Traduciendo vía servidor Python (${profile.seriesTitle})...`
            : `Traduciendo con perfil "${profile.name}"...`,
      percent: 82,
    });

    try {
      const translatedBubbles = await this.runTranslation(detectedBubbles, profile, onProgress);
      onProgress?.({ stage: 'complete', message: 'Pipeline completado', percent: 100 });
      return { bubbles: translatedBubbles, inpaintedUrl };
    } catch (err) {
      // Preserve local OCR + cleaned image even if the cloud translation API key fails!
      const translationError =
        err instanceof Error ? err.message : 'Error al traducir con la API.';
      return { bubbles: detectedBubbles, inpaintedUrl, translationError };
    }
  }
}
