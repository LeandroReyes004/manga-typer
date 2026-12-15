import type { ITextMeasurer } from '../types/project-profile';

export interface LineBreakOptions {
  /** Maximum width for rectangular containers, or base width when lineWidthAt is omitted */
  maxWidth: number;
  /** Optional per-line width function (e.g. chord widths for elliptical speech bubbles) */
  lineWidthAt?: (lineIndex: number, estimatedLineCount: number) => number;
  fontFamily: string;
  fontSize: number;
  fontWeight?: number;
  fontStyle?: 'normal' | 'italic';
  letterSpacing?: number;
  lineHeight: number;
  uppercase?: boolean;
  /** Encourages diamond/oval line balance common in professional manga lettering */
  preferDiamondShape?: boolean;
  /** Avoids leaving a single short orphan word on the last line */
  avoidOrphans?: boolean;
}

export interface LineBreakResult {
  lines: string[];
  lineWidths: number[];
  maxLineWidth: number;
  totalHeight: number;
  hasOrphan: boolean;
  overflowed: boolean;
}

interface Token {
  text: string;
  width: number;
}

const SHORT_ORPHAN_CHAR_LIMIT = 5;

function normalizeText(raw: string, uppercase: boolean): string {
  const cleaned = raw.replace(/\r\n/g, '\n').trim();
  return uppercase ? cleaned.toUpperCase() : cleaned;
}

function splitWordHard(
  word: string,
  maxWidth: number,
  measure: (s: string) => number,
): string[] {
  if (measure(word) <= maxWidth || word.length <= 2) {
    return [word];
  }

  const parts: string[] = [];
  let start = 0;

  while (start < word.length) {
    let end = start + 1;
    while (end < word.length) {
      const candidate = word.slice(start, end + 1) + (end + 1 < word.length ? '-' : '');
      if (measure(candidate) > maxWidth) {
        break;
      }
      end += 1;
    }

    if (end === start) {
      end = start + 1;
    }

    const slice = word.slice(start, end);
    parts.push(end < word.length ? `${slice}-` : slice);
    start = end;
  }

  return parts;
}

function tokenizeParagraph(
  paragraph: string,
  maxWidth: number,
  measure: (s: string) => number,
): Token[] {
  const rawWords = paragraph.split(/\s+/).filter(Boolean);
  const tokens: Token[] = [];

  for (const word of rawWords) {
    const w = measure(word);
    if (w <= maxWidth) {
      tokens.push({ text: word, width: w });
    } else {
      const chunks = splitWordHard(word, maxWidth, measure);
      for (const chunk of chunks) {
        tokens.push({ text: chunk, width: measure(chunk) });
      }
    }
  }

  return tokens;
}

/**
 * Evaluates a candidate line-count partitioning using dynamic programming (Knuth-Plass style)
 * tailored for manga speech bubbles: minimizes raggedness, penalizes orphan final lines,
 * and rewards diamond/oval text silhouettes inside rounded balloons.
 */
