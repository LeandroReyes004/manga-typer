import { useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  MessageSquareText,
  Paintbrush,
  Plus,
  Sparkles,
  Trash2,
  Type,
  Unlock,
} from 'lucide-react';
import type { RenderedBubblePayload } from '../core/drivers/render-driver';
import type { CanvasLayer } from '../core/types/layers';
import type { MangaBubble, TextRole } from '../core/types/project-profile';

const ROLE_DOT_CLASSES: Record<TextRole, string> = {
  dialogue: 'bg-indigo-500',
  shout: 'bg-red-500',
  whisper: 'bg-cyan-400',
  thought: 'bg-purple-500',
  narration: 'bg-amber-500',
  floating: 'bg-rose-500',
  sfx: 'bg-pink-500',
  sign: 'bg-emerald-500',
};

export type BottomDockTab = 'bubbles' | 'layers';

export interface LayersPanelProps {
  layers: CanvasLayer[];
  activeLayerId: string | null;
  hasInpaintedLayer: boolean;
  onSelectLayer: (layerId: string) => void;
  onAddLayer: (kind: 'brush' | 'free-text') => void;
  onDeleteLayer: (layerId: string) => void;
  onMoveLayer: (layerId: string, direction: 'up' | 'down') => void;
  onUpdateLayer: (
    layerId: string,
    patch: Partial<Omit<CanvasLayer, 'id' | 'kind' | 'builtIn'>>,
  ) => void;
  renderedBubbles: RenderedBubblePayload[];
  selectedBubbleId: string | null;
  onSelectBubble: (id: string) => void;
  onToggleBubbleVisible: (id: string) => void;
  onToggleBubbleLocked: (id: string) => void;
  onDeleteBubble: (id: string) => void;
  onAddQuickBubble: () => void;
  onRereadUncertainWithGemini?: () => void;
  isRereadingWithGemini?: boolean;
  activeTab?: BottomDockTab;
  onChangeTab?: (tab: BottomDockTab) => void;
  embedded?: boolean;
}

function LayerKindIcon({ kind }: { kind: CanvasLayer['kind'] }) {
  if (kind === 'brush') return <Paintbrush className="h-3 w-3 shrink-0 text-emerald-400" />;
  if (kind === 'free-text') return <Type className="h-3 w-3 shrink-0 text-pink-400" />;
  if (kind === 'typesetting')
    return <MessageSquareText className="h-3 w-3 shrink-0 text-indigo-400" />;
  if (kind === 'inpaint') return <Sparkles className="h-3 w-3 shrink-0 text-amber-400" />;
  if (kind === 'base') return <ImageIcon className="h-3 w-3 shrink-0 text-zinc-400" />;
  return <Layers className="h-3 w-3 shrink-0 text-sky-400" />;
}

