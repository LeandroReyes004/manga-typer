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
 * Fast multi-scale Laplace / Harmonic inward diffusion solver (replaces global Coons cross-projection).
 * Unlike Coons bilinear patches, solving ∇²u = 0 strictly inside the masked box NEVER projects
 * lightning bolts or panel gutters as horizontal/vertical plaid beams across the artwork.
 */
function paintBilinearDiffusionInpaint(
  targetCtx: CanvasRenderingContext2D,
  imageData: ImageData,
  bbox: BoundingBox,
): void {
  const { width: imgW, height: imgH, data } = imageData;
  const { x, y, width, height, rotation = 0 } = bbox;

  // Expand slightly outward (+6px) so letter strokes/glows near the box edge are fully covered
  const expand = clamp(Math.round(Math.min(width, height) * 0.06), 4, 10);
  const bx = clamp(Math.floor(x - expand), 0, imgW - 8);
  const by = clamp(Math.floor(y - expand), 0, imgH - 8);
  const bw = clamp(Math.ceil(width + expand * 2), 8, imgW - bx);
  const bh = clamp(Math.ceil(height + expand * 2), 8, imgH - by);

  // Sample a slightly larger ring around the box for boundary Dirichlet conditions
  const ring = 4;
  const sx = clamp(bx - ring, 0, imgW - 1);
  const sy = clamp(by - ring, 0, imgH - 1);
  const sw = clamp(bw + ring * 2, 10, imgW - sx);
  const sh = clamp(bh + ring * 2, 10, imgH - sy);

  // Solve on a compact grid (max 72px side) for <2ms real-time harmonic diffusion
  const maxGrid = 72;
  const scale = Math.min(1, maxGrid / Math.max(sw, sh));
  const gw = Math.max(12, Math.round(sw * scale));
  const gh = Math.max(12, Math.round(sh * scale));

  const gridR = new Float32Array(gw * gh);
  const gridG = new Float32Array(gw * gh);
  const gridB = new Float32Array(gw * gh);
  const isHole = new Uint8Array(gw * gh);

  const holeMinX = Math.max(2, Math.floor(((bx - sx) / sw) * gw));
  const holeMaxX = Math.min(gw - 3, Math.ceil(((bx + bw - sx) / sw) * gw));
  const holeMinY = Math.max(2, Math.floor(((by - sy) / sh) * gh));
  const holeMaxY = Math.min(gh - 3, Math.ceil(((by + bh - sy) / sh) * gh));

  // Initialize boundary pixels from raw image; compute boundary mean to seed interior
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let bCount = 0;

  for (let gy = 0; gy < gh; gy += 1) {
    const srcY = clamp(Math.round(sy + (gy / Math.max(1, gh - 1)) * (sh - 1)), 0, imgH - 1);
    for (let gx = 0; gx < gw; gx += 1) {
      const idx = gy * gw + gx;
      const inside = gx >= holeMinX && gx <= holeMaxX && gy >= holeMinY && gy <= holeMaxY;
      if (inside) {
        isHole[idx] = 1;
      } else {
        const srcX = clamp(Math.round(sx + (gx / Math.max(1, gw - 1)) * (sw - 1)), 0, imgW - 1);
        const off = (srcY * imgW + srcX) * 4;
        gridR[idx] = data[off];
        gridG[idx] = data[off + 1];
        gridB[idx] = data[off + 2];
        sumR += data[off];
        sumG += data[off + 1];
        sumB += data[off + 2];
        bCount += 1;
      }
    }
  }

  const meanR = bCount > 0 ? sumR / bCount : 30;
  const meanG = bCount > 0 ? sumG / bCount : 30;
  const meanB = bCount > 0 ? sumB / bCount : 35;

  for (let i = 0; i < gw * gh; i += 1) {
    if (isHole[i]) {
      gridR[i] = meanR;
      gridG[i] = meanG;
      gridB[i] = meanB;
    }
  }

  // Gauss-Seidel SOR (Successive Over-Relaxation, ω = 1.65) converges smoothly in ~60 sweeps
  const omega = 1.65;
  const iterations = 64;
  for (let iter = 0; iter < iterations; iter += 1) {
    for (let gy = holeMinY; gy <= holeMaxY; gy += 1) {
      const row = gy * gw;
      for (let gx = holeMinX; gx <= holeMaxX; gx += 1) {
        const idx = row + gx;
        const avgR = (gridR[idx - 1] + gridR[idx + 1] + gridR[idx - gw] + gridR[idx + gw]) * 0.25;
        const avgG = (gridG[idx - 1] + gridG[idx + 1] + gridG[idx - gw] + gridG[idx + gw]) * 0.25;
        const avgB = (gridB[idx - 1] + gridB[idx + 1] + gridB[idx - gw] + gridB[idx + gw]) * 0.25;
        gridR[idx] += omega * (avgR - gridR[idx]);
        gridG[idx] += omega * (avgG - gridG[idx]);
        gridB[idx] += omega * (avgB - gridB[idx]);
      }
    }
  }

  const smallCanvas = document.createElement('canvas');
  smallCanvas.width = gw;
  smallCanvas.height = gh;
  const smallCtx = smallCanvas.getContext('2d');
  if (!smallCtx) return;

  const solvedImg = smallCtx.createImageData(gw, gh);
  for (let i = 0; i < gw * gh; i += 1) {
    const p = i * 4;
    solvedImg.data[p] = clamp(Math.round(gridR[i]), 0, 255);
    solvedImg.data[p + 1] = clamp(Math.round(gridG[i]), 0, 255);
    solvedImg.data[p + 2] = clamp(Math.round(gridB[i]), 0, 255);
    solvedImg.data[p + 3] = 255;
  }
  smallCtx.putImageData(solvedImg, 0, 0);

  // Upscale smoothly and composite with a soft rounded-rect mask over the expanded box
  const upscaled = document.createElement('canvas');
  upscaled.width = sw;
  upscaled.height = sh;
  const upCtx = upscaled.getContext('2d');
  if (!upCtx) return;
  upCtx.imageSmoothingEnabled = true;
  upCtx.imageSmoothingQuality = 'high';
  upCtx.drawImage(smallCanvas, 0, 0, gw, gh, 0, 0, sw, sh);

  const masked = document.createElement('canvas');
  masked.width = sw;
  masked.height = sh;
  const mCtx = masked.getContext('2d');
  if (!mCtx) return;

  const rx = bx - sx;
  const ry = by - sy;
  const cornerR = Math.min(18, Math.min(bw, bh) * 0.25);

  mCtx.save();
  mCtx.fillStyle = '#ffffff';
  mCtx.filter = 'blur(3px)';
  mCtx.beginPath();
  mCtx.roundRect(rx, ry, bw, bh, cornerR);
  mCtx.fill();
  mCtx.restore();

  mCtx.globalCompositeOperation = 'source-in';
  mCtx.drawImage(upscaled, 0, 0);

  const cx = x + width / 2;
  const cy = y + height / 2;
  targetCtx.save();
  if (rotation) {
    targetCtx.translate(cx, cy);
    targetCtx.rotate((rotation * Math.PI) / 180);
    targetCtx.translate(-cx, -cy);
  }
  targetCtx.drawImage(masked, sx, sy, sw, sh);
  targetCtx.restore();
}

