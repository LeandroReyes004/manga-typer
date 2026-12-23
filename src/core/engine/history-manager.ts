import type { CanvasLayer } from '../types/layers';
import type { MangaBubble } from '../types/project-profile';
import type { PageCleanStatus } from './chapter-batch-clean';
import type { PageOcrReadStatus } from './chapter-batch-ocr';

export interface HistoryTrackablePage {
  id: string;
  fileName: string;
  balloons: MangaBubble[];
  layers: CanvasLayer[];
  activeLayerId: string;
  inpaintedImage: string | null;
  isSamplePage?: boolean;
  ocrReadStatus?: PageOcrReadStatus;
  ocrReadError?: string;
  cleanStatus?: PageCleanStatus;
  cleanedBubbleIds?: string[];
  cleanError?: string;
  cleanSkippedUnsafeIds?: string[];
}

export interface HistoryCleanFields {
  inpaintedImage: string | null;
  cleanStatus?: PageCleanStatus;
  cleanedBubbleIds?: string[];
  cleanError?: string;
  cleanSkippedUnsafeIds?: string[];
}

export interface HistoryOcrFields {
  ocrReadStatus?: PageOcrReadStatus;
  ocrReadError?: string;
  isSamplePage?: boolean;
}

export interface HistoryLayersFields {
  layers: CanvasLayer[];
  activeLayerId: string;
}

export interface HistoryPageSnapshot {
  balloons?: MangaBubble[];
  layersState?: HistoryLayersFields;
  cleanState?: HistoryCleanFields;
  ocrState?: HistoryOcrFields;
}

export interface HistoryPageDiff {
  pageId: string;
  before: HistoryPageSnapshot;
  after: HistoryPageSnapshot;
}

export interface HistoryAiImportBubbleChange {
  pageId: string;
  bubbleId: string;
  beforeText: string;
  appliedText: string;
}

export interface HistoryEntry {
  id: string;
  chapterId: string;
  label: string;
  timestamp: number;
  mergeKey?: string;
  diffs: HistoryPageDiff[];
  /** When set, undo/redo preserves bubbles manually edited after an AI response import */
  aiImportChanges?: HistoryAiImportBubbleChange[];
  /** Pre-computed whole-entry memory estimate in bytes (for atomic whole-step eviction) */
  estimatedBytes: number;
  /** Distinct non-null inpaintedImage URLs referenced by this entry */
  imageUrls: string[];
}

export interface HistoryLimits {
  maxEntries: number;
  maxImageSnapshots: number;
  maxEstimatedBytes: number;
  /** Fallback estimate in bytes for an opaque `blob:` inpainted image URL when exact Blob size isn't known */
  defaultBlobImageBytes: number;
  /** Rapid edits with the same `mergeKey` within this window coalesce into one step */
  coalesceWindowMs: number;
}

export const DEFAULT_HISTORY_LIMITS: HistoryLimits = {
  maxEntries: 50,
  maxImageSnapshots: 12,
  maxEstimatedBytes: 80 * 1024 * 1024, // 80 MB
  defaultBlobImageBytes: 3_500_000, // ~3.5 MB typical cleaned PNG page
  coalesceWindowMs: 700,
};

export interface HistoryState {
  chapterId: string | null;
  undoStack: HistoryEntry[];
  redoStack: HistoryEntry[];
}

export interface HistoryMutationResult {
  state: HistoryState;
  /** `blob:` URLs that were evicted and are NO LONGER referenced by live pages or remaining history */
  revokableBlobUrls: string[];
  evictedCount: number;
  /** True if the newly pushed step alone exceeded `maxEstimatedBytes` and was dropped whole */
  droppedOversized: boolean;
}

export interface HistoryApplyResult<TPage extends HistoryTrackablePage> {
  applied: boolean;
  blockedReason?: 'empty' | 'batch-running' | 'chapter-mismatch' | 'no-matching-pages';
  state: HistoryState;
  pages: TPage[];
  label?: string;
  affectedPageIds: string[];
  preservedManualEditsCount: number;
}

