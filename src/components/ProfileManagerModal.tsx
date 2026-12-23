import { useEffect, useState } from 'react';
import {
  BookOpen,
  Download,
  FileUp,
  Plus,
  Save,
  Trash2,
  Type,
  Upload,
  X,
} from 'lucide-react';
import {
  TEXT_ROLES,
  type ProjectProfile,
  type TextRole,
} from '../core/types/project-profile';
import { formatGlossaryToText, parseGlossaryText } from '../services/ai-pipeline';
import {
  createDuplicatedProfile,
  isBuiltInPresetId,
  uploadAndPersistCustomFont,
} from '../services/profile-storage';

interface ProfileManagerModalProps {
  open: boolean;
  initialMode: 'create' | 'edit';
  profiles: ProjectProfile[];
  activeProfile: ProjectProfile;
  onClose: () => void;
  onSaveProfile: (profile: ProjectProfile, isNew: boolean) => void;
  onDeleteProfile: (profileId: string) => void;
  onExportProfile: (profile: ProjectProfile) => void;
  onImportProfile: (file: File) => void;
  onCustomFontLoaded: (familyName: string) => void;
}

export function ProfileManagerModal({
  open,
  initialMode,
  profiles,
  activeProfile,
  onClose,
  onSaveProfile,
  onDeleteProfile,
  onExportProfile,
  onImportProfile,
  onCustomFontLoaded,
}: ProfileManagerModalProps) {
  const [draft, setDraft] = useState<ProjectProfile>(() => structuredClone(activeProfile));
  const [isCreating, setIsCreating] = useState(initialMode === 'create');
  const [selectedRole, setSelectedRole] = useState<TextRole>('dialogue');
  const [glossaryText, setGlossaryText] = useState(() =>
    formatGlossaryToText(activeProfile.glossary),
  );
  const [fontStatus, setFontStatus] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (initialMode === 'create') {
      const fresh = createDuplicatedProfile(
        activeProfile,
        `${activeProfile.name} (Nuevo)`,
        'Nueva Serie',
      );
      setDraft(fresh);
      setGlossaryText(formatGlossaryToText(fresh.glossary));
      setIsCreating(true);
    } else {
      const cloned = structuredClone(activeProfile);
      setDraft(cloned);
      setGlossaryText(formatGlossaryToText(cloned.glossary));
      setIsCreating(false);
    }
    setFontStatus(null);
  }, [open, initialMode, activeProfile]);

  if (!open) return null;

  const roleStyle = draft.styles[selectedRole];
  const canDelete = !isCreating && !isBuiltInPresetId(draft.id) && profiles.length > 1;

  const handleSelectExistingProfile = (id: string) => {
    const found = profiles.find((p) => p.id === id);
    if (!found) return;
    const cloned = structuredClone(found);
    setDraft(cloned);
    setGlossaryText(formatGlossaryToText(cloned.glossary));
    setIsCreating(false);
    setFontStatus(null);
  };

  const handleStartNew = () => {
    const fresh = createDuplicatedProfile(
      draft,
      `Scan - ${draft.seriesTitle || 'Proyecto Nuevo'}`,
      'Nueva Serie',
    );
    setDraft(fresh);
    setGlossaryText('');
    setIsCreating(true);
    setFontStatus(null);
  };

  const handleUploadFontFile = async (file: File) => {
    try {
      const stored = await uploadAndPersistCustomFont(file);
      setDraft((prev) => ({
        ...prev,
        styles: {
          ...prev.styles,
          [selectedRole]: {
            ...prev.styles[selectedRole],
            font: {
              ...prev.styles[selectedRole].font,
              primaryFamily: stored.familyName,
            },
          },
        },
      }));
      onCustomFontLoaded(stored.familyName);
      setFontStatus(`Fuente "${stored.familyName}" (${file.name}) cargada y guardada en IndexedDB.`);
    } catch (err) {
      setFontStatus(err instanceof Error ? err.message : 'Error cargando la fuente.');
    }
  };

  const handleCommit = () => {
    if (!draft.name.trim()) return;
    const trimmedNotes = (draft.seriesNotes ?? '').trim();
    const finalProfile: ProjectProfile = {
      ...draft,
      name: draft.name.trim(),
      seriesTitle: draft.seriesTitle.trim() || draft.name.trim(),
      seriesNotes: trimmedNotes || undefined,
      glossary: parseGlossaryText(glossaryText),
      updatedAt: new Date().toISOString(),
    };
    onSaveProfile(finalProfile, isCreating);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-xl border border-zinc-800 bg-zinc-950 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <Type className="h-4 w-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              {isCreating ? 'Crear Nuevo Perfil de Serie' : `Gestionar Perfil · ${draft.name}`}
            </h2>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleStartNew}
              className="flex items-center gap-1 rounded-md border border-indigo-500/50 bg-indigo-600/20 px-2.5 py-1 text-[11px] font-medium text-indigo-200 hover:bg-indigo-600/30"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Nuevo</span>
            </button>
            <button
              type="button"
              onClick={() =>
                onExportProfile({
                  ...draft,
                  glossary: parseGlossaryText(glossaryText),
                })
              }
              className="flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Exportar .profile.json</span>
            </button>
            <label className="flex cursor-pointer items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800">
              <Upload className="h-3.5 w-3.5" />
              <span>Importar</span>
              <input
                type="file"
                accept=".profile.json,application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    onImportProfile(file);
                    onClose();
                  }
                  e.target.value = '';
                }}
              />
            </label>
            <button
              type="button"
              onClick={onClose}
              className="ml-1 rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left rail: existing profiles */}
          <div className="w-52 shrink-0 overflow-y-auto border-r border-zinc-800 bg-zinc-950/60 p-3">
            <div className="mb-2 text-[10px] font-semibold tracking-wider text-zinc-500 uppercase">
              Perfiles Guardados ({profiles.length})
            </div>
            <div className="space-y-1">
              {profiles.map((p) => {
                const selected = !isCreating && p.id === draft.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleSelectExistingProfile(p.id)}
                    className={`w-full rounded-md border px-2.5 py-2 text-left transition ${
                      selected
                        ? 'border-indigo-500 bg-indigo-950/40 text-zinc-100'
                        : 'border-zinc-800/70 bg-zinc-900/40 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                    }`}
                  >
                    <div className="truncate text-xs font-medium">{p.name}</div>
                    <div className="truncate text-[10px] text-zinc-500">{p.seriesTitle}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right content: metadata, glossary, role fonts */}
          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {/* General Series Info */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-zinc-400">Nombre del Perfil</span>
                <input
                  type="text"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  placeholder="Ej. Crimson Scan - Solo Leveling"
                  className="w-full rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-indigo-500"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-zinc-400">Título de la Serie</span>
                <input
                  type="text"
                  value={draft.seriesTitle}
                  onChange={(e) => setDraft({ ...draft, seriesTitle: e.target.value })}
                  placeholder="Nombre del manga / manhwa"
                  className="w-full rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-indigo-500"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-zinc-400">
                  Idioma Origen por Defecto
                </span>
                <select
                  value={draft.sourceLang}
                  onChange={(e) => setDraft({ ...draft, sourceLang: e.target.value })}
                  className="w-full rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-indigo-500"
                >
                  <option value="ja">Japonés (ja)</option>
                  <option value="ko">Coreano (ko)</option>
                  <option value="en">Inglés (en)</option>
                  <option value="zh">Chino (zh)</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-zinc-400">
                  Dirección de Lectura
                </span>
                <select
                  value={draft.readingDirection}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      readingDirection: e.target.value === 'ltr' ? 'ltr' : 'rtl',
                    })
                  }
                  className="w-full rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-indigo-500"
                >
                  <option value="rtl">Derecha a Izquierda (Manga RTL)</option>
                  <option value="ltr">Izquierda a Derecha (Webtoon / Manhwa LTR)</option>
                </select>
              </label>
            </div>

            {/* Per-Role Fonts & Local Font Upload (.ttf/.otf/.woff2) */}
            <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-900/40 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold tracking-wider text-zinc-300 uppercase">
                  Fuentes por Rol Tipográfico
                </span>
                <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-emerald-500/50 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-200 transition hover:bg-emerald-500/25">
                  <FileUp className="h-3.5 w-3.5" />
                  <span>Cargar Fuente Local (.ttf / .otf / .woff2)</span>
                  <input
                    type="file"
                    accept=".ttf,.otf,.woff2,.woff"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleUploadFontFile(file);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>

              {fontStatus && (
                <div className="rounded border border-emerald-500/30 bg-emerald-950/40 px-2.5 py-1.5 text-[11px] text-emerald-300">
                  {fontStatus}
                </div>
              )}

              {/* Role pills */}
              <div className="flex flex-wrap gap-1">
                {TEXT_ROLES.map((role) => (
                  <button
                    key={role}
                    type="button"
                    onClick={() => setSelectedRole(role)}
                    className={`rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                      selectedRole === role
                        ? 'border-indigo-500 bg-indigo-600/25 text-white'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {draft.styles[role].label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-[11px] text-zinc-400">
                    Familia Primaria ({roleStyle.label})
                  </span>
                  <input
                    type="text"
                    value={roleStyle.font.primaryFamily}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        styles: {
                          ...draft.styles,
                          [selectedRole]: {
                            ...roleStyle,
                            font: { ...roleStyle.font, primaryFamily: e.target.value },
                          },
                        },
                      })
                    }
                    className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-indigo-500"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] text-zinc-400">Google Fonts Fallback</span>
                  <input
                    type="text"
                    value={roleStyle.font.googleFontName ?? ''}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        styles: {
                          ...draft.styles,
                          [selectedRole]: {
                            ...roleStyle,
                            font: {
                              ...roleStyle.font,
                              googleFontName: e.target.value || undefined,
                            },
                          },
                        },
                      })
                    }
                    placeholder="Ej. Comic Neue:wght@700"
                    className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-indigo-500"
                  />
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-1">
                    <span className="text-[11px] text-zinc-400">Mín. (px)</span>
                    <input
                      type="number"
                      min={6}
                      max={48}
                      value={roleStyle.minFontSize}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          styles: {
                            ...draft.styles,
                            [selectedRole]: {
                              ...roleStyle,
                              minFontSize: Math.max(6, Number(e.target.value) || 8),
                            },
                          },
                        })
                      }
                      className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-100 outline-none focus:border-indigo-500"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-zinc-400">Máx. (px)</span>
                    <input
                      type="number"
                      min={10}
                      max={96}
                      value={roleStyle.maxFontSize}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          styles: {
                            ...draft.styles,
                            [selectedRole]: {
                              ...roleStyle,
                              maxFontSize: Math.max(12, Number(e.target.value) || 24),
                            },
                          },
                        })
                      }
                      className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-100 outline-none focus:border-indigo-500"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="flex items-center justify-between rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-400">
                    <span>Relleno</span>
                    <input
                      type="color"
                      value={roleStyle.fill}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          styles: {
                            ...draft.styles,
                            [selectedRole]: { ...roleStyle, fill: e.target.value },
                          },
                        })
                      }
                      className="h-5 w-7 cursor-pointer rounded border-0 bg-transparent"
                    />
                  </label>
                  <label className="flex items-center justify-between rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-400">
                    <span>Contorno</span>
                    <input
                      type="color"
                      value={roleStyle.strokeColor ?? '#09090b'}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          styles: {
                            ...draft.styles,
                            [selectedRole]: {
                              ...roleStyle,
                              strokeColor: e.target.value,
                              strokeWidth: roleStyle.strokeWidth || 2.5,
                            },
                          },
                        })
                      }
                      className="h-5 w-7 cursor-pointer rounded border-0 bg-transparent"
                    />
                  </label>
                </div>
              </div>
            </div>

            {/* Series Notes for AI Translation */}
            <div className="space-y-1.5 rounded-lg border border-zinc-800 bg-zinc-900/40 p-3">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-zinc-300 uppercase">
                <BookOpen className="h-3.5 w-3.5 text-sky-400" />
                <span>Notas de la Serie (contexto y trato para IA)</span>
              </div>
              <textarea
                rows={3}
                value={draft.seriesNotes ?? ''}
                onChange={(e) => setDraft({ ...draft, seriesNotes: e.target.value })}
                placeholder="Ej. Protagonista serio, habla de usted a los mayores. Mantener honoríficos (-san, -senpai). Tono oscuro sin modismos regionales."
                className="w-full resize-none rounded-md border border-zinc-800 bg-zinc-950 p-2 text-xs text-zinc-100 outline-none focus:border-indigo-500"
              />
            </div>

            {/* Own Series Glossary */}
            <div className="space-y-1.5 rounded-lg border border-zinc-800 bg-zinc-900/40 p-3">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-zinc-300 uppercase">
                <BookOpen className="h-3.5 w-3.5 text-indigo-400" />
                <span>Glosario Propio de la Serie</span>
              </div>
              <textarea
                rows={4}
                value={glossaryText}
                onChange={(e) => setGlossaryText(e.target.value)}
                placeholder="黒鉄 = Kurogane&#10;斬鉄 = Filo de Hierro"
                className="w-full resize-none rounded-md border border-zinc-800 bg-zinc-950 p-2 font-mono text-xs text-zinc-100 outline-none focus:border-indigo-500"
              />
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-zinc-800 px-4 py-3">
          <div>
            {canDelete && (
              <button
                type="button"
                onClick={() => {
                  onDeleteProfile(draft.id);
                  onClose();
                }}
                className="flex items-center gap-1.5 rounded-md border border-rose-900/60 bg-rose-950/40 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-950"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Eliminar Perfil</span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-zinc-800 px-3 py-1.5 text-xs text-zinc-400 hover:text-zinc-200"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleCommit}
              className="flex items-center gap-1.5 rounded-md bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{isCreating ? 'Crear y Activar Perfil' : 'Guardar Cambios'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
