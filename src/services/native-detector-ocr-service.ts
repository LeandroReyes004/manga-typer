import type {
  BoundingBox,
  BubbleShape,
  MangaBubble,
  TextRole,
} from '../core/types/project-profile';
import type { SourceLanguageOption } from './gemini-text-translator';
import { assessOcrReadingQuality } from './ocr-quality';

export interface AutoDetectFilterConfig {
  detectBubbles: boolean;
  detectFloating: boolean;
  detectSfx: boolean;
  detectNarration: boolean;
  ignoreWatermarks: boolean;
  scoreThreshold: number;
}

export interface NativeDetectorCacheInfo {
  detectorCached: boolean;
  ocrDetCached: boolean;
  ocrDetKoCached?: boolean;
  ocrEnCached: boolean;
  ocrKoCached: boolean;
  ocrJaCached: boolean;
}

export interface NativeRapidOcrResult {
  id: string;
  text: string;
  confidence: number;
  isWatermark: boolean;
  /** Tight per-line text bounding boxes in full-page coordinates */
  lineBoxes?: BoundingBox[];
}

export interface AutoDetectRegionResult {
  bbox: BoundingBox;
  shape: BubbleShape;
  role: TextRole;
  sourceText: string;
  confidence: number;
  ocrConfidence: number;
  ocrStatus: 'ok' | 'uncertain';
  ocrUncertainReason?: string;
  /** Tight per-line text bounding boxes in full-page coordinates */
  ocrLineBoxes?: BoundingBox[];
  detectedClass: 'bubble' | 'text_bubble' | 'text_free';
}

const DETECT_FILTER_STORAGE = 'manga-typer.auto-detect-filters.v1';

export const DEFAULT_AUTO_DETECT_FILTERS: AutoDetectFilterConfig = {
  detectBubbles: true,
  detectFloating: true,
  detectSfx: true,
  detectNarration: true,
  ignoreWatermarks: true,
  scoreThreshold: 0.38,
};

export function loadAutoDetectFilters(): AutoDetectFilterConfig {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ...DEFAULT_AUTO_DETECT_FILTERS };
  }
  try {
    const raw = window.localStorage.getItem(DETECT_FILTER_STORAGE);
    if (!raw) return { ...DEFAULT_AUTO_DETECT_FILTERS };
    const parsed = JSON.parse(raw) as Partial<AutoDetectFilterConfig>;
    return {
      detectBubbles: parsed.detectBubbles ?? true,
      detectFloating: parsed.detectFloating ?? true,
      detectSfx: parsed.detectSfx ?? true,
      detectNarration: parsed.detectNarration ?? true,
      ignoreWatermarks: parsed.ignoreWatermarks ?? true,
      scoreThreshold:
        typeof parsed.scoreThreshold === 'number' &&
        parsed.scoreThreshold >= 0.15 &&
        parsed.scoreThreshold <= 0.85
          ? parsed.scoreThreshold
          : 0.38,
    };
  } catch {
    return { ...DEFAULT_AUTO_DETECT_FILTERS };
  }
}

export function saveAutoDetectFilters(filters: AutoDetectFilterConfig): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(DETECT_FILTER_STORAGE, JSON.stringify(filters));
  } catch {
    // Ignore storage quota errors
  }
}

export function isNativeDetectorOcrAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.mangaTyperDesktop?.runNativeComicDetect) &&
    Boolean(window.mangaTyperDesktop?.runNativeRapidOcr)
  );
}

/**
 * Slices tall vertical webtoon pages into overlapping vertical tiles (640×640 input each)
 * so small bubbles and SFX stay crisp for `comic-detector-s-int8.onnx`.
 */
function buildDetectorTiles(image: HTMLImageElement): Array<{
  offsetX: number;
  offsetY: number;
  tileWidth: number;
  tileHeight: number;
  rgba: Uint8Array;
}> {
  const imgW = image.naturalWidth || image.width;
  const imgH = image.naturalHeight || image.height;

  const tiles: Array<{
    offsetX: number;
    offsetY: number;
    tileWidth: number;
    tileHeight: number;
    rgba: Uint8Array;
  }> = [];

  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 640;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return tiles;

  const extractTile = (ox: number, oy: number, tw: number, th: number) => {
    ctx.clearRect(0, 0, 640, 640);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, ox, oy, tw, th, 0, 0, 640, 640);
    const data = ctx.getImageData(0, 0, 640, 640).data;
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    tiles.push({ offsetX: ox, offsetY: oy, tileWidth: tw, tileHeight: th, rgba: copy });
  };

  // Standard manga page -> single 640×640 pass (~0.35s)
  if (imgH <= imgW * 1.65) {
    extractTile(0, 0, imgW, imgH);
    return tiles;
  }

  // Tall vertical webtoon strip -> overlapping vertical windows
  const tileH = Math.min(imgH, Math.round(imgW * 1.35));
  const stepY = Math.max(120, Math.round(tileH * 0.76));

  let y = 0;
  while (y < imgH) {
    const remaining = imgH - y;
    if (remaining <= tileH) {
      const startY = Math.max(0, imgH - tileH);
      extractTile(0, startY, imgW, Math.min(imgH, tileH));
      break;
    }
    extractTile(0, y, imgW, tileH);
    y += stepY;
  }

  return tiles;
}

