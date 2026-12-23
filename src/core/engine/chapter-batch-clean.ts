import type { MangaBubble } from '../types/project-profile';

export type PageCleanStatus = 'uncleaned' | 'partial' | 'done' | 'review' | 'failed';

export type ChapterBatchCleanMode = 'pending' | 'retry-failed' | 'single-reclean';

export interface BatchCleanablePage {
  id: string;
  fileName: string;
  balloons: MangaBubble[];
  inpaintedImage: string | null;
  cleanStatus?: PageCleanStatus;
  /**
   * Exact bubble IDs cleaned onto `inpaintedImage`.
   * - `undefined` with `inpaintedImage !== null` means a legacy/older project where we do NOT know
   *   which bubbles were cleaned -> classified as `'review'` ("por revisar"), NEVER as `'done'`.
   * - `string[]` means per-bubble cleaning is tracked accurately.
   */
  cleanedBubbleIds?: string[];
  cleanError?: string;
  cleanSkippedUnsafeIds?: string[];
}

export interface PageCleanAssessment {
  state: 'no-bubbles' | 'uncleaned' | 'partial' | 'done' | 'review' | 'failed';
  eligibleBubbleIds: string[];
  cleanedBubbleIds: string[];
  missingBubbleIds: string[];
  /** Missing bubbles excluding ones already flagged unsafe-mask (so auto-batch doesn't loop forever on them) */
  actionableMissingBubbleIds: string[];
  skippedSfxIds: string[];
  skippedUnsafeIds: string[];
  isLegacyReview: boolean;
}

export interface ChapterCleanClassification {
  /** Pages with actionable uncleaned bubbles (uncleaned or partially cleaned) */
  pendingIds: string[];
  uncleanedIds: string[];
  partialIds: string[];
  failedIds: string[];
  /** Legacy pages with an inpainted image but unknown per-bubble tracking ("por revisar") */
  reviewIds: string[];
  doneIds: string[];
  noBubbleIds: string[];
  skippedUnsafePageIds: string[];
}

export interface ChapterBatchCleanProgress {
  currentPageNumber: number;
  totalPages: number;
  processedInRun: number;
  targetCountInRun: number;
  fileName: string;
  cleanedPagesCount: number;
  cleanedBubblesCount: number;
  skippedCount: number;
  failedCount: number;
  cancelling: boolean;
  percent: number;
}

export interface ChapterBatchCleanFailureItem {
  pageId: string;
  pageIndex: number;
  fileName: string;
  error: string;
}

export interface ChapterBatchCleanPageRef {
  pageId: string;
  pageIndex: number;
  fileName: string;
  bubbleCount: number;
  missingCount: number;
  skippedUnsafeCount: number;
}

export interface ChapterBatchCleanSummary {
  mode: ChapterBatchCleanMode;
  totalPages: number;
  newlyCleanedPagesCount: number;
  newlyCleanedBubblesCount: number;
  skippedCount: number;
  failedPages: ChapterBatchCleanFailureItem[];
  /** Legacy pages that already had an inpainted image without per-bubble metadata ("por revisar") */
  reviewPages: ChapterBatchCleanPageRef[];
  /** Pages that still have missing bubbles or unsafe-mask skipped bubbles */
  skippedUnsafePages: ChapterBatchCleanPageRef[];
  cancelled: boolean;
  abortedByChapterChange: boolean;
}

export interface ZipUncleanedPageWarning {
  pageId: string;
  pageIndex: number;
  pageNumber: number;
  fileName: string;
  uncleanedBubbleCount: number;
  totalEligibleBubbles: number;
}

export interface ZipLegacyReviewPageWarning {
  pageId: string;
  pageIndex: number;
  pageNumber: number;
  fileName: string;
  bubbleCount: number;
}

export interface ZipUntranslatedPageWarning {
  pageId: string;
  pageIndex: number;
  pageNumber: number;
  fileName: string;
  untranslatedBubbleCount: number;
  blankSourceCount: number;
  totalVisibleBubbles: number;
}

