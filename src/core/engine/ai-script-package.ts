import type { MangaBubble, ProjectProfile, TextRole } from '../types/project-profile';
import {
  classifyChapterPagesForBatchRead,
  type BatchReadablePage,
} from './chapter-batch-ocr';

/** Unambiguous uppercase base-31 alphabet (omits 0, O, 1, I, L) */
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const VALID_CODE_REGEX = /^MT-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6,10}$/;

export interface AiExportPageInput extends BatchReadablePage {
  id: string;
  fileName: string;
  balloons: MangaBubble[];
}

export interface EmptyTextPageWarning {
  pageIndex: number;
  pageNumber: number;
  fileName: string;
  emptyBubbleCount: number;
}

export interface AiExportPrecheckReport {
  totalPages: number;
  unreadEmptyCount: number;
  failedCount: number;
  partialManualCount: number;
  totalUnreadPages: number;
  emptyTextBubblesCount: number;
  emptyTextPages: EmptyTextPageWarning[];
  exportableBubblesCount: number;
  referenceBubblesCount: number;
}

export interface AiTranslationExportOptions {
  /** When true, exports only untranslated bubbles with codes and includes already-translated bubbles as no-code reference lines */
  onlyPending?: boolean;
  /** Optional explicit source/target language labels (defaults to profile languages) */
  sourceLangLabel?: string;
  targetLangLabel?: string;
}

export interface AiTranslationExportResult<TPage extends AiExportPageInput> {
  text: string;
  /** Pages with persisted `translationCode` assigned to any bubble that lacked one (preserves original bubble array order!) */
  pagesWithCodes: TPage[];
  codesChanged: boolean;
  report: AiExportPrecheckReport;
}

