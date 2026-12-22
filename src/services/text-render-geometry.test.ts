import { describe, expect, it } from 'vitest';
import { buildCanvasFontStack, computeKonvaTextBoxGeometry } from './text-box-geometry';

describe('Konva text layout geometry (anti-clipping & centering)', () => {
  it('builds a unified font stack for both CanvasTextMeasurer and Konva without duplicate quoting', () => {
    const stack = buildCanvasFontStack('CC Wild Words', ['Comic Neue', 'Comic Sans MS', 'sans-serif']);
    expect(stack).toBe('"CC Wild Words", "Comic Neue", "Comic Sans MS", sans-serif');
    // Idempotent when already a full stack
    expect(buildCanvasFontStack(stack, ['Comic Sans MS'])).toBe(stack);
  });

  it('expands width safely when fittedWidth or konvaNaturalWidth exceeds innerBox so "SIDO" / "Chapter 77" never clip', () => {
    const bubbleBox = { x: 100, y: 200, width: 160, height: 120, rotation: 0 };
    const layout = {
      innerBox: { x: 116, y: 212, width: 128, height: 96, rotation: 0 },
      fittedWidth: 124, // CanvasTextMeasurer predicted 124px
      fittedHeight: 48,
      fontSize: 16,
    };

    // Even if Konva renders a wider fallback font (149px for "Chapter 77"), safe width covers Konva's actual width
    const geom = computeKonvaTextBoxGeometry(bubbleBox, layout, 'center', 2, 149);

    expect(geom.width).toBeGreaterThanOrEqual(149 + 4 + 8);

    // Horizontal center stays aligned with innerBox center inside the bubble group
    const innerCenterX = layout.innerBox.x - bubbleBox.x + layout.innerBox.width / 2;
    expect(geom.x + geom.width / 2).toBeCloseTo(innerCenterX, 4);

    // Vertical center stays exact without relying on Konva height clipping
    const innerCenterY = layout.innerBox.y - bubbleBox.y + layout.innerBox.height / 2;
    expect(geom.y + layout.fittedHeight / 2).toBeCloseTo(innerCenterY, 4);
  });

  it('preserves local centering for rotated bubbles and left/right alignments', () => {
    const bubbleBox = { x: 50, y: 80, width: 200, height: 100, rotation: -18 };
    const layout = {
      innerBox: { x: 70, y: 92, width: 160, height: 76, rotation: -18 },
      fittedWidth: 120,
      fittedHeight: 36,
      fontSize: 18,
    };

    const centered = computeKonvaTextBoxGeometry(bubbleBox, layout, 'center', 0);
    expect(centered.width).toBe(160);
    expect(centered.x).toBe(20);
    expect(centered.y).toBe(12 + (76 - 36) / 2); // 32 -> exact vertical center in rotated local space

    const left = computeKonvaTextBoxGeometry(
      bubbleBox,
      { ...layout, fittedWidth: 170 },
      'left',
      0,
    );
    expect(left.x).toBe(20);
    expect(left.width).toBe(178);

    const right = computeKonvaTextBoxGeometry(
      bubbleBox,
      { ...layout, fittedWidth: 170 },
      'right',
      0,
    );
    expect(right.x + right.width).toBe(20 + 160);
  });
});
