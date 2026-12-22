import {
  validateProjectProfile,
  type ProjectProfile,
} from '../core/types/project-profile';
import type {
  AIPipelineConfig,
  CloudApiProvider,
  HybridOcrEngine,
  NvidiaModelId,
  SourceLanguageOption,
  TargetLanguageOption,
} from './ai-pipeline';

export interface TesterSharePayload {
  version: 1;
  createdAt: string;
  mode: 'browser-hybrid';
  cloudProvider: CloudApiProvider;
  hybridOcrEngine: HybridOcrEngine;
  nvidiaModel: NvidiaModelId;
  nvidiaCustomModel?: string;
  nvidiaProxyUrl?: string;
  sourceLang: SourceLanguageOption;
  targetLang: TargetLanguageOption;
  profile?: ProjectProfile;
  /** True only when importing a legacy `.mtyper-key.json` / `#tester` that contained API keys (which are ignored). */
  ignoredLegacyKeys?: boolean;
}

export type TesterParseResult =
  | { ok: true; payload: TesterSharePayload }
  | { ok: false; error: string };

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(token: string): Uint8Array {
  const padded = token
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(token.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function buildTesterSharePayload(
  config: AIPipelineConfig,
  options: {
    includeProfile: boolean;
    activeProfile?: ProjectProfile;
  },
): TesterSharePayload {
  // Security invariant: never export API keys in `#tester=...` URLs or `.mtyper-key.json` files.
  return {
    version: 1,
    createdAt: new Date().toISOString(),
    mode: 'browser-hybrid',
    cloudProvider: config.cloudProvider,
    hybridOcrEngine: config.hybridOcrEngine,
    nvidiaModel: config.nvidiaModel,
    nvidiaCustomModel: config.nvidiaCustomModel.trim() || undefined,
    nvidiaProxyUrl: config.nvidiaProxyUrl?.trim() || undefined,
    sourceLang: config.sourceLang,
    targetLang: config.targetLang,
    profile: options.includeProfile ? options.activeProfile : undefined,
  };
}

export function encodeTesterShareUrl(payload: TesterSharePayload): string {
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  const token = bytesToBase64Url(bytes);
  const base =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'http://localhost:5186/';
  return `${base}#tester=${token}`;
}

export function validateTesterPayload(raw: unknown): TesterParseResult {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, error: 'El paquete Tester no tiene un formato JSON válido.' };
  }

  const rec = raw as Record<string, unknown>;
  const cloudProvider: CloudApiProvider =
    rec.cloudProvider === 'gemini' ||
    rec.cloudProvider === 'nvidia' ||
    rec.cloudProvider === 'auto-fallback'
      ? rec.cloudProvider
      : 'gemini';

  const hybridOcrEngine: HybridOcrEngine =
    rec.hybridOcrEngine === 'gemini-vision-crops' ||
    rec.hybridOcrEngine === 'rapidocr-native' ||
    rec.hybridOcrEngine === 'tesseract-local'
      ? rec.hybridOcrEngine
      : 'tesseract-local';

  const sourceLang: SourceLanguageOption =
    rec.sourceLang === 'auto' ||
    rec.sourceLang === 'ja' ||
    rec.sourceLang === 'ko' ||
    rec.sourceLang === 'en'
      ? rec.sourceLang
      : 'ja';

  const targetLang: TargetLanguageOption =
    rec.targetLang === 'es-es' || rec.targetLang === 'en' ? rec.targetLang : 'es-neutral';

  const nvidiaModel: NvidiaModelId =
    rec.nvidiaModel === 'nvidia/riva-translate-4b-instruct-v2'
      ? 'nvidia/riva-translate-4b-instruct-v2'
      : 'nvidia/nemotron-3.5-super-vl-120b-a12b';

  let profile: ProjectProfile | undefined;
  if (rec.profile !== undefined) {
    const validated = validateProjectProfile(rec.profile);
    if (validated.ok) profile = validated.profile;
  }

  // Legacy `.mtyper-key.json` files may include API keys: accept the file cleanly but ignore any keys.
  const hadLegacyKeys =
    (typeof rec.geminiApiKey === 'string' && rec.geminiApiKey.trim().length > 0) ||
    (typeof rec.nvidiaApiKey === 'string' && rec.nvidiaApiKey.trim().length > 0);

  return {
    ok: true,
    payload: {
      version: 1,
      createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : new Date().toISOString(),
      mode: 'browser-hybrid',
      cloudProvider,
      hybridOcrEngine,
      nvidiaModel,
      nvidiaCustomModel:
        typeof rec.nvidiaCustomModel === 'string' ? rec.nvidiaCustomModel : undefined,
      nvidiaProxyUrl: typeof rec.nvidiaProxyUrl === 'string' ? rec.nvidiaProxyUrl : undefined,
      sourceLang,
      targetLang,
      profile,
      ...(hadLegacyKeys ? { ignoredLegacyKeys: true } : {}),
    },
  };
}

export function decodeTesterHashFromUrl(hash: string): TesterParseResult | null {
  const match = hash.match(/#?tester=([A-Za-z0-9_-]+)/);
  if (!match) return null;

  try {
    const bytes = base64UrlToBytes(match[1]);
    const json = new TextDecoder().decode(bytes);
    const parsed: unknown = JSON.parse(json);
    return validateTesterPayload(parsed);
  } catch {
    return { ok: false, error: 'El enlace #tester=... está dañado o incompleto.' };
  }
}

export function downloadTesterKeyFile(payload: TesterSharePayload): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = 'tester-config.mtyper-key.json';
  link.href = url;
  link.click();
  URL.revokeObjectURL(url);
}

export async function parseTesterKeyFile(file: File): Promise<TesterParseResult> {
  try {
    const text = await file.text();
    const parsed: unknown = JSON.parse(text);
    return validateTesterPayload(parsed);
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Archivo .mtyper-key.json inválido: ${err.message}`
          : 'No se pudo leer el archivo de acceso Tester.',
    };
  }
}