export interface ZipPreExportAuditReport {
  totalPages: number;
  uncleanedPages: ZipUncleanedPageWarning[];
  totalUncleanedBubbles: number;
  legacyReviewPages: ZipLegacyReviewPageWarning[];
  untranslatedPages: ZipUntranslatedPageWarning[];
  totalUntranslatedBubbles: number;
  totalBlankSourceBubbles: number;
  hasWarnings: boolean;
}

export function isBubbleSkippedSfxForClean(bubble: MangaBubble): boolean {
  return bubble.role === 'sfx' && bubble.ocrStatus === 'uncertain';
}

export function getEligibleBubblesForClean(balloons: MangaBubble[]): {
  eligible: MangaBubble[];
  skippedSfx: MangaBubble[];
} {
  const eligible: MangaBubble[] = [];
  const skippedSfx: MangaBubble[] = [];
  for (const b of balloons) {
    if (b.visible === false) continue;
    if (isBubbleSkippedSfxForClean(b)) {
      skippedSfx.push(b);
    } else {
      eligible.push(b);
    }
  }
  return { eligible, skippedSfx };
}

/**
 * Computes exact per-bubble cleaning state for a single page:
 * - Legacy pages (`inpaintedImage !== null` and `cleanedBubbleIds === undefined`) are ALWAYS
 *   marked `'review'` ("por revisar"), never `'done'`, unless explicitly in `'failed'` state.
 * - Partially cleaned pages identify the exact `missingBubbleIds` so batch cleaning completes
 *   ONLY what is missing on top of the existing cleaned image without losing prior cleaning.
 */
export function assessPageCleanState(page: BatchCleanablePage): PageCleanAssessment {
  const { eligible, skippedSfx } = getEligibleBubblesForClean(page.balloons);
  const eligibleIds = eligible.map((b) => b.id);
  const eligibleSet = new Set(eligibleIds);
  const skippedSfxIds = skippedSfx.map((b) => b.id);

  if (eligibleIds.length === 0) {
    return {
      state: 'no-bubbles',
      eligibleBubbleIds: [],
      cleanedBubbleIds: [],
      missingBubbleIds: [],
      actionableMissingBubbleIds: [],
      skippedSfxIds,
      skippedUnsafeIds: [],
      isLegacyReview: false,
    };
  }

  const unsafeIds = (page.cleanSkippedUnsafeIds ?? []).filter((id) => eligibleSet.has(id));
  const unsafeSet = new Set(unsafeIds);

  // Legacy project detection: has an inpainted image, but no per-bubble record of what was cleaned
  const isLegacyUnknown = page.inpaintedImage !== null && page.cleanedBubbleIds === undefined;
  if (isLegacyUnknown) {
    return {
      state: page.cleanStatus === 'failed' ? 'failed' : 'review',
      eligibleBubbleIds: eligibleIds,
      cleanedBubbleIds: [],
      missingBubbleIds: [],
      actionableMissingBubbleIds: [],
      skippedSfxIds,
      skippedUnsafeIds: unsafeIds,
      isLegacyReview: page.cleanStatus !== 'failed',
    };
  }

  const knownCleanedIds =
    page.inpaintedImage !== null && Array.isArray(page.cleanedBubbleIds)
      ? Array.from(new Set(page.cleanedBubbleIds.filter((id) => eligibleSet.has(id))))
      : [];
  const cleanedSet = new Set(knownCleanedIds);

  const missingBubbleIds = eligibleIds.filter((id) => !cleanedSet.has(id));
  const actionableMissingBubbleIds = missingBubbleIds.filter((id) => !unsafeSet.has(id));

  if (page.cleanStatus === 'failed' && missingBubbleIds.length > 0) {
    return {
      state: 'failed',
      eligibleBubbleIds: eligibleIds,
      cleanedBubbleIds: knownCleanedIds,
      missingBubbleIds,
      actionableMissingBubbleIds: missingBubbleIds, // allow retry on failed
      skippedSfxIds,
      skippedUnsafeIds: unsafeIds,
      isLegacyReview: false,
    };
  }

  if (missingBubbleIds.length === 0) {
    return {
      state: 'done',
      eligibleBubbleIds: eligibleIds,
      cleanedBubbleIds: knownCleanedIds,
      missingBubbleIds: [],
      actionableMissingBubbleIds: [],
      skippedSfxIds,
      skippedUnsafeIds: [],
      isLegacyReview: false,
    };
  }

  if (knownCleanedIds.length > 0 || page.inpaintedImage !== null) {
    return {
      state: 'partial',
      eligibleBubbleIds: eligibleIds,
      cleanedBubbleIds: knownCleanedIds,
      missingBubbleIds,
      actionableMissingBubbleIds,
      skippedSfxIds,
      skippedUnsafeIds: unsafeIds,
      isLegacyReview: false,
    };
  }

  return {
    state: 'uncleaned',
    eligibleBubbleIds: eligibleIds,
    cleanedBubbleIds: [],
    missingBubbleIds,
    actionableMissingBubbleIds,
    skippedSfxIds,
    skippedUnsafeIds: unsafeIds,
    isLegacyReview: false,
  };
}

