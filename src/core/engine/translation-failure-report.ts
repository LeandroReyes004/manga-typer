import type { MangaBubble } from '../types/project-profile';

export type ApiErrorCategory =
  | 'missing_key'
  | 'invalid_key'
  | 'quota_exceeded'
  | 'timeout_or_network'
  | 'partial_response'
  | 'unknown';

export interface TranslationFailurePageInput {
  id: string;
  fileName: string;
  balloons: MangaBubble[];
}

export interface TranslationFailureReport {
  category: ApiErrorCategory;
  title: string;
  detail: string;
  hint: string;
  operationLabel: string;
  preservedLocalWork: boolean;
  /** Bubbles with source text that still have empty translatedText on the active page */
  pageUntranslatedCount: number;
  /** Total bubbles with non-empty source text on the active page */
  pageTotalWithTextCount: number;
  /** Bubbles with source text that still have empty translatedText across ALL pages of the chapter */
  chapterUntranslatedCount: number;
  /** Number of pages in the chapter that have at least one pending untranslated bubble */
  chapterPagesWithPendingCount: number;
  /** Total pages in the open chapter */
  totalPages: number;
  /** Optional count of specific targeted bubbles (e.g. single-bubble reread) that remained untranslated */
  targetedUntranslatedCount?: number;
}

const SECRET_PATTERNS: Array<{ pattern: RegExp; replacement: string }> = [
  { pattern: /AIza[0-9A-Za-z_-]{15,}/g, replacement: '[CLAVE-OCULTA]' },
  { pattern: /nvapi-[0-9A-Za-z_-]{15,}/g, replacement: '[CLAVE-OCULTA]' },
  { pattern: /AQ\.[0-9A-Za-z._-]{15,}/g, replacement: '[CLAVE-OCULTA]' },
  { pattern: /sk-[0-9A-Za-z_-]{15,}/g, replacement: '[CLAVE-OCULTA]' },
  { pattern: /(Bearer\s+)[0-9A-Za-z._-]{12,}/gi, replacement: '$1[CLAVE-OCULTA]' },
  { pattern: /([?&](?:api_?key|key)=)[^&\s]+/gi, replacement: '$1[CLAVE-OCULTA]' },
];

/**
 * Strips any potential API key or bearer token from an error string before showing it in the UI.
 */
