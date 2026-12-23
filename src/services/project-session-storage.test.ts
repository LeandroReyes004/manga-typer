import { describe, expect, it } from 'vitest';
import { BUILTIN_LAYER_IDS, createDefaultLayers } from '../core/types/layers';
import type { BrushStroke } from '../core/types/project-profile';
import {
  buildChapterProjectBlob,
  createChapterPage,
  createChapterPersistenceController,
  validateChapterProjectSession,
  type AtomicStorageOp,
  type ChapterProjectSession,
  type ChapterStorageBackend,
  type ChapterStoreName,
} from './project-session-storage';
import { STUDIO_STORES } from './studio-db';

const TINY_WEBP_DATA_URL = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('project-session-storage brush, eyedropper & clone persistence', () => {
  it('preserves white, custom-color (eyedropper) and baked clone strokes across project serialization', () => {
    const strokes: BrushStroke[] = [
      {
        id: 'stroke-white-1',
        mode: 'white',
        size: 18,
        opacity: 1,
        points: [10, 10, 40, 40],
      },
      {
        id: 'stroke-custom-1',
        mode: 'custom',
        size: 20,
        opacity: 0.9,
        color: '#d97706',
        points: [20, 20, 60, 20],
      },
      {
        id: 'stroke-clone-1',
        mode: 'clone',
        size: 24,
        opacity: 0.85,
        points: [100, 100, 130, 110],
        cloneOffset: { x: -50, y: -30 },
        clonePatch: {
          x: 86,
          y: 86,
          width: 58,
          height: 38,
          dataUrl: TINY_WEBP_DATA_URL,
        },
      },
    ];

    const page = createChapterPage('01.png', TINY_PNG_DATA_URL, {
      layers: createDefaultLayers(strokes),
    });

    const session: ChapterProjectSession = {
      version: 2,
      savedAt: '2026-12-23T12:00:00.000Z',
      profileId: 'shonen-action',
      activePageIndex: 0,
      pages: [page],
    };

    const parsed = JSON.parse(JSON.stringify(session)) as unknown;
    const validated = validateChapterProjectSession(parsed);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    const brushLayer = validated.session.pages[0].layers.find(
      (l) => l.id === BUILTIN_LAYER_IDS.defaultBrush,
    );
    expect(brushLayer?.strokes).toHaveLength(3);
    expect(brushLayer?.strokes?.[1]).toMatchObject({
      id: 'stroke-custom-1',
      mode: 'custom',
      color: '#d97706',
    });
    expect(brushLayer?.strokes?.[2]).toMatchObject({
      id: 'stroke-clone-1',
      mode: 'clone',
      cloneOffset: { x: -50, y: -30 },
      clonePatch: {
        x: 86,
        y: 86,
        width: 58,
        height: 38,
        dataUrl: TINY_WEBP_DATA_URL,
      },
    });
  });

  it('drops malformed custom or clone strokes while keeping valid ones', () => {
    const rawSession = {
      version: 2,
      savedAt: '2026-12-23T12:00:00.000Z',
      profileId: 'shonen-action',
      activePageIndex: 0,
      pages: [
        {
          id: 'p1',
          fileName: '01.png',
          rawImage: TINY_PNG_DATA_URL,
          inpaintedImage: null,
          balloons: [],
          activeLayerId: BUILTIN_LAYER_IDS.defaultBrush,
          layers: createDefaultLayers([
            {
              id: 'ok-white',
              mode: 'white',
              size: 12,
              opacity: 1,
              points: [1, 1, 5, 5],
            },
            {
              id: 'bad-custom-no-color',
              mode: 'custom',
              size: 12,
              opacity: 1,
              points: [1, 1, 5, 5],
            },
            {
              id: 'bad-clone-no-patch',
              mode: 'clone',
              size: 20,
              opacity: 1,
              points: [10, 10, 20, 20],
            },
            {
              id: 'bad-clone-non-image-url',
              mode: 'clone',
              size: 20,
              opacity: 1,
              points: [10, 10, 20, 20],
              clonePatch: {
                x: 0,
                y: 0,
                width: 20,
                height: 20,
                dataUrl: 'javascript:alert(1)',
              },
            },
          ]),
        },
      ],
    };

    const validated = validateChapterProjectSession(rawSession);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    const brushLayer = validated.session.pages[0].layers.find(
      (l) => l.id === BUILTIN_LAYER_IDS.defaultBrush,
    );
    expect(brushLayer?.strokes?.map((s) => s.id)).toEqual(['ok-white']);
  });

  it('preserves bubble position, size, rotation, shape and page dimensions across reopen / .mtyper.json round-trip', () => {
    const page1 = createChapterPage('01.png', TINY_PNG_DATA_URL, {
      width: 960,
      height: 1360,
      balloons: [
        {
          id: 'b-rot-neg',
          bbox: { x: -8, y: 120, width: 210, height: 115, rotation: -18 },
          shape: 'spiky',
          role: 'shout',
          sourceText: 'NO!',
          translatedText: '¡NO!',
        },
        {
          id: 'b-rot-pos',
          bbox: { x: 420, y: 640, width: 185, height: 95, rotation: 24 },
          shape: 'cloud',
          role: 'thought',
          sourceText: 'Hmm...',
          translatedText: 'Mmm...',
        },
      ],
    });
    const page2 = createChapterPage('02.png', TINY_PNG_DATA_URL, {
      width: 800,
      height: 2400,
      balloons: [
        {
          id: 'b-caption',
          bbox: { x: 60, y: 80, width: 300, height: 110, rotation: 0 },
          shape: 'caption',
          role: 'narration',
          sourceText: 'Later...',
          translatedText: 'Más tarde...',
        },
      ],
    });

    const session: ChapterProjectSession = {
      version: 2,
      savedAt: '2026-12-23T12:00:00.000Z',
      profileId: 'shonen-action',
      activePageIndex: 0,
      pages: [page1, page2],
    };

    const validated = validateChapterProjectSession(JSON.parse(JSON.stringify(session)));
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    // Inactive page 2 MUST keep width & height so coordinate export works immediately after reopen
    expect(validated.session.pages[0].width).toBe(960);
    expect(validated.session.pages[0].height).toBe(1360);
    expect(validated.session.pages[1].width).toBe(800);
    expect(validated.session.pages[1].height).toBe(2400);

    expect(validated.session.pages[0].balloons[0].bbox).toEqual({
      x: -8,
      y: 120,
      width: 210,
      height: 115,
      rotation: -18,
    });
    expect(validated.session.pages[0].balloons[0].shape).toBe('spiky');

    expect(validated.session.pages[0].balloons[1].bbox).toEqual({
      x: 420,
      y: 640,
      width: 185,
      height: 95,
      rotation: 24,
    });
    expect(validated.session.pages[0].balloons[1].shape).toBe('cloud');

    expect(validated.session.pages[1].balloons[0].bbox).toEqual({
      x: 60,
      y: 80,
      width: 300,
      height: 110,
      rotation: 0,
    });
    expect(validated.session.pages[1].balloons[0].shape).toBe('caption');
  });
});

