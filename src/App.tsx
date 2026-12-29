/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useRef, useDeferredValue, useCallback } from 'react';
import {
  ProcessFlow,
  ProcessProject,
  ProcessStep,
  Material,
  EtchRecipe,
  VariableUnit,
  SacrificialReleaseRegion,
  CleanroomTool,
  GlobalAlignmentMark,
  ProcessZScalingSettings,
  SubstrateRole,
} from './types/microfab';
import {
  SubstrateUsageRef,
  addSubstrateToProject,
  buildSimulationProjectContext,
  getActiveSubstrate,
  getSubstrateUsageReferences,
  normalizeLoadedProjectOrFlow,
  removeSubstrateFromProject,
  renameSubstrateInProject,
  syncProjectSharedResources,
  wrapFlowAsProject,
} from './lib/projectUtils';
import { PRESET_PROCESS_FLOWS } from './lib/presets';
import {
  simulateCrossSection,
  buildRenderPolygons,
  computeFlowSharedYBounds,
} from './lib/simulationEngine';
import { Header } from './components/Header';
import { ProcessFlowSidebar } from './components/ProcessFlowSidebar';
import { CrossSectionCanvas } from './components/CrossSectionCanvas';
import { MaskEditor, PhotomaskInactiveRibbon, LithoStepQuickNav } from './components/MaskEditor';
import { StepEditor } from './components/StepEditor';
import { MultiStepFlowView } from './components/MultiStepFlowView';
import { MaterialsModal } from './components/MaterialsModal';
import { EtchRateLibraryModal } from './components/EtchRateLibraryModal';
import { ToolLibraryModal } from './components/ToolLibraryModal';
import { RunSheetModal } from './components/RunSheetModal';
import { ProcessPropertiesModal } from './components/ProcessPropertiesModal';
import { ProcessSpecModal } from './components/ProcessSpecModal';
import { WaferEdgeModal } from './components/WaferEdgeModal';
import { PresetPickerModal } from './components/PresetPickerModal';
import { PresetLibraryModal } from './components/PresetLibraryModal';
import { MaskLevelsModal } from './components/MaskLevelsModal';
import { VariablesModal } from './components/VariablesModal';
import { VariantManagerModal } from './components/VariantManagerModal';
import { AboutModal } from './components/AboutModal';
import { BatchExportModal } from './components/BatchExportModal';
import { DocumentExportModal } from './components/DocumentExportModal';
import { ExportProcessModal } from './components/ExportProcessModal';
import { LoadProcessModal } from './components/LoadProcessModal';
import { ImportFromFlowModal } from './components/ImportFromFlowModal';
import { HelpModal, HelpTopicId } from './components/HelpModal';
import { SettingsModal } from './components/SettingsModal';
import { FlowImportMode } from './lib/flowImportUtils';
import {
  FileSystemFileHandleLike,
  ProcessExportScope,
  buildDefaultProcessFilename,
  getExportTargetTitle,
  normalizeProcessJsonFilename,
  parseAndNormalizeProcessFile,
  sanitizeZScalingSettings,
  saveProcessDirect,
} from './lib/processExportUtils';
import {
  getStripActionTitle,
  isDefaultStripActionTitle,
  buildStepScrubSummary,
} from './lib/stepDefaults';
import {
  AppSettings,
  DEFAULT_APP_SETTINGS,
  loadAppSettings,
  saveAppSettings,
  applyAppThemeCssVars,
  resolveEffectiveAppBg,
  resolveEffectiveCanvasBg,
} from './lib/appSettings';
import { SubstrateEditor } from './components/SubstrateEditor';
import { resolveFlowParameters } from './lib/variableUtils';
import {
  syncActiveVariantSnapshot,
  sanitizeProjectFlowVariants,
} from './lib/variantUtils';
import { PiecewiseZMode, CustomZZonesConfig } from './lib/piecewiseZScale';
import {
  ensureFlowMasks,
  syncStepWindowsToMask,
  attachNewMaskToLithoStep,
} from './lib/maskUtils';
import { ensureFlowBlocks, createBlock, assignStepToBlock } from './lib/blockUtils';
import { ModulePreset, insertPresetModuleIntoFlow } from './lib/modulePresets';
import {
  DEFAULT_MATERIALS,
  DEFAULT_RESIST_THICKNESS_NM,
  getDefaultResistThicknessNm,
} from './lib/materials';
import {
  getEtchRecipes,
  getEtchRateNmMin,
  formatEtchRate,
  formatDurationCompact,
} from './lib/etchRates';
import { getCleanroomTools, buildToolRecipeFromTool } from './lib/toolLibrary';
import {
  isWetEtchType,
  isBothSidesDepositionMethod,
} from './lib/waferEdgeSimulator';
import { downloadProcessFlowCsv } from './lib/csvExportUtils';
import { ThicknessUnit } from './lib/units';
import { ListOrdered, Layers as LayersIcon, Sliders as SlidersIcon, X, Minimize, ChevronLeft, ChevronRight, Play, Pause } from 'lucide-react';

