import { useEffect, useState, type ReactNode } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Cpu,
  Eraser,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Languages,
  Loader2,
  Play,
  RefreshCw,
  ScanEye,
  ScanText,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import {
  checkBackendHealth,
  formatGlossaryToText,
  parseGlossaryText,
  type AIPipelineConfig,
  type BackendHealthStatus,
  type CloudApiProvider,
  type LocalCleanerEngine,
  type NvidiaModelId,
  type PipelineProgressEvent,
  type SourceLanguageOption,
  type TargetLanguageOption,
} from '../services/ai-pipeline';
import {
  GEMINI_MODEL,
  SOURCE_LANGUAGE_LABELS,
  TARGET_LANGUAGE_LABELS,
} from '../services/gemini-text-translator';
import {
  localInpaintService,
  type InpaintCacheInfo,
} from '../services/local-inpaint-service';
import { localOcrService } from '../services/local-ocr-service';
import { isNativeDetectorOcrAvailable } from '../services/native-detector-ocr-service';
import {
  DEFAULT_NVIDIA_TEXT_MODEL,
  DEFAULT_NVIDIA_VISION_MODEL,
  NVIDIA_MODEL_LABELS,
  testNvidiaModelSpeed,
  type NvidiaSpeedTestResult,
} from '../services/nvidia-nim-client';

interface AIPipelineModalProps {
  open: boolean;
  config: AIPipelineConfig;
  glossary: Record<string, string>;
  seriesTitle: string;
  pipelineProgress: PipelineProgressEvent | null;
  onClose: () => void;
  onChangeConfig: (patch: Partial<AIPipelineConfig>) => void;
  onUpdateGlossary: (glossary: Record<string, string>) => void;
  onRunStage: (stage: 'ocr' | 'inpaint' | 'translate') => void;
  onRunAutoDetect?: () => Promise<void>;
  onRunFullPipeline: () => Promise<void>;
}

const SOURCE_OPTIONS: SourceLanguageOption[] = ['auto', 'ja', 'ko', 'en'];
const TARGET_OPTIONS: TargetLanguageOption[] = ['es-neutral', 'es-es', 'en'];
const NVIDIA_MODELS: NvidiaModelId[] = [
  DEFAULT_NVIDIA_VISION_MODEL,
  DEFAULT_NVIDIA_TEXT_MODEL,
];

const PIPELINE_STEPS: Array<{ id: 'ocr' | 'inpaint' | 'translate'; label: string }> = [
  { id: 'ocr', label: '1. OCR' },
  { id: 'inpaint', label: '2. Limpieza' },
  { id: 'translate', label: '3. Traducción' },
];