function breakParagraphOptimal(
  tokens: Token[],
  spaceWidth: number,
  maxWidth: number,
  lineWidthAt: ((lineIndex: number, lineCount: number) => number) | undefined,
  preferDiamondShape: boolean,
  avoidOrphans: boolean,
): { lines: string[]; overflowed: boolean } {
  const n = tokens.length;
  if (n === 0) {
    return { lines: [''], overflowed: false };
  }
  if (n === 1) {
    const limit = lineWidthAt ? lineWidthAt(0, 1) : maxWidth;
    return {
      lines: [tokens[0].text],
      overflowed: tokens[0].width > limit + 0.5,
    };
  }

  // Precompute prefix sums for O(1) line width queries
  const prefixWidth = new Array<number>(n + 1).fill(0);
  for (let i = 0; i < n; i += 1) {
    prefixWidth[i + 1] = prefixWidth[i] + tokens[i].width;
  }

  const rangeWidth = (i: number, j: number): number => {
    const wordsSum = prefixWidth[j] - prefixWidth[i];
    const spaces = Math.max(0, j - i - 1) * spaceWidth;
    return wordsSum + spaces;
  };

  // Greedy pass to estimate reasonable line counts
  let greedyLines = 1;
  let currentWidth = 0;
  for (let i = 0; i < n; i += 1) {
    const next = currentWidth === 0 ? tokens[i].width : currentWidth + spaceWidth + tokens[i].width;
    if (next > maxWidth && currentWidth > 0) {
      greedyLines += 1;
      currentWidth = tokens[i].width;
    } else {
      currentWidth = next;
    }
  }

  // Try candidate line counts around greedy estimate so per-line chord widths can be exact
  const minK = Math.max(1, greedyLines - 1);
  const maxK = Math.min(n, greedyLines + 3);

  let bestGlobalCost = Number.POSITIVE_INFINITY;
  let bestGlobalBreaks: number[] | null = null;
  let bestGlobalOverflow = true;

  for (let targetLines = minK; targetLines <= maxK; targetLines += 1) {
    // dp[k][j] = min cost to place first j tokens into k lines
    const dp: number[][] = Array.from({ length: targetLines + 1 }, () =>
      new Array<number>(n + 1).fill(Number.POSITIVE_INFINITY),
    );
    const prev: number[][] = Array.from({ length: targetLines + 1 }, () =>
      new Array<number>(n + 1).fill(-1),
    );

    dp[0][0] = 0;

    for (let k = 1; k <= targetLines; k += 1) {
      const lineIdx = k - 1;
      const allowedWidth = Math.max(
        1,
        lineWidthAt ? lineWidthAt(lineIdx, targetLines) : maxWidth,
      );

      // Desired target fill ratio for diamond/oval silhouette
      let targetFill = 0.88;
      if (preferDiamondShape && targetLines >= 3) {
        const norm = (lineIdx + 0.5) / targetLines; // 0..1
        const centerDistance = Math.abs(norm - 0.5) * 2; // 0 at center, 1 at poles
        targetFill = 0.94 - centerDistance * 0.28;
      }
      const idealWidth = allowedWidth * targetFill;

      for (let j = k; j <= n; j += 1) {
        for (let i = k - 1; i < j; i += 1) {
          if (!Number.isFinite(dp[k - 1][i])) continue;

          const w = rangeWidth(i, j);
          const overflow = w > allowedWidth + 0.5;
          if (overflow && targetLines < n) {
            // Heavy overflow penalty so non-overflowing partitions win
            const excessRatio = (w - allowedWidth) / allowedWidth;
            const cost = dp[k - 1][i] + 10000 + excessRatio * excessRatio * 50000;
            if (cost < dp[k][j]) {
              dp[k][j] = cost;
              prev[k][j] = i;
            }
            continue;
          }

          const diff = (idealWidth - w) / allowedWidth;
          let lineCost = diff * diff * 100;

          // Penalize leaving a single orphan word on the last line
          const isLastLine = k === targetLines;
          const wordCount = j - i;
          if (avoidOrphans && isLastLine && targetLines > 1 && wordCount === 1) {
            const wordLen = tokens[i].text.length;
            const isTinyOrphan = wordLen <= SHORT_ORPHAN_CHAR_LIMIT;
            lineCost += isTinyOrphan ? 85 : 38;
          }

          // Slightly discourage single-word first line when multi-line unless diamond needs it
          if (k === 1 && targetLines >= 2 && wordCount === 1 && tokens[i].text.length <= 3) {
            lineCost += 25;
          }

          // Small preference for fewer lines when quality is comparable
          const totalCost = dp[k - 1][i] + lineCost + 3.5;
          if (totalCost < dp[k][j]) {
            dp[k][j] = totalCost;
            prev[k][j] = i;
          }
        }
      }
    }

    if (Number.isFinite(dp[targetLines][n]) && dp[targetLines][n] < bestGlobalCost) {
      // Reconstruct breaks and check real overflow
      const breaks: number[] = [];
      let cur = n;
      let valid = true;
      for (let k = targetLines; k >= 1; k -= 1) {
        const start = prev[k][cur];
        if (start < 0) {
          valid = false;
          break;
        }
        breaks.push(start);
        cur = start;
      }
      if (!valid) continue;
      breaks.reverse();

      let anyOverflow = false;
      for (let idx = 0; idx < breaks.length; idx += 1) {
        const start = breaks[idx];
        const end = idx + 1 < breaks.length ? breaks[idx + 1] : n;
        const allowed = lineWidthAt ? lineWidthAt(idx, breaks.length) : maxWidth;
        if (rangeWidth(start, end) > allowed + 0.5) {
          anyOverflow = true;
          break;
        }
      }

      bestGlobalCost = dp[targetLines][n];
      bestGlobalBreaks = breaks;
      bestGlobalOverflow = anyOverflow;
    }
  }

  if (!bestGlobalBreaks) {
    return {
      lines: [tokens.map((t) => t.text).join(' ')],
      overflowed: true,
    };
  }

  const lines: string[] = [];
  for (let idx = 0; idx < bestGlobalBreaks.length; idx += 1) {
    const start = bestGlobalBreaks[idx];
    const end = idx + 1 < bestGlobalBreaks.length ? bestGlobalBreaks[idx + 1] : n;
    lines.push(
      tokens
        .slice(start, end)
        .map((t) => t.text)
        .join(' '),
    );
  }

  return { lines, overflowed: bestGlobalOverflow };
}

