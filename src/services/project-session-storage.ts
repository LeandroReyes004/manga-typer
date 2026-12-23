import type { PageCleanStatus } from '../core/engine/chapter-batch-clean';
import type { PageOcrReadStatus } from '../core/engine/chapter-batch-ocr';
import {
  BUILTIN_LAYER_IDS,
  createDefaultLayers,
  type CanvasLayer,
} from '../core/types/layers';
import {
  validateProjectProfile,
  type BrushStroke,
  type MangaBubble,
  type ProjectProfile,
} from '../core/types/project-profile';
import { openStudioDb, STUDIO_STORES } from './studio-db';

const LEGACY_SESSIONS_STORE = STUDIO_STORES.sessions;
const LEGACY_V2_SESSION_KEY = 'active-chapter-session';
const LEGACY_V1_SESSION_KEY = 'active-session';

const CHAPTER_META_STORE = STUDIO_STORES.chapterMeta;
const CHAPTER_PAGES_STORE = STUDIO_STORES.chapterPages;
const CHAPTER_BLOBS_STORE = STUDIO_STORES.chapterBlobs;
const ACTIVE_CHAPTER_META_KEY = 'active-chapter-meta';

export type ChapterStoreName =
  | typeof CHAPTER_META_STORE
  | typeof CHAPTER_PAGES_STORE
  | typeof CHAPTER_BLOBS_STORE
  | typeof LEGACY_SESSIONS_STORE;

export interface ChapterPage {
  id: string;
  fileName: string;
  /** Either an in-memory `blob:` Object URL or a portable `data:image/...` URL */
  rawImage: string;
  inpaintedImage: string | null;
  width?: number;
  height?: number;
  balloons: MangaBubble[];
  layers: CanvasLayer[];
  activeLayerId: string;
  isSamplePage?: boolean;
  ocrReadStatus?: PageOcrReadStatus;
  ocrReadError?: string;
  cleanStatus?: PageCleanStatus;
  /** Exact bubble IDs cleaned onto `inpaintedImage` (undefined on legacy projects -> "por revisar") */
  cleanedBubbleIds?: string[];
  cleanError?: string;
  cleanSkippedUnsafeIds?: string[];
}

export interface ChapterProjectSession {
  version: 2;
  /** Unique identifier for the open chapter generation (used for atomic replacement without deleting previous chapter first) */
  chapterId?: string;
  savedAt: string;
  chapterTitle?: string;
  profileId: string;
  profileSnapshot?: ProjectProfile;
  activePageIndex: number;
  pages: ChapterPage[];
}

export interface StoredChapterMeta {
  version: 3;
  chapterId: string;
  savedAt: string;
  chapterTitle?: string;
  profileId: string;
  profileSnapshot?: ProjectProfile;
  activePageIndex: number;
  pageIds: string[];
}

export interface StoredChapterPageMeta {
  id: string;
  fileName: string;
  width?: number;
  height?: number;
  balloons: MangaBubble[];
  layers: CanvasLayer[];
  activeLayerId: string;
  isSamplePage?: boolean;
  hasInpainted: boolean;
  ocrReadStatus?: PageOcrReadStatus;
  ocrReadError?: string;
  cleanStatus?: PageCleanStatus;
  cleanedBubbleIds?: string[];
  cleanError?: string;
  cleanSkippedUnsafeIds?: string[];
}

export type ProjectImportResult =
  | { ok: true; session: ChapterProjectSession }
  | { ok: false; error: string };

export type ChapterSaveResult =
  | {
      ok: true;
      chapterId: string;
      writtenPages: number;
      writtenBlobs: number;
      deletedOrphans: number;
    }
  | { ok: false; error: string };

export interface ChapterLoadResult {
  session: ChapterProjectSession | null;
  migratedFromLegacy: boolean;
  migrationWarning?: string;
}

export type AtomicStorageOp =
  | { type: 'put'; store: ChapterStoreName; key: string; value: unknown }
  | { type: 'delete'; store: ChapterStoreName; key: string };

export interface ChapterStorageBackend {
  get<T = unknown>(store: ChapterStoreName, key: string): Promise<T | undefined>;
  getAllKeys(store: ChapterStoreName): Promise<string[]>;
  /**
   * Executes all operations inside a single ACID transaction.
   * If any operation fails, ALL writes in `ops` MUST be rolled back cleanly.
   */
  commitAtomic(ops: AtomicStorageOp[]): Promise<void>;
}

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

export function generateChapterId(): string {
  return `chap-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Sorts uploaded image files naturally by filename (e.g. `01.jpg`, `02.jpg`, `10.jpg`).
 */
export function sortFilesNaturally(files: File[]): File[] {
  return [...files].sort((a, b) => naturalCollator.compare(a.name, b.name));
}

export function createChapterPage(
  fileName: string,
  rawImage: string,
  options?: {
    id?: string;
    inpaintedImage?: string | null;
    width?: number;
    height?: number;
    balloons?: MangaBubble[];
    layers?: CanvasLayer[];
    activeLayerId?: string;
    isSamplePage?: boolean;
    ocrReadStatus?: PageOcrReadStatus;
    ocrReadError?: string;
    cleanStatus?: PageCleanStatus;
    cleanedBubbleIds?: string[];
    cleanError?: string;
    cleanSkippedUnsafeIds?: string[];
  },
): ChapterPage {
  const layers =
    options?.layers && options.layers.length > 0 ? options.layers : createDefaultLayers();
  return {
    id: options?.id ?? `page-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    fileName,
    rawImage,
    inpaintedImage: options?.inpaintedImage ?? null,
    ...(options?.width !== undefined ? { width: options.width } : {}),
    ...(options?.height !== undefined ? { height: options.height } : {}),
    balloons: options?.balloons ?? [],
    layers,
    activeLayerId: options?.activeLayerId ?? BUILTIN_LAYER_IDS.defaultBrush,
    isSamplePage: options?.isSamplePage ?? false,
    ...(options?.ocrReadStatus !== undefined ? { ocrReadStatus: options.ocrReadStatus } : {}),
    ...(options?.ocrReadError !== undefined ? { ocrReadError: options.ocrReadError } : {}),
    ...(options?.cleanStatus !== undefined ? { cleanStatus: options.cleanStatus } : {}),
    ...(options?.cleanedBubbleIds !== undefined
      ? { cleanedBubbleIds: options.cleanedBubbleIds }
      : {}),
    ...(options?.cleanError !== undefined ? { cleanError: options.cleanError } : {}),
    ...(options?.cleanSkippedUnsafeIds !== undefined
      ? { cleanSkippedUnsafeIds: options.cleanSkippedUnsafeIds }
      : {}),
  };
}

