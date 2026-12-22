import type { ITextMeasurer, TextMetricsSnapshot } from '../core/types/project-profile';

/**
 * Browser-side implementation of ITextMeasurer using an offscreen HTML5 2D canvas.
 * Keeps DOM APIs cleanly isolated in `src/services` rather than `src/core`.
 */
export class CanvasTextMeasurer implements ITextMeasurer {
  private ctx: CanvasRenderingContext2D | null = null;
  private cache = new Map<string, TextMetricsSnapshot>();

  private getContext(): CanvasRenderingContext2D | null {
    if (this.ctx) return this.ctx;
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    this.ctx = canvas.getContext('2d');
    return this.ctx;
  }

  clearCache(): void {
    this.cache.clear();
  }

  measureText(
    text: string,
    fontFamily: string,
    fontSize: number,
    fontWeight = 400,
    fontStyle: 'normal' | 'italic' = 'normal',
    letterSpacing = 0,
  ): TextMetricsSnapshot {
    if (!text) {
      return { width: 0, ascent: fontSize * 0.8, descent: fontSize * 0.2 };
    }

    const key = `${fontStyle}|${fontWeight}|${fontSize}|${fontFamily}|${letterSpacing}|${text}`;
    const cached = this.cache.get(key);
    if (cached) return cached;

    const ctx = this.getContext();
    if (!ctx) {
      return { width: text.length * fontSize * 0.56, ascent: fontSize * 0.8, descent: fontSize * 0.2 };
    }

    const cssWeight = fontWeight >= 600 ? 'bold' : 'normal';
    const fontStack = fontFamily.includes(',')
      ? fontFamily
      : `"${fontFamily.replace(/^["']|["']$/g, '')}", sans-serif`;
    ctx.font = `${fontStyle} ${cssWeight} ${fontSize}px ${fontStack}`;
    const metrics = ctx.measureText(text);
    // Match Konva.Text._getTextWidth(), which adds `letterSpacing * text.length`
    const tracking = Math.max(0, text.length) * letterSpacing;
    // Account for actual glyph overhang (italic / bold right-bearing) so Konva never wraps the final character
    const glyphSpan =
      typeof metrics.actualBoundingBoxLeft === 'number' &&
      typeof metrics.actualBoundingBoxRight === 'number'
        ? Math.max(metrics.width, Math.abs(metrics.actualBoundingBoxLeft) + metrics.actualBoundingBoxRight)
        : metrics.width;

    const snapshot: TextMetricsSnapshot = {
      width: glyphSpan + tracking,
      ascent: metrics.actualBoundingBoxAscent || fontSize * 0.8,
      descent: metrics.actualBoundingBoxDescent || fontSize * 0.2,
    };

    if (this.cache.size > 4000) {
      this.cache.clear();
    }
    this.cache.set(key, snapshot);
    return snapshot;
  }
}
