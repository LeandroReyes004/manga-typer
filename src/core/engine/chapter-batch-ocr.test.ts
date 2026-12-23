import { describe, expect, it } from 'vitest';
import type { MangaBubble } from '../types/project-profile';
import {
  classifyChapterPagesForBatchRead,
  mergeDetectedBubblesPreservingExisting,
  runChapterBatchRead,
  type BatchReadablePage,
} from './chapter-batch-ocr';

function makeBubble(
  id: string,
  x: number,
  y: number,
  width = 120,
  height = 80,
  extra?: Partial<MangaBubble>,
): MangaBubble {
  return {
    id,
    bbox: { x, y, width, height, rotation: 0 },
    shape: 'ellipse',
    role: 'dialogue',
    sourceText: `SRC-${id}`,
    translatedText: '',
    ...extra,
  };
}

function makePage(
  id: string,
  index: number,
  overrides?: Partial<BatchReadablePage>,
): BatchReadablePage {
  return {
    id,
    fileName: `${String(index + 1).padStart(3, '0')}.jpg`,
    balloons: [],
    ocrReadStatus: 'unread',
    ...overrides,
  };
}

describe('chapter-batch-ocr', () => {
  // Condition 1: page with manual bubbles but never auto-detected is NOT treated as read,
  // appears in partialManualPages, and `complete-partial` adds only missing bubbles without touching/duplicating existing ones.
  it('treats unread pages with existing manual bubbles as partial (not done) and completes missing bubbles without touching or duplicating existing ones', async () => {
    const manualBubble = makeBubble('manual-1', 100, 100, 140, 90, {
      sourceText: 'TEXTO CORREGIDO A MANO',
      translatedText: 'Traducción manual intacta',
      manuallyEdited: true,
    });

    let pages: BatchReadablePage[] = [
      makePage('p1', 0, { balloons: [manualBubble], ocrReadStatus: 'unread' }),
      makePage('p2', 1, { balloons: [], ocrReadStatus: 'unread' }),
    ];

    const cls = classifyChapterPagesForBatchRead(pages);
    expect(cls.partialManualIds).toEqual(['p1']);
    expect(cls.unreadEmptyIds).toEqual(['p2']);

    const applyOutcome = (
      pageId: string,
      outcome: { ok: true; detectedBubbles: MangaBubble[] } | { ok: false; error: string },
    ) => {
      pages = pages.map((p) => {
        if (p.id !== pageId) return p;
        if (!outcome.ok) return { ...p, ocrReadStatus: 'failed', ocrReadError: outcome.error };
        const { merged } = mergeDetectedBubblesPreservingExisting(p.balloons, outcome.detectedBubbles);
        return { ...p, balloons: merged, ocrReadStatus: 'done', ocrReadError: undefined };
      });
      return pages;
    };

    // Pass 1: default chapter read processes p2, skips p1 without marking p1 as 'done'
    const summary1 = await runChapterBatchRead<BatchReadablePage, { id: string }>({
      mode: 'unread-empty',
      getLatestPages: () => pages,
      isChapterActive: () => true,
      isCancelled: () => false,
      loadPageImage: async (p) => ({ id: p.id }),
      detectPage: async (_img, p) => ({
        bubbles: [makeBubble(`auto-${p.id}`, 300, 300)],
      }),
      applyPageOutcome: applyOutcome,
      saveChapterAfterPage: async () => {},
    });

    expect(summary1.newlyReadCount).toBe(1);
    expect(pages[0].ocrReadStatus).toBe('unread'); // NOT marked done!
    expect(pages[1].ocrReadStatus).toBe('done');
    expect(summary1.partialManualPages).toHaveLength(1);
    expect(summary1.partialManualPages[0].pageId).toBe('p1');

    // Pass 2: user clicks "Leer lo que falta" on partial manual pages
    // Detector finds 1 overlapping bubble at (104, 102) + 1 genuinely new bubble at (420, 500)
    const summary2 = await runChapterBatchRead<BatchReadablePage, { id: string }>({
      mode: 'complete-partial',
      getLatestPages: () => pages,
      isChapterActive: () => true,
      isCancelled: () => false,
      loadPageImage: async (p) => ({ id: p.id }),
      detectPage: async () => ({
        bubbles: [
          makeBubble('dup-near-manual', 104, 102, 138, 88, { sourceText: 'OCR MALO' }),
          makeBubble('missing-new', 420, 500, 130, 80, { sourceText: 'NUEVO GLOBO' }),
        ],
      }),
      applyPageOutcome: applyOutcome,
      saveChapterAfterPage: async () => {},
    });

    expect(summary2.newlyReadCount).toBe(1);
    expect(summary2.partialManualPages).toHaveLength(0);
    expect(pages[0].ocrReadStatus).toBe('done');
    expect(pages[0].balloons).toHaveLength(2);
    // Existing manual bubble is 100% untouched (not overwritten or duplicated)
    expect(pages[0].balloons[0]).toEqual(manualBubble);
    // Only the non-overlapping missing bubble was appended
    expect(pages[0].balloons[1].id).toBe('missing-new');
  });

  // Condition 3: concurrent user edits during detection — EVEN ON THE EXACT PAGE BEING READ — must never be overwritten.
  it('preserves concurrent user edits made while a page is being detected (both on the same page and on other pages)', async () => {
    let pages: BatchReadablePage[] = [
      makePage('p1', 0),
      makePage('p2', 1),
    ];

    const userLiveBubbleOnP1 = makeBubble('user-live-p1', 50, 50, 120, 80, {
      sourceText: 'ESCRITO EN VIVO',
      translatedText: 'Editado mientras leía p1',
      manuallyEdited: true,
    });
    const userLiveBubbleOnP2 = makeBubble('user-live-p2', 200, 200, 120, 80, {
      translatedText: 'Editado en p2 mientras leía p1',
      manuallyEdited: true,
    });

    const summary = await runChapterBatchRead<BatchReadablePage, { id: string }>({
      mode: 'unread-empty',
      getLatestPages: () => pages,
      isChapterActive: () => true,
      isCancelled: () => false,
      loadPageImage: async (p) => ({ id: p.id }),
      detectPage: async (_img, p) => {
        if (p.id === 'p1') {
          // Simulate user editing BOTH p1 (the page currently being read!) and p2 while ONNX is running
          pages = pages.map((pg) => {
            if (pg.id === 'p1') return { ...pg, balloons: [...pg.balloons, userLiveBubbleOnP1] };
            if (pg.id === 'p2') return { ...pg, balloons: [...pg.balloons, userLiveBubbleOnP2] };
            return pg;
          });
          return {
            bubbles: [
              // Overlaps user's live bubble on p1 -> must NOT overwrite or duplicate it
              makeBubble('auto-overlap-live', 54, 52, 118, 78, { sourceText: 'OCR' }),
              // Separate bubble on p1 -> should be added cleanly
              makeBubble('auto-p1-extra', 400, 600, 120, 80, { sourceText: 'EXTRA P1' }),
            ],
          };
        }
        return { bubbles: [makeBubble('auto-p2', 500, 500)] };
      },
      applyPageOutcome: (pageId, outcome) => {
        pages = pages.map((pg) => {
          if (pg.id !== pageId) return pg;
          if (!outcome.ok) return { ...pg, ocrReadStatus: 'failed', ocrReadError: outcome.error };
          const { merged } = mergeDetectedBubblesPreservingExisting(pg.balloons, outcome.detectedBubbles);
          return { ...pg, balloons: merged, ocrReadStatus: 'done', ocrReadError: undefined };
        });
        return pages;
      },
      saveChapterAfterPage: async () => {},
    });

    expect(summary.newlyReadCount).toBe(2);
    // p1 preserved the user's concurrent live edit AND added the non-overlapping detected bubble
    expect(pages[0].balloons).toHaveLength(2);
    expect(pages[0].balloons[0]).toEqual(userLiveBubbleOnP1);
    expect(pages[0].balloons[1].id).toBe('auto-p1-extra');
    // p2 preserved the user's concurrent edit AND added the non-overlapping detected bubble
    expect(pages[1].balloons).toHaveLength(2);
    expect(pages[1].balloons[0]).toEqual(userLiveBubbleOnP2);
    expect(pages[1].balloons[1].id).toBe('auto-p2');
  });

  // Condition 4: switching or closing the chapter mid-read aborts immediately without writing into the new chapter.
  it('cancels immediately without writing state or saving when the user switches or closes the chapter mid-read', async () => {
    let activeChapterId = 'chapter-A';
    let chapterAPages: BatchReadablePage[] = [makePage('a1', 0), makePage('a2', 1), makePage('a3', 2)];
    const chapterBPages: BatchReadablePage[] = [makePage('b1', 0), makePage('b2', 1)];

    const savedChapters: string[] = [];
    const appliedPageIds: string[] = [];

    const summary = await runChapterBatchRead<BatchReadablePage, { id: string }>({
      mode: 'unread-empty',
      getLatestPages: () => (activeChapterId === 'chapter-A' ? chapterAPages : chapterBPages),
      isChapterActive: () => activeChapterId === 'chapter-A',
      isCancelled: () => false,
      loadPageImage: async (p) => ({ id: p.id }),
      detectPage: async (_img, p) => {
        if (p.id === 'a2') {
          // User switches to chapter B while a2 is mid-detection!
          activeChapterId = 'chapter-B';
        }
        return { bubbles: [makeBubble(`auto-${p.id}`, 100, 100)] };
      },
      applyPageOutcome: (pageId, outcome) => {
        if (activeChapterId !== 'chapter-A') return null;
        appliedPageIds.push(pageId);
        chapterAPages = chapterAPages.map((pg) =>
          pg.id === pageId && outcome.ok
            ? { ...pg, balloons: outcome.detectedBubbles, ocrReadStatus: 'done' }
            : pg,
        );
        return chapterAPages;
      },
      saveChapterAfterPage: async () => {
        savedChapters.push(activeChapterId);
      },
    });

    expect(summary.abortedByChapterChange).toBe(true);
    // Only a1 finished before the switch; a2 and a3 NEVER wrote or saved!
    expect(appliedPageIds).toEqual(['a1']);
    expect(savedChapters).toEqual(['chapter-A']);
    // Chapter B is 100% untouched
    expect(chapterBPages.every((p) => p.balloons.length === 0 && p.ocrReadStatus === 'unread')).toBe(
      true,
    );
  });

  // Full workflow: 1 image loaded at a time, save after every page, cancel & resume, 0-bubble list + single-reread, failed list + retry, 75 pages (no fixed limit).
  it('processes 1 image at a time, saves after every page, supports cancel/resume, tracks 0-bubble & failed pages, and handles 75+ pages without fixed limit', async () => {
    let pages: BatchReadablePage[] = Array.from({ length: 75 }, (_, i) => makePage(`p${i + 1}`, i));

    let currentlyLoadedImages = 0;
    let maxLoadedImages = 0;
    let saveCalls = 0;
    let cancelRequested = false;
    let maxReportedTotal = 0;
    let failP2Once = true;

    const applyOutcome = (
      pageId: string,
      outcome: { ok: true; detectedBubbles: MangaBubble[] } | { ok: false; error: string },
    ) => {
      pages = pages.map((pg) => {
        if (pg.id !== pageId) return pg;
        if (!outcome.ok) return { ...pg, ocrReadStatus: 'failed', ocrReadError: outcome.error };
        const { merged } = mergeDetectedBubblesPreservingExisting(pg.balloons, outcome.detectedBubbles);
        return { ...pg, balloons: merged, ocrReadStatus: 'done', ocrReadError: undefined };
      });
      return pages;
    };

    // Run 1: cancel after page 4 (p2 fails, p3 has 0 bubbles)
    const run1 = await runChapterBatchRead<BatchReadablePage, { id: string }>({
      mode: 'unread-empty',
      getLatestPages: () => pages,
      isChapterActive: () => true,
      isCancelled: () => cancelRequested,
      loadPageImage: async (p) => {
        currentlyLoadedImages += 1;
        if (currentlyLoadedImages > maxLoadedImages) maxLoadedImages = currentlyLoadedImages;
        return { id: p.id };
      },
      releasePageImage: () => {
        currentlyLoadedImages -= 1;
      },
      detectPage: async (_img, p) => {
        if (p.id === 'p2' && failP2Once) {
          failP2Once = false;
          throw new Error('Imagen dañada simulada');
        }
        if (p.id === 'p4') cancelRequested = true;
        if (p.id === 'p3') return { bubbles: [] }; // art-only page with 0 bubbles
        return { bubbles: [makeBubble(`b-${p.id}`, 80, 80)] };
      },
      applyPageOutcome: applyOutcome,
      saveChapterAfterPage: async () => {
        saveCalls += 1;
      },
      onProgress: (prog) => {
        if (prog.totalPages > maxReportedTotal) maxReportedTotal = prog.totalPages;
      },
    });

    expect(maxLoadedImages).toBe(1); // STRICTLY 1 image in memory at a time
    expect(currentlyLoadedImages).toBe(0); // Released cleanly
    expect(maxReportedTotal).toBe(75); // Real total without fixed limit
    expect(saveCalls).toBe(4); // Saved after EVERY page (p1, p2-failed, p3-zero, p4)
    expect(run1.cancelled).toBe(true);
    expect(run1.newlyReadCount).toBe(3); // p1, p3, p4
    expect(run1.failedPages).toHaveLength(1);
    expect(run1.failedPages[0].pageId).toBe('p2');
    expect(run1.zeroBubblePages).toHaveLength(1);
    expect(run1.zeroBubblePages[0].pageId).toBe('p3');

    // Run 2: resume without cancel -> skips p1, p3, p4 (already done!), retries p2, reads p5..p75
    cancelRequested = false;
    const processedInRun2: string[] = [];
    const run2 = await runChapterBatchRead<BatchReadablePage, { id: string }>({
      mode: 'unread-empty',
      getLatestPages: () => pages,
      isChapterActive: () => true,
      isCancelled: () => false,
      loadPageImage: async (p) => ({ id: p.id }),
      detectPage: async (_img, p) => {
        processedInRun2.push(p.id);
        return { bubbles: [makeBubble(`b-${p.id}`, 80, 80)] };
      },
      applyPageOutcome: applyOutcome,
      saveChapterAfterPage: async () => {},
    });

    expect(processedInRun2).not.toContain('p1');
    expect(processedInRun2).not.toContain('p3');
    expect(processedInRun2).not.toContain('p4');
    expect(processedInRun2).toContain('p2');
    expect(processedInRun2).toHaveLength(72); // p2 + p5..p75
    expect(run2.failedPages).toHaveLength(0);
    expect(run2.zeroBubblePages.map((z) => z.pageId)).toEqual(['p3']);

    // Run 3: explicitly re-read 0-bubble page p3 via `single-reread`
    const run3 = await runChapterBatchRead<BatchReadablePage, { id: string }>({
      mode: 'single-reread',
      targetPageIds: ['p3'],
      getLatestPages: () => pages,
      isChapterActive: () => true,
      isCancelled: () => false,
      loadPageImage: async (p) => ({ id: p.id }),
      detectPage: async () => ({ bubbles: [makeBubble('b-p3-found', 120, 120)] }),
      applyPageOutcome: applyOutcome,
      saveChapterAfterPage: async () => {},
    });

    expect(run3.newlyReadCount).toBe(1);
    expect(run3.zeroBubblePages).toHaveLength(0);
    expect(pages[2].balloons).toHaveLength(1);
  });
});