export default function App() {
  // Load initial project/process from localStorage if present, or fallback to CMOS preset
  const [project, setProjectRaw] = useState<ProcessProject>(() => {
    let savedCustomEtch: EtchRecipe[] | undefined;
    let savedCustomTools: CleanroomTool[] | undefined;
    try {
      const etchRaw = localStorage.getItem('microflow_custom_etch_recipes');
      if (etchRaw) savedCustomEtch = JSON.parse(etchRaw);
    } catch {
      // ignore
    }
    try {
      const toolRaw = localStorage.getItem('microflow_custom_tools');
      if (toolRaw) savedCustomTools = JSON.parse(toolRaw);
    } catch {
      // ignore
    }

    try {
      const saved =
        localStorage.getItem('microflow_current_flow') ||
        localStorage.getItem('etchflow_current_flow');
      if (saved) {
        const parsed = JSON.parse(saved);
        const normalized = normalizeLoadedProjectOrFlow(parsed);
        if (normalized) {
          let proj = normalized.project;
          if (
            (!proj.etchLibrary && savedCustomEtch) ||
            (!proj.toolLibrary && savedCustomTools)
          ) {
            proj = syncProjectSharedResources({
              ...proj,
              ...(!proj.etchLibrary && savedCustomEtch
                ? { etchLibrary: savedCustomEtch }
                : {}),
              ...(!proj.toolLibrary && savedCustomTools
                ? { toolLibrary: savedCustomTools }
                : {}),
            });
          }
          return proj;
        }
      }
    } catch {
      // ignore
    }

    const basePreset: ProcessFlow = {
      ...PRESET_PROCESS_FLOWS[0],
      ...(savedCustomEtch ? { etchLibrary: savedCustomEtch } : {}),
      ...(savedCustomTools ? { toolLibrary: savedCustomTools } : {}),
    };
    return wrapFlowAsProject(basePreset);
  });

  const activeSubstrate = useMemo(() => getActiveSubstrate(project), [project]);
  const activeSubstrateId = activeSubstrate.id;
  const flow = activeSubstrate.flow;
  const projectContext = useMemo(
    () => buildSimulationProjectContext(project),
    [project]
  );
  const substrateUsageMap = useMemo<Record<string, SubstrateUsageRef[]>>(() => {
    const map: Record<string, SubstrateUsageRef[]> = {};
    for (const s of project.substrates) {
      map[s.id] = getSubstrateUsageReferences(project, s.id);
    }
    return map;
  }, [project]);

  const [appSettings, setAppSettings] = useState<AppSettings>(() => {
    const loaded = loadAppSettings();
    applyAppThemeCssVars(loaded);
    return loaded;
  });

  useEffect(() => {
    applyAppThemeCssVars(appSettings);
    saveAppSettings(appSettings);
  }, [appSettings]);

  const effectiveAppBg = useMemo(
    () => resolveEffectiveAppBg(appSettings),
    [appSettings]
  );
  const effectiveCanvasBg = useMemo(
    () => resolveEffectiveCanvasBg(appSettings),
    [appSettings]
  );

  const [canvasRenderMode, setCanvasRenderMode] = useState<'hatch' | 'solid'>(
    () => appSettings.defaultRenderMode
  );
  const [canvasShowOutlines, setCanvasShowOutlines] = useState<boolean>(
    () => appSettings.showOutlines
  );

  const canvasDisplayPreferences = useMemo(
    () => ({
      renderMode: canvasRenderMode,
      showOutlines: canvasShowOutlines,
      showAxesAndLabels: appSettings.showAxesAndLabels,
      showMaskOverlay: appSettings.showMaskOverlay,
      showAlignmentOverlay: appSettings.showAlignmentOverlay,
      showLegend: appSettings.showLegend,
      legendFormulaOnly: appSettings.legendFormulaOnly,
      caliperSnap: appSettings.caliperSnap,
      caliperAngleSnap: appSettings.caliperAngleSnap,
    }),
    [
      canvasRenderMode,
      canvasShowOutlines,
      appSettings.showAxesAndLabels,
      appSettings.showMaskOverlay,
      appSettings.showAlignmentOverlay,
      appSettings.showLegend,
      appSettings.legendFormulaOnly,
      appSettings.caliperSnap,
      appSettings.caliperAngleSnap,
    ]
  );

  const [activeStepIndex, setActiveStepIndexRaw] = useState<number>(() =>
    flow.steps.length > 0 ? 0 : -1
  );
  const projectRef = useRef<ProcessProject>(project);
  projectRef.current = project;
  const flowRef = useRef<ProcessFlow>(flow);
  flowRef.current = flow;
  const activeStepIndexRef = useRef<number>(activeStepIndex);
  activeStepIndexRef.current = activeStepIndex;
  const activeStepIndexBySubIdRef = useRef<Record<string, number>>({
    [activeSubstrateId]: activeStepIndex,
  });

  const setActiveStepIndex = useCallback((next: React.SetStateAction<number>) => {
    const resolved =
      typeof next === 'function' ? next(activeStepIndexRef.current) : next;
    activeStepIndexRef.current = resolved;
    activeStepIndexBySubIdRef.current[projectRef.current.activeSubstrateId] =
      resolved;
    setActiveStepIndexRaw(resolved);
  }, []);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playSpeed, setPlaySpeed] = useState<number>(() => appSettings.defaultPlaySpeed);
  const [thicknessUnit, setThicknessUnit] = useState<ThicknessUnit>(
    () => appSettings.defaultThicknessUnit
  );
  const [lockSharedYScale, setLockSharedYScale] = useState<boolean>(
    () =>
      sanitizeZScalingSettings(flow.zScaling)?.lockSharedYScale ??
      appSettings.lockSharedYScale
  );
  const [zScale, setZScale] = useState<number>(
    () =>
      sanitizeZScalingSettings(flow.zScaling)?.zScale ??
      appSettings.defaultZScale
  );
  const [zAspect1to1, setZAspect1to1] = useState<boolean>(
    () =>
      sanitizeZScalingSettings(flow.zScaling)?.zAspect1to1 ??
      appSettings.defaultZAspect1to1
  );
  const [piecewiseZMode, setPiecewiseZMode] = useState<PiecewiseZMode>(
    () => sanitizeZScalingSettings(flow.zScaling)?.piecewiseMode ?? 'linear'
  );
  const [piecewiseAutoCompression, setPiecewiseAutoCompression] = useState<number>(
    () => sanitizeZScalingSettings(flow.zScaling)?.autoCompression ?? 0.75
  );
  const [piecewiseCustomConfig, setPiecewiseCustomConfig] = useState<CustomZZonesConfig>(
    () =>
      sanitizeZScalingSettings(flow.zScaling)?.customZConfig ?? {
        breakpointsNm: [],
        zoneGains: [1],
      }
  );

  const handleUpdateAppSettings = (next: AppSettings) => {
    setAppSettings((prev) => {
      if (prev.defaultRenderMode !== next.defaultRenderMode) {
        setCanvasRenderMode(next.defaultRenderMode);
      }
      if (prev.showOutlines !== next.showOutlines) {
        setCanvasShowOutlines(next.showOutlines);
      }
      if (prev.defaultThicknessUnit !== next.defaultThicknessUnit) {
        setThicknessUnit(next.defaultThicknessUnit);
      }
      if (prev.defaultPlaySpeed !== next.defaultPlaySpeed) {
        setPlaySpeed(next.defaultPlaySpeed);
      }
      if (prev.defaultZScale !== next.defaultZScale) {
        setZScale(next.defaultZScale);
      }
      if (prev.defaultZAspect1to1 !== next.defaultZAspect1to1) {
        setZAspect1to1(next.defaultZAspect1to1);
      }
      if (prev.lockSharedYScale !== next.lockSharedYScale) {
        setLockSharedYScale(next.lockSharedYScale);
      }
      return next;
    });
  };

  // Modals state
  const [showPresets, setShowPresets] = useState<boolean>(false);
  const [showPresetLibrary, setShowPresetLibrary] = useState<boolean>(false);
  const [importFlowModal, setImportFlowModal] = useState<{
    open: boolean;
    initialMode: FlowImportMode;
    targetSubstrateId?: string;
  }>({ open: false, initialMode: 'steps-and-masks' });
  const [showMaterials, setShowMaterials] = useState<boolean>(false);
  const [showEtchLibrary, setShowEtchLibrary] = useState<boolean>(false);
  const [showToolLibrary, setShowToolLibrary] = useState<boolean>(false);
  const [showMaskLevels, setShowMaskLevels] = useState<boolean>(false);
  const [focusMaskId, setFocusMaskId] = useState<string | undefined>(undefined);
  const [maskLevelsInitialTab, setMaskLevelsInitialTab] = useState<'apertures' | 'stack' | 'gds'>('stack');
  const [showVariables, setShowVariables] = useState<boolean>(false);
  const [showVariantManager, setShowVariantManager] = useState<boolean>(false);
  const [showPropertiesManager, setShowPropertiesManager] = useState<boolean>(false);
  const [showSpecManager, setShowSpecManager] = useState<boolean>(false);
  const [showEdgeSimulator, setShowEdgeSimulator] = useState<boolean>(false);
  const [showRunSheet, setShowRunSheet] = useState<boolean>(false);
  const [showMultiStep, setShowMultiStep] = useState<boolean>(false);
  const [showBatchExport, setShowBatchExport] = useState<boolean>(false);
  const [showDocExport, setShowDocExport] = useState<boolean>(false);
  const [showExportProcess, setShowExportProcess] = useState<boolean>(false);
  const [saveSession, setSaveSession] = useState<{
    filename?: string;
    omitGds: boolean;
    fileHandle?: FileSystemFileHandleLike;
    exportScope?: ProcessExportScope;
  }>({ omitGds: false, exportScope: 'project' });
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const saveFeedbackTimerRef = useRef<number | null>(null);
  const [loadProcessModal, setLoadProcessModal] = useState<{
    open: boolean;
    flow: ProcessFlow | null;
    project?: ProcessProject | null;
    filename?: string;
    fileSizeBytes?: number;
    error?: string | null;
  }>({ open: false, flow: null, project: null });
  const [showSettings, setShowSettings] = useState<boolean>(false);
  const [showAbout, setShowAbout] = useState<boolean>(false);
  const [helpModal, setHelpModal] = useState<{
    open: boolean;
    topic: HelpTopicId;
  }>({ open: false, topic: 'overview' });
  const openHelp = (topic: HelpTopicId = 'overview') =>
    setHelpModal({ open: true, topic });

  // Panel visibility state: docked open on desktop (>=1024px), drawer-closed on mobile/tablet
  const [leftSidebarOpen, setLeftSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [rightSidebarOpen, setRightSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [isMaskTrackOpen, setIsMaskTrackOpen] = useState<boolean>(false);
  const [isMaskTrackPinned, setIsMaskTrackPinned] = useState<boolean>(false);

  useEffect(() => {
    if (!isMaskTrackPinned) {
      setIsMaskTrackOpen(false);
    }
  }, [activeStepIndex, isMaskTrackPinned]);
  const [showFinalInset, setShowFinalInset] = useState<boolean>(() => {
    try {
      return localStorage.getItem('microflow_show_final_inset') === 'true';
    } catch {
      return false;
    }
  });
  const [selectedInsetStepIndex, setSelectedInsetStepIndex] = useState<number | null>(null);
  const [isBrowserFullscreen, setIsBrowserFullscreen] = useState<boolean>(false);
  const [isFocusFullscreen, setIsFocusFullscreen] = useState<boolean>(false);
  const isFullScreenDisplay = isBrowserFullscreen || isFocusFullscreen;

  useEffect(() => {
    const handleFsChange = () => {
      const isAppFs = document.fullscreenElement === document.documentElement;
      setIsBrowserFullscreen(isAppFs);
      if (isAppFs) {
        setIsFocusFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  useEffect(() => {
    if (!isFocusFullscreen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsFocusFullscreen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFocusFullscreen]);

  const handleToggleFullScreenDisplay = () => {
    if (isFocusFullscreen) {
      setIsFocusFullscreen(false);
      return;
    }
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {
        setIsBrowserFullscreen(false);
      });
      return;
    }
    const rootEl = document.documentElement;
    if (rootEl && typeof rootEl.requestFullscreen === 'function' && document.fullscreenEnabled !== false) {
      rootEl.requestFullscreen().catch(() => {
        setIsFocusFullscreen(true);
      });
    } else {
      setIsFocusFullscreen(true);
    }
  };

  const currentZScaling = useMemo<ProcessZScalingSettings>(
    () => ({
      zScale,
      zAspect1to1,
      lockSharedYScale,
      piecewiseMode: piecewiseZMode,
      autoCompression: piecewiseAutoCompression,
      customZConfig: piecewiseCustomConfig,
    }),
    [
      zScale,
      zAspect1to1,
      lockSharedYScale,
      piecewiseZMode,
      piecewiseAutoCompression,
      piecewiseCustomConfig,
    ]
  );

  const flowWithZScaling = useMemo<ProcessFlow>(
    () => ({
      ...flow,
      zScaling: currentZScaling,
    }),
    [flow, currentZScaling]
  );

  const projectWithZScaling = useMemo<ProcessProject>(
    () => ({
      ...project,
      substrates: project.substrates.map((s) =>
        s.id === activeSubstrateId
          ? { ...s, flow: { ...s.flow, zScaling: currentZScaling } }
          : s
      ),
    }),
    [project, activeSubstrateId, currentZScaling]
  );

  const latestProjectRef = useRef(projectWithZScaling);
  latestProjectRef.current = projectWithZScaling;
  const currentZScalingRef = useRef(currentZScaling);
  currentZScalingRef.current = currentZScaling;

  // Debounced autosave to localStorage so high-frequency edits/drags stay fluid
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(
          'microflow_current_flow',
          JSON.stringify(projectWithZScaling)
        );
      } catch {
        // ignore
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [projectWithZScaling]);

  useEffect(() => {
    const flushProject = () => {
      try {
        localStorage.setItem(
          'microflow_current_flow',
          JSON.stringify(latestProjectRef.current)
        );
      } catch {
        // ignore
      }
    };
    window.addEventListener('pagehide', flushProject);
    window.addEventListener('beforeunload', flushProject);
    return () => {
      window.removeEventListener('pagehide', flushProject);
      window.removeEventListener('beforeunload', flushProject);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('microflow_lock_shared_y_scale', String(lockSharedYScale));
    } catch {
      // ignore
    }
  }, [lockSharedYScale]);

  const skipNextZResetRef = useRef<boolean>(false);
  const prevFlowIdRef = useRef<string>(flow.id);
  useEffect(() => {
    if (prevFlowIdRef.current !== flow.id) {
      prevFlowIdRef.current = flow.id;
      if (skipNextZResetRef.current) {
        skipNextZResetRef.current = false;
        return;
      }
      setPiecewiseCustomConfig({ breakpointsNm: [], zoneGains: [1] });
      setPiecewiseZMode((prev) => (prev === 'custom' ? 'auto' : prev));
    }
  }, [flow.id]);

  useEffect(() => {
    try {
      localStorage.setItem('microflow_thickness_unit', thicknessUnit);
    } catch {
      // ignore
    }
  }, [thicknessUnit]);

  useEffect(() => {
    try {
      localStorage.setItem('microflow_show_final_inset', String(showFinalInset));
    } catch {
      // ignore
    }
  }, [showFinalInset]);

  // Handle Playback animation with adjustable speed
  useEffect(() => {
    if (!isPlaying) return;
    const intervalMs = Math.max(150, Math.round(1800 / playSpeed));
    const interval = setInterval(() => {
      setActiveStepIndex((prev) => {
        if (prev >= flow.steps.length - 1) {
          setIsPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, intervalMs);
    return () => clearInterval(interval);
  }, [isPlaying, flow.steps.length, playSpeed]);

  const handleTogglePlay = () => {
    if (!isPlaying) {
      setIsMaskTrackOpen(false);
      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
        setLeftSidebarOpen(false);
      }
    }
    if (!isPlaying && flow.steps.length > 0 && activeStepIndex >= flow.steps.length - 1) {
      setActiveStepIndex(0);
      setIsPlaying(true);
    } else {
      setIsPlaying((prev) => !prev);
    }
  };

  // Clamp activeStepIndex if steps count changes
  useEffect(() => {
    if (activeStepIndex >= flow.steps.length) {
      setActiveStepIndex(Math.max(-1, flow.steps.length - 1));
    }
  }, [flow.steps.length, activeStepIndex]);

  // Compute simulation mesh and polygons for the active step
  const activeMesh = useMemo(() => {
    if (activeStepIndex < 0) {
      return simulateCrossSection(flow, -1, projectContext);
    }
    let enabledCount = 0;
    for (let i = 0; i <= activeStepIndex && i < flow.steps.length; i++) {
      if (flow.steps[i].enabled !== false) enabledCount++;
    }
    return simulateCrossSection(flow, enabledCount - 1, projectContext);
  }, [flow, activeStepIndex, projectContext]);

  const activePolygons = useMemo(() => {
    return buildRenderPolygons(activeMesh, flow.materials);
  }, [activeMesh, flow.materials]);

  // Defer secondary full-flow passes so active step edits and playback paint first
  const deferredSecondaryFlow = useDeferredValue(flow);
  const deferredProjectContext = useDeferredValue(projectContext);

  // Global vertical bounds & Z-landmarks shared across starting substrate and all enabled steps (lazy when Lock Y is active)
  const sharedYBounds = useMemo(() => {
    if (!lockSharedYScale) return undefined;
    return computeFlowSharedYBounds(
      deferredSecondaryFlow,
      true,
      true,
      deferredProjectContext
    );
  }, [deferredSecondaryFlow, deferredProjectContext, lockSharedYScale]);

  // Identify the last enabled process step and all enabled steps after the currently selected step
  const finalEnabledStepIndex = useMemo(() => {
    for (let i = flow.steps.length - 1; i >= 0; i--) {
      if (flow.steps[i].enabled !== false) return i;
    }
    return -1;
  }, [flow.steps]);

  const laterInsetSteps = useMemo(() => {
    const list: { stepIndex: number; stepNumber: number; title: string }[] = [];
    for (let i = Math.max(0, activeStepIndex + 1); i < flow.steps.length; i++) {
      const step = flow.steps[i];
      if (step.enabled !== false) {
        list.push({
          stepIndex: i,
          stepNumber: i + 1,
          title: step.title,
        });
      }
    }
    return list;
  }, [flow.steps, activeStepIndex]);


  useEffect(() => {
    if (
      selectedInsetStepIndex !== null &&
      !laterInsetSteps.some((s) => s.stepIndex === selectedInsetStepIndex)
    ) {
      setSelectedInsetStepIndex(null);
    }
  }, [selectedInsetStepIndex, laterInsetSteps]);

  const resolvedInsetStepIndex = useMemo(() => {
    if (laterInsetSteps.length === 0) return -1;
    if (
      selectedInsetStepIndex !== null &&
      laterInsetSteps.some((s) => s.stepIndex === selectedInsetStepIndex)
    ) {
      return selectedInsetStepIndex;
    }
    return laterInsetSteps[laterInsetSteps.length - 1].stepIndex;
  }, [laterInsetSteps, selectedInsetStepIndex]);

  const isIntermediateStep =
    resolvedInsetStepIndex >= 0 && activeStepIndex < resolvedInsetStepIndex;

  const finalMesh = useMemo(() => {
    if (!showFinalInset || !isIntermediateStep || resolvedInsetStepIndex < 0) return null;
    let enabledCount = 0;
    for (
      let i = 0;
      i <= resolvedInsetStepIndex && i < deferredSecondaryFlow.steps.length;
      i++
    ) {
      if (deferredSecondaryFlow.steps[i].enabled !== false) enabledCount++;
    }
    const simIdx = enabledCount - 1;
    if (simIdx < 0) return null;
    return simulateCrossSection(
      deferredSecondaryFlow,
      simIdx,
      deferredProjectContext
    );
  }, [
    showFinalInset,
    isIntermediateStep,
    deferredSecondaryFlow,
    deferredProjectContext,
    resolvedInsetStepIndex,
  ]);

  const finalPolygons = useMemo(() => {
    if (!finalMesh) return [];
    return buildRenderPolygons(finalMesh, deferredSecondaryFlow.materials);
  }, [finalMesh, deferredSecondaryFlow.materials]);

  const isSubstrateActive = activeStepIndex === -1;
  const activeStep = !isSubstrateActive ? flow.steps[activeStepIndex] : undefined;

  const activeScrubSummary = useMemo(
    () =>
      buildStepScrubSummary({
        flow,
        step: activeStep,
        isSubstrate: isSubstrateActive,
        thicknessUnit,
        projectSubstrates: project.substrates,
      }),
    [flow, activeStep, isSubstrateActive, thicknessUnit, project.substrates]
  );

  const lithoSteps = useMemo<LithoStepQuickNav[]>(() => {
    const list: LithoStepQuickNav[] = [];
    flow.steps.forEach((step, idx) => {
      if (step.type === 'lithography') {
        list.push({
          stepIndex: idx,
          stepNumber: idx + 1,
          title: step.title,
          maskName: step.lithography?.maskName,
          enabled: step.enabled,
        });
      }
    });
    return list;
  }, [flow.steps]);

  const isSacrificialReleaseStep =
    !isSubstrateActive &&
    activeStep?.type === 'strip' &&
    activeStep.strip?.stripType === 'sacrificial-release';

  const [pickReleaseMode, setPickReleaseMode] = useState<boolean>(false);

  useEffect(() => {
    setPickReleaseMode(false);
  }, [activeStepIndex, isSacrificialReleaseStep]);

  const isSpinCoatStep = Boolean(
    activeStep &&
      ((activeStep.type === 'deposition' &&
        (activeStep.deposition?.depositionType === 'spin-coat' ||
          activeStep.deposition?.method === 'Spin Coat')) ||
        (activeStep.type === 'lithography' &&
          (activeStep.lithography?.coatMethod ?? 'spin-coat') !== 'dry-film'))
  );
  const [pickRefPlaneMode, setPickRefPlaneMode] = useState<boolean>(false);

  useEffect(() => {
    setPickRefPlaneMode(false);
  }, [activeStepIndex, isSpinCoatStep]);

  const activeRefPlaneY = useMemo(() => {
    if (!isSpinCoatStep || !activeStep) return null;
    const raw =
      activeStep.type === 'deposition'
        ? activeStep.deposition?.spinCoatRefPlaneY
        : activeStep.lithography?.spinCoatRefPlaneY;
    return raw !== undefined && Number.isFinite(raw) ? raw : null;
  }, [isSpinCoatStep, activeStep]);

  const handleTogglePickRefPlaneMode = useCallback(() => {
    setPickRefPlaneMode((prev) => !prev);
  }, []);

  const handlePickRefPlaneY = useCallback(
    (yNm: number) => {
      if (!activeStep || !isSpinCoatStep) return;
      if (activeStep.type === 'deposition') {
        handleUpdateStep({
          ...activeStep,
          deposition: {
            ...(activeStep.deposition || {
              method: 'Spin Coat',
              depositionType: 'spin-coat',
              thickness: activeStep.thickness || 200,
            }),
            spinCoatRefPlaneY: yNm,
          },
        });
      } else if (activeStep.type === 'lithography') {
        const fallbackResistId = appSettings.defaultPositiveResistId || 'mat_pr_pos';
        handleUpdateStep({
          ...activeStep,
          lithography: {
            ...(activeStep.lithography || {
              resistMaterialId: fallbackResistId,
              resistThickness: getDefaultResistThicknessNm(
                fallbackResistId,
                appSettings.defaultResistThicknessesNm
              ),
              polarity: 'positive',
              windows: [],
              sidewallAngle: 90,
              exposureMethod: 'UV Contact (365nm)',
            }),
            spinCoatRefPlaneY: yNm,
          },
        });
      }
    },
    [
      activeStep,
      isSpinCoatStep,
      appSettings.defaultPositiveResistId,
      appSettings.defaultResistThicknessesNm,
    ]
  );

  const activeReleaseConfig = useMemo(() => {
    if (!isSacrificialReleaseStep || !activeStep?.strip) return null;
    return {
      targetMaterialId: activeStep.strip.targetMaterialId || 'mat_sio2_thermal',
      side: activeStep.side || ('front' as const),
      releaseScope: activeStep.strip.releaseScope ?? ('all' as const),
      regions: activeStep.strip.releaseRegions ?? [],
    };
  }, [isSacrificialReleaseStep, activeStep]);

  // Pre-release geometry (state just before the sacrificial release step executes)
  // so dissolved pockets remain clickable/visible while picking regions to keep intact.
  const preReleaseMesh = useMemo(() => {
    if (!pickReleaseMode || !isSacrificialReleaseStep || activeStepIndex < 0) return null;
    let enabledBefore = 0;
    for (let i = 0; i < activeStepIndex && i < flow.steps.length; i++) {
      if (flow.steps[i].enabled !== false) enabledBefore++;
    }
    return simulateCrossSection(flow, enabledBefore - 1, projectContext);
  }, [pickReleaseMode, isSacrificialReleaseStep, activeStepIndex, flow, projectContext]);

  const preReleasePolygons = useMemo(() => {
    if (!preReleaseMesh) return undefined;
    return buildRenderPolygons(preReleaseMesh, flow.materials);
  }, [preReleaseMesh, flow.materials]);

  const activeWaferZBounds = useMemo(() => {
    const srcPolys = preReleasePolygons ?? activePolygons;
    const srcMesh = preReleaseMesh ?? activeMesh;
    let minY = srcMesh.minY ?? 0;
    let maxY = Math.max(srcMesh.maxY ?? 3000, 1000);
    for (const poly of srcPolys) {
      if (poly.yMin < minY) minY = poly.yMin;
      if (poly.yMax > maxY) maxY = poly.yMax;
    }
    return { minY: Math.round(minY), maxY: Math.round(maxY) };
  }, [preReleasePolygons, activePolygons, preReleaseMesh, activeMesh]);

  // Process Project Undo / Redo History Engine
  interface FlowHistoryEntry {
    project: ProcessProject;
    activeSubstrateId: string;
    activeStepIndex: number;
  }

  const MAX_FLOW_HISTORY = 60;
  const undoStackRef = useRef<FlowHistoryEntry[]>([]);
  const redoStackRef = useRef<FlowHistoryEntry[]>([]);
  const lastUndoCommitRef = useRef<{ time: number; coalesceKey: string | null }>({
    time: 0,
    coalesceKey: null,
  });
  const [historyCounts, setHistoryCounts] = useState<{ undo: number; redo: number }>({
    undo: 0,
    redo: 0,
  });
  const historyCountsRef = useRef(historyCounts);
  historyCountsRef.current = historyCounts;
  const [historyRevision, setHistoryRevision] = useState<number>(0);

  const syncHistoryCounts = useCallback(() => {
    const undo = undoStackRef.current.length;
    const redo = redoStackRef.current.length;
    if (
      historyCountsRef.current.undo !== undo ||
      historyCountsRef.current.redo !== redo
    ) {
      const next = { undo, redo };
      historyCountsRef.current = next;
      setHistoryCounts(next);
    }
  }, []);

  const isViewOnlyFlowChange = (prev: ProcessFlow, next: ProcessFlow): boolean => {
    if (prev === next) return true;
    const keys = new Set([
      ...Object.keys(prev),
      ...Object.keys(next),
    ]) as Set<keyof ProcessFlow>;
    for (const k of keys) {
      if (k === 'zScaling') continue;
      if (k === 'blocks') {
        const prevBlocks = prev.blocks || [];
        const nextBlocks = next.blocks || [];
        if (prevBlocks.length !== nextBlocks.length) return false;
        for (let i = 0; i < prevBlocks.length; i++) {
          const pb = prevBlocks[i];
          const nb = nextBlocks[i];
          if (pb === nb) continue;
          if (
            pb.id !== nb.id ||
            pb.name !== nb.name ||
            pb.color !== nb.color ||
            pb.description !== nb.description
          ) {
            return false;
          }
        }
        continue;
      }
      if (prev[k] !== next[k]) return false;
    }
    return true;
  };

  const canCoalesceFlowEdit = (prev: ProcessFlow, next: ProcessFlow): boolean => {
    if (prev.steps.length !== next.steps.length) return false;
    if (
      prev.activeFlowVariantId !== next.activeFlowVariantId ||
      (prev.flowVariants?.length ?? 0) !== (next.flowVariants?.length ?? 0)
    ) {
      return false;
    }
    for (let i = 0; i < prev.steps.length; i++) {
      const ps = prev.steps[i];
      const ns = next.steps[i];
      if (ps === ns) continue;
      if (
        ps.id !== ns.id ||
        ps.enabled !== ns.enabled ||
        ps.type !== ns.type ||
        ps.blockId !== ns.blockId ||
        ps.side !== ns.side ||
        Boolean(ps.bookmarked) !== Boolean(ns.bookmarked) ||
        ps.activeVariantId !== ns.activeVariantId ||
        (ps.variants?.length ?? 0) !== (ns.variants?.length ?? 0) ||
        (ps.strip?.releaseRegions?.length ?? 0) !== (ns.strip?.releaseRegions?.length ?? 0) ||
        (ps.lithography?.windows?.length ?? 0) !== (ns.lithography?.windows?.length ?? 0)
      ) {
        return false;
      }
    }
    return true;
  };

  const buildUpdatedProjectForSubstrateFlow = useCallback(
    (
      prevProj: ProcessProject,
      targetSubstrateId: string,
      nextFlow: ProcessFlow
    ): ProcessProject => {
      const targetSub =
        prevProj.substrates.find((s) => s.id === targetSubstrateId) ||
        getActiveSubstrate(prevProj);
      const prevFlow = targetSub.flow;
      const sharedChanged =
        nextFlow.materials !== prevFlow.materials ||
        nextFlow.variables !== prevFlow.variables ||
        nextFlow.etchLibrary !== prevFlow.etchLibrary ||
        nextFlow.toolLibrary !== prevFlow.toolLibrary;
      const syncSingleTitle = prevProj.substrates.length === 1;
      const rawNextProj: ProcessProject = {
        ...prevProj,
        ...(syncSingleTitle ? { title: nextFlow.title } : {}),
        substrates: prevProj.substrates.map((s) =>
          s.id === targetSub.id ? { ...s, flow: nextFlow } : s
        ),
      };
      const resourceSynced = sharedChanged
        ? syncProjectSharedResources(rawNextProj, targetSub.id)
        : rawNextProj;
      return nextFlow.steps !== prevFlow.steps
        ? sanitizeProjectFlowVariants(resourceSynced)
        : resourceSynced;
    },
    []
  );

  const buildUpdatedProjectForActiveFlow = useCallback(
    (prevProj: ProcessProject, nextFlow: ProcessFlow): ProcessProject => {
      const activeSub = getActiveSubstrate(prevProj);
      return buildUpdatedProjectForSubstrateFlow(prevProj, activeSub.id, nextFlow);
    },
    [buildUpdatedProjectForSubstrateFlow]
  );

  const setFlowViewOnly = useCallback(
    (updater: ProcessFlow | ((prev: ProcessFlow) => ProcessFlow)) => {
      const prevProj = projectRef.current;
      const prevFlow = flowRef.current;
      const nextFlow =
        typeof updater === 'function' ? updater(prevFlow) : updater;
      if (nextFlow === prevFlow) return;
      const nextProj = buildUpdatedProjectForActiveFlow(prevProj, nextFlow);
      projectRef.current = nextProj;
      flowRef.current = getActiveSubstrate(nextProj).flow;
      setProjectRaw(nextProj);
    },
    [buildUpdatedProjectForActiveFlow]
  );

  const commitProject = useCallback(
    (
      updater: ProcessProject | ((prev: ProcessProject) => ProcessProject),
      coalesceKey: string | null = null
    ) => {
      const prevProj = projectRef.current;
      const nextProj =
        typeof updater === 'function' ? updater(prevProj) : updater;
      if (nextProj === prevProj) return;

      const now = Date.now();
      const shouldCoalesce =
        Boolean(coalesceKey) &&
        lastUndoCommitRef.current.coalesceKey === coalesceKey &&
        now - lastUndoCommitRef.current.time < 650;

      if (!shouldCoalesce) {
        undoStackRef.current.push({
          project: prevProj,
          activeSubstrateId: prevProj.activeSubstrateId,
          activeStepIndex: activeStepIndexRef.current,
        });
        if (undoStackRef.current.length > MAX_FLOW_HISTORY) {
          undoStackRef.current.shift();
        }
        lastUndoCommitRef.current = { time: now, coalesceKey };
      } else {
        lastUndoCommitRef.current.time = now;
      }

      if (redoStackRef.current.length > 0) {
        redoStackRef.current = [];
      }

      projectRef.current = nextProj;
      flowRef.current = getActiveSubstrate(nextProj).flow;
      setProjectRaw(nextProj);
      syncHistoryCounts();
    },
    [syncHistoryCounts]
  );

  const commitFlow = useCallback(
    (
      updater: ProcessFlow | ((prev: ProcessFlow) => ProcessFlow),
      coalesceKey: string | null = null
    ) => {
      const prevProj = projectRef.current;
      const prevFlow = flowRef.current;
      const nextFlow =
        typeof updater === 'function' ? updater(prevFlow) : updater;
      if (nextFlow === prevFlow) return;

      const nextProj = buildUpdatedProjectForActiveFlow(prevProj, nextFlow);
      if (isViewOnlyFlowChange(prevFlow, nextFlow)) {
        projectRef.current = nextProj;
        flowRef.current = getActiveSubstrate(nextProj).flow;
        setProjectRaw(nextProj);
        return;
      }

      const now = Date.now();
      const shouldCoalesce =
        Boolean(coalesceKey) &&
        lastUndoCommitRef.current.coalesceKey === coalesceKey &&
        now - lastUndoCommitRef.current.time < 650 &&
        canCoalesceFlowEdit(prevFlow, nextFlow);

      if (!shouldCoalesce) {
        undoStackRef.current.push({
          project: prevProj,
          activeSubstrateId: prevProj.activeSubstrateId,
          activeStepIndex: activeStepIndexRef.current,
        });
        if (undoStackRef.current.length > MAX_FLOW_HISTORY) {
          undoStackRef.current.shift();
        }
        lastUndoCommitRef.current = { time: now, coalesceKey };
      } else {
        lastUndoCommitRef.current.time = now;
      }

      if (redoStackRef.current.length > 0) {
        redoStackRef.current = [];
      }

      projectRef.current = nextProj;
      flowRef.current = getActiveSubstrate(nextProj).flow;
      setProjectRaw(nextProj);
      syncHistoryCounts();
    },
    [buildUpdatedProjectForActiveFlow, syncHistoryCounts]
  );

  const applyRestoredHistoryEntry = useCallback(
    (entry: FlowHistoryEntry) => {
      lastUndoCommitRef.current = { time: 0, coalesceKey: null };
      const restoredProj = {
        ...entry.project,
        activeSubstrateId: entry.activeSubstrateId || entry.project.activeSubstrateId,
      };
      const restoredFlow = getActiveSubstrate(restoredProj).flow;
      if (restoredFlow.id !== flowRef.current.id) {
        skipNextZResetRef.current = true;
      }
      projectRef.current = restoredProj;
      flowRef.current = restoredFlow;
      setProjectRaw(restoredProj);
      const clampedIdx =
        restoredFlow.steps.length === 0
          ? -1
          : Math.max(
              -1,
              Math.min(restoredFlow.steps.length - 1, entry.activeStepIndex)
            );
      setActiveStepIndex(clampedIdx);
      setIsPlaying(false);
      setHistoryRevision((r) => r + 1);
    },
    [setActiveStepIndex]
  );

  const handleUndoFlow = useCallback(() => {
    if (undoStackRef.current.length === 0) return;
    const target = undoStackRef.current.pop()!;
    redoStackRef.current.push({
      project: projectRef.current,
      activeSubstrateId: projectRef.current.activeSubstrateId,
      activeStepIndex: activeStepIndexRef.current,
    });
    if (redoStackRef.current.length > MAX_FLOW_HISTORY) {
      redoStackRef.current.shift();
    }
    applyRestoredHistoryEntry(target);
    syncHistoryCounts();
  }, [applyRestoredHistoryEntry, syncHistoryCounts]);

  const handleRedoFlow = useCallback(() => {
    if (redoStackRef.current.length === 0) return;
    const target = redoStackRef.current.pop()!;
    undoStackRef.current.push({
      project: projectRef.current,
      activeSubstrateId: projectRef.current.activeSubstrateId,
      activeStepIndex: activeStepIndexRef.current,
    });
    if (undoStackRef.current.length > MAX_FLOW_HISTORY) {
      undoStackRef.current.shift();
    }
    applyRestoredHistoryEntry(target);
    syncHistoryCounts();
  }, [applyRestoredHistoryEntry, syncHistoryCounts]);

  const applyZScalingFromFlow = useCallback((targetFlow: ProcessFlow) => {
    const savedZ = sanitizeZScalingSettings(targetFlow.zScaling);
    if (!savedZ) return;
    if (savedZ.zScale !== undefined) setZScale(savedZ.zScale);
    if (savedZ.zAspect1to1 !== undefined) setZAspect1to1(savedZ.zAspect1to1);
    if (savedZ.lockSharedYScale !== undefined) {
      setLockSharedYScale(savedZ.lockSharedYScale);
    }
    setPiecewiseZMode(savedZ.piecewiseMode ?? 'linear');
    if (savedZ.autoCompression !== undefined) {
      setPiecewiseAutoCompression(savedZ.autoCompression);
    }
    setPiecewiseCustomConfig(
      savedZ.customZConfig ?? { breakpointsNm: [], zoneGains: [1] }
    );
  }, []);

  const handleSelectSubstrate = useCallback(
    (targetSubstrateId: string, explicitStepIndex?: number) => {
      const curProj = projectRef.current;
      const targetSub = curProj.substrates.find((s) => s.id === targetSubstrateId);
      if (!targetSub) return;

      activeStepIndexBySubIdRef.current[curProj.activeSubstrateId] =
        activeStepIndexRef.current;

      const curZ = currentZScalingRef.current;
      const withSavedZ: ProcessProject = {
        ...curProj,
        activeSubstrateId: targetSubstrateId,
        substrates: curProj.substrates.map((s) =>
          s.id === curProj.activeSubstrateId
            ? { ...s, flow: { ...s.flow, zScaling: curZ } }
            : s
        ),
      };

      if (targetSub.flow.id !== flowRef.current.id) {
        skipNextZResetRef.current = true;
      }
      applyZScalingFromFlow(targetSub.flow);

      projectRef.current = withSavedZ;
      flowRef.current = targetSub.flow;
      setProjectRaw(withSavedZ);

      const savedIdx = activeStepIndexBySubIdRef.current[targetSubstrateId];
      const fallbackIdx = targetSub.flow.steps.length > 0 ? 0 : -1;
      const desiredIdx =
        explicitStepIndex !== undefined
          ? explicitStepIndex
          : savedIdx !== undefined
          ? savedIdx
          : fallbackIdx;
      const clampedIdx =
        targetSub.flow.steps.length === 0
          ? -1
          : Math.max(-1, Math.min(targetSub.flow.steps.length - 1, desiredIdx));
      setActiveStepIndex(clampedIdx);
      setIsPlaying(false);
      setSelectedInsetStepIndex(null);
      setHistoryRevision((r) => r + 1);
    },
    [applyZScalingFromFlow, setActiveStepIndex]
  );

  const handleAddSubstrate = useCallback(
    (opts?: {
      name?: string;
      role?: SubstrateRole;
      cloneFromSubstrateId?: string;
      linkFromActiveBonding?: boolean;
    }) => {
      const curProj = projectRef.current;
      const prevActiveId = curProj.activeSubstrateId;
      activeStepIndexBySubIdRef.current[prevActiveId] = activeStepIndexRef.current;

      const projWithZ: ProcessProject = {
        ...curProj,
        substrates: curProj.substrates.map((s) =>
          s.id === prevActiveId
            ? { ...s, flow: { ...s.flow, zScaling: currentZScalingRef.current } }
            : s
        ),
      };

      const { project: addedProj, newSubstrate } = addSubstrateToProject(
        projWithZ,
        {
          ...opts,
          defaultSubstrateWidthNm: appSettings.defaultSubstrateWidthNm,
          defaultSubstrateThicknessNm: appSettings.defaultSubstrateThicknessNm,
          defaultWaferDiameterMm: appSettings.defaultWaferDiameterMm,
        }
      );

      let finalProj = addedProj;
      if (opts?.linkFromActiveBonding) {
        const curStepIdx = activeStepIndexRef.current;
        const prevSub = addedProj.substrates.find((s) => s.id === prevActiveId);
        const curStep = curStepIdx >= 0 ? prevSub?.flow.steps[curStepIdx] : undefined;
        if (prevSub && curStep && curStep.type === 'bonding') {
          const updatedStep: ProcessStep = {
            ...curStep,
            bonding: {
              ...(curStep.bonding || {
                sourceType: 'project-substrate',
                bondingMethod: 'fusion',
                incomingFace: 'front',
              }),
              sourceType: 'project-substrate',
              sourceSubstrateId: newSubstrate.id,
              sourceUpToStepId: undefined,
            },
          };
          finalProj = {
            ...addedProj,
            substrates: addedProj.substrates.map((s) =>
              s.id === prevActiveId
                ? {
                    ...s,
                    flow: {
                      ...s.flow,
                      steps: s.flow.steps.map((st, idx) =>
                        idx === curStepIdx ? updatedStep : st
                      ),
                    },
                  }
                : s
            ),
          };
        }
      }

      if (newSubstrate.flow.id !== flowRef.current.id) {
        skipNextZResetRef.current = true;
      }
      commitProject(finalProj);
      const nextStepIdx = newSubstrate.flow.steps.length > 0 ? 0 : -1;
      setActiveStepIndex(nextStepIdx);
      setIsPlaying(false);
      setSelectedInsetStepIndex(null);
      setHistoryRevision((r) => r + 1);
    },
    [
      commitProject,
      setActiveStepIndex,
      appSettings.defaultSubstrateWidthNm,
      appSettings.defaultSubstrateThicknessNm,
      appSettings.defaultWaferDiameterMm,
    ]
  );

  const handleRenameSubstrate = useCallback(
    (substrateId: string, patch: { name?: string; role?: SubstrateRole; color?: string }) => {
      commitProject(
        (prev) => renameSubstrateInProject(prev, substrateId, patch),
        `sub-rename:${substrateId}`
      );
    },
    [commitProject]
  );

  const handleRenameProject = useCallback(
    (title: string) => {
      const trimmed = title.trim();
      if (!trimmed) return;
      commitProject((prev) => {
        const prevProjTitle = prev.title.trim();
        const shouldSyncSingleWafer =
          prev.substrates.length === 1 &&
          (prev.substrates[0].name.trim() === prevProjTitle ||
            prev.substrates[0].flow.title.trim() === prevProjTitle);
        return {
          ...prev,
          title: trimmed,
          ...(shouldSyncSingleWafer
            ? {
                substrates: prev.substrates.map((s) => ({
                  ...s,
                  name: trimmed,
                  flow: { ...s.flow, title: trimmed },
                })),
              }
            : {}),
        };
      }, 'project-title');
    },
    [commitProject]
  );

  const handleDeleteSubstrate = useCallback(
    (substrateId: string) => {
      const curProj = projectRef.current;
      if (curProj.substrates.length <= 1) return;
      const nextProj = removeSubstrateFromProject(curProj, substrateId);
      const nextActiveSub = getActiveSubstrate(nextProj);
      if (nextActiveSub.flow.id !== flowRef.current.id) {
        skipNextZResetRef.current = true;
      }
      commitProject(nextProj);
      const nextStepIdx =
        nextActiveSub.flow.steps.length === 0
          ? -1
          : Math.max(
              -1,
              Math.min(
                nextActiveSub.flow.steps.length - 1,
                activeStepIndexBySubIdRef.current[nextActiveSub.id] ?? 0
              )
            );
      setActiveStepIndex(nextStepIdx);
      setIsPlaying(false);
      setSelectedInsetStepIndex(null);
      setHistoryRevision((r) => r + 1);
    },
    [commitProject, setActiveStepIndex]
  );

  // Handlers
  const handleUpdateFlow = (updatedFlow: ProcessFlow) => {
    if (isViewOnlyFlowChange(flowRef.current, updatedFlow)) {
      setFlowViewOnly(updatedFlow);
      return;
    }
    commitFlow(resolveFlowParameters(updatedFlow));
  };

  const handleUpdateSubstrateFlow = useCallback(
    (substrateId: string, updatedFlow: ProcessFlow) => {
      const prevProj = projectRef.current;
      if (substrateId === prevProj.activeSubstrateId) {
        handleUpdateFlow(updatedFlow);
        return;
      }
      const targetSub = prevProj.substrates.find((s) => s.id === substrateId);
      if (!targetSub) return;
      const viewOnly = isViewOnlyFlowChange(targetSub.flow, updatedFlow);
      const nextFlow = viewOnly ? updatedFlow : resolveFlowParameters(updatedFlow);
      if (viewOnly) {
        const nextProj = buildUpdatedProjectForSubstrateFlow(
          prevProj,
          substrateId,
          nextFlow
        );
        projectRef.current = nextProj;
        flowRef.current = getActiveSubstrate(nextProj).flow;
        setProjectRaw(nextProj);
        return;
      }
      commitProject((curProj) =>
        buildUpdatedProjectForSubstrateFlow(curProj, substrateId, nextFlow)
      );
    },
    [buildUpdatedProjectForSubstrateFlow, commitProject]
  );

  const handleCreateVariable = (
    name: string,
    value: number,
    unit: VariableUnit,
    description?: string
  ) => {
    commitFlow((prev) =>
      resolveFlowParameters({
        ...prev,
        variables: [
          ...(prev.variables || []),
          {
            id: `var_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name,
            value,
            unit,
            description,
          },
        ],
      })
    );
  };

  const applyStepUpdateToFlow = (
    baseFlow: ProcessFlow,
    stepIdx: number,
    updatedStep: ProcessStep,
    preserveOldBlockIdForReassign: boolean
  ): ProcessFlow => {
    const prevStep = baseFlow.steps[stepIdx];
    const blockChanged = prevStep && updatedStep.blockId !== prevStep.blockId;
    const syncedPatchedStep = syncActiveVariantSnapshot(
      preserveOldBlockIdForReassign && blockChanged
        ? { ...updatedStep, blockId: prevStep.blockId }
        : updatedStep
    );
    const updatedSteps = baseFlow.steps.map((s, idx) =>
      idx === stepIdx ? syncedPatchedStep : s
    );
    let updatedFlow: ProcessFlow = { ...baseFlow, steps: updatedSteps };
    if (updatedStep.type === 'lithography') {
      if (prevStep && prevStep.type !== 'lithography') {
        const validUnclaimedMask = updatedStep.lithography?.maskId
          ? (updatedFlow.masks || []).find(
              (m) =>
                m.id === updatedStep.lithography?.maskId &&
                (!m.assignedStepId || m.assignedStepId === updatedStep.id)
            )
          : undefined;
        updatedFlow = validUnclaimedMask
          ? syncStepWindowsToMask(updatedFlow, syncedPatchedStep)
          : attachNewMaskToLithoStep(updatedFlow, syncedPatchedStep.id);
      } else {
        updatedFlow = syncStepWindowsToMask(updatedFlow, syncedPatchedStep);
      }
    } else if (prevStep && prevStep.type === 'lithography' && updatedFlow.masks) {
      updatedFlow = {
        ...updatedFlow,
        masks: updatedFlow.masks.map((m) =>
          m.assignedStepId === updatedStep.id
            ? { ...m, assignedStepId: undefined, assignedVariantId: undefined }
            : m
        ),
      };
    }

    if (preserveOldBlockIdForReassign && blockChanged) {
      updatedFlow = assignStepToBlock(updatedFlow, updatedStep.id, updatedStep.blockId || null);
    }

    return resolveFlowParameters(updatedFlow);
  };

  const handleUpdateStep = (updatedStep: ProcessStep) => {
    const curIdx = activeStepIndexRef.current;
    if (curIdx < 0) return;
    const curFlow = flowRef.current;
    const prevStep = curFlow.steps[curIdx];
    const blockChanged = prevStep && updatedStep.blockId !== prevStep.blockId;

    if (blockChanged) {
      const updatedFlow = applyStepUpdateToFlow(curFlow, curIdx, updatedStep, true);
      const newIdx = updatedFlow.steps.findIndex((s) => s.id === updatedStep.id);
      commitFlow(updatedFlow);
      if (newIdx >= 0 && newIdx !== curIdx) {
        setActiveStepIndex(newIdx);
      }
      return;
    }

    commitFlow(
      (prev) => {
        const idx = prev.steps.findIndex((s) => s.id === updatedStep.id);
        const targetIdx = idx >= 0 ? idx : activeStepIndexRef.current;
        if (targetIdx < 0 || targetIdx >= prev.steps.length) return prev;
        return applyStepUpdateToFlow(prev, targetIdx, updatedStep, false);
      },
      `step-edit:${updatedStep.id}`
    );
  };

  const handleUpdateTitle = (title: string) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    commitProject((prev) => {
      const activeSub = getActiveSubstrate(prev);
      const shouldSyncProjectTitle =
        prev.substrates.length <= 1 ||
        prev.title.trim() === activeSub.flow.title.trim() ||
        prev.title.trim() === activeSub.name.trim();
      return {
        ...prev,
        ...(shouldSyncProjectTitle ? { title: trimmed } : {}),
        substrates: prev.substrates.map((s) =>
          s.id === activeSub.id
            ? {
                ...s,
                name: trimmed,
                flow: { ...s.flow, title: trimmed },
              }
            : s
        ),
      };
    }, 'flow-title');
  };

  const handleUpdateDescription = (description: string) => {
    commitFlow((prev) => ({ ...prev, description }), 'flow-description');
  };

  const handleTogglePickReleaseMode = () => {
    if (!isSacrificialReleaseStep || !activeStep) {
      setPickReleaseMode(false);
      return;
    }
    if (!pickReleaseMode) {
      if (activeStep.strip?.releaseScope !== 'regions') {
        handleUpdateStep({
          ...activeStep,
          strip: {
            ...(activeStep.strip || {
              stripType: 'sacrificial-release',
              solvent: 'HF Vapor / BOE',
              targetMaterialId: 'mat_sio2_thermal',
            }),
            stripType: 'sacrificial-release',
            releaseScope: 'regions',
            releaseRegions: activeStep.strip?.releaseRegions ?? [],
          },
        });
      }
      if (isCompactViewport()) {
        setRightSidebarOpen(false);
        setLeftSidebarOpen(false);
      }
      setPickReleaseMode(true);
    } else {
      setPickReleaseMode(false);
    }
  };

  const handleAddReleaseRegion = (region: {
    xStart: number;
    xEnd: number;
    yMin?: number;
    yMax?: number;
  }) => {
    if (!activeStep || activeStep.type !== 'strip') return;
    const prevStrip = activeStep.strip || {
      stripType: 'sacrificial-release' as const,
      solvent: 'HF Vapor / BOE',
      targetMaterialId: 'mat_sio2_thermal',
    };
    const xLo = Math.max(
      0,
      Math.min(flow.substrateWidth, Math.round(Math.min(region.xStart, region.xEnd)))
    );
    const xHi = Math.max(
      0,
      Math.min(flow.substrateWidth, Math.round(Math.max(region.xStart, region.xEnd)))
    );
    if (xHi - xLo < 5) return;
    const nextRegion: SacrificialReleaseRegion = {
      id: `rel_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      xStart: xLo,
      xEnd: xHi,
      ...(region.yMin !== undefined && region.yMax !== undefined
        ? {
            yMin: Math.round(Math.min(region.yMin, region.yMax)),
            yMax: Math.round(Math.max(region.yMin, region.yMax)),
          }
        : {}),
    };
    handleUpdateStep({
      ...activeStep,
      strip: {
        ...prevStrip,
        stripType: 'sacrificial-release',
        releaseScope: 'regions',
        releaseRegions: [...(prevStrip.releaseRegions || []), nextRegion],
      },
    });
  };

  const handleUpdateReleaseRegion = (
    regionId: string,
    patch: {
      xStart: number;
      xEnd: number;
      yMin?: number;
      yMax?: number;
    }
  ) => {
    if (!activeStep || activeStep.type !== 'strip' || !activeStep.strip) return;
    const xLo = Math.max(
      0,
      Math.min(flow.substrateWidth, Math.round(Math.min(patch.xStart, patch.xEnd)))
    );
    const xHi = Math.max(
      0,
      Math.min(flow.substrateWidth, Math.round(Math.max(patch.xStart, patch.xEnd)))
    );
    if (xHi - xLo < 5) return;
    const hasZ = patch.yMin !== undefined && patch.yMax !== undefined;
    const yLo = hasZ ? Math.round(Math.min(patch.yMin!, patch.yMax!)) : undefined;
    const yHi = hasZ ? Math.round(Math.max(patch.yMin!, patch.yMax!)) : undefined;

    handleUpdateStep({
      ...activeStep,
      strip: {
        ...activeStep.strip,
        releaseRegions: (activeStep.strip.releaseRegions || []).map((r) =>
          r.id === regionId
            ? {
                ...r,
                xStart: xLo,
                xEnd: xHi,
                yMin: yLo,
                yMax: yHi,
              }
            : r
        ),
      },
    });
  };

  const handleRemoveReleaseRegion = (regionId: string) => {
    if (!activeStep || activeStep.type !== 'strip' || !activeStep.strip) return;
    handleUpdateStep({
      ...activeStep,
      strip: {
        ...activeStep.strip,
        releaseRegions: (activeStep.strip.releaseRegions || []).filter((r) => r.id !== regionId),
      },
    });
  };

  const handleClearReleaseRegions = () => {
    if (!activeStep || activeStep.type !== 'strip' || !activeStep.strip) return;
    handleUpdateStep({
      ...activeStep,
      strip: {
        ...activeStep.strip,
        releaseRegions: [],
      },
    });
  };

  const allEtchRecipes = useMemo(
    () => getEtchRecipes(flow.etchLibrary),
    [flow.etchLibrary]
  );

  const allTools = useMemo(
    () => getCleanroomTools(flow.toolLibrary),
    [flow.toolLibrary]
  );

  const handleSelectPreset = (preset: ProcessFlow) => {
    const withLibraries: ProcessFlow = {
      ...preset,
      ...(flow.etchLibrary?.length ? { etchLibrary: flow.etchLibrary } : {}),
      ...(flow.toolLibrary?.length ? { toolLibrary: flow.toolLibrary } : {}),
    };
    const nextProject = wrapFlowAsProject(withLibraries);
    activeStepIndexBySubIdRef.current = {
      [nextProject.activeSubstrateId]: preset.steps.length > 0 ? 0 : -1,
    };
    commitProject(nextProject);
    setActiveStepIndex(preset.steps.length > 0 ? 0 : -1);
    setSelectedInsetStepIndex(null);
    setSaveSession({ omitGds: false, exportScope: 'project' });
    setIsPlaying(false);
    setShowPresets(false);
    setShowPresetLibrary(false);
  };

  const handleInsertPresetModule = (
    preset: ModulePreset,
    options: {
      customName: string;
      customColor: string;
      placement: 'end' | 'after-selected';
    }
  ) => {
    const curFlow = flowRef.current;
    const curIdx = activeStepIndexRef.current;
    const { flow: nextFlow, firstStepIndex } = insertPresetModuleIntoFlow(curFlow, preset, {
      customName: options.customName,
      customColor: options.customColor,
      placement: options.placement,
      afterStepIndex: curIdx,
    });
    commitFlow(nextFlow);
    if (firstStepIndex >= 0) {
      setActiveStepIndex(firstStepIndex);
      setIsPlaying(false);
    }
  };

  const handleUpdateMaterials = (updatedMats: Material[]) => {
    commitFlow((prev) => ({ ...prev, materials: updatedMats }));
  };

  const handleUpdateEtchRecipes = (updatedCustom: EtchRecipe[]) => {
    try {
      localStorage.setItem('microflow_custom_etch_recipes', JSON.stringify(updatedCustom));
    } catch {
      // ignore
    }
    commitFlow((prev) => ({ ...prev, etchLibrary: updatedCustom }));
  };

  const handleUpdateTools = (updatedCustom: CleanroomTool[]) => {
    try {
      localStorage.setItem('microflow_custom_tools', JSON.stringify(updatedCustom));
    } catch {
      // ignore
    }
    commitFlow((prev) => ({ ...prev, toolLibrary: updatedCustom }));
  };

  const handleApplyToolToStep = (tool: CleanroomTool, syncSubMechanism?: boolean) => {
    if (!activeStep) return;
    const nextToolRecipe = buildToolRecipeFromTool(tool, activeStep.toolRecipe);
    const patch: Partial<ProcessStep> = {
      toolRecipe: nextToolRecipe,
    };

    if (syncSubMechanism) {
      const cap = tool.capabilities.find((c) => c.mechanism === activeStep.type);
      const firstSub = cap?.subMechanisms?.[0];
      if (firstSub) {
        if (activeStep.type === 'deposition' && activeStep.deposition) {
          const nextMethod = firstSub as NonNullable<ProcessStep['deposition']>['method'];
          const wasPlating =
            activeStep.deposition.method === 'Electroplating' ||
            activeStep.deposition.method === 'Electroless Plating';
          const isNextPlating =
            nextMethod === 'Electroplating' ||
            nextMethod === 'Electroless Plating';
          if (
            isBothSidesDepositionMethod(nextMethod) &&
            !isBothSidesDepositionMethod(activeStep.deposition.method)
          ) {
            patch.side = 'both';
          }
          const isNextConformalMethod =
            nextMethod === 'ALD' ||
            nextMethod === 'LPCVD' ||
            nextMethod === 'Thermal Oxidation';
          patch.deposition = {
            ...activeStep.deposition,
            method: nextMethod,
            ...(isNextPlating && !wasPlating
              ? {
                  depositionType:
                    nextMethod === 'Electroplating' ? 'bottom-up' : 'conformal',
                  platingSelective: activeStep.deposition.platingSelective ?? true,
                  platingSeedScope:
                    activeStep.deposition.platingSeedScope ?? 'conductive',
                }
              : isNextConformalMethod && activeStep.deposition.method !== nextMethod
              ? {
                  depositionType: 'conformal' as const,
                }
              : {}),
          };
        } else if (activeStep.type === 'etch' && activeStep.etch) {
          const nextEtchType = firstSub as NonNullable<ProcessStep['etch']>['etchType'];
          const wasWet = isWetEtchType(activeStep.etch.etchType);
          const isNextWet = isWetEtchType(nextEtchType);
          if (isNextWet && !wasWet) {
            patch.side = 'both';
          }
          patch.etch = {
            ...activeStep.etch,
            etchType: nextEtchType,
            ...(isNextWet ? { edgeRingEnabled: false } : {}),
          };
        } else if (activeStep.type === 'lithography' && activeStep.lithography) {
          if (['spin-coat', 'lor-bilayer', 'dry-film'].includes(firstSub)) {
            patch.lithography = {
              ...activeStep.lithography,
              coatMethod: firstSub as NonNullable<ProcessStep['lithography']>['coatMethod'],
            };
          } else {
            patch.lithography = {
              ...activeStep.lithography,
              exposureMethod: firstSub as NonNullable<ProcessStep['lithography']>['exposureMethod'],
            };
          }
        } else if (activeStep.type === 'strip' && activeStep.strip) {
          const nextStripType = firstSub as NonNullable<ProcessStep['strip']>['stripType'];
          patch.strip = {
            ...activeStep.strip,
            stripType: nextStripType,
          };
          if (isDefaultStripActionTitle(activeStep.title)) {
            patch.title = getStripActionTitle(nextStripType);
          }
        } else if (activeStep.type === 'cmp' && activeStep.cmp) {
          patch.cmp = {
            ...activeStep.cmp,
            operation: firstSub as NonNullable<ProcessStep['cmp']>['operation'],
          };
        } else if (activeStep.type === 'bonding' && activeStep.bonding) {
          patch.bonding = {
            ...activeStep.bonding,
            bondingMethod: firstSub as NonNullable<ProcessStep['bonding']>['bondingMethod'],
          };
        } else if (activeStep.type === 'dicing' && activeStep.dicing) {
          patch.dicing = {
            ...activeStep.dicing,
            method: firstSub as NonNullable<ProcessStep['dicing']>['method'],
          };
        } else if (activeStep.type === 'tape-frame' && activeStep.tapeFrame) {
          patch.tapeFrame = {
            ...activeStep.tapeFrame,
            action: firstSub as NonNullable<ProcessStep['tapeFrame']>['action'],
          };
        }
      }
    }

    handleUpdateStep({
      ...activeStep,
      ...patch,
    });
  };

  const handleApplyEtchRecipeToStep = (
    recipe: EtchRecipe,
    rateMode: 'manual' | 'time-rate',
    etchTimeSec: number
  ) => {
    if (!activeStep || activeStep.type !== 'etch') return;
    const targetMatId = activeStep.etch?.targetMaterialId || 'all';
    const isSameRecipe = activeStep.etch?.etchRecipeId === recipe.id;
    const nextRefMatId =
      isSameRecipe ? activeStep.etch?.referenceMaterialId : undefined;
    const refMatId =
      nextRefMatId || (targetMatId !== 'all' ? targetMatId : recipe.primaryMaterialId);
    const refRate = getEtchRateNmMin(recipe, refMatId);
    const derivedDepth =
      rateMode === 'time-rate' && refRate > 0
        ? Math.max(5, Math.round((refRate * etchTimeSec) / 60))
        : activeStep.etch?.depth ?? activeStep.thickness ?? 300;

    const nextToolName = recipe.toolName || activeStep.toolRecipe?.toolName || '';
    const matchedTool = recipe.toolName
      ? allTools.find(
          (t) =>
            (t.name.toLowerCase() === recipe.toolName!.toLowerCase() ||
              t.defaultRecipe?.toolName?.toLowerCase() === recipe.toolName!.toLowerCase()) &&
            t.capabilities.some((c) => c.mechanism === 'etch')
        )
      : undefined;
    const nextToolId = matchedTool
      ? matchedTool.id
      : recipe.toolName
      ? undefined
      : activeStep.toolRecipe?.toolId;

    const wasWet = isWetEtchType(activeStep.etch?.etchType);
    const isNextWet = isWetEtchType(recipe.etchType);

    handleUpdateStep({
      ...activeStep,
      ...(isNextWet && !wasWet ? { side: 'both' as const } : {}),
      thickness: derivedDepth,
      etch: {
        ...(activeStep.etch || {
          etchType: recipe.etchType,
          depth: derivedDepth,
          targetMaterialId: 'all',
          isotropy: recipe.isotropy,
          sidewallAngle: recipe.sidewallAngle,
        }),
        etchRecipeId: recipe.id,
        referenceMaterialId: nextRefMatId,
        etchType: recipe.etchType,
        isotropy: recipe.isotropy,
        sidewallAngle: recipe.sidewallAngle,
        scallopEffect: recipe.scallopEffect ?? (recipe.etchType === 'drie-bosch'),
        scallopDepth: recipe.scallopDepth ?? activeStep.etch?.scallopDepth,
        scallopPitch: recipe.scallopPitch ?? activeStep.etch?.scallopPitch,
        oxideNotchEffect: recipe.oxideNotchEffect ?? activeStep.etch?.oxideNotchEffect,
        oxideNotchWidth: recipe.oxideNotchWidth ?? activeStep.etch?.oxideNotchWidth,
        oxideNotchHeight: recipe.oxideNotchHeight ?? activeStep.etch?.oxideNotchHeight,
        ardeEnabled: recipe.ardeEnabled ?? activeStep.etch?.ardeEnabled,
        ardeStrength: recipe.ardeStrength ?? activeStep.etch?.ardeStrength,
        rateMode,
        etchTimeSec,
        depth: derivedDepth,
        ...(isNextWet ? { edgeRingEnabled: false } : {}),
      },
      toolRecipe: {
        ...(activeStep.toolRecipe || {
          toolName: '',
          gases: '',
          power: '',
          pressure: '',
          temperature: '',
          duration: '',
        }),
        toolId: nextToolId,
        toolName: nextToolName,
        gases: recipe.gases || recipe.chemistry,
        power: recipe.power || '',
        pressure: recipe.pressure || '',
        temperature: recipe.temperature || '',
        duration: formatDurationCompact(etchTimeSec),
        targetRate: refRate > 0 ? formatEtchRate(refRate, thicknessUnit) : '',
      },
    });
  };

  useEffect(() => {
    return () => {
      if (saveFeedbackTimerRef.current !== null) {
        window.clearTimeout(saveFeedbackTimerRef.current);
      }
    };
  }, []);

  const triggerSaveFeedback = (label: string = 'Saved') => {
    setSaveFeedback(label);
    if (saveFeedbackTimerRef.current !== null) {
      window.clearTimeout(saveFeedbackTimerRef.current);
    }
    saveFeedbackTimerRef.current = window.setTimeout(() => {
      setSaveFeedback(null);
      saveFeedbackTimerRef.current = null;
    }, 2200);
  };

  const handleSaveProcess = async () => {
    const exportScope = saveSession.exportScope || 'project';
    const targetFilename =
      saveSession.filename ||
      buildDefaultProcessFilename(
        getExportTargetTitle(projectWithZScaling, exportScope),
        saveSession.omitGds
      );
    const result = await saveProcessDirect(projectWithZScaling, {
      omitGds: saveSession.omitGds,
      filename: targetFilename,
      fileHandle: saveSession.fileHandle,
      exportScope,
    });
    setSaveSession({
      filename: result.filename,
      omitGds: saveSession.omitGds,
      fileHandle: result.fileHandle,
      exportScope,
    });
    triggerSaveFeedback('Saved');
  };

  const handleSaveAsProcess = () => {
    setShowExportProcess(true);
  };

  const handleExportCsv = () => {
    downloadProcessFlowCsv(flow);
  };

  const handleImportJson = (newFlow: ProcessFlow) => {
    // ensure substrateLayers exists
    if (!newFlow.substrateLayers || newFlow.substrateLayers.length === 0) {
      newFlow.substrateLayers = [
        {
          id: 'sub_default',
          name: 'Silicon <100> Substrate',
          materialId: newFlow.substrateMaterialId || 'mat_si_sub',
          thickness: newFlow.substrateThickness || 3000,
        },
      ];
    }
    const savedZ = sanitizeZScalingSettings(newFlow.zScaling);
    if (savedZ) {
      if (newFlow.id !== flow.id) {
        skipNextZResetRef.current = true;
      }
      applyZScalingFromFlow(newFlow);
    }
    const wrapped = wrapFlowAsProject(newFlow);
    activeStepIndexBySubIdRef.current = {
      [wrapped.activeSubstrateId]: newFlow.steps.length > 0 ? 0 : -1,
    };
    commitProject(wrapped);
    setActiveStepIndex(newFlow.steps.length > 0 ? 0 : -1);
    setSelectedInsetStepIndex(null);
  };

  const handleLoadProcessFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      const text = String(event.target?.result || '');
      const parsed = parseAndNormalizeProcessFile(text, file.name);
      setLoadProcessModal({
        open: true,
        flow: parsed.flow ?? null,
        project: parsed.project ?? null,
        filename: file.name,
        fileSizeBytes: file.size,
        error: parsed.error ?? null,
      });
    };
    reader.onerror = () => {
      setLoadProcessModal({
        open: true,
        flow: null,
        project: null,
        filename: file.name,
        fileSizeBytes: file.size,
        error: `Failed to read "${file.name}".`,
      });
    };
    reader.readAsText(file);
  };

  const handleConfirmLoadProcess = (loadedFlow: ProcessFlow, filename?: string) => {
    handleImportJson(loadedFlow);
    setIsPlaying(false);
    setSaveSession({
      filename: filename ? normalizeProcessJsonFilename(filename) : undefined,
      omitGds: false,
      fileHandle: undefined,
      exportScope: 'project',
    });
    setLoadProcessModal({ open: false, flow: null, project: null });
  };

  const handleConfirmLoadProject = (
    loadedProject: ProcessProject,
    filename?: string
  ) => {
    const activeLoaded = getActiveSubstrate(loadedProject).flow;
    if (activeLoaded.id !== flowRef.current.id) {
      skipNextZResetRef.current = true;
    }
    applyZScalingFromFlow(activeLoaded);
    activeStepIndexBySubIdRef.current = {
      [loadedProject.activeSubstrateId]: activeLoaded.steps.length > 0 ? 0 : -1,
    };
    commitProject(loadedProject);
    setActiveStepIndex(activeLoaded.steps.length > 0 ? 0 : -1);
    setSelectedInsetStepIndex(null);
    setIsPlaying(false);
    setSaveSession({
      filename: filename ? normalizeProcessJsonFilename(filename) : undefined,
      omitGds: false,
      fileHandle: undefined,
      exportScope: 'project',
    });
    setLoadProcessModal({ open: false, flow: null, project: null });
  };

  const isCompactViewport = () =>
    typeof window !== 'undefined' && window.innerWidth < 1024;

  const handleToggleLeftSidebar = () => {
    setLeftSidebarOpen((prev) => {
      const next = !prev;
      if (next && isCompactViewport()) setRightSidebarOpen(false);
      return next;
    });
  };

  const handleToggleRightSidebar = () => {
    setRightSidebarOpen((prev) => {
      const next = !prev;
      if (next && isCompactViewport()) setLeftSidebarOpen(false);
      return next;
    });
  };

  // Global Keyboard Shortcuts for Process Flow / Steps Undo (Ctrl/Cmd+Z) & Redo (Ctrl/Cmd+Y, Ctrl/Cmd+Shift+Z)
  useEffect(() => {
    const isTextEditingTarget = (target: EventTarget | null): boolean => {
      const el = target as HTMLElement | null;
      if (!el) return false;
      if (el.isContentEditable) return true;
      const tag = el.tagName;
      if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (tag === 'INPUT') {
        const inputType = ((el as HTMLInputElement).type || 'text').toLowerCase();
        if (
          inputType === 'range' ||
          inputType === 'checkbox' ||
          inputType === 'radio' ||
          inputType === 'color' ||
          inputType === 'button' ||
          inputType === 'submit' ||
          inputType === 'reset' ||
          inputType === 'file'
        ) {
          return false;
        }
        return true;
      }
      return false;
    };

    const hasVisibleOverlay = (): boolean => {
      const overlays = document.querySelectorAll('.fixed.inset-0');
      for (let i = 0; i < overlays.length; i++) {
        const el = overlays[i];
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) return true;
      }
      return false;
    };

    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;

      const keyLower = e.key.toLowerCase();
      const isUndo = keyLower === 'z' && !e.shiftKey;
      const isRedo = (keyLower === 'z' && e.shiftKey) || (keyLower === 'y' && !e.shiftKey);
      if (!isUndo && !isRedo) return;

      if (
        isTextEditingTarget(e.target) ||
        isTextEditingTarget(document.activeElement)
      ) {
        return;
      }

      if (
        showPresets ||
        showPresetLibrary ||
        importFlowModal.open ||
        showMaterials ||
        showEtchLibrary ||
        showToolLibrary ||
        showMaskLevels ||
        showVariables ||
        showVariantManager ||
        showPropertiesManager ||
        showSpecManager ||
        showEdgeSimulator ||
        showRunSheet ||
        showMultiStep ||
        showBatchExport ||
        showDocExport ||
        showExportProcess ||
        loadProcessModal.open ||
        showSettings ||
        showAbout ||
        helpModal.open ||
        hasVisibleOverlay()
      ) {
        return;
      }

      // When inline Photomask Track drawer is open on a lithography step, yield Ctrl+Z/Y to MaskEditor
      if (
        !isFocusFullscreen &&
        isMaskTrackOpen &&
        activeStep?.type === 'lithography'
      ) {
        return;
      }

      if (isUndo) {
        if (undoStackRef.current.length === 0) return;
        e.preventDefault();
        handleUndoFlow();
      } else if (isRedo) {
        if (redoStackRef.current.length === 0) return;
        e.preventDefault();
        handleRedoFlow();
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [
    handleUndoFlow,
    handleRedoFlow,
    showPresets,
    showPresetLibrary,
    importFlowModal.open,
    showMaterials,
    showEtchLibrary,
    showToolLibrary,
    showMaskLevels,
    showVariables,
    showVariantManager,
    showPropertiesManager,
    showSpecManager,
    showEdgeSimulator,
    showRunSheet,
    showMultiStep,
    showBatchExport,
    showDocExport,
    showExportProcess,
    loadProcessModal.open,
    showSettings,
    showAbout,
    helpModal.open,
    isFocusFullscreen,
    isMaskTrackOpen,
    activeStep?.type,
  ]);

  return (
    <div
      style={{ backgroundColor: effectiveAppBg }}
      className="flex flex-col h-dvh w-screen overflow-hidden text-slate-100 font-sans"
    >
      {/* Top Application Header (hidden in Focus Full Screen fallback mode) */}
      {!isFocusFullscreen && (
        <Header
          thicknessUnit={thicknessUnit}
          onChangeThicknessUnit={setThicknessUnit}
          onOpenPresets={() => setShowPresets(true)}
          onOpenPresetLibrary={() => setShowPresetLibrary(true)}
          onOpenMaterials={() => setShowMaterials(true)}
          onOpenEtchLibrary={() => setShowEtchLibrary(true)}
          onOpenToolLibrary={() => setShowToolLibrary(true)}
          onOpenMaskLevels={() => {
            setFocusMaskId(undefined);
            setShowMaskLevels(true);
          }}
          onOpenVariables={() => setShowVariables(true)}
          variableCount={flow.variables?.length || 0}
          onOpenVariantManager={() => setShowVariantManager(true)}
          variantStepCount={project.substrates.reduce(
            (sum, sub) =>
              sum + sub.flow.steps.filter((s) => s.variants && s.variants.length > 1).length,
            0
          )}
          onOpenPropertiesManager={() => setShowPropertiesManager(true)}
          onOpenSpecManager={() => setShowSpecManager(true)}
          specCount={project.specifications?.length ?? flow.specifications?.length ?? 0}
          onOpenEdgeSimulator={() => setShowEdgeSimulator(true)}
          onOpenRunSheet={() => setShowRunSheet(true)}
          onOpenMultiStepView={() => setShowMultiStep(true)}
          onOpenBatchExport={() => setShowBatchExport(true)}
          onOpenDocExport={() => setShowDocExport(true)}
          onOpenAbout={() => setShowAbout(true)}
          onOpenSettings={() => setShowSettings(true)}
          onSaveProcess={handleSaveProcess}
          onSaveAsProcess={handleSaveAsProcess}
          onExportCsv={handleExportCsv}
          onLoadProcessFile={handleLoadProcessFile}
          saveFeedback={saveFeedback}
          savedFilename={saveSession.filename}
          leftSidebarOpen={leftSidebarOpen}
          onToggleLeftSidebar={handleToggleLeftSidebar}
          rightSidebarOpen={rightSidebarOpen}
          onToggleRightSidebar={handleToggleRightSidebar}
          isFullScreen={isFullScreenDisplay}
          onToggleFullScreen={handleToggleFullScreenDisplay}
          onOpenImportFlow={(mode) =>
            setImportFlowModal({
              open: true,
              initialMode: mode || 'steps-and-masks',
            })
          }
          onOpenHelp={() => openHelp('overview')}
          canUndo={historyCounts.undo > 0}
          canRedo={historyCounts.redo > 0}
          onUndo={handleUndoFlow}
          onRedo={handleRedoFlow}
        />
      )}

      {/* Main 3-Column CAD Workspace (Drawers on <1024px mobile/tablet, Docked Columns on lg+) */}
      <div className="flex-1 flex overflow-hidden relative min-h-0">
        {isFocusFullscreen && (
          <button
            type="button"
            onClick={() => setIsFocusFullscreen(false)}
            className="fixed bottom-4 left-4 z-50 flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900/95 hover:bg-slate-800 border border-sky-500/50 text-sky-200 text-xs font-semibold shadow-2xl backdrop-blur-md transition-colors"
            title="Exit Full Screen Display Mode (Esc)"
          >
            <Minimize className="w-3.5 h-3.5 text-sky-400" />
            <span>Exit Full Screen</span>
          </button>
        )}

        {/* Compact-viewport Backdrop for active drawer */}
        {!isFocusFullscreen && (leftSidebarOpen || rightSidebarOpen) && (
          <div
            onClick={() => {
              setLeftSidebarOpen(false);
              setRightSidebarOpen(false);
            }}
            className="lg:hidden absolute inset-0 z-30 bg-slate-950/65 backdrop-blur-[1px]"
          />
        )}

        {/* Left: Process Flow Timeline */}
        {!isFocusFullscreen && leftSidebarOpen && (
          <aside className="absolute inset-y-0 left-0 z-40 w-[86vw] max-w-[330px] h-full border-r border-slate-800 bg-slate-900 shadow-2xl flex flex-col lg:static lg:z-auto lg:w-72 xl:w-80 lg:shadow-none flex-shrink-0">
            <div className="lg:hidden flex items-center justify-between px-3 py-2 bg-slate-950 border-b border-slate-800 shrink-0">
              <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                <ListOrdered className="w-3.5 h-3.5 text-sky-400" />
                <span>Process Flow Timeline</span>
              </span>
              <button
                type="button"
                onClick={() => setLeftSidebarOpen(false)}
                className="flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 text-slate-300 hover:text-slate-50 text-[11px]"
              >
                <X className="w-3.5 h-3.5" />
                <span>Close</span>
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-hidden">
              <ProcessFlowSidebar
                flow={flow}
                activeStepIndex={activeStepIndex}
                thicknessUnit={thicknessUnit}
                zScale={zScale}
                zAspect1to1={zAspect1to1}
                piecewiseMode={piecewiseZMode}
                autoCompression={piecewiseAutoCompression}
                customZConfig={piecewiseCustomConfig}
                sharedYBounds={sharedYBounds}
                lockSharedYScale={lockSharedYScale}
                renderMode={canvasRenderMode}
                showOutlines={canvasShowOutlines}
                onSelectStepIndex={(idx) => {
                  setActiveStepIndex(idx);
                  setIsPlaying(false);
                }}
                onUpdateFlow={handleUpdateFlow}
                onOpenParameters={() => {
                  setRightSidebarOpen(true);
                  if (isCompactViewport()) {
                    setLeftSidebarOpen(false);
                  }
                }}
                onOpenHelp={() => openHelp('timeline')}
                projectTitle={project.title}
                onRenameProject={handleRenameProject}
                projectSubstrates={project.substrates}
                activeSubstrateId={activeSubstrateId}
                projectContext={projectContext}
                substrateUsageMap={substrateUsageMap}
                onSelectSubstrate={(subId, stepIdx) =>
                  handleSelectSubstrate(subId, stepIdx)
                }
                onAddSubstrate={(opts) => handleAddSubstrate(opts)}
                onRenameSubstrate={handleRenameSubstrate}
                onDeleteSubstrate={handleDeleteSubstrate}
                onOpenMaskLevels={() => {
                  setFocusMaskId(undefined);
                  setShowMaskLevels(true);
                }}
                onOpenVariables={() => setShowVariables(true)}
                onOpenMaterials={() => setShowMaterials(true)}
                onUpdateTitle={handleUpdateTitle}
                onUpdateDescription={handleUpdateDescription}
                defaultPositiveResistId={appSettings.defaultPositiveResistId}
                defaultNegativeResistId={appSettings.defaultNegativeResistId}
                defaultResistThicknessesNm={appSettings.defaultResistThicknessesNm}
              />
            </div>
          </aside>
        )}

        {/* Center Viewport: Contextual Photomask Track (Lithography only) + Interactive Cross-Section Canvas */}
        <main
          style={{ backgroundColor: effectiveAppBg }}
          className="flex-1 flex flex-col h-full p-1.5 sm:p-3 overflow-hidden gap-2 min-w-0"
        >
          {!isFocusFullscreen && (
            <div className="h-9 shrink-0 relative z-[35]">
              {activeStep && activeStep.type === 'lithography' ? (
                <MaskEditor
                  step={activeStep}
                  waferWidth={flow.substrateWidth}
                  materials={flow.materials}
                  defaultPositiveResistId={appSettings.defaultPositiveResistId}
                  defaultNegativeResistId={appSettings.defaultNegativeResistId}
                  defaultResistThicknessesNm={appSettings.defaultResistThicknessesNm}
                  onUpdateStep={handleUpdateStep}
                  onOpenMaskLevels={() => {
                    setFocusMaskId(activeStep.lithography?.maskId);
                    setMaskLevelsInitialTab('stack');
                    setShowMaskLevels(true);
                  }}
                  alignmentMarks={flow.alignmentMarks || []}
                  onUpdateAlignmentMarks={(marks: GlobalAlignmentMark[]) => {
                    commitFlow(
                      (prev) =>
                        resolveFlowParameters({
                          ...prev,
                          alignmentMarks: marks,
                        }),
                      'alignment-marks'
                    );
                  }}
                  isMinimized={!isMaskTrackOpen}
                  onToggleMinimize={() => setIsMaskTrackOpen((prev) => !prev)}
                  isPinned={isMaskTrackPinned}
                  onTogglePin={() => setIsMaskTrackPinned((prev) => !prev)}
                  dockPosition="top"
                  overlayExpand={true}
                  variables={flow.variables || []}
                  onCreateVariable={handleCreateVariable}
                  onOpenVariablesModal={() => setShowVariables(true)}
                  lithoSteps={lithoSteps}
                  currentStepIndex={activeStepIndex}
                  onJumpToLithoStep={(idx) => {
                    setActiveStepIndex(idx);
                    setIsPlaying(false);
                  }}
                />
              ) : (
                <PhotomaskInactiveRibbon
                  activeStepLabel={
                    isSubstrateActive
                      ? 'Starting Substrate'
                      : `Step #${activeStepIndex + 1}`
                  }
                  currentStepIndex={activeStepIndex}
                  lithoSteps={lithoSteps}
                  onJumpToLithoStep={(idx) => {
                    setActiveStepIndex(idx);
                    setIsPlaying(false);
                  }}
                  onOpenMaskLevels={() => {
                    setFocusMaskId(undefined);
                    setShowMaskLevels(true);
                  }}
                />
              )}
            </div>
          )}

          {/* Interactive Cross-Section Canvas */}
          <div className="flex-1 min-h-0">
            <CrossSectionCanvas
              mesh={activeMesh}
              polygons={activePolygons}
              sharedYBounds={sharedYBounds}
              lockSharedYScale={lockSharedYScale}
              onToggleLockSharedYScale={() => setLockSharedYScale((prev) => !prev)}
              zScale={zScale}
              onChangeZScale={setZScale}
              zAspect1to1={zAspect1to1}
              onChangeZAspect1to1={setZAspect1to1}
              piecewiseMode={piecewiseZMode}
              onChangePiecewiseMode={setPiecewiseZMode}
              autoCompression={piecewiseAutoCompression}
              onChangeAutoCompression={setPiecewiseAutoCompression}
              customZConfig={piecewiseCustomConfig}
              onChangeCustomZConfig={setPiecewiseCustomConfig}
              materials={flow.materials}
              waferWidth={flow.substrateWidth}
              flowId={flow.id}
              thicknessUnit={thicknessUnit}
              title={flow.title}
              flowDescription={flow.description}
              activeSubstrateColor={activeSubstrate.color}
              onUpdateTitle={handleUpdateTitle}
              onUpdateDescription={handleUpdateDescription}
              stepNumber={isSubstrateActive ? 0 : activeStepIndex + 1}
              totalSteps={flow.steps.length}
              activeStepTitle={
                isSubstrateActive
                  ? 'Multi-Layer Starting Substrate Stack'
                  : activeStep?.title
              }
              activeStepSide={isSubstrateActive ? undefined : activeStep?.side}
              activeStepType={isSubstrateActive ? 'substrate' : activeStep?.type}
              activeStepDisabled={!isSubstrateActive && Boolean(activeStep && !activeStep.enabled)}
              activeStepNotes={isSubstrateActive ? undefined : activeStep?.notes}
              activeLithography={
                !isSubstrateActive && activeStep?.type === 'lithography'
                  ? activeStep.lithography
                  : undefined
              }
              alignmentMarks={flow.alignmentMarks || []}
              substrateTopY={
                flow.substrateLayers && flow.substrateLayers.length > 0
                  ? flow.substrateLayers.reduce((acc, l) => acc + Math.max(1, l.thickness), 0)
                  : flow.substrateThickness || 3000
              }
              steps={flow.steps}
              finalMesh={finalMesh}
              finalPolygons={finalPolygons}
              finalStepNumber={
                resolvedInsetStepIndex >= 0 ? resolvedInsetStepIndex + 1 : undefined
              }
              finalStepTitle={
                resolvedInsetStepIndex >= 0
                  ? flow.steps[resolvedInsetStepIndex]?.title
                  : undefined
              }
              canShowInsetButton={finalEnabledStepIndex >= 0}
              insetStepOptions={laterInsetSteps}
              selectedInsetStepIndex={
                resolvedInsetStepIndex >= 0 ? resolvedInsetStepIndex : undefined
              }
              isInsetFinalStep={
                resolvedInsetStepIndex >= 0 && resolvedInsetStepIndex === finalEnabledStepIndex
              }
              onChangeInsetStep={(stepIndex) => {
                if (stepIndex === finalEnabledStepIndex) {
                  setSelectedInsetStepIndex(null);
                } else {
                  setSelectedInsetStepIndex(stepIndex);
                }
              }}
              showFinalInset={showFinalInset}
              onToggleFinalInset={() => setShowFinalInset((prev) => !prev)}
              onSelectFinalStep={() => {
                if (resolvedInsetStepIndex >= 0) {
                  setActiveStepIndex(resolvedInsetStepIndex);
                  setIsPlaying(false);
                }
              }}
              canPrevStep={activeStepIndex > -1}
              canNextStep={activeStepIndex < flow.steps.length - 1}
              onSelectStepIndex={(idx) => {
                setActiveStepIndex(idx);
                setIsPlaying(false);
              }}
              onPrevStep={() => {
                setActiveStepIndex((i) => Math.max(-1, i - 1));
                setIsPlaying(false);
              }}
              onNextStep={() => {
                setActiveStepIndex((i) => Math.min(flow.steps.length - 1, i + 1));
                setIsPlaying(false);
              }}
              isPlaying={isPlaying}
              playSpeed={playSpeed}
              onTogglePlay={handleTogglePlay}
              onChangePlaySpeed={setPlaySpeed}
              activeReleaseConfig={activeReleaseConfig}
              preReleaseMesh={preReleaseMesh}
              preReleasePolygons={preReleasePolygons}
              pickReleaseMode={pickReleaseMode}
              onTogglePickReleaseMode={handleTogglePickReleaseMode}
              pickRefPlaneMode={pickRefPlaneMode}
              onTogglePickRefPlaneMode={handleTogglePickRefPlaneMode}
              onPickRefPlaneY={handlePickRefPlaneY}
              activeRefPlaneY={activeRefPlaneY}
              onAddReleaseRegion={handleAddReleaseRegion}
              onUpdateReleaseRegion={handleUpdateReleaseRegion}
              onRemoveReleaseRegion={handleRemoveReleaseRegion}
              onClearReleaseRegions={handleClearReleaseRegions}
              onOpenBatchExport={() => setShowBatchExport(true)}
              onOpenHelp={() => openHelp('viewport')}
              canvasBgColor={effectiveCanvasBg}
              displayPreferences={canvasDisplayPreferences}
              onChangeRenderMode={setCanvasRenderMode}
              onChangeShowOutlines={setCanvasShowOutlines}
            />
          </div>
        </main>

        {/* Right Inspector: Substrate Layer Editor OR Step Parameters Editor */}
        {!isFocusFullscreen && rightSidebarOpen && (
          <aside className="absolute inset-y-0 right-0 z-40 w-[86vw] max-w-[340px] h-full border-l border-slate-800 bg-slate-900 shadow-2xl flex flex-col lg:static lg:z-auto lg:w-[300px] xl:w-[320px] lg:shadow-none flex-shrink-0">
            <div className="lg:hidden flex items-center justify-between px-3 py-2 bg-slate-950 border-b border-slate-800 shrink-0">
              <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                <SlidersIcon className="w-3.5 h-3.5 text-sky-400" />
                <span>{isSubstrateActive ? 'Substrate Stack' : 'Step Parameters'}</span>
              </span>
              <button
                type="button"
                onClick={() => setRightSidebarOpen(false)}
                className="flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 text-slate-300 hover:text-slate-50 text-[11px]"
              >
                <X className="w-3.5 h-3.5" />
                <span>Done</span>
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-hidden">
              {isSubstrateActive ? (
                <SubstrateEditor
                  flow={flow}
                  thicknessUnit={thicknessUnit}
                  onUpdateFlow={handleUpdateFlow}
                  onOpenMaterialsModal={() => setShowMaterials(true)}
                  onCreateVariable={handleCreateVariable}
                  onOpenVariablesModal={() => setShowVariables(true)}
                  onOpenWaferEdgeModal={() => setShowEdgeSimulator(true)}
                />
              ) : activeStep ? (
                <StepEditor
                  flow={flow}
                  step={activeStep}
                  waferWidth={flow.substrateWidth}
                  waferZBounds={activeWaferZBounds}
                  materials={flow.materials}
                  defaultPositiveResistId={appSettings.defaultPositiveResistId}
                  defaultNegativeResistId={appSettings.defaultNegativeResistId}
                  defaultResistThicknessesNm={appSettings.defaultResistThicknessesNm}
                  etchRecipes={allEtchRecipes}
                  tools={allTools}
                  thicknessUnit={thicknessUnit}
                  onUpdateStep={handleUpdateStep}
                  historyRevision={historyRevision}
                  onOpenMaterialsModal={() => setShowMaterials(true)}
                  onOpenEtchLibrary={() => setShowEtchLibrary(true)}
                  onOpenToolLibrary={() => setShowToolLibrary(true)}
                  onMergeMaterials={(incomingMats) => {
                    const existingIds = new Set(flowRef.current.materials.map((m) => m.id));
                    const missing = incomingMats.filter((m) => !existingIds.has(m.id));
                    if (missing.length > 0) {
                      setFlowViewOnly((prev) => {
                        const prevIds = new Set(prev.materials.map((m) => m.id));
                        const toAdd = incomingMats.filter((m) => !prevIds.has(m.id));
                        if (toAdd.length === 0) return prev;
                        return { ...prev, materials: [...prev.materials, ...toAdd] };
                      });
                    }
                  }}
                  blocks={flow.blocks}
                  masks={flow.masks}
                  variables={flow.variables || []}
                  onCreateVariable={handleCreateVariable}
                  onOpenVariablesModal={() => setShowVariables(true)}
                  onOpenVariantManager={() => setShowVariantManager(true)}
                  pickReleaseMode={pickReleaseMode}
                  onTogglePickReleaseMode={handleTogglePickReleaseMode}
                  pickRefPlaneMode={pickRefPlaneMode}
                  onTogglePickRefPlaneMode={handleTogglePickRefPlaneMode}
                  isMaskTrackOpen={isMaskTrackOpen}
                  onToggleMaskTrack={() => setIsMaskTrackOpen((prev) => !prev)}
                  onOpenEdgeSimulator={() => setShowEdgeSimulator(true)}
                  renderMode={canvasRenderMode}
                  showOutlines={canvasShowOutlines}
                  onOpenMaskLevelsModal={(maskId) => {
                    setFocusMaskId(maskId);
                    setMaskLevelsInitialTab('stack');
                    setShowMaskLevels(true);
                  }}
                  onCreateBlock={(name) => {
                    const curFlow = flowRef.current;
                    const curIdx = activeStepIndexRef.current;
                    const { flow: updated, block: newBlock } = createBlock(curFlow, name);
                    const currentStep = updated.steps[curIdx];
                    if (currentStep) {
                      const assignedFlow = assignStepToBlock(updated, currentStep.id, newBlock.id);
                      const newIdx = assignedFlow.steps.findIndex((s) => s.id === currentStep.id);
                      commitFlow(assignedFlow);
                      if (newIdx >= 0 && newIdx !== curIdx) {
                        setActiveStepIndex(newIdx);
                      }
                    } else {
                      commitFlow(updated);
                    }
                  }}
                  onOpenHelp={() => openHelp('steps')}
                  projectSubstrates={project.substrates}
                  activeSubstrateId={activeSubstrateId}
                  projectContext={projectContext}
                  onJumpToSubstrate={(subId, stepIdx) =>
                    handleSelectSubstrate(subId, stepIdx)
                  }
                  onCreateProjectSubstrate={() =>
                    handleAddSubstrate({ role: 'cap', linkFromActiveBonding: true })
                  }
                />
              ) : null}
            </div>
          </aside>
        )}
      </div>

      {/* Mobile & Tablet Step Scrubber Bar (< lg) — Between Canvas and Lower Menu Buttons */}
      {!isFocusFullscreen && (
        <div className="lg:hidden relative z-[42] shrink-0 px-2.5 py-1.5 border-t border-slate-800 bg-slate-950/95 flex items-center justify-between gap-2 select-none">
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setActiveStepIndex((i) => Math.max(-1, i - 1));
            }}
            disabled={activeStepIndex <= -1}
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg bg-slate-900 border border-slate-700 text-slate-200 disabled:opacity-35 disabled:pointer-events-none active:bg-slate-800 transition-colors"
            title="Previous Step"
            aria-label="Previous Step"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={handleTogglePlay}
            className={`min-h-[46px] flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border flex flex-col items-center justify-center gap-0.5 active:bg-slate-800 transition-colors ${
              !isSubstrateActive && activeStep && !activeStep.enabled
                ? 'bg-rose-950/25 border-rose-500/45'
                : 'bg-slate-900 border-slate-700'
            }`}
            title={
              [
                isPlaying ? 'Pause Playback' : 'Play Process Sequence',
                activeScrubSummary.detailText,
              ]
                .filter(Boolean)
                .join(' — ')
            }
          >
            <div className="flex items-center justify-center gap-1.5 max-w-full min-w-0 text-xs">
              {isPlaying ? (
                <Pause className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              ) : (
                <Play className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              )}
              <span className="font-mono text-sky-300 shrink-0 tabular-nums">
                {isSubstrateActive ? 'Sub' : `${activeStepIndex + 1}/${flow.steps.length}`}
              </span>
              <span
                className={`font-medium truncate ${
                  !isSubstrateActive && activeStep && !activeStep.enabled
                    ? 'text-slate-400 line-through'
                    : 'text-slate-200'
                }`}
              >
                {isSubstrateActive
                  ? 'Multi-Layer Starting Substrate Stack'
                  : activeStep?.title || 'Substrate'}
              </span>
              {!isSubstrateActive && activeStep && !activeStep.enabled && (
                <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40 font-mono text-[9px] font-semibold shrink-0">
                  Disabled
                </span>
              )}
              {!isSubstrateActive && activeStep?.side === 'back' && (
                <span className="px-1 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-mono text-[9px] font-semibold shrink-0">
                  -Z
                </span>
              )}
              {!isSubstrateActive && activeStep?.side === 'both' && (
                <span className="px-1 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-mono text-[9px] font-semibold shrink-0">
                  ±Z
                </span>
              )}
              {!isSubstrateActive && activeScrubSummary.activeVariantName && (
                <span className="px-1 py-0.5 rounded bg-violet-500/15 text-violet-300 border border-violet-500/35 font-mono text-[9px] font-semibold shrink-0 max-w-[80px] truncate">
                  {activeScrubSummary.activeVariantName}
                </span>
              )}
            </div>
            {activeScrubSummary.detailText && (
              <div className="w-full text-[9.5px] sm:text-[10px] leading-tight font-mono text-slate-400 text-center line-clamp-2 break-words">
                {activeScrubSummary.detailText}
              </div>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setActiveStepIndex((i) => Math.min(flow.steps.length - 1, i + 1));
            }}
            disabled={activeStepIndex >= flow.steps.length - 1}
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg bg-slate-900 border border-slate-700 text-slate-200 disabled:opacity-35 disabled:pointer-events-none active:bg-slate-800 transition-colors"
            title="Next Step"
            aria-label="Next Step"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Mobile & Tablet Bottom Panel Switcher (< lg) */}
      {!isFocusFullscreen && (
        <nav className="lg:hidden relative z-[42] shrink-0 grid grid-cols-3 bg-slate-900 border-t border-slate-800 text-[11px] font-medium select-none">
        <button
          type="button"
          onClick={handleToggleLeftSidebar}
          className={`flex items-center justify-center gap-1.5 py-2.5 border-r border-slate-800/80 transition-colors ${
            leftSidebarOpen
              ? 'bg-sky-950/50 text-sky-300 font-semibold'
              : 'text-slate-300 active:bg-slate-800'
          }`}
        >
          <ListOrdered className="w-3.5 h-3.5" />
          <span>Flow ({flow.steps.length})</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setLeftSidebarOpen(false);
            setRightSidebarOpen(false);
          }}
          className={`flex items-center justify-center gap-1.5 py-2.5 border-r border-slate-800/80 transition-colors ${
            !leftSidebarOpen && !rightSidebarOpen
              ? 'bg-sky-950/50 text-sky-300 font-semibold'
              : 'text-slate-300 active:bg-slate-800'
          }`}
        >
          <LayersIcon className="w-3.5 h-3.5" />
          <span>Wafer View</span>
        </button>
        <button
          type="button"
          onClick={handleToggleRightSidebar}
          className={`flex items-center justify-center gap-1.5 py-2.5 transition-colors ${
            rightSidebarOpen
              ? 'bg-sky-950/50 text-sky-300 font-semibold'
              : 'text-slate-300 active:bg-slate-800'
          }`}
        >
          <SlidersIcon className="w-3.5 h-3.5" />
          <span>{isSubstrateActive ? 'Substrate' : 'Params'}</span>
        </button>
      </nav>
      )}

      {/* Modals */}
      {showPresets && (
        <PresetPickerModal
          defaultSubstrateWidthNm={appSettings.defaultSubstrateWidthNm}
          defaultSubstrateThicknessNm={appSettings.defaultSubstrateThicknessNm}
          defaultWaferDiameterMm={appSettings.defaultWaferDiameterMm}
          onSelectPreset={handleSelectPreset}
          onImportFlow={(imported) => {
            handleImportJson(imported);
            setSaveSession({ omitGds: false });
            setIsPlaying(false);
            setShowPresets(false);
          }}
          onLoadFilePreview={handleLoadProcessFile}
          onClose={() => setShowPresets(false)}
        />
      )}

      <PresetLibraryModal
        flow={flow}
        activeStepIndex={activeStepIndex}
        thicknessUnit={thicknessUnit}
        isOpen={showPresetLibrary}
        onClose={() => setShowPresetLibrary(false)}
        onInsertModule={handleInsertPresetModule}
        onLoadFlowPreset={handleSelectPreset}
        onApplySubstratePreset={(newLayers) => {
          handleUpdateFlow({
            ...flow,
            substrateLayers: newLayers,
            substrateThickness: newLayers.reduce((acc, l) => acc + (l.thickness || 0), 0),
            substrateMaterialId: newLayers[0]?.materialId || 'mat_si_sub',
          });
        }}
      />

      {showMaterials && (
        <MaterialsModal
          materials={flow.materials}
          onUpdateMaterials={handleUpdateMaterials}
          onClose={() => setShowMaterials(false)}
        />
      )}

      {showEtchLibrary && (
        <EtchRateLibraryModal
          recipes={allEtchRecipes}
          materials={flow.materials}
          thicknessUnit={thicknessUnit}
          activeStep={activeStep}
          onUpdateRecipes={handleUpdateEtchRecipes}
          onApplyRecipeToStep={handleApplyEtchRecipeToStep}
          onClose={() => setShowEtchLibrary(false)}
        />
      )}

      {showToolLibrary && (
        <ToolLibraryModal
          tools={allTools}
          activeStep={isSubstrateActive ? undefined : activeStep}
          onUpdateTools={handleUpdateTools}
          onApplyToolToStep={handleApplyToolToStep}
          onClose={() => setShowToolLibrary(false)}
        />
      )}

      {showMaskLevels && (
        <MaskLevelsModal
          flow={flow}
          projectSubstrates={project.substrates}
          activeSubstrateId={activeSubstrateId}
          projectContext={projectContext}
          isOpen={showMaskLevels}
          onClose={() => setShowMaskLevels(false)}
          onUpdateFlow={handleUpdateFlow}
          onUpdateSubstrateFlow={handleUpdateSubstrateFlow}
          onSelectSubstrate={(subId, stepIdx) =>
            handleSelectSubstrate(subId, stepIdx)
          }
          onSelectStepIndex={(idx) => {
            setActiveStepIndex(idx);
            setIsPlaying(false);
          }}
          initialMaskId={focusMaskId}
          initialTab={maskLevelsInitialTab}
          onOpenVariablesModal={() => setShowVariables(true)}
          activeStepIndex={activeStepIndex}
          thicknessUnit={thicknessUnit}
          zScale={zScale}
          zAspect1to1={zAspect1to1}
          piecewiseMode={piecewiseZMode}
          autoCompression={piecewiseAutoCompression}
          customZConfig={piecewiseCustomConfig}
          sharedYBounds={sharedYBounds}
          lockSharedYScale={lockSharedYScale}
          renderMode={canvasRenderMode}
          showOutlines={canvasShowOutlines}
          onOpenImportMasks={(targetSubId) =>
            setImportFlowModal({
              open: true,
              initialMode: 'masks-only',
              targetSubstrateId: targetSubId,
            })
          }
          onOpenHelp={() => openHelp('masks')}
        />
      )}

      {showVariables && (
        <VariablesModal
          flow={flow}
          isOpen={showVariables}
          onClose={() => setShowVariables(false)}
          onUpdateFlow={handleUpdateFlow}
        />
      )}

      {showVariantManager && (
        <VariantManagerModal
          flow={flow}
          project={project}
          projectContext={projectContext}
          isOpen={showVariantManager}
          thicknessUnit={thicknessUnit}
          zScale={zScale}
          zAspect1to1={zAspect1to1}
          piecewiseMode={piecewiseZMode}
          autoCompression={piecewiseAutoCompression}
          customZConfig={piecewiseCustomConfig}
          sharedYBounds={sharedYBounds}
          lockSharedYScale={lockSharedYScale}
          renderMode={canvasRenderMode}
          showOutlines={canvasShowOutlines}
          onClose={() => setShowVariantManager(false)}
          onUpdateFlow={handleUpdateFlow}
          onUpdateProject={(nextProject) => commitProject(nextProject)}
          onSelectStepIndex={(idx) => {
            setActiveStepIndex(idx);
            setIsPlaying(false);
          }}
          onSelectSubstrateStep={(subId, idx) =>
            handleSelectSubstrate(subId, idx)
          }
        />
      )}

      {showPropertiesManager && (
        <ProcessPropertiesModal
          flow={flow}
          projectSubstrates={project.substrates}
          activeSubstrateId={activeSubstrateId}
          projectContext={projectContext}
          thicknessUnit={thicknessUnit}
          onChangeThicknessUnit={setThicknessUnit}
          activeStepIndex={activeStepIndex}
          allEtchRecipes={allEtchRecipes}
          allTools={allTools}
          defaultPositiveResistId={appSettings.defaultPositiveResistId}
          defaultNegativeResistId={appSettings.defaultNegativeResistId}
          defaultResistThicknessesNm={appSettings.defaultResistThicknessesNm}
          onUpdateFlow={handleUpdateFlow}
          onUpdateSubstrateFlow={handleUpdateSubstrateFlow}
          onBatchUpdateSubstrateFlows={(updates) => {
            if (updates.length === 0) return;
            commitProject((curProj) => {
              let nextProj = curProj;
              for (const u of updates) {
                nextProj = buildUpdatedProjectForSubstrateFlow(
                  nextProj,
                  u.substrateId,
                  resolveFlowParameters(u.flow)
                );
              }
              return nextProj;
            });
          }}
          onUpdateStepAtIndex={(stepIdx, updatedStep) => {
            const curFlow = flowRef.current;
            const curIdx = activeStepIndexRef.current;
            const prevStep = curFlow.steps[stepIdx];
            const blockChanged = prevStep && updatedStep.blockId !== prevStep.blockId;
            if (blockChanged) {
              const activeStepId =
                curIdx >= 0 ? curFlow.steps[curIdx]?.id : undefined;
              const updatedFlow = applyStepUpdateToFlow(curFlow, stepIdx, updatedStep, true);
              commitFlow(updatedFlow);
              if (activeStepId) {
                const newActiveIdx = updatedFlow.steps.findIndex(
                  (s) => s.id === activeStepId
                );
                if (newActiveIdx >= 0 && newActiveIdx !== curIdx) {
                  setActiveStepIndex(newActiveIdx);
                }
              }
              return;
            }
            commitFlow(
              (prev) => {
                const idx = prev.steps.findIndex((s) => s.id === updatedStep.id);
                const targetIdx = idx >= 0 ? idx : stepIdx;
                if (targetIdx < 0 || targetIdx >= prev.steps.length) return prev;
                return applyStepUpdateToFlow(prev, targetIdx, updatedStep, false);
              },
              `props-step-edit:${updatedStep.id}`
            );
          }}
          onUpdateSubstrateStepAtIndex={(substrateId, stepIdx, updatedStep) => {
            if (substrateId === projectRef.current.activeSubstrateId) {
              const curFlow = flowRef.current;
              const curIdx = activeStepIndexRef.current;
              const prevStep = curFlow.steps[stepIdx];
              const blockChanged = prevStep && updatedStep.blockId !== prevStep.blockId;
              if (blockChanged) {
                const activeStepId =
                  curIdx >= 0 ? curFlow.steps[curIdx]?.id : undefined;
                const updatedFlow = applyStepUpdateToFlow(curFlow, stepIdx, updatedStep, true);
                commitFlow(updatedFlow);
                if (activeStepId) {
                  const newActiveIdx = updatedFlow.steps.findIndex(
                    (s) => s.id === activeStepId
                  );
                  if (newActiveIdx >= 0 && newActiveIdx !== curIdx) {
                    setActiveStepIndex(newActiveIdx);
                  }
                }
                return;
              }
              commitFlow(
                (prev) => {
                  const idx = prev.steps.findIndex((s) => s.id === updatedStep.id);
                  const targetIdx = idx >= 0 ? idx : stepIdx;
                  if (targetIdx < 0 || targetIdx >= prev.steps.length) return prev;
                  return applyStepUpdateToFlow(prev, targetIdx, updatedStep, false);
                },
                `props-step-edit:${updatedStep.id}`
              );
              return;
            }

            commitProject(
              (curProj) => {
                const targetSub = curProj.substrates.find((s) => s.id === substrateId);
                if (!targetSub) return curProj;
                const idx = targetSub.flow.steps.findIndex((s) => s.id === updatedStep.id);
                const targetIdx = idx >= 0 ? idx : stepIdx;
                if (targetIdx < 0 || targetIdx >= targetSub.flow.steps.length) return curProj;
                const prevStep = targetSub.flow.steps[targetIdx];
                const blockChanged = prevStep && updatedStep.blockId !== prevStep.blockId;
                const nextFlow = applyStepUpdateToFlow(
                  targetSub.flow,
                  targetIdx,
                  updatedStep,
                  blockChanged
                );
                return buildUpdatedProjectForSubstrateFlow(curProj, substrateId, nextFlow);
              },
              `props-step-edit:${substrateId}:${updatedStep.id}`
            );
          }}
          onCreateVariable={handleCreateVariable}
          onSelectStepIndex={(idx) => {
            setActiveStepIndex(idx);
            setIsPlaying(false);
          }}
          onSelectSubstrate={(substrateId) => handleSelectSubstrate(substrateId)}
          onSelectSubstrateStep={(substrateId, idx) =>
            handleSelectSubstrate(substrateId, idx)
          }
          onOpenMaterialsModal={() => setShowMaterials(true)}
          onOpenVariablesModal={() => setShowVariables(true)}
          onOpenMaskLevelsModal={(maskId) => {
            setFocusMaskId(maskId);
            setShowMaskLevels(true);
          }}
          onExportCsv={handleExportCsv}
          onClose={() => setShowPropertiesManager(false)}
        />
      )}

      {showSpecManager && (
        <ProcessSpecModal
          flow={flow}
          projectSubstrates={project.substrates}
          activeSubstrateId={activeSubstrateId}
          projectTitle={project.title}
          specifications={project.specifications}
          thicknessUnit={thicknessUnit}
          onUpdateFlow={handleUpdateFlow}
          onUpdateSpecifications={(nextSpecs) =>
            commitProject((prev) => ({
              ...prev,
              specifications: nextSpecs,
            }))
          }
          onSelectStepIndex={(idx) => {
            setActiveStepIndex(idx);
            setIsPlaying(false);
          }}
          onSelectSubstrateStep={(subId, idx) =>
            handleSelectSubstrate(subId, idx)
          }
          onClose={() => setShowSpecManager(false)}
        />
      )}

      {showEdgeSimulator && (
        <WaferEdgeModal
          flow={flow}
          projectSubstrates={project.substrates}
          activeSubstrateId={activeSubstrateId}
          onSelectSubstrate={(substrateId) => handleSelectSubstrate(substrateId)}
          projectContext={projectContext}
          activeStepIndex={activeStepIndex}
          thicknessUnit={thicknessUnit}
          canvasBgColor={effectiveCanvasBg}
          renderMode={canvasRenderMode}
          showOutlines={canvasShowOutlines}
          legendFormulaOnly={appSettings.legendFormulaOnly}
          onUpdateFlow={handleUpdateFlow}
          onUpdateStepAtIndex={(stepIdx, updatedStep) => {
            commitFlow(
              (prev) => {
                const idx = prev.steps.findIndex((s) => s.id === updatedStep.id);
                const targetIdx = idx >= 0 ? idx : stepIdx;
                if (targetIdx < 0 || targetIdx >= prev.steps.length) return prev;
                return applyStepUpdateToFlow(prev, targetIdx, updatedStep, false);
              },
              `edge-step-edit:${updatedStep.id}`
            );
          }}
          onSelectStepIndex={(idx) => {
            setActiveStepIndex(idx);
            setIsPlaying(false);
          }}
          onJumpToProcessStep={(idx) => {
            setActiveStepIndex(idx);
            setIsPlaying(false);
            setShowEdgeSimulator(false);
            setLeftSidebarOpen(true);
            if (!isCompactViewport()) {
              setRightSidebarOpen(true);
            }
          }}
          onClose={() => setShowEdgeSimulator(false)}
        />
      )}

      {showRunSheet && (
        <RunSheetModal
          flow={flow}
          projectContext={projectContext}
          thicknessUnit={thicknessUnit}
          onExportCsv={handleExportCsv}
          onClose={() => setShowRunSheet(false)}
        />
      )}

      {showMultiStep && (
        <MultiStepFlowView
          flow={flow}
          project={project}
          projectSubstrates={project.substrates}
          activeSubstrateId={activeSubstrateId}
          projectContext={projectContext}
          thicknessUnit={thicknessUnit}
          zScale={zScale}
          onChangeZScale={setZScale}
          zAspect1to1={zAspect1to1}
          onChangeZAspect1to1={setZAspect1to1}
          lockSharedYScale={lockSharedYScale}
          onToggleLockSharedYScale={() => setLockSharedYScale((prev) => !prev)}
          piecewiseMode={piecewiseZMode}
          onChangePiecewiseMode={setPiecewiseZMode}
          autoCompression={piecewiseAutoCompression}
          onChangeAutoCompression={setPiecewiseAutoCompression}
          customZConfig={piecewiseCustomConfig}
          onChangeCustomZConfig={setPiecewiseCustomConfig}
          defaultRenderMode={canvasRenderMode}
          defaultShowOutlines={canvasShowOutlines}
          legendFormulaOnly={appSettings.legendFormulaOnly}
          onSelectStepIndex={(idx) => setActiveStepIndex(idx)}
          onSelectSubstrate={(substrateId) => handleSelectSubstrate(substrateId)}
          onSelectSubstrateStep={(substrateId, idx) =>
            handleSelectSubstrate(substrateId, idx)
          }
          onUpdateFlow={handleUpdateFlow}
          onUpdateSubstrateFlow={handleUpdateSubstrateFlow}
          onUpdateProject={(nextProject) => commitProject(nextProject)}
          onOpenBatchExport={() => setShowBatchExport(true)}
          onOpenBevelSimulator={() => {
            setShowMultiStep(false);
            setShowEdgeSimulator(true);
          }}
          onSaveFlowchartDisplaySettings={(nextSettings) => {
            setProjectRaw((prev) => ({
              ...prev,
              flowchartDisplaySettings: nextSettings,
            }));
          }}
          onClose={() => setShowMultiStep(false)}
        />
      )}

      {showBatchExport && (
        <BatchExportModal
          flow={flow}
          projectContext={projectContext}
          thicknessUnit={thicknessUnit}
          initialRenderMode={canvasRenderMode}
          initialShowOutlines={canvasShowOutlines}
          legendFormulaOnly={appSettings.legendFormulaOnly}
          onClose={() => setShowBatchExport(false)}
        />
      )}

      {showDocExport && (
        <DocumentExportModal
          flow={flow}
          project={project}
          activeSubstrateId={activeSubstrateId}
          projectContext={projectContext}
          thicknessUnit={thicknessUnit}
          specifications={project.specifications ?? flow.specifications}
          customZConfig={piecewiseCustomConfig}
          legendFormulaOnly={appSettings.legendFormulaOnly}
          onSaveDocExportSettings={(nextSettings) => {
            setProjectRaw((prev) => ({
              ...prev,
              docExportSettings: nextSettings,
            }));
          }}
          onClose={() => setShowDocExport(false)}
        />
      )}

      {showExportProcess && (
        <ExportProcessModal
          flow={flowWithZScaling}
          project={projectWithZScaling}
          initialOmitGds={saveSession.omitGds}
          initialFilename={saveSession.filename}
          onSaveComplete={(meta) => {
            setSaveSession({
              filename: meta.filename,
              omitGds: meta.omitGds,
              fileHandle: meta.fileHandle,
              exportScope: meta.exportScope,
            });
            triggerSaveFeedback('Saved');
          }}
          onClose={() => setShowExportProcess(false)}
        />
      )}

      {loadProcessModal.open && (
        <LoadProcessModal
          previewFlow={loadProcessModal.flow}
          previewProject={loadProcessModal.project}
          sourceFilename={loadProcessModal.filename}
          fileSizeBytes={loadProcessModal.fileSizeBytes}
          loadError={loadProcessModal.error}
          thicknessUnit={thicknessUnit}
          renderMode={canvasRenderMode}
          showOutlines={canvasShowOutlines}
          onSelectFile={handleLoadProcessFile}
          onConfirmLoad={handleConfirmLoadProcess}
          onConfirmLoadProject={handleConfirmLoadProject}
          onClose={() =>
            setLoadProcessModal({ open: false, flow: null, project: null })
          }
        />
      )}

      {showAbout && (
        <AboutModal
          onClose={() => setShowAbout(false)}
          onOpenHelp={() => openHelp('overview')}
        />
      )}

      {importFlowModal.open && (() => {
        const targetSubId = importFlowModal.targetSubstrateId;
        const targetFlowForImport =
          (targetSubId &&
            project.substrates.find((s) => s.id === targetSubId)?.flow) ||
          flow;
        return (
          <ImportFromFlowModal
            currentFlow={targetFlowForImport}
            activeStepIndex={
              !targetSubId || targetSubId === activeSubstrateId
                ? activeStepIndex
                : targetFlowForImport.steps.length > 0
                ? 0
                : -1
            }
            thicknessUnit={thicknessUnit}
            initialMode={importFlowModal.initialMode}
            renderMode={canvasRenderMode}
            showOutlines={canvasShowOutlines}
            onApplyImport={(nextFlow, nextActiveStepIndex) => {
              if (targetSubId && targetSubId !== activeSubstrateId) {
                handleUpdateSubstrateFlow(targetSubId, nextFlow);
              } else {
                commitFlow(nextFlow);
                setIsPlaying(false);
                if (
                  typeof nextActiveStepIndex === 'number' &&
                  nextActiveStepIndex >= 0
                ) {
                  setActiveStepIndex(nextActiveStepIndex);
                }
              }
            }}
            onClose={() =>
              setImportFlowModal((prev) => ({
                ...prev,
                open: false,
                targetSubstrateId: undefined,
              }))
            }
            onOpenHelp={() => openHelp('import')}
          />
        );
      })()}

      {showSettings && (
        <SettingsModal
          settings={appSettings}
          materials={flow.materials}
          onUpdateSettings={handleUpdateAppSettings}
          onResetDefaults={() =>
            handleUpdateAppSettings({
              ...DEFAULT_APP_SETTINGS,
              defaultResistThicknessesNm: { ...DEFAULT_RESIST_THICKNESS_NM },
            })
          }
          onClose={() => setShowSettings(false)}
        />
      )}

      {helpModal.open && (
        <HelpModal
          initialTopic={helpModal.topic}
          onClose={() => setHelpModal((prev) => ({ ...prev, open: false }))}
          onOpenAbout={() => setShowAbout(true)}
        />
      )}
    </div>
  );
}
