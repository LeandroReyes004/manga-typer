import type { BoundingBox, MangaBubble } from '../core/types/project-profile';

export interface ImageDataLike {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface BalloonFloodFillResult {
  ok: boolean;
  escaped: boolean;
  roiX: number;
  roiY: number;
  roiW: number;
  roiH: number;
  /** 1 = inside real balloon interior (background + enclosed text strokes + letter holes), 0 = outside/outline */
  fillMask: Uint8Array;
  filledPixels: number;
  boundaryHits: number;
}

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
  /** True when the outer rectangular bbox edges themselves are flat white (safe for feathered fallback if flood escapes) */
  outerRectIsFlatWhite: boolean;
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
  imageData: ImageDataLike,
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
      outerRectIsFlatWhite: true,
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
  const rectTopPts: Array<[number, number]> = [];
  const rectBotPts: Array<[number, number]> = [];
  const rectLeftPts: Array<[number, number]> = [];
  const rectRightPts: Array<[number, number]> = [];

  for (let i = 1; i < steps; i += 1) {
    const f = i / steps;
    rectTopPts.push([bbox.x + bbox.width * f, bbox.y + 2]);
    rectBotPts.push([bbox.x + bbox.width * f, bbox.y + bbox.height - 2]);
    rectLeftPts.push([bbox.x + 2, bbox.y + bbox.height * f]);
    rectRightPts.push([bbox.x + bbox.width - 2, bbox.y + bbox.height * f]);
  }

  const rectEdges = [
    sampleEdgeMean(rectTopPts),
    sampleEdgeMean(rectBotPts),
    sampleEdgeMean(rectLeftPts),
    sampleEdgeMean(rectRightPts),
  ];

  const summarizeEdges = (edgeColors: Array<[number, number, number]>) => {
    let span = 0;
    let minLum = 255;
    let maxChroma = 0;
    for (let a = 0; a < edgeColors.length; a += 1) {
      const lum = rgbLuminance(edgeColors[a][0], edgeColors[a][1], edgeColors[a][2]);
      const chroma =
        Math.max(edgeColors[a][0], edgeColors[a][1], edgeColors[a][2]) -
        Math.min(edgeColors[a][0], edgeColors[a][1], edgeColors[a][2]);
      if (lum < minLum) minLum = lum;
      if (chroma > maxChroma) maxChroma = chroma;

      for (let b = a + 1; b < edgeColors.length; b += 1) {
        const dist = Math.hypot(
          edgeColors[a][0] - edgeColors[b][0],
          edgeColors[a][1] - edgeColors[b][1],
          edgeColors[a][2] - edgeColors[b][2],
        );
        if (dist > span) span = dist;
      }
    }
    return { span, minLum, maxChroma };
  };

  const rectSummary = summarizeEdges(rectEdges);
  const outerRectIsFlatWhite =
    rectSummary.minLum >= 220 && rectSummary.maxChroma < 16 && rectSummary.span < 22;

  // For elliptical/cloud/spiky speech balloons whose bbox wraps the outer outline,
  // the 4 straight rectangle sides fall OUTSIDE the oval (onto dark gutters or painted art).
  // Sample the 4 inner quadrant arcs inside the balloon geometry instead.
  let activeEdges = rectEdges;
  if (shape !== 'rectangle' && shape !== 'caption') {
    const qScale = shape === 'spiky' ? 0.66 : 0.8;
    const quadrantArcs: Array<[number, number]> = [
      [-Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55], // top
      [Math.PI / 2 - 0.55, Math.PI / 2 + 0.55], // bottom
      [Math.PI - 0.55, Math.PI + 0.55], // left
      [-0.55, 0.55], // right
    ];
    activeEdges = quadrantArcs.map(([a0, a1]) => {
      const pts: Array<[number, number]> = [];
      for (let i = 0; i < 9; i += 1) {
        const angle = a0 + (i / 8) * (a1 - a0);
        pts.push([cx + Math.cos(angle) * rx * qScale, cy + Math.sin(angle) * ry * qScale]);
      }
      return sampleEdgeMean(pts);
    });
  }

  const activeSummary = summarizeEdges(activeEdges);
  const edgeGradientSpan = activeSummary.span;
  const minEdgeLuminance = activeSummary.minLum;
  const maxEdgeChroma = activeSummary.maxChroma;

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

