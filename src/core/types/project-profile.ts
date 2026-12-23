export type BubbleShape = 'ellipse' | 'rectangle' | 'spiky' | 'cloud' | 'caption';

export type TextRole =
  | 'dialogue'
  | 'shout'
  | 'whisper'
  | 'thought'
  | 'narration'
  | 'floating'
  | 'sfx'
  | 'sign';

export const TEXT_ROLES: readonly TextRole[] = [
  'dialogue',
  'shout',
  'whisper',
  'thought',
  'narration',
  'floating',
  'sfx',
  'sign',
] as const;

export type GradientFillType = 'linear' | 'radial';

export interface TextGradientStop {
  /** Normalized position from 0 to 1 */
  offset: number;
  /** Hex or CSS color string */
  color: string;
}

export interface TextGradientFill {
  enabled: boolean;
  type: GradientFillType;
  /** Linear gradient angle in degrees (0-360) */
  angle: number;
  /** 2 or 3 color stops */
  stops: TextGradientStop[];
}

export interface FontSourcePreference {
  /** Preferred display family name (e.g. "CC Wild Words", "Anime Ace 2.0 BB") */
  primaryFamily: string;
  /** Exact PostScript name used when matching against Local Font Access API or UXP */
  postScriptName?: string;
  /** Ordered local or generic fallback families */
  fallbacks: string[];
  /** Google Fonts family descriptor (e.g. "Bangers", "Comic Neue:ital,wght@0,400;0,700;1,400") */
  googleFontName?: string;
  /** Optional direct WOFF2/CSS stylesheet URL */
  cdnUrl?: string;
  weight?: number;
  style?: 'normal' | 'italic';
}

export interface RoleStyleRule {
  role: TextRole;
  label: string;
  font: FontSourcePreference;
  minFontSize: number;
  maxFontSize: number;
  /** Line height multiplier (e.g. 1.15) */
  lineHeight: number;
  /** Tracking in pixels */
  letterSpacing: number;
  uppercase: boolean;
  textAlign: 'center' | 'left' | 'right';
  /** Solid fill color (used when fillGradient is omitted or disabled) */
  fill: string;
  /** Optional linear or radial gradient fill for expressive dialogue / SFX */
  fillGradient?: TextGradientFill;
  strokeColor?: string;
  strokeWidth?: number;
  /** Fraction of bounding box reserved as inner margin (0..0.4) */
  paddingRatio: number;
  /** Shapes text into a diamond/oval silhouette for speech bubbles */
  preferDiamondShape?: boolean;
}

/** Backwards-compatible alias for RoleStyleRule */
export type TypographyStyle = RoleStyleRule;

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
}

export type BrushMode = 'white' | 'black' | 'screentone' | 'custom' | 'clone';

export interface BrushConfig {
  mode: BrushMode;
  /** Brush diameter in image pixels (5..80) */
  size: number;
  /** Opacity / hardness factor (0.1..1.0) */
  opacity: number;
  /** Halftone dot spacing for screentone mode (px) */
  screentoneSpacing?: number;
  /** Hex color (#rrggbb) sampled via Eyedropper or chosen for `custom` brush mode */
  customColor?: string;
}

export interface CloneStrokePatch {
  /** Tight patch origin X in base-image pixel space */
  x: number;
  /** Tight patch origin Y in base-image pixel space */
  y: number;
  /** Tight patch width in base-image pixels */
  width: number;
  /** Tight patch height in base-image pixels */
  height: number;
  /** Compact transparent image data URL (WebP with alpha or PNG fallback) of baked cloned pixels */
  dataUrl: string;
}

export interface BrushStroke {
  id: string;
  mode: BrushMode;
  size: number;
  opacity: number;
  /** Flattened [x1, y1, x2, y2, ...] coordinates in base-image pixel space */
  points: number[];
  /** Hex color used when `mode === 'custom'` */
  color?: string;
  /** Source-to-destination offset (sx - dx, sy - dy) used when `mode === 'clone'` */
  cloneOffset?: { x: number; y: number };
  /** Immutable baked pixel patch for `mode === 'clone'` so re-cleaning or hiding layers never alters it */
  clonePatch?: CloneStrokePatch;
}

