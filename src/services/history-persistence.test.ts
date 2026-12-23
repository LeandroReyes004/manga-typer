import { describe, expect, it } from 'vitest';
import {
  createEmptyHistoryState,
  pushHistoryStep,
  undoHistoryStep,
} from '../core/engine/history-manager';
import {
  createChapterPage,
  createChapterPersistenceController,
  type AtomicStorageOp,
  type ChapterProjectSession,
  type ChapterStorageBackend,
  type ChapterStoreName,
} from './project-session-storage';
import { STUDIO_STORES } from './studio-db';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function createInMemoryBackend(): {
  backend: ChapterStorageBackend;
  stores: Map<ChapterStoreName, Map<string, unknown>>;
} {
  const stores = new Map<ChapterStoreName, Map<string, unknown>>([
    [STUDIO_STORES.chapterMeta, new Map()],
    [STUDIO_STORES.chapterPages, new Map()],
    [STUDIO_STORES.chapterBlobs, new Map()],
    [STUDIO_STORES.sessions, new Map()],
  ]);

  const backend: ChapterStorageBackend = {
    async get<T = unknown>(store: ChapterStoreName, key: string): Promise<T | undefined> {
      return stores.get(store)?.get(key) as T | undefined;
    },
    async getAllKeys(store: ChapterStoreName): Promise<string[]> {
      return Array.from(stores.get(store)?.keys() ?? []);
    },
    async commitAtomic(ops: AtomicStorageOp[]): Promise<void> {
      for (const op of ops) {
        const map = stores.get(op.store)!;
        if (op.type === 'put') map.set(op.key, op.value);
        else map.delete(op.key);
      }
    },
  };

  return { backend, stores };
}

describe('history undo persistence across close & reopen', () => {
  it('keeps an undone cleaning undone after saving, closing, and reopening the chapter', async () => {
    const { backend, stores } = createInMemoryBackend();
    const ctrl = createChapterPersistenceController(backend);
    const chapterId = 'chap-undo-clean-persist';

    const initialPages = [
      createChapterPage('01.png', TINY_PNG_DATA_URL, {
        id: 'pg-1',
        width: 960,
        height: 1360,
        balloons: [
          {
            id: 'b1',
            bbox: { x: 20, y: 20, width: 120, height: 60 },
            shape: 'ellipse',
            role: 'dialogue',
            sourceText: 'Hello',
            translatedText: 'Hola',
          },
        ],
      }),
    ];

    const makeSession = (pages: typeof initialPages, savedAt: string): ChapterProjectSession => ({
      version: 2,
      chapterId,
      savedAt,
      profileId: 'shonen-action',
      activePageIndex: 0,
      pages,
    });

    // 1. Initial save (uncleaned)
    const s1 = await ctrl.save(makeSession(initialPages, '2026-12-23T18:00:00.000Z'));
    expect(s1.ok).toBe(true);

    // 2. Clean the page and record history + save
    const cleanedPages = [
      {
        ...initialPages[0],
        inpaintedImage: TINY_PNG_DATA_URL,
        cleanedBubbleIds: ['b1'],
        cleanStatus: 'done' as const,
      },
    ];
    const pushed = pushHistoryStep({
      state: createEmptyHistoryState(chapterId),
      chapterId,
      label: 'Limpiar página',
      beforePages: initialPages,
      afterPages: cleanedPages,
    });

    const s2 = await ctrl.save(makeSession(cleanedPages, '2026-12-23T18:01:00.000Z'));
    expect(s2.ok).toBe(true);
    expect(stores.get(STUDIO_STORES.chapterBlobs)!.has(`${chapterId}:pg-1:inpaint`)).toBe(true);

    // 3. Undo the cleaning step and persist
    const undone = undoHistoryStep({
      state: pushed.state,
      currentChapterId: chapterId,
      currentPages: cleanedPages,
      isBatchRunning: false,
    });
    expect(undone.applied).toBe(true);
    expect(undone.pages[0].inpaintedImage).toBeNull();
    expect(undone.pages[0].cleanedBubbleIds).toBeUndefined();

    const s3 = await ctrl.save(makeSession(undone.pages, '2026-12-23T18:02:00.000Z'));
    expect(s3.ok).toBe(true);
    // The deleted :inpaint blob must actually be removed from storage
    expect(stores.get(STUDIO_STORES.chapterBlobs)!.has(`${chapterId}:pg-1:inpaint`)).toBe(false);

    // 4. Close & Reopen app (brand-new persistence controller reading from cold IndexedDB backend)
    const reopenedCtrl = createChapterPersistenceController(backend);
    const loaded = await reopenedCtrl.load();
    expect(loaded.session).not.toBeNull();
    expect(loaded.session!.pages).toHaveLength(1);
    expect(loaded.session!.pages[0].inpaintedImage).toBeNull();
    expect(loaded.session!.pages[0].cleanedBubbleIds).toBeUndefined();
    expect(loaded.session!.pages[0].cleanStatus).toBeUndefined();
    // Balloon text & coordinates remained intact
    expect(loaded.session!.pages[0].balloons[0].translatedText).toBe('Hola');
  });
});