  // Preserve the exact sampled balloon background color (never artificially whiten gray balloons).
  // Filter out dark text/border outlier samples if any landed on the sampling ring by taking
  // the median of samples within the upper background cluster.
  const sortedLums = [...lumVals].sort((a, b) => a - b);
  const p75Lum = sortedLums[Math.floor(sortedLums.length * 0.75)];
  const bgR: number[] = [];
  const bgG: number[] = [];
  const bgB: number[] = [];
  for (let i = 0; i < lumVals.length; i += 1) {
    if (lumVals[i] >= p75Lum - 28) {
      bgR.push(rVals[i]);
      bgG.push(gVals[i]);
      bgB.push(bVals[i]);
    }
  }
  const exactR = bgR.length >= 6 ? median(bgR) : medR;
  const exactG = bgG.length >= 6 ? median(bgG) : medG;
  const exactB = bgB.length >= 6 ? median(bgB) : medB;
  const dominantRgb: [number, number, number] = [exactR, exactG, exactB];

  return {
    dominantRgb,
    medianLuminance: rgbLuminance(exactR, exactG, exactB),
    luminanceVariance: variance,
    highFrequencyScore,
    edgeGradientSpan,
    minEdgeLuminance,
    maxEdgeChroma,
    outerRectIsFlatWhite,
    chromaticity,
    cleanSamplePoints,
  };
}

/**
 * Computes a bounded interior flood fill starting from background pixels inside `bbox`.
 *  - Expands outward up to `maxExpandPx` until it hits the real dark balloon outline.
 *  - Fills ALL enclosed text strokes AND enclosed counter-holes inside letters (`O`, `A`, `B`, `D`, `P`, `R`)
 *    via exterior BFS while keeping the black balloon outline untouched.
 *  - Detects color escape (open border, merged neighbor neck, or soft illustrated art without an outline)
 *    so callers can safely abort and fall back.
 */