/**
 * Inspects visual pixels around a detected bounding box to distinguish:
 *  - Rectangular narration/caption box (sharp uniform corners)
 *  - Regular white/oval speech balloon
 *  - Colorful/stylized SFX vs regular floating webtoon text
 */
function classifyDetectedBoxVisually(
  sourceCtx: CanvasRenderingContext2D,
  imgW: number,
  imgH: number,
  bbox: BoundingBox,
  detectedClass: 'bubble' | 'text_bubble' | 'text_free',
): { role: TextRole; shape: BubbleShape; isLikelyEdgeBanner: boolean } {
  const isNearTopOrBottomEdge =
    bbox.y < imgH * 0.025 || bbox.y + bbox.height > imgH * 0.975;
  const aspect = bbox.width / Math.max(1, bbox.height);
  const isLikelyEdgeBanner = isNearTopOrBottomEdge && (aspect > 3.2 || bbox.height < 36);

  const sx = Math.max(0, Math.min(imgW - 4, Math.floor(bbox.x)));
  const sy = Math.max(0, Math.min(imgH - 4, Math.floor(bbox.y)));
  const sw = Math.max(4, Math.min(imgW - sx, Math.ceil(bbox.width)));
  const sh = Math.max(4, Math.min(imgH - sy, Math.ceil(bbox.height)));
  const data = sourceCtx.getImageData(sx, sy, sw, sh).data;

  // Check corner brightness (rectangular caption boxes have uniform bright/dark corners)
  const samplePx = (lx: number, ly: number) => {
    const cx = Math.max(0, Math.min(sw - 1, Math.round(lx)));
    const cy = Math.max(0, Math.min(sh - 1, Math.round(ly)));
    const off = (cy * sw + cx) * 4;
    const r = data[off];
    const g = data[off + 1];
    const b = data[off + 2];
    return {
      lum: 0.299 * r + 0.587 * g + 0.114 * b,
      chroma: Math.max(r, g, b) - Math.min(r, g, b),
    };
  };

  const corners = [
    samplePx(sw * 0.08, sh * 0.08),
    samplePx(sw * 0.92, sh * 0.08),
    samplePx(sw * 0.08, sh * 0.92),
    samplePx(sw * 0.92, sh * 0.92),
  ];
  const cornerLums = corners.map((c) => c.lum);
  const cornerSpan = Math.max(...cornerLums) - Math.min(...cornerLums);
  const meanCornerLum = cornerLums.reduce((a, b) => a + b, 0) / 4;

  // Sample average chromatic saturation inside the box (SFX is often colorful: purple, red, cyan)
  let highChromaCount = 0;
  let sampleTotal = 0;
  const stepX = Math.max(2, Math.floor(sw / 16));
  const stepY = Math.max(2, Math.floor(sh / 16));
  for (let y = 0; y < sh; y += stepY) {
    for (let x = 0; x < sw; x += stepX) {
      const off = (y * sw + x) * 4;
      const chroma = Math.max(data[off], data[off + 1], data[off + 2]) - Math.min(data[off], data[off + 1], data[off + 2]);
      if (chroma > 46) highChromaCount += 1;
      sampleTotal += 1;
    }
  }
  const chromaRatio = sampleTotal > 0 ? highChromaCount / sampleTotal : 0;

  if (detectedClass === 'bubble' || detectedClass === 'text_bubble') {
    // Check if there is actually a solid/bright speech balloon around the box.
    // On webtoons, `text_bubble` over dark painted backgrounds is actually unenclosed floating dialogue!
    const hasBrightOrFlatBg = meanCornerLum > 205 || (cornerSpan < 20 && meanCornerLum < 35);
    if (detectedClass === 'text_bubble' && !hasBrightOrFlatBg) {
      return { role: 'floating', shape: 'rectangle', isLikelyEdgeBanner };
    }

    // Flat rectangular narration box (white or dark uniform rectangle with clean corners)
    const isRectNarration =
      cornerSpan < 18 &&
      (meanCornerLum > 230 || meanCornerLum < 35) &&
      (aspect > 1.75 || aspect < 0.55);

    if (isRectNarration) {
      return { role: 'narration', shape: 'rectangle', isLikelyEdgeBanner };
    }
    return { role: 'dialogue', shape: 'ellipse', isLikelyEdgeBanner };
  }

  // `text_free`: default to floating dialogue unless strong visual SFX cues (large vertical/tilted or vivid SFX)
  const isLikelySfx = (chromaRatio > 0.28 && bbox.height > 48) || (bbox.height > 85 && aspect < 1.8);
  return {
    role: isLikelySfx ? 'sfx' : 'floating',
    shape: 'rectangle',
    isLikelyEdgeBanner,
  };
}

