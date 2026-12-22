import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUp,
  Check,
  CheckSquare,
  Folder,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Search,
  Square,
  X,
} from 'lucide-react';
import {
  desktopPickedImagesToFiles,
  type DesktopDirListing,
} from '../services/error-monitor';

interface DesktopFilePickerModalProps {
  open: boolean;
  mode: 'replace' | 'append';
  onClose: () => void;
  onSelectFiles: (files: File[]) => void;
}

const LAST_DIR_STORAGE = 'manga-typer.desktop-last-dir.v1';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Ultra-fast Node.js `fs.readdir` file picker for Electron Desktop.
 * Completely bypasses Windows' COM `IFileOpenDialog` (which freezes on "Trabajando en ello..."
 * in OneDrive-synced Downloads folders).
 */
export function DesktopFilePickerModal({
  open,
  mode,
  onClose,
  onSelectFiles,
}: DesktopFilePickerModalProps) {
  const [listing, setListing] = useState<DesktopDirListing | null>(null);
  const [loading, setLoading] = useState(false);
  const [reading, setReading] = useState(false);
  const [pathInput, setPathInput] = useState('');
  const [search, setSearch] = useState('');
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [sortBy, setSortBy] = useState<'name' | 'recent'>('recent');

  const loadDirectory = useCallback(async (dirPath?: string) => {
    const bridge = window.mangaTyperDesktop;
    if (!bridge?.listDir) return;
    setLoading(true);
    try {
      const data = await bridge.listDir(dirPath);
      setListing(data);
      setPathInput(data.currentDir);
      setSelectedPaths(new Set());
      setSearch('');
      try {
        window.localStorage.setItem(LAST_DIR_STORAGE, data.currentDir);
      } catch {
        // Ignore storage errors
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const saved = window.localStorage.getItem(LAST_DIR_STORAGE) || undefined;
    void loadDirectory(saved);
  }, [open, loadDirectory]);

  const filteredFolders = useMemo(() => {
    if (!listing) return [];
    const q = search.trim().toLowerCase();
    if (!q) return listing.folders;
    return listing.folders.filter((f) => f.name.toLowerCase().includes(q));
  }, [listing, search]);

  const filteredImages = useMemo(() => {
    if (!listing) return [];
    const q = search.trim().toLowerCase();
    const list = q
      ? listing.images.filter((f) => f.name.toLowerCase().includes(q))
      : [...listing.images];
    if (sortBy === 'recent') {
      list.sort((a, b) => b.mtimeMs - a.mtimeMs);
    } else {
      list.sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
      );
    }
    return list;
  }, [listing, search, sortBy]);

  if (!open) return null;

  const toggleSelect = (filePath: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(filePath)) next.delete(filePath);
      else next.add(filePath);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (filteredImages.length === 0) return;
    if (selectedPaths.size === filteredImages.length) {
      setSelectedPaths(new Set());
    } else {
      setSelectedPaths(new Set(filteredImages.map((img) => img.path)));
    }
  };

  const confirmSelection = async (pathsToRead?: string[]) => {
    const bridge = window.mangaTyperDesktop;
    if (!bridge?.readFiles) return;
    const targets = pathsToRead ?? Array.from(selectedPaths);
    if (targets.length === 0) return;

    setReading(true);
    try {
      const picked = await bridge.readFiles(targets);
      const files = desktopPickedImagesToFiles(picked);
      if (files.length > 0) {
        onSelectFiles(files);
        onClose();
      }
    } finally {
      setReading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
      <div className="flex h-[78vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <FolderOpen className="h-4 w-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              {mode === 'append'
                ? 'Añadir páginas al capítulo (Selector Rápido)'
                : 'Abrir páginas de manga / webtoon (Selector Rápido)'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Path & Search Bar */}
        <div className="flex flex-wrap items-center gap-2 border-b border-zinc-800 bg-zinc-900/50 px-3 py-2">
          <button
            type="button"
            disabled={!listing?.parentDir || loading}
            onClick={() => listing?.parentDir && void loadDirectory(listing.parentDir)}
            title="Subir una carpeta"
            className="rounded-md border border-zinc-800 bg-zinc-950 p-1.5 text-zinc-300 transition hover:bg-zinc-800 disabled:opacity-40"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>

          <form
            className="flex min-w-[200px] flex-1 items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              void loadDirectory(pathInput.trim());
            }}
          >
            <input
              type="text"
              value={pathInput}
              onChange={(e) => setPathInput(e.target.value)}
              placeholder="Ruta de carpeta (ej. C:\Users\...\Downloads)"
              className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1 font-mono text-xs text-zinc-200 outline-none focus:border-indigo-500"
            />
          </form>

          <div className="relative w-48">
            <Search className="pointer-events-none absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrar nombre..."
              className="w-full rounded-md border border-zinc-800 bg-zinc-950 py-1 pr-2 pl-7 text-xs text-zinc-200 outline-none focus:border-indigo-500"
            />
          </div>

          <button
            type="button"
            onClick={() => setSortBy((s) => (s === 'recent' ? 'name' : 'recent'))}
            className="rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:bg-zinc-800"
          >
            Orden: {sortBy === 'recent' ? 'Más recientes' : 'A-Z'}
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadDirectory(listing?.currentDir)}
            title="Recargar carpeta"
            className="rounded-md border border-zinc-800 bg-zinc-950 p-1.5 text-zinc-300 hover:bg-zinc-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Main Split: Quick Folders Sidebar + Files List */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Quick Folders */}
          <div className="w-40 shrink-0 space-y-1 border-r border-zinc-800 bg-zinc-900/30 p-2">
            <div className="px-2 py-1 text-[10px] font-semibold tracking-wider text-zinc-500 uppercase">
              Accesos rápidos
            </div>
            {(listing?.quickFolders ?? []).map((qf) => {
              const active = listing?.currentDir === qf.path;
              return (
                <button
                  key={qf.path}
                  type="button"
                  onClick={() => void loadDirectory(qf.path)}
                  className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition ${
                    active
                      ? 'bg-indigo-600/25 font-medium text-indigo-200'
                      : 'text-zinc-300 hover:bg-zinc-800/70'
                  }`}
                >
                  <Folder className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span className="truncate">{qf.label}</span>
                </button>
              );
            })}
          </div>

          {/* File & Folder List */}
          <div className="flex-1 overflow-y-auto p-3">
            {loading ? (
              <div className="flex h-full items-center justify-center gap-2 text-xs text-zinc-400">
                <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
                <span>Leyendo carpeta...</span>
              </div>
            ) : listing?.error ? (
              <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-300">
                No se pudo abrir la carpeta: {listing.error}
              </div>
            ) : (
              <div className="space-y-3">
                {/* Subfolders */}
                {filteredFolders.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[10px] font-semibold tracking-wider text-zinc-500 uppercase">
                      Carpetas ({filteredFolders.length})
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                      {filteredFolders.map((folder) => (
                        <button
                          key={folder.path}
                          type="button"
                          onDoubleClick={() => void loadDirectory(folder.path)}
                          onClick={() => void loadDirectory(folder.path)}
                          className="flex items-center gap-2 rounded-md border border-zinc-800/80 bg-zinc-900/50 px-2.5 py-1.5 text-left text-xs text-zinc-200 transition hover:border-indigo-500/50 hover:bg-zinc-800/80"
                        >
                          <Folder className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                          <span className="truncate">{folder.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Images */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-semibold tracking-wider text-zinc-500 uppercase">
                      Imágenes ({filteredImages.length})
                    </span>
                    {filteredImages.length > 0 && (
                      <button
                        type="button"
                        onClick={toggleSelectAll}
                        className="flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-[10px] font-medium text-indigo-300 hover:bg-zinc-800"
                      >
                        {selectedPaths.size === filteredImages.length ? (
                          <CheckSquare className="h-3 w-3" />
                        ) : (
                          <Square className="h-3 w-3" />
                        )}
                        <span>
                          {selectedPaths.size === filteredImages.length
                            ? 'Deseleccionar todas'
                            : 'Seleccionar todas'}
                        </span>
                      </button>
                    )}
                  </div>

                  {filteredImages.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-zinc-800 py-10 text-center text-xs text-zinc-500">
                      No hay imágenes (PNG, JPG, WebP) en esta carpeta.
                    </div>
                  ) : (
                    <div className="space-y-1">
                      {filteredImages.map((img) => {
                        const selected = selectedPaths.has(img.path);
                        return (
                          <button
                            key={img.path}
                            type="button"
                            onClick={() => toggleSelect(img.path)}
                            onDoubleClick={() => void confirmSelection([img.path])}
                            className={`flex w-full items-center justify-between gap-3 rounded-md border px-2.5 py-1.5 text-left text-xs transition ${
                              selected
                                ? 'border-indigo-500 bg-indigo-950/45 text-zinc-100'
                                : 'border-zinc-800/70 bg-zinc-900/40 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-800/60'
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <span
                                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                  selected
                                    ? 'border-indigo-400 bg-indigo-600 text-white'
                                    : 'border-zinc-700 bg-zinc-950'
                                }`}
                              >
                                {selected && <Check className="h-3 w-3" />}
                              </span>
                              <ImageIcon className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                              <span className="truncate font-medium">{img.name}</span>
                            </div>
                            <span className="shrink-0 font-mono text-[10px] text-zinc-500">
                              {formatBytes(img.size)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-zinc-800 bg-zinc-900/50 px-4 py-2.5">
          <span className="text-[11px] text-zinc-400">
            Clic para seleccionar varias páginas · Doble clic para abrir 1 imagen al instante
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={selectedPaths.size === 0 || reading}
              onClick={() => void confirmSelection()}
              className="flex items-center gap-1.5 rounded-md bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-45"
            >
              {reading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>
                {reading
                  ? 'Cargando...'
                  : `Abrir ${selectedPaths.size || ''} ${
                      selectedPaths.size === 1 ? 'página' : 'páginas'
                    }`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
