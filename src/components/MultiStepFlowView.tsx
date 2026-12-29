/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useState, useMemo, useEffect, useLayoutEffect, useCallback } from 'react';
import {
  ProcessFlow,
  ProcessFlowVariant,
  ProcessProject,
  ProcessStep,
  ProcessZScalingSettings,
  ProjectFlowchartDisplaySettings,
  ProjectSubstrate,
  CrossSectionMesh,
  RenderedPolygon,
  SimulationProjectContext,
  Material,
} from '../types/microfab';
import { simulateCrossSection, buildRenderPolygons } from '../lib/simulationEngine';
import {
  simulateWaferEdge,
  resolveWaferEdgeConfig,
  WaferEdgeSimulationResult,
  WaferEdgeStepSnapshot,
  EdgeFilmSegment,
} from '../lib/waferEdgeSimulator';
import {
  switchStepVariant,
  getActiveStepVariant,
  buildFlowWithFlowVariant,
  buildProjectWithFlowVariant,
  doesProjectMatchFlowVariant,
} from '../lib/variantUtils';
import { syncStepWindowsToMask } from '../lib/maskUtils';
import {
  buildSimulationProjectContext,
  getSubstrateRoleLabel,
} from '../lib/projectUtils';
import {
  FlowchartMode,
  FlowchartStage,
  FlowchartVariantNode,
  FlowchartLane,
  BondLink,
  CARD_W,
  CARD_HEADER_H,
  PAD_X,
  PAD_Y,
  BASE_AVAIL_POLY_H,
  wrapSvgTextLines,
  resolveBondSourceStageIdx,
  computeFlowchartLayout,
} from '../lib/flowchartLayout';
import {
  PiecewiseZMode,
  CustomZZonesConfig,
  computePiecewiseZTransform,
  subdividePolygonAtBreakpoints,
} from '../lib/piecewiseZScale';
import { PiecewiseZPopover } from './PiecewiseZPopover';
import { copySvgElementToClipboard } from '../lib/batchExportUtils';
import { SvgPatterns } from './SvgPatterns';
import { DEFAULT_MATERIALS, getMaterialById, getMaterialLegendLabel } from '../lib/materials';
import { ThicknessUnit, formatThickness } from '../lib/units';
import {
  Download,
  FileDown,
  Bookmark,
  Square,
  Boxes,
  GitBranch,
  ArrowDown,
  ArrowRight,
  Workflow,
  FileText,
  Files,
  Lock,
  Unlock,
  ChevronDown,
  Copy,
  Check,
  X,
  List,
  Layers,
  ArrowLeftRight,
  Shield,
  AlertTriangle,
  Maximize2,
  ZoomIn,
  ZoomOut,
  SlidersHorizontal,
} from 'lucide-react';

interface MultiStepFlowViewProps {
  flow: ProcessFlow;
  project?: ProcessProject;
  projectSubstrates?: ProjectSubstrate[];
  activeSubstrateId?: string;
  projectContext?: SimulationProjectContext;
  thicknessUnit?: ThicknessUnit;
  zScale?: number;
  onChangeZScale?: (next: number) => void;
  zAspect1to1?: boolean;
  onChangeZAspect1to1?: (next: boolean) => void;
  lockSharedYScale?: boolean;
  onToggleLockSharedYScale?: () => void;
  piecewiseMode?: PiecewiseZMode;
  onChangePiecewiseMode?: (next: PiecewiseZMode) => void;
  autoCompression?: number;
  onChangeAutoCompression?: (next: number) => void;
  customZConfig?: CustomZZonesConfig;
  onChangeCustomZConfig?: (next: CustomZZonesConfig) => void;
  defaultRenderMode?: 'hatch' | 'solid';
  defaultShowOutlines?: boolean;
  legendFormulaOnly?: boolean;
  onSelectStepIndex: (idx: number) => void;
  onSelectSubstrate?: (substrateId: string) => void;
  onSelectSubstrateStep?: (substrateId: string, stepIndex: number) => void;
  onUpdateFlow?: (updatedFlow: ProcessFlow) => void;
  onUpdateSubstrateFlow?: (substrateId: string, updatedFlow: ProcessFlow) => void;
  onUpdateProject?: (updatedProject: ProcessProject) => void;
  onOpenBatchExport?: () => void;
  onOpenBevelSimulator?: () => void;
  onSaveFlowchartDisplaySettings?: (settings: ProjectFlowchartDisplaySettings) => void;
  onClose: () => void;
}

const STEP_ACCENT_COLORS: Record<string, string> = {
  substrate: '#10b981',
  deposition: '#0284c7',
  lithography: '#e11d48',
  etch: '#d97706',
  strip: '#059669',
  liftoff: '#10b981',
  cmp: '#0891b2',
  bonding: '#4f46e5',
  dicing: '#ea580c',
  'edge-trim': '#84cc16',
  'tape-frame': '#0ea5e9',
  anneal: '#9333ea',
};

const LANE_FALLBACK_COLORS = [
  '#0284c7',
  '#10b981',
  '#8b5cf6',
  '#f59e0b',
  '#ec4899',
  '#06b6d4',
];

interface ResolvedZScaling {
  zScale: number;
  zAspect1to1: boolean;
  lockSharedYScale: boolean;
  piecewiseMode: PiecewiseZMode;
  autoCompression: number;
  customZConfig: CustomZZonesConfig;
}

const DEFAULT_Z_SCALING: ResolvedZScaling = {
  zScale: 2.0,
  zAspect1to1: false,
  lockSharedYScale: true,
  piecewiseMode: 'linear',
  autoCompression: 0.75,
  customZConfig: { breakpointsNm: [], zoneGains: [1] },
};

function resolveZScaling(raw?: ProcessZScalingSettings): ResolvedZScaling {
  return {
    zScale:
      typeof raw?.zScale === 'number' && Number.isFinite(raw.zScale) && raw.zScale > 0
        ? raw.zScale
        : DEFAULT_Z_SCALING.zScale,
    zAspect1to1:
      typeof raw?.zAspect1to1 === 'boolean'
        ? raw.zAspect1to1
        : DEFAULT_Z_SCALING.zAspect1to1,
    lockSharedYScale:
      typeof raw?.lockSharedYScale === 'boolean'
        ? raw.lockSharedYScale
        : DEFAULT_Z_SCALING.lockSharedYScale,
    piecewiseMode:
      raw?.piecewiseMode === 'auto' ||
      raw?.piecewiseMode === 'custom' ||
      raw?.piecewiseMode === 'linear'
        ? raw.piecewiseMode
        : DEFAULT_Z_SCALING.piecewiseMode,
    autoCompression:
      typeof raw?.autoCompression === 'number' && Number.isFinite(raw.autoCompression)
        ? raw.autoCompression
        : DEFAULT_Z_SCALING.autoCompression,
    customZConfig:
      raw?.customZConfig &&
      Array.isArray(raw.customZConfig.breakpointsNm) &&
      Array.isArray(raw.customZConfig.zoneGains)
        ? raw.customZConfig
        : DEFAULT_Z_SCALING.customZConfig,
  };
}

