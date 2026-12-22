import type { MangaBubble, TextRole } from '../core/types/project-profile';
import type { SourceLanguageOption } from './gemini-text-translator';

export interface OcrQualityAssessment {
  status: 'ok' | 'uncertain';
  reason?: string;
}

/**
 * Pure heuristic + calibrated-confidence evaluator for local OCR readings.
 *
 * Calibrated against real English RapidOCR (`cropPad=8, linePad 0.60/0.45`) measurements:
 *  - Clean English dialogue reads score ~0.90–0.99.
 *  - Garbled reads (e.g. "..." -> "8") drop to ~0.20–0.65.
 *  - Short 1–2 char SFX with low confidence (< 0.88) are flagged `uncertain` and skipped
 *    from page cleaning until explicitly approved by the user.
 */
export function assessOcrReadingQuality(input: {
  text: string;
  ocrConfidence: number;
  role: TextRole;
  sourceLang?: SourceLanguageOption;
}): OcrQualityAssessment {
  const clean = (input.text || '').trim();
  const conf = Number.isFinite(input.ocrConfidence) ? input.ocrConfidence : 0;

  if (clean.length === 0) {
    return { status: 'uncertain', reason: 'Sin texto leído por OCR local' };
  }

  const alnumOnly = clean.replace(/[^A-Za-z0-9\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g, '');

  // Short 1-2 character SFX with low confidence are frequently background art noise
  if (input.role === 'sfx' && alnumOnly.length <= 2 && conf < 0.88) {
    return {
      status: 'uncertain',
      reason: `SFX corto (${alnumOnly.length} car.) con confianza baja (${Math.round(conf * 100)}%) — omitido de limpieza hasta aprobar`,
    };
  }

  if (conf < 0.78) {
    return {
      status: 'uncertain',
      reason: `Confianza OCR local baja (${Math.round(conf * 100)}%)`,
    };
  }

  const lang = input.sourceLang ?? 'auto';
  if (lang === 'en' || lang === 'auto') {
    const tokens = clean.split(/\s+/).filter(Boolean);

    // Glued long token with no spaces (e.g. HOWVOURRELAIIONSHIFWOULDAveBeeN)
    if (tokens.some((tok) => tok.length >= 18 && /^[A-Za-z0-9]+$/.test(tok))) {
      return {
        status: 'uncertain',
        reason: 'Posibles palabras pegadas sin espacios en OCR local',
      };
    }

    // Digit glued inside alphabetic word (e.g. 1O, 1HE, 1hE, 1VE, 2em30) excluding ordinals like 1st/2nd/3rd/4th
    const hasDigitWordGlitch = tokens.some((rawTok) => {
      const tok = rawTok.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
      if (!tok || /^\d+(?:st|nd|rd|th)$/i.test(tok) || /^\d+$/.test(tok)) return false;
      return /[A-Za-z]\d+[A-Za-z]|\b1[A-Za-z]{1,3}\b|\d+[A-Za-z]{2,}/.test(tok);
    });
    if (hasDigitWordGlitch) {
      return {
        status: 'uncertain',
        reason: 'Dígitos mezclados con letras en OCR local (ej. 1O/1HE)',
      };
    }

    // Anomalous mixed-case burst inside a single word (e.g. SiiLL, HavE, STkENGTH)
    if (/[a-z][A-Z][a-z]|[A-Z]{2,}[a-z]+[A-Z]/.test(clean)) {
      return {
        status: 'uncertain',
        reason: 'Mezcla anómala de mayúsculas/minúsculas en OCR local',
      };
    }
  }

  return { status: 'ok' };
}

/**
 * Returns true if a bubble should be excluded from automatic page cleaning until the user
 * explicitly approves it (protects artwork from unapproved 1–2 char low-confidence SFX noise).
 */
export function shouldSkipBubbleInPageInpaint(bubble: MangaBubble): boolean {
  return bubble.role === 'sfx' && bubble.ocrStatus === 'uncertain';
}
