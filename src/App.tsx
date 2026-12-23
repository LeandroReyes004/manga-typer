import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AiImportResponseModal,
  type AiImportAppliedSummary,
  type AiImportOverflowItem,
} from './components/AiImportResponseModal';
import { AIPipelineModal } from './components/AIPipelineModal';
import { ChapterBatchCleanSummaryModal } from './components/ChapterBatchCleanSummaryModal';
import { ChapterBatchSummaryModal } from './components/ChapterBatchSummaryModal';
import { DesktopFilePickerModal } from './components/DesktopFilePickerModal';
import {
  EditorToolbar,
  type ScriptExportFormat,
  type ScriptExportScope,
} from './components/EditorToolbar';
import { MangaCanvas } from './components/MangaCanvas';
import { PageNavigatorBar } from './components/PageNavigatorBar';
import { ProfileManagerModal } from './components/ProfileManagerModal';
import { RightDockPanel } from './components/RightDockPanel';
import { ShareTesterModal } from './components/ShareTesterModal';
import { ToolsSidebar } from './components/ToolsSidebar';
import { TranslationFailureModal } from './components/TranslationFailureModal';
import { ZipPreExportWarningModal } from './components/ZipPreExportWarningModal';
import type {
  CanvasToolMode,
  IRenderDriver,
  RenderedBubblePayload,
  ViewportState,
} from './core/drivers/render-driver';
import { autoFitTextToBubble } from './core/engine/auto-fit';
import {
  applyAiTranslationImport,
  buildAiTranslationExportTxt,
  inspectChapterForAiExport,
  undoAiTranslationImport,
  type AiExportPrecheckReport,
  type AiImportAnalysis,
  type AiImportUndoRecord,
} from './core/engine/ai-script-package';
import {
  assessPageCleanState,
  buildChapterCleanAuditSummary,
  classifyChapterPagesForBatchClean,
  getEligibleBubblesForClean,
  inspectChapterBeforeZipExport,
  mergeCleanedBubbleIds,
  runChapterBatchClean,
  type ChapterBatchCleanMode,
  type ChapterBatchCleanProgress,
  type ChapterBatchCleanSummary,
  type ZipPreExportAuditReport,
} from './core/engine/chapter-batch-clean';
import {
  buildChapterReadAuditSummary,
  classifyChapterPagesForBatchRead,
  mergeDetectedBubblesPreservingExisting,
  runChapterBatchRead,
  type ChapterBatchProgress,
  type ChapterBatchReadMode,
  type ChapterBatchRunSummary,
} from './core/engine/chapter-batch-ocr';
import {
  buildTranslationFailureReport,
  type TranslationFailureReport,
} from './core/engine/translation-failure-report';
import {
  clearHistoryState,
  createEmptyHistoryState,
  pruneDeletedPagesFromHistory,
  pushHistoryStep,
  redoHistoryStep,
  undoHistoryStep,
  type HistoryAiImportBubbleChange,
  type HistoryState,
} from './core/engine/history-manager';
import {
  assessChapterReplaceRisk,
  inspectScriptImportImpact,
  type ChapterReplaceRiskSummary,
  type ScriptImportImpactSummary,
} from './core/engine/workspace-guards';
import {
  BUILTIN_LAYER_IDS,
  createCustomLayer,
  createDefaultLayers,
  insertCustomLayer,
  moveLayerOrder,
  patchLayer,
  removeCustomLayer,
  resolveTargetBrushLayer,
  type CanvasLayer,
} from './core/types/layers';
import {
  resolveBubbleStyle,
  type BoundingBox,
  type BrushConfig,
  type BrushStroke,
  type BubbleShape,
  type MangaBubble,
  type ProjectProfile,
  type RoleStyleRule,
  type TextRole,
} from './core/types/project-profile';
import {
  AIPipelineOrchestrator,
  createDefaultAIConfig,
  type AIPipelineConfig,
  type PipelineProgressEvent,
} from './services/ai-pipeline';
import { CanvasTextMeasurer } from './services/canvas-measurer';
import { exportChapterAsZip } from './services/chapter-exporter';
import { buildCanvasFontStack } from './services/text-box-geometry';
import {
  fontResolver,
  type LocalFontScanResult,
  type ResolvedFontInfo,
} from './services/font-resolver';
import { isNativeDetectorOcrAvailable } from './services/native-detector-ocr-service';
import { shouldSkipBubbleInPageInpaint } from './services/ocr-quality';
import {
  createDuplicatedProfile,
  downloadProfileAsJson,
  hydratePersistedCustomFonts,
  loadPersistedActiveProfileId,
  loadPersistedProfiles,
  parseProfileJsonFile,
  savePersistedActiveProfileId,
  savePersistedProfiles,
} from './services/profile-storage';
import { errorMonitor } from './services/error-monitor';
import {
  createChapterPage,
  dataUrlToCompactImageSrc,
  exportChapterProjectFile,
  generateChapterId,
  importChapterProjectFile,
  loadActiveChapterFromIdb,
  revokeUnusedObjectUrls,
  saveActiveChapterToIdb,
  sortFilesNaturally,
  type ChapterPage,
  type ChapterProjectSession,
} from './services/project-session-storage';
import { generateSampleMangaPage } from './services/sample-manga-page';
import {
  applyImportedScriptToPages,
  buildScriptWithCoordinatesJson,
  buildTranslationScriptCsv,
  buildTranslationScriptText,
  downloadTextArtifact,
  parseImportedScript,
  type ScriptCorrectionEntry,
} from './services/script-exporter';
import {
  decodeTesterHashFromUrl,
  parseTesterKeyFile,
  type TesterSharePayload,
} from './services/tester-share';

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo cargar la imagen.'));
    img.src = src;
  });
}

