/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  FileDown,
  FileText,
  Presentation,
  ChevronLeft,
  ChevronRight,
  Save,
  Trash2,
  Upload,
  Check,
  AlertCircle,
  Loader2,
  Image as ImageIcon,
  Shapes,
  Palette,
  LayoutTemplate,
  ListChecks,
  Layers,
  Move,
  RotateCcw,
  GitBranch,
  GitMerge,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Undo2,
  Redo2,
  CheckSquare,
  AlignStartVertical,
  AlignCenterVertical,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignCenterHorizontal,
  AlignEndHorizontal,
  AlignHorizontalDistributeCenter,
  AlignVerticalDistributeCenter,
} from 'lucide-react';
import {
  ProcessFlow,
  ProcessProject,
  ProcessSpecification,
  ProjectDocExportSettings,
  SimulationProjectContext,
} from '../types/microfab';
import { ThicknessUnit } from '../lib/units';
import { CustomZZonesConfig } from '../lib/piecewiseZScale';
import { computeFixedLegendRows, renderBatchStepSvg } from '../lib/batchExportUtils';
import { renderFlowchartSvg } from '../lib/flowchartExportRenderer';
import { DEFAULT_MATERIALS } from '../lib/materials';
import {
  WaferEdgeFocusView,
  renderWaferEdgeSvg,
} from '../lib/waferEdgeExportRenderer';
import {
  buildSimulationProjectContext,
  getSubstrateRoleLabel,
  wrapFlowAsProject,
} from '../lib/projectUtils';
import {
  doesProjectMatchFlowVariant,
  getEffectiveProjectFlowVariants,
} from '../lib/variantUtils';
import {
  BUILTIN_DOC_TEMPLATES,
  DEFAULT_DOC_TEMPLATE,
  DocBevelMode,
  DocExportFormat,
  DocExportProgress,
  DocGraphicMode,
  DocPage,
  DocPageSize,
  DocRect,
  DocStepsPerPage,
  DocTemplateConfig,
  buildFlowchartExportOptions,
  buildWaferEdgeExportOptions,
  exportDocumentPdf,
  exportDocumentPptx,
  buildDocumentPages,
  collectSlideLegendMaterials,
  getCachedWaferEdgeSimulation,
  getGridRects,
  getPageDimensionsInches,
  getSideBySideGridRects,
  getUnifiedLegendLayout,
  isWaferEdgeSimulationCached,
  loadSavedDocTemplates,
  renderUnifiedLegendSvg,
  resolveDocElementRect,
  resolveStepItemForBevel,
  saveDocTemplates,
  shouldUseUnifiedLegend,
} from '../lib/documentExportUtils';

interface DocumentExportModalProps {
  flow: ProcessFlow;
  project?: ProcessProject;
  activeSubstrateId?: string;
  thicknessUnit: ThicknessUnit;
  projectContext?: SimulationProjectContext;
  specifications?: ProcessSpecification[];
  customZConfig?: CustomZZonesConfig;
  legendFormulaOnly?: boolean;
  onSaveDocExportSettings?: (settings: ProjectDocExportSettings) => void;
  onClose: () => void;
}

const ACCENT_SWATCHES = ['#0284c7', '#2563eb', '#0d9488', '#059669', '#7c3aed', '#e11d48', '#d97706', '#334155'];

const PAGE_SIZE_OPTIONS: Array<{ value: DocPageSize; label: string }> = [
  { value: '16:9', label: 'Widescreen 16:9 (Slide)' },
  { value: '4:3', label: 'Standard 4:3 (Slide)' },
  { value: 'letter-landscape', label: 'US Letter Landscape' },
  { value: 'letter-portrait', label: 'US Letter Portrait' },
  { value: 'a4-landscape', label: 'A4 Landscape' },
  { value: 'a4-portrait', label: 'A4 Portrait' },
];

