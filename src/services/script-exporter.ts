import {
  TEXT_ROLES,
  type ProjectProfile,
  type TextRole,
} from '../core/types/project-profile';
import type { ChapterPage } from './project-session-storage';

export interface ScriptCorrectionEntry {
  /** 1-based page number */
  pageNumber: number;
  /** 1-based bubble number within that page */
  bubbleNumber: number;
  role?: TextRole;
  translatedText: string;
}

export interface ScriptImportApplyResult {
  pages: ChapterPage[];
  updatedCount: number;
  skippedCount: number;
}

function getRoleLabel(role: TextRole, profile: ProjectProfile): string {
  return profile.styles[role]?.label ?? role;
}

function resolveRoleFromLabel(rawLabel: string | undefined, profile: ProjectProfile): TextRole | undefined {
  if (!rawLabel) return undefined;
  const norm = rawLabel.trim().toLowerCase();
  if (!norm) return undefined;
  if ((TEXT_ROLES as readonly string[]).includes(norm)) {
    return norm as TextRole;
  }
  for (const role of TEXT_ROLES) {
    const label = profile.styles[role]?.label?.trim().toLowerCase();
    if (label && (label === norm || label.startsWith(norm) || norm.startsWith(label.split(' ')[0]))) {
      return role;
    }
  }
  return undefined;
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
        lines.push(`#${bIdx + 1} [${roleLabel}]`);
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
 * Generates a UTF-8 BOM CSV spreadsheet (`Página, Globo, Rol, Texto Original, Traducción`)
 * that opens cleanly in Microsoft Excel preserving accents and ñ.
 */
export function buildTranslationScriptCsv(
  pages: ChapterPage[],
  profile: ProjectProfile,
  pageOffset = 0,
): string {
  const rows: string[] = ['Página,Globo,Rol,Texto Original,Traducción'];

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

/**
 * Parses either a `.csv` table or a `.txt` / `.md` proofread script back into structured corrections.
 */
export function parseImportedScript(
  content: string,
  fileName: string,
  profile: ProjectProfile,
): ScriptCorrectionEntry[] {
  const isCsv =
    fileName.toLowerCase().endsWith('.csv') ||
    /^\uFEFF?\s*p[aá]gina\s*,\s*globo/i.test(content);

  if (isCsv) {
    const rows = parseCsvRows(content);
    const entries: ScriptCorrectionEntry[] = [];

    for (let r = 0; r < rows.length; r += 1) {
      const cols = rows[r];
      if (cols.length < 5) continue;
      // Skip header row
      if (r === 0 && /p[aá]gina|page/i.test(cols[0])) continue;

      const pageNumber = Number.parseInt(cols[0].replace(/[^\d]/g, ''), 10);
      const bubbleNumber = Number.parseInt(cols[1].replace(/[^\d]/g, ''), 10);
      if (!Number.isFinite(pageNumber) || !Number.isFinite(bubbleNumber)) continue;

      entries.push({
        pageNumber,
        bubbleNumber,
        role: resolveRoleFromLabel(cols[2], profile),
        translatedText: cols[4].trim(),
      });
    }

    return entries;
  }

  // Parse TXT / Markdown script (`=== Página X (...) ===` + `#N [Rol]` + `Traducción: ...`)
  const lines = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n');
  const entries: ScriptCorrectionEntry[] = [];

  let currentPage = 1;
  let currentBubble: number | null = null;
  let currentRole: TextRole | undefined;
  let collectingTranslation = false;
  let translationBuffer: string[] = [];

  const flushBubble = () => {
    if (currentBubble !== null && collectingTranslation) {
      entries.push({
        pageNumber: currentPage,
        bubbleNumber: currentBubble,
        role: currentRole,
        translatedText: translationBuffer.join('\n').trim(),
      });
    }
    currentBubble = null;
    currentRole = undefined;
    collectingTranslation = false;
    translationBuffer = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();

    // Page heading: `=== Página 2 (02.jpg) ===` or `## Página 2`
    const pageMatch = line.match(/^(?:===+|##+)\s*P[aá]gina\s+(\d+)/i);
    if (pageMatch) {
      flushBubble();
      currentPage = Number.parseInt(pageMatch[1], 10) || 1;
      continue;
    }

    // Bubble heading: `#1 [Diálogo]` or `#2`
    const bubbleMatch = line.match(/^#(\d+)\s*(?:\[([^\]]+)\])?/);
    if (bubbleMatch) {
      flushBubble();
      currentBubble = Number.parseInt(bubbleMatch[1], 10);
      currentRole = resolveRoleFromLabel(bubbleMatch[2], profile);
      continue;
    }

    if (currentBubble === null) continue;

    // Original text line (skip)
    if (/^original\s*:/i.test(line)) {
      collectingTranslation = false;
      continue;
    }

    // Translation line start
    const tradMatch = line.match(/^traducci[oó]n\s*:\s*(.*)$/i);
    if (tradMatch) {
      collectingTranslation = true;
      translationBuffer = [tradMatch[1]];
      continue;
    }

    // Continuation lines of a multiline translation
    if (collectingTranslation) {
      if (line.trim() === '' && translationBuffer.length > 0) {
        // Blank line terminates the bubble block cleanly
        flushBubble();
      } else {
        translationBuffer.push(line);
      }
    }
  }

  flushBubble();
  return entries;
}

/**
 * Re-injects proofread translations back into existing chapter pages by (pageNumber, bubbleNumber)
 * without altering any bounding box coordinates, geometry, layers, or brush strokes.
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
  let skippedCount = 0;

  for (const entry of entries) {
    const pageIdx = entry.pageNumber - 1;
    const bubbleIdx = entry.bubbleNumber - 1;
    const page = nextPages[pageIdx];
    const bubble = page?.balloons[bubbleIdx];

    if (!page || !bubble) {
      skippedCount += 1;
      continue;
    }

    bubble.translatedText = entry.translatedText;
    if (entry.role) {
      bubble.role = entry.role;
    }
    updatedCount += 1;
  }

  return { pages: nextPages, updatedCount, skippedCount };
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
