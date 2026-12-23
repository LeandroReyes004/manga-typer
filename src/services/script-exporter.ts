import {
  TEXT_ROLES,
  type BoundingBox,
  type BubbleShape,
  type MangaBubble,
  type ProjectProfile,
  type TextRole,
} from '../core/types/project-profile';
import type { ChapterPage } from './project-session-storage';

const VALID_SHAPES: readonly BubbleShape[] = [
  'ellipse',
  'rectangle',
  'spiky',
  'cloud',
  'caption',
];

export interface ScriptCorrectionEntry {
  /** 1-based page number */
  pageNumber: number;
  /** Optional file name for exact page matching across reordered/clean chapters */
  fileName?: string;
  /** Original image dimensions when coordinates were captured (enables proportional rescaling) */
  imageWidth?: number;
  imageHeight?: number;
  /** 1-based bubble number within that page */
  bubbleNumber: number;
  id?: string;
  role?: TextRole;
  shape?: BubbleShape;
  bbox?: BoundingBox;
  fontScale?: number;
  sourceText?: string;
  translatedText: string;
}

export interface ScriptLayoutItem {
  bubbleNumber: number;
  id: string;
  role: TextRole;
  shape: BubbleShape;
  bbox: BoundingBox;
  fontScale?: number;
  sourceText: string;
  translatedText: string;
}

export interface ScriptLayoutPage {
  pageNumber: number;
  fileName: string;
  imageWidth: number;
  imageHeight: number;
  items: ScriptLayoutItem[];
}

export interface ScriptLayoutPackage {
  schemaVersion: 1;
  kind: 'manga-typer-script-layout';
  exportedAt: string;
  seriesTitle: string;
  profileId: string;
  pages: ScriptLayoutPage[];
}

export interface ScriptImportApplyResult {
  pages: ChapterPage[];
  updatedCount: number;
  createdCount: number;
  skippedCount: number;
}

function getRoleLabel(role: TextRole, profile: ProjectProfile): string {
  return profile.styles[role]?.label ?? role;
}

function resolveRoleFromLabel(
  rawLabel: string | undefined,
  profile: ProjectProfile,
): TextRole | undefined {
  if (!rawLabel) return undefined;
  const norm = rawLabel.trim().toLowerCase();
  if (!norm) return undefined;
  if ((TEXT_ROLES as readonly string[]).includes(norm)) {
    return norm as TextRole;
  }
  for (const role of TEXT_ROLES) {
    const label = profile.styles[role]?.label?.trim().toLowerCase();
    if (
      label &&
      (label === norm || label.startsWith(norm) || norm.startsWith(label.split(' ')[0]))
    ) {
      return role;
    }
  }
  return undefined;
}

function parseValidShape(raw: string | undefined): BubbleShape | undefined {
  if (!raw) return undefined;
  const norm = raw.trim().toLowerCase();
  return (VALID_SHAPES as readonly string[]).includes(norm) ? (norm as BubbleShape) : undefined;
}

function parseOptionalNumber(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw.trim());
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

/**
 * Generates a lightweight, human-readable JSON package (`.mtyper-layout.json`) containing
 * extracted OCR text, translations, roles, shapes, and exact `(x, y, width, height, rotation)`
 * coordinates for every page — ideal for handing off to a Typesetter working on cleaned pages.
 */
export function buildScriptWithCoordinatesJson(
  pages: ChapterPage[],
  profile: ProjectProfile,
  pageOffset = 0,
): string {
  const payload: ScriptLayoutPackage = {
    schemaVersion: 1,
    kind: 'manga-typer-script-layout',
    exportedAt: new Date().toISOString(),
    seriesTitle: profile.seriesTitle || profile.name,
    profileId: profile.id,
    pages: pages.map((page, idx) => ({
      pageNumber: pageOffset + idx + 1,
      fileName: page.fileName,
      imageWidth: Math.round(page.width ?? 0),
      imageHeight: Math.round(page.height ?? 0),
      items: page.balloons.map((bubble, bIdx) => ({
        bubbleNumber: bIdx + 1,
        id: bubble.id,
        role: bubble.role,
        shape: bubble.shape,
        bbox: {
          x: Math.round(bubble.bbox.x),
          y: Math.round(bubble.bbox.y),
          width: Math.round(bubble.bbox.width),
          height: Math.round(bubble.bbox.height),
          rotation: Math.round(bubble.bbox.rotation ?? 0),
        },
        fontScale: bubble.fontScale,
        sourceText: bubble.sourceText || '',
        translatedText: bubble.translatedText || '',
      })),
    })),
  };

  return `${JSON.stringify(payload, null, 2)}\n`;
}

