import { useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Eraser,
  FolderSearch,
  Loader2,
  Palette,
  Plus,
  RotateCcw,
  Sliders,
  Sparkles,
  Type,
  Upload,
} from 'lucide-react';
import type { RenderedBubblePayload } from '../core/drivers/render-driver';
import {
  TEXT_ROLES,
  type BubbleShape,
  type MangaBubble,
  type ProjectProfile,
  type RoleStyleRule,
  type TextGradientFill,
  type TextRole,
} from '../core/types/project-profile';
import type {
  FontResolutionSource,
  LocalFontScanResult,
  ResolvedFontInfo,
} from '../services/font-resolver';

export type InspectorSectionKey = 'typography' | 'color' | 'shapeClean' | 'autoFit';

export type InspectorOpenSections = Record<InspectorSectionKey, boolean>;

export const DEFAULT_INSPECTOR_OPEN_SECTIONS: InspectorOpenSections = {
  typography: false,
  color: false,
  shapeClean: false,
  autoFit: false,
};

export interface InspectorPanelProps {
  profile: ProjectProfile;
  selectedPayload: RenderedBubblePayload | null;
  resolvedFonts: Record<TextRole, ResolvedFontInfo> | null;
  localFontScan: LocalFontScanResult | null;
  localFontsSupported: boolean;
  onScanLocalFonts: () => void;
  onUpdateBubble: (id: string, patch: Partial<MangaBubble>) => void;
  onCleanSingleBubble: (bubble: MangaBubble) => void;
  isCleaningSingleBubble?: boolean;
  onRereadBubbleWithGemini?: (bubble: MangaBubble) => void;
  isRereadingWithGemini?: boolean;
  onUpdateProfileStyle: (role: TextRole, patch: Partial<RoleStyleRule>) => void;
  onUpdateProfileFont: (role: TextRole, primaryFamily: string, googleFontName?: string) => void;
  onDuplicateProfile: (name: string, seriesTitle: string) => void;
  onOpenProfileEditor: () => void;
  onExportProfileJson: () => void;
  onImportProfileJson: (file: File) => void;
  activeTab?: 'bubble' | 'profile';
  onChangeTab?: (tab: 'bubble' | 'profile') => void;
  openSections?: InspectorOpenSections;
  onToggleSection?: (section: InspectorSectionKey) => void;
  embedded?: boolean;
}

const BUBBLE_SHAPES: Array<{ value: BubbleShape; label: string }> = [
  { value: 'ellipse', label: 'Elipse' },
  { value: 'spiky', label: 'Picos (Grito)' },
  { value: 'cloud', label: 'Nube (Pensamiento)' },
  { value: 'rectangle', label: 'Rectángulo' },
  { value: 'caption', label: 'Caja Narración' },
];

