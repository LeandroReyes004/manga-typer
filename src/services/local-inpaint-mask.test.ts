import { describe, expect, it } from 'vitest';
import { buildOcrLineBoxesMask } from './local-inpaint-service';

describe('buildOcrLineBoxesMask (frame-safe PP-OCR line masking)', () => {
  it('masks ONLY the interior text lines of a decorated frame (VERITAS), leaving the border 100% untouched', () => {
    const bubble = {
      bbox: { x: 82, y: 815, width: 325, height: 272 },
      role: 'dialogue' as const,
    };
    // Simulated PP-OCR tight line boxes for "VERITAS EMPIRE" / "PALACE, THIRD" / "PALACE"
    const lineBoxes = [
      { x: 148, y: 905, width: 192, height: 26 },
      { x: 156, y: 938, width: 176, height: 26 },
      { x: 198, y: 971, width: 92, height: 26 },
    ];
    const size = 512;
    const cropX = 0;
    const cropY = 650;
    const cropW = 520;
    const cropH = 520;

    const mask = buildOcrLineBoxesMask(lineBoxes, bubble, cropX, cropY, cropW, cropH, size, 10);
    expect(mask).not.toBeNull();

    const atPage = (px: number, py: number) => {
      const mx = Math.round(((px - cropX) / cropW) * size);
      const my = Math.round(((py - cropY) / cropH) * size);
      return mask![my * size + mx];
    };

    // Center of text lines MUST be masked (255)
    expect(atPage(244, 918)).toBe(255);
    expect(atPage(244, 951)).toBe(255);
    expect(atPage(244, 984)).toBe(255);

    // Decorative black border along top/bottom/left/right of VERITAS MUST remain 0 (untouched)
    expect(atPage(244, 820)).toBe(0);
    expect(atPage(244, 1082)).toBe(0);
    expect(atPage(88, 950)).toBe(0);
    expect(atPage(402, 950)).toBe(0);
  });

  it('returns null (triggers safe-skip) if line boxes swallow >78% of a framed box or are empty', () => {
    const bubble = {
      bbox: { x: 100, y: 100, width: 200, height: 200 },
      role: 'dialogue' as const,
    };
    expect(buildOcrLineBoxesMask([], bubble, 0, 0, 400, 400, 512, 10)).toBeNull();

    // Bogus giant box covering the entire frame -> rejected as unsafe
    const giantLine = [{ x: 102, y: 102, width: 196, height: 196 }];
    expect(buildOcrLineBoxesMask(giantLine, bubble, 0, 0, 400, 400, 512, 10)).toBeNull();
  });

  it('ignores thin edge-hugging border sliver detections and keeps valid floating text lines', () => {
    const floatingBubble = {
      bbox: { x: 76, y: 13413, width: 302, height: 86 },
      role: 'floating' as const,
    };
    const floatingLines = [
      { x: 120, y: 13426, width: 215, height: 24 },
      { x: 96, y: 13456, width: 262, height: 24 },
    ];
    const mask = buildOcrLineBoxesMask(
      floatingLines,
      floatingBubble,
      0,
      13250,
      460,
      460,
      512,
      10,
    );
    expect(mask).not.toBeNull();
  });
});
