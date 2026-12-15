import type { BoundingBox, MangaBubble } from '../core/types/project-profile';

interface RingStats {
  dominantRgb: [number, number, number];
  medianLuminance: number;
  luminanceVariance: number;
  highFrequencyScore: number;
  /** Maximum RGB channel spread across the 4 edges (detects painted/gradient backgrounds) */
  edgeGradientSpan: number;
  /** Minimum mean luminance among the 4 edges — verifies a closed white balloon border */
  minEdgeLuminance: number;
  /** Maximum chromatic saturation among the 4 edges */
  maxEdgeChroma: number;
  /** Average chromatic saturation along the perimeter (detects colored webtoon art vs B&W balloons) */
  chromaticity: number;
  cleanSamplePoints: Array<{ x: number; y: number }>;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function rgbLuminance(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/**
 * Samples the inner perimeter ring (8%–12% inset band) of a speech balloon to classify:
 *  - Bright flat speech balloon (solid white or clean monochrome)
 *  - Halftone screentone balloon (high-frequency dot pattern)
 *  - Painted / dark / gradient webtoon artwork (floating text without a traditional white balloon)
 */
function analyzeBalloonRing(
  imageData: ImageData,
  bbox: BoundingBox,
  shape: MangaBubble['shape'],
): RingStats {
  const { width: imgW, height: imgH, data } = imageData;
  const cx = bbox.x + bbox.width / 2;
  const cy = bbox.y + bbox.height / 2;
  const rx = Math.max(6, bbox.width / 2);
  const ry = Math.max(6, bbox.height / 2);

  const ringRadii = shape === 'spiky' ? [0.68, 0.74] : [0.88, 0.92];
  const samplesPerRing = 48;

  const rVals: number[] = [];
  const gVals: number[] = [];
  const bVals: number[] = [];
  const lumVals: number[] = [];
  let chromaSum = 0;
  const coords: Array<{ x: number; y: number; lum: number }> = [];

  for (const ringScale of ringRadii) {
    for (let i = 0; i < samplesPerRing; i += 1) {
      const t = (i / samplesPerRing) * Math.PI * 2;
      let px: number;
      let py: number;

      if (shape === 'rectangle' || shape === 'caption') {
        const u = i / samplesPerRing;
        const insetX = bbox.width * (1 - ringScale) * 0.5;
        const insetY = bbox.height * (1 - ringScale) * 0.5;
        const innerW = Math.max(4, bbox.width - insetX * 2);
        const innerH = Math.max(4, bbox.height - insetY * 2);

        if (u < 0.25) {
          px = bbox.x + insetX + (u / 0.25) * innerW;
          py = bbox.y + insetY;
        } else if (u < 0.5) {
          px = bbox.x + insetX + innerW;
          py = bbox.y + insetY + ((u - 0.25) / 0.25) * innerH;
        } else if (u < 0.75) {
          px = bbox.x + insetX + (1 - (u - 0.5) / 0.25) * innerW;
          py = bbox.y + insetY + innerH;
        } else {
          px = bbox.x + insetX;
          py = bbox.y + insetY + (1 - (u - 0.75) / 0.25) * innerH;
        }
      } else {
        px = cx + Math.cos(t) * rx * ringScale;
        py = cy + Math.sin(t) * ry * ringScale;
      }

      const ix = clamp(Math.round(px), 0, imgW - 1);
      const iy = clamp(Math.round(py), 0, imgH - 1);
      const offset = (iy * imgW + ix) * 4;
      const r = data[offset];
      const g = data[offset + 1];
      const b = data[offset + 2];
      const lum = rgbLuminance(r, g, b);

      rVals.push(r);
      gVals.push(g);
      bVals.push(b);
      lumVals.push(lum);
      chromaSum += Math.max(r, g, b) - Math.min(r, g, b);
      coords.push({ x: ix, y: iy, lum });
    }
  }

  if (lumVals.length === 0) {
    return {
      dominantRgb: [255, 255, 255],
      medianLuminance: 255,
      luminanceVariance: 0,
      highFrequencyScore: 0,
      edgeGradientSpan: 0,
      minEdgeLuminance: 255,
      maxEdgeChroma: 0,
      chromaticity: 0,
      cleanSamplePoints: [],
    };
  }

  const median = (arr: number[]) => {
    const sorted = [...arr].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };

  const medR = median(rVals);
  const medG = median(gVals);
  const medB = median(bVals);
  const medLum = rgbLuminance(medR, medG, medB);

  const meanLum = lumVals.reduce((acc, v) => acc + v, 0) / lumVals.length;
  const variance =
    lumVals.reduce((acc, v) => acc + (v - meanLum) * (v - meanLum), 0) / lumVals.length;

  // Estimate gradient spread across the 4 sides of the bounding box
  const sampleEdgeMean = (pts: Array<[number, number]>): [number, number, number] => {
    let rs = 0;
    let gs = 0;
    let bs = 0;
    for (const [ex, ey] of pts) {
      const ix = clamp(Math.round(ex), 0, imgW - 1);
      const iy = clamp(Math.round(ey), 0, imgH - 1);
      const off = (iy * imgW + ix) * 4;
      rs += data[off];
      gs += data[off + 1];
      bs += data[off + 2];
    }
    const n = Math.max(1, pts.length);
    return [rs / n, gs / n, bs / n];
  };

  const steps = 10;
  const topPts: Array<[number, number]> = [];
  const botPts: Array<[number, number]> = [];
  const leftPts: Array<[number, number]> = [];
  const rightPts: Array<[number, number]> = [];

  for (let i = 1; i < steps; i += 1) {
    const f = i / steps;
    topPts.push([bbox.x + bbox.width * f, bbox.y + 2]);
    botPts.push([bbox.x + bbox.width * f, bbox.y + bbox.height - 2]);
    leftPts.push([bbox.x + 2, bbox.y + bbox.height * f]);
    rightPts.push([bbox.x + bbox.width - 2, bbox.y + bbox.height * f]);
  }

  const edges = [
    sampleEdgeMean(topPts),
    sampleEdgeMean(botPts),
    sampleEdgeMean(leftPts),
    sampleEdgeMean(rightPts),
  ];

  let edgeGradientSpan = 0;
  let minEdgeLuminance = 255;
  let maxEdgeChroma = 0;

  for (let a = 0; a < edges.length; a += 1) {
    const lum = rgbLuminance(edges[a][0], edges[a][1], edges[a][2]);
    const chroma = Math.max(edges[a][0], edges[a][1], edges[a][2]) - Math.min(edges[a][0], edges[a][1], edges[a][2]);
    if (lum < minEdgeLuminance) minEdgeLuminance = lum;
    if (chroma > maxEdgeChroma) maxEdgeChroma = chroma;

    for (let b = a + 1; b < edges.length; b += 1) {
      const dist = Math.hypot(
        edges[a][0] - edges[b][0],
        edges[a][1] - edges[b][1],
        edges[a][2] - edges[b][2],
      );
      if (dist > edgeGradientSpan) edgeGradientSpan = dist;
    }
  }

  let deltaSum = 0;
  let deltaCount = 0;
  for (let i = 0; i < coords.length; i += 2) {
    const pt = coords[i];
    const nx = clamp(pt.x + 2, 0, imgW - 1);
    const ny = clamp(pt.y + 2, 0, imgH - 1);
    const offA = (pt.y * imgW + nx) * 4;
    const offB = (ny * imgW + pt.x) * 4;
    const lumA = rgbLuminance(data[offA], data[offA + 1], data[offA + 2]);
    const lumB = rgbLuminance(data[offB], data[offB + 1], data[offB + 2]);
    deltaSum += Math.abs(pt.lum - lumA) + Math.abs(pt.lum - lumB);
    deltaCount += 2;
  }
  const highFrequencyScore = deltaCount > 0 ? deltaSum / deltaCount : 0;
  const chromaticity = chromaSum / lumVals.length;

  const cleanSamplePoints = coords
    .filter((c) => Math.abs(c.lum - medLum) < 55)
    .map((c) => ({ x: c.x, y: c.y }));

  const dominantRgb: [number, number, number] =
    medLum > 236 && variance < 180
      ? [252, 252, 252]
      : medLum < 22 && variance < 180
        ? [12, 12, 14]
        : [medR, medG, medB];

  return {
    dominantRgb,
    medianLuminance: medLum,
    luminanceVariance: variance,
    highFrequencyScore,
    edgeGradientSpan,
    minEdgeLuminance,
    maxEdgeChroma,
    chromaticity,
    cleanSamplePoints,
  };
}

/**
 * Smooths a 1D RGB edge profile with a small box window so stray text pixels near the border
 * do not streak across the interpolated patch.
 */
function smoothEdgeProfile(profile: Array<[number, number, number]>, radius = 4): Array<[number, number, number]> {
  const n = profile.length;
  const out: Array<[number, number, number]> = new Array(n);
  for (let i = 0; i < n; i += 1) {
    let r = 0;
    let g = 0;
    let b = 0;
    let count = 0;
    const start = Math.max(0, i - radius);
    const end = Math.min(n - 1, i + radius);
    for (let k = start; k <= end; k += 1) {
      r += profile[k][0];
      g += profile[k][1];
      b += profile[k][2];
      count += 1;
    }
    out[i] = [r / count, g / count, b / count];
  }
  return out;
}

/**
 * 4-edge Coons Patch bilinear diffusion + Gaussian blur (6px) inside a soft elliptical mask.
 * Ideal for floating webtoon/manhwa text on dark, painted, or gradient artwork without a white balloon.
 */
function paintBilinearDiffusionInpaint(
  targetCtx: CanvasRenderingContext2D,
  imageData: ImageData,
  bbox: BoundingBox,
): void {
  const { width: imgW, height: imgH, data } = imageData;
  const { x, y, width, height, rotation = 0 } = bbox;
  const patchW = clamp(Math.round(width), 8, imgW);
  const patchH = clamp(Math.round(height), 8, imgH);

  const readRgb = (px: number, py: number): [number, number, number] => {
    const ix = clamp(Math.round(px), 0, imgW - 1);
    const iy = clamp(Math.round(py), 0, imgH - 1);
    const off = (iy * imgW + ix) * 4;
    return [data[off], data[off + 1], data[off + 2]];
  };

  // Sample outer boundary profiles along all 4 sides
  const topRaw: Array<[number, number, number]> = [];
  const bottomRaw: Array<[number, number, number]> = [];
  for (let i = 0; i < patchW; i += 1) {
    topRaw.push(readRgb(x + i, y + 1));
    bottomRaw.push(readRgb(x + i, y + patchH - 2));
  }

  const leftRaw: Array<[number, number, number]> = [];
  const rightRaw: Array<[number, number, number]> = [];
  for (let j = 0; j < patchH; j += 1) {
    leftRaw.push(readRgb(x + 1, y + j));
    rightRaw.push(readRgb(x + patchW - 2, y + j));
  }

  const top = smoothEdgeProfile(topRaw, 5);
  const bottom = smoothEdgeProfile(bottomRaw, 5);
  const left = smoothEdgeProfile(leftRaw, 5);
  const right = smoothEdgeProfile(rightRaw, 5);

  const c00: [number, number, number] = [
    (top[0][0] + left[0][0]) / 2,
    (top[0][1] + left[0][1]) / 2,
    (top[0][2] + left[0][2]) / 2,
  ];
  const c10: [number, number, number] = [
    (top[patchW - 1][0] + right[0][0]) / 2,
    (top[patchW - 1][1] + right[0][1]) / 2,
    (top[patchW - 1][2] + right[0][2]) / 2,
  ];
  const c01: [number, number, number] = [
    (bottom[0][0] + left[patchH - 1][0]) / 2,
    (bottom[0][1] + left[patchH - 1][1]) / 2,
    (bottom[0][2] + left[patchH - 1][2]) / 2,
  ];
  const c11: [number, number, number] = [
    (bottom[patchW - 1][0] + right[patchH - 1][0]) / 2,
    (bottom[patchW - 1][1] + right[patchH - 1][1]) / 2,
    (bottom[patchW - 1][2] + right[patchH - 1][2]) / 2,
  ];

  // Build Coons-patch interpolated RGB surface
  const interpCanvas = document.createElement('canvas');
  interpCanvas.width = patchW;
  interpCanvas.height = patchH;
  const interpCtx = interpCanvas.getContext('2d');
  if (!interpCtx) return;

  const outData = interpCtx.createImageData(patchW, patchH);
  const pixels = outData.data;
  const maxX = Math.max(1, patchW - 1);
  const maxY = Math.max(1, patchH - 1);

  for (let py = 0; py < patchH; py += 1) {
    const v = py / maxY;
    const invV = 1 - v;
    const lCol = left[py];
    const rCol = right[py];

    for (let px = 0; px < patchW; px += 1) {
      const u = px / maxX;
      const invU = 1 - u;
      const tRow = top[px];
      const bRow = bottom[px];

      const off = (py * patchW + px) * 4;
      for (let ch = 0; ch < 3; ch += 1) {
        const horiz = invU * lCol[ch] + u * rCol[ch];
        const vert = invV * tRow[ch] + v * bRow[ch];
        const corner =
          invU * invV * c00[ch] +
          u * invV * c10[ch] +
          invU * v * c01[ch] +
          u * v * c11[ch];
        pixels[off + ch] = clamp(Math.round(horiz + vert - corner), 0, 255);
      }
      pixels[off + 3] = 255;
    }
  }
  interpCtx.putImageData(outData, 0, 0);

  // Softly blur interpolated surface (6px Gaussian) to blend seamlessly with painted webtoon art
  const blurredCanvas = document.createElement('canvas');
  blurredCanvas.width = patchW;
  blurredCanvas.height = patchH;
  const blurCtx = blurredCanvas.getContext('2d');
  if (!blurCtx) return;

  blurCtx.save();
  blurCtx.filter = 'blur(6px)';
  // Overscan slightly by 8px on each edge so Gaussian blur never pulls transparent borders inward
  blurCtx.drawImage(interpCanvas, -8, -8, patchW + 16, patchH + 16);
  blurCtx.restore();

  // Apply a soft elliptical radial mask so there are zero hard rectangular patch seams
  const maskedCanvas = document.createElement('canvas');
  maskedCanvas.width = patchW;
  maskedCanvas.height = patchH;
  const maskCtx = maskedCanvas.getContext('2d');
  if (!maskCtx) return;

  maskCtx.save();
  maskCtx.translate(patchW / 2, patchH / 2);
  maskCtx.scale(patchW / 2, patchH / 2);
  const radial = maskCtx.createRadialGradient(0, 0, 0.55, 0, 0, 1.0);
  radial.addColorStop(0, 'rgba(255,255,255,1)');
  radial.addColorStop(0.8, 'rgba(255,255,255,0.92)');
  radial.addColorStop(1, 'rgba(255,255,255,0)');
  maskCtx.fillStyle = radial;
  maskCtx.beginPath();
  maskCtx.arc(0, 0, 1.0, 0, Math.PI * 2);
  maskCtx.fill();
  maskCtx.restore();

  maskCtx.globalCompositeOperation = 'source-in';
  maskCtx.drawImage(blurredCanvas, 0, 0);

  const cx = x + width / 2;
  const cy = y + height / 2;
  targetCtx.save();
  if (rotation) {
    targetCtx.translate(cx, cy);
    targetCtx.rotate((rotation * Math.PI) / 180);
    targetCtx.translate(-cx, -cy);
  }
  targetCtx.drawImage(maskedCanvas, x, y, width, height);
  targetCtx.restore();
}

/**
 * Draws a feathered solid fill inside traditional flat white/monochrome speech balloons.
 */
function paintFeatheredSolidFill(
  targetCtx: CanvasRenderingContext2D,
  bbox: BoundingBox,
  shape: MangaBubble['shape'],
  rgb: [number, number, number],
): void {
  const { x, y, width, height, rotation = 0 } = bbox;
  const cx = x + width / 2;
  const cy = y + height / 2;
  const featherPx = clamp(Math.round(Math.min(width, height) * 0.03), 2, 7);

  targetCtx.save();
  if (rotation) {
    targetCtx.translate(cx, cy);
    targetCtx.rotate((rotation * Math.PI) / 180);
    targetCtx.translate(-cx, -cy);
  }

  targetCtx.fillStyle = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
  targetCtx.filter = `blur(${featherPx}px)`;

  if (shape === 'rectangle' || shape === 'caption') {
    const padX = width * 0.065;
    const padY = height * 0.065;
    targetCtx.fillRect(
      x + padX,
      y + padY,
      Math.max(4, width - padX * 2),
      Math.max(4, height - padY * 2),
    );
  } else {
    const scale = shape === 'spiky' ? 0.72 : shape === 'cloud' ? 0.8 : 0.85;
    targetCtx.beginPath();
    targetCtx.ellipse(
      cx,
      cy,
      Math.max(4, (width / 2) * scale),
      Math.max(4, (height / 2) * scale),
      0,
      0,
      Math.PI * 2,
    );
    targetCtx.fill();
  }

  targetCtx.restore();
}

/**
 * Performs lightweight border-to-center patch cloning to preserve halftone screentones.
 */
function paintScreentonePatchClone(
  targetCtx: CanvasRenderingContext2D,
  sourceCanvas: HTMLCanvasElement,
  bbox: BoundingBox,
  shape: MangaBubble['shape'],
  stats: RingStats,
): void {
  const { x, y, width, height, rotation = 0 } = bbox;
  const patchW = clamp(Math.round(width), 8, sourceCanvas.width);
  const patchH = clamp(Math.round(height), 8, sourceCanvas.height);

  const scratch = document.createElement('canvas');
  scratch.width = patchW;
  scratch.height = patchH;
  const sCtx = scratch.getContext('2d');
  if (!sCtx) return;

  sCtx.fillStyle = `rgb(${stats.dominantRgb[0]}, ${stats.dominantRgb[1]}, ${stats.dominantRgb[2]})`;
  sCtx.fillRect(0, 0, patchW, patchH);

  const tileSize = clamp(Math.round(Math.min(patchW, patchH) * 0.14), 10, 26);
  const anchors = stats.cleanSamplePoints;

  if (anchors.length > 0) {
    let idx = 0;
    for (let dy = 0; dy < patchH; dy += tileSize) {
      for (let dx = 0; dx < patchW; dx += tileSize) {
        const anchor = anchors[idx % anchors.length];
        idx += 1;

        const sx = clamp(
          Math.round(anchor.x - tileSize / 2),
          0,
          Math.max(0, sourceCanvas.width - tileSize),
        );
        const sy = clamp(
          Math.round(anchor.y - tileSize / 2),
          0,
          Math.max(0, sourceCanvas.height - tileSize),
        );

        sCtx.drawImage(sourceCanvas, sx, sy, tileSize, tileSize, dx, dy, tileSize, tileSize);
      }
    }
  }

  const masked = document.createElement('canvas');
  masked.width = patchW;
  masked.height = patchH;
  const mCtx = masked.getContext('2d');
  if (!mCtx) return;

  const featherPx = clamp(Math.round(Math.min(patchW, patchH) * 0.035), 2, 6);
  mCtx.save();
  mCtx.fillStyle = '#ffffff';
  mCtx.filter = `blur(${featherPx}px)`;

  if (shape === 'rectangle' || shape === 'caption') {
    const padX = patchW * 0.065;
    const padY = patchH * 0.065;
    mCtx.fillRect(
      padX,
      padY,
      Math.max(4, patchW - padX * 2),
      Math.max(4, patchH - padY * 2),
    );
  } else {
    const scale = shape === 'spiky' ? 0.72 : shape === 'cloud' ? 0.8 : 0.85;
    mCtx.beginPath();
    mCtx.ellipse(
      patchW / 2,
      patchH / 2,
      Math.max(4, (patchW / 2) * scale),
      Math.max(4, (patchH / 2) * scale),
      0,
      0,
      Math.PI * 2,
    );
    mCtx.fill();
  }
  mCtx.restore();

  mCtx.globalCompositeOperation = 'source-in';
  mCtx.drawImage(scratch, 0, 0);

  const cx = x + width / 2;
  const cy = y + height / 2;
  targetCtx.save();
  if (rotation) {
    targetCtx.translate(cx, cy);
    targetCtx.rotate((rotation * Math.PI) / 180);
    targetCtx.translate(-cx, -cy);
  }
  targetCtx.drawImage(masked, x, y, width, height);
  targetCtx.restore();
}

/**
 * Pure-browser Smart Canvas Auto-Inpainter (zero Python/LaMa dependency).
 * Automatically selects the best cleaning strategy per balloon:
 *  1. Painted / dark / gradient webtoon artwork -> 4-edge Coons bilinear diffusion + 6px Gaussian blur + soft elliptical mask
 *  2. B&W halftone screentone balloons -> border-to-center patch cloning
 *  3. Flat white / solid speech balloons -> feathered dominant fill
 */
export async function autoCleanBalloonsOnCanvas(
  imageSource: HTMLImageElement,
  balloons: MangaBubble[],
): Promise<string> {
  const width = imageSource.naturalWidth || imageSource.width;
  const height = imageSource.naturalHeight || imageSource.height;

  const sourceCanvas = document.createElement('canvas');
  sourceCanvas.width = width;
  sourceCanvas.height = height;
  const sourceCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!sourceCtx) {
    throw new Error('No se pudo inicializar Canvas2D para auto-limpieza.');
  }
  sourceCtx.drawImage(imageSource, 0, 0, width, height);

  const outputCanvas = document.createElement('canvas');
  outputCanvas.width = width;
  outputCanvas.height = height;
  const outputCtx = outputCanvas.getContext('2d');
  if (!outputCtx) {
    throw new Error('No se pudo inicializar el lienzo de salida de inpainting.');
  }
  outputCtx.drawImage(sourceCanvas, 0, 0);

  const imageData = sourceCtx.getImageData(0, 0, width, height);

  for (const bubble of balloons) {
    if (bubble.visible === false) continue;

    if (bubble.cleanFillColor) {
      const tmp = document.createElement('canvas');
      tmp.width = 1;
      tmp.height = 1;
      const tCtx = tmp.getContext('2d')!;
      tCtx.fillStyle = bubble.cleanFillColor;
      tCtx.fillRect(0, 0, 1, 1);
      const px = tCtx.getImageData(0, 0, 1, 1).data;
      paintFeatheredSolidFill(outputCtx, bubble.bbox, bubble.shape, [px[0], px[1], px[2]]);
      continue;
    }

    const stats = analyzeBalloonRing(imageData, bubble.bbox, bubble.shape);

    // Floating role explicitly signals unenclosed text over painted/blurred artwork:
    // NEVER fill with solid white — always diffuse cleanly from the 4 edges.
    if (bubble.role === 'floating') {
      paintBilinearDiffusionInpaint(outputCtx, imageData, bubble.bbox);
      continue;
    }

    // Strictly verify a closed bright-white speech balloon across ALL 4 edges before allowing solid white fill.
    // If ANY edge is dark, colorful, or blurred artwork, use Coons 4-edge bilinear diffusion instead.
    const hasClosedWhiteBalloon =
      stats.medianLuminance >= 232 &&
      stats.minEdgeLuminance >= 220 &&
      stats.maxEdgeChroma < 16 &&
      stats.chromaticity < 15 &&
      stats.luminanceVariance < 240 &&
      stats.edgeGradientSpan < 22;

    // B&W halftone screentone texture (monochrome manga balloons)
    const isBwScreentone =
      !hasClosedWhiteBalloon &&
      stats.chromaticity < 15 &&
      stats.maxEdgeChroma < 18 &&
      stats.luminanceVariance > 420 &&
      stats.highFrequencyScore > 20 &&
      stats.cleanSamplePoints.length >= 6;

    if (hasClosedWhiteBalloon) {
      paintFeatheredSolidFill(outputCtx, bubble.bbox, bubble.shape, stats.dominantRgb);
    } else if (isBwScreentone) {
      paintScreentonePatchClone(outputCtx, sourceCanvas, bubble.bbox, bubble.shape, stats);
    } else {
      // Dark, colorful, painted, or blurred background: ALWAYS use Coons bilinear diffusion
      paintBilinearDiffusionInpaint(outputCtx, imageData, bubble.bbox);
    }
  }

  return outputCanvas.toDataURL('image/png');
}
