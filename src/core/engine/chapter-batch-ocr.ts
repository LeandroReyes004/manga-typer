import type { BoundingBox, MangaBubble } from '../types/project-profile';

export type PageOcrReadStatus = 'unread' | 'done' | 'failed';

export type ChapterBatchReadMode =
  | 'unread-empty'
  | 'retry-failed'
  | 'complete-partial'
  | 'single-reread';

export interface BatchReadablePage {
  id: string;
  fileName: string;
  balloons: MangaBubble[];
  ocrReadStatus?: PageOcrReadStatus;
  ocrReadError?: string;
}

export interface ChapterPageClassification {
  /** Pages never read yet and currently empty (default targets for batch chapter read) */
  unreadEmptyIds: string[];
  /** Pages that already have bubbles (manual/imported) but were never auto-detected to completion */
  partialManualIds: string[];
  /** Pages that failed during a previous batch read */
  failedIds: string[];
  /** Pages marked read (`done`) that ended up with 0 bubbles (worth quick visual review) */
  doneZeroBubbleIds: string[];
  /** Pages marked read (`done`) with at least 1 bubble */
  doneWithBubblesCount: number;
}

export interface ChapterBatchProgress {
  currentPageNumber: number;
  totalPages: number;
  processedInRun: number;
  targetCountInRun: number;
  fileName: string;
  readCount: number;
  skippedCount: number;
  failedCount: number;
  cancelling: boolean;
  percent: number;
}

export interface ChapterBatchFailureItem {
  pageId: string;
  pageIndex: number;
  fileName: string;
  error: string;
}

export interface ChapterBatchPageRef {
  pageId: string;
  pageIndex: number;
  fileName: string;
  bubbleCount: number;
}

export interface ChapterBatchRunSummary {
  mode: ChapterBatchReadMode;
  totalPages: number;
  newlyReadCount: number;
  skippedCount: number;
  failedPages: ChapterBatchFailureItem[];
  partialManualPages: ChapterBatchPageRef[];
  zeroBubblePages: ChapterBatchPageRef[];
  cancelled: boolean;
  abortedByChapterChange: boolean;
}

function boxArea(b: BoundingBox): number {
  return Math.max(0, b.width) * Math.max(0, b.height);
}

function intersectionArea(a: BoundingBox, b: BoundingBox): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  if (x2 <= x1 || y2 <= y1) return 0;
  return (x2 - x1) * (y2 - y1);
}

/**
 * Returns true if two bubble bounding boxes substantially overlap (same speech bubble / text block).
 */
export function areBubblesOverlapping(a: BoundingBox, b: BoundingBox): boolean {
  const inter = intersectionArea(a, b);
  if (inter <= 0) return false;
  const areaA = boxArea(a);
  const areaB = boxArea(b);
  const minArea = Math.min(areaA, areaB);
  const unionArea = areaA + areaB - inter;
  const iou = unionArea > 0 ? inter / unionArea : 0;
  const overlapMin = minArea > 0 ? inter / minArea : 0;
  return iou >= 0.3 || overlapMin >= 0.45;
}

/**
 * Additive, non-destructive bubble merge:
 * - Preserves EVERY existing bubble untouched (including manual, locked, translated, or concurrently edited bubbles).
 * - Appends ONLY newly detected bubbles that do not overlap any existing bubble.
 */
export function mergeDetectedBubblesPreservingExisting(
  existingBubbles: MangaBubble[],
  detectedBubbles: MangaBubble[],
): { merged: MangaBubble[]; addedCount: number; deduplicatedCount: number } {
  if (existingBubbles.length === 0) {
    return {
      merged: detectedBubbles.map((b) => ({ ...b })),
      addedCount: detectedBubbles.length,
      deduplicatedCount: 0,
    };
  }

  const merged: MangaBubble[] = [...existingBubbles];
  let addedCount = 0;
  let deduplicatedCount = 0;

  for (const candidate of detectedBubbles) {
    const overlapsExisting = merged.some((existing) =>
      areBubblesOverlapping(existing.bbox, candidate.bbox),
    );
    if (overlapsExisting) {
      deduplicatedCount += 1;
      continue;
    }
    merged.push({ ...candidate });
    addedCount += 1;
  }

  return { merged, addedCount, deduplicatedCount };
}

/**
 * Classifies all pages of the open chapter without any fixed page limit:
 * - Pages with existing bubbles whose `ocrReadStatus !== 'done'` are NEVER treated as read;
 *   they are flagged as `partialManualIds` so the user can choose to read only what is missing.
 */
