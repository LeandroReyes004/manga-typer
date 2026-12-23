import type { BoundingBox, MangaBubble } from '../core/types/project-profile';
import {
  classifyBalloonForCleaning,
  cleanSingleBubbleOnCanvas,
  type BalloonClassification,
  type ImageDataLike,
} from './canvas-inpainter';
import { errorMonitor } from './error-monitor';
import {
  MODEL_CACHE_NAME,
  MODEL_SPECS,
  type InpaintCacheInfo,
  type OnnxInpaintModelId,
} from './local-inpaint-models';
import { detectTextLinesForBubblesNative } from './native-detector-ocr-service';
import type { SourceLanguageOption } from './gemini-text-translator';
import type {
  InpaintCropJob,
  InpaintCropResult,
  InpaintWorkerRequest,
  InpaintWorkerResponse,
} from './local-inpaint-worker';

export type LocalCleanerEngine =
  | 'lama-manga-fp16'
  | 'aot-manga'
  | 'lama-manga-int8'
  | 'canvas-fast';

export type CleanerMaskMode = 'text-smart' | 'full-box';

export interface LocalInpaintProgress {
  message: string;
  percent: number;
  backend?: 'webgpu' | 'wasm' | 'native-cpu';
}

export type { InpaintCacheInfo, OnnxInpaintModelId };

const CLEANER_ENGINE_STORAGE = 'manga-typer.cleaner-engine.v3';
const CLEANER_SMART_SKIP_STORAGE = 'manga-typer.cleaner-smart-skip-white.v1';
const CLEANER_MASK_PADDING_STORAGE = 'manga-typer.cleaner-mask-padding.v1';
const CLEANER_MASK_MODE_STORAGE = 'manga-typer.cleaner-mask-mode.v1';
const IDLE_TERMINATE_MS = 90_000;
const INPAINT_PATCH_SIZE = 512;

export const LOCAL_CLEANER_LABELS: Record<LocalCleanerEngine, string> = {
  'lama-manga-fp16': 'LaMa-Manga FP16 (~104 MB · Máx. Calidad Rec.)',
  'aot-manga': 'AOT-Manga (~22 MB · Ultra Rápido 1.3s)',
  'lama-manga-int8': 'LaMa-Manga INT8 (~57 MB · Bajo Consumo)',
  'canvas-fast': 'Canvas Rápido (0 MB · Difusión Armónica)',
};

export function loadLocalCleanerEngine(): LocalCleanerEngine {
  if (typeof window === 'undefined' || !window.localStorage) return 'lama-manga-fp16';
  const v = window.localStorage.getItem(CLEANER_ENGINE_STORAGE);
  if (
    v === 'lama-manga-fp16' ||
    v === 'aot-manga' ||
    v === 'lama-manga-int8' ||
    v === 'canvas-fast'
  ) {
    return v;
  }
  return 'lama-manga-fp16';
}

export function saveLocalCleanerEngine(engine: LocalCleanerEngine): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(CLEANER_ENGINE_STORAGE, engine);
  } catch {
    // Ignore storage quota errors
  }
}

export function loadCleanerSmartSkipWhite(): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return true;
  const v = window.localStorage.getItem(CLEANER_SMART_SKIP_STORAGE);
  return v === null ? true : v === 'true';
}

export function saveCleanerSmartSkipWhite(enabled: boolean): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(CLEANER_SMART_SKIP_STORAGE, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota errors
  }
}

export function loadCleanerMaskPaddingPx(): number {
  if (typeof window === 'undefined' || !window.localStorage) return 10;
  const raw = Number(window.localStorage.getItem(CLEANER_MASK_PADDING_STORAGE));
  if (Number.isFinite(raw) && raw >= 0 && raw <= 28) return Math.round(raw);
  return 10;
}

export function saveCleanerMaskPaddingPx(px: number): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(CLEANER_MASK_PADDING_STORAGE, String(clamp(Math.round(px), 0, 28)));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadCleanerMaskMode(): CleanerMaskMode {
  if (typeof window === 'undefined' || !window.localStorage) return 'text-smart';
  const v = window.localStorage.getItem(CLEANER_MASK_MODE_STORAGE);
  return v === 'full-box' ? 'full-box' : 'text-smart';
}

export function saveCleanerMaskMode(mode: CleanerMaskMode): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(CLEANER_MASK_MODE_STORAGE, mode);
  } catch {
    // Ignore storage quota errors
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

interface PreparedCrop {
  bubble: MangaBubble;
  classification: BalloonClassification;
  cropX: number;
  cropY: number;
  cropW: number;
  cropH: number;
  /** Binary mask canvas (512x512) used both for ONNX input and feathered paste-back */
  maskCanvas: HTMLCanvasElement;
  job: InpaintCropJob;
}

/**
 * Computes a generous square context window around the expanded bubble so LaMa-Manga / MI-GAN
 * receives plenty of clean surrounding artwork (hair, jacket, rain, background) without aspect distortion.
 */
function computeContextCrop(
  bbox: BoundingBox,
  imgW: number,
  imgH: number,
  maskPadPx: number,
): { cropX: number; cropY: number; cropW: number; cropH: number } {
  const effW = bbox.width + maskPadPx * 2;
  const effH = bbox.height + maskPadPx * 2;
  const maxDim = Math.max(effW, effH);

  const contextPad = clamp(Math.round(maxDim * 0.75), 84, 260);
  const desiredSide = Math.max(256, Math.round(maxDim + contextPad * 2));

  const minImgSide = Math.min(imgW, imgH);
  const squareSide = Math.min(desiredSide, minImgSide);

  const cropW = Math.min(imgW, Math.max(Math.ceil(effW + 32), squareSide));
  const cropH = Math.min(imgH, Math.max(Math.ceil(effH + 32), squareSide));

  const cx = bbox.x + bbox.width / 2;
  const cy = bbox.y + bbox.height / 2;

  const cropX = clamp(Math.round(cx - cropW / 2), 0, Math.max(0, imgW - cropW));
  const cropY = clamp(Math.round(cy - cropH / 2), 0, Math.max(0, imgH - cropH));

  return { cropX, cropY, cropW, cropH };
}

/**
 * Fast O(N) separable 1D box blur helper for local background estimation.
 */
function boxBlurChannel(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const win = radius * 2 + 1;

  // Horizontal pass
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    let sum = 0;
    for (let k = -radius; k <= radius; k += 1) {
      sum += src[row + clamp(k, 0, w - 1)];
    }
    tmp[row] = sum / win;
    for (let x = 1; x < w; x += 1) {
      const addIdx = clamp(x + radius, 0, w - 1);
      const remIdx = clamp(x - radius - 1, 0, w - 1);
      sum += src[row + addIdx] - src[row + remIdx];
      tmp[row + x] = sum / win;
    }
  }

  // Vertical pass
  for (let x = 0; x < w; x += 1) {
    let sum = 0;
    for (let k = -radius; k <= radius; k += 1) {
      sum += tmp[clamp(k, 0, h - 1) * w + x];
    }
    out[x] = sum / win;
    for (let y = 1; y < h; y += 1) {
      const addY = clamp(y + radius, 0, h - 1);
      const remY = clamp(y - radius - 1, 0, h - 1);
      sum += tmp[addY * w + x] - tmp[remY * w + x];
      out[y * w + x] = sum / win;
    }
  }

  return out;
}

/**
 * Fast O(N) separable morphological dilation on a binary mask (0 or 255).
 */
