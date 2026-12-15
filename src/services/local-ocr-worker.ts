import { createWorker, PSM, type Worker as TesseractWorker } from 'tesseract.js';

export type LocalOcrLanguage = 'jpn_vert' | 'kor' | 'eng';

export interface OcrCropPayload {
  id: string;
  width: number;
  height: number;
  rgbaBuffer: ArrayBuffer;
}

export type OcrWorkerRequest =
  | {
      type: 'RUN_OCR_BATCH';
      requestId: string;
      lang: LocalOcrLanguage;
      crops: OcrCropPayload[];
    }
  | {
      type: 'DISPOSE';
    };

export type OcrWorkerResponse =
  | {
      type: 'PROGRESS';
      requestId: string;
      message: string;
      percent: number;
    }
  | {
      type: 'RESULT';
      requestId: string;
      results: Array<{ id: string; text: string; confidence: number }>;
    }
  | {
      type: 'ERROR';
      requestId: string;
      error: string;
    }
  | {
      type: 'DISPOSED';
    };

const cachedTesseractWorkers = new Map<LocalOcrLanguage, TesseractWorker>();
let activeRequestId = '';

function postMsg(msg: OcrWorkerResponse): void {
  (self as unknown as { postMessage: (m: OcrWorkerResponse) => void }).postMessage(msg);
}

/**
 * Bradley-Roth integral-image adaptive thresholding (O(W*H)).
 * Produces crisp pure black ink on pure white paper even across shaded/colored manhwa bubbles,
 * dramatically reducing stray OCR artifacts (\ | / ^).
 */
function applyAdaptiveBinarization(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): Uint8ClampedArray<ArrayBuffer> {
  const total = width * height;
  const gray = new Uint8ClampedArray(total);
  let borderSum = 0;
  let borderCount = 0;
  let centerSum = 0;
  let centerCount = 0;

  const borderX = Math.max(2, Math.round(width * 0.14));
  const borderY = Math.max(2, Math.round(height * 0.14));
  const centerX1 = Math.round(width * 0.25);
  const centerX2 = Math.round(width * 0.75);
  const centerY1 = Math.round(height * 0.25);
  const centerY2 = Math.round(height * 0.75);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      const i = p * 4;
      const lum = Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]);
      gray[p] = lum;

      if (x < borderX || x >= width - borderX || y < borderY || y >= height - borderY) {
        borderSum += lum;
        borderCount += 1;
      } else if (x >= centerX1 && x < centerX2 && y >= centerY1 && y < centerY2) {
        centerSum += lum;
        centerCount += 1;
      }
    }
  }

  // Compare outer border luminance vs inner center luminance:
  // If the outer background is dark and text in the center is brighter (e.g. white text on dark panels),
  // invert pixels (255 - pixel) before binarizing so Tesseract always receives black ink on white paper.
  const borderMean = borderSum / Math.max(1, borderCount);
  const centerMean = centerCount > 0 ? centerSum / centerCount : borderMean;
  const isLightTextOnDarkBg =
    borderMean < 118 || (borderMean < 148 && centerMean > borderMean + 10);

  if (isLightTextOnDarkBg) {
    for (let p = 0; p < total; p += 1) {
      gray[p] = 255 - gray[p];
    }
  }

  // Build summed-area table (integral image)
  const integral = new Float64Array((width + 1) * (height + 1));
  const stride = width + 1;
  for (let y = 0; y < height; y += 1) {
    let rowSum = 0;
    const rowOffset = (y + 1) * stride;
    const prevRowOffset = y * stride;
    const grayRow = y * width;
    for (let x = 0; x < width; x += 1) {
      rowSum += gray[grayRow + x];
      integral[rowOffset + x + 1] = integral[prevRowOffset + x + 1] + rowSum;
    }
  }

  // Local window radius scaled gently to crop size
  const radius = Math.max(8, Math.min(24, Math.round(Math.min(width, height) / 10)));
  // Threshold sensitivity: pixel is foreground ink if darker than local mean by ~14%
  const thresholdFactor = 0.86;
  const binary = new Uint8ClampedArray(total);

  for (let y = 0; y < height; y += 1) {
    const y1 = Math.max(0, y - radius);
    const y2 = Math.min(height - 1, y + radius);
    const r1 = y1 * stride;
    const r2 = (y2 + 1) * stride;
    const rowIdx = y * width;

    for (let x = 0; x < width; x += 1) {
      const x1 = Math.max(0, x - radius);
      const x2 = Math.min(width - 1, x + radius);
      const count = (x2 - x1 + 1) * (y2 - y1 + 1);
      const sum =
        integral[r2 + x2 + 1] -
        integral[r1 + x2 + 1] -
        integral[r2 + x1] +
        integral[r1 + x1];
      const localMean = sum / count;
      const val = gray[rowIdx + x];

      // Also guard against binarizing flat pure-white areas with tiny fluctuations
      const isInk = val < localMean * thresholdFactor && val < 205;
      binary[rowIdx + x] = isInk ? 0 : 255;
    }
  }

  // Single-pixel isolated speckle removal (eliminates stray 1px screentone dots)
  const cleaned = new Uint8ClampedArray(rgba.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      let pixel = binary[idx];

      if (pixel === 0 && x > 0 && x < width - 1 && y > 0 && y < height - 1) {
        let darkNeighbors = 0;
        if (binary[idx - 1] === 0) darkNeighbors += 1;
        if (binary[idx + 1] === 0) darkNeighbors += 1;
        if (binary[idx - width] === 0) darkNeighbors += 1;
        if (binary[idx + width] === 0) darkNeighbors += 1;
        if (binary[idx - width - 1] === 0) darkNeighbors += 1;
        if (binary[idx - width + 1] === 0) darkNeighbors += 1;
        if (binary[idx + width - 1] === 0) darkNeighbors += 1;
        if (binary[idx + width + 1] === 0) darkNeighbors += 1;

        if (darkNeighbors <= 1) {
          pixel = 255;
        }
      }

      const outIdx = idx * 4;
      cleaned[outIdx] = pixel;
      cleaned[outIdx + 1] = pixel;
      cleaned[outIdx + 2] = pixel;
      cleaned[outIdx + 3] = 255;
    }
  }

  return cleaned;
}