/**
 * Merges newly cleaned bubble IDs into the page's tracked `cleanedBubbleIds`.
 * - On partial completion, preserves every previously cleaned bubble ID (never loses prior work).
 * - On full reclean, replaces with the exact set cleaned in that full run.
 */
export function mergeCleanedBubbleIds(
  existingCleanedIds: string[] | undefined,
  newlyCleanedIds: string[],
  wasFullReclean: boolean,
): string[] {
  if (wasFullReclean) {
    return Array.from(new Set(newlyCleanedIds));
  }
  const merged = new Set<string>(existingCleanedIds ?? []);
  for (const id of newlyCleanedIds) {
    merged.add(id);
  }
  return Array.from(merged);
}

/**
 * Classifies ALL pages of the open chapter without any fixed page limit.
 */
export function classifyChapterPagesForBatchClean<TPage extends BatchCleanablePage>(
  pages: TPage[],
): ChapterCleanClassification {
  const pendingIds: string[] = [];
  const uncleanedIds: string[] = [];
  const partialIds: string[] = [];
  const failedIds: string[] = [];
  const reviewIds: string[] = [];
  const doneIds: string[] = [];
  const noBubbleIds: string[] = [];
  const skippedUnsafePageIds: string[] = [];

  for (const page of pages) {
    const a = assessPageCleanState(page);
    if (a.skippedUnsafeIds.length > 0) {
      skippedUnsafePageIds.push(page.id);
    }
    if (a.state === 'no-bubbles') {
      noBubbleIds.push(page.id);
    } else if (a.state === 'done') {
      doneIds.push(page.id);
    } else if (a.state === 'review') {
      reviewIds.push(page.id);
    } else if (a.state === 'failed') {
      failedIds.push(page.id);
      if (a.actionableMissingBubbleIds.length > 0) {
        pendingIds.push(page.id);
      }
    } else if (a.state === 'partial') {
      partialIds.push(page.id);
      if (a.actionableMissingBubbleIds.length > 0) {
        pendingIds.push(page.id);
      }
    } else {
      uncleanedIds.push(page.id);
      if (a.actionableMissingBubbleIds.length > 0) {
        pendingIds.push(page.id);
      }
    }
  }

  return {
    pendingIds,
    uncleanedIds,
    partialIds,
    failedIds,
    reviewIds,
    doneIds,
    noBubbleIds,
    skippedUnsafePageIds,
  };
}