function fnv1a32(input: string, seed = 0x811c9dc5): number {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * Deterministically derives a fixed short code (`MT-XXXXXX`) from stable `(pageId, bubbleId)`
 * identifiers — completely independent of page index or bubble array position.
 */
export function deriveStableBubbleCode(pageId: string, bubbleId: string, salt = 0): string {
  const key = salt === 0 ? `${pageId}::${bubbleId}` : `${pageId}::${bubbleId}::${salt}`;
  const h1 = fnv1a32(key, 0x811c9dc5);
  const h2 = fnv1a32(`${bubbleId}|${pageId}|${salt}`, 0x9e3779b9);

  const base = CODE_ALPHABET.length;
  let n1 = h1;
  let n2 = h2;
  let chars = '';
  for (let i = 0; i < 3; i += 1) {
    chars += CODE_ALPHABET[n1 % base];
    n1 = Math.floor(n1 / base);
  }
  for (let i = 0; i < 3; i += 1) {
    chars += CODE_ALPHABET[n2 % base];
    n2 = Math.floor(n2 / base);
  }
  return `MT-${chars}`;
}

export function isValidTranslationCode(code: string | undefined): code is string {
  return typeof code === 'string' && VALID_CODE_REGEX.test(code);
}

/**
 * Ensures every bubble across ALL pages of the chapter has a fixed, unique `translationCode`.
 * - Existing valid non-colliding codes are NEVER altered.
 * - Never mutates or reorders pages or bubbles.
 */
export function ensureStableTranslationCodes<TPage extends AiExportPageInput>(
  pages: TPage[],
): { pages: TPage[]; changed: boolean } {
  const used = new Set<string>();
  let anyChanged = false;

  // First pass: reserve all already-valid unique codes so they remain immutable
  const reservedPerBubble = new Map<string, string>();
  for (const page of pages) {
    for (const bubble of page.balloons) {
      const compositeKey = `${page.id}::${bubble.id}`;
      if (isValidTranslationCode(bubble.translationCode) && !used.has(bubble.translationCode)) {
        used.add(bubble.translationCode);
        reservedPerBubble.set(compositeKey, bubble.translationCode);
      }
    }
  }

  // Second pass: assign deterministic collision-free codes to any bubble lacking one
  const nextPages = pages.map((page) => {
    let pageChanged = false;
    const nextBalloons = page.balloons.map((bubble) => {
      const compositeKey = `${page.id}::${bubble.id}`;
      const existing = reservedPerBubble.get(compositeKey);
      if (existing) {
        return bubble;
      }

      let salt = 0;
      let candidate = deriveStableBubbleCode(page.id, bubble.id, salt);
      while (used.has(candidate)) {
        salt += 1;
        candidate = deriveStableBubbleCode(page.id, bubble.id, salt);
      }
      used.add(candidate);
      pageChanged = true;
      anyChanged = true;
      return { ...bubble, translationCode: candidate };
    });

    return pageChanged ? ({ ...page, balloons: nextBalloons } as TPage) : page;
  });

  return { pages: anyChanged ? nextPages : pages, changed: anyChanged };
}

/**
 * Flattens any multiline OCR or translated text into a single clean line.
 */
export function normalizeSingleLineText(raw: string): string {
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Returns a NEW array of bubbles sorted in natural page reading order without mutating the input:
 * - `'rtl'` (Japanese manga): top-to-bottom visual bands, right-to-left within each band.
 * - `'ltr'` (Webtoon / Manhwa / Western comic): top-to-bottom visual bands, left-to-right within each band.
 * Bubbles added later anywhere on the page are placed accurately by their coordinates.
 */
export function sortBubblesInReadingOrder(
  bubbles: MangaBubble[],
  readingDirection: 'rtl' | 'ltr',
): MangaBubble[] {
  if (bubbles.length <= 1) return [...bubbles];

  const items = bubbles.map((bubble, originalIndex) => {
    const x = bubble.bbox.x;
    const y = bubble.bbox.y;
    const w = Math.max(1, bubble.bbox.width);
    const h = Math.max(1, bubble.bbox.height);
    return {
      bubble,
      originalIndex,
      top: y,
      bottom: y + h,
      height: h,
      cx: x + w / 2,
      cy: y + h / 2,
    };
  });

  // Sort primarily top-to-bottom to form visual horizontal reading bands deterministically
  items.sort((a, b) => {
    if (a.top !== b.top) return a.top - b.top;
    if (a.cx !== b.cx) return readingDirection === 'rtl' ? b.cx - a.cx : a.cx - b.cx;
    return a.originalIndex - b.originalIndex;
  });

  interface Band {
    top: number;
    bottom: number;
    members: typeof items;
  }

  const bands: Band[] = [];
  for (const item of items) {
    let placed = false;
    for (let i = bands.length - 1; i >= 0; i -= 1) {
      const band = bands[i];
      const overlap = Math.min(band.bottom, item.bottom) - Math.max(band.top, item.top);
      const minH = Math.min(band.bottom - band.top, item.height);
      const centerInsideBand = item.cy >= band.top && item.cy <= band.bottom;
      if (centerInsideBand || (minH > 0 && overlap / minH >= 0.35)) {
        band.members.push(item);
        band.top = Math.min(band.top, item.top);
        band.bottom = Math.max(band.bottom, item.bottom);
        placed = true;
        break;
      }
      if (item.top > band.bottom) {
        break;
      }
    }
    if (!placed) {
      bands.push({ top: item.top, bottom: item.bottom, members: [item] });
    }
  }

  bands.sort((a, b) => a.top - b.top);

  const ordered: MangaBubble[] = [];
  for (const band of bands) {
    band.members.sort((a, b) => {
      if (Math.abs(a.cx - b.cx) > 1) {
        return readingDirection === 'rtl' ? b.cx - a.cx : a.cx - b.cx;
      }
      if (a.cy !== b.cy) return a.cy - b.cy;
      return a.originalIndex - b.originalIndex;
    });
    for (const member of band.members) {
      ordered.push(member.bubble);
    }
  }

  return ordered;
}

/**
 * Audits all pages of the open chapter prior to exporting for AI:
 * - Unread / failed / partial-manual pages
 * - Bubbles with empty text (which will NOT be exported) and which pages contain them
 * - Exportable pending/all bubbles count & already-translated reference count
 */
export function inspectChapterForAiExport(
  pages: AiExportPageInput[],
  options: { onlyPending?: boolean } = {},
): AiExportPrecheckReport {
  const onlyPending = Boolean(options.onlyPending);
  const cls = classifyChapterPagesForBatchRead(pages);

  const emptyTextPages: EmptyTextPageWarning[] = [];
  let emptyTextBubblesCount = 0;
  let exportableBubblesCount = 0;
  let referenceBubblesCount = 0;

  pages.forEach((page, idx) => {
    let pageEmptyCount = 0;
    for (const bubble of page.balloons) {
      const src = normalizeSingleLineText(bubble.sourceText || '');
      const trad = normalizeSingleLineText(bubble.translatedText || '');

      if (onlyPending) {
        if (trad.length > 0) {
          referenceBubblesCount += 1;
        } else if (src.length > 0) {
          exportableBubblesCount += 1;
        } else {
          pageEmptyCount += 1;
          emptyTextBubblesCount += 1;
        }
      } else {
        if (src.length > 0) {
          exportableBubblesCount += 1;
        } else {
          pageEmptyCount += 1;
          emptyTextBubblesCount += 1;
        }
      }
    }

    if (pageEmptyCount > 0) {
      emptyTextPages.push({
        pageIndex: idx,
        pageNumber: idx + 1,
        fileName: page.fileName,
        emptyBubbleCount: pageEmptyCount,
      });
    }
  });

  return {
    totalPages: pages.length,
    unreadEmptyCount: cls.unreadEmptyIds.length,
    failedCount: cls.failedIds.length,
    partialManualCount: cls.partialManualIds.length,
    totalUnreadPages:
      cls.unreadEmptyIds.length + cls.failedIds.length + cls.partialManualIds.length,
    emptyTextBubblesCount,
    emptyTextPages,
    exportableBubblesCount,
    referenceBubblesCount,
  };
}

function getRoleLabel(role: TextRole, profile: ProjectProfile): string {
  return profile.styles[role]?.label ?? role;
}

/**
 * Generates a single `.txt` file containing ALL pages of the open chapter ready to paste
 * into any external AI chat (works 100% without API key):
 * - Fixed, unique `[MT-XXXXXX]` codes derived from stable IDs (unaffected by deletes/reorders)
 * - Bubbles ordered in page reading order (RTL for Japanese manga, LTR for webtoon) without mutating project order
 * - Strictly 1 line per bubble (multiline OCR flattened cleanly)
 * - Skips empty-text bubbles (reported in `report.emptyTextPages`)
 * - In `onlyPending` mode, includes already-translated bubbles as no-code `[YA TRADUCIDO - NO TRADUCIR]` context lines
 */
export function buildAiTranslationExportTxt<TPage extends AiExportPageInput>(
  pages: TPage[],
  profile: ProjectProfile,
  options: AiTranslationExportOptions = {},
): AiTranslationExportResult<TPage> {
  const onlyPending = Boolean(options.onlyPending);
  const { pages: pagesWithCodes, changed: codesChanged } = ensureStableTranslationCodes(pages);
  const report = inspectChapterForAiExport(pagesWithCodes, { onlyPending });

  const sourceLabel = options.sourceLangLabel || profile.sourceLang || 'auto';
  const targetLabel = options.targetLangLabel || profile.targetLang || 'es';
  const readingLabel =
    profile.readingDirection === 'rtl'
      ? 'Derecha a izquierda (Manga RTL)'
      : 'Izquierda a derecha (Webtoon / Cómic LTR)';

  const seriesNotes = (profile.seriesNotes || '').trim();
  const glossaryEntries = Object.entries(profile.glossary || {}).filter(
    ([k, v]) => k.trim() && v.trim(),
  );

  const lines: string[] = [];

  lines.push('====================================================================');
  lines.push(
    onlyPending
      ? 'INSTRUCCIONES PARA LA IA — TRADUCCIÓN DE PENDIENTES (MANGA TYPER)'
      : 'INSTRUCCIONES PARA LA IA — TRADUCCIÓN DE CAPÍTULO (MANGA TYPER)',
  );
  lines.push('====================================================================');
  lines.push('1. Lee TODO el archivo completo antes de empezar a traducir para entender la escena, la trama y las relaciones entre personajes.');
  lines.push('2. Mantén coherencia estricta en nombres propios, trato (tú/usted, honoríficos según notas) y personalidad de cada personaje en todas las páginas.');
  lines.push('3. El texto original viene de OCR local: corrige errores evidentes de lectura usando el contexto de la escena, sin inventar diálogos ni omitir ideas.');
  lines.push('4. Escribe frases naturales y CORTAS pensadas para caber bien dentro de globos de manga/webtoon.');
  lines.push('5. NUNCA cambies, borres, inventes ni renumeres los códigos [MT-XXXXXX].');
  lines.push('6. Responde ÚNICAMENTE con una línea por código usando exactamente este formato:');
  lines.push('   [MT-XXXXXX] Traducción aquí');
  lines.push('   (Sin explicaciones, sin encabezados de página y sin bloques extra.)');
  if (onlyPending) {
    lines.push('7. IMPORTANTE: Las líneas marcadas como [YA TRADUCIDO - NO TRADUCIR] son SOLO contexto de referencia para mantener nombres y tono. NO las traduzcas ni las incluyas en tu respuesta.');
  }
  lines.push('');

  lines.push('--------------------------------------------------------------------');
  lines.push('DATOS Y NOTAS DE LA SERIE');
  lines.push('--------------------------------------------------------------------');
  lines.push(`Serie: ${profile.seriesTitle || profile.name}`);
  lines.push(`Idioma: ${sourceLabel} -> ${targetLabel}`);
  lines.push(`Orden de lectura: ${readingLabel}`);
  lines.push(`Total de páginas del capítulo: ${report.totalPages}`);
  lines.push(
    onlyPending
      ? `Globos pendientes a traducir: ${report.exportableBubblesCount} (Referencias ya traducidas: ${report.referenceBubblesCount})`
      : `Globos con texto a traducir: ${report.exportableBubblesCount}`,
  );
  lines.push('');
  lines.push('Notas de la serie:');
  lines.push(seriesNotes || '(Sin notas adicionales)');
  lines.push('');
  lines.push('Glosario obligatorio:');
  if (glossaryEntries.length === 0) {
    lines.push('(Sin glosario definido)');
  } else {
    for (const [k, v] of glossaryEntries) {
      lines.push(`- ${k} = ${v}`);
    }
  }
  lines.push('');

  lines.push('====================================================================');
  lines.push(`GUION COMPLETO DEL CAPÍTULO (${report.totalPages} PÁGINAS)`);
  lines.push('====================================================================');
  lines.push('');

  const totalPages = pagesWithCodes.length;
  pagesWithCodes.forEach((page, pageIdx) => {
    lines.push(`=== Página ${pageIdx + 1} / ${totalPages} (${page.fileName}) ===`);

    const ordered = sortBubblesInReadingOrder(page.balloons, profile.readingDirection);
    let emittedOnPage = 0;

    for (const bubble of ordered) {
      const roleLabel = getRoleLabel(bubble.role, profile);
      const srcLine = normalizeSingleLineText(bubble.sourceText || '');
      const tradLine = normalizeSingleLineText(bubble.translatedText || '');

      if (onlyPending) {
        if (tradLine.length > 0) {
          lines.push(`[YA TRADUCIDO - NO TRADUCIR] (${roleLabel}) ${tradLine}`);
          emittedOnPage += 1;
          continue;
        }
        if (srcLine.length === 0) {
          continue; // Never export empty bubbles
        }
        const ocrHint = bubble.ocrStatus === 'uncertain' ? ' [OCR dudoso]' : '';
        lines.push(`[${bubble.translationCode}] (${roleLabel})${ocrHint} ${srcLine}`);
        emittedOnPage += 1;
      } else {
        if (srcLine.length === 0) {
          continue; // Never export empty bubbles
        }
        const ocrHint = bubble.ocrStatus === 'uncertain' ? ' [OCR dudoso]' : '';
        lines.push(`[${bubble.translationCode}] (${roleLabel})${ocrHint} ${srcLine}`);
        emittedOnPage += 1;
      }
    }

    if (emittedOnPage === 0) {
      lines.push('(Sin globos con texto en esta página)');
    }
    lines.push('');
  });

  return {
    text: `${lines.join('\n').trimEnd()}\n`,
    pagesWithCodes,
    codesChanged,
    report,
  };
}

// ============================================================================
// Task 4: Tolerant AI Response Parser, Pre-Apply Analysis, Safe Apply & Undo
// ============================================================================

const BUILTIN_ROLE_LABELS = [
  'diálogo',
  'dialogo',
  'grito / ataque',
  'grito',
  'ataque',
  'susurro',
  'pensamiento',
  'narración',
  'narracion',
  'texto flotante / sin globo',
  'texto flotante',
  'sin globo',
  'sfx / onomatopeya',
  'sfx',
  'onomatopeya',
  'cartel / letrero',
  'cartel',
  'letrero',
  'dialogue',
  'shout',
  'whisper',
  'thought',
  'narration',
  'floating',
  'sign',
];

export interface ParsedAiCodeOccurrence {
  code: string;
  text: string;
  lineNumber: number;
}

export interface ParsedAiResponse {
  occurrences: ParsedAiCodeOccurrence[];
  /** Codes that appeared more than once in the AI response */
  duplicateCodes: Array<{ code: string; occurrences: ParsedAiCodeOccurrence[] }>;
}

export type DuplicateHandlingStrategy = 'skip' | 'use-last';

export interface AiImportCandidateRow {
  code: string;
  pageIndex: number;
  pageNumber: number;
  pageId: string;
  fileName: string;
  bubbleId: string;
  bubbleNumber: number;
  sourceText: string;
  existingTranslatedText: string;
  newTranslatedText: string;
  isLocked: boolean;
  hasExistingTranslation: boolean;
  isDuplicate: boolean;
  sameAsSource: boolean;
  willApply: boolean;
  skipReason?: 'locked' | 'existing-translation' | 'duplicate' | 'empty';
}

export interface AiImportMissingRow {
  code: string;
  pageIndex: number;
  pageNumber: number;
  pageId: string;
  fileName: string;
  bubbleId: string;
  bubbleNumber: number;
  sourceText: string;
  hasExistingTranslation: boolean;
}

export interface AiImportAnalysis {
  candidates: AiImportCandidateRow[];
  willApplyCount: number;
  skippedLockedCount: number;
  skippedExistingCount: number;
  sameAsSourceCount: number;
  missing: AiImportMissingRow[];
  extra: ParsedAiCodeOccurrence[];
  empty: ParsedAiCodeOccurrence[];
  duplicates: Array<{ code: string; occurrences: ParsedAiCodeOccurrence[] }>;
}

export interface AiImportUndoEntry {
  pageId: string;
  bubbleId: string;
  previousTranslatedText: string;
  appliedTranslatedText: string;
}

export interface AiImportUndoRecord {
  createdAt: string;
  entries: AiImportUndoEntry[];
}

export interface AiImportApplyResult<TPage extends AiExportPageInput> {
  pages: TPage[];
  appliedCount: number;
  skippedLockedCount: number;
  skippedExistingCount: number;
  appliedTargets: Array<{ pageId: string; bubbleId: string }>;
  undoRecord: AiImportUndoRecord;
}

export interface AiImportUndoResult<TPage extends AiExportPageInput> {
  pages: TPage[];
  revertedCount: number;
  preservedEditedCount: number;
}

function normalizeForCompare(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function buildNormalizedRoleSet(profile?: ProjectProfile): Set<string> {
  const set = new Set<string>(BUILTIN_ROLE_LABELS.map((l) => normalizeForCompare(l)));
  if (profile) {
    for (const style of Object.values(profile.styles)) {
      if (style?.label) {
        set.add(normalizeForCompare(style.label));
      }
    }
  }
  return set;
}

/**
 * Strips echoed metadata tags immediately following `[MT-XXXXXX]` such as:
 * - `(Diálogo)`, `(Texto Flotante / Sin Globo)`, `(SFX / Onomatopeya)`, etc.
 * - `[OCR dudoso]`
 * Does NOT strip legitimate parenthetical dialogue like `(suspiro)`.
 */
export function stripEchoedMetadataPrefixes(rawText: string, profile?: ProjectProfile): string {
  const knownRoles = buildNormalizedRoleSet(profile);
  let text = rawText.trim();

  // Strip leading markdown wrapping or punctuation left right after the code (e.g. `: `, `- `, `— `, `** `)
  text = text.replace(/^(?:\*{1,2}|`|_)+\s*/, '');
  text = text.replace(/^[:\-—–|]\s*/, '');

  let changed = true;
  while (changed && text.length > 0) {
    changed = false;

    // 1. Strip echoed `[OCR dudoso]`
    const ocrTag = text.match(/^\[ocr\s+dudoso\]\s*[:\-—–]?\s*/i);
    if (ocrTag) {
      text = text.slice(ocrTag[0].length).trimStart();
      changed = true;
      continue;
    }

    // 2. Strip echoed `(<Role Label>)` ONLY if it matches a known role label
    const parenMatch = text.match(/^\(([^()\n]{1,50})\)\s*[:\-—–]?\s*/);
    if (parenMatch) {
      const innerNorm = normalizeForCompare(parenMatch[1]);
      if (knownRoles.has(innerNorm)) {
        text = text.slice(parenMatch[0].length).trimStart();
        changed = true;
        continue;
      }
    }
  }

  return text.trim();
}

function stripOuterMarkdownWrapper(line: string): string {
  let out = line.trim();
  // Remove paired bold/code wrapper around the entire line if present (e.g. `**[MT-XXXXXX] Hola**`)
  if (out.startsWith('**') && out.endsWith('**') && out.length > 4) {
    out = out.slice(2, -2).trim();
  }
  return out;
}

/**
 * Parses messy real-world AI chat responses strictly by `[MT-XXXXXX]` codes:
 * - Tolerates intro/outro chatter, code fences, bullets (`-`, `*`, `•`), numbering (`1.`),
 *   markdown bold/backticks around codes, echoed role tags / `[OCR dudoso]`, and multiline translations.
 * - Ignores echoed `[YA TRADUCIDO - NO TRADUCIR]` lines and page headers `=== Página ... ===`.
 */
export function parseAiTranslationResponse(
  rawText: string,
  profile?: ProjectProfile,
): ParsedAiResponse {
  const rawLines = rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const occurrences: ParsedAiCodeOccurrence[] = [];

  // Matches optional list/bullet/markdown prefix + `[MT-XXXXXX]` + optional markdown/separator + inline text
  const CODE_LINE_RE =
    /^\s*(?:(?:[-*•+>]|\d+[.)])\s+)*(?:[*_`]+\s*)?\[(MT-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6,10})\](?:\s*[*_`]+)?(?:\s*[:\-—–|])?(.*)$/i;
  const FENCE_RE = /^\s*```/;
  const PAGE_HEADER_RE = /^\s*(?:===+|##+)\s*p[aá]gina\s+\d+/i;
  const REF_LINE_RE = /^\s*(?:(?:[-*•+>])\s+)*\[ya\s+traducido\s*-\s*no\s+traducir\]/i;
  const DIVIDER_RE = /^\s*(?:={5,}|-{5,})\s*$/;

  let currentCode: string | null = null;
  let currentStartLine = 0;
  let buffer: string[] = [];
  let pendingBlankLine = false;

  const flush = () => {
    if (!currentCode) return;
    const rawJoined = buffer.join('\n').trim();
    const cleaned = stripEchoedMetadataPrefixes(rawJoined, profile);
    occurrences.push({
      code: currentCode,
      text: cleaned,
      lineNumber: currentStartLine,
    });
    currentCode = null;
    currentStartLine = 0;
    buffer = [];
    pendingBlankLine = false;
  };

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i];
    const trimmed = line.trim();

    // Code fences close any open multiline entry and are ignored
    if (FENCE_RE.test(trimmed)) {
      flush();
      continue;
    }

    // Page headers, dividers, and echoed reference lines close any open entry and are ignored
    if (PAGE_HEADER_RE.test(trimmed) || DIVIDER_RE.test(trimmed) || REF_LINE_RE.test(trimmed)) {
      flush();
      continue;
    }

    // Check if this line starts a new `[MT-XXXXXX]` entry
    const normalizedForCode = stripOuterMarkdownWrapper(line);
    const codeMatch = normalizedForCode.match(CODE_LINE_RE);
    if (codeMatch) {
      flush();
      currentCode = codeMatch[1].toUpperCase();
      currentStartLine = i + 1;
      const inlineText = codeMatch[2].trim();
      buffer = inlineText ? [inlineText] : [];
      pendingBlankLine = false;
      continue;
    }

    // Outside any active code entry -> ignore intro/outro chatter
    if (!currentCode) continue;

    // A blank line terminates the current code block so trailing AI outro chatter isn't appended to the last bubble
    if (trimmed === '') {
      if (buffer.length > 0) {
        flush();
      } else {
        pendingBlankLine = true;
      }
      continue;
    }

    if (pendingBlankLine) {
      // Code appeared alone on its line followed by blank line -> treat as empty code (chatter follows)
      flush();
      continue;
    }

    buffer.push(trimmed);
  }

  flush();

  const grouped = new Map<string, ParsedAiCodeOccurrence[]>();
  for (const occ of occurrences) {
    const list = grouped.get(occ.code);
    if (list) list.push(occ);
    else grouped.set(occ.code, [occ]);
  }

  const duplicateCodes: Array<{ code: string; occurrences: ParsedAiCodeOccurrence[] }> = [];
  for (const [code, list] of grouped.entries()) {
    if (list.length > 1) {
      duplicateCodes.push({ code, occurrences: list });
    }
  }

  return { occurrences, duplicateCodes };
}

export function isTranslationSameAsSource(sourceText: string, translatedText: string): boolean {
  const s = normalizeSingleLineText(sourceText).toLowerCase();
  const t = normalizeSingleLineText(translatedText).toLowerCase();
  return s.length > 0 && t.length > 0 && s === t;
}

export interface AnalyzeAiImportOptions {
  /** Default false: do NOT overwrite bubbles that already have translated text */
  overwriteExisting?: boolean;
  /** Default 'skip': do NOT guess silently on duplicate codes unless user picks 'use-last' */
  duplicateStrategy?: DuplicateHandlingStrategy;
  /** Optional predicate to identify bubbles locked by their owning layer (in addition to `bubble.locked`) */
  isBubbleLocked?: (pageIndex: number, bubble: MangaBubble) => boolean;
}

/**
 * Matches parsed AI translations against ALL pages of the open chapter strictly by `[MT-XXXXXX]` code.
 * Reports exact missing, extra, empty, duplicate, locked, already-translated, and same-as-source items BEFORE applying.
 */
export function analyzeAiTranslationImport<TPage extends AiExportPageInput>(
  pages: TPage[],
  parsed: ParsedAiResponse,
  options: AnalyzeAiImportOptions = {},
): AiImportAnalysis {
  const overwriteExisting = options.overwriteExisting ?? false;
  const duplicateStrategy = options.duplicateStrategy ?? 'skip';

  const { pages: codedPages } = ensureStableTranslationCodes(pages);

  // Build code -> bubble location index across ALL pages
  const codeIndex = new Map<
    string,
    {
      pageIndex: number;
      pageId: string;
      fileName: string;
      bubbleIndex: number;
      bubble: MangaBubble;
    }
  >();

  codedPages.forEach((page, pageIndex) => {
    page.balloons.forEach((bubble, bubbleIndex) => {
      if (bubble.translationCode) {
        codeIndex.set(bubble.translationCode, {
          pageIndex,
          pageId: page.id,
          fileName: page.fileName,
          bubbleIndex,
          bubble,
        });
      }
    });
  });

  const duplicateCodeSet = new Set(parsed.duplicateCodes.map((d) => d.code));
  const lastOccurrenceByCode = new Map<string, ParsedAiCodeOccurrence>();
  const empty: ParsedAiCodeOccurrence[] = [];
  const extra: ParsedAiCodeOccurrence[] = [];
  const seenValidChapterCodes = new Set<string>();

  for (const occ of parsed.occurrences) {
    const target = codeIndex.get(occ.code);
    if (!target) {
      extra.push(occ);
      continue;
    }
    seenValidChapterCodes.add(occ.code);
    if (!occ.text.trim()) {
      empty.push(occ);
    }
    // Keep last non-empty occurrence (or last occurrence if all empty)
    const prev = lastOccurrenceByCode.get(occ.code);
    if (!prev || occ.text.trim().length > 0) {
      lastOccurrenceByCode.set(occ.code, occ);
    }
  }

  const candidates: AiImportCandidateRow[] = [];
  let willApplyCount = 0;
  let skippedLockedCount = 0;
  let skippedExistingCount = 0;
  let sameAsSourceCount = 0;

  for (const [code, occ] of lastOccurrenceByCode.entries()) {
    const target = codeIndex.get(code)!;
    const bubble = target.bubble;
    const isDuplicate = duplicateCodeSet.has(code);
    const isLocked = Boolean(
      bubble.locked || options.isBubbleLocked?.(target.pageIndex, bubble),
    );
    const hasExistingTranslation = normalizeSingleLineText(bubble.translatedText || '').length > 0;
    const newText = occ.text.trim();
    const isEmpty = newText.length === 0;
    const sameAsSource = !isEmpty && isTranslationSameAsSource(bubble.sourceText || '', newText);

    let willApply = true;
    let skipReason: AiImportCandidateRow['skipReason'];

    if (isEmpty) {
      willApply = false;
      skipReason = 'empty';
    } else if (isLocked) {
      willApply = false;
      skipReason = 'locked';
      skippedLockedCount += 1;
    } else if (hasExistingTranslation && !overwriteExisting) {
      willApply = false;
      skipReason = 'existing-translation';
      skippedExistingCount += 1;
    } else if (isDuplicate && duplicateStrategy === 'skip') {
      willApply = false;
      skipReason = 'duplicate';
    }

    if (willApply) {
      willApplyCount += 1;
      if (sameAsSource) sameAsSourceCount += 1;
    }

    candidates.push({
      code,
      pageIndex: target.pageIndex,
      pageNumber: target.pageIndex + 1,
      pageId: target.pageId,
      fileName: target.fileName,
      bubbleId: bubble.id,
      bubbleNumber: target.bubbleIndex + 1,
      sourceText: bubble.sourceText || '',
      existingTranslatedText: bubble.translatedText || '',
      newTranslatedText: newText,
      isLocked,
      hasExistingTranslation,
      isDuplicate,
      sameAsSource,
      willApply,
      skipReason,
    });
  }

  // Sort candidates in natural page/bubble order for readable preview
  candidates.sort((a, b) =>
    a.pageIndex !== b.pageIndex ? a.pageIndex - b.pageIndex : a.bubbleNumber - b.bubbleNumber,
  );

  // Missing: chapter bubbles with non-empty source text whose code did NOT appear in the response
  const missing: AiImportMissingRow[] = [];
  codedPages.forEach((page, pageIndex) => {
    page.balloons.forEach((bubble, bubbleIndex) => {
      const hasSource = normalizeSingleLineText(bubble.sourceText || '').length > 0;
      if (!hasSource || !bubble.translationCode) return;
      if (!seenValidChapterCodes.has(bubble.translationCode)) {
        missing.push({
          code: bubble.translationCode,
          pageIndex,
          pageNumber: pageIndex + 1,
          pageId: page.id,
          fileName: page.fileName,
          bubbleId: bubble.id,
          bubbleNumber: bubbleIndex + 1,
          sourceText: bubble.sourceText || '',
          hasExistingTranslation: normalizeSingleLineText(bubble.translatedText || '').length > 0,
        });
      }
    });
  });

  return {
    candidates,
    willApplyCount,
    skippedLockedCount,
    skippedExistingCount,
    sameAsSourceCount,
    missing,
    extra,
    empty,
    duplicates: parsed.duplicateCodes,
  };
}

/**
 * Applies analyzed AI translations strictly to `translatedText` of eligible bubbles:
 * - NEVER modifies `bbox` (`x, y, width, height, rotation`), `shape`, `role`, `layers`, or `inpaintedImage`.
 * - NEVER touches locked bubbles or existing translations (unless `overwriteExisting` was enabled during analysis).
 * - Returns an `undoRecord` capturing each modified bubble's previous & applied text so Undo never overwrites post-import manual edits.
 */
export function applyAiTranslationImport<TPage extends AiExportPageInput>(
  pages: TPage[],
  analysis: AiImportAnalysis,
): AiImportApplyResult<TPage> {
  const { pages: codedPages } = ensureStableTranslationCodes(pages);
  const updatesByPage = new Map<string, Map<string, AiImportCandidateRow>>();

  for (const row of analysis.candidates) {
    if (!row.willApply) continue;
    let map = updatesByPage.get(row.pageId);
    if (!map) {
      map = new Map();
      updatesByPage.set(row.pageId, map);
    }
    map.set(row.bubbleId, row);
  }

  const undoEntries: AiImportUndoEntry[] = [];
  const appliedTargets: Array<{ pageId: string; bubbleId: string }> = [];

  const nextPages = codedPages.map((page) => {
    const pageUpdates = updatesByPage.get(page.id);
    if (!pageUpdates || pageUpdates.size === 0) return page;

    let touched = false;
    const nextBalloons = page.balloons.map((bubble) => {
      const row = pageUpdates.get(bubble.id);
      if (!row) return bubble;
      touched = true;
      undoEntries.push({
        pageId: page.id,
        bubbleId: bubble.id,
        previousTranslatedText: bubble.translatedText || '',
        appliedTranslatedText: row.newTranslatedText,
      });
      appliedTargets.push({ pageId: page.id, bubbleId: bubble.id });
      return {
        ...bubble,
        translatedText: row.newTranslatedText,
      };
    });

    return touched ? ({ ...page, balloons: nextBalloons } as TPage) : page;
  });

  return {
    pages: nextPages,
    appliedCount: undoEntries.length,
    skippedLockedCount: analysis.skippedLockedCount,
    skippedExistingCount: analysis.skippedExistingCount,
    appliedTargets,
    undoRecord: {
      createdAt: new Date().toISOString(),
      entries: undoEntries,
    },
  };
}

/**
 * Reverts an AI import cleanly WITHOUT overwriting any bubble the user manually edited afterwards.
 */
export function undoAiTranslationImport<TPage extends AiExportPageInput>(
  pages: TPage[],
  undoRecord: AiImportUndoRecord,
): AiImportUndoResult<TPage> {
  const byPage = new Map<string, Map<string, AiImportUndoEntry>>();
  for (const entry of undoRecord.entries) {
    let map = byPage.get(entry.pageId);
    if (!map) {
      map = new Map();
      byPage.set(entry.pageId, map);
    }
    map.set(entry.bubbleId, entry);
  }

  let revertedCount = 0;
  let preservedEditedCount = 0;

  const nextPages = pages.map((page) => {
    const pageMap = byPage.get(page.id);
    if (!pageMap || pageMap.size === 0) return page;

    let touched = false;
    const nextBalloons = page.balloons.map((bubble) => {
      const entry = pageMap.get(bubble.id);
      if (!entry) return bubble;

      // Condition 5: if user edited this bubble after importing, NEVER overwrite their manual edit!
      if ((bubble.translatedText || '') !== entry.appliedTranslatedText) {
        preservedEditedCount += 1;
        return bubble;
      }

      touched = true;
      revertedCount += 1;
      return {
        ...bubble,
        translatedText: entry.previousTranslatedText,
      };
    });

    return touched ? ({ ...page, balloons: nextBalloons } as TPage) : page;
  });

  return {
    pages: nextPages,
    revertedCount,
    preservedEditedCount,
  };
}
