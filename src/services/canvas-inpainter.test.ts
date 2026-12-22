import { describe, expect, it } from 'vitest';
import type { MangaBubble } from '../core/types/project-profile';
import {
  applyBalloonFloodFillToImageData,
  classifyBalloonForCleaning,
  computeBoundedBalloonFloodFill,
  type ImageDataLike,
} from './canvas-inpainter';

function createBuffer(
  width: number,
  height: number,
  bg: [number, number, number],
): ImageDataLike {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const off = i * 4;
    data[off] = bg[0];
    data[off + 1] = bg[1];
    data[off + 2] = bg[2];
    data[off + 3] = 255;
  }
  return { width, height, data };
}

function getRgb(buf: ImageDataLike, x: number, y: number): [number, number, number] {
  const off = (y * buf.width + x) * 4;
  return [buf.data[off], buf.data[off + 1], buf.data[off + 2]];
}

function setPixel(buf: ImageDataLike, x: number, y: number, rgb: [number, number, number]): void {
  if (x < 0 || y < 0 || x >= buf.width || y >= buf.height) return;
  const off = (y * buf.width + x) * 4;
  buf.data[off] = rgb[0];
  buf.data[off + 1] = rgb[1];
  buf.data[off + 2] = rgb[2];
  buf.data[off + 3] = 255;
}

function drawFilledEllipse(
  buf: ImageDataLike,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  fill: [number, number, number],
  outline: [number, number, number] | null,
  outlineThickness = 3,
): void {
  for (let y = Math.floor(cy - ry - outlineThickness - 1); y <= Math.ceil(cy + ry + outlineThickness + 1); y += 1) {
    for (let x = Math.floor(cx - rx - outlineThickness - 1); x <= Math.ceil(cx + rx + outlineThickness + 1); x += 1) {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      const d = Math.hypot(dx, dy);
      if (d <= 1.0) {
        setPixel(buf, x, y, fill);
      } else if (outline) {
        const dOut = Math.hypot((x - cx) / (rx + outlineThickness), (y - cy) / (ry + outlineThickness));
        if (dOut <= 1.0) {
          setPixel(buf, x, y, outline);
        }
      }
    }
  }
}

/** Draws a hollow square letter "O" (black ring with enclosed white/gray counter-hole in center). */
function drawHollowLetterO(
  buf: ImageDataLike,
  left: number,
  top: number,
  size: number,
  stroke = 3,
  color: [number, number, number] = [15, 15, 15],
): void {
  for (let y = top; y < top + size; y += 1) {
    for (let x = left; x < left + size; x += 1) {
      const onBorder =
        x < left + stroke ||
        x >= left + size - stroke ||
        y < top + stroke ||
        y >= top + size - stroke;
      if (onBorder) {
        setPixel(buf, x, y, color);
      }
    }
  }
}

function makeBubble(
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  role: MangaBubble['role'] = 'dialogue',
): MangaBubble {
  return {
    id,
    bbox: { x, y, width, height, rotation: 0 },
    shape: 'ellipse',
    role,
    sourceText: 'TEST',
    translatedText: 'PRUEBA',
  };
}