export function App() {
  const [profiles, setProfiles] = useState<ProjectProfile[]>(() => loadPersistedProfiles());
  const [activeProfileId, setActiveProfileId] = useState<string>(() =>
    loadPersistedActiveProfileId(loadPersistedProfiles()),
  );

  // Multi-page chapter state
  const [chapterId, setChapterId] = useState<string>(() => generateChapterId());
  const chapterIdRef = useRef<string>(chapterId);
  chapterIdRef.current = chapterId;
  const [pages, setPages] = useState<ChapterPage[]>([]);
  const pagesRef = useRef<ChapterPage[]>([]);
  pagesRef.current = pages;
  const [activePageIndex, setActivePageIndex] = useState<number>(0);
  const activePageIndexRef = useRef<number>(activePageIndex);
  activePageIndexRef.current = activePageIndex;
  const [baseImage, setBaseImage] = useState<HTMLImageElement | null>(null);
  const [inpaintedImage, setInpaintedImage] = useState<HTMLImageElement | null>(null);
  const [sessionHydrated, setSessionHydrated] = useState<boolean>(false);
  const [sessionSavedAt, setSessionSavedAt] = useState<string | null>(null);

  const [selectedBubbleId, setSelectedBubbleId] = useState<string | null>(null);
  const [toolMode, setToolMode] = useState<CanvasToolMode>('select');
  const [autoOcrOnDraw, setAutoOcrOnDraw] = useState<boolean>(true);
  const [defaultDrawShape, setDefaultDrawShape] = useState<BubbleShape>('ellipse');

  const [brushConfig, setBrushConfig] = useState<BrushConfig>({
    mode: 'white',
    size: 24,
    opacity: 1,
    screentoneSpacing: 8,
    customColor: '#ffffff',
  });
  const [cloneSourcePoint, setCloneSourcePoint] = useState<{ x: number; y: number } | null>(null);

  const [viewport, setViewport] = useState<ViewportState>({
    scale: 1,
    offsetX: 0,
    offsetY: 0,
  });

  const [resolvedFonts, setResolvedFonts] = useState<Record<TextRole, ResolvedFontInfo> | null>(
    null,
  );
  const [localFontScan, setLocalFontScan] = useState<LocalFontScanResult | null>(null);
  const [customFontVersion, setCustomFontVersion] = useState(0);
  const [fontRevision, setFontRevision] = useState(0);

  const [aiConfig, setAiConfig] = useState<AIPipelineConfig>(() => createDefaultAIConfig());
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [shareTesterOpen, setShareTesterOpen] = useState(false);
  const [profileModalState, setProfileModalState] = useState<{
    open: boolean;
    mode: 'create' | 'edit';
  }>({ open: false, mode: 'edit' });
  const [pipelineProgress, setPipelineProgress] = useState<PipelineProgressEvent | null>(null);
  const [batchProgress, setBatchProgress] = useState<ChapterBatchProgress | null>(null);
  const [batchSummary, setBatchSummary] = useState<ChapterBatchRunSummary | null>(null);
  const [pendingLangWarning, setPendingLangWarning] = useState<{
    lang: 'ja' | 'ko';
    mode: ChapterBatchReadMode;
    targetPageIds?: string[];
  } | null>(null);
  const [pendingAiExport, setPendingAiExport] = useState<{
    onlyPending: boolean;
    report: AiExportPrecheckReport;
  } | null>(null);
  const [aiImportModalOpen, setAiImportModalOpen] = useState(false);
  const [lastAiImportUndo, setLastAiImportUndo] = useState<{
    chapterId: string;
    record: AiImportUndoRecord;
  } | null>(null);
  const [translationFailureReport, setTranslationFailureReport] =
    useState<TranslationFailureReport | null>(null);
  const [batchCleanProgress, setBatchCleanProgress] =
    useState<ChapterBatchCleanProgress | null>(null);
  const [batchCleanSummary, setBatchCleanSummary] =
    useState<ChapterBatchCleanSummary | null>(null);
  const [pendingZipAudit, setPendingZipAudit] = useState<ZipPreExportAuditReport | null>(null);
  const [pendingChapterReplace, setPendingChapterReplace] = useState<{
    title: string;
    detail: string;
    risk: ChapterReplaceRiskSummary;
    onConfirm: () => void;
  } | null>(null);
  const [pendingScriptImport, setPendingScriptImport] = useState<{
    fileName: string;
    entries: ScriptCorrectionEntry[];
    impact: ScriptImportImpactSummary;
  } | null>(null);
  const [pendingBatchHistoryClear, setPendingBatchHistoryClear] = useState<{
    kind: 'read' | 'clean';
    stepCount: number;
    onConfirm: () => void;
  } | null>(null);
  const [historyState, setHistoryState] = useState<HistoryState>(() =>
    createEmptyHistoryState(chapterIdRef.current),
  );
  const historyRef = useRef<HistoryState>(historyState);
  historyRef.current = historyState;
  const batchCancelRef = useRef<boolean>(false);
  const batchRunningRef = useRef<boolean>(false);
  const batchCleanCancelRef = useRef<boolean>(false);
  const batchCleanRunningRef = useRef<boolean>(false);
  const [desktopPickerState, setDesktopPickerState] = useState<{
    open: boolean;
    mode: 'replace' | 'append';
  }>({ open: false, mode: 'replace' });
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [toast, setToast] = useState<{ type: 'info' | 'error'; text: string } | null>(null);

  const driverRef = useRef<IRenderDriver | null>(null);
  const measurerRef = useRef<CanvasTextMeasurer>(new CanvasTextMeasurer());
  const orchestratorRef = useRef<AIPipelineOrchestrator>(
    new AIPipelineOrchestrator(createDefaultAIConfig()),
  );
  const activeAutoOcrJobsRef = useRef<number>(0);

  // Derived active page state
  const activePage = pages[activePageIndex] ?? null;
  const bubbles = activePage?.balloons ?? [];
  const layers = activePage?.layers ?? createDefaultLayers();
  const activeLayerId = activePage?.activeLayerId ?? BUILTIN_LAYER_IDS.defaultBrush;
  const isSamplePage = Boolean(activePage?.isSamplePage);
  const baseImageDataUrl = activePage?.rawImage ?? '';

  const targetBrushLayer = useMemo(
    () => resolveTargetBrushLayer(layers, activeLayerId),
    [layers, activeLayerId],
  );

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === activeProfileId) ?? profiles[0],
    [profiles, activeProfileId],
  );
  const activeProfileRef = useRef<ProjectProfile>(activeProfile);
  activeProfileRef.current = activeProfile;

  const chapterReviewCount = useMemo(() => {
    const c = classifyChapterPagesForBatchRead(pages);
    return c.failedIds.length + c.partialManualIds.length + c.doneZeroBubbleIds.length;
  }, [pages]);

  const chapterCleanReviewCount = useMemo(() => {
    const c = classifyChapterPagesForBatchClean(pages);
    return c.failedIds.length + c.reviewIds.length + c.skippedUnsafePageIds.length;
  }, [pages]);

  const showToast = useCallback((text: string, type: 'info' | 'error' = 'info') => {
    setToast({ text, type });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 3800);
  }, []);

  // Helper to immutably update the active page (or a specific page by ID)
  const scheduleRevokeBlobUrls = useCallback((urls: string[]) => {
    if (urls.length === 0) return;
    if (typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') return;
    window.setTimeout(() => {
      for (const u of urls) {
        if (u.startsWith('blob:')) {
          URL.revokeObjectURL(u);
        }
      }
    }, 1500);
  }, []);

  const commitPagesWithHistory = useCallback(
    (
      nextPages: ChapterPage[],
      label: string,
      options?: {
        mergeKey?: string;
        aiImportChanges?: HistoryAiImportBubbleChange[];
      },
    ) => {
      const beforePages = pagesRef.current;
      pagesRef.current = nextPages;
      setPages(nextPages);

      // Never record undo entries while a chapter-wide batch is running (protects batch results)
      if (batchRunningRef.current || batchCleanRunningRef.current) {
        return;
      }

      const pushed = pushHistoryStep({
        state: historyRef.current,
        chapterId: chapterIdRef.current,
        label,
        beforePages,
        afterPages: nextPages,
        mergeKey: options?.mergeKey,
        aiImportChanges: options?.aiImportChanges,
      });
      historyRef.current = pushed.state;
      setHistoryState(pushed.state);
      scheduleRevokeBlobUrls(pushed.revokableBlobUrls);
    },
    [scheduleRevokeBlobUrls],
  );

  const updatePageById = useCallback(
    (
      pageId: string,
      updater: (page: ChapterPage) => ChapterPage,
      historyLabel?: string,
      historyOptions?: { mergeKey?: string },
    ) => {
      if (historyLabel) {
        const nextPages = pagesRef.current.map((p) => (p.id === pageId ? updater(p) : p));
        commitPagesWithHistory(nextPages, historyLabel, historyOptions);
        return;
      }
      const nextPages = pagesRef.current.map((p) => (p.id === pageId ? updater(p) : p));
      pagesRef.current = nextPages;
      setPages(nextPages);
    },
    [commitPagesWithHistory],
  );

  const updateActivePage = useCallback(
    (
      updater: (page: ChapterPage) => ChapterPage,
      historyLabel?: string,
      historyOptions?: { mergeKey?: string },
    ) => {
      const currentIdx = activePageIndexRef.current;
      const targetPage = pagesRef.current[currentIdx];
      if (!targetPage) return;
      updatePageById(targetPage.id, updater, historyLabel, historyOptions);
    },
    [updatePageById],
  );

  const clearHistoryForActiveChapter = useCallback(
    (nextChapterId: string, livePages: ChapterPage[]) => {
      const cleared = clearHistoryState(historyRef.current, nextChapterId, livePages);
      historyRef.current = cleared.state;
      setHistoryState(cleared.state);
      scheduleRevokeBlobUrls(cleared.revokableBlobUrls);
    },
    [scheduleRevokeBlobUrls],
  );

  const guardBatchStartWithHistoryNotice = useCallback(
    (kind: 'read' | 'clean', onProceed: () => void) => {
      const stepCount =
        historyRef.current.undoStack.length + historyRef.current.redoStack.length;
      if (stepCount > 0) {
        setPendingBatchHistoryClear({
          kind,
          stepCount,
          onConfirm: () => {
            clearHistoryForActiveChapter(chapterIdRef.current, pagesRef.current);
            setLastAiImportUndo(null);
            onProceed();
          },
        });
        return;
      }
      clearHistoryForActiveChapter(chapterIdRef.current, pagesRef.current);
      onProceed();
    },
    [clearHistoryForActiveChapter],
  );

  const handleUndo = useCallback(() => {
    const isBatchRunning = batchRunningRef.current || batchCleanRunningRef.current;
    if (isBatchRunning) {
      showToast('No se puede deshacer mientras corre un lote de capítulo.', 'error');
      return;
    }
    const prevPages = pagesRef.current;
    const res = undoHistoryStep({
      state: historyRef.current,
      currentChapterId: chapterIdRef.current,
      currentPages: prevPages,
      isBatchRunning,
    });
    historyRef.current = res.state;
    setHistoryState(res.state);

    if (!res.applied) {
      if (res.blockedReason === 'no-matching-pages') {
        showToast('El paso pertenecía a una página eliminada y se omitió.');
      }
      return;
    }

    const inpaintChanged = res.pages.some((p, idx) => {
      const prev = prevPages[idx];
      return !prev || prev.inpaintedImage !== p.inpaintedImage;
    });

    pagesRef.current = res.pages;
    setPages(res.pages);

    if (res.affectedPageIds.length === 1) {
      const nextIdx = res.pages.findIndex((p) => p.id === res.affectedPageIds[0]);
      if (nextIdx >= 0 && nextIdx !== activePageIndexRef.current) {
        setActivePageIndex(nextIdx);
        setSelectedBubbleId(null);
      }
    }

    if (inpaintChanged) {
      const now = new Date().toISOString();
      void saveActiveChapterToIdb({
        version: 2,
        chapterId: chapterIdRef.current,
        savedAt: now,
        chapterTitle: activeProfileRef.current.seriesTitle,
        profileId: activeProfileRef.current.id,
        profileSnapshot: activeProfileRef.current,
        activePageIndex: activePageIndexRef.current,
        pages: res.pages,
      }).then((saveRes) => {
        if (saveRes.ok) setSessionSavedAt(new Date(now).toLocaleTimeString());
      });
    }

    const preservedNote =
      res.preservedManualEditsCount > 0
        ? ` (${res.preservedManualEditsCount} editados después se conservaron)`
        : '';
    showToast(`Deshecho: ${res.label ?? 'acción'}${preservedNote}.`);
  }, [showToast]);

  const handleRedo = useCallback(() => {
    const isBatchRunning = batchRunningRef.current || batchCleanRunningRef.current;
    if (isBatchRunning) {
      showToast('No se puede rehacer mientras corre un lote de capítulo.', 'error');
      return;
    }
    const prevPages = pagesRef.current;
    const res = redoHistoryStep({
      state: historyRef.current,
      currentChapterId: chapterIdRef.current,
      currentPages: prevPages,
      isBatchRunning,
    });
    historyRef.current = res.state;
    setHistoryState(res.state);

    if (!res.applied) {
      if (res.blockedReason === 'no-matching-pages') {
        showToast('El paso pertenecía a una página eliminada y se omitió.');
      }
      return;
    }

    const inpaintChanged = res.pages.some((p, idx) => {
      const prev = prevPages[idx];
      return !prev || prev.inpaintedImage !== p.inpaintedImage;
    });

    pagesRef.current = res.pages;
    setPages(res.pages);

    if (res.affectedPageIds.length === 1) {
      const nextIdx = res.pages.findIndex((p) => p.id === res.affectedPageIds[0]);
      if (nextIdx >= 0 && nextIdx !== activePageIndexRef.current) {
        setActivePageIndex(nextIdx);
        setSelectedBubbleId(null);
      }
    }

    if (inpaintChanged) {
      const now = new Date().toISOString();
      void saveActiveChapterToIdb({
        version: 2,
        chapterId: chapterIdRef.current,
        savedAt: now,
        chapterTitle: activeProfileRef.current.seriesTitle,
        profileId: activeProfileRef.current.id,
        profileSnapshot: activeProfileRef.current,
        activePageIndex: activePageIndexRef.current,
        pages: res.pages,
      }).then((saveRes) => {
        if (saveRes.ok) setSessionSavedAt(new Date(now).toLocaleTimeString());
      });
    }

    const preservedNote =
      res.preservedManualEditsCount > 0
        ? ` (${res.preservedManualEditsCount} editados después se conservaron)`
        : '';
    showToast(`Rehecho: ${res.label ?? 'acción'}${preservedNote}.`);
  }, [showToast]);

  // Keep orchestrator config synchronized
  useEffect(() => {
    orchestratorRef.current.updateConfig(aiConfig);
  }, [aiConfig]);

  useEffect(() => {
    return () => {
      batchCancelRef.current = true;
      batchCleanCancelRef.current = true;
      chapterIdRef.current = '__unmounted__';
      orchestratorRef.current.releaseLocalOcrMemory();
    };
  }, []);

  useEffect(() => {
    savePersistedProfiles(profiles);
  }, [profiles]);

  useEffect(() => {
    savePersistedActiveProfileId(activeProfileId);
  }, [activeProfileId]);

  const switchChapterSession = useCallback(
    (nextChapterId: string) => {
      batchCancelRef.current = true;
      batchCleanCancelRef.current = true;
      chapterIdRef.current = nextChapterId;
      setChapterId(nextChapterId);
      clearHistoryForActiveChapter(nextChapterId, []);
      setBatchProgress(null);
      setBatchSummary(null);
      setBatchCleanProgress(null);
      setBatchCleanSummary(null);
      setPendingZipAudit(null);
      setPendingChapterReplace(null);
      setPendingScriptImport(null);
      setPendingBatchHistoryClear(null);
      setPendingLangWarning(null);
      setPendingAiExport(null);
      setAiImportModalOpen(false);
      setLastAiImportUndo(null);
      setTranslationFailureReport(null);
    },
    [clearHistoryForActiveChapter],
  );

  const requestChapterReplace = useCallback(
    (title: string, detail: string, onConfirm: () => void) => {
      const risk = assessChapterReplaceRisk(pagesRef.current);
      if (!risk.shouldConfirm) {
        onConfirm();
        return;
      }
      setPendingChapterReplace({ title, detail, risk, onConfirm });
    },
    [],
  );

  const loadSamplePageImmediate = useCallback(async () => {
    const sample = generateSampleMangaPage(960, 1360);
    const demoPage = createChapterPage('demo-manga-01.png', sample.dataUrl, {
      width: 960,
      height: 1360,
      isSamplePage: true,
    });
    const nextPages = [demoPage];
    revokeUnusedObjectUrls(pagesRef.current, nextPages);
    switchChapterSession(generateChapterId());
    setPages(nextPages);
    setActivePageIndex(0);
    setSelectedBubbleId(null);
    showToast('Página de ejemplo japonesa cargada. Pulsa "Todo en esta página" para maquetarla.');
  }, [showToast, switchChapterSession]);

  const handleLoadSamplePage = useCallback(() => {
    requestChapterReplace(
      '¿Reemplazar el capítulo actual por la página Demo?',
      'Se cerrará el capítulo abierto actualmente en el lienzo.',
      () => {
        void loadSamplePageImmediate();
      },
    );
  }, [loadSamplePageImmediate, requestChapterReplace]);

  const applyRestoredChapter = useCallback(
    (session: ChapterProjectSession, toastMsg?: string, toastType: 'info' | 'error' = 'info') => {
      if (session.profileSnapshot) {
        const snap = session.profileSnapshot;
        setProfiles((prev) =>
          prev.some((p) => p.id === snap.id)
            ? prev.map((p) => (p.id === snap.id ? snap : p))
            : [...prev, snap],
        );
      }
      if (session.profileId) {
        setActiveProfileId(session.profileId);
      }

      revokeUnusedObjectUrls(pagesRef.current, session.pages);
      switchChapterSession(session.chapterId || generateChapterId());
      setPages(session.pages);
      const safeIdx = Math.max(0, Math.min(session.pages.length - 1, session.activePageIndex));
      setActivePageIndex(safeIdx);
      setSelectedBubbleId(session.pages[safeIdx]?.balloons[0]?.id ?? null);
      if (toastMsg) showToast(toastMsg, toastType);
    },
    [showToast, switchChapterSession],
  );

  const applyTesterConfigPayload = useCallback(
    (payload: TesterSharePayload, sourceLabel: string) => {
      const nextPatch: Partial<AIPipelineConfig> = {
        mode: 'browser-hybrid',
        cloudProvider: payload.cloudProvider,
        hybridOcrEngine: payload.hybridOcrEngine,
        nvidiaModel: payload.nvidiaModel,
        sourceLang: payload.sourceLang,
        targetLang: payload.targetLang,
        ...(payload.nvidiaCustomModel !== undefined
          ? { nvidiaCustomModel: payload.nvidiaCustomModel }
          : {}),
        ...(payload.nvidiaProxyUrl !== undefined
          ? { nvidiaProxyUrl: payload.nvidiaProxyUrl }
          : {}),
      };

      setAiConfig((prev) => {
        const merged = { ...prev, ...nextPatch };
        orchestratorRef.current.updateConfig(merged);
        return merged;
      });

      if (payload.profile) {
        const importedProfile = payload.profile;
        setProfiles((prev) =>
          prev.some((p) => p.id === importedProfile.id)
            ? prev.map((p) => (p.id === importedProfile.id ? importedProfile : p))
            : [...prev, importedProfile],
        );
        setActiveProfileId(importedProfile.id);
      }

      showToast(
        payload.ignoredLegacyKeys
          ? `Configuración aplicada desde ${sourceLabel} (las claves API del archivo antiguo se ignoraron por seguridad).`
          : `Configuración Tester aplicada desde ${sourceLabel}. ¡Listo para usar!`,
      );
    },
    [showToast],
  );

  // Auto-apply #tester=... URL hash on startup and immediately scrub the hash from the address bar
  useEffect(() => {
    if (typeof window === 'undefined' || !window.location.hash) return;
    const decoded = decodeTesterHashFromUrl(window.location.hash);
    if (!decoded) return;

    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${window.location.search}`,
    );

    if (decoded.ok) {
      applyTesterConfigPayload(decoded.payload, 'enlace #tester');
    } else {
      showToast(decoded.error, 'error');
    }
  }, [applyTesterConfigPayload, showToast]);

  const handleImportTesterFile = useCallback(
    async (file: File) => {
      const parsed = await parseTesterKeyFile(file);
      if (!parsed.ok) {
        showToast(parsed.error, 'error');
        return;
      }
      applyTesterConfigPayload(parsed.payload, file.name);
    },
    [applyTesterConfigPayload, showToast],
  );

  const executeExportForAi = useCallback(
    (onlyPending: boolean) => {
      if (pagesRef.current.length === 0) return;

      const sourceLabels: Record<string, string> = {
        auto: activeProfile.sourceLang || 'Auto',
        ja: 'Japonés',
        ko: 'Coreano',
        en: 'Inglés',
      };
      const targetLabels: Record<string, string> = {
        'es-neutral': 'Español (Neutro)',
        'es-es': 'Español (España)',
        en: 'Inglés',
      };

      const result = buildAiTranslationExportTxt(pagesRef.current, activeProfile, {
        onlyPending,
        sourceLangLabel: sourceLabels[aiConfig.sourceLang] ?? aiConfig.sourceLang,
        targetLangLabel: targetLabels[aiConfig.targetLang] ?? aiConfig.targetLang,
      });

      if (result.codesChanged) {
        pagesRef.current = result.pagesWithCodes;
        setPages(result.pagesWithCodes);
      }

      const stem = (activeProfile.seriesTitle || activeProfile.id || 'capitulo')
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-');
      const suffix = onlyPending ? 'pendientes-ia' : 'para-ia';
      downloadTextArtifact(
        result.text,
        `${stem}-${suffix}.txt`,
        'text/plain;charset=utf-8',
      );

      const refNote =
        onlyPending && result.report.referenceBubblesCount > 0
          ? ` (+${result.report.referenceBubblesCount} referencias)`
          : '';
      showToast(
        `Exportado para IA: ${result.report.totalPages} págs. · ${result.report.exportableBubblesCount} globos${refNote}.`,
      );
    },
    [activeProfile, aiConfig.sourceLang, aiConfig.targetLang, showToast],
  );

  const handleRequestExportForAi = useCallback(
    (onlyPending: boolean) => {
      if (pagesRef.current.length === 0) {
        showToast('No hay páginas abiertas para exportar.', 'error');
        return;
      }
      const report = inspectChapterForAiExport(pagesRef.current, { onlyPending });
      if (report.exportableBubblesCount === 0) {
        const emptyNote =
          report.emptyTextBubblesCount > 0
            ? ` (${report.emptyTextBubblesCount} globos sin texto)`
            : '';
        showToast(
          onlyPending
            ? `No hay globos pendientes con texto OCR para exportar${emptyNote}.`
            : `No hay globos con texto OCR para exportar${emptyNote}. Lee el capítulo primero.`,
          'error',
        );
        return;
      }

      if (report.totalUnreadPages > 0 || report.emptyTextBubblesCount > 0) {
        setPendingAiExport({ onlyPending, report });
        return;
      }

      executeExportForAi(onlyPending);
    },
    [executeExportForAi, showToast],
  );

  const handleApplyAiImport = useCallback(
    (analysis: AiImportAnalysis): AiImportAppliedSummary => {
      const applied = applyAiTranslationImport(pagesRef.current, analysis);
      if (applied.appliedCount > 0) {
        const aiImportChanges: HistoryAiImportBubbleChange[] = applied.undoRecord.entries.map(
          (item) => ({
            pageId: item.pageId,
            bubbleId: item.bubbleId,
            beforeText: item.previousTranslatedText,
            appliedText: item.appliedTranslatedText,
          }),
        );
        commitPagesWithHistory(
          applied.pages,
          `Importar respuesta IA (${applied.appliedCount} globos)`,
          { aiImportChanges },
        );
        setLastAiImportUndo({
          chapterId: chapterIdRef.current,
          record: applied.undoRecord,
        });
      } else {
        pagesRef.current = applied.pages;
        setPages(applied.pages);
      }

      // Check every newly applied bubble for text overflow using pure auto-fit engine
      const targetSet = new Set(
        applied.appliedTargets.map((t) => `${t.pageId}::${t.bubbleId}`),
      );
      const measurer = measurerRef.current;
      const overflowBubbles: AiImportOverflowItem[] = [];

      applied.pages.forEach((page, pageIndex) => {
        page.balloons.forEach((bubble, bIdx) => {
          if (!targetSet.has(`${page.id}::${bubble.id}`)) return;
          const style = resolveBubbleStyle(activeProfile, bubble);
          const resolvedFamily =
            resolvedFonts?.[bubble.role]?.resolvedFamily ?? style.font.primaryFamily;
          const fontStack = buildCanvasFontStack(resolvedFamily, style.font.fallbacks);
          const layout = autoFitTextToBubble(bubble, style, measurer, {
            resolvedFontFamily: fontStack,
          });
          if (layout.overflow) {
            overflowBubbles.push({
              pageIndex,
              pageNumber: pageIndex + 1,
              fileName: page.fileName,
              bubbleId: bubble.id,
              bubbleNumber: bIdx + 1,
              code: bubble.translationCode,
              fontSize: layout.fontSize,
              translatedText: bubble.translatedText,
            });
          }
        });
      });

      const remainingPendingCount = inspectChapterForAiExport(applied.pages, {
        onlyPending: true,
      }).exportableBubblesCount;

      showToast(
        overflowBubbles.length > 0
          ? `Importación IA: ${applied.appliedCount} aplicadas · ${overflowBubbles.length} con desborde de texto.`
          : `Importación IA: ${applied.appliedCount} traducciones aplicadas correctamente.`,
        overflowBubbles.length > 0 ? 'error' : 'info',
      );

      return {
        appliedCount: applied.appliedCount,
        skippedLockedCount: applied.skippedLockedCount,
        skippedExistingCount: applied.skippedExistingCount,
        remainingPendingCount,
        overflowBubbles,
      };
    },
    [activeProfile, commitPagesWithHistory, resolvedFonts, showToast],
  );

  const handleUndoLastAiImport = useCallback(() => {
    if (batchRunningRef.current || batchCleanRunningRef.current) {
      showToast('No se puede deshacer mientras corre un lote de capítulo.', 'error');
      return;
    }
    if (!lastAiImportUndo || lastAiImportUndo.chapterId !== chapterIdRef.current) {
      showToast('No hay una importación IA reciente que deshacer en este capítulo.', 'error');
      return;
    }
    const res = undoAiTranslationImport(pagesRef.current, lastAiImportUndo.record);
    commitPagesWithHistory(res.pages, 'Deshacer importación IA');
    setLastAiImportUndo(null);
    const preservedNote =
      res.preservedEditedCount > 0
        ? ` (${res.preservedEditedCount} editados después se conservaron)`
        : '';
    showToast(`Importación IA deshecha: ${res.revertedCount} globos restaurados${preservedNote}.`);
  }, [commitPagesWithHistory, lastAiImportUndo, showToast]);

  const handleJumpToBubble = useCallback((pageIndex: number, bubbleId: string) => {
    setActivePageIndex(pageIndex);
    setSelectedBubbleId(bubbleId);
  }, []);

  const handleExportScript = useCallback(
    (format: ScriptExportFormat, scope: ScriptExportScope) => {
      if (pages.length === 0) return;
      const targetPages = scope === 'page' && activePage ? [activePage] : pages;
      const pageOffset = scope === 'page' ? activePageIndex : 0;
      const stem = (
        scope === 'page' && activePage
          ? activePage.fileName.replace(/\.[^.]+$/, '')
          : activeProfile.seriesTitle || activeProfile.id
      )
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-');

      if (format === 'layout-json') {
        const json = buildScriptWithCoordinatesJson(targetPages, activeProfile, pageOffset);
        downloadTextArtifact(
          json,
          `${stem}.mtyper-layout.json`,
          'application/json;charset=utf-8',
        );
        showToast(
          `Guion + Coordenadas (.mtyper-layout.json) exportado (${scope === 'page' ? 'página actual' : `${pages.length} págs.`}).`,
        );
        return;
      }

      if (format === 'csv') {
        const csv = buildTranslationScriptCsv(targetPages, activeProfile, pageOffset);
        downloadTextArtifact(csv, `${stem}-traduccion.csv`, 'text/csv;charset=utf-8');
        showToast(
          `Tabla CSV + Coordenadas (UTF-8 Excel) exportada (${scope === 'page' ? 'página actual' : `${pages.length} págs.`}).`,
        );
        return;
      }

      const txt = buildTranslationScriptText(targetPages, activeProfile, pageOffset);
      const ext = format === 'md' ? 'md' : 'txt';
      downloadTextArtifact(
        txt,
        `${stem}-guion.${ext}`,
        format === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8',
      );
      showToast(
        `Guion .${ext.toUpperCase()} exportado (${scope === 'page' ? 'página actual' : `${pages.length} págs.`}).`,
      );
    },
    [pages, activePage, activePageIndex, activeProfile, showToast],
  );

  const applyScriptEntriesImmediate = useCallback(
    (entries: ScriptCorrectionEntry[]) => {
      const applied = applyImportedScriptToPages(pagesRef.current, entries);
      commitPagesWithHistory(applied.pages, 'Importar guion / coordenadas');
      const parts: string[] = [];
      if (applied.createdCount > 0) {
        parts.push(`${applied.createdCount} globos colocados por coordenadas`);
      }
      if (applied.updatedCount > 0) {
        parts.push(`${applied.updatedCount} actualizados`);
      }
      if (applied.skippedCount > 0) {
        parts.push(`${applied.skippedCount} omitidos`);
      }
      showToast(`Guion importado: ${parts.join(' · ') || 'sin cambios'}.`);
    },
    [commitPagesWithHistory, showToast],
  );

  const handleImportScript = useCallback(
    async (file: File) => {
      try {
        const content = await file.text();
        const entries = parseImportedScript(content, file.name, activeProfile);
        if (entries.length === 0) {
          showToast(
            'No se encontraron líneas traducidas válidas en el archivo (verifica el formato TXT/CSV).',
            'error',
          );
          return;
        }
        const impact = inspectScriptImportImpact(pagesRef.current, entries);
        if (impact.shouldConfirm) {
          setPendingScriptImport({ fileName: file.name, entries, impact });
          return;
        }
        applyScriptEntriesImmediate(entries);
      } catch {
        showToast('Error al leer el archivo de guion.', 'error');
      }
    },
    [activeProfile, applyScriptEntriesImmediate, showToast],
  );

  // Startup: hydrate uploaded custom fonts + saved multi-page chapter from IndexedDB
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await hydratePersistedCustomFonts();
      if (!cancelled) setCustomFontVersion((v) => v + 1);

      const loaded = await loadActiveChapterFromIdb();
      if (cancelled) return;
      if (loaded.migrationWarning) {
        errorMonitor.report({
          level: 'warn',
          source: 'system',
          message: loaded.migrationWarning,
        });
      }
      if (loaded.session && loaded.session.pages.length > 0 && loaded.session.pages[0].rawImage) {
        const countLabel = `${loaded.session.pages.length} ${
          loaded.session.pages.length === 1 ? 'página' : 'páginas'
        }`;
        const msg = loaded.migrationWarning
          ? loaded.migrationWarning
          : loaded.migratedFromLegacy
            ? `Proyecto migrado a guardado por página (${countLabel}; respaldo anterior conservado).`
            : `Capítulo restaurado desde IndexedDB (${countLabel}).`;
        applyRestoredChapter(
          loaded.session,
          msg,
          loaded.migrationWarning ? 'error' : 'info',
        );
        setSessionHydrated(true);
        return;
      }

      await loadSamplePageImmediate();
      if (!cancelled) setSessionHydrated(true);
    })();

    return () => {
      cancelled = true;
    };
  }, [applyRestoredChapter, handleLoadSamplePage]);

  // Load HTMLImageElement whenever the active page's rawImage changes
  useEffect(() => {
    const rawSrc = activePage?.rawImage;
    const pageId = activePage?.id;
    const missingDims = !activePage?.width || !activePage?.height;
    if (!rawSrc) {
      setBaseImage(null);
      return;
    }
    let cancelled = false;
    void loadImageElement(rawSrc)
      .then((img) => {
        if (cancelled) return;
        setBaseImage(img);
        if (pageId && missingDims && img.naturalWidth > 0 && img.naturalHeight > 0) {
          updatePageById(pageId, (p) =>
            p.width && p.height
              ? p
              : { ...p, width: img.naturalWidth, height: img.naturalHeight },
          );
        }
      })
      .catch(() => {
        if (!cancelled) setBaseImage(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activePage?.id, activePage?.rawImage, activePage?.width, activePage?.height, updatePageById]);

  useEffect(() => {
    setCloneSourcePoint(null);
  }, [activePage?.id]);

  // Load HTMLImageElement whenever the active page's inpaintedImage changes
  useEffect(() => {
    const inpSrc = activePage?.inpaintedImage;
    if (!inpSrc) {
      setInpaintedImage(null);
      return;
    }
    let cancelled = false;
    void loadImageElement(inpSrc)
      .then((img) => {
        if (!cancelled) setInpaintedImage(img);
      })
      .catch(() => {
        if (!cancelled) setInpaintedImage(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activePage?.id, activePage?.inpaintedImage]);

  // Auto-save per-page chapter atomically to IndexedDB (incremental dirty-only, debounced)
  useEffect(() => {
    if (!sessionHydrated || pages.length === 0) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const now = new Date().toISOString();
      const snapshot: ChapterProjectSession = {
        version: 2,
        chapterId,
        savedAt: now,
        chapterTitle: activeProfile.seriesTitle,
        profileId: activeProfile.id,
        profileSnapshot: activeProfile,
        activePageIndex,
        pages,
      };
      void saveActiveChapterToIdb(snapshot).then((res) => {
        if (cancelled) return;
        if (res.ok) {
          setSessionSavedAt(new Date(now).toLocaleTimeString());
        } else {
          errorMonitor.report({
            level: 'error',
            source: 'system',
            message: `Error guardando sesión en IndexedDB: ${res.error}`,
          });
          showToast(
            `No se pudo guardar localmente (${res.error}). Se mantiene la versión anterior.`,
            'error',
          );
        }
      });
    }, 650);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [sessionHydrated, chapterId, activeProfile, activePageIndex, pages, showToast]);

  // Resolve fonts whenever active profile or custom fonts change
  useEffect(() => {
    let cancelled = false;
    void fontResolver.resolveProfileFonts(activeProfile).then((resolved) => {
      if (cancelled) return;
      setResolvedFonts(resolved);
      measurerRef.current.clearCache();
      setFontRevision((v) => v + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [activeProfile, localFontScan, customFontVersion]);

  // Dynamic layer operations
  const handleSelectLayer = useCallback(
    (layerId: string) => {
      updateActivePage((page) => ({ ...page, activeLayerId: layerId }));
    },
    [updateActivePage],
  );

  const handleAddLayer = useCallback(
    (kind: 'brush' | 'free-text') => {
      updateActivePage(
        (page) => {
          const created = createCustomLayer(kind, page.layers);
          const nextLayers = insertCustomLayer(page.layers, created);
          return { ...page, layers: nextLayers, activeLayerId: created.id };
        },
        kind === 'brush' ? 'Añadir capa Pincel' : 'Añadir capa Texto Libre',
      );
      if (kind === 'brush') {
        setToolMode('brush');
      }
      showToast(
        kind === 'brush'
          ? 'Nueva capa Pincel / Redraw creada y seleccionada.'
          : 'Nueva capa Texto Libre / SFX creada. Los globos nuevos se añadirán aquí.',
      );
    },
    [updateActivePage, showToast],
  );

  const handleDeleteLayer = useCallback(
    (layerId: string) => {
      updateActivePage(
        (page) => {
          const nextLayers = removeCustomLayer(page.layers, layerId);
          // Reassign any bubbles that lived on a deleted custom text layer back to default typesetting
          const nextBalloons = page.balloons.map((b) =>
            b.layerId === layerId ? { ...b, layerId: undefined } : b,
          );
          const nextActive =
            page.activeLayerId === layerId
              ? nextLayers[nextLayers.length - 1]?.id ?? BUILTIN_LAYER_IDS.typesetting
              : page.activeLayerId;
          return {
            ...page,
            layers: nextLayers,
            balloons: nextBalloons,
            activeLayerId: nextActive,
          };
        },
        'Eliminar capa',
      );
    },
    [updateActivePage],
  );

  const handleMoveLayer = useCallback(
    (layerId: string, direction: 'up' | 'down') => {
      updateActivePage(
        (page) => ({
          ...page,
          layers: moveLayerOrder(page.layers, layerId, direction),
        }),
        'Reordenar capa',
      );
    },
    [updateActivePage],
  );

  const handleUpdateLayer = useCallback(
    (
      layerId: string,
      patch: Partial<Omit<CanvasLayer, 'id' | 'kind' | 'builtIn'>>,
    ) => {
      const activeId = pagesRef.current[activePageIndexRef.current]?.id ?? 'p';
      updateActivePage(
        (page) => ({
          ...page,
          layers: patchLayer(page.layers, layerId, patch),
        }),
        'Editar capa',
        { mergeKey: `layer:${activeId}:${layerId}` },
      );
    },
    [updateActivePage],
  );

  // Brush stroke actions scoped to the active brush layer
  const handleAddBrushStroke = useCallback(
    (stroke: BrushStroke, layerId: string) => {
      updateActivePage(
        (page) => ({
          ...page,
          layers: page.layers.map((l) =>
            l.id === layerId && l.kind === 'brush'
              ? { ...l, strokes: [...(l.strokes ?? []), stroke] }
              : l,
          ),
        }),
        stroke.mode === 'clone' ? 'Clonar zona' : 'Trazo de pincel',
      );
    },
    [updateActivePage],
  );

  const handleUndoBrushStroke = useCallback(() => {
    handleUndo();
  }, [handleUndo]);

  const handleClearBrushStrokes = useCallback(() => {
    updateActivePage(
      (page) => {
        const target = resolveTargetBrushLayer(page.layers, page.activeLayerId);
        if (!target || target.locked) return page;
        return {
          ...page,
          layers: page.layers.map((l) => (l.id === target.id ? { ...l, strokes: [] } : l)),
        };
      },
      'Limpiar trazos de pincel',
    );
    showToast('Trazos limpiados en la capa Pincel activa.');
  }, [updateActivePage, showToast]);

  const handleBrushBlockedByLock = useCallback(
    (layerName: string) => {
      showToast(`No se puede pintar: la capa "${layerName}" está bloqueada u oculta.`, 'error');
    },
    [showToast],
  );

  const handleChangeBrushConfig = useCallback((patch: Partial<BrushConfig>) => {
    setBrushConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  // Multi-page navigation
  const handleSelectPage = useCallback(
    (nextIndex: number) => {
      if (nextIndex < 0 || nextIndex >= pages.length) return;
      setActivePageIndex(nextIndex);
      setSelectedBubbleId(null);
    },
    [pages.length],
  );

  const handleRemovePage = useCallback(
    (index: number) => {
      const current = pagesRef.current;
      if (current.length <= 1) return;
      const removedPage = current[index];
      if (!removedPage) return;
      const next = current.filter((_, idx) => idx !== index);
      pagesRef.current = next;
      setPages(next);

      // Prune deleted page from undo/redo history so deleted pages never cause stale steps or leaks
      const pruned = pruneDeletedPagesFromHistory(historyRef.current, [removedPage.id], next);
      historyRef.current = pruned.state;
      setHistoryState(pruned.state);
      scheduleRevokeBlobUrls(pruned.revokableBlobUrls);
      if (removedPage.rawImage.startsWith('blob:')) {
        scheduleRevokeBlobUrls([removedPage.rawImage]);
      }

      setActivePageIndex((curr) => {
        if (curr > index) return curr - 1;
        if (curr >= next.length) return Math.max(0, next.length - 1);
        return curr;
      });
      setSelectedBubbleId(null);
    },
    [scheduleRevokeBlobUrls],
  );

  // Batch upload (replace chapter when uploading via Archivo / Drag-Drop, or append via + Páginas)
  const executeUploadBatchImages = useCallback(
    async (imageFiles: File[], mode: 'replace' | 'append') => {
      try {
        const newPages: ChapterPage[] = [];
        for (const file of imageFiles) {
          const objectUrl = URL.createObjectURL(file);
          let width: number | undefined;
          let height: number | undefined;
          try {
            const img = await loadImageElement(objectUrl);
            if (img.naturalWidth > 0 && img.naturalHeight > 0) {
              width = img.naturalWidth;
              height = img.naturalHeight;
            }
          } catch {
            // Dimensions will be backfilled when activePage loads
          }
          newPages.push(
            createChapterPage(file.name, objectUrl, {
              width,
              height,
              isSamplePage: false,
            }),
          );
        }

        if (mode === 'replace') {
          revokeUnusedObjectUrls(pagesRef.current, newPages);
          switchChapterSession(generateChapterId());
          setPages(newPages);
          setActivePageIndex(0);
          setSelectedBubbleId(null);
          setToolMode('draw-bubble');
          showToast(
            newPages.length === 1
              ? `Página "${newPages[0].fileName}" cargada. Encierra los globos con Nuevo Globo (N).`
              : `Capítulo cargado con ${newPages.length} páginas ordenadas (${newPages[0].fileName} … ${newPages[newPages.length - 1].fileName}).`,
          );
        } else {
          setPages((prev) => {
            const startIndex = prev.length;
            setActivePageIndex(startIndex);
            return [...prev, ...newPages];
          });
          setSelectedBubbleId(null);
          showToast(`Se añadieron ${newPages.length} páginas al capítulo.`);
        }
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'Error al cargar las imágenes seleccionadas.',
          'error',
        );
      }
    },
    [showToast, switchChapterSession],
  );

  const handleUploadBatchImages = useCallback(
    async (files: File[], mode: 'replace' | 'append') => {
      const imageFiles = sortFilesNaturally(
        files.filter((f) => f.type.startsWith('image/')),
      );
      if (imageFiles.length === 0) {
        showToast('No se encontraron archivos de imagen válidos.', 'error');
        return;
      }

      if (mode === 'replace') {
        requestChapterReplace(
          `¿Reemplazar el capítulo actual por ${imageFiles.length} ${imageFiles.length === 1 ? 'imagen nueva' : 'imágenes nuevas'}?`,
          imageFiles.length === 1
            ? `Se abrirá "${imageFiles[0].name}" como un capítulo nuevo.`
            : `Se abrirán ${imageFiles.length} imágenes (${imageFiles[0].name} … ${imageFiles[imageFiles.length - 1].name}) como un capítulo nuevo.`,
          () => {
            void executeUploadBatchImages(imageFiles, 'replace');
          },
        );
        return;
      }

      await executeUploadBatchImages(imageFiles, 'append');
    },
    [executeUploadBatchImages, requestChapterReplace, showToast],
  );

  // Keyboard shortcuts (V/Esc=select, N/B=draw-bubble, P=brush, H=pan, PageUp/PageDown=pages, Ctrl+Z/Y=undo/redo, Delete=remove bubble)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (inEditable) return;

      const key = e.key.toLowerCase();

      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
          return;
        }
        if (key === 'y' || (key === 'z' && e.shiftKey)) {
          e.preventDefault();
          handleRedo();
          return;
        }
      }

      if (e.key === 'PageUp') {
        e.preventDefault();
        setActivePageIndex((idx) => Math.max(0, idx - 1));
        setSelectedBubbleId(null);
        return;
      }
      if (e.key === 'PageDown') {
        e.preventDefault();
        setActivePageIndex((idx) => Math.min(Math.max(0, pages.length - 1), idx + 1));
        setSelectedBubbleId(null);
        return;
      }

      if (key === 'v' || key === 'escape') setToolMode('select');
      else if (key === 'n' || key === 'b') setToolMode('draw-bubble');
      else if (key === 'p') setToolMode('brush');
      else if (key === 's') setToolMode('clone');
      else if (key === 'i') setToolMode('eyedropper');
      else if (key === 'h') setToolMode('pan');
      else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedBubbleId) {
        updateActivePage(
          (page) => ({
            ...page,
            balloons: page.balloons.filter((b) => b.id !== selectedBubbleId),
          }),
          'Borrar globo',
        );
        setSelectedBubbleId(null);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedBubbleId, pages.length, handleUndo, handleRedo, updateActivePage]);

  // Run pure core auto-fit engine across active page's bubbles
  const renderedBubbles: RenderedBubblePayload[] = useMemo(() => {
    void fontRevision;
    const measurer = measurerRef.current;

    return bubbles.map((bubble) => {
      const style = resolveBubbleStyle(activeProfile, bubble);
      const resolvedFamily =
        resolvedFonts?.[bubble.role]?.resolvedFamily ?? style.font.primaryFamily;
      const fontStack = buildCanvasFontStack(resolvedFamily, style.font.fallbacks);

      const layout = autoFitTextToBubble(bubble, style, measurer, {
        resolvedFontFamily: fontStack,
      });

      return {
        bubble,
        style,
        resolvedFontFamily: resolvedFamily,
        layout,
        paintFallbackCleanFill:
          !inpaintedImage &&
          bubble.role !== 'floating' &&
          bubble.role !== 'sfx' &&
          Boolean(bubble.translatedText.trim()),
      };
    });
  }, [bubbles, activeProfile, resolvedFonts, inpaintedImage, fontRevision]);

  const selectedPayload = useMemo(
    () => renderedBubbles.find((r) => r.bubble.id === selectedBubbleId) ?? null,
    [renderedBubbles, selectedBubbleId],
  );

  const handleDriverReady = useCallback((driver: IRenderDriver) => {
    driverRef.current = driver;
  }, []);

  const handleUpdateBubbleBox = useCallback(
    (id: string, nextBox: BoundingBox) => {
      updateActivePage(
        (page) => ({
          ...page,
          balloons: page.balloons.map((b) =>
            b.id === id ? { ...b, bbox: nextBox, manuallyEdited: true } : b,
          ),
        }),
        'Mover / ajustar globo',
      );
    },
    [updateActivePage],
  );

  const handleCreateBubbleBox = useCallback(
    (box: BoundingBox) => {
      if (!activePage) return;
      const pageId = activePage.id;
      const activeLayerSpec = activePage.layers.find((l) => l.id === activePage.activeLayerId);
      const isFreeTextLayer = activeLayerSpec?.kind === 'free-text';

      const id = `bubble-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      const created: MangaBubble = {
        id,
        bbox: box,
        shape: isFreeTextLayer ? 'rectangle' : defaultDrawShape,
        role: isFreeTextLayer ? 'sfx' : activeProfile.defaultRole,
        layerId: isFreeTextLayer ? activeLayerSpec.id : undefined,
        sourceText: autoOcrOnDraw ? 'Leyendo OCR...' : '',
        translatedText: isFreeTextLayer && !autoOcrOnDraw ? '¡SFX!' : '',
        manuallyEdited: true,
        visible: true,
      };

      updatePageById(
        pageId,
        (page) => ({
          ...page,
          balloons: [...page.balloons, created],
        }),
        'Crear globo',
      );
      setSelectedBubbleId(id);

      if (autoOcrOnDraw && baseImage && baseImageDataUrl) {
        void (async () => {
          activeAutoOcrJobsRef.current += 1;
          let resolvedSourceText = '';
          try {
            setPipelineProgress({
              stage: 'ocr',
              message: 'Auto-OCR leyendo nuevo globo...',
              percent: 25,
            });
            const result = await orchestratorRef.current.runSingleBubbleAutoOcr(
              baseImage,
              baseImageDataUrl,
              created,
              activeProfile,
              (ev) => {
                if (ev.stage !== 'complete') {
                  setPipelineProgress(ev);
                }
              },
            );
            resolvedSourceText = result.sourceText;
            updatePageById(pageId, (page) => ({
              ...page,
              balloons: page.balloons.map((b) =>
                b.id !== id
                  ? b
                  : {
                      ...b,
                      sourceText: result.sourceText || '',
                      translatedText: result.translatedText ?? b.translatedText,
                      role: result.role ?? b.role,
                      confidence: result.confidence ?? b.confidence,
                      ocrConfidence: result.ocrConfidence ?? b.ocrConfidence,
                      ocrStatus: result.ocrStatus ?? b.ocrStatus,
                      ocrUncertainReason: result.ocrUncertainReason,
                      ocrLineBoxes: result.ocrLineBoxes ?? b.ocrLineBoxes,
                    },
              ),
            }));
          } catch (err) {
            const shortReason =
              err instanceof Error ? err.message.slice(0, 90) : 'Error de red / timeout';
            updatePageById(pageId, (page) => ({
              ...page,
              balloons: page.balloons.map((b) =>
                b.id === id ? { ...b, sourceText: `[Reintentar OCR: ${shortReason}]` } : b,
              ),
            }));
            showToast(`Auto-OCR: ${shortReason}`, 'error');
          } finally {
            // Guarantee bubble never stays frozen on "Leyendo OCR..."
            if (!resolvedSourceText) {
              updatePageById(pageId, (page) => ({
                ...page,
                balloons: page.balloons.map((b) =>
                  b.id === id && b.sourceText === 'Leyendo OCR...'
                    ? { ...b, sourceText: '' }
                    : b,
                ),
              }));
            }
            activeAutoOcrJobsRef.current = Math.max(0, activeAutoOcrJobsRef.current - 1);
            if (activeAutoOcrJobsRef.current === 0) {
              setPipelineProgress(null);
            }
          }
        })();
      }
    },
    [
      activePage,
      activeProfile,
      autoOcrOnDraw,
      baseImage,
      baseImageDataUrl,
      defaultDrawShape,
      showToast,
      updatePageById,
    ],
  );

  const handleAddQuickBubble = useCallback(() => {
    const w = baseImage?.naturalWidth ?? 960;
    const h = baseImage?.naturalHeight ?? 1360;
    handleCreateBubbleBox({
      x: Math.round(w * 0.34),
      y: Math.round(h * 0.38),
      width: 240,
      height: 170,
    });
  }, [baseImage, handleCreateBubbleBox]);

  const handleUpdateBubble = useCallback(
    (id: string, patch: Partial<MangaBubble>) => {
      const activeId = pagesRef.current[activePageIndexRef.current]?.id ?? 'p';
      const label =
        patch.translatedText !== undefined || patch.sourceText !== undefined
          ? 'Editar texto de globo'
          : 'Editar estilo de globo';
      updateActivePage(
        (page) => ({
          ...page,
          balloons: page.balloons.map((b) =>
            b.id === id ? { ...b, ...patch, manuallyEdited: true } : b,
          ),
        }),
        label,
        { mergeKey: `bubble:${activeId}:${id}:${label}` },
      );
    },
    [updateActivePage],
  );

  const handleToggleBubbleVisible = useCallback(
    (id: string) => {
      updateActivePage(
        (page) => ({
          ...page,
          balloons: page.balloons.map((b) =>
            b.id === id ? { ...b, visible: b.visible === false } : b,
          ),
        }),
        'Mostrar / ocultar globo',
      );
    },
    [updateActivePage],
  );

  const handleToggleBubbleLocked = useCallback(
    (id: string) => {
      updateActivePage(
        (page) => ({
          ...page,
          balloons: page.balloons.map((b) => (b.id === id ? { ...b, locked: !b.locked } : b)),
        }),
        'Bloquear / desbloquear globo',
      );
    },
    [updateActivePage],
  );

  const handleDeleteBubble = useCallback(
    (id: string) => {
      updateActivePage(
        (page) => ({
          ...page,
          balloons: page.balloons.filter((b) => b.id !== id),
        }),
        'Borrar globo',
      );
      setSelectedBubbleId((curr) => (curr === id ? null : curr));
    },
    [updateActivePage],
  );

  // Fonts & Profiles
  const handleScanLocalFonts = useCallback(async () => {
    const result = await fontResolver.scanLocalFonts();
    setLocalFontScan(result);
    if (result.granted) {
      showToast(`Se detectaron ${result.count} familias de fuentes locales.`);
    } else if (result.error) {
      showToast(result.error, 'error');
    }
  }, [showToast]);

  const handleUpdateProfileStyle = useCallback(
    (role: TextRole, patch: Partial<RoleStyleRule>) => {
      setProfiles((prev) =>
        prev.map((profile) =>
          profile.id !== activeProfile.id
            ? profile
            : {
                ...profile,
                updatedAt: new Date().toISOString(),
                styles: {
                  ...profile.styles,
                  [role]: { ...profile.styles[role], ...patch },
                },
              },
        ),
      );
    },
    [activeProfile.id],
  );

  const handleUpdateProfileFont = useCallback(
    (role: TextRole, primaryFamily: string, googleFontName?: string) => {
      setProfiles((prev) =>
        prev.map((profile) =>
          profile.id !== activeProfile.id
            ? profile
            : {
                ...profile,
                updatedAt: new Date().toISOString(),
                styles: {
                  ...profile.styles,
                  [role]: {
                    ...profile.styles[role],
                    font: {
                      ...profile.styles[role].font,
                      primaryFamily,
                      googleFontName: googleFontName || undefined,
                    },
                  },
                },
              },
        ),
      );
    },
    [activeProfile.id],
  );

  const handleUpdateGlossary = useCallback(
    (glossary: Record<string, string>) => {
      setProfiles((prev) =>
        prev.map((profile) =>
          profile.id !== activeProfile.id
            ? profile
            : { ...profile, glossary, updatedAt: new Date().toISOString() },
        ),
      );
    },
    [activeProfile.id],
  );

  const handleDuplicateProfile = useCallback(
    (name: string, seriesTitle: string) => {
      const created = createDuplicatedProfile(activeProfile, name, seriesTitle);
      setProfiles((prev) => [...prev, created]);
      setActiveProfileId(created.id);
      showToast(`Perfil "${created.name}" creado y guardado.`);
    },
    [activeProfile, showToast],
  );

  const handleSaveProfileFromModal = useCallback(
    (profile: ProjectProfile, isNew: boolean) => {
      setProfiles((prev) =>
        isNew
          ? [...prev, profile]
          : prev.map((p) => (p.id === profile.id ? profile : p)),
      );
      setActiveProfileId(profile.id);
      showToast(
        isNew
          ? `Perfil "${profile.name}" creado y activado.`
          : `Perfil "${profile.name}" actualizado.`,
      );
    },
    [showToast],
  );

  const handleDeleteProfile = useCallback(
    (profileId: string) => {
      setProfiles((prev) => {
        const remaining = prev.filter((p) => p.id !== profileId);
        if (remaining.length === 0) return prev;
        if (activeProfileId === profileId) {
          setActiveProfileId(remaining[0].id);
        }
        return remaining;
      });
      showToast('Perfil personalizado eliminado.');
    },
    [activeProfileId, showToast],
  );

  const handleExportProfileJson = useCallback(
    (targetProfile: ProjectProfile = activeProfile) => {
      downloadProfileAsJson(targetProfile);
      showToast(`Perfil "${targetProfile.name}" exportado (.profile.json).`);
    },
    [activeProfile, showToast],
  );

  const handleImportProfileJson = useCallback(
    async (file: File) => {
      const result = await parseProfileJsonFile(file);
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      const imported = result.profile;
      setProfiles((prev) => {
        const exists = prev.some((p) => p.id === imported.id);
        return exists
          ? prev.map((p) => (p.id === imported.id ? imported : p))
          : [...prev, imported];
      });
      setActiveProfileId(imported.id);
      showToast(`Perfil "${imported.name}" importado y fuentes precargadas.`);
    },
    [showToast],
  );

  // AI Pipeline Execution
  const handleChangeAIConfig = useCallback((patch: Partial<AIPipelineConfig>) => {
    setAiConfig((prev) => {
      const next = { ...prev, ...patch };
      orchestratorRef.current.updateConfig(next);
      return next;
    });
  }, []);

  const handleRunFullPipeline = useCallback(async () => {
    if (!activePage || !baseImage || !baseImageDataUrl) return;
    const pageId = activePage.id;
    try {
      const {
        bubbles: nextBubbles,
        inpaintedUrl,
        translationError,
      } = await orchestratorRef.current.runFullPipeline(
        baseImage,
        baseImageDataUrl,
        activeProfile,
        bubbles,
        isSamplePage,
        (ev) => setPipelineProgress(ev),
      );
      const skippedUnsafe = orchestratorRef.current.getLastSkippedUnsafeBubbleIds();
      const skippedUnsafeSet = new Set(skippedUnsafe);
      const { eligible: eligibleForClean } = getEligibleBubblesForClean(nextBubbles);
      const cleanedIds = eligibleForClean
        .map((b) => b.id)
        .filter((id) => !skippedUnsafeSet.has(id));
      const compactInpaintSrc = dataUrlToCompactImageSrc(inpaintedUrl);

      const applyPipelinePage = (page: ChapterPage): ChapterPage => {
        const nextPage: ChapterPage = {
          ...page,
          balloons: nextBubbles,
          inpaintedImage: compactInpaintSrc,
          cleanedBubbleIds: cleanedIds,
          cleanError: undefined,
          cleanSkippedUnsafeIds: skippedUnsafe.length > 0 ? skippedUnsafe : undefined,
        };
        const cleanAssessment = assessPageCleanState(nextPage);
        return {
          ...nextPage,
          cleanStatus: cleanAssessment.state === 'no-bubbles' ? 'done' : cleanAssessment.state,
        };
      };

      const updatedPagesSnapshot = pagesRef.current.map((page) =>
        page.id === pageId ? applyPipelinePage(page) : page,
      );
      updatePageById(pageId, applyPipelinePage, 'Todo en esta página');
      setSelectedBubbleId(nextBubbles[0]?.id ?? null);
      setToolMode('select');

      if (translationError) {
        const failureReport = buildTranslationFailureReport({
          pages: updatedPagesSnapshot,
          activePageId: pageId,
          operationLabel: 'Pipeline IA (etapa de traducción)',
          rawError: translationError,
          preservedLocalWork: true,
        });
        if (failureReport) {
          setTranslationFailureReport(failureReport);
        }
        return;
      }

      if (aiConfig.mode !== 'local-demo') {
        const partialReport = buildTranslationFailureReport({
          pages: updatedPagesSnapshot,
          activePageId: pageId,
          operationLabel: 'Pipeline IA (página actual)',
          preservedLocalWork: true,
        });
        if (partialReport) {
          setTranslationFailureReport(partialReport);
          return;
        }
      }

      if (skippedUnsafe.length > 0) {
        showToast(
          `Pipeline completado, pero ${skippedUnsafe.length} globo(s) no se limpiaron porque no se pudo crear una máscara segura.`,
          'error',
        );
      } else {
        showToast(`Pipeline completado: ${nextBubbles.length} globos limpios y autoajustados.`);
      }
    } catch (err) {
      const failureReport = buildTranslationFailureReport({
        pages: pagesRef.current,
        activePageId: pageId,
        operationLabel: 'Pipeline IA (página actual)',
        rawError: err,
        preservedLocalWork: false,
      });
      if (failureReport) {
        setTranslationFailureReport(failureReport);
      } else {
        showToast(
          err instanceof Error ? err.message : 'Error al ejecutar el pipeline de IA.',
          'error',
        );
      }
    } finally {
      setPipelineProgress(null);
    }
  }, [activePage, baseImage, baseImageDataUrl, activeProfile, aiConfig.mode, bubbles, isSamplePage, showToast, updatePageById]);

  const handleAutoDetectPage = useCallback(async () => {
    if (!activePage || !baseImage) return;
    const pageId = activePage.id;
    const runChapterId = chapterIdRef.current;
    try {
      setPipelineProgress({
        stage: 'ocr',
        message: 'Auto-detectando globos, texto flotante y SFX...',
        percent: 10,
      });
      const { bubbles: detected, skippedWatermarks } =
        await orchestratorRef.current.runAutoDetectPage(baseImage, (ev) =>
          setPipelineProgress(ev),
        );
      if (chapterIdRef.current !== runChapterId) return;

      updatePageById(
        pageId,
        (page) => {
          const { merged } = mergeDetectedBubblesPreservingExisting(page.balloons, detected);
          return {
            ...page,
            balloons: merged,
            isSamplePage: false,
            ocrReadStatus: 'done',
            ocrReadError: undefined,
          };
        },
        'Auto-Detectar página',
      );

      if (detected.length === 0) {
        showToast('Página marcada como leída (0 regiones detectadas con los filtros actuales).');
        return;
      }
      setSelectedBubbleId((curr) => curr ?? detected[0]?.id ?? null);
      const wmNote =
        skippedWatermarks > 0 ? ` (${skippedWatermarks} marca(s) de agua ignoradas)` : '';
      showToast(`Auto-Detector encontró y leyó ${detected.length} regiones${wmNote}.`);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error en Auto-Detector local.';
      showToast(message, 'error');
    } finally {
      setPipelineProgress(null);
    }
  }, [activePage, baseImage, showToast, updatePageById]);

  const executeChapterBatchRead = useCallback(
    async (mode: ChapterBatchReadMode, targetPageIds?: string[]) => {
      if (batchRunningRef.current || pagesRef.current.length === 0) return;

      const runChapterId = chapterIdRef.current;
      batchRunningRef.current = true;
      batchCancelRef.current = false;
      setBatchSummary(null);

      try {
        const summary = await runChapterBatchRead<ChapterPage, HTMLImageElement>({
          mode,
          targetPageIds,
          getLatestPages: () => pagesRef.current,
          isChapterActive: () => chapterIdRef.current === runChapterId,
          isCancelled: () => batchCancelRef.current,
          loadPageImage: (page) => loadImageElement(page.rawImage),
          releasePageImage: (img) => {
            img.onload = null;
            img.onerror = null;
            img.src = '';
          },
          detectPage: (img) => orchestratorRef.current.runAutoDetectPage(img),
          applyPageOutcome: (pageId, outcome) => {
            if (chapterIdRef.current !== runChapterId) return null;

            const applyToPage = (page: ChapterPage): ChapterPage => {
              if (!outcome.ok) {
                return {
                  ...page,
                  ocrReadStatus: 'failed',
                  ocrReadError: outcome.error,
                };
              }
              const { merged } = mergeDetectedBubblesPreservingExisting(
                page.balloons,
                outcome.detectedBubbles,
              );
              return {
                ...page,
                balloons: merged,
                isSamplePage: false,
                ocrReadStatus: 'done',
                ocrReadError: undefined,
              };
            };

            const nextSnapshot = pagesRef.current.map((p) =>
              p.id === pageId ? applyToPage(p) : p,
            );
            pagesRef.current = nextSnapshot;
            setPages((prev) => prev.map((p) => (p.id === pageId ? applyToPage(p) : p)));
            return nextSnapshot;
          },
          saveChapterAfterPage: async (pagesSnapshot) => {
            if (chapterIdRef.current !== runChapterId) return;
            const now = new Date().toISOString();
            const res = await saveActiveChapterToIdb({
              version: 2,
              chapterId: runChapterId,
              savedAt: now,
              chapterTitle: activeProfileRef.current.seriesTitle,
              profileId: activeProfileRef.current.id,
              profileSnapshot: activeProfileRef.current,
              activePageIndex: activePageIndexRef.current,
              pages: pagesSnapshot,
            });
            if (chapterIdRef.current !== runChapterId) return;
            if (res.ok) {
              setSessionSavedAt(new Date(now).toLocaleTimeString());
            } else {
              errorMonitor.report({
                level: 'error',
                source: 'system',
                message: `Error guardando progreso de lectura por capítulo: ${res.error}`,
              });
            }
          },
          onProgress: (prog) => {
            if (chapterIdRef.current === runChapterId) {
              setBatchProgress(prog);
            }
          },
        });

        if (chapterIdRef.current !== runChapterId || summary.abortedByChapterChange) {
          return;
        }

        const shouldShowModal =
          summary.failedPages.length > 0 ||
          summary.partialManualPages.length > 0 ||
          summary.zeroBubblePages.length > 0 ||
          summary.cancelled;

        if (shouldShowModal) {
          setBatchSummary(summary);
        }

        if (summary.cancelled) {
          showToast(
            `Lectura cancelada (${summary.newlyReadCount} páginas guardadas; puedes continuar luego).`,
          );
        } else if (summary.newlyReadCount === 0 && summary.failedPages.length === 0) {
          if (summary.partialManualPages.length > 0) {
            showToast(
              `Hay ${summary.partialManualPages.length} página(s) con globos manuales sin leer completas. Revísalas en el resumen.`,
            );
          } else {
            showToast('Todas las páginas del capítulo ya estaban leídas.');
          }
        } else {
          const failNote =
            summary.failedPages.length > 0
              ? ` · ${summary.failedPages.length} fallida(s)`
              : '';
          showToast(
            `Lectura del capítulo completada: ${summary.newlyReadCount} leídas · ${summary.skippedCount} omitidas${failNote}.`,
            summary.failedPages.length > 0 ? 'error' : 'info',
          );
        }
      } finally {
        batchRunningRef.current = false;
        if (chapterIdRef.current === runChapterId) {
          setBatchProgress(null);
        }
      }
    },
    [showToast],
  );

  const requestChapterBatchRead = useCallback(
    (mode: ChapterBatchReadMode, targetPageIds?: string[]) => {
      if (batchRunningRef.current || batchCleanRunningRef.current || pagesRef.current.length === 0) {
        return;
      }

      const effectiveLang =
        aiConfig.sourceLang === 'ja' || aiConfig.sourceLang === 'ko'
          ? aiConfig.sourceLang
          : aiConfig.sourceLang === 'auto' &&
              (activeProfile.sourceLang === 'ja' || activeProfile.sourceLang === 'ko')
            ? activeProfile.sourceLang
            : null;

      if (effectiveLang) {
        setPendingLangWarning({ lang: effectiveLang, mode, targetPageIds });
        return;
      }

      guardBatchStartWithHistoryNotice('read', () => {
        void executeChapterBatchRead(mode, targetPageIds);
      });
    },
    [
      activeProfile.sourceLang,
      aiConfig.sourceLang,
      executeChapterBatchRead,
      guardBatchStartWithHistoryNotice,
    ],
  );

  const handleCancelChapterBatchRead = useCallback(() => {
    batchCancelRef.current = true;
    setBatchProgress((prev) => (prev ? { ...prev, cancelling: true } : prev));
  }, []);

  const handleOpenBatchAuditSummary = useCallback(() => {
    setBatchSummary(
      buildChapterReadAuditSummary(pagesRef.current, {
        mode: 'unread-empty',
        newlyReadCount: 0,
        skippedCount: 0,
        cancelled: false,
        abortedByChapterChange: false,
      }),
    );
  }, []);

  const executeChapterBatchClean = useCallback(
    async (mode: ChapterBatchCleanMode, targetPageIds?: string[]) => {
      if (
        batchCleanRunningRef.current ||
        batchRunningRef.current ||
        pagesRef.current.length === 0
      ) {
        return;
      }

      const runChapterId = chapterIdRef.current;
      batchCleanRunningRef.current = true;
      batchCleanCancelRef.current = false;
      setBatchCleanSummary(null);

      try {
        const summary = await runChapterBatchClean<ChapterPage, HTMLImageElement>({
          mode,
          targetPageIds,
          getLatestPages: () => pagesRef.current,
          isChapterActive: () => chapterIdRef.current === runChapterId,
          isCancelled: () => batchCleanCancelRef.current,
          loadImage: (src) => loadImageElement(src),
          releaseImage: (img) => {
            img.onload = null;
            img.onerror = null;
            img.src = '';
          },
          cleanPageBubbles: async ({ rawImage, existingInpaintedImage, targetBubbles }) => {
            const dataUrl = await orchestratorRef.current.runBubblesInpaint(
              rawImage,
              existingInpaintedImage,
              targetBubbles,
            );
            const skippedUnsafeIds = orchestratorRef.current.getLastSkippedUnsafeBubbleIds();
            return {
              inpaintedSrc: dataUrlToCompactImageSrc(dataUrl),
              skippedUnsafeIds,
            };
          },
          applyPageCleanOutcome: (pageId, outcome) => {
            if (chapterIdRef.current !== runChapterId) return null;

            let supersededBlobUrl: string | null = null;

            const applyToPage = (page: ChapterPage): ChapterPage => {
              if (!outcome.ok) {
                return {
                  ...page,
                  cleanStatus: 'failed',
                  cleanError: outcome.error,
                };
              }
              if (
                page.inpaintedImage &&
                page.inpaintedImage.startsWith('blob:') &&
                page.inpaintedImage !== outcome.inpaintedSrc
              ) {
                supersededBlobUrl = page.inpaintedImage;
              }
              const mergedCleanedIds = mergeCleanedBubbleIds(
                page.cleanedBubbleIds,
                outcome.newlyCleanedIds,
                outcome.wasFullReclean,
              );
              const cleanedSet = new Set(mergedCleanedIds);
              const nextUnsafe = Array.from(
                new Set([
                  ...(outcome.wasFullReclean ? [] : (page.cleanSkippedUnsafeIds ?? [])),
                  ...outcome.skippedUnsafeIds,
                ]),
              ).filter((id) => !cleanedSet.has(id));

              const nextPage: ChapterPage = {
                ...page,
                inpaintedImage: outcome.inpaintedSrc,
                cleanedBubbleIds: mergedCleanedIds,
                cleanError: undefined,
                cleanSkippedUnsafeIds: nextUnsafe.length > 0 ? nextUnsafe : undefined,
              };
              const nextAssessment = assessPageCleanState(nextPage);
              return {
                ...nextPage,
                cleanStatus:
                  nextAssessment.state === 'no-bubbles' ? 'done' : nextAssessment.state,
              };
            };

            const nextSnapshot = pagesRef.current.map((p) =>
              p.id === pageId ? applyToPage(p) : p,
            );
            pagesRef.current = nextSnapshot;
            setPages((prev) => prev.map((p) => (p.id === pageId ? applyToPage(p) : p)));

            if (supersededBlobUrl) {
              const urlToRevoke = supersededBlobUrl;
              window.setTimeout(() => {
                URL.revokeObjectURL(urlToRevoke);
              }, 2000);
            }

            return nextSnapshot;
          },
          saveChapterAfterPage: async (pagesSnapshot) => {
            if (chapterIdRef.current !== runChapterId) return;
            const now = new Date().toISOString();
            const res = await saveActiveChapterToIdb({
              version: 2,
              chapterId: runChapterId,
              savedAt: now,
              chapterTitle: activeProfileRef.current.seriesTitle,
              profileId: activeProfileRef.current.id,
              profileSnapshot: activeProfileRef.current,
              activePageIndex: activePageIndexRef.current,
              pages: pagesSnapshot,
            });
            if (chapterIdRef.current !== runChapterId) return;
            if (res.ok) {
              setSessionSavedAt(new Date(now).toLocaleTimeString());
            } else {
              errorMonitor.report({
                level: 'error',
                source: 'system',
                message: `Error guardando progreso de limpieza por capítulo: ${res.error}`,
              });
            }
          },
          onProgress: (prog) => {
            if (chapterIdRef.current === runChapterId) {
              setBatchCleanProgress(prog);
            }
          },
        });

        if (chapterIdRef.current !== runChapterId || summary.abortedByChapterChange) {
          return;
        }

        const shouldShowModal =
          summary.failedPages.length > 0 ||
          summary.reviewPages.length > 0 ||
          summary.skippedUnsafePages.length > 0 ||
          summary.cancelled;

        if (shouldShowModal) {
          setBatchCleanSummary(summary);
        }

        if (summary.cancelled) {
          showToast(
            `Limpieza cancelada (${summary.newlyCleanedPagesCount} páginas guardadas; puedes reanudar luego).`,
          );
        } else if (
          summary.newlyCleanedPagesCount === 0 &&
          summary.failedPages.length === 0
        ) {
          if (summary.reviewPages.length > 0) {
            showToast(
              `No hay pendientes nuevos, pero hay ${summary.reviewPages.length} página(s) antigua(s) por revisar.`,
            );
          } else {
            showToast('Todos los globos elegibles del capítulo ya estaban limpios.');
          }
        } else {
          const failNote =
            summary.failedPages.length > 0
              ? ` · ${summary.failedPages.length} fallida(s)`
              : '';
          showToast(
            `Limpieza completada: ${summary.newlyCleanedPagesCount} págs. (${summary.newlyCleanedBubblesCount} globos) · ${summary.skippedCount} omitidas${failNote}.`,
            summary.failedPages.length > 0 ? 'error' : 'info',
          );
        }
      } finally {
        batchCleanRunningRef.current = false;
        if (chapterIdRef.current === runChapterId) {
          setBatchCleanProgress(null);
        }
      }
    },
    [showToast],
  );

  const requestChapterBatchClean = useCallback(
    (mode: ChapterBatchCleanMode, targetPageIds?: string[]) => {
      if (
        batchCleanRunningRef.current ||
        batchRunningRef.current ||
        pagesRef.current.length === 0
      ) {
        return;
      }
      guardBatchStartWithHistoryNotice('clean', () => {
        void executeChapterBatchClean(mode, targetPageIds);
      });
    },
    [executeChapterBatchClean, guardBatchStartWithHistoryNotice],
  );

  const handleCancelChapterBatchClean = useCallback(() => {
    batchCleanCancelRef.current = true;
    setBatchCleanProgress((prev) => (prev ? { ...prev, cancelling: true } : prev));
  }, []);

  const handleOpenBatchCleanSummary = useCallback(() => {
    setBatchCleanSummary(
      buildChapterCleanAuditSummary(pagesRef.current, {
        mode: 'pending',
        newlyCleanedPagesCount: 0,
        newlyCleanedBubblesCount: 0,
        skippedCount: 0,
        cancelled: false,
        abortedByChapterChange: false,
      }),
    );
  }, []);

  const handleMarkLegacyPageClean = useCallback(
    (pageId: string) => {
      const nextPages = pagesRef.current.map((p) => {
        if (p.id !== pageId) return p;
        const { eligible } = getEligibleBubblesForClean(p.balloons);
        return {
          ...p,
          cleanedBubbleIds: eligible.map((b) => b.id),
          cleanStatus: 'done' as const,
          cleanError: undefined,
        };
      });
      pagesRef.current = nextPages;
      setPages(nextPages);
      setBatchCleanSummary((prev) =>
        prev
          ? buildChapterCleanAuditSummary(nextPages, {
              mode: prev.mode,
              newlyCleanedPagesCount: prev.newlyCleanedPagesCount,
              newlyCleanedBubblesCount: prev.newlyCleanedBubblesCount,
              skippedCount: prev.skippedCount,
              cancelled: prev.cancelled,
              abortedByChapterChange: false,
            })
          : null,
      );
      showToast('Página marcada como revisada y limpia.');
    },
    [showToast],
  );

  const handleCleanSingleBubble = useCallback(
    async (bubble: MangaBubble) => {
      if (!activePage || !baseImage) return;
      const pageId = activePage.id;
      try {
        setPipelineProgress({
          stage: 'inpaint',
          message: 'Limpiando globo seleccionado...',
          percent: 25,
        });
        const cleanedUrl = await orchestratorRef.current.runSingleBubbleInpaint(
          baseImage,
          inpaintedImage,
          bubble,
          (ev) => setPipelineProgress(ev),
        );
        const skippedUnsafe = orchestratorRef.current.getLastSkippedUnsafeBubbleIds();
        const compactInpaintSrc = dataUrlToCompactImageSrc(cleanedUrl);
        updatePageById(
          pageId,
          (page) => {
            const isLegacyUnknown =
              page.inpaintedImage !== null && page.cleanedBubbleIds === undefined;
            if (skippedUnsafe.length > 0) {
              const nextUnsafe = Array.from(
                new Set([...(page.cleanSkippedUnsafeIds ?? []), ...skippedUnsafe]),
              );
              return {
                ...page,
                inpaintedImage: compactInpaintSrc,
                cleanSkippedUnsafeIds: nextUnsafe,
              };
            }
            if (isLegacyUnknown) {
              // Preserve legacy "por revisar" status because other pre-existing bubbles remain unknown
              return {
                ...page,
                inpaintedImage: compactInpaintSrc,
                cleanStatus: 'review',
              };
            }
            const nextCleanedIds = mergeCleanedBubbleIds(page.cleanedBubbleIds, [bubble.id], false);
            const nextUnsafe = (page.cleanSkippedUnsafeIds ?? []).filter((id) => id !== bubble.id);
            const nextPage: ChapterPage = {
              ...page,
              inpaintedImage: compactInpaintSrc,
              cleanedBubbleIds: nextCleanedIds,
              cleanError: undefined,
              cleanSkippedUnsafeIds: nextUnsafe.length > 0 ? nextUnsafe : undefined,
            };
            const nextAssessment = assessPageCleanState(nextPage);
            return {
              ...nextPage,
              cleanStatus: nextAssessment.state === 'no-bubbles' ? 'done' : nextAssessment.state,
            };
          },
          'Limpiar globo',
        );
        if (skippedUnsafe.length > 0) {
          showToast(
            'No se pudo crear una máscara segura para este globo; no se limpió para no borrar el marco/fondo.',
            'error',
          );
        } else {
          showToast('Globo limpiado correctamente.');
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Error al limpiar el globo.';
        showToast(message, 'error');
      } finally {
        setPipelineProgress(null);
      }
    },
    [activePage, baseImage, inpaintedImage, showToast, updatePageById],
  );

  const handleRereadBubblesWithGemini = useCallback(
    async (targets: MangaBubble[]) => {
      if (!activePage || !baseImage || targets.length === 0) return;
      const pageId = activePage.id;
      const targetIds = targets.map((t) => t.id);
      if (!aiConfig.geminiApiKey.trim()) {
        const failureReport = buildTranslationFailureReport({
          pages: pagesRef.current,
          activePageId: pageId,
          operationLabel: `Releer ${targets.length} globo(s) con Gemini`,
          rawError: new Error(
            'Configura tu API Key de Gemini en Ajustes IA para releer globos con Gemini.',
          ),
          targetBubbleIds: targetIds,
        });
        if (failureReport) {
          setTranslationFailureReport(failureReport);
        }
        return;
      }
      try {
        setPipelineProgress({
          stage: 'ocr',
          message: `Releyendo ${targets.length} globo(s) con Gemini Vision...`,
          percent: 25,
        });
        const patches = await orchestratorRef.current.rereadBubblesWithGeminiVision(
          baseImage,
          targets,
          activeProfile,
          (ev) => setPipelineProgress(ev),
        );
        if (patches.size === 0) {
          const failureReport = buildTranslationFailureReport({
            pages: pagesRef.current,
            activePageId: pageId,
            operationLabel: `Releer ${targets.length} globo(s) con Gemini`,
            rawError: new Error('Gemini no devolvió cambios para los globos seleccionados.'),
            targetBubbleIds: targetIds,
          });
          if (failureReport) {
            setTranslationFailureReport(failureReport);
          }
          return;
        }
        updatePageById(
          pageId,
          (page) => ({
            ...page,
            balloons: page.balloons.map((b) => {
              const patch = patches.get(b.id);
              return patch ? { ...b, ...patch } : b;
            }),
          }),
          'Releer con Gemini',
        );
        showToast(
          `Gemini releyó ${patches.size} globo${patches.size === 1 ? '' : 's'} correctamente.`,
        );
      } catch (err) {
        const failureReport = buildTranslationFailureReport({
          pages: pagesRef.current,
          activePageId: pageId,
          operationLabel: `Releer ${targets.length} globo(s) con Gemini`,
          rawError: err,
          targetBubbleIds: targetIds,
        });
        if (failureReport) {
          setTranslationFailureReport(failureReport);
        } else {
          const message =
            err instanceof Error ? err.message : 'Error al releer con Gemini Vision.';
          showToast(message, 'error');
        }
      } finally {
        setPipelineProgress(null);
      }
    },
    [activePage, activeProfile, aiConfig.geminiApiKey, baseImage, showToast, updatePageById],
  );

  const handleRunSingleStage = useCallback(
    async (stage: 'ocr' | 'inpaint' | 'translate') => {
      if (!activePage || !baseImage || !baseImageDataUrl) return;
      const pageId = activePage.id;
      try {
        if (stage === 'ocr') {
          setPipelineProgress({ stage: 'ocr', message: 'Ejecutando OCR...', percent: 25 });
          const detected = await orchestratorRef.current.runOcr(
            baseImageDataUrl,
            baseImage.naturalWidth,
            baseImage.naturalHeight,
            activeProfile,
            bubbles.length > 0 ? bubbles : undefined,
            baseImage,
            (ev) => setPipelineProgress(ev),
            isSamplePage,
          );
          updatePageById(pageId, (page) => ({ ...page, balloons: detected }), 'Leer OCR en página');
          setSelectedBubbleId(detected[0]?.id ?? null);
          showToast(`OCR procesó ${detected.length} globos.`);
        } else if (stage === 'inpaint') {
          if (bubbles.length === 0) {
            showToast('Crea o detecta globos antes de ejecutar Inpainting.', 'error');
            return;
          }
          setPipelineProgress({ stage: 'inpaint', message: 'Iniciando limpieza de globos...', percent: 15 });
          const skippedSfx = bubbles.filter((b) => shouldSkipBubbleInPageInpaint(b)).length;
          const cleanedUrl = await orchestratorRef.current.runInpaint(
            baseImage,
            bubbles,
            (ev) => setPipelineProgress(ev),
          );
          const skippedUnsafe = orchestratorRef.current.getLastSkippedUnsafeBubbleIds();
          const skippedUnsafeSet = new Set(skippedUnsafe);
          const { eligible: eligibleForClean } = getEligibleBubblesForClean(bubbles);
          const cleanedIds = eligibleForClean
            .map((b) => b.id)
            .filter((id) => !skippedUnsafeSet.has(id));
          const compactInpaintSrc = dataUrlToCompactImageSrc(cleanedUrl);
          updatePageById(
            pageId,
            (page) => {
              const nextPage: ChapterPage = {
                ...page,
                inpaintedImage: compactInpaintSrc,
                cleanedBubbleIds: cleanedIds,
                cleanError: undefined,
                cleanSkippedUnsafeIds: skippedUnsafe.length > 0 ? skippedUnsafe : undefined,
              };
              const nextAssessment = assessPageCleanState(nextPage);
              return {
                ...nextPage,
                cleanStatus: nextAssessment.state === 'no-bubbles' ? 'done' : nextAssessment.state,
              };
            },
            'Limpiar página',
          );
          if (skippedUnsafe.length > 0) {
            const unsafeNums = skippedUnsafe
              .map((sid) => {
                const idx = bubbles.findIndex((b) => b.id === sid);
                return idx >= 0 ? `#${idx + 1}` : null;
              })
              .filter(Boolean)
              .join(', ');
            showToast(
              `Inpainting terminado, pero se omitió ${skippedUnsafe.length} globo(s) (${unsafeNums || 'sin máscara segura'}) para proteger el marco/fondo.`,
              'error',
            );
          } else {
            showToast(
              skippedSfx > 0
                ? `Capa de inpainting actualizada (${skippedSfx} SFX dudoso${skippedSfx === 1 ? '' : 's'} omitido${skippedSfx === 1 ? '' : 's'} hasta aprobar).`
                : 'Capa de inpainting actualizada.',
            );
          }
        } else {
          if (bubbles.length === 0) {
            showToast('No hay globos para traducir.', 'error');
            return;
          }
          setPipelineProgress({
            stage: 'translate',
            message: 'Traduciendo diálogos...',
            percent: 80,
          });
          const translated = await orchestratorRef.current.runTranslation(
            bubbles,
            activeProfile,
            (ev) => setPipelineProgress(ev),
          );
          const updatedPagesSnapshot = pagesRef.current.map((page) =>
            page.id === pageId ? { ...page, balloons: translated } : page,
          );
          updatePageById(pageId, (page) => ({ ...page, balloons: translated }), 'Traducir página');

          if (aiConfig.mode !== 'local-demo') {
            const partialReport = buildTranslationFailureReport({
              pages: updatedPagesSnapshot,
              activePageId: pageId,
              operationLabel: 'Traducir página actual',
            });
            if (partialReport) {
              setTranslationFailureReport(partialReport);
              return;
            }
          }
          showToast('Traducción completada con roles y glosario de la serie.');
        }
      } catch (err) {
        if (stage === 'translate') {
          const failureReport = buildTranslationFailureReport({
            pages: pagesRef.current,
            activePageId: pageId,
            operationLabel: 'Traducir página actual',
            rawError: err,
          });
          if (failureReport) {
            setTranslationFailureReport(failureReport);
            return;
          }
        }
        showToast(err instanceof Error ? err.message : 'Error en etapa de IA.', 'error');
      } finally {
        setPipelineProgress(null);
      }
    },
    [activePage, baseImage, baseImageDataUrl, bubbles, activeProfile, aiConfig.mode, isSamplePage, showToast, updatePageById],
  );

  // Export PNG (single page), ZIP (full chapter), Project (.mtyper.json)
  const handleExportPng = useCallback(async () => {
    const driver = driverRef.current;
    if (!driver || !activePage) return;
    try {
      const dataUrl = await driver.exportImage({
        format: 'png',
        pixelRatio: 2,
        includeOverlays: false,
      });
      const stem = activePage.fileName.replace(/\.[^.]+$/, '') || `${activeProfile.id}-page`;
      const link = document.createElement('a');
      link.download = `${stem}-typeset.png`;
      link.href = dataUrl;
      link.click();
      showToast('Página PNG (2x) exportada correctamente.');
    } catch {
      showToast('No se pudo exportar la imagen PNG.', 'error');
    }
  }, [activePage, activeProfile.id, showToast]);

  const executeExportChapterZip = useCallback(async () => {
    const currentPages = pagesRef.current;
    if (currentPages.length === 0) return;
    setIsExportingZip(true);
    try {
      await exportChapterAsZip({
        pages: currentPages,
        profile: activeProfile,
        resolvedFonts,
        measurer: measurerRef.current,
        chapterName: activeProfile.seriesTitle,
        onProgress: (curr, total, fileName) => {
          setPipelineProgress({
            stage: 'complete',
            message: `Renderizando capítulo ZIP (${curr}/${total}: ${fileName})...`,
            percent: Math.round((curr / total) * 100),
          });
        },
      });
      showToast(`Capítulo ZIP exportado con ${currentPages.length} páginas en resolución original.`);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Error al exportar el capítulo en ZIP.',
        'error',
      );
    } finally {
      setIsExportingZip(false);
      setPipelineProgress(null);
    }
  }, [activeProfile, resolvedFonts, showToast]);

  const handleExportChapterZip = useCallback(async () => {
    const currentPages = pagesRef.current;
    if (currentPages.length === 0) return;
    const audit = inspectChapterBeforeZipExport(currentPages);
    if (audit.hasWarnings) {
      setPendingZipAudit(audit);
      return;
    }
    await executeExportChapterZip();
  }, [executeExportChapterZip]);

  const handleExportProject = useCallback(async () => {
    if (pages.length === 0) return;
    const session: ChapterProjectSession = {
      version: 2,
      chapterId,
      savedAt: new Date().toISOString(),
      chapterTitle: activeProfile.seriesTitle,
      profileId: activeProfile.id,
      profileSnapshot: activeProfile,
      activePageIndex,
      pages,
    };
    try {
      await exportChapterProjectFile(
        session,
        activeProfile.seriesTitle || activeProfile.id,
        (curr, total, fileName) => {
          if (total > 3) {
            setPipelineProgress({
              stage: 'complete',
              message: `Exportando proyecto (.mtyper.json) página ${curr}/${total} (${fileName})...`,
              percent: Math.round((curr / total) * 100),
            });
          }
        },
      );
      showToast(`Proyecto (.mtyper.json) exportado con ${pages.length} páginas.`);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Error al exportar el proyecto .mtyper.json.',
        'error',
      );
    } finally {
      setPipelineProgress(null);
    }
  }, [activeProfile, activePageIndex, chapterId, pages, showToast]);

  const handleImportProject = useCallback(
    async (file: File) => {
      const result = await importChapterProjectFile(file);
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      requestChapterReplace(
        `¿Reemplazar el capítulo actual por "${file.name}"?`,
        `El proyecto contiene ${result.session.pages.length} ${result.session.pages.length === 1 ? 'página' : 'páginas'} y sustituirá la sesión abierta.`,
        () => {
          applyRestoredChapter(
            result.session,
            `Proyecto "${file.name}" cargado (${result.session.pages.length} págs.).`,
          );
        },
      );
    },
    [applyRestoredChapter, requestChapterReplace, showToast],
  );

  const handlePickColor = useCallback(
    (hex: string) => {
      setBrushConfig((prev) => ({
        ...prev,
        mode: 'custom',
        customColor: hex,
      }));
      showToast(`Color capturado: ${hex.toUpperCase()} (listo en Pincel → Color).`);
    },
    [showToast],
  );

  const handleCloneSourceMissing = useCallback(() => {
    showToast('Mantén Alt+clic sobre una zona limpia para fijar el punto de origen antes de clonar.', 'error');
  }, [showToast]);

  const handleZoomBy = useCallback((factor: number) => {
    const driver = driverRef.current;
    if (!driver) return;
    const current = driver.getViewport();
    driver.setViewport({ scale: current.scale * factor });
  }, []);

  const handleZoomFit = useCallback(() => {
    driverRef.current?.fitToContainer();
  }, []);

  const handleZoomFitWidth = useCallback(() => {
    driverRef.current?.fitToWidth?.();
  }, []);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-zinc-950 text-zinc-100">
      <EditorToolbar
        profiles={profiles}
        activeProfile={activeProfile}
        onSelectProfile={setActiveProfileId}
        onOpenNewProfileModal={() => setProfileModalState({ open: true, mode: 'create' })}
        onExportActiveProfile={() => handleExportProfileJson(activeProfile)}
        sourceLang={aiConfig.sourceLang}
        targetLang={aiConfig.targetLang}
        onChangeSourceLang={(lang) => handleChangeAIConfig({ sourceLang: lang })}
        onChangeTargetLang={(lang) => handleChangeAIConfig({ targetLang: lang })}
        toolMode={toolMode}
        onChangeToolMode={setToolMode}
        autoOcrOnDraw={autoOcrOnDraw}
        onToggleAutoOcrOnDraw={() => setAutoOcrOnDraw((v) => !v)}
        defaultDrawShape={defaultDrawShape}
        onChangeDefaultDrawShape={setDefaultDrawShape}
        brushConfig={brushConfig}
        brushStrokeCount={targetBrushLayer?.strokes?.length ?? 0}
        activeBrushLayerName={targetBrushLayer?.name ?? 'Sin capa Pincel'}
        cloneSourcePoint={cloneSourcePoint}
        onChangeBrushConfig={handleChangeBrushConfig}
        onUndoBrushStroke={handleUndoBrushStroke}
        onClearBrushStrokes={handleClearBrushStrokes}
        canUndo={historyState.undoStack.length > 0}
        canRedo={historyState.redoStack.length > 0}
        undoLabel={historyState.undoStack[historyState.undoStack.length - 1]?.label}
        redoLabel={historyState.redoStack[historyState.redoStack.length - 1]?.label}
        onUndo={handleUndo}
        onRedo={handleRedo}
        aiMode={aiConfig.mode}
        hybridOcrEngine={aiConfig.hybridOcrEngine}
        cloudProvider={aiConfig.cloudProvider}
        pipelineProgress={pipelineProgress}
        isExportingZip={isExportingZip}
        pageCount={pages.length}
        onRunAutoDetect={
          isNativeDetectorOcrAvailable() ? () => void handleAutoDetectPage() : undefined
        }
        onRunAutoDetectChapter={() => {
          if (!isNativeDetectorOcrAvailable()) {
            showToast(
              'Detectar y leer todo el capítulo usa el motor local nativo (RapidOCR) y requiere la app de escritorio.',
              'error',
            );
            return;
          }
          requestChapterBatchRead('unread-empty');
        }}
        isBatchReadingChapter={batchProgress !== null}
        chapterUnreadSummaryCount={chapterReviewCount}
        onOpenBatchSummary={handleOpenBatchAuditSummary}
        onRunCleanPage={() => void handleRunSingleStage('inpaint')}
        onRunCleanChapter={() => requestChapterBatchClean('pending')}
        isBatchCleaningChapter={batchCleanProgress !== null}
        chapterCleanReviewCount={chapterCleanReviewCount}
        onOpenBatchCleanSummary={handleOpenBatchCleanSummary}
        onRunTranslatePage={() => void handleRunSingleStage('translate')}
        onRunOcrPage={() => void handleRunSingleStage('ocr')}
        onRunFullPipeline={() => void handleRunFullPipeline()}
        onOpenAIConfig={() => setAiModalOpen(true)}
        onOpenShareTester={() => setShareTesterOpen(true)}
        onUploadImages={(files) => void handleUploadBatchImages(files, 'replace')}
        onAppendImages={(files) => void handleUploadBatchImages(files, 'append')}
        onOpenDesktopPicker={
          typeof window !== 'undefined' && window.mangaTyperDesktop?.listDir
            ? () => setDesktopPickerState({ open: true, mode: 'replace' })
            : undefined
        }
        onOpenDesktopAppendPicker={
          typeof window !== 'undefined' && window.mangaTyperDesktop?.listDir
            ? () => setDesktopPickerState({ open: true, mode: 'append' })
            : undefined
        }
        onLoadSamplePage={handleLoadSamplePage}
        onExportPng={() => void handleExportPng()}
        onExportChapterZip={() => void handleExportChapterZip()}
        onExportForAi={handleRequestExportForAi}
        onOpenAiImportModal={() => setAiImportModalOpen(true)}
        onUndoLastAiImport={
          lastAiImportUndo && lastAiImportUndo.chapterId === chapterId
            ? handleUndoLastAiImport
            : undefined
        }
        onExportScript={handleExportScript}
        onImportScript={(file) => void handleImportScript(file)}
        onExportProject={() => void handleExportProject()}
        onImportProject={(file) => void handleImportProject(file)}
        sessionSavedAt={sessionSavedAt}
      />

      {/* Batch Chapter Read Progress Ribbon (with Cancel, non-blocking for live editing) */}
      {batchProgress && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-teal-800/70 bg-teal-950/50 px-4 py-1.5 text-xs text-teal-100">
          <span className="truncate">
            {batchProgress.cancelling
              ? `Cancelando tras terminar página ${batchProgress.currentPageNumber}/${batchProgress.totalPages} (${batchProgress.fileName})...`
              : `Detectando y leyendo capítulo: página ${batchProgress.currentPageNumber}/${batchProgress.totalPages} (${batchProgress.fileName}) · ${batchProgress.readCount} leídas · ${batchProgress.skippedCount} omitidas${batchProgress.failedCount > 0 ? ` · ${batchProgress.failedCount} fallidas` : ''}`}
          </span>
          <div className="flex shrink-0 items-center gap-2.5">
            <div className="h-1.5 w-32 overflow-hidden rounded-full bg-teal-950">
              <div
                className="h-full bg-teal-400 transition-all duration-300"
                style={{ width: `${batchProgress.percent}%` }}
              />
            </div>
            <span className="font-mono text-[11px]">{batchProgress.percent}%</span>
            <button
              type="button"
              disabled={batchProgress.cancelling}
              onClick={handleCancelChapterBatchRead}
              className="rounded border border-rose-500/50 bg-rose-600/20 px-2 py-0.5 text-[11px] font-medium text-rose-200 transition hover:bg-rose-600/35 disabled:opacity-50"
            >
              {batchProgress.cancelling ? 'Cancelando...' : 'Cancelar'}
            </button>
          </div>
        </div>
      )}

      {/* Batch Chapter Clean Progress Ribbon (with Cancel, non-blocking for live editing) */}
      {batchCleanProgress && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-800/70 bg-emerald-950/50 px-4 py-1.5 text-xs text-emerald-100">
          <span className="truncate">
            {batchCleanProgress.cancelling
              ? `Cancelando limpieza tras terminar página ${batchCleanProgress.currentPageNumber}/${batchCleanProgress.totalPages} (${batchCleanProgress.fileName})...`
              : `Limpiando capítulo: página ${batchCleanProgress.currentPageNumber}/${batchCleanProgress.totalPages} (${batchCleanProgress.fileName}) · ${batchCleanProgress.cleanedPagesCount} págs. (${batchCleanProgress.cleanedBubblesCount} globos) · ${batchCleanProgress.skippedCount} omitidas${batchCleanProgress.failedCount > 0 ? ` · ${batchCleanProgress.failedCount} fallidas` : ''}`}
          </span>
          <div className="flex shrink-0 items-center gap-2.5">
            <div className="h-1.5 w-32 overflow-hidden rounded-full bg-emerald-950">
              <div
                className="h-full bg-emerald-400 transition-all duration-300"
                style={{ width: `${batchCleanProgress.percent}%` }}
              />
            </div>
            <span className="font-mono text-[11px]">{batchCleanProgress.percent}%</span>
            <button
              type="button"
              disabled={batchCleanProgress.cancelling}
              onClick={handleCancelChapterBatchClean}
              className="rounded border border-rose-500/50 bg-rose-600/20 px-2 py-0.5 text-[11px] font-medium text-rose-200 transition hover:bg-rose-600/35 disabled:opacity-50"
            >
              {batchCleanProgress.cancelling ? 'Cancelando...' : 'Cancelar'}
            </button>
          </div>
        </div>
      )}

      {/* Pipeline / ZIP Progress Ribbon */}
      {pipelineProgress && (
        <div className="flex items-center justify-between border-b border-indigo-900/60 bg-indigo-950/50 px-4 py-1.5 text-xs text-indigo-200">
          <span>{pipelineProgress.message}</span>
          <div className="flex items-center gap-2">
            <div className="h-1.5 w-32 overflow-hidden rounded-full bg-indigo-950">
              <div
                className="h-full bg-indigo-400 transition-all duration-300"
                style={{ width: `${pipelineProgress.percent}%` }}
              />
            </div>
            <span className="font-mono text-[11px]">{pipelineProgress.percent}%</span>
          </div>
        </div>
      )}

      {/* Main Studio Workspace: Left Tools Rail + Canvas + Unified Collapsible Right Dock */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <ToolsSidebar toolMode={toolMode} onChangeToolMode={setToolMode} />

        <MangaCanvas
          baseImage={baseImage}
          inpaintedImage={inpaintedImage}
          layers={layers}
          activeLayerId={activeLayerId}
          brushConfig={brushConfig}
          renderedBubbles={renderedBubbles}
          selectedBubbleId={selectedBubbleId}
          toolMode={toolMode}
          onViewportChange={setViewport}
          onSelectBubble={setSelectedBubbleId}
          onUpdateBubbleBox={handleUpdateBubbleBox}
          onCreateBubbleBox={handleCreateBubbleBox}
          onAddBrushStroke={handleAddBrushStroke}
          onBrushBlockedByLock={handleBrushBlockedByLock}
          onPickColor={handlePickColor}
          onCloneSourceChange={setCloneSourcePoint}
          onCloneSourceMissing={handleCloneSourceMissing}
          onDropFiles={(files) => void handleUploadBatchImages(files, 'replace')}
          onDropTesterConfig={(file) => void handleImportTesterFile(file)}
          onDriverReady={handleDriverReady}
        />

        <RightDockPanel
          inspectorProps={{
            profile: activeProfile,
            selectedPayload,
            resolvedFonts,
            localFontScan,
            localFontsSupported: fontResolver.isLocalFontAccessSupported(),
            onScanLocalFonts: () => void handleScanLocalFonts(),
            onUpdateBubble: handleUpdateBubble,
            onCleanSingleBubble: (bubble) => void handleCleanSingleBubble(bubble),
            isCleaningSingleBubble: pipelineProgress?.stage === 'inpaint',
            onRereadBubbleWithGemini: (bubble) => void handleRereadBubblesWithGemini([bubble]),
            isRereadingWithGemini: pipelineProgress?.stage === 'ocr',
            onUpdateProfileStyle: handleUpdateProfileStyle,
            onUpdateProfileFont: handleUpdateProfileFont,
            onDuplicateProfile: handleDuplicateProfile,
            onOpenProfileEditor: () => setProfileModalState({ open: true, mode: 'edit' }),
            onExportProfileJson: () => handleExportProfileJson(activeProfile),
            onImportProfileJson: (file) => void handleImportProfileJson(file),
          }}
          layersProps={{
            layers,
            activeLayerId,
            hasInpaintedLayer: Boolean(inpaintedImage),
            onSelectLayer: handleSelectLayer,
            onAddLayer: handleAddLayer,
            onDeleteLayer: handleDeleteLayer,
            onMoveLayer: handleMoveLayer,
            onUpdateLayer: handleUpdateLayer,
            renderedBubbles,
            selectedBubbleId,
            onSelectBubble: setSelectedBubbleId,
            onToggleBubbleVisible: handleToggleBubbleVisible,
            onToggleBubbleLocked: handleToggleBubbleLocked,
            onDeleteBubble: handleDeleteBubble,
            onAddQuickBubble: handleAddQuickBubble,
            onRereadUncertainWithGemini: () =>
              void handleRereadBubblesWithGemini(
                bubbles.filter((b) => b.ocrStatus === 'uncertain'),
              ),
            isRereadingWithGemini: pipelineProgress?.stage === 'ocr',
          }}
        />
      </div>

      {/* Unified Bottom Bar: Pages + Zoom + Saved Status + Diagnostics */}
      <PageNavigatorBar
        pages={pages}
        activePageIndex={activePageIndex}
        zoomScale={viewport.scale}
        sessionSavedAt={sessionSavedAt}
        onSelectPage={handleSelectPage}
        onAddPages={(files) => void handleUploadBatchImages(files, 'append')}
        onOpenDesktopPicker={
          typeof window !== 'undefined' && window.mangaTyperDesktop?.listDir
            ? () => setDesktopPickerState({ open: true, mode: 'append' })
            : undefined
        }
        onRemovePage={handleRemovePage}
        onZoomOut={() => handleZoomBy(0.85)}
        onZoomIn={() => handleZoomBy(1.18)}
        onZoomFit={handleZoomFit}
        onZoomFitWidth={handleZoomFitWidth}
      />

      <AIPipelineModal
        open={aiModalOpen}
        config={aiConfig}
        glossary={activeProfile.glossary}
        seriesTitle={activeProfile.seriesTitle}
        pipelineProgress={pipelineProgress}
        onClose={() => setAiModalOpen(false)}
        onChangeConfig={handleChangeAIConfig}
        onUpdateGlossary={handleUpdateGlossary}
        onRunStage={(stage) => {
          setAiModalOpen(false);
          void handleRunSingleStage(stage);
        }}
        onRunAutoDetect={
          isNativeDetectorOcrAvailable()
            ? async () => {
                setAiModalOpen(false);
                await handleAutoDetectPage();
              }
            : undefined
        }
        onRunFullPipeline={async () => {
          await handleRunFullPipeline();
          setAiModalOpen(false);
        }}
      />

      <ProfileManagerModal
        open={profileModalState.open}
        initialMode={profileModalState.mode}
        profiles={profiles}
        activeProfile={activeProfile}
        onClose={() => setProfileModalState((s) => ({ ...s, open: false }))}
        onSaveProfile={handleSaveProfileFromModal}
        onDeleteProfile={handleDeleteProfile}
        onExportProfile={handleExportProfileJson}
        onImportProfile={(file) => void handleImportProfileJson(file)}
        onCustomFontLoaded={() => setCustomFontVersion((v) => v + 1)}
      />

      <ShareTesterModal
        open={shareTesterOpen}
        config={aiConfig}
        activeProfile={activeProfile}
        onClose={() => setShareTesterOpen(false)}
        onChangeConfig={handleChangeAIConfig}
        onImportTesterFile={(file) => void handleImportTesterFile(file)}
      />

      <DesktopFilePickerModal
        open={desktopPickerState.open}
        mode={desktopPickerState.mode}
        onClose={() => setDesktopPickerState((s) => ({ ...s, open: false }))}
        onSelectFiles={(files) => void handleUploadBatchImages(files, desktopPickerState.mode)}
      />

      {/* Chapter Batch Read Summary Modal (Failed / Partial Manual / 0-Bubble Pages) */}
      <ChapterBatchSummaryModal
        summary={batchSummary}
        isBatchRunning={batchProgress !== null}
        onClose={() => setBatchSummary(null)}
        onSelectPage={handleSelectPage}
        onRetryFailed={(ids) => {
          setBatchSummary(null);
          requestChapterBatchRead('retry-failed', ids);
        }}
        onCompletePartial={(ids) => {
          setBatchSummary(null);
          requestChapterBatchRead('complete-partial', ids);
        }}
        onRereadSinglePage={(pageId) => {
          setBatchSummary(null);
          requestChapterBatchRead('single-reread', [pageId]);
        }}
      />

      {/* Confirmation before replacing an open chapter with user's own pages or edits */}
      {pendingChapterReplace && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md overflow-hidden rounded-xl border border-amber-500/45 bg-zinc-950 shadow-2xl">
            <div className="border-b border-zinc-800 px-4 py-3">
              <h3 className="text-sm font-semibold text-amber-200">
                {pendingChapterReplace.title}
              </h3>
            </div>
            <div className="space-y-2.5 p-4 text-xs text-zinc-300">
              <p>{pendingChapterReplace.detail}</p>
              <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-2.5 text-[11px] text-zinc-300">
                <div>
                  Capítulo abierto actualmente:{' '}
                  <strong className="text-zinc-100">
                    {pendingChapterReplace.risk.pageCount}{' '}
                    {pendingChapterReplace.risk.pageCount === 1 ? 'página' : 'páginas'}
                  </strong>
                  {pendingChapterReplace.risk.totalBubbles > 0
                    ? ` · ${pendingChapterReplace.risk.totalBubbles} globos`
                    : ' (sin globos aún)'}
                </div>
                {(pendingChapterReplace.risk.hasCleanedImages ||
                  pendingChapterReplace.risk.hasBrushStrokes) && (
                  <div className="mt-1 text-amber-300/90">
                    Incluye imágenes limpiadas o retoques de pincel/clonar.
                  </div>
                )}
              </div>
              <p className="text-[11px] text-zinc-400">
                Si quieres conservar una copia antes de cambiar de capítulo, guarda el proyecto en{' '}
                <code className="text-zinc-200">.mtyper.json</code>.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-zinc-800 bg-zinc-950/90 px-4 py-3">
              <button
                type="button"
                onClick={() => setPendingChapterReplace(null)}
                className="rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleExportProject()}
                className="rounded-md border border-indigo-500/45 bg-indigo-600/20 px-3 py-1.5 text-xs font-semibold text-indigo-200 transition hover:bg-indigo-600/35"
              >
                Guardar proyecto primero
              </button>
              <button
                type="button"
                onClick={() => {
                  const action = pendingChapterReplace.onConfirm;
                  setPendingChapterReplace(null);
                  action();
                }}
                className="rounded-md bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-500"
              >
                Reemplazar capítulo
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation before importing script/coordinates over existing bubbles (matched by order) */}
      {pendingScriptImport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md overflow-hidden rounded-xl border border-amber-500/45 bg-zinc-950 shadow-2xl">
            <div className="border-b border-zinc-800 px-4 py-3">
              <h3 className="text-sm font-semibold text-amber-200">
                Confirmar importación sobre globos existentes
              </h3>
              <p className="mt-0.5 truncate text-[11px] text-zinc-400">
                {pendingScriptImport.fileName}
              </p>
            </div>
            <div className="space-y-2.5 p-4 text-xs text-zinc-300">
              <div className="rounded-lg border border-amber-500/35 bg-amber-950/25 p-3 text-amber-100">
                Los globos de este archivo se <strong>emparejan por orden</strong> dentro de cada
                página (no por código fijo).{' '}
                {pendingScriptImport.impact.hasCoordinatesInImport
                  ? 'Como el archivo incluye coordenadas, los globos existentes podrían moverse o cambiar de tamaño y forma.'
                  : 'Los textos existentes en esas posiciones se sobrescribirán si el orden cambió.'}
              </div>
              <ul className="space-y-1 rounded-lg border border-zinc-800 bg-zinc-900/70 p-3 text-[11px] text-zinc-300">
                <li>
                  • Páginas afectadas que ya tienen globos:{' '}
                  <strong className="text-zinc-100">
                    {pendingScriptImport.impact.affectedPagesWithExistingBubbles}
                  </strong>
                </li>
                <li>
                  • Globos existentes que se actualizarían:{' '}
                  <strong className="text-amber-200">
                    {pendingScriptImport.impact.existingBubblesUpdatedCount}
                  </strong>
                  {pendingScriptImport.impact.existingBubblesWithCoordsCount > 0
                    ? ` (${pendingScriptImport.impact.existingBubblesWithCoordsCount} con coordenadas que pueden mover el globo)`
                    : ''}
                </li>
                {pendingScriptImport.impact.newBubblesCreatedCount > 0 && (
                  <li>
                    • Globos nuevos que se crearían:{' '}
                    <strong className="text-emerald-300">
                      {pendingScriptImport.impact.newBubblesCreatedCount}
                    </strong>
                  </li>
                )}
              </ul>
              <p className="text-[11px] text-zinc-400">
                Consejo: si solo quieres importar traducciones sin mover globos, usa{' '}
                <strong>Traducir → Importar respuesta de IA</strong> (empareja por código fijo{' '}
                <code className="text-zinc-200">[MT-XXXXXX]</code>).
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-zinc-800 bg-zinc-950/90 px-4 py-3">
              <button
                type="button"
                onClick={() => setPendingScriptImport(null)}
                className="rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  const entries = pendingScriptImport.entries;
                  setPendingScriptImport(null);
                  applyScriptEntriesImmediate(entries);
                }}
                className="rounded-md bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-500"
              >
                Importar de todos modos
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Chapter Batch Clean Summary Modal (Failed / Legacy Review / Unsafe Mask Pages) */}
      <ChapterBatchCleanSummaryModal
        summary={batchCleanSummary}
        isBusy={batchCleanProgress !== null || batchProgress !== null}
        onClose={() => setBatchCleanSummary(null)}
        onSelectPage={handleSelectPage}
        onRetryFailed={(ids) => {
          setBatchCleanSummary(null);
          requestChapterBatchClean('retry-failed', ids);
        }}
        onMarkLegacyPageClean={handleMarkLegacyPageClean}
        onRecleanSinglePage={(pageId) => {
          setBatchCleanSummary(null);
          requestChapterBatchClean('single-reclean', [pageId]);
        }}
      />

      {/* Pre-ZIP Export Audit Warning Modal (Uncleaned + Legacy Review + Untranslated/Empty Bubbles) */}
      <ZipPreExportWarningModal
        audit={pendingZipAudit}
        onClose={() => setPendingZipAudit(null)}
        onSelectPage={handleSelectPage}
        onCleanPending={() => {
          setPendingZipAudit(null);
          requestChapterBatchClean('pending');
        }}
        onExportPendingForAi={() => {
          setPendingZipAudit(null);
          handleRequestExportForAi(true);
        }}
        onExportZipAnyway={() => {
          setPendingZipAudit(null);
          void executeExportChapterZip();
        }}
      />

      {/* Translation API Failure / Incomplete Translation Notice Modal */}
      <TranslationFailureModal
        report={translationFailureReport}
        onClose={() => setTranslationFailureReport(null)}
        onOpenAiSettings={() => {
          setTranslationFailureReport(null);
          setAiModalOpen(true);
        }}
        onExportOnlyPending={() => {
          setTranslationFailureReport(null);
          handleRequestExportForAi(true);
        }}
      />

      {/* AI External Response Import Modal (Preview + Overflow Report + Undo) */}
      <AiImportResponseModal
        open={aiImportModalOpen}
        pages={pages}
        profile={activeProfile}
        onClose={() => setAiImportModalOpen(false)}
        onApplyImport={handleApplyAiImport}
        onUndoLastImport={handleUndoLastAiImport}
        hasUndoAvailable={Boolean(lastAiImportUndo && lastAiImportUndo.chapterId === chapterId)}
        onExportOnlyPending={() => {
          setAiImportModalOpen(false);
          handleRequestExportForAi(true);
        }}
        onJumpToBubble={handleJumpToBubble}
      />

      {/* Pre-export Warning for Unread Pages & Empty-Text Bubbles */}
      {pendingAiExport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs">
          <div className="flex max-h-[82vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-amber-500/40 bg-zinc-950 shadow-2xl">
            <div className="border-b border-zinc-800 px-4 py-3">
              <h3 className="text-sm font-semibold text-amber-200">
                Aviso antes de exportar para IA ({pendingAiExport.report.totalPages} págs.)
              </h3>
            </div>

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 text-xs text-zinc-300">
              {pendingAiExport.report.totalUnreadPages > 0 && (
                <div className="rounded-lg border border-amber-500/35 bg-amber-950/25 p-3">
                  <div className="font-semibold text-amber-200">
                    Hay {pendingAiExport.report.totalUnreadPages} página(s) sin leer completas de{' '}
                    {pendingAiExport.report.totalPages}:
                  </div>
                  <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[11px] text-amber-100/90">
                    {pendingAiExport.report.unreadEmptyCount > 0 && (
                      <li>{pendingAiExport.report.unreadEmptyCount} sin detectar/leer todavía</li>
                    )}
                    {pendingAiExport.report.failedCount > 0 && (
                      <li>{pendingAiExport.report.failedCount} con error de lectura</li>
                    )}
                    {pendingAiExport.report.partialManualCount > 0 && (
                      <li>
                        {pendingAiExport.report.partialManualCount} con globos manuales sin leer
                        completas
                      </li>
                    )}
                  </ul>
                </div>
              )}

              {pendingAiExport.report.emptyTextBubblesCount > 0 && (
                <div className="rounded-lg border border-sky-500/35 bg-sky-950/20 p-3">
                  <div className="font-semibold text-sky-200">
                    Hay {pendingAiExport.report.emptyTextBubblesCount} globo(s) sin texto que NO se
                    exportarán:
                  </div>
                  <div className="mt-1.5 max-h-36 space-y-1 overflow-y-auto pr-1 text-[11px] text-zinc-300">
                    {pendingAiExport.report.emptyTextPages.map((ep) => (
                      <div
                        key={ep.pageIndex}
                        className="flex items-center justify-between rounded border border-zinc-800/80 bg-zinc-950/70 px-2 py-1"
                      >
                        <span className="truncate">
                          Pág. {ep.pageNumber} · {ep.fileName}
                        </span>
                        <span className="shrink-0 font-mono text-sky-300">
                          {ep.emptyBubbleCount}{' '}
                          {ep.emptyBubbleCount === 1 ? 'globo vacío' : 'globos vacíos'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <p className="text-[11px] text-zinc-400">
                Se exportarán{' '}
                <strong className="text-zinc-200">
                  {pendingAiExport.report.exportableBubblesCount} globos
                </strong>
                {pendingAiExport.onlyPending && pendingAiExport.report.referenceBubblesCount > 0
                  ? ` pendientes (más ${pendingAiExport.report.referenceBubblesCount} ya traducidos como referencia sin código)`
                  : ''}{' '}
                en un solo archivo <code>.txt</code>.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-zinc-800 px-4 py-3">
              <button
                type="button"
                onClick={() => setPendingAiExport(null)}
                className="rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  const onlyPending = pendingAiExport.onlyPending;
                  setPendingAiExport(null);
                  executeExportForAi(onlyPending);
                }}
                className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                Exportar de todos modos
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pre-start Warning for Japanese / Korean Local OCR */}
      {pendingLangWarning && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-amber-500/40 bg-zinc-950 p-4 shadow-2xl">
            <h3 className="text-sm font-semibold text-amber-200">
              Aviso: OCR local en {pendingLangWarning.lang === 'ja' ? 'Japonés' : 'Coreano'}
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-zinc-300">
              El OCR local actual todavía lee mal textos en{' '}
              <strong>{pendingLangWarning.lang === 'ja' ? 'japonés' : 'coreano'}</strong> (la
              mejora específica para estos idiomas está pendiente). Se detectarán las cajas de los
              globos, pero es probable que debas corregir o releer varios textos.
            </p>
            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingLangWarning(null)}
                className="rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  const req = pendingLangWarning;
                  setPendingLangWarning(null);
                  guardBatchStartWithHistoryNotice('read', () => {
                    void executeChapterBatchRead(req.mode, req.targetPageIds);
                  });
                }}
                className="rounded-md bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-500"
              >
                Continuar de todos modos
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pre-batch Confirmation when Undo/Redo History Will Be Cleared */}
      {pendingBatchHistoryClear && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md overflow-hidden rounded-xl border border-amber-500/45 bg-zinc-950 shadow-2xl">
            <div className="border-b border-zinc-800 px-4 py-3">
              <h3 className="text-sm font-semibold text-amber-200">
                Aviso: se vaciará el historial de Deshacer/Rehacer
              </h3>
            </div>
            <div className="space-y-2 p-4 text-xs leading-relaxed text-zinc-300">
              <p>
                Al iniciar{' '}
                <strong>
                  {pendingBatchHistoryClear.kind === 'read'
                    ? 'Detectar y leer todo el capítulo'
                    : 'Limpiar todo el capítulo'}
                </strong>{' '}
                se vaciará el historial actual ({pendingBatchHistoryClear.stepCount}{' '}
                {pendingBatchHistoryClear.stepCount === 1 ? 'paso' : 'pasos'}) para que deshacer
                acciones anteriores nunca pueda borrar los resultados del lote.
              </p>
              <p className="text-[11px] text-zinc-400">
                Mientras el lote esté trabajando, Deshacer/Rehacer permanecerá desactivado. Tus
                cambios actuales ya están guardados en el capítulo.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-zinc-800 bg-zinc-950/90 px-4 py-3">
              <button
                type="button"
                onClick={() => setPendingBatchHistoryClear(null)}
                className="rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  const proceed = pendingBatchHistoryClear.onConfirm;
                  setPendingBatchHistoryClear(null);
                  proceed();
                }}
                className="rounded-md bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-500"
              >
                Vaciar historial y continuar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-full border px-4 py-1.5 text-xs font-medium shadow-xl backdrop-blur ${
            toast.type === 'error'
              ? 'border-rose-500/40 bg-rose-950/90 text-rose-200'
              : 'border-zinc-700 bg-zinc-900/95 text-zinc-100'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