export function sanitizeApiErrorMessage(raw: string): string {
  let out = raw.trim();
  for (const { pattern, replacement } of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function extractRawErrorMessage(rawError: unknown): string {
  if (rawError instanceof Error) return rawError.message;
  if (typeof rawError === 'string') return rawError;
  if (rawError && typeof rawError === 'object' && 'message' in rawError) {
    const msg = (rawError as { message?: unknown }).message;
    if (typeof msg === 'string') return msg;
  }
  return '';
}

export function classifyTranslationApiError(rawError: unknown): {
  category: ApiErrorCategory;
  title: string;
  detail: string;
  hint: string;
} {
  const sanitized = sanitizeApiErrorMessage(extractRawErrorMessage(rawError));
  const lower = sanitized.toLowerCase();

  if (
    !sanitized ||
    lower.includes('falta api key') ||
    lower.includes('configura tu api key') ||
    lower.includes('falta la api key') ||
    lower.includes('no hay api key') ||
    lower.includes('missing api key')
  ) {
    return {
      category: 'missing_key',
      title: 'Falta la API Key para traducir',
      detail: sanitized || 'No hay una API Key configurada para el proveedor activo.',
      hint: 'Puedes añadir tu clave en Ajustes IA o exportar los globos pendientes para traducirlos fuera sin API Key.',
    };
  }

  if (
    /\b401\b/.test(sanitized) ||
    /\b403\b/.test(sanitized) ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    lower.includes('clave inválida') ||
    lower.includes('unauthorized') ||
    lower.includes('permission_denied') ||
    lower.includes('forbidden')
  ) {
    return {
      category: 'invalid_key',
      title: 'La API Key falló o no tiene permisos',
      detail: sanitized,
      hint: 'Revisa que la clave sea correcta y esté activa, o usa "Exportar para IA (solo pendientes)" para continuar sin API Key.',
    };
  }

  if (
    /\b429\b/.test(sanitized) ||
    lower.includes('quota') ||
    lower.includes('cuota') ||
    lower.includes('rate limit') ||
    lower.includes('resource_exhausted') ||
    lower.includes('too many requests')
  ) {
    return {
      category: 'quota_exceeded',
      title: 'Cuota de la API agotada (429)',
      detail: sanitized,
      hint: 'El proveedor alcanzó su límite temporal o diario. Puedes exportar solo los globos pendientes y traducirlos fuera sin esperar.',
    };
  }

  if (
    /\b502\b|\b503\b|\b504\b/.test(sanitized) ||
    lower.includes('timeout') ||
    lower.includes('tiempo de espera') ||
    lower.includes('abort') ||
    lower.includes('failed to fetch') ||
    lower.includes('network') ||
    lower.includes('conexión') ||
    lower.includes('econnrefused')
  ) {
    return {
      category: 'timeout_or_network',
      title: 'Error de conexión o tiempo de espera de la API',
      detail: sanitized,
      hint: 'No se pudo completar la llamada al servidor de IA. Puedes reintentar o exportar los globos pendientes sin API Key.',
    };
  }

  return {
    category: 'unknown',
    title: 'Error al traducir con la API',
    detail: sanitized,
    hint: 'Puedes revisar la configuración en Ajustes IA o exportar los globos pendientes para traducirlos fuera.',
  };
}

export function isBubblePendingTranslation(bubble: MangaBubble): boolean {
  return bubble.sourceText.trim().length > 0 && bubble.translatedText.trim().length === 0;
}

export function countUntranslatedBubblesInChapter<TPage extends TranslationFailurePageInput>(
  pages: TPage[],
  activePageId: string,
): {
  pageUntranslatedCount: number;
  pageTotalWithTextCount: number;
  chapterUntranslatedCount: number;
  chapterPagesWithPendingCount: number;
  totalPages: number;
} {
  let pageUntranslatedCount = 0;
  let pageTotalWithTextCount = 0;
  let chapterUntranslatedCount = 0;
  let chapterPagesWithPendingCount = 0;

  for (const page of pages) {
    let pagePending = 0;
    let pageWithText = 0;
    for (const bubble of page.balloons) {
      if (bubble.sourceText.trim().length > 0) {
        pageWithText += 1;
        if (bubble.translatedText.trim().length === 0) {
          pagePending += 1;
        }
      }
    }
    if (pagePending > 0) {
      chapterUntranslatedCount += pagePending;
      chapterPagesWithPendingCount += 1;
    }
    if (page.id === activePageId) {
      pageUntranslatedCount = pagePending;
      pageTotalWithTextCount = pageWithText;
    }
  }

  return {
    pageUntranslatedCount,
    pageTotalWithTextCount,
    chapterUntranslatedCount,
    chapterPagesWithPendingCount,
    totalPages: pages.length,
  };
}

export interface BuildTranslationFailureReportParams<TPage extends TranslationFailurePageInput> {
  pages: TPage[];
  activePageId: string;
  operationLabel: string;
  /** When omitted, checks if any bubbles remained untranslated (partial response). Returns null if all got translated. */
  rawError?: unknown;
  preservedLocalWork?: boolean;
  targetBubbleIds?: string[];
}

export function buildTranslationFailureReport<TPage extends TranslationFailurePageInput>(
  params: BuildTranslationFailureReportParams<TPage>,
): TranslationFailureReport | null {
  const counts = countUntranslatedBubblesInChapter(params.pages, params.activePageId);

  let targetedUntranslatedCount: number | undefined;
  if (params.targetBubbleIds && params.targetBubbleIds.length > 0) {
    const targetSet = new Set(params.targetBubbleIds);
    const activePage = params.pages.find((p) => p.id === params.activePageId);
    if (activePage) {
      targetedUntranslatedCount = activePage.balloons.filter(
        (b) => targetSet.has(b.id) && isBubblePendingTranslation(b),
      ).length;
    }
  }

  // Partial-response check (no thrown exception)
  if (params.rawError === undefined) {
    const remaining = targetedUntranslatedCount ?? counts.pageUntranslatedCount;
    if (remaining === 0) return null;
    return {
      category: 'partial_response',
      title: 'La IA dejó globos sin traducir',
      detail: `La respuesta de la API terminó de forma incompleta y quedaron ${remaining} globo(s) sin traducción en esta página.`,
      hint: 'Puedes exportar solo los globos pendientes para completarlos fuera sin repetir lo ya traducido.',
      operationLabel: params.operationLabel,
      preservedLocalWork: Boolean(params.preservedLocalWork),
      ...counts,
      ...(targetedUntranslatedCount !== undefined ? { targetedUntranslatedCount } : {}),
    };
  }

  const classified = classifyTranslationApiError(params.rawError);
  return {
    ...classified,
    operationLabel: params.operationLabel,
    preservedLocalWork: Boolean(params.preservedLocalWork),
    ...counts,
    ...(targetedUntranslatedCount !== undefined ? { targetedUntranslatedCount } : {}),
  };
}