/**
 * Draws a crisp opaque interior core + subtle edge feather inside traditional flat white speech balloons
 * so zero grey ghost letters remain near the inner border while preserving the black balloon outline.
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
  const fillColor = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;

  targetCtx.save();
  if (rotation) {
    targetCtx.translate(cx, cy);
    targetCtx.rotate((rotation * Math.PI) / 180);
    targetCtx.translate(-cx, -cy);
  }

  targetCtx.fillStyle = fillColor;

  if (shape === 'rectangle' || shape === 'caption') {
    const padX = width * 0.045;
    const padY = height * 0.045;
    // 1. Subtle feathered outer halo
    targetCtx.save();
    targetCtx.filter = 'blur(2px)';
    targetCtx.fillRect(
      x + padX,
      y + padY,
      Math.max(4, width - padX * 2),
      Math.max(4, height - padY * 2),
    );
    targetCtx.restore();
    // 2. 100% opaque crisp inner core (eliminates faint ghost letters)
    targetCtx.fillRect(
      x + padX + 1.5,
      y + padY + 1.5,
      Math.max(4, width - (padX + 1.5) * 2),
      Math.max(4, height - (padY + 1.5) * 2),
    );
  } else {
    const scale = shape === 'spiky' ? 0.78 : shape === 'cloud' ? 0.86 : 0.91;
    const radX = Math.max(4, (width / 2) * scale);
    const radY = Math.max(4, (height / 2) * scale);

    // 1. Subtle 2px feathered edge
    targetCtx.save();
    targetCtx.filter = 'blur(2px)';
    targetCtx.beginPath();
    targetCtx.ellipse(cx, cy, radX, radY, 0, 0, Math.PI * 2);
    targetCtx.fill();
    targetCtx.restore();

    // 2. 100% opaque inner core so edge text never bleeds through
    targetCtx.beginPath();
    targetCtx.ellipse(
      cx,
      cy,
      Math.max(3, radX - 2),
      Math.max(3, radY - 2),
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

export type BalloonCleaningKind = 'explicit-fill' | 'white-balloon' | 'screentone' | 'complex-art';

export interface BalloonClassification {
  kind: BalloonCleaningKind;
  stats: RingStats;
}

/**
 * Classifies a single bubble's background so the hybrid cleaner can decide whether
 * an instant feathered white fill (<1 ms) suffices or if AI inpainting (MI-GAN / LaMa)
 * should reconstruct painted/gradient/screentone/SFX regions.
 */