/**
 * Safely converts a `data:` URL directly to a binary `Blob` without network/fetch overhead.
 */
export function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new Error('Data URL de imagen inválida.');
  }
  const header = dataUrl.slice(0, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const mimeMatch = header.match(/^data:([^;]+)/i);
  const mime = mimeMatch ? mimeMatch[1] : 'image/png';
  const isBase64 = /;base64$/i.test(header);

  if (!isBase64) {
    return new Blob([decodeURIComponent(body)], { type: mime });
  }

  const binary = atob(body);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

/**
 * Converts a `data:` image URL into a lightweight `blob:` Object URL (when supported)
 * so batch operations on 60+ pages do not retain huge base64 strings in JS heap.
 */
export function dataUrlToCompactImageSrc(src: string): string {
  if (!src.startsWith('data:')) return src;
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    try {
      return URL.createObjectURL(dataUrlToBlob(src));
    } catch {
      return src;
    }
  }
  return src;
}

/**
 * Resolves either a `data:` URL or a `blob:` Object URL into a binary `Blob`.
 */
export async function imageSrcToBlob(src: string): Promise<Blob> {
  if (src.startsWith('data:')) {
    return dataUrlToBlob(src);
  }
  const res = await fetch(src);
  if (!res.ok) {
    throw new Error(`No se pudo leer el recurso de imagen (HTTP ${res.status}).`);
  }
  return res.blob();
}

/**
 * Converts a binary `Blob` into a `data:<mime>;base64,...` URL (used on demand by Python backend).
 */
export async function imageSrcToDataUrl(src: string): Promise<string> {
  if (src.startsWith('data:')) return src;
  const blob = await imageSrcToBlob(src);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const mime = blob.type || 'image/png';
  const parts: string[] = [`data:${mime};base64,`];
  // Chunk size divisible by 3 (192 KB) so base64 segments concatenate seamlessly
  const CHUNK_BYTES = 196608;
  for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
    const slice = bytes.subarray(offset, Math.min(bytes.length, offset + CHUNK_BYTES));
    parts.push(uint8ArrayToBase64(slice));
  }
  return parts.join('');
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const SUB_CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += SUB_CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + SUB_CHUNK));
  }
  return btoa(binary);
}

/**
 * Encodes a binary `Blob` as an array of compact ASCII base64 `Blob` parts
 * (chunked in 192 KB multiples of 3 bytes) without allocating a single giant JS string.
 */
async function appendBlobAsBase64Parts(blob: Blob, targetParts: BlobPart[]): Promise<void> {
  const mime = blob.type || 'image/png';
  targetParts.push(`"data:${mime};base64,`);
  const CHUNK_BYTES = 196608; // exact multiple of 3 bytes
  const total = blob.size;
  for (let offset = 0; offset < total; offset += CHUNK_BYTES) {
    const sliceBlob = blob.slice(offset, Math.min(total, offset + CHUNK_BYTES));
    const bytes = new Uint8Array(await sliceBlob.arrayBuffer());
    const b64Chunk = uint8ArrayToBase64(bytes);
    // Store immediately as an immutable Blob so V8 can GC the temporary JS string on the next chunk
    targetParts.push(new Blob([b64Chunk], { type: 'text/plain' }));
  }
  targetParts.push('"');
}

async function blobToImageSrc(blob: Blob): Promise<string> {
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    return URL.createObjectURL(blob);
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const mime = blob.type || 'image/png';
  return `data:${mime};base64,${uint8ArrayToBase64(bytes)}`;
}

/**
 * Revokes any `blob:` URLs from `previousPages` that are no longer referenced by `nextPages`.
 */
export function revokeUnusedObjectUrls(
  previousPages: ChapterPage[],
  nextPages: ChapterPage[],
): void {
  if (typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') return;
  const retained = new Set<string>();
  for (const p of nextPages) {
    if (p.rawImage.startsWith('blob:')) retained.add(p.rawImage);
    if (p.inpaintedImage?.startsWith('blob:')) retained.add(p.inpaintedImage);
  }
  for (const p of previousPages) {
    if (p.rawImage.startsWith('blob:') && !retained.has(p.rawImage)) {
      URL.revokeObjectURL(p.rawImage);
    }
    if (p.inpaintedImage?.startsWith('blob:') && !retained.has(p.inpaintedImage)) {
      URL.revokeObjectURL(p.inpaintedImage);
    }
  }
}

export function createIndexedDbChapterBackend(idbFactory?: IDBFactory): ChapterStorageBackend {
  return {
    async get<T = unknown>(store: ChapterStoreName, key: string): Promise<T | undefined> {
      const db = await openStudioDb(idbFactory);
      try {
        return await new Promise<T | undefined>((resolve, reject) => {
          const tx = db.transaction(store, 'readonly');
          const req = tx.objectStore(store).get(key);
          req.onsuccess = () => resolve(req.result as T | undefined);
          req.onerror = () => reject(req.error ?? new Error(`Error leyendo ${store}/${key}`));
        });
      } finally {
        db.close();
      }
    },

    async getAllKeys(store: ChapterStoreName): Promise<string[]> {
      const db = await openStudioDb(idbFactory);
      try {
        return await new Promise<string[]>((resolve, reject) => {
          const tx = db.transaction(store, 'readonly');
          const req = tx.objectStore(store).getAllKeys();
          req.onsuccess = () =>
            resolve(Array.isArray(req.result) ? req.result.map((k) => String(k)) : []);
          req.onerror = () => reject(req.error ?? new Error(`Error listando claves de ${store}`));
        });
      } finally {
        db.close();
      }
    },

    async commitAtomic(ops: AtomicStorageOp[]): Promise<void> {
      if (ops.length === 0) return;
      const db = await openStudioDb(idbFactory);
      const stores = Array.from(new Set(ops.map((o) => o.store)));
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(stores, 'readwrite');
          let failed = false;

          tx.oncomplete = () => resolve();
          tx.onabort = () =>
            reject(
              tx.error ?? new Error('Transacción de guardado abortada; se conservó la versión anterior.'),
            );
          tx.onerror = () => {
            if (!failed) {
              failed = true;
              reject(tx.error ?? new Error('Error en transacción atómica de IndexedDB.'));
            }
          };

          try {
            for (const op of ops) {
              const objStore = tx.objectStore(op.store);
              if (op.type === 'put') {
                objStore.put(op.value, op.key);
              } else {
                objStore.delete(op.key);
              }
            }
          } catch (err) {
            failed = true;
            try {
              tx.abort();
            } catch {
              // Ignore abort errors
            }
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        });
      } finally {
        db.close();
      }
    },
  };
}