export function LayersPanel({
  layers,
  activeLayerId,
  hasInpaintedLayer,
  onSelectLayer,
  onAddLayer,
  onDeleteLayer,
  onMoveLayer,
  onUpdateLayer,
  renderedBubbles,
  selectedBubbleId,
  onSelectBubble,
  onToggleBubbleVisible,
  onToggleBubbleLocked,
  onDeleteBubble,
  onAddQuickBubble,
  onRereadUncertainWithGemini,
  isRereadingWithGemini = false,
  activeTab,
  onChangeTab,
  embedded = false,
}: LayersPanelProps) {
  const [internalTab, setInternalTab] = useState<BottomDockTab>('bubbles');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const tab = activeTab ?? internalTab;
  const setTab = onChangeTab ?? setInternalTab;

  const activeLayer = layers.find((l) => l.id === activeLayerId) ?? layers[layers.length - 1];
  // Display top-most z-index layer first (Photoshop / Clip Studio convention)
  const displayLayers = [...layers].reverse();
  const uncertainBubbles = renderedBubbles.filter((r) => r.bubble.ocrStatus === 'uncertain');

  const startRename = (layer: CanvasLayer) => {
    setRenamingId(layer.id);
    setRenameDraft(layer.name);
  };

  const commitRename = () => {
    if (renamingId && renameDraft.trim()) {
      onUpdateLayer(renamingId, { name: renameDraft.trim() });
    }
    setRenamingId(null);
  };

  const body = (
    <>
      {/* Sub-tabs (when not embedded in RightDockPanel header) */}
      {!embedded && (
        <div className="flex shrink-0 border-b border-zinc-800 px-2 py-1">
          <button
            type="button"
            onClick={() => setTab('bubbles')}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1 text-[11px] font-medium transition ${
              tab === 'bubbles' ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <MessageSquareText className="h-3 w-3" />
            <span>Globos ({renderedBubbles.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('layers')}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1 text-[11px] font-medium transition ${
              tab === 'layers' ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Layers className="h-3 w-3" />
            <span>Capas ({layers.length})</span>
          </button>
        </div>
      )}

      {tab === 'bubbles' ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* Compact Bubble Actions Strip */}
          <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-zinc-800/70 px-2 py-1">
            {uncertainBubbles.length > 0 && onRereadUncertainWithGemini ? (
              <button
                type="button"
                disabled={isRereadingWithGemini}
                onClick={onRereadUncertainWithGemini}
                title="Releer únicamente los globos marcados como dudosos usando Gemini Vision en una sola llamada"
                className="flex min-w-0 flex-1 items-center justify-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-50"
              >
                {isRereadingWithGemini ? (
                  <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                ) : (
                  <Sparkles className="h-3 w-3 shrink-0 text-amber-300" />
                )}
                <span className="truncate">
                  {isRereadingWithGemini
                    ? 'Releyendo dudosos...'
                    : `Releer ${uncertainBubbles.length} dudoso${uncertainBubbles.length === 1 ? '' : 's'}`}
                </span>
              </button>
            ) : (
              <span className="text-[10px] text-zinc-500">
                {renderedBubbles.length === 0
                  ? 'Sin globos en esta página'
                  : `${renderedBubbles.length} globo${renderedBubbles.length === 1 ? '' : 's'} en página`}
              </span>
            )}

            <button
              type="button"
              onClick={onAddQuickBubble}
              title="Añadir globo en el centro"
              className="flex shrink-0 items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[10px] font-medium text-zinc-300 transition hover:border-zinc-700 hover:text-white"
            >
              <Plus className="h-3 w-3" />
              <span>Añadir</span>
            </button>
          </div>

          {/* Compact Scrollable Bubbles List */}
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
            {renderedBubbles.length === 0 ? (
              <div className="rounded-lg border border-dashed border-zinc-800 p-3 text-center text-[11px] text-zinc-500">
                Pulsa <strong className="text-zinc-300">Todo en esta página</strong> o usa{' '}
                <strong className="text-zinc-300">Nuevo Globo (N)</strong> para encerrar texto.
              </div>
            ) : (
              renderedBubbles.map((item, idx) => {
                const bubble: MangaBubble = item.bubble;
                const isSelected = bubble.id === selectedBubbleId;
                const isUncertain = bubble.ocrStatus === 'uncertain';
                const preview =
                  bubble.translatedText.trim() || bubble.sourceText.trim() || '(Vacío)';
                const rowTitle = [
                  `#${idx + 1} · ${item.style.label}`,
                  `${item.layout.lines.length} lín. · ${bubble.shape} · ${item.layout.fontSize}px`,
                  isUncertain
                    ? bubble.ocrUncertainReason ||
                      (bubble.role === 'sfx' ? 'SFX sin aprobar' : 'OCR dudoso')
                    : null,
                ]
                  .filter(Boolean)
                  .join(' — ');

                return (
                  <div
                    key={bubble.id}
                    onClick={() => onSelectBubble(bubble.id)}
                    title={rowTitle}
                    className={`group cursor-pointer rounded-md border px-2 py-1 transition ${
                      isSelected
                        ? 'border-indigo-500/80 bg-indigo-950/40'
                        : isUncertain
                          ? 'border-amber-500/45 bg-amber-950/15 hover:border-amber-400/70'
                          : 'border-zinc-800/80 bg-zinc-900/50 hover:border-zinc-700 hover:bg-zinc-900'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${ROLE_DOT_CLASSES[bubble.role]}`}
                        />
                        <span className="shrink-0 font-mono text-[10px] font-semibold text-zinc-200">
                          #{idx + 1}
                        </span>
                        <span className="truncate text-[10px] text-zinc-400">
                          {item.style.label}
                        </span>
                        {isUncertain && (
                          <span
                            title={
                              bubble.ocrUncertainReason ||
                              (bubble.role === 'sfx' ? 'SFX sin aprobar' : 'OCR dudoso')
                            }
                            className="shrink-0 rounded bg-amber-500/20 px-1 text-[9px] font-medium text-amber-300"
                          >
                            {bubble.role === 'sfx' ? 'SFX?' : 'OCR?'}
                          </span>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <span
                          className={`rounded px-1 font-mono text-[9px] ${
                            item.layout.overflow
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'bg-zinc-800 text-zinc-400'
                          }`}
                        >
                          {item.layout.fontSize}px
                        </span>
                        {item.layout.overflow && (
                          <AlertTriangle
                            className="h-3 w-3 text-rose-400"
                            aria-label="Desbordamiento"
                          />
                        )}
                        <div className="flex items-center gap-0.5 opacity-75 transition group-hover:opacity-100">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleBubbleVisible(bubble.id);
                            }}
                            title={bubble.visible === false ? 'Mostrar' : 'Ocultar'}
                            className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                          >
                            {bubble.visible === false ? (
                              <EyeOff className="h-3 w-3 text-zinc-600" />
                            ) : (
                              <Eye className="h-3 w-3" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleBubbleLocked(bubble.id);
                            }}
                            title={bubble.locked ? 'Desbloquear' : 'Bloquear posición'}
                            className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                          >
                            {bubble.locked ? (
                              <Lock className="h-3 w-3 text-amber-400" />
                            ) : (
                              <Unlock className="h-3 w-3 opacity-55" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteBubble(bubble.id);
                            }}
                            title="Eliminar globo"
                            className="rounded p-0.5 text-zinc-400 hover:bg-rose-950 hover:text-rose-400"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    </div>

                    <p className="mt-0.5 truncate text-[11px] leading-tight text-zinc-300/90">
                      {preview}
                    </p>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* Compact Layer Actions + Active Opacity */}
          <div className="shrink-0 space-y-1.5 border-b border-zinc-800/70 px-2 py-1.5">
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => onAddLayer('brush')}
                title="Añadir nueva capa de Pincel / Redraw"
                className="flex items-center justify-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300 transition hover:bg-emerald-500/20"
              >
                <Plus className="h-3 w-3" />
                <span>Pincel / Redraw</span>
              </button>
              <button
                type="button"
                onClick={() => onAddLayer('free-text')}
                title="Añadir nueva capa de Texto Libre / SFX"
                className="flex items-center justify-center gap-1 rounded border border-pink-500/40 bg-pink-500/10 px-1.5 py-0.5 text-[10px] font-medium text-pink-300 transition hover:bg-pink-500/20"
              >
                <Plus className="h-3 w-3" />
                <span>Texto / SFX</span>
              </button>
            </div>

            {activeLayer && (
              <div
                title={`Opacidad de ${activeLayer.name}`}
                className="flex items-center gap-2 rounded border border-zinc-800/80 bg-zinc-900/60 px-2 py-1"
              >
                <span className="shrink-0 text-[10px] text-zinc-400">Opacidad</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(activeLayer.opacity * 100)}
                  onChange={(e) =>
                    onUpdateLayer(activeLayer.id, { opacity: Number(e.target.value) / 100 })
                  }
                  className="min-w-0 flex-1 accent-indigo-500"
                />
                <span className="w-8 shrink-0 text-right font-mono text-[10px] text-zinc-200">
                  {Math.round(activeLayer.opacity * 100)}%
                </span>
              </div>
            )}
          </div>

          {/* Compact Scrollable Layer Stack (top-most first) */}
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
            {displayLayers.map((layer, revIdx) => {
              const isSelected = layer.id === activeLayerId;
              const isTop = revIdx === 0;
              const isBottom = revIdx === displayLayers.length - 1;

              const shortMeta =
                layer.kind === 'brush'
                  ? `${layer.strokes?.length ?? 0} tr.`
                  : layer.kind === 'inpaint'
                    ? hasInpaintedLayer
                      ? 'Limpia'
                      : 'Vacía'
                    : `${Math.round(layer.opacity * 100)}%`;

              return (
                <div
                  key={layer.id}
                  onClick={() => onSelectLayer(layer.id)}
                  onDoubleClick={() => startRename(layer)}
                  title={`${layer.name} (${Math.round(layer.opacity * 100)}%) · Doble clic para renombrar`}
                  className={`group flex cursor-pointer items-center justify-between gap-1 rounded-md border px-2 py-1 transition ${
                    isSelected
                      ? 'border-indigo-500/80 bg-indigo-950/35 text-zinc-100'
                      : layer.visible
                        ? 'border-zinc-800/80 bg-zinc-900/60 text-zinc-200 hover:border-zinc-700'
                        : 'border-transparent bg-zinc-900/20 text-zinc-500'
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <LayerKindIcon kind={layer.kind} />
                    {renamingId === layer.id ? (
                      <input
                        autoFocus
                        type="text"
                        value={renameDraft}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={commitRename}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitRename();
                          if (e.key === 'Escape') setRenamingId(null);
                        }}
                        className="min-w-0 flex-1 rounded border border-indigo-500 bg-zinc-950 px-1 py-0.5 text-[11px] text-white outline-none"
                      />
                    ) : (
                      <span className="truncate text-[11px] font-medium">{layer.name}</span>
                    )}
                    <span className="shrink-0 font-mono text-[9px] text-zinc-500">{shortMeta}</span>
                  </div>

                  {/* Reorder / Lock / Visibility / Delete controls */}
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      disabled={isTop}
                      onClick={(e) => {
                        e.stopPropagation();
                        onMoveLayer(layer.id, 'up');
                      }}
                      title="Subir capa"
                      className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-25"
                    >
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={isBottom}
                      onClick={(e) => {
                        e.stopPropagation();
                        onMoveLayer(layer.id, 'down');
                      }}
                      title="Bajar capa"
                      className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-25"
                    >
                      <ArrowDown className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateLayer(layer.id, { locked: !layer.locked });
                      }}
                      title={layer.locked ? 'Desbloquear capa' : 'Bloquear capa'}
                      className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                    >
                      {layer.locked ? (
                        <Lock className="h-3 w-3 text-amber-400" />
                      ) : (
                        <Unlock className="h-3 w-3 opacity-55" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateLayer(layer.id, { visible: !layer.visible });
                      }}
                      title={layer.visible ? 'Ocultar capa' : 'Mostrar capa'}
                      className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                    >
                      {layer.visible ? (
                        <Eye className="h-3 w-3 text-indigo-400" />
                      ) : (
                        <EyeOff className="h-3 w-3 text-zinc-600" />
                      )}
                    </button>
                    {!layer.builtIn && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteLayer(layer.id);
                        }}
                        title="Eliminar capa personalizada"
                        className="rounded p-0.5 text-zinc-500 hover:bg-rose-950 hover:text-rose-400"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );

  if (embedded) {
    return <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{body}</div>;
  }

  return (
    <aside className="flex w-72 shrink-0 flex-col border-l border-zinc-800 bg-zinc-950/90">
      {body}
    </aside>
  );
}