export function classifyChapterPagesForBatchRead(
  pages: BatchReadablePage[],
): ChapterPageClassification {
  const unreadEmptyIds: string[] = [];
  const partialManualIds: string[] = [];
  const failedIds: string[] = [];
  const doneZeroBubbleIds: string[] = [];
  let doneWithBubblesCount = 0;

  for (const page of pages) {
    const status = page.ocrReadStatus ?? 'unread';
    if (status === 'done') {
      if (page.balloons.length === 0) {
        doneZeroBubbleIds.push(page.id);
      } else {
        doneWithBubblesCount += 1;
      }
      continue;
    }

    if (status === 'failed') {
      failedIds.push(page.id);
      continue;
    }

    // status === 'unread'
    if (page.balloons.length > 0) {
      partialManualIds.push(page.id);
    } else {
      unreadEmptyIds.push(page.id);
    }
  }

  return {
    unreadEmptyIds,
    partialManualIds,
    failedIds,
    doneZeroBubbleIds,
    doneWithBubblesCount,
  };
}

export function buildChapterReadAuditSummary<TPage extends BatchReadablePage>(
  pages: TPage[],
  runMeta: {
    mode: ChapterBatchReadMode;
    newlyReadCount: number;
    skippedCount: number;
    cancelled: boolean;
    abortedByChapterChange: boolean;
  },
): ChapterBatchRunSummary {
  const failedPages: ChapterBatchFailureItem[] = [];
  const partialManualPages: ChapterBatchPageRef[] = [];
  const zeroBubblePages: ChapterBatchPageRef[] = [];

  pages.forEach((page, idx) => {
    const status = page.ocrReadStatus ?? 'unread';
    if (status === 'failed') {
      failedPages.push({
        pageId: page.id,
        pageIndex: idx,
        fileName: page.fileName,
        error: page.ocrReadError || 'Error desconocido al leer la página',
      });
    } else if (status === 'done' && page.balloons.length === 0) {
      zeroBubblePages.push({
        pageId: page.id,
        pageIndex: idx,
        fileName: page.fileName,
        bubbleCount: 0,
      });
    } else if (status === 'unread' && page.balloons.length > 0) {
      partialManualPages.push({
        pageId: page.id,
        pageIndex: idx,
        fileName: page.fileName,
        bubbleCount: page.balloons.length,
      });
    }
  });

  return {
    mode: runMeta.mode,
    totalPages: pages.length,
    newlyReadCount: runMeta.newlyReadCount,
    skippedCount: runMeta.skippedCount,
    failedPages,
    partialManualPages,
    zeroBubblePages,
    cancelled: runMeta.cancelled,
    abortedByChapterChange: runMeta.abortedByChapterChange,
  };
}

export interface RunChapterBatchReadOptions<TPage extends BatchReadablePage, TImg> {
  mode: ChapterBatchReadMode;
  /** Optional explicit page IDs (e.g. for `single-reread` or retrying specific pages) */
  targetPageIds?: string[];
  /** Always returns the live current pages array of the open chapter */
  getLatestPages: () => TPage[];
  /** Returns true only while the exact same chapter is still open (guards against chapter switch/close) */
  isChapterActive: () => boolean;
  /** Returns true when user requested cancellation */
  isCancelled: () => boolean;
  /** Loads ONLY one page's image into memory */
  loadPageImage: (page: TPage) => Promise<TImg>;
  /** Releases that single page's image reference immediately after detection */
  releasePageImage?: (img: TImg) => void;
  /** Runs local detector + OCR on that single page */
  detectPage: (img: TImg, page: TPage) => Promise<{ bubbles: MangaBubble[]; skippedWatermarks?: number }>;
  /**
   * Commits merged bubbles + read status onto the LIVE page state (never overwriting concurrent user edits).
   * Must return the updated full chapter pages snapshot (or null if chapter changed).
   */
  applyPageOutcome: (
    pageId: string,
    outcome:
      | { ok: true; detectedBubbles: MangaBubble[] }
      | { ok: false; error: string },
  ) => TPage[] | null;
  /** Persists the updated chapter immediately after EACH page so progress survives cancel or crash */
  saveChapterAfterPage: (pagesSnapshot: TPage[]) => Promise<void>;
  onProgress?: (progress: ChapterBatchProgress) => void;
}

/**
 * Pure, sequential 1-page-at-a-time chapter detector/OCR runner:
 * - Never decodes more than 1 page image in memory at once.
 * - Never repeats already-read pages (unless explicitly re-read).
 * - Never overwrites concurrent user edits (even on the page currently being detected).
 * - Saves immediately after each page so Cancel or app close resumes cleanly.
 * - Immediately aborts without writing if the user switches or closes the chapter.
 */