/**
 * OffscreenCanvas preprocessing inside the Web Worker:
 * 1. Upscales small balloon crops 2x first so fine glyph strokes survive binarization.
 * 2. Applies Bradley-Roth adaptive binarization (crisp B&W ink on white paper) + speckle removal.
 * 3. Adds clean white padding around the crop for Tesseract PSM 6.
 */
async function preprocessCropOffscreen(crop: OcrCropPayload): Promise<Blob> {
  const { width, height, rgbaBuffer } = crop;
  const srcBytes = new Uint8ClampedArray(rgbaBuffer);

  const srcCanvas = new OffscreenCanvas(width, height);
  const srcCtx = srcCanvas.getContext('2d');
  if (!srcCtx) {
    throw new Error('No se pudo obtener contexto 2D de OffscreenCanvas en el Worker.');
  }
  srcCtx.putImageData(new ImageData(srcBytes, width, height), 0, 0);

  // Upscale 2x for smaller bubbles before binarization to preserve glyph crispness
  const shouldUpscale = Math.min(width, height) < 260 && Math.max(width, height) < 700;
  const scale = shouldUpscale ? 2 : 1;
  const scaledW = width * scale;
  const scaledH = height * scale;

  const scaledCanvas = new OffscreenCanvas(scaledW, scaledH);
  const scaledCtx = scaledCanvas.getContext('2d', { willReadFrequently: true });
  if (!scaledCtx) {
    throw new Error('No se pudo crear OffscreenCanvas escalado.');
  }
  scaledCtx.imageSmoothingEnabled = true;
  scaledCtx.imageSmoothingQuality = 'high';
  scaledCtx.drawImage(srcCanvas, 0, 0, width, height, 0, 0, scaledW, scaledH);

  const scaledData = scaledCtx.getImageData(0, 0, scaledW, scaledH);
  const binarizedRgba = applyAdaptiveBinarization(scaledData.data, scaledW, scaledH);
  scaledCtx.putImageData(new ImageData(binarizedRgba, scaledW, scaledH), 0, 0);

  // Add clean white margin so Tesseract never clips edge glyphs
  const pad = 16;
  const outW = scaledW + pad * 2;
  const outH = scaledH + pad * 2;
  const outCanvas = new OffscreenCanvas(outW, outH);
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) {
    throw new Error('No se pudo crear OffscreenCanvas final.');
  }

  outCtx.fillStyle = '#ffffff';
  outCtx.fillRect(0, 0, outW, outH);
  outCtx.drawImage(scaledCanvas, pad, pad);

  return outCanvas.convertToBlob({ type: 'image/png' });
}

