import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Layers,
  MessageSquareText,
  PanelRightClose,
  PanelRightOpen,
  Sliders,
} from 'lucide-react';
import {
  DEFAULT_INSPECTOR_OPEN_SECTIONS,
  InspectorPanel,
  type InspectorOpenSections,
  type InspectorPanelProps,
  type InspectorSectionKey,
} from './InspectorPanel';
import { LayersPanel, type BottomDockTab, type LayersPanelProps } from './LayersPanel';

interface RightDockPanelProps {
  inspectorProps: Omit<
    InspectorPanelProps,
    'activeTab' | 'onChangeTab' | 'openSections' | 'onToggleSection' | 'embedded'
  >;
  layersProps: Omit<LayersPanelProps, 'activeTab' | 'onChangeTab' | 'embedded'>;
}

export function RightDockPanel({ inspectorProps, layersProps }: RightDockPanelProps) {
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [propertiesOpen, setPropertiesOpen] = useState(true);
  const [bottomOpen, setBottomOpen] = useState(true);

  const [inspectorTab, setInspectorTab] = useState<'bubble' | 'profile'>('bubble');
  const [openSections, setOpenSections] = useState<InspectorOpenSections>(
    DEFAULT_INSPECTOR_OPEN_SECTIONS,
  );
  const [bottomTab, setBottomTab] = useState<BottomDockTab>('bubbles');

  const handleToggleSection = (key: InspectorSectionKey) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const bubbleCount = layersProps.renderedBubbles.length;
  const layerCount = layersProps.layers.length;

  if (dockCollapsed) {
    return (
      <aside className="flex w-9 shrink-0 flex-col items-center gap-1.5 border-l border-zinc-800 bg-zinc-950/95 py-2">
        <button
          type="button"
          onClick={() => setDockCollapsed(false)}
          title="Expandir panel derecho"
          className="rounded-md p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
        >
          <PanelRightOpen className="h-4 w-4" />
        </button>

        <div className="h-px w-5 bg-zinc-800" />

        <button
          type="button"
          onClick={() => {
            setDockCollapsed(false);
            setPropertiesOpen(true);
            setInspectorTab('bubble');
          }}
          title="Abrir Propiedades"
          className="rounded-md p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-indigo-300"
        >
          <Sliders className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={() => {
            setDockCollapsed(false);
            setBottomOpen(true);
            setBottomTab('bubbles');
          }}
          title={`Abrir Globos (${bubbleCount})`}
          className="relative rounded-md p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-indigo-300"
        >
          <MessageSquareText className="h-4 w-4" />
          {bubbleCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 rounded-full bg-indigo-600 px-1 font-mono text-[8px] font-bold text-white">
              {bubbleCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            setDockCollapsed(false);
            setBottomOpen(true);
            setBottomTab('layers');
          }}
          title={`Abrir Capas (${layerCount})`}
          className="rounded-md p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-indigo-300"
        >
          <Layers className="h-4 w-4" />
        </button>
      </aside>
    );
  }

  return (
    <aside className="flex min-h-0 w-80 shrink-0 flex-col overflow-hidden border-l border-zinc-800 bg-zinc-950/95">
      {/* Top Pane: Propiedades (Globo Activo / Perfil y Fuentes) */}
      <section
        className={`flex flex-col overflow-hidden ${
          propertiesOpen ? (bottomOpen ? 'min-h-0 flex-[3]' : 'min-h-0 flex-1') : 'shrink-0'
        }`}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-zinc-800 bg-zinc-900/60 px-2 py-1">
          <button
            type="button"
            onClick={() => setPropertiesOpen((v) => !v)}
            title={propertiesOpen ? 'Plegar Propiedades' : 'Desplegar Propiedades'}
            className="flex min-w-0 flex-1 items-center gap-1 text-left text-[11px] font-semibold tracking-wider text-zinc-300 uppercase hover:text-white"
          >
            {propertiesOpen ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
            )}
            <Sliders className="h-3 w-3 shrink-0 text-indigo-400" />
            <span className="truncate">Propiedades</span>
          </button>

          <button
            type="button"
            onClick={() => setDockCollapsed(true)}
            title="Ocultar panel derecho"
            className="rounded p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
          >
            <PanelRightClose className="h-3.5 w-3.5" />
          </button>
        </div>

        {propertiesOpen && (
          <InspectorPanel
            {...inspectorProps}
            embedded
            activeTab={inspectorTab}
            onChangeTab={setInspectorTab}
            openSections={openSections}
            onToggleSection={handleToggleSection}
          />
        )}
      </section>

      {/* Bottom Pane: Globos / Capas Tabs */}
      <section
        className={`flex flex-col overflow-hidden border-t border-zinc-800 ${
          bottomOpen ? (propertiesOpen ? 'min-h-0 flex-[2]' : 'min-h-0 flex-1') : 'shrink-0'
        }`}
      >
        <div className="flex shrink-0 items-center justify-between gap-1 border-b border-zinc-800 bg-zinc-900/60 px-1.5 py-1">
          <button
            type="button"
            onClick={() => setBottomOpen((v) => !v)}
            title={bottomOpen ? 'Plegar Globos y Capas' : 'Desplegar Globos y Capas'}
            className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            {bottomOpen ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
          </button>

          <div className="flex flex-1 items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setBottomTab('bubbles');
                if (!bottomOpen) setBottomOpen(true);
              }}
              className={`flex flex-1 items-center justify-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition ${
                bottomTab === 'bubbles' && bottomOpen
                  ? 'bg-zinc-800 text-white'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <MessageSquareText className="h-3 w-3" />
              <span>Globos ({bubbleCount})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setBottomTab('layers');
                if (!bottomOpen) setBottomOpen(true);
              }}
              className={`flex flex-1 items-center justify-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition ${
                bottomTab === 'layers' && bottomOpen
                  ? 'bg-zinc-800 text-white'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Layers className="h-3 w-3" />
              <span>Capas ({layerCount})</span>
            </button>
          </div>
        </div>

        {bottomOpen && (
          <LayersPanel
            {...layersProps}
            embedded
            activeTab={bottomTab}
            onChangeTab={setBottomTab}
          />
        )}
      </section>
    </aside>
  );
}