/**
 * Refines `text_free` role after OCR text is read:
 *  - Multi-word sentences (like "SOMETIMES I WONDER...") -> `floating`
 *  - Short 1-2 word sound effects ("HUG", "DRIP", "RUMBLE", "SQUEEZE", "TREMBLE") -> `sfx`
 */
function refineRoleFromOcrText(role: TextRole, text: string): TextRole {
  const clean = text.trim();
  if (!clean) return role;
  if (role === 'floating' || role === 'sfx') {
    const words = clean.split(/\s+/).filter(Boolean);
    const hasEllipsisOrSentence = clean.includes('...') || clean.includes('..') || words.length >= 3 || clean.length >= 16;
    if (hasEllipsisOrSentence) return 'floating';
    const isShortSfx =
      (words.length <= 2 && clean.length <= 14 && /^[A-Za-z0-9!?~.\-\s]+$/.test(clean)) ||
      /^[ァ-ヶーっッ!?！？\s]{2,10}$/.test(clean);
    if (isShortSfx) return 'sfx';
  }
  return role;
}

/**
 * Returns the calibrated crop padding (px) for RapidOCR line detection.
 * - Korean (`ko`): `4px` (validated on DEV Tira-01..03 + VAL val-01..03 with PP-OCRv5_mobile_det).
 * - English (`en`), Japanese (`ja`), and `auto`: `8px` (unchanged, validated on English DEV/VAL).
 */
export function getRapidOcrCropPad(sourceLang?: SourceLanguageOption): number {
  return sourceLang === 'ko' ? 4 : 8;
}

function extractCropRgbaForRapidOcr(
  image: HTMLImageElement,
  bbox: BoundingBox,
  pad = 8,
): { sx: number; sy: number; width: number; height: number; rgba: Uint8Array } | null {
  const imgW = image.naturalWidth || image.width;
  const imgH = image.naturalHeight || image.height;
  const sx = Math.max(0, Math.min(imgW - 4, Math.floor(bbox.x - pad)));
  const sy = Math.max(0, Math.min(imgH - 4, Math.floor(bbox.y - pad)));
  const sw = Math.max(4, Math.min(imgW - sx, Math.ceil(bbox.width + pad * 2)));
  const sh = Math.max(4, Math.min(imgH - sy, Math.ceil(bbox.height + pad * 2)));
  if (sw < 6 || sh < 6) return null;

  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh);
  const data = ctx.getImageData(0, 0, sw, sh).data;
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return { sx, sy, width: sw, height: sh, rgba: copy };
}

function mapCropLineBoxesToPage(
  cropBoxes: Array<{ x: number; y: number; width: number; height: number }> | undefined,
  offsetX: number,
  offsetY: number,
): BoundingBox[] {
  if (!Array.isArray(cropBoxes) || cropBoxes.length === 0) return [];
  return cropBoxes.map((lb) => ({
    x: offsetX + lb.x,
    y: offsetY + lb.y,
    width: lb.width,
    height: lb.height,
  }));
}

/**
 * Fast PP-OCR line-box-only detector (~20 ms/bubble, no recognition step) used on demand
 * by the AI cleaner when a bubble has no cached `ocrLineBoxes` yet (e.g. imported layout JSON).
 */