async function getOrCreateTesseractWorker(
  lang: LocalOcrLanguage,
  requestId: string,
): Promise<TesseractWorker> {
  const existing = cachedTesseractWorkers.get(lang);
  if (existing) {
    return existing;
  }

  postMsg({
    type: 'PROGRESS',
    requestId,
    message: `Cargando modelo OCR (${lang})...`,
    percent: 12,
  });

  const worker = await createWorker(lang, 1, {
    logger: (info) => {
      if (!activeRequestId) return;
      if (info.status === 'loading language traineddata' || info.status === 'initializing api') {
        const pct = Math.min(35, Math.max(12, Math.round(12 + (info.progress || 0) * 23)));
        postMsg({
          type: 'PROGRESS',
          requestId: activeRequestId,
          message: `Cargando modelo OCR (${lang})... ${Math.round((info.progress || 0) * 100)}%`,
          percent: pct,
        });
      }
    },
  });

  // PSM 6 (SINGLE_BLOCK) assumes a single uniform block of text, drastically cutting stray symbols
  await worker.setParameters({
    tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
    tessedit_char_blacklist: '|\\/^~_`{}[]<>',
    preserve_interword_spaces: lang === 'eng' ? '1' : '0',
  });

  cachedTesseractWorkers.set(lang, worker);
  return worker;
}

function cleanRecognizedText(raw: string, lang: LocalOcrLanguage): string {
  // Strip residual OCR border noise characters
  const stripped = raw
    .replace(/\r\n/g, '\n')
    .replace(/[|\\/^~_`]+/g, '')
    .trim();

  if (lang === 'jpn_vert') {
    return stripped
      .split('\n')
      .map((line) => line.replace(/\s+/g, ''))
      .filter(Boolean)
      .join('');
  }
  return stripped
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

self.addEventListener('message', async (event: MessageEvent<OcrWorkerRequest>) => {
  const payload = event.data;

  if (payload.type === 'DISPOSE') {
    for (const worker of cachedTesseractWorkers.values()) {
      try {
        await worker.terminate();
      } catch {
        // Ignore cleanup errors
      }
    }
    cachedTesseractWorkers.clear();
    postMsg({ type: 'DISPOSED' });
    return;
  }

  if (payload.type === 'RUN_OCR_BATCH') {
    activeRequestId = payload.requestId;
    try {
      const tesseractWorker = await getOrCreateTesseractWorker(payload.lang, payload.requestId);
      const total = payload.crops.length;
      const results: Array<{ id: string; text: string; confidence: number }> = [];

      for (let idx = 0; idx < total; idx += 1) {
        const crop = payload.crops[idx];
        const percent = Math.round(35 + ((idx + 0.3) / Math.max(1, total)) * 60);

        postMsg({
          type: 'PROGRESS',
          requestId: payload.requestId,
          message: `Leyendo globo ${idx + 1}/${total}...`,
          percent,
        });

        const preprocessedBlob = await preprocessCropOffscreen(crop);
        const recognized = await tesseractWorker.recognize(preprocessedBlob);
        const text = cleanRecognizedText(recognized.data.text ?? '', payload.lang);
        const confidence = Math.max(0, Math.min(1, (recognized.data.confidence ?? 0) / 100));

        results.push({ id: crop.id, text, confidence });
      }

      postMsg({
        type: 'RESULT',
        requestId: payload.requestId,
        results,
      });
    } catch (err) {
      postMsg({
        type: 'ERROR',
        requestId: payload.requestId,
        error: err instanceof Error ? err.message : 'Error inesperado en Web Worker OCR.',
      });
    } finally {
      activeRequestId = '';
    }
  }
});