export function AIPipelineModal({
  open,
  config,
  glossary,
  seriesTitle,
  pipelineProgress,
  onClose,
  onChangeConfig,
  onUpdateGlossary,
  onRunStage,
  onRunAutoDetect,
  onRunFullPipeline,
}: AIPipelineModalProps) {
  const nativeDetectorReady = isNativeDetectorOcrAvailable();
  const [glossaryDraft, setGlossaryDraft] = useState(() => formatGlossaryToText(glossary));
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [showNvidiaKey, setShowNvidiaKey] = useState(false);
  const [health, setHealth] = useState<BackendHealthStatus | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [testingNvidia, setTestingNvidia] = useState(false);
  const [nvidiaSpeedResult, setNvidiaSpeedResult] = useState<NvidiaSpeedTestResult | null>(null);
  const [workerWarm, setWorkerWarm] = useState(false);
  const [inpaintWorkerWarm, setInpaintWorkerWarm] = useState(false);
  const [cleanerCache, setCleanerCache] = useState<InpaintCacheInfo>({
    lamaMangaFp16Cached: false,
    aotMangaCached: false,
    lamaMangaInt8Cached: false,
  });

  const isBusy = pipelineProgress !== null;

  useEffect(() => {
    if (open) {
      setGlossaryDraft(formatGlossaryToText(glossary));
      setWorkerWarm(localOcrService.isActive());
      setInpaintWorkerWarm(localInpaintService.isActive());
      void localInpaintService.checkCachedModels().then(setCleanerCache);
    }
  }, [open, glossary]);

  const runHealthCheck = async (url = config.serverUrl) => {
    setCheckingHealth(true);
    const result = await checkBackendHealth(url);
    setHealth(result);
    setCheckingHealth(false);
  };

  useEffect(() => {
    if (open && config.mode === 'backend-server') {
      void runHealthCheck(config.serverUrl);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, config.mode]);

  if (!open) return null;

  const parsedCount = Object.keys(parseGlossaryText(glossaryDraft)).length;

  const commitGlossary = () => {
    onUpdateGlossary(parseGlossaryText(glossaryDraft));
  };

  const handleClose = () => {
    commitGlossary();
    localOcrService.terminate();
    setWorkerWarm(false);
    onClose();
  };

  const handleTestNvidiaSpeed = async () => {
    setTestingNvidia(true);
    setNvidiaSpeedResult(null);
    const task =
      config.hybridOcrEngine === 'gemini-vision-crops' ? 'vision' : 'text';
    const result = await testNvidiaModelSpeed({
      apiKey: config.nvidiaApiKey,
      model: config.nvidiaModel,
      customModel: config.nvidiaCustomModel,
      task,
      proxyUrl: config.nvidiaProxyUrl,
    });
    setNvidiaSpeedResult(result);
    setTestingNvidia(false);
  };

  const handleReleaseWorker = () => {
    localOcrService.terminate(true);
    localInpaintService.terminate(true);
    setWorkerWarm(false);
    setInpaintWorkerWarm(false);
  };

  const handleClearCleanerCache = async () => {
    await localInpaintService.clearCachedModels();
    setInpaintWorkerWarm(false);
    setCleanerCache({
      lamaMangaFp16Cached: false,
      aotMangaCached: false,
      lamaMangaInt8Cached: false,
    });
  };

  const handleRunFullFromModal = async () => {
    commitGlossary();
    await onRunFullPipeline();
  };

  const stageIndex =
    pipelineProgress?.stage === 'ocr'
      ? 0
      : pipelineProgress?.stage === 'inpaint'
        ? 1
        : pipelineProgress?.stage === 'translate'
          ? 2
          : pipelineProgress?.stage === 'complete'
            ? 3
            : -1;

  const showGeminiSection =
    config.cloudProvider === 'gemini' || config.cloudProvider === 'auto-fallback';
  const showNvidiaSection =
    config.cloudProvider === 'nvidia' || config.cloudProvider === 'auto-fallback';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="w-full max-w-2xl rounded-xl border border-zinc-800 bg-zinc-950 shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              Pipeline IA · Gemini, NVIDIA NIM y Glosario
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[85vh] space-y-4 overflow-y-auto p-4">
          {/* 3-Mode Selector */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => onChangeConfig({ mode: 'browser-hybrid' })}
              className={`relative rounded-lg border p-2.5 text-left transition ${
                config.mode === 'browser-hybrid'
                  ? 'border-indigo-500 bg-indigo-950/45 text-zinc-100'
                  : 'border-zinc-800 bg-zinc-900/50 text-zinc-400 hover:border-zinc-700'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="flex items-center gap-1.5 text-xs font-semibold">
                  <Globe className="h-3.5 w-3.5 text-indigo-400" />
                  <span>Híbrido Sin Python</span>
                </span>
                <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                  Rec.
                </span>
              </div>
              <div className="mt-1 text-[10px] leading-snug text-zinc-400">
                OCR local / Vision Recortes + Auto-limpieza Canvas + Gemini / NVIDIA NIM.
              </div>
            </button>

            <button
              type="button"
              onClick={() => onChangeConfig({ mode: 'backend-server' })}
              className={`rounded-lg border p-2.5 text-left transition ${
                config.mode === 'backend-server'
                  ? 'border-indigo-500 bg-indigo-950/45 text-zinc-100'
                  : 'border-zinc-800 bg-zinc-900/50 text-zinc-400 hover:border-zinc-700'
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Server className="h-3.5 w-3.5 text-sky-400" />
                <span>Servidor IA Local</span>
              </div>
              <div className="mt-1 text-[10px] leading-snug text-zinc-400">
                Backend Python (FastAPI) con `manga-ocr` + `LaMa` en `localhost:8000`.
              </div>
            </button>

            <button
              type="button"
              onClick={() => onChangeConfig({ mode: 'local-demo' })}
              className={`rounded-lg border p-2.5 text-left transition ${
                config.mode === 'local-demo'
                  ? 'border-indigo-500 bg-indigo-950/45 text-zinc-100'
                  : 'border-zinc-800 bg-zinc-900/50 text-zinc-400 hover:border-zinc-700'
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                <span>Demo Offline</span>
              </div>
              <div className="mt-1 text-[10px] leading-snug text-zinc-400">
                Simulación instantánea sin internet, sin API Key ni modelos pesados.
              </div>
            </button>
          </div>

          {/* Mode 1: Browser Hybrid Settings */}
          {config.mode === 'browser-hybrid' && (
            <div className="space-y-3 rounded-lg border border-indigo-500/30 bg-indigo-950/15 p-3">
              {/* Cloud API Provider Selector: NVIDIA NIM / Google Gemini / Auto-Fallback */}
              <div className="space-y-1.5">
                <span className="text-[11px] font-semibold tracking-wider text-zinc-300 uppercase">
                  Proveedor Cloud API
                </span>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                  {(
                    [
                      {
                        id: 'gemini',
                        label: 'Google Gemini (Rec.)',
                        sub: `${GEMINI_MODEL} · Trabajo real`,
                        icon: <Sparkles className="h-3.5 w-3.5 text-indigo-400" />,
                        activeCls: 'border-indigo-500 bg-indigo-950/60 text-zinc-100',
                      },
                      {
                        id: 'auto-fallback',
                        label: 'Auto-Fallback',
                        sub: 'Gemini + NVIDIA (solo pruebas)',
                        icon: <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />,
                        activeCls: 'border-emerald-500/70 bg-emerald-950/40 text-zinc-100',
                      },
                      {
                        id: 'nvidia',
                        label: 'NVIDIA NIM (Solo pruebas)',
                        sub: 'Endpoint gratuito · No producción',
                        icon: <Zap className="h-3.5 w-3.5 text-amber-400" />,
                        activeCls: 'border-amber-500/70 bg-amber-950/30 text-zinc-100',
                      },
                    ] as Array<{
                      id: CloudApiProvider;
                      label: string;
                      sub: string;
                      icon: ReactNode;
                      activeCls: string;
                    }>
                  ).map((prov) => (
                    <button
                      key={prov.id}
                      type="button"
                      onClick={() => onChangeConfig({ cloudProvider: prov.id })}
                      className={`rounded-md border p-2 text-left transition ${
                        config.cloudProvider === prov.id
                          ? prov.activeCls
                          : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:border-zinc-700'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-xs font-semibold">
                        {prov.icon}
                        <span>{prov.label}</span>
                      </div>
                      <div className="mt-0.5 text-[10px] text-zinc-400">{prov.sub}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* OCR Engine Selector inside Browser Hybrid */}
              <div className="space-y-1.5">
                <span className="text-[11px] font-semibold tracking-wider text-zinc-300 uppercase">
                  Motor de Lectura OCR
                </span>
                <div
                  className={`grid grid-cols-1 gap-2 ${
                    nativeDetectorReady ? 'sm:grid-cols-3' : 'sm:grid-cols-2'
                  }`}
                >
                  {nativeDetectorReady && (
                    <button
                      type="button"
                      onClick={() =>
                        onChangeConfig({
                          hybridOcrEngine: 'rapidocr-native',
                          nvidiaModel: DEFAULT_NVIDIA_TEXT_MODEL,
                        })
                      }
                      className={`rounded-md border p-2 text-left transition ${
                        config.hybridOcrEngine === 'rapidocr-native'
                          ? 'border-sky-500 bg-sky-950/45 text-zinc-100'
                          : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:border-zinc-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="flex items-center gap-1.5 text-xs font-semibold">
                          <Zap className="h-3.5 w-3.5 text-sky-400" />
                          <span>RapidOCR Nativo</span>
                        </span>
                        <span className="rounded bg-sky-500/20 px-1 py-0.5 text-[9px] font-semibold text-sky-300">
                          Rec. C++
                        </span>
                      </div>
                      <p className="mt-0.5 text-[10px] text-zinc-400">
                        PP-OCRv5/v3 local (EN / KO / JA, ~15 MB). Ultra rápido y mucho más preciso que Tesseract.
                      </p>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      onChangeConfig({
                        hybridOcrEngine: 'tesseract-local',
                        nvidiaModel: DEFAULT_NVIDIA_TEXT_MODEL,
                      })
                    }
                    className={`rounded-md border p-2 text-left transition ${
                      config.hybridOcrEngine === 'tesseract-local'
                        ? 'border-indigo-500 bg-indigo-950/60 text-zinc-100'
                        : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold">
                      <ScanText className="h-3.5 w-3.5 text-indigo-400" />
                      <span>Tesseract Local</span>
                    </div>
                    <p className="mt-0.5 text-[10px] text-zinc-400">
                      OCR offline en navegador (Web Worker) con binarización y texto invertido.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onChangeConfig({
                        hybridOcrEngine: 'gemini-vision-crops',
                        nvidiaModel: DEFAULT_NVIDIA_VISION_MODEL,
                      })
                    }
                    className={`rounded-md border p-2 text-left transition ${
                      config.hybridOcrEngine === 'gemini-vision-crops'
                        ? 'border-emerald-500 bg-emerald-950/40 text-zinc-100'
                        : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="flex items-center gap-1.5 text-xs font-semibold">
                        <ScanEye className="h-3.5 w-3.5 text-emerald-400" />
                        <span>Vision Recortes</span>
                      </span>
                      <span className="rounded bg-emerald-500/20 px-1 py-0.5 text-[9px] font-semibold text-emerald-300">
                        Nube
                      </span>
                    </div>
                    <p className="mt-0.5 text-[10px] text-zinc-400">
                      Recortes ≤384px en {GEMINI_MODEL} o NVIDIA Nemotron VL (solo pruebas) en 1 llamada.
                    </p>
                  </button>
                </div>
              </div>

              {/* Explicit Source & Target Languages — ALWAYS visible */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-zinc-300">Idioma Origen</span>
                  <select
                    value={config.sourceLang}
                    onChange={(e) =>
                      onChangeConfig({ sourceLang: e.target.value as SourceLanguageOption })
                    }
                    className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-indigo-500"
                  >
                    {SOURCE_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {SOURCE_LANGUAGE_LABELS[opt]}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-zinc-300">Idioma Destino</span>
                  <select
                    value={config.targetLang}
                    onChange={(e) =>
                      onChangeConfig({ targetLang: e.target.value as TargetLanguageOption })
                    }
                    className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-indigo-500"
                  >
                    {TARGET_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {TARGET_LANGUAGE_LABELS[opt]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Fast Hybrid Suggestion when source language is English */}
              {config.sourceLang === 'en' && config.hybridOcrEngine === 'gemini-vision-crops' && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-500/35 bg-emerald-950/25 px-2.5 py-2 text-[11px] text-emerald-200">
                  <span>
                    <strong>Tip rápido (Inglés):</strong> <strong>Tesseract Local</strong> lee
                    inglés en ~0.4 s sin depender de visión en la nube y solo envía el texto ligero
                    a NVIDIA/Gemini.
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeConfig({
                        hybridOcrEngine: 'tesseract-local',
                        nvidiaModel: DEFAULT_NVIDIA_TEXT_MODEL,
                      })
                    }
                    className="shrink-0 rounded border border-emerald-500/50 bg-emerald-500/20 px-2 py-1 text-[10px] font-semibold text-emerald-100 hover:bg-emerald-500/30"
                  >
                    Usar Tesseract Local
                  </button>
                </div>
              )}

              {/* API Keys & NVIDIA Model Selector */}
              <div className="space-y-2.5">
                {showNvidiaSection && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <label className="block space-y-1">
                        <span className="flex items-center gap-1 text-[11px] font-medium text-lime-300">
                          <KeyRound className="h-3 w-3" />
                          <span>NVIDIA NIM API Key (nvapi-...)</span>
                        </span>
                        <div className="relative">
                          <input
                            type={showNvidiaKey ? 'text' : 'password'}
                            value={config.nvidiaApiKey}
                            onChange={(e) => onChangeConfig({ nvidiaApiKey: e.target.value })}
                            placeholder="nvapi-..."
                            className="w-full rounded-md border border-zinc-800 bg-zinc-950 py-1.5 pr-8 pl-2.5 font-mono text-xs text-zinc-100 outline-none focus:border-lime-500"
                          />
                          <button
                            type="button"
                            onClick={() => setShowNvidiaKey((v) => !v)}
                            title={showNvidiaKey ? 'Ocultar clave' : 'Mostrar clave'}
                            className="absolute top-1/2 right-2 -translate-y-1/2 text-zinc-400 hover:text-zinc-200"
                          >
                            {showNvidiaKey ? (
                              <EyeOff className="h-3.5 w-3.5" />
                            ) : (
                              <Eye className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </label>

                      <label className="block space-y-1">
                        <span className="text-[11px] font-medium text-zinc-300">
                          Modelo NVIDIA NIM (Free Endpoint)
                        </span>
                        <select
                          value={config.nvidiaModel}
                          onChange={(e) => {
                            const nextModel = e.target.value as NvidiaModelId;
                            onChangeConfig({
                              nvidiaModel: nextModel,
                              hybridOcrEngine:
                                nextModel === DEFAULT_NVIDIA_VISION_MODEL
                                  ? 'gemini-vision-crops'
                                  : 'tesseract-local',
                            });
                          }}
                          className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-lime-500"
                        >
                          {NVIDIA_MODELS.map((m) => (
                            <option key={m} value={m}>
                              {NVIDIA_MODEL_LABELS[m]}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <label className="block space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-medium text-zinc-400">
                          ID de modelo personalizado (opcional)
                        </span>
                        {config.nvidiaCustomModel.trim() && (
                          <span className="rounded bg-lime-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-lime-300">
                            Prioridad activa
                          </span>
                        )}
                      </div>
                      <input
                        type="text"
                        value={config.nvidiaCustomModel}
                        onChange={(e) => onChangeConfig({ nvidiaCustomModel: e.target.value })}
                        placeholder="Pega cualquier model_id de build.nvidia.com (ej. nvidia/nemotron-3.5-super-vl-120b-a12b)"
                        className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-lime-500"
                      />
                    </label>

                    {/* NVIDIA Speed & Saturation Ping Button */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-zinc-800/80 bg-zinc-950/70 px-2.5 py-1.5">
                      <button
                        type="button"
                        disabled={testingNvidia || !config.nvidiaApiKey.trim()}
                        onClick={() => void handleTestNvidiaSpeed()}
                        className="flex items-center gap-1.5 rounded border border-lime-500/40 bg-lime-500/15 px-2.5 py-1 text-[11px] font-medium text-lime-200 transition hover:bg-lime-500/25 disabled:opacity-45"
                      >
                        {testingNvidia ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Zap className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {testingNvidia
                            ? 'Probando latencia...'
                            : 'Probar Conexión y Velocidad'}
                        </span>
                      </button>

                      {nvidiaSpeedResult && (
                        <div
                          className={`flex items-center gap-1.5 text-[11px] font-medium ${
                            nvidiaSpeedResult.ok ? 'text-emerald-300' : 'text-amber-300'
                          }`}
                        >
                          {nvidiaSpeedResult.ok ? (
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <WifiOff className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                          )}
                          <span className="truncate">
                            {nvidiaSpeedResult.message} ({nvidiaSpeedResult.model.split('/').pop()})
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {showGeminiSection && (
                  <label className="block space-y-1">
                    <span className="flex items-center gap-1 text-[11px] font-medium text-zinc-300">
                      <KeyRound className="h-3 w-3 text-indigo-400" />
                      <span>Google Gemini API Key (AIzaSy...)</span>
                    </span>
                    <div className="relative">
                      <input
                        type={showGeminiKey ? 'text' : 'password'}
                        value={config.geminiApiKey}
                        onChange={(e) => onChangeConfig({ geminiApiKey: e.target.value })}
                        placeholder="AIzaSy..."
                        className="w-full rounded-md border border-zinc-800 bg-zinc-950 py-1.5 pr-8 pl-2.5 font-mono text-xs text-zinc-100 outline-none focus:border-indigo-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowGeminiKey((v) => !v)}
                        title={showGeminiKey ? 'Ocultar clave' : 'Mostrar clave'}
                        className="absolute top-1/2 right-2 -translate-y-1/2 text-zinc-400 hover:text-zinc-200"
                      >
                        {showGeminiKey ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </label>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-zinc-800/80 bg-zinc-950/75 px-2.5 py-2 text-[10px] text-zinc-400">
                <span>
                  {config.cloudProvider === 'auto-fallback' ? (
                    <>
                      Respaldo activo: si <strong className="text-indigo-300">Gemini</strong> devuelve{' '}
                      <code className="text-amber-300">429/503</code>, cambia automáticamente a{' '}
                      <strong className="text-lime-300">NVIDIA NIM</strong>.
                    </>
                  ) : config.cloudProvider === 'nvidia' ? (
                    <>
                      <strong className="text-amber-300">Solo pruebas (endpoint gratuito):</strong>{' '}
                      vía proxy <code className="text-lime-300">/nvidia-api</code>. Para capítulos
                      reales usa <strong className="text-indigo-300">Google Gemini</strong>.
                    </>
                  ) : (
                    <>
                      Envía <strong className="text-zinc-200">{SOURCE_LANGUAGE_LABELS[config.sourceLang]}</strong> directo a{' '}
                      <code className="text-indigo-300">{GEMINI_MODEL}</code>.
                    </>
                  )}
                </span>
                {(workerWarm || inpaintWorkerWarm) && (
                  <button
                    type="button"
                    onClick={handleReleaseWorker}
                    className="flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] text-zinc-300 hover:border-rose-700 hover:text-rose-300"
                  >
                    <Trash2 className="h-2.5 w-2.5" />
                    <span>Liberar RAM Workers</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Auto-Detector IA Local (Comic RT-DETR 10.6 MB + RapidOCR EN/KO/JA) */}
          {nativeDetectorReady && config.mode !== 'backend-server' && (
            <div className="space-y-2 rounded-lg border border-sky-500/30 bg-sky-950/15 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-sky-200 uppercase">
                  <ScanEye className="h-3.5 w-3.5 text-sky-400" />
                  <span>Auto-Detector Local (RT-DETR 10.6 MB + RapidOCR EN/KO/JA)</span>
                </div>
                {onRunAutoDetect && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onRunAutoDetect()}
                    className="flex items-center gap-1 rounded border border-sky-500/50 bg-sky-500/20 px-2.5 py-1 text-[10px] font-semibold text-sky-100 transition hover:bg-sky-500/30 disabled:opacity-50"
                  >
                    <ScanEye className="h-3 w-3" />
                    <span>Auto-Detectar Página</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {(
                  [
                    { key: 'detectBubbles', label: 'Globos de diálogo' },
                    { key: 'detectFloating', label: 'Texto flotante' },
                    { key: 'detectSfx', label: 'SFX / Onomatopeyas' },
                    { key: 'detectNarration', label: 'Cuadros narración' },
                    { key: 'ignoreWatermarks', label: 'Ignorar marcas/créditos' },
                  ] as const
                ).map((item) => (
                  <label
                    key={item.key}
                    className="flex cursor-pointer items-center justify-between gap-1.5 rounded border border-zinc-800/80 bg-zinc-950/70 px-2 py-1 text-[10px] text-zinc-200"
                  >
                    <span className="truncate">{item.label}</span>
                    <input
                      type="checkbox"
                      checked={config.autoDetectFilters[item.key]}
                      onChange={(e) =>
                        onChangeConfig({
                          autoDetectFilters: {
                            ...config.autoDetectFilters,
                            [item.key]: e.target.checked,
                          },
                        })
                      }
                      className="h-3.5 w-3.5 shrink-0 accent-sky-500"
                    />
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* Local AI Cleaner Selector (Manga-trained LaMa-Manga INT8 / FP16 + MI-GAN + Fast Canvas) */}
          {config.mode !== 'backend-server' && (
            <div className="space-y-2.5 rounded-lg border border-amber-500/30 bg-amber-950/10 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-amber-200 uppercase">
                  <Eraser className="h-3.5 w-3.5 text-amber-400" />
                  <span>Cleaner IA Local Especializado en Manga/Webtoon (ONNX)</span>
                </div>
                {(cleanerCache.lamaMangaFp16Cached ||
                  cleanerCache.aotMangaCached ||
                  cleanerCache.lamaMangaInt8Cached) && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleClearCleanerCache()}
                    className="flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] text-zinc-300 transition hover:border-rose-600/60 hover:text-rose-300 disabled:opacity-50"
                  >
                    <Trash2 className="h-2.5 w-2.5" />
                    <span>Borrar caché ONNX</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {(
                  [
                    {
                      id: 'lama-manga-fp16',
                      title: 'LaMa-Manga FP16',
                      badge: cleanerCache.lamaMangaFp16Cached ? 'En caché · Rec.' : '~104 MB · Rec.',
                      badgeCls: cleanerCache.lamaMangaFp16Cached
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-amber-500/20 text-amber-300',
                      desc: 'Máxima fidelidad anime/webtoon (~3s) sin tintes de cuantización en cielos y cabello.',
                    },
                    {
                      id: 'aot-manga',
                      title: 'AOT-Manga (22 MB)',
                      badge: cleanerCache.aotMangaCached ? 'En caché · 1.3s' : '~22 MB · Rápido',
                      badgeCls: cleanerCache.aotMangaCached
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-sky-500/20 text-sky-300',
                      desc: 'Modelo oficial de manga-image-translator: ultra rápido (~1.3s) y muy nítido en líneas.',
                    },
                    {
                      id: 'lama-manga-int8',
                      title: 'LaMa-Manga INT8',
                      badge: cleanerCache.lamaMangaInt8Cached ? 'En caché' : '~57 MB',
                      badgeCls: cleanerCache.lamaMangaInt8Cached
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-zinc-800 text-zinc-300',
                      desc: 'Versión comprimida de LaMa-Manga para equipos con poca memoria RAM.',
                    },
                    {
                      id: 'canvas-fast',
                      title: 'Canvas Rápido',
                      badge: '0 MB',
                      badgeCls: 'bg-zinc-800 text-zinc-300',
                      desc: 'Sin IA: relleno opaco en globos blancos + difusión armónica instantánea.',
                    },
                  ] as Array<{
                    id: LocalCleanerEngine;
                    title: string;
                    badge: string;
                    badgeCls: string;
                    desc: string;
                  }>
                ).map((item) => {
                  const active = config.localCleanerEngine === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onChangeConfig({ localCleanerEngine: item.id })}
                      className={`rounded-md border p-2 text-left transition ${
                        active
                          ? 'border-amber-500/80 bg-amber-950/35 text-zinc-100'
                          : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:border-zinc-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-semibold">{item.title}</span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[9px] font-semibold ${item.badgeCls}`}
                        >
                          {item.badge}
                        </span>
                      </div>
                      <div className="mt-1 text-[10px] leading-snug text-zinc-400">
                        {item.desc}
                      </div>
                    </button>
                  );
                })}
              </div>

              {config.localCleanerEngine !== 'canvas-fast' && (
                <div className="space-y-2">
                  {/* Smart Text-Stroke Mask vs Full Box */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-zinc-800/80 bg-zinc-950/65 px-2.5 py-1.5">
                    <div className="text-[10px] text-zinc-300">
                      <strong className="text-zinc-100">Detección de máscara:</strong>{' '}
                      <span className="text-zinc-400">
                        &quot;Solo Letras&quot; protege cabello, ropa y bordes de viñeta.
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onChangeConfig({ cleanerMaskMode: 'text-smart' })}
                        className={`rounded border px-2 py-0.5 text-[10px] font-medium transition ${
                          config.cleanerMaskMode === 'text-smart'
                            ? 'border-emerald-500/70 bg-emerald-500/20 text-emerald-200'
                            : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        Solo Letras (Rec.)
                      </button>
                      <button
                        type="button"
                        onClick={() => onChangeConfig({ cleanerMaskMode: 'full-box' })}
                        className={`rounded border px-2 py-0.5 text-[10px] font-medium transition ${
                          config.cleanerMaskMode === 'full-box'
                            ? 'border-amber-500/70 bg-amber-500/20 text-amber-200'
                            : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        Caja Completa
                      </button>
                    </div>
                  </div>

                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded-md border border-zinc-800/80 bg-zinc-950/65 px-2.5 py-1.5 text-[10px] text-zinc-300">
                    <span>
                      <strong className="text-zinc-100">Modo Híbrido Inteligente:</strong> saltar IA
                      en globos blancos lisos (&lt;1 ms) y usar IA solo en fondos pintados,
                      degradados, tramas o SFX.
                    </span>
                    <input
                      type="checkbox"
                      checked={config.cleanerSmartSkipWhite}
                      onChange={(e) =>
                        onChangeConfig({ cleanerSmartSkipWhite: e.target.checked })
                      }
                      className="h-3.5 w-3.5 shrink-0 accent-amber-500"
                    />
                  </label>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-zinc-800/80 bg-zinc-950/65 px-2.5 py-1.5">
                    <div className="text-[10px] text-zinc-300">
                      <strong className="text-zinc-100">Expansión de máscara:</strong>{' '}
                      <span className="text-zinc-400">
                        evita bordes de letras cortadas o halos en SFX.
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      {(
                        [
                          { px: 4, label: 'Ajustado +4px' },
                          { px: 10, label: 'Normal +10px' },
                          { px: 16, label: 'Amplio +16px' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.px}
                          type="button"
                          onClick={() => onChangeConfig({ cleanerMaskPaddingPx: opt.px })}
                          className={`rounded border px-2 py-0.5 text-[10px] font-medium transition ${
                            config.cleanerMaskPaddingPx === opt.px
                              ? 'border-amber-500/70 bg-amber-500/20 text-amber-200'
                              : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Mode 2: Python FastAPI Backend Settings */}
          {config.mode === 'backend-server' && (
            <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-900/40 p-3">
              <div className="flex items-end gap-2">
                <label className="flex-1 space-y-1">
                  <span className="text-[11px] font-medium text-zinc-400">
                    URL del Servidor FastAPI
                  </span>
                  <input
                    type="text"
                    value={config.serverUrl}
                    onChange={(e) => onChangeConfig({ serverUrl: e.target.value })}
                    placeholder="http://localhost:8000"
                    className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-indigo-500"
                  />
                </label>
                <button
                  type="button"
                  disabled={checkingHealth}
                  onClick={() => void runHealthCheck(config.serverUrl)}
                  className="flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-50"
                >
                  {checkingHealth ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  <span>Probar</span>
                </button>
              </div>

              <div className="rounded-md border border-zinc-800/90 bg-zinc-950/80 p-2.5 text-[11px]">
                {checkingHealth ? (
                  <div className="flex items-center gap-2 text-zinc-400">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />
                    <span>Comprobando conexión con {config.serverUrl}/api/health...</span>
                  </div>
                ) : health?.online ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5 font-medium text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Servidor IA conectado</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-[10px]">
                      <span
                        className={`rounded border px-1.5 py-0.5 ${
                          health.geminiConfigured
                            ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                            : 'border-zinc-700 bg-zinc-900 text-zinc-400'
                        }`}
                      >
                        Gemini: {health.geminiConfigured ? 'Listo' : 'No configurado'}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 ${
                          health.nvidiaConfigured
                            ? 'border-lime-500/30 bg-lime-500/15 text-lime-300'
                            : 'border-zinc-700 bg-zinc-900 text-zinc-400'
                        }`}
                      >
                        NVIDIA NIM: {health.nvidiaConfigured ? 'Listo' : 'No configurado'}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 ${
                          health.mangaOcrInstalled
                            ? 'border-indigo-500/30 bg-indigo-500/15 text-indigo-300'
                            : 'border-zinc-700 bg-zinc-900 text-zinc-400'
                        }`}
                      >
                        manga-ocr: {health.mangaOcrInstalled ? 'Instalado' : 'Fallback'}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 ${
                          health.lamaInstalled
                            ? 'border-indigo-500/30 bg-indigo-500/15 text-indigo-300'
                            : 'border-zinc-700 bg-zinc-900 text-zinc-400'
                        }`}
                      >
                        LaMa: {health.lamaInstalled ? 'Instalado' : 'Fallback Pillow'}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start gap-2 text-rose-300">
                    <WifiOff className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <div>
                      <div className="font-medium">
                        Desconectado ({health?.error ?? 'Sin respuesta'})
                      </div>
                      <div className="mt-0.5 text-[10px] text-zinc-500">
                        Inicia el backend con{' '}
                        <code className="text-zinc-300">uvicorn main:app --reload</code> dentro de{' '}
                        <code className="text-zinc-300">backend/</code>.
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Editable Series Glossary */}
          <div className="space-y-1.5 rounded-lg border border-zinc-800 bg-zinc-900/40 p-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-zinc-300 uppercase">
                <BookOpen className="h-3.5 w-3.5 text-indigo-400" />
                <span>Glosario de la Serie ({seriesTitle})</span>
              </div>
              <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                {parsedCount} términos
              </span>
            </div>
            <p className="text-[10px] text-zinc-500">
              Un término por línea o separados por comas:{' '}
              <code className="text-zinc-300">Kurogane = Kurogane, Tachi = Espada</code>
            </p>
            <textarea
              rows={3}
              value={glossaryDraft}
              onChange={(e) => setGlossaryDraft(e.target.value)}
              onBlur={commitGlossary}
              placeholder="黒鉄 = Kurogane&#10;Tachi = Espada"
              className="w-full resize-none rounded-md border border-zinc-800 bg-zinc-950 p-2 font-mono text-xs text-zinc-100 outline-none focus:border-indigo-500"
            />
          </div>

          {/* Step-by-step live progress indicator when running */}
          {pipelineProgress && (
            <div className="space-y-2 rounded-lg border border-indigo-500/40 bg-indigo-950/30 p-3">
              <div className="flex items-center justify-between text-xs text-indigo-200">
                <span className="flex items-center gap-2 font-medium">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />
                  {pipelineProgress.message}
                </span>
                <span className="font-mono text-[11px]">{pipelineProgress.percent}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-900">
                <div
                  className="h-full bg-indigo-500 transition-all duration-300"
                  style={{ width: `${pipelineProgress.percent}%` }}
                />
              </div>
              <div className="grid grid-cols-3 gap-1.5 pt-0.5">
                {PIPELINE_STEPS.map((step, idx) => {
                  const done = stageIndex > idx;
                  const active = stageIndex === idx;
                  return (
                    <div
                      key={step.id}
                      className={`flex items-center justify-center gap-1 rounded border py-1 text-[10px] font-medium ${
                        done
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                          : active
                            ? 'border-indigo-500/60 bg-indigo-500/20 text-indigo-100'
                            : 'border-zinc-800 bg-zinc-950/60 text-zinc-500'
                      }`}
                    >
                      {done && <CheckCircle2 className="h-3 w-3" />}
                      {active && <Loader2 className="h-3 w-3 animate-spin" />}
                      <span>{step.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Execution Actions: Large Full Pipeline button + Individual Stages */}
          <div className="space-y-2.5 border-t border-zinc-800 pt-3">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleRunFullFromModal()}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-indigo-950/60 transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Play className="h-4 w-4 fill-current" />
              )}
              <span>
                {isBusy ? 'Ejecutando Pipeline IA...' : 'Ejecutar Pipeline Completo'}
              </span>
            </button>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => {
                  commitGlossary();
                  onRunStage('ocr');
                }}
                className="flex items-center justify-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 py-2 text-xs font-medium text-zinc-200 transition hover:border-zinc-700 hover:bg-zinc-800 disabled:opacity-50"
              >
                <ScanText className="h-3.5 w-3.5 text-indigo-400" />
                <span>1. OCR</span>
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => {
                  commitGlossary();
                  onRunStage('inpaint');
                }}
                className="flex items-center justify-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 py-2 text-xs font-medium text-zinc-200 transition hover:border-zinc-700 hover:bg-zinc-800 disabled:opacity-50"
              >
                <Eraser className="h-3.5 w-3.5 text-amber-400" />
                <span>2. Inpaint</span>
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => {
                  commitGlossary();
                  onRunStage('translate');
                }}
                className="flex items-center justify-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 py-2 text-xs font-medium text-zinc-200 transition hover:border-zinc-700 hover:bg-zinc-800 disabled:opacity-50"
              >
                <Languages className="h-3.5 w-3.5 text-emerald-400" />
                <span>3. Traducir</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