/**
 * Generates a clean, proofreader-friendly TXT / Markdown script grouped by page and numbered per bubble.
 */
export function buildTranslationScriptText(
  pages: ChapterPage[],
  profile: ProjectProfile,
  pageOffset = 0,
): string {
  const sections: string[] = [];

  pages.forEach((page, idx) => {
    const pageNum = pageOffset + idx + 1;
    const lines: string[] = [`=== Página ${pageNum} (${page.fileName}) ===`, ''];

    if (page.balloons.length === 0) {
      lines.push('(Sin globos detectados en esta página)', '');
    } else {
      page.balloons.forEach((bubble, bIdx) => {
        const roleLabel = getRoleLabel(bubble.role, profile);
        const orig = (bubble.sourceText || '').replace(/\r\n/g, '\n').trim() || '(vacío)';
        const trad = (bubble.translatedText || '').replace(/\r\n/g, '\n').trim();
        const b = bubble.bbox;
        const rot = Math.round(b.rotation ?? 0);
        lines.push(
          `#${bIdx + 1} [${roleLabel}] @(${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.width)}x${Math.round(b.height)},rot=${rot},shape=${bubble.shape})`,
        );
        lines.push(`Original: ${orig}`);
        lines.push(`Traducción: ${trad}`);
        lines.push('');
      });
    }

    sections.push(lines.join('\n').trimEnd());
  });

  return `${sections.join('\n\n')}\n`;
}

function escapeCsvCell(value: string): string {
  const clean = value.replace(/\r\n/g, '\n');
  if (/[",\n]/.test(clean)) {
    return `"${clean.replace(/"/g, '""')}"`;
  }
  return clean;
}

/**
 * Generates a UTF-8 BOM CSV spreadsheet with text AND exact coordinates
 * (`Página, Globo, Rol, Texto Original, Traducción, Forma, X, Y, Ancho, Alto, Rotación, AnchoImg, AltoImg`)
 * so translators can work in Excel and typesetters can re-import boxes directly onto clean pages.
 */
export function buildTranslationScriptCsv(
  pages: ChapterPage[],
  profile: ProjectProfile,
  pageOffset = 0,
): string {
  const rows: string[] = [
    'Página,Globo,Rol,Texto Original,Traducción,Forma,X,Y,Ancho,Alto,Rotación,AnchoImg,AltoImg',
  ];

  pages.forEach((page, idx) => {
    const pageNum = pageOffset + idx + 1;
    page.balloons.forEach((bubble, bIdx) => {
      const roleLabel = getRoleLabel(bubble.role, profile);
      rows.push(
        [
          String(pageNum),
          String(bIdx + 1),
          escapeCsvCell(roleLabel),
          escapeCsvCell(bubble.sourceText || ''),
          escapeCsvCell(bubble.translatedText || ''),
          bubble.shape,
          String(Math.round(bubble.bbox.x)),
          String(Math.round(bubble.bbox.y)),
          String(Math.round(bubble.bbox.width)),
          String(Math.round(bubble.bbox.height)),
          String(Math.round(bubble.bbox.rotation ?? 0)),
          String(Math.round(page.width ?? 0)),
          String(Math.round(page.height ?? 0)),
        ].join(','),
      );
    });
  });

  // Prepend UTF-8 BOM (\uFEFF) so Excel detects UTF-8 automatically
  return `\uFEFF${rows.join('\r\n')}\r\n`;
}

/**
 * RFC-4180 compliant CSV parser supporting quoted multiline cells and escaped quotes.
 */
function parseCsvRows(raw: string): string[][] {
  const text = raw.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows;
}

function parseLayoutJson(content: string, profile: ProjectProfile): ScriptCorrectionEntry[] {
  const parsed = JSON.parse(content.replace(/^\uFEFF/, '')) as Partial<ScriptLayoutPackage>;
  if (!parsed || !Array.isArray(parsed.pages)) return [];

  const entries: ScriptCorrectionEntry[] = [];
  for (let pIdx = 0; pIdx < parsed.pages.length; pIdx += 1) {
    const page = parsed.pages[pIdx];
    const pageNumber = parseOptionalNumber(page.pageNumber) ?? pIdx + 1;
    const imageWidth = parseOptionalNumber(page.imageWidth);
    const imageHeight = parseOptionalNumber(page.imageHeight);
    const items = Array.isArray(page.items) ? page.items : [];

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const bubbleNumber = parseOptionalNumber(item.bubbleNumber) ?? i + 1;
      const b = item.bbox;
      const bbox: BoundingBox | undefined =
        b &&
        typeof b.x === 'number' &&
        typeof b.y === 'number' &&
        typeof b.width === 'number' &&
        typeof b.height === 'number'
          ? {
              x: b.x,
              y: b.y,
              width: b.width,
              height: b.height,
              rotation: parseOptionalNumber(b.rotation) ?? 0,
            }
          : undefined;

      entries.push({
        pageNumber,
        fileName: typeof page.fileName === 'string' ? page.fileName : undefined,
        imageWidth,
        imageHeight,
        bubbleNumber,
        id: typeof item.id === 'string' ? item.id : undefined,
        role: resolveRoleFromLabel(item.role, profile),
        shape: parseValidShape(item.shape),
        bbox,
        fontScale: parseOptionalNumber(item.fontScale),
        sourceText: typeof item.sourceText === 'string' ? item.sourceText : undefined,
        translatedText: typeof item.translatedText === 'string' ? item.translatedText.trim() : '',
      });
    }
  }

  return entries;
}

