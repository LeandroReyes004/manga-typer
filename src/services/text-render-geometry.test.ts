import { describe, expect, it } from 'vitest';
import { computeKonvaTextBoxGeometry } from './text-box-geometry';

describe('Konva text layout geometry (anti-clipping & centering)', () => {
  it('expands width safely when fittedWidth + stroke exceeds innerBox so Konva never splits the final letter', () => {
    const bubbleBox = { x: 100, y: 200, width: 160, height: 120, rotation: 0 };
    const layout = {
      innerBox: { x: 116, y: 212, width: 128, height: 96, rotation: 0 },
      fittedWidth: 129.4, // 1.4px wider than innerBox (e.g. "HUBIERAS SIDO" + tracking)
      fittedHeight: 48,
      fontSize: 16,
    };

    const geom = computeKonvaTextBoxGeometry(bubbleBox, layout, 'center', 2);

    // Width strictly exceeds fittedWidth + 2*strokeWidth so Konva._setTextData never splits characters
    expect(geom.width).toBeGreaterThanOrEqual(layout.fittedWidth + 4 + 8);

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
