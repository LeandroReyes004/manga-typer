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

const IDB_NAME = 'manga-typer-studio-db';
const IDB_VERSION = 2;
const SESSIONS_STORE = 'sessions';
const ACTIVE_SESSION_KEY = 'active-chapter-session';

export interface ChapterPage {
  id: string;
  fileName: string;
  rawImage: string;
  inpaintedImage: string | null;
  width?: number;
  height?: number;
  balloons: MangaBubble[];
  layers: CanvasLayer[];
  activeLayerId: string;
  isSamplePage?: boolean;
}

export interface ChapterProjectSession {
  version: 2;
  savedAt: string;
  chapterTitle?: string;
  profileId: string;
  profileSnapshot?: ProjectProfile;
  activePageIndex: number;
  pages: ChapterPage[];
}

export type ProjectImportResult =
  | { ok: true; session: ChapterProjectSession }
  | { ok: false; error: string };

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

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
  };
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB no disponible en este entorno.'));
      return;
    }

    const request = window.indexedDB.open(IDB_NAME, IDB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
        db.createObjectStore(SESSIONS_STORE);
      }
      if (!db.objectStoreNames.contains('profiles')) {
        db.createObjectStore('profiles');
      }
      if (!db.objectStoreNames.contains('custom-fonts')) {
        db.createObjectStore('custom-fonts');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Error abriendo IndexedDB.'));
  });
}

export async function saveActiveChapterToIdb(session: ChapterProjectSession): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SESSIONS_STORE, 'readwrite');
      tx.objectStore(SESSIONS_STORE).put(session, ACTIVE_SESSION_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Error guardando capítulo en IndexedDB.'));
    });
    db.close();
  } catch {
    // Non-fatal
  }
}

export async function loadActiveChapterFromIdb(): Promise<ChapterProjectSession | null> {
  try {
    const db = await openDatabase();
    const record = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(SESSIONS_STORE, 'readonly');
      const store = tx.objectStore(SESSIONS_STORE);
      const req = store.get(ACTIVE_SESSION_KEY);
      req.onsuccess = () => {
        if (req.result) {
          resolve(req.result);
          return;
        }
        // Fallback: migrate legacy v1 single-page key if present
        const legacyReq = store.get('active-session');
        legacyReq.onsuccess = () => resolve(legacyReq.result ?? null);
        legacyReq.onerror = () => resolve(null);
      };
      req.onerror = () => reject(req.error);
    });
    db.close();

    if (!record) return null;
    const validated = validateChapterProjectSession(record);
    return validated.ok ? validated.session : null;
  } catch {
    return null;
  }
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

export function exportChapterProjectFile(
  session: ChapterProjectSession,
  filenameStem?: string,
): void {
  const safeStem = (filenameStem || session.chapterTitle || session.profileSnapshot?.id || 'capitulo')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-');
  const blob = new Blob([JSON.stringify(session, null, 2)], { type: 'application/json' });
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
    return validateChapterProjectSession(parsed);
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
