import type {
  BoundingBox,
  BubbleShape,
  ITextMeasurer,
  MangaBubble,
  TypographyStyle,
} from '../types/project-profile';
import { breakLines } from './line-breaker';

export interface AutoFitOptions {
  /** Convergence precision in pixels for binary search (default 0.5) */
  precision?: number;
  /** Maximum binary search iterations (default 14) */
  maxIterations?: number;
  /** Override resolved font family name (e.g. from FontResolver) */
  resolvedFontFamily?: string;
}

export interface AutoFitResult {
  fontSize: number;
  lineHeightPx: number;
  lines: string[];
  lineWidths: number[];
  fittedWidth: number;
  fittedHeight: number;
  innerBox: BoundingBox;
  overflow: boolean;
  hasOrphan: boolean;
  iterations: number;
  /** Estimated visual fill ratio inside the safe area (0..1+) */
  fillRatio: number;
}

/**
 * Computes the safe inner bounding box accounting for bubble geometry and padding.
 */
export function computeSafeInnerBox(
  bbox: BoundingBox,
  shape: BubbleShape,
  paddingRatio: number,
): BoundingBox {
  const clampedPadding = Math.min(0.38, Math.max(0.02, paddingRatio));

  // Spiky shout bubbles & fluffy clouds need more safety margin around edges
  const shapeInsetBoost =
    shape === 'spiky'
      ? 0.08
      : shape === 'cloud'
        ? 0.06
        : shape === 'ellipse'
          ? 0.02
          : 0;

  const padX = bbox.width * (clampedPadding + shapeInsetBoost);
  const padY = bbox.height * (clampedPadding + shapeInsetBoost);

  const width = Math.max(16, bbox.width - padX * 2);
  const height = Math.max(16, bbox.height - padY * 2);

  return {
    x: bbox.x + (bbox.width - width) / 2,
    y: bbox.y + (bbox.height - height) / 2,
    width,
    height,
    rotation: bbox.rotation ?? 0,
  };
}

/**
 * Returns the horizontal chord width available at a given line index inside
 * elliptical/curved speech bubbles so text hugs the balloon contour.
 */
export function createLineWidthFunction(
  innerBox: BoundingBox,
  shape: BubbleShape,
  lineHeightPx: number,
): ((lineIndex: number, totalLines: number) => number) | undefined {
  if (shape === 'rectangle' || shape === 'caption') {
    return undefined;
  }

  const rx = innerBox.width / 2;
  const ry = innerBox.height / 2;

  return (lineIndex: number, totalLines: number): number => {
    const blockHeight = totalLines * lineHeightPx;
    const topOffset = (innerBox.height - blockHeight) / 2;
    // Measure at the corner of the line furthest from the vertical center
    const lineTopY = topOffset + lineIndex * lineHeightPx;
    const lineBottomY = lineTopY + lineHeightPx;
    const centerY = ry;
    const worstDy = Math.max(Math.abs(lineTopY - centerY), Math.abs(lineBottomY - centerY));

    const normY = Math.min(0.96, worstDy / Math.max(1, ry));
    const ellipseFactor = Math.sqrt(Math.max(0.12, 1 - normY * normY));
    // Spiky balloons taper slightly faster than pure ellipses
    const taper = shape === 'spiky' ? 0.94 : 1.0;

    return Math.max(20, 2 * rx * ellipseFactor * taper);
  };
}

/**
 * Binary-search typography fitting engine.
 * Finds the largest font size within [minFontSize, maxFontSize] that cleanly fits
 * inside the speech bubble's contour while respecting smart line breaks.
 */
export function autoFitTextToBubble(
  bubble: MangaBubble,
  style: TypographyStyle,
  measurer: ITextMeasurer,
  options: AutoFitOptions = {},
): AutoFitResult {
  const precision = options.precision ?? 0.5;
  const maxIterations = options.maxIterations ?? 14;
  const fontFamily = options.resolvedFontFamily ?? style.font.primaryFamily;
  const fontWeight = style.font.weight ?? 400;
  const fontStyle = style.font.style ?? 'normal';

  const innerBox = computeSafeInnerBox(bubble.bbox, bubble.shape, style.paddingRatio);
  const text = bubble.translatedText.trim() || bubble.sourceText.trim();

  const evaluateAt = (fontSize: number) => {
    const lineHeightPx = fontSize * style.lineHeight;
    const lineWidthAt = createLineWidthFunction(innerBox, bubble.shape, lineHeightPx);

    const broken = breakLines(text, measurer, {
      maxWidth: innerBox.width,
      lineWidthAt,
      fontFamily,
      fontSize,
      fontWeight,
      fontStyle,
      letterSpacing: style.letterSpacing,
      lineHeight: style.lineHeight,
      uppercase: style.uppercase,
      preferDiamondShape:
        style.preferDiamondShape ?? (bubble.shape === 'ellipse' || bubble.shape === 'cloud'),
      avoidOrphans: true,
    });

    const fitsHeight = broken.totalHeight <= innerBox.height + 0.5;
    const fitsWidth = !broken.overflowed && broken.maxLineWidth <= innerBox.width + 0.5;

    return {
      broken,
      lineHeightPx,
      fits: fitsHeight && fitsWidth,
    };
  };

  let low = Math.max(6, style.minFontSize);
  let high = Math.max(low, style.maxFontSize);
  let bestFontSize = low;
  let bestEval = evaluateAt(low);
  let iterations = 1;

  // Quick check: if maxFontSize already fits, we can return immediately
  const maxEval = evaluateAt(high);
  iterations += 1;

  if (maxEval.fits) {
    bestFontSize = high;
    bestEval = maxEval;
  } else if (bestEval.fits) {
    // Binary search between low (fits) and high (overflows)
    while (high - low > precision && iterations < maxIterations) {
      const mid = (low + high) / 2;
      const midEval = evaluateAt(mid);
      iterations += 1;

      if (midEval.fits) {
        bestFontSize = mid;
        bestEval = midEval;
        low = mid;
      } else {
        high = mid;
      }
    }
  }

  const fontScale = Math.min(2.0, Math.max(0.5, bubble.fontScale ?? 1.0));
  const scaledTarget = Math.max(6, bestFontSize * fontScale);
  const roundedFontSize = Math.round(scaledTarget * 2) / 2;
  const finalEval =
    Math.abs(roundedFontSize - bestFontSize) > 0.01 ? evaluateAt(roundedFontSize) : bestEval;

  const safeArea = Math.max(1, innerBox.width * innerBox.height);
  const usedArea = finalEval.broken.maxLineWidth * finalEval.broken.totalHeight;

  return {
    fontSize: roundedFontSize,
    lineHeightPx: finalEval.lineHeightPx,
    lines: finalEval.broken.lines,
    lineWidths: finalEval.broken.lineWidths,
    fittedWidth: finalEval.broken.maxLineWidth,
    fittedHeight: finalEval.broken.totalHeight,
    innerBox,
    overflow: !finalEval.fits,
    hasOrphan: finalEval.broken.hasOrphan,
    iterations,
    fillRatio: Math.min(2, usedArea / safeArea),
  };
}