/**
 * Transactional in-memory backend mirroring IndexedDB's all-or-nothing commit semantics,
 * with fault injection for mid-save and mid-migration failure tests.
 */
function createInMemoryAtomicBackend() {
  const stores = new Map<ChapterStoreName, Map<string, unknown>>([
    [STUDIO_STORES.sessions, new Map()],
    [STUDIO_STORES.chapterMeta, new Map()],
    [STUDIO_STORES.chapterPages, new Map()],
    [STUDIO_STORES.chapterBlobs, new Map()],
  ]);

  let failOnOpPredicate: ((op: AtomicStorageOp, index: number) => boolean) | null = null;
  let corruptBlobReadKey: string | null = null;

  const backend: ChapterStorageBackend = {
    async get<T = unknown>(store: ChapterStoreName, key: string): Promise<T | undefined> {
      if (store === STUDIO_STORES.chapterBlobs && corruptBlobReadKey === key) {
        return undefined;
      }
      return stores.get(store)?.get(key) as T | undefined;
    },
    async getAllKeys(store: ChapterStoreName): Promise<string[]> {
      return Array.from(stores.get(store)?.keys() ?? []);
    },
    async commitAtomic(ops: AtomicStorageOp[]): Promise<void> {
      // Stage into a shallow copy of every store and commit ONLY if every op succeeds
      const staged = new Map<ChapterStoreName, Map<string, unknown>>();
      for (const [name, map] of stores.entries()) {
        staged.set(name, new Map(map));
      }

      for (let i = 0; i < ops.length; i += 1) {
        const op = ops[i];
        if (failOnOpPredicate && failOnOpPredicate(op, i)) {
          // Abort transaction: throw without touching `stores` (ACID rollback)
          throw new Error(`QuotaExceededError simulado en op #${i} (${op.store}/${op.key})`);
        }
        const target = staged.get(op.store)!;
        if (op.type === 'put') {
          target.set(op.key, op.value);
        } else {
          target.delete(op.key);
        }
      }

      for (const [name, map] of staged.entries()) {
        stores.set(name, map);
      }
    },
  };

  return {
    backend,
    stores,
    setFailOnOp: (fn: ((op: AtomicStorageOp, index: number) => boolean) | null) => {
      failOnOpPredicate = fn;
    },
    setCorruptBlobReadKey: (key: string | null) => {
      corruptBlobReadKey = key;
    },
  };
}