export const DocumentExportModal: React.FC<DocumentExportModalProps> = ({
  flow,
  project,
  activeSubstrateId,
  thicknessUnit,
  projectContext,
  specifications,
  customZConfig,
  legendFormulaOnly = false,
  onSaveDocExportSettings,
  onClose,
}) => {
  const initialSavedConfig = project?.docExportSettings;
  const [savedTemplates, setSavedTemplates] = useState<DocTemplateConfig[]>(() => loadSavedDocTemplates());
  const [template, setTemplate] = useState<DocTemplateConfig>(() => {
    const savedTpl = initialSavedConfig?.template;
    if (!savedTpl) return { ...DEFAULT_DOC_TEMPLATE };
    return {
      ...DEFAULT_DOC_TEMPLATE,
      ...savedTpl,
      layoutOverrides: savedTpl.layoutOverrides
        ? { ...savedTpl.layoutOverrides }
        : undefined,
    };
  });
  const [newTemplateName, setNewTemplateName] = useState('');
  const [showSaveTemplateInput, setShowSaveTemplateInput] = useState(false);
  const [templateSavedToast, setTemplateSavedToast] = useState<string | null>(null);

  const effectiveProject = useMemo<ProcessProject>(() => {
    if (!project || project.substrates.length === 0) {
      return wrapFlowAsProject(flow);
    }
    const targetActId = activeSubstrateId || project.activeSubstrateId;
    const activeSub = project.substrates.find((s) => s.id === targetActId);
    if (activeSub && activeSub.flow === flow) return project;
    return {
      ...project,
      substrates: project.substrates.map((s) =>
        s.id === targetActId ? { ...s, flow } : s
      ),
    };
  }, [project, flow, activeSubstrateId]);

  const effectiveProjectContext = useMemo<SimulationProjectContext>(
    () => projectContext || buildSimulationProjectContext(effectiveProject),
    [projectContext, effectiveProject]
  );

  const [selectedSubstrateIds, setSelectedSubstrateIds] = useState<string[]>(() => {
    const allIds = effectiveProject.substrates.map((s) => s.id);
    const savedIds = initialSavedConfig?.selectedSubstrateIds;
    if (Array.isArray(savedIds) && savedIds.length > 0) {
      const validSet = new Set(allIds);
      const kept = savedIds.filter((id) => validSet.has(id));
      if (kept.length > 0) return kept;
    }
    return allIds;
  });

  useEffect(() => {
    const validIds = new Set(effectiveProject.substrates.map((s) => s.id));
    setSelectedSubstrateIds((prev) => {
      const kept = prev.filter((id) => validIds.has(id));
      if (kept.length > 0) return kept;
      return effectiveProject.substrates.map((s) => s.id);
    });
  }, [effectiveProject.substrates]);

  const selectedSubstrates = useMemo(() => {
    const picked = effectiveProject.substrates.filter((s) =>
      selectedSubstrateIds.includes(s.id)
    );
    if (picked.length > 0) return picked;
    const actId = activeSubstrateId || effectiveProject.activeSubstrateId;
    const fallback =
      effectiveProject.substrates.find((s) => s.id === actId) ||
      effectiveProject.substrates[0];
    return fallback ? [fallback] : [];
  }, [effectiveProject, selectedSubstrateIds, activeSubstrateId]);

  const flowVariants = useMemo(
    () => getEffectiveProjectFlowVariants(effectiveProject),
    [effectiveProject]
  );

  const hasStepVariants = useMemo(
    () =>
      effectiveProject.substrates.some((s) =>
        s.flow.steps.some((st) => st.enabled && (st.variants?.length || 0) > 1)
      ),
    [effectiveProject]
  );

  const liveFlowVariantId = useMemo(() => {
    if (flowVariants.length === 0) return null;
    if (effectiveProject.activeFlowVariantId) {
      const active = flowVariants.find((fv) => fv.id === effectiveProject.activeFlowVariantId);
      if (active && doesProjectMatchFlowVariant(effectiveProject, active)) {
        return active.id;
      }
    }
    const matching = flowVariants.find((fv) => doesProjectMatchFlowVariant(effectiveProject, fv));
    return matching?.id || null;
  }, [effectiveProject, flowVariants]);

  const [selectedFlowVariantIds, setSelectedFlowVariantIds] = useState<string[]>(() => {
    const initVariants = getEffectiveProjectFlowVariants(effectiveProject);
    if (initVariants.length === 0) return [];
    const savedIds = initialSavedConfig?.selectedFlowVariantIds;
    if (Array.isArray(savedIds) && savedIds.length > 0) {
      const validSet = new Set(initVariants.map((fv) => fv.id));
      const kept = savedIds.filter((id) => validSet.has(id));
      if (kept.length > 0) return kept;
    }
    const activeMatch = initVariants.find(
      (fv) =>
        fv.id === effectiveProject.activeFlowVariantId &&
        doesProjectMatchFlowVariant(effectiveProject, fv)
    );
    if (activeMatch) return [activeMatch.id];
    const anyMatch = initVariants.find((fv) => doesProjectMatchFlowVariant(effectiveProject, fv));
    return [anyMatch?.id || initVariants[0].id];
  });

  useEffect(() => {
    if (flowVariants.length === 0) {
      setSelectedFlowVariantIds((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const validIds = new Set(flowVariants.map((fv) => fv.id));
    setSelectedFlowVariantIds((prev) => {
      const kept = prev.filter((id) => validIds.has(id));
      if (kept.length > 0) return kept;
      return [liveFlowVariantId || effectiveProject.activeFlowVariantId || flowVariants[0].id].filter((id) =>
        validIds.has(id)
      );
    });
  }, [flowVariants, liveFlowVariantId, effectiveProject.activeFlowVariantId]);

  const selectedFlowVariants = useMemo(
    () => flowVariants.filter((fv) => selectedFlowVariantIds.includes(fv.id)),
    [flowVariants, selectedFlowVariantIds]
  );

  const documentTitle = useMemo(
    () =>
      selectedSubstrates.length > 1
        ? effectiveProject.title || flow.title
        : selectedSubstrates[0]?.flow.title || flow.title,
    [selectedSubstrates, effectiveProject.title, flow.title]
  );

  const [previewReady, setPreviewReady] = useState(false);
  const [previewIndex, setPreviewIndex] = useState(0);
  const [mobileTab, setMobileTab] = useState<'settings' | 'preview'>('settings');
  const [isPreviewTabLoading, setIsPreviewTabLoading] = useState(false);
  const hasOpenedPreviewTabRef = useRef(false);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<DocExportProgress | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Paint the modal shell and loading spinner before running step simulations
  useEffect(() => {
    let raf1 = 0;
    let raf2 = 0;
    let timerId = 0;
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        timerId = window.setTimeout(() => setPreviewReady(true), 0);
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      if (timerId) window.clearTimeout(timerId);
    };
  }, []);

  // Paint the loading cue immediately the first time the mobile Preview tab is opened
  useEffect(() => {
    if (!isPreviewTabLoading) return;
    let raf1 = 0;
    let raf2 = 0;
    let timerId = 0;
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        timerId = window.setTimeout(() => setIsPreviewTabLoading(false), 0);
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      if (timerId) window.clearTimeout(timerId);
    };
  }, [isPreviewTabLoading]);

  const logoInputRef = useRef<HTMLInputElement>(null);
  const previewStageRef = useRef<HTMLDivElement>(null);
  const previewOuterRef = useRef<HTMLDivElement>(null);
  const previewZoomLabelRef = useRef<HTMLButtonElement>(null);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 800, h: 520 });
  const [previewZoom, setPreviewZoom] = useState(1);
  const [previewPan, setPreviewPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanningPreview, setIsPanningPreview] = useState(false);
  const [spacePanMode, setSpacePanMode] = useState(false);

  const previewZoomRef = useRef(1);
  const previewPanRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const spacePanRef = useRef(false);
  previewZoomRef.current = previewZoom;
  previewPanRef.current = previewPan;
  spacePanRef.current = spacePanMode;

  const previewZoomFastTimerRef = useRef<number | null>(null);
  const previewZoomRafRef = useRef<number | null>(null);
  const previewPanRafRef = useRef<number | null>(null);
  const previewWheelCommitTimerRef = useRef<number | null>(null);
  const flushWheelPreviewRef = useRef<(() => void) | null>(null);
  const wheelPreviewRef = useRef<{
    baseZoom: number;
    targetZoom: number;
    targetPan: { x: number; y: number };
    stageLeft: number;
    stageTop: number;
    stageW: number;
    stageH: number;
  } | null>(null);

  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const panGestureRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origPan: { x: number; y: number };
    stageW: number;
    stageH: number;
    moved: boolean;
  } | null>(null);
  const pinchGestureRef = useRef<{
    startDist: number;
    startMidX: number;
    startMidY: number;
    startZoom: number;
    startPan: { x: number; y: number };
    targetZoom: number;
    targetPan: { x: number; y: number };
    stageLeft: number;
    stageTop: number;
    stageW: number;
    stageH: number;
  } | null>(null);

  const [editLayout, setEditLayout] = useState(false);
  const [syncSameSlideType, setSyncSameSlideType] = useState<boolean>(
    () => initialSavedConfig?.syncSameSlideType ?? true
  );
  const [selectedObjKeys, setSelectedObjKeys] = useState<string[]>([]);
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const selectedObjKey = selectedObjKeys.length === 1 ? selectedObjKeys[0] : null;
  const selectedObjKeysRef = useRef<string[]>(selectedObjKeys);
  selectedObjKeysRef.current = selectedObjKeys;
  const multiSelectModeRef = useRef(multiSelectMode);
  multiSelectModeRef.current = multiSelectMode;
  const pageObjectRectsRef = useRef<Record<string, DocRect>>({});
  const [logoNaturalSize, setLogoNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [layoutHistory, setLayoutHistory] = useState<{
    past: Array<Record<string, DocRect> | undefined>;
    future: Array<Record<string, DocRect> | undefined>;
  }>({ past: [], future: [] });
  const layoutOverridesRef = useRef<Record<string, DocRect> | undefined>(template.layoutOverrides);
  layoutOverridesRef.current = template.layoutOverrides;
  const layoutHistoryRef = useRef(layoutHistory);
  layoutHistoryRef.current = layoutHistory;
  const lastNumericEditRef = useRef<{ key: string; ts: number } | null>(null);
  const undoLayoutRef = useRef<() => void>(() => {});
  const redoLayoutRef = useRef<() => void>(() => {});

  // Persist current export configuration back into the project (debounced + flushed on close)
  const onSaveDocExportSettingsRef = useRef(onSaveDocExportSettings);
  onSaveDocExportSettingsRef.current = onSaveDocExportSettings;
  const latestExportSettingsRef = useRef<ProjectDocExportSettings>({
    template,
    selectedSubstrateIds,
    selectedFlowVariantIds,
    syncSameSlideType,
  });
  latestExportSettingsRef.current = {
    template,
    selectedSubstrateIds,
    selectedFlowVariantIds,
    syncSameSlideType,
  };
  const didMountPersistRef = useRef(false);
  const hasPendingPersistRef = useRef(false);

  useEffect(() => {
    if (!didMountPersistRef.current) {
      didMountPersistRef.current = true;
      return;
    }
    if (!onSaveDocExportSettingsRef.current) return;
    hasPendingPersistRef.current = true;
    const timer = window.setTimeout(() => {
      hasPendingPersistRef.current = false;
      onSaveDocExportSettingsRef.current?.(latestExportSettingsRef.current);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [template, selectedSubstrateIds, selectedFlowVariantIds, syncSameSlideType]);

  useEffect(() => {
    return () => {
      if (hasPendingPersistRef.current && onSaveDocExportSettingsRef.current) {
        hasPendingPersistRef.current = false;
        onSaveDocExportSettingsRef.current(latestExportSettingsRef.current);
      }
    };
  }, []);

  const allTemplates = useMemo(
    () => [...BUILTIN_DOC_TEMPLATES, ...savedTemplates],
    [savedTemplates]
  );

  const isCustomSelected = useMemo(
    () => savedTemplates.some((t) => t.id === template.id),
    [savedTemplates, template.id]
  );

  const updateTemplate = <K extends keyof DocTemplateConfig>(key: K, value: DocTemplateConfig[K]) => {
    setTemplate((prev) => ({ ...prev, [key]: value }));
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const handleSelectTemplate = (id: string) => {
    const found = allTemplates.find((t) => t.id === id);
    if (found) {
      setTemplate({ ...found });
      layoutOverridesRef.current = found.layoutOverrides;
      const cleared = { past: [], future: [] };
      layoutHistoryRef.current = cleared;
      setLayoutHistory(cleared);
      lastNumericEditRef.current = null;
      setErrorMsg(null);
      setSuccessMsg(null);
    }
  };

  const handleSaveTemplate = () => {
    const trimmed = newTemplateName.trim();
    if (!trimmed) return;
    const custom: DocTemplateConfig = {
      ...template,
      id: `custom_${Date.now()}`,
      name: trimmed,
    };
    const next = [...savedTemplates, custom];
    setSavedTemplates(next);
    saveDocTemplates(next);
    setTemplate(custom);
    setNewTemplateName('');
    setShowSaveTemplateInput(false);
    setTemplateSavedToast(`Saved "${trimmed}"`);
    setTimeout(() => setTemplateSavedToast(null), 2200);
  };

  const handleDeleteTemplate = () => {
    if (!isCustomSelected) return;
    const next = savedTemplates.filter((t) => t.id !== template.id);
    setSavedTemplates(next);
    saveDocTemplates(next);
    setTemplate({ ...DEFAULT_DOC_TEMPLATE });
    layoutOverridesRef.current = DEFAULT_DOC_TEMPLATE.layoutOverrides;
    const cleared = { past: [], future: [] };
    layoutHistoryRef.current = cleared;
    setLayoutHistory(cleared);
    lastNumericEditRef.current = null;
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        updateTemplate('logoDataUrl', reader.result);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const docData = useMemo(() => {
    if (!previewReady) {
      return {
        pages: [] as DocPage[],
        stepItems: [],
        globalBounds: undefined,
        substrates: selectedSubstrates,
      };
    }
    return buildDocumentPages(
      flow,
      template,
      thicknessUnit,
      effectiveProjectContext,
      specifications ?? effectiveProject.specifications,
      selectedSubstrates,
      {
        title: effectiveProject.title,
        description: effectiveProject.description,
      },
      {
        project: effectiveProject,
        selectedFlowVariants,
      }
    );
  }, [
    previewReady,
    flow,
    template,
    thicknessUnit,
    effectiveProjectContext,
    specifications,
    effectiveProject,
    selectedSubstrates,
    selectedFlowVariants,
  ]);

  const pages = docData.pages;
  const currentPage: DocPage | undefined = pages[previewIndex];

  const renderedSlideKeysRef = useRef<Set<string>>(new Set());
  const slideRenderKeyRef = useRef<string | null>(null);

  const bevelPendingKey = useMemo(() => {
    if (!currentPage) return null;
    if (currentPage.kind === 'bevel') {
      const bFlow = currentPage.flow || flow;
      const bCtx = currentPage.projectContext ?? effectiveProjectContext;
      if (currentPage.items && currentPage.items.length > 0) {
        const hasUncached = currentPage.items.some((item) => {
          const resolved = resolveStepItemForBevel(bFlow, item);
          return !isWaferEdgeSimulationCached(resolved.flow, bCtx);
        });
        if (!hasUncached) return null;
        return `bevel:${previewIndex}:${currentPage.substrateId || 'd'}:${currentPage.items.length}:${
          currentPage.variantName || ''
        }`;
      }
      if (isWaferEdgeSimulationCached(bFlow, bCtx)) return null;
      return `bevel-final:${previewIndex}:${currentPage.substrateId || 'd'}:${
        currentPage.variantName || ''
      }`;
    }
    if (
      currentPage.kind === 'steps' &&
      currentPage.includeBevelSideBySide &&
      currentPage.items.length > 0
    ) {
      const bFlow = currentPage.flow || flow;
      const bCtx = currentPage.projectContext ?? effectiveProjectContext;
      const hasUncached = currentPage.items.some((item) => {
        const resolved = resolveStepItemForBevel(bFlow, item);
        return !isWaferEdgeSimulationCached(resolved.flow, bCtx);
      });
      if (!hasUncached) return null;
      return `bevel-sb:${previewIndex}:${currentPage.substrateId || 'd'}:${currentPage.items.length}:${
        currentPage.variantName || ''
      }`;
    }
    return null;
  }, [currentPage, flow, effectiveProjectContext, previewIndex]);

  const [unlockedBevelKey, setUnlockedBevelKey] = useState<string | null>(null);
  const isBevelLoading = Boolean(bevelPendingKey && unlockedBevelKey !== bevelPendingKey);

  useEffect(() => {
    if (!bevelPendingKey || unlockedBevelKey === bevelPendingKey) return;
    let raf1 = 0;
    let raf2 = 0;
    let timerId = 0;
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        timerId = window.setTimeout(() => {
          if (slideRenderKeyRef.current) {
            renderedSlideKeysRef.current.add(slideRenderKeyRef.current);
          }
          setUnlockedBevelKey(bevelPendingKey);
        }, 0);
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      if (timerId) window.clearTimeout(timerId);
    };
  }, [bevelPendingKey, unlockedBevelKey]);

  const slideRenderKey = useMemo(() => {
    if (!currentPage) return null;
    if (currentPage.kind !== 'steps' && currentPage.kind !== 'flowchart') return null;
    const itemCount = currentPage.kind === 'steps' ? currentPage.items.length : currentPage.substrates.length;
    const paired = currentPage.kind === 'steps' && currentPage.includeBevelSideBySide ? 'sb' : 'g';
    return [
      currentPage.kind,
      previewIndex,
      currentPage.kind === 'steps' ? currentPage.substrateId || 'd' : 'fc',
      currentPage.kind === 'steps' ? currentPage.variantName || '' : currentPage.compareFlowVariants ? 'cmp' : '',
      itemCount,
      paired,
      template.theme,
      template.renderMode,
      template.graphicMode,
      template.showAxes ? 1 : 0,
      template.showLegend ? 1 : 0,
      template.unifiedLegend !== false ? 1 : 0,
      template.showOutlines ? 1 : 0,
      template.sharedScale ? 1 : 0,
      template.zScaleMode,
      thicknessUnit,
    ].join(':');
  }, [currentPage, previewIndex, template, thicknessUnit]);
  slideRenderKeyRef.current = slideRenderKey;

  const [unlockedSlideKey, setUnlockedSlideKey] = useState<string | null>(null);
  const slideNeedsInitialLoad = Boolean(
    slideRenderKey &&
      !renderedSlideKeysRef.current.has(slideRenderKey) &&
      unlockedSlideKey !== slideRenderKey &&
      !isBevelLoading
  );
  const isSlideLoading = slideNeedsInitialLoad;

  useEffect(() => {
    if (!slideNeedsInitialLoad || !slideRenderKey) return;
    let raf1 = 0;
    let raf2 = 0;
    let timerId = 0;
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        timerId = window.setTimeout(() => {
          renderedSlideKeysRef.current.add(slideRenderKey);
          setUnlockedSlideKey(slideRenderKey);
        }, 0);
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      if (timerId) window.clearTimeout(timerId);
    };
  }, [slideNeedsInitialLoad, slideRenderKey]);

  useEffect(() => {
    if (!slideRenderKey || isBevelLoading || isSlideLoading || isPreviewTabLoading) return;
    renderedSlideKeysRef.current.add(slideRenderKey);
  }, [slideRenderKey, isBevelLoading, isSlideLoading, isPreviewTabLoading]);

  const isStageBusy = isBevelLoading || isSlideLoading || isPreviewTabLoading;
  const isPreviewLoading = !previewReady || isStageBusy;

  const flowchartPreviewSvg = useMemo(() => {
    if (
      !currentPage ||
      currentPage.kind !== 'flowchart' ||
      currentPage.substrates.length === 0 ||
      isStageBusy
    ) {
      return null;
    }
    const fcOpts = buildFlowchartExportOptions(
      currentPage.substrates,
      template,
      thicknessUnit,
      currentPage.projectContext ?? effectiveProjectContext,
      customZConfig,
      template.graphicMode === 'svg',
      {
        includeAltVariants: currentPage.includeAltVariants,
        compareFlowVariants: currentPage.compareFlowVariants,
        legendFormulaOnly,
      }
    );
    return renderFlowchartSvg(fcOpts).svg;
  }, [currentPage, isStageBusy, template, thicknessUnit, effectiveProjectContext, customZConfig, legendFormulaOnly]);

  const flowchartPreviewMarkup = useMemo(() => {
    if (!flowchartPreviewSvg || !currentPage || currentPage.kind !== 'flowchart') return null;
    let svg = flowchartPreviewSvg.replace(
      '<svg ',
      '<svg data-preview-flowchart-svg="1" style="width:100%;height:100%;object-fit:contain;" '
    );
    if (template.renderMode === 'hatch' && template.graphicMode !== 'svg') {
      const seen = new Set<string>();
      const rules: string[] = [];
      const addMat = (mat: { id: string; color: string }) => {
        if (seen.has(mat.id)) return;
        seen.add(mat.id);
        const safeId = mat.id.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        rules.push(
          `[data-preview-flowchart-svg="1"][data-zoom-fast="1"] [fill="url(#mat-fill-${safeId})"]{fill:${mat.color};}`
        );
      };
      flow.materials.forEach(addMat);
      currentPage.substrates.forEach((sub) => sub.flow.materials.forEach(addMat));
      DEFAULT_MATERIALS.forEach(addMat);
      if (rules.length > 0) {
        svg = svg.replace('<defs>', `<defs><style>${rules.join('\n')}</style>`);
      }
    }
    return { __html: svg };
  }, [flowchartPreviewSvg, currentPage, template.renderMode, template.graphicMode, flow.materials]);

  const dims = getPageDimensionsInches(template.pageSize);

  const unifiedLegendInfo = useMemo(() => {
    if (!currentPage || isStageBusy) return null;
    if (!shouldUseUnifiedLegend(currentPage, template)) return null;
    const mats = collectSlideLegendMaterials(currentPage, flow, effectiveProjectContext);
    if (mats.length === 0) return null;
    const layout = getUnifiedLegendLayout(
      0.45,
      0.82,
      dims.width - 0.9,
      dims.height - 1.38,
      mats.length,
      template.fontScale ?? 1
    );
    const legRect = resolveDocElementRect(
      template.layoutOverrides,
      `legend:${previewIndex}`,
      layout.legendRect
    );
    const rendered = renderUnifiedLegendSvg(mats, {
      theme: template.theme,
      renderMode: template.graphicMode === 'svg' ? 'solid' : template.renderMode,
      showOutlines: template.showOutlines,
      widthIn: legRect.w,
      heightIn: legRect.h,
      cols: layout.cols,
      fontScale: template.fontScale ?? 1,
      idSuffix: `prev_l_${previewIndex}_`,
      legendFormulaOnly,
    });
    return { mats, layout, legRect, svg: rendered.svg };
  }, [
    currentPage,
    isStageBusy,
    template,
    flow,
    effectiveProjectContext,
    dims.width,
    dims.height,
    previewIndex,
    legendFormulaOnly,
  ]);

  const useUnifiedForCurrentPage = Boolean(unifiedLegendInfo);

  const bevelPreviewSvgs = useMemo(() => {
    if (!currentPage || isStageBusy) return [] as string[];
    const showLegendOverride = useUnifiedForCurrentPage ? false : undefined;
    if (currentPage.kind === 'bevel') {
      const bFlow = currentPage.flow || flow;
      const bCtx = currentPage.projectContext ?? effectiveProjectContext;
      if (currentPage.items && currentPage.items.length > 0) {
        return currentPage.items.map((item, i) => {
          const resolved = resolveStepItemForBevel(bFlow, item);
          const precomputedSim = getCachedWaferEdgeSimulation(resolved.flow, bCtx);
          const edgeOpts = buildWaferEdgeExportOptions(
            template,
            thicknessUnit,
            bCtx,
            template.graphicMode === 'svg',
            currentPage.substrateName,
            {
              stepIndex: resolved.stepIndex,
              isFinalSnapshot: false,
              subtitleOverride: `${item.indexLabel} · ${item.title}`,
              precomputedSim,
              idSuffix: `prev_b_${previewIndex}_${i}_`,
              showLegendOverride,
              legendFormulaOnly,
            }
          );
          return renderWaferEdgeSvg(resolved.flow, edgeOpts).svg;
        });
      }
      const precomputedSim = getCachedWaferEdgeSimulation(bFlow, bCtx);
      const edgeOpts = buildWaferEdgeExportOptions(
        template,
        thicknessUnit,
        bCtx,
        template.graphicMode === 'svg',
        currentPage.substrateName,
        {
          isFinalSnapshot: true,
          precomputedSim,
          idSuffix: `prev_bf_${previewIndex}_`,
          legendFormulaOnly,
        }
      );
      return [renderWaferEdgeSvg(bFlow, edgeOpts).svg];
    }
    if (
      currentPage.kind === 'steps' &&
      currentPage.includeBevelSideBySide &&
      currentPage.items.length > 0
    ) {
      const bFlow = currentPage.flow || flow;
      const bCtx = currentPage.projectContext ?? effectiveProjectContext;
      return currentPage.items.map((item, i) => {
        const resolved = resolveStepItemForBevel(bFlow, item);
        const precomputedSim = getCachedWaferEdgeSimulation(resolved.flow, bCtx);
        const edgeOpts = buildWaferEdgeExportOptions(
          template,
          thicknessUnit,
          bCtx,
          template.graphicMode === 'svg',
          currentPage.substrateName,
          {
            stepIndex: resolved.stepIndex,
            isFinalSnapshot: false,
            subtitleOverride: `${item.indexLabel} · ${item.title}`,
            precomputedSim,
            idSuffix: `prev_sb_${previewIndex}_${i}_`,
            showLegendOverride,
            legendFormulaOnly,
          }
        );
        return renderWaferEdgeSvg(resolved.flow, edgeOpts).svg;
      });
    }
    return [] as string[];
  }, [
    currentPage,
    isStageBusy,
    useUnifiedForCurrentPage,
    template,
    thicknessUnit,
    effectiveProjectContext,
    flow,
    previewIndex,
    legendFormulaOnly,
  ]);

  const INCH = 96;
  const virtualW = dims.width * INCH;
  const virtualH = dims.height * INCH;
  const fitScale = useMemo(() => {
    const pad = stageSize.w < 500 ? 16 : 32;
    const availW = Math.max(120, stageSize.w - pad);
    const availH = Math.max(120, stageSize.h - pad);
    return Math.min(availW / virtualW, availH / virtualH, 1.15);
  }, [stageSize.w, stageSize.h, virtualW, virtualH]);
  const fitScaleRef = useRef(fitScale);
  fitScaleRef.current = fitScale;

  const previewScale = fitScale * previewZoom;

  const clampZoom = (z: number) => Math.max(1, Math.min(4, Math.round(z * 100) / 100));

  const clampPan = (
    pan: { x: number; y: number },
    zoom: number,
    stageW = stageSize.w,
    stageH = stageSize.h,
    baseScale = fitScaleRef.current
  ) => {
    if (zoom <= 1) return { x: 0, y: 0 };
    const scaledW = virtualW * baseScale * zoom;
    const scaledH = virtualH * baseScale * zoom;
    const maxX = Math.max(120, (scaledW + stageW) / 2 - 64);
    const maxY = Math.max(120, (scaledH + stageH) / 2 - 64);
    return {
      x: Math.max(-maxX, Math.min(maxX, pan.x)),
      y: Math.max(-maxY, Math.min(maxY, pan.y)),
    };
  };

  const setPreviewSvgZoomFast = useCallback((active: boolean) => {
    const svgEl = previewStageRef.current?.querySelector('[data-preview-flowchart-svg="1"]');
    if (!svgEl) return;
    if (active) {
      if (svgEl.getAttribute('data-zoom-fast') !== '1') {
        svgEl.setAttribute('data-zoom-fast', '1');
      }
    } else if (svgEl.hasAttribute('data-zoom-fast')) {
      svgEl.removeAttribute('data-zoom-fast');
    }
  }, []);

  const schedulePreviewZoomFastClear = useCallback(
    (delayMs = 140) => {
      if (previewZoomFastTimerRef.current !== null) {
        window.clearTimeout(previewZoomFastTimerRef.current);
      }
      previewZoomFastTimerRef.current = window.setTimeout(() => {
        previewZoomFastTimerRef.current = null;
        if (!wheelPreviewRef.current && !pinchGestureRef.current) {
          setPreviewSvgZoomFast(false);
        }
      }, delayMs);
    },
    [setPreviewSvgZoomFast]
  );

  const triggerPreviewZoomFast = useCallback(() => {
    setPreviewSvgZoomFast(true);
    schedulePreviewZoomFastClear(180);
  }, [setPreviewSvgZoomFast, schedulePreviewZoomFastClear]);

  const schedulePreviewZoomTransform = useCallback(
    (baseZoom: number, targetZoom: number, targetPan: { x: number; y: number }) => {
      if (previewZoomRafRef.current !== null) return;
      previewZoomRafRef.current = window.requestAnimationFrame(() => {
        previewZoomRafRef.current = null;
        const active = wheelPreviewRef.current || pinchGestureRef.current;
        const z = active ? active.targetZoom : targetZoom;
        const p = active ? active.targetPan : targetPan;
        const b = wheelPreviewRef.current
          ? wheelPreviewRef.current.baseZoom
          : pinchGestureRef.current
          ? pinchGestureRef.current.startZoom
          : baseZoom;
        const outer = previewOuterRef.current;
        if (outer) {
          const relScale = b > 0 ? z / b : 1;
          outer.style.transform = `translate3d(${p.x}px, ${p.y}px, 0) scale(${relScale})`;
        }
        if (previewZoomLabelRef.current) {
          previewZoomLabelRef.current.textContent = `${Math.round(z * 100)}%`;
        }
      });
    },
    []
  );

  const commitPreviewZoomGesture = useCallback(
    (baseZoom: number, targetZoom: number, targetPan: { x: number; y: number }) => {
      if (previewZoomRafRef.current !== null) {
        window.cancelAnimationFrame(previewZoomRafRef.current);
        previewZoomRafRef.current = null;
      }
      const prevZ = previewZoomRef.current;
      const prevP = previewPanRef.current;
      if (
        Math.abs(targetZoom - prevZ) < 0.0001 &&
        Math.abs(targetPan.x - prevP.x) < 0.5 &&
        Math.abs(targetPan.y - prevP.y) < 0.5
      ) {
        const outer = previewOuterRef.current;
        if (outer) {
          outer.style.transform = prevZ > 1 ? `translate(${prevP.x}px, ${prevP.y}px)` : '';
        }
        if (previewZoomLabelRef.current) {
          previewZoomLabelRef.current.textContent = `${Math.round(prevZ * 100)}%`;
        }
        schedulePreviewZoomFastClear(100);
        return;
      }
      previewZoomRef.current = targetZoom;
      previewPanRef.current = targetPan;
      if (Math.abs(targetZoom - baseZoom) < 0.0001 && Math.abs(targetPan.x - prevP.x) < 0.5 && Math.abs(targetPan.y - prevP.y) < 0.5) {
        const outer = previewOuterRef.current;
        if (outer) {
          outer.style.transform = targetZoom > 1 ? `translate(${targetPan.x}px, ${targetPan.y}px)` : '';
        }
      }
      setPreviewZoom(targetZoom);
      setPreviewPan(targetPan);
      schedulePreviewZoomFastClear(160);
    },
    [schedulePreviewZoomFastClear]
  );

  useEffect(() => {
    return () => {
      if (previewZoomFastTimerRef.current !== null) {
        window.clearTimeout(previewZoomFastTimerRef.current);
        previewZoomFastTimerRef.current = null;
      }
      if (previewZoomRafRef.current !== null) {
        window.cancelAnimationFrame(previewZoomRafRef.current);
        previewZoomRafRef.current = null;
      }
      if (previewPanRafRef.current !== null) {
        window.cancelAnimationFrame(previewPanRafRef.current);
        previewPanRafRef.current = null;
      }
      if (previewWheelCommitTimerRef.current !== null) {
        window.clearTimeout(previewWheelCommitTimerRef.current);
        previewWheelCommitTimerRef.current = null;
      }
    };
  }, []);

  useLayoutEffect(() => {
    if (previewZoomLabelRef.current) {
      previewZoomLabelRef.current.textContent = `${Math.round(previewZoom * 100)}%`;
    }
    const outer = previewOuterRef.current;
    if (outer) {
      outer.style.transform =
        previewZoom > 1 ? `translate(${previewPan.x}px, ${previewPan.y}px)` : '';
    }
  }, [previewScale, previewZoom, previewPan.x, previewPan.y]);

  useEffect(() => {
    schedulePreviewZoomFastClear(100);
  }, [previewScale, schedulePreviewZoomFastClear]);

  const resetPreviewView = () => {
    if (previewWheelCommitTimerRef.current !== null) {
      window.clearTimeout(previewWheelCommitTimerRef.current);
      previewWheelCommitTimerRef.current = null;
    }
    wheelPreviewRef.current = null;
    triggerPreviewZoomFast();
    previewZoomRef.current = 1;
    previewPanRef.current = { x: 0, y: 0 };
    setPreviewZoom(1);
    setPreviewPan({ x: 0, y: 0 });
  };

  const stepPreviewZoom = (factor: number) => {
    if (previewWheelCommitTimerRef.current !== null) {
      window.clearTimeout(previewWheelCommitTimerRef.current);
      previewWheelCommitTimerRef.current = null;
    }
    wheelPreviewRef.current = null;
    const prevZ = previewZoomRef.current;
    const nextZ = clampZoom(prevZ * factor);
    if (nextZ === prevZ) return;
    triggerPreviewZoomFast();
    const ratio = nextZ / prevZ;
    const prevP = previewPanRef.current;
    const nextP =
      nextZ <= 1 && Math.abs(nextZ - 1) < 0.01
        ? { x: 0, y: 0 }
        : clampPan({ x: prevP.x * ratio, y: prevP.y * ratio }, nextZ);
    previewZoomRef.current = nextZ;
    previewPanRef.current = nextP;
    setPreviewZoom(nextZ);
    setPreviewPan(nextP);
  };

  useEffect(() => {
    setPreviewZoom(1);
    setPreviewPan({ x: 0, y: 0 });
  }, [template.pageSize]);

  useEffect(() => {
    const el = previewStageRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({ w: rect.width, h: rect.height });
      }
    };
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mobileTab]);

  // Non-passive wheel zoom toward cursor inside preview stage (rAF-coalesced preview)
  useEffect(() => {
    const el = previewStageRef.current;
    if (!el) return;

    const flushWheelPreview = () => {
      if (previewWheelCommitTimerRef.current !== null) {
        window.clearTimeout(previewWheelCommitTimerRef.current);
        previewWheelCommitTimerRef.current = null;
      }
      const wz = wheelPreviewRef.current;
      if (!wz) return;
      wheelPreviewRef.current = null;
      commitPreviewZoomGesture(wz.baseZoom, wz.targetZoom, wz.targetPan);
    };
    flushWheelPreviewRef.current = flushWheelPreview;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      let wz = wheelPreviewRef.current;
      if (!wz) {
        const rect = el.getBoundingClientRect();
        const baseZoom = previewZoomRef.current;
        const basePan = previewPanRef.current;
        wz = {
          baseZoom,
          targetZoom: baseZoom,
          targetPan: { ...basePan },
          stageLeft: rect.left,
          stageTop: rect.top,
          stageW: rect.width,
          stageH: rect.height,
        };
        wheelPreviewRef.current = wz;
        setPreviewSvgZoomFast(true);
      }
      if (previewZoomFastTimerRef.current !== null) {
        window.clearTimeout(previewZoomFastTimerRef.current);
        previewZoomFastTimerRef.current = null;
      }
      const cx = e.clientX - (wz.stageLeft + wz.stageW / 2);
      const cy = e.clientY - (wz.stageTop + wz.stageH / 2);
      const prevZ = wz.targetZoom;
      const prevP = wz.targetPan;
      const zoomFactor = e.ctrlKey || e.metaKey ? Math.exp(-e.deltaY * 0.01) : Math.exp(-e.deltaY * 0.0022);
      const nextZ = clampZoom(prevZ * zoomFactor);
      const nextP =
        nextZ === 1
          ? { x: 0, y: 0 }
          : clampPan(
              {
                x: cx - ((cx - prevP.x) / prevZ) * nextZ,
                y: cy - ((cy - prevP.y) / prevZ) * nextZ,
              },
              nextZ,
              wz.stageW,
              wz.stageH,
              fitScaleRef.current
            );
      wz.targetZoom = nextZ;
      wz.targetPan = nextP;
      schedulePreviewZoomTransform(wz.baseZoom, nextZ, nextP);
      if (previewWheelCommitTimerRef.current !== null) {
        window.clearTimeout(previewWheelCommitTimerRef.current);
      }
      previewWheelCommitTimerRef.current = window.setTimeout(flushWheelPreview, 200);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      if (previewWheelCommitTimerRef.current !== null) {
        window.clearTimeout(previewWheelCommitTimerRef.current);
        previewWheelCommitTimerRef.current = null;
      }
      el.removeEventListener('wheel', onWheel);
    };
  }, [mobileTab, virtualW, virtualH, setPreviewSvgZoomFast, schedulePreviewZoomTransform, commitPreviewZoomGesture]);

  // Space-bar hold to temporarily pan + Ctrl/Cmd+Z / Y undo-redo while in Edit Layout mode
  useEffect(() => {
    if (!editLayout) {
      setSpacePanMode(false);
      return;
    }
    const isTypingTarget = (t: EventTarget | null) => {
      if (!(t instanceof HTMLElement)) return false;
      const tag = t.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        setSpacePanMode(true);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.altKey) {
        const key = e.key.toLowerCase();
        if (key === 'z') {
          e.preventDefault();
          if (e.shiftKey) {
            redoLayoutRef.current();
          } else {
            undoLayoutRef.current();
          }
        } else if (key === 'y') {
          e.preventDefault();
          redoLayoutRef.current();
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePanMode(false);
    };
    const onBlur = () => setSpacePanMode(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [editLayout]);

  useEffect(() => {
    if (!template.logoDataUrl) {
      setLogoNaturalSize(null);
      return;
    }
    const img = new Image();
    img.onload = () => {
      setLogoNaturalSize({
        w: img.naturalWidth || img.width || 1,
        h: img.naturalHeight || img.height || 1,
      });
    };
    img.src = template.logoDataUrl;
  }, [template.logoDataUrl]);

  useEffect(() => {
    if (!previewReady) return;
    if (previewIndex >= pages.length) {
      setPreviewIndex(Math.max(0, pages.length - 1));
    }
    setSelectedObjKeys([]);
  }, [previewReady, pages.length, previewIndex]);

  const roundIn = (v: number) => Math.round(v * 100) / 100;

  const getTargetOverrideKeys = (key: string): string[] => {
    if (!syncSameSlideType) return [key];
    const stepMatch = /^step:(\d+):(\d+)$/.exec(key);
    if (stepMatch) {
      const srcIdx = Number(stepMatch[1]);
      const slotIdx = Number(stepMatch[2]);
      const srcPage = pages[srcIdx];
      const srcPaired = Boolean(srcPage?.kind === 'steps' && srcPage.includeBevelSideBySide);
      const srcCount = srcPage?.kind === 'steps' ? srcPage.items.length : 0;
      const keys: string[] = [];
      pages.forEach((p, pIdx) => {
        if (
          p.kind === 'steps' &&
          Boolean(p.includeBevelSideBySide) === srcPaired &&
          p.items.length === srcCount &&
          slotIdx < p.items.length
        ) {
          keys.push(`step:${pIdx}:${slotIdx}`);
        }
      });
      return keys.length > 0 ? keys : [key];
    }
    const stepBevelMatch = /^stepBevel:(\d+):(\d+)$/.exec(key);
    if (stepBevelMatch) {
      const srcIdx = Number(stepBevelMatch[1]);
      const slotIdx = Number(stepBevelMatch[2]);
      const srcPage = pages[srcIdx];
      const srcCount = srcPage?.kind === 'steps' ? srcPage.items.length : 0;
      const keys: string[] = [];
      pages.forEach((p, pIdx) => {
        if (
          p.kind === 'steps' &&
          p.includeBevelSideBySide &&
          p.items.length === srcCount &&
          slotIdx < p.items.length
        ) {
          keys.push(`stepBevel:${pIdx}:${slotIdx}`);
        }
      });
      return keys.length > 0 ? keys : [key];
    }
    const bevelMatch = /^bevel:(\d+):(\d+)$/.exec(key);
    if (bevelMatch) {
      const srcIdx = Number(bevelMatch[1]);
      const slotIdx = Number(bevelMatch[2]);
      const srcPage = pages[srcIdx];
      const srcCount = srcPage?.kind === 'bevel' && srcPage.items ? srcPage.items.length : 0;
      const keys: string[] = [];
      pages.forEach((p, pIdx) => {
        if (
          p.kind === 'bevel' &&
          p.items &&
          p.items.length === srcCount &&
          slotIdx < p.items.length
        ) {
          keys.push(`bevel:${pIdx}:${slotIdx}`);
        }
      });
      return keys.length > 0 ? keys : [key];
    }
    const legendMatch = /^legend:(\d+)$/.exec(key);
    if (legendMatch) {
      const srcIdx = Number(legendMatch[1]);
      const srcPage = pages[srcIdx];
      if (!srcPage) return [key];
      const srcPaired = Boolean(srcPage.kind === 'steps' && srcPage.includeBevelSideBySide);
      const srcCount =
        srcPage.kind === 'steps'
          ? srcPage.items.length
          : srcPage.kind === 'bevel' && srcPage.items
            ? srcPage.items.length
            : 0;
      const keys: string[] = [];
      pages.forEach((p, pIdx) => {
        if (p.kind !== srcPage.kind) return;
        if (p.kind === 'steps') {
          if (Boolean(p.includeBevelSideBySide) === srcPaired && p.items.length === srcCount) {
            keys.push(`legend:${pIdx}`);
          }
        } else if (p.kind === 'bevel' && p.items && p.items.length === srcCount) {
          keys.push(`legend:${pIdx}`);
        }
      });
      return keys.length > 0 ? keys : [key];
    }
    return [key];
  };

  const cloneLayoutOverrides = (
    ov?: Record<string, DocRect>
  ): Record<string, DocRect> | undefined => {
    if (!ov) return undefined;
    const keys = Object.keys(ov);
    if (keys.length === 0) return undefined;
    const out: Record<string, DocRect> = {};
    for (const k of keys) {
      out[k] = { ...ov[k] };
    }
    return out;
  };

  const layoutOverridesEqual = (
    a?: Record<string, DocRect>,
    b?: Record<string, DocRect>
  ): boolean => {
    const aKeys = a ? Object.keys(a) : [];
    const bKeys = b ? Object.keys(b) : [];
    if (aKeys.length !== bKeys.length) return false;
    for (const k of aKeys) {
      const ar = a![k];
      const br = b?.[k];
      if (!br || ar.x !== br.x || ar.y !== br.y || ar.w !== br.w || ar.h !== br.h) {
        return false;
      }
    }
    return true;
  };

  const pushLayoutHistory = (snapshot: Record<string, DocRect> | undefined) => {
    const prevHist = layoutHistoryRef.current;
    const nextPast = [...prevHist.past, snapshot];
    if (nextPast.length > 50) nextPast.shift();
    const nextHist = { past: nextPast, future: [] as Array<Record<string, DocRect> | undefined> };
    layoutHistoryRef.current = nextHist;
    setLayoutHistory(nextHist);
  };

  const undoLayout = () => {
    const prevHist = layoutHistoryRef.current;
    if (prevHist.past.length === 0) return;
    const target = prevHist.past[prevHist.past.length - 1];
    const current = cloneLayoutOverrides(layoutOverridesRef.current);
    const nextHist = {
      past: prevHist.past.slice(0, -1),
      future: [current, ...prevHist.future],
    };
    layoutHistoryRef.current = nextHist;
    layoutOverridesRef.current = cloneLayoutOverrides(target);
    lastNumericEditRef.current = null;
    setLayoutHistory(nextHist);
    setTemplate((prev) => ({
      ...prev,
      layoutOverrides: cloneLayoutOverrides(target),
    }));
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const redoLayout = () => {
    const prevHist = layoutHistoryRef.current;
    if (prevHist.future.length === 0) return;
    const target = prevHist.future[0];
    const current = cloneLayoutOverrides(layoutOverridesRef.current);
    const nextPast = [...prevHist.past, current];
    if (nextPast.length > 50) nextPast.shift();
    const nextHist = {
      past: nextPast,
      future: prevHist.future.slice(1),
    };
    layoutHistoryRef.current = nextHist;
    layoutOverridesRef.current = cloneLayoutOverrides(target);
    lastNumericEditRef.current = null;
    setLayoutHistory(nextHist);
    setTemplate((prev) => ({
      ...prev,
      layoutOverrides: cloneLayoutOverrides(target),
    }));
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  undoLayoutRef.current = undoLayout;
  redoLayoutRef.current = redoLayout;

  const clampRectToSlide = (next: DocRect): DocRect => {
    const clampedW = Math.max(0.25, Math.min(dims.width, next.w));
    const clampedH = Math.max(0.16, Math.min(dims.height, next.h));
    const clampedX = Math.max(0, Math.min(dims.width - clampedW, next.x));
    const clampedY = Math.max(0, Math.min(dims.height - clampedH, next.y));
    return {
      x: roundIn(clampedX),
      y: roundIn(clampedY),
      w: roundIn(clampedW),
      h: roundIn(clampedH),
    };
  };

  const applyBatchLayoutChanges = (
    updates: Array<{ key: string; rect: DocRect }>,
    recordHistory = false,
    coalesceKey?: string
  ) => {
    if (updates.length === 0) return;
    const prevOv = layoutOverridesRef.current;
    const merged: Record<string, DocRect> = { ...(prevOv || {}) };
    updates.forEach(({ key, rect }) => {
      const rectVal = clampRectToSlide(rect);
      const targetKeys = getTargetOverrideKeys(key);
      targetKeys.forEach((k) => {
        merged[k] = rectVal;
      });
    });
    if (recordHistory && !layoutOverridesEqual(prevOv, merged)) {
      const now = Date.now();
      const last = lastNumericEditRef.current;
      if (!coalesceKey || !last || last.key !== coalesceKey || now - last.ts > 600) {
        pushLayoutHistory(cloneLayoutOverrides(prevOv));
      }
      lastNumericEditRef.current = coalesceKey ? { key: coalesceKey, ts: now } : null;
    }
    layoutOverridesRef.current = merged;
    setTemplate((prev) => ({
      ...prev,
      layoutOverrides: merged,
    }));
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const setElementRect = (key: string, next: DocRect, recordHistory = false) => {
    applyBatchLayoutChanges([{ key, rect: next }], recordHistory, key);
  };

  const resetElementRect = (key: string) => {
    const targetKeys = getTargetOverrideKeys(key);
    const prevOv = layoutOverridesRef.current;
    if (!prevOv) return;
    const next = { ...prevOv };
    let changed = false;
    targetKeys.forEach((k) => {
      if (next[k]) {
        delete next[k];
        changed = true;
      }
    });
    if (!changed) return;
    pushLayoutHistory(cloneLayoutOverrides(prevOv));
    lastNumericEditRef.current = null;
    const normalized = Object.keys(next).length > 0 ? next : undefined;
    layoutOverridesRef.current = normalized;
    setTemplate((prev) => ({
      ...prev,
      layoutOverrides: normalized,
    }));
  };

  const resetAllRects = () => {
    const prevOv = layoutOverridesRef.current;
    if (prevOv && Object.keys(prevOv).length > 0) {
      pushLayoutHistory(cloneLayoutOverrides(prevOv));
      lastNumericEditRef.current = null;
    }
    layoutOverridesRef.current = undefined;
    setTemplate((prev) => ({ ...prev, layoutOverrides: undefined }));
    setSelectedObjKeys([]);
  };

  const overrideCount = Object.keys(template.layoutOverrides || {}).length;

  const getHeaderLogoDefaultWidth = () => {
    if (!logoNaturalSize) return 0.38;
    const aspect = logoNaturalSize.w / Math.max(1, logoNaturalSize.h);
    return Math.min(1.15, 0.38 * aspect);
  };

  const getCoverLogoDefaultWidth = () => {
    if (!logoNaturalSize) return 0.9;
    const aspect = logoNaturalSize.w / Math.max(1, logoNaturalSize.h);
    return Math.min(2.8, 0.9 * aspect);
  };

  const getDefaultObjectRect = (key: string): DocRect => {
    if (!currentPage) return { x: 0.45, y: 0.45, w: 2, h: 1 };
    const hLogoW = template.logoDataUrl ? getHeaderLogoDefaultWidth() : 0;
    const cLogoW = template.logoDataUrl ? getCoverLogoDefaultWidth() : 0;
    const tx = template.logoDataUrl ? 0.45 + hLogoW + 0.16 : 0.45;
    switch (key) {
      case 'cover:logo':
        return { x: 0.8, y: 0.75, w: cLogoW, h: 0.9 };
      case 'cover:header':
        return { x: 0.8, y: template.logoDataUrl ? 1.85 : 1.5, w: dims.width - 1.6, h: 0.32 };
      case 'cover:title':
        return { x: 0.8, y: template.logoDataUrl ? 2.22 : 1.9, w: dims.width - 1.6, h: 1.0 };
      case 'cover:subtitle':
        return { x: 0.8, y: template.logoDataUrl ? 3.25 : 2.95, w: dims.width - 2.2, h: 0.9 };
      case 'cover:stats':
        return { x: 0.8, y: dims.height - 1.65, w: dims.width - 1.6, h: 0.82 };
      case 'cover:footer':
        return { x: 0.8, y: dims.height - 0.45, w: dims.width - 1.6, h: 0.25 };
      case 'chrome:logo':
        return { x: 0.45, y: 0.19, w: hLogoW, h: 0.38 };
      case 'chrome:header':
        return { x: tx, y: 0.18, w: dims.width - tx - 2.6, h: 0.22 };
      case 'chrome:title':
        return { x: tx, y: 0.36, w: dims.width - tx - 1.2, h: 0.32 };
      case 'chrome:footer':
        return { x: 0.45, y: dims.height - 0.36, w: dims.width - 2.2, h: 0.24 };
      case 'chrome:pageNum':
        return { x: dims.width - 1.35, y: dims.height - 0.36, w: 0.9, h: 0.24 };
      case 'table:params':
      case 'table:specs':
        return { x: 0.45, y: 0.85, w: dims.width - 0.9, h: Math.max(1.2, dims.height - 1.4) };
      case 'flowchart:canvas':
      case 'bevel:canvas':
        return { x: 0.45, y: 0.82, w: dims.width - 0.9, h: dims.height - 1.38 };
      default: {
        const contentH = unifiedLegendInfo
          ? unifiedLegendInfo.layout.contentH
          : dims.height - 1.38;
        if (key.startsWith('legend:') && unifiedLegendInfo) {
          return unifiedLegendInfo.layout.legendRect;
        }
        if (key.startsWith('stepBevel:') && currentPage.kind === 'steps' && currentPage.includeBevelSideBySide) {
          const idx = Number(key.split(':')[2]) || 0;
          const pairs = getSideBySideGridRects(
            0.45,
            0.82,
            dims.width - 0.9,
            contentH,
            currentPage.items.length,
            dims.orientation
          );
          return (pairs[idx] || pairs[0]).bevel;
        }
        if (key.startsWith('step:') && currentPage.kind === 'steps') {
          const idx = Number(key.split(':')[2]) || 0;
          if (currentPage.includeBevelSideBySide && currentPage.items.length > 0) {
            const pairs = getSideBySideGridRects(
              0.45,
              0.82,
              dims.width - 0.9,
              contentH,
              currentPage.items.length,
              dims.orientation
            );
            return (pairs[idx] || pairs[0]).step;
          }
          const rects = getGridRects(0.45, 0.82, dims.width - 0.9, contentH, currentPage.items.length, 0.22);
          return rects[idx] || rects[0];
        }
        if (key.startsWith('bevel:') && currentPage.kind === 'bevel' && currentPage.items && currentPage.items.length > 0) {
          const idx = Number(key.split(':')[2]) || 0;
          const rects = getGridRects(0.45, 0.82, dims.width - 0.9, contentH, currentPage.items.length, 0.2);
          return rects[idx] || rects[0];
        }
        return pageObjectRectsRef.current[key] || { x: 0.45, y: 0.45, w: 2, h: 1 };
      }
    }
  };

  const getCurrentObjectRect = (key: string): DocRect => {
    const ov = layoutOverridesRef.current;
    if (ov?.[key]) return { ...ov[key] };
    if (pageObjectRectsRef.current[key]) return { ...pageObjectRectsRef.current[key] };
    return resolveDocElementRect(ov, key, getDefaultObjectRect(key));
  };

  const alignSelectedObjects = (
    action:
      | 'left'
      | 'centerH'
      | 'right'
      | 'top'
      | 'centerV'
      | 'bottom'
      | 'distributeH'
      | 'distributeV'
  ) => {
    const keys = selectedObjKeysRef.current;
    if (keys.length === 0) return;
    const items = keys.map((key) => ({ key, rect: getCurrentObjectRect(key) }));

    if (items.length === 1) {
      const it = items[0];
      if (action === 'centerH') {
        applyBatchLayoutChanges(
          [{ key: it.key, rect: { ...it.rect, x: (dims.width - it.rect.w) / 2 } }],
          true
        );
      } else if (action === 'centerV') {
        applyBatchLayoutChanges(
          [{ key: it.key, rect: { ...it.rect, y: (dims.height - it.rect.h) / 2 } }],
          true
        );
      }
      return;
    }

    const minX = Math.min(...items.map((i) => i.rect.x));
    const maxX = Math.max(...items.map((i) => i.rect.x + i.rect.w));
    const minY = Math.min(...items.map((i) => i.rect.y));
    const maxY = Math.max(...items.map((i) => i.rect.y + i.rect.h));
    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;

    if (action === 'distributeH' || action === 'distributeV') {
      if (items.length < 3) return;
      if (action === 'distributeH') {
        const sorted = [...items].sort(
          (a, b) => a.rect.x + a.rect.w / 2 - (b.rect.x + b.rect.w / 2)
        );
        const totalW = sorted.reduce((sum, it) => sum + it.rect.w, 0);
        const gap = (maxX - minX - totalW) / (sorted.length - 1);
        let cursor = minX;
        const updates = sorted.map((it) => {
          const next = { key: it.key, rect: { ...it.rect, x: cursor } };
          cursor += it.rect.w + gap;
          return next;
        });
        applyBatchLayoutChanges(updates, true);
      } else {
        const sorted = [...items].sort(
          (a, b) => a.rect.y + a.rect.h / 2 - (b.rect.y + b.rect.h / 2)
        );
        const totalH = sorted.reduce((sum, it) => sum + it.rect.h, 0);
        const gap = (maxY - minY - totalH) / (sorted.length - 1);
        let cursor = minY;
        const updates = sorted.map((it) => {
          const next = { key: it.key, rect: { ...it.rect, y: cursor } };
          cursor += it.rect.h + gap;
          return next;
        });
        applyBatchLayoutChanges(updates, true);
      }
      return;
    }

    const updates = items.map((it) => {
      switch (action) {
        case 'left':
          return { key: it.key, rect: { ...it.rect, x: minX } };
        case 'centerH':
          return { key: it.key, rect: { ...it.rect, x: midX - it.rect.w / 2 } };
        case 'right':
          return { key: it.key, rect: { ...it.rect, x: maxX - it.rect.w } };
        case 'top':
          return { key: it.key, rect: { ...it.rect, y: minY } };
        case 'centerV':
          return { key: it.key, rect: { ...it.rect, y: midY - it.rect.h / 2 } };
        case 'bottom':
          return { key: it.key, rect: { ...it.rect, y: maxY - it.rect.h } };
      }
    });
    applyBatchLayoutChanges(updates, true);
  };

  const startGroupPointerEdit = (
    e: React.PointerEvent,
    mode: 'move' | 'nw' | 'ne' | 'sw' | 'se'
  ) => {
    if (!editLayout || (previewZoomRef.current > 1 && (e.button === 1 || spacePanRef.current))) return;
    const currentSel = selectedObjKeysRef.current;
    if (currentSel.length < 2) return;
    e.stopPropagation();
    e.preventDefault();

    const groupOrig = currentSel.map((k) => ({ key: k, rect: getCurrentObjectRect(k) }));
    const minX = Math.min(...groupOrig.map((i) => i.rect.x));
    const maxX = Math.max(...groupOrig.map((i) => i.rect.x + i.rect.w));
    const minY = Math.min(...groupOrig.map((i) => i.rect.y));
    const maxY = Math.max(...groupOrig.map((i) => i.rect.y + i.rect.h));
    const gw = Math.max(0.01, maxX - minX);
    const gh = Math.max(0.01, maxY - minY);

    const startX = e.clientX;
    const startY = e.clientY;
    const beforeSnapshot = cloneLayoutOverrides(layoutOverridesRef.current);
    const pxPerIn = INCH * previewScale;

    const handleMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / pxPerIn;
      const dy = (ev.clientY - startY) / pxPerIn;
      if (mode === 'move') {
        const cdx = Math.max(-minX, Math.min(dims.width - maxX, dx));
        const cdy = Math.max(-minY, Math.min(dims.height - maxY, dy));
        applyBatchLayoutChanges(
          groupOrig.map((it) => ({
            key: it.key,
            rect: { x: it.rect.x + cdx, y: it.rect.y + cdy, w: it.rect.w, h: it.rect.h },
          }))
        );
        return;
      }

      const ax = mode.includes('w') ? maxX : minX;
      const ay = mode.includes('n') ? maxY : minY;
      const rawW = mode.includes('w') ? gw - dx : gw + dx;
      const rawH = mode.includes('n') ? gh - dy : gh + dy;
      const minSx = Math.max(...groupOrig.map((it) => 0.25 / Math.max(0.01, it.rect.w)));
      const minSy = Math.max(...groupOrig.map((it) => 0.16 / Math.max(0.01, it.rect.h)));
      const maxW = mode.includes('w') ? ax : dims.width - ax;
      const maxH = mode.includes('n') ? ay : dims.height - ay;
      const maxSx = Math.max(minSx, maxW / gw);
      const maxSy = Math.max(minSy, maxH / gh);

      let sx = Math.max(minSx, Math.min(maxSx, rawW / gw));
      let sy = Math.max(minSy, Math.min(maxSy, rawH / gh));
      if (ev.shiftKey) {
        const lo = Math.max(minSx, minSy);
        const hi = Math.min(maxSx, maxSy);
        if (lo <= hi) {
          const s = Math.max(lo, Math.min(hi, Math.max(sx, sy)));
          sx = s;
          sy = s;
        }
      }

      applyBatchLayoutChanges(
        groupOrig.map((it) => ({
          key: it.key,
          rect: {
            x: ax + (it.rect.x - ax) * sx,
            y: ay + (it.rect.y - ay) * sy,
            w: it.rect.w * sx,
            h: it.rect.h * sy,
          },
        }))
      );
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
      if (!layoutOverridesEqual(beforeSnapshot, layoutOverridesRef.current)) {
        pushLayoutHistory(beforeSnapshot);
        lastNumericEditRef.current = null;
      }
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  const startPointerEdit = (
    e: React.PointerEvent,
    key: string,
    rect: DocRect,
    mode: 'move' | 'nw' | 'ne' | 'sw' | 'se'
  ) => {
    if (!editLayout || (previewZoomRef.current > 1 && (e.button === 1 || spacePanRef.current))) return;
    e.stopPropagation();
    e.preventDefault();

    const currentSel = selectedObjKeysRef.current;
    const isToggleMod =
      mode === 'move' && (e.shiftKey || e.metaKey || e.ctrlKey || multiSelectModeRef.current);

    if (isToggleMod && !(currentSel.length > 1 && currentSel.includes(key))) {
      setSelectedObjKeys((prev) =>
        prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
      );
      return;
    }

    const isGroupMove = mode === 'move' && currentSel.length > 1 && currentSel.includes(key);
    const groupOrig: Array<{ key: string; rect: DocRect }> = isGroupMove
      ? currentSel.map((k) => ({ key: k, rect: getCurrentObjectRect(k) }))
      : [{ key, rect: { ...rect } }];
    if (!isGroupMove) {
      setSelectedObjKeys([key]);
    }

    const gMinX = Math.min(...groupOrig.map((i) => i.rect.x));
    const gMaxX = Math.max(...groupOrig.map((i) => i.rect.x + i.rect.w));
    const gMinY = Math.min(...groupOrig.map((i) => i.rect.y));
    const gMaxY = Math.max(...groupOrig.map((i) => i.rect.y + i.rect.h));

    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { ...rect };
    const beforeSnapshot = cloneLayoutOverrides(layoutOverridesRef.current);
    const pxPerIn = INCH * previewScale;
    let moved = false;

    const handleMove = (ev: PointerEvent) => {
      const distPx = Math.hypot(ev.clientX - startX, ev.clientY - startY);
      if (!moved && distPx < 4) return;
      moved = true;
      const dx = (ev.clientX - startX) / pxPerIn;
      const dy = (ev.clientY - startY) / pxPerIn;
      if (mode === 'move') {
        const cdx = Math.max(-gMinX, Math.min(dims.width - gMaxX, dx));
        const cdy = Math.max(-gMinY, Math.min(dims.height - gMaxY, dy));
        applyBatchLayoutChanges(
          groupOrig.map((it) => ({
            key: it.key,
            rect: { x: it.rect.x + cdx, y: it.rect.y + cdy, w: it.rect.w, h: it.rect.h },
          }))
        );
        return;
      }
      let nx = orig.x;
      let ny = orig.y;
      let nw = orig.w;
      let nh = orig.h;
      if (mode.includes('e')) nw = Math.max(0.25, orig.w + dx);
      if (mode.includes('s')) nh = Math.max(0.16, orig.h + dy);
      if (mode.includes('w')) {
        const clampedDx = Math.min(dx, orig.w - 0.25);
        nx = orig.x + clampedDx;
        nw = orig.w - clampedDx;
      }
      if (mode.includes('n')) {
        const clampedDy = Math.min(dy, orig.h - 0.16);
        ny = orig.y + clampedDy;
        nh = orig.h - clampedDy;
      }
      setElementRect(key, { x: nx, y: ny, w: nw, h: nh });
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
      if (!moved && isToggleMod) {
        setSelectedObjKeys((prev) => prev.filter((k) => k !== key));
        return;
      }
      if (!layoutOverridesEqual(beforeSnapshot, layoutOverridesRef.current)) {
        pushLayoutHistory(beforeSnapshot);
        lastNumericEditRef.current = null;
      }
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  const renderEditableBox = (
    key: string,
    label: string,
    rect: DocRect,
    children: React.ReactNode
  ) => {
    pageObjectRectsRef.current[key] = rect;
    const isSelected = editLayout && selectedObjKeys.includes(key);
    const showResizeHandles = isSelected && selectedObjKeys.length === 1;
    const handleSize = Math.max(8, Math.round(10 / Math.max(0.25, previewScale)));
    const half = handleSize / 2;
    const outlinePx = Math.max(1.5, 2 / Math.max(0.25, previewScale));

    return (
      <div
        key={key}
        onPointerDown={(e) => startPointerEdit(e, key, rect, 'move')}
        style={{
          position: 'absolute',
          left: rect.x * INCH,
          top: rect.y * INCH,
          width: rect.w * INCH,
          height: rect.h * INCH,
          cursor: editLayout ? (spacePanMode && previewZoom > 1 ? 'grab' : 'move') : 'inherit',
          touchAction: editLayout && !spacePanMode ? 'none' : 'none',
          outline: isSelected
            ? `${outlinePx}px solid #0ea5e9`
            : editLayout
            ? `${Math.max(1, 1.2 / Math.max(0.25, previewScale))}px dashed rgba(14, 165, 233, 0.5)`
            : 'none',
          outlineOffset: 1,
          zIndex: isSelected ? 30 : editLayout ? 10 : undefined,
          boxSizing: 'border-box',
        }}
        className="group"
      >
        {children}
        {isSelected && (
          <>
            <div
              style={{
                position: 'absolute',
                left: 0,
                top: -Math.max(16, 18 / Math.max(0.3, previewScale)),
                fontSize: Math.max(9, 10 / Math.max(0.3, previewScale)),
                padding: '1px 5px',
                lineHeight: 1.3,
              }}
              className="bg-sky-600 text-white rounded font-sans font-medium whitespace-nowrap pointer-events-none shadow"
            >
              {label}
            </div>
            {showResizeHandles &&
              (
                [
                  { m: 'nw', style: { left: -half, top: -half, cursor: 'nwse-resize' } },
                  { m: 'ne', style: { right: -half, top: -half, cursor: 'nesw-resize' } },
                  { m: 'sw', style: { left: -half, bottom: -half, cursor: 'nesw-resize' } },
                  { m: 'se', style: { right: -half, bottom: -half, cursor: 'nwse-resize' } },
                ] as Array<{ m: 'nw' | 'ne' | 'sw' | 'se'; style: React.CSSProperties }>
              ).map((h) => (
                <div
                  key={h.m}
                  onPointerDown={(e) => startPointerEdit(e, key, rect, h.m)}
                  style={{
                    position: 'absolute',
                    width: handleSize,
                    height: handleSize,
                    borderRadius: 2,
                    ...h.style,
                  }}
                  className="bg-white border-2 border-sky-600 shadow"
                />
              ))}
          </>
        )}
      </div>
    );
  };

  const fixedLegendRows = useMemo(
    () =>
      template.showLegend ? computeFixedLegendRows(docData.stepItems) : 0,
    [template.showLegend, docData.stepItems]
  );

  const batchPreviewOpts = useMemo(
    () => ({
      format: (template.graphicMode === 'png' ? 'png' : 'svg') as 'png' | 'svg',
      theme: template.theme,
      delivery: 'individual' as const,
      pngScale: template.pngScale,
      renderMode: template.graphicMode === 'svg' ? ('solid' as const) : template.renderMode,
      showOutlines: template.showOutlines,
      showHeader: true,
      showAxes: template.showAxes,
      showLegend: template.showLegend,
      legendFormulaOnly,
      fixedLegendRows,
      sharedScale: template.sharedScale,
      zScaleMode: template.zScaleMode,
      customZConfig,
      thicknessUnit,
      fontScale: template.fontScale ?? 1,
    }),
    [template, thicknessUnit, customZConfig, fixedLegendRows, legendFormulaOnly]
  );

  const cardBatchPreviewOpts = useMemo(
    () =>
      useUnifiedForCurrentPage
        ? { ...batchPreviewOpts, showLegend: false, fixedLegendRows: 0 }
        : batchPreviewOpts,
    [batchPreviewOpts, useUnifiedForCurrentPage]
  );

  const handleExport = async () => {
    if (pages.length === 0) {
      setErrorMsg('Select at least one section to include in the document.');
      return;
    }
    setExporting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    setProgress({ completed: 0, total: pages.length, label: 'Starting export...' });
    try {
      const filename =
        template.format === 'pptx'
          ? await exportDocumentPptx(
              flow,
              pages,
              template,
              thicknessUnit,
              docData.globalBounds,
              setProgress,
              customZConfig,
              effectiveProjectContext,
              documentTitle,
              legendFormulaOnly
            )
          : await exportDocumentPdf(
              flow,
              pages,
              template,
              thicknessUnit,
              docData.globalBounds,
              setProgress,
              customZConfig,
              effectiveProjectContext,
              documentTitle,
              legendFormulaOnly
            );
      setSuccessMsg(`Downloaded ${filename}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Export failed unexpectedly.');
    } finally {
      setExporting(false);
      setProgress(null);
    }
  };

  const isDark = template.theme === 'dark';
  // Use fixed literal hex colors matching exportDocumentPptx/exportDocumentPdf so
  // global app theme CSS variable overrides (--color-slate-*, --color-purple-*)
  // never tint or invert the slide preview.
  const docBg = isDark ? '#0F172A' : '#FFFFFF';
  const docCardBg = isDark ? '#1E293B' : '#F8FAFC';
  const docBorder = isDark ? '#334155' : '#CBD5E1';
  const docTextPrimary = isDark ? '#F8FAFC' : '#0F172A';
  const docTextMuted = isDark ? '#94A3B8' : '#475569';
  const docZebraBg = isDark ? '#1E293B' : '#F8FAFC';
  const docAltRowBg = isDark ? 'rgba(59, 7, 100, 0.35)' : 'rgba(250, 245, 255, 0.85)';
  const docFontScale = Math.max(0.7, Math.min(1.6, template.fontScale ?? 1));

  const getPageLabel = (p: DocPage): string => {
    switch (p.kind) {
      case 'cover':
        return 'Cover';
      case 'flowchart': {
        const suffix = p.titleLabel.includes(' · ') ? p.titleLabel.split(' · ').slice(1).join(' · ') : '';
        return suffix && selectedFlowVariants.length > 1 ? `Flow Chart · ${suffix}` : 'Flow Chart';
      }
      case 'steps': {
        const subTag = p.substrateName ? `${p.substrateName} · ` : '';
        if (p.items.length === 1) {
          return `${subTag}${p.items[0].indexLabel}${p.includeBevelSideBySide ? ' +Bevel' : ''}`;
        }
        return p.pageIndexLabel;
      }
      case 'bevel': {
        const subTag = p.substrateName ? `${p.substrateName} · ` : '';
        if (p.items && p.items.length === 1) {
          return `${subTag}${p.items[0].indexLabel} · Bevel`;
        }
        if (p.items && p.items.length > 1) {
          return p.titleLabel.replace('Wafer Edge / Bevel', 'Bevel');
        }
        return p.substrateName ? `${p.substrateName} · Bevel` : 'Bevel View';
      }
      case 'params':
        return p.chunkLabel;
      case 'specs':
        return p.chunkLabel;
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-1 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Export Report to PowerPoint or PDF"
    >
      <div className="w-full max-w-[1440px] h-[96dvh] sm:h-[92dvh] flex flex-col rounded-xl sm:rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden text-slate-100">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-3 sm:px-4 py-2 sm:py-3 border-b border-slate-800 bg-slate-950/60 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-sky-600/20 border border-sky-500/40 flex items-center justify-center text-sky-400 shrink-0">
              {template.format === 'pptx' ? (
                <Presentation className="w-4 h-4" />
              ) : (
                <FileText className="w-4 h-4" />
              )}
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-50 truncate">
                Export Report Studio (PPTX / PDF)
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                {documentTitle}
                {selectedSubstrates.length > 1 ? ` · ${selectedSubstrates.length} wafers` : ''}
                {selectedFlowVariants.length > 1 ? ` · ${selectedFlowVariants.length} variants` : ''} · Live preview &amp; reusable templates
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
            aria-label="Close Export Studio"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mobile Settings / Preview Tabs */}
        <div className="flex lg:hidden border-b border-slate-800 bg-slate-950/40 shrink-0 px-3 pt-2 gap-1.5">
          <button
            type="button"
            onClick={() => setMobileTab('settings')}
            className={`flex-1 py-2 text-xs font-medium rounded-t-lg border-b-2 transition-colors ${
              mobileTab === 'settings'
                ? 'border-sky-500 text-sky-300 bg-slate-900'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Export Settings
          </button>
          <button
            type="button"
            onClick={() => {
              if (!hasOpenedPreviewTabRef.current) {
                hasOpenedPreviewTabRef.current = true;
                setIsPreviewTabLoading(true);
              }
              setMobileTab('preview');
            }}
            className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-medium rounded-t-lg border-b-2 transition-colors ${
              mobileTab === 'preview'
                ? 'border-sky-500 text-sky-300 bg-slate-900'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            {isPreviewLoading && (
              <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />
            )}
            <span>
              {!previewReady
                ? 'Preview (Loading…)'
                : `Preview${pages.length > 0 ? ` (${pages.length})` : ''}`}
            </span>
          </button>
        </div>

        {/* Body Split */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {/* Left Controls Panel */}
          <aside
            className={`${
              mobileTab === 'settings' ? 'flex-1 min-h-0' : 'hidden'
            } lg:block lg:flex-none lg:w-[340px] lg:shrink-0 w-full border-b lg:border-b-0 lg:border-r border-slate-800 bg-slate-900 overflow-y-auto overscroll-contain p-3.5 pb-6 space-y-4 text-xs`}
          >
            {/* Template Selector */}
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <LayoutTemplate className="w-3.5 h-3.5 text-sky-400" />
                  Template
                </label>
                {templateSavedToast && (
                  <span className="text-[10.5px] text-emerald-400 flex items-center gap-1">
                    <Check className="w-3 h-3" /> {templateSavedToast}
                  </span>
                )}
              </div>
              <div className="flex gap-1.5">
                <select
                  value={template.id}
                  onChange={(e) => handleSelectTemplate(e.target.value)}
                  className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
                >
                  <optgroup label="Built-in Templates">
                    {BUILTIN_DOC_TEMPLATES.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </optgroup>
                  {savedTemplates.length > 0 && (
                    <optgroup label="Saved Custom Templates">
                      {savedTemplates.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {!allTemplates.some((t) => t.id === template.id) && (
                    <optgroup label="Project Saved Template">
                      <option value={template.id}>{template.name || 'Saved Template'}</option>
                    </optgroup>
                  )}
                </select>
                <button
                  type="button"
                  onClick={() => setShowSaveTemplateInput((v) => !v)}
                  className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200"
                  title="Save current settings as a reusable template"
                >
                  <Save className="w-3.5 h-3.5" />
                </button>
                {isCustomSelected && (
                  <button
                    type="button"
                    onClick={handleDeleteTemplate}
                    className="px-2 py-1.5 rounded-lg bg-rose-950/50 hover:bg-rose-900/60 border border-rose-800/60 text-rose-300"
                    title="Delete custom template"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              {showSaveTemplateInput && (
                <div className="flex gap-1.5 pt-1">
                  <input
                    type="text"
                    value={newTemplateName}
                    onChange={(e) => setNewTemplateName(e.target.value)}
                    placeholder="Template name..."
                    className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSaveTemplate();
                    }}
                  />
                  <button
                    type="button"
                    onClick={handleSaveTemplate}
                    disabled={!newTemplateName.trim()}
                    className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white text-xs font-medium"
                  >
                    Save
                  </button>
                </div>
              )}
            </section>

            {/* Format & Graphic Mode */}
            <section className="space-y-2.5 pt-3 border-t border-slate-800">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Format &amp; Cross-Section Graphics
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {(['pptx', 'pdf'] as DocExportFormat[]).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => updateTemplate('format', fmt)}
                    className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border text-xs font-medium transition-colors ${
                      template.format === fmt
                        ? 'bg-sky-600/20 border-sky-500 text-sky-200'
                        : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {fmt === 'pptx' ? (
                      <Presentation className="w-3.5 h-3.5" />
                    ) : (
                      <FileText className="w-3.5 h-3.5" />
                    )}
                    {fmt === 'pptx' ? 'PowerPoint' : 'PDF Document'}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'png', label: 'PNG (Exact Hatch)', icon: ImageIcon },
                    { id: 'svg', label: 'SVG / Vector', icon: Shapes },
                  ] as Array<{ id: DocGraphicMode; label: string; icon: React.ElementType }>
                ).map((mode) => {
                  const Icon = mode.icon;
                  const active = template.graphicMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => updateTemplate('graphicMode', mode.id)}
                      className={`flex items-center justify-center gap-1.5 px-2 py-2 rounded-lg border text-[11px] font-medium transition-colors ${
                        active
                          ? 'bg-emerald-600/20 border-emerald-500 text-emerald-200'
                          : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{mode.label}</span>
                    </button>
                  );
                })}
              </div>

              {template.graphicMode === 'png' ? (
                <div className="flex items-center justify-between bg-slate-950/70 border border-slate-800 rounded-lg px-2.5 py-1.5">
                  <span className="text-[11px] text-slate-400">PNG Resolution</span>
                  <div className="flex gap-1">
                    {([2, 3] as Array<2 | 3>).map((sc) => (
                      <button
                        key={sc}
                        type="button"
                        onClick={() => updateTemplate('pngScale', sc)}
                        className={`px-2 py-0.5 rounded text-[11px] font-mono ${
                          template.pngScale === sc
                            ? 'bg-sky-600 text-white'
                            : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {sc}× DPI
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-[11px] leading-snug text-amber-300/90 bg-amber-950/30 border border-amber-800/40 rounded-lg px-2.5 py-1.5">
                  Vector mode exports sharp solid-fill shapes ({template.format === 'pdf' ? 'native PDF vector paths' : 'embedded SVG'}). Hatch patterns are omitted because PPTX/PDF viewers drop SVG pattern tiles.
                </p>
              )}
            </section>

            {/* Page & Branding */}
            <section className="space-y-2.5 pt-3 border-t border-slate-800">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <Palette className="w-3.5 h-3.5 text-sky-400" />
                Page &amp; Branding
              </div>
              <select
                value={template.pageSize}
                onChange={(e) => updateTemplate('pageSize', e.target.value as DocPageSize)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
              >
                {PAGE_SIZE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <div className="grid grid-cols-2 gap-1.5">
                {(['paper', 'dark'] as Array<'paper' | 'dark'>).map((th) => (
                  <button
                    key={th}
                    type="button"
                    onClick={() => updateTemplate('theme', th)}
                    className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium capitalize ${
                      template.theme === th
                        ? 'bg-sky-600/20 border-sky-500 text-sky-200'
                        : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {th === 'paper' ? 'Light Paper' : 'Dark Slate'}
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-400">Accent Color</span>
                <div className="flex items-center gap-1">
                  {ACCENT_SWATCHES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => updateTemplate('accentColor', c)}
                      className={`w-4 h-4 rounded-full border ${
                        template.accentColor.toLowerCase() === c.toLowerCase()
                          ? 'border-white scale-110'
                          : 'border-slate-700'
                      }`}
                      style={{ backgroundColor: c }}
                      title={c}
                    />
                  ))}
                  <input
                    type="color"
                    value={template.accentColor}
                    onChange={(e) => updateTemplate('accentColor', e.target.value)}
                    className="w-5 h-5 rounded cursor-pointer bg-transparent border-0"
                    title="Custom accent color"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <input
                  type="text"
                  value={template.headerText}
                  onChange={(e) => updateTemplate('headerText', e.target.value)}
                  placeholder="Header text..."
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
                />
                <input
                  type="text"
                  value={template.footerText}
                  onChange={(e) => updateTemplate('footerText', e.target.value)}
                  placeholder="Footer text..."
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
                />
              </div>

              <div className="flex items-center gap-2">
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/svg+xml"
                  onChange={handleLogoUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => logoInputRef.current?.click()}
                  className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {template.logoDataUrl ? 'Replace Logo' : 'Upload Logo'}
                </button>
                {template.logoDataUrl && (
                  <button
                    type="button"
                    onClick={() => updateTemplate('logoDataUrl', undefined)}
                    className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-rose-900/50 border border-slate-700 text-slate-400 hover:text-rose-300"
                    title="Remove logo"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <label className="flex items-center justify-between cursor-pointer py-0.5">
                <span className="text-slate-300">Show page / slide numbers</span>
                <input
                  type="checkbox"
                  checked={template.showPageNumbers}
                  onChange={(e) => updateTemplate('showPageNumbers', e.target.checked)}
                  className="accent-sky-500"
                />
              </label>

              <div className="space-y-1 pt-0.5">
                <div className="flex items-center justify-between">
                  <span className="text-slate-300">Font size</span>
                  <button
                    type="button"
                    onClick={() => updateTemplate('fontScale', 1)}
                    className={`font-mono text-[11px] tabular-nums transition-colors ${
                      Math.abs((template.fontScale ?? 1) - 1) > 0.005
                        ? 'text-sky-300 hover:text-sky-200 font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                    title="Click to reset font size to 100%"
                  >
                    {Math.round((template.fontScale ?? 1) * 100)}%
                  </button>
                </div>
                <input
                  type="range"
                  min={0.75}
                  max={1.5}
                  step={0.05}
                  value={template.fontScale ?? 1}
                  onChange={(e) => updateTemplate('fontScale', parseFloat(e.target.value))}
                  className="w-full accent-sky-500 h-1.5"
                  aria-label="Document font size"
                />
              </div>
            </section>

            {/* Cross-Section Layout */}
            <section className="space-y-2 pt-3 border-t border-slate-800">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <Layers className="w-3.5 h-3.5 text-sky-400" />
                Cross-Section Layout
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-300">Steps per page / slide</span>
                <div className="flex gap-1">
                  {([1, 2, 4] as DocStepsPerPage[]).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => updateTemplate('stepsPerPage', n)}
                      className={`px-2.5 py-0.5 rounded border text-xs font-mono ${
                        template.stepsPerPage === n
                          ? 'bg-sky-600/25 border-sky-500 text-sky-200'
                          : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              {template.graphicMode === 'png' && (
                <div className="flex items-center justify-between">
                  <span className="text-slate-300">Material Fill</span>
                  <div className="flex gap-1">
                    {(['hatch', 'solid'] as Array<'hatch' | 'solid'>).map((rm) => (
                      <button
                        key={rm}
                        type="button"
                        onClick={() => updateTemplate('renderMode', rm)}
                        className={`px-2 py-0.5 rounded border text-[11px] capitalize ${
                          template.renderMode === rm
                            ? 'bg-sky-600/25 border-sky-500 text-sky-200'
                            : 'bg-slate-950 border-slate-700 text-slate-400'
                        }`}
                      >
                        {rm}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 pt-1 text-[11.5px]">
                <label className="flex items-center gap-1.5 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    checked={template.showOutlines}
                    onChange={(e) => updateTemplate('showOutlines', e.target.checked)}
                    className="accent-sky-500"
                  />
                  Outlines
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    checked={template.showAxes}
                    onChange={(e) => updateTemplate('showAxes', e.target.checked)}
                    className="accent-sky-500"
                  />
                  Axes &amp; Grid
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    checked={template.showLegend}
                    onChange={(e) => updateTemplate('showLegend', e.target.checked)}
                    className="accent-sky-500"
                  />
                  Legend
                </label>
                {template.showLegend && (
                  <label
                    className="flex items-center gap-1.5 cursor-pointer text-slate-300"
                    title="Show one shared material legend at the bottom of multi-card slides instead of repeating it on each card"
                  >
                    <input
                      type="checkbox"
                      checked={template.unifiedLegend !== false}
                      onChange={(e) => updateTemplate('unifiedLegend', e.target.checked)}
                      className="accent-sky-500"
                    />
                    Unified Slide Legend
                  </label>
                )}
                <label className="flex items-center gap-1.5 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    checked={template.sharedScale}
                    onChange={(e) => updateTemplate('sharedScale', e.target.checked)}
                    className="accent-sky-500"
                  />
                  Shared Y Scale
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    checked={template.bookmarkedOnly}
                    onChange={(e) => updateTemplate('bookmarkedOnly', e.target.checked)}
                    className="accent-sky-500"
                  />
                  Bookmarked Only
                </label>
              </div>

              <div className="pt-1.5 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-slate-400">Z-Axis Scaling</span>
                  {template.zScaleMode === 'custom-piecewise' && customZConfig && (
                    <span className="text-[10px] text-sky-400 font-mono">
                      From viewport ({customZConfig.zoneGains.length}z)
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'linear', label: 'Linear' },
                      { id: 'auto-piecewise', label: 'Auto' },
                      { id: 'custom-piecewise', label: 'Custom' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateTemplate('zScaleMode', opt.id)}
                      className={`px-2 py-1 rounded border text-[11px] font-medium transition-colors ${
                        template.zScaleMode === opt.id
                          ? 'bg-sky-600/25 border-sky-500 text-sky-200'
                          : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
                      }`}
                      title={
                        opt.id === 'custom-piecewise'
                          ? 'Use the custom piecewise Z-axis zones configured in the cross-section viewport'
                          : undefined
                      }
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {/* Multi-Wafer Substrates Selection */}
            {effectiveProject.substrates.length > 1 && (
              <section className="space-y-2 pt-3 border-t border-slate-800">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    <Layers className="w-3.5 h-3.5 text-sky-400" />
                    Wafers ({selectedSubstrates.length}/{effectiveProject.substrates.length})
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSubstrateIds(effectiveProject.substrates.map((s) => s.id));
                        setErrorMsg(null);
                        setSuccessMsg(null);
                      }}
                      className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-300 border border-slate-700"
                    >
                      All
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const actId = activeSubstrateId || effectiveProject.activeSubstrateId;
                        if (actId) {
                          setSelectedSubstrateIds([actId]);
                          setErrorMsg(null);
                          setSuccessMsg(null);
                        }
                      }}
                      className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-300 border border-slate-700"
                    >
                      Active
                    </button>
                  </div>
                </div>
                <div className="space-y-1">
                  {effectiveProject.substrates.map((sub) => {
                    const checked = selectedSubstrateIds.includes(sub.id);
                    const isOnlyChecked = checked && selectedSubstrateIds.length <= 1;
                    const enabledCount = sub.flow.steps.filter((s) => s.enabled).length;
                    return (
                      <label
                        key={sub.id}
                        className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg border text-[11.5px] cursor-pointer transition-colors ${
                          checked
                            ? 'bg-slate-950/90 border-slate-700 text-slate-100'
                            : 'bg-slate-950/30 border-slate-800/70 text-slate-500'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={isOnlyChecked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedSubstrateIds((prev) =>
                                  prev.includes(sub.id) ? prev : [...prev, sub.id]
                                );
                              } else if (selectedSubstrateIds.length > 1) {
                                setSelectedSubstrateIds((prev) =>
                                  prev.filter((id) => id !== sub.id)
                                );
                              }
                              setErrorMsg(null);
                              setSuccessMsg(null);
                            }}
                            className="accent-sky-500 shrink-0"
                          />
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: sub.color || '#38bdf8' }}
                          />
                          <span className="truncate font-medium">{sub.name}</span>
                        </div>
                        <span className="text-[10px] font-mono text-slate-400 shrink-0">
                          {getSubstrateRoleLabel(sub.role)} · {enabledCount}s
                        </span>
                      </label>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Process Flow Variants Selection */}
            {flowVariants.length > 0 && (
              <section className="space-y-2 pt-3 border-t border-slate-800">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    <GitMerge className="w-3.5 h-3.5 text-purple-400" />
                    Process Variants ({selectedFlowVariants.length}/{flowVariants.length})
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedFlowVariantIds(flowVariants.map((fv) => fv.id));
                        setErrorMsg(null);
                        setSuccessMsg(null);
                      }}
                      className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-300 border border-slate-700"
                    >
                      All
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const targetId =
                          liveFlowVariantId ||
                          effectiveProject.activeFlowVariantId ||
                          flowVariants[0]?.id;
                        if (targetId) {
                          setSelectedFlowVariantIds([targetId]);
                          setErrorMsg(null);
                          setSuccessMsg(null);
                        }
                      }}
                      className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-300 border border-slate-700"
                    >
                      Active
                    </button>
                  </div>
                </div>
                <div className="space-y-1">
                  {flowVariants.map((fv) => {
                    const checked = selectedFlowVariantIds.includes(fv.id);
                    const isOnlyChecked = checked && selectedFlowVariantIds.length <= 1;
                    const isLive = fv.id === liveFlowVariantId;
                    const isActive = fv.id === effectiveProject.activeFlowVariantId;
                    return (
                      <label
                        key={fv.id}
                        className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg border text-[11.5px] cursor-pointer transition-colors ${
                          checked
                            ? 'bg-slate-950/90 border-slate-700 text-slate-100'
                            : 'bg-slate-950/30 border-slate-800/70 text-slate-500'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={isOnlyChecked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedFlowVariantIds((prev) =>
                                  prev.includes(fv.id) ? prev : [...prev, fv.id]
                                );
                              } else if (selectedFlowVariantIds.length > 1) {
                                setSelectedFlowVariantIds((prev) =>
                                  prev.filter((id) => id !== fv.id)
                                );
                              }
                              setErrorMsg(null);
                              setSuccessMsg(null);
                            }}
                            className="accent-purple-500 shrink-0"
                          />
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: fv.color || '#9333ea' }}
                          />
                          <span className="truncate font-medium">{fv.name}</span>
                        </div>
                        {(isLive || isActive) && (
                          <span
                            className={`text-[9.5px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded shrink-0 ${
                              isLive
                                ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-700/60'
                                : 'bg-purple-950/80 text-purple-300 border border-purple-700/60'
                            }`}
                          >
                            {isLive ? 'Live' : 'Active'}
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
                {selectedFlowVariants.length > 1 && (
                  <p className="text-[10.5px] leading-snug text-purple-300/90 bg-purple-950/30 border border-purple-800/40 rounded-lg px-2 py-1">
                    {selectedSubstrates.length === 1
                      ? 'Flowchart compares all selected routes side-by-side, followed by cross-sections and parameter tables per route.'
                      : 'Exports a flowchart, cross-sections, and parameter table for each selected route across your chosen wafers.'}
                  </p>
                )}
              </section>
            )}

            {/* Included Sections */}
            <section className="space-y-1.5 pt-3 border-t border-slate-800">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 pb-1">
                <ListChecks className="w-3.5 h-3.5 text-sky-400" />
                Included Sections
              </div>
              <label className="flex items-center justify-between cursor-pointer py-0.5 text-slate-300">
                <span>Cover Slide / Page</span>
                <input
                  type="checkbox"
                  checked={Boolean(template.includeCover)}
                  onChange={(e) => updateTemplate('includeCover', e.target.checked)}
                  className="accent-sky-500"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer py-0.5 text-slate-300">
                <span className="flex items-center gap-1.5">
                  <GitBranch className="w-3.5 h-3.5 text-sky-400" />
                  Process Flow Chart Overview
                </span>
                <input
                  type="checkbox"
                  checked={template.includeFlowchart !== false}
                  onChange={(e) => updateTemplate('includeFlowchart', e.target.checked)}
                  className="accent-sky-500"
                />
              </label>

              {template.includeFlowchart !== false && (() => {
                const fcMode = template.flowchartMode || 'horizontal';
                const isSnake = fcMode === 'snake-2' || fcMode === 'snake-3';
                const currentCols = Math.max(
                  2,
                  Math.min(12, template.flowchartCols ?? (fcMode === 'snake-2' ? 2 : 3))
                );
                const applySnakeCols = (raw: number) => {
                  const clamped = Math.max(2, Math.min(12, Math.round(raw)));
                  setTemplate((prev) => ({
                    ...prev,
                    flowchartMode: clamped === 2 ? 'snake-2' : 'snake-3',
                    flowchartCols: clamped,
                  }));
                  setErrorMsg(null);
                  setSuccessMsg(null);
                };
                return (
                  <div className="ml-2 pl-2.5 border-l border-slate-800 space-y-2 py-1">
                    <div className="grid grid-cols-3 gap-1">
                      <button
                        type="button"
                        onClick={() => updateTemplate('flowchartMode', 'horizontal')}
                        className={`px-2 py-1 rounded border text-[10.5px] font-medium transition-colors ${
                          fcMode === 'horizontal'
                            ? 'bg-sky-600/25 border-sky-500 text-sky-200'
                            : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Horizontal
                      </button>
                      <button
                        type="button"
                        onClick={() => updateTemplate('flowchartMode', 'vertical')}
                        className={`px-2 py-1 rounded border text-[10.5px] font-medium transition-colors ${
                          fcMode === 'vertical'
                            ? 'bg-sky-600/25 border-sky-500 text-sky-200'
                            : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Vertical
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!isSnake) {
                            applySnakeCols(currentCols);
                          }
                        }}
                        className={`px-2 py-1 rounded border text-[10.5px] font-medium transition-colors ${
                          isSnake
                            ? 'bg-sky-600/25 border-sky-500 text-sky-200'
                            : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Snake Grid
                      </button>
                    </div>

                    {isSnake && (
                      <div className="flex items-center justify-between gap-2 bg-slate-950/60 border border-slate-800 rounded-lg px-2 py-1.5">
                        <span className="text-[11px] text-slate-400 shrink-0">Columns</span>
                        <div className="flex items-center gap-1 min-w-0">
                          {[2, 3, 4, 5, 6].map((n) => (
                            <button
                              key={n}
                              type="button"
                              onClick={() => applySnakeCols(n)}
                              className={`w-5 h-5 rounded text-[10.5px] font-mono border transition-colors ${
                                currentCols === n
                                  ? 'bg-sky-600/30 border-sky-500 text-sky-200'
                                  : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200'
                              }`}
                            >
                              {n}
                            </button>
                          ))}
                          <input
                            type="number"
                            min={2}
                            max={12}
                            step={1}
                            value={currentCols}
                            onChange={(e) => {
                              const parsed = parseInt(e.target.value, 10);
                              if (Number.isFinite(parsed)) {
                                applySnakeCols(parsed);
                              }
                            }}
                            aria-label="Flowchart columns"
                            className="w-11 ml-0.5 bg-slate-900 border border-slate-700 rounded px-1 py-0.5 text-[10.5px] font-mono text-center text-slate-100 focus:outline-none focus:border-sky-500"
                          />
                        </div>
                      </div>
                    )}

                    <label className="flex items-center justify-between cursor-pointer text-[11px] text-slate-400">
                      <span>Group steps by Process Block</span>
                      <input
                        type="checkbox"
                        checked={Boolean(template.flowchartGroupByBlock)}
                        onChange={(e) => updateTemplate('flowchartGroupByBlock', e.target.checked)}
                        className="accent-sky-500"
                      />
                    </label>
                    {template.flowchartGroupByBlock && (
                      <label className="flex items-center justify-between cursor-pointer text-[11px] text-slate-400 pl-3">
                        <span>Show step list inside blocks</span>
                        <input
                          type="checkbox"
                          checked={Boolean(template.flowchartShowBlockSteps)}
                          onChange={(e) =>
                            updateTemplate('flowchartShowBlockSteps', e.target.checked)
                          }
                          className="accent-sky-500"
                        />
                      </label>
                    )}
                  </div>
                );
              })()}

              {(
                [
                  ['includeSubstrate', 'Initial Substrate Cross-Section'],
                  ['includeSteps', 'Process Step Cross-Sections'],
                  ['includeParamsTable', 'Process Parameters Table'],
                  ['includeSpecsTable', 'Process Specifications Table'],
                  ['includeNotes', 'Include Step Notes Column'],
                ] as Array<[keyof DocTemplateConfig, string]>
              ).map(([key, label]) => (
                <label key={key} className="flex items-center justify-between cursor-pointer py-0.5 text-slate-300">
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(template[key])}
                    onChange={(e) => updateTemplate(key, e.target.checked)}
                    className="accent-sky-500"
                  />
                </label>
              ))}

              <label className="flex items-center justify-between cursor-pointer py-0.5 text-slate-300">
                <span>Wafer Edge / Bevel View</span>
                <input
                  type="checkbox"
                  checked={Boolean(template.includeBevelView)}
                  onChange={(e) => updateTemplate('includeBevelView', e.target.checked)}
                  className="accent-sky-500"
                />
              </label>

              {template.includeBevelView && (
                <div className="ml-2 pl-2.5 border-l border-slate-800 space-y-2 py-1">
                  <div className="space-y-1">
                    <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500">
                      Bevel Mode
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          ['final', 'Final State'],
                          ['step-by-step', 'Step-by-Step'],
                          ['side-by-side', 'Same Slide'],
                        ] as Array<[DocBevelMode, string]>
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => updateTemplate('bevelMode', mode)}
                          className={`px-1 py-1 rounded border text-[10px] font-medium transition-colors ${
                            (template.bevelMode || 'final') === mode
                              ? 'bg-sky-600/25 border-sky-500 text-sky-200'
                              : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {(template.bevelMode || 'final') === 'side-by-side' && (
                      <p className="text-[10px] leading-snug text-slate-400">
                        Cross-section + bevel paired for each step.
                      </p>
                    )}
                    {(template.bevelMode || 'final') === 'step-by-step' && (
                      <p className="text-[10px] leading-snug text-slate-400">
                        Separate bevel slides per exported step.
                      </p>
                    )}
                  </div>
                  <div className="space-y-1">
                    <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500">
                      Focus Region
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          ['full-bevel', 'Full Bevel'],
                          ['top-shoulder', 'Top'],
                          ['bottom-shoulder', 'Bottom'],
                        ] as Array<[WaferEdgeFocusView, string]>
                      ).map(([view, label]) => (
                        <button
                          key={view}
                          type="button"
                          onClick={() => updateTemplate('bevelFocusView', view)}
                          className={`px-1.5 py-1 rounded border text-[10.5px] font-medium transition-colors ${
                            (template.bevelFocusView || 'full-bevel') === view
                              ? 'bg-sky-600/25 border-sky-500 text-sky-200'
                              : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <label className="flex items-center justify-between cursor-pointer text-[11px] text-slate-400">
                    <span>Hardware overlays (EBR, ring, shield)</span>
                    <input
                      type="checkbox"
                      checked={template.bevelShowHardware !== false}
                      onChange={(e) => updateTemplate('bevelShowHardware', e.target.checked)}
                      className="accent-sky-500"
                    />
                  </label>
                  <label className="flex items-center justify-between cursor-pointer text-[11px] text-slate-400">
                    <span>Defect &amp; edge-bead callouts</span>
                    <input
                      type="checkbox"
                      checked={template.bevelShowAnnotations !== false}
                      onChange={(e) => updateTemplate('bevelShowAnnotations', e.target.checked)}
                      className="accent-sky-500"
                    />
                  </label>
                </div>
              )}

              <label
                className={`flex items-center justify-between py-0.5 ${
                  hasStepVariants ? 'cursor-pointer text-slate-300' : 'cursor-not-allowed text-slate-500'
                }`}
                title={
                  !hasStepVariants
                    ? 'No steps define alternate variants in this project'
                    : selectedFlowVariants.length > 1
                    ? 'When comparing multiple process variants, alternate branch expansion is disabled on individual route slides'
                    : 'Show alternate step variant branches on flowcharts, extra cross-section slides, and table rows'
                }
              >
                <span className="flex items-center gap-1.5">
                  <GitBranch className="w-3.5 h-3.5 text-purple-400" />
                  <span>Include Step Variant Branches</span>
                </span>
                <input
                  type="checkbox"
                  checked={template.includeStepVariants !== false}
                  disabled={!hasStepVariants}
                  onChange={(e) => updateTemplate('includeStepVariants', e.target.checked)}
                  className="accent-purple-500"
                />
              </label>
              {hasStepVariants && selectedFlowVariants.length > 1 && (
                <p className="text-[10.5px] leading-snug text-slate-400 pl-5">
                  Alt-step expansion is skipped while comparing multiple process variants; active variant badges remain shown.
                </p>
              )}
            </section>
          </aside>

          {/* Right Live Preview Stage */}
          <main
            className={`${
              mobileTab === 'preview' ? 'flex' : 'hidden'
            } lg:flex flex-1 min-w-0 min-h-0 flex-col bg-slate-950/70 overflow-hidden`}
          >
            {/* Preview Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-1.5 sm:py-2 border-b border-slate-800/80 bg-slate-900/60 shrink-0">
              <div className="flex items-center gap-1.5 sm:gap-2 text-xs text-slate-300 min-w-0">
                <span className="font-medium text-slate-100 truncate">Live Preview</span>
                <span className="text-slate-500 hidden sm:inline">·</span>
                <span className="text-slate-400 hidden sm:inline">
                  {dims.width.toFixed(1)}" × {dims.height.toFixed(1)}" ({dims.orientation})
                </span>
                {isPreviewLoading && (
                  <span className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-950/60 border border-sky-800/60 text-[10.5px] text-sky-300 shrink-0">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Loading…
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                <div className="flex items-center gap-0.5 bg-slate-950/70 border border-slate-700/80 rounded-md p-0.5">
                  <button
                    type="button"
                    disabled={previewZoom <= 1}
                    onClick={() => stepPreviewZoom(1 / 1.25)}
                    className="p-1 rounded hover:bg-slate-800 disabled:opacity-30 text-slate-300"
                    title="Zoom out"
                    aria-label="Zoom out preview"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <button
                    ref={previewZoomLabelRef}
                    type="button"
                    onClick={resetPreviewView}
                    className="px-1.5 py-0.5 rounded hover:bg-slate-800 text-[11px] font-mono text-slate-200 min-w-[44px] text-center"
                    title="Reset zoom and pan to fit"
                  />
                  <button
                    type="button"
                    disabled={previewZoom >= 4}
                    onClick={() => stepPreviewZoom(1.25)}
                    className="p-1 rounded hover:bg-slate-800 disabled:opacity-30 text-slate-300"
                    title="Zoom in"
                    aria-label="Zoom in preview"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                  {(previewZoom !== 1 || previewPan.x !== 0 || previewPan.y !== 0) && (
                    <button
                      type="button"
                      onClick={resetPreviewView}
                      className="p-1 rounded hover:bg-slate-800 text-sky-300"
                      title="Fit slide to viewport"
                      aria-label="Fit preview to viewport"
                    >
                      <Maximize2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <div className="h-4 w-px bg-slate-700 mx-0.5 hidden sm:block" />
                <button
                  type="button"
                  onClick={() => {
                    setEditLayout((v) => !v);
                    setSelectedObjKeys([]);
                    setMultiSelectMode(false);
                  }}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium transition-colors ${
                    editLayout
                      ? 'bg-sky-600 border-sky-500 text-white'
                      : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                  }`}
                  title="Drag and resize slide objects directly in the preview"
                >
                  <Move className="w-3.5 h-3.5" />
                  {editLayout ? 'Done Editing' : 'Edit Layout'}
                </button>
                {overrideCount > 0 && (
                  <button
                    type="button"
                    onClick={resetAllRects}
                    className="flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-slate-300"
                    title="Reset all custom positions & sizes to default"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset ({overrideCount})
                  </button>
                )}
                <div className="h-4 w-px bg-slate-700 mx-0.5 hidden sm:block" />
                <button
                  type="button"
                  disabled={previewIndex <= 0}
                  onClick={() => setPreviewIndex((i) => Math.max(0, i - 1))}
                  className="p-1 rounded-md bg-slate-800 hover:bg-slate-700 disabled:opacity-30 text-slate-200 border border-slate-700"
                  aria-label="Previous page"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-xs font-mono text-slate-300 min-w-[54px] text-center">
                  {pages.length > 0 ? `${previewIndex + 1} / ${pages.length}` : '0 / 0'}
                </span>
                <button
                  type="button"
                  disabled={previewIndex >= pages.length - 1}
                  onClick={() => setPreviewIndex((i) => Math.min(pages.length - 1, i + 1))}
                  className="p-1 rounded-md bg-slate-800 hover:bg-slate-700 disabled:opacity-30 text-slate-200 border border-slate-700"
                  aria-label="Next page"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Edit Layout Inspector Strip */}
            {editLayout && (() => {
              const selCount = selectedObjKeys.length;
              const activeRect = selectedObjKey
                ? template.layoutOverrides?.[selectedObjKey]
                : undefined;
              const r = selectedObjKey
                ? activeRect || getDefaultObjectRect(selectedObjKey)
                : { x: 0.45, y: 0.45, w: 2, h: 1 };

              const alignButtons = (
                <div className="flex items-center gap-0.5 bg-slate-900/70 border border-sky-800/50 rounded p-0.5 shrink-0">
                  <button
                    type="button"
                    disabled={selCount < 2}
                    onClick={() => alignSelectedObjects('left')}
                    className="p-1 rounded hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed text-sky-200 transition-colors"
                    title="Align left edges"
                    aria-label="Align left"
                  >
                    <AlignStartVertical className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={selCount < 1}
                    onClick={() => alignSelectedObjects('centerH')}
                    className="p-1 rounded hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed text-sky-200 transition-colors"
                    title={selCount === 1 ? 'Center horizontally on slide' : 'Center horizontally'}
                    aria-label="Center horizontally"
                  >
                    <AlignCenterVertical className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={selCount < 2}
                    onClick={() => alignSelectedObjects('right')}
                    className="p-1 rounded hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed text-sky-200 transition-colors"
                    title="Align right edges"
                    aria-label="Align right"
                  >
                    <AlignEndVertical className="w-3.5 h-3.5" />
                  </button>
                  <div className="w-px h-3.5 bg-sky-800/60 mx-0.5" />
                  <button
                    type="button"
                    disabled={selCount < 2}
                    onClick={() => alignSelectedObjects('top')}
                    className="p-1 rounded hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed text-sky-200 transition-colors"
                    title="Align top edges"
                    aria-label="Align top"
                  >
                    <AlignStartHorizontal className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={selCount < 1}
                    onClick={() => alignSelectedObjects('centerV')}
                    className="p-1 rounded hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed text-sky-200 transition-colors"
                    title={selCount === 1 ? 'Center vertically on slide' : 'Center vertically'}
                    aria-label="Center vertically"
                  >
                    <AlignCenterHorizontal className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={selCount < 2}
                    onClick={() => alignSelectedObjects('bottom')}
                    className="p-1 rounded hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed text-sky-200 transition-colors"
                    title="Align bottom edges"
                    aria-label="Align bottom"
                  >
                    <AlignEndHorizontal className="w-3.5 h-3.5" />
                  </button>
                  <div className="w-px h-3.5 bg-sky-800/60 mx-0.5" />
                  <button
                    type="button"
                    disabled={selCount < 3}
                    onClick={() => alignSelectedObjects('distributeH')}
                    className="p-1 rounded hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed text-sky-200 transition-colors"
                    title="Distribute horizontally (select 3+ objects)"
                    aria-label="Distribute horizontally"
                  >
                    <AlignHorizontalDistributeCenter className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={selCount < 3}
                    onClick={() => alignSelectedObjects('distributeV')}
                    className="p-1 rounded hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed text-sky-200 transition-colors"
                    title="Distribute vertically (select 3+ objects)"
                    aria-label="Distribute vertically"
                  >
                    <AlignVerticalDistributeCenter className="w-3.5 h-3.5" />
                  </button>
                </div>
              );

              return (
                <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-1 sm:gap-2 px-2.5 sm:px-4 py-1 sm:py-1.5 border-b border-sky-900/50 bg-sky-950/30 text-[11px] text-slate-200 shrink-0">
                  {/* Top row on mobile: object label/count/hint + actions */}
                  <div className="flex items-center justify-between gap-1.5 sm:gap-2 min-w-0 sm:flex-1">
                    <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
                      {selCount >= 2 ? (
                        <>
                          <span className="font-semibold text-sky-300 whitespace-nowrap shrink-0">
                            {selCount} selected
                          </span>
                          <div className="hidden sm:flex items-center gap-1.5">{alignButtons}</div>
                        </>
                      ) : selectedObjKey ? (
                        <>
                          <span className="font-semibold text-sky-300 truncate">{selectedObjKey}</span>
                          {/* Desktop inline X/Y/W/H inputs */}
                          <div className="hidden sm:flex items-center gap-2">
                            {(['x', 'y', 'w', 'h'] as Array<'x' | 'y' | 'w' | 'h'>).map((axis) => (
                              <label key={axis} className="flex items-center gap-1 text-slate-400">
                                <span className="uppercase">{axis}</span>
                                <input
                                  type="number"
                                  step="0.05"
                                  value={roundIn(r[axis])}
                                  onChange={(e) => {
                                    const val = parseFloat(e.target.value);
                                    if (!Number.isFinite(val)) return;
                                    setElementRect(selectedObjKey, { ...r, [axis]: val }, true);
                                  }}
                                  className="w-16 bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 font-mono text-slate-100 focus:outline-none focus:border-sky-500"
                                />
                              </label>
                            ))}
                            <span className="text-slate-500">in</span>
                            <div className="flex items-center gap-0.5 bg-slate-900/70 border border-sky-800/50 rounded p-0.5">
                              <button
                                type="button"
                                onClick={() => alignSelectedObjects('centerH')}
                                className="p-0.5 rounded hover:bg-slate-800 text-sky-200 transition-colors"
                                title="Center horizontally on slide"
                                aria-label="Center horizontally on slide"
                              >
                                <AlignCenterVertical className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => alignSelectedObjects('centerV')}
                                className="p-0.5 rounded hover:bg-slate-800 text-sky-200 transition-colors"
                                title="Center vertically on slide"
                                aria-label="Center vertically on slide"
                              >
                                <AlignCenterHorizontal className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                          {activeRect && (
                            <button
                              type="button"
                              onClick={() => resetElementRect(selectedObjKey)}
                              className="flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 shrink-0"
                              title="Reset selected object to default"
                              aria-label="Reset object"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span className="hidden sm:inline">Reset Object</span>
                            </button>
                          )}
                        </>
                      ) : (
                        <span className="text-sky-200/90 truncate">
                          <span className="sm:hidden">
                            {multiSelectMode ? 'Tap objects to select multiple.' : 'Tap an object to edit.'}
                          </span>
                          <span className="hidden sm:inline">
                            {multiSelectMode
                              ? 'Click objects to toggle selection, then align or distribute.'
                              : 'Click to select, Shift+Click for multi-select, drag to move.'}
                          </span>
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setMultiSelectMode((v) => !v)}
                        className={`flex items-center gap-1 px-1.5 py-0.5 rounded border transition-colors shrink-0 ${
                          multiSelectMode
                            ? 'bg-sky-600 border-sky-400 text-white'
                            : 'bg-slate-900/70 hover:bg-slate-800 border-sky-800/50 text-sky-200'
                        }`}
                        title="Toggle multi-select mode to tap multiple objects for aligning or distributing"
                        aria-label="Toggle multi-select mode"
                        aria-pressed={multiSelectMode}
                      >
                        <CheckSquare className="w-3 h-3" />
                        <span className="hidden sm:inline">Multi</span>
                      </button>
                      <div className="flex items-center gap-0.5 bg-slate-900/70 border border-sky-800/50 rounded p-0.5">
                        <button
                          type="button"
                          disabled={layoutHistory.past.length === 0}
                          onClick={undoLayout}
                          className="flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed text-sky-200 transition-colors"
                          title="Undo layout change (Ctrl+Z)"
                          aria-label="Undo layout change"
                        >
                          <Undo2 className="w-3 h-3" />
                          <span className="hidden sm:inline">Undo</span>
                        </button>
                        <button
                          type="button"
                          disabled={layoutHistory.future.length === 0}
                          onClick={redoLayout}
                          className="flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed text-sky-200 transition-colors"
                          title="Redo layout change (Ctrl+Y / Ctrl+Shift+Z)"
                          aria-label="Redo layout change"
                        >
                          <Redo2 className="w-3 h-3" />
                          <span className="hidden sm:inline">Redo</span>
                        </button>
                      </div>
                      <label
                        className="flex items-center gap-1 sm:gap-1.5 cursor-pointer select-none px-1.5 sm:px-2 py-0.5 rounded bg-slate-900/70 border border-sky-800/50 text-sky-200 whitespace-nowrap shrink-0"
                        title="When enabled, moving or resizing a cross-section applies to the same slot on all other step slides. Headers, footers, and tables are always shared."
                      >
                        <input
                          type="checkbox"
                          checked={syncSameSlideType}
                          onChange={(e) => setSyncSameSlideType(e.target.checked)}
                          className="accent-sky-500"
                        />
                        <span className="sm:hidden">Sync</span>
                        <span className="hidden sm:inline">Sync same slide type</span>
                      </label>
                    </div>
                  </div>

                  {/* Mobile single-row align/distribute bar (2+ selected) */}
                  {selCount >= 2 && (
                    <div className="flex items-center gap-1 overflow-x-auto sm:hidden">
                      {alignButtons}
                    </div>
                  )}

                  {/* Mobile single-row compact X/Y/W/H coordinate grid + center buttons (1 selected) */}
                  {selectedObjKey && (
                    <div className="flex items-center gap-1.5 sm:hidden">
                      <div className="grid grid-cols-4 gap-1 flex-1 min-w-0">
                        {(['x', 'y', 'w', 'h'] as Array<'x' | 'y' | 'w' | 'h'>).map((axis) => (
                          <label key={axis} className="flex items-center gap-0.5 text-slate-400 min-w-0">
                            <span className="uppercase text-[10px] shrink-0">{axis}</span>
                            <input
                              type="number"
                              step="0.05"
                              value={roundIn(r[axis])}
                              onChange={(e) => {
                                const val = parseFloat(e.target.value);
                                if (!Number.isFinite(val)) return;
                                setElementRect(selectedObjKey, { ...r, [axis]: val }, true);
                              }}
                              className="w-full min-w-0 bg-slate-950 border border-slate-700 rounded px-1 py-0.5 font-mono text-[11px] text-slate-100 focus:outline-none focus:border-sky-500"
                            />
                          </label>
                        ))}
                      </div>
                      <div className="flex items-center gap-0.5 bg-slate-900/70 border border-sky-800/50 rounded p-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => alignSelectedObjects('centerH')}
                          className="p-0.5 rounded hover:bg-slate-800 text-sky-200"
                          title="Center horizontally on slide"
                          aria-label="Center horizontally on slide"
                        >
                          <AlignCenterVertical className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => alignSelectedObjects('centerV')}
                          className="p-0.5 rounded hover:bg-slate-800 text-sky-200"
                          title="Center vertically on slide"
                          aria-label="Center vertically on slide"
                        >
                          <AlignCenterHorizontal className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Canvas Stage (true 96dpi proportional scaled preview with zoom & pan) */}
            <div
              ref={previewStageRef}
              onPointerDown={(e) => {
                if (e.button !== 0 && e.button !== 1) return;
                const el = previewStageRef.current;
                if (!el) return;
                // Record pointer for touch pinch or pan
                activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
                try {
                  el.setPointerCapture(e.pointerId);
                } catch {
                  // Ignore pointer capture errors
                }

                if (activePointersRef.current.size === 2) {
                  if (previewPanRafRef.current !== null) {
                    window.cancelAnimationFrame(previewPanRafRef.current);
                    previewPanRafRef.current = null;
                  }
                  if (wheelPreviewRef.current) {
                    flushWheelPreviewRef.current?.();
                  }
                  const pts = Array.from(activePointersRef.current.values());
                  const rect = el.getBoundingClientRect();
                  const cx = rect.left + rect.width / 2;
                  const cy = rect.top + rect.height / 2;
                  const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
                  const startZoom = previewZoomRef.current;
                  const startPan = { ...previewPanRef.current };
                  pinchGestureRef.current = {
                    startDist: dist,
                    startMidX: (pts[0].x + pts[1].x) / 2 - cx,
                    startMidY: (pts[0].y + pts[1].y) / 2 - cy,
                    startZoom,
                    startPan,
                    targetZoom: startZoom,
                    targetPan: { ...startPan },
                    stageLeft: rect.left,
                    stageTop: rect.top,
                    stageW: rect.width,
                    stageH: rect.height,
                  };
                  panGestureRef.current = null;
                  setPreviewSvgZoomFast(true);
                  return;
                }

                if (activePointersRef.current.size === 1) {
                  if (wheelPreviewRef.current) {
                    flushWheelPreviewRef.current?.();
                  }
                  if (previewZoomRef.current <= 1) {
                    if (editLayout && e.button === 0 && !multiSelectModeRef.current) {
                      setSelectedObjKeys([]);
                    }
                    return;
                  }
                  const rect = el.getBoundingClientRect();
                  panGestureRef.current = {
                    pointerId: e.pointerId,
                    startX: e.clientX,
                    startY: e.clientY,
                    origPan: { ...previewPanRef.current },
                    stageW: rect.width,
                    stageH: rect.height,
                    moved: false,
                  };
                  if (e.button === 1) {
                    e.preventDefault();
                  }
                  setIsPanningPreview(true);
                }
              }}
              onPointerMove={(e) => {
                if (!activePointersRef.current.has(e.pointerId)) return;
                activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
                const el = previewStageRef.current;
                if (!el) return;

                if (activePointersRef.current.size === 2 && pinchGestureRef.current) {
                  const pts = Array.from(activePointersRef.current.values());
                  const pg = pinchGestureRef.current;
                  const cx = pg.stageLeft + pg.stageW / 2;
                  const cy = pg.stageTop + pg.stageH / 2;
                  const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
                  const midX = (pts[0].x + pts[1].x) / 2 - cx;
                  const midY = (pts[0].y + pts[1].y) / 2 - cy;
                  const nextZ = clampZoom(pg.startZoom * (dist / pg.startDist));
                  const nextP =
                    nextZ === 1
                      ? { x: 0, y: 0 }
                      : clampPan(
                          {
                            x: midX - ((pg.startMidX - pg.startPan.x) / pg.startZoom) * nextZ,
                            y: midY - ((pg.startMidY - pg.startPan.y) / pg.startZoom) * nextZ,
                          },
                          nextZ,
                          pg.stageW,
                          pg.stageH,
                          fitScaleRef.current
                        );
                  pg.targetZoom = nextZ;
                  pg.targetPan = nextP;
                  schedulePreviewZoomTransform(pg.startZoom, nextZ, nextP);
                  return;
                }

                const pan = panGestureRef.current;
                if (pan && pan.pointerId === e.pointerId) {
                  if (previewZoomRef.current <= 1) return;
                  const dx = e.clientX - pan.startX;
                  const dy = e.clientY - pan.startY;
                  if (!pan.moved && Math.hypot(dx, dy) > 3) {
                    pan.moved = true;
                  }
                  const nextP = clampPan(
                    { x: pan.origPan.x + dx, y: pan.origPan.y + dy },
                    previewZoomRef.current,
                    pan.stageW,
                    pan.stageH,
                    fitScaleRef.current
                  );
                  previewPanRef.current = nextP;
                  if (previewPanRafRef.current === null) {
                    previewPanRafRef.current = window.requestAnimationFrame(() => {
                      previewPanRafRef.current = null;
                      const outer = previewOuterRef.current;
                      if (outer) {
                        const p = previewPanRef.current;
                        outer.style.transform = `translate3d(${p.x}px, ${p.y}px, 0)`;
                      }
                    });
                  }
                }
              }}
              onPointerUp={(e) => {
                activePointersRef.current.delete(e.pointerId);
                try {
                  previewStageRef.current?.releasePointerCapture(e.pointerId);
                } catch {
                  // Ignore
                }
                if (activePointersRef.current.size < 2 && pinchGestureRef.current) {
                  const pg = pinchGestureRef.current;
                  pinchGestureRef.current = null;
                  commitPreviewZoomGesture(pg.startZoom, pg.targetZoom, pg.targetPan);
                }
                if (activePointersRef.current.size === 1) {
                  if (previewZoomRef.current > 1) {
                    const [remId, remPt] = Array.from(activePointersRef.current.entries())[0];
                    const rect = previewStageRef.current?.getBoundingClientRect();
                    panGestureRef.current = {
                      pointerId: remId,
                      startX: remPt.x,
                      startY: remPt.y,
                      origPan: { ...previewPanRef.current },
                      stageW: rect?.width || stageSize.w,
                      stageH: rect?.height || stageSize.h,
                      moved: true,
                    };
                  } else {
                    if (previewPanRafRef.current !== null) {
                      window.cancelAnimationFrame(previewPanRafRef.current);
                      previewPanRafRef.current = null;
                    }
                    panGestureRef.current = null;
                    setIsPanningPreview(false);
                  }
                  return;
                }
                if (previewPanRafRef.current !== null) {
                  window.cancelAnimationFrame(previewPanRafRef.current);
                  previewPanRafRef.current = null;
                }
                if (panGestureRef.current) {
                  if (
                    !panGestureRef.current.moved &&
                    editLayout &&
                    !multiSelectModeRef.current
                  ) {
                    setSelectedObjKeys([]);
                  }
                  if (panGestureRef.current.moved) {
                    setPreviewPan(previewPanRef.current);
                  }
                }
                panGestureRef.current = null;
                setIsPanningPreview(false);
              }}
              onPointerCancel={(e) => {
                activePointersRef.current.delete(e.pointerId);
                if (activePointersRef.current.size < 2 && pinchGestureRef.current) {
                  const pg = pinchGestureRef.current;
                  pinchGestureRef.current = null;
                  commitPreviewZoomGesture(pg.startZoom, pg.targetZoom, pg.targetPan);
                }
                if (activePointersRef.current.size === 0) {
                  if (previewPanRafRef.current !== null) {
                    window.cancelAnimationFrame(previewPanRafRef.current);
                    previewPanRafRef.current = null;
                  }
                  if (panGestureRef.current?.moved) {
                    setPreviewPan(previewPanRef.current);
                  }
                  panGestureRef.current = null;
                  setIsPanningPreview(false);
                }
              }}
              onDoubleClick={(e) => {
                if (editLayout) return;
                if (e.target === previewStageRef.current) {
                  resetPreviewView();
                }
              }}
              className={`relative flex-1 min-h-0 flex items-center justify-center p-2 sm:p-4 overflow-hidden select-none touch-none ${
                isPanningPreview
                  ? 'cursor-grabbing'
                  : previewZoom > 1 && (!editLayout || spacePanMode)
                  ? 'cursor-grab'
                  : 'cursor-default'
              }`}
            >
              {isStageBusy && currentPage && (
                <div
                  role="status"
                  aria-live="polite"
                  className="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/45 backdrop-blur-[1.5px] pointer-events-none"
                >
                  <div className="flex items-center gap-3 px-4 py-3 rounded-xl border border-slate-700 bg-slate-900/95 shadow-2xl">
                    <Loader2 className="w-5 h-5 text-sky-400 animate-spin shrink-0" />
                    <div className="space-y-0.5 text-left">
                      <div className="text-xs font-semibold text-slate-100">
                        {isBevelLoading
                          ? 'Simulating bevel view…'
                          : isPreviewTabLoading
                          ? 'Opening preview…'
                          : 'Rendering slide preview…'}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Building diagrams — please wait
                      </div>
                    </div>
                  </div>
                </div>
              )}
              {currentPage ? (
                <div
                  ref={previewOuterRef}
                  style={{
                    width: Math.round(virtualW * previewScale),
                    height: Math.round(virtualH * previewScale),
                    transform:
                      previewZoom > 1
                        ? `translate(${previewPan.x}px, ${previewPan.y}px)`
                        : undefined,
                    willChange: isPanningPreview ? 'transform' : undefined,
                  }}
                  className="relative shrink-0 shadow-2xl rounded-md overflow-hidden"
                >
                  <div
                    className="relative rounded-md border overflow-hidden"
                    style={{
                      width: virtualW,
                      height: virtualH,
                      backgroundColor: docBg,
                      color: docTextPrimary,
                      borderColor: docBorder,
                      colorScheme: isDark ? 'dark' : 'light',
                      transform: `scale(${previewScale})`,
                      transformOrigin: 'top left',
                      fontFamily:
                        template.format === 'pptx'
                          ? 'Calibri, system-ui, sans-serif'
                          : 'Helvetica, Arial, sans-serif',
                    }}
                  >
                    {currentPage.kind === 'cover' ? (() => {
                      const ov = template.layoutOverrides;
                      const cLogoW = template.logoDataUrl ? getCoverLogoDefaultWidth() : 0.9;
                      const logoRect = resolveDocElementRect(ov, 'cover:logo', {
                        x: 0.8,
                        y: 0.75,
                        w: cLogoW,
                        h: 0.9,
                      });
                      const headerRect = resolveDocElementRect(ov, 'cover:header', {
                        x: 0.8,
                        y: template.logoDataUrl ? 1.85 : 1.5,
                        w: dims.width - 1.6,
                        h: 0.32,
                      });
                      const titleRect = resolveDocElementRect(ov, 'cover:title', {
                        x: 0.8,
                        y: template.logoDataUrl ? 2.22 : 1.9,
                        w: dims.width - 1.6,
                        h: 1.0,
                      });
                      const subRect = resolveDocElementRect(ov, 'cover:subtitle', {
                        x: 0.8,
                        y: template.logoDataUrl ? 3.25 : 2.95,
                        w: dims.width - 2.2,
                        h: 0.9,
                      });
                      const statsRect = resolveDocElementRect(ov, 'cover:stats', {
                        x: 0.8,
                        y: dims.height - 1.65,
                        w: dims.width - 1.6,
                        h: 0.82,
                      });
                      const footerRect = resolveDocElementRect(ov, 'cover:footer', {
                        x: 0.8,
                        y: dims.height - 0.45,
                        w: dims.width - 1.6,
                        h: 0.25,
                      });
                      return (
                        <>
                          <div
                            className="absolute left-0 top-0 bottom-0 pointer-events-none"
                            style={{ width: 0.22 * INCH, backgroundColor: template.accentColor }}
                          />
                          {template.logoDataUrl &&
                            renderEditableBox(
                              'cover:logo',
                              'Logo',
                              logoRect,
                              <div className="w-full h-full flex items-center justify-start">
                                <img
                                  src={template.logoDataUrl}
                                  alt="Logo"
                                  draggable={false}
                                  className="w-full h-full object-contain object-left pointer-events-none"
                                />
                              </div>
                            )}
                          {renderEditableBox(
                            'cover:header',
                            'Header',
                            headerRect,
                            <div
                              className="w-full h-full flex items-center font-bold uppercase tracking-wider overflow-hidden break-words leading-tight pointer-events-none"
                              style={{
                                color: template.accentColor,
                                fontSize: (template.format === 'pptx' ? 12 : 11) * docFontScale * (96 / 72),
                              }}
                            >
                              {template.headerText || 'MicroFlow Process Report'}
                            </div>
                          )}
                          {renderEditableBox(
                            'cover:title',
                            'Title',
                            titleRect,
                            <h3
                              className="w-full h-full font-bold leading-tight overflow-hidden break-words pointer-events-none"
                              style={{
                                fontSize: (template.format === 'pptx' ? 32 : 26) * docFontScale * (96 / 72),
                              }}
                            >
                              {currentPage.title}
                            </h3>
                          )}
                          {renderEditableBox(
                            'cover:subtitle',
                            'Subtitle',
                            subRect,
                            <p
                              className="w-full h-full overflow-hidden break-words pointer-events-none"
                              style={{
                                color: docTextMuted,
                                fontSize: (template.format === 'pptx' ? 14 : 12) * docFontScale * (96 / 72),
                                lineHeight: 1.28,
                              }}
                            >
                              {currentPage.subtitle}
                            </p>
                          )}
                          {renderEditableBox(
                            'cover:stats',
                            'Summary Cards',
                            statsRect,
                            <div
                              className="w-full h-full grid grid-cols-4 pointer-events-none"
                              style={{ gap: 0.2 * INCH }}
                            >
                              {[
                                { label: currentPage.waferCardLabel || 'SUBSTRATE', value: currentPage.waferLabel },
                                { label: 'ENABLED STEPS', value: String(currentPage.stepCount) },
                                { label: 'PHOTOMASKS', value: String(currentPage.maskCount) },
                                { label: 'PROCESS SPECS', value: String(currentPage.specCount) },
                              ].map((c) => (
                                <div
                                  key={c.label}
                                  className="border h-full flex flex-col justify-center overflow-hidden"
                                  style={{
                                    backgroundColor: docCardBg,
                                    borderColor: docBorder,
                                    borderRadius: 0.08 * INCH,
                                    padding: `${0.08 * INCH}px ${0.12 * INCH}px`,
                                  }}
                                >
                                  <div
                                    className="font-bold tracking-wider leading-tight break-words line-clamp-2"
                                    style={{
                                      color: template.accentColor,
                                      fontSize: (template.format === 'pptx' ? 8 : 7.5) * docFontScale * (96 / 72),
                                    }}
                                  >
                                    {c.label}
                                  </div>
                                  <div
                                    className="font-semibold leading-tight break-words line-clamp-2"
                                    style={{
                                      fontSize: (template.format === 'pptx' ? 12 : 10.5) * docFontScale * (96 / 72),
                                      marginTop: 0.05 * INCH,
                                    }}
                                  >
                                    {c.value}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                          {template.footerText &&
                            renderEditableBox(
                              'cover:footer',
                              'Footer',
                              footerRect,
                              <div
                                className="w-full h-full flex items-center overflow-hidden break-words leading-tight pointer-events-none"
                                style={{ color: docTextMuted, fontSize: 9 * docFontScale * (96 / 72) }}
                              >
                                {template.footerText}
                              </div>
                            )}
                        </>
                      );
                    })() : (() => {
                      const ov = template.layoutOverrides;
                      const hLogoW = template.logoDataUrl ? getHeaderLogoDefaultWidth() : 0;
                      const titleX = template.logoDataUrl ? 0.45 + hLogoW + 0.16 : 0.45;
                      const logoRect = resolveDocElementRect(ov, 'chrome:logo', {
                        x: 0.45,
                        y: 0.19,
                        w: hLogoW || 0.38,
                        h: 0.38,
                      });
                      const headerRect = resolveDocElementRect(ov, 'chrome:header', {
                        x: titleX,
                        y: 0.18,
                        w: dims.width - titleX - 2.6,
                        h: 0.22,
                      });
                      const titleRect = resolveDocElementRect(ov, 'chrome:title', {
                        x: titleX,
                        y: 0.36,
                        w: dims.width - titleX - 1.2,
                        h: 0.32,
                      });
                      const footerRect = resolveDocElementRect(ov, 'chrome:footer', {
                        x: 0.45,
                        y: dims.height - 0.36,
                        w: dims.width - 2.2,
                        h: 0.24,
                      });
                      const pageNumRect = resolveDocElementRect(ov, 'chrome:pageNum', {
                        x: dims.width - 1.35,
                        y: dims.height - 0.36,
                        w: 0.9,
                        h: 0.24,
                      });
                      const sectionLabel =
                        currentPage.kind === 'flowchart' || currentPage.kind === 'bevel'
                          ? currentPage.titleLabel
                          : currentPage.kind === 'steps'
                          ? currentPage.items.length === 1
                            ? `${currentPage.substrateName ? `${currentPage.substrateName} · ` : ''}${currentPage.items[0].indexLabel} · ${currentPage.items[0].title}`
                            : currentPage.pageIndexLabel
                          : currentPage.chunkLabel;

                      return (
                        <>
                          {/* Top Accent Bar */}
                          <div
                            className="absolute left-0 right-0 top-0 pointer-events-none"
                            style={{ height: 0.08 * INCH, backgroundColor: template.accentColor }}
                          />
                          {/* Header Chrome */}
                          {template.logoDataUrl &&
                            renderEditableBox(
                              'chrome:logo',
                              'Header Logo',
                              logoRect,
                              <div className="w-full h-full flex items-center justify-start">
                                <img
                                  src={template.logoDataUrl}
                                  alt="Logo"
                                  draggable={false}
                                  className="w-full h-full object-contain object-left pointer-events-none"
                                />
                              </div>
                            )}
                          {renderEditableBox(
                            'chrome:header',
                            'Header Text',
                            headerRect,
                            <div
                              className="w-full h-full flex items-center font-bold uppercase tracking-wider overflow-hidden leading-tight break-words pointer-events-none"
                              style={{
                                color: template.accentColor,
                                fontSize: (template.format === 'pptx' ? 9 : 8.5) * docFontScale * (96 / 72),
                              }}
                            >
                              {template.headerText || documentTitle}
                            </div>
                          )}
                          {renderEditableBox(
                            'chrome:title',
                            'Slide Title',
                            titleRect,
                            <div
                              className="w-full h-full flex items-center font-bold leading-tight overflow-hidden break-words pointer-events-none"
                              style={{
                                fontSize: (template.format === 'pptx' ? 16 : 14) * docFontScale * (96 / 72),
                              }}
                            >
                              {sectionLabel}
                            </div>
                          )}

                          {/* Page Content */}
                          {currentPage.kind === 'flowchart' && flowchartPreviewMarkup && (() => {
                            const r = resolveDocElementRect(ov, 'flowchart:canvas', {
                              x: 0.45,
                              y: 0.82,
                              w: dims.width - 0.9,
                              h: dims.height - 1.38,
                            });
                            return renderEditableBox(
                              'flowchart:canvas',
                              'Process Flow Chart',
                              r,
                              <div
                                className="w-full h-full flex items-center justify-center overflow-hidden pointer-events-none"
                                dangerouslySetInnerHTML={flowchartPreviewMarkup}
                              />
                            );
                          })()}

                          {currentPage.kind === 'steps' && !isStageBusy && (() => {
                            const contentH = unifiedLegendInfo
                              ? unifiedLegendInfo.layout.contentH
                              : dims.height - 1.38;
                            const legendNode =
                              unifiedLegendInfo &&
                              renderEditableBox(
                                `legend:${previewIndex}`,
                                'Material Legend',
                                unifiedLegendInfo.legRect,
                                <div
                                  className="w-full h-full flex items-center justify-center overflow-hidden pointer-events-none"
                                  dangerouslySetInnerHTML={{
                                    __html: unifiedLegendInfo.svg.replace(
                                      '<svg ',
                                      '<svg style="width:100%;height:100%;object-fit:contain;" '
                                    ),
                                  }}
                                />
                              );
                            if (currentPage.includeBevelSideBySide && currentPage.items.length > 0) {
                              const pairRects = getSideBySideGridRects(
                                0.45,
                                0.82,
                                dims.width - 0.9,
                                contentH,
                                currentPage.items.length,
                                dims.orientation
                              );
                              return (
                                <>
                                  {currentPage.items.map((item, i) => {
                                    const pair = pairRects[i];
                                    const csKey = `step:${previewIndex}:${i}`;
                                    const bevelKey = `stepBevel:${previewIndex}:${i}`;
                                    const csRect = resolveDocElementRect(ov, csKey, pair.step);
                                    const bevelRect = resolveDocElementRect(ov, bevelKey, pair.bevel);
                                    const rendered = renderBatchStepSvg(
                                      item,
                                      currentPage.flow || flow,
                                      cardBatchPreviewOpts,
                                      currentPage.globalBounds ?? docData.globalBounds
                                    );
                                    const bSvg = bevelPreviewSvgs[i];
                                    return (
                                      <React.Fragment key={item.key}>
                                        {renderEditableBox(
                                          csKey,
                                          `${item.indexLabel} Cross-Section`,
                                          csRect,
                                          <div
                                            className="w-full h-full flex items-center justify-center overflow-hidden pointer-events-none"
                                            dangerouslySetInnerHTML={{
                                              __html: rendered.svg.replace(
                                                '<svg ',
                                                '<svg style="width:100%;height:100%;object-fit:contain;" '
                                              ),
                                            }}
                                          />
                                        )}
                                        {bSvg &&
                                          renderEditableBox(
                                            bevelKey,
                                            `${item.indexLabel} Bevel`,
                                            bevelRect,
                                            <div
                                              className="w-full h-full flex items-center justify-center overflow-hidden pointer-events-none"
                                              dangerouslySetInnerHTML={{
                                                __html: bSvg.replace(
                                                  '<svg ',
                                                  '<svg style="width:100%;height:100%;object-fit:contain;" '
                                                ),
                                              }}
                                            />
                                          )}
                                      </React.Fragment>
                                    );
                                  })}
                                  {legendNode}
                                </>
                              );
                            }
                            const rects = getGridRects(
                              0.45,
                              0.82,
                              dims.width - 0.9,
                              contentH,
                              currentPage.items.length,
                              0.22
                            );
                            return (
                              <>
                                {currentPage.items.map((item, i) => {
                                  const key = `step:${previewIndex}:${i}`;
                                  const r = resolveDocElementRect(ov, key, rects[i]);
                                  const rendered = renderBatchStepSvg(
                                    item,
                                    currentPage.flow || flow,
                                    cardBatchPreviewOpts,
                                    currentPage.globalBounds ?? docData.globalBounds
                                  );
                                  return renderEditableBox(
                                    key,
                                    `${item.indexLabel}`,
                                    r,
                                    <div
                                      className="w-full h-full flex items-center justify-center overflow-hidden pointer-events-none"
                                      dangerouslySetInnerHTML={{
                                        __html: rendered.svg.replace(
                                          '<svg ',
                                          '<svg style="width:100%;height:100%;object-fit:contain;" '
                                        ),
                                      }}
                                    />
                                  );
                                })}
                                {legendNode}
                              </>
                            );
                          })()}

                          {currentPage.kind === 'bevel' && bevelPreviewSvgs.length > 0 && (() => {
                            if (currentPage.items && currentPage.items.length > 0) {
                              const contentH = unifiedLegendInfo
                                ? unifiedLegendInfo.layout.contentH
                                : dims.height - 1.38;
                              const rects = getGridRects(
                                0.45,
                                0.82,
                                dims.width - 0.9,
                                contentH,
                                currentPage.items.length,
                                0.2
                              );
                              return (
                                <>
                                  {currentPage.items.map((item, i) => {
                                    const svg = bevelPreviewSvgs[i];
                                    if (!svg) return null;
                                    const key = `bevel:${previewIndex}:${i}`;
                                    const r = resolveDocElementRect(ov, key, rects[i]);
                                    return renderEditableBox(
                                      key,
                                      `${item.indexLabel} Bevel`,
                                      r,
                                      <div
                                        className="w-full h-full flex items-center justify-center overflow-hidden pointer-events-none"
                                        dangerouslySetInnerHTML={{
                                          __html: svg.replace(
                                            '<svg ',
                                            '<svg style="width:100%;height:100%;object-fit:contain;" '
                                          ),
                                        }}
                                      />
                                    );
                                  })}
                                  {unifiedLegendInfo &&
                                    renderEditableBox(
                                      `legend:${previewIndex}`,
                                      'Material Legend',
                                      unifiedLegendInfo.legRect,
                                      <div
                                        className="w-full h-full flex items-center justify-center overflow-hidden pointer-events-none"
                                        dangerouslySetInnerHTML={{
                                          __html: unifiedLegendInfo.svg.replace(
                                            '<svg ',
                                            '<svg style="width:100%;height:100%;object-fit:contain;" '
                                          ),
                                        }}
                                      />
                                    )}
                                </>
                              );
                            }
                            const r = resolveDocElementRect(ov, 'bevel:canvas', {
                              x: 0.45,
                              y: 0.82,
                              w: dims.width - 0.9,
                              h: dims.height - 1.38,
                            });
                            return renderEditableBox(
                              'bevel:canvas',
                              'Wafer Edge / Bevel View',
                              r,
                              <div
                                className="w-full h-full flex items-center justify-center overflow-hidden pointer-events-none"
                                dangerouslySetInnerHTML={{
                                  __html: bevelPreviewSvgs[0].replace(
                                    '<svg ',
                                    '<svg style="width:100%;height:100%;object-fit:contain;" '
                                  ),
                                }}
                              />
                            );
                          })()}

                          {currentPage.kind === 'params' && (() => {
                            const tRect = resolveDocElementRect(ov, 'table:params', {
                              x: 0.45,
                              y: 0.85,
                              w: dims.width - 0.9,
                              h: Math.max(1.2, dims.height - 1.4),
                            });
                            const colPcts = template.includeNotes
                              ? [4, 21, 9, 6, 31, 14, 15]
                              : [5, 24, 10, 7, 38, 16];
                            const cellFontPx =
                              (template.format === 'pptx' ? 9 : 7.5) * docFontScale * (96 / 72);
                            const headFontPx =
                              (template.format === 'pptx' ? 9 : 8) * docFontScale * (96 / 72);
                            const headRowH = Math.max(0.3, 0.3 * Math.max(1, docFontScale)) * INCH;
                            return renderEditableBox(
                              'table:params',
                              'Parameters Table',
                              tRect,
                              <div
                                className="w-full border pointer-events-none"
                                style={{ borderColor: docBorder }}
                              >
                                <table
                                  className="w-full table-fixed border-collapse"
                                  style={{ fontSize: cellFontPx, color: docTextPrimary }}
                                >
                                  <colgroup>
                                    {colPcts.map((pct, ci) => (
                                      <col key={ci} style={{ width: `${pct}%` }} />
                                    ))}
                                  </colgroup>
                                  <thead>
                                    <tr
                                      style={{
                                        backgroundColor: template.accentColor,
                                        color: '#FFFFFF',
                                        fontSize: headFontPx,
                                        height: headRowH,
                                      }}
                                    >
                                      <th className="text-left px-2 py-1 font-semibold break-words leading-tight">#</th>
                                      <th className="text-left px-2 py-1 font-semibold break-words leading-tight">Step</th>
                                      <th className="text-left px-2 py-1 font-semibold break-words leading-tight">Type</th>
                                      <th className="text-left px-2 py-1 font-semibold break-words leading-tight">Side</th>
                                      <th className="text-left px-2 py-1 font-semibold break-words leading-tight">Key Parameters</th>
                                      <th className="text-left px-2 py-1 font-semibold break-words leading-tight">Tool</th>
                                      {template.includeNotes && (
                                        <th className="text-left px-2 py-1 font-semibold break-words leading-tight">Notes</th>
                                      )}
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {currentPage.rows.map((row, idx) => {
                                      const isAltRow = row.title.includes('[Alt:');
                                      return (
                                      <tr
                                        key={idx}
                                        className="border-t"
                                        style={{
                                          height: 0.42 * INCH,
                                          borderColor: docBorder,
                                          backgroundColor: isAltRow
                                            ? docAltRowBg
                                            : idx % 2 === 1
                                            ? docZebraBg
                                            : docBg,
                                        }}
                                      >
                                        <td className="px-2 py-1 font-mono align-middle break-words leading-snug">
                                          {row.stepLabel}
                                        </td>
                                        <td className="px-2 py-1 font-semibold align-middle break-words leading-snug">
                                          {row.title}
                                        </td>
                                        <td className="px-2 py-1 align-middle break-words leading-snug" style={{ color: docTextMuted }}>
                                          {row.type}
                                        </td>
                                        <td className="px-2 py-1 align-middle break-words leading-snug" style={{ color: docTextMuted }}>
                                          {row.side}
                                        </td>
                                        <td className="px-2 py-1 align-middle break-words leading-snug">
                                          {row.summary}
                                        </td>
                                        <td className="px-2 py-1 align-middle break-words leading-snug" style={{ color: docTextMuted }}>
                                          {row.tool}
                                        </td>
                                        {template.includeNotes && (
                                          <td className="px-2 py-1 align-middle break-words leading-snug" style={{ color: docTextMuted }}>
                                            {row.notes}
                                          </td>
                                        )}
                                      </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            );
                          })()}

                          {currentPage.kind === 'specs' && (() => {
                            const tRect = resolveDocElementRect(ov, 'table:specs', {
                              x: 0.45,
                              y: 0.85,
                              w: dims.width - 0.9,
                              h: Math.max(1.2, dims.height - 1.4),
                            });
                            const colPcts = [27, 16, 9, 9, 9, 8, 22];
                            const cellFontPx =
                              (template.format === 'pptx' ? 9.5 : 7.8) * docFontScale * (96 / 72);
                            const headFontPx =
                              (template.format === 'pptx' ? 9.5 : 8) * docFontScale * (96 / 72);
                            const headRowH = Math.max(0.3, 0.3 * Math.max(1, docFontScale)) * INCH;
                            return renderEditableBox(
                              'table:specs',
                              'Specifications Table',
                              tRect,
                              <div
                                className="w-full border pointer-events-none"
                                style={{ borderColor: docBorder }}
                              >
                                <table
                                  className="w-full table-fixed border-collapse"
                                  style={{ fontSize: cellFontPx, color: docTextPrimary }}
                                >
                                  <colgroup>
                                    {colPcts.map((pct, ci) => (
                                      <col key={ci} style={{ width: `${pct}%` }} />
                                    ))}
                                  </colgroup>
                                  <thead>
                                    <tr
                                      style={{
                                        backgroundColor: template.accentColor,
                                        color: '#FFFFFF',
                                        fontSize: headFontPx,
                                        height: headRowH,
                                      }}
                                    >
                                      <th className="text-left px-2 py-1 font-semibold break-words leading-tight">Specification</th>
                                      <th className="text-left px-2 py-1 font-semibold break-words leading-tight">Category</th>
                                      <th className="text-right px-2 py-1 font-semibold break-words leading-tight">LSL</th>
                                      <th className="text-right px-2 py-1 font-semibold break-words leading-tight">Target</th>
                                      <th className="text-right px-2 py-1 font-semibold break-words leading-tight">USL</th>
                                      <th className="text-left px-2 py-1 font-semibold break-words leading-tight">Unit</th>
                                      <th className="text-left px-2 py-1 font-semibold break-words leading-tight">Metrology</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {currentPage.rows.map((row, idx) => (
                                      <tr
                                        key={idx}
                                        className="border-t"
                                        style={{
                                          height: 0.36 * INCH,
                                          borderColor: docBorder,
                                          backgroundColor: idx % 2 === 1 ? docZebraBg : docBg,
                                        }}
                                      >
                                        <td className="px-2 py-1 font-semibold align-middle break-words leading-snug">
                                          {row.name}
                                        </td>
                                        <td className="px-2 py-1 align-middle break-words leading-snug" style={{ color: docTextMuted }}>
                                          {row.category}
                                        </td>
                                        <td className="px-2 py-1 text-right font-mono align-middle break-words leading-snug">
                                          {row.lsl}
                                        </td>
                                        <td
                                          className="px-2 py-1 text-right font-mono font-semibold align-middle break-words leading-snug"
                                          style={{ color: template.accentColor }}
                                        >
                                          {row.target}
                                        </td>
                                        <td className="px-2 py-1 text-right font-mono align-middle break-words leading-snug">
                                          {row.usl}
                                        </td>
                                        <td className="px-2 py-1 align-middle break-words leading-snug" style={{ color: docTextMuted }}>
                                          {row.unit}
                                        </td>
                                        <td className="px-2 py-1 align-middle break-words leading-snug" style={{ color: docTextMuted }}>
                                          {row.metrology}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            );
                          })()}

                          {/* Footer Divider Line */}
                          <div
                            className="absolute border-t pointer-events-none"
                            style={{
                              borderColor: docBorder,
                              left: 0.45 * INCH,
                              right: 0.45 * INCH,
                              bottom: 0.42 * INCH,
                            }}
                          />
                          {template.footerText &&
                            renderEditableBox(
                              'chrome:footer',
                              'Footer',
                              footerRect,
                              <div
                                className="w-full h-full flex items-center overflow-hidden leading-tight break-words pointer-events-none"
                                style={{
                                  color: docTextMuted,
                                  fontSize: (template.format === 'pptx' ? 8.5 : 7.5) * docFontScale * (96 / 72),
                                }}
                              >
                                {template.footerText}
                              </div>
                            )}
                          {template.showPageNumbers &&
                            renderEditableBox(
                              'chrome:pageNum',
                              'Page Number',
                              pageNumRect,
                              <div
                                className="w-full h-full flex items-center justify-end font-mono text-right overflow-hidden leading-none pointer-events-none"
                                style={{
                                  color: docTextMuted,
                                  fontSize: (template.format === 'pptx' ? 8.5 : 7.5) * docFontScale * (96 / 72),
                                }}
                              >
                                {previewIndex + 1} / {pages.length}
                              </div>
                            )}
                        </>
                      );
                    })()}

                    {/* Group selection bounding box for moving & proportionally resizing 2+ objects together */}
                    {editLayout &&
                      selectedObjKeys.length >= 2 &&
                      (() => {
                        const rects = selectedObjKeys.map((k) => {
                          const ov = template.layoutOverrides;
                          if (ov?.[k]) return ov[k];
                          if (pageObjectRectsRef.current[k]) return pageObjectRectsRef.current[k];
                          return resolveDocElementRect(ov, k, getDefaultObjectRect(k));
                        });
                        const minX = Math.min(...rects.map((r) => r.x));
                        const maxX = Math.max(...rects.map((r) => r.x + r.w));
                        const minY = Math.min(...rects.map((r) => r.y));
                        const maxY = Math.max(...rects.map((r) => r.y + r.h));
                        const handleSize = Math.max(9, Math.round(12 / Math.max(0.25, previewScale)));
                        const half = handleSize / 2;
                        const borderPx = Math.max(1.5, 2 / Math.max(0.25, previewScale));

                        return (
                          <div
                            style={{
                              position: 'absolute',
                              left: minX * INCH,
                              top: minY * INCH,
                              width: Math.max(1, (maxX - minX) * INCH),
                              height: Math.max(1, (maxY - minY) * INCH),
                              border: `${borderPx}px dashed #38bdf8`,
                              boxSizing: 'border-box',
                              zIndex: 40,
                              pointerEvents: 'none',
                            }}
                          >
                            {/* Draggable pill to move the entire group */}
                            <div
                              onPointerDown={(e) => startGroupPointerEdit(e, 'move')}
                              style={{
                                position: 'absolute',
                                left: '50%',
                                transform: 'translateX(-50%)',
                                top: -Math.max(18, 20 / Math.max(0.3, previewScale)),
                                fontSize: Math.max(9, 10 / Math.max(0.3, previewScale)),
                                padding: '1px 7px',
                                lineHeight: 1.35,
                                cursor: spacePanMode && previewZoom > 1 ? 'grab' : 'move',
                                pointerEvents: 'auto',
                                touchAction: 'none',
                              }}
                              className="bg-sky-500 hover:bg-sky-400 text-white rounded-full font-sans font-semibold whitespace-nowrap shadow-md select-none"
                              title="Drag to move all selected objects together"
                            >
                              {selectedObjKeys.length} selected · drag
                            </div>

                            {/* Corner resize handles to proportionally scale all selected objects together */}
                            {(
                              [
                                { m: 'nw', style: { left: -half, top: -half, cursor: 'nwse-resize' } },
                                { m: 'ne', style: { right: -half, top: -half, cursor: 'nesw-resize' } },
                                { m: 'sw', style: { left: -half, bottom: -half, cursor: 'nesw-resize' } },
                                { m: 'se', style: { right: -half, bottom: -half, cursor: 'nwse-resize' } },
                              ] as Array<{ m: 'nw' | 'ne' | 'sw' | 'se'; style: React.CSSProperties }>
                            ).map((h) => (
                              <div
                                key={h.m}
                                onPointerDown={(e) => startGroupPointerEdit(e, h.m)}
                                style={{
                                  position: 'absolute',
                                  width: handleSize,
                                  height: handleSize,
                                  borderRadius: 3,
                                  pointerEvents: 'auto',
                                  touchAction: 'none',
                                  ...h.style,
                                }}
                                className="bg-sky-500 border-2 border-white shadow-md"
                                title="Drag corner to resize all selected objects together (hold Shift to lock aspect ratio)"
                              />
                            ))}
                          </div>
                        );
                      })()}
                  </div>
                </div>
              ) : !previewReady ? (
                <div className="flex flex-col items-center justify-center gap-3 px-6 py-8 rounded-xl border border-slate-800 bg-slate-900/70 text-center shadow-lg">
                  <Loader2 className="w-6 h-6 text-sky-400 animate-spin" />
                  <div className="space-y-1">
                    <div className="text-sm font-medium text-slate-200">
                      Preparing slide previews...
                    </div>
                    <div className="text-xs text-slate-400">
                      Simulating process steps and building slide layout
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-center text-slate-400 text-sm">
                  No sections selected. Enable at least one section on the left to preview.
                </div>
              )}
            </div>

            {/* Page Strip */}
            {pages.length > 1 && (
              <div className="flex items-center gap-1.5 px-2.5 sm:px-4 py-1.5 sm:py-2 border-t border-slate-800/80 bg-slate-900/50 overflow-x-auto shrink-0">
                {pages.map((p, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setPreviewIndex(idx)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap border transition-colors ${
                      idx === previewIndex
                        ? 'bg-sky-600/25 border-sky-500 text-sky-200'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {idx + 1}. {getPageLabel(p)}
                  </button>
                ))}
              </div>
            )}
          </main>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 px-3 sm:px-4 py-2 sm:py-3 border-t border-slate-800 bg-slate-950/70 shrink-0">
          <div className="flex items-center gap-3 text-xs min-w-0">
            <span className="text-slate-300 font-medium whitespace-nowrap">
              {pages.length} {template.format === 'pptx' ? (pages.length === 1 ? 'slide' : 'slides') : (pages.length === 1 ? 'page' : 'pages')}
            </span>
            <span className="text-slate-600">·</span>
            <span className="text-slate-400 whitespace-nowrap">
              {template.graphicMode === 'png'
                ? `PNG ${template.pngScale}× (${template.renderMode})`
                : 'Vector Solid'}
            </span>
            {progress && (
              <span className="flex items-center gap-1.5 text-sky-300 truncate">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                {progress.label}
              </span>
            )}
            {errorMsg && (
              <span className="flex items-center gap-1.5 text-rose-300 truncate">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                {errorMsg}
              </span>
            )}
            {successMsg && (
              <span className="flex items-center gap-1.5 text-emerald-300 truncate">
                <Check className="w-3.5 h-3.5 shrink-0" />
                {successMsg}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 transition-colors"
            >
              Close
            </button>
            <button
              type="button"
              disabled={!previewReady || exporting || pages.length === 0}
              onClick={handleExport}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-xs font-semibold text-white shadow-sm transition-colors"
            >
              {exporting || !previewReady ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileDown className="w-3.5 h-3.5" />
              )}
              {exporting
                ? 'Exporting...'
                : !previewReady
                ? 'Preparing...'
                : `Download .${template.format.toUpperCase()}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
