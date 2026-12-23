import { localInpaintService, type InpaintCacheInfo } from './local-inpaint-service';
import { localOcrService } from './local-ocr-service';
import type {
  NativeDetectorCacheInfo,
  NativeRapidOcrResult,
} from './native-detector-ocr-service';

export type DiagnosticLevel = 'error' | 'warn' | 'info';
export type DiagnosticSource =
  | 'runtime'
  | 'promise'
  | 'console'
  | 'network'
  | 'react'
  | 'worker'
  | 'electron'
  | 'system';

export interface DiagnosticEntry {
  id: string;
  timestamp: string;
  level: DiagnosticLevel;
  source: DiagnosticSource;
  message: string;
  details?: string;
  stack?: string;
  count: number;
}

export interface HealthCheckItem {
  id: string;
  label: string;
  status: 'ok' | 'warn' | 'error';
  detail: string;
}

export interface SystemHealthSnapshot {
  checkedAt: string;
  environment: 'electron-desktop' | 'pwa-standalone' | 'browser';
  checks: HealthCheckItem[];
  cacheInfo: InpaintCacheInfo;
  memoryMb: number | null;
}

export interface DesktopPickedImage {
  name: string;
  mimeType: string;
  bytes: Uint8Array;
}

export interface DesktopDirListing {
  currentDir: string;
  parentDir: string | null;
  quickFolders: Array<{ label: string; path: string }>;
  folders: Array<{ name: string; path: string }>;
  images: Array<{ name: string; path: string; size: number; mtimeMs: number }>;
  error?: string;
}

export interface DesktopBridge {
  isDesktop: boolean;
  platform: string;
  versions: {
    electron?: string;
    chrome?: string;
    node?: string;
  };
  openDevTools?: () => void;
  openLogsFolder?: () => void;
  listDir?: (dirPath?: string) => Promise<DesktopDirListing>;
  readFiles?: (filePaths: string[]) => Promise<DesktopPickedImage[]>;
  pickImages?: () => Promise<DesktopPickedImage[]>;
  runNativeInpaint?: (payload: {
    model: 'lama-manga-fp16' | 'aot-manga' | 'lama-manga-int8';
    jobs: Array<{ id: string; size: number; imageRgba: Uint8Array; maskAlpha: Uint8Array }>;
  }) => Promise<{
    backend: 'native-cpu';
    results: Array<{ id: string; size: number; rgba: Uint8Array }>;
  }>;
  checkNativeModels?: () => Promise<InpaintCacheInfo>;
  clearNativeModels?: () => Promise<InpaintCacheInfo>;
  releaseNativeSession?: () => Promise<boolean>;
  onNativeInpaintProgress?: (
    cb: (payload: { message: string; percent: number }) => void,
  ) => () => void;
  checkNativeDetectorOcr?: () => Promise<NativeDetectorCacheInfo>;
  runNativeComicDetect?: (payload: {
    tiles: Array<{
      offsetX: number;
      offsetY: number;
      tileWidth: number;
      tileHeight: number;
      rgba: Uint8Array;
    }>;
    pageWidth: number;
    pageHeight: number;
    scoreThreshold?: number;
  }) => Promise<
    Array<{
      labelId: number;
      label: 'bubble' | 'text_bubble' | 'text_free';
      score: number;
      bbox: { x: number; y: number; width: number; height: number };
    }>
  >;
  runNativeRapidOcr?: (payload: {
    lang: string;
    crops: Array<{ id: string; width: number; height: number; rgba: Uint8Array }>;
  }) => Promise<NativeRapidOcrResult[]>;
  runNativeTextLineDetect?: (payload: {
    lang?: string;
    crops: Array<{ id: string; width: number; height: number; rgba: Uint8Array }>;
  }) => Promise<
    Array<{
      id: string;
      lineBoxes: Array<{ x: number; y: number; width: number; height: number }>;
    }>
  >;
  onNativeDetectProgress?: (
    cb: (payload: { message: string; percent: number }) => void,
  ) => () => void;
  logError?: (payload: {
    level: DiagnosticLevel;
    source: string;
    message: string;
    stack?: string;
  }) => void;
  onMainError?: (
    cb: (payload: { level: DiagnosticLevel; message: string; stack?: string }) => void,
  ) => () => void;
}