export function detectOrphan(lines: string[]): boolean {
  if (lines.length <= 1) return false;
  const lastLine = lines[lines.length - 1].trim();
  if (!lastLine) return false;
  const words = lastLine.split(/\s+/).filter(Boolean);
  return words.length === 1 && words[0].length <= SHORT_ORPHAN_CHAR_LIMIT;
}

export function breakLines(
  rawText: string,
  measurer: ITextMeasurer,
  options: LineBreakOptions,
): LineBreakResult {
  const {
    maxWidth,
    lineWidthAt,
    fontFamily,
    fontSize,
    fontWeight = 400,
    fontStyle = 'normal',
    letterSpacing = 0,
    lineHeight,
    uppercase = false,
    preferDiamondShape = true,
    avoidOrphans = true,
  } = options;

  const normalized = normalizeText(rawText, uppercase);
  const measure = (text: string): number =>
    measurer.measureText(text, fontFamily, fontSize, fontWeight, fontStyle, letterSpacing)
      .width;

  const lineHeightPx = fontSize * lineHeight;

  if (!normalized) {
    return {
      lines: [''],
      lineWidths: [0],
      maxLineWidth: 0,
      totalHeight: lineHeightPx,
      hasOrphan: false,
      overflowed: false,
    };
  }

  const spaceWidth = measure(' ');
  const paragraphs = normalized.split('\n');
  const allLines: string[] = [];
  let overflowed = false;

  for (const para of paragraphs) {
    if (!para.trim()) {
      allLines.push('');
      continue;
    }

    const tokens = tokenizeParagraph(para, maxWidth, measure);
    const result = breakParagraphOptimal(
      tokens,
      spaceWidth,
      maxWidth,
      paragraphs.length === 1 ? lineWidthAt : undefined,
      preferDiamondShape,
      avoidOrphans,
    );

    allLines.push(...result.lines);
    if (result.overflowed) {
      overflowed = true;
    }
  }

  const lineWidths = allLines.map((line) => measure(line));
  const maxLineWidth = lineWidths.reduce((acc, w) => Math.max(acc, w), 0);

  if (!overflowed) {
    for (let i = 0; i < lineWidths.length; i += 1) {
      const limit = lineWidthAt ? lineWidthAt(i, allLines.length) : maxWidth;
      if (lineWidths[i] > limit + 0.5) {
        overflowed = true;
        break;
      }
    }
  }

  return {
    lines: allLines,
    lineWidths,
    maxLineWidth,
    totalHeight: allLines.length * lineHeightPx,
    hasOrphan: detectOrphan(allLines),
    overflowed,
  };
}
