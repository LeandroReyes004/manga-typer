import { describe, expect, it } from 'vitest';
import type { CanvasLayer } from '../types/layers';
import { createDefaultLayers } from '../types/layers';
import type { MangaBubble } from '../types/project-profile';
import {
  assessPageCleanState,
  classifyChapterPagesForBatchClean,
  inspectChapterBeforeZipExport,
  mergeCleanedBubbleIds,
  runChapterBatchClean,
  type BatchCleanablePage,
} from './chapter-batch-clean';

interface TestPage extends BatchCleanablePage {
  rawImage: string;
  layers: CanvasLayer[];
}

function makeBubble(
  id: string,
  overrides: Partial<MangaBubble> = {},
): MangaBubble {
  return {
    id,
    bbox: { x: 20, y: 20, width: 120, height: 60 },
    shape: 'ellipse',
    role: 'dialogue',
    sourceText: 'Hello',
    translatedText: 'Hola',
    ...overrides,
  };
}

function makePage(id: string, overrides: Partial<TestPage> = {}): TestPage {
  return {
    id,
    fileName: `${id}.jpg`,
    rawImage: `blob:raw-${id}`,
    inpaintedImage: null,
    balloons: [],
    layers: createDefaultLayers(),
    ...overrides,
  };
}

describe('chapter-batch-clean', () => {
  it('tracks cleaning per bubble and completes ONLY missing bubbles on a partially cleaned page without losing prior cleaning or brush retouches', async () => {
    const brushLayers = createDefaultLayers([
      {
        id: 'stroke-1',
        mode: 'white',
        size: 16,
        opacity: 1,
        points: [10, 10, 40, 40],
      },
    ]);

    let pages: TestPage[] = [
      makePage('p1', {
        inpaintedImage: 'blob:inpaint-p1-partial',
        cleanedBubbleIds: ['b1', 'b2'],
        cleanStatus: 'partial',
        layers: brushLayers,
        balloons: [
          makeBubble('b1'),
          makeBubble('b2'),
          makeBubble('b3'),
          makeBubble('b4'),
        ],
      }),
    ];

    const assessmentBefore = assessPageCleanState(pages[0]);
    expect(assessmentBefore.state).toBe('partial');
    expect(assessmentBefore.cleanedBubbleIds).toEqual(['b1', 'b2']);
    expect(assessmentBefore.missingBubbleIds).toEqual(['b3', 'b4']);

    const calls: Array<{
      hadExistingInpaint: boolean;
      targetIds: string[];
    }> = [];
    const savedSnapshots: TestPage[][] = [];

    const summary = await runChapterBatchClean<TestPage, { src: string }>({
      mode: 'pending',
      getLatestPages: () => pages,
      isChapterActive: () => true,
      isCancelled: () => false,
      loadImage: async (src) => ({ src }),
      cleanPageBubbles: async ({ existingInpaintedImage, targetBubbles }) => {
        calls.push({
          hadExistingInpaint: existingInpaintedImage?.src === 'blob:inpaint-p1-partial',
          targetIds: targetBubbles.map((b) => b.id),
        });
        // Simulate concurrent user text edit on b1 while cleaner is running!
        pages = pages.map((p) =>
          p.id === 'p1'
            ? {
                ...p,
                balloons: p.balloons.map((b) =>
                  b.id === 'b1' ? { ...b, translatedText: 'Editado en vivo' } : b,
                ),
              }
            : p,
        );
        return { inpaintedSrc: 'blob:inpaint-p1-complete', skippedUnsafeIds: [] };
      },
      applyPageCleanOutcome: (pageId, outcome) => {
        if (!outcome.ok) return pages;
        pages = pages.map((p) => {
          if (p.id !== pageId) return p;
          const mergedIds = mergeCleanedBubbleIds(
            p.cleanedBubbleIds,
            outcome.newlyCleanedIds,
            outcome.wasFullReclean,
          );
          const nextPage: TestPage = {
            ...p,
            inpaintedImage: outcome.inpaintedSrc,
            cleanedBubbleIds: mergedIds,
            cleanError: undefined,
            cleanSkippedUnsafeIds:
              outcome.skippedUnsafeIds.length > 0 ? outcome.skippedUnsafeIds : undefined,
          };
          const nextState = assessPageCleanState(nextPage);
          return {
            ...nextPage,
            cleanStatus: nextState.state === 'no-bubbles' ? 'done' : nextState.state,
          };
        });
        return pages;
      },
      saveChapterAfterPage: async (snap) => {
        savedSnapshots.push(snap);
      },
    });

    expect(calls).toEqual([
      {
        hadExistingInpaint: true,
        targetIds: ['b3', 'b4'],
      },
    ]);
    expect(summary.newlyCleanedPagesCount).toBe(1);
    expect(summary.newlyCleanedBubblesCount).toBe(2);
    expect(savedSnapshots).toHaveLength(1);

    // Previously cleaned bubbles b1 & b2 preserved + b3 & b4 added -> page is now done
    expect(pages[0].cleanedBubbleIds).toEqual(['b1', 'b2', 'b3', 'b4']);
    expect(pages[0].cleanStatus).toBe('done');
    // Brush retouch strokes & live text edit remained 100% untouched
    const brushLayer = pages[0].layers.find((l) => l.kind === 'brush');
    expect(brushLayer?.strokes).toHaveLength(1);
    expect(pages[0].balloons[0].translatedText).toBe('Editado en vivo');

    // Adding a brand new bubble b5 turns the page back to 'partial' and cleans ONLY b5!
    pages = [
      {
        ...pages[0],
        balloons: [...pages[0].balloons, makeBubble('b5')],
      },
    ];
    const afterNewBubble = assessPageCleanState(pages[0]);
    expect(afterNewBubble.state).toBe('partial');
    expect(afterNewBubble.missingBubbleIds).toEqual(['b5']);
  });

  it('marks legacy pages with an inpainted image but unknown per-bubble cleaning as "review" (por revisar), NOT clean, and never overwrites them automatically', async () => {
    const legacyPage = makePage('p-legacy', {
      inpaintedImage: 'data:image/png;base64,OLD_CLEAN_IMAGE',
      // cleanedBubbleIds intentionally undefined (old project format)
      balloons: [makeBubble('b1'), makeBubble('b2')],
    });
    const cleanPage = makePage('p-clean', {
      inpaintedImage: 'blob:clean-2',
      cleanedBubbleIds: ['c1'],
      cleanStatus: 'done',
      balloons: [makeBubble('c1')],
    });

    const legacyAssessment = assessPageCleanState(legacyPage);
    expect(legacyAssessment.state).toBe('review');
    expect(legacyAssessment.isLegacyReview).toBe(true);

    const classification = classifyChapterPagesForBatchClean([legacyPage, cleanPage]);
    expect(classification.reviewIds).toEqual(['p-legacy']);
    expect(classification.doneIds).toEqual(['p-clean']);
    expect(classification.pendingIds).toEqual([]);

    let cleanCalls = 0;
    const summary = await runChapterBatchClean<TestPage, string>({
      mode: 'pending',
      getLatestPages: () => [legacyPage, cleanPage],
      isChapterActive: () => true,
      isCancelled: () => false,
      loadImage: async (src) => src,
      cleanPageBubbles: async () => {
        cleanCalls += 1;
        return { inpaintedSrc: 'blob:should-not-run', skippedUnsafeIds: [] };
      },
      applyPageCleanOutcome: () => null,
      saveChapterAfterPage: async () => {},
    });

    expect(cleanCalls).toBe(0);
    expect(summary.reviewPages).toHaveLength(1);
    expect(summary.reviewPages[0].pageId).toBe('p-legacy');
  });

  it('warns before ZIP export about uncleaned bubbles, legacy review pages, AND untranslated/empty bubbles across arbitrary chapter length', () => {
    const pages: TestPage[] = [
      // Page 1: fully cleaned and translated -> no warning
      makePage('p1', {
        inpaintedImage: 'blob:c1',
        cleanedBubbleIds: ['b1'],
        cleanStatus: 'done',
        balloons: [makeBubble('b1', { sourceText: 'Hi', translatedText: 'Hola' })],
      }),
      // Page 2: partially cleaned (1 bubble missing) + 1 bubble untranslated
      makePage('p2', {
        inpaintedImage: 'blob:c2',
        cleanedBubbleIds: ['b1'],
        cleanStatus: 'partial',
        balloons: [
          makeBubble('b1', { sourceText: 'A', translatedText: 'A-es' }),
          makeBubble('b2', { sourceText: 'B', translatedText: '' }),
        ],
      }),
      // Page 3: legacy project without cleanedBubbleIds ("por revisar") + 1 completely blank bubble
      makePage('p3', {
        inpaintedImage: 'data:image/png;base64,LEGACY',
        balloons: [
          makeBubble('b1', { sourceText: 'C', translatedText: 'C-es' }),
          makeBubble('b2', { sourceText: '', translatedText: '' }),
        ],
      }),
      // Pages 4..65: 62 more clean+translated pages to verify zero fixed page limit
      ...Array.from({ length: 62 }, (_, idx) =>
        makePage(`p${idx + 4}`, {
          inpaintedImage: `blob:c-${idx + 4}`,
          cleanedBubbleIds: [`ok-${idx}`],
          cleanStatus: 'done',
          balloons: [makeBubble(`ok-${idx}`, { sourceText: 'OK', translatedText: 'Vale' })],
        }),
      ),
      // Page 66: uncleaned AND untranslated
      makePage('p66', {
        inpaintedImage: null,
        balloons: [makeBubble('last-1', { sourceText: 'End', translatedText: '' })],
      }),
    ];

    const audit = inspectChapterBeforeZipExport(pages);

    expect(audit.totalPages).toBe(66);
    expect(audit.hasWarnings).toBe(true);

    // Uncleaned pages: p2 (1 missing) and p66 (1 missing)
    expect(audit.uncleanedPages.map((p) => p.pageId)).toEqual(['p2', 'p66']);
    expect(audit.totalUncleanedBubbles).toBe(2);

    // Legacy review page: p3
    expect(audit.legacyReviewPages.map((p) => p.pageId)).toEqual(['p3']);

    // Untranslated/empty bubbles: p2 (1), p3 (1 blank), p66 (1)
    expect(audit.untranslatedPages.map((p) => p.pageId)).toEqual(['p2', 'p3', 'p66']);
    expect(audit.totalUntranslatedBubbles).toBe(3);
    expect(audit.totalBlankSourceBubbles).toBe(1);
  });

  it('processes 1 page at a time, cancels cleanly, resumes without repeating, and aborts on chapter switch with zero writes', async () => {
    let pages: TestPage[] = [
      makePage('p1', { balloons: [makeBubble('b1')] }),
      makePage('p2', { balloons: [makeBubble('b2')] }),
      makePage('p3', { balloons: [makeBubble('b3')] }),
    ];

    let cancelFlag = false;
    let activeChapter = true;
    const processedOrder: string[] = [];
    const released: string[] = [];
    let saveCount = 0;

    // Run 1: cancel right after p1 finishes
    const run1 = await runChapterBatchClean<TestPage, string>({
      mode: 'pending',
      getLatestPages: () => pages,
      isChapterActive: () => activeChapter,
      isCancelled: () => cancelFlag,
      loadImage: async (src) => src,
      releaseImage: (img) => released.push(img),
      cleanPageBubbles: async ({ rawImage, targetBubbles }) => {
        processedOrder.push(rawImage);
        cancelFlag = true; // cancel after first page
        return {
          inpaintedSrc: `blob:done-${rawImage}`,
          skippedUnsafeIds: targetBubbles.length === 0 ? [] : [],
        };
      },
      applyPageCleanOutcome: (pageId, outcome) => {
        if (!outcome.ok) return pages;
        pages = pages.map((p) =>
          p.id === pageId
            ? {
                ...p,
                inpaintedImage: outcome.inpaintedSrc,
                cleanedBubbleIds: outcome.newlyCleanedIds,
                cleanStatus: 'done',
              }
            : p,
        );
        return pages;
      },
      saveChapterAfterPage: async () => {
        saveCount += 1;
      },
    });

    expect(run1.cancelled).toBe(true);
    expect(run1.newlyCleanedPagesCount).toBe(1);
    expect(processedOrder).toEqual(['blob:raw-p1']);
    expect(released).toEqual(['blob:raw-p1']);
    expect(saveCount).toBe(1);

    // Run 2 (resume): skips p1, starts at p2, then chapter switches mid-p2 -> zero writes to new chapter
    cancelFlag = false;
    const run2Processed: string[] = [];
    let writesAfterSwitch = 0;

    const run2 = await runChapterBatchClean<TestPage, string>({
      mode: 'pending',
      getLatestPages: () => pages,
      isChapterActive: () => activeChapter,
      isCancelled: () => cancelFlag,
      loadImage: async (src) => src,
      cleanPageBubbles: async ({ rawImage }) => {
        run2Processed.push(rawImage);
        activeChapter = false; // simulate user opening another chapter mid-clean
        return { inpaintedSrc: 'blob:discarded', skippedUnsafeIds: [] };
      },
      applyPageCleanOutcome: () => {
        writesAfterSwitch += 1;
        return pages;
      },
      saveChapterAfterPage: async () => {
        writesAfterSwitch += 1;
      },
    });

    expect(run2Processed).toEqual(['blob:raw-p2']); // p1 was NOT repeated!
    expect(run2.abortedByChapterChange).toBe(true);
    expect(writesAfterSwitch).toBe(0);
  });
});