export function buildChapterCleanAuditSummary<TPage extends BatchCleanablePage>(
  pages: TPage[],
  runMeta: {
    mode: ChapterBatchCleanMode;
    newlyCleanedPagesCount: number;
    newlyCleanedBubblesCount: number;
    skippedCount: number;
    cancelled: boolean;
    abortedByChapterChange: boolean;
  },
): ChapterBatchCleanSummary {
  const failedPages: ChapterBatchCleanFailureItem[] = [];
  const reviewPages: ChapterBatchCleanPageRef[] = [];
  const skippedUnsafePages: ChapterBatchCleanPageRef[] = [];

  pages.forEach((page, idx) => {
    const a = assessPageCleanState(page);
    if (a.state === 'failed') {
      failedPages.push({
        pageId: page.id,
        pageIndex: idx,
        fileName: page.fileName,
        error: page.cleanError || 'Error desconocido al limpiar la página',
      });
    } else if (a.isLegacyReview) {
      reviewPages.push({
        pageId: page.id,
        pageIndex: idx,
        fileName: page.fileName,
        bubbleCount: a.eligibleBubbleIds.length,
        missingCount: 0,
        skippedUnsafeCount: a.skippedUnsafeIds.length,
      });
    }
    if (a.skippedUnsafeIds.length > 0) {
      skippedUnsafePages.push({
        pageId: page.id,
        pageIndex: idx,
        fileName: page.fileName,
        bubbleCount: a.eligibleBubbleIds.length,
        missingCount: a.missingBubbleIds.length,
        skippedUnsafeCount: a.skippedUnsafeIds.length,
      });
    }
  });

  return {
    mode: runMeta.mode,
    totalPages: pages.length,
    newlyCleanedPagesCount: runMeta.newlyCleanedPagesCount,
    newlyCleanedBubblesCount: runMeta.newlyCleanedBubblesCount,
    skippedCount: runMeta.skippedCount,
    failedPages,
    reviewPages,
    skippedUnsafePages,
    cancelled: runMeta.cancelled,
    abortedByChapterChange: runMeta.abortedByChapterChange,
  };
}

/**
 * Inspects ALL pages of the open chapter before exporting ZIP:
 * - Flags pages with uncleaned eligible bubbles (including partially cleaned pages & unsafe-skipped bubbles).
 * - Flags legacy pages marked "por revisar" (unknown per-bubble cleaning).
 * - Flags pages with visible bubbles that have NO translation (so empty bubbles are not exported by mistake).
 */
export function inspectChapterBeforeZipExport<TPage extends BatchCleanablePage>(
  pages: TPage[],
): ZipPreExportAuditReport {
  const uncleanedPages: ZipUncleanedPageWarning[] = [];
  const legacyReviewPages: ZipLegacyReviewPageWarning[] = [];
  const untranslatedPages: ZipUntranslatedPageWarning[] = [];

  let totalUncleanedBubbles = 0;
  let totalUntranslatedBubbles = 0;
  let totalBlankSourceBubbles = 0;

  pages.forEach((page, idx) => {
    const assessment = assessPageCleanState(page);

    if (assessment.isLegacyReview) {
      legacyReviewPages.push({
        pageId: page.id,
        pageIndex: idx,
        pageNumber: idx + 1,
        fileName: page.fileName,
        bubbleCount: assessment.eligibleBubbleIds.length,
      });
    } else if (assessment.missingBubbleIds.length > 0) {
      totalUncleanedBubbles += assessment.missingBubbleIds.length;
      uncleanedPages.push({
        pageId: page.id,
        pageIndex: idx,
        pageNumber: idx + 1,
        fileName: page.fileName,
        uncleanedBubbleCount: assessment.missingBubbleIds.length,
        totalEligibleBubbles: assessment.eligibleBubbleIds.length,
      });
    }

    const visibleBubbles = page.balloons.filter((b) => b.visible !== false);
    let untranslatedCount = 0;
    let blankSourceCount = 0;
    for (const b of visibleBubbles) {
      if (b.translatedText.trim().length === 0) {
        untranslatedCount += 1;
        if (b.sourceText.trim().length === 0) {
          blankSourceCount += 1;
        }
      }
    }

    if (untranslatedCount > 0) {
      totalUntranslatedBubbles += untranslatedCount;
      totalBlankSourceBubbles += blankSourceCount;
      untranslatedPages.push({
        pageId: page.id,
        pageIndex: idx,
        pageNumber: idx + 1,
        fileName: page.fileName,
        untranslatedBubbleCount: untranslatedCount,
        blankSourceCount,
        totalVisibleBubbles: visibleBubbles.length,
      });
    }
  });

  return {
    totalPages: pages.length,
    uncleanedPages,
    totalUncleanedBubbles,
    legacyReviewPages,
    untranslatedPages,
    totalUntranslatedBubbles,
    totalBlankSourceBubbles,
    hasWarnings:
      uncleanedPages.length > 0 || legacyReviewPages.length > 0 || untranslatedPages.length > 0,
  };
}