export function computeBoundedBalloonFloodFill(
  imageData: ImageDataLike,
  bbox: BoundingBox,
  dominantRgb: [number, number, number],
  options?: {
    shape?: MangaBubble['shape'];
    maxExpandPx?: number;
    colorTolerance?: number;
  },
): BalloonFloodFillResult {
  const { width: imgW, height: imgH, data } = imageData;
  const [bgR, bgG, bgB] = dominantRgb;
  const bgLum = rgbLuminance(bgR, bgG, bgB);
  const bgTol = options?.colorTolerance ?? 42; // Manhattan RGB tolerance (~14/ch for JPEG artifacts)
  const minAllowedLum = Math.max(70, bgLum - 38);
  const shape = options?.shape ?? 'ellipse';

  // Generous yet strictly bounded search margin around `bbox` so tight text boxes
  // still reach the real balloon outline without ever flooding an open page.
  const defaultExpand = clamp(Math.round(Math.max(bbox.width, bbox.height) * 0.42), 24, 68);
  const maxExpand = options?.maxExpandPx ?? defaultExpand;

  const roiX = clamp(Math.floor(bbox.x - maxExpand), 0, Math.max(0, imgW - 1));
  const roiY = clamp(Math.floor(bbox.y - maxExpand), 0, Math.max(0, imgH - 1));
  const roiRight = clamp(Math.ceil(bbox.x + bbox.width + maxExpand), 1, imgW);
  const roiBottom = clamp(Math.ceil(bbox.y + bbox.height + maxExpand), 1, imgH);
  const roiW = Math.max(1, roiRight - roiX);
  const roiH = Math.max(1, roiBottom - roiY);
  const totalPx = roiW * roiH;

  const bgMask = new Uint8Array(totalPx);
  const queue = new Int32Array(totalPx);
  let qHead = 0;
  let qTail = 0;

  const matchesBgAt = (lx: number, ly: number): boolean => {
    const off = ((roiY + ly) * imgW + (roiX + lx)) * 4;
    const r = data[off];
    const g = data[off + 1];
    const b = data[off + 2];
    const dist = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
    if (dist > bgTol) return false;
    return rgbLuminance(r, g, b) >= minAllowedLum;
  };

  // Seed BFS strictly inside the inner core of the balloon geometry so rectangular bbox
  // corners NEVER accidentally seed an adjacent overlapping balloon or outer white gutter.
  const cxLocal = bbox.x + bbox.width / 2 - roiX;
  const cyLocal = bbox.y + bbox.height / 2 - roiY;
  const rxSeed = Math.max(4, (bbox.width / 2) * 0.78);
  const rySeed = Math.max(4, (bbox.height / 2) * 0.78);
  const isRectSeed = shape === 'rectangle' || shape === 'caption';

  const seedMinX = clamp(Math.floor(cxLocal - rxSeed), 0, roiW - 1);
  const seedMaxX = clamp(Math.ceil(cxLocal + rxSeed), 0, roiW - 1);
  const seedMinY = clamp(Math.floor(cyLocal - rySeed), 0, roiH - 1);
  const seedMaxY = clamp(Math.ceil(cyLocal + rySeed), 0, roiH - 1);

  for (let ly = seedMinY; ly <= seedMaxY; ly += 1) {
    const rowOff = ly * roiW;
    const ny = (ly - cyLocal) / rySeed;
    for (let lx = seedMinX; lx <= seedMaxX; lx += 1) {
      if (!isRectSeed) {
        const nx = (lx - cxLocal) / rxSeed;
        if (nx * nx + ny * ny > 1.0) continue;
      }
      if (matchesBgAt(lx, ly)) {
        const idx = rowOff + lx;
        bgMask[idx] = 1;
        queue[qTail++] = idx;
      }
    }
  }

  if (qTail < 12) {
    return {
      ok: false,
      escaped: true,
      roiX,
      roiY,
      roiW,
      roiH,
      fillMask: new Uint8Array(0),
      filledPixels: 0,
      boundaryHits: 0,
    };
  }

  // 4-connected BFS outward until dark outline or ROI expansion limit
  let boundaryHits = 0;
  while (qHead < qTail) {
    const idx = queue[qHead++];
    const lx = idx % roiW;
    const ly = (idx - lx) / roiW;

    const hitsLeft = lx === 0 && roiX > 0;
    const hitsRight = lx === roiW - 1 && roiRight < imgW;
    const hitsTop = ly === 0 && roiY > 0;
    const hitsBottom = ly === roiH - 1 && roiBottom < imgH;
    if (hitsLeft || hitsRight || hitsTop || hitsBottom) {
      boundaryHits += 1;
    }

    if (lx > 0) {
      const nIdx = idx - 1;
      if (!bgMask[nIdx] && matchesBgAt(lx - 1, ly)) {
        bgMask[nIdx] = 1;
        queue[qTail++] = nIdx;
      }
    }
    if (lx + 1 < roiW) {
      const nIdx = idx + 1;
      if (!bgMask[nIdx] && matchesBgAt(lx + 1, ly)) {
        bgMask[nIdx] = 1;
        queue[qTail++] = nIdx;
      }
    }
    if (ly > 0) {
      const nIdx = idx - roiW;
      if (!bgMask[nIdx] && matchesBgAt(lx, ly - 1)) {
        bgMask[nIdx] = 1;
        queue[qTail++] = nIdx;
      }
    }
    if (ly + 1 < roiH) {
      const nIdx = idx + roiW;
      if (!bgMask[nIdx] && matchesBgAt(lx, ly + 1)) {
        bgMask[nIdx] = 1;
        queue[qTail++] = nIdx;
      }
    }
  }

  // If background leaked out to the expansion limit (broken outline, open neighbor neck, or soft art), abort safely
  const escapeLimit = Math.max(6, Math.round((roiW + roiH) * 0.03));
  if (boundaryHits > escapeLimit) {
    return {
      ok: false,
      escaped: true,
      roiX,
      roiY,
      roiW,
      roiH,
      fillMask: new Uint8Array(0),
      filledPixels: 0,
      boundaryHits,
    };
  }

  // Step 2: Exterior BFS on non-background pixels starting from ROI perimeter.
  // Any pixel NOT reached from outside is strictly enclosed inside the balloon
  // (balloon background + all enclosed text strokes + all letter counter-holes like O, A, B, D).
  const outside = new Uint8Array(totalPx);
  let outHead = 0;
  let outTail = 0;

  const trySeedOutside = (idx: number) => {
    if (!bgMask[idx] && !outside[idx]) {
      outside[idx] = 1;
      queue[outTail++] = idx;
    }
  };

  for (let lx = 0; lx < roiW; lx += 1) {
    trySeedOutside(lx);
    trySeedOutside((roiH - 1) * roiW + lx);
  }
  for (let ly = 1; ly < roiH - 1; ly += 1) {
    trySeedOutside(ly * roiW);
    trySeedOutside(ly * roiW + (roiW - 1));
  }

  while (outHead < outTail) {
    const idx = queue[outHead++];
    const lx = idx % roiW;
    const ly = (idx - lx) / roiW;

    if (lx > 0) trySeedOutside(idx - 1);
    if (lx + 1 < roiW) trySeedOutside(idx + 1);
    if (ly > 0) trySeedOutside(idx - roiW);
    if (ly + 1 < roiH) trySeedOutside(idx + roiW);
  }

  const fillMask = new Uint8Array(totalPx);
  let filledPixels = 0;
  for (let i = 0; i < totalPx; i += 1) {
    if (!outside[i]) {
      fillMask[i] = 1;
      filledPixels += 1;
    }
  }

  // Sanity guard: fill must cover a meaningful area (not a tiny degenerate pocket)
  const minExpectedPixels = Math.max(24, Math.round(bbox.width * bbox.height * 0.18));
  if (filledPixels < minExpectedPixels) {
    return {
      ok: false,
      escaped: false,
      roiX,
      roiY,
      roiW,
      roiH,
      fillMask: new Uint8Array(0),
      filledPixels,
      boundaryHits,
    };
  }

  return {
    ok: true,
    escaped: false,
    roiX,
    roiY,
    roiW,
    roiH,
    fillMask,
    filledPixels,
    boundaryHits,
  };
}