export async function detectTextLinesForBubblesNative(
  image: HTMLImageElement,
  bubbles: MangaBubble[],
  sourceLang?: SourceLanguageOption,
): Promise<Map<string, BoundingBox[]>> {
  const out = new Map<string, BoundingBox[]>();
  const bridge = typeof window !== 'undefined' ? window.mangaTyperDesktop : undefined;
  if (!bridge?.runNativeTextLineDetect || bubbles.length === 0) {
    return out;
  }

  const cropPad = getRapidOcrCropPad(sourceLang);
  const crops: Array<{ id: string; width: number; height: number; rgba: Uint8Array }> = [];
  const offsets = new Map<string, { sx: number; sy: number }>();

  for (const b of bubbles) {
    const extracted = extractCropRgbaForRapidOcr(image, b.bbox, cropPad);
    if (!extracted) continue;
    crops.push({
      id: b.id,
      width: extracted.width,
      height: extracted.height,
      rgba: extracted.rgba,
    });
    offsets.set(b.id, { sx: extracted.sx, sy: extracted.sy });
  }
  if (crops.length === 0) return out;

  try {
    const results = await bridge.runNativeTextLineDetect({ lang: sourceLang, crops });
    for (const r of results) {
      const off = offsets.get(r.id);
      if (!off) continue;
      const mapped = mapCropLineBoxesToPage(r.lineBoxes, off.sx, off.sy);
      if (mapped.length > 0) {
        out.set(r.id, mapped);
      }
    }
  } catch {
    // Non-fatal: caller falls back to smart stroke mask or safe-skip
  }
  return out;
}

export async function runNativeRapidOcrForBubbles(
  image: HTMLImageElement,
  bubbles: MangaBubble[],
  sourceLang: SourceLanguageOption,
  onProgress?: (p: { message: string; percent: number }) => void,
): Promise<NativeRapidOcrResult[]> {
  const bridge = window.mangaTyperDesktop;
  if (!bridge?.runNativeRapidOcr) {
    throw new Error('RapidOCR nativo solo está disponible en el programa de escritorio.');
  }

  const cropPad = getRapidOcrCropPad(sourceLang);
  const crops: Array<{ id: string; width: number; height: number; rgba: Uint8Array }> = [];
  const offsets = new Map<string, { sx: number; sy: number }>();
  for (const b of bubbles) {
    const extracted = extractCropRgbaForRapidOcr(image, b.bbox, cropPad);
    if (!extracted) continue;
    crops.push({
      id: b.id,
      width: extracted.width,
      height: extracted.height,
      rgba: extracted.rgba,
    });
    offsets.set(b.id, { sx: extracted.sx, sy: extracted.sy });
  }
  if (crops.length === 0) return [];

  const unsubscribe = bridge.onNativeDetectProgress?.((p) => onProgress?.(p));
  try {
    const raw = await bridge.runNativeRapidOcr({
      lang: sourceLang,
      crops,
    });
    return raw.map((r) => {
      const off = offsets.get(r.id);
      return {
        ...r,
        lineBoxes: off ? mapCropLineBoxesToPage(r.lineBoxes, off.sx, off.sy) : undefined,
      };
    });
  } finally {
    unsubscribe?.();
  }
}

/**
 * Full 1-click local Auto-Detect + RapidOCR pipeline (runs in Electron C++ native ONNX):
 *  1. Tiles manga/webtoon page and runs `comic-detector-s-int8.onnx` (~0.35s/tile).
 *  2. Classifies speech bubbles, narration boxes, floating text, and SFX.
 *  3. Reads all detected boxes with RapidOCR (`en` / `ko` / `ja`).
 *  4. Filters out scanlation watermarks/credits and user-disabled classes.
 */
