import type { RenderedBubblePayload } from '../core/drivers/render-driver';
import type { BoundingBox } from '../core/types/project-profile';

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
 *  - Safe horizontal width (`>= fittedWidth + strokePad + 8`) so Konva never character-splits
 *    or truncates pre-wrapped `typer-core` lines (e.g. `"HUBIERAS SIDO"` -> `"HUBIERAS SID"`).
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
): KonvaTextBoxGeometry {
  const innerOffsetX = layout.innerBox.x - bubbleBox.x;
  const innerOffsetY = layout.innerBox.y - bubbleBox.y;
  const strokePad = Math.max(0, strokeWidth) * 2;
  const renderWidth = Math.max(
    layout.innerBox.width,
    Math.ceil(layout.fittedWidth + strokePad + 8),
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
