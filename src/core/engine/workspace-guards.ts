import type { CanvasLayer } from '../types/layers';
import type { BoundingBox, MangaBubble } from '../types/project-profile';
import type { ViewportState } from '../drivers/render-driver';

export interface WorkspaceGuardPage {
  id: string;
  fileName: string;
  isSamplePage?: boolean;
  balloons: MangaBubble[];
  inpaintedImage: string | null;
  layers?: CanvasLayer[];
}

export interface ChapterReplaceRiskSummary {
  shouldConfirm: boolean;
  pageCount: number;
  ownPageCount: number;
  totalBubbles: number;
  hasCleanedImages: boolean;
  hasBrushStrokes: boolean;
}

export interface ScriptImportEntryPreview {
  pageNumber: number;
  fileName?: string;
  bubbleNumber: number;
  bbox?: BoundingBox;
  translatedText?: string;
}

export interface ScriptImportImpactSummary {
  shouldConfirm: boolean;
  existingBubblesUpdatedCount: number;
  existingBubblesWithCoordsCount: number;
  newBubblesCreatedCount: number;
  affectedPagesWithExistingBubbles: number;
  hasCoordinatesInImport: boolean;
}

/**
 * Determines whether replacing the currently open chapter should ask for confirmation first.
 * Rule: ANY chapter with user's own pages (`!page.isSamplePage`) MUST ask for confirmation,
 * even if no bubbles have been created yet. An untouched demo sample page does not prompt,
 * unless the user already edited it (bubbles, cleaning, or brush/clone strokes).
 */
export function assessChapterReplaceRisk(
  pages: WorkspaceGuardPage[],
): ChapterReplaceRiskSummary {
  if (pages.length === 0) {
    return {
      shouldConfirm: false,
      pageCount: 0,
      ownPageCount: 0,
      totalBubbles: 0,
      hasCleanedImages: false,
      hasBrushStrokes: false,
    };
  }

  let ownPageCount = 0;
  let totalBubbles = 0;
  let hasCleanedImages = false;
  let hasBrushStrokes = false;

  for (const page of pages) {
    if (!page.isSamplePage) {
      ownPageCount += 1;
    }
    totalBubbles += page.balloons.length;
    if (page.inpaintedImage) {
      hasCleanedImages = true;
    }
    if (page.layers?.some((l) => l.kind === 'brush' && (l.strokes?.length ?? 0) > 0)) {
      hasBrushStrokes = true;
    }
  }

  const shouldConfirm =
    ownPageCount > 0 || totalBubbles > 0 || hasCleanedImages || hasBrushStrokes;

  return {
    shouldConfirm,
    pageCount: pages.length,
    ownPageCount,
    totalBubbles,
    hasCleanedImages,
    hasBrushStrokes,
  };
}

/**
 * Inspects whether importing a script / coordinates file (`.mtyper-layout.json`, `.csv`, `.txt`)
 * will overwrite or move existing bubbles (matched by order in each page).
 */
export function inspectScriptImportImpact(
  pages: WorkspaceGuardPage[],
  entries: ScriptImportEntryPreview[],
): ScriptImportImpactSummary {
  const fileNameToIndex = new Map<string, number>();
  pages.forEach((p, idx) => {
    const key = p.fileName.trim().toLowerCase();
    if (key && !fileNameToIndex.has(key)) {
      fileNameToIndex.set(key, idx);
    }
  });

  let existingBubblesUpdatedCount = 0;
  let existingBubblesWithCoordsCount = 0;
  let newBubblesCreatedCount = 0;
  let hasCoordinatesInImport = false;
  const affectedExistingPageIndices = new Set<number>();

  for (const entry of entries) {
    if (entry.bbox) {
      hasCoordinatesInImport = true;
    }

    let pageIdx = entry.pageNumber - 1;
    if (entry.fileName) {
      const matched = fileNameToIndex.get(entry.fileName.trim().toLowerCase());
      if (matched !== undefined) {
        pageIdx = matched;
      }
    }

    const page = pages[pageIdx];
    if (!page) continue;

    if (page.balloons.length > 0) {
      affectedExistingPageIndices.add(pageIdx);
    }

    const bubbleIdx = entry.bubbleNumber - 1;
    const existing = page.balloons[bubbleIdx];
    if (existing) {
      existingBubblesUpdatedCount += 1;
      if (entry.bbox) {
        existingBubblesWithCoordsCount += 1;
      }
    } else if (entry.bbox) {
      newBubblesCreatedCount += 1;
    }
  }

  const shouldConfirm =
    existingBubblesUpdatedCount > 0 || affectedExistingPageIndices.size > 0;

  return {
    shouldConfirm,
    existingBubblesUpdatedCount,
    existingBubblesWithCoordsCount,
    newBubblesCreatedCount,
    affectedPagesWithExistingBubbles: affectedExistingPageIndices.size,
    hasCoordinatesInImport,
  };
}

/**
 * Computes a viewport that fits the image width to the canvas container (ideal for tall webtoons).
 * Tall pages start aligned near the top (`topPadding`), while short pages stay vertically centered.
 */
export function computeFitToWidthViewport(
  stageWidth: number,
  stageHeight: number,
  imageWidth: number,
  imageHeight: number,
  paddingX = 32,
  topPadding = 20,
): ViewportState {
  const safeImgW = Math.max(1, imageWidth);
  const safeImgH = Math.max(1, imageHeight);
  const usableWidth = Math.max(80, stageWidth - paddingX * 2);
  const rawScale = usableWidth / safeImgW;
  const scale = Math.min(4, Math.max(0.2, rawScale));
  const offsetX = Math.round((stageWidth - safeImgW * scale) / 2);
  const scaledHeight = safeImgH * scale;
  const offsetY =
    scaledHeight <= stageHeight - topPadding * 2
      ? Math.round((stageHeight - scaledHeight) / 2)
      : topPadding;

  return { scale, offsetX, offsetY };
}