export interface MangaBubble {
  id: string;
  bbox: BoundingBox;
  shape: BubbleShape;
  role: TextRole;
  sourceText: string;
  /** Original untouched local OCR text preserved when Gemini contextually corrects `sourceText` */
  rawOcrText?: string;
  translatedText: string;
  confidence?: number;
  /** Pure local OCR recognition confidence (0..1), separate from detector box score */
  ocrConfidence?: number;
  /** Review status for local OCR quality; short uncertain SFX are skipped from auto-clean until approved */
  ocrStatus?: 'ok' | 'uncertain' | 'approved';
  /** Short human-readable reason why local OCR flagged this bubble as uncertain */
  ocrUncertainReason?: string;
  /** Tight per-line text bounding boxes (page coordinates) detected by PP-OCR for frame-safe inpainting masks */
  ocrLineBoxes?: BoundingBox[];
  styleOverride?: Partial<Omit<RoleStyleRule, 'role' | 'label' | 'font'>> & {
    font?: Partial<FontSourcePreference>;
  };
  /** Background color used for quick clean-bubble fill when no LaMa patch is present */
  cleanFillColor?: string;
  /** Manual user font scale multiplier (0.5..2.0, default 1.0) applied on top of auto-fit */
  fontScale?: number;
  /** Optional custom text/SFX layer ID this bubble belongs to (defaults to built-in typesetting layer) */
  layerId?: string;
  /** Stable unique code (e.g. `MT-7K4P9Q`) derived from fixed IDs for external AI export/import */
  translationCode?: string;
  /** True when the user created, moved, resized, or edited this bubble manually (protected from batch overwrite) */
  manuallyEdited?: boolean;
  locked?: boolean;
  visible?: boolean;
}

export interface ProjectProfile {
  id: string;
  name: string;
  seriesTitle: string;
  description: string;
  /** Optional translation & tone notes for the series (characters, register, honorifics) exported for AI */
  seriesNotes?: string;
  sourceLang: string;
  targetLang: string;
  readingDirection: 'rtl' | 'ltr';
  defaultRole: TextRole;
  styles: Record<TextRole, RoleStyleRule>;
  /** Consistent terms passed to LLM translation pipeline */
  glossary: Record<string, string>;
  updatedAt: string;
}

export interface TextMetricsSnapshot {
  width: number;
  ascent?: number;
  descent?: number;
}

/**
 * Pure measurement contract injected into the typography engine.
 * Browser builds implement this via OffscreenCanvas/CanvasRenderingContext2D;
 * Photoshop UXP or Node tests provide their own adapter without coupling core to DOM.
 */
export interface ITextMeasurer {
  measureText(
    text: string,
    fontFamily: string,
    fontSize: number,
    fontWeight?: number,
    fontStyle?: 'normal' | 'italic',
    letterSpacing?: number,
  ): TextMetricsSnapshot;
}

/**
 * Deterministic fallback measurer for headless environments, unit tests, and UXP dry-runs.
 */
export class ApproximateTextMeasurer implements ITextMeasurer {
  private readonly avgWidthFactor: number;

  constructor(avgWidthFactor = 0.56) {
    this.avgWidthFactor = avgWidthFactor;
  }

  measureText(
    text: string,
    _fontFamily: string,
    fontSize: number,
    fontWeight = 400,
    _fontStyle: 'normal' | 'italic' = 'normal',
    letterSpacing = 0,
  ): TextMetricsSnapshot {
    if (!text) {
      return { width: 0, ascent: fontSize * 0.8, descent: fontSize * 0.2 };
    }

    const weightBoost = fontWeight >= 700 ? 1.08 : 1.0;
    let units = 0;

    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (ch === ' ') {
        units += 0.34;
      } else if ('ijlI1!|.,:;\'"`'.includes(ch)) {
        units += 0.32;
      } else if ('mwMW@#%'.includes(ch)) {
        units += 0.88;
      } else if (ch >= 'A' && ch <= 'Z') {
        units += 0.68;
      } else if (ch.charCodeAt(0) > 0x2e80) {
        // CJK full-width glyph
        units += 1.0;
      } else {
        units += this.avgWidthFactor;
      }
    }