function pageStorageKey(chapterId: string, pageId: string): string {
  return `${chapterId}:${pageId}`;
}

function rawBlobKey(chapterId: string, pageId: string): string {
  return `${chapterId}:${pageId}:raw`;
}

function inpaintBlobKey(chapterId: string, pageId: string): string {
  return `${chapterId}:${pageId}:inpaint`;
}

interface PersistedPageSnapshot {
  fileName: string;
  width?: number;
  height?: number;
  balloons: MangaBubble[];
  layers: CanvasLayer[];
  activeLayerId: string;
  isSamplePage?: boolean;
  ocrReadStatus?: PageOcrReadStatus;
  ocrReadError?: string;
  cleanStatus?: PageCleanStatus;
  cleanedBubbleIds?: string[];
  cleanError?: string;
  cleanSkippedUnsafeIds?: string[];
  rawImage: string;
  inpaintedImage: string | null;
}

interface PersistedChapterTracker {
  chapterId: string;
  pageIds: string[];
  pages: Map<string, PersistedPageSnapshot>;
}

function toStoredPageMeta(page: ChapterPage): StoredChapterPageMeta {
  return {
    id: page.id,
    fileName: page.fileName,
    ...(page.width !== undefined ? { width: page.width } : {}),
    ...(page.height !== undefined ? { height: page.height } : {}),
    balloons: page.balloons,
    layers: page.layers,
    activeLayerId: page.activeLayerId,
    isSamplePage: Boolean(page.isSamplePage),
    hasInpainted: Boolean(page.inpaintedImage),
    ...(page.ocrReadStatus !== undefined ? { ocrReadStatus: page.ocrReadStatus } : {}),
    ...(page.ocrReadError !== undefined ? { ocrReadError: page.ocrReadError } : {}),
    ...(page.cleanStatus !== undefined ? { cleanStatus: page.cleanStatus } : {}),
    ...(page.cleanedBubbleIds !== undefined
      ? { cleanedBubbleIds: page.cleanedBubbleIds }
      : {}),
    ...(page.cleanError !== undefined ? { cleanError: page.cleanError } : {}),
    ...(page.cleanSkippedUnsafeIds !== undefined
      ? { cleanSkippedUnsafeIds: page.cleanSkippedUnsafeIds }
      : {}),
  };
}

function isPageMetaDirty(page: ChapterPage, prev: PersistedPageSnapshot | undefined): boolean {
  if (!prev) return true;
  return (
    prev.fileName !== page.fileName ||
    prev.width !== page.width ||
    prev.height !== page.height ||
    prev.balloons !== page.balloons ||
    prev.layers !== page.layers ||
    prev.activeLayerId !== page.activeLayerId ||
    Boolean(prev.isSamplePage) !== Boolean(page.isSamplePage) ||
    Boolean(prev.inpaintedImage) !== Boolean(page.inpaintedImage) ||
    prev.ocrReadStatus !== page.ocrReadStatus ||
    prev.ocrReadError !== page.ocrReadError ||
    prev.cleanStatus !== page.cleanStatus ||
    prev.cleanedBubbleIds !== page.cleanedBubbleIds ||
    prev.cleanError !== page.cleanError ||
    prev.cleanSkippedUnsafeIds !== page.cleanSkippedUnsafeIds
  );
}

/**
 * Creates a per-page Blob persistence controller supporting:
 * - Incremental dirty-only writes inside ONE atomic transaction (rollback on mid-save failure)
 * - Safe chapter replacement (never deletes old chapter until new chapter is committed)
 * - Safe legacy v1/v2 -> v3 migration preserving legacy backup + full read-back verification
 */
