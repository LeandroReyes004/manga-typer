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

  const seriesNotes = (profile.seriesNotes || '').trim() || (profile.description || '').trim();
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
