import type {
  FontSourcePreference,
  ProjectProfile,
  TextRole,
} from '../core/types/project-profile';
import { TEXT_ROLES } from '../core/types/project-profile';

export interface LocalFontData {
  family: string;
  fullName: string;
  postscriptName: string;
  style: string;
  blob?: () => Promise<Blob>;
}

declare global {
  interface Window {
    queryLocalFonts?: (options?: { postscriptNames?: string[] }) => Promise<LocalFontData[]>;
  }
}

export type FontResolutionSource = 'uploaded' | 'local-api' | 'system' | 'cdn' | 'fallback';

export interface ResolvedFontInfo {
  requestedFamily: string;
  resolvedFamily: string;
  source: FontResolutionSource;
  matchedPostScriptName?: string;
  loaded: boolean;
  detail: string;
}

export interface LocalFontScanResult {
  supported: boolean;
  granted: boolean;
  count: number;
  families: string[];
  error?: string;
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase().replace(/["']/g, '');
}

/**
 * Hybrid Font Resolver:
 * 0. Uploaded custom local fonts (.ttf / .otf / .woff2) persisted in IndexedDB
 * 1. Local Font Access API (Chrome/Edge desktop, matches PostScript or family name)
 * 2. Browser FontFaceSet / already-loaded fonts
 * 3. Google Fonts / direct CDN stylesheet fallback
 * 4. Ordered system/generic fallback stack
 */
export class HybridFontResolver {
  private uploadedFonts = new Map<string, string>(); // normalized -> display family
  private localFontsByFamily = new Map<string, LocalFontData>();
  private localFontsByPostScript = new Map<string, LocalFontData>();
  private loadedStylesheets = new Set<string>();
  private resolvedCache = new Map<string, ResolvedFontInfo>();
  private localAccessGranted = false;

  isLocalFontAccessSupported(): boolean {
    return typeof window !== 'undefined' && typeof window.queryLocalFonts === 'function';
  }

  hasLocalFontAccess(): boolean {
    return this.localAccessGranted;
  }

  getLocalFontCount(): number {
    return this.localFontsByFamily.size;
  }

  getUploadedFontFamilies(): string[] {
    return Array.from(this.uploadedFonts.values()).sort((a, b) => a.localeCompare(b));
  }

  /**
   * Registers a user-uploaded .ttf / .otf / .woff2 font into `document.fonts` via FontFace API.
   */
  async registerCustomFontDataUrl(familyName: string, dataUrl: string): Promise<string> {
    const cleanFamily = familyName.trim();
    if (!cleanFamily) {
      throw new Error('Nombre de familia tipográfica inválido.');
    }

    if (typeof document !== 'undefined' && typeof FontFace !== 'undefined') {
      const face = new FontFace(cleanFamily, `url(${dataUrl})`);
      const loadedFace = await face.load();
      document.fonts.add(loadedFace);
    }

    this.uploadedFonts.set(normalizeName(cleanFamily), cleanFamily);
    this.resolvedCache.clear();
    return cleanFamily;
  }

  async scanLocalFonts(): Promise<LocalFontScanResult> {
    if (!this.isLocalFontAccessSupported()) {
      return {
        supported: false,
        granted: false,
        count: 0,
        families: [],
        error: 'Este navegador no soporta Local Font Access API (usa Chrome/Edge en escritorio).',
      };
    }

    try {
      const fonts = await window.queryLocalFonts!();
      this.localFontsByFamily.clear();
      this.localFontsByPostScript.clear();

      for (const font of fonts) {
        const famKey = normalizeName(font.family);
        if (!this.localFontsByFamily.has(famKey)) {
          this.localFontsByFamily.set(famKey, font);
        }
        if (font.postscriptName) {
          this.localFontsByPostScript.set(normalizeName(font.postscriptName), font);
        }
      }

      this.localAccessGranted = true;
      this.resolvedCache.clear();

      const uniqueFamilies = Array.from(new Set(fonts.map((f) => f.family))).sort((a, b) =>
        a.localeCompare(b),
      );

      return {
        supported: true,
        granted: true,
        count: uniqueFamilies.length,
        families: uniqueFamilies,
      };
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Permiso denegado para consultar fuentes locales.';
      return {
        supported: true,
        granted: false,
        count: 0,
        families: [],
        error: message,
      };
    }
  }

  private findInLocalCatalog(pref: FontSourcePreference): LocalFontData | null {
    if (!this.localAccessGranted) return null;

    if (pref.postScriptName) {
      const byPs = this.localFontsByPostScript.get(normalizeName(pref.postScriptName));
      if (byPs) return byPs;
    }

    const byPrimary = this.localFontsByFamily.get(normalizeName(pref.primaryFamily));
    if (byPrimary) return byPrimary;

    for (const fallback of pref.fallbacks) {
      const byFallback = this.localFontsByFamily.get(normalizeName(fallback));
      if (byFallback) return byFallback;
    }

    return null;
  }

  private async ensureStylesheet(url: string): Promise<boolean> {
    if (typeof document === 'undefined') return false;
    if (this.loadedStylesheets.has(url)) return true;

    return new Promise<boolean>((resolve) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = url;
      link.onload = () => {
        this.loadedStylesheets.add(url);
        resolve(true);
      };
      link.onerror = () => resolve(false);
      document.head.appendChild(link);
    });
  }

  private extractGoogleFamilyName(googleFontSpec: string): string {
    return googleFontSpec.split(':')[0].replace(/\+/g, ' ').trim();
  }

  async resolveFont(pref: FontSourcePreference): Promise<ResolvedFontInfo> {
    const cacheKey = `${pref.primaryFamily}|${pref.postScriptName ?? ''}|${pref.googleFontName ?? ''}|${pref.cdnUrl ?? ''}`;
    const cached = this.resolvedCache.get(cacheKey);
    if (cached) return cached;

    // 0. Uploaded custom local font (.ttf/.otf/.woff2)
    const uploadedMatch = this.uploadedFonts.get(normalizeName(pref.primaryFamily));
    if (uploadedMatch) {
      const info: ResolvedFontInfo = {
        requestedFamily: pref.primaryFamily,
        resolvedFamily: uploadedMatch,
        source: 'uploaded',
        loaded: true,
        detail: `Fuente local cargada (${uploadedMatch})`,
      };
      this.resolvedCache.set(cacheKey, info);
      return info;
    }

    // 1. Local Font Access API
    const localMatch = this.findInLocalCatalog(pref);
    if (localMatch) {
      const info: ResolvedFontInfo = {
        requestedFamily: pref.primaryFamily,
        resolvedFamily: localMatch.family,
        source: 'local-api',
        matchedPostScriptName: localMatch.postscriptName,
        loaded: true,
        detail: `Resuelta localmente (${localMatch.postscriptName || localMatch.family})`,
      };
      this.resolvedCache.set(cacheKey, info);
      return info;
    }

    // 2. Check if already available in document.fonts
    if (typeof document !== 'undefined' && 'fonts' in document) {
      const weight = pref.weight ?? 400;
      const style = pref.style ?? 'normal';
      const fontDesc = `${style} ${weight} 16px "${pref.primaryFamily}"`;
      if (document.fonts.check(fontDesc)) {
        const info: ResolvedFontInfo = {
          requestedFamily: pref.primaryFamily,
          resolvedFamily: pref.primaryFamily,
          source: 'system',
          loaded: true,
          detail: 'Disponible en fuentes del navegador/sistema',
        };
        this.resolvedCache.set(cacheKey, info);
        return info;
      }
    }

    // 3. Fallback CDN / Google Fonts
    const stylesheetUrl =
      pref.cdnUrl ??
      (pref.googleFontName
        ? `https://fonts.googleapis.com/css2?family=${encodeURIComponent(pref.googleFontName).replace(/%3A/g, ':').replace(/%3B/g, ';').replace(/%2C/g, ',').replace(/%40/g, '@')}&display=swap`
        : null);

    if (stylesheetUrl && typeof document !== 'undefined') {
      const linked = await this.ensureStylesheet(stylesheetUrl);
      if (linked) {
        const cdnFamily = pref.googleFontName
          ? this.extractGoogleFamilyName(pref.googleFontName)
          : pref.primaryFamily;
        const weight = pref.weight ?? 400;
        const style = pref.style ?? 'normal';

        try {
          if ('fonts' in document) {
            await Promise.race([
              document.fonts.load(`${style} ${weight} 16px "${cdnFamily}"`),
              new Promise((r) => setTimeout(r, 2500)),
            ]);
          }
          const info: ResolvedFontInfo = {
            requestedFamily: pref.primaryFamily,
            resolvedFamily: cdnFamily,
            source: 'cdn',
            loaded: true,
            detail: `Fallback web cargado (${cdnFamily})`,
          };
          this.resolvedCache.set(cacheKey, info);
          return info;
        } catch {
          // Continue to local fallback stack
        }
      }
    }

    // 4. Final fallback stack
    const fallbackFamily = pref.fallbacks[0] ?? 'sans-serif';
    const info: ResolvedFontInfo = {
      requestedFamily: pref.primaryFamily,
      resolvedFamily: fallbackFamily,
      source: 'fallback',
      loaded: true,
      detail: `Usando fallback seguro (${fallbackFamily})`,
    };
    this.resolvedCache.set(cacheKey, info);
    return info;
  }

  async resolveProfileFonts(
    profile: ProjectProfile,
  ): Promise<Record<TextRole, ResolvedFontInfo>> {
    const entries = await Promise.all(
      TEXT_ROLES.map(async (role) => {
        const resolved = await this.resolveFont(profile.styles[role].font);
        return [role, resolved] as const;
      }),
    );

    return Object.fromEntries(entries) as Record<TextRole, ResolvedFontInfo>;
  }
}

export const fontResolver = new HybridFontResolver();