function dilateBinaryMask(
  mask: Uint8Array<ArrayBuffer>,
  w: number,
  h: number,
  radius: number,
): Uint8Array<ArrayBuffer> {
  if (radius <= 0) return mask;
  const horiz = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);

  // Horizontal dilation via running counter
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    let count = 0;
    for (let k = 0; k <= Math.min(radius, w - 1); k += 1) {
      if (mask[row + k] > 127) count += 1;
    }
    horiz[row] = count > 0 ? 255 : 0;
    for (let x = 1; x < w; x += 1) {
      const addX = x + radius;
      const remX = x - radius - 1;
      if (addX < w && mask[row + addX] > 127) count += 1;
      if (remX >= 0 && mask[row + remX] > 127) count -= 1;
      horiz[row + x] = count > 0 ? 255 : 0;
    }
  }

  // Vertical dilation via running counter
  for (let x = 0; x < w; x += 1) {
    let count = 0;
    for (let k = 0; k <= Math.min(radius, h - 1); k += 1) {
      if (horiz[k * w + x] > 127) count += 1;
    }
    out[x] = count > 0 ? 255 : 0;
    for (let y = 1; y < h; y += 1) {
      const addY = y + radius;
      const remY = y - radius - 1;
      if (addY < h && horiz[addY * w + x] > 127) count += 1;
      if (remY >= 0 && horiz[remY * w + x] > 127) count -= 1;
      out[y * w + x] = count > 0 ? 255 : 0;
    }
  }

  return out;
}

/**
 * Smart Text-Stroke Mask Detector (`text-smart` mode):
 * Detects ONLY actual letter strokes + outlines inside the user's drawn box, leaving
 * surrounding hair strands, jacket folds, panel frames, and clean gutters 100% untouched.
 * Falls back cleanly to `null` (full expanded box) if text coverage is too low (<4%) or too dense (>78%).
 */
/**
 * Fast O(N) exterior flood-fill that fills any unmasked "island" trapped inside closed letter outlines
 * (e.g. the thick solid purple/colored interior of outlined SFX letters like "HUG" or "BOOM").
 */
function fillEnclosedMaskHoles(
  mask: Uint8Array<ArrayBuffer>,
  w: number,
  h: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): Uint8Array<ArrayBuffer> {
  const x0 = Math.max(0, minX - 2);
  const y0 = Math.max(0, minY - 2);
  const x1 = Math.min(w - 1, maxX + 2);
  const y1 = Math.min(h - 1, maxY + 2);
  const rw = x1 - x0 + 1;
  const rh = y1 - y0 + 1;
  const visited = new Uint8Array(rw * rh);
  const queue = new Int32Array(rw * rh);
  let head = 0;
  let tail = 0;

  const tryPush = (lx: number, ly: number) => {
    if (lx < 0 || ly < 0 || lx >= rw || ly >= rh) return;
    const li = ly * rw + lx;
    if (visited[li]) return;
    if (mask[(y0 + ly) * w + (x0 + lx)] > 127) return;
    visited[li] = 1;
    queue[tail++] = li;
  };

  // Seed flood-fill from all 4 outer borders of the region
  for (let lx = 0; lx < rw; lx += 1) {
    tryPush(lx, 0);
    tryPush(lx, rh - 1);
  }
  for (let ly = 0; ly < rh; ly += 1) {
    tryPush(0, ly);
    tryPush(rw - 1, ly);
  }

  while (head < tail) {
    const li = queue[head++];
    const lx = li % rw;
    const ly = (li - lx) / rw;
    tryPush(lx - 1, ly);
    tryPush(lx + 1, ly);
    tryPush(lx, ly - 1);
    tryPush(lx, ly + 1);
  }

  const out = new Uint8Array(mask.length);
  out.set(mask);

  // Any pixel inside the box NOT reached from the exterior is trapped inside a letter -> fill it!
  for (let ly = 0; ly < rh; ly += 1) {
    const gy = y0 + ly;
    if (gy < minY || gy >= maxY) continue;
    for (let lx = 0; lx < rw; lx += 1) {
      const gx = x0 + lx;
      if (gx < minX || gx >= maxX) continue;
      const li = ly * rw + lx;
      if (!visited[li]) {
        out[gy * w + gx] = 255;
      }
    }
  }

  return out;
}

/**
 * Smart Text-Stroke Mask Detector (`text-smart` mode):
 * Detects ONLY actual letter strokes, outlines, AND thick colored SFX interiors inside the box:
 *  1. Compares against a wide (radius 26px) local smooth background so thick strokes stand out.
 *  2. Detects chromatic SFX outliers (e.g. purple/red/neon SFX over muted/grey art) vs the outer ring.
 *  3. Runs exterior flood-fill hole closing so thick outlined letters ("HUG", "DRIP") never leave
 *     unmasked colored cores behind.
 * Falls back cleanly to `null` (full expanded box) if text coverage is too low (<4%) or too dense (>85%).
 */