const SOURCE_BADGE: Record<FontResolutionSource, { label: string; cls: string }> = {
  uploaded: { label: 'Local Archivo', cls: 'bg-teal-500/20 text-teal-300 border-teal-500/30' },
  'local-api': { label: 'Local API', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' },
  system: { label: 'Sistema', cls: 'bg-sky-500/20 text-sky-300 border-sky-500/30' },
  cdn: { label: 'CDN / Google', cls: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30' },
  fallback: { label: 'Fallback', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/30' },
};

const GRADIENT_PRESETS: Array<{ name: string; preview: string; value: TextGradientFill }> = [
  {
    name: 'Fuego / Ataque',
    preview: 'linear-gradient(180deg, #fde047 0%, #f97316 50%, #dc2626 100%)',
    value: {
      enabled: true,
      type: 'linear',
      angle: 180,
      stops: [
        { offset: 0, color: '#fde047' },
        { offset: 0.5, color: '#f97316' },
        { offset: 1, color: '#dc2626' },
      ],
    },
  },
  {
    name: 'Hielo / Energía',
    preview: 'linear-gradient(180deg, #e0f2fe 0%, #38bdf8 50%, #1d4ed8 100%)',
    value: {
      enabled: true,
      type: 'linear',
      angle: 180,
      stops: [
        { offset: 0, color: '#e0f2fe' },
        { offset: 0.5, color: '#38bdf8' },
        { offset: 1, color: '#1d4ed8' },
      ],
    },
  },
  {
    name: 'Metálico',
    preview: 'linear-gradient(180deg, #f8fafc 0%, #94a3b8 50%, #1e293b 100%)',
    value: {
      enabled: true,
      type: 'linear',
      angle: 180,
      stops: [
        { offset: 0, color: '#f8fafc' },
        { offset: 0.5, color: '#94a3b8' },
        { offset: 1, color: '#1e293b' },
      ],
    },
  },
];

const DEFAULT_GRADIENT: TextGradientFill = {
  enabled: true,
  type: 'linear',
  angle: 180,
  stops: [
    { offset: 0, color: '#fde047' },
    { offset: 1, color: '#dc2626' },
  ],
};

function CollapsibleSection({
  title,
  open,
  onToggle,
  badge,
  children,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-zinc-800/90 bg-zinc-900/40">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left transition hover:bg-zinc-900/80"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
          )}
          <span className="truncate text-[11px] font-semibold text-zinc-200">{title}</span>
        </div>
        {badge && <div className="shrink-0">{badge}</div>}
      </button>
      {open && <div className="space-y-2.5 border-t border-zinc-800/80 p-2.5">{children}</div>}
    </div>
  );
}

function GradientEditor({
  solidFill,
  gradient,
  onChangeSolid,
  onChangeGradient,
}: {
  solidFill: string;
  gradient?: TextGradientFill;
  onChangeSolid: (color: string) => void;
  onChangeGradient: (next: TextGradientFill | undefined) => void;
}) {
  const isGradient = Boolean(gradient?.enabled);
  const currentGradient: TextGradientFill = gradient ?? DEFAULT_GRADIENT;

  const updateStopColor = (index: number, color: string) => {
    const nextStops = currentGradient.stops.map((s, i) => (i === index ? { ...s, color } : s));
    onChangeGradient({ ...currentGradient, enabled: true, stops: nextStops });
  };

  const toggleThirdStop = () => {
    if (currentGradient.stops.length === 2) {
      onChangeGradient({
        ...currentGradient,
        enabled: true,
        stops: [
          { offset: 0, color: currentGradient.stops[0].color },
          { offset: 0.5, color: '#f97316' },
          { offset: 1, color: currentGradient.stops[1].color },
        ],
      });
    } else {
      onChangeGradient({
        ...currentGradient,
        enabled: true,
        stops: [
          { offset: 0, color: currentGradient.stops[0].color },
          { offset: 1, color: currentGradient.stops[currentGradient.stops.length - 1].color },
        ],
      });
    }
  };

  return (
    <div className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-900/50 p-2">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
          <Palette className="h-3.5 w-3.5 text-indigo-400" />
          <span>Relleno de Texto</span>
        </span>
        <div className="flex rounded-md border border-zinc-800 bg-zinc-950 p-0.5 text-[10px]">
          <button
            type="button"
            onClick={() =>
              onChangeGradient(gradient ? { ...gradient, enabled: false } : undefined)
            }
            className={`rounded px-2 py-0.5 font-medium transition ${
              !isGradient ? 'bg-zinc-700 text-white' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Sólido
          </button>
          <button
            type="button"
            onClick={() =>
              onChangeGradient({
                ...currentGradient,
                enabled: true,
              })
            }
            className={`rounded px-2 py-0.5 font-medium transition ${
              isGradient ? 'bg-indigo-600 text-white' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Degradado
          </button>
        </div>
      </div>

      {!isGradient ? (
        <label className="flex items-center justify-between rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-400">
          <span>Color sólido</span>
          <div className="flex items-center gap-2">
            <span className="font-mono text-[10px] text-zinc-500">{solidFill}</span>
            <input
              type="color"
              value={solidFill}
              onChange={(e) => onChangeSolid(e.target.value)}
              className="h-5 w-7 cursor-pointer rounded border-0 bg-transparent"
            />
          </div>
        </label>
      ) : (
        <div className="space-y-2">
          {/* Quick Manga / SFX Presets */}
          <div className="grid grid-cols-3 gap-1.5">
            {GRADIENT_PRESETS.map((preset) => (
              <button
                key={preset.name}
                type="button"
                onClick={() => onChangeGradient(structuredClone(preset.value))}
                className="group flex flex-col items-center gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-1 text-[9px] text-zinc-300 transition hover:border-indigo-500/60"
              >
                <span
                  className="h-3 w-full rounded-xs border border-white/10"
                  style={{ background: preset.preview }}
                />
                <span className="truncate">{preset.name.split(' / ')[0]}</span>
              </button>
            ))}
          </div>

          {/* Linear vs Radial */}
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="text-zinc-400">Tipo</span>
            <div className="flex rounded-md border border-zinc-800 bg-zinc-950 p-0.5 text-[10px]">
              {(['linear', 'radial'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() =>
                    onChangeGradient({ ...currentGradient, enabled: true, type: t })
                  }
                  className={`rounded px-2 py-0.5 capitalize ${
                    currentGradient.type === t
                      ? 'bg-zinc-700 text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {t === 'linear' ? 'Lineal' : 'Radial'}
                </button>
              ))}
            </div>
          </div>

          {/* Angle slider for linear gradient */}
          {currentGradient.type === 'linear' && (
            <label className="block space-y-1">
              <div className="flex justify-between text-[11px] text-zinc-400">
                <span>Ángulo</span>
                <span className="font-mono text-zinc-200">{currentGradient.angle}°</span>
              </div>
              <input
                type="range"
                min={0}
                max={360}
                value={currentGradient.angle}
                onChange={(e) =>
                  onChangeGradient({
                    ...currentGradient,
                    enabled: true,
                    angle: Number(e.target.value),
                  })
                }
                className="w-full accent-indigo-500"
              />
            </label>
          )}

          {/* Color stops (2 or 3) */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px] text-zinc-400">
              <span>Paradas de color ({currentGradient.stops.length})</span>
              <button
                type="button"
                onClick={toggleThirdStop}
                className="text-indigo-400 hover:text-indigo-300"
              >
                {currentGradient.stops.length === 2 ? '+ 3ª parada' : 'Usar 2 paradas'}
              </button>
            </div>
            <div
              className={`grid gap-1.5 ${
                currentGradient.stops.length === 3 ? 'grid-cols-3' : 'grid-cols-2'
              }`}
            >
              {currentGradient.stops.map((stop, idx) => (
                <label
                  key={idx}
                  className="flex flex-col items-center gap-1 rounded border border-zinc-800 bg-zinc-950 p-1 text-[9px] text-zinc-400"
                >
                  <span>{Math.round(stop.offset * 100)}%</span>
                  <input
                    type="color"
                    value={stop.color}
                    onChange={(e) => updateStopColor(idx, e.target.value)}
                    className="h-5 w-full cursor-pointer rounded border-0 bg-transparent"
                  />
                </label>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function InspectorPanel({
  profile,
  selectedPayload,
  resolvedFonts,
  localFontScan,
  localFontsSupported,
  onScanLocalFonts,
  onUpdateBubble,
  onCleanSingleBubble,
  isCleaningSingleBubble = false,
  onRereadBubbleWithGemini,
  isRereadingWithGemini = false,
  onUpdateProfileStyle,
  onUpdateProfileFont,
  onDuplicateProfile,
  onOpenProfileEditor,
  onExportProfileJson,
  onImportProfileJson,
  activeTab,
  onChangeTab,
  openSections: controlledOpenSections,
  onToggleSection: controlledOnToggleSection,
  embedded = false,
}: InspectorPanelProps) {
  const [internalTab, setInternalTab] = useState<'bubble' | 'profile'>('bubble');
  const [internalOpenSections, setInternalOpenSections] = useState<InspectorOpenSections>(
    DEFAULT_INSPECTOR_OPEN_SECTIONS,
  );
  const [editingRole, setEditingRole] = useState<TextRole>('dialogue');
  const [creatingProfile, setCreatingProfile] = useState(false);
  const [newProfileName, setNewProfileName] = useState('');
  const [newSeriesTitle, setNewSeriesTitle] = useState('');

  const tab = activeTab ?? internalTab;
  const setTab = onChangeTab ?? setInternalTab;
  const openSections = controlledOpenSections ?? internalOpenSections;
  const toggleSection =
    controlledOnToggleSection ??
    ((key: InspectorSectionKey) =>
      setInternalOpenSections((prev) => ({ ...prev, [key]: !prev[key] })));

  const bubble = selectedPayload?.bubble ?? null;
  const style = selectedPayload?.style ?? null;
  const layout = selectedPayload?.layout ?? null;
  const roleStyle = profile.styles[editingRole];

  const handleConfirmNewProfile = () => {
    const cleanName = newProfileName.trim();
    if (!cleanName) return;
    onDuplicateProfile(cleanName, newSeriesTitle.trim() || cleanName);
    setNewProfileName('');
    setNewSeriesTitle('');
    setCreatingProfile(false);
  };

  const content = (
    <>
      {/* Sub-tabs: Globo / Perfil y Fuentes */}
      <div className="flex shrink-0 border-b border-zinc-800/90 px-2 py-1">
        <button
          type="button"
          onClick={() => setTab('bubble')}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1 text-[11px] font-medium transition ${
            tab === 'bubble' ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Sliders className="h-3 w-3" />
          <span>Globo Activo</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('profile')}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1 text-[11px] font-medium transition ${
            tab === 'profile' ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Type className="h-3 w-3" />
          <span>Perfil y Fuentes</span>
        </button>
      </div>

      {/* Scrollable Properties Body */}
      <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
        {tab === 'bubble' ? (
          !bubble || !style || !layout ? (
            <div className="flex h-full min-h-28 flex-col items-center justify-center text-center text-xs text-zinc-500">
              <Sliders className="mb-1.5 h-5 w-5 text-zinc-700" />
              <p className="max-w-52">
                Selecciona un globo en el lienzo o en la pestaña Globos para editar su texto y
                estilo.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {/* 1. Always-visible warnings (Overflow & OCR uncertain) */}
              {layout.overflow && (
                <div className="flex items-center justify-between gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-1.5 text-[11px] text-rose-200">
                  <span className="flex items-center gap-1.5 font-medium">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                    <span>Desborde de texto</span>
                  </span>
                  <span className="font-mono text-[10px] text-rose-300">
                    {layout.fontSize}px · {layout.lines.length} lín.
                  </span>
                </div>
              )}

              {bubble.ocrStatus === 'uncertain' && (
                <div className="space-y-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-200">
                  <div className="flex items-start gap-1.5">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-amber-100">
                        {bubble.role === 'sfx'
                          ? 'SFX corto dudoso (excluido de la limpieza automática)'
                          : 'Lectura OCR dudosa'}
                      </div>
                      {bubble.ocrUncertainReason && (
                        <div className="mt-0.5 text-[10px] text-amber-200/85">
                          {bubble.ocrUncertainReason}
                        </div>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateBubble(bubble.id, {
                        ocrStatus: 'approved',
                        ocrUncertainReason: undefined,
                      })
                    }
                    className="w-full rounded border border-amber-400/50 bg-amber-500/20 px-2 py-1 text-[10px] font-medium text-amber-100 transition hover:bg-amber-500/30"
                  >
                    {bubble.role === 'sfx'
                      ? 'Aprobar SFX para incluirlo en limpieza'
                      : 'Marcar lectura OCR como correcta'}
                  </button>
                </div>
              )}

              {/* 2. Always-visible Typographic Role + Translated Text */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="flex min-w-0 flex-1 items-center gap-1.5">
                    <span className="shrink-0 text-[11px] font-medium text-zinc-400">Rol</span>
                    <select
                      value={bubble.role}
                      onChange={(e) =>
                        onUpdateBubble(bubble.id, { role: e.target.value as TextRole })
                      }
                      aria-label="Rol Tipográfico"
                      className="min-w-0 flex-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-100 outline-none focus:border-indigo-500"
                    >
                      {TEXT_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {profile.styles[r].label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <span
                    title="Tamaño calculado por Auto-Fit"
                    className="shrink-0 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-1 font-mono text-[10px] text-indigo-300"
                  >
                    {layout.fontSize}px
                  </span>
                </div>

                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-zinc-400">
                    Texto Traducido (Auto-Typeset en vivo)
                  </span>
                  <textarea
                    rows={3}
                    value={bubble.translatedText}
                    onChange={(e) =>
                      onUpdateBubble(bubble.id, { translatedText: e.target.value })
                    }
                    placeholder="Escribe el texto adaptado..."
                    className="w-full resize-none rounded-md border border-zinc-800 bg-zinc-900 p-2 text-xs leading-snug text-zinc-100 outline-none focus:border-indigo-500"
                  />
                </label>
              </div>

              {/* 3. Always-visible Source OCR Text */}
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-zinc-500">
                    Texto Original (OCR)
                    {bubble.ocrConfidence !== undefined && (
                      <span className="ml-1.5 font-mono text-[10px] text-zinc-500">
                        {Math.round(bubble.ocrConfidence * 100)}%
                      </span>
                    )}
                  </span>
                  {onRereadBubbleWithGemini && (
                    <button
                      type="button"
                      disabled={isRereadingWithGemini}
                      onClick={() => onRereadBubbleWithGemini(bubble)}
                      title="Releer solo este recorte con Gemini Vision"
                      className="flex items-center gap-1 rounded border border-indigo-500/40 bg-indigo-500/10 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300 transition hover:bg-indigo-500/20 disabled:opacity-50"
                    >
                      {isRereadingWithGemini ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Sparkles className="h-3 w-3" />
                      )}
                      <span>Releer con Gemini</span>
                    </button>
                  )}
                </div>

                <textarea
                  rows={2}
                  value={bubble.sourceText}
                  onChange={(e) =>
                    onUpdateBubble(bubble.id, { sourceText: e.target.value })
                  }
                  placeholder="Texto detectado por OCR..."
                  className="w-full resize-none rounded-md border border-zinc-800/70 bg-zinc-900/50 p-1.5 text-xs leading-snug text-zinc-400 outline-none focus:border-zinc-700"
                />

                {bubble.rawOcrText && bubble.rawOcrText.trim() !== bubble.sourceText.trim() && (
                  <div className="rounded-md border border-zinc-800/80 bg-zinc-950/80 px-2 py-1 text-[10px]">
                    <div className="flex items-center justify-between gap-2 text-zinc-500">
                      <span>OCR bruto (antes de corrección):</span>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateBubble(bubble.id, {
                            sourceText: bubble.rawOcrText ?? bubble.sourceText,
                            rawOcrText: undefined,
                          })
                        }
                        className="text-indigo-400 hover:text-indigo-300"
                      >
                        Restaurar
                      </button>
                    </div>
                    <p className="mt-0.5 font-mono text-zinc-400">{bubble.rawOcrText}</p>
                  </div>
                )}
              </div>

              {/* 4. Collapsible Sections (persisted across bubble switches) */}
              <div className="space-y-1.5 pt-0.5">
                {/* Section A: Letra y alineación */}
                <CollapsibleSection
                  title="Letra y alineación"
                  open={openSections.typography}
                  onToggle={() => toggleSection('typography')}
                  badge={
                    <span className="font-mono text-[10px] text-zinc-500">
                      {Math.round((bubble.fontScale ?? 1) * 100)}%
                    </span>
                  }
                >
                  {/* Font Scale (50%-200%) */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-zinc-300">
                        Escala de Fuente
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold text-indigo-300">
                          {Math.round((bubble.fontScale ?? 1) * 100)}%
                        </span>
                        {bubble.fontScale !== undefined && Math.abs(bubble.fontScale - 1) > 0.01 && (
                          <button
                            type="button"
                            onClick={() => onUpdateBubble(bubble.id, { fontScale: 1 })}
                            className="rounded border border-zinc-700 bg-zinc-950 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:text-white"
                          >
                            100%
                          </button>
                        )}
                      </div>
                    </div>
                    <input
                      type="range"
                      min={50}
                      max={200}
                      step={5}
                      value={Math.round((bubble.fontScale ?? 1) * 100)}
                      onChange={(e) =>
                        onUpdateBubble(bubble.id, { fontScale: Number(e.target.value) / 100 })
                      }
                      className="w-full accent-indigo-500"
                    />
                  </div>

                  {/* Uppercase */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-zinc-400">Mayúsculas</span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateBubble(bubble.id, {
                          styleOverride: {
                            ...bubble.styleOverride,
                            uppercase: !style.uppercase,
                          },
                        })
                      }
                      className={`rounded-md border px-2.5 py-0.5 text-[11px] font-medium transition ${
                        style.uppercase
                          ? 'border-indigo-500/60 bg-indigo-500/20 text-indigo-200'
                          : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                      }`}
                    >
                      {style.uppercase ? 'ACTIVO (AA)' : 'Mixto (Aa)'}
                    </button>
                  </div>

                  {/* Alignment */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-zinc-400">Alineación</span>
                    <div className="flex rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
                      {(['left', 'center', 'right'] as const).map((align) => (
                        <button
                          key={align}
                          type="button"
                          onClick={() =>
                            onUpdateBubble(bubble.id, {
                              styleOverride: { ...bubble.styleOverride, textAlign: align },
                            })
                          }
                          className={`rounded px-2 py-0.5 text-[11px] capitalize ${
                            style.textAlign === align
                              ? 'bg-zinc-700 text-white'
                              : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {align === 'left' ? 'Izq' : align === 'center' ? 'Centro' : 'Der'}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Inner padding */}
                  <label className="block space-y-1">
                    <div className="flex justify-between text-xs text-zinc-400">
                      <span>Margen interior</span>
                      <span className="font-mono text-zinc-300">
                        {Math.round(style.paddingRatio * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={4}
                      max={30}
                      value={Math.round(style.paddingRatio * 100)}
                      onChange={(e) =>
                        onUpdateBubble(bubble.id, {
                          styleOverride: {
                            ...bubble.styleOverride,
                            paddingRatio: Number(e.target.value) / 100,
                          },
                        })
                      }
                      className="w-full accent-indigo-500"
                    />
                  </label>

                  {/* Line height */}
                  <label className="block space-y-1">
                    <div className="flex justify-between text-xs text-zinc-400">
                      <span>Interlineado</span>
                      <span className="font-mono text-zinc-300">
                        {style.lineHeight.toFixed(2)}x
                      </span>
                    </div>
                    <input
                      type="range"
                      min={95}
                      max={150}
                      value={Math.round(style.lineHeight * 100)}
                      onChange={(e) =>
                        onUpdateBubble(bubble.id, {
                          styleOverride: {
                            ...bubble.styleOverride,
                            lineHeight: Number(e.target.value) / 100,
                          },
                        })
                      }
                      className="w-full accent-indigo-500"
                    />
                  </label>

                  {bubble.styleOverride && (
                    <button
                      type="button"
                      onClick={() => onUpdateBubble(bubble.id, { styleOverride: undefined })}
                      className="flex w-full items-center justify-center gap-1 rounded-md border border-zinc-800 bg-zinc-950 py-1 text-[10px] text-indigo-400 transition hover:border-indigo-500/40 hover:text-indigo-300"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Restablecer ajustes de este globo</span>
                    </button>
                  )}
                </CollapsibleSection>

                {/* Section B: Color y contorno */}
                <CollapsibleSection
                  title="Color y contorno"
                  open={openSections.color}
                  onToggle={() => toggleSection('color')}
                  badge={
                    <span
                      className="inline-block h-3 w-3 rounded-full border border-white/25"
                      style={{
                        background: style.fillGradient?.enabled
                          ? `linear-gradient(135deg, ${style.fillGradient.stops.map((s) => s.color).join(', ')})`
                          : style.fill,
                      }}
                    />
                  }
                >
                  <GradientEditor
                    solidFill={style.fill}
                    gradient={style.fillGradient}
                    onChangeSolid={(color) =>
                      onUpdateBubble(bubble.id, {
                        styleOverride: { ...bubble.styleOverride, fill: color },
                      })
                    }
                    onChangeGradient={(nextGradient) =>
                      onUpdateBubble(bubble.id, {
                        styleOverride: {
                          ...bubble.styleOverride,
                          fillGradient: nextGradient,
                        },
                      })
                    }
                  />

                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex items-center justify-between rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-400">
                      <span>Contorno</span>
                      <input
                        type="color"
                        value={style.strokeColor ?? '#ffffff'}
                        onChange={(e) =>
                          onUpdateBubble(bubble.id, {
                            styleOverride: {
                              ...bubble.styleOverride,
                              strokeColor: e.target.value,
                              strokeWidth: style.strokeWidth || 2.5,
                            },
                          })
                        }
                        className="h-5 w-7 cursor-pointer rounded border-0 bg-transparent"
                      />
                    </label>
                    <label className="flex items-center justify-between rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-400">
                      <span>Grosor</span>
                      <input
                        type="number"
                        min={0}
                        max={10}
                        step={0.5}
                        value={style.strokeWidth ?? 0}
                        onChange={(e) =>
                          onUpdateBubble(bubble.id, {
                            styleOverride: {
                              ...bubble.styleOverride,
                              strokeColor: style.strokeColor ?? '#ffffff',
                              strokeWidth: Math.max(0, Number(e.target.value) || 0),
                            },
                          })
                        }
                        className="w-12 rounded border border-zinc-800 bg-zinc-900 px-1 py-0.5 text-right font-mono text-xs text-zinc-100 outline-none"
                      />
                    </label>
                  </div>

                  {bubble.styleOverride && (
                    <button
                      type="button"
                      onClick={() => onUpdateBubble(bubble.id, { styleOverride: undefined })}
                      className="flex w-full items-center justify-center gap-1 rounded-md border border-zinc-800 bg-zinc-950 py-1 text-[10px] text-indigo-400 transition hover:border-indigo-500/40 hover:text-indigo-300"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Restablecer ajustes de este globo</span>
                    </button>
                  )}
                </CollapsibleSection>

                {/* Section C: Forma y limpieza */}
                <CollapsibleSection
                  title="Forma y limpieza"
                  open={openSections.shapeClean}
                  onToggle={() => toggleSection('shapeClean')}
                  badge={
                    <span className="text-[10px] text-zinc-500">
                      {BUBBLE_SHAPES.find((s) => s.value === bubble.shape)?.label.split(' ')[0] ??
                        bubble.shape}
                    </span>
                  }
                >
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-zinc-400">Geometría</span>
                    <select
                      value={bubble.shape}
                      onChange={(e) =>
                        onUpdateBubble(bubble.id, { shape: e.target.value as BubbleShape })
                      }
                      className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100 outline-none focus:border-indigo-500"
                    >
                      {BUBBLE_SHAPES.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <button
                    type="button"
                    onClick={() =>
                      onUpdateBubble(bubble.id, {
                        role: 'floating',
                        shape: 'rectangle',
                      })
                    }
                    className={`w-full rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                      bubble.role === 'floating'
                        ? 'border-rose-500/60 bg-rose-500/20 text-rose-200'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700 hover:text-white'
                    }`}
                  >
                    {bubble.role === 'floating'
                      ? 'Activo: Texto Flotante / Sin Globo (Blanco + Contorno)'
                      : 'Aplicar estilo Texto Flotante / Sin Globo'}
                  </button>

                  <button
                    type="button"
                    disabled={isCleaningSingleBubble}
                    onClick={() => onCleanSingleBubble(bubble)}
                    className="flex w-full items-center justify-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 py-1.5 text-[11px] font-medium text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-50"
                  >
                    {isCleaningSingleBubble ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Eraser className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {isCleaningSingleBubble
                        ? 'Limpiando este globo...'
                        : 'Limpiar / Re-limpiar solo este globo'}
                    </span>
                  </button>
                </CollapsibleSection>

                {/* Section D: Datos Auto-Fit */}
                <CollapsibleSection
                  title="Datos Auto-Fit"
                  open={openSections.autoFit}
                  onToggle={() => toggleSection('autoFit')}
                  badge={
                    layout.overflow ? (
                      <span className="flex items-center gap-0.5 rounded bg-rose-500/20 px-1.5 py-0.5 text-[9px] font-medium text-rose-300">
                        <AlertTriangle className="h-2.5 w-2.5" />
                        Desborde
                      </span>
                    ) : (
                      <span className="flex items-center gap-0.5 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-medium text-emerald-300">
                        <CheckCircle2 className="h-2.5 w-2.5" />
                        OK
                      </span>
                    )
                  }
                >
                  <div className="grid grid-cols-3 gap-1.5 text-center">
                    <div className="rounded bg-zinc-950/80 p-1.5">
                      <div className="font-mono text-sm font-semibold text-indigo-300">
                        {layout.fontSize}px
                      </div>
                      <div className="text-[10px] text-zinc-500">Tamaño</div>
                    </div>
                    <div className="rounded bg-zinc-950/80 p-1.5">
                      <div className="font-mono text-sm font-semibold text-zinc-200">
                        {layout.lines.length}
                      </div>
                      <div className="text-[10px] text-zinc-500">Líneas</div>
                    </div>
                    <div className="rounded bg-zinc-950/80 p-1.5">
                      <div className="font-mono text-sm font-semibold text-zinc-200">
                        {Math.round(layout.fillRatio * 100)}%
                      </div>
                      <div className="text-[10px] text-zinc-500">Relleno</div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[10px] text-zinc-500">
                    <span>Búsqueda binaria: {layout.iterations} iter.</span>
                    <span>Huérfanas: {layout.hasOrphan ? 'Detectada' : 'Evitada'}</span>
                  </div>
                </CollapsibleSection>
              </div>
            </div>
          )
        ) : (
          /* Profile Manager & Hybrid Font Resolver Tab */
          <div className="space-y-3.5">
            {/* Profile JSON Manager (New / Export / Import + localStorage badge) */}
            <div className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-900/70 p-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                  Gestor de Perfiles JSON
                </span>
                <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-medium text-emerald-300">
                  Auto-guardado
                </span>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setNewProfileName(`${profile.name} (Copia)`);
                    setNewSeriesTitle(profile.seriesTitle);
                    setCreatingProfile((v) => !v);
                  }}
                  className="flex items-center justify-center gap-1 rounded-md border border-indigo-500/50 bg-indigo-600/20 px-2 py-1.5 text-[11px] font-medium text-indigo-200 transition hover:bg-indigo-600/30"
                >
                  <Plus className="h-3 w-3" />
                  <span>Nuevo</span>
                </button>
                <button
                  type="button"
                  onClick={onExportProfileJson}
                  className="flex items-center justify-center gap-1 rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-[11px] font-medium text-zinc-200 transition hover:bg-zinc-800"
                >
                  <Download className="h-3 w-3" />
                  <span>Exportar</span>
                </button>
                <label className="flex cursor-pointer items-center justify-center gap-1 rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-[11px] font-medium text-zinc-200 transition hover:bg-zinc-800">
                  <Upload className="h-3 w-3" />
                  <span>Importar</span>
                  <input
                    type="file"
                    accept="application/json,.json"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) onImportProfileJson(file);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>

              <button
                type="button"
                onClick={onOpenProfileEditor}
                className="w-full rounded-md border border-indigo-500/40 bg-indigo-950/40 px-2.5 py-1.5 text-[11px] font-medium text-indigo-200 transition hover:bg-indigo-900/40"
              >
                Editar Serie, Glosario y Fuentes (.ttf/.otf/.woff2)
              </button>

              {creatingProfile && (
                <div className="space-y-2 rounded-md border border-zinc-800 bg-zinc-950 p-2.5">
                  <input
                    type="text"
                    value={newProfileName}
                    onChange={(e) => setNewProfileName(e.target.value)}
                    placeholder="Ej. Crimson Scan - Proyecto X"
                    className="w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-100 outline-none focus:border-indigo-500"
                  />
                  <input
                    type="text"
                    value={newSeriesTitle}
                    onChange={(e) => setNewSeriesTitle(e.target.value)}
                    placeholder="Título de la serie / obra"
                    className="w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-100 outline-none focus:border-indigo-500"
                  />
                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCreatingProfile(false)}
                      className="rounded px-2 py-1 text-[11px] text-zinc-400 hover:text-zinc-200"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmNewProfile}
                      className="rounded bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-500"
                    >
                      Duplicar Perfil
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Hybrid Font Resolver */}
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                  Resolución Híbrida de Fuentes
                </span>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                Prioridad: <strong className="text-zinc-200">Local Font Access API</strong> →
                Sistema → <strong className="text-zinc-200">Google Fonts / CDN</strong>.
              </p>

              <button
                type="button"
                disabled={!localFontsSupported}
                onClick={onScanLocalFonts}
                className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md border border-indigo-500/50 bg-indigo-600/20 px-3 py-1.5 text-xs font-medium text-indigo-200 transition hover:bg-indigo-600/30 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <FolderSearch className="h-3.5 w-3.5" />
                <span>
                  {localFontScan?.granted
                    ? `Locales detectadas (${localFontScan.count})`
                    : 'Escanear Fuentes Locales'}
                </span>
              </button>

              {localFontScan?.error && (
                <p className="mt-1.5 text-[10px] text-amber-400">{localFontScan.error}</p>
              )}
            </div>

            {/* Resolved Font Table */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                Reglas por Rol ({profile.name})
              </div>
              {TEXT_ROLES.map((role) => {
                const info = resolvedFonts?.[role];
                const badge = info ? SOURCE_BADGE[info.source] : null;
                const active = role === editingRole;
                return (
                  <button
                    key={role}
                    type="button"
                    onClick={() => setEditingRole(role)}
                    className={`w-full rounded-md border p-2 text-left transition ${
                      active
                        ? 'border-indigo-500/70 bg-indigo-950/30'
                        : 'border-zinc-800/80 bg-zinc-900/40 hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-zinc-200">
                        {profile.styles[role].label}
                      </span>
                      <div className="flex items-center gap-1">
                        {profile.styles[role].fillGradient?.enabled && (
                          <span className="rounded border border-pink-500/30 bg-pink-500/15 px-1 py-0.5 text-[9px] text-pink-300">
                            Grad
                          </span>
                        )}
                        {badge && (
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[9px] font-semibold ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="mt-1 truncate text-[10px] text-zinc-400">
                      {profile.styles[role].font.primaryFamily}
                      {info && info.resolvedFamily !== profile.styles[role].font.primaryFamily
                        ? ` → ${info.resolvedFamily}`
                        : ''}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Role Style Rule Editor */}
            <div className="space-y-2.5 border-t border-zinc-800 pt-3">
              <div className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                Editar Regla: {roleStyle.label}
              </div>

              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">Fuente Primaria (Local / PS)</span>
                <input
                  type="text"
                  value={roleStyle.font.primaryFamily}
                  onChange={(e) =>
                    onUpdateProfileFont(editingRole, e.target.value, roleStyle.font.googleFontName)
                  }
                  className="w-full rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-indigo-500"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">Fallback Google Fonts</span>
                <input
                  type="text"
                  value={roleStyle.font.googleFontName ?? ''}
                  onChange={(e) =>
                    onUpdateProfileFont(editingRole, roleStyle.font.primaryFamily, e.target.value)
                  }
                  placeholder="Ej. Comic Neue:wght@700"
                  className="w-full rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-indigo-500"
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
                      onUpdateProfileStyle(editingRole, {
                        minFontSize: Math.max(6, Number(e.target.value) || 8),
                      })
                    }
                    className="w-full rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-100 outline-none focus:border-indigo-500"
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
                      onUpdateProfileStyle(editingRole, {
                        maxFontSize: Math.max(12, Number(e.target.value) || 24),
                      })
                    }
                    className="w-full rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-100 outline-none focus:border-indigo-500"
                  />
                </label>
              </div>

              <GradientEditor
                solidFill={roleStyle.fill}
                gradient={roleStyle.fillGradient}
                onChangeSolid={(color) => onUpdateProfileStyle(editingRole, { fill: color })}
                onChangeGradient={(nextGradient) =>
                  onUpdateProfileStyle(editingRole, { fillGradient: nextGradient })
                }
              />
            </div>
          </div>
        )}
      </div>
    </>
  );

  if (embedded) {
    return <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{content}</div>;
  }

  return (
    <aside className="flex w-80 shrink-0 flex-col border-l border-zinc-800 bg-zinc-950/90">
      {content}
    </aside>
  );
}