/**
 * Applies a bounded flood-fill mask directly to a pixel buffer (`ImageDataLike`) using exact RGB.
 * Returns true if applied cleanly; false if caller should fall back to feathered geometry fill.
 */
export function applyBalloonFloodFillToImageData(
  target: ImageDataLike,
  flood: BalloonFloodFillResult,
  rgb: [number, number, number],
): boolean {
  if (!flood.ok || flood.escaped || flood.filledPixels === 0) return false;
  const [r, g, b] = rgb;
  const { width: imgW, data } = target;
  const { roiX, roiY, roiW, roiH, fillMask } = flood;

  for (let ly = 0; ly < roiH; ly += 1) {
    const maskRow = ly * roiW;
    const imgRow = (roiY + ly) * imgW + roiX;
    for (let lx = 0; lx < roiW; lx += 1) {
      if (fillMask[maskRow + lx]) {
        const off = (imgRow + lx) * 4;
        data[off] = r;
        data[off + 1] = g;
        data[off + 2] = b;
        data[off + 3] = 255;
      }
    }
  }
  return true;
}

function paintBoundedFloodFillOnCanvas(
  targetCtx: CanvasRenderingContext2D,
  flood: BalloonFloodFillResult,
  rgb: [number, number, number],
): boolean {
  if (!flood.ok || flood.escaped || flood.filledPixels === 0) return false;
  const { roiX, roiY, roiW, roiH, fillMask } = flood;
  const patch = targetCtx.getImageData(roiX, roiY, roiW, roiH);
  const [r, g, b] = rgb;
  const data = patch.data;
  for (let i = 0; i < fillMask.length; i += 1) {
    if (fillMask[i]) {
      const off = i * 4;
      data[off] = r;
      data[off + 1] = g;
      data[off + 2] = b;
      data[off + 3] = 255;
    }
  }
  targetCtx.putImageData(patch, roiX, roiY);
  return true;
}

/**
 * Samples the true background fill CSS color (`rgb(r,g,b)`) for a speech balloon directly
 * from the base image so live previews before Inpaint match gray/tinted balloons accurately.
 */
