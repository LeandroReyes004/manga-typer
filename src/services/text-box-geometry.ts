import type { RenderedBubblePayload } from '../core/drivers/render-driver';
import type { BoundingBox } from '../core/types/project-profile';

const GENERIC_CSS_FAMILIES = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-sans-serif',
  'ui-serif',
  'ui-monospace',
]);

function quoteFontFamilyToken(raw: string): string {
  const trimmed = raw.trim().replace(/^["']|["']$/g, '');
  if (!trimmed) return '';
  if (GENERIC_CSS_FAMILIES.has(trimmed.toLowerCase())) {
    return trimmed.toLowerCase();
  }
  return `"${trimmed}"`;
}

/**
 * Builds an identical CSS font-family stack for BOTH `CanvasTextMeasurer` and `Konva.Text`
 * so `autoFitTextToBubble` never measures Arial (`sans-serif`) while Konva draws a wider fallback
 * like `Comic Sans MS` (which previously caused final-character clipping on "SIDO" / "Chapter 77").
 */
export function buildCanvasFontStack(primaryFamily: string, fallbacks: string[] = []): string {
  const tokens: string[] = [];
  const seen = new Set<string>();

  const pushEntry = (entry: string) => {
    for (const part of entry.split(',')) {
      const formatted = quoteFontFamilyToken(part);
      if (!formatted) continue;
      const key = formatted.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        tokens.push(formatted);
      }
    }
  };

  pushEntry(primaryFamily);
  for (const fb of fallbacks) {
    pushEntry(fb);
  }
  if (!seen.has('sans-serif')) {
    tokens.push('sans-serif');
  }
  return tokens.join(', ');
}

export interface KonvaTextBoxGeometry {
  x: number;
  y: number;
  width: number;
  gradientHeight: number;
}

/**
 * Computes local coordinates for `Konva.Text` inside the bubble's rotated `Konva.Group`.
 * Guarantees:
 *  - Exact vertical centering inside `layout.innerBox` without needing a clipping `height` attr.
 *  - Safe horizontal width (`>= max(fittedWidth, konvaNaturalWidth) + strokePad + 8`) so Konva
 *    never character-splits or truncates pre-wrapped `typer-core` lines ("SIDO", "Chapter 77").
 *  - Works identically on screen, with non-zero `bbox.rotation`, and in `exportImage()` PNGs.
 */
export function computeKonvaTextBoxGeometry(
  bubbleBox: BoundingBox,
  layout: Pick<
    RenderedBubblePayload['layout'],
    'innerBox' | 'fittedWidth' | 'fittedHeight' | 'fontSize'
  >,
  textAlign: 'center' | 'left' | 'right',
  strokeWidth = 0,
  konvaNaturalWidth = 0,
): KonvaTextBoxGeometry {
  const innerOffsetX = layout.innerBox.x - bubbleBox.x;
  const innerOffsetY = layout.innerBox.y - bubbleBox.y;
  const strokePad = Math.max(0, strokeWidth) * 2;
  const effectiveLineWidth = Math.max(layout.fittedWidth, konvaNaturalWidth);
  const renderWidth = Math.max(
    layout.innerBox.width,
    Math.ceil(effectiveLineWidth + strokePad + 8),
  );
  const extraW = renderWidth - layout.innerBox.width;
  const x =
    textAlign === 'left'
      ? innerOffsetX
      : textAlign === 'right'
        ? innerOffsetX - extraW
        : innerOffsetX - extraW / 2;
  const y = innerOffsetY + (layout.innerBox.height - layout.fittedHeight) / 2;
  const gradientHeight = Math.max(layout.fontSize, layout.fittedHeight);

  return { x, y, width: renderWidth, gradientHeight };
}
