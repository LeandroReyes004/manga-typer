import {
  validateProjectProfile,
  type ProfileValidationResult,
  type ProjectProfile,
} from '../core/types/project-profile';
import { PROJECT_PRESETS } from '../data/presets';
import { fontResolver } from './font-resolver';

const PROFILES_STORAGE_KEY = 'manga-typer.profiles.v1';
const ACTIVE_PROFILE_STORAGE_KEY = 'manga-typer.active-profile-id.v1';

const IDB_NAME = 'manga-typer-studio-db';
const IDB_VERSION = 2;
const PROFILES_STORE = 'profiles';
const CUSTOM_FONTS_STORE = 'custom-fonts';

export interface StoredCustomFont {
  id: string;
  familyName: string;
  fileName: string;
  dataUrl: string;
  addedAt: string;
}

function openStudioDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB no disponible'));
      return;
    }
    const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions');
      if (!db.objectStoreNames.contains(PROFILES_STORE)) db.createObjectStore(PROFILES_STORE);
      if (!db.objectStoreNames.contains(CUSTOM_FONTS_STORE)) {
        db.createObjectStore(CUSTOM_FONTS_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function loadPersistedProfiles(): ProjectProfile[] {
  if (typeof window === 'undefined' || !window.localStorage) {
    return structuredClone(PROJECT_PRESETS);
  }

  try {
    const raw = window.localStorage.getItem(PROFILES_STORAGE_KEY);
    if (!raw) return structuredClone(PROJECT_PRESETS);

    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return structuredClone(PROJECT_PRESETS);
    }

    const validProfiles: ProjectProfile[] = [];
    for (const entry of parsed) {
      const result = validateProjectProfile(entry);
      if (result.ok) {
        validProfiles.push(result.profile);
      }
    }

    return validProfiles.length > 0 ? validProfiles : structuredClone(PROJECT_PRESETS);
  } catch {
    return structuredClone(PROJECT_PRESETS);
  }
}

export function savePersistedProfiles(profiles: ProjectProfile[]): void {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(profiles));
    } catch {
      // Ignore storage quota errors
    }
  }

  // Mirror profiles cleanly into IndexedDB as well
  void openStudioDb()
    .then((db) => {
      const tx = db.transaction(PROFILES_STORE, 'readwrite');
      tx.objectStore(PROFILES_STORE).put(profiles, 'all-profiles');
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
    })
    .catch(() => {
      // Non-fatal
    });
}

export function loadPersistedActiveProfileId(profiles: ProjectProfile[]): string {
  const fallback = profiles[0]?.id ?? PROJECT_PRESETS[0].id;
  if (typeof window === 'undefined' || !window.localStorage) return fallback;
  try {
    const saved = window.localStorage.getItem(ACTIVE_PROFILE_STORAGE_KEY);
    if (saved && profiles.some((p) => p.id === saved)) {
      return saved;
    }
  } catch {
    // Ignore
  }
  return fallback;
}

export function savePersistedActiveProfileId(profileId: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(ACTIVE_PROFILE_STORAGE_KEY, profileId);
  } catch {
    // Ignore
  }
}

export function isBuiltInPresetId(profileId: string): boolean {
  return PROJECT_PRESETS.some((p) => p.id === profileId);
}

export function createDuplicatedProfile(
  source: ProjectProfile,
  name: string,
  seriesTitle: string,
): ProjectProfile {
  const slug = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  const cloned = structuredClone(source);
  return {
    ...cloned,
    id: `${slug || 'perfil'}-${Date.now().toString(36)}`,
    name: name.trim(),
    seriesTitle: seriesTitle.trim() || name.trim(),
    updatedAt: new Date().toISOString(),
  };
}

export function downloadProfileAsJson(profile: ProjectProfile): void {
  const blob = new Blob([JSON.stringify(profile, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = `${profile.id}.profile.json`;
  link.href = url;
  link.click();
  URL.revokeObjectURL(url);
}

export async function parseProfileJsonFile(file: File): Promise<ProfileValidationResult> {
  try {
    const text = await file.text();
    const parsed: unknown = JSON.parse(text);
    return validateProjectProfile(parsed);
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `JSON inválido: ${err.message}`
          : 'No se pudo leer el archivo JSON del perfil.',
    };
  }
}

/**
 * Loads a local .ttf / .otf / .woff2 font file, persists it in IndexedDB, and registers it
 * immediately with `HybridFontResolver` so every page and export renders with it.
 */
export async function uploadAndPersistCustomFont(file: File): Promise<StoredCustomFont> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('No se pudo leer el archivo de fuente.'));
    reader.readAsDataURL(file);
  });

  const familyName = file.name
    .replace(/\.(ttf|otf|woff2|woff)$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();

  await fontResolver.registerCustomFontDataUrl(familyName, dataUrl);

  const record: StoredCustomFont = {
    id: `font-${familyName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    familyName,
    fileName: file.name,
    dataUrl,
    addedAt: new Date().toISOString(),
  };

  try {
    const db = await openStudioDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(CUSTOM_FONTS_STORE, 'readwrite');
      tx.objectStore(CUSTOM_FONTS_STORE).put(record, record.id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Non-fatal: font is still loaded for this session
  }

  return record;
}

/**
 * Hydrates all user-uploaded custom fonts from IndexedDB into `document.fonts` at startup.
 */
export async function hydratePersistedCustomFonts(): Promise<StoredCustomFont[]> {
  try {
    const db = await openStudioDb();
    const all = await new Promise<StoredCustomFont[]>((resolve, reject) => {
      const tx = db.transaction(CUSTOM_FONTS_STORE, 'readonly');
      const req = tx.objectStore(CUSTOM_FONTS_STORE).getAll();
      req.onsuccess = () => resolve((req.result as StoredCustomFont[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    db.close();

    for (const item of all) {
      try {
        await fontResolver.registerCustomFontDataUrl(item.familyName, item.dataUrl);
      } catch {
        // Skip corrupted font entries
      }
    }
    return all;
  } catch {
    return [];
  }
}