export function sampleBalloonFillColorFromImage(
  image: HTMLImageElement,
  bbox: BoundingBox,
  shape: MangaBubble['shape'],
): string {
  const imgW = image.naturalWidth || image.width;
  const imgH = image.naturalHeight || image.height;
  if (!imgW || !imgH) return '#fbfbfb';

  const pad = 6;
  const sx = clamp(Math.floor(bbox.x - pad), 0, Math.max(0, imgW - 1));
  const sy = clamp(Math.floor(bbox.y - pad), 0, Math.max(0, imgH - 1));
  const sw = clamp(Math.ceil(bbox.width + pad * 2), 4, imgW - sx);
  const sh = clamp(Math.ceil(bbox.height + pad * 2), 4, imgH - sy);

  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return '#fbfbfb';
  ctx.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh);
  const imgData = ctx.getImageData(0, 0, sw, sh);
  const localBox: BoundingBox = {
    x: bbox.x - sx,
    y: bbox.y - sy,
    width: bbox.width,
    height: bbox.height,
    rotation: bbox.rotation,
  };
  const stats = analyzeBalloonRing(imgData, localBox, shape);
  return `rgb(${stats.dominantRgb[0]}, ${stats.dominantRgb[1]}, ${stats.dominantRgb[2]})`;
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
  /** Precomputed bounded interior flood fill when a closed flat balloon border is detected */
  floodFill?: BalloonFloodFillResult;
}

/**
 * Classifies a single bubble's background so the hybrid cleaner can decide whether
 * a fast flat-balloon clean (<1 ms) suffices or if AI inpainting (LaMa / AOT)
 * should reconstruct painted/gradient/screentone/SFX regions.
 *
 * Strict protection against soft illustrated art:
 *  - Flat gray balloons (luminance 115..231) are ONLY classified as solid balloons when they are
 *    strictly achromatic, ultra-flat, AND enclosed by a real border (bounded flood fill does NOT escape).
 *    Soft gray/painted artwork without a closed outline always escapes and stays `complex-art`.
 */
export function classifyBalloonForCleaning(
  imageData: ImageDataLike,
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
    stats.minEdgeLuminance >= 218 &&
    stats.maxEdgeChroma < 14 &&
    stats.chromaticity < 12 &&
    stats.luminanceVariance < 240 &&
    stats.edgeGradientSpan < 22;

  if (hasClosedWhiteBalloon) {
    const floodFill = computeBoundedBalloonFloodFill(
      imageData,
      bubble.bbox,
      stats.dominantRgb,
      { shape: bubble.shape },
    );
    // If bounded flood-fill stayed enclosed inside a real border, it's guaranteed to be a flat balloon.
    // If it escaped (e.g. merged balloon neck vs open white mist), only allow feathered fallback when the
    // outer rectangular edges themselves are flat white (never over dark/colored panel artwork).
    if ((floodFill.ok && !floodFill.escaped) || stats.outerRectIsFlatWhite) {
      return { kind: 'white-balloon', stats, floodFill };
    }
  }

  // Flat gray speech/thought balloons (strictly neutral, ultra-low variance, NO gradient)
  // MUST also prove they are enclosed by a real border (non-escaping flood fill) so soft art is NEVER misclassified.
  const isFlatGrayCandidate =
    stats.medianLuminance >= 115 &&
    stats.medianLuminance < 232 &&
    stats.minEdgeLuminance >= 95 &&
    stats.maxEdgeChroma < 10 &&
    stats.chromaticity < 8 &&
    stats.luminanceVariance < 120 &&
    stats.edgeGradientSpan < 12 &&
    stats.highFrequencyScore < 10;

  if (isFlatGrayCandidate) {
    const floodFill = computeBoundedBalloonFloodFill(
      imageData,
      bubble.bbox,
      stats.dominantRgb,
      { shape: bubble.shape },
    );
    if (floodFill.ok && !floodFill.escaped) {
      return { kind: 'white-balloon', stats, floodFill };
    }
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
    const flood =
      classification.floodFill ??
      computeBoundedBalloonFloodFill(imageData, bubble.bbox, classification.stats.dominantRgb, {
        shape: bubble.shape,
      });
    if (paintBoundedFloodFillOnCanvas(outputCtx, flood, classification.stats.dominantRgb)) {
      return 'white-balloon';
    }
    // Safe fallback if the balloon outline is open/broken or merges into a neighbor without a dividing line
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