export function classifyBalloonForCleaning(
  imageData: ImageData,
  bubble: MangaBubble,
): BalloonClassification {
  const stats = analyzeBalloonRing(imageData, bubble.bbox, bubble.shape);

  if (bubble.cleanFillColor) {
    return { kind: 'explicit-fill', stats };
  }

  if (bubble.role === 'floating' || bubble.role === 'sfx') {
    return { kind: 'complex-art', stats };
  }

  const hasClosedWhiteBalloon =
    stats.medianLuminance >= 232 &&
    stats.minEdgeLuminance >= 220 &&
    stats.maxEdgeChroma < 16 &&
    stats.chromaticity < 15 &&
    stats.luminanceVariance < 240 &&
    stats.edgeGradientSpan < 22;

  if (hasClosedWhiteBalloon) {
    return { kind: 'white-balloon', stats };
  }

  const isBwScreentone =
    stats.chromaticity < 15 &&
    stats.maxEdgeChroma < 18 &&
    stats.luminanceVariance > 420 &&
    stats.highFrequencyScore > 20 &&
    stats.cleanSamplePoints.length >= 6;

  if (isBwScreentone) {
    return { kind: 'screentone', stats };
  }

  return { kind: 'complex-art', stats };
}

/**
 * Applies the fast pure-Canvas cleaning strategy to a single bubble on `outputCtx`.
 */
export function cleanSingleBubbleOnCanvas(
  outputCtx: CanvasRenderingContext2D,
  sourceCanvas: HTMLCanvasElement,
  imageData: ImageData,
  bubble: MangaBubble,
  precomputed?: BalloonClassification,
): BalloonCleaningKind {
  const classification = precomputed ?? classifyBalloonForCleaning(imageData, bubble);

  if (classification.kind === 'explicit-fill' && bubble.cleanFillColor) {
    const tmp = document.createElement('canvas');
    tmp.width = 1;
    tmp.height = 1;
    const tCtx = tmp.getContext('2d')!;
    tCtx.fillStyle = bubble.cleanFillColor;
    tCtx.fillRect(0, 0, 1, 1);
    const px = tCtx.getImageData(0, 0, 1, 1).data;
    paintFeatheredSolidFill(outputCtx, bubble.bbox, bubble.shape, [px[0], px[1], px[2]]);
    return 'explicit-fill';
  }

  if (classification.kind === 'white-balloon') {
    paintFeatheredSolidFill(
      outputCtx,
      bubble.bbox,
      bubble.shape,
      classification.stats.dominantRgb,
    );
    return 'white-balloon';
  }

  if (classification.kind === 'screentone') {
    paintScreentonePatchClone(
      outputCtx,
      sourceCanvas,
      bubble.bbox,
      bubble.shape,
      classification.stats,
    );
    return 'screentone';
  }

  paintBilinearDiffusionInpaint(outputCtx, imageData, bubble.bbox);
  return 'complex-art';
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
    cleanSingleBubbleOnCanvas(outputCtx, sourceCanvas, imageData, bubble);
  }

  return outputCanvas.toDataURL('image/png');
}