function buildSmartTextStrokeMask(
  cropImgData: ImageData,
  bx: number,
  by: number,
  bw: number,
  bh: number,
  dilatePx: number,
): Uint8Array<ArrayBuffer> | null {
  const size = cropImgData.width;
  const hw = size * size;
  const rgba = cropImgData.data;

  const safeMargin = 14;
  const minX = clamp(Math.floor(bx), safeMargin, size - safeMargin - 4);
  const minY = clamp(Math.floor(by), safeMargin, size - safeMargin - 4);
  const maxX = clamp(Math.ceil(bx + bw), minX + 4, size - safeMargin);
  const maxY = clamp(Math.ceil(by + bh), minY + 4, size - safeMargin);
  const boxArea = (maxX - minX) * (maxY - minY);
  if (boxArea < 64) return null;

  const rChan = new Float32Array(hw);
  const gChan = new Float32Array(hw);
  const bChan = new Float32Array(hw);
  const lumChan = new Float32Array(hw);

  for (let i = 0; i < hw; i += 1) {
    const p = i * 4;
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    rChan[i] = r;
    gChan[i] = g;
    bChan[i] = b;
    lumChan[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }

  // Wide background blur (radius = 26px) prevents thick 20px SFX letters from blending into "background"
  const bgR = boxBlurChannel(rChan, size, size, 26);
  const bgG = boxBlurChannel(gChan, size, size, 26);
  const bgB = boxBlurChannel(bChan, size, size, 26);
  const bgLum = boxBlurChannel(lumChan, size, size, 26);

  // Sample outer context ring (6px outside the box) to establish background chromatic baseline
  let ringChromaSum = 0;
  let ringCount = 0;
  let ringRG = 0;
  let ringBG = 0;
  const sampleRingPx = (px: number, py: number) => {
    const ix = clamp(px, 0, size - 1);
    const iy = clamp(py, 0, size - 1);
    const idx = iy * size + ix;
    const r = rChan[idx];
    const g = gChan[idx];
    const b = bChan[idx];
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    ringChromaSum += chroma;
    ringRG += r - g;
    ringBG += b - g;
    ringCount += 1;
  };
  for (let x = minX; x < maxX; x += 4) {
    sampleRingPx(x, minY - 6);
    sampleRingPx(x, maxY + 6);
  }
  for (let y = minY; y < maxY; y += 4) {
    sampleRingPx(minX - 6, y);
    sampleRingPx(maxX + 6, y);
  }
  const meanRingChroma = ringCount > 0 ? ringChromaSum / ringCount : 20;
  const meanRingRG = ringCount > 0 ? ringRG / ringCount : 0;
  const meanRingBG = ringCount > 0 ? ringBG / ringCount : 0;

  const seedMask = new Uint8Array(hw);
  let seedCount = 0;

  // Detect high-contrast strokes, outlines, AND vibrant colored SFX interiors inside the box
  for (let y = minY; y < maxY; y += 1) {
    const row = y * size;
    for (let x = minX; x < maxX; x += 1) {
      const idx = row + x;
      const r = rChan[idx];
      const g = gChan[idx];
      const b = bChan[idx];
      const lumDiff = Math.abs(lumChan[idx] - bgLum[idx]);
      const rgbDiff =
        Math.abs(r - bgR[idx]) +
        Math.abs(g - bgG[idx]) +
        Math.abs(b - bgB[idx]);

      const gx = Math.abs(lumChan[idx + 1] - lumChan[idx - 1]);
      const gy = Math.abs(lumChan[idx + size] - lumChan[idx - size]);
      const grad = gx + gy;

      // Chromatic outlier test (catches purple/red/cyan SFX fills on neutral/grey/dark webtoon art)
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      const hueShift =
        Math.abs(r - g - meanRingRG) + Math.abs(b - g - meanRingBG);
      const isChromaticSfx =
        chroma > Math.max(38, meanRingChroma + 22) && hueShift > 58;

      if (
        lumDiff > 28 ||
        rgbDiff > 58 ||
        (grad > 40 && rgbDiff > 24) ||
        isChromaticSfx
      ) {
        seedMask[idx] = 255;
        seedCount += 1;
      }
    }
  }

  const rawRatio = seedCount / boxArea;
  if (rawRatio < 0.02 || rawRatio > 0.78) {
    return null;
  }

  // 1. Small 3px bridge dilation closes tiny breaks in letter outlines
  const bridged = dilateBinaryMask(seedMask, size, size, 3);
  // 2. Flood-fill from outside fills 100% of enclosed interiors inside thick outlined letters ("HUG")
  const solidLetters = fillEnclosedMaskHoles(bridged, size, size, minX, minY, maxX, maxY);
  // 3. Final outward dilation swallows outlines, drop-shadows, and colored glow halos
  const remainingDilate = clamp(Math.round(dilatePx) - 2, 4, 16);
  const dilated = dilateBinaryMask(solidLetters, size, size, remainingDilate);

  const boundPad = clamp(Math.round(dilatePx * 0.95), 5, 16);
  const limMinX = clamp(minX - boundPad, safeMargin, size - safeMargin);
  const limMinY = clamp(minY - boundPad, safeMargin, size - safeMargin);
  const limMaxX = clamp(maxX + boundPad, safeMargin, size - safeMargin);
  const limMaxY = clamp(maxY + boundPad, safeMargin, size - safeMargin);

  let finalHoleCount = 0;
  for (let y = 0; y < size; y += 1) {
    const row = y * size;
    const yOk = y >= limMinY && y < limMaxY;
    for (let x = 0; x < size; x += 1) {
      const idx = row + x;
      if (!yOk || x < limMinX || x >= limMaxX) {
        dilated[idx] = 0;
      } else if (dilated[idx] > 127) {
        finalHoleCount += 1;
      }
    }
  }

  const finalRatio = finalHoleCount / boxArea;
  if (finalRatio < 0.04 || finalRatio > 0.94) {
    return null;
  }

  return dilated;
}

/**
 * Draws a clean full-box binary mask in 512×512 crop coordinates.
 * White (#FFFFFF) = area to erase/inpaint; Black (#000000) = known artwork to preserve.
 */
function drawFullBubbleMaskOnCrop(
  ctx: CanvasRenderingContext2D,
  bubble: MangaBubble,
  classification: BalloonClassification,
  cropX: number,
  cropY: number,
  cropW: number,
  cropH: number,
  size: number,
  maskPadPx: number,
): void {
  const scaleX = size / cropW;
  const scaleY = size / cropH;

  const bx = (bubble.bbox.x - cropX) * scaleX;
  const by = (bubble.bbox.y - cropY) * scaleY;
  const bw = bubble.bbox.width * scaleX;
  const bh = bubble.bbox.height * scaleY;
  const cx = bx + bw / 2;
  const cy = by + bh / 2;

  ctx.save();
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, size, size);

  if (bubble.bbox.rotation) {
    ctx.translate(cx, cy);
    ctx.rotate((bubble.bbox.rotation * Math.PI) / 180);
    ctx.translate(-cx, -cy);
  }

  ctx.fillStyle = '#ffffff';

  const isClosedWhiteBalloon = classification.kind === 'white-balloon';

  if (!isClosedWhiteBalloon) {
    const padX = Math.max(3, maskPadPx * scaleX);
    const padY = Math.max(3, maskPadPx * scaleY);
    const safeMargin = 14;

    const rx = clamp(bx - padX, safeMargin, size - safeMargin - 8);
    const ry = clamp(by - padY, safeMargin, size - safeMargin - 8);
    const rRight = clamp(bx + bw + padX, rx + 8, size - safeMargin);
    const rBottom = clamp(by + bh + padY, ry + 8, size - safeMargin);
    const rw = rRight - rx;
    const rh = rBottom - ry;
    const radius = Math.min(22, Math.min(rw, rh) * 0.24);

    ctx.beginPath();
    ctx.roundRect(rx, ry, rw, rh, radius);
    ctx.fill();
  } else if (bubble.shape === 'rectangle' || bubble.shape === 'caption') {
    const insetX = bw * 0.04;
    const insetY = bh * 0.04;
    ctx.fillRect(
      bx + insetX,
      by + insetY,
      Math.max(6, bw - insetX * 2),
      Math.max(6, bh - insetY * 2),
    );
  } else {
    const scale = bubble.shape === 'spiky' ? 0.8 : bubble.shape === 'cloud' ? 0.88 : 0.93;
    ctx.beginPath();
    ctx.ellipse(
      cx,
      cy,
      Math.max(6, (bw / 2) * scale),
      Math.max(6, (bh / 2) * scale),
      0,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }

  ctx.restore();
}

/**
 * Estimates local clean background RGB around a text line rect (within safe interior bounds)
 * using the median of ring samples outside all base line rects so adaptive outline expansion
 * measures real glyph/outline thickness without confusing background color with text strokes.
 */
function sampleLocalLineBackground(
  cropImgData: ImageDataLike,
  rect: { x1: number; y1: number; x2: number; y2: number },
  allRects: Array<{ x1: number; y1: number; x2: number; y2: number }>,
  bounds: { minX: number; minY: number; maxX: number; maxY: number },
): [number, number, number] | null {
  const { width: w, height: h, data } = cropImgData;
  const rVals: number[] = [];
  const gVals: number[] = [];
  const bVals: number[] = [];

  const insideAny = (x: number, y: number) =>
    allRects.some((r) => x >= r.x1 && x < r.x2 && y >= r.y1 && y < r.y2);

  const pushSample = (x: number, y: number) => {
    const ix = clamp(Math.round(x), 0, w - 1);
    const iy = clamp(Math.round(y), 0, h - 1);
    if (ix < bounds.minX || ix >= bounds.maxX || iy < bounds.minY || iy >= bounds.maxY) return;
    if (insideAny(ix, iy)) return;
    const p = (iy * w + ix) * 4;
    rVals.push(data[p]);
    gVals.push(data[p + 1]);
    bVals.push(data[p + 2]);
  };

  // Sample 2 rings just outside this line rect (6px and 14px out)
  for (const offset of [6, 14]) {
    const xStep = Math.max(2, Math.floor((rect.x2 - rect.x1) / 14));
    const yStep = Math.max(2, Math.floor((rect.y2 - rect.y1) / 8));
    for (let x = rect.x1 - offset; x <= rect.x2 + offset; x += xStep) {
      pushSample(x, rect.y1 - offset);
      pushSample(x, rect.y2 + offset);
    }
    for (let y = rect.y1; y <= rect.y2; y += yStep) {
      pushSample(rect.x1 - offset, y);
      pushSample(rect.x2 + offset, y);
    }
  }

  // Fallback: sample across the safe interior of the bubble outside all line rects
  if (rVals.length < 12) {
    const stepX = Math.max(3, Math.floor((bounds.maxX - bounds.minX) / 16));
    const stepY = Math.max(3, Math.floor((bounds.maxY - bounds.minY) / 16));
    for (let y = bounds.minY; y < bounds.maxY; y += stepY) {
      for (let x = bounds.minX; x < bounds.maxX; x += stepX) {
        pushSample(x, y);
      }
    }
  }

  if (rVals.length < 6) return null;
  const median = (arr: number[]) => {
    arr.sort((a, b) => a - b);
    return arr[Math.floor(arr.length / 2)];
  };
  return [median(rVals), median(gVals), median(bVals)];
}

/**
 * Expands a single text-line rectangle outward side-by-side based on the REAL measured
 * glyph and outline pixels in `cropImgData`, stopping as soon as each edge lands on clean
 * background (plus a small clean cushion) and NEVER crossing `bounds` or a solid frame/wall.
 */
function expandLineRectToClearOutlines(
  cropImgData: ImageDataLike,
  rect: { x1: number; y1: number; x2: number; y2: number },
  allRects: Array<{ x1: number; y1: number; x2: number; y2: number }>,
  bgRgb: [number, number, number],
  bounds: { minX: number; minY: number; maxX: number; maxY: number },
  maxExtraPx: number,
  cushionPx: number,
): { x1: number; y1: number; x2: number; y2: number } {
  const { width: w, data } = cropImgData;
  const [bgR, bgG, bgB] = bgRgb;
  const bgLum = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;

  const isStrokePixel = (x: number, y: number): boolean => {
    const p = (y * w + x) * 4;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const rgbDiff = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
    const lumDiff = Math.abs(0.299 * r + 0.587 * g + 0.114 * b - bgLum);
    return rgbDiff > 48 || lumDiff > 22;
  };

  let { x1, y1, x2, y2 } = rect;

  const overlapsSiblingAt = (side: 'left' | 'right' | 'top' | 'bottom', coord: number): boolean =>
    allRects.some((other) => {
      if (other === rect) return false;
      if (side === 'top' || side === 'bottom') {
        const horizOverlap = Math.min(x2, other.x2) - Math.max(x1, other.x1) > 4;
        return horizOverlap && coord >= other.y1 && coord < other.y2;
      }
      const vertOverlap = Math.min(y2, other.y2) - Math.max(y1, other.y1) > 4;
      return vertOverlap && coord >= other.x1 && coord < other.x2;
    });

  const scanLineStats = (side: 'left' | 'right' | 'top' | 'bottom', coord: number) => {
    let strokes = 0;
    let total = 0;
    if (side === 'left' || side === 'right') {
      for (let y = y1; y < y2; y += 1) {
        total += 1;
        if (isStrokePixel(coord, y)) strokes += 1;
      }
    } else {
      for (let x = x1; x < x2; x += 1) {
        total += 1;
        if (isStrokePixel(x, coord)) strokes += 1;
      }
    }
    return { strokes, total, ratio: total > 0 ? strokes / total : 0 };
  };

  // Expand each side pixel-by-pixel across real glyph/outline strokes (even when thick letter
  // outlines cover >70% of the edge, like bold outlined text on `#12`).
  // If a side meets a sibling text line rect, bridge cleanly into it (never roll back!).
  // Safety against solid dark walls/frames: if a side hits `maxExtraPx` (or `bounds`) without
  // clearing AND without touching a sibling line, and the next line is STILL a dense solid wall
  // (`ratio > 0.65`), roll back so we never chew into outer background art/frames.
  const expandSide = (side: 'left' | 'right' | 'top' | 'bottom') => {
    const startX1 = x1;
    const startY1 = y1;
    const startX2 = x2;
    const startY2 = y2;

    let expanded = 0;
    let clearedToCleanBg = false;
    let bridgedToSibling = false;

    while (expanded < maxExtraPx) {
      const nextCoord =
        side === 'left'
          ? x1 - 1
          : side === 'right'
            ? x2
            : side === 'top'
              ? y1 - 1
              : y2;
      if (side === 'left' && nextCoord < bounds.minX) break;
      if (side === 'right' && nextCoord >= bounds.maxX) break;
      if (side === 'top' && nextCoord < bounds.minY) break;
      if (side === 'bottom' && nextCoord >= bounds.maxY) break;

      if (overlapsSiblingAt(side, nextCoord)) {
        // Reached adjacent line of the same text block -> step 1px inside it to seal any sliver
        if (side === 'left') x1 -= 1;
        else if (side === 'right') x2 += 1;
        else if (side === 'top') y1 -= 1;
        else y2 += 1;
        bridgedToSibling = true;
        break;
      }

      const { strokes } = scanLineStats(side, nextCoord);
      if (strokes < 2) {
        clearedToCleanBg = true;
        break;
      }

      if (side === 'left') x1 -= 1;
      else if (side === 'right') x2 += 1;
      else if (side === 'top') y1 -= 1;
      else y2 += 1;
      expanded += 1;
    }

    if (bridgedToSibling) return;

    // If we exhausted `maxExtraPx` without reaching clean background, verify we didn't walk
    // into a continuous dark background wall; if so, roll back that side.
    if (!clearedToCleanBg && expanded > 0) {
      const probeCoord =
        side === 'left'
          ? Math.max(bounds.minX, x1 - 1)
          : side === 'right'
            ? Math.min(bounds.maxX - 1, x2)
            : side === 'top'
              ? Math.max(bounds.minY, y1 - 1)
              : Math.min(bounds.maxY - 1, y2);
      const { ratio } = scanLineStats(side, probeCoord);
      if (ratio > 0.65) {
        x1 = startX1;
        y1 = startY1;
        x2 = startX2;
        y2 = startY2;
        return;
      }
    }

    // Add a small clean-background cushion (ONLY on clean background pixels, never stepping into
    // a dark outer cutout or decorative border!)
    for (let c = 0; c < cushionPx; c += 1) {
      const nextCoord =
        side === 'left'
          ? x1 - 1
          : side === 'right'
            ? x2
            : side === 'top'
              ? y1 - 1
              : y2;
      if (side === 'left' && nextCoord < bounds.minX) break;
      if (side === 'right' && nextCoord >= bounds.maxX) break;
      if (side === 'top' && nextCoord < bounds.minY) break;
      if (side === 'bottom' && nextCoord >= bounds.maxY) break;

      const { ratio } = scanLineStats(side, nextCoord);
      if (ratio > 0.25) break;

      if (side === 'left') x1 -= 1;
      else if (side === 'right') x2 += 1;
      else if (side === 'top') y1 -= 1;
      else y2 += 1;
    }
  };

  // Expand top/bottom first so full glyph height (including punctuation like ".") is visible to left/right scans
  expandSide('top');
  expandSide('bottom');
  expandSide('left');
  expandSide('right');

  return { x1, y1, x2, y2 };
}

/** Paints a softly rounded rectangle into a binary mask (`0`/`255`) so LaMa avoids sharp 90° corner seams. */
function paintRoundedRectMask(
  mask: Uint8Array,
  size: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  radius: number,
): void {
  const rw = x2 - x1;
  const rh = y2 - y1;
  const r = clamp(Math.round(radius), 0, Math.floor(Math.min(rw, rh) / 2));
  const rSq = r * r;

  for (let y = y1; y < y2; y += 1) {
    const row = y * size;
    const dyTop = y1 + r - 1 - y;
    const dyBot = y - (y2 - r);
    const dy = dyTop > 0 ? dyTop : dyBot > 0 ? dyBot : 0;

    for (let x = x1; x < x2; x += 1) {
      if (dy > 0) {
        const dxLeft = x1 + r - 1 - x;
        const dxRight = x - (x2 - r);
        const dx = dxLeft > 0 ? dxLeft : dxRight > 0 ? dxRight : 0;
        if (dx > 0 && dx * dx + dy * dy > rSq) continue;
      }
      mask[row + x] = 255;
    }
  }
}

/**
 * Builds a frame-safe binary mask (0 or 255 in 512×512 crop coordinates) strictly limited
 * to PP-OCR detected text lines, expanding each side adaptively according to the REAL
 * measured glyph/outline thickness in `cropImgData` (never fixed blind padding).
 * Leaves decorative caption frames (e.g. VERITAS), speech balloon outlines, and background art
 * completely outside the mask (`0`). Returns `null` if no safe mask can be constructed.
 */
export function buildOcrLineBoxesMask(
  lineBoxes: BoundingBox[] | undefined,
  bubble: Pick<MangaBubble, 'bbox' | 'role'>,
  cropX: number,
  cropY: number,
  cropW: number,
  cropH: number,
  size: number,
  maskPadPx: number,
  cropImgData?: ImageDataLike,
): Uint8Array<ArrayBuffer> | null {
  if (!Array.isArray(lineBoxes) || lineBoxes.length === 0) return null;

  const bbox = bubble.bbox;
  const isUnenclosed = bubble.role === 'floating' || bubble.role === 'sfx';
  const scaleX = size / cropW;
  const scaleY = size / cropH;
  const safeMargin = 14;

  // DBNet (`ch_PP-OCRv4_det`) outputs shrunken text-core boxes (~60% of actual glyph height).
  // Base unclip covers typical glyph body proportionally; when `cropImgData` is provided,
  // each line expands further ONLY if actual glyph/outline strokes still touch its edges,
  // always clamped strictly inside `frameInsetPx` so frames & balloon borders stay untouched.
  const basePadPx = clamp(Math.round(maskPadPx * 0.5), 3, 7);
  const frameInsetPx = isUnenclosed
    ? -clamp(Math.round(maskPadPx * 1.1), 8, 16)
    : clamp(Math.round(Math.min(bbox.width, bbox.height) * 0.055), 6, 14);

  const allowedMinX = bbox.x + frameInsetPx;
  const allowedMinY = bbox.y + frameInsetPx;
  const allowedMaxX = bbox.x + bbox.width - frameInsetPx;
  const allowedMaxY = bbox.y + bbox.height - frameInsetPx;
  if (allowedMaxX <= allowedMinX + 4 || allowedMaxY <= allowedMinY + 4) return null;

  const cropBounds = {
    minX: clamp(Math.floor((allowedMinX - cropX) * scaleX), safeMargin, size - safeMargin),
    minY: clamp(Math.floor((allowedMinY - cropY) * scaleY), safeMargin, size - safeMargin),
    maxX: clamp(Math.ceil((allowedMaxX - cropX) * scaleX), safeMargin, size - safeMargin),
    maxY: clamp(Math.ceil((allowedMaxY - cropY) * scaleY), safeMargin, size - safeMargin),
  };
  if (cropBounds.maxX <= cropBounds.minX + 4 || cropBounds.maxY <= cropBounds.minY + 4) {
    return null;
  }

  const baseRects: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];

  for (const lb of lineBoxes) {
    if (lb.width < 3 || lb.height < 3) continue;

    // Require line center to fall inside the bubble's bbox (ignore stray detections outside the box)
    const lcx = lb.x + lb.width / 2;
    const lcy = lb.y + lb.height / 2;
    if (
      lcx < bbox.x ||
      lcx > bbox.x + bbox.width ||
      lcy < bbox.y ||
      lcy > bbox.y + bbox.height
    ) {
      continue;
    }

    // For framed regions, skip thin border-hugging sliver artifacts (e.g. a detected frame bar)
    if (!isUnenclosed) {
      const nearTopOrBot =
        lcy < bbox.y + bbox.height * 0.09 || lcy > bbox.y + bbox.height * 0.91;
      const nearLeftOrRight =
        lcx < bbox.x + bbox.width * 0.09 || lcx > bbox.x + bbox.width * 0.91;
      if (nearTopOrBot && lb.width > bbox.width * 0.72 && lb.height < bbox.height * 0.12) {
        continue;
      }
      if (nearLeftOrRight && lb.height > bbox.height * 0.72 && lb.width < bbox.width * 0.12) {
        continue;
      }
    }

    const minorDim = Math.min(lb.width, lb.height);
    const padX = clamp(Math.round(minorDim * 0.75), basePadPx + 4, 18);
    const padY = clamp(Math.round(minorDim * 0.65), basePadPx + 3, 15);

    const px1 = clamp(lb.x - padX, allowedMinX, allowedMaxX);
    const py1 = clamp(lb.y - padY, allowedMinY, allowedMaxY);
    const px2 = clamp(lb.x + lb.width + padX, allowedMinX, allowedMaxX);
    const py2 = clamp(lb.y + lb.height + padY, allowedMinY, allowedMaxY);
    if (px2 - px1 < 4 || py2 - py1 < 4) continue;

    const x1 = clamp(Math.floor((px1 - cropX) * scaleX), cropBounds.minX, cropBounds.maxX);
    const y1 = clamp(Math.floor((py1 - cropY) * scaleY), cropBounds.minY, cropBounds.maxY);
    const x2 = clamp(Math.ceil((px2 - cropX) * scaleX), cropBounds.minX, cropBounds.maxX);
    const y2 = clamp(Math.ceil((py2 - cropY) * scaleY), cropBounds.minY, cropBounds.maxY);
    if (x2 - x1 < 4 || y2 - y1 < 4) continue;

    baseRects.push({ x1, y1, x2, y2 });
  }

  if (baseRects.length === 0) return null;

  const mask = new Uint8Array(size * size);
  const cushionCropPx = clamp(Math.round(Math.max(scaleX, scaleY) * 3.5), 3, 6);

  for (const baseRect of baseRects) {
    let finalRect = baseRect;
    if (cropImgData) {
      const bgRgb = sampleLocalLineBackground(cropImgData, baseRect, baseRects, cropBounds);
      if (bgRgb) {
        const lineH = baseRect.y2 - baseRect.y1;
        const maxExtraPx = clamp(Math.round(lineH * 0.55), 8, 22);
        finalRect = expandLineRectToClearOutlines(
          cropImgData,
          baseRect,
          baseRects,
          bgRgb,
          cropBounds,
          maxExtraPx,
          cushionCropPx,
        );
      }
    }

    const cornerR = clamp(
      Math.round(Math.min(finalRect.x2 - finalRect.x1, finalRect.y2 - finalRect.y1) * 0.22),
      3,
      9,
    );
    paintRoundedRectMask(
      mask,
      size,
      finalRect.x1,
      finalRect.y1,
      finalRect.x2,
      finalRect.y2,
      cornerR,
    );
  }

  // Seal narrow vertical inter-line slivers (<= 10px strictly between two masked lines in the same column)
  // so adjacent lines' outlines never get trapped in a 1-2px unmasked strip; never expands outward!
  const maxBridgeGap = 10;
  for (let x = cropBounds.minX; x < cropBounds.maxX; x += 1) {
    let lastMaskY = -1;
    for (let y = cropBounds.minY; y < cropBounds.maxY; y += 1) {
      if (mask[y * size + x] > 127) {
        if (lastMaskY >= 0 && y - lastMaskY > 1 && y - lastMaskY <= maxBridgeGap) {
          for (let fy = lastMaskY + 1; fy < y; fy += 1) {
            mask[fy * size + x] = 255;
          }
        }
        lastMaskY = y;
      }
    }
  }

  // Measure coverage inside bubble bbox (in 512×512 space) to verify the mask did not swallow the whole frame
  const bx1 = clamp(Math.floor((bbox.x - cropX) * scaleX), 0, size - 1);
  const by1 = clamp(Math.floor((bbox.y - cropY) * scaleY), 0, size - 1);
  const bx2 = clamp(Math.ceil((bbox.x + bbox.width - cropX) * scaleX), bx1 + 1, size);
  const by2 = clamp(Math.ceil((bbox.y + bbox.height - cropY) * scaleY), by1 + 1, size);
  const boxArea = Math.max(1, (bx2 - bx1) * (by2 - by1));

  let holeInsideBox = 0;
  for (let y = by1; y < by2; y += 1) {
    const row = y * size;
    for (let x = bx1; x < bx2; x += 1) {
      if (mask[row + x] > 127) holeInsideBox += 1;
    }
  }

  const coverage = holeInsideBox / boxArea;
  // For framed/enclosed boxes (dialogue/narration/etc.), reject masks that swallow >78% of the box
  // so a decorative border or balloon outline is never erased. Tight floating boxes have no border.
  if (coverage < 0.004 || (!isUnenclosed && coverage > 0.78)) {
    return null;
  }

  return mask;
}