export interface RunChapterBatchCleanDeps<TPage extends BatchCleanablePage, TImage> {
  mode: ChapterBatchCleanMode;
  targetPageIds?: string[];
  getLatestPages: () => TPage[];
  isChapterActive: () => boolean;
  isCancelled: () => boolean;
  loadImage: (src: string) => Promise<TImage>;
  releaseImage?: (img: TImage) => void;
  /**
   * Cleans ONLY `targetBubbles` on `rawImage`.
   * When `existingInpaintedImage` is provided (partially cleaned page), cleaning composites
   * onto `existingInpaintedImage` so previously cleaned bubbles are NEVER lost!
   */
  cleanPageBubbles: (params: {
    rawImage: TImage;
    existingInpaintedImage: TImage | null;
    targetBubbles: MangaBubble[];
  }) => Promise<{ inpaintedSrc: string; skippedUnsafeIds: string[] }>;
  /**
   * Applies ONLY cleaning metadata + `inpaintedImage` onto the live page state,
   * preserving live bubble edits and manual brush/clone layers untouched.
   */
  applyPageCleanOutcome: (
    pageId: string,
    outcome:
      | {
          ok: true;
          inpaintedSrc: string;
          newlyCleanedIds: string[];
          skippedUnsafeIds: string[];
          wasFullReclean: boolean;
        }
      | { ok: false; error: string },
  ) => TPage[] | null;
  saveChapterAfterPage: (pagesSnapshot: TPage[]) => Promise<void>;
  onProgress?: (progress: ChapterBatchCleanProgress) => void;
}

/**
 * Pure sequential chapter batch cleaner (1 page at a time, zero fixed page limit):
 * - Skips already-cleaned pages (`done`), legacy `'review'` pages (never blindly overwrites them),
 *   and pages with 0 eligible bubbles.
 * - On partially cleaned pages, cleans ONLY the missing bubbles on top of `existingInpaintedImage`.
 * - Never touches brush/clone retouch layers or concurrent text edits.
 * - Saves incrementally after EVERY page and aborts cleanly on cancel or chapter change.
 */
