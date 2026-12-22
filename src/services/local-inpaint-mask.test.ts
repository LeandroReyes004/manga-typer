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

  it('expands adaptively on thick outlined letters (like #12 splash) without touching a surrounding dark frame', () => {
    const size = 512;
    const data = new Uint8ClampedArray(size * size * 4);
    // Fill with purple splash background (140, 100, 195)
    for (let i = 0; i < size * size; i += 1) {
      data[i * 4] = 140;
      data[i * 4 + 1] = 100;
      data[i * 4 + 2] = 195;
      data[i * 4 + 3] = 255;
    }
    const setPx = (x: number, y: number, r: number, g: number, b: number) => {
      const p = (y * size + x) * 4;
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = 255;
    };
    // Draw a black frame border along bbox [100..400, 100..400]
    for (let x = 100; x <= 400; x += 1) {
      for (let t = 0; t < 4; t += 1) {
        setPx(x, 100 + t, 10, 10, 10);
        setPx(x, 397 + t, 10, 10, 10);
      }
    }
    // Draw a thick black outlined glyph protrusion extending 6px past the base DBNet unclip right/top edges
    // DBNet line box = { x: 180, y: 240, width: 120, height: 14 } -> base unclip padX=11 (x=169..311), padY=9 (y=231..263)
    // Put a thick black outline + dot sticking out to x=316, y=227..267
    for (let y = 227; y <= 267; y += 1) {
      for (let x = 172; x <= 316; x += 1) {
        if (y <= 231 || y >= 263 || x >= 311) {
          setPx(x, y, 15, 15, 15);
        }
      }
    }

    const bubble = { bbox: { x: 100, y: 100, width: 300, height: 300 }, role: 'dialogue' as const };
    const lineBoxes = [{ x: 180, y: 240, width: 120, height: 14 }];
    const mask = buildOcrLineBoxesMask(
      lineBoxes,
      bubble,
      0,
      0,
      512,
      512,
      512,
      10,
      { width: 512, height: 512, data },
    );

    expect(mask).not.toBeNull();
    // Adaptive expansion MUST cover the protruding thick black outline at x=316 and y=227/267
    expect(mask![245 * size + 316]).toBe(255);
    expect(mask![227 * size + 240]).toBe(255);
    expect(mask![267 * size + 240]).toBe(255);
    // Decorative black frame at y=101 and y=399 MUST remain 0 (untouched)
    expect(mask![101 * size + 240]).toBe(0);
    expect(mask![399 * size + 240]).toBe(0);
  });
});
