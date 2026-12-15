import { useMemo, useState } from 'react';
import {
  Check,
  CloudUpload,
  Copy,
  Download,
  KeyRound,
  Link2,
  Share2,
  ShieldAlert,
  Terminal,
  Upload,
  X,
} from 'lucide-react';
import type { ProjectProfile } from '../core/types/project-profile';
import type { AIPipelineConfig } from '../services/ai-pipeline';
import {
  buildTesterSharePayload,
  downloadTesterKeyFile,
  encodeTesterShareUrl,
} from '../services/tester-share';

interface ShareTesterModalProps {
  open: boolean;
  config: AIPipelineConfig;
  activeProfile: ProjectProfile;
  onClose: () => void;
  onChangeConfig: (patch: Partial<AIPipelineConfig>) => void;
  onImportTesterFile: (file: File) => void;
}

export function ShareTesterModal({
  open,
  config,
  activeProfile,
  onClose,
  onChangeConfig,
  onImportTesterFile,
}: ShareTesterModalProps) {
  const [includeNvidiaKey, setIncludeNvidiaKey] = useState(() => Boolean(config.nvidiaApiKey));
  const [includeGeminiKey, setIncludeGeminiKey] = useState(() => Boolean(config.geminiApiKey));
  const [includeProfile, setIncludeProfile] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const sharePayload = useMemo(
    () =>
      buildTesterSharePayload(config, {
        includeGeminiKey,
        includeNvidiaKey,
        includeProfile,
        activeProfile,
      }),
    [config, includeGeminiKey, includeNvidiaKey, includeProfile, activeProfile],
  );

  const shareUrl = useMemo(() => encodeTesterShareUrl(sharePayload), [sharePayload]);

  if (!open) return null;

  const currentPort =
    typeof window !== 'undefined' && window.location.port ? window.location.port : '5186';
  const cloudflaredCmd = `npx cloudflared tunnel --url http://localhost:${currentPort}`;
  const localtunnelCmd = `npx localtunnel --port ${currentPort}`;

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 2200);
    } catch {
      // Fallback ignored
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-zinc-800 bg-zinc-950 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <Share2 className="h-4 w-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              Paquete Tester · Compartir Acceso Rápido y Deploy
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

        <div className="space-y-4 overflow-y-auto p-4">
          {/* Section 1: Instant #tester=... link & .mtyper-key.json */}
          <div className="space-y-3 rounded-lg border border-indigo-500/30 bg-indigo-950/15 p-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
                <Link2 className="h-4 w-4 text-indigo-400" />
                <span>1. Enlace de Auto-Configuración (#tester=...) o Archivo Clave</span>
              </div>
              <label className="flex cursor-pointer items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800">
                <Upload className="h-3 w-3 text-amber-400" />
                <span>Cargar .mtyper-key.json</span>
                <input
                  type="file"
                  accept=".mtyper-key.json,application/json,.json"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      onImportTesterFile(file);
                      onClose();
                    }
                    e.target.value = '';
                  }}
                />
              </label>
            </div>

            <p className="text-[11px] leading-relaxed text-zinc-400">
              Al abrir el enlace generado (o arrastrar el archivo{' '}
              <code className="text-zinc-200">.mtyper-key.json</code> sobre el lienzo), la app
              guarda automáticamente la API Key, modelo, idiomas y perfil en el navegador del tester
              y limpia el hash de la URL al instante.
            </p>

            {/* Inclusion checkboxes */}
            <div className="flex flex-wrap gap-3 text-xs text-zinc-300">
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={includeNvidiaKey}
                  onChange={(e) => setIncludeNvidiaKey(e.target.checked)}
                  className="accent-indigo-500"
                />
                <span>
                  NVIDIA Key {config.nvidiaApiKey ? '(lista)' : '(vacía)'}
                </span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={includeGeminiKey}
                  onChange={(e) => setIncludeGeminiKey(e.target.checked)}
                  className="accent-indigo-500"
                />
                <span>
                  Gemini Key {config.geminiApiKey ? '(lista)' : '(vacía)'}
                </span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={includeProfile}
                  onChange={(e) => setIncludeProfile(e.target.checked)}
                  className="accent-indigo-500"
                />
                <span>Perfil activo ({activeProfile.name}) + glosario</span>
              </label>
            </div>

            {/* Generated URL + Copy / Download buttons */}
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={shareUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="min-w-0 flex-1 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-[11px] text-indigo-300 outline-none"
              />
              <button
                type="button"
                onClick={() => void copyText('share-url', shareUrl)}
                className="flex shrink-0 items-center gap-1.5 rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500"
              >
                {copiedId === 'share-url' ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copiedId === 'share-url' ? 'Copiado' : 'Copiar Enlace'}</span>
              </button>
              <button
                type="button"
                onClick={() => downloadTesterKeyFile(sharePayload)}
                title="Descargar archivo tester-config.mtyper-key.json"
                className="flex shrink-0 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800"
              >
                <Download className="h-3.5 w-3.5 text-emerald-400" />
                <span>.mtyper-key.json</span>
              </button>
            </div>

            {(includeNvidiaKey || includeGeminiKey) && (
              <div className="flex items-start gap-1.5 rounded-md border border-amber-500/25 bg-amber-950/20 px-2.5 py-1.5 text-[10px] text-amber-200/90">
                <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>
                  Comparte este enlace o archivo únicamente con testers de confianza: contiene tus
                  claves API en base64 para acceso directo.
                </span>
              </div>
            )}
          </div>

          {/* Section 2: Tunnel & Portable Build (dist/ + Optional Production Proxy) */}
          <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-900/40 p-3.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
              <Terminal className="h-4 w-4 text-emerald-400" />
              <span>2. Compartir tu Servidor Local (Túnel Temporal) o Build Portable</span>
            </div>

            {/* Instant tunnels */}
            <div className="space-y-2">
              <div className="text-[11px] font-medium text-zinc-400">
                Opción A — Túnel HTTPS instantáneo (mantiene el proxy{' '}
                <code className="text-lime-300">/nvidia-api</code> funcionando sin CORS):
              </div>

              {[
                { id: 'cf-tunnel', label: 'Cloudflare Quick Tunnel (Recomendado)', cmd: cloudflaredCmd },
                { id: 'lt-tunnel', label: 'Localtunnel', cmd: localtunnelCmd },
              ].map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5"
                >
                  <div className="min-w-0">
                    <div className="text-[10px] text-zinc-500">{item.label}</div>
                    <code className="block truncate font-mono text-[11px] text-emerald-300">
                      {item.cmd}
                    </code>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyText(item.id, item.cmd)}
                    className="flex shrink-0 items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-[10px] text-zinc-300 hover:bg-zinc-800"
                  >
                    {copiedId === item.id ? (
                      <Check className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>{copiedId === item.id ? 'Copiado' : 'Copiar'}</span>
                  </button>
                </div>
              ))}
            </div>

            {/* Static build / Cloudflare Pages + optional Production NVIDIA proxy */}
            <div className="space-y-2 border-t border-zinc-800 pt-3">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
                <CloudUpload className="h-3.5 w-3.5 text-sky-400" />
                <span>Opción B — Build Portable (`npm run build` → subir `dist/` a Cloudflare Pages)</span>
              </div>
              <p className="text-[10px] leading-relaxed text-zinc-400">
                Ejecuta <code className="text-zinc-200">npm run deploy:cf</code> para publicar{' '}
                <code className="text-zinc-200">dist/</code> + la Pages Function{' '}
                <code className="text-lime-300">functions/nvidia-api/[[path]].ts</code> en
                Cloudflare Pages con proxy CORS nativo en <code className="text-zinc-200">/nvidia-api</code>.
                Solo necesitas rellenar el campo siguiente si usas otro hosting estático sin Functions:
              </p>

              <label className="block space-y-1">
                <span className="flex items-center gap-1 text-[11px] text-zinc-400">
                  <KeyRound className="h-3 w-3 text-lime-400" />
                  <span>Proxy NVIDIA NIM para producción (opcional, por defecto `/nvidia-api`)</span>
                </span>
                <input
                  type="text"
                  value={config.nvidiaProxyUrl ?? ''}
                  onChange={(e) => onChangeConfig({ nvidiaProxyUrl: e.target.value })}
                  placeholder="Ej. https://tu-proxy.workers.dev/nvidia-api (vacío = /nvidia-api local)"
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-lime-500"
                />
              </label>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