export async function autoDetectAndReadPageNative(
  image: HTMLImageElement,
  sourceLang: SourceLanguageOption,
  filters: AutoDetectFilterConfig,
  onProgress?: (p: { message: string; percent: number }) => void,
): Promise<{ regions: AutoDetectRegionResult[]; skippedWatermarks: number }> {
  const bridge = window.mangaTyperDesktop;
  if (!bridge?.runNativeComicDetect || !bridge?.runNativeRapidOcr) {
    throw new Error('El Auto-Detector local solo está disponible en el programa de escritorio.');
  }

  const imgW = image.naturalWidth || image.width;
  const imgH = image.naturalHeight || image.height;

  onProgress?.({ message: 'Preparando imagen para Auto-Detector ONNX...', percent: 8 });
  const tiles = buildDetectorTiles(image);

  const unsubscribe = bridge.onNativeDetectProgress?.((p) => onProgress?.(p));
  let rawDetections: Array<{
    labelId: number;
    label: 'bubble' | 'text_bubble' | 'text_free';
    score: number;
    bbox: BoundingBox;
  }>;

  try {
    rawDetections = await bridge.runNativeComicDetect({
      tiles,
      pageWidth: imgW,
      pageHeight: imgH,
      scoreThreshold: filters.scoreThreshold,
    });
  } finally {
    unsubscribe?.();
  }

  if (rawDetections.length === 0) {
    return { regions: [], skippedWatermarks: 0 };
  }

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = imgW;
  srcCanvas.height = imgH;
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
  if (!srcCtx) return { regions: [], skippedWatermarks: 0 };
  srcCtx.drawImage(image, 0, 0, imgW, imgH);

  let skippedWatermarks = 0;

  const candidates = rawDetections
    .map((det, idx) => {
      const visual = classifyDetectedBoxVisually(srcCtx, imgW, imgH, det.bbox, det.label);
      return {
        tempId: `det-${idx}`,
        det,
        role: visual.role,
        shape: visual.shape,
        isLikelyEdgeBanner: visual.isLikelyEdgeBanner,
      };
    })
    .filter((c) => {
      if (filters.ignoreWatermarks && c.isLikelyEdgeBanner && c.det.label === 'text_free') {
        skippedWatermarks += 1;
        return false;
      }
      if (c.role === 'dialogue' && !filters.detectBubbles) return false;
      if (c.role === 'narration' && !filters.detectNarration) return false;
      if (c.role === 'floating' && !filters.detectFloating) return false;
      if (c.role === 'sfx' && !filters.detectSfx) return false;
      return true;
    });

  if (candidates.length === 0) {
    return { regions: [], skippedWatermarks };
  }

  // Run RapidOCR across all detected candidates
  const cropPad = getRapidOcrCropPad(sourceLang);
  const ocrCrops: Array<{ id: string; width: number; height: number; rgba: Uint8Array }> = [];
  const cropOffsets = new Map<string, { sx: number; sy: number }>();
  for (const c of candidates) {
    const extracted = extractCropRgbaForRapidOcr(image, c.det.bbox, cropPad);
    if (extracted) {
      ocrCrops.push({
        id: c.tempId,
        width: extracted.width,
        height: extracted.height,
        rgba: extracted.rgba,
      });
      cropOffsets.set(c.tempId, { sx: extracted.sx, sy: extracted.sy });
    }
  }

  const unsubOcr = bridge.onNativeDetectProgress?.((p) => onProgress?.(p));
  let ocrResults: NativeRapidOcrResult[] = [];
  try {
    ocrResults = await bridge.runNativeRapidOcr({
      lang: sourceLang,
      crops: ocrCrops,
    });
  } finally {
    unsubOcr?.();
  }

  const byId = new Map(ocrResults.map((r) => [r.id, r]));
  const finalRegions: AutoDetectRegionResult[] = [];

  for (const c of candidates) {
    const ocr = byId.get(c.tempId);
    const ocrText = (ocr?.text ?? '').trim();

    if (filters.ignoreWatermarks && ocr?.isWatermark) {
      skippedWatermarks += 1;
      continue;
    }

    // Discard false-positive panel-border / white-gutter detections that contain zero readable text
    const aspect = c.det.bbox.width / Math.max(1, c.det.bbox.height);
    const isSuspiciousSliver = aspect > 6.0 || aspect < 0.14;
    if (ocrText.length === 0 && (c.det.score < 0.65 || isSuspiciousSliver)) {
      continue;
    }

    const refinedRole = refineRoleFromOcrText(c.role, ocrText);
    if (refinedRole === 'sfx' && !filters.detectSfx) continue;
    if (refinedRole === 'floating' && !filters.detectFloating) continue;

    const rawOcrConf = Math.round((ocr?.confidence ?? 0) * 100) / 100;
    const quality = assessOcrReadingQuality({
      text: ocrText,
      ocrConfidence: rawOcrConf,
      role: refinedRole,
      sourceLang,
    });

    const cropOff = cropOffsets.get(c.tempId);
    const ocrLineBoxes = cropOff
      ? mapCropLineBoxesToPage(ocr?.lineBoxes, cropOff.sx, cropOff.sy)
      : undefined;

    finalRegions.push({
      bbox: c.det.bbox,
      shape: c.shape,
      role: refinedRole,
      sourceText: ocrText,
      confidence: Math.round(((c.det.score + (ocr?.confidence ?? c.det.score)) / 2) * 100) / 100,
      ocrConfidence: rawOcrConf,
      ocrStatus: quality.status,
      ocrUncertainReason: quality.reason,
      ocrLineBoxes: ocrLineBoxes && ocrLineBoxes.length > 0 ? ocrLineBoxes : undefined,
      detectedClass: c.det.label,
    });
  }

  return { regions: finalRegions, skippedWatermarks };
}