describe('bounded balloon flood-fill & gray/art classification', () => {
  it('fills white balloon interior + letter strokes + enclosed "O" hole, reaches text slightly past tight bbox, and stops at black outline', () => {
    // Dark panel artwork outside, closed white speech balloon inside
    const buf = createBuffer(260, 220, [40, 55, 80]);
    drawFilledEllipse(buf, 130, 110, 75, 55, [255, 255, 255], [12, 12, 12], 3);

    // Hollow letter "O" inside center + extra English letter near left edge outside a tight bbox
    drawHollowLetterO(buf, 120, 100, 20, 3, [18, 18, 18]);
    // Extra text stroke at x=68..74, y=104..116 (inside balloon, outside tight bbox x=80..180)
    for (let y = 104; y <= 116; y += 1) {
      for (let x = 68; x <= 74; x += 1) setPixel(buf, x, y, [20, 20, 20]);
    }

    // Tight bbox that missed the left-most English letters inside the balloon
    const bubble = makeBubble('white-1', 80, 72, 100, 76);
    const cls = classifyBalloonForCleaning(buf, bubble);

    expect(cls.kind).toBe('white-balloon');
    expect(cls.stats.dominantRgb).toEqual([255, 255, 255]);
    expect(cls.floodFill?.ok).toBe(true);
    expect(cls.floodFill?.escaped).toBe(false);

    const applied = applyBalloonFloodFillToImageData(buf, cls.floodFill!, cls.stats.dominantRgb);
    expect(applied).toBe(true);

    // Letter "O" stroke AND its enclosed hole are both cleanly white
    expect(getRgb(buf, 121, 101)).toEqual([255, 255, 255]);
    expect(getRgb(buf, 130, 110)).toEqual([255, 255, 255]);
    // Left-edge letter that was outside the tight bbox was ALSO erased!
    expect(getRgb(buf, 71, 110)).toEqual([255, 255, 255]);
    // Black outline at top of ellipse (y = 110 - 55 - 2 = 53) and outer art stay intact
    expect(getRgb(buf, 130, 53)).toEqual([12, 12, 12]);
    expect(getRgb(buf, 10, 10)).toEqual([40, 55, 80]);
  });

  it('fills flat gray balloons (mid-gray 188 & light-gray 240) with their EXACT real gray color, never whitening them', () => {
    for (const grayVal of [188, 240]) {
      const gray: [number, number, number] = [grayVal, grayVal, grayVal];
      const buf = createBuffer(260, 220, [35, 40, 48]);
      drawFilledEllipse(buf, 130, 110, 72, 52, gray, [14, 14, 14], 3);
      drawHollowLetterO(buf, 118, 98, 22, 3, [20, 20, 20]);

      const bubble = makeBubble(`gray-${grayVal}`, 75, 70, 110, 80);
      const cls = classifyBalloonForCleaning(buf, bubble);

      expect(cls.kind).toBe('white-balloon');
      expect(cls.stats.dominantRgb).toEqual(gray);
      expect(cls.floodFill?.ok).toBe(true);

      applyBalloonFloodFillToImageData(buf, cls.floodFill!, cls.stats.dominantRgb);
      // Both erased letter stroke and hole match exact gray RGB (NOT 252,252,252!)
      expect(getRgb(buf, 120, 100)).toEqual(gray);
      expect(getRgb(buf, 129, 109)).toEqual(gray);
      // Black border preserved
      expect(getRgb(buf, 130, 56)).toEqual([14, 14, 14]);
    }
  });

  it('handles overlapping balloons: stops at dividing black outline and aborts safely if neck is open', () => {
    // Case A: Two overlapping balloons separated by a black dividing border
    const bufSeparated = createBuffer(320, 220, [45, 50, 60]);
    // Balloon #2 (right) drawn first with dark text inside
    drawFilledEllipse(bufSeparated, 205, 110, 65, 50, [250, 250, 250], [10, 10, 10], 3);
    drawHollowLetterO(bufSeparated, 205, 100, 18, 3, [15, 15, 15]);
    // Balloon #1 (left) overlaps Balloon #2 WITH its black outline intact on top
    drawFilledEllipse(bufSeparated, 115, 110, 65, 50, [250, 250, 250], [10, 10, 10], 3);
    drawHollowLetterO(bufSeparated, 105, 100, 18, 3, [15, 15, 15]);

    const b1 = makeBubble('overlap-1', 62, 72, 106, 76);
    const cls1 = classifyBalloonForCleaning(bufSeparated, b1);
    expect(cls1.kind).toBe('white-balloon');
    expect(cls1.floodFill?.ok).toBe(true);
    expect(cls1.floodFill?.escaped).toBe(false);

    applyBalloonFloodFillToImageData(bufSeparated, cls1.floodFill!, cls1.stats.dominantRgb);
    // Balloon #1 letter erased, Balloon #2 letter untouched!
    expect(getRgb(bufSeparated, 106, 101)).toEqual([250, 250, 250]);
    expect(getRgb(bufSeparated, 206, 101)).toEqual([15, 15, 15]);

    // Case B: Two merged balloons with NO dividing line (open neck extending past maxExpandPx)
    const bufMerged = createBuffer(360, 220, [45, 50, 60]);
    drawFilledEllipse(bufMerged, 100, 110, 60, 48, [252, 252, 252], [10, 10, 10], 3);
    drawFilledEllipse(bufMerged, 220, 110, 85, 52, [252, 252, 252], [10, 10, 10], 3);
    // Carve open white neck connecting both balloons
    for (let y = 92; y <= 128; y += 1) {
      for (let x = 135; x <= 175; x += 1) setPixel(bufMerged, x, y, [252, 252, 252]);
    }
    drawHollowLetterO(bufMerged, 240, 100, 18, 3, [15, 15, 15]);

    const floodMerged = computeBoundedBalloonFloodFill(
      bufMerged,
      { x: 52, y: 74, width: 96, height: 72 },
      [252, 252, 252],
      { maxExpandPx: 24 },
    );
    // Flood escaped through open neck into neighbor -> must abort (fallback to safe box fill)
    expect(floodMerged.escaped).toBe(true);
    expect(floodMerged.ok).toBe(false);
  });

  it('NEVER misclassifies soft illustrated gray/tinted artwork without a closed outline as a flat gray balloon', () => {
    // Soft gray atmospheric sky/wall (luminance ~168, very low variance & subtle gradient, NO dark outline)
    // A naive luminance >= 110 rule without bounded border verification would wrongly classify this as white-balloon!
    const softGrayArt = createBuffer(300, 240, [168, 169, 170]);
    for (let y = 0; y < 240; y += 1) {
      for (let x = 0; x < 300; x += 1) {
        const delta = Math.round((y / 240) * 6);
        setPixel(softGrayArt, x, y, [165 + delta, 166 + delta, 168 + delta]);
      }
    }
    // Floating dark text over the soft gray art
    drawHollowLetterO(softGrayArt, 140, 110, 20, 3, [20, 20, 20]);

    const bubbleOverSoftArt = makeBubble('art-soft-gray', 100, 80, 100, 80, 'dialogue');
    const clsSoft = classifyBalloonForCleaning(softGrayArt, bubbleOverSoftArt);
    expect(clsSoft.kind).toBe('complex-art');

    // Colored illustrated sky (blue-gray tint) over art
    const blueArt = createBuffer(300, 240, [150, 175, 205]);
    drawHollowLetterO(blueArt, 140, 110, 20, 3, [255, 255, 255]);
    const bubbleOverBlue = makeBubble('art-blue', 100, 80, 100, 80, 'dialogue');
    const clsBlue = classifyBalloonForCleaning(blueArt, bubbleOverBlue);
    expect(clsBlue.kind).toBe('complex-art');
  });

  it('classifies a round white balloon over split black gutter + blue sky as white-balloon when bbox hugs its outer outline (LEADER case)', () => {
    const buf = createBuffer(260, 260, [65, 92, 140]);
    // Top black panel gutter (y < 95)
    for (let y = 0; y < 95; y += 1) {
      for (let x = 0; x < 260; x += 1) setPixel(buf, x, y, [0, 0, 0]);
    }
    // Round white balloon (rgb 245,247,247) straddling the black gutter and blue sky
    drawFilledEllipse(buf, 130, 130, 82, 80, [245, 247, 247], [10, 10, 10], 3);
    drawHollowLetterO(buf, 120, 120, 20, 3, [15, 15, 15]);

    // Auto-detector style bbox hugging the full outer outline (corners lie on pure black + blue sky!)
    const leaderBox = makeBubble('leader-case', 45, 47, 170, 166, 'dialogue');
    const cls = classifyBalloonForCleaning(buf, leaderBox);

    expect(cls.kind).toBe('white-balloon');
    expect(cls.floodFill?.ok).toBe(true);
    expect(cls.floodFill?.escaped).toBe(false);
    expect(cls.stats.dominantRgb).toEqual([245, 247, 247]);

    applyBalloonFloodFillToImageData(buf, cls.floodFill!, cls.stats.dominantRgb);
    // Letter erased with exact balloon color, black outline & outer gutter/sky untouched
    expect(getRgb(buf, 121, 121)).toEqual([245, 247, 247]);
    expect(getRgb(buf, 130, 48)).toEqual([10, 10, 10]);
    expect(getRgb(buf, 50, 52)).toEqual([0, 0, 0]);
    expect(getRgb(buf, 50, 208)).toEqual([65, 92, 140]);
  });
});