    const trackingTotal = Math.max(0, text.length - 1) * letterSpacing;
    return {
      width: units * fontSize * weightBoost + trackingTotal,
      ascent: fontSize * 0.8,
      descent: fontSize * 0.2,
    };
  }
}

export function resolveBubbleStyle(
  profile: ProjectProfile,
  bubble: MangaBubble,
): RoleStyleRule {
  const base = profile.styles[bubble.role] ?? profile.styles[profile.defaultRole];
  if (!bubble.styleOverride) {
    return base;
  }

  return {
    ...base,
    ...bubble.styleOverride,
    font: {
      ...base.font,
      ...(bubble.styleOverride.font ?? {}),
    },
    fillGradient:
      bubble.styleOverride.fillGradient !== undefined
        ? bubble.styleOverride.fillGradient
        : base.fillGradient,
  };
}

export interface ProfileValidationSuccess {
  ok: true;
  profile: ProjectProfile;
}

export interface ProfileValidationFailure {
  ok: false;
  error: string;
}

export type ProfileValidationResult = ProfileValidationSuccess | ProfileValidationFailure;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidGradient(value: unknown): value is TextGradientFill {
  if (!isRecord(value)) return false;
  if (typeof value.enabled !== 'boolean') return false;
  if (value.type !== 'linear' && value.type !== 'radial') return false;
  if (typeof value.angle !== 'number' || !Number.isFinite(value.angle)) return false;
  if (!Array.isArray(value.stops) || value.stops.length < 2 || value.stops.length > 3) {
    return false;
  }
  return value.stops.every(
    (s) =>
      isRecord(s) &&
      typeof s.offset === 'number' &&
      s.offset >= 0 &&
      s.offset <= 1 &&
      typeof s.color === 'string' &&
      s.color.trim().length > 0,
  );
}

function validateStyleRule(role: TextRole, raw: unknown): RoleStyleRule | null {
  if (!isRecord(raw)) return null;
  if (!isRecord(raw.font) || typeof raw.font.primaryFamily !== 'string' || !raw.font.primaryFamily.trim()) {
    return null;
  }

  const fallbacks = Array.isArray(raw.font.fallbacks)
    ? raw.font.fallbacks.filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
    : ['sans-serif'];

  const minFontSize = typeof raw.minFontSize === 'number' && raw.minFontSize >= 6 ? raw.minFontSize : 10;
  const maxFontSize =
    typeof raw.maxFontSize === 'number' && raw.maxFontSize >= minFontSize
      ? raw.maxFontSize
      : Math.max(minFontSize + 12, 28);

  const textAlign =
    raw.textAlign === 'left' || raw.textAlign === 'center' || raw.textAlign === 'right'
      ? raw.textAlign
      : 'center';

  const fillGradient =
    raw.fillGradient !== undefined
      ? isValidGradient(raw.fillGradient)
        ? raw.fillGradient
        : undefined
      : undefined;

  return {
    role,
    label: typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : role,
    font: {
      primaryFamily: raw.font.primaryFamily.trim(),
      postScriptName:
        typeof raw.font.postScriptName === 'string' ? raw.font.postScriptName : undefined,
      fallbacks: fallbacks.length > 0 ? fallbacks : ['sans-serif'],
      googleFontName:
        typeof raw.font.googleFontName === 'string' && raw.font.googleFontName.trim()
          ? raw.font.googleFontName.trim()
          : undefined,
      cdnUrl: typeof raw.font.cdnUrl === 'string' ? raw.font.cdnUrl : undefined,
      weight: typeof raw.font.weight === 'number' ? raw.font.weight : 400,
      style: raw.font.style === 'italic' ? 'italic' : 'normal',
    },
    minFontSize,
    maxFontSize,
    lineHeight:
      typeof raw.lineHeight === 'number' && raw.lineHeight >= 0.8 && raw.lineHeight <= 2.5
        ? raw.lineHeight
        : 1.15,
    letterSpacing: typeof raw.letterSpacing === 'number' ? raw.letterSpacing : 0,
    uppercase: Boolean(raw.uppercase),
    textAlign,
    fill: typeof raw.fill === 'string' && raw.fill.trim() ? raw.fill.trim() : '#111111',
    fillGradient,
    strokeColor: typeof raw.strokeColor === 'string' ? raw.strokeColor : undefined,
    strokeWidth: typeof raw.strokeWidth === 'number' ? raw.strokeWidth : undefined,
    paddingRatio:
      typeof raw.paddingRatio === 'number' && raw.paddingRatio >= 0.02 && raw.paddingRatio <= 0.4
        ? raw.paddingRatio
        : 0.12,
    preferDiamondShape:
      typeof raw.preferDiamondShape === 'boolean' ? raw.preferDiamondShape : undefined,
  };
}