export function createChapterPersistenceController(backend: ChapterStorageBackend) {
  let lastCommitted: PersistedChapterTracker | null = null;
  let saveQueue: Promise<unknown> = Promise.resolve();

  const snapshotTracker = (chapterId: string, pages: ChapterPage[]): PersistedChapterTracker => {
    const map = new Map<string, PersistedPageSnapshot>();
    for (const p of pages) {
      map.set(p.id, {
        fileName: p.fileName,
        width: p.width,
        height: p.height,
        balloons: p.balloons,
        layers: p.layers,
        activeLayerId: p.activeLayerId,
        isSamplePage: p.isSamplePage,
        ocrReadStatus: p.ocrReadStatus,
        ocrReadError: p.ocrReadError,
        cleanStatus: p.cleanStatus,
        cleanedBubbleIds: p.cleanedBubbleIds,
        cleanError: p.cleanError,
        cleanSkippedUnsafeIds: p.cleanSkippedUnsafeIds,
        rawImage: p.rawImage,
        inpaintedImage: p.inpaintedImage,
      });
    }
    return { chapterId, pageIds: pages.map((p) => p.id), pages: map };
  };

  const cleanupOldChapterOrphans = async (
    activeChapterId: string,
    activePageIds: Set<string>,
  ): Promise<number> => {
    const deleteOps: AtomicStorageOp[] = [];
    const activePrefix = `${activeChapterId}:`;

    const [pageKeys, blobKeys] = await Promise.all([
      backend.getAllKeys(CHAPTER_PAGES_STORE),
      backend.getAllKeys(CHAPTER_BLOBS_STORE),
    ]);

    for (const key of pageKeys) {
      if (!key.startsWith(activePrefix)) {
        deleteOps.push({ type: 'delete', store: CHAPTER_PAGES_STORE, key });
      } else {
        const pid = key.slice(activePrefix.length);
        if (!activePageIds.has(pid)) {
          deleteOps.push({ type: 'delete', store: CHAPTER_PAGES_STORE, key });
        }
      }
    }

    for (const key of blobKeys) {
      if (!key.startsWith(activePrefix)) {
        deleteOps.push({ type: 'delete', store: CHAPTER_BLOBS_STORE, key });
      } else {
        const rest = key.slice(activePrefix.length);
        const pid = rest.replace(/:(raw|inpaint)$/, '');
        if (!activePageIds.has(pid)) {
          deleteOps.push({ type: 'delete', store: CHAPTER_BLOBS_STORE, key });
        }
      }
    }

    if (deleteOps.length > 0) {
      await backend.commitAtomic(deleteOps);
    }
    return deleteOps.length;
  };

  const verifyChapterComplete = async (expectedChapterId: string): Promise<boolean> => {
    const meta = await backend.get<StoredChapterMeta>(CHAPTER_META_STORE, ACTIVE_CHAPTER_META_KEY);
    if (!meta || meta.version !== 3 || meta.chapterId !== expectedChapterId) return false;
    if (!Array.isArray(meta.pageIds) || meta.pageIds.length === 0) return false;

    for (const pageId of meta.pageIds) {
      const pageMeta = await backend.get<StoredChapterPageMeta>(
        CHAPTER_PAGES_STORE,
        pageStorageKey(expectedChapterId, pageId),
      );
      if (!pageMeta || pageMeta.id !== pageId) return false;

      const rawBlob = await backend.get<Blob>(
        CHAPTER_BLOBS_STORE,
        rawBlobKey(expectedChapterId, pageId),
      );
      if (!rawBlob || !(rawBlob instanceof Blob) || rawBlob.size <= 0) return false;

      if (pageMeta.hasInpainted) {
        const inpBlob = await backend.get<Blob>(
          CHAPTER_BLOBS_STORE,
          inpaintBlobKey(expectedChapterId, pageId),
        );
        if (!inpBlob || !(inpBlob instanceof Blob) || inpBlob.size <= 0) return false;
      }
    }

    return true;
  };

  const readV3Chapter = async (): Promise<ChapterProjectSession | null> => {
    const meta = await backend.get<StoredChapterMeta>(CHAPTER_META_STORE, ACTIVE_CHAPTER_META_KEY);
    if (!meta || meta.version !== 3 || !meta.chapterId || !Array.isArray(meta.pageIds)) {
      return null;
    }
    if (meta.pageIds.length === 0) return null;

    const loadedPages: ChapterPage[] = [];
    for (const pageId of meta.pageIds) {
      const pageMeta = await backend.get<StoredChapterPageMeta>(
        CHAPTER_PAGES_STORE,
        pageStorageKey(meta.chapterId, pageId),
      );
      if (!pageMeta) {
        throw new Error(`Falta el registro de la página ${pageId} en IndexedDB.`);
      }

      const rawBlob = await backend.get<Blob>(
        CHAPTER_BLOBS_STORE,
        rawBlobKey(meta.chapterId, pageId),
      );
      if (!rawBlob || !(rawBlob instanceof Blob) || rawBlob.size <= 0) {
        throw new Error(`Falta la imagen binaria de la página ${pageMeta.fileName}.`);
      }

      const rawImage = await blobToImageSrc(rawBlob);
      let inpaintedImage: string | null = null;
      if (pageMeta.hasInpainted) {
        const inpBlob = await backend.get<Blob>(
          CHAPTER_BLOBS_STORE,
          inpaintBlobKey(meta.chapterId, pageId),
        );
        if (!inpBlob || !(inpBlob instanceof Blob) || inpBlob.size <= 0) {
          throw new Error(`Falta la imagen limpia de la página ${pageMeta.fileName}.`);
        }
        inpaintedImage = await blobToImageSrc(inpBlob);
      }

      const sanitizedLayers = sanitizeLayers(pageMeta.layers);
      const sanitizedBalloons = sanitizeBubbles(pageMeta.balloons);
      const activeLayerId = sanitizedLayers.some((l) => l.id === pageMeta.activeLayerId)
        ? pageMeta.activeLayerId
        : sanitizedLayers.find((l) => l.kind === 'brush')?.id ?? BUILTIN_LAYER_IDS.typesetting;

      loadedPages.push(
        createChapterPage(pageMeta.fileName, rawImage, {
          id: pageMeta.id,
          inpaintedImage,
          width:
            typeof pageMeta.width === 'number' && Number.isFinite(pageMeta.width) && pageMeta.width > 0
              ? pageMeta.width
              : undefined,
          height:
            typeof pageMeta.height === 'number' && Number.isFinite(pageMeta.height) && pageMeta.height > 0
              ? pageMeta.height
              : undefined,
          balloons: sanitizedBalloons,
          layers: sanitizedLayers,
          activeLayerId,
          isSamplePage: Boolean(pageMeta.isSamplePage),
          ocrReadStatus:
            pageMeta.ocrReadStatus === 'done' ||
            pageMeta.ocrReadStatus === 'failed' ||
            pageMeta.ocrReadStatus === 'unread'
              ? pageMeta.ocrReadStatus
              : undefined,
          ocrReadError:
            typeof pageMeta.ocrReadError === 'string' && pageMeta.ocrReadError
              ? pageMeta.ocrReadError
              : undefined,
          cleanStatus:
            pageMeta.cleanStatus === 'uncleaned' ||
            pageMeta.cleanStatus === 'partial' ||
            pageMeta.cleanStatus === 'done' ||
            pageMeta.cleanStatus === 'review' ||
            pageMeta.cleanStatus === 'failed'
              ? pageMeta.cleanStatus
              : undefined,
          cleanedBubbleIds: Array.isArray(pageMeta.cleanedBubbleIds)
            ? pageMeta.cleanedBubbleIds.filter((id): id is string => typeof id === 'string')
            : undefined,
          cleanError:
            typeof pageMeta.cleanError === 'string' && pageMeta.cleanError
              ? pageMeta.cleanError
              : undefined,
          cleanSkippedUnsafeIds: Array.isArray(pageMeta.cleanSkippedUnsafeIds)
            ? pageMeta.cleanSkippedUnsafeIds.filter((id): id is string => typeof id === 'string')
            : undefined,
        }),
      );
    }

    let profileSnapshot: ProjectProfile | undefined;
    if (meta.profileSnapshot !== undefined) {
      const vp = validateProjectProfile(meta.profileSnapshot);
      if (vp.ok) profileSnapshot = vp.profile;
    }

    const activePageIndex = Math.max(
      0,
      Math.min(loadedPages.length - 1, Math.floor(meta.activePageIndex || 0)),
    );

    const session: ChapterProjectSession = {
      version: 2,
      chapterId: meta.chapterId,
      savedAt: meta.savedAt,
      chapterTitle: meta.chapterTitle,
      profileId: meta.profileId,
      profileSnapshot,
      activePageIndex,
      pages: loadedPages,
    };

    lastCommitted = snapshotTracker(meta.chapterId, loadedPages);
    return session;
  };

  const saveChapterInternal = async (
    session: ChapterProjectSession,
  ): Promise<ChapterSaveResult> => {
    if (session.pages.length === 0) {
      return { ok: false, error: 'No hay páginas para guardar.' };
    }

    const chapterId = session.chapterId || lastCommitted?.chapterId || generateChapterId();
    const isSameChapter = lastCommitted?.chapterId === chapterId;
    const prevPages = isSameChapter ? lastCommitted!.pages : new Map<string, PersistedPageSnapshot>();

    // Phase 1: Prepare binary Blobs ONLY for new or changed images BEFORE opening the DB transaction
    const ops: AtomicStorageOp[] = [];
    let writtenPages = 0;
    let writtenBlobs = 0;

    try {
      for (const page of session.pages) {
        const prev = prevPages.get(page.id);
        const rawChanged = !prev || prev.rawImage !== page.rawImage;
        const inpaintChanged = !prev || prev.inpaintedImage !== page.inpaintedImage;
        const metaChanged = isPageMetaDirty(page, prev);

        if (rawChanged) {
          const rawBlob = await imageSrcToBlob(page.rawImage);
          ops.push({
            type: 'put',
            store: CHAPTER_BLOBS_STORE,
            key: rawBlobKey(chapterId, page.id),
            value: rawBlob,
          });
          writtenBlobs += 1;
        }

        if (inpaintChanged) {
          if (page.inpaintedImage) {
            const inpBlob = await imageSrcToBlob(page.inpaintedImage);
            ops.push({
              type: 'put',
              store: CHAPTER_BLOBS_STORE,
              key: inpaintBlobKey(chapterId, page.id),
              value: inpBlob,
            });
            writtenBlobs += 1;
          } else if (prev?.inpaintedImage) {
            ops.push({
              type: 'delete',
              store: CHAPTER_BLOBS_STORE,
              key: inpaintBlobKey(chapterId, page.id),
            });
          }
        }

        if (metaChanged || rawChanged || inpaintChanged) {
          ops.push({
            type: 'put',
            store: CHAPTER_PAGES_STORE,
            key: pageStorageKey(chapterId, page.id),
            value: toStoredPageMeta(page),
          });
          writtenPages += 1;
        }
      }

      // If pages were removed within the SAME chapter, include their removal in the SAME atomic commit
      // (When replacing with a DIFFERENT chapterId, NEVER delete the old chapter until the new one commits!)
      const currentIds = new Set(session.pages.map((p) => p.id));
      let deletedInCommit = 0;
      if (isSameChapter && lastCommitted) {
        for (const oldId of lastCommitted.pageIds) {
          if (!currentIds.has(oldId)) {
            ops.push({
              type: 'delete',
              store: CHAPTER_PAGES_STORE,
              key: pageStorageKey(chapterId, oldId),
            });
            ops.push({
              type: 'delete',
              store: CHAPTER_BLOBS_STORE,
              key: rawBlobKey(chapterId, oldId),
            });
            ops.push({
              type: 'delete',
              store: CHAPTER_BLOBS_STORE,
              key: inpaintBlobKey(chapterId, oldId),
            });
            deletedInCommit += 3;
          }
        }
      }

      const nextMeta: StoredChapterMeta = {
        version: 3,
        chapterId,
        savedAt: session.savedAt,
        chapterTitle: session.chapterTitle,
        profileId: session.profileId,
        profileSnapshot: session.profileSnapshot,
        activePageIndex: Math.max(
          0,
          Math.min(session.pages.length - 1, Math.floor(session.activePageIndex || 0)),
        ),
        pageIds: session.pages.map((p) => p.id),
      };

      ops.push({
        type: 'put',
        store: CHAPTER_META_STORE,
        key: ACTIVE_CHAPTER_META_KEY,
        value: nextMeta,
      });

      // Phase 2: Single atomic transaction (all-or-nothing)
      await backend.commitAtomic(ops);
      lastCommitted = snapshotTracker(chapterId, session.pages);

      // Phase 3: Post-commit orphan cleanup (ONLY after the new chapter is safely committed!)
      let deletedOrphans = deletedInCommit;
      if (!isSameChapter) {
        try {
          deletedOrphans += await cleanupOldChapterOrphans(chapterId, currentIds);
        } catch {
          // Non-fatal: active chapter is already safely committed
        }
      }

      return { ok: true, chapterId, writtenPages, writtenBlobs, deletedOrphans };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Error desconocido al guardar el capítulo en IndexedDB.',
      };
    }
  };

  const save = (session: ChapterProjectSession): Promise<ChapterSaveResult> => {
    const task = saveQueue.then(() => saveChapterInternal(session));
    saveQueue = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  };

  const load = async (): Promise<ChapterLoadResult> => {
    // 1. Try reading v3 per-page Blob format first
    let v3Error: string | null = null;
    try {
      const existingV3 = await readV3Chapter();
      if (existingV3) {
        return { session: existingV3, migratedFromLegacy: false };
      }
    } catch (err) {
      v3Error = err instanceof Error ? err.message : String(err);
    }

    // 2. Fallback / Migration from legacy v2 (`active-chapter-session`) or v1 (`active-session`)
    let legacyRaw: unknown;
    try {
      legacyRaw =
        (await backend.get(LEGACY_SESSIONS_STORE, LEGACY_V2_SESSION_KEY)) ??
        (await backend.get(LEGACY_SESSIONS_STORE, LEGACY_V1_SESSION_KEY));
    } catch (err) {
      return {
        session: null,
        migratedFromLegacy: false,
        migrationWarning:
          err instanceof Error
            ? `No se pudo leer el almacenamiento local: ${err.message}`
            : 'No se pudo leer el almacenamiento local.',
      };
    }

    if (!legacyRaw) {
      return {
        session: null,
        migratedFromLegacy: false,
        ...(v3Error
          ? {
              migrationWarning: `La sesión por página no se pudo leer (${v3Error}) y no hay respaldo antiguo.`,
            }
          : {}),
      };
    }

    const validated = validateChapterProjectSession(legacyRaw);
    if (!validated.ok) {
      return {
        session: null,
        migratedFromLegacy: false,
        migrationWarning: `Respaldo antiguo inválido: ${validated.error}`,
      };
    }

    const legacySession: ChapterProjectSession = {
      ...validated.session,
      chapterId: generateChapterId(),
    };

    // Attempt safe atomic migration to v3 WITHOUT deleting the legacy backup record!
    const migratedSave = await save(legacySession);
    if (!migratedSave.ok) {
      return {
        session: legacySession,
        migratedFromLegacy: false,
        migrationWarning: `No se pudo migrar automáticamente a guardado por página (${migratedSave.error}). Se abrió tu proyecto antiguo de respaldo sin pérdida de datos.`,
      };
    }

    // Verify full read-back of the migrated v3 chapter before trusting it
    try {
      const verified = await verifyChapterComplete(migratedSave.chapterId);
      if (!verified) {
        throw new Error('La comprobación de lectura tras migrar detectó páginas o imágenes incompletas.');
      }
      const hydratedV3 = await readV3Chapter();
      if (!hydratedV3 || hydratedV3.pages.length !== legacySession.pages.length) {
        throw new Error('La lectura del capítulo migrado no coincide con el número de páginas original.');
      }
      return {
        session: hydratedV3,
        migratedFromLegacy: true,
      };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      // Reset tracker so future saves don't assume v3 matched
      lastCommitted = null;
      return {
        session: legacySession,
        migratedFromLegacy: false,
        migrationWarning: `La verificación tras migrar falló (${reason}). Se abrió tu proyecto antiguo de respaldo sin pérdida de datos.`,
      };
    }
  };

  const resetTracker = () => {
    lastCommitted = null;
  };

  return { save, load, verifyChapterComplete, resetTracker };
}