export function createEmptyHistoryState(chapterId: string | null = null): HistoryState {
  return {
    chapterId,
    undoStack: [],
    redoStack: [],
  };
}

function cloneBubbles(balloons: MangaBubble[]): MangaBubble[] {
  return balloons.map((b) => ({
    ...b,
    bbox: { ...b.bbox },
    ...(b.styleOverride ? { styleOverride: { ...b.styleOverride } } : {}),
    ...(b.ocrLineBoxes ? { ocrLineBoxes: b.ocrLineBoxes.map((lb) => ({ ...lb })) } : {}),
  }));
}

function cloneLayers(layers: CanvasLayer[]): CanvasLayer[] {
  return layers.map((l) => ({
    ...l,
    ...(l.strokes
      ? {
          strokes: l.strokes.map((s) => ({
            ...s,
            points: [...s.points],
            ...(s.cloneOffset ? { cloneOffset: { ...s.cloneOffset } } : {}),
            ...(s.clonePatch ? { clonePatch: { ...s.clonePatch } } : {}),
          })),
        }
      : {}),
  }));
}

function arraysEqualShallow(a: string[] | undefined, b: string[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function extractCleanFields(page: HistoryTrackablePage): HistoryCleanFields {
  return {
    inpaintedImage: page.inpaintedImage,
    ...(page.cleanStatus !== undefined ? { cleanStatus: page.cleanStatus } : {}),
    ...(page.cleanedBubbleIds !== undefined
      ? { cleanedBubbleIds: [...page.cleanedBubbleIds] }
      : {}),
    ...(page.cleanError !== undefined ? { cleanError: page.cleanError } : {}),
    ...(page.cleanSkippedUnsafeIds !== undefined
      ? { cleanSkippedUnsafeIds: [...page.cleanSkippedUnsafeIds] }
      : {}),
  };
}

function cleanFieldsChanged(a: HistoryTrackablePage, b: HistoryTrackablePage): boolean {
  return (
    a.inpaintedImage !== b.inpaintedImage ||
    a.cleanStatus !== b.cleanStatus ||
    !arraysEqualShallow(a.cleanedBubbleIds, b.cleanedBubbleIds) ||
    a.cleanError !== b.cleanError ||
    !arraysEqualShallow(a.cleanSkippedUnsafeIds, b.cleanSkippedUnsafeIds)
  );
}

function ocrFieldsChanged(a: HistoryTrackablePage, b: HistoryTrackablePage): boolean {
  return (
    a.ocrReadStatus !== b.ocrReadStatus ||
    a.ocrReadError !== b.ocrReadError ||
    Boolean(a.isSamplePage) !== Boolean(b.isSamplePage)
  );
}

function layersFieldsChanged(a: HistoryTrackablePage, b: HistoryTrackablePage): boolean {
  return a.layers !== b.layers || a.activeLayerId !== b.activeLayerId;
}

/**
 * Computes minimal per-page diffs matched strictly by `page.id` (never by array index).
 * Only records the field groups that actually changed between `beforePages` and `afterPages`.
 */
export function buildHistoryPageDiffs<TPage extends HistoryTrackablePage>(
  beforePages: TPage[],
  afterPages: TPage[],
): HistoryPageDiff[] {
  const beforeById = new Map(beforePages.map((p) => [p.id, p]));
  const diffs: HistoryPageDiff[] = [];

  for (const afterPage of afterPages) {
    const beforePage = beforeById.get(afterPage.id);
    if (!beforePage || beforePage === afterPage) continue;

    const beforeSnap: HistoryPageSnapshot = {};
    const afterSnap: HistoryPageSnapshot = {};
    let changed = false;

    if (beforePage.balloons !== afterPage.balloons) {
      beforeSnap.balloons = cloneBubbles(beforePage.balloons);
      afterSnap.balloons = cloneBubbles(afterPage.balloons);
      changed = true;
    }

    if (layersFieldsChanged(beforePage, afterPage)) {
      beforeSnap.layersState = {
        layers: cloneLayers(beforePage.layers),
        activeLayerId: beforePage.activeLayerId,
      };
      afterSnap.layersState = {
        layers: cloneLayers(afterPage.layers),
        activeLayerId: afterPage.activeLayerId,
      };
      changed = true;
    }

    if (cleanFieldsChanged(beforePage, afterPage)) {
      beforeSnap.cleanState = extractCleanFields(beforePage);
      afterSnap.cleanState = extractCleanFields(afterPage);
      changed = true;
    }

    if (ocrFieldsChanged(beforePage, afterPage)) {
      beforeSnap.ocrState = {
        ...(beforePage.ocrReadStatus !== undefined
          ? { ocrReadStatus: beforePage.ocrReadStatus }
          : {}),
        ...(beforePage.ocrReadError !== undefined
          ? { ocrReadError: beforePage.ocrReadError }
          : {}),
        ...(beforePage.isSamplePage !== undefined
          ? { isSamplePage: beforePage.isSamplePage }
          : {}),
      };
      afterSnap.ocrState = {
        ...(afterPage.ocrReadStatus !== undefined
          ? { ocrReadStatus: afterPage.ocrReadStatus }
          : {}),
        ...(afterPage.ocrReadError !== undefined
          ? { ocrReadError: afterPage.ocrReadError }
          : {}),
        ...(afterPage.isSamplePage !== undefined ? { isSamplePage: afterPage.isSamplePage } : {}),
      };
      changed = true;
    }

    if (changed) {
      diffs.push({
        pageId: afterPage.id,
        before: beforeSnap,
        after: afterSnap,
      });
    }
  }

  return diffs;
}

function estimateImageUrlBytes(
  url: string,
  limits: HistoryLimits,
  knownBlobSizes?: ReadonlyMap<string, number>,
): number {
  const known = knownBlobSizes?.get(url);
  if (typeof known === 'number' && Number.isFinite(known) && known > 0) {
    return known;
  }
  if (url.startsWith('data:')) {
    return Math.ceil(url.length * 0.75);
  }
  return limits.defaultBlobImageBytes;
}

function measureDiffsMemory(
  diffs: HistoryPageDiff[],
  limits: HistoryLimits,
  knownBlobSizes?: ReadonlyMap<string, number>,
): { estimatedBytes: number; imageUrls: string[] } {
  const imageUrlSet = new Set<string>();
  let bytes = 0;

  for (const diff of diffs) {
    for (const snap of [diff.before, diff.after]) {
      if (snap.balloons) {
        bytes += snap.balloons.length * 512;
      }
      if (snap.layersState) {
        for (const layer of snap.layersState.layers) {
          if (!layer.strokes) continue;
          for (const stroke of layer.strokes) {
            bytes += stroke.points.length * 8 + 128;
            if (stroke.clonePatch?.dataUrl) {
              bytes += Math.ceil(stroke.clonePatch.dataUrl.length * 0.75);
            }
          }
        }
      }
      if (snap.cleanState?.inpaintedImage) {
        imageUrlSet.add(snap.cleanState.inpaintedImage);
      }
    }
  }

  const imageUrls = Array.from(imageUrlSet);
  for (const url of imageUrls) {
    bytes += estimateImageUrlBytes(url, limits, knownBlobSizes);
  }

  return { estimatedBytes: Math.max(256, bytes), imageUrls };
}

function collectBlobUrlsFromEntries(entries: HistoryEntry[]): Set<string> {
  const urls = new Set<string>();
  for (const entry of entries) {
    for (const url of entry.imageUrls) {
      if (url.startsWith('blob:')) {
        urls.add(url);
      }
    }
  }
  return urls;
}

function collectBlobUrlsFromPages(pages: HistoryTrackablePage[]): Set<string> {
  const urls = new Set<string>();
  for (const page of pages) {
    if (page.inpaintedImage && page.inpaintedImage.startsWith('blob:')) {
      urls.add(page.inpaintedImage);
    }
  }
  return urls;
}

function computeRevokableBlobUrls(
  candidateUrls: Set<string>,
  livePages: HistoryTrackablePage[],
  retainedUndo: HistoryEntry[],
  retainedRedo: HistoryEntry[],
): string[] {
  if (candidateUrls.size === 0) return [];
  const stillReferenced = collectBlobUrlsFromPages(livePages);
  for (const url of collectBlobUrlsFromEntries(retainedUndo)) {
    stillReferenced.add(url);
  }
  for (const url of collectBlobUrlsFromEntries(retainedRedo)) {
    stillReferenced.add(url);
  }
  const revokable: string[] = [];
  for (const url of candidateUrls) {
    if (!stillReferenced.has(url)) {
      revokable.push(url);
    }
  }
  return revokable;
}

function countDistinctImages(entries: HistoryEntry[]): number {
  const distinct = new Set<string>();
  for (const e of entries) {
    for (const url of e.imageUrls) {
      distinct.add(url);
    }
  }
  return distinct.size;
}

function sumEstimatedBytes(entries: HistoryEntry[]): number {
  let total = 0;
  for (const e of entries) {
    total += e.estimatedBytes;
  }
  return total;
}

export interface PushHistoryStepParams<TPage extends HistoryTrackablePage> {
  state: HistoryState;
  chapterId: string;
  label: string;
  beforePages: TPage[];
  afterPages: TPage[];
  now?: number;
  mergeKey?: string;
  aiImportChanges?: HistoryAiImportBubbleChange[];
  limits?: Partial<HistoryLimits>;
  knownBlobSizes?: ReadonlyMap<string, number>;
}

/**
 * Records a new undoable step on `state.undoStack` and clears `state.redoStack`.
 * - Enforces step count, image snapshot count, and total memory budget by evicting
 *   COMPLETE oldest entries (never leaving a step half-stripped).
 * - Returns orphaned `blob:` URLs safe to revoke immediately.
 */
export function pushHistoryStep<TPage extends HistoryTrackablePage>(
  params: PushHistoryStepParams<TPage>,
): HistoryMutationResult {
  const limits: HistoryLimits = { ...DEFAULT_HISTORY_LIMITS, ...params.limits };
  const now = params.now ?? Date.now();

  // If chapter changed, reset cleanly first
  const baseState =
    params.state.chapterId === params.chapterId
      ? params.state
      : createEmptyHistoryState(params.chapterId);

  const diffs = buildHistoryPageDiffs(params.beforePages, params.afterPages);
  if (diffs.length === 0 && (!params.aiImportChanges || params.aiImportChanges.length === 0)) {
    return {
      state: baseState,
      revokableBlobUrls: [],
      evictedCount: 0,
      droppedOversized: false,
    };
  }

  const evictedEntries: HistoryEntry[] = [...baseState.redoStack];
  const nextUndo = [...baseState.undoStack];

  // Coalesce rapid edits on the same mergeKey (e.g. typing in one bubble or dragging a slider)
  const lastEntry = nextUndo[nextUndo.length - 1];
  const canCoalesce =
    Boolean(params.mergeKey) &&
    Boolean(lastEntry) &&
    lastEntry.chapterId === params.chapterId &&
    lastEntry.mergeKey === params.mergeKey &&
    !lastEntry.aiImportChanges &&
    !params.aiImportChanges &&
    now - lastEntry.timestamp <= limits.coalesceWindowMs;

  let nextEntry: HistoryEntry;
  if (canCoalesce && lastEntry) {
    // Merge diffs: keep earliest `before` for each page/field, update `after` to newest state
    const mergedByPage = new Map<string, HistoryPageDiff>(
      lastEntry.diffs.map((d) => [d.pageId, { pageId: d.pageId, before: { ...d.before }, after: { ...d.after } }]),
    );
    for (const d of diffs) {
      const existing = mergedByPage.get(d.pageId);
      if (!existing) {
        mergedByPage.set(d.pageId, d);
      } else {
        if (d.after.balloons !== undefined) {
          if (existing.before.balloons === undefined) existing.before.balloons = d.before.balloons;
          existing.after.balloons = d.after.balloons;
        }
        if (d.after.layersState !== undefined) {
          if (existing.before.layersState === undefined) {
            existing.before.layersState = d.before.layersState;
          }
          existing.after.layersState = d.after.layersState;
        }
        if (d.after.cleanState !== undefined) {
          if (existing.before.cleanState === undefined) {
            existing.before.cleanState = d.before.cleanState;
          }
          existing.after.cleanState = d.after.cleanState;
        }
        if (d.after.ocrState !== undefined) {
          if (existing.before.ocrState === undefined) existing.before.ocrState = d.before.ocrState;
          existing.after.ocrState = d.after.ocrState;
        }
      }
    }
    const mergedDiffs = Array.from(mergedByPage.values());
    const mem = measureDiffsMemory(mergedDiffs, limits, params.knownBlobSizes);
    nextEntry = {
      ...lastEntry,
      label: params.label,
      timestamp: now,
      diffs: mergedDiffs,
      estimatedBytes: mem.estimatedBytes,
      imageUrls: mem.imageUrls,
    };
    evictedEntries.push(lastEntry);
    nextUndo[nextUndo.length - 1] = nextEntry;
  } else {
    const mem = measureDiffsMemory(diffs, limits, params.knownBlobSizes);
    nextEntry = {
      id: `hist-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      chapterId: params.chapterId,
      label: params.label,
      timestamp: now,
      ...(params.mergeKey ? { mergeKey: params.mergeKey } : {}),
      diffs,
      ...(params.aiImportChanges ? { aiImportChanges: params.aiImportChanges } : {}),
      estimatedBytes: mem.estimatedBytes,
      imageUrls: mem.imageUrls,
    };
    nextUndo.push(nextEntry);
  }

  // Enforce budgets by evicting COMPLETE oldest steps (never partial entries!)
  let droppedOversized = false;
  while (
    nextUndo.length > 0 &&
    (nextUndo.length > limits.maxEntries ||
      countDistinctImages(nextUndo) > limits.maxImageSnapshots ||
      sumEstimatedBytes(nextUndo) > limits.maxEstimatedBytes)
  ) {
    const removed = nextUndo.shift()!;
    evictedEntries.push(removed);
    if (removed.id === nextEntry.id) {
      droppedOversized = true;
    }
  }

  const nextState: HistoryState = {
    chapterId: params.chapterId,
    undoStack: nextUndo,
    redoStack: [],
  };

  const candidateBlobs = collectBlobUrlsFromEntries(evictedEntries);
  const revokableBlobUrls = computeRevokableBlobUrls(
    candidateBlobs,
    params.afterPages,
    nextState.undoStack,
    nextState.redoStack,
  );

  return {
    state: nextState,
    revokableBlobUrls,
    evictedCount: evictedEntries.length,
    droppedOversized,
  };
}

function applySnapshotToPage<TPage extends HistoryTrackablePage>(
  page: TPage,
  snap: HistoryPageSnapshot,
): TPage {
  let next: TPage = { ...page };

  if (snap.balloons !== undefined) {
    next = { ...next, balloons: cloneBubbles(snap.balloons) };
  }

  if (snap.layersState !== undefined) {
    next = {
      ...next,
      layers: cloneLayers(snap.layersState.layers),
      activeLayerId: snap.layersState.activeLayerId,
    };
  }

  if (snap.cleanState !== undefined) {
    next = {
      ...next,
      inpaintedImage: snap.cleanState.inpaintedImage,
      cleanStatus: snap.cleanState.cleanStatus,
      cleanedBubbleIds:
        snap.cleanState.cleanedBubbleIds !== undefined
          ? [...snap.cleanState.cleanedBubbleIds]
          : undefined,
      cleanError: snap.cleanState.cleanError,
      cleanSkippedUnsafeIds:
        snap.cleanState.cleanSkippedUnsafeIds !== undefined
          ? [...snap.cleanState.cleanSkippedUnsafeIds]
          : undefined,
    };
  }

  if (snap.ocrState !== undefined) {
    next = {
      ...next,
      ocrReadStatus: snap.ocrState.ocrReadStatus,
      ocrReadError: snap.ocrState.ocrReadError,
      ...(snap.ocrState.isSamplePage !== undefined
        ? { isSamplePage: snap.ocrState.isSamplePage }
        : {}),
    };
  }

  return next;
}

function applyAiImportChanges<TPage extends HistoryTrackablePage>(
  pages: TPage[],
  changes: HistoryAiImportBubbleChange[],
  direction: 'undo' | 'redo',
): { pages: TPage[]; affectedPageIds: string[]; preservedManualEditsCount: number } {
  const byPage = new Map<string, HistoryAiImportBubbleChange[]>();
  for (const ch of changes) {
    const arr = byPage.get(ch.pageId) ?? [];
    arr.push(ch);
    byPage.set(ch.pageId, arr);
  }

  const affectedPageIds: string[] = [];
  let preservedManualEditsCount = 0;

  const nextPages = pages.map((page) => {
    const pageChanges = byPage.get(page.id);
    if (!pageChanges) return page;

    const byBubble = new Map(pageChanges.map((c) => [c.bubbleId, c]));
    let pageModified = false;

    const nextBalloons = page.balloons.map((b) => {
      const ch = byBubble.get(b.id);
      if (!ch) return b;
      if (direction === 'undo') {
        if (b.translatedText !== ch.appliedText) {
          preservedManualEditsCount += 1;
          return b;
        }
        pageModified = true;
        return { ...b, translatedText: ch.beforeText };
      } else {
        if (b.translatedText !== ch.beforeText) {
          preservedManualEditsCount += 1;
          return b;
        }
        pageModified = true;
        return { ...b, translatedText: ch.appliedText };
      }
    });

    if (!pageModified) return page;
    affectedPageIds.push(page.id);
    return { ...page, balloons: nextBalloons };
  });

  return { pages: nextPages, affectedPageIds, preservedManualEditsCount };
}

function applyHistoryEntry<TPage extends HistoryTrackablePage>(
  pages: TPage[],
  entry: HistoryEntry,
  direction: 'undo' | 'redo',
): { pages: TPage[]; affectedPageIds: string[]; preservedManualEditsCount: number } {
  if (entry.aiImportChanges && entry.aiImportChanges.length > 0) {
    return applyAiImportChanges(pages, entry.aiImportChanges, direction);
  }

  const diffByPageId = new Map(entry.diffs.map((d) => [d.pageId, d]));
  const affectedPageIds: string[] = [];

  const nextPages = pages.map((page) => {
    const diff = diffByPageId.get(page.id);
    if (!diff) return page;
    affectedPageIds.push(page.id);
    const targetSnap = direction === 'undo' ? diff.before : diff.after;
    return applySnapshotToPage(page, targetSnap);
  });

  return { pages: nextPages, affectedPageIds, preservedManualEditsCount: 0 };
}

/**
 * Undoes the most recent step for `currentChapterId`.
 * - Strictly blocked when `isBatchRunning === true`.
 * - Strictly refuses to touch pages if `chapterId` does not match.
 * - Matches strictly by `page.id`, so page reordering or deletions NEVER corrupt another page.
 */
export function undoHistoryStep<TPage extends HistoryTrackablePage>(params: {
  state: HistoryState;
  currentChapterId: string;
  currentPages: TPage[];
  isBatchRunning: boolean;
}): HistoryApplyResult<TPage> {
  if (params.isBatchRunning) {
    return {
      applied: false,
      blockedReason: 'batch-running',
      state: params.state,
      pages: params.currentPages,
      affectedPageIds: [],
      preservedManualEditsCount: 0,
    };
  }

  if (params.state.chapterId !== params.currentChapterId) {
    return {
      applied: false,
      blockedReason: 'chapter-mismatch',
      state: createEmptyHistoryState(params.currentChapterId),
      pages: params.currentPages,
      affectedPageIds: [],
      preservedManualEditsCount: 0,
    };
  }

  if (params.state.undoStack.length === 0) {
    return {
      applied: false,
      blockedReason: 'empty',
      state: params.state,
      pages: params.currentPages,
      affectedPageIds: [],
      preservedManualEditsCount: 0,
    };
  }

  const nextUndo = [...params.state.undoStack];
  const entry = nextUndo.pop()!;

  if (entry.chapterId !== params.currentChapterId) {
    return {
      applied: false,
      blockedReason: 'chapter-mismatch',
      state: createEmptyHistoryState(params.currentChapterId),
      pages: params.currentPages,
      affectedPageIds: [],
      preservedManualEditsCount: 0,
    };
  }

  const applied = applyHistoryEntry(params.currentPages, entry, 'undo');
  const nextState: HistoryState = {
    chapterId: params.currentChapterId,
    undoStack: nextUndo,
    redoStack: [...params.state.redoStack, entry],
  };

  if (applied.affectedPageIds.length === 0 && applied.preservedManualEditsCount === 0) {
    return {
      applied: false,
      blockedReason: 'no-matching-pages',
      state: nextState,
      pages: params.currentPages,
      label: entry.label,
      affectedPageIds: [],
      preservedManualEditsCount: 0,
    };
  }

  return {
    applied: true,
    state: nextState,
    pages: applied.pages,
    label: entry.label,
    affectedPageIds: applied.affectedPageIds,
    preservedManualEditsCount: applied.preservedManualEditsCount,
  };
}

/**
 * Redoes the most recently undone step for `currentChapterId`.
 * - Strictly blocked when `isBatchRunning === true`.
 * - Strictly refuses to touch pages if `chapterId` does not match.
 * - Matches strictly by `page.id`, so page reordering or deletions NEVER corrupt another page.
 */
export function redoHistoryStep<TPage extends HistoryTrackablePage>(params: {
  state: HistoryState;
  currentChapterId: string;
  currentPages: TPage[];
  isBatchRunning: boolean;
}): HistoryApplyResult<TPage> {
  if (params.isBatchRunning) {
    return {
      applied: false,
      blockedReason: 'batch-running',
      state: params.state,
      pages: params.currentPages,
      affectedPageIds: [],
      preservedManualEditsCount: 0,
    };
  }

  if (params.state.chapterId !== params.currentChapterId) {
    return {
      applied: false,
      blockedReason: 'chapter-mismatch',
      state: createEmptyHistoryState(params.currentChapterId),
      pages: params.currentPages,
      affectedPageIds: [],
      preservedManualEditsCount: 0,
    };
  }

  if (params.state.redoStack.length === 0) {
    return {
      applied: false,
      blockedReason: 'empty',
      state: params.state,
      pages: params.currentPages,
      affectedPageIds: [],
      preservedManualEditsCount: 0,
    };
  }

  const nextRedo = [...params.state.redoStack];
  const entry = nextRedo.pop()!;

  if (entry.chapterId !== params.currentChapterId) {
    return {
      applied: false,
      blockedReason: 'chapter-mismatch',
      state: createEmptyHistoryState(params.currentChapterId),
      pages: params.currentPages,
      affectedPageIds: [],
      preservedManualEditsCount: 0,
    };
  }

  const applied = applyHistoryEntry(params.currentPages, entry, 'redo');
  const nextState: HistoryState = {
    chapterId: params.currentChapterId,
    undoStack: [...params.state.undoStack, entry],
    redoStack: nextRedo,
  };

  if (applied.affectedPageIds.length === 0 && applied.preservedManualEditsCount === 0) {
    return {
      applied: false,
      blockedReason: 'no-matching-pages',
      state: nextState,
      pages: params.currentPages,
      label: entry.label,
      affectedPageIds: [],
      preservedManualEditsCount: 0,
    };
  }

  return {
    applied: true,
    state: nextState,
    pages: applied.pages,
    label: entry.label,
    affectedPageIds: applied.affectedPageIds,
    preservedManualEditsCount: applied.preservedManualEditsCount,
  };
}

/**
 * Removes references to deleted `pageId`(s) from existing history entries so deleted pages never
 * leave stale/broken undo steps or leak `blob:` URLs.
 */
export function pruneDeletedPagesFromHistory<TPage extends HistoryTrackablePage>(
  state: HistoryState,
  deletedPageIds: string[],
  remainingLivePages: TPage[],
  limits: Partial<HistoryLimits> = {},
): HistoryMutationResult {
  if (deletedPageIds.length === 0) {
    return { state, revokableBlobUrls: [], evictedCount: 0, droppedOversized: false };
  }
  const deletedSet = new Set(deletedPageIds);
  const fullLimits: HistoryLimits = { ...DEFAULT_HISTORY_LIMITS, ...limits };
  const removedCandidates = new Set<string>();
  let evictedCount = 0;

  const pruneStack = (stack: HistoryEntry[]): HistoryEntry[] => {
    const out: HistoryEntry[] = [];
    for (const entry of stack) {
      for (const url of entry.imageUrls) {
        if (url.startsWith('blob:')) removedCandidates.add(url);
      }
      const nextDiffs = entry.diffs.filter((d) => !deletedSet.has(d.pageId));
      const nextAiChanges = entry.aiImportChanges?.filter((c) => !deletedSet.has(c.pageId));
      const hasDiffs = nextDiffs.length > 0;
      const hasAi = Boolean(nextAiChanges && nextAiChanges.length > 0);
      if (!hasDiffs && !hasAi) {
        evictedCount += 1;
        continue;
      }
      const mem = measureDiffsMemory(nextDiffs, fullLimits);
      out.push({
        ...entry,
        diffs: nextDiffs,
        ...(entry.aiImportChanges ? { aiImportChanges: nextAiChanges } : {}),
        estimatedBytes: mem.estimatedBytes,
        imageUrls: mem.imageUrls,
      });
    }
    return out;
  };

  const nextUndo = pruneStack(state.undoStack);
  const nextRedo = pruneStack(state.redoStack);
  const nextState: HistoryState = {
    chapterId: state.chapterId,
    undoStack: nextUndo,
    redoStack: nextRedo,
  };

  const revokableBlobUrls = computeRevokableBlobUrls(
    removedCandidates,
    remainingLivePages,
    nextUndo,
    nextRedo,
  );

  return {
    state: nextState,
    revokableBlobUrls,
    evictedCount,
    droppedOversized: false,
  };
}

/**
 * Clears all undo/redo entries (e.g. on chapter switch or before starting a chapter-wide batch)
 * and returns every orphaned `blob:` URL safe to revoke.
 */
export function clearHistoryState<TPage extends HistoryTrackablePage>(
  state: HistoryState,
  nextChapterId: string | null,
  livePages: TPage[],
): HistoryMutationResult {
  const allPrev = [...state.undoStack, ...state.redoStack];
  const candidateBlobs = collectBlobUrlsFromEntries(allPrev);
  const nextState = createEmptyHistoryState(nextChapterId);
  const revokableBlobUrls = computeRevokableBlobUrls(candidateBlobs, livePages, [], []);
  return {
    state: nextState,
    revokableBlobUrls,
    evictedCount: allPrev.length,
    droppedOversized: false,
  };
}