export async function runChapterBatchClean<TPage extends BatchCleanablePage, TImage>(
  deps: RunChapterBatchCleanDeps<TPage, TImage>,
): Promise<ChapterBatchCleanSummary> {
  const initialPages = deps.getLatestPages();
  const classification = classifyChapterPagesForBatchClean(initialPages);

  let targetIds: string[];
  if (deps.targetPageIds && deps.targetPageIds.length > 0) {
    const allowed = new Set(deps.targetPageIds);
    targetIds = initialPages.filter((p) => allowed.has(p.id)).map((p) => p.id);
  } else if (deps.mode === 'retry-failed') {
    targetIds = classification.failedIds;
  } else {
    targetIds = classification.pendingIds;
  }

  const totalPages = initialPages.length;
  const targetCountInRun = targetIds.length;
  const skippedCount = Math.max(0, totalPages - targetCountInRun);

  let newlyCleanedPagesCount = 0;
  let newlyCleanedBubblesCount = 0;
  let failedCount = 0;
  let processedInRun = 0;
  let cancelled = false;
  let abortedByChapterChange = false;

  for (const pageId of targetIds) {
    if (!deps.isChapterActive()) {
      abortedByChapterChange = true;
      break;
    }
    if (deps.isCancelled()) {
      cancelled = true;
      break;
    }

    const currentPages = deps.getLatestPages();
    const pageIndex = currentPages.findIndex((p) => p.id === pageId);
    if (pageIndex === -1) {
      processedInRun += 1;
      continue;
    }

    const livePage = currentPages[pageIndex];
    const assessment = assessPageCleanState(livePage);
    const isFullReclean = deps.mode === 'single-reclean';

    // Re-check live state right before cleaning: skip if user already finished cleaning it live
    if (!isFullReclean && (assessment.state === 'done' || assessment.state === 'no-bubbles')) {
      processedInRun += 1;
      continue;
    }

    const { eligible } = getEligibleBubblesForClean(livePage.balloons);
    const useExistingInpaint =
      !isFullReclean &&
      livePage.inpaintedImage !== null &&
      Array.isArray(livePage.cleanedBubbleIds);

    let targetBubbles: MangaBubble[];
    if (isFullReclean) {
      targetBubbles = eligible;
    } else {
      const targetIdSet = new Set(
        deps.mode === 'retry-failed'
          ? assessment.missingBubbleIds
          : assessment.actionableMissingBubbleIds,
      );
      targetBubbles = eligible.filter((b) => targetIdSet.has(b.id));
    }

    if (targetBubbles.length === 0) {
      processedInRun += 1;
      continue;
    }

    deps.onProgress?.({
      currentPageNumber: pageIndex + 1,
      totalPages: currentPages.length,
      processedInRun,
      targetCountInRun,
      fileName: livePage.fileName,
      cleanedPagesCount: newlyCleanedPagesCount,
      cleanedBubblesCount: newlyCleanedBubblesCount,
      skippedCount,
      failedCount,
      cancelling: deps.isCancelled(),
      percent:
        targetCountInRun > 0 ? Math.round((processedInRun / targetCountInRun) * 100) : 100,
    });

    let rawImg: TImage | null = null;
    let existingInpaintImg: TImage | null = null;
    try {
      rawImg = await deps.loadImage(
        (livePage as TPage & { rawImage?: string }).rawImage ?? '',
      );
      if (useExistingInpaint && livePage.inpaintedImage) {
        existingInpaintImg = await deps.loadImage(livePage.inpaintedImage);
      }

      if (!deps.isChapterActive()) {
        abortedByChapterChange = true;
        break;
      }

      const { inpaintedSrc, skippedUnsafeIds } = await deps.cleanPageBubbles({
        rawImage: rawImg,
        existingInpaintedImage: existingInpaintImg,
        targetBubbles,
      });

      if (!deps.isChapterActive()) {
        abortedByChapterChange = true;
        break;
      }

      const unsafeSet = new Set(skippedUnsafeIds);
      const newlyCleanedIds = targetBubbles
        .map((b) => b.id)
        .filter((id) => !unsafeSet.has(id));

      const updatedSnapshot = deps.applyPageCleanOutcome(pageId, {
        ok: true,
        inpaintedSrc,
        newlyCleanedIds,
        skippedUnsafeIds,
        wasFullReclean: isFullReclean,
      });

      if (!updatedSnapshot || !deps.isChapterActive()) {
        abortedByChapterChange = true;
        break;
      }

      await deps.saveChapterAfterPage(updatedSnapshot);
      newlyCleanedPagesCount += 1;
      newlyCleanedBubblesCount += newlyCleanedIds.length;
    } catch (err) {
      if (!deps.isChapterActive()) {
        abortedByChapterChange = true;
        break;
      }

      const message =
        err instanceof Error ? err.message : 'Error desconocido al limpiar la página';
      const updatedSnapshot = deps.applyPageCleanOutcome(pageId, {
        ok: false,
        error: message,
      });
      if (updatedSnapshot && deps.isChapterActive()) {
        await deps.saveChapterAfterPage(updatedSnapshot);
      }
      failedCount += 1;
    } finally {
      if (rawImg !== null) {
        deps.releaseImage?.(rawImg);
      }
      if (existingInpaintImg !== null) {
        deps.releaseImage?.(existingInpaintImg);
      }
    }

    processedInRun += 1;

    deps.onProgress?.({
      currentPageNumber: pageIndex + 1,
      totalPages: deps.getLatestPages().length,
      processedInRun,
      targetCountInRun,
      fileName: livePage.fileName,
      cleanedPagesCount: newlyCleanedPagesCount,
      cleanedBubblesCount: newlyCleanedBubblesCount,
      skippedCount,
      failedCount,
      cancelling: deps.isCancelled(),
      percent:
        targetCountInRun > 0 ? Math.round((processedInRun / targetCountInRun) * 100) : 100,
    });
  }

  return buildChapterCleanAuditSummary(deps.getLatestPages(), {
    mode: deps.mode,
    newlyCleanedPagesCount,
    newlyCleanedBubblesCount,
    skippedCount,
    cancelled,
    abortedByChapterChange,
  });
}
