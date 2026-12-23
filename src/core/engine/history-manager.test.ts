import { describe, expect, it } from 'vitest';
import { createDefaultLayers } from '../types/layers';
import type { BrushStroke, MangaBubble } from '../types/project-profile';
import {
  clearHistoryState,
  createEmptyHistoryState,
  pruneDeletedPagesFromHistory,
  pushHistoryStep,
  redoHistoryStep,
  undoHistoryStep,
  type HistoryTrackablePage,
} from './history-manager';

function makeBubble(
  id: string,
  overrides: Partial<MangaBubble> = {},
): MangaBubble {
  return {
    id,
    bbox: { x: 10, y: 20, width: 120, height: 60 },
    shape: 'ellipse',
    role: 'dialogue',
    sourceText: 'Hello',
    translatedText: 'Hola',
    ...overrides,
  };
}

function makePage(
  id: string,
  overrides: Partial<HistoryTrackablePage> = {},
): HistoryTrackablePage {
  return {
    id,
    fileName: `${id}.png`,
    balloons: [],
    layers: createDefaultLayers(),
    activeLayerId: 'layer-brush-default',
    inpaintedImage: null,
    ...overrides,
  };
}

describe('history-manager (Ctrl+Z / Ctrl+Y)', () => {
  it('undoes and redoes bubbles, coalesced text edits, cleaning, brush/clone strokes, and AI imports safely', () => {
    const chapterId = 'chap-1';
    let pages: HistoryTrackablePage[] = [
      makePage('p1', { balloons: [makeBubble('b1', { translatedText: '' })] }),
    ];
    let state = createEmptyHistoryState(chapterId);

    // 1. Rapid text edits with same mergeKey coalesce into ONE history entry
    const afterKey1 = [
      { ...pages[0], balloons: [{ ...pages[0].balloons[0], translatedText: 'H' }] },
    ];
    state = pushHistoryStep({
      state,
      chapterId,
      label: 'Editar texto',
      beforePages: pages,
      afterPages: afterKey1,
      mergeKey: 'bubble:p1:b1:text',
      now: 1000,
    }).state;
    pages = afterKey1;

    const afterKey2 = [
      { ...pages[0], balloons: [{ ...pages[0].balloons[0], translatedText: 'Hola' }] },
    ];
    state = pushHistoryStep({
      state,
      chapterId,
      label: 'Editar texto',
      beforePages: pages,
      afterPages: afterKey2,
      mergeKey: 'bubble:p1:b1:text',
      now: 1300,
    }).state;
    pages = afterKey2;
    expect(state.undoStack).toHaveLength(1);

    // 2. Clone stroke on brush layer
    const cloneStroke: BrushStroke = {
      id: 'st-clone-1',
      mode: 'clone',
      size: 20,
      opacity: 1,
      points: [10, 10, 30, 30],
      clonePatch: {
        x: 0,
        y: 0,
        width: 40,
        height: 40,
        dataUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
      },
    };
    const afterClone = [
      {
        ...pages[0],
        layers: pages[0].layers.map((l) =>
          l.kind === 'brush' ? { ...l, strokes: [cloneStroke] } : l,
        ),
      },
    ];
    state = pushHistoryStep({
      state,
      chapterId,
      label: 'Clonar zona',
      beforePages: pages,
      afterPages: afterClone,
      now: 2500,
    }).state;
    pages = afterClone;

    // 3. Clean page
    const afterClean = [
      {
        ...pages[0],
        inpaintedImage: 'blob:clean-p1',
        cleanedBubbleIds: ['b1'],
        cleanStatus: 'done' as const,
      },
    ];
    state = pushHistoryStep({
      state,
      chapterId,
      label: 'Limpiar página',
      beforePages: pages,
      afterPages: afterClean,
      now: 3500,
    }).state;
    pages = afterClean;
    expect(state.undoStack).toHaveLength(3);

    // Undo Clean -> reverts inpaintedImage & cleanedBubbleIds while preserving clone stroke & text
    const u1 = undoHistoryStep({ state, currentChapterId: chapterId, currentPages: pages, isBatchRunning: false });
    expect(u1.applied).toBe(true);
    state = u1.state;
    pages = u1.pages;
    expect(pages[0].inpaintedImage).toBeNull();
    expect(pages[0].cleanedBubbleIds).toBeUndefined();
    expect(pages[0].layers.find((l) => l.kind === 'brush')?.strokes).toHaveLength(1);

    // Undo Clone -> removes clone stroke
    const u2 = undoHistoryStep({ state, currentChapterId: chapterId, currentPages: pages, isBatchRunning: false });
    expect(u2.applied).toBe(true);
    state = u2.state;
    pages = u2.pages;
    expect(pages[0].layers.find((l) => l.kind === 'brush')?.strokes).toHaveLength(0);

    // Undo Coalesced Text -> back to '' in a single step!
    const u3 = undoHistoryStep({ state, currentChapterId: chapterId, currentPages: pages, isBatchRunning: false });
    expect(u3.applied).toBe(true);
    state = u3.state;
    pages = u3.pages;
    expect(pages[0].balloons[0].translatedText).toBe('');

    // Redo all 3 steps cleanly
    const r1 = redoHistoryStep({ state, currentChapterId: chapterId, currentPages: pages, isBatchRunning: false });
    state = r1.state;
    pages = r1.pages;
    expect(pages[0].balloons[0].translatedText).toBe('Hola');

    const r2 = redoHistoryStep({ state, currentChapterId: chapterId, currentPages: pages, isBatchRunning: false });
    state = r2.state;
    pages = r2.pages;
    expect(pages[0].layers.find((l) => l.kind === 'brush')?.strokes).toHaveLength(1);

    const r3 = redoHistoryStep({ state, currentChapterId: chapterId, currentPages: pages, isBatchRunning: false });
    state = r3.state;
    pages = r3.pages;
    expect(pages[0].inpaintedImage).toBe('blob:clean-p1');
    expect(pages[0].cleanedBubbleIds).toEqual(['b1']);
  });

  it('blocks undo/redo while a batch is running and prevents writing into another chapter', () => {
    const chapA = 'chap-A';
    const chapB = 'chap-B';
    const pA0 = [makePage('p1', { balloons: [makeBubble('b1', { translatedText: 'Antes' })] })];
    const pA1 = [makePage('p1', { balloons: [makeBubble('b1', { translatedText: 'Después' })] })];

    let state = createEmptyHistoryState(chapA);
    state = pushHistoryStep({
      state,
      chapterId: chapA,
      label: 'Editar',
      beforePages: pA0,
      afterPages: pA1,
    }).state;

    // Blocked during batch execution
    const blocked = undoHistoryStep({
      state,
      currentChapterId: chapA,
      currentPages: pA1,
      isBatchRunning: true,
    });
    expect(blocked.applied).toBe(false);
    expect(blocked.blockedReason).toBe('batch-running');
    expect(blocked.pages[0].balloons[0].translatedText).toBe('Después');

    // Refuses to apply onto Chapter B even if Chapter B happens to have a page named 'p1'
    const pB = [makePage('p1', { balloons: [makeBubble('b1', { translatedText: 'Otro capítulo' })] })];
    const wrongChap = undoHistoryStep({
      state,
      currentChapterId: chapB,
      currentPages: pB,
      isBatchRunning: false,
    });
    expect(wrongChap.applied).toBe(false);
    expect(wrongChap.blockedReason).toBe('chapter-mismatch');
    expect(wrongChap.pages[0].balloons[0].translatedText).toBe('Otro capítulo');
    expect(wrongChap.state.undoStack).toHaveLength(0);
  });

  it('handles page reordering and page deletion without failing or restoring onto the wrong page', () => {
    const chapterId = 'chap-order';
    const p1Before = makePage('p1', { balloons: [makeBubble('b1', { translatedText: 'P1 v1' })] });
    const p2Before = makePage('p2', { balloons: [makeBubble('b2', { translatedText: 'P2 v1' })] });
    const p1After = makePage('p1', { balloons: [makeBubble('b1', { translatedText: 'P1 v2' })] });
    const p2After = makePage('p2', { balloons: [makeBubble('b2', { translatedText: 'P2 v2' })] });

    let state = createEmptyHistoryState(chapterId);
    state = pushHistoryStep({
      state,
      chapterId,
      label: 'Editar P1',
      beforePages: [p1Before, p2Before],
      afterPages: [p1After, p2Before],
    }).state;
    state = pushHistoryStep({
      state,
      chapterId,
      label: 'Editar P2',
      beforePages: [p1After, p2Before],
      afterPages: [p1After, p2After],
    }).state;

    // Reorder pages: [p2After, p1After] (swapped positions!)
    let livePages: HistoryTrackablePage[] = [p2After, p1After];

    // Undo 'Editar P2' -> MUST update p2 (now at index 0), NEVER p1!
    const uP2 = undoHistoryStep({
      state,
      currentChapterId: chapterId,
      currentPages: livePages,
      isBatchRunning: false,
    });
    expect(uP2.applied).toBe(true);
    state = uP2.state;
    livePages = uP2.pages;
    expect(livePages[0].id).toBe('p2');
    expect(livePages[0].balloons[0].translatedText).toBe('P2 v1');
    expect(livePages[1].id).toBe('p1');
    expect(livePages[1].balloons[0].translatedText).toBe('P1 v2');

    // Now delete p1 and prune history -> remaining undo step for p1 is pruned cleanly without crashing
    livePages = [livePages[0]];
    const pruned = pruneDeletedPagesFromHistory(state, ['p1'], livePages);
    state = pruned.state;
    expect(state.undoStack).toHaveLength(0);

    // Even if an unpruned stale entry existed for deleted p1, undo safely skips it without touching p2
    const staleEntryState = pushHistoryStep({
      state: createEmptyHistoryState(chapterId),
      chapterId,
      label: 'Stale P1',
      beforePages: [p1Before],
      afterPages: [p1After],
    }).state;
    const safeSkip = undoHistoryStep({
      state: staleEntryState,
      currentChapterId: chapterId,
      currentPages: livePages,
      isBatchRunning: false,
    });
    expect(safeSkip.applied).toBe(false);
    expect(safeSkip.blockedReason).toBe('no-matching-pages');
    expect(safeSkip.pages[0].id).toBe('p2');
    expect(safeSkip.pages[0].balloons[0].translatedText).toBe('P2 v1');
  });

  it('evicts COMPLETE oldest entries when exceeding memory/image budget and only revokes orphaned blob URLs', () => {
    const chapterId = 'chap-mem';
    let state = createEmptyHistoryState(chapterId);
    let pages: HistoryTrackablePage[] = [makePage('p1', { balloons: [makeBubble('b1')] })];

    const limits = {
      maxEntries: 50,
      maxImageSnapshots: 2,
      maxEstimatedBytes: 10_000_000,
      defaultBlobImageBytes: 3_000_000,
      coalesceWindowMs: 0,
    };

    // Push 3 cleaning steps (each adds a new blob:clean-N image -> exceeds maxImageSnapshots=2)
    const after1 = [
      {
        ...pages[0],
        inpaintedImage: 'blob:clean-1',
        cleanedBubbleIds: ['b1'],
        cleanStatus: 'done' as const,
      },
    ];
    const m1 = pushHistoryStep({
      state,
      chapterId,
      label: 'Limpiar 1',
      beforePages: pages,
      afterPages: after1,
      limits,
    });
    state = m1.state;
    pages = after1;
    expect(m1.revokableBlobUrls).toEqual([]);

    const after2 = [{ ...pages[0], inpaintedImage: 'blob:clean-2' }];
    const m2 = pushHistoryStep({
      state,
      chapterId,
      label: 'Limpiar 2',
      beforePages: pages,
      afterPages: after2,
      limits,
    });
    state = m2.state;
    pages = after2;
    expect(state.undoStack).toHaveLength(2); // blob:clean-1 & blob:clean-2 = 2 images

    const after3 = [{ ...pages[0], inpaintedImage: 'blob:clean-3' }];
    const m3 = pushHistoryStep({
      state,
      chapterId,
      label: 'Limpiar 3',
      beforePages: pages,
      afterPages: after3,
      limits,
    });
    state = m3.state;
    pages = after3;

    // Complete oldest steps were evicted until distinct images <= 2!
    // Entry 3 alone has before=blob:clean-2 and after=blob:clean-3 (2 distinct images),
    // so Entries 1 & 2 were evicted WHOLE and blob:clean-1 (not referenced anywhere!) is revokable!
    expect(state.undoStack).toHaveLength(1);
    expect(state.undoStack[0].label).toBe('Limpiar 3');
    // Surviving step is 100% COMPLETE (both before & after cleanState intact, never half-stripped!)
    expect(state.undoStack[0].diffs[0].before.cleanState?.inpaintedImage).toBe('blob:clean-2');
    expect(state.undoStack[0].diffs[0].after.cleanState?.inpaintedImage).toBe('blob:clean-3');
    expect(m3.revokableBlobUrls).toEqual(['blob:clean-1']);

    // Clearing history revokes blob:clean-2 (no longer live) but NEVER blob:clean-3 (still live!)
    const cleared = clearHistoryState(state, chapterId, pages);
    expect(cleared.revokableBlobUrls).toEqual(['blob:clean-2']);
  });

  it('preserves manually edited bubbles when undoing an AI response import via Ctrl+Z', () => {
    const chapterId = 'chap-ai';
    const beforePages: HistoryTrackablePage[] = [
      makePage('p1', {
        balloons: [
          makeBubble('b1', { translatedText: '' }),
          makeBubble('b2', { translatedText: '' }),
        ],
      }),
    ];
    const afterImport: HistoryTrackablePage[] = [
      makePage('p1', {
        balloons: [
          makeBubble('b1', { translatedText: 'IA uno' }),
          makeBubble('b2', { translatedText: 'IA dos' }),
        ],
      }),
    ];

    const pushed = pushHistoryStep({
      state: createEmptyHistoryState(chapterId),
      chapterId,
      label: 'Importar respuesta IA',
      beforePages,
      afterPages: afterImport,
      aiImportChanges: [
        { pageId: 'p1', bubbleId: 'b1', beforeText: '', appliedText: 'IA uno' },
        { pageId: 'p1', bubbleId: 'b2', beforeText: '', appliedText: 'IA dos' },
      ],
    });

    // User manually edits b1 AFTER import
    const editedLive: HistoryTrackablePage[] = [
      makePage('p1', {
        balloons: [
          makeBubble('b1', { translatedText: 'Editado a mano' }),
          makeBubble('b2', { translatedText: 'IA dos' }),
        ],
      }),
    ];

    const undone = undoHistoryStep({
      state: pushed.state,
      currentChapterId: chapterId,
      currentPages: editedLive,
      isBatchRunning: false,
    });
    expect(undone.applied).toBe(true);
    expect(undone.preservedManualEditsCount).toBe(1);
    expect(undone.pages[0].balloons[0].translatedText).toBe('Editado a mano'); // preserved!
    expect(undone.pages[0].balloons[1].translatedText).toBe(''); // reverted!
  });
});