const defaultController = createChapterPersistenceController(createIndexedDbChapterBackend());

export async function saveActiveChapterToIdb(
  session: ChapterProjectSession,
): Promise<ChapterSaveResult> {
  return defaultController.save(session);
}

export async function loadActiveChapterFromIdb(): Promise<ChapterLoadResult> {
  return defaultController.load();
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

const VALID_BUBBLE_SHAPES = new Set([
  'ellipse',
  'rectangle',
  'spiky',
  'cloud',
  'caption',
]);

function isValidBubble(raw: unknown): raw is MangaBubble {
  if (!isRecord(raw)) return false;
  if (typeof raw.id !== 'string' || !raw.id) return false;
  if (!isRecord(raw.bbox)) return false;
  const { x, y, width, height } = raw.bbox;
  return (
    typeof x === 'number' &&
    Number.isFinite(x) &&
    typeof y === 'number' &&
    Number.isFinite(y) &&
    typeof width === 'number' &&
    Number.isFinite(width) &&
    typeof height === 'number' &&
    Number.isFinite(height) &&
    typeof raw.shape === 'string' &&
    typeof raw.role === 'string'
  );
}

function isValidStroke(raw: unknown): raw is BrushStroke {
  if (!isRecord(raw)) return false;
  if (typeof raw.id !== 'string' || !raw.id) return false;
  if (typeof raw.size !== 'number' || !Number.isFinite(raw.size) || raw.size <= 0) return false;
  if (typeof raw.opacity !== 'number' || !Number.isFinite(raw.opacity)) return false;
  if (!Array.isArray(raw.points)) return false;

  if (raw.mode === 'white' || raw.mode === 'black' || raw.mode === 'screentone') {
    return true;
  }

  if (raw.mode === 'custom') {
    return typeof raw.color === 'string' && raw.color.trim().length > 0;
  }

  if (raw.mode === 'clone') {
    if (!isRecord(raw.clonePatch)) return false;
    const p = raw.clonePatch;
    const validPatch =
      typeof p.x === 'number' &&
      Number.isFinite(p.x) &&
      typeof p.y === 'number' &&
      Number.isFinite(p.y) &&
      typeof p.width === 'number' &&
      Number.isFinite(p.width) &&
      p.width > 0 &&
      typeof p.height === 'number' &&
      Number.isFinite(p.height) &&
      p.height > 0 &&
      typeof p.dataUrl === 'string' &&
      p.dataUrl.startsWith('data:image/');
    if (!validPatch) return false;

    if (raw.cloneOffset !== undefined) {
      if (
        !isRecord(raw.cloneOffset) ||
        typeof raw.cloneOffset.x !== 'number' ||
        !Number.isFinite(raw.cloneOffset.x) ||
        typeof raw.cloneOffset.y !== 'number' ||
        !Number.isFinite(raw.cloneOffset.y)
      ) {
        return false;
      }
    }
    return true;
  }

  return false;
}

function sanitizeLayers(rawLayers: unknown, fallbackStrokes: BrushStroke[] = []): CanvasLayer[] {
  if (!Array.isArray(rawLayers) || rawLayers.length === 0) {
    return createDefaultLayers(fallbackStrokes);
  }

  const validKinds = new Set(['base', 'inpaint', 'brush', 'typesetting', 'free-text', 'guides']);
  const parsed: CanvasLayer[] = [];

  for (const item of rawLayers) {
    if (!isRecord(item)) continue;
    if (typeof item.id !== 'string' || typeof item.name !== 'string') continue;
    if (typeof item.kind !== 'string' || !validKinds.has(item.kind)) continue;

    parsed.push({
      id: item.id,
      name: item.name,
      kind: item.kind as CanvasLayer['kind'],
      builtIn: Boolean(item.builtIn),
      visible: item.visible !== false,
      locked: Boolean(item.locked),
      opacity:
        typeof item.opacity === 'number'
          ? Math.max(0, Math.min(1, item.opacity))
          : 1,
      strokes:
        item.kind === 'brush'
          ? Array.isArray(item.strokes)
            ? item.strokes.filter(isValidStroke)
            : []
          : undefined,
    });
  }

  if (parsed.length === 0) {
    return createDefaultLayers(fallbackStrokes);
  }

  // Ensure mandatory built-in layers exist
  const defaultStack = createDefaultLayers();
  for (const required of defaultStack) {
    if (required.builtIn && !parsed.some((l) => l.kind === required.kind)) {
      if (required.kind === 'base') parsed.unshift(required);
      else parsed.push(required);
    }
  }

  return parsed;
}

function sanitizeBubbles(rawBubbles: unknown): MangaBubble[] {
  if (!Array.isArray(rawBubbles)) return [];
  const out: MangaBubble[] = [];
  for (const b of rawBubbles) {
    if (isValidBubble(b)) {
      const safeRotation =
        typeof b.bbox.rotation === 'number' && Number.isFinite(b.bbox.rotation)
          ? b.bbox.rotation
          : undefined;
      const safeShape = VALID_BUBBLE_SHAPES.has(b.shape) ? b.shape : 'ellipse';
      out.push({
        ...b,
        shape: safeShape,
        bbox: {
          x: b.bbox.x,
          y: b.bbox.y,
          width: b.bbox.width,
          height: b.bbox.height,
          ...(safeRotation !== undefined ? { rotation: safeRotation } : {}),
        },
        sourceText: typeof b.sourceText === 'string' ? b.sourceText : '',
        translatedText: typeof b.translatedText === 'string' ? b.translatedText : '',
      });
    }
  }
  return out;
}

export function validateChapterProjectSession(raw: unknown): ProjectImportResult {
  if (!isRecord(raw)) {
    return { ok: false, error: 'El archivo .mtyper.json no contiene un objeto válido.' };
  }

  let profileSnapshot: ProjectProfile | undefined;
  const rawProfile = raw.profileSnapshot ?? raw.profile;
  if (rawProfile !== undefined) {
    const validatedProfile = validateProjectProfile(rawProfile);
    if (validatedProfile.ok) {
      profileSnapshot = validatedProfile.profile;
    }
  }

  const profileId =
    typeof raw.profileId === 'string' && raw.profileId.trim()
      ? raw.profileId.trim()
      : profileSnapshot?.id ?? 'shonen-action';

  // Version 2 multi-page chapter format
  if (Array.isArray(raw.pages) && raw.pages.length > 0) {
    const pages: ChapterPage[] = [];
    raw.pages.forEach((p, idx) => {
      if (!isRecord(p)) return;
      const rawImage =
        typeof p.rawImage === 'string'
          ? p.rawImage
          : typeof p.baseImageDataUrl === 'string'
            ? p.baseImageDataUrl
            : '';
      if (!rawImage) return;

      const legacyStrokes = Array.isArray(p.brushStrokes)
        ? p.brushStrokes.filter(isValidStroke)
        : [];
      const layers = sanitizeLayers(p.layers ?? p.customLayers, legacyStrokes);
      const balloons = sanitizeBubbles(p.balloons ?? p.bubbles);

      pages.push(
        createChapterPage(
          typeof p.fileName === 'string' && p.fileName ? p.fileName : `pagina-${idx + 1}.png`,
          rawImage,
          {
            id: typeof p.id === 'string' && p.id ? p.id : undefined,
            inpaintedImage:
              typeof p.inpaintedImage === 'string'
                ? p.inpaintedImage
                : typeof p.inpaintedImageDataUrl === 'string'
                  ? p.inpaintedImageDataUrl
                  : null,
            width:
              typeof p.width === 'number' && Number.isFinite(p.width) && p.width > 0
                ? p.width
                : undefined,
            height:
              typeof p.height === 'number' && Number.isFinite(p.height) && p.height > 0
                ? p.height
                : undefined,
            balloons,
            layers,
            activeLayerId:
              typeof p.activeLayerId === 'string' && layers.some((l) => l.id === p.activeLayerId)
                ? p.activeLayerId
                : layers.find((l) => l.kind === 'brush')?.id ?? BUILTIN_LAYER_IDS.typesetting,
            isSamplePage: Boolean(p.isSamplePage),
            ocrReadStatus:
              p.ocrReadStatus === 'done' ||
              p.ocrReadStatus === 'failed' ||
              p.ocrReadStatus === 'unread'
                ? p.ocrReadStatus
                : undefined,
            ocrReadError:
              typeof p.ocrReadError === 'string' && p.ocrReadError ? p.ocrReadError : undefined,
            cleanStatus:
              p.cleanStatus === 'uncleaned' ||
              p.cleanStatus === 'partial' ||
              p.cleanStatus === 'done' ||
              p.cleanStatus === 'review' ||
              p.cleanStatus === 'failed'
                ? p.cleanStatus
                : undefined,
            cleanedBubbleIds: Array.isArray(p.cleanedBubbleIds)
              ? p.cleanedBubbleIds.filter((id): id is string => typeof id === 'string')
              : undefined,
            cleanError:
              typeof p.cleanError === 'string' && p.cleanError ? p.cleanError : undefined,
            cleanSkippedUnsafeIds: Array.isArray(p.cleanSkippedUnsafeIds)
              ? p.cleanSkippedUnsafeIds.filter((id): id is string => typeof id === 'string')
              : undefined,
          },
        ),
      );
    });

    if (pages.length === 0) {
      return { ok: false, error: 'El proyecto no contiene ninguna página con imagen válida.' };
    }

    const activePageIndex =
      typeof raw.activePageIndex === 'number'
        ? Math.max(0, Math.min(pages.length - 1, Math.floor(raw.activePageIndex)))
        : 0;

    return {
      ok: true,
      session: {
        version: 2,
        chapterId: typeof raw.chapterId === 'string' && raw.chapterId ? raw.chapterId : undefined,
        savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : new Date().toISOString(),
        chapterTitle: typeof raw.chapterTitle === 'string' ? raw.chapterTitle : undefined,
        profileId,
        profileSnapshot,
        activePageIndex,
        pages,
      },
    };
  }

  // Legacy v1 single-page `.mtyper.json` compatibility
  const rawBubbles = raw.bubbles ?? raw.balloons;
  if (!Array.isArray(rawBubbles)) {
    return {
      ok: false,
      error: 'El proyecto no contiene páginas ni una lista válida de globos.',
    };
  }

  const baseImage = typeof raw.baseImageDataUrl === 'string' ? raw.baseImageDataUrl : '';
  const brushStrokes = Array.isArray(raw.brushStrokes)
    ? raw.brushStrokes.filter(isValidStroke)
    : [];

  const singlePage = createChapterPage(
    typeof raw.imageName === 'string' && raw.imageName ? raw.imageName : 'pagina-01.png',
    baseImage,
    {
      inpaintedImage:
        typeof raw.inpaintedImageDataUrl === 'string' ? raw.inpaintedImageDataUrl : null,
      width:
        typeof raw.width === 'number' && Number.isFinite(raw.width) && raw.width > 0
          ? raw.width
          : undefined,
      height:
        typeof raw.height === 'number' && Number.isFinite(raw.height) && raw.height > 0
          ? raw.height
          : undefined,
      balloons: sanitizeBubbles(rawBubbles),
      layers: createDefaultLayers(brushStrokes),
      isSamplePage: Boolean(raw.isSamplePage),
    },
  );

  return {
    ok: true,
    session: {
      version: 2,
      savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : new Date().toISOString(),
      profileId,
      profileSnapshot,
      activePageIndex: 0,
      pages: [singlePage],
    },
  };
}

/**
 * Assembles a portable `.mtyper.json` `Blob` sequentially page-by-page using chunked
 * `BlobPart[]` pieces so large chapters (60+ / 200+ pages) never allocate all base64 strings
 * or a single giant JSON string in JS heap at once.
 */
export async function buildChapterProjectBlob(
  session: ChapterProjectSession,
  onProgress?: (current: number, total: number, fileName: string) => void,
): Promise<Blob> {
  const parts: BlobPart[] = [];
  const headerFields: Record<string, unknown> = {
    version: 2,
    savedAt: session.savedAt,
    ...(session.chapterTitle !== undefined ? { chapterTitle: session.chapterTitle } : {}),
    profileId: session.profileId,
    ...(session.profileSnapshot !== undefined ? { profileSnapshot: session.profileSnapshot } : {}),
    activePageIndex: session.activePageIndex,
  };

  // Serialize header object without its closing `}` so we can stream `"pages": [...]`
  const headerJson = JSON.stringify(headerFields);
  parts.push(`${headerJson.slice(0, -1)},"pages":[`);

  const total = session.pages.length;
  for (let i = 0; i < total; i += 1) {
    const page = session.pages[i];
    onProgress?.(i + 1, total, page.fileName);

    if (i > 0) parts.push(',');

    const metaPrefix = JSON.stringify({
      id: page.id,
      fileName: page.fileName,
      ...(page.width !== undefined ? { width: page.width } : {}),
      ...(page.height !== undefined ? { height: page.height } : {}),
      balloons: page.balloons,
      layers: page.layers,
      activeLayerId: page.activeLayerId,
      isSamplePage: Boolean(page.isSamplePage),
      ...(page.ocrReadStatus !== undefined ? { ocrReadStatus: page.ocrReadStatus } : {}),
      ...(page.ocrReadError !== undefined ? { ocrReadError: page.ocrReadError } : {}),
      ...(page.cleanStatus !== undefined ? { cleanStatus: page.cleanStatus } : {}),
      ...(page.cleanedBubbleIds !== undefined
        ? { cleanedBubbleIds: page.cleanedBubbleIds }
        : {}),
      ...(page.cleanError !== undefined ? { cleanError: page.cleanError } : {}),
      ...(page.cleanSkippedUnsafeIds !== undefined
        ? { cleanSkippedUnsafeIds: page.cleanSkippedUnsafeIds }
        : {}),
    });
    parts.push(`${metaPrefix.slice(0, -1)},"rawImage":`);

    if (page.rawImage.startsWith('data:')) {
      parts.push(new Blob([JSON.stringify(page.rawImage)], { type: 'text/plain' }));
    } else {
      const rawBlob = await imageSrcToBlob(page.rawImage);
      await appendBlobAsBase64Parts(rawBlob, parts);
    }

    parts.push(',"inpaintedImage":');
    if (!page.inpaintedImage) {
      parts.push('null');
    } else if (page.inpaintedImage.startsWith('data:')) {
      parts.push(new Blob([JSON.stringify(page.inpaintedImage)], { type: 'text/plain' }));
    } else {
      const inpBlob = await imageSrcToBlob(page.inpaintedImage);
      await appendBlobAsBase64Parts(inpBlob, parts);
    }

    parts.push('}');

    // Yield briefly every 4 pages so progress UI repaints smoothly on large chapters
    if ((i + 1) % 4 === 0 && typeof setTimeout === 'function') {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  parts.push(']}');
  return new Blob(parts, { type: 'application/json' });
}

export async function exportChapterProjectFile(
  session: ChapterProjectSession,
  filenameStem?: string,
  onProgress?: (current: number, total: number, fileName: string) => void,
): Promise<void> {
  const safeStem = (filenameStem || session.chapterTitle || session.profileSnapshot?.id || 'capitulo')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-');
  const blob = await buildChapterProjectBlob(session, onProgress);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = `${safeStem}.mtyper.json`;
  link.href = url;
  link.click();
  URL.revokeObjectURL(url);
}

export async function importChapterProjectFile(file: File): Promise<ProjectImportResult> {
  try {
    const text = await file.text();
    const parsed: unknown = JSON.parse(text);
    const validated = validateChapterProjectSession(parsed);
    if (!validated.ok) return validated;

    // Convert imported data URLs to lightweight in-memory Object URLs (Blob-backed)
    // and assign a fresh chapterId so saving never deletes the previous chapter until commit succeeds
    const hydratedPages: ChapterPage[] = [];
    for (const page of validated.session.pages) {
      const rawBlob = await imageSrcToBlob(page.rawImage);
      const rawUrl = await blobToImageSrc(rawBlob);
      let inpaintUrl: string | null = null;
      if (page.inpaintedImage) {
        const inpBlob = await imageSrcToBlob(page.inpaintedImage);
        inpaintUrl = await blobToImageSrc(inpBlob);
      }
      hydratedPages.push({
        ...page,
        rawImage: rawUrl,
        inpaintedImage: inpaintUrl,
      });
    }

    return {
      ok: true,
      session: {
        ...validated.session,
        chapterId: generateChapterId(),
        pages: hydratedPages,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Archivo .mtyper.json inválido: ${err.message}`
          : 'No se pudo leer el archivo de proyecto.',
    };
  }
}