type PrepareCropOutcome =
  | { status: 'ready'; crop: PreparedCrop }
  | { status: 'skipped-unsafe' }
  | { status: 'too-small' };

function prepareCropForAi(
  sourceCanvas: HTMLCanvasElement,
  bubble: MangaBubble,
  classification: BalloonClassification,
  maskPadPx: number,
  maskMode: CleanerMaskMode,
  resolvedLineBoxes?: BoundingBox[],
): PrepareCropOutcome {
  const imgW = sourceCanvas.width;
  const imgH = sourceCanvas.height;
  if (bubble.bbox.width < 8 || bubble.bbox.height < 8) return { status: 'too-small' };

  const effectivePad = classification.kind === 'white-balloon' ? 0 : maskPadPx;
  const { cropX, cropY, cropW, cropH } = computeContextCrop(
    bubble.bbox,
    imgW,
    imgH,
    effectivePad,
  );
  const size = INPAINT_PATCH_SIZE;

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = size;
  cropCanvas.height = size;
  const cropCtx = cropCanvas.getContext('2d', { willReadFrequently: true });
  if (!cropCtx) return { status: 'too-small' };

  cropCtx.imageSmoothingEnabled = true;
  cropCtx.imageSmoothingQuality = 'high';
  cropCtx.drawImage(sourceCanvas, cropX, cropY, cropW, cropH, 0, 0, size, size);
  const cropImgData = cropCtx.getImageData(0, 0, size, size);

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = size;
  maskCanvas.height = size;
  const maskCtx = maskCanvas.getContext('2d', { willReadFrequently: true });
  if (!maskCtx) return { status: 'too-small' };

  let maskAlpha: Uint8Array<ArrayBuffer> | null = null;

  // Smart safe-mask pipeline (`text-smart`, default):
  //  - For framed / enclosed / non-SFX regions: prioritize tight PP-OCR text-line boxes (+ small margin)
  //    so decorative frames and speech balloon outlines stay 100% untouched; fall back to smart stroke mask.
  //  - For stylized SFX: prioritize smart stroke/chromatic mask (catches tilted/colored SFX), then PP-OCR lines.
  //  - If NO safe mask can be built, NEVER fill the entire box: skip the bubble and notify the user!
  if (
    maskMode === 'text-smart' &&
    classification.kind !== 'white-balloon' &&
    !bubble.bbox.rotation
  ) {
    const lineBoxes = resolvedLineBoxes ?? bubble.ocrLineBoxes;
    const scaleX = size / cropW;
    const scaleY = size / cropH;
    const bx = (bubble.bbox.x - cropX) * scaleX;
    const by = (bubble.bbox.y - cropY) * scaleY;
    const bw = bubble.bbox.width * scaleX;
    const bh = bubble.bbox.height * scaleY;
    const dilatePx = Math.max(8, Math.round(maskPadPx * Math.max(scaleX, scaleY) * 0.85) + 2);

    const tryLineMask = () =>
      buildOcrLineBoxesMask(
        lineBoxes,
        bubble,
        cropX,
        cropY,
        cropW,
        cropH,
        size,
        maskPadPx,
        cropImgData,
      );
    const tryStrokeMask = () => buildSmartTextStrokeMask(cropImgData, bx, by, bw, bh, dilatePx);

    if (bubble.role === 'sfx') {
      maskAlpha = tryStrokeMask() ?? tryLineMask();
    } else {
      maskAlpha = tryLineMask() ?? tryStrokeMask();
    }

    if (!maskAlpha) {
      return { status: 'skipped-unsafe' };
    }

    const mImg = maskCtx.createImageData(size, size);
    for (let i = 0; i < size * size; i += 1) {
      const p = i * 4;
      const v = maskAlpha[i];
      mImg.data[p] = v;
      mImg.data[p + 1] = v;
      mImg.data[p + 2] = v;
      mImg.data[p + 3] = 255;
    }
    maskCtx.putImageData(mImg, 0, 0);
  }

  if (!maskAlpha) {
    drawFullBubbleMaskOnCrop(
      maskCtx,
      bubble,
      classification,
      cropX,
      cropY,
      cropW,
      cropH,
      size,
      maskPadPx,
    );
    const maskImgData = maskCtx.getImageData(0, 0, size, size);
    maskAlpha = new Uint8Array(size * size);
    for (let i = 0; i < size * size; i += 1) {
      maskAlpha[i] = maskImgData.data[i * 4] > 127 ? 255 : 0;
    }
  }

  return {
    status: 'ready',
    crop: {
      bubble,
      classification,
      cropX,
      cropY,
      cropW,
      cropH,
      maskCanvas,
      job: {
        id: bubble.id,
        size,
        imageRgbaBuffer: cropImgData.data.buffer,
        maskAlphaBuffer: maskAlpha.buffer,
      },
    },
  };
}