export function desktopPickedImagesToFiles(picked: DesktopPickedImage[]): File[] {
  return picked.map((item) => {
    const copy = new Uint8Array(item.bytes.byteLength);
    copy.set(item.bytes);
    return new File([copy.buffer], item.name, { type: item.mimeType || 'image/png' });
  });
}

export async function pickImagesViaDesktopDialog(): Promise<File[] | null> {
  if (typeof window === 'undefined' || !window.mangaTyperDesktop?.pickImages) {
    return null;
  }
  const picked = await window.mangaTyperDesktop.pickImages();
  return desktopPickedImagesToFiles(picked);
}

declare global {
  interface Window {
    mangaTyperDesktop?: DesktopBridge;
  }
}

const MAX_ENTRIES = 200;

/**
 * Redacts API keys and bearer tokens so diagnostic logs & crash reports are always safe to share.
 */
export function redactSecrets(input: string): string {
  return input
    .replace(/nvapi-[A-Za-z0-9_-]{6,}/g, 'nvapi-***REDACTED***')
    .replace(/AIzaSy[A-Za-z0-9_-]{6,}/g, 'AIzaSy***REDACTED***')
    .replace(/Bearer\s+[A-Za-z0-9._-]{10,}/gi, 'Bearer ***REDACTED***')
    .replace(/(key=)[^&\s"']+/gi, '$1***REDACTED***');
}

function stringifyArg(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg instanceof Error) return arg.message || arg.name;
  try {
    return JSON.stringify(arg);
  } catch {
    return String(arg);
  }
}

type Listener = () => void;

class ErrorMonitorService {
  private entries: DiagnosticEntry[] = [];
  private listeners = new Set<Listener>();
  private installed = false;
  private cachedSnapshot: DiagnosticEntry[] = [];

  private emit(): void {
    this.cachedSnapshot = [...this.entries];
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // Avoid cascading errors inside monitor subscribers
      }
    }
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getEntries(): DiagnosticEntry[] {
    return this.cachedSnapshot;
  }

  getCounts(): { errors: number; warnings: number; total: number } {
    let errors = 0;
    let warnings = 0;
    for (const e of this.entries) {
      if (e.level === 'error') errors += e.count;
      else if (e.level === 'warn') warnings += e.count;
    }
    return { errors, warnings, total: this.entries.length };
  }

  clear(): void {
    this.entries = [];
    this.emit();
  }

  report(input: {
    level: DiagnosticLevel;
    source: DiagnosticSource;
    message: string;
    details?: string;
    stack?: string;
  }): void {
    const cleanMessage = redactSecrets(input.message || 'Error desconocido').slice(0, 800);
    const cleanDetails = input.details ? redactSecrets(input.details).slice(0, 1500) : undefined;
    const cleanStack = input.stack ? redactSecrets(input.stack).slice(0, 4000) : undefined;
    const now = new Date().toISOString();

    // Deduplicate identical consecutive events to keep log readable
    const latest = this.entries[0];
    if (
      latest &&
      latest.level === input.level &&
      latest.source === input.source &&
      latest.message === cleanMessage
    ) {
      latest.count += 1;
      latest.timestamp = now;
      this.emit();
    } else {
      const entry: DiagnosticEntry = {
        id: `diag-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: now,
        level: input.level,
        source: input.source,
        message: cleanMessage,
        details: cleanDetails,
        stack: cleanStack,
        count: 1,
      };
      this.entries.unshift(entry);
      if (this.entries.length > MAX_ENTRIES) {
        this.entries.length = MAX_ENTRIES;
      }
      this.emit();
    }

    // Forward errors to Electron persistent disk log when running as Desktop app
    if (
      typeof window !== 'undefined' &&
      input.level === 'error' &&
      input.source !== 'electron' &&
      window.mangaTyperDesktop?.logError
    ) {
      try {
        window.mangaTyperDesktop.logError({
          level: input.level,
          source: input.source,
          message: cleanMessage,
          stack: cleanStack,
        });
      } catch {
        // Ignore IPC errors
      }
    }
  }

  install(): void {
    if (this.installed || typeof window === 'undefined') return;
    this.installed = true;

    // 1. Uncaught synchronous JS errors
    window.addEventListener('error', (event) => {
      const errObj = event.error instanceof Error ? event.error : null;
      this.report({
        level: 'error',
        source: 'runtime',
        message: event.message || errObj?.message || 'Error de ejecución no capturado',
        details: event.filename
          ? `${event.filename}:${event.lineno}:${event.colno}`
          : undefined,
        stack: errObj?.stack,
      });
    });

    // 2. Unhandled Promise rejections
    window.addEventListener('unhandledrejection', (event) => {
      const reason = event.reason;
      const errObj = reason instanceof Error ? reason : null;
      this.report({
        level: 'error',
        source: 'promise',
        message: errObj?.message || stringifyArg(reason) || 'Promesa rechazada sin capturar',
        stack: errObj?.stack,
      });
    });

    // 3. Wrap console.error & console.warn (non-destructive)
    const origError = console.error.bind(console);
    const origWarn = console.warn.bind(console);

    console.error = (...args: unknown[]) => {
      origError(...args);
      const msg = args.map(stringifyArg).join(' ');
      const firstErr = args.find((a): a is Error => a instanceof Error);
      this.report({
        level: 'error',
        source: 'console',
        message: msg || 'console.error()',
        stack: firstErr?.stack,
      });
    };

    console.warn = (...args: unknown[]) => {
      origWarn(...args);
      const msg = args.map(stringifyArg).join(' ');
      // Ignore noisy harmless Vite/Konva dev warnings
      if (msg.includes('[vite]') || msg.includes('React DevTools')) return;
      this.report({
        level: 'warn',
        source: 'console',
        message: msg || 'console.warn()',
      });
    };

    // 4. Observe fetch failures (>= 400 or network exceptions)
    const origFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const rawUrl =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const safeUrl = redactSecrets(rawUrl);

      try {
        const res = await origFetch(input, init);
        if (!res.ok && !safeUrl.includes('/api/health')) {
          this.report({
            level: res.status >= 500 ? 'error' : 'warn',
            source: 'network',
            message: `HTTP ${res.status} en ${safeUrl}`,
            details: `${init?.method ?? 'GET'} · ${res.statusText || 'Sin detalle'}`,
          });
        }
        return res;
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        if (!safeUrl.includes('/api/health')) {
          this.report({
            level: 'error',
            source: 'network',
            message: `Fallo de red en ${safeUrl}`,
            details: errMsg,
            stack: err instanceof Error ? err.stack : undefined,
          });
        }
        throw err;
      }
    };

    // 5. Subscribe to Electron main-process errors if running on desktop
    if (window.mangaTyperDesktop?.onMainError) {
      window.mangaTyperDesktop.onMainError((payload) => {
        this.report({
          level: payload.level,
          source: 'electron',
          message: payload.message,
          stack: payload.stack,
        });
      });
    }
  }

  async runSelfDiagnostics(): Promise<SystemHealthSnapshot> {
    const checks: HealthCheckItem[] = [];

    const isDesktop = Boolean(typeof window !== 'undefined' && window.mangaTyperDesktop?.isDesktop);
    const isStandalonePwa =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(display-mode: standalone)').matches ||
        (navigator as unknown as { standalone?: boolean }).standalone === true);

    const environment: SystemHealthSnapshot['environment'] = isDesktop
      ? 'electron-desktop'
      : isStandalonePwa
        ? 'pwa-standalone'
        : 'browser';

    checks.push({
      id: 'env',
      label: 'Entorno de ejecución',
      status: 'ok',
      detail: isDesktop
        ? `App de Escritorio (Electron ${window.mangaTyperDesktop?.versions.electron ?? ''})`
        : isStandalonePwa
          ? 'App de Escritorio (PWA instalada)'
          : `Navegador Web (${navigator.onLine ? 'Online' : 'Offline'})`,
    });

    // Check WebGPU / WASM for ONNX local cleaner
    let webgpuAvailable = false;
    if (typeof navigator !== 'undefined' && 'gpu' in navigator) {
      try {
        const gpuNav = navigator as Navigator & {
          gpu?: { requestAdapter?: () => Promise<unknown | null> };
        };
        const adapter = await gpuNav.gpu?.requestAdapter?.();
        webgpuAvailable = Boolean(adapter);
      } catch {
        webgpuAvailable = false;
      }
    }

    const cacheInfo = await localInpaintService.checkCachedModels();
    const cachedLabels: string[] = [];
    if (cacheInfo.lamaMangaFp16Cached) cachedLabels.push('LaMa-Manga FP16');
    if (cacheInfo.aotMangaCached) cachedLabels.push('AOT-Manga');
    if (cacheInfo.lamaMangaInt8Cached) cachedLabels.push('LaMa-Manga INT8');

    const hasNativeOnnx = Boolean(
      typeof window !== 'undefined' && window.mangaTyperDesktop?.runNativeInpaint,
    );

    checks.push({
      id: 'cleaner-ai',
      label: 'Cleaner IA Local (ONNX)',
      status: 'ok',
      detail: `${
        hasNativeOnnx
          ? 'Motor Nativo C++ (onnxruntime-node)'
          : webgpuAvailable
            ? 'WebGPU listo'
            : 'WASM CPU listo'
      } · Caché: ${cachedLabels.length > 0 ? cachedLabels.join(', ') : 'Sin descargar aún'}`,
    });

    // Check IndexedDB availability
    let idbOk = false;
    try {
      idbOk = typeof indexedDB !== 'undefined';
    } catch {
      idbOk = false;
    }
    checks.push({
      id: 'storage',
      label: 'Almacenamiento IndexedDB',
      status: idbOk ? 'ok' : 'error',
      detail: idbOk
        ? 'Disponible para capítulos multi-página'
        : 'IndexedDB bloqueado o no disponible',
    });

    // Check Web Workers memory status
    const ocrActive = localOcrService.isActive();
    const inpaintActive = localInpaintService.isActive();
    checks.push({
      id: 'workers',
      label: 'Web Workers (OCR + Cleaner)',
      status: 'ok',
      detail: `OCR: ${ocrActive ? 'Activo' : 'En reposo'} · Cleaner: ${
        inpaintActive ? 'Activo' : 'En reposo'
      }`,
    });

    // Check JS heap memory (Chromium / Electron)
    const perfMem = (
      performance as Performance & {
        memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
      }
    ).memory;
    const memoryMb = perfMem ? Math.round(perfMem.usedJSHeapSize / (1024 * 1024)) : null;

    if (memoryMb !== null) {
      const limitMb = Math.round(perfMem!.jsHeapSizeLimit / (1024 * 1024));
      const ratio = memoryMb / Math.max(1, limitMb);
      checks.push({
        id: 'memory',
        label: 'Memoria RAM (JS Heap)',
        status: ratio > 0.8 ? 'warn' : 'ok',
        detail: `${memoryMb} MB usados de ${limitMb} MB`,
      });
    }

    // Check captured errors
    const counts = this.getCounts();
    checks.push({
      id: 'errors',
      label: 'Salud de ejecución',
      status: counts.errors > 0 ? 'error' : counts.warnings > 0 ? 'warn' : 'ok',
      detail:
        counts.errors > 0
          ? `${counts.errors} error(es) y ${counts.warnings} aviso(s) registrados`
          : counts.warnings > 0
            ? `0 errores · ${counts.warnings} aviso(s)`
            : 'Todo funciona correctamente (0 errores)',
    });

    return {
      checkedAt: new Date().toLocaleTimeString(),
      environment,
      checks,
      cacheInfo,
      memoryMb,
    };
  }

  buildDiagnosticReport(health?: SystemHealthSnapshot | null): string {
    const payload = {
      app: 'Manga Typer & AI Editor',
      generatedAt: new Date().toISOString(),
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
      desktop:
        typeof window !== 'undefined' && window.mangaTyperDesktop
          ? {
              platform: window.mangaTyperDesktop.platform,
              versions: window.mangaTyperDesktop.versions,
            }
          : null,
      health: health ?? null,
      summary: this.getCounts(),
      entries: this.entries,
    };
    return redactSecrets(JSON.stringify(payload, null, 2));
  }
}

export const errorMonitor = new ErrorMonitorService();