/**
 * Parses `.mtyper-layout.json` / `.json`, `.csv` (with or without coordinates), or `.txt` / `.md`
 * scripts back into structured entries ready to update or recreate bubbles on cleaned pages.
 */
export function parseImportedScript(
  content: string,
  fileName: string,
  profile: ProjectProfile,
): ScriptCorrectionEntry[] {
  const trimmed = content.replace(/^\uFEFF/, '').trim();
  const lowerName = fileName.toLowerCase();

  if (lowerName.endsWith('.json') || trimmed.startsWith('{')) {
    try {
      return parseLayoutJson(trimmed, profile);
    } catch {
      return [];
    }
  }

  const isCsv =
    lowerName.endsWith('.csv') || /^\uFEFF?\s*p[aá]gina\s*,\s*globo/i.test(content);

  if (isCsv) {
    const rows = parseCsvRows(content);
    const entries: ScriptCorrectionEntry[] = [];

    for (let r = 0; r < rows.length; r += 1) {
      const cols = rows[r];
      if (cols.length < 5) continue;
      if (r === 0 && /p[aá]gina|page/i.test(cols[0])) continue;

      const pageNumber = Number.parseInt(cols[0].replace(/[^\d]/g, ''), 10);
      const bubbleNumber = Number.parseInt(cols[1].replace(/[^\d]/g, ''), 10);
      if (!Number.isFinite(pageNumber) || !Number.isFinite(bubbleNumber)) continue;

      // Optional coordinate columns (6..12): Forma, X, Y, Ancho, Alto, Rotación, AnchoImg, AltoImg
      const shape = parseValidShape(cols[5]);
      const x = parseOptionalNumber(cols[6]);
      const y = parseOptionalNumber(cols[7]);
      const w = parseOptionalNumber(cols[8]);
      const h = parseOptionalNumber(cols[9]);
      const rot = parseOptionalNumber(cols[10]) ?? 0;
      const imageWidth = parseOptionalNumber(cols[11]);
      const imageHeight = parseOptionalNumber(cols[12]);

      const bbox: BoundingBox | undefined =
        x !== undefined && y !== undefined && w !== undefined && h !== undefined && w > 4 && h > 4
          ? { x, y, width: w, height: h, rotation: rot }
          : undefined;

      entries.push({
        pageNumber,
        bubbleNumber,
        role: resolveRoleFromLabel(cols[2], profile),
        sourceText: cols[3]?.trim() || undefined,
        translatedText: cols[4].trim(),
        shape,
        bbox,
        imageWidth,
        imageHeight,
      });
    }

    return entries;
  }

  // Parse TXT / Markdown script (`=== Página X (...) ===` + `#N [Rol] @(x,y,wxh)` + `Original:` + `Traducción:`)
  const lines = trimmed.replace(/\r\n/g, '\n').split('\n');
  const entries: ScriptCorrectionEntry[] = [];

  let currentPage = 1;
  let currentFileName: string | undefined;
  let currentBubble: number | null = null;
  let currentRole: TextRole | undefined;
  let currentShape: BubbleShape | undefined;
  let currentBbox: BoundingBox | undefined;
  let currentSourceText: string | undefined;
  let collectingTranslation = false;
  let translationBuffer: string[] = [];

  const flushBubble = () => {
    if (currentBubble !== null && (collectingTranslation || currentBbox)) {
      entries.push({
        pageNumber: currentPage,
        fileName: currentFileName,
        bubbleNumber: currentBubble,
        role: currentRole,
        shape: currentShape,
        bbox: currentBbox,
        sourceText: currentSourceText,
        translatedText: translationBuffer.join('\n').trim(),
      });
    }
    currentBubble = null;
    currentRole = undefined;
    currentShape = undefined;
    currentBbox = undefined;
    currentSourceText = undefined;
    collectingTranslation = false;
    translationBuffer = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();

    const pageMatch = line.match(/^(?:===+|##+)\s*P[aá]gina\s+(\d+)(?:\s*\(([^)]+)\))?/i);
    if (pageMatch) {
      flushBubble();
      currentPage = Number.parseInt(pageMatch[1], 10) || 1;
      currentFileName = pageMatch[2]?.trim() || undefined;
      continue;
    }

    const bubbleMatch = line.match(
      /^#(\d+)\s*(?:\[([^\]]+)\])?(?:\s*@\(\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(\d+)x(\d+)(?:\s*,\s*rot=(-?\d+(?:\.\d+)?))?(?:\s*,\s*shape=([a-z]+))?\s*\))?/i,
    );
    if (bubbleMatch) {
      flushBubble();
      currentBubble = Number.parseInt(bubbleMatch[1], 10);
      currentRole = resolveRoleFromLabel(bubbleMatch[2], profile);
      currentShape = parseValidShape(bubbleMatch[8]);
      if (bubbleMatch[3] && bubbleMatch[4] && bubbleMatch[5] && bubbleMatch[6]) {
        currentBbox = {
          x: Number(bubbleMatch[3]),
          y: Number(bubbleMatch[4]),
          width: Number(bubbleMatch[5]),
          height: Number(bubbleMatch[6]),
          rotation: bubbleMatch[7] !== undefined ? Number(bubbleMatch[7]) : 0,
        };
      }
      continue;
    }

    if (currentBubble === null) continue;

    const origMatch = line.match(/^original\s*:\s*(.*)$/i);
    if (origMatch) {
      collectingTranslation = false;
      const val = origMatch[1].trim();
      currentSourceText = val === '(vacío)' ? '' : val;
      continue;
    }

    const tradMatch = line.match(/^traducci[oó]n\s*:\s*(.*)$/i);
    if (tradMatch) {
      collectingTranslation = true;
      translationBuffer = [tradMatch[1]];
      continue;
    }

    if (collectingTranslation) {
      if (line.trim() === '' && translationBuffer.length > 0) {
        flushBubble();
      } else {
        translationBuffer.push(line);
      }
    }
  }

  flushBubble();
  return entries;
}

function scaleBboxToPage(
  bbox: BoundingBox,
  srcW: number | undefined,
  srcH: number | undefined,
  dstW: number,
  dstH: number,
): BoundingBox {
  if (!srcW || !srcH || srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) {
    return { ...bbox };
  }
  const sx = dstW / srcW;
  const sy = dstH / srcH;
  if (Math.abs(sx - 1) < 0.005 && Math.abs(sy - 1) < 0.005) {
    return { ...bbox };
  }
  return {
    x: Math.round(bbox.x * sx),
    y: Math.round(bbox.y * sy),
    width: Math.max(20, Math.round(bbox.width * sx)),
    height: Math.max(16, Math.round(bbox.height * sy)),
    rotation: bbox.rotation ?? 0,
  };
}

/**
 * Applies imported translations AND coordinates to chapter pages:
 *  - If a bubble already exists at `(page, bubbleNumber)`, updates its text/role without breaking edits.
 *  - If the page is freshly cleaned (no bubble yet) and the entry carries `bbox` coordinates,
 *    AUTOMATICALLY creates the bubble at its exact position (proportionally scaled if image size differs),
 *    so the Typesetter only needs minor tweaks and translation!
 */
export function applyImportedScriptToPages(
  pages: ChapterPage[],
  entries: ScriptCorrectionEntry[],
): ScriptImportApplyResult {
  const nextPages = pages.map((p) => ({
    ...p,
    balloons: p.balloons.map((b) => ({ ...b })),
  }));

  let updatedCount = 0;
  let createdCount = 0;
  let skippedCount = 0;

  // Build filename lookup for matching cleaned chapters even if pages were imported in a subset
  const fileNameToIndex = new Map<string, number>();
  nextPages.forEach((p, idx) => {
    const key = p.fileName.trim().toLowerCase();
    if (key && !fileNameToIndex.has(key)) {
      fileNameToIndex.set(key, idx);
    }
  });

  for (const entry of entries) {
    let pageIdx = entry.pageNumber - 1;
    if (entry.fileName) {
      const matched = fileNameToIndex.get(entry.fileName.trim().toLowerCase());
      if (matched !== undefined) {
        pageIdx = matched;
      }
    }

    const page = nextPages[pageIdx];
    if (!page) {
      skippedCount += 1;
      continue;
    }

    const bubbleIdx = entry.bubbleNumber - 1;
    const existing = page.balloons[bubbleIdx];

    if (existing) {
      if (entry.translatedText || !existing.translatedText) {
        existing.translatedText = entry.translatedText;
      }
      if (entry.sourceText && !existing.sourceText) {
        existing.sourceText = entry.sourceText;
      }
      if (entry.role) {
        existing.role = entry.role;
      }
      if (entry.shape) {
        existing.shape = entry.shape;
      }
      if (entry.bbox) {
        const scaled = scaleBboxToPage(
          entry.bbox,
          entry.imageWidth,
          entry.imageHeight,
          page.width ?? 0,
          page.height ?? 0,
        );
        const nextRotation = scaled.rotation ?? 0;
        existing.bbox = {
          x: scaled.x,
          y: scaled.y,
          width: scaled.width,
          height: scaled.height,
          ...(nextRotation !== 0 || existing.bbox.rotation !== undefined
            ? { rotation: nextRotation }
            : {}),
        };
      }
      if (entry.fontScale !== undefined) {
        existing.fontScale = entry.fontScale;
      }
      updatedCount += 1;
      continue;
    }

    // No bubble at that slot yet -> if entry carries coordinates, recreate it automatically for the Typesetter!
    if (entry.bbox) {
      const scaledBox = scaleBboxToPage(
        entry.bbox,
        entry.imageWidth,
        entry.imageHeight,
        page.width ?? 0,
        page.height ?? 0,
      );
      const created: MangaBubble = {
        id: entry.id || `bubble-import-${Date.now()}-${pageIdx + 1}-${entry.bubbleNumber}`,
        bbox: scaledBox,
        shape: entry.shape ?? (entry.role === 'floating' || entry.role === 'sfx' || entry.role === 'narration' ? 'rectangle' : 'ellipse'),
        role: entry.role ?? 'dialogue',
        sourceText: entry.sourceText ?? '',
        translatedText: entry.translatedText,
        fontScale: entry.fontScale,
        visible: true,
      };
      page.balloons.push(created);
      page.isSamplePage = false;
      createdCount += 1;
    } else {
      skippedCount += 1;
    }
  }

  return { pages: nextPages, updatedCount, createdCount, skippedCount };
}

export function downloadTextArtifact(
  content: string,
  fileName: string,
  mimeType: string,
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = fileName;
  link.href = url;
  link.click();
  URL.revokeObjectURL(url);
}