/**
 * Pure TypeScript runtime validator for imported/persisted `ProjectProfile` JSON files.
 */
export function validateProjectProfile(input: unknown): ProfileValidationResult {
  if (!isRecord(input)) {
    return { ok: false, error: 'El archivo JSON debe contener un objeto de perfil válido.' };
  }

  if (typeof input.name !== 'string' || !input.name.trim()) {
    return { ok: false, error: 'Falta el campo obligatorio "name" en el perfil.' };
  }

  if (!isRecord(input.styles)) {
    return { ok: false, error: 'Falta el mapa de estilos "styles" por rol tipográfico.' };
  }

  const styles = {} as Record<TextRole, RoleStyleRule>;
  const fallbackRule = validateStyleRule('dialogue', input.styles.dialogue);

  const defaultFloatingRule: RoleStyleRule = {
    role: 'floating',
    label: 'Texto Flotante / Sin Globo',
    font: {
      primaryFamily: fallbackRule?.font.primaryFamily ?? 'Nunito',
      fallbacks: ['Nunito', 'Comic Neue', 'sans-serif'],
      googleFontName: 'Nunito:wght@800',
      weight: 800,
      style: 'normal',
    },
    minFontSize: 18,
    maxFontSize: 52,
    lineHeight: 1.12,
    letterSpacing: 0.3,
    uppercase: false,
    textAlign: 'center',
    fill: '#ffffff',
    strokeColor: '#0f172a',
    strokeWidth: 3.5,
    paddingRatio: 0.05,
    preferDiamondShape: false,
  };

  for (const role of TEXT_ROLES) {
    const validated = validateStyleRule(role, input.styles[role]);
    if (validated) {
      styles[role] = validated;
    } else if (role === 'floating') {
      styles[role] = defaultFloatingRule;
    } else if (fallbackRule) {
      styles[role] = { ...fallbackRule, role, label: role };
    } else {
      return {
        ok: false,
        error: `El rol "${role}" no tiene una definición tipográfica válida (revisa font.primaryFamily).`,
      };
    }
  }

  const glossary: Record<string, string> = {};
  if (isRecord(input.glossary)) {
    for (const [key, val] of Object.entries(input.glossary)) {
      if (key.trim() && typeof val === 'string' && val.trim()) {
        glossary[key.trim()] = val.trim();
      }
    }
  }

  const defaultRole: TextRole =
    typeof input.defaultRole === 'string' &&
    (TEXT_ROLES as readonly string[]).includes(input.defaultRole)
      ? (input.defaultRole as TextRole)
      : 'dialogue';

  const id =
    typeof input.id === 'string' && input.id.trim()
      ? input.id.trim()
      : `profile-${input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

  return {
    ok: true,
    profile: {
      id,
      name: input.name.trim(),
      seriesTitle:
        typeof input.seriesTitle === 'string' && input.seriesTitle.trim()
          ? input.seriesTitle.trim()
          : input.name.trim(),
      description: typeof input.description === 'string' ? input.description : '',
      ...(typeof input.seriesNotes === 'string' && input.seriesNotes.trim()
        ? { seriesNotes: input.seriesNotes }
        : {}),
      sourceLang: typeof input.sourceLang === 'string' && input.sourceLang ? input.sourceLang : 'ja',
      targetLang: typeof input.targetLang === 'string' && input.targetLang ? input.targetLang : 'es',
      readingDirection: input.readingDirection === 'ltr' ? 'ltr' : 'rtl',
      defaultRole,
      styles,
      glossary,
      updatedAt:
        typeof input.updatedAt === 'string' && input.updatedAt
          ? input.updatedAt
          : new Date().toISOString(),
    },
  };
}