/**
 * Composites ONLY the masked region (with a soft 2px feathered seam) from the 512×512
 * ONNX result back onto `outputCtx`, preserving 100% original pixel sharpness outside the mask.
 */
function compositeInpaintedPatch(
  outputCtx: CanvasRenderingContext2D,
  prep: PreparedCrop,
  result: InpaintCropResult,
): void {
  const { size } = result;
  const patchCanvas = document.createElement('canvas');
  patchCanvas.width = size;
  patchCanvas.height = size;
  const patchCtx = patchCanvas.getContext('2d');
  if (!patchCtx) return;

  const patchData = new ImageData(new Uint8ClampedArray(result.rgbaBuffer), size, size);
  patchCtx.putImageData(patchData, 0, 0);

  const alphaMask = document.createElement('canvas');
  alphaMask.width = size;
  alphaMask.height = size;
  const alphaCtx = alphaMask.getContext('2d', { willReadFrequently: true });
  if (!alphaCtx) return;

  const rawMask = prep.maskCanvas.getContext('2d')!.getImageData(0, 0, size, size);
  const alphaImg = alphaCtx.createImageData(size, size);
  for (let i = 0; i < size * size; i += 1) {
    const p = i * 4;
    const isHole = rawMask.data[p] > 127;
    alphaImg.data[p] = 255;
    alphaImg.data[p + 1] = 255;
    alphaImg.data[p + 2] = 255;
    alphaImg.data[p + 3] = isHole ? 255 : 0;
  }
  alphaCtx.putImageData(alphaImg, 0, 0);

  const composited = document.createElement('canvas');
  composited.width = size;
  composited.height = size;
  const compCtx = composited.getContext('2d');
  if (!compCtx) return;

  compCtx.save();
  compCtx.filter = 'blur(2px)';
  compCtx.drawImage(alphaMask, 0, 0);
  compCtx.restore();

  compCtx.globalCompositeOperation = 'source-in';
  compCtx.drawImage(patchCanvas, 0, 0);

  outputCtx.save();
  outputCtx.imageSmoothingEnabled = true;
  outputCtx.imageSmoothingQuality = 'high';
  outputCtx.drawImage(
    composited,
    0,
    0,
    size,
    size,
    prep.cropX,
    prep.cropY,
    prep.cropW,
    prep.cropH,
  );
  outputCtx.restore();
}

