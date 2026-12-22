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

interface LayersPanelProps {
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
}

function LayerKindIcon({ kind }: { kind: CanvasLayer['kind'] }) {
  if (kind === 'brush') return <Paintbrush className="h-3 w-3 text-emerald-400" />;
  if (kind === 'free-text') return <Type className="h-3 w-3 text-pink-400" />;
  if (kind === 'typesetting') return <MessageSquareText className="h-3 w-3 text-indigo-400" />;
  if (kind === 'inpaint') return <Sparkles className="h-3 w-3 text-amber-400" />;
  if (kind === 'base') return <ImageIcon className="h-3 w-3 text-zinc-400" />;
  return <Layers className="h-3 w-3 text-sky-400" />;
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
}: LayersPanelProps) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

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

  return (
    <aside className="flex w-68 shrink-0 flex-col border-r border-zinc-800 bg-zinc-950/90">
      {/* Dynamic Graphic-Editor Layers Section */}
      <div className="flex max-h-[52%] flex-col border-b border-zinc-800 p-3">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
            <Layers className="h-3.5 w-3.5" />
            <span>Capas del Lienzo</span>
          </div>
          <span className="font-mono text-[10px] text-zinc-500">{layers.length}</span>
        </div>

        {/* Add Custom Layers Buttons */}
        <div className="mb-2 grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => onAddLayer('brush')}
            title="Añadir nueva capa de Pincel / Redraw"
            className="flex items-center justify-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-1 text-[10px] font-medium text-emerald-300 transition hover:bg-emerald-500/20"
          >
            <Plus className="h-3 w-3" />
            <span>Pincel / Redraw</span>
          </button>
          <button
            type="button"
            onClick={() => onAddLayer('free-text')}
            title="Añadir nueva capa de Texto Libre / SFX"
            className="flex items-center justify-center gap-1 rounded border border-pink-500/40 bg-pink-500/10 px-1.5 py-1 text-[10px] font-medium text-pink-300 transition hover:bg-pink-500/20"
          >
            <Plus className="h-3 w-3" />
            <span>Texto / SFX</span>
          </button>
        </div>

        {/* Active Layer Opacity Slider */}
        {activeLayer && (
          <div className="mb-2 rounded-md border border-zinc-800/90 bg-zinc-900/60 px-2 py-1.5">
            <div className="flex items-center justify-between text-[10px] text-zinc-400">
              <span className="truncate">
                Opacidad: <strong className="text-zinc-200">{activeLayer.name}</strong>
              </span>
              <span className="font-mono text-zinc-200">
                {Math.round(activeLayer.opacity * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(activeLayer.opacity * 100)}
              onChange={(e) =>
                onUpdateLayer(activeLayer.id, { opacity: Number(e.target.value) / 100 })
              }
              className="mt-1 w-full accent-indigo-500"
            />
          </div>
        )}

        {/* Layer Stack List (top-most first) */}
        <div className="flex-1 space-y-1 overflow-y-auto pr-0.5">
          {displayLayers.map((layer, revIdx) => {
            const isSelected = layer.id === activeLayerId;
            const isTop = revIdx === 0;
            const isBottom = revIdx === displayLayers.length - 1;

            const subtitle =
              layer.kind === 'brush'
                ? `${layer.strokes?.length ?? 0} trazos · ${Math.round(layer.opacity * 100)}%`
                : layer.kind === 'inpaint'
                  ? hasInpaintedLayer
                    ? `Limpia · ${Math.round(layer.opacity * 100)}%`
                    : 'Sin inpaint aún'
                  : layer.kind === 'free-text'
                    ? `Capa SFX/Texto · ${Math.round(layer.opacity * 100)}%`
                    : `${Math.round(layer.opacity * 100)}%`;

            return (
              <div
                key={layer.id}
                onClick={() => onSelectLayer(layer.id)}
                onDoubleClick={() => startRename(layer)}
                title="Doble clic para renombrar capa"
                className={`group flex cursor-pointer items-center justify-between gap-1 rounded-md border px-2 py-1.5 transition ${
                  isSelected
                    ? 'border-indigo-500/80 bg-indigo-950/35 text-zinc-100'
                    : layer.visible
                      ? 'border-zinc-800/80 bg-zinc-900/60 text-zinc-200 hover:border-zinc-700'
                      : 'border-transparent bg-zinc-900/20 text-zinc-500'
                }`}
              >
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <LayerKindIcon kind={layer.kind} />
                  <div className="min-w-0 flex-1">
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
                        className="w-full rounded border border-indigo-500 bg-zinc-950 px-1 py-0.5 text-[11px] text-white outline-none"
                      />
                    ) : (
                      <div className="truncate text-[11px] font-medium">{layer.name}</div>
                    )}
                    <div className="truncate text-[9px] text-zinc-500">{subtitle}</div>
                  </div>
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

      {/* Bubbles list */}
      <div className="flex min-h-0 flex-1 flex-col p-3">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
            <MessageSquareText className="h-3.5 w-3.5" />
            <span>Globos ({renderedBubbles.length})</span>
          </div>
          <button
            type="button"
            onClick={onAddQuickBubble}
            title="Añadir globo en el centro"
            className="flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[11px] text-zinc-300 transition hover:border-zinc-700 hover:text-white"
          >
            <Plus className="h-3 w-3" />
            <span>Añadir</span>
          </button>
        </div>

        {uncertainBubbles.length > 0 && onRereadUncertainWithGemini && (
          <button
            type="button"
            disabled={isRereadingWithGemini}
            onClick={onRereadUncertainWithGemini}
            title="Releer únicamente los globos marcados como dudosos usando Gemini Vision en una sola llamada"
            className="mb-2 flex w-full items-center justify-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[11px] font-medium text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-50"
          >
            {isRereadingWithGemini ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5 text-amber-300" />
            )}
            <span>
              {isRereadingWithGemini
                ? 'Releyendo dudosos con Gemini...'
                : `Releer ${uncertainBubbles.length} dudoso${uncertainBubbles.length === 1 ? '' : 's'} con Gemini`}
            </span>
          </button>
        )}

        <div className="flex-1 space-y-1.5 overflow-y-auto pr-0.5">
          {renderedBubbles.length === 0 ? (
            <div className="rounded-lg border border-dashed border-zinc-800 p-4 text-center text-xs text-zinc-500">
              Pulsa <strong className="text-zinc-300">Pipeline IA</strong> o usa{' '}
              <strong className="text-zinc-300">Nuevo Globo (N)</strong> para encerrar y maquetar
              texto.
            </div>
          ) : (
            renderedBubbles.map((item, idx) => {
              const bubble: MangaBubble = item.bubble;
              const isSelected = bubble.id === selectedBubbleId;
              const isUncertain = bubble.ocrStatus === 'uncertain';
              const preview = bubble.translatedText.trim() || bubble.sourceText.trim() || '(Vacío)';

              return (
                <div
                  key={bubble.id}
                  onClick={() => onSelectBubble(bubble.id)}
                  className={`group cursor-pointer rounded-md border p-2 transition ${
                    isSelected
                      ? 'border-indigo-500/80 bg-indigo-950/35'
                      : isUncertain
                        ? 'border-amber-500/45 bg-amber-950/15 hover:border-amber-400/70'
                        : 'border-zinc-800/80 bg-zinc-900/50 hover:border-zinc-700 hover:bg-zinc-900'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`h-2 w-2 rounded-full ${ROLE_DOT_CLASSES[bubble.role]}`}
                      />
                      <span className="text-[11px] font-semibold text-zinc-200">
                        #{idx + 1} · {item.style.label}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <span
                        className={`rounded px-1 py-0.5 font-mono text-[10px] ${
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
                    </div>
                  </div>

                  <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-zinc-400">
                    {preview}
                  </p>

                  {isUncertain && (
                    <div
                      title={bubble.ocrUncertainReason || 'Lectura OCR dudosa'}
                      className="mt-1 flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-300"
                    >
                      <AlertTriangle className="h-3 w-3 shrink-0 text-amber-400" />
                      <span className="truncate">
                        {bubble.role === 'sfx' ? 'SFX sin aprobar' : 'OCR dudoso'}
                      </span>
                    </div>
                  )}

                  <div className="mt-1.5 flex items-center justify-between border-t border-zinc-800/60 pt-1">
                    <span className="text-[10px] text-zinc-500">
                      {item.layout.lines.length} lín. · {bubble.shape}
                    </span>
                    <div className="flex items-center gap-1 opacity-70 transition group-hover:opacity-100">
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
                          <EyeOff className="h-3 w-3" />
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
                          <Unlock className="h-3 w-3" />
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
              );
            })
          )}
        </div>
      </div>
    </aside>
  );
}
