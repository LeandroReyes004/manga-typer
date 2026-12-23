import type { ComponentType } from 'react';
import { Hand, MousePointer2, Paintbrush, Pipette, SquarePlus, Stamp } from 'lucide-react';
import type { CanvasToolMode } from '../core/drivers/render-driver';

interface ToolsSidebarProps {
  toolMode: CanvasToolMode;
  onChangeToolMode: (mode: CanvasToolMode) => void;
}

interface ToolItem {
  mode: CanvasToolMode;
  label: string;
  shortcut: string;
  description: string;
  activeClass: string;
  Icon: ComponentType<{ className?: string }>;
}

const TOOL_ITEMS: ToolItem[] = [
  {
    mode: 'select',
    label: 'Seleccionar',
    shortcut: 'V',
    description: 'Seleccionar, mover y redimensionar globos (V)',
    activeClass: 'border-zinc-500/80 bg-zinc-800 text-white shadow-xs',
    Icon: MousePointer2,
  },
  {
    mode: 'draw-bubble',
    label: 'Nuevo Globo',
    shortcut: 'N',
    description: 'Dibujar múltiples globos seguidos (N)',
    activeClass: 'border-indigo-500/70 bg-indigo-600/25 text-indigo-100 shadow-xs',
    Icon: SquarePlus,
  },
  {
    mode: 'brush',
    label: 'Pincel',
    shortcut: 'P',
    description: 'Pincel manual de limpieza (P)',
    activeClass: 'border-emerald-500/70 bg-emerald-600/25 text-emerald-100 shadow-xs',
    Icon: Paintbrush,
  },
  {
    mode: 'clone',
    label: 'Clonar',
    shortcut: 'S',
    description: 'Tampón de clonar (S · Alt+clic fija origen)',
    activeClass: 'border-cyan-500/70 bg-cyan-600/25 text-cyan-100 shadow-xs',
    Icon: Stamp,
  },
  {
    mode: 'eyedropper',
    label: 'Cuentagotas',
    shortcut: 'I',
    description: 'Capturar color exacto de la página (I)',
    activeClass: 'border-amber-500/70 bg-amber-500/25 text-amber-100 shadow-xs',
    Icon: Pipette,
  },
  {
    mode: 'pan',
    label: 'Mover',
    shortcut: 'H',
    description: 'Mover el lienzo (H · o mantén Space / Rueda)',
    activeClass: 'border-zinc-500/80 bg-zinc-800 text-white shadow-xs',
    Icon: Hand,
  },
];

export function ToolsSidebar({ toolMode, onChangeToolMode }: ToolsSidebarProps) {
  return (
    <nav
      aria-label="Herramientas del lienzo"
      className="flex w-13 shrink-0 flex-col items-center gap-1.5 border-r border-zinc-800 bg-zinc-950/95 py-2"
    >
      {TOOL_ITEMS.map(({ mode, label, shortcut, description, activeClass, Icon }) => {
        const isActive = toolMode === mode;
        return (
          <button
            key={mode}
            type="button"
            onClick={() => onChangeToolMode(mode)}
            title={description}
            aria-label={`${label} (${shortcut})`}
            aria-pressed={isActive}
            className={`relative flex h-10 w-10 items-center justify-center rounded-lg border transition ${
              isActive
                ? activeClass
                : 'border-transparent text-zinc-400 hover:border-zinc-800 hover:bg-zinc-900 hover:text-zinc-100'
            }`}
          >
            <Icon className="h-4.5 w-4.5" />
            <span
              className={`pointer-events-none absolute right-1 bottom-0.5 font-mono text-[8px] font-semibold ${
                isActive ? 'opacity-90' : 'text-zinc-500'
              }`}
            >
              {shortcut}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