export const MultiStepFlowView: React.FC<MultiStepFlowViewProps> = ({
  flow,
  project,
  projectSubstrates,
  activeSubstrateId,
  projectContext,
  thicknessUnit = 'nm',
  zScale: zScaleProp,
  onChangeZScale,
  zAspect1to1: zAspect1to1Prop,
  onChangeZAspect1to1,
  lockSharedYScale: lockSharedYScaleProp,
  onToggleLockSharedYScale,
  piecewiseMode: piecewiseModeProp,
  onChangePiecewiseMode,
  autoCompression: autoCompressionProp,
  onChangeAutoCompression,
  customZConfig: customZConfigProp,
  onChangeCustomZConfig,
  defaultRenderMode = 'hatch',
  defaultShowOutlines = true,
  legendFormulaOnly = false,
  onSelectStepIndex,
  onSelectSubstrate,
  onSelectSubstrateStep,
  onUpdateFlow,
  onUpdateSubstrateFlow,
  onUpdateProject,
  onOpenBatchExport,
  onOpenBevelSimulator,
  onSaveFlowchartDisplaySettings,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartCardRef = useRef<HTMLDivElement>(null);
  const substratesList = useMemo(
    () =>
      project?.substrates && project.substrates.length > 0
        ? project.substrates
        : projectSubstrates && projectSubstrates.length > 0
        ? projectSubstrates
        : [],
    [project?.substrates, projectSubstrates]
  );
  const hasMultipleSubstrates = substratesList.length > 1;
  const effectiveProject = useMemo<ProcessProject>(() => {
    const actId = activeSubstrateId || project?.activeSubstrateId || flow.id || 'single_substrate';
    if (project && project.substrates.length > 0) {
      return {
        ...project,
        flowVariants: project.flowVariants ?? flow.flowVariants,
        activeFlowVariantId: project.activeFlowVariantId ?? flow.activeFlowVariantId,
        substrates: project.substrates.map((s) =>
          s.id === actId ? { ...s, flow } : s
        ),
      };
    }
    return {
      schemaVersion: 2,
      kind: 'microfab-project',
      id: `proj_${actId}`,
      title: flow.title || 'Microfabrication Project',
      description: flow.description,
      activeSubstrateId: actId,
      substrates:
        substratesList.length > 0
          ? substratesList.map((s) => (s.id === actId ? { ...s, flow } : s))
          : [
              {
                id: actId,
                name: flow.title || 'Wafer 1',
                role: 'primary',
                color: '#0284c7',
                flow,
              },
            ],
      materials: flow.materials,
      etchLibrary: flow.etchLibrary,
      toolLibrary: flow.toolLibrary,
      variables: flow.variables,
      specifications: flow.specifications,
      flowVariants: flow.flowVariants,
      activeFlowVariantId: flow.activeFlowVariantId,
    };
  }, [project, flow, activeSubstrateId, substratesList]);
  const flowVariants = effectiveProject.flowVariants || [];
  const activeFlowVariantId = effectiveProject.activeFlowVariantId;

  const [initialDisplaySettings] = useState<ProjectFlowchartDisplaySettings>(() => {
    const saved = project?.flowchartDisplaySettings ?? flow.flowchartDisplaySettings;
    return saved && typeof saved === 'object' ? saved : {};
  });

  const [flowMode, setFlowMode] = useState<FlowchartMode>(() => {
    const m = initialDisplaySettings.flowMode;
    return m === 'vertical' || m === 'horizontal' || m === 'snake-2' || m === 'snake-3'
      ? m
      : 'vertical';
  });
  const [snakeCols, setSnakeCols] = useState<number>(() => {
    const c = initialDisplaySettings.snakeCols;
    return typeof c === 'number' && Number.isFinite(c)
      ? Math.max(2, Math.min(12, Math.round(c)))
      : 3;
  });
  const [viewScaleMode, setViewScaleMode] = useState<'fit' | 'fit-width' | 'manual'>(() => {
    const vm = initialDisplaySettings.viewScaleMode;
    if (vm === 'fit' || vm === 'fit-width' || vm === 'manual') return vm;
    return typeof window !== 'undefined' && window.innerWidth < 768 ? 'fit-width' : 'manual';
  });
  const [manualScale, setManualScale] = useState<number>(() => {
    const ms = initialDisplaySettings.manualScale;
    return typeof ms === 'number' && Number.isFinite(ms)
      ? Math.max(0.1, Math.min(2.5, Math.round(ms * 100) / 100))
      : 1;
  });
  const [showMobileControls, setShowMobileControls] = useState<boolean>(false);
  const [viewportSize, setViewportSize] = useState<{
    w: number;
    h: number;
    padX: number;
    padY: number;
  }>({ w: 1200, h: 800, padX: 64, padY: 64 });
  const [chartCardHeight, setChartCardHeight] = useState<number>(0);
  const [theme, setTheme] = useState<'dark' | 'paper'>(() =>
    initialDisplaySettings.theme === 'dark' || initialDisplaySettings.theme === 'paper'
      ? initialDisplaySettings.theme
      : 'paper'
  );
  const [showParallelFlows, setShowParallelFlows] = useState<boolean>(() =>
    typeof initialDisplaySettings.showParallelFlows === 'boolean'
      ? initialDisplaySettings.showParallelFlows
      : hasMultipleSubstrates
  );
  // 'live' = active flow; 'compare-all' = parallel lanes for all ProcessFlowVariants; or specific flowVariantId
  const [flowVariantView, setFlowVariantView] = useState<string>(() => {
    const saved = initialDisplaySettings.flowVariantView;
    if (!saved) return 'live';
    if (saved === 'live' || saved === 'compare-all') return saved;
    return flowVariants.some((fv) => fv.id === saved) ? saved : 'live';
  });
  const [showVariants, setShowVariants] = useState<boolean>(
    () => initialDisplaySettings.showVariants ?? true
  );
  const [showToolInfo, setShowToolInfo] = useState<boolean>(
    () => initialDisplaySettings.showToolInfo ?? true
  );
  const [showLegend] = useState<boolean>(true);
  const [includeSubstrateFrame, setIncludeSubstrateFrame] = useState<boolean>(
    () => initialDisplaySettings.includeSubstrateFrame ?? true
  );
  const [milestonesOnly, setMilestonesOnly] = useState<boolean>(
    () => initialDisplaySettings.milestonesOnly ?? false
  );
  const [blockLastStepOnly, setBlockLastStepOnly] = useState<boolean>(
    () => initialDisplaySettings.blockLastStepOnly ?? false
  );
  const [includeBlockStepsDesc, setIncludeBlockStepsDesc] = useState<boolean>(
    () => initialDisplaySettings.includeBlockStepsDesc ?? false
  );
  const [renderMode, setRenderMode] = useState<'hatch' | 'solid'>(() =>
    initialDisplaySettings.renderMode === 'hatch' || initialDisplaySettings.renderMode === 'solid'
      ? initialDisplaySettings.renderMode
      : defaultRenderMode
  );
  const [showOutlines, setShowOutlines] = useState<boolean>(
    () => initialDisplaySettings.showOutlines ?? defaultShowOutlines
  );
  const [chartSource, setChartSource] = useState<'slice' | 'bevel'>(() =>
    initialDisplaySettings.chartSource === 'slice' || initialDisplaySettings.chartSource === 'bevel'
      ? initialDisplaySettings.chartSource
      : 'slice'
  );
  const [showBevelWarnings, setShowBevelWarnings] = useState<boolean>(
    () => initialDisplaySettings.showBevelWarnings ?? false
  );
  const [fontScale, setFontScale] = useState<number>(() => {
    const v = initialDisplaySettings.fontScale;
    return typeof v === 'number' && Number.isFinite(v)
      ? Math.max(0.75, Math.min(1.5, v))
      : 1;
  });
  const fs = useCallback((base: number) => String(+(base * fontScale).toFixed(2)), [fontScale]);

  // Persist display settings inside the current project (debounced + flushed on close)
  const onSaveFlowchartDisplaySettingsRef = useRef(onSaveFlowchartDisplaySettings);
  onSaveFlowchartDisplaySettingsRef.current = onSaveFlowchartDisplaySettings;
  const latestDisplaySettingsRef = useRef<ProjectFlowchartDisplaySettings>({
    flowMode,
    snakeCols,
    viewScaleMode,
    manualScale,
    theme,
    showParallelFlows: hasMultipleSubstrates
      ? showParallelFlows
      : initialDisplaySettings.showParallelFlows,
    flowVariantView,
    showVariants,
    showToolInfo,
    includeSubstrateFrame,
    milestonesOnly,
    blockLastStepOnly,
    includeBlockStepsDesc,
    renderMode,
    showOutlines,
    chartSource,
    showBevelWarnings,
    fontScale,
  });
  latestDisplaySettingsRef.current = {
    flowMode,
    snakeCols,
    viewScaleMode,
    manualScale,
    theme,
    showParallelFlows: hasMultipleSubstrates
      ? showParallelFlows
      : initialDisplaySettings.showParallelFlows,
    flowVariantView,
    showVariants,
    showToolInfo,
    includeSubstrateFrame,
    milestonesOnly,
    blockLastStepOnly,
    includeBlockStepsDesc,
    renderMode,
    showOutlines,
    chartSource,
    showBevelWarnings,
    fontScale,
  };
  const didMountPersistRef = useRef(false);
  const hasPendingPersistRef = useRef(false);

  useEffect(() => {
    if (!didMountPersistRef.current) {
      didMountPersistRef.current = true;
      return;
    }
    if (!onSaveFlowchartDisplaySettingsRef.current) return;
    hasPendingPersistRef.current = true;
    const timer = window.setTimeout(() => {
      hasPendingPersistRef.current = false;
      onSaveFlowchartDisplaySettingsRef.current?.(latestDisplaySettingsRef.current);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [
    flowMode,
    snakeCols,
    viewScaleMode,
    manualScale,
    theme,
    showParallelFlows,
    hasMultipleSubstrates,
    initialDisplaySettings.showParallelFlows,
    flowVariantView,
    showVariants,
    showToolInfo,
    includeSubstrateFrame,
    milestonesOnly,
    blockLastStepOnly,
    includeBlockStepsDesc,
    renderMode,
    showOutlines,
    chartSource,
    showBevelWarnings,
    fontScale,
  ]);

  useEffect(() => {
    return () => {
      if (hasPendingPersistRef.current && onSaveFlowchartDisplaySettingsRef.current) {
        hasPendingPersistRef.current = false;
        onSaveFlowchartDisplaySettingsRef.current(latestDisplaySettingsRef.current);
      }
    };
  }, []);

  const [internalZScale, setInternalZScale] = useState<number>(2.0);
  const zScale = zScaleProp ?? internalZScale;
  const setZScale = onChangeZScale ?? setInternalZScale;

  const [internalZAspect1to1, setInternalZAspect1to1] = useState<boolean>(false);
  const zAspect1to1 = zAspect1to1Prop ?? internalZAspect1to1;
  const setZAspect1to1 = onChangeZAspect1to1 ?? setInternalZAspect1to1;

  const [internalSharedYScale, setInternalSharedYScale] = useState<boolean>(true);
  const sharedYScale = lockSharedYScaleProp ?? internalSharedYScale;
  const toggleSharedYScale =
    onToggleLockSharedYScale ?? (() => setInternalSharedYScale((prev) => !prev));

  const [internalPiecewiseMode, setInternalPiecewiseMode] = useState<PiecewiseZMode>('linear');
  const piecewiseMode = piecewiseModeProp ?? internalPiecewiseMode;
  const setPiecewiseMode = onChangePiecewiseMode ?? setInternalPiecewiseMode;

  const [internalAutoCompression, setInternalAutoCompression] = useState<number>(0.75);
  const autoCompression = autoCompressionProp ?? internalAutoCompression;
  const setAutoCompression = onChangeAutoCompression ?? setInternalAutoCompression;

  const [internalCustomZConfig, setInternalCustomZConfig] = useState<CustomZZonesConfig>({
    breakpointsNm: [],
    zoneGains: [1],
  });
  const customZConfig = customZConfigProp ?? internalCustomZConfig;
  const setCustomZConfig = onChangeCustomZConfig ?? setInternalCustomZConfig;

  const [showPiecewisePopover, setShowPiecewisePopover] = useState<boolean>(false);
  const piecewiseMenuRef = useRef<HTMLDivElement>(null);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [flowchartCopied, setFlowchartCopied] = useState<'png' | 'svg' | null>(null);
  const flowchartCopyTimerRef = useRef<number | null>(null);
  const [targetZSubstrateId, setTargetZSubstrateId] = useState<string>(
    () => activeSubstrateId || substratesList[0]?.id || ''
  );
  const [localZScalingBySubId, setLocalZScalingBySubId] = useState<
    Record<string, ResolvedZScaling>
  >({});

  const effectiveCompareFlowVariants =
    flowVariantView === 'compare-all' && flowVariants.length > 1;
  const effectiveParallelSubstrates =
    hasMultipleSubstrates && showParallelFlows && !effectiveCompareFlowVariants;

  const activeZConfig = useMemo<ResolvedZScaling>(
    () => ({
      zScale,
      zAspect1to1,
      lockSharedYScale: sharedYScale,
      piecewiseMode,
      autoCompression,
      customZConfig,
    }),
    [zScale, zAspect1to1, sharedYScale, piecewiseMode, autoCompression, customZConfig]
  );

  const getZConfigForSubstrate = useCallback(
    (substrateId?: string): ResolvedZScaling => {
      if (!substrateId || substrateId === activeSubstrateId) {
        return activeZConfig;
      }
      if (!onUpdateSubstrateFlow && localZScalingBySubId[substrateId]) {
        return localZScalingBySubId[substrateId];
      }
      const sub = substratesList.find((s) => s.id === substrateId);
      return resolveZScaling(sub?.flow.zScaling);
    },
    [
      activeSubstrateId,
      activeZConfig,
      onUpdateSubstrateFlow,
      localZScalingBySubId,
      substratesList,
    ]
  );

  const effectiveTargetZSubId =
    effectiveParallelSubstrates &&
    targetZSubstrateId &&
    substratesList.some((s) => s.id === targetZSubstrateId)
      ? targetZSubstrateId
      : activeSubstrateId || substratesList[0]?.id || '';

  const updateZConfigForSubstrate = useCallback(
    (substrateId: string, patch: Partial<ResolvedZScaling>) => {
      if (
        !effectiveParallelSubstrates ||
        !substrateId ||
        substrateId === activeSubstrateId
      ) {
        if (patch.zScale !== undefined) setZScale(patch.zScale);
        if (patch.zAspect1to1 !== undefined) setZAspect1to1(patch.zAspect1to1);
        if (
          patch.lockSharedYScale !== undefined &&
          patch.lockSharedYScale !== activeZConfig.lockSharedYScale
        ) {
          toggleSharedYScale();
        }
        if (patch.piecewiseMode !== undefined) setPiecewiseMode(patch.piecewiseMode);
        if (patch.autoCompression !== undefined) {
          setAutoCompression(patch.autoCompression);
        }
        if (patch.customZConfig !== undefined) setCustomZConfig(patch.customZConfig);
        return;
      }

      const targetSub = substratesList.find((s) => s.id === substrateId);
      const currentZ = getZConfigForSubstrate(substrateId);
      const nextZ: ResolvedZScaling = {
        ...currentZ,
        ...patch,
      };
      if (onUpdateSubstrateFlow && targetSub) {
        onUpdateSubstrateFlow(substrateId, {
          ...targetSub.flow,
          zScaling: nextZ,
        });
      } else {
        setLocalZScalingBySubId((prev) => ({
          ...prev,
          [substrateId]: nextZ,
        }));
      }
    },
    [
      effectiveParallelSubstrates,
      activeSubstrateId,
      activeZConfig.lockSharedYScale,
      setZScale,
      setZAspect1to1,
      toggleSharedYScale,
      setPiecewiseMode,
      setAutoCompression,
      setCustomZConfig,
      substratesList,
      getZConfigForSubstrate,
      onUpdateSubstrateFlow,
    ]
  );

  const canSwitchSubstratesInPlace = Boolean(onSelectSubstrate || onSelectSubstrateStep);

  const handleSwitchActiveSubstrate = useCallback(
    (nextSubstrateId: string) => {
      if (!nextSubstrateId || nextSubstrateId === activeSubstrateId) return;
      setFlowVariantView('live');
      setTargetZSubstrateId(nextSubstrateId);
      if (onSelectSubstrate) {
        onSelectSubstrate(nextSubstrateId);
      } else if (onSelectSubstrateStep) {
        onSelectSubstrateStep(nextSubstrateId, 0);
      }
    },
    [activeSubstrateId, onSelectSubstrate, onSelectSubstrateStep]
  );

  const handleCycleSubstrate = useCallback(() => {
    if (substratesList.length < 2) return;
    const curIdx = substratesList.findIndex((s) => s.id === activeSubstrateId);
    const nextIdx = curIdx >= 0 ? (curIdx + 1) % substratesList.length : 0;
    const nextSub = substratesList[nextIdx];
    if (nextSub) handleSwitchActiveSubstrate(nextSub.id);
  }, [substratesList, activeSubstrateId, handleSwitchActiveSubstrate]);

  const selectedPreviewFlowVariant = useMemo(() => {
    if (flowVariantView === 'live' || flowVariantView === 'compare-all') return null;
    return flowVariants.find((fv) => fv.id === flowVariantView) || null;
  }, [flowVariants, flowVariantView]);

  const activeLiveFlowVariant = useMemo(() => {
    if (!activeFlowVariantId) return null;
    const match = flowVariants.find((fv) => fv.id === activeFlowVariantId);
    if (match && doesProjectMatchFlowVariant(effectiveProject, match)) {
      return match;
    }
    return null;
  }, [effectiveProject, flowVariants, activeFlowVariantId]);

  const previewProject = useMemo(() => {
    if (selectedPreviewFlowVariant) {
      return buildProjectWithFlowVariant(effectiveProject, selectedPreviewFlowVariant);
    }
    return effectiveProject;
  }, [effectiveProject, selectedPreviewFlowVariant]);

  const previewFlowForActiveSubstrate = useMemo(() => {
    const actId = activeSubstrateId || previewProject.activeSubstrateId;
    return (
      previewProject.substrates.find((s) => s.id === actId)?.flow ||
      previewProject.substrates[0]?.flow ||
      flow
    );
  }, [previewProject, activeSubstrateId, flow]);

  // Effective projectContext when previewing a different Project Flow Variant
  const effectiveProjectContext = useMemo<SimulationProjectContext | undefined>(() => {
    if (!selectedPreviewFlowVariant) {
      return projectContext;
    }
    return buildSimulationProjectContext(previewProject);
  }, [projectContext, selectedPreviewFlowVariant, previewProject]);

  const substrateNameById = useMemo(() => {
    const map = new Map<string, string>();
    substratesList.forEach((s) => map.set(s.id, s.name));
    return map;
  }, [substratesList]);

  // Aggregate scope checks across rendered flows
  const scopeFlows = useMemo(() => {
    if (effectiveParallelSubstrates) {
      return previewProject.substrates.map((s) => s.flow);
    }
    return [previewFlowForActiveSubstrate];
  }, [
    effectiveParallelSubstrates,
    previewProject.substrates,
    previewFlowForActiveSubstrate,
  ]);

  const hasBookmarkedSteps = useMemo(
    () => scopeFlows.some((f) => f.steps.some((s) => Boolean(s.bookmarked))),
    [scopeFlows]
  );

  const variantStepCount = useMemo(
    () =>
      scopeFlows.reduce(
        (sum, f) =>
          sum +
          f.steps.filter((s) => s.enabled && s.variants && s.variants.length > 1).length,
        0
      ),
    [scopeFlows]
  );

  const hasBlocks = useMemo(
    () =>
      scopeFlows.some((f) =>
        f.steps.some((s) => s.enabled && Boolean(s.blockId))
      ),
    [scopeFlows]
  );

  const getStepLetter = (idx: number, prefix?: string) => {
    const core = idx < 26 ? String.fromCharCode(97 + idx) : `${idx + 1}`;
    return prefix ? `(${prefix}${core})` : `(${core})`;
  };

  const formatStepSubtitle = useCallback(
    (
      step: ProcessStep,
      customSubtitle?: string,
      reticleName?: string
    ): string => {
      if (customSubtitle) return customSubtitle;
      const sidePrefix =
        step.side === 'back' ? '[Backside] ' : step.side === 'both' ? '[Both Sides] ' : '';

      if (step.type === 'deposition') {
        return `${sidePrefix}${step.deposition?.method || 'CVD'} · ${formatThickness(
          step.deposition?.thickness || step.thickness || 200,
          thicknessUnit
        )}`;
      }
      if (step.type === 'lithography') {
        const coatLabel =
          step.lithography?.coatMethod === 'dry-film'
            ? 'Dry Film Litho'
            : step.lithography?.coatMethod === 'lor-bilayer'
            ? `LOR Bilayer (${formatThickness(step.lithography?.lorUndercut ?? 350, thicknessUnit)} UC)`
            : 'Photolithography';
        return `${sidePrefix}${coatLabel} · ${step.lithography?.polarity} resist · ${
          step.lithography?.maskField === 'light-field' ? 'light-field' : 'dark-field'
        }${reticleName ? ` · ${reticleName}` : ''}`;
      }
      if (step.type === 'etch') {
        return `${sidePrefix}Etch: ${step.etch?.etchType?.toUpperCase()} · depth ${formatThickness(
          step.etch?.depth || step.thickness || 200,
          thicknessUnit
        )}${
          step.etch?.ardeEnabled &&
          ['rie', 'drie-bosch', 'ion-beam', 'ashing'].includes(step.etch?.etchType || 'rie')
            ? ' · ARDE'
            : ''
        }${
          step.etch?.etchType === 'drie-bosch' && step.etch?.oxideNotchEffect
            ? ' · SiO₂ Notch'
            : ''
        }`;
      }
      if (step.type === 'strip') {
        return `${sidePrefix}${step.strip?.stripType} · ${step.strip?.solvent || 'solvent'}`;
      }
      if (step.type === 'liftoff') return `${sidePrefix}Metal Lift-off`;
      if (step.type === 'cmp') return `${sidePrefix}Grind / Polish / Planarize`;
      if (step.type === 'bonding') {
        const sourceLabel =
          step.bonding?.sourceType === 'project-substrate'
            ? (step.bonding.sourceSubstrateId &&
                substrateNameById.get(step.bonding.sourceSubstrateId)) ||
              step.bonding?.importedFlowTitle ||
              step.bonding?.sourceSubstrateId ||
              'Project Wafer'
            : step.bonding?.sourceType === 'imported-flow'
            ? step.bonding?.importedFlowTitle || 'Imported Wafer'
            : 'Custom Substrate';
        return `${sidePrefix}Wafer Bonding (${step.bonding?.bondingMethod || 'fusion'}) · ${sourceLabel}`;
      }
      if (step.type === 'dicing') {
        return `${sidePrefix}Dicing (${step.dicing?.method || 'blade'}) · ${
          step.dicing?.streets?.length || 1
        } cut${(step.dicing?.streets?.length || 1) === 1 ? '' : 's'} · kerf ${formatThickness(
          step.dicing?.kerfWidth || 400,
          thicknessUnit
        )}`;
      }
      if (step.type === 'tape-frame') {
        return `${sidePrefix}Tape & Frame (${
          step.tapeFrame?.action === 'demount' ? 'UV Demount' : 'Mount'
        })`;
      }
      if (step.type === 'anneal') {
        const a = step.anneal;
        if (!a) return `${sidePrefix}Thermal Anneal`;
        const tempTag = a.temperatureC ? ` · ${a.temperatureC}°C` : '';
        if (a.mode === 'reflow') {
          return `${sidePrefix}Thermal Reflow (${a.reflowStrength ?? 60}%)${tempTag}`;
        }
        if (a.mode === 'diffusion') {
          return `${sidePrefix}Thermal Diffusion · ${formatThickness(a.diffusionDepth ?? 300, thicknessUnit)}${tempTag}`;
        }
        return `${sidePrefix}Thermal Anneal${a.shrinkagePercent ? ` · -${a.shrinkagePercent}%` : ''}${tempTag}`;
      }
      if (step.type === 'edge-trim') {
        const et = step.edgeTrim;
        const w = (et?.trimWidthMm ?? 1.5).toFixed(2);
        const depthLabel =
          et?.depthMode === 'through-core'
            ? 'through-wafer'
            : et?.depthMode === 'remove-top-layers'
            ? 'top layers'
            : `${et?.trimDepthUm ?? 50} µm deep`;
        return `${sidePrefix}Edge Trim (${et?.method || 'blade'}) · ${w} mm · ${depthLabel}`;
      }
      return `${sidePrefix}${step.type}`;
    },
    [thicknessUnit, substrateNameById]
  );

  const buildStagesForFlow = useCallback(
    (
      targetFlow: ProcessFlow,
      simContext: SimulationProjectContext | undefined,
      options: {
        letterPrefix?: string;
        includeAltVariants: boolean;
        baselineFlowVariant?: ProcessFlowVariant;
      }
    ): FlowchartStage[] => {
      const list: FlowchartStage[] = [];
      const targetWaferW = targetFlow.substrateWidth || 10000;

      const enabledEntries: {
        step: ProcessStep;
        stepIndex: number;
        enabledSimIndex: number;
      }[] = [];
      let enabledCounter = 0;
      targetFlow.steps.forEach((step, stepIndex) => {
        if (step.enabled) {
          enabledEntries.push({ step, stepIndex, enabledSimIndex: enabledCounter });
          enabledCounter += 1;
        }
      });

      const flowHasBlocks = enabledEntries.some(({ step }) => Boolean(step.blockId));
      const flowHasBookmarks = targetFlow.steps.some((s) => Boolean(s.bookmarked));
      const lastByBlock = new Map<string, number>();
      for (const { step, stepIndex } of enabledEntries) {
        if (step.blockId) lastByBlock.set(step.blockId, stepIndex);
      }

      const subLayers = targetFlow.substrateLayers || [
        {
          id: 'sub_default',
          name: 'Bulk Silicon <100>',
          materialId: targetFlow.substrateMaterialId || 'mat_si_sub',
          thickness: targetFlow.substrateThickness || 3000,
        },
      ];

      if (includeSubstrateFrame && !(milestonesOnly && flowHasBookmarks)) {
        const subMesh = simulateCrossSection(targetFlow, -1, simContext);
        const subPolys = buildRenderPolygons(subMesh, targetFlow.materials);
        const subDesc = subLayers
          .map((l) => `${l.name || l.materialId} (${formatThickness(l.thickness, thicknessUnit)})`)
          .join(' · ');

        list.push({
          key: `stage_substrate_${targetFlow.id}`,
          kind: 'substrate',
          letter: getStepLetter(0, options.letterPrefix),
          flowStepIndex: -1,
          step: {
            id: 'step_init_sub',
            title: 'Starting Substrate Stack',
            type: 'deposition',
            enabled: true,
          },
          mesh: subMesh,
          polygons: subPolys,
          waferWidth: targetWaferW,
          customSubtitle: `Pre-fab Stack: ${subDesc}`,
          totalVariantCount: 0,
          altVariants: [],
          extraDescH: 0,
        });
      }

      let filtered = enabledEntries;
      if (blockLastStepOnly && flowHasBlocks) {
        filtered = filtered.filter(
          ({ step, stepIndex }) =>
            !step.blockId || lastByBlock.get(step.blockId) === stepIndex
        );
      }
      if (milestonesOnly && flowHasBookmarks) {
        filtered = filtered.filter(({ step }) => Boolean(step.bookmarked));
      }

      const letterOffset = list.length;

      filtered.forEach(({ step, stepIndex, enabledSimIndex }, renderIdx) => {
        const mesh = simulateCrossSection(targetFlow, enabledSimIndex, simContext);
        const polygons = buildRenderPolygons(mesh, targetFlow.materials);
        const block = targetFlow.blocks?.find((b) => b.id === step.blockId);
        const maskId = step.lithography?.maskId;
        const mask = maskId ? targetFlow.masks?.find((m) => m.id === maskId) : undefined;

        const isBlockCollapsed = Boolean(blockLastStepOnly && flowHasBlocks && block);
        const blockEntries =
          isBlockCollapsed && block
            ? enabledEntries.filter((item) => item.step.blockId === block.id)
            : [];
        const blockStepsSummary =
          isBlockCollapsed && blockEntries.length > 0
            ? blockEntries.map(({ step: bStep }) => bStep.title).join(' → ')
            : undefined;
        const blockStepRefs =
          isBlockCollapsed && blockEntries.length > 0
            ? blockEntries.map(({ step: bStep, stepIndex: bIdx }) => ({
                stepIndex: bIdx,
                title: bStep.title,
              }))
            : undefined;

        const blockVariantSteps = isBlockCollapsed
          ? blockEntries.filter((item) => (item.step.variants?.length || 0) > 1)
          : [];
        const activeVar =
          !isBlockCollapsed && step.variants && step.variants.length > 1
            ? getActiveStepVariant(step)
            : isBlockCollapsed && blockVariantSteps.length > 0
            ? getActiveStepVariant(blockVariantSteps[0].step)
            : null;
        const totalVariantCount = isBlockCollapsed
          ? blockVariantSteps.reduce((sum, item) => sum + (item.step.variants?.length || 0), 0)
          : step.variants?.length || 0;
        const blockActiveVariantName = isBlockCollapsed
          ? blockVariantSteps.length === 1
            ? activeVar?.name
            : blockVariantSteps.length > 1
            ? `${blockVariantSteps.length} branches`
            : undefined
          : activeVar?.name;

        const baselineVarId = options.baselineFlowVariant?.stepVariantIds[step.id];
        const variantDiffersFromBaseline = isBlockCollapsed
          ? Boolean(
              options.baselineFlowVariant &&
                blockVariantSteps.some(({ step: bStep }) => {
                  const bActive = getActiveStepVariant(bStep);
                  const bBaseId = options.baselineFlowVariant?.stepVariantIds[bStep.id];
                  return bActive && bBaseId && bActive.id !== bBaseId;
                })
            )
          : Boolean(
              options.baselineFlowVariant &&
                activeVar &&
                baselineVarId &&
                activeVar.id !== baselineVarId
            );

        const blkFontNum = 8.5 * fontScale;
        const maxBlockChars = Math.max(
          14,
          Math.floor((CARD_W - PAD_X * 2 - 4) / Math.max(3.5, blkFontNum * 0.62))
        );
        const maxBlockIndentedChars = Math.max(
          12,
          Math.floor((CARD_W - PAD_X * 2 - 12) / Math.max(3.5, blkFontNum * 0.62))
        );
        const buildBlockStepLines = (
          entries: typeof blockEntries
        ): NonNullable<FlowchartStage['blockStepLines']> => {
          const lines: NonNullable<FlowchartStage['blockStepLines']> = [
            {
              text: `BLOCK STEPS (${entries.length}):`,
              kind: 'header',
            },
          ];
          entries.forEach(({ step: bStep, stepIndex: bIdx }) => {
            const bMaskId = bStep.lithography?.maskId;
            const bMask = bMaskId
              ? targetFlow.masks?.find((m) => m.id === bMaskId)
              : undefined;
            const bReticle = bMask ? `${bMask.layerCode} ${bMask.name}` : undefined;
            const rawMatId =
              bStep.type === 'deposition'
                ? bStep.materialId
                : bStep.type === 'lithography'
                ? bStep.lithography?.resistMaterialId
                : bStep.type === 'etch'
                ? bStep.etch?.targetMaterialId
                : bStep.type === 'strip' || bStep.type === 'liftoff'
                ? bStep.strip?.targetMaterialId
                : bStep.type === 'anneal'
                ? bStep.anneal?.targetMaterialId
                : undefined;
            const matLabel =
              rawMatId && rawMatId !== 'all'
                ? (() => {
                    const mat = targetFlow.materials.find((m) => m.id === rawMatId);
                    return mat ? mat.name : undefined;
                  })()
                : undefined;
            const baseSpec = formatStepSubtitle(bStep, undefined, bReticle);
            const specText = matLabel ? `${matLabel} · ${baseSpec}` : baseSpec;
            const titleLine = `${bIdx + 1}. ${bStep.title}`;
            const combinedOneLine = `${titleLine} · ${specText}`;
            if (combinedOneLine.length <= maxBlockChars) {
              lines.push({ text: combinedOneLine, kind: 'step' });
            } else {
              wrapSvgTextLines(titleLine, maxBlockChars).forEach((ln) =>
                lines.push({ text: ln, kind: 'step' })
              );
              wrapSvgTextLines(specText, maxBlockIndentedChars).forEach((ln) =>
                lines.push({ text: ln, kind: 'spec' })
              );
            }
            const noteText = bStep.notes?.trim();
            if (noteText) {
              wrapSvgTextLines(`Note: ${noteText}`, maxBlockIndentedChars).forEach((ln) =>
                lines.push({ text: ln, kind: 'note' })
              );
            }
          });
          return lines;
        };

        let blockStepLines: FlowchartStage['blockStepLines'] = undefined;
        let maxLineCount = 0;
        if (isBlockCollapsed && includeBlockStepsDesc && blockEntries.length > 0) {
          blockStepLines = buildBlockStepLines(blockEntries);
          maxLineCount = blockStepLines.length;
        }

        const altVariants: FlowchartVariantNode[] = [];
        if (options.includeAltVariants) {
          if (isBlockCollapsed && blockVariantSteps.length > 0) {
            blockVariantSteps.forEach(({ step: bStep, stepIndex: bStepIdx }) => {
              const bActive = getActiveStepVariant(bStep);
              bStep.variants?.forEach((variant) => {
                if (bActive && variant.id === bActive.id) return;
                const variantStep: ProcessStep = {
                  ...switchStepVariant(bStep, variant.id),
                  enabled: true,
                };
                const variantFlow: ProcessFlow = {
                  ...targetFlow,
                  steps: targetFlow.steps.map((s, idx) =>
                    idx === bStepIdx ? variantStep : s
                  ),
                };
                const vMesh = simulateCrossSection(
                  variantFlow,
                  enabledSimIndex,
                  simContext
                );
                const vPolys = buildRenderPolygons(vMesh, targetFlow.materials);
                const vMaskId = variantStep.lithography?.maskId;
                const vMask = vMaskId
                  ? targetFlow.masks?.find((m) => m.id === vMaskId)
                  : undefined;
                const varBlockStepLines =
                  includeBlockStepsDesc && blockEntries.length > 0
                    ? buildBlockStepLines(
                        blockEntries.map((item) =>
                          item.stepIndex === bStepIdx
                            ? { ...item, step: variantStep }
                            : item
                        )
                      )
                    : undefined;
                if (varBlockStepLines && varBlockStepLines.length > maxLineCount) {
                  maxLineCount = varBlockStepLines.length;
                }
                altVariants.push({
                  variantId: variant.id,
                  variantName: variant.name,
                  sourceStepIndex: bStepIdx,
                  blockVariantSummary: `${bStep.title}: ${variant.name}`,
                  step: variantStep,
                  mesh: vMesh,
                  polygons: vPolys,
                  reticleName: vMask ? `${vMask.layerCode} ${vMask.name}` : undefined,
                  blockStepLines: varBlockStepLines,
                });
              });
            });
          } else if (step.variants && step.variants.length > 1) {
            step.variants.forEach((variant) => {
              if (activeVar && variant.id === activeVar.id) return;
              const variantStep: ProcessStep = {
                ...switchStepVariant(step, variant.id),
                enabled: true,
              };
              const variantFlow: ProcessFlow = {
                ...targetFlow,
                steps: targetFlow.steps.map((s, idx) =>
                  idx === stepIndex ? variantStep : s
                ),
              };
              const vMesh = simulateCrossSection(variantFlow, enabledSimIndex, simContext);
              const vPolys = buildRenderPolygons(vMesh, targetFlow.materials);
              const vMaskId = variantStep.lithography?.maskId;
              const vMask = vMaskId
                ? targetFlow.masks?.find((m) => m.id === vMaskId)
                : undefined;
              altVariants.push({
                variantId: variant.id,
                variantName: variant.name,
                sourceStepIndex: stepIndex,
                step: variantStep,
                mesh: vMesh,
                polygons: vPolys,
                reticleName: vMask ? `${vMask.layerCode} ${vMask.name}` : undefined,
              });
            });
          }
        }

        const blkLnStep = Math.max(12, Math.ceil(blkFontNum * 1.32));
        const blkTopPad = Math.max(12, Math.ceil(blkFontNum + 4));
        const extraDescH = maxLineCount > 0 ? blkTopPad + maxLineCount * blkLnStep + 10 : 0;

        const bondSourceLabel =
          step.type === 'bonding' &&
          step.bonding?.sourceType === 'project-substrate' &&
          step.bonding.sourceSubstrateId
            ? substrateNameById.get(step.bonding.sourceSubstrateId) ||
              step.bonding.importedFlowTitle ||
              'Linked Wafer'
            : undefined;

        list.push({
          key: step.id,
          kind: 'step',
          letter: getStepLetter(renderIdx + letterOffset, options.letterPrefix),
          flowStepIndex: stepIndex,
          step,
          mesh,
          polygons,
          waferWidth: targetWaferW,
          blockId: block?.id,
          blockName: block?.name,
          blockColor: block?.color,
          blockStepsSummary,
          reticleName: mask ? `${mask.layerCode} ${mask.name}` : undefined,
          activeVariantId: activeVar?.id,
          activeVariantName: blockActiveVariantName,
          variantDiffersFromBaseline,
          totalVariantCount,
          altVariants,
          blockStepLines,
          blockStepRefs,
          extraDescH,
          bondSourceLabel,
        });
      });

      return list;
    },
    [
      includeSubstrateFrame,
      milestonesOnly,
      blockLastStepOnly,
      includeBlockStepsDesc,
      thicknessUnit,
      formatStepSubtitle,
      substrateNameById,
      fontScale,
    ]
  );

  // Build Base Lanes (Single flow, Parallel Substrates, or Compare All Flow Variants)
  const { lanes: baseLanes, bondLinks } = useMemo<{
    lanes: FlowchartLane[];
    bondLinks: BondLink[];
  }>(() => {
    if (effectiveCompareFlowVariants) {
      const baselineFv = flowVariants[0];
      const actId = activeSubstrateId || effectiveProject.activeSubstrateId;
      const builtLanes: FlowchartLane[] = flowVariants.map((fv, idx) => {
        const fvProject = buildProjectWithFlowVariant(effectiveProject, fv);
        const fvFlow =
          fvProject.substrates.find((s) => s.id === actId)?.flow ||
          fvProject.substrates[0]?.flow ||
          flow;
        const matchesLive = doesProjectMatchFlowVariant(effectiveProject, fv);
        const isMarkedActive = activeFlowVariantId === fv.id && matchesLive;
        const fvContext = buildSimulationProjectContext(fvProject);

        const stages = buildStagesForFlow(fvFlow, fvContext, {
          includeAltVariants: false,
          baselineFlowVariant: idx > 0 ? baselineFv : undefined,
        });

        return {
          id: fv.id,
          kind: 'flow-variant',
          flowVariantId: fv.id,
          title: fv.name,
          badgeText: isMarkedActive ? 'ACTIVE' : matchesLive ? 'LIVE' : `ROUTE ${idx + 1}`,
          subBadgeText: `${fvFlow.steps.filter((s) => s.enabled).length} steps`,
          color: fv.color || LANE_FALLBACK_COLORS[idx % LANE_FALLBACK_COLORS.length],
          isActive: isMarkedActive,
          flow: fvFlow,
          waferWidth: fvFlow.substrateWidth || 10000,
          stages,
          endLabel: `END · ${fv.name.toUpperCase()}`,
        };
      });
      return { lanes: builtLanes, bondLinks: [] };
    }

    if (effectiveParallelSubstrates) {
      const builtLanes: FlowchartLane[] = previewProject.substrates.map((sub, idx) => {
        const isAct = sub.id === activeSubstrateId;
        const subFlow = sub.flow;

        const stages = buildStagesForFlow(subFlow, effectiveProjectContext, {
          letterPrefix: `W${idx + 1}·`,
          includeAltVariants: showVariants,
        });

        return {
          id: sub.id,
          kind: 'substrate',
          substrateId: sub.id,
          title: sub.name,
          badgeText: isAct
            ? `${getSubstrateRoleLabel(sub.role).toUpperCase()} · ACTIVE`
            : getSubstrateRoleLabel(sub.role).toUpperCase(),
          subBadgeText: selectedPreviewFlowVariant
            ? selectedPreviewFlowVariant.name
            : activeLiveFlowVariant
            ? activeLiveFlowVariant.name
            : `${(subFlow.substrateWidth / 1000).toFixed(1)} µm`,
          color: sub.color || LANE_FALLBACK_COLORS[idx % LANE_FALLBACK_COLORS.length],
          isActive: isAct,
          flow: subFlow,
          waferWidth: subFlow.substrateWidth || 10000,
          stages,
          endLabel: `END · ${sub.name.toUpperCase()}`,
        };
      });

      const laneIdxBySubId = new Map<string, number>();
      builtLanes.forEach((lane, idx) => {
        if (lane.substrateId) laneIdxBySubId.set(lane.substrateId, idx);
      });

      const links: BondLink[] = [];
      builtLanes.forEach((dstLane, dstLaneIdx) => {
        dstLane.stages.forEach((stage, dstStageIdx) => {
          if (
            stage.kind !== 'step' ||
            stage.step.type !== 'bonding' ||
            stage.step.bonding?.sourceType !== 'project-substrate' ||
            !stage.step.bonding.sourceSubstrateId
          ) {
            return;
          }
          const srcLaneIdx = laneIdxBySubId.get(stage.step.bonding.sourceSubstrateId);
          if (srcLaneIdx === undefined || srcLaneIdx === dstLaneIdx) return;
          const srcLane = builtLanes[srcLaneIdx];
          const srcStageIdx = resolveBondSourceStageIdx(
            srcLane,
            stage.step.bonding.sourceUpToStepId
          );
          if (srcStageIdx < 0) return;
          links.push({
            id: `bond_${dstLane.id}_${stage.key}_from_${srcLane.id}`,
            srcLaneIdx,
            srcStageIdx,
            dstLaneIdx,
            dstStageIdx,
            methodLabel: (stage.step.bonding.bondingMethod || 'fusion').toUpperCase(),
          });
        });
      });

      return { lanes: builtLanes, bondLinks: links };
    }

    // Single flow lane
    const singleStages = buildStagesForFlow(
      previewFlowForActiveSubstrate,
      effectiveProjectContext,
      { includeAltVariants: showVariants }
    );
    const activeSub = substratesList.find((s) => s.id === activeSubstrateId);
    const lane: FlowchartLane = {
      id: previewFlowForActiveSubstrate.id || 'single',
      kind: 'single',
      substrateId: activeSubstrateId,
      title: activeSub?.name || previewFlowForActiveSubstrate.title,
      color: activeSub?.color || '#0284c7',
      isActive: true,
      flow: previewFlowForActiveSubstrate,
      waferWidth: previewFlowForActiveSubstrate.substrateWidth || 10000,
      stages: singleStages,
      endLabel: 'END · FINAL DEVICE STACK',
    };
    return { lanes: [lane], bondLinks: [] };
  }, [
    effectiveCompareFlowVariants,
    effectiveParallelSubstrates,
    flowVariants,
    activeFlowVariantId,
    effectiveProject,
    previewProject,
    flow,
    activeSubstrateId,
    buildStagesForFlow,
    substratesList,
    previewFlowForActiveSubstrate,
    effectiveProjectContext,
    showVariants,
    selectedPreviewFlowVariant,
    activeLiveFlowVariant,
  ]);

  const stages = useMemo(
    () => baseLanes.flatMap((l) => l.stages),
    [baseLanes]
  );

  const waferWidth = flow.substrateWidth || 10000;

  // Per-substrate / per-lane vertical bounds, card heights, and piecewise Z transforms.
  // In multi-substrate Parallel Flows mode, Shared Y shares Y bounds across steps of the SAME substrate,
  // while remaining independent across different substrates.
  // In Compare Flow Variants mode, all lanes represent the same active substrate and share its Z config & bounds.
  const laneZProfiles = useMemo(() => {
    const inspectStages = (laneStages: FlowchartStage[]) => {
      let minY = Infinity;
      let maxY = -Infinity;
      const polygons: RenderedPolygon[] = [];
      const inspect = (mesh: CrossSectionMesh, polys: RenderedPolygon[]) => {
        if (Number.isFinite(mesh.minY) && mesh.minY < minY) minY = mesh.minY;
        if (Number.isFinite(mesh.maxY) && mesh.maxY > maxY) maxY = mesh.maxY;
        for (const poly of polys) {
          if (Number.isFinite(poly.yMin) && poly.yMin < minY) minY = poly.yMin;
          if (Number.isFinite(poly.yMax) && poly.yMax > maxY) maxY = poly.yMax;
          polygons.push(poly);
        }
      };
      laneStages.forEach((st) => {
        inspect(st.mesh, st.polygons);
        st.altVariants.forEach((av) => inspect(av.mesh, av.polygons));
      });
      if (!Number.isFinite(minY)) minY = 0;
      if (!Number.isFinite(maxY)) maxY = 3500;
      if (maxY - minY < 1000) maxY = minY + 1000;
      return {
        bounds: {
          minY,
          maxY,
          span: Math.max(1000, maxY - minY),
        },
        polygons,
      };
    };

    const compareShared = effectiveCompareFlowVariants
      ? inspectStages(baseLanes.flatMap((l) => l.stages))
      : null;

    return baseLanes.map((lane) => {
      const zConfig = effectiveCompareFlowVariants
        ? activeZConfig
        : getZConfigForSubstrate(lane.substrateId);
      const { bounds, polygons } = compareShared ?? inspectStages(lane.stages);
      const laneWaferW = lane.waferWidth || waferWidth;
      const laneScaleX = (CARD_W - PAD_X * 2) / laneWaferW;
      const trueAspectPolyH = bounds.span * laneScaleX;
      const isTrueAspectClamped = trueAspectPolyH < 48 || trueAspectPolyH > 460;
      const availPolyH = zConfig.zAspect1to1
        ? Math.round(Math.max(48, Math.min(460, trueAspectPolyH)))
        : Math.round(BASE_AVAIL_POLY_H * Math.max(0.35, zConfig.zScale / 2.0));
      const subFontNum = 8.8 * fontScale;
      const titleFontNum = 11 * fontScale;
      const subLineH = Math.ceil(subFontNum * 1.24);
      const cardTitleY = Math.max(17, Math.min(24, Math.round(titleFontNum + 8)));
      const cardSubY = Math.min(
        Math.max(35, cardTitleY + Math.ceil(subFontNum * 1.18) + 2),
        45
      );
      const maxSubChars = Math.max(
        8,
        Math.floor((CARD_W - PAD_X * 2 + 4) / Math.max(3.5, subFontNum * 0.61))
      );
      let maxSubLines = 0;
      const measureSub = (text: string) => {
        if (!text) return;
        const lines = wrapSvgTextLines(text, maxSubChars);
        if (lines.length > maxSubLines) maxSubLines = lines.length;
      };
      lane.stages.forEach((st) => {
        const isBlockCard = Boolean(blockLastStepOnly && st.blockName);
        if (isBlockCard) {
          const hasTrunkList = Boolean(st.blockStepLines && st.blockStepLines.length > 0);
          if (!hasTrunkList) {
            measureSub(st.blockStepsSummary || '');
          }
          st.altVariants.forEach((av) => {
            const hasVarList = Boolean(
              (av.blockStepLines && av.blockStepLines.length > 0) || hasTrunkList
            );
            if (!hasVarList) {
              measureSub(av.blockVariantSummary || st.blockStepsSummary || '');
            }
          });
        } else if (showToolInfo) {
          measureSub(formatStepSubtitle(st.step, st.customSubtitle, st.reticleName));
          st.altVariants.forEach((av) =>
            measureSub(formatStepSubtitle(av.step, undefined, av.reticleName))
          );
        }
      });
      const headerH =
        maxSubLines > 0
          ? Math.max(CARD_HEADER_H, cardSubY + (maxSubLines - 1) * subLineH + 12)
          : CARD_HEADER_H;
      const cardH = headerH + availPolyH + PAD_Y;

      const sharedZTransform = computePiecewiseZTransform({
        mode: zConfig.piecewiseMode,
        polygons,
        rawMinY: bounds.minY,
        rawMaxY: bounds.maxY,
        waferWidth: laneWaferW,
        autoCompression: zConfig.autoCompression,
        customConfig: zConfig.customZConfig,
      });

      const autoPreviewTransform =
        zConfig.piecewiseMode === 'auto'
          ? sharedZTransform
          : computePiecewiseZTransform({
              mode: 'auto',
              polygons,
              rawMinY: bounds.minY,
              rawMaxY: bounds.maxY,
              waferWidth: laneWaferW,
              autoCompression: zConfig.autoCompression,
            });

      const zShort = zConfig.zAspect1to1
        ? isTrueAspectClamped
          ? '1:1*'
          : '1:1'
        : `${zConfig.zScale.toFixed(1).replace(/\.0$/, '')}×`;
      const shareShort = zConfig.lockSharedYScale ? 'Shared Y' : 'Fit Step';
      const mapShort =
        zConfig.piecewiseMode !== 'linear' &&
        (sharedZTransform.isActive || !zConfig.lockSharedYScale)
          ? zConfig.piecewiseMode === 'auto'
            ? ' · Auto'
            : ' · Custom'
          : '';

      return {
        zConfig,
        bounds,
        availPolyH,
        headerH,
        cardH,
        isTrueAspectClamped,
        sharedZTransform,
        autoPreviewTransform,
        zBadgeText: `${zShort} · ${shareShort}${mapShort}`,
      };
    });
  }, [
    baseLanes,
    effectiveCompareFlowVariants,
    activeZConfig,
    getZConfigForSubstrate,
    waferWidth,
    fontScale,
    blockLastStepOnly,
    showToolInfo,
    formatStepSubtitle,
  ]);

  const lanes = useMemo<FlowchartLane[]>(
    () =>
      baseLanes.map((lane, idx) => ({
        ...lane,
        cardH: laneZProfiles[idx]?.cardH,
        zBadgeText: effectiveParallelSubstrates
          ? laneZProfiles[idx]?.zBadgeText
          : undefined,
      })),
    [baseLanes, laneZProfiles, effectiveParallelSubstrates]
  );

  // Compute bevel simulator snapshots lazily only when Bevel mode is active
  const bevelSimsByKey = useMemo(() => {
    const map = new Map<
      string,
      { sim: WaferEdgeSimulationResult; filmScale: number }
    >();
    if (chartSource !== 'bevel') return map;

    const computeFilmScale = (sim: WaferEdgeSimulationResult) => {
      let maxNm = 400;
      const microGap = (l: EdgeFilmSegment) => {
        const g = l.airGapBelowNm || 0;
        if (g <= 0) return 0;
        if (l.macroAirGapBelowNm !== undefined) {
          return Math.max(0, g - l.macroAirGapBelowNm);
        }
        return g < 15000 ? g : 0;
      };
      for (const snap of sim.snapshots) {
        for (const col of snap.columns) {
          const f =
            col.frontLayers.reduce(
              (a, l) => a + (l.isMacroWaferCore ? 0 : l.thicknessNm) + microGap(l),
              0
            ) + col.upperSubstrateLayers.reduce((a, l) => a + l.thicknessNm, 0);
          const b = col.backLayers.reduce(
            (a, l) => a + (l.isMacroWaferCore ? 0 : l.thicknessNm) + microGap(l),
            0
          );
          if (f > maxNm) maxNm = f;
          if (b > maxNm) maxNm = b;
        }
      }
      return Math.max(1.5, Math.min(28, 16 / Math.max(0.25, maxNm / 1000)));
    };

    for (const lane of lanes) {
      const baseSim = simulateWaferEdge(
        lane.flow,
        resolveWaferEdgeConfig(lane.flow),
        projectContext
      );
      map.set(lane.id, { sim: baseSim, filmScale: computeFilmScale(baseSim) });

      for (const stage of lane.stages) {
        if (!stage.altVariants || stage.altVariants.length === 0) continue;
        for (const av of stage.altVariants) {
          const srcIdx = av.sourceStepIndex ?? stage.flowStepIndex;
          const vKey = `${lane.id}::${srcIdx}::${av.variantId}`;
          if (map.has(vKey)) continue;
          const origStep = srcIdx >= 0 ? lane.flow.steps[srcIdx] : undefined;
          if (!origStep) continue;
          const vStep = switchStepVariant(origStep, av.variantId);
          const vFlow: ProcessFlow = {
            ...lane.flow,
            steps: lane.flow.steps.map((s, si) => (si === srcIdx ? vStep : s)),
          };
          const vSim = simulateWaferEdge(
            vFlow,
            resolveWaferEdgeConfig(vFlow),
            projectContext
          );
          map.set(vKey, { sim: vSim, filmScale: computeFilmScale(vSim) });
        }
      }
    }
    return map;
  }, [chartSource, lanes, projectContext]);

  const findBevelSnapshot = useCallback(
    (
      sim: WaferEdgeSimulationResult,
      stepIndex: number
    ): WaferEdgeStepSnapshot | null => {
      if (sim.snapshots.length === 0) return null;
      const exact = sim.snapshots.find((s) => s.stepIndex === stepIndex);
      if (exact) return exact;
      let prior = sim.snapshots[0];
      for (const s of sim.snapshots) {
        if (s.stepIndex <= stepIndex) prior = s;
      }
      return prior;
    },
    []
  );

  const collectBevelWarningsForStage = useCallback(
    (
      sim: WaferEdgeSimulationResult,
      stage: FlowchartStage
    ): {
      overallStatus: 'nominal' | 'caution' | 'critical';
      warnings: Array<{
        severity: 'caution' | 'critical';
        title: string;
        detail?: string;
        stepNumbers: number[];
      }>;
      isBlock: boolean;
    } => {
      const refs = stage.blockStepRefs;
      const isBlock = Boolean(refs && refs.length > 1);
      const byKey = new Map<
        string,
        {
          severity: 'caution' | 'critical';
          title: string;
          detail?: string;
          stepNumbers: number[];
        }
      >();
      let overallStatus: 'nominal' | 'caution' | 'critical' = 'nominal';

      const ingestSnap = (snap: WaferEdgeStepSnapshot, stepNumber?: number) => {
        if (snap.overallStatus === 'critical') overallStatus = 'critical';
        else if (snap.overallStatus === 'caution' && overallStatus === 'nominal') {
          overallStatus = 'caution';
        }
        for (const d of snap.diagnostics) {
          if (d.severity === 'nominal') continue;
          const sev: 'caution' | 'critical' =
            d.severity === 'critical' ? 'critical' : 'caution';
          if (sev === 'critical') overallStatus = 'critical';
          else if (overallStatus === 'nominal') overallStatus = 'caution';
          const key = `${sev}::${d.title}::${d.detail || ''}`;
          const existing = byKey.get(key);
          if (existing) {
            if (stepNumber !== undefined && !existing.stepNumbers.includes(stepNumber)) {
              existing.stepNumbers.push(stepNumber);
            }
          } else {
            byKey.set(key, {
              severity: sev,
              title: d.title,
              detail: d.detail,
              stepNumbers: stepNumber !== undefined ? [stepNumber] : [],
            });
          }
        }
      };

      if (refs && refs.length > 0) {
        for (const ref of refs) {
          const snap = sim.snapshots.find((s) => s.stepIndex === ref.stepIndex);
          if (snap) ingestSnap(snap, ref.stepIndex + 1);
        }
      } else {
        const snap = findBevelSnapshot(sim, stage.flowStepIndex);
        if (snap) ingestSnap(snap);
      }

      const warnings = Array.from(byKey.values()).sort((a, b) =>
        a.severity === b.severity ? 0 : a.severity === 'critical' ? -1 : 1
      );
      return { overallStatus, warnings, isBlock };
    },
    [findBevelSnapshot]
  );

  // Wrapped bevel warning detail lines per card (computed only when Bevel + Warnings are both active)
  const bevelWarningLinesByCardKey = useMemo(() => {
    const map = new Map<
      string,
      Array<{ text: string; severity: 'nominal' | 'caution' | 'critical'; isFirst: boolean }>
    >();
    if (chartSource !== 'bevel' || !showBevelWarnings) return map;

    const buildLines = (
      sim: WaferEdgeSimulationResult,
      stage: FlowchartStage
    ): Array<{ text: string; severity: 'nominal' | 'caution' | 'critical'; isFirst: boolean }> => {
      const { warnings, isBlock } = collectBevelWarningsForStage(sim, stage);
      if (warnings.length === 0) {
        return [
          {
            text: isBlock
              ? '● Nominal — no edge warnings in block'
              : '● Nominal — no edge warnings',
            severity: 'nominal',
            isFirst: true,
          },
        ];
      }
      const out: Array<{ text: string; severity: 'nominal' | 'caution' | 'critical'; isFirst: boolean }> = [];
      const titleMaxChars = 39;
      const detailMaxChars = 42;
      const maxShown = isBlock ? 5 : 3;
      const capped = warnings.slice(0, maxShown);
      for (const w of capped) {
        const prefix = w.severity === 'critical' ? '✖ ' : '▲ ';
        const stepTag =
          isBlock && w.stepNumbers.length > 0
            ? `[S${w.stepNumbers.join(',')}] `
            : '';
        const wrappedTitle = wrapSvgTextLines(`${prefix}${stepTag}${w.title}`, titleMaxChars).slice(0, 2);
        wrappedTitle.forEach((txt, i) => {
          out.push({ text: txt, severity: w.severity, isFirst: i === 0 });
        });
        if (w.detail) {
          const wrappedDetail = wrapSvgTextLines(`  ${w.detail}`, detailMaxChars).slice(0, 2);
          wrappedDetail.forEach((txt) => {
            out.push({ text: txt, severity: w.severity, isFirst: false });
          });
        }
      }
      if (warnings.length > capped.length) {
        out.push({
          text: `+${warnings.length - capped.length} more warning${warnings.length - capped.length === 1 ? '' : 's'}…`,
          severity: warnings.some((w) => w.severity === 'critical') ? 'critical' : 'caution',
          isFirst: true,
        });
      }
      return out;
    };

    for (const lane of lanes) {
      const baseEntry = bevelSimsByKey.get(lane.id);
      if (baseEntry) {
        for (const st of lane.stages) {
          const lines = buildLines(baseEntry.sim, st);
          if (lines.length > 0) {
            map.set(`${lane.id}::${st.key}::trunk`, lines);
          }
          if (st.altVariants) {
            for (const av of st.altVariants) {
              const srcIdx = av.sourceStepIndex ?? st.flowStepIndex;
              const vEntry = bevelSimsByKey.get(`${lane.id}::${srcIdx}::${av.variantId}`);
              if (!vEntry) continue;
              const vLines = buildLines(vEntry.sim, st);
              if (vLines.length > 0) {
                map.set(`${lane.id}::${st.key}::${av.variantId}`, vLines);
              }
            }
          }
        }
      }
    }
    return map;
  }, [chartSource, showBevelWarnings, lanes, bevelSimsByKey, collectBevelWarningsForStage]);

  const displayLanes = useMemo<FlowchartLane[]>(() => {
    if (chartSource !== 'bevel' || !showBevelWarnings) return lanes;
    return lanes.map((lane) => ({
      ...lane,
      stages: lane.stages.map((st) => {
        let maxWarnCount = bevelWarningLinesByCardKey.get(`${lane.id}::${st.key}::trunk`)?.length ?? 0;
        if (st.altVariants) {
          for (const av of st.altVariants) {
            const c = bevelWarningLinesByCardKey.get(`${lane.id}::${st.key}::${av.variantId}`)?.length ?? 0;
            if (c > maxWarnCount) maxWarnCount = c;
          }
        }
        if (maxWarnCount === 0) return st;
        const warnExtraH = maxWarnCount * 11.5 + 16;
        return {
          ...st,
          extraDescH: st.extraDescH + warnExtraH,
        };
      }),
    }));
  }, [lanes, chartSource, showBevelWarnings, bevelWarningLinesByCardKey]);

  const targetLaneIdx = useMemo(() => {
    if (effectiveParallelSubstrates) {
      const match = lanes.findIndex((l) => l.substrateId === effectiveTargetZSubId);
      if (match >= 0) return match;
    }
    return 0;
  }, [effectiveParallelSubstrates, lanes, effectiveTargetZSubId]);

  const targetProfile = laneZProfiles[targetLaneIdx] ?? laneZProfiles[0];
  const targetZConfig = targetProfile?.zConfig ?? activeZConfig;
  const targetIsTrueAspectClamped = targetProfile?.isTrueAspectClamped ?? false;
  const targetSharedZTransform = targetProfile?.sharedZTransform ?? {
    mode: 'linear' as const,
    isActive: false,
    rawMinY: 0,
    rawMaxY: 3500,
    breakpoints: [],
    bands: [],
    mapY: (y: number) => y,
    unmapY: (y: number) => y,
  };
  const targetAutoPreviewTransform =
    targetProfile?.autoPreviewTransform ?? targetSharedZTransform;
  const defaultCardH = targetProfile?.cardH ?? CARD_HEADER_H + BASE_AVAIL_POLY_H + PAD_Y;

  const handleSeedCustomFromAuto = useCallback(() => {
    const bps = [...targetAutoPreviewTransform.breakpoints];
    const gains = targetAutoPreviewTransform.bands.map((b) =>
      Math.max(0.01, Math.round(b.localGain * 100) / 100)
    );
    updateZConfigForSubstrate(effectiveTargetZSubId, {
      customZConfig: {
        breakpointsNm: bps,
        zoneGains: gains.length === bps.length + 1 ? gains : [1],
      },
      piecewiseMode: 'custom',
    });
  }, [
    targetAutoPreviewTransform,
    updateZConfigForSubstrate,
    effectiveTargetZSubId,
  ]);

  const handleChangePiecewiseMode = useCallback(
    (next: PiecewiseZMode) => {
      if (
        next === 'custom' &&
        targetZConfig.customZConfig.breakpointsNm.length === 0 &&
        targetAutoPreviewTransform.isActive
      ) {
        handleSeedCustomFromAuto();
        return;
      }
      updateZConfigForSubstrate(effectiveTargetZSubId, { piecewiseMode: next });
    },
    [
      targetZConfig.customZConfig.breakpointsNm.length,
      targetAutoPreviewTransform.isActive,
      handleSeedCustomFromAuto,
      updateZConfigForSubstrate,
      effectiveTargetZSubId,
    ]
  );

  useEffect(() => {
    if (!showPiecewisePopover) return;
    const handleOutside = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest?.('[data-piecewise-z-popover]')) return;
      if (
        piecewiseMenuRef.current &&
        !piecewiseMenuRef.current.contains(e.target as Node)
      ) {
        setShowPiecewisePopover(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setShowPiecewisePopover(false);
      }
    };
    window.addEventListener('pointerdown', handleOutside);
    window.addEventListener('keydown', handleKey, true);
    return () => {
      window.removeEventListener('pointerdown', handleOutside);
      window.removeEventListener('keydown', handleKey, true);
    };
  }, [showPiecewisePopover]);

  // Merged material catalog across active flow & parallel substrates
  const mergedMaterials = useMemo<Material[]>(() => {
    const byId = new Map<string, Material>();
    flow.materials.forEach((m) => byId.set(m.id, m));
    substratesList.forEach((sub) => {
      sub.flow.materials.forEach((m) => {
        if (!byId.has(m.id)) byId.set(m.id, m);
      });
    });
    return Array.from(byId.values());
  }, [flow.materials, substratesList]);

  // Overall materials used across all rendered lanes, trunk & variant nodes
  const allUsedMaterials = useMemo(() => {
    const ids = new Set<string>();
    stages.forEach((st) => {
      st.polygons.forEach((p) => ids.add(p.materialId));
      st.altVariants.forEach((av) => {
        av.polygons.forEach((p) => ids.add(p.materialId));
      });
    });
    return Array.from(ids).map((id) => getMaterialById(mergedMaterials, id));
  }, [stages, mergedMaterials]);

  const layoutGeometry = useMemo(
    () =>
      computeFlowchartLayout(
        displayLanes,
        bondLinks,
        flowMode,
        defaultCardH,
        flowMode === 'snake-2' || flowMode === 'snake-3' ? snakeCols : undefined
      ),
    [displayLanes, bondLinks, flowMode, defaultCardH, snakeCols]
  );

  const uniqueCardHeights = useMemo(() => {
    const set = new Set<number>([defaultCardH]);
    displayLanes.forEach((lane, lIdx) => {
      const lCardH = laneZProfiles[lIdx]?.cardH ?? defaultCardH;
      set.add(lCardH);
      lane.stages.forEach((st) => set.add(lCardH + st.extraDescH));
    });
    return Array.from(set);
  }, [defaultCardH, displayLanes, laneZProfiles]);

  // Wrapped Materials Legend computation
  const legendLayout = useMemo(() => {
    if (!showLegend || allUsedMaterials.length === 0) {
      return { rows: [], height: 0, itemW: 165, rowStep: 22, leadX: 124 };
    }
    const legScale = Math.max(1, fontScale);
    const itemW = Math.round(165 * Math.max(1, fontScale * 0.96));
    const leadX = Math.round(124 * legScale);
    const usableW = Math.max(260, layoutGeometry.contentWidth - (leadX + 26));
    const itemsPerRow = Math.max(1, Math.floor(usableW / itemW));
    const rows: typeof allUsedMaterials[] = [];
    for (let i = 0; i < allUsedMaterials.length; i += itemsPerRow) {
      rows.push(allUsedMaterials.slice(i, i + itemsPerRow));
    }
    const rowStep = Math.round(22 * Math.max(1, fontScale * 1.05));
    return {
      rows,
      height: rows.length * rowStep + Math.round(34 * Math.max(1, fontScale * 0.88)),
      itemW,
      rowStep,
      leadX,
    };
  }, [showLegend, allUsedMaterials, layoutGeometry.contentWidth, fontScale]);

  const masterSvgWidth = layoutGeometry.contentWidth;
  const masterSvgHeight = layoutGeometry.contentHeight + legendLayout.height;

  const cardNaturalW = masterSvgWidth + 66;
  const cardNaturalH = chartCardHeight > 0 ? chartCardHeight : masterSvgHeight + 134;

  useEffect(() => {
    const vp = containerRef.current;
    if (!vp) return;
    const measure = () => {
      const w = vp.clientWidth || window.innerWidth;
      const h = vp.clientHeight || window.innerHeight;
      const cs = window.getComputedStyle(vp);
      const padX =
        Math.ceil((parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0)) ||
        (w < 768 ? 16 : 64);
      const padY =
        Math.ceil((parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0)) ||
        (w < 768 ? 16 : 64);
      setViewportSize((prev) =>
        prev.w === w && prev.h === h && prev.padX === padX && prev.padY === padY
          ? prev
          : { w, h, padX, padY }
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(vp);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const card = chartCardRef.current;
    if (!card) return;
    const measure = () => {
      const h = card.offsetHeight;
      if (h > 0) {
        setChartCardHeight((prev) => (Math.abs(prev - h) >= 1 ? h : prev));
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(card);
    return () => ro.disconnect();
  }, [
    masterSvgWidth,
    masterSvgHeight,
    flowMode,
    snakeCols,
    flow.description,
    fontScale,
    showLegend,
    showToolInfo,
  ]);

  const availW = Math.max(200, viewportSize.w - viewportSize.padX - 2);
  const availH = Math.max(200, viewportSize.h - viewportSize.padY - 2);
  const fitWidthScale = Math.min(1.5, Math.max(0.08, availW / Math.max(1, cardNaturalW)));
  const fitBothScale = Math.min(
    1.5,
    Math.max(0.08, Math.min(availW / Math.max(1, cardNaturalW), availH / Math.max(1, cardNaturalH)))
  );
  const fitBothScaleRef = useRef(fitBothScale);
  fitBothScaleRef.current = fitBothScale;
  const minZoomScale = Math.min(1, fitBothScale);
  const minZoomScaleRef = useRef(minZoomScale);
  minZoomScaleRef.current = minZoomScale;
  const effectiveScale =
    viewScaleMode === 'fit'
      ? fitBothScale
      : viewScaleMode === 'fit-width'
      ? fitWidthScale
      : Math.max(minZoomScale, manualScale);
  const clampZoom = useCallback(
    (s: number) =>
      Math.max(minZoomScaleRef.current, Math.min(2.5, Math.round(s * 100) / 100)),
    []
  );

  const effectiveScaleRef = useRef(effectiveScale);
  effectiveScaleRef.current = effectiveScale;
  const zoomPercentRef = useRef<HTMLSpanElement | null>(null);
  const mobileZoomPercentRef = useRef<HTMLSpanElement | null>(null);
  const zoomFastTimerRef = useRef<number | null>(null);
  const previewRafRef = useRef<number | null>(null);
  const pendingZoomAnchorRef = useRef<{
    contentX: number;
    contentY: number;
    midX: number;
    midY: number;
    targetScale: number;
  } | null>(null);
  const wheelZoomRef = useRef<{
    startScale: number;
    targetScale: number;
    contentX: number;
    contentY: number;
    baseCardLeft: number;
    baseCardTop: number;
    vpLeft: number;
    vpTop: number;
    midX: number;
    midY: number;
  } | null>(null);
  const wheelCommitTimerRef = useRef<number | null>(null);
  const pinchStateRef = useRef<{
    startDist: number;
    startScale: number;
    targetScale: number;
    contentX: number;
    contentY: number;
    baseCardLeft: number;
    baseCardTop: number;
    vpLeft: number;
    vpTop: number;
    midX: number;
    midY: number;
  } | null>(null);

  const setSvgZoomFast = useCallback((active: boolean) => {
    const svgEl = containerRef.current?.querySelector('#multi-step-master-svg');
    if (!svgEl) return;
    if (active) {
      if (svgEl.getAttribute('data-zoom-fast') !== '1') {
        svgEl.setAttribute('data-zoom-fast', '1');
      }
    } else if (svgEl.hasAttribute('data-zoom-fast')) {
      svgEl.removeAttribute('data-zoom-fast');
    }
  }, []);

  const scheduleZoomFastClear = useCallback(
    (delayMs = 140) => {
      if (zoomFastTimerRef.current !== null) {
        window.clearTimeout(zoomFastTimerRef.current);
      }
      zoomFastTimerRef.current = window.setTimeout(() => {
        zoomFastTimerRef.current = null;
        if (!wheelZoomRef.current && !pinchStateRef.current) {
          setSvgZoomFast(false);
        }
      }, delayMs);
    },
    [setSvgZoomFast]
  );

  const triggerZoomFast = useCallback(() => {
    setSvgZoomFast(true);
    scheduleZoomFastClear(180);
  }, [setSvgZoomFast, scheduleZoomFastClear]);

  useEffect(() => {
    return () => {
      if (zoomFastTimerRef.current !== null) {
        window.clearTimeout(zoomFastTimerRef.current);
        zoomFastTimerRef.current = null;
      }
      if (previewRafRef.current !== null) {
        window.cancelAnimationFrame(previewRafRef.current);
        previewRafRef.current = null;
      }
    };
  }, []);

  useLayoutEffect(() => {
    const label = `${Math.round(effectiveScale * 100)}%`;
    if (zoomPercentRef.current) zoomPercentRef.current.textContent = label;
    if (mobileZoomPercentRef.current) mobileZoomPercentRef.current.textContent = label;
    const card = chartCardRef.current;
    const anchor = pendingZoomAnchorRef.current;
    if (card) {
      card.style.transform = effectiveScale === 1 ? '' : `scale(${effectiveScale})`;
    }
    if (!anchor) return;
    pendingZoomAnchorRef.current = null;
    const vp = containerRef.current;
    if (!vp || !card) return;
    const vpRect = vp.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const dx = cardRect.left - vpRect.left + anchor.contentX * anchor.targetScale - anchor.midX;
    const dy = cardRect.top - vpRect.top + anchor.contentY * anchor.targetScale - anchor.midY;
    vp.scrollLeft += dx;
    vp.scrollTop += dy;
    scheduleZoomFastClear(100);
  }, [effectiveScale, scheduleZoomFastClear]);

  useEffect(() => {
    const vp = containerRef.current;
    if (!vp) return;

    const getTouchDist = (a: Touch, b: Touch) =>
      Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY);

    const setZoomReadout = (scale: number) => {
      const label = `${Math.round(scale * 100)}%`;
      if (zoomPercentRef.current) zoomPercentRef.current.textContent = label;
      if (mobileZoomPercentRef.current) mobileZoomPercentRef.current.textContent = label;
    };

    const schedulePreviewTransform = (
      gesture: {
        baseCardLeft: number;
        baseCardTop: number;
        contentX: number;
        contentY: number;
        midX: number;
        midY: number;
        targetScale: number;
      }
    ) => {
      if (previewRafRef.current !== null) return;
      previewRafRef.current = window.requestAnimationFrame(() => {
        previewRafRef.current = null;
        const card = chartCardRef.current;
        if (!card) return;
        const active = wheelZoomRef.current || pinchStateRef.current || gesture;
        const tx = active.midX - active.baseCardLeft - active.contentX * active.targetScale;
        const ty = active.midY - active.baseCardTop - active.contentY * active.targetScale;
        card.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${active.targetScale})`;
        setZoomReadout(active.targetScale);
      });
    };

    const commitGesture = (
      gesture: {
        targetScale: number;
        contentX: number;
        contentY: number;
        midX: number;
        midY: number;
      } | null
    ) => {
      if (previewRafRef.current !== null) {
        window.cancelAnimationFrame(previewRafRef.current);
        previewRafRef.current = null;
      }
      const card = chartCardRef.current;
      if (!gesture) {
        scheduleZoomFastClear(100);
        return;
      }
      const curScale = effectiveScaleRef.current || 1;
      if (Math.abs(gesture.targetScale - curScale) < 0.0001) {
        pendingZoomAnchorRef.current = null;
        if (card) {
          card.style.transform = curScale === 1 ? '' : `scale(${curScale})`;
        }
        setZoomReadout(curScale);
        scheduleZoomFastClear(100);
        return;
      }
      pendingZoomAnchorRef.current = {
        contentX: gesture.contentX,
        contentY: gesture.contentY,
        midX: gesture.midX,
        midY: gesture.midY,
        targetScale: gesture.targetScale,
      };
      if (
        fitBothScaleRef.current <= 1 &&
        Math.abs(gesture.targetScale - minZoomScaleRef.current) < 0.0005
      ) {
        setViewScaleMode('fit');
        setManualScale(gesture.targetScale);
      } else {
        setViewScaleMode('manual');
        setManualScale(gesture.targetScale);
      }
      scheduleZoomFastClear(160);
    };

    const flushWheelZoom = () => {
      if (wheelCommitTimerRef.current !== null) {
        window.clearTimeout(wheelCommitTimerRef.current);
        wheelCommitTimerRef.current = null;
      }
      if (!wheelZoomRef.current) return;
      const g = wheelZoomRef.current;
      wheelZoomRef.current = null;
      commitGesture(g);
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      flushWheelZoom();
      const card = chartCardRef.current;
      if (!card) return;
      const dist = getTouchDist(e.touches[0], e.touches[1]);
      if (dist < 10) return;
      const vpRect = vp.getBoundingClientRect();
      const cardRect = card.getBoundingClientRect();
      const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2 - vpRect.left;
      const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2 - vpRect.top;
      const baseCardLeft = cardRect.left - vpRect.left;
      const baseCardTop = cardRect.top - vpRect.top;
      const curScale = effectiveScaleRef.current || 1;
      pinchStateRef.current = {
        startDist: dist,
        startScale: curScale,
        targetScale: curScale,
        contentX: (midX - baseCardLeft) / curScale,
        contentY: (midY - baseCardTop) / curScale,
        baseCardLeft,
        baseCardTop,
        vpLeft: vpRect.left,
        vpTop: vpRect.top,
        midX,
        midY,
      };
      setSvgZoomFast(true);
    };

    const handleTouchMove = (e: TouchEvent) => {
      const ps = pinchStateRef.current;
      if (e.touches.length !== 2 || !ps) return;
      e.preventDefault();
      const dist = getTouchDist(e.touches[0], e.touches[1]);
      if (dist < 10) return;
      const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2 - ps.vpLeft;
      const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2 - ps.vpTop;
      const nextScale = clampZoom(ps.startScale * (dist / ps.startDist));
      ps.targetScale = nextScale;
      ps.midX = midX;
      ps.midY = midY;
      schedulePreviewTransform(ps);
    };

    const handleTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2 && pinchStateRef.current) {
        const ps = pinchStateRef.current;
        pinchStateRef.current = null;
        commitGesture(ps);
      }
    };

    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      const card = chartCardRef.current;
      if (!card) return;
      e.preventDefault();
      let wz = wheelZoomRef.current;
      if (!wz) {
        const vpRect = vp.getBoundingClientRect();
        const cardRect = card.getBoundingClientRect();
        const midX = e.clientX - vpRect.left;
        const midY = e.clientY - vpRect.top;
        const baseCardLeft = cardRect.left - vpRect.left;
        const baseCardTop = cardRect.top - vpRect.top;
        const curScale = effectiveScaleRef.current || 1;
        wz = {
          startScale: curScale,
          targetScale: curScale,
          contentX: (midX - baseCardLeft) / curScale,
          contentY: (midY - baseCardTop) / curScale,
          baseCardLeft,
          baseCardTop,
          vpLeft: vpRect.left,
          vpTop: vpRect.top,
          midX,
          midY,
        };
        wheelZoomRef.current = wz;
        setSvgZoomFast(true);
      } else {
        const nextMidX = e.clientX - wz.vpLeft;
        const nextMidY = e.clientY - wz.vpTop;
        if (Math.hypot(nextMidX - wz.midX, nextMidY - wz.midY) > 1) {
          wz.contentX =
            (nextMidX -
              wz.baseCardLeft -
              (wz.midX - wz.baseCardLeft - wz.contentX * wz.targetScale)) /
            wz.targetScale;
          wz.contentY =
            (nextMidY -
              wz.baseCardTop -
              (wz.midY - wz.baseCardTop - wz.contentY * wz.targetScale)) /
            wz.targetScale;
          wz.midX = nextMidX;
          wz.midY = nextMidY;
        }
      }
      if (zoomFastTimerRef.current !== null) {
        window.clearTimeout(zoomFastTimerRef.current);
        zoomFastTimerRef.current = null;
      }
      const factor = Math.exp(-e.deltaY * 0.0025);
      wz.targetScale = clampZoom(wz.targetScale * factor);
      schedulePreviewTransform(wz);
      if (wheelCommitTimerRef.current !== null) {
        window.clearTimeout(wheelCommitTimerRef.current);
      }
      wheelCommitTimerRef.current = window.setTimeout(flushWheelZoom, 220);
    };

    const handleScroll = () => {
      if (wheelZoomRef.current) {
        flushWheelZoom();
      }
    };

    vp.addEventListener('touchstart', handleTouchStart, { passive: true });
    vp.addEventListener('touchmove', handleTouchMove, { passive: false });
    vp.addEventListener('touchend', handleTouchEnd, { passive: true });
    vp.addEventListener('touchcancel', handleTouchEnd, { passive: true });
    vp.addEventListener('wheel', handleWheel, { passive: false });
    vp.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      if (wheelCommitTimerRef.current !== null) {
        window.clearTimeout(wheelCommitTimerRef.current);
        wheelCommitTimerRef.current = null;
      }
      if (previewRafRef.current !== null) {
        window.cancelAnimationFrame(previewRafRef.current);
        previewRafRef.current = null;
      }
      vp.removeEventListener('touchstart', handleTouchStart);
      vp.removeEventListener('touchmove', handleTouchMove);
      vp.removeEventListener('touchend', handleTouchEnd);
      vp.removeEventListener('touchcancel', handleTouchEnd);
      vp.removeEventListener('wheel', handleWheel);
      vp.removeEventListener('scroll', handleScroll);
    };
  }, [setSvgZoomFast, scheduleZoomFastClear, clampZoom]);

  const handleActivateFlowVariant = (fvId: string) => {
    const fv = flowVariants.find((item) => item.id === fvId);
    if (!fv) return;
    const applyStep = (baseFlow: ProcessFlow, stepIdx: number, nextStep: ProcessStep) => {
      let updated: ProcessFlow = {
        ...baseFlow,
        steps: baseFlow.steps.map((s, idx) => (idx === stepIdx ? nextStep : s)),
      };
      if (nextStep.type === 'lithography') {
        updated = syncStepWindowsToMask(updated, nextStep);
      }
      return updated;
    };
    if (onUpdateProject) {
      const nextProj = buildProjectWithFlowVariant(effectiveProject, fv, applyStep);
      onUpdateProject(nextProj);
      return;
    }
    if (!onUpdateFlow) return;
    const nextFlow = buildFlowWithFlowVariant(flow, fv, applyStep);
    onUpdateFlow(nextFlow);
  };

  const handleActivateVariantFromChart = (
    lane: FlowchartLane,
    stage: FlowchartStage,
    variantId: string,
    overrideStepIndex?: number
  ) => {
    const resolvedStepIdx =
      overrideStepIndex !== undefined ? overrideStepIndex : stage.flowStepIndex;
    if (resolvedStepIdx < 0) {
      if (lane.substrateId && onSelectSubstrateStep) {
        onSelectSubstrateStep(lane.substrateId, resolvedStepIdx);
      } else {
        onSelectStepIndex(resolvedStepIdx);
      }
      onClose();
      return;
    }

    const targetFlow = lane.flow;
    const targetStep = targetFlow.steps[resolvedStepIdx];
    if (!targetStep) return;
    const switched = switchStepVariant(targetStep, variantId);
    let nextFlow: ProcessFlow = {
      ...targetFlow,
      steps: targetFlow.steps.map((s, idx) => (idx === resolvedStepIdx ? switched : s)),
    };
    if (switched.type === 'lithography') {
      nextFlow = syncStepWindowsToMask(nextFlow, switched);
    }

    if (lane.substrateId && lane.substrateId !== activeSubstrateId && onUpdateSubstrateFlow) {
      onUpdateSubstrateFlow(lane.substrateId, nextFlow);
    } else if (onUpdateFlow) {
      onUpdateFlow(nextFlow);
    }
  };

  const getExportSvgEl = (): SVGSVGElement | null => {
    const svgEl = containerRef.current?.querySelector(
      '#multi-step-master-svg'
    ) as SVGSVGElement | null;
    if (!svgEl) return null;
    if (svgEl.hasAttribute('data-zoom-fast')) {
      const clone = svgEl.cloneNode(true) as SVGSVGElement;
      clone.removeAttribute('data-zoom-fast');
      return clone;
    }
    return svgEl;
  };

  // Export full flowchart diagram to SVG
  const handleExportSvg = () => {
    const svgEl = getExportSvgEl();
    if (!svgEl) return;
    const serializer = new XMLSerializer();
    const svgStr = serializer.serializeToString(svgEl);
    const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${flow.title.toLowerCase().replace(/\s+/g, '-')}-process-flow-chart.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Export full flowchart diagram to PNG
  const handleExportPng = () => {
    const svgEl = getExportSvgEl();
    if (!svgEl) return;
    setIsExporting(true);

    try {
      const serializer = new XMLSerializer();
      const svgStr = serializer.serializeToString(svgEl);
      const img = new Image();
      const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);

      img.onload = () => {
        const canvas = document.createElement('canvas');
        const scaleFactor = 2;
        canvas.width = masterSvgWidth * scaleFactor;
        canvas.height = masterSvgHeight * scaleFactor;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setIsExporting(false);
          return;
        }

        ctx.scale(scaleFactor, scaleFactor);
        ctx.fillStyle = theme === 'paper' ? '#ffffff' : '#060a12';
        ctx.fillRect(0, 0, masterSvgWidth, masterSvgHeight);
        ctx.drawImage(img, 0, 0, masterSvgWidth, masterSvgHeight);

        const pngUrl = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = pngUrl;
        a.download = `${flow.title.toLowerCase().replace(/\s+/g, '-')}-process-flow-chart.png`;
        a.click();
        URL.revokeObjectURL(url);
        setIsExporting(false);
      };

      img.onerror = () => {
        URL.revokeObjectURL(url);
        setIsExporting(false);
      };

      img.src = url;
    } catch (err) {
      console.error('PNG export failed', err);
      setIsExporting(false);
    }
  };

  // Copy full flowchart (PNG with SVG fallback) to clipboard
  const handleCopyFlowchartToClipboard = () => {
    const svgEl = getExportSvgEl();
    if (!svgEl) return;
    const bg = theme === 'paper' ? '#ffffff' : '#060a12';
    copySvgElementToClipboard(svgEl, masterSvgWidth, masterSvgHeight, bg)
      .then((kind) => {
        setFlowchartCopied(kind);
        if (flowchartCopyTimerRef.current !== null) {
          window.clearTimeout(flowchartCopyTimerRef.current);
        }
        flowchartCopyTimerRef.current = window.setTimeout(() => {
          setFlowchartCopied(null);
          flowchartCopyTimerRef.current = null;
        }, 1800);
      })
      .catch((err) => {
        console.error('Copy flow chart to clipboard failed', err);
      });
  };

  const trunkStrokeColor = theme === 'paper' ? '#0284c7' : '#38bdf8';
  const branchStrokeColor = theme === 'paper' ? '#7c3aed' : '#a78bfa';
  const rejoinStrokeColor = theme === 'paper' ? '#64748b' : '#94a3b8';
  const bondStrokeColor = theme === 'paper' ? '#4f46e5' : '#818cf8';

  // Keep latest interactive callbacks in a ref so the memoized master SVG
  // never invalidates on zoom ticks or inline parent callback changes.
  const svgCallbacksRef = useRef({
    onSelectStepIndex,
    onSelectSubstrateStep,
    onUpdateFlow,
    onUpdateSubstrateFlow,
    onOpenBevelSimulator,
    onClose,
    handleActivateFlowVariant,
    handleActivateVariantFromChart,
  });
  svgCallbacksRef.current = {
    onSelectStepIndex,
    onSelectSubstrateStep,
    onUpdateFlow,
    onUpdateSubstrateFlow,
    onOpenBevelSimulator,
    onClose,
    handleActivateFlowVariant,
    handleActivateVariantFromChart,
  };

  const zoomFastCss = useMemo(() => {
    if (renderMode !== 'hatch') return '';
    const seen = new Set<string>();
    const rules: string[] = [];
    const addMat = (mat: Material) => {
      if (seen.has(mat.id)) return;
      seen.add(mat.id);
      const safeId = mat.id.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      rules.push(
        `#multi-step-master-svg[data-zoom-fast="1"] [fill="url(#pfc-mat-fill-${safeId})"]{fill:${mat.color};}`
      );
    };
    mergedMaterials.forEach(addMat);
    DEFAULT_MATERIALS.forEach(addMat);
    return rules.join('\n');
  }, [renderMode, mergedMaterials]);

  const masterSvgElement = useMemo(
    () => (
      <svg
        id="multi-step-master-svg"
        viewBox={`0 0 ${masterSvgWidth} ${masterSvgHeight}`}
        width={masterSvgWidth}
        height={masterSvgHeight}
        className="overflow-visible select-none"
      >
        <SvgPatterns materials={mergedMaterials} idPrefix="pfc-" />

        {/* Arrow Markers & Node Clip Paths */}
        <defs>
          {zoomFastCss && <style>{zoomFastCss}</style>}
          <marker
            id="fc-arrow-trunk"
            markerWidth="8"
            markerHeight="8"
            refX="6"
            refY="4"
            orient="auto"
          >
            <path d="M 0 1 L 7 4 L 0 7 Z" fill={trunkStrokeColor} />
          </marker>
          <marker
            id="fc-arrow-branch"
            markerWidth="8"
            markerHeight="8"
            refX="6"
            refY="4"
            orient="auto"
          >
            <path d="M 0 1 L 7 4 L 0 7 Z" fill={branchStrokeColor} />
          </marker>
          <marker
            id="fc-arrow-rejoin"
            markerWidth="7"
            markerHeight="7"
            refX="5"
            refY="3.5"
            orient="auto"
          >
            <path d="M 0 1 L 6 3.5 L 0 6 Z" fill={rejoinStrokeColor} />
          </marker>
          <marker
            id="fc-arrow-bond"
            markerWidth="9"
            markerHeight="9"
            refX="7"
            refY="4.5"
            orient="auto"
          >
            <path d="M 0 1 L 8 4.5 L 0 8 Z" fill={bondStrokeColor} />
          </marker>
          {uniqueCardHeights.map((h) => (
            <clipPath key={`fc-clip-${h}`} id={`fc-card-clip-${h}`}>
              <rect x="0" y="0" width={CARD_W} height={h} rx="10" />
            </clipPath>
          ))}
        </defs>

        {/* Layer 0: Multi-Substrate / Multi-Variant Parallel Lane Swimlanes */}
        {layoutGeometry.laneBoxes.map((lb) => {
          const pScale = Math.max(1, fontScale);
          const headerInnerW = Math.max(220, lb.width - 24);
          const badgeStr = lb.badgeText || '';
          const badgeW = badgeStr
            ? Math.min(175, Math.max(48, Math.ceil(badgeStr.length * 6 * pScale + 14)))
            : 0;
          const zStr = lb.zBadgeText || '';
          const zW = zStr
            ? Math.min(195, Math.max(66, Math.ceil(zStr.length * 5.6 * pScale + 14)))
            : 0;
          const subStr = lb.subBadgeText || '';
          const subW = subStr
            ? Math.min(155, Math.max(44, Math.ceil(subStr.length * 5.8 * pScale + 14)))
            : 0;
          const rightPillsW =
            badgeW +
            (zW ? zW + (badgeW ? 5 : 0) : 0) +
            (subW ? subW + (badgeW || zW ? 5 : 0) : 0);
          const lanePillH = Math.max(18, Math.ceil(8.5 * fontScale * 1.6));
          const laneHeaderH = Math.max(30, lanePillH + 10);
          const laneHeaderMidY = lb.y + 8 + laneHeaderH / 2;
          const lanePillY = laneHeaderMidY - lanePillH / 2;
          const maxTitleChars = Math.max(
            8,
            Math.floor((headerInnerW - 28 - rightPillsW - 12) / Math.max(4.5, 6.6 * fontScale))
          );
          const displayLaneTitle =
            lb.title.length > maxTitleChars
              ? `${lb.title.slice(0, Math.max(6, maxTitleChars - 1))}…`
              : lb.title;
          const clickableHeader = Boolean(lb.flowVariantId || lb.substrateId);
          const isZTarget = Boolean(
            effectiveParallelSubstrates &&
              lb.substrateId &&
              lb.substrateId === effectiveTargetZSubId
          );

          const badgeX = lb.x + lb.width - 20 - badgeW;
          const zBadgeX = badgeX - (badgeW ? 5 : 0) - zW;
          const subBadgeX = (zW ? zBadgeX : badgeX) - (badgeW || zW ? 5 : 0) - subW;

          return (
            <g key={lb.id}>
              <rect
                x={lb.x}
                y={lb.y}
                width={lb.width}
                height={lb.height}
                rx="16"
                fill={lb.color}
                fillOpacity={lb.isActive ? (theme === 'paper' ? '0.04' : '0.08') : theme === 'paper' ? '0.02' : '0.04'}
                stroke={lb.color}
                strokeOpacity={lb.isActive ? '0.75' : '0.4'}
                strokeWidth={lb.isActive ? '1.8' : '1.2'}
                strokeDasharray={lb.isActive ? undefined : '6 4'}
              />

              <g
                className={clickableHeader ? 'cursor-pointer' : undefined}
                onClick={() => {
                  const cb = svgCallbacksRef.current;
                  if (lb.flowVariantId && cb.onUpdateFlow) {
                    cb.handleActivateFlowVariant(lb.flowVariantId);
                  } else if (lb.substrateId && cb.onSelectSubstrateStep) {
                    cb.onSelectSubstrateStep(lb.substrateId, 0);
                    cb.onClose();
                  }
                }}
              >
                <rect
                  x={lb.x + 12}
                  y={lb.y + 8}
                  width={headerInnerW}
                  height={laneHeaderH}
                  rx="8"
                  fill={theme === 'paper' ? '#ffffff' : '#0f172a'}
                  stroke={lb.color}
                  strokeOpacity="0.55"
                  strokeWidth="1"
                />
                <circle cx={lb.x + 24} cy={laneHeaderMidY} r="4.5" fill={lb.color} />
                <text
                  x={lb.x + 35}
                  y={+(laneHeaderMidY + 11 * fontScale * 0.35).toFixed(1)}
                  fill={theme === 'paper' ? '#0f172a' : '#f8fafc'}
                  fontSize={fs(11)}
                  fontWeight="700"
                  fontFamily="Plus Jakarta Sans, sans-serif"
                >
                  {displayLaneTitle}
                </text>

                {subStr && (
                  <g transform={`translate(${subBadgeX}, ${lanePillY})`}>
                    <rect
                      width={subW}
                      height={lanePillH}
                      rx="4"
                      fill={theme === 'paper' ? '#f1f5f9' : '#1e293b'}
                    />
                    <text
                      x={subW / 2}
                      y={+(lanePillH / 2 + 8.5 * fontScale * 0.34).toFixed(1)}
                      textAnchor="middle"
                      fill={theme === 'paper' ? '#475569' : '#cbd5e1'}
                      fontSize={fs(8.5)}
                      fontWeight="600"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {subStr.length > Math.max(6, Math.floor((subW - 8) / Math.max(3.5, 8.5 * fontScale * 0.61)))
                        ? `${subStr.slice(0, Math.max(5, Math.floor((subW - 8) / Math.max(3.5, 8.5 * fontScale * 0.61)) - 1))}…`
                        : subStr}
                    </text>
                  </g>
                )}

                {zStr && (
                  <g
                    transform={`translate(${zBadgeX}, ${lanePillY})`}
                    className="cursor-pointer"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (lb.substrateId) {
                        setTargetZSubstrateId(lb.substrateId);
                      }
                    }}
                  >
                    <title>Click to adjust Z-scale and Shared Y for this substrate</title>
                    <rect
                      width={zW}
                      height={lanePillH}
                      rx="4"
                      fill={
                        isZTarget
                          ? theme === 'paper'
                            ? '#fef3c7'
                            : '#451a03'
                          : theme === 'paper'
                          ? '#f8fafc'
                          : '#1e293b'
                      }
                      stroke={
                        isZTarget
                          ? '#f59e0b'
                          : theme === 'paper'
                          ? '#cbd5e1'
                          : '#475569'
                      }
                      strokeWidth={isZTarget ? '1.1' : '0.7'}
                    />
                    <text
                      x={zW / 2}
                      y={+(lanePillH / 2 + 8 * fontScale * 0.34).toFixed(1)}
                      textAnchor="middle"
                      fill={
                        isZTarget
                          ? theme === 'paper'
                            ? '#b45309'
                            : '#fcd34d'
                          : theme === 'paper'
                          ? '#475569'
                          : '#cbd5e1'
                      }
                      fontSize={fs(8)}
                      fontWeight="600"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {zStr.length > Math.max(8, Math.floor((zW - 8) / Math.max(3.5, 8 * fontScale * 0.61)))
                        ? `${zStr.slice(0, Math.max(7, Math.floor((zW - 8) / Math.max(3.5, 8 * fontScale * 0.61)) - 1))}…`
                        : zStr}
                    </text>
                  </g>
                )}

                {badgeStr && (
                  <g transform={`translate(${badgeX}, ${lanePillY})`}>
                    <rect
                      width={badgeW}
                      height={lanePillH}
                      rx="4"
                      fill={lb.color}
                      fillOpacity={theme === 'paper' ? '0.14' : '0.26'}
                      stroke={lb.color}
                      strokeOpacity="0.5"
                      strokeWidth="0.7"
                    />
                    <text
                      x={badgeW / 2}
                      y={+(lanePillH / 2 + 8.5 * fontScale * 0.34).toFixed(1)}
                      textAnchor="middle"
                      fill={lb.color}
                      fontSize={fs(8.5)}
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {badgeStr.length > Math.max(6, Math.floor((badgeW - 8) / Math.max(3.5, 8.5 * fontScale * 0.61)))
                        ? `${badgeStr.slice(0, Math.max(5, Math.floor((badgeW - 8) / Math.max(3.5, 8.5 * fontScale * 0.61)) - 1))}…`
                        : badgeStr}
                    </text>
                  </g>
                )}
              </g>
            </g>
          );
        })}

        {/* Layer 1: Process Module / Block Swimlane Containers (hidden in By Block mode since cards represent blocks directly) */}
        {!blockLastStepOnly && layoutGeometry.blockBoxes.map((box) => (
          <g key={box.id}>
            <rect
              x={box.x}
              y={box.y}
              width={box.width}
              height={box.height}
              rx="14"
              fill={box.color}
              fillOpacity={theme === 'paper' ? '0.04' : '0.06'}
              stroke={box.color}
              strokeOpacity={theme === 'paper' ? '0.45' : '0.5'}
              strokeWidth="1.2"
              strokeDasharray="6 4"
            />
            {(() => {
              const blkFont = 9.5 * fontScale;
              const blkH = Math.max(18, Math.ceil(blkFont * 1.65));
              const blkW = Math.min(
                box.width - 24,
                Math.max(120, Math.ceil(box.name.length * blkFont * 0.62 + 24))
              );
              const maxBlkChars = Math.max(8, Math.floor((blkW - 18) / Math.max(4, blkFont * 0.58)));
              const blkLabel =
                box.name.length > maxBlkChars
                  ? `${box.name.slice(0, maxBlkChars - 1)}…`
                  : box.name;
              return (
                <>
                  <rect
                    x={box.x + 12}
                    y={box.y - blkH / 2}
                    width={blkW}
                    height={blkH}
                    rx="5"
                    fill={theme === 'paper' ? '#ffffff' : '#0f172a'}
                    stroke={box.color}
                    strokeWidth="1"
                  />
                  <text
                    x={box.x + 20}
                    y={+(box.y + blkFont * 0.34).toFixed(1)}
                    fill={theme === 'paper' ? '#1e293b' : '#e2e8f0'}
                    fontSize={fs(9.5)}
                    fontWeight="700"
                    fontFamily="Plus Jakarta Sans, sans-serif"
                  >
                    {blkLabel}
                  </text>
                </>
              );
            })()}
          </g>
        ))}

        {/* Layer 2: Flowchart Connector Paths & Arrows */}
        {layoutGeometry.connectors.map((conn) => {
          if (conn.kind === 'trunk') {
            return (
              <path
                key={conn.id}
                d={conn.d}
                fill="none"
                stroke={trunkStrokeColor}
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                markerEnd="url(#fc-arrow-trunk)"
              />
            );
          }
          if (conn.kind === 'branch') {
            return (
              <path
                key={conn.id}
                d={conn.d}
                fill="none"
                stroke={branchStrokeColor}
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                markerEnd="url(#fc-arrow-branch)"
              />
            );
          }
          return (
            <path
              key={conn.id}
              d={conn.d}
              fill="none"
              stroke={rejoinStrokeColor}
              strokeWidth="1.3"
              strokeDasharray="4 3"
              strokeLinecap="round"
              strokeLinejoin="round"
              markerEnd="url(#fc-arrow-rejoin)"
            />
          );
        })}

        {/* Layer 2B: Cross-Substrate Wafer Bonding Bridge Connectors */}
        {layoutGeometry.bondConnectors.map((bc) => {
          const pillFontNum = 8 * fontScale;
          const pillW = Math.max(78, bc.label.length * 5.6 * Math.max(1, fontScale) + 14);
          const pillH = Math.max(18, Math.ceil(pillFontNum * 1.75));
          return (
            <g key={bc.id}>
              <path
                d={bc.d}
                fill="none"
                stroke={bondStrokeColor}
                strokeWidth="2.1"
                strokeDasharray="6 3"
                strokeLinecap="round"
                strokeLinejoin="round"
                markerEnd="url(#fc-arrow-bond)"
              />
              <g transform={`translate(${bc.labelX - pillW / 2}, ${bc.labelY - pillH / 2})`}>
                <rect
                  width={pillW}
                  height={pillH}
                  rx={pillH / 2}
                  fill={theme === 'paper' ? '#eef2ff' : '#1e1b4b'}
                  stroke={bondStrokeColor}
                  strokeWidth="1"
                />
                <text
                  x={pillW / 2}
                  y={pillH / 2 + pillFontNum * 0.35}
                  textAnchor="middle"
                  fill={theme === 'paper' ? '#4338ca' : '#c7d2fe'}
                  fontSize={fs(8)}
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {bc.label}
                </text>
              </g>
            </g>
          );
        })}

        {/* Layer 3: Variant Branch Decision Diamonds */}
        {layoutGeometry.diamonds.map((dm) => (
          <g key={dm.id} transform={`translate(${dm.cx}, ${dm.cy})`}>
            <path
              d="M 0 -13 L 15 0 L 0 13 L -15 0 Z"
              fill={theme === 'paper' ? '#f5f3ff' : '#1e1b4b'}
              stroke={branchStrokeColor}
              strokeWidth="1.6"
            />
            <text
              x="0"
              y="3.5"
              textAnchor="middle"
              fill={theme === 'paper' ? '#5b21b6' : '#ddd6fe'}
              fontSize={fs(8.5)}
              fontWeight="700"
              fontFamily="JetBrains Mono, monospace"
            >
              {dm.count}×
            </text>
            <text
              x="-21"
              y="3.5"
              textAnchor="end"
              fill={theme === 'paper' ? '#6d28d9' : '#c4b5fd'}
              fontSize={fs(8.5)}
              fontWeight="600"
              fontFamily="JetBrains Mono, monospace"
            >
              BRANCH
            </text>
          </g>
        ))}

        {/* Layer 4: Flowchart Step & Variant Cards */}
        {layoutGeometry.nodes.map((node) => {
          const lane = displayLanes[node.laneIdx];
          const laneProfile = laneZProfiles[node.laneIdx] ?? targetProfile;
          const laneZConfig = laneProfile.zConfig;
          const laneBounds = laneProfile.bounds;
          const laneAvailPolyH = laneProfile.availPolyH;
          const laneCardH = laneProfile.cardH;

          const stage = lane.stages[node.stageIdx];
          const isAltVariant = node.variantIdx >= 0;
          const altVar = isAltVariant ? stage.altVariants[node.variantIdx] : null;

          const renderStep = altVar ? altVar.step : stage.step;
          const renderMesh = altVar ? altVar.mesh : stage.mesh;
          const renderPolygons = altVar ? altVar.polygons : stage.polygons;
          const renderReticle = altVar ? altVar.reticleName : stage.reticleName;
          const variantLabel = altVar ? altVar.variantName : stage.activeVariantName;
          const hasStepVariants = stage.totalVariantCount > 1;

          const isBlockCard = Boolean(blockLastStepOnly && stage.blockName);
          const accentColor =
            stage.kind === 'substrate'
              ? STEP_ACCENT_COLORS.substrate
              : isAltVariant
              ? branchStrokeColor
              : stage.variantDiffersFromBaseline
              ? lane.color
              : isBlockCard && stage.blockColor
              ? stage.blockColor
              : STEP_ACCENT_COLORS[renderStep.type] || '#0284c7';

          const cardBg = isAltVariant
            ? theme === 'paper'
              ? '#faf5ff'
              : '#141028'
            : theme === 'paper'
            ? '#fafafa'
            : '#0f172a';

          const cardBorder = isAltVariant
            ? branchStrokeColor
            : stage.variantDiffersFromBaseline
            ? lane.color
            : renderStep.bookmarked
            ? '#f59e0b'
            : stage.kind === 'substrate'
            ? '#10b981'
            : theme === 'paper'
            ? '#cbd5e1'
            : '#1e293b';

          const stageWaferW = stage.waferWidth || waferWidth;
          const scaleX = (CARD_W - PAD_X * 2) / stageWaferW;
          let cardMinY = laneBounds.minY;
          let cardMaxY = laneBounds.maxY;
          if (!laneZConfig.lockSharedYScale) {
            let sMinY = Number.isFinite(renderMesh.minY) ? renderMesh.minY : Infinity;
            let sMaxY = Number.isFinite(renderMesh.maxY) ? renderMesh.maxY : -Infinity;
            for (const poly of renderPolygons) {
              if (Number.isFinite(poly.yMin) && poly.yMin < sMinY) sMinY = poly.yMin;
              if (Number.isFinite(poly.yMax) && poly.yMax > sMaxY) sMaxY = poly.yMax;
            }
            if (!Number.isFinite(sMinY)) sMinY = 0;
            if (!Number.isFinite(sMaxY)) sMaxY = 3000;
            if (sMaxY - sMinY < 300) sMaxY = sMinY + 300;
            cardMinY = sMinY;
            cardMaxY = sMaxY;
          }
          const cardSpanY = Math.max(100, cardMaxY - cardMinY);
          const scaleY = laneAvailPolyH / cardSpanY;

          const cardZTransform = laneZConfig.lockSharedYScale
            ? laneProfile.sharedZTransform
            : laneZConfig.piecewiseMode === 'linear'
            ? null
            : computePiecewiseZTransform({
                mode: laneZConfig.piecewiseMode,
                polygons: renderPolygons,
                rawMinY: cardMinY,
                rawMaxY: cardMaxY,
                waferWidth: stageWaferW,
                autoCompression: laneZConfig.autoCompression,
                customConfig: laneZConfig.customZConfig,
              });

          const polysToRender =
            cardZTransform &&
            cardZTransform.isActive &&
            cardZTransform.breakpoints.length > 0
              ? renderPolygons.map((poly) => ({
                  ...poly,
                  points: subdividePolygonAtBreakpoints(
                    poly.points,
                    cardZTransform.breakpoints
                  ),
                }))
              : renderPolygons;

          const toScreenLocal = (x: number, y: number) => {
            const visY =
              cardZTransform && cardZTransform.isActive
                ? cardZTransform.mapY(y)
                : y;
            const sx = PAD_X + x * scaleX;
            const sy = laneCardH - PAD_Y - (visY - cardMinY) * scaleY;
            return { x: sx, y: sy };
          };

          const badgeText = isAltVariant
            ? `ALT · ${variantLabel}`
            : stage.kind === 'substrate'
            ? 'START'
            : hasStepVariants && variantLabel
            ? stage.variantDiffersFromBaseline
              ? `Δ · ${variantLabel}`
              : `ACTIVE · ${variantLabel}`
            : isBlockCard
            ? ''
            : stage.bondSourceLabel
            ? `BOND ←`
            : renderStep.type.toUpperCase();
          const showBadge = badgeText.length > 0;

          const badgeFill = isAltVariant
            ? theme === 'paper'
              ? '#ede9fe'
              : '#2e1065'
            : stage.kind === 'substrate'
            ? theme === 'paper'
              ? '#d1fae5'
              : '#064e3b'
            : stage.variantDiffersFromBaseline
            ? theme === 'paper'
              ? '#f5f3ff'
              : '#2e1065'
            : hasStepVariants
            ? theme === 'paper'
              ? '#e0f2fe'
              : '#0c4a6e'
            : stage.bondSourceLabel
            ? theme === 'paper'
              ? '#eef2ff'
              : '#1e1b4b'
            : theme === 'paper'
            ? '#f1f5f9'
            : '#1e293b';

          const badgeTextFill = isAltVariant
            ? theme === 'paper'
              ? '#6d28d9'
              : '#ddd6fe'
            : stage.kind === 'substrate'
            ? theme === 'paper'
              ? '#047857'
              : '#6ee7b7'
            : stage.variantDiffersFromBaseline
            ? lane.color
            : hasStepVariants
            ? theme === 'paper'
              ? '#0369a1'
              : '#7dd3fc'
            : stage.bondSourceLabel
            ? theme === 'paper'
              ? '#4338ca'
              : '#a5b4fc'
            : theme === 'paper'
            ? '#475569'
            : '#94a3b8';

          const badgeFontNum = 8.5 * fontScale;
          const badgeHNum = Math.max(16, Math.ceil(badgeFontNum * 1.65));
          const badgeWidth = showBadge
            ? Math.min(Math.floor(CARD_W * 0.44), Math.max(52, Math.ceil(badgeText.length * badgeFontNum * 0.62 + 14)))
            : 0;
          const maxBadgeChars = Math.max(5, Math.floor((badgeWidth - 10) / Math.max(3.5, badgeFontNum * 0.61)));
          const clippedCardBadge = showBadge
            ? badgeText.length > maxBadgeChars
              ? `${badgeText.slice(0, maxBadgeChars - 1)}…`
              : badgeText
            : '';
          const titleFontNum = 11 * fontScale;
          const subFontNum = 8.8 * fontScale;
          const maxTitleChars = Math.max(
            8,
            Math.floor(
              (CARD_W - badgeWidth - PAD_X - (showBadge ? 18 : 6)) /
                Math.max(4.5, titleFontNum * 0.58)
            )
          );
          const cardTitleLabel =
            isBlockCard && stage.blockName ? stage.blockName : renderStep.title;
          const rawTitleText = `${stage.letter} ${cardTitleLabel}${
            renderStep.bookmarked
              ? ` ★ ${renderStep.bookmarkLabel || 'Milestone'}`
              : ''
          }`;
          const displayTitleText =
            rawTitleText.length > maxTitleChars
              ? `${rawTitleText.slice(0, maxTitleChars - 1)}…`
              : rawTitleText;
          const cardTitleY = Math.max(17, Math.min(24, Math.round(titleFontNum + 8)));
          const cardSubY = Math.min(
            Math.max(35, cardTitleY + Math.ceil(subFontNum * 1.18) + 2),
            45
          );
          const cardBadgeY = Math.max(6, Math.round(cardTitleY - badgeHNum * 0.72));
          const subtitleText = isBlockCard
            ? isAltVariant && altVar?.blockVariantSummary
              ? altVar.blockVariantSummary
              : stage.blockStepsSummary || ''
            : formatStepSubtitle(
                renderStep,
                isAltVariant ? undefined : stage.customSubtitle,
                renderReticle
              );

          const nodeH = laneCardH + stage.extraDescH;
          const blockStepLines = isAltVariant
            ? altVar?.blockStepLines ?? stage.blockStepLines
            : stage.blockStepLines;

          return (
            <g
              key={
                altVar
                  ? `${lane.id}_${stage.key}_var_${altVar.variantId}`
                  : `${lane.id}_${stage.key}_trunk`
              }
              transform={`translate(${node.x}, ${node.y})`}
              className="cursor-pointer"
              onClick={() => {
                const cb = svgCallbacksRef.current;
                const openBevel = chartSource === 'bevel' && Boolean(cb.onOpenBevelSimulator);
                if (lane.flowVariantId && cb.onUpdateFlow) {
                  cb.handleActivateFlowVariant(lane.flowVariantId);
                  cb.onSelectStepIndex(stage.flowStepIndex);
                  if (openBevel) cb.onOpenBevelSimulator?.();
                  else cb.onClose();
                } else if (altVar && (cb.onUpdateFlow || cb.onUpdateSubstrateFlow)) {
                  cb.handleActivateVariantFromChart(
                    lane,
                    stage,
                    altVar.variantId,
                    altVar.sourceStepIndex
                  );
                  if (openBevel) {
                    if (lane.substrateId && cb.onSelectSubstrateStep) {
                      cb.onSelectSubstrateStep(lane.substrateId, stage.flowStepIndex);
                    } else {
                      cb.onSelectStepIndex(stage.flowStepIndex);
                    }
                    cb.onOpenBevelSimulator?.();
                  }
                } else if (lane.substrateId && cb.onSelectSubstrateStep) {
                  cb.onSelectSubstrateStep(lane.substrateId, stage.flowStepIndex);
                  if (openBevel) cb.onOpenBevelSimulator?.();
                  else cb.onClose();
                } else {
                  cb.onSelectStepIndex(stage.flowStepIndex);
                  if (openBevel) cb.onOpenBevelSimulator?.();
                  else cb.onClose();
                }
              }}
            >
              {/* Card Outer Shell */}
              <rect
                width={CARD_W}
                height={nodeH}
                rx="10"
                fill={cardBg}
                stroke={cardBorder}
                strokeWidth={
                  isAltVariant ||
                  renderStep.bookmarked ||
                  stage.variantDiffersFromBaseline
                    ? '1.6'
                    : '1.2'
                }
                strokeDasharray={isAltVariant ? '5 3' : undefined}
              />

              {/* Left Accent Strip */}
              <g clipPath={`url(#fc-card-clip-${nodeH})`}>
                <rect x="0" y="0" width="5" height={nodeH} fill={accentColor} />

                {/* Top-Right Status / Variant Pill */}
                {showBadge && (
                  <>
                    <rect
                      x={CARD_W - badgeWidth - 10}
                      y={cardBadgeY}
                      width={badgeWidth}
                      height={badgeHNum}
                      rx="4"
                      fill={badgeFill}
                      stroke={
                        isAltVariant
                          ? branchStrokeColor
                          : stage.variantDiffersFromBaseline
                          ? lane.color
                          : 'none'
                      }
                      strokeWidth="0.6"
                    />
                    <text
                      x={CARD_W - 10 - badgeWidth / 2}
                      y={+(cardBadgeY + badgeHNum / 2 + badgeFontNum * 0.34).toFixed(1)}
                      textAnchor="middle"
                      fill={badgeTextFill}
                      fontSize={fs(8.5)}
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {clippedCardBadge}
                    </text>
                  </>
                )}

                {/* Node Title */}
                <text
                  x={PAD_X - 4}
                  y={cardTitleY}
                  fill={theme === 'paper' ? '#0f172a' : '#f8fafc'}
                  fontSize={fs(11)}
                  fontWeight="700"
                  fontFamily="Plus Jakarta Sans, sans-serif"
                >
                  {displayTitleText}
                </text>

                {/* Subtitle / Process Specs (hidden in By Block mode when step details list is visible) */}
                {(isBlockCard
                  ? Boolean(subtitleText) && !(blockStepLines && blockStepLines.length > 0)
                  : showToolInfo) && (() => {
                  const maxSubChars = Math.max(
                    8,
                    Math.floor((CARD_W - PAD_X * 2 + 4) / Math.max(3.5, subFontNum * 0.61))
                  );
                  const subLines = wrapSvgTextLines(subtitleText, maxSubChars);
                  const subLineH = Math.ceil(subFontNum * 1.24);
                  return (
                    <text
                      fill={theme === 'paper' ? '#64748b' : '#94a3b8'}
                      fontSize={fs(8.8)}
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {subLines.map((ln, li) => (
                        <tspan
                          key={li}
                          x={PAD_X - 4}
                          y={cardSubY + li * subLineH}
                        >
                          {ln}
                        </tspan>
                      ))}
                    </text>
                  );
                })()}

                {/* Cross-Section Polygons or Bevel Simulator Snapshot */}
                {chartSource === 'bevel' ? (() => {
                  const bevelKey = altVar
                    ? `${lane.id}::${altVar.sourceStepIndex ?? stage.flowStepIndex}::${altVar.variantId}`
                    : lane.id;
                  const bevelEntry = bevelSimsByKey.get(bevelKey);
                  const snap = bevelEntry
                    ? findBevelSnapshot(bevelEntry.sim, stage.flowStepIndex)
                    : null;
                  if (!bevelEntry || !snap) return null;

                  const { sim, filmScale } = bevelEntry;
                  const spanMm = Math.max(0.5, sim.config.viewSpanMm);
                  const nominalHalfUm = Math.max(1, sim.nominalWaferThicknessUm / 2);
                  const visualHalfUm = 30;
                  const boxX = PAD_X;
                  const boxY = (laneProfile.headerH ?? CARD_HEADER_H) + 10;
                  const boxW = CARD_W - PAD_X * 2;
                  const boxH = Math.max(48, laneCardH - PAD_Y - boxY);
                  const rightMargin = 8;
                  const plotW = Math.max(20, boxW - rightMargin);
                  const cols = snap.columns;
                  const waferCompress = visualHalfUm / nominalHalfUm;
                  const segDz = (seg: EdgeFilmSegment) =>
                    seg.isMacroWaferCore
                      ? (seg.thicknessNm / 1000) * waferCompress
                      : (seg.thicknessNm / 1000) * filmScale;
                  const segAirGapDz = (seg: EdgeFilmSegment) => {
                    const gapNm = seg.airGapBelowNm || 0;
                    if (gapNm <= 0) return 0;
                    const macroNm =
                      seg.macroAirGapBelowNm !== undefined
                        ? Math.min(gapNm, seg.macroAirGapBelowNm)
                        : gapNm >= 15000
                        ? gapNm
                        : 0;
                    const microNm = gapNm - macroNm;
                    return (
                      (macroNm / 1000) * waferCompress +
                      (microNm / 1000) * filmScale
                    );
                  };

                  // Compute true visual Z envelope across the snapshot so bonded wafers / tall stacks fit cleanly inside the card
                  let peakTop = visualHalfUm + 10;
                  let peakBot = -visualHalfUm - 10;
                  const upperOffsetByCol: number[] = new Array(cols.length).fill(0);
                  for (let ci = 0; ci < cols.length; ci++) {
                    const c = cols[ci];
                    if (c.isDicedThrough) continue;
                    const subTopVis = (c.subTopUm / nominalHalfUm) * visualHalfUm;
                    const subBotVis = (c.subBotUm / nominalHalfUm) * visualHalfUm;
                    if (subTopVis > peakTop) peakTop = subTopVis;
                    if (subBotVis < peakBot) peakBot = subBotVis;

                    let upperAcc = 0;
                    for (const seg of c.upperSubstrateLayers) {
                      if (seg.thicknessNm <= 1) continue;
                      upperAcc += segAirGapDz(seg) + Math.max(0.7, segDz(seg));
                    }
                    upperOffsetByCol[ci] = upperAcc;

                    let frontAcc = upperAcc;
                    for (const seg of c.frontLayers) {
                      if (seg.thicknessNm <= 1) continue;
                      frontAcc += segAirGapDz(seg) + Math.max(0.7, segDz(seg));
                    }
                    if (subTopVis + frontAcc > peakTop) peakTop = subTopVis + frontAcc;

                    let backAcc = 0;
                    for (const seg of c.backLayers) {
                      if (seg.thicknessNm <= 1) continue;
                      backAcc += segAirGapDz(seg) + Math.max(0.7, segDz(seg));
                    }
                    if (subBotVis - backAcc < peakBot) peakBot = subBotVis - backAcc;
                  }

                  const zMinVis = peakBot - 4;
                  const zMaxVis = peakTop + 4;
                  const zSpanVis = Math.max(1, zMaxVis - zMinVis);
                  const plotTop = boxY + 12;
                  const plotBot = boxY + boxH - 4;
                  const plotH = Math.max(24, plotBot - plotTop);

                  const mapX = (xMm: number) => boxX + (xMm / spanMm) * plotW;
                  const mapY = (zUm: number) =>
                    plotBot - ((zUm - zMinVis) / zSpanVis) * plotH;

                  const clipId = `pfc-bevel-clip-${lane.id}-${stage.key}-${
                    altVar ? altVar.variantId : 'trunk'
                  }`.replace(/[^a-zA-Z0-9_-]/g, '_');

                  const coreMat = getMaterialById(
                    mergedMaterials,
                    sim.baseSubMaterialId
                  );

                  // Build contiguous non-diced core polygons
                  const corePaths: string[] = [];
                  let curRun: typeof cols = [];
                  const flushRun = () => {
                    if (curRun.length >= 2) {
                      const top = curRun.map((c: (typeof cols)[number]) => {
                        const z =
                          (c.subTopUm / nominalHalfUm) * visualHalfUm;
                        return `${mapX(c.xMm).toFixed(1)},${mapY(z).toFixed(1)}`;
                      });
                      const bot = [...curRun].reverse().map((c: (typeof cols)[number]) => {
                        const z =
                          (c.subBotUm / nominalHalfUm) * visualHalfUm;
                        return `${mapX(c.xMm).toFixed(1)},${mapY(z).toFixed(1)}`;
                      });
                      corePaths.push(`M ${top.join(' L ')} L ${bot.join(' L ')} Z`);
                    }
                    curRun = [];
                  };
                  for (const c of cols) {
                    if (c.isDicedThrough) flushRun();
                    else curRun.push(c);
                  }
                  flushRun();

                  // Collect simplified film bands (upper, front stacked above upper, back)
                  const buildBands = (
                    side: 'front' | 'upper' | 'back'
                  ) => {
                    const paths: { key: string; matId: string; d: string }[] = [];
                    let maxDepth = 0;
                    const getList = (c: (typeof cols)[number]) =>
                      side === 'front'
                        ? c.frontLayers
                        : side === 'upper'
                        ? c.upperSubstrateLayers
                        : c.backLayers;
                    for (const c of cols) {
                      const l = getList(c);
                      if (l.length > maxDepth) maxDepth = l.length;
                    }

                    for (let li = 0; li < maxDepth; li++) {
                      let runMatId = '';
                      let topPts: string[] = [];
                      let botPts: string[] = [];
                      const flushBand = (endIdx: number) => {
                        if (topPts.length >= 2 && runMatId) {
                          paths.push({
                            key: `${side}_${li}_${endIdx}_${runMatId}`,
                            matId: runMatId,
                            d: `M ${topPts.join(' L ')} L ${[...botPts]
                              .reverse()
                              .join(' L ')} Z`,
                          });
                        }
                        topPts = [];
                        botPts = [];
                        runMatId = '';
                      };

                      for (let ci = 0; ci < cols.length; ci++) {
                        const c = cols[ci];
                        const list = getList(c);
                        const seg = list[li];
                        if (c.isDicedThrough || !seg || seg.thicknessNm <= 1) {
                          flushBand(ci);
                          continue;
                        }
                        if (runMatId && runMatId !== seg.materialId) {
                          flushBand(ci);
                        }
                        runMatId = seg.materialId;

                        let acc = side === 'front' ? upperOffsetByCol[ci] : 0;
                        for (let k = 0; k < li; k++) {
                          const prev = list[k];
                          if (!prev || prev.thicknessNm <= 1) continue;
                          acc += segAirGapDz(prev) + Math.max(0.7, segDz(prev));
                        }
                        acc += segAirGapDz(seg);
                        const dz = Math.max(0.7, segDz(seg));
                        const baseZ =
                          side === 'back'
                            ? (c.subBotUm / nominalHalfUm) * visualHalfUm
                            : (c.subTopUm / nominalHalfUm) * visualHalfUm;
                        const z0 =
                          side === 'back' ? baseZ - acc : baseZ + acc;
                        const z1 =
                          side === 'back' ? z0 - dz : z0 + dz;
                        const x = mapX(c.xMm).toFixed(1);
                        botPts.push(`${x},${mapY(z0).toFixed(1)}`);
                        topPts.push(`${x},${mapY(z1).toFixed(1)}`);
                      }
                      flushBand(cols.length);
                    }
                    return paths;
                  };

                  const upperBands = buildBands('upper');
                  const frontBands = buildBands('front');
                  const backBands = buildBands('back');
                  const statusColor =
                    snap.overallStatus === 'critical'
                      ? '#fb7185'
                      : snap.overallStatus === 'caution'
                      ? '#fbbf24'
                      : '#34d399';
                  const ebrX =
                    snap.hardware.ebrActive &&
                    snap.hardware.ebrWidthMm !== undefined
                      ? mapX(Math.max(0, spanMm - snap.hardware.ebrWidthMm))
                      : null;
                  const ringMm =
                    snap.hardware.edgeRingActive &&
                    snap.hardware.edgeRingExclusionMm !== undefined
                      ? snap.hardware.edgeRingExclusionMm
                      : snap.hardware.shadowShieldActive &&
                        snap.hardware.shadowShieldWidthMm !== undefined
                      ? snap.hardware.shadowShieldWidthMm
                      : null;
                  const ringX =
                    ringMm !== null
                      ? mapX(Math.max(0, spanMm - ringMm))
                      : null;

                  return (
                    <g>
                      <defs>
                        <clipPath id={clipId}>
                          <rect
                            x={boxX}
                            y={plotTop - 2}
                            width={boxW}
                            height={boxH - 10}
                          />
                        </clipPath>
                      </defs>

                      <g clipPath={`url(#${clipId})`}>
                        {/* Core Substrate Bevel */}
                        {corePaths.map((d, ci) => (
                          <path
                            key={`bev_core_${ci}`}
                            d={d}
                            fill={
                              renderMode === 'hatch'
                                ? `url(#pfc-mat-fill-${coreMat.id})`
                                : coreMat.color
                            }
                            stroke={
                              showOutlines
                                ? theme === 'paper'
                                  ? '#0f172a'
                                  : coreMat.strokeColor || '#64748b'
                                : 'none'
                            }
                            strokeWidth={showOutlines ? '1' : '0'}
                          />
                        ))}

                        {/* Film Bands (Upper, Front, Back) */}
                        {[...upperBands, ...frontBands, ...backBands].map(
                          (b) => {
                            const mat = getMaterialById(
                              mergedMaterials,
                              b.matId
                            );
                            return (
                              <path
                                key={b.key}
                                d={b.d}
                                fill={
                                  renderMode === 'hatch'
                                    ? `url(#pfc-mat-fill-${mat.id})`
                                    : mat.color
                                }
                                stroke={
                                  showOutlines
                                    ? theme === 'paper'
                                      ? '#0f172a'
                                      : '#0f172a'
                                    : 'none'
                                }
                                strokeWidth={showOutlines ? '0.6' : '0'}
                              />
                            );
                          }
                        )}

                        {/* EBR Cut Marker */}
                        {ebrX !== null && (
                          <line
                            x1={ebrX}
                            y1={plotTop}
                            x2={ebrX}
                            y2={plotBot}
                            stroke="#22d3ee"
                            strokeWidth="1"
                            strokeDasharray="3 2"
                          />
                        )}

                        {/* Edge Ring / Shadow Shield Marker */}
                        {ringX !== null && (
                          <line
                            x1={ringX}
                            y1={plotTop}
                            x2={ringX}
                            y2={plotBot}
                            stroke="#f59e0b"
                            strokeWidth="1"
                            strokeDasharray="2 2"
                          />
                        )}
                      </g>

                      {/* High-Visibility Risk Level Pill Badge & Span Tag */}
                      {(() => {
                        const agg = collectBevelWarningsForStage(sim, stage);
                        const warnCount = agg.warnings.length;
                        const isCrit = agg.overallStatus === 'critical';
                        const isCaut = agg.overallStatus === 'caution';
                        const badgeText = isCrit
                          ? `✖ CRITICAL${warnCount > 1 ? ` (${warnCount})` : ''}`
                          : isCaut
                          ? `▲ CAUTION${warnCount > 1 ? ` (${warnCount})` : ''}`
                          : '● NOMINAL';
                        const badgeBg = isCrit
                          ? theme === 'paper'
                            ? '#ffe4e6'
                            : '#4c0519'
                          : isCaut
                          ? theme === 'paper'
                            ? '#fef3c7'
                            : '#451a03'
                          : theme === 'paper'
                          ? '#d1fae5'
                          : '#022c22';
                        const badgeStroke = isCrit
                          ? '#fb7185'
                          : isCaut
                          ? '#f59e0b'
                          : '#10b981';
                        const badgeTextColor = isCrit
                          ? theme === 'paper'
                            ? '#be123c'
                            : '#fecdd3'
                          : isCaut
                          ? theme === 'paper'
                            ? '#b45309'
                            : '#fde68a'
                          : theme === 'paper'
                          ? '#047857'
                          : '#6ee7b7';
                        const pillW = Math.max(
                          isCrit ? 76 : isCaut ? 74 : 58,
                          badgeText.length * 4.9 * Math.max(1, fontScale) + 12
                        );
                        return (
                          <g>
                            {(isCrit || isCaut) && (
                              <rect
                                x={boxX - 2}
                                y={plotTop - 2}
                                width={boxW + 4}
                                height={boxH - 10}
                                rx="4"
                                fill="none"
                                stroke={badgeStroke}
                                strokeOpacity={isCrit ? 0.65 : 0.45}
                                strokeWidth={isCrit ? '1.3' : '1'}
                              />
                            )}
                            <rect
                              x={boxX - 1}
                              y={boxY - 2}
                              width={pillW}
                              height={12}
                              rx="3"
                              fill={badgeBg}
                              stroke={badgeStroke}
                              strokeWidth="0.9"
                            />
                            <text
                              x={boxX + pillW / 2 - 1}
                              y={boxY + 7}
                              textAnchor="middle"
                              fill={badgeTextColor}
                              fontSize={fs(7.4)}
                              fontWeight="700"
                              fontFamily="JetBrains Mono, monospace"
                            >
                              {badgeText}
                            </text>
                          </g>
                        );
                      })()}
                      <text
                        x={boxX + boxW}
                        y={boxY + 7}
                        textAnchor="end"
                        fill={theme === 'paper' ? '#64748b' : '#94a3b8'}
                        fontSize={fs(8.5)}
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {spanMm.toFixed(1)} mm bevel
                      </text>
                    </g>
                  );
                })() : (
                  <g>
                    {polysToRender.map((poly) => {
                      const mat = getMaterialById(mergedMaterials, poly.materialId);
                      const pts = poly.points;
                      if (pts.length < 3) return null;

                      const first = toScreenLocal(pts[0].x, pts[0].y);
                      let pathD = `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
                      for (let pIdx = 1; pIdx < pts.length; pIdx++) {
                        const pt = toScreenLocal(pts[pIdx].x, pts[pIdx].y);
                        pathD += ` L ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
                      }
                      pathD += ' Z';

                      return (
                        <path
                          key={poly.id}
                          d={pathD}
                          fill={
                            renderMode === 'hatch'
                              ? `url(#pfc-mat-fill-${mat.id})`
                              : mat.color
                          }
                          stroke={
                            showOutlines
                              ? theme === 'paper'
                                ? '#0f172a'
                                : mat.strokeColor || '#1e293b'
                              : 'none'
                          }
                          strokeWidth={showOutlines ? '1.1' : '0'}
                        />
                      );
                    })}
                  </g>
                )}

                {/* Optional All-Steps-In-Block Description Summary */}
                {blockStepLines && blockStepLines.length > 0 && (
                  <g>
                    <line
                      x1={PAD_X - 4}
                      y1={laneCardH - 4}
                      x2={CARD_W - PAD_X + 4}
                      y2={laneCardH - 4}
                      stroke={theme === 'paper' ? '#e2e8f0' : '#1e293b'}
                      strokeWidth="1"
                    />
                    {(() => {
                      const blkFontNum = 8.5 * fontScale;
                      const lnStep = Math.max(12, Math.ceil(blkFontNum * 1.32));
                      const topPad = Math.max(12, Math.ceil(blkFontNum + 4));
                      return blockStepLines.map((ln, lIdx) => {
                        const isIndented = ln.kind === 'spec' || ln.kind === 'note';
                        const ly = laneCardH + topPad + lIdx * lnStep;
                        const fill =
                          ln.kind === 'header'
                            ? stage.blockColor || accentColor
                            : ln.kind === 'step'
                            ? theme === 'paper'
                              ? '#0f172a'
                              : '#e2e8f0'
                            : ln.kind === 'note'
                            ? theme === 'paper'
                              ? '#0369a1'
                              : '#7dd3fc'
                            : theme === 'paper'
                            ? '#64748b'
                            : '#94a3b8';
                        return (
                          <text
                            key={`blk_line_${lIdx}`}
                            x={isIndented ? PAD_X + 6 : PAD_X - 2}
                            y={ly}
                            fill={fill}
                            fontSize={fs(ln.kind === 'header' ? 8.2 : 8.5)}
                            fontWeight={
                              ln.kind === 'header'
                                ? '700'
                                : ln.kind === 'step'
                                ? '600'
                                : '400'
                            }
                            fontStyle={ln.kind === 'note' ? 'italic' : 'normal'}
                            fontFamily="JetBrains Mono, monospace"
                          >
                            {ln.text}
                          </text>
                        );
                      });
                    })()}
                  </g>
                )}

                {/* Optional Bevel Warning Details */}
                {chartSource === 'bevel' && showBevelWarnings && (() => {
                  const warnCardKey = `${lane.id}::${stage.key}::${
                    altVar ? altVar.variantId : 'trunk'
                  }`;
                  const warnLines = bevelWarningLinesByCardKey.get(warnCardKey);
                  if (!warnLines || warnLines.length === 0) return null;
                  const blkFontNum = 8.5 * fontScale;
                  const blkLnStep = Math.max(12, Math.ceil(blkFontNum * 1.32));
                  const blkTopPad = Math.max(12, Math.ceil(blkFontNum + 4));
                  const warnStep = Math.max(11.5, Math.ceil(8.2 * fontScale * 1.32));
                  const startY =
                    blockStepLines && blockStepLines.length > 0
                      ? laneCardH + blkTopPad + blockStepLines.length * blkLnStep + 4
                      : laneCardH + Math.max(8, Math.ceil(8.2 * fontScale + 2));
                  const maxWarnLines = Math.max(0, Math.floor((nodeH - startY + 2) / warnStep));
                  if (maxWarnLines <= 0) return null;
                  const maxWarnChars = Math.max(10, Math.floor((CARD_W - PAD_X * 2) / Math.max(3.5, 8.2 * fontScale * 0.61)));
                  return (
                    <g>
                      <line
                        x1={PAD_X - 4}
                        y1={startY - 10}
                        x2={CARD_W - PAD_X + 4}
                        y2={startY - 10}
                        stroke={theme === 'paper' ? '#e2e8f0' : '#1e293b'}
                        strokeWidth="1"
                      />
                      {warnLines.slice(0, maxWarnLines).map((wl, wIdx) => (
                        <text
                          key={`bev_warn_${wIdx}`}
                          x={PAD_X - 2}
                          y={startY + wIdx * warnStep}
                          fill={
                            wl.severity === 'critical'
                              ? theme === 'paper'
                                ? '#be123c'
                                : '#fda4af'
                              : wl.severity === 'caution'
                              ? theme === 'paper'
                                ? '#b45309'
                                : '#fcd34d'
                              : theme === 'paper'
                              ? '#047857'
                              : '#6ee7b7'
                          }
                          fontSize={fs(8.2)}
                          fontWeight={wl.isFirst ? '600' : '400'}
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {wl.text.length > maxWarnChars
                            ? `${wl.text.slice(0, maxWarnChars - 1)}…`
                            : wl.text}
                        </text>
                      ))}
                    </g>
                  );
                })()}
              </g>
            </g>
          );
        })}

        {/* Layer 5: Terminal Flow Chart Pills */}
        {layoutGeometry.endBadges.map((eb, idx) => {
          const ebFontNum = 9.5 * fontScale;
          const ebW = Math.max(eb.width, Math.ceil(Math.min(eb.label.length, 28) * ebFontNum * 0.62 + 24));
          const ebH = Math.max(eb.height, Math.ceil(ebFontNum * 1.9));
          const maxEbChars = Math.max(8, Math.floor((ebW - 18) / Math.max(3.5, ebFontNum * 0.61)));
          const ebLabel =
            eb.label.length > maxEbChars
              ? `${eb.label.slice(0, maxEbChars - 1)}…`
              : eb.label;
          return (
            <g key={`end_badge_${idx}`} transform={`translate(${eb.x}, ${eb.y})`}>
              <rect
                width={ebW}
                height={ebH}
                rx={ebH / 2}
                fill={theme === 'paper' ? '#ecfdf5' : '#064e3b'}
                stroke="#10b981"
                strokeWidth="1.4"
              />
              <text
                x={ebW / 2}
                y={+(ebH / 2 + ebFontNum * 0.34).toFixed(1)}
                textAnchor="middle"
                fill={theme === 'paper' ? '#047857' : '#a7f3d0'}
                fontSize={fs(9.5)}
                fontWeight="700"
                fontFamily="JetBrains Mono, monospace"
              >
                {ebLabel}
              </text>
            </g>
          );
        })}

        {/* Layer 6: Wrapped Materials Legend */}
        {showLegend && legendLayout.rows.length > 0 && (() => {
          const legFontNum = 10 * fontScale;
          const maxLegChars = Math.max(
            6,
            Math.floor((legendLayout.itemW - 28) / Math.max(3.5, legFontNum * 0.56))
          );
          return (
            <g transform={`translate(24, ${layoutGeometry.contentHeight + 12})`}>
              <text
                x="0"
                y={Math.round(11 * fontScale + 1)}
                fill={theme === 'paper' ? '#334155' : '#94a3b8'}
                fontSize={fs(11)}
                fontWeight="700"
                fontFamily="Plus Jakarta Sans, sans-serif"
              >
                Materials Legend:
              </text>
              {legendLayout.rows.map((rowMats, rowIdx) =>
                rowMats.map((mat, colIdx) => (
                  <g
                    key={mat.id}
                    transform={`translate(${legendLayout.leadX + colIdx * legendLayout.itemW}, ${rowIdx * legendLayout.rowStep})`}
                  >
                    <rect
                      width="14"
                      height="14"
                      rx="2"
                      fill={
                        renderMode === 'hatch'
                          ? `url(#pfc-mat-fill-${mat.id})`
                          : mat.color
                      }
                      stroke={theme === 'paper' ? '#334155' : '#64748b'}
                      strokeWidth="1"
                    />
                    <text
                      x="20"
                      y={Math.round(Math.max(11, legFontNum * 0.95 + 1))}
                      fill={theme === 'paper' ? '#0f172a' : '#e2e8f0'}
                      fontSize={fs(10)}
                      fontFamily="Plus Jakarta Sans, sans-serif"
                    >
                      {(() => {
                        const label = getMaterialLegendLabel(mat, legendFormulaOnly);
                        return label.length > maxLegChars
                          ? `${label.slice(0, maxLegChars - 1)}…`
                          : label;
                      })()}
                    </text>
                  </g>
                ))
              )}
            </g>
          );
        })()}
      </svg>
    ),
    [
      theme,
      showToolInfo,
      showLegend,
      legendFormulaOnly,
      blockLastStepOnly,
      renderMode,
      showOutlines,
      chartSource,
      showBevelWarnings,
      fontScale,
      fs,
      effectiveParallelSubstrates,
      effectiveTargetZSubId,
      formatStepSubtitle,
      waferWidth,
      laneZProfiles,
      bevelSimsByKey,
      findBevelSnapshot,
      collectBevelWarningsForStage,
      bevelWarningLinesByCardKey,
      displayLanes,
      targetProfile,
      mergedMaterials,
      layoutGeometry,
      uniqueCardHeights,
      legendLayout,
      masterSvgWidth,
      masterSvgHeight,
      trunkStrokeColor,
      branchStrokeColor,
      rejoinStrokeColor,
      bondStrokeColor,
      zoomFastCss,
    ]
  );

  const activeSubstrate = useMemo(
    () => substratesList.find((s) => s.id === activeSubstrateId) ?? substratesList[0],
    [substratesList, activeSubstrateId]
  );
  const activeSubstrateIdx = useMemo(
    () => substratesList.findIndex((s) => s.id === activeSubstrate?.id),
    [substratesList, activeSubstrate]
  );
  const singleSubTitlePrefix =
    hasMultipleSubstrates && !effectiveParallelSubstrates && activeSubstrate
      ? `W${activeSubstrateIdx >= 0 ? activeSubstrateIdx + 1 : 1} (${activeSubstrate.name}) · `
      : '';

  const headerTitle = effectiveParallelSubstrates
    ? `${flow.title} · Multi-Substrate Parallel Flows (${substratesList.length})`
    : effectiveCompareFlowVariants
    ? `${singleSubTitlePrefix}${flow.title} · Process Flow Variants Comparison (${flowVariants.length})`
    : selectedPreviewFlowVariant
    ? `${singleSubTitlePrefix}${flow.title} · ${selectedPreviewFlowVariant.name}`
    : activeLiveFlowVariant
    ? `${singleSubTitlePrefix}${flow.title} · ${activeLiveFlowVariant.name}`
    : `${singleSubTitlePrefix}${flow.title}`;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-950/95 backdrop-blur-md text-slate-100">
      {/* Top Header Controls */}
      <div className="flex flex-col md:flex-row md:flex-wrap md:items-center md:justify-between gap-2 px-3 sm:px-6 py-2 md:py-3 bg-slate-900 border-b border-slate-800 shadow-md shrink-0">
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <Workflow className="w-4 h-4 sm:w-5 sm:h-5 text-sky-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-xs sm:text-sm font-bold text-slate-50 tracking-wide truncate">
                Process Flow Chart
              </h2>
              <span className="hidden md:block text-xs text-slate-400 font-mono">
                Fabrication Flow Chart with Cross-Sections, Parallel Substrates &amp; Variants
              </span>
            </div>
          </div>

          {/* Compact Mobile Quick Actions */}
          <div className="flex md:hidden items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                setViewScaleMode((prev) => (prev === 'fit' ? 'fit-width' : 'fit'))
              }
              className={`flex items-center gap-1 h-7 px-2 rounded-lg border text-[11px] font-medium transition-colors ${
                viewScaleMode === 'fit' || viewScaleMode === 'fit-width'
                  ? 'bg-sky-600/25 border-sky-500 text-sky-200'
                  : 'bg-slate-800 border-slate-700 text-slate-200'
              }`}
              title="Toggle Fit / Fit Width"
            >
              <Maximize2 className="w-3 h-3" />
              <span ref={mobileZoomPercentRef} />
            </button>
            <button
              type="button"
              onClick={() => setShowMobileControls((v) => !v)}
              className={`flex items-center gap-1 h-7 px-2 rounded-lg border text-[11px] font-medium transition-colors ${
                showMobileControls
                  ? 'bg-sky-600 border-sky-500 text-white'
                  : 'bg-slate-800 border-slate-700 text-slate-200'
              }`}
              aria-expanded={showMobileControls}
              aria-label="Toggle flow chart settings"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Settings</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex items-center justify-center w-7 h-7 rounded-lg bg-slate-800 border border-slate-700 text-slate-300 hover:text-white"
              aria-label="Close flow chart"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Flowchart Controls Grouped by Commonality */}
        <div
          className={`${
            showMobileControls ? 'flex max-h-[38dvh] overflow-y-auto pt-2 border-t border-slate-800/80' : 'hidden'
          } md:flex md:max-h-none md:overflow-visible md:pt-0 md:border-t-0 flex-wrap items-center gap-1.5 md:gap-2`}
        >
          {/* 1. Layout / Orientation Group */}
          <div
            className="inline-flex items-center h-7 bg-slate-800 rounded-lg border border-slate-700 divide-x divide-slate-700/80 overflow-hidden text-[11px] shrink-0"
            role="group"
            aria-label="Flow Chart Layout"
          >
            <button
              type="button"
              onClick={() => setFlowMode('vertical')}
              className={`flex items-center gap-1 px-2 h-full font-medium transition-colors ${
                flowMode === 'vertical'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700/50'
              }`}
              title="Top-to-bottom flow chart with parallel lanes & variant branches"
            >
              <ArrowDown className="w-3 h-3" />
              <span>Vertical</span>
            </button>
            <button
              type="button"
              onClick={() => setFlowMode('horizontal')}
              className={`flex items-center gap-1 px-2 h-full font-medium transition-colors ${
                flowMode === 'horizontal'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700/50'
              }`}
              title="Left-to-right pipeline flow chart with parallel swimlanes"
            >
              <ArrowRight className="w-3 h-3" />
              <span>Horizontal</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (flowMode !== 'snake-2' && flowMode !== 'snake-3') {
                  setFlowMode(snakeCols === 2 ? 'snake-2' : 'snake-3');
                }
              }}
              className={`px-2 h-full font-medium transition-colors ${
                flowMode === 'snake-2' || flowMode === 'snake-3'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700/50'
              }`}
              title="Compact serpentine grid flow chart with configurable columns"
            >
              Snake
            </button>
          </div>

          {(flowMode === 'snake-2' || flowMode === 'snake-3') && (
            <div
              className="inline-flex items-center h-7 bg-slate-800 rounded-lg border border-slate-700 px-1.5 gap-1 text-[11px] shrink-0"
              role="group"
              aria-label="Snake grid column count"
            >
              <span className="text-slate-400 text-[10.5px] pr-0.5">Cols</span>
              {[2, 3, 4, 5, 6].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => {
                    setSnakeCols(n);
                    setFlowMode(n === 2 ? 'snake-2' : 'snake-3');
                  }}
                  className={`w-5 h-5 rounded font-mono text-[10.5px] transition-colors ${
                    snakeCols === n
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700/70'
                  }`}
                  title={`${n}-column serpentine flow chart`}
                >
                  {n}
                </button>
              ))}
              <input
                type="number"
                min={2}
                max={12}
                step={1}
                value={snakeCols}
                onChange={(e) => {
                  const parsed = parseInt(e.target.value, 10);
                  if (Number.isFinite(parsed)) {
                    const clamped = Math.max(2, Math.min(12, Math.round(parsed)));
                    setSnakeCols(clamped);
                    setFlowMode(clamped === 2 ? 'snake-2' : 'snake-3');
                  }
                }}
                aria-label="Custom flowchart columns"
                title="Custom column count (2–12)"
                className="w-10 h-5 bg-slate-900 border border-slate-600 rounded px-1 text-[10.5px] font-mono text-center text-slate-100 focus:outline-none focus:border-sky-500"
              />
            </div>
          )}

          {/* 2. Multi-Substrate & Process Variants Controls */}
          <div
            className="inline-flex items-center h-7 bg-slate-800 rounded-lg border border-slate-700 divide-x divide-slate-700/80 overflow-hidden text-[11px] shrink-0"
            role="group"
            aria-label="Parallel Substrates and Variants"
          >
            <button
              type="button"
              disabled={!hasMultipleSubstrates}
              onClick={() => {
                setShowParallelFlows((prev) => {
                  const next = !prev;
                  if (next && flowVariantView === 'compare-all') {
                    setFlowVariantView('live');
                  }
                  return next;
                });
              }}
              aria-pressed={effectiveParallelSubstrates}
              className={`flex items-center gap-1 px-2 h-full font-medium transition-colors ${
                !hasMultipleSubstrates
                  ? 'text-slate-500 cursor-not-allowed opacity-60'
                  : effectiveParallelSubstrates
                  ? 'bg-indigo-600/35 text-indigo-100'
                  : 'text-slate-300 hover:text-indigo-200 hover:bg-slate-700/50'
              }`}
              title={
                !hasMultipleSubstrates
                  ? 'Add another substrate wafer in the Process Flow sidebar to show parallel wafer flows'
                  : effectiveParallelSubstrates
                  ? `Showing all ${substratesList.length} project substrates as parallel flows (click to show active substrate only)`
                  : `Show all ${substratesList.length} project substrates as parallel flows`
              }
            >
              <Layers className="w-3.5 h-3.5" />
              <span>
                Parallel Flows{hasMultipleSubstrates ? ` (${substratesList.length})` : ''}
              </span>
            </button>

            {hasMultipleSubstrates &&
              !effectiveParallelSubstrates &&
              canSwitchSubstratesInPlace && (
                <div
                  className="flex items-center h-full px-1.5 gap-1 bg-slate-800/90"
                  title="Quickly switch active substrate while Parallel Flows is off"
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: activeSubstrate?.color || '#38bdf8' }}
                  />
                  <select
                    value={activeSubstrate?.id || ''}
                    onChange={(e) => handleSwitchActiveSubstrate(e.target.value)}
                    aria-label="Switch active substrate"
                    className="bg-transparent text-slate-100 font-medium text-[11px] focus:outline-none cursor-pointer max-w-[140px]"
                  >
                    {substratesList.map((sub, idx) => (
                      <option key={sub.id} value={sub.id} className="bg-slate-900">
                        {`W${idx + 1}: ${sub.name}`}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleCycleSubstrate}
                    className="p-0.5 rounded text-slate-300 hover:text-sky-200 hover:bg-slate-700/70 transition-colors"
                    title="Cycle to next substrate"
                    aria-label="Cycle to next substrate"
                  >
                    <ArrowLeftRight className="w-3 h-3" />
                  </button>
                </div>
              )}

            <button
              type="button"
              disabled={effectiveCompareFlowVariants}
              onClick={() => setShowVariants((v) => !v)}
              aria-pressed={showVariants && !effectiveCompareFlowVariants}
              className={`flex items-center gap-1 px-2 h-full font-medium transition-colors ${
                effectiveCompareFlowVariants
                  ? 'text-slate-500 cursor-not-allowed opacity-60'
                  : showVariants
                  ? 'bg-violet-500/20 text-violet-200'
                  : 'text-slate-400 hover:text-violet-200 hover:bg-slate-700/50'
              }`}
              title={
                effectiveCompareFlowVariants
                  ? 'Step branch diamonds are hidden while comparing Flow Variants side-by-side'
                  : variantStepCount > 0
                  ? `${showVariants ? 'Showing' : 'Hiding'} process step variant branches (${variantStepCount} step${variantStepCount > 1 ? 's' : ''} with variants)`
                  : 'Include process variant branches when steps define variants'
              }
            >
              <GitBranch className="w-3.5 h-3.5" />
              <span>Variants{variantStepCount > 0 ? ` (${variantStepCount})` : ''}</span>
            </button>

            {flowVariants.length > 0 && (
              <div className="flex items-center h-full px-1.5 gap-1 bg-slate-800/90">
                <span className="text-[10px] text-violet-300 font-mono hidden md:inline">
                  Route:
                </span>
                <select
                  value={flowVariantView}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setFlowVariantView(nextVal);
                  }}
                  aria-label="Select process flow variant"
                  className="bg-transparent text-slate-100 font-medium text-[11px] focus:outline-none cursor-pointer max-w-[160px]"
                  title="Preview a saved Process Flow Variant or compare all Flow Variants in parallel"
                >
                  <option value="live" className="bg-slate-900">
                    {activeLiveFlowVariant
                      ? `Live: ${activeLiveFlowVariant.name}`
                      : 'Live Combination'}
                  </option>
                  {flowVariants.map((fv) => (
                    <option key={fv.id} value={fv.id} className="bg-slate-900">
                      {fv.name}
                    </option>
                  ))}
                  {flowVariants.length > 1 && (
                    <option value="compare-all" className="bg-slate-900">
                      Compare All ({flowVariants.length}) Parallel
                    </option>
                  )}
                </select>

                {selectedPreviewFlowVariant &&
                  !doesProjectMatchFlowVariant(effectiveProject, selectedPreviewFlowVariant) &&
                  (onUpdateProject || onUpdateFlow) && (
                    <button
                      type="button"
                      onClick={() => {
                        handleActivateFlowVariant(selectedPreviewFlowVariant.id);
                        setFlowVariantView('live');
                      }}
                      className="px-1.5 py-0.5 rounded bg-violet-600 hover:bg-violet-500 text-white text-[10px] font-semibold transition-colors"
                      title={`Apply "${selectedPreviewFlowVariant.name}" to the active project`}
                    >
                      Apply
                    </button>
                  )}
              </div>
            )}
          </div>

          {/* 3. Step Content Filters Group */}
          <div
            className="inline-flex items-center h-7 bg-slate-800 rounded-lg border border-slate-700 divide-x divide-slate-700/80 overflow-hidden text-[11px] shrink-0"
            role="group"
            aria-label="Step Content Filters"
          >
            <button
              type="button"
              onClick={() => setIncludeSubstrateFrame(!includeSubstrateFrame)}
              aria-pressed={includeSubstrateFrame}
              className={`px-2 h-full font-medium transition-colors ${
                includeSubstrateFrame
                  ? 'bg-emerald-600/20 text-emerald-300'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700/50'
              }`}
              title="Toggle starting substrate node"
            >
              Start (a)
            </button>

            <button
              type="button"
              disabled={!hasBlocks}
              onClick={() => setBlockLastStepOnly((prev) => !prev)}
              aria-pressed={blockLastStepOnly && hasBlocks}
              className={`flex items-center gap-1 px-2 h-full font-medium transition-colors ${
                !hasBlocks
                  ? 'text-slate-500 cursor-not-allowed opacity-60'
                  : blockLastStepOnly
                  ? 'bg-indigo-500/20 text-indigo-300'
                  : 'text-slate-400 hover:text-indigo-300 hover:bg-slate-700/50'
              }`}
              title={
                !hasBlocks
                  ? 'No process blocks in this flow — group steps into blocks to streamline by block'
                  : blockLastStepOnly
                  ? 'Showing the last cross section of each process block titled by block name'
                  : 'Group flowchart by process block (shows last cross section titled by block name)'
              }
            >
              <Boxes className="w-3.5 h-3.5" />
              <span className="hidden md:inline">By Block</span>
            </button>

            {hasBlocks && blockLastStepOnly && (
              <button
                type="button"
                onClick={() => setIncludeBlockStepsDesc((prev) => !prev)}
                aria-pressed={includeBlockStepsDesc}
                className={`flex items-center gap-1 px-2 h-full font-medium transition-colors ${
                  includeBlockStepsDesc
                    ? 'bg-indigo-500/30 text-indigo-100'
                    : 'text-slate-400 hover:text-indigo-200 hover:bg-slate-700/50'
                }`}
                title={
                  includeBlockStepsDesc
                    ? 'Showing descriptions of all steps within each block card (click to hide)'
                    : 'Include descriptions of all process steps within each block when By Block is selected'
                }
              >
                <List className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Block Steps</span>
              </button>
            )}

            {hasBookmarkedSteps && (
              <button
                type="button"
                onClick={() => setMilestonesOnly((prev) => !prev)}
                aria-pressed={milestonesOnly}
                className={`flex items-center gap-1 px-2 h-full font-medium transition-colors ${
                  milestonesOnly
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'text-slate-400 hover:text-amber-300 hover:bg-slate-700/50'
                }`}
                title="Show only bookmarked milestone steps"
              >
                <Bookmark className={`w-3 h-3 ${milestonesOnly ? 'fill-amber-400' : ''}`} />
                <span className="hidden md:inline">Milestones</span>
              </button>
            )}
          </div>

          {/* 3b. Cross-Section Source Toggle (Wafer Slice vs Bevel Simulator) */}
          <div
            className="inline-flex items-center h-7 bg-slate-800 rounded-lg border border-slate-700 divide-x divide-slate-700/80 overflow-hidden text-[11px] shrink-0"
            role="group"
            aria-label="Chart Cross-Section Source"
          >
            <button
              type="button"
              onClick={() => setChartSource('slice')}
              aria-pressed={chartSource === 'slice'}
              className={`flex items-center gap-1 px-2 h-full font-medium transition-colors ${
                chartSource === 'slice'
                  ? 'bg-sky-600/25 text-sky-200'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700/50'
              }`}
              title="Display wafer slice cross-sections"
            >
              <Layers className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Slice</span>
            </button>
            <button
              type="button"
              onClick={() => setChartSource('bevel')}
              aria-pressed={chartSource === 'bevel'}
              className={`flex items-center gap-1 px-2 h-full font-medium transition-colors ${
                chartSource === 'bevel'
                  ? 'bg-cyan-500/25 text-cyan-200'
                  : 'text-slate-400 hover:text-cyan-200 hover:bg-slate-700/50'
              }`}
              title="Display Wafer Edge & Bevel Simulator results for each step"
            >
              <Shield className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Bevel</span>
            </button>
            {chartSource === 'bevel' && (
              <button
                type="button"
                onClick={() => setShowBevelWarnings((prev) => !prev)}
                aria-pressed={showBevelWarnings}
                className={`flex items-center gap-1 px-2 h-full font-medium transition-colors ${
                  showBevelWarnings
                    ? 'bg-amber-500/25 text-amber-200'
                    : 'text-slate-400 hover:text-amber-200 hover:bg-slate-700/50'
                }`}
                title={
                  showBevelWarnings
                    ? 'Hide bevel warning details on cards'
                    : 'Show bevel warning & risk details inside step cards'
                }
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Warnings</span>
              </button>
            )}
          </div>

          {/* 4. Appearance & Annotations Group (Theme, Hatch, Outline, Specs) */}
          <div
            className="inline-flex items-center h-7 bg-slate-800 rounded-lg border border-slate-700 divide-x divide-slate-700/80 overflow-hidden text-[11px] shrink-0"
            role="group"
            aria-label="Flow Chart Appearance"
          >
            <button
              type="button"
              onClick={() => setTheme('paper')}
              className={`px-2 h-full font-medium transition-colors ${
                theme === 'paper'
                  ? 'bg-white text-[#0f172a]'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700/50'
              }`}
              title="Light paper background for publications & slides"
            >
              Paper
            </button>
            <button
              type="button"
              onClick={() => setTheme('dark')}
              className={`px-2 h-full font-medium transition-colors ${
                theme === 'dark'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700/50'
              }`}
              title="Dark cleanroom background"
            >
              Dark
            </button>
            <button
              type="button"
              onClick={() => setRenderMode((prev) => (prev === 'hatch' ? 'solid' : 'hatch'))}
              aria-pressed={renderMode === 'hatch'}
              className={`flex items-center gap-1 px-2 h-full font-medium transition-colors ${
                renderMode === 'hatch'
                  ? 'bg-sky-600/20 text-sky-300'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700/50'
              }`}
              title="Toggle Cleanroom Hatching Patterns"
            >
              <svg className="w-3 h-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.2">
                <rect x="1.2" y="1.2" width="9.6" height="9.6" rx="1.2" />
                <line x1="1.5" y1="6.5" x2="6.5" y2="1.5" />
                <line x1="1.5" y1="10.5" x2="10.5" y2="1.5" />
                <line x1="5.5" y1="10.5" x2="10.5" y2="5.5" />
              </svg>
              <span className="hidden lg:inline">Hatch</span>
            </button>
            <button
              type="button"
              onClick={() => setShowOutlines((prev) => !prev)}
              aria-pressed={showOutlines}
              className={`flex items-center gap-1 px-2 h-full font-medium transition-colors ${
                showOutlines
                  ? 'bg-sky-600/20 text-sky-300'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700/50'
              }`}
              title={showOutlines ? 'Hide Shape Outlines' : 'Show Shape Outlines'}
            >
              <Square className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Outline</span>
            </button>
            <button
              type="button"
              onClick={() => setShowToolInfo((v) => !v)}
              aria-pressed={showToolInfo}
              className={`flex items-center gap-1 px-2 h-full font-medium transition-colors ${
                showToolInfo
                  ? 'bg-sky-600/20 text-sky-300'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700/50'
              }`}
              title="Show or hide recipe parameter subtitles inside flow chart nodes"
            >
              <FileText className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Specs</span>
            </button>
            <div
              className="inline-flex items-center h-full px-0.5 gap-0.5 bg-slate-800/80"
              title="Adjust chart font size (click % to reset to 100%)"
            >
              <button
                type="button"
                onClick={() =>
                  setFontScale((v) => Math.max(0.75, +(v - 0.1).toFixed(2)))
                }
                disabled={fontScale <= 0.75}
                className="px-1.5 h-full text-[10.5px] font-semibold text-slate-300 hover:text-white hover:bg-slate-700/60 disabled:opacity-35 transition-colors"
                aria-label="Decrease font size"
                title="Decrease font size"
              >
                A−
              </button>
              <button
                type="button"
                onClick={() => setFontScale(1)}
                className={`px-1 h-full text-[10.5px] font-mono tabular-nums transition-colors ${
                  Math.abs(fontScale - 1) > 0.005
                    ? 'text-sky-300 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
                title="Reset font size to 100%"
              >
                {Math.round(fontScale * 100)}%
              </button>
              <button
                type="button"
                onClick={() =>
                  setFontScale((v) => Math.min(1.5, +(v + 0.1).toFixed(2)))
                }
                disabled={fontScale >= 1.5}
                className="px-1.5 h-full text-[10.5px] font-semibold text-slate-300 hover:text-white hover:bg-slate-700/60 disabled:opacity-35 transition-colors"
                aria-label="Increase font size"
                title="Increase font size"
              >
                A+
              </button>
            </div>
          </div>

          {/* 5. Scale & Z-Axis Group (Per-Substrate in Parallel Flows Mode) */}
          <div
            className="inline-flex items-center h-7 bg-slate-800 rounded-lg border border-slate-700 divide-x divide-slate-700/80 text-[11px] shrink-0"
            role="group"
            aria-label="Z-Axis Scaling"
          >
            {effectiveParallelSubstrates && substratesList.length > 1 && (
              <div
                className="flex items-center gap-1.5 px-2 h-full bg-slate-800/90 text-slate-300 rounded-l-[7px]"
                title="Select which substrate's Z-scale and Shared Y setting to configure"
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{
                    backgroundColor:
                      substratesList.find((s) => s.id === effectiveTargetZSubId)
                        ?.color || '#38bdf8',
                  }}
                />
                <select
                  value={effectiveTargetZSubId}
                  onChange={(e) => setTargetZSubstrateId(e.target.value)}
                  aria-label="Target substrate for Z-axis scaling"
                  className="bg-transparent text-slate-100 font-medium text-[11px] focus:outline-none cursor-pointer max-w-[125px]"
                >
                  {substratesList.map((sub, idx) => (
                    <option key={sub.id} value={sub.id} className="bg-slate-900">
                      {`W${idx + 1}: ${sub.name}`}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div
              className="flex items-center gap-1 px-2 h-full text-slate-300"
              title="Vertical Exaggeration Factor for the selected substrate"
            >
              <span className="text-[10px] text-slate-400 font-mono">Z:</span>
              <select
                value={
                  targetZConfig.zAspect1to1
                    ? 'aspect-1to1'
                    : targetZConfig.zScale.toFixed(1)
                }
                onChange={(e) => {
                  const rawVal = e.target.value;
                  if (rawVal === 'aspect-1to1') {
                    updateZConfigForSubstrate(effectiveTargetZSubId, {
                      zAspect1to1: true,
                    });
                    return;
                  }
                  updateZConfigForSubstrate(effectiveTargetZSubId, {
                    zAspect1to1: false,
                    zScale: parseFloat(rawVal),
                  });
                }}
                aria-label="Process flow chart Z scale factor"
                className="bg-transparent text-slate-50 font-mono text-[11px] focus:outline-none cursor-pointer"
              >
                <option value="1.0" className="bg-slate-900">1.0×</option>
                <option value="1.5" className="bg-slate-900">1.5×</option>
                <option value="2.0" className="bg-slate-900">2.0× (Fit)</option>
                <option value="3.5" className="bg-slate-900">3.5×</option>
                <option value="5.0" className="bg-slate-900">5.0×</option>
                <option value="aspect-1to1" className="bg-slate-900">
                  {targetIsTrueAspectClamped ? '1:1 (Capped)' : '1:1 (X=Y)'}
                </option>
              </select>
            </div>

            <button
              type="button"
              onClick={() =>
                updateZConfigForSubstrate(effectiveTargetZSubId, {
                  lockSharedYScale: !targetZConfig.lockSharedYScale,
                })
              }
              aria-pressed={targetZConfig.lockSharedYScale}
              className={`flex items-center gap-1 px-2 h-full font-medium transition-colors ${
                targetZConfig.lockSharedYScale
                  ? 'bg-amber-500/20 text-amber-200'
                  : 'text-slate-300 hover:text-slate-50 hover:bg-slate-700/50'
              }`}
              title={
                effectiveParallelSubstrates
                  ? targetZConfig.lockSharedYScale
                    ? 'Shared Y-Axis Scale across steps of this substrate (independent per substrate; click to fit each step individually)'
                    : 'Fit Each Step Independently for this substrate (click to share Y-axis scale across steps of this substrate)'
                  : targetZConfig.lockSharedYScale
                  ? 'Shared Y-Axis Scale Across All Steps (click to fit each step individually)'
                  : 'Fit Each Step Independently (click to lock shared Y-axis scale across all steps)'
              }
            >
              {targetZConfig.lockSharedYScale ? (
                <Lock className="w-3.5 h-3.5 text-amber-300" />
              ) : (
                <Unlock className="w-3.5 h-3.5 text-slate-400" />
              )}
              <span className="hidden xl:inline">
                {targetZConfig.lockSharedYScale ? 'Shared Y' : 'Fit Step'}
              </span>
            </button>

            <div ref={piecewiseMenuRef} className="relative h-full">
              <button
                type="button"
                onClick={() => setShowPiecewisePopover((v) => !v)}
                aria-expanded={showPiecewisePopover}
                className={`flex items-center gap-1 px-2 h-full rounded-r-[7px] font-medium transition-colors ${
                  targetZConfig.piecewiseMode !== 'linear'
                    ? targetSharedZTransform.isActive || !targetZConfig.lockSharedYScale
                      ? 'bg-cyan-500/20 text-cyan-200'
                      : 'bg-sky-600/20 text-sky-300'
                    : 'text-slate-300 hover:text-slate-50 hover:bg-slate-700/50'
                }`}
                title="Piecewise Z-Axis Scaling for multi-order-of-magnitude layers"
              >
                <span className="font-mono text-[10px] text-slate-400">Z-Map:</span>
                <span className="font-mono text-[10px]">
                  {targetZConfig.piecewiseMode === 'linear'
                    ? 'Linear'
                    : targetZConfig.piecewiseMode === 'auto'
                    ? targetSharedZTransform.isActive
                      ? `Auto (${targetSharedZTransform.bands.length})`
                      : 'Auto (1)'
                    : `Custom (${targetSharedZTransform.bands.length})`}
                </span>
                {targetZConfig.piecewiseMode === 'linear' &&
                  targetAutoPreviewTransform.isActive && (
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-cyan-400 shrink-0"
                      title={`${targetAutoPreviewTransform.bands.length} Z-scale regimes detected`}
                    />
                  )}
                <ChevronDown className="w-3 h-3 opacity-70" />
              </button>

              {showPiecewisePopover && (
                <PiecewiseZPopover
                  mode={targetZConfig.piecewiseMode}
                  onChangeMode={handleChangePiecewiseMode}
                  autoCompression={targetZConfig.autoCompression}
                  onChangeAutoCompression={(next) =>
                    updateZConfigForSubstrate(effectiveTargetZSubId, {
                      autoCompression: next,
                    })
                  }
                  customConfig={targetZConfig.customZConfig}
                  onChangeCustomConfig={(next) =>
                    updateZConfigForSubstrate(effectiveTargetZSubId, {
                      customZConfig: next,
                    })
                  }
                  zTransform={targetSharedZTransform}
                  autoPreviewTransform={targetAutoPreviewTransform}
                  thicknessUnit={thicknessUnit}
                  onSeedCustomFromAuto={handleSeedCustomFromAuto}
                  onClose={() => setShowPiecewisePopover(false)}
                  anchorRef={piecewiseMenuRef}
                />
              )}
            </div>
          </div>

          {/* View Scale / Fit-to-Screen Controls */}
          <div
            className="inline-flex items-center h-7 bg-slate-800 rounded-lg border border-slate-700 divide-x divide-slate-700/80 overflow-hidden text-[11px] shrink-0"
            role="group"
            aria-label="Flow Chart Zoom and Fit"
          >
            <button
              type="button"
              disabled={effectiveScale <= minZoomScale + 0.001}
              onClick={() => {
                triggerZoomFast();
                const next = clampZoom(
                  effectiveScale - (effectiveScale <= 0.5 ? 0.1 : 0.15)
                );
                if (fitBothScale <= 1 && Math.abs(next - minZoomScale) < 0.0005) {
                  setViewScaleMode('fit');
                  setManualScale(next);
                } else {
                  setViewScaleMode('manual');
                  setManualScale(next);
                }
              }}
              className="flex items-center justify-center w-6 h-full text-slate-300 hover:text-white hover:bg-slate-700/60 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-slate-300 transition-colors"
              title="Zoom out"
              aria-label="Zoom out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                triggerZoomFast();
                setViewScaleMode('manual');
                setManualScale(1);
              }}
              className="px-2 h-full font-mono text-[10.5px] text-slate-200 hover:bg-slate-700/60 transition-colors min-w-[44px] text-center"
              title="Reset zoom to 100%"
            >
              <span ref={zoomPercentRef} />
            </button>
            <button
              type="button"
              onClick={() => {
                triggerZoomFast();
                setViewScaleMode('manual');
                setManualScale(clampZoom(effectiveScale + (effectiveScale < 0.5 ? 0.1 : 0.15)));
              }}
              className="flex items-center justify-center w-6 h-full text-slate-300 hover:text-white hover:bg-slate-700/60 transition-colors"
              title="Zoom in"
              aria-label="Zoom in"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                triggerZoomFast();
                setViewScaleMode('fit-width');
              }}
              className={`px-2 h-full font-medium transition-colors ${
                viewScaleMode === 'fit-width'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-300 hover:text-white hover:bg-slate-700/60'
              }`}
              title="Scale flowchart width to fit the screen"
            >
              Fit W
            </button>
            <button
              type="button"
              onClick={() => {
                triggerZoomFast();
                setViewScaleMode('fit');
              }}
              className={`flex items-center gap-1 px-2 h-full font-medium transition-colors ${
                viewScaleMode === 'fit'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-300 hover:text-white hover:bg-slate-700/60'
              }`}
              title="Scale entire flowchart to fit the screen"
            >
              <Maximize2 className="w-3 h-3" />
              <span>Fit</span>
            </button>
          </div>

          {/* 6. Export & Clipboard Group */}
          <div
            className="inline-flex items-center h-7 bg-slate-800 rounded-lg border border-slate-700 divide-x divide-slate-700/80 overflow-hidden text-[11px] shrink-0"
            role="group"
            aria-label="Export Process Flow Chart"
          >
            <button
              type="button"
              onClick={handleCopyFlowchartToClipboard}
              className={`flex items-center gap-1 px-2.5 h-full font-medium transition-colors ${
                flowchartCopied
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'text-slate-200 hover:bg-slate-700/60'
              }`}
              title={
                flowchartCopied === 'png'
                  ? 'Copied Process Flow Chart Image to Clipboard!'
                  : flowchartCopied === 'svg'
                  ? 'Copied Process Flow Chart SVG to Clipboard!'
                  : 'Copy Process Flow Chart Image to Clipboard'
              }
            >
              {flowchartCopied ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-slate-300" />
              )}
              <span>{flowchartCopied ? 'Copied' : 'Copy'}</span>
            </button>

            <button
              type="button"
              onClick={handleExportSvg}
              className="flex items-center gap-1 px-2.5 h-full hover:bg-slate-700/60 text-slate-200 font-medium transition-colors"
              title="Download Process Flow Chart as SVG Vector"
            >
              <FileDown className="w-3.5 h-3.5 text-sky-400" />
              <span>SVG</span>
            </button>

            <button
              type="button"
              onClick={handleExportPng}
              disabled={isExporting}
              className="flex items-center gap-1 px-2.5 h-full bg-sky-600 hover:bg-sky-500 text-white font-semibold transition-colors disabled:opacity-60"
              title="Download High-Resolution Process Flow Chart PNG"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isExporting ? 'Exporting...' : 'PNG'}</span>
            </button>

            {onOpenBatchExport && (
              <button
                type="button"
                onClick={onOpenBatchExport}
                className="flex items-center gap-1 px-2.5 h-full hover:bg-slate-700/60 text-sky-300 hover:text-sky-200 font-medium transition-colors"
                title="Batch export all cross-section steps as individual SVG or PNG files"
              >
                <Files className="w-3.5 h-3.5 text-sky-400" />
                <span className="hidden sm:inline">Batch</span>
              </button>
            )}
          </div>

          {/* Close Modal (desktop — mobile uses header X button) */}
          <button
            type="button"
            onClick={onClose}
            className="hidden md:flex items-center gap-1 h-7 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-slate-50 text-[11px] font-medium transition-colors shrink-0"
          >
            <X className="w-3.5 h-3.5" />
            <span>Close</span>
          </button>
        </div>
      </div>

      {/* Main Flow Chart Canvas Viewport */}
      <div
        ref={containerRef}
        style={{ touchAction: 'pan-x pan-y' }}
        className={`flex-1 min-h-0 p-2 md:p-8 ${
          viewScaleMode === 'fit' && effectiveScale > 0.085
            ? 'overflow-hidden'
            : 'overflow-auto'
        } ${theme === 'paper' ? 'bg-slate-200' : 'bg-slate-950'}`}
      >
        <div
          className="mx-auto shrink-0 relative"
          style={{
            width: `${Math.floor(cardNaturalW * effectiveScale)}px`,
            height: `${Math.floor(cardNaturalH * effectiveScale)}px`,
          }}
        >
          <div
            ref={chartCardRef}
            className={`p-8 rounded-xl shadow-2xl transition-colors ${
              theme === 'paper'
                ? 'bg-white text-[#0f172a] border border-slate-300'
                : 'bg-[#060a12] text-slate-100 border border-slate-800'
            }`}
            style={{
              width: `${cardNaturalW}px`,
              transform: effectiveScale === 1 ? undefined : `scale(${effectiveScale})`,
              transformOrigin: 'top left',
            }}
          >
          {/* Flow Title Header on Chart */}
          <div
            className={`mb-4 pb-3 border-b flex flex-wrap items-end justify-between gap-3 ${
              theme === 'paper' ? 'border-slate-200' : 'border-slate-800'
            }`}
          >
            <div>
              <h1 className="text-xl font-bold tracking-tight">{headerTitle}</h1>
              <p className="text-xs text-slate-500 mt-1 max-w-3xl">{flow.description}</p>
            </div>

            {/* Interactive Legend Hint */}
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono">
              <span
                className={`px-1.5 py-0.5 rounded border text-[10px] ${
                  theme === 'paper'
                    ? 'bg-slate-100 border-slate-300 text-slate-700'
                    : 'bg-slate-900 border-slate-700 text-slate-300'
                }`}
              >
                {effectiveParallelSubstrates ? (
                  (() => {
                    const uniqueBadges = Array.from(
                      new Set(laneZProfiles.map((p) => p.zBadgeText))
                    );
                    if (uniqueBadges.length === 1) {
                      return `Z: ${uniqueBadges[0]} · Per-Substrate`;
                    }
                    if (lanes.length <= 3) {
                      return `Z: ${lanes
                        .map((_, idx) => `W${idx + 1} ${laneZProfiles[idx]?.zBadgeText}`)
                        .join(' | ')}`;
                    }
                    return `Z: Per-Substrate (${lanes.length} wafers)`;
                  })()
                ) : (
                  <>
                    Z:{' '}
                    {targetZConfig.zAspect1to1
                      ? targetIsTrueAspectClamped
                        ? '1:1 (Capped)'
                        : '1:1 (X=Y)'
                      : `${targetZConfig.zScale.toFixed(1).replace(/\.0$/, '')}×`}{' '}
                    · {targetZConfig.lockSharedYScale ? 'Shared Y' : 'Per-Step Fit'}
                    {targetZConfig.piecewiseMode !== 'linear' &&
                      (targetSharedZTransform.isActive || !targetZConfig.lockSharedYScale) &&
                      ` · Piecewise ${targetZConfig.piecewiseMode === 'auto' ? 'Auto' : 'Custom'}`}
                  </>
                )}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="w-3 h-0.5 inline-block"
                  style={{ backgroundColor: trunkStrokeColor }}
                />
                <span className={theme === 'paper' ? 'text-slate-600' : 'text-slate-400'}>
                  Primary Flow
                </span>
              </span>
              {layoutGeometry.bondConnectors.length > 0 && (
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="w-3 h-0.5 inline-block border-t-2 border-dashed"
                    style={{ borderColor: bondStrokeColor }}
                  />
                  <span className={theme === 'paper' ? 'text-indigo-700' : 'text-indigo-300'}>
                    Wafer Bond Transfer
                  </span>
                </span>
              )}
              {!effectiveCompareFlowVariants && showVariants && variantStepCount > 0 && (
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="w-3 h-0.5 inline-block"
                    style={{ backgroundColor: branchStrokeColor }}
                  />
                  <span className={theme === 'paper' ? 'text-violet-700' : 'text-violet-300'}>
                    Variant Branch (click to switch)
                  </span>
                </span>
              )}
            </div>
          </div>

          {/* Master Flow Chart SVG */}
          {masterSvgElement}
          </div>
        </div>
      </div>
    </div>
  );
};
