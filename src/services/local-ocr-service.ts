import type { BoundingBox, MangaBubble } from '../core/types/project-profile';
import type {
  LocalOcrLanguage,
  OcrCropPayload,
  OcrWorkerRequest,
  OcrWorkerResponse,
} from './local-ocr-worker';

export type { LocalOcrLanguage };

export interface LocalOcrProgress {
  message: string;
  percent: number;
}

export interface LocalOcrReading {
  id: string;
  text: string;
  confidence: number;
}

const IDLE_TERMINATE_MS = 45_000;

function extractCropRgba(
  image: HTMLImageElement,
  bbox: BoundingBox,
): { width: number; height: number; rgbaBuffer: ArrayBuffer } | null {
  const imgW = image.naturalWidth || image.width;
  const imgH = image.naturalHeight || image.height;

  // Trim slightly inward so black speech-balloon outlines don't confuse Tesseract
  const trimX = Math.round(bbox.width * 0.08);
  const trimY = Math.round(bbox.height * 0.08);

  const sx = Math.max(0, Math.min(imgW - 4, Math.round(bbox.x + trimX)));
  const sy = Math.max(0, Math.min(imgH - 4, Math.round(bbox.y + trimY)));
  const sw = Math.max(4, Math.min(imgW - sx, Math.round(bbox.width - trimX * 2)));
  const sh = Math.max(4, Math.min(imgH - sy, Math.round(bbox.height - trimY * 2)));

  if (sw < 6 || sh < 6) return null;

  if (typeof OffscreenCanvas !== 'undefined') {
    const offscreen = new OffscreenCanvas(sw, sh);
    const ctx = offscreen.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      ctx.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh);
      const imgData = ctx.getImageData(0, 0, sw, sh);
      return { width: sw, height: sh, rgbaBuffer: imgData.data.buffer };
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh);
  const imgData = ctx.getImageData(0, 0, sw, sh);
  return { width: sw, height: sh, rgbaBuffer: imgData.data.buffer };
}

/**
 * Main-thread manager for `local-ocr-worker.ts`.
 * - Lazily spawns the Web Worker only when OCR runs.
 * - Transfers cropped RGBA buffers with zero-copy semantics.
 * - Automatically terminates the worker after idle timeout (or on explicit `terminate()`)
 *   to keep browser RAM usage low.
 */
export class LocalOcrService {
  private worker: Worker | null = null;
  private isBusy = false;
  private idleTimer: number | null = null;

  private clearIdleTimer(): void {
    if (this.idleTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private scheduleIdleTerminate(): void {
    this.clearIdleTimer();
    if (typeof window === 'undefined') return;
    this.idleTimer = window.setTimeout(() => {
      if (!this.isBusy) {
        this.terminate();
      }
    }, IDLE_TERMINATE_MS);
  }

  private ensureWorker(): Worker {
    this.clearIdleTimer();
    if (!this.worker) {
      this.worker = new Worker(new URL('./local-ocr-worker.ts', import.meta.url), {
        type: 'module',
      });
    }
    return this.worker;
  }

  isActive(): boolean {
    return this.worker !== null;
  }

  isRunning(): boolean {
    return this.isBusy;
  }

  /**
   * Releases Tesseract WASM models and terminates the underlying Web Worker.
   * Safe to call when closing the AI modal, switching modes, or unmounting.
   */
  terminate(force = false): void {
    if (this.isBusy && !force) return;
    this.clearIdleTimer();
    const current = this.worker;
    if (!current) return;
    this.worker = null;

    try {
      const disposeReq: OcrWorkerRequest = { type: 'DISPOSE' };
      current.postMessage(disposeReq);
    } catch {
      // Ignore postMessage failures
    }

    // Give Tesseract a tiny moment to close cleanly, then hard-terminate the Worker thread
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        try {
          current.terminate();
        } catch {
          // Already terminated
        }
      }, 120);
    } else {
      current.terminate();
    }
  }

  async readBubbles(
    image: HTMLImageElement,
    bubbles: MangaBubble[],
    lang: LocalOcrLanguage,
    onProgress?: (progress: LocalOcrProgress) => void,
  ): Promise<LocalOcrReading[]> {
    if (bubbles.length === 0) return [];

    const crops: OcrCropPayload[] = [];
    const transferables: Transferable[] = [];

    for (const bubble of bubbles) {
      const extracted = extractCropRgba(image, bubble.bbox);
      if (!extracted) continue;
      crops.push({
        id: bubble.id,
        width: extracted.width,
        height: extracted.height,
        rgbaBuffer: extracted.rgbaBuffer,
      });
      transferables.push(extracted.rgbaBuffer);
    }

    if (crops.length === 0) return [];

    const worker = this.ensureWorker();
    const requestId = `ocr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    this.isBusy = true;

    onProgress?.({ message: `Preparando ${crops.length} globos para OCR (${lang})...`, percent: 8 });

    return new Promise<LocalOcrReading[]>((resolve, reject) => {
      const handleMessage = (event: MessageEvent<OcrWorkerResponse>) => {
        const msg = event.data;
        if (msg.type === 'DISPOSED') return;
        if (msg.requestId !== requestId) return;

        if (msg.type === 'PROGRESS') {
          onProgress?.({ message: msg.message, percent: msg.percent });
        } else if (msg.type === 'RESULT') {
          cleanup();
          resolve(msg.results);
        } else if (msg.type === 'ERROR') {
          cleanup();
          reject(new Error(msg.error));
        }
      };

      const handleError = (err: ErrorEvent) => {
        cleanup();
        reject(new Error(err.message || 'El Web Worker de OCR falló inesperadamente.'));
      };

      const cleanup = () => {
        worker.removeEventListener('message', handleMessage);
        worker.removeEventListener('error', handleError);
        this.isBusy = false;
        this.scheduleIdleTerminate();
      };

      worker.addEventListener('message', handleMessage);
      worker.addEventListener('error', handleError);

      const request: OcrWorkerRequest = {
        type: 'RUN_OCR_BATCH',
        requestId,
        lang,
        crops,
      };
      worker.postMessage(request, transferables);
    });
  }
}

export const localOcrService = new LocalOcrService();