describe('per-page Blob persistence, atomic rollback, safe migration & chunked export', () => {
  const makeSession = (
    chapterId: string,
    pageCount: number,
    prefix = 'p',
  ): ChapterProjectSession => ({
    version: 2,
    chapterId,
    savedAt: '2026-12-23T15:00:00.000Z',
    chapterTitle: `Serie ${chapterId}`,
    profileId: 'shonen-action',
    activePageIndex: 0,
    pages: Array.from({ length: pageCount }, (_, i) =>
      createChapterPage(`${String(i + 1).padStart(2, '0')}.png`, TINY_PNG_DATA_URL, {
        id: `${prefix}-${i + 1}`,
        width: 960,
        height: 1360,
        balloons: [
          {
            id: `b-${prefix}-${i + 1}`,
            bbox: { x: 10 + i, y: 20, width: 120, height: 60, rotation: i % 2 === 0 ? -10 : 15 },
            shape: i % 2 === 0 ? 'spiky' : 'cloud',
            role: 'dialogue',
            sourceText: `Orig ${i + 1}`,
            translatedText: `Trad ${i + 1}`,
          },
        ],
      }),
    ),
  });

  it('saves only modified pages and rewrites 0 image Blobs when editing text on 1 page', async () => {
    const mem = createInMemoryAtomicBackend();
    const ctrl = createChapterPersistenceController(mem.backend);

    const initial = makeSession('chap-inc', 5, 'pg');
    const first = await ctrl.save(initial);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.writtenPages).toBe(5);
    expect(first.writtenBlobs).toBe(5);

    // Modify ONLY page 3's translatedText (immutably, keeping all other page refs identical)
    const editedPages = initial.pages.map((p, idx) =>
      idx !== 2
        ? p
        : {
            ...p,
            balloons: p.balloons.map((b) => ({ ...b, translatedText: 'Editado en página 3' })),
          },
    );
    const second = await ctrl.save({ ...initial, savedAt: '2026-12-23T15:01:00.000Z', pages: editedPages });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.writtenPages).toBe(1);
    expect(second.writtenBlobs).toBe(0);
  });

  it('rolls back atomically on mid-save failure leaving previous version intact (never a mix)', async () => {
    const mem = createInMemoryAtomicBackend();
    const ctrl = createChapterPersistenceController(mem.backend);

    const v1 = makeSession('chap-atomic', 4, 'a');
    expect((await ctrl.save(v1)).ok).toBe(true);

    // Attempt an update touching 3 pages, but fail mid-transaction on the 2nd page write
    const v2Pages = v1.pages.map((p, idx) =>
      idx < 3
        ? {
            ...p,
            balloons: p.balloons.map((b) => ({ ...b, translatedText: `NUEVO-${idx + 1}` })),
          }
        : p,
    );
    mem.setFailOnOp((op, index) => op.store === STUDIO_STORES.chapterPages && index === 1);

    const failed = await ctrl.save({ ...v1, savedAt: '2026-12-23T15:02:00.000Z', pages: v2Pages });
    expect(failed.ok).toBe(false);
    mem.setFailOnOp(null);

    // Reload from scratch with a fresh controller and verify NONE of v2 leaked (100% v1)
    const freshCtrl = createChapterPersistenceController(mem.backend);
    const loaded = await freshCtrl.load();
    expect(loaded.session).not.toBeNull();
    expect(loaded.session!.pages.map((p) => p.balloons[0].translatedText)).toEqual([
      'Trad 1',
      'Trad 2',
      'Trad 3',
      'Trad 4',
    ]);
  });

  it('never deletes the open chapter when replacing/importing another chapter fails mid-save', async () => {
    const mem = createInMemoryAtomicBackend();
    const ctrl = createChapterPersistenceController(mem.backend);

    const chapterA = makeSession('chap-A', 3, 'a');
    expect((await ctrl.save(chapterA)).ok).toBe(true);

    // Start saving Chapter B (different chapterId) and fail on its 2nd blob write
    const chapterB = makeSession('chap-B', 3, 'b');
    let blobPutCount = 0;
    mem.setFailOnOp((op) => {
      if (op.type === 'put' && op.store === STUDIO_STORES.chapterBlobs) {
        blobPutCount += 1;
        return blobPutCount === 2;
      }
      return false;
    });

    const failedReplace = await ctrl.save(chapterB);
    expect(failedReplace.ok).toBe(false);
    mem.setFailOnOp(null);

    // Chapter A MUST still be completely intact and active
    const freshCtrl = createChapterPersistenceController(mem.backend);
    const loadedA = await freshCtrl.load();
    expect(loadedA.session?.chapterId).toBe('chap-A');
    expect(loadedA.session?.pages).toHaveLength(3);
    expect(loadedA.session?.pages[0].id).toBe('a-1');

    // Now let Chapter B succeed and confirm Chapter A's orphans ARE cleaned up post-commit
    const okReplace = await ctrl.save(chapterB);
    expect(okReplace.ok).toBe(true);
    const pageKeys = await mem.backend.getAllKeys(STUDIO_STORES.chapterPages);
    expect(pageKeys.every((k) => k.startsWith('chap-B:'))).toBe(true);
    expect(pageKeys).toHaveLength(3);
  });

  it('migrates legacy v2 session to v3, verifies full read-back, and preserves legacy backup record', async () => {
    const mem = createInMemoryAtomicBackend();
    const legacy = makeSession('legacy-v2', 2, 'leg');
    mem.stores.get(STUDIO_STORES.sessions)!.set('active-chapter-session', legacy);

    const ctrl = createChapterPersistenceController(mem.backend);
    const loaded = await ctrl.load();

    expect(loaded.migratedFromLegacy).toBe(true);
    expect(loaded.migrationWarning).toBeUndefined();
    expect(loaded.session).not.toBeNull();
    expect(loaded.session!.pages).toHaveLength(2);
    expect(loaded.session!.pages[0].balloons[0].bbox.rotation).toBe(-10);
    expect(loaded.session!.pages[1].balloons[0].shape).toBe('cloud');

    // Legacy record MUST remain untouched as backup
    expect(mem.stores.get(STUDIO_STORES.sessions)!.has('active-chapter-session')).toBe(true);
    // And v3 stores MUST have both pages & blobs
    expect((await mem.backend.getAllKeys(STUDIO_STORES.chapterPages)).length).toBe(2);
    expect((await mem.backend.getAllKeys(STUDIO_STORES.chapterBlobs)).length).toBe(2);
  });

  it('falls back to opening legacy project with a clear warning if migration write fails', async () => {
    const mem = createInMemoryAtomicBackend();
    const legacy = makeSession('legacy-fail', 2, 'lf');
    mem.stores.get(STUDIO_STORES.sessions)!.set('active-chapter-session', legacy);

    // Inject failure during v3 migration commit
    mem.setFailOnOp((op) => op.store === STUDIO_STORES.chapterBlobs);

    const ctrl = createChapterPersistenceController(mem.backend);
    const loaded = await ctrl.load();

    expect(loaded.migratedFromLegacy).toBe(false);
    expect(loaded.migrationWarning).toMatch(/No se pudo migrar/i);
    expect(loaded.session).not.toBeNull();
    expect(loaded.session!.pages).toHaveLength(2);
    expect(loaded.session!.pages[0].balloons[0].translatedText).toBe('Trad 1');
    // Legacy backup still intact
    expect(mem.stores.get(STUDIO_STORES.sessions)!.has('active-chapter-session')).toBe(true);
  });

  it('streams a 60-page chapter into a valid portable .mtyper.json Blob without losing pages or coordinates', async () => {
    const largeSession = makeSession('chap-60', 60, 'p60');
    const progressEvents: number[] = [];

    const blob = await buildChapterProjectBlob(largeSession, (curr) => {
      progressEvents.push(curr);
    });

    expect(progressEvents).toHaveLength(60);
    expect(progressEvents[0]).toBe(1);
    expect(progressEvents[59]).toBe(60);

    const text = await blob.text();
    const parsed = JSON.parse(text) as unknown;
    const validated = validateChapterProjectSession(parsed);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    expect(validated.session.pages).toHaveLength(60);
    expect(validated.session.pages[0].fileName).toBe('01.png');
    expect(validated.session.pages[59].fileName).toBe('60.png');
    expect(validated.session.pages[59].balloons[0].bbox.rotation).toBe(15);
    expect(validated.session.pages[59].balloons[0].shape).toBe('cloud');
    expect(validated.session.pages[59].rawImage).toBe(TINY_PNG_DATA_URL);
  });

  it('preserves per-bubble cleanedBubbleIds and leaves legacy inpainted pages with undefined cleanedBubbleIds ("por revisar")', async () => {
    const mem = createInMemoryAtomicBackend();
    const ctrl = createChapterPersistenceController(mem.backend);

    const session: ChapterProjectSession = {
      version: 2,
      chapterId: 'chap-clean-meta',
      savedAt: '2026-12-23T16:00:00.000Z',
      profileId: 'shonen-action',
      activePageIndex: 0,
      pages: [
        // Legacy page: has inpaintedImage, no cleanedBubbleIds
        createChapterPage('01-legacy.png', TINY_PNG_DATA_URL, {
          id: 'pg-legacy',
          inpaintedImage: TINY_PNG_DATA_URL,
          balloons: [
            {
              id: 'b1',
              bbox: { x: 10, y: 10, width: 100, height: 50 },
              shape: 'ellipse',
              role: 'dialogue',
              sourceText: 'Old',
              translatedText: 'Viejo',
            },
          ],
        }),
        // Modern partially cleaned page: knows exact cleanedBubbleIds
        createChapterPage('02-partial.png', TINY_PNG_DATA_URL, {
          id: 'pg-partial',
          inpaintedImage: TINY_PNG_DATA_URL,
          cleanStatus: 'partial',
          cleanedBubbleIds: ['b2a'],
          balloons: [
            {
              id: 'b2a',
              bbox: { x: 10, y: 10, width: 100, height: 50 },
              shape: 'ellipse',
              role: 'dialogue',
              sourceText: 'One',
              translatedText: 'Uno',
            },
            {
              id: 'b2b',
              bbox: { x: 10, y: 80, width: 100, height: 50 },
              shape: 'ellipse',
              role: 'dialogue',
              sourceText: 'Two',
              translatedText: 'Dos',
            },
          ],
        }),
      ],
    };

    const saved = await ctrl.save(session);
    expect(saved.ok).toBe(true);

    const reloaded = await createChapterPersistenceController(mem.backend).load();
    expect(reloaded.session).not.toBeNull();
    expect(reloaded.session!.pages[0].inpaintedImage).not.toBeNull();
    expect(reloaded.session!.pages[0].cleanedBubbleIds).toBeUndefined();
    expect(reloaded.session!.pages[1].cleanedBubbleIds).toEqual(['b2a']);
    expect(reloaded.session!.pages[1].cleanStatus).toBe('partial');

    // Also verify .mtyper.json export/import round-trip preserves both states identically
    const blob = await buildChapterProjectBlob(session);
    const validated = validateChapterProjectSession(JSON.parse(await blob.text()));
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    expect(validated.session.pages[0].cleanedBubbleIds).toBeUndefined();
    expect(validated.session.pages[1].cleanedBubbleIds).toEqual(['b2a']);
  });
});
