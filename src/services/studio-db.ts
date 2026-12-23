export const STUDIO_DB_NAME = 'manga-typer-studio-db';
export const STUDIO_DB_VERSION = 3;

export const STUDIO_STORES = {
  sessions: 'sessions',
  profiles: 'profiles',
  customFonts: 'custom-fonts',
  chapterMeta: 'chapter-meta',
  chapterPages: 'chapter-pages',
  chapterBlobs: 'chapter-blobs',
} as const;

/**
 * Opens the shared Manga Typer IndexedDB database (v3), ensuring all legacy and
 * per-page Blob stores exist without modifying or deleting any existing records.
 */
export function openStudioDb(idbFactory?: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const factory =
      idbFactory ?? (typeof window !== 'undefined' ? window.indexedDB : undefined);
    if (!factory) {
      reject(new Error('IndexedDB no disponible en este entorno.'));
      return;
    }

    const request = factory.open(STUDIO_DB_NAME, STUDIO_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const storeName of Object.values(STUDIO_STORES)) {
        if (!db.objectStoreNames.contains(storeName)) {
          db.createObjectStore(storeName);
        }
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('Error abriendo IndexedDB de Manga Typer.'));
  });
}