function resolveWorkerModelId(engine: LocalCleanerEngine): OnnxInpaintModelId {
  if (engine === 'aot-manga') return 'aot-manga';
  if (engine === 'lama-manga-int8') return 'lama-manga-int8';
  return 'lama-manga-fp16';
}

export class LocalInpaintService {
  private worker: Worker | null = null;
  private isBusy = false;
  private idleTimer: number | null = null;
  private lastBackend: 'webgpu' | 'wasm' | 'native-cpu' | null = null;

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
      this.worker = new Worker(new URL('./local-inpaint-worker.ts', import.meta.url), {
        type: 'module',
      });
    }
    return this.worker;
  }

  isActive(): boolean {
    return this.worker !== null;
  }

  getLastBackend(): 'webgpu' | 'wasm' | 'native-cpu' | null {
    return this.lastBackend;
  }

  terminate(force = false): void {
    if (this.isBusy && !force) return;
    this.clearIdleTimer();

    if (typeof window !== 'undefined' && window.mangaTyperDesktop?.releaseNativeSession) {
      void window.mangaTyperDesktop.releaseNativeSession();
    }

    const current = this.worker;
    if (!current) return;
    this.worker = null;

    try {
      const disposeReq: InpaintWorkerRequest = { type: 'DISPOSE' };
      current.postMessage(disposeReq);
    } catch {
      // Ignore postMessage failure
    }

    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        try {
          current.terminate();
        } catch {
          // Already terminated
        }
      }, 150);
    } else {
      current.terminate();
    }
  }

  async checkCachedModels(): Promise<InpaintCacheInfo> {
    if (typeof window !== 'undefined' && window.mangaTyperDesktop?.checkNativeModels) {
      try {
        return await window.mangaTyperDesktop.checkNativeModels();
      } catch {
        // Fall through to Cache API check
      }
    }
    if (typeof caches === 'undefined') {
      return { lamaMangaFp16Cached: false, aotMangaCached: false, lamaMangaInt8Cached: false };
    }
    try {
      const cache = await caches.open(MODEL_CACHE_NAME);
      const [fp16Match, aotMatch, int8Match] = await Promise.all([
        cache.match(MODEL_SPECS['lama-manga-fp16'].url),
        cache.match(MODEL_SPECS['aot-manga'].url),
        cache.match(MODEL_SPECS['lama-manga-int8'].url),
      ]);
      return {
        lamaMangaFp16Cached: Boolean(fp16Match),
        aotMangaCached: Boolean(aotMatch),
        lamaMangaInt8Cached: Boolean(int8Match),
      };
    } catch {
      return { lamaMangaFp16Cached: false, aotMangaCached: false, lamaMangaInt8Cached: false };
    }
  }

  async clearCachedModels(): Promise<void> {
    this.terminate(true);
    if (typeof window !== 'undefined' && window.mangaTyperDesktop?.clearNativeModels) {
      try {
        await window.mangaTyperDesktop.clearNativeModels();
      } catch {
        // Ignore
      }
    }
    if (typeof caches !== 'undefined') {
      try {
        await caches.delete(MODEL_CACHE_NAME);
        await caches.delete('manga-typer-onnx-inpaint-v1');
      } catch {
        // Ignore
      }
    }
  }

  private async runNativeDesktopBatch(
    model: OnnxInpaintModelId,
    jobs: InpaintCropJob[],
    onProgress?: (progress: LocalInpaintProgress) => void,
  ): Promise<{ results: InpaintCropResult[]; backend: 'native-cpu' }> {
    const bridge = window.mangaTyperDesktop;
    if (!bridge?.runNativeInpaint) {
      throw new Error('Puente nativo de escritorio no disponible.');
    }

    this.isBusy = true;
    const unsubscribe = bridge.onNativeInpaintProgress?.((p) => {
      this.lastBackend = 'native-cpu';
      onProgress?.({
        message: p.message,
        percent: p.percent,
        backend: 'native-cpu',
      });
    });

    try {
      const payloadJobs = jobs.map((j) => ({
        id: j.id,
        size: j.size,
        imageRgba: new Uint8Array(j.imageRgbaBuffer),
        maskAlpha: new Uint8Array(j.maskAlphaBuffer),
      }));

      const res = await bridge.runNativeInpaint({
        model,
        jobs: payloadJobs,
      });

      this.lastBackend = 'native-cpu';
      const results: InpaintCropResult[] = res.results.map((r) => {
        const copy = new Uint8Array(r.rgba.byteLength);
        copy.set(r.rgba);
        return {
          id: r.id,
          size: r.size,
          rgbaBuffer: copy.buffer,
        };
      });

      return { results, backend: 'native-cpu' };
    } finally {
      unsubscribe?.();
      this.isBusy = false;
    }
  }

  private runWorkerBatch(
    model: OnnxInpaintModelId,
    jobs: InpaintCropJob[],
    onProgress?: (progress: LocalInpaintProgress) => void,
  ): Promise<{ results: InpaintCropResult[]; backend: 'webgpu' | 'wasm' }> {
    const worker = this.ensureWorker();
    const requestId = `inpaint-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    this.isBusy = true;

    const transferables: Transferable[] = [];
    for (const job of jobs) {
      transferables.push(job.imageRgbaBuffer, job.maskAlphaBuffer);
    }

    return new Promise((resolve, reject) => {
      const cleanup = () => {
        worker.removeEventListener('message', handleMessage);
        worker.removeEventListener('error', handleError);
        this.isBusy = false;
        this.scheduleIdleTerminate();
      };

      const handleMessage = (event: MessageEvent<InpaintWorkerResponse>) => {
        const msg = event.data;
        if (msg.type === 'DISPOSED') return;
        if (msg.requestId !== requestId) return;

        if (msg.type === 'PROGRESS') {
          if (msg.backend) this.lastBackend = msg.backend;
          onProgress?.({
            message: msg.message,
            percent: msg.percent,
            backend: msg.backend,
          });
        } else if (msg.type === 'RESULT') {
          this.lastBackend = msg.backend;
          cleanup();
          resolve({ results: msg.results, backend: msg.backend });
        } else if (msg.type === 'ERROR') {
          cleanup();
          reject(new Error(msg.error));
        }
      };

      const handleError = (err: ErrorEvent) => {
        cleanup();
        reject(new Error(err.message || 'El Web Worker de Inpainting ONNX falló inesperadamente.'));
      };

      worker.addEventListener('message', handleMessage);
      worker.addEventListener('error', handleError);

      const req: InpaintWorkerRequest = {
        type: 'RUN_INPAINT_BATCH',
        requestId,
        model,
        jobs,
      };
      worker.postMessage(req, transferables);
    });
  }

  async inpaintBalloons(
    imageSource: HTMLImageElement,
    balloons: MangaBubble[],
    options: {
      engine: LocalCleanerEngine;
      smartSkipWhite: boolean;
      maskPaddingPx?: number;
      maskMode?: CleanerMaskMode;
      sourceLang?: SourceLanguageOption;
      existingInpaintedImage?: HTMLImageElement | null;
      onProgress?: (progress: LocalInpaintProgress) => void;
    },
  ): Promise<{
    dataUrl: string;
    aiCount: number;
    fastCount: number;
    usedFallback: boolean;
    skippedUnsafeIds: string[];
  }> {
    const width = imageSource.naturalWidth || imageSource.width;
    const height = imageSource.naturalHeight || imageSource.height;
    const maskPadPx = options.maskPaddingPx ?? 10;
    const maskMode = options.maskMode ?? 'text-smart';

    const sourceCanvas = document.createElement('canvas');
    sourceCanvas.width = width;
    sourceCanvas.height = height;
    const sourceCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
    if (!sourceCtx) {
      throw new Error('No se pudo inicializar Canvas2D para limpieza.');
    }
    sourceCtx.drawImage(imageSource, 0, 0, width, height);

    const outputCanvas = document.createElement('canvas');
    outputCanvas.width = width;
    outputCanvas.height = height;
    const outputCtx = outputCanvas.getContext('2d');
    if (!outputCtx) {
      throw new Error('No se pudo inicializar el lienzo de salida de limpieza.');
    }
    if (options.existingInpaintedImage) {
      outputCtx.drawImage(options.existingInpaintedImage, 0, 0, width, height);
    } else {
      outputCtx.drawImage(sourceCanvas, 0, 0);
    }

    const visibleBubbles = balloons.filter((b) => b.visible !== false);
    if (visibleBubbles.length === 0) {
      return {
        dataUrl: outputCanvas.toDataURL('image/png'),
        aiCount: 0,
        fastCount: 0,
        usedFallback: false,
        skippedUnsafeIds: [],
      };
    }

    const imageData = sourceCtx.getImageData(0, 0, width, height);
    const aiCandidates: Array<{ bubble: MangaBubble; classification: BalloonClassification }> = [];
    const aiTargets: PreparedCrop[] = [];
    const skippedUnsafeIds: string[] = [];
    let fastCount = 0;

    for (const bubble of visibleBubbles) {
      const classification = classifyBalloonForCleaning(imageData, bubble);

      const shouldUseFastCanvas =
        options.engine === 'canvas-fast' ||
        classification.kind === 'explicit-fill' ||
        (options.smartSkipWhite && classification.kind === 'white-balloon');

      if (shouldUseFastCanvas) {
        cleanSingleBubbleOnCanvas(outputCtx, sourceCanvas, imageData, bubble, classification);
        fastCount += 1;
        continue;
      }

      aiCandidates.push({ bubble, classification });
    }

    // Fetch tight PP-OCR text-line boxes on demand for AI bubbles that don't have them cached yet
    const detectedLinesById =
      maskMode === 'text-smart'
        ? await detectTextLinesForBubblesNative(
            imageSource,
            aiCandidates
              .filter(
                ({ bubble, classification }) =>
                  classification.kind !== 'white-balloon' &&
                  !bubble.bbox.rotation &&
                  (!bubble.ocrLineBoxes || bubble.ocrLineBoxes.length === 0),
              )
              .map(({ bubble }) => bubble),
            options.sourceLang,
          )
        : new Map<string, BoundingBox[]>();

    for (const { bubble, classification } of aiCandidates) {
      const resolvedLines =
        bubble.ocrLineBoxes && bubble.ocrLineBoxes.length > 0
          ? bubble.ocrLineBoxes
          : detectedLinesById.get(bubble.id);

      const prep = prepareCropForAi(
        sourceCanvas,
        bubble,
        classification,
        maskPadPx,
        maskMode,
        resolvedLines,
      );
      if (prep.status === 'ready') {
        aiTargets.push(prep.crop);
      } else if (prep.status === 'skipped-unsafe') {
        // Never erase the entire box when no safe text mask could be built
        skippedUnsafeIds.push(bubble.id);
      } else {
        cleanSingleBubbleOnCanvas(outputCtx, sourceCanvas, imageData, bubble, classification);
        fastCount += 1;
      }
    }

    if (aiTargets.length === 0 || options.engine === 'canvas-fast') {
      options.onProgress?.({
        message:
          skippedUnsafeIds.length > 0
            ? `Limpieza terminada (${skippedUnsafeIds.length} globo(s) omitido(s) por falta de máscara segura).`
            : fastCount > 0
              ? `Limpieza rápida completada (${fastCount} globos blancos/canvas).`
              : 'Limpieza completada.',
        percent: 98,
      });
      return {
        dataUrl: outputCanvas.toDataURL('image/png'),
        aiCount: 0,
        fastCount,
        usedFallback: false,
        skippedUnsafeIds,
      };
    }

    const model = resolveWorkerModelId(options.engine);

    try {
      const useNativeDesktop =
        typeof window !== 'undefined' && Boolean(window.mangaTyperDesktop?.runNativeInpaint);

      const { results, backend } = useNativeDesktop
        ? await this.runNativeDesktopBatch(
            model,
            aiTargets.map((t) => t.job),
            options.onProgress,
          )
        : await this.runWorkerBatch(
            model,
            aiTargets.map((t) => t.job),
            options.onProgress,
          );

      const byId = new Map(results.map((r) => [r.id, r]));
      for (const prep of aiTargets) {
        const res = byId.get(prep.bubble.id);
        if (res) {
          compositeInpaintedPatch(outputCtx, prep, res);
        } else {
          cleanSingleBubbleOnCanvas(
            outputCtx,
            sourceCanvas,
            imageData,
            prep.bubble,
            prep.classification,
          );
        }
      }

      const backendTag =
        backend === 'native-cpu'
          ? 'Nativo C++'
          : backend === 'webgpu'
            ? 'WebGPU'
            : 'WASM';

      options.onProgress?.({
        message: `${MODEL_SPECS[model].label} (${backendTag}) limpió ${aiTargets.length} fondo(s).`,
        percent: 98,
        backend,
      });

      return {
        dataUrl: outputCanvas.toDataURL('image/png'),
        aiCount: aiTargets.length,
        fastCount,
        usedFallback: false,
        skippedUnsafeIds,
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Error ONNX';
      errorMonitor.report({
        level: 'warn',
        source: 'worker',
        message: `Cleaner IA local (${MODEL_SPECS[model].label}) usó fallback Canvas: ${errMsg}`,
        stack: err instanceof Error ? err.stack : undefined,
      });
      options.onProgress?.({
        message: `IA local no disponible (${errMsg}). Usando fallback Canvas inteligente...`,
        percent: 90,
      });

      for (const prep of aiTargets) {
        cleanSingleBubbleOnCanvas(
          outputCtx,
          sourceCanvas,
          imageData,
          prep.bubble,
          prep.classification,
        );
      }

      return {
        dataUrl: outputCanvas.toDataURL('image/png'),
        aiCount: 0,
        fastCount: fastCount + aiTargets.length,
        usedFallback: true,
        skippedUnsafeIds,
      };
    }
  }
}

export const localInpaintService = new LocalInpaintService();