export async function runChapterBatchRead<TPage extends BatchReadablePage, TImg>(
  options: RunChapterBatchReadOptions<TPage, TImg>,
): Promise<ChapterBatchRunSummary> {
  const {
    mode,
    targetPageIds,
    getLatestPages,
    isChapterActive,
    isCancelled,
    loadPageImage,
    releasePageImage,
    detectPage,
    applyPageOutcome,
    saveChapterAfterPage,
    onProgress,
  } = options;

  const initialPages = getLatestPages();
  const classification = classifyChapterPagesForBatchRead(initialPages);

  let queueIds: string[];
  if (targetPageIds && targetPageIds.length > 0) {
    const allowed = new Set(targetPageIds);
    queueIds = initialPages.filter((p) => allowed.has(p.id)).map((p) => p.id);
  } else if (mode === 'retry-failed') {
    queueIds = classification.failedIds;
  } else if (mode === 'complete-partial') {
    queueIds = classification.partialManualIds;
  } else if (mode === 'single-reread') {
    queueIds = [];
  } else {
    // Default 'unread-empty': process unread empty pages + previously failed pages (never repeat 'done', never touch partial manual pages automatically)
    const targetSet = new Set([...classification.unreadEmptyIds, ...classification.failedIds]);
    queueIds = initialPages.filter((p) => targetSet.has(p.id)).map((p) => p.id);
  }

  const totalPages = initialPages.length;
  const skippedCount = Math.max(0, totalPages - queueIds.length);
  let newlyReadCount = 0;
  let failedInRun = 0;
  let cancelled = false;
  let abortedByChapterChange = false;

  for (let qIdx = 0; qIdx < queueIds.length; qIdx += 1) {
    if (!isChapterActive()) {
      abortedByChapterChange = true;
      break;
    }
    if (isCancelled()) {
      cancelled = true;
      break;
    }

    const pageId = queueIds[qIdx];
    const livePagesBefore = getLatestPages();
    const pageIndex = livePagesBefore.findIndex((p) => p.id === pageId);
    if (pageIndex === -1) {
      // Page was removed by user while reading; skip cleanly
      continue;
    }
    const livePage = livePagesBefore[pageIndex];

    // If user already marked/read this page while batch was running, skip it (unless explicit single-reread)
    if (mode !== 'single-reread' && livePage.ocrReadStatus === 'done') {
      continue;
    }

    onProgress?.({
      currentPageNumber: pageIndex + 1,
      totalPages: livePagesBefore.length,
      processedInRun: qIdx,
      targetCountInRun: queueIds.length,
      fileName: livePage.fileName,
      readCount: newlyReadCount,
      skippedCount,
      failedCount: failedInRun,
      cancelling: isCancelled(),
      percent: Math.round((qIdx / Math.max(1, queueIds.length)) * 100),
    });

    let loadedImage: TImg | null = null;
    try {
      loadedImage = await loadPageImage(livePage);
      if (!isChapterActive()) {
        abortedByChapterChange = true;
        break;
      }

      const detected = await detectPage(loadedImage, livePage);

      // Re-check chapter identity BEFORE writing anything!
      if (!isChapterActive()) {
        abortedByChapterChange = true;
        break;
      }

      const updatedSnapshot = applyPageOutcome(pageId, {
        ok: true,
        detectedBubbles: detected.bubbles,
      });

      if (!updatedSnapshot || !isChapterActive()) {
        abortedByChapterChange = true;
        break;
      }

      await saveChapterAfterPage(updatedSnapshot);
      newlyReadCount += 1;
    } catch (err) {
      if (!isChapterActive()) {
        abortedByChapterChange = true;
        break;
      }
      const message =
        err instanceof Error ? err.message : 'Error inesperado al detectar/leer la página';
      const updatedSnapshot = applyPageOutcome(pageId, { ok: false, error: message });
      if (updatedSnapshot && isChapterActive()) {
        await saveChapterAfterPage(updatedSnapshot);
      }
      failedInRun += 1;
    } finally {
      if (loadedImage !== null) {
        releasePageImage?.(loadedImage);
        loadedImage = null;
      }
    }

    if (!isChapterActive()) {
      abortedByChapterChange = true;
      break;
    }

    const latestAfter = getLatestPages();
    onProgress?.({
      currentPageNumber: Math.min(pageIndex + 1, latestAfter.length),
      totalPages: latestAfter.length,
      processedInRun: qIdx + 1,
      targetCountInRun: queueIds.length,
      fileName: livePage.fileName,
      readCount: newlyReadCount,
      skippedCount,
      failedCount: failedInRun,
      cancelling: isCancelled(),
      percent: Math.round(((qIdx + 1) / Math.max(1, queueIds.length)) * 100),
    });

    if (isCancelled()) {
      cancelled = true;
      break;
    }
  }

  const finalPages = isChapterActive() ? getLatestPages() : initialPages;
  return buildChapterReadAuditSummary(finalPages, {
    mode,
    newlyReadCount,
    skippedCount,
    cancelled,
    abortedByChapterChange,
  });
}
