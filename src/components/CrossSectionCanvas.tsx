/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useState, useMemo, useCallback, useEffect, useLayoutEffect, memo } from 'react';
import {
  ProcessFlow,
  ProcessStep,
  ProcessStepType,
  ProcessSide,
  Material,
  CrossSectionMesh,
  RenderedPolygon,
  SacrificialReleaseRegion,
  GlobalAlignmentMark,
  LithographyConfig,
} from '../types/microfab';
import { doesSegmentMatchReleaseSide } from '../lib/simulationEngine';
import { SvgPatterns, restoreVectorPatternsInSvg } from './SvgPatterns';
import { getMaterialById, getMaterialLegendLabel } from '../lib/materials';
import { ThicknessUnit, formatThickness } from '../lib/units';
import {
  sampleStackAtX,
  STACK_PROBE_COLORS,
  StackProbeSample,
} from '../lib/stackProbeUtils';
import {
  PiecewiseZMode,
  CustomZZonesConfig,
  MIN_CUSTOM_Z_GAIN,
  MAX_CUSTOM_Z_GAIN,
  computePiecewiseZTransform,
  subdividePolygonAtBreakpoints,
  formatLocalGain,
  getMaterialsInZBand,
  insertCustomZBreakpoint,
  collectZLandmarks,
  computeZoneGainsForTargetShare,
  buildCompressedSubstrateConfig,
  buildLayerInterfaceZConfig,
} from '../lib/piecewiseZScale';
import { PiecewiseZPopover, CustomZCanvasTool, BufferedNumberInput } from './PiecewiseZPopover';
import { ProcessNotesButton } from './ProcessNotesButton';
import { copySvgElementToClipboard } from '../lib/batchExportUtils';
import { isLightHexColor } from '../lib/appSettings';
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  Minimize2,
  Ruler,
  Download,
  Maximize,
  Minimize,
  Search,
  Layers,
  Eye,
  EyeOff,
  PictureInPicture2,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  X,
  Square,
  Axis3d,
  Magnet,
  GripVertical,
  RotateCcw,
  Crosshair,
  Plus,
  Trash2,
  Copy,
  Check,
  Files,
  Lock,
  Unlock,
  HelpCircle,
  FileText,
  Scan,
  MousePointerClick,
  SplitSquareVertical,
  Pin,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Pencil,
} from 'lucide-react';

interface PinnedMeasurement {
  id: string;
  p1: { x: number; y: number };
  p2: { x: number; y: number };
  labelOffsetPx: { dx: number; dy: number };
  color: string;
}

const PINNED_MEASURE_COLORS = [
  '#f59e0b', // Amber
  '#38bdf8', // Sky
  '#34d399', // Emerald
  '#a78bfa', // Violet
  '#fb7185', // Rose
  '#22d3ee', // Cyan
];

const DEFAULT_MEASURE_LABEL_OFFSET_PX = { dx: 0, dy: -26 };

interface StackProbePoint {
  id: string;
  xNm: number;
}

interface InsetStepOption {
  stepIndex: number;
  stepNumber: number;
  title: string;
}

interface WaferPolygonPathItem {
  poly: RenderedPolygon;
  mat: Material;
  pathStr: string;
}

interface WaferLayersGroupProps {
  items: WaferPolygonPathItem[];
  renderMode: 'hatch' | 'solid';
  showOutlines: boolean;
  pickReleaseMode: boolean;
  isInteracting: boolean;
  onHoverPolygon: (poly: RenderedPolygon | null, clientX?: number, clientY?: number) => void;
}

const WaferLayersGroup = memo<WaferLayersGroupProps>(
  ({ items, renderMode, showOutlines, pickReleaseMode, isInteracting, onHoverPolygon }) => (
    <g id="wafer-layers" pointerEvents={isInteracting ? 'none' : 'auto'}>
      {items.map(({ poly, mat, pathStr }) => {
        const fillRef =
          renderMode === 'hatch'
            ? `url(#mat-fill-${mat.id})`
            : mat.color;
        return (
          <React.Fragment key={poly.id}>
            <path
              d={pathStr}
              fill={fillRef}
              fillOpacity={pickReleaseMode ? 0.65 : 1}
              stroke={showOutlines ? mat.strokeColor || '#1e293b' : 'none'}
              strokeWidth={showOutlines ? 1.2 : 0}
              className="cursor-pointer"
              onMouseEnter={(e) => onHoverPolygon(poly, e.clientX, e.clientY)}
              onMouseLeave={() => onHoverPolygon(null)}
            />
            {poly.annealTag && (
              <path
                d={pathStr}
                fill="url(#anneal-state-overlay)"
                fillOpacity={pickReleaseMode ? 0.45 : 0.85}
                pointerEvents="none"
              />
            )}
          </React.Fragment>
        );
      })}
    </g>
  )
);

interface GhostPolygonPathItem {
  poly: RenderedPolygon;
  pathStr: string;
}

interface GhostLayersGroupProps {
  items: GhostPolygonPathItem[];
  hoveredGhostId?: string;
  onHoverGhostPolygon: (poly: RenderedPolygon | null, clientX?: number, clientY?: number) => void;
}

const GhostLayersGroup = memo<GhostLayersGroupProps>(
  ({ items, hoveredGhostId, onHoverGhostPolygon }) => (
    <g id="sacrificial-release-ghosts">
      {items.map(({ poly, pathStr }) => {
        const isGhostHovered = hoveredGhostId === poly.id;
        return (
          <path
            key={`ghost_${poly.id}`}
            d={pathStr}
            fill={isGhostHovered ? 'rgba(16, 185, 129, 0.28)' : 'rgba(251, 191, 36, 0.14)'}
            stroke={isGhostHovered ? '#34d399' : '#fbbf24'}
            strokeWidth={isGhostHovered ? 2.5 : 1.6}
            strokeDasharray="4 3"
            className="cursor-crosshair"
            onMouseEnter={(e) => onHoverGhostPolygon(poly, e.clientX, e.clientY)}
            onMouseLeave={() => onHoverGhostPolygon(null)}
          />
        );
      })}
    </g>
  )
);

interface CrossSectionCanvasProps {
  mesh: CrossSectionMesh;
  polygons: RenderedPolygon[];
  sharedYBounds?: {
    minY: number;
    maxY: number;
    minX?: number;
    maxX?: number;
    zLandmarks?: number[];
  };
  lockSharedYScale?: boolean;
  onToggleLockSharedYScale?: () => void;
  zScale?: number;
  onChangeZScale?: (next: number) => void;
  zAspect1to1?: boolean;
  onChangeZAspect1to1?: (next: boolean) => void;
  piecewiseMode?: PiecewiseZMode;
  onChangePiecewiseMode?: (next: PiecewiseZMode) => void;
  autoCompression?: number;
  onChangeAutoCompression?: (next: number) => void;
  customZConfig?: CustomZZonesConfig;
  onChangeCustomZConfig?: (next: CustomZZonesConfig) => void;
  materials: Material[];
  waferWidth: number; // nm
  flowId?: string;
  thicknessUnit?: ThicknessUnit;
  title?: string;
  flowDescription?: string;
  activeSubstrateColor?: string;
  onUpdateTitle?: (title: string) => void;
  onUpdateDescription?: (description: string) => void;
  stepNumber?: number;
  totalSteps?: number;
  activeStepTitle?: string;
  activeStepSide?: ProcessSide;
  activeStepType?: ProcessStepType;
  activeStepDisabled?: boolean;
  activeStepNotes?: string;
  activeLithography?: LithographyConfig;
  alignmentMarks?: GlobalAlignmentMark[];
  substrateTopY?: number;
  steps?: ProcessStep[];
  finalMesh?: CrossSectionMesh | null;
  finalPolygons?: RenderedPolygon[];
  finalStepNumber?: number;
  finalStepTitle?: string;
  canShowInsetButton?: boolean;
  insetStepOptions?: InsetStepOption[];
  selectedInsetStepIndex?: number;
  isInsetFinalStep?: boolean;
  onChangeInsetStep?: (stepIndex: number) => void;
  showFinalInset?: boolean;
  onToggleFinalInset?: () => void;
  onSelectFinalStep?: () => void;
  onSelectStepIndex?: (index: number) => void;
  onPrevStep?: () => void;
  onNextStep?: () => void;
  canPrevStep?: boolean;
  canNextStep?: boolean;
  activeReleaseConfig?: {
    targetMaterialId: string;
    side: ProcessSide;
    releaseScope: 'all' | 'regions';
    regions: SacrificialReleaseRegion[];
  } | null;
  preReleaseMesh?: CrossSectionMesh | null;
  preReleasePolygons?: RenderedPolygon[];
  pickReleaseMode?: boolean;
  onTogglePickReleaseMode?: () => void;
  pickRefPlaneMode?: boolean;
  onTogglePickRefPlaneMode?: () => void;
  onPickRefPlaneY?: (yNm: number) => void;
  activeRefPlaneY?: number | null;
  onAddReleaseRegion?: (region: {
    xStart: number;
    xEnd: number;
    yMin?: number;
    yMax?: number;
  }) => void;
  onUpdateReleaseRegion?: (
    regionId: string,
    patch: {
      xStart: number;
      xEnd: number;
      yMin?: number;
      yMax?: number;
    }
  ) => void;
  onRemoveReleaseRegion?: (regionId: string) => void;
  onClearReleaseRegions?: () => void;
  onOpenBatchExport?: () => void;
  onOpenHelp?: () => void;
  canvasBgColor?: string;
  displayPreferences?: {
    renderMode: 'hatch' | 'solid';
    showOutlines: boolean;
    showAxesAndLabels: boolean;
    showMaskOverlay: boolean;
    showAlignmentOverlay: boolean;
    showLegend: boolean;
    legendFormulaOnly?: boolean;
    caliperSnap: boolean;
    caliperAngleSnap: boolean;
  };
  onChangeRenderMode?: (mode: 'hatch' | 'solid') => void;
  onChangeShowOutlines?: (show: boolean) => void;
  isPlaying?: boolean;
  playSpeed?: number;
  onTogglePlay?: () => void;
  onChangePlaySpeed?: (speed: number) => void;
}

export const CrossSectionCanvas: React.FC<CrossSectionCanvasProps> = ({
  mesh,
  polygons,
  sharedYBounds,
  lockSharedYScale: lockSharedYScaleProp,
  onToggleLockSharedYScale,
  zScale: zScaleProp,
  onChangeZScale,
  zAspect1to1: zAspect1to1Prop,
  onChangeZAspect1to1,
  piecewiseMode: piecewiseModeProp,
  onChangePiecewiseMode,
  autoCompression: autoCompressionProp,
  onChangeAutoCompression,
  customZConfig: customZConfigProp,
  onChangeCustomZConfig,
  materials,
  waferWidth,
  flowId,
  thicknessUnit = 'nm',
  title,
  flowDescription,
  activeSubstrateColor,
  onUpdateTitle,
  onUpdateDescription,
  stepNumber,
  totalSteps,
  activeStepTitle,
  activeStepSide,
  activeStepType,
  activeStepDisabled = false,
  activeStepNotes,
  activeLithography,
  alignmentMarks = [],
  substrateTopY,
  steps,
  finalMesh,
  finalPolygons,
  finalStepNumber,
  finalStepTitle,
  canShowInsetButton,
  insetStepOptions,
  selectedInsetStepIndex,
  isInsetFinalStep = true,
  onChangeInsetStep,
  showFinalInset = false,
  onToggleFinalInset,
  onSelectFinalStep,
  onSelectStepIndex,
  onPrevStep,
  onNextStep,
  canPrevStep = false,
  canNextStep = false,
  activeReleaseConfig = null,
  preReleaseMesh = null,
  preReleasePolygons,
  pickReleaseMode = false,
  onTogglePickReleaseMode,
  pickRefPlaneMode = false,
  onTogglePickRefPlaneMode,
  onPickRefPlaneY,
  activeRefPlaneY = null,
  onAddReleaseRegion,
  onUpdateReleaseRegion,
  onRemoveReleaseRegion,
  onClearReleaseRegions,
  onOpenBatchExport,
  onOpenHelp,
  canvasBgColor = '#060a12',
  displayPreferences,
  onChangeRenderMode,
  onChangeShowOutlines,
  isPlaying = false,
  playSpeed = 1,
  onTogglePlay,
  onChangePlaySpeed,
}) => {
  const isLightCanvas = isLightHexColor(canvasBgColor);
  const canvasGridStroke = isLightCanvas ? '#475569' : '#94a3b8';
  const canvasAxisLineStroke = isLightCanvas ? '#475569' : '#64748b';
  const canvasAxisTextFill = isLightCanvas ? '#334155' : '#94a3b8';
  const canvasMarkerIdleFill = isLightCanvas ? '#475569' : '#64748b';
  const canvasScaleStroke = isLightCanvas ? '#0f172a' : '#e2e8f0';
  const canvasScaleHalo = isLightCanvas ? '#ffffff' : '#020617';
  const canvasScaleTextFill = isLightCanvas ? '#0f172a' : '#f1f5f9';
  const containerRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const scaleBarSvgRef = useRef<SVGSVGElement>(null);

  // Dynamic container sizing via ResizeObserver for perfect full-screen and small-window scaling
  const [containerSize, setContainerSize] = useState<{ width: number; height: number }>({
    width: 1000,
    height: 520,
  });

  useEffect(() => {
    if (!containerRef.current) return;
    const el = containerRef.current;

    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0) {
        setContainerSize({ width: w, height: h });
      }
    };
    measure();

    const ro = new ResizeObserver(() => {
      measure();
    });
    ro.observe(el);

    return () => ro.disconnect();
  }, []);

  // Pan and Zoom state
  const PAN_BLEED_PX = 512;
  const PAN_COMMIT_THRESHOLD_PX = 200;
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const [isZooming, setIsZooming] = useState<boolean>(false);
  const latestPanRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  latestPanRef.current = pan;
  const latestZoomRef = useRef<number>(1);
  latestZoomRef.current = zoom;
  // Exact pan/zoom currently committed in the SVG <g transform="..."> DOM node
  const domPanRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const domZoomRef = useRef<number>(1);
  const panCommitTargetRef = useRef<{ x: number; y: number } | null>(null);
  const panDragRef = useRef<{
    active: boolean;
    startClientX: number;
    startClientY: number;
    basePanX: number;
    basePanY: number;
    latestDx: number;
    latestDy: number;
    didLock: boolean;
  } | null>(null);
  const panRafRef = useRef<number | null>(null);
  const zoomGestureRef = useRef<{
    baseZoom: number;
    basePanX: number;
    basePanY: number;
    targetZoom: number;
    targetPanX: number;
    targetPanY: number;
    didLock: boolean;
  } | null>(null);
  const wheelRafRef = useRef<number | null>(null);
  const wheelSettleTimerRef = useRef<number | null>(null);
  const pinchRafRef = useRef<number | null>(null);

  // Multi-touch pinch-to-zoom state
  const activePointersRef = useRef<Map<number, { clientX: number; clientY: number }>>(new Map());
  const pinchStateRef = useRef<{
    initialDistance: number;
    initialZoom: number;
    anchorWorldSvgX: number;
    anchorWorldSvgY: number;
    baseZoom: number;
    basePanX: number;
    basePanY: number;
    targetZoom: number;
    targetPanX: number;
    targetPanY: number;
  } | null>(null);

  // Region zoom (Magnifying glass) state
  const [regionZoomMode, setRegionZoomMode] = useState<boolean>(false);
  const [zoomSelection, setZoomSelection] = useState<{
    startX: number;
    startY: number;
    endX: number;
    endY: number;
  } | null>(null);

  // Fullscreen state (native Fullscreen API + CSS full-viewport fallback for iframes)
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isCssFullscreen, setIsCssFullscreen] = useState<boolean>(false);
  const isAnyFullscreen = isFullscreen || isCssFullscreen;

  const [isEditingFlowTitle, setIsEditingFlowTitle] = useState<boolean>(false);
  const [flowTitleDraft, setFlowTitleDraft] = useState<string>(title || '');

  useEffect(() => {
    setFlowTitleDraft(title || '');
  }, [title]);

  // Vertical Z-exaggeration factor (essential in semiconductor CAD)
  const [internalZScale, setInternalZScale] = useState<number>(2.0);
  const zScale = zScaleProp ?? internalZScale;
  const setZScale = onChangeZScale ?? setInternalZScale;

  const [internalZAspect1to1, setInternalZAspect1to1] = useState<boolean>(false);
  const zAspect1to1 = zAspect1to1Prop ?? internalZAspect1to1;
  const setZAspect1to1 = onChangeZAspect1to1 ?? setInternalZAspect1to1;

  const [internalLockSharedYScale, setInternalLockSharedYScale] = useState<boolean>(() => {
    try {
      return localStorage.getItem('microflow_lock_shared_y_scale') === 'true';
    } catch {
      return false;
    }
  });
  const lockSharedYScale = lockSharedYScaleProp ?? internalLockSharedYScale;

  useEffect(() => {
    if (lockSharedYScaleProp !== undefined) return;
    try {
      localStorage.setItem('microflow_lock_shared_y_scale', String(internalLockSharedYScale));
    } catch {
      // ignore
    }
  }, [internalLockSharedYScale, lockSharedYScaleProp]);

  // Piecewise Z-axis scaling for multi-order-of-magnitude layer stacks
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
  const [selectedCustomZoneIdx, setSelectedCustomZoneIdx] = useState<number | null>(null);
  const [hoveredCustomZoneIdx, setHoveredCustomZoneIdx] = useState<number | null>(null);
  const [customZEditing, setCustomZEditing] = useState<boolean>(false);
  const [customZTool, setCustomZTool] = useState<CustomZCanvasTool>('none');
  const [draggingBreakpointIdx, setDraggingBreakpointIdx] = useState<number | null>(null);
  const [draggedBreakpointPreviewNm, setDraggedBreakpointPreviewNm] = useState<number | null>(null);
  const draggedBreakpointPreviewRef = useRef<number | null>(null);
  const [hoveredBreakpointIdx, setHoveredBreakpointIdx] = useState<number | null>(null);
  const pointerDownClientRef = useRef<{ clientX: number; clientY: number; pointerId: number } | null>(null);

  // Measurement caliper tool
  const [measureMode, setMeasureMode] = useState<boolean>(false);
  const [caliperSnap, setCaliperSnap] = useState<boolean>(
    displayPreferences?.caliperSnap ?? true
  );
  const [caliperAngleSnap, setCaliperAngleSnap] = useState<boolean>(
    displayPreferences?.caliperAngleSnap ?? true
  );
  const [autoPinMeasures, setAutoPinMeasures] = useState<boolean>(false);
  const [shiftKeyDown, setShiftKeyDown] = useState<boolean>(false);
  const [ctrlKeyDown, setCtrlKeyDown] = useState<boolean>(false);
  const [measurePoints, setMeasurePoints] = useState<{ x: number; y: number }[]>([]);
  const [activeMeasureLabelOffsetPx, setActiveMeasureLabelOffsetPx] = useState<{
    dx: number;
    dy: number;
  }>(DEFAULT_MEASURE_LABEL_OFFSET_PX);
  const [pinnedMeasurements, setPinnedMeasurements] = useState<PinnedMeasurement[]>([]);
  const [draggingMeasureLabel, setDraggingMeasureLabel] = useState<{
    target: 'active' | string;
    startSvgX: number;
    startSvgY: number;
    initialOffsetPx: { dx: number; dy: number };
  } | null>(null);

  // Hovered layer inspector & cursor SVG coordinate
  const [hoveredPolygon, setHoveredPolygon] = useState<RenderedPolygon | null>(null);
  const [hoveredGhostPolygon, setHoveredGhostPolygon] = useState<RenderedPolygon | null>(null);
  const [mousePos, setMousePos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [hoverWorldPos, setHoverWorldPos] = useState<{ x: number; y: number } | null>(null);
  const [hoverSvgPos, setHoverSvgPos] = useState<{ x: number; y: number } | null>(null);

  const hoveredPolygonRef = useRef<RenderedPolygon | null>(null);
  hoveredPolygonRef.current = hoveredPolygon;
  const hoveredGhostPolygonRef = useRef<RenderedPolygon | null>(null);
  hoveredGhostPolygonRef.current = hoveredGhostPolygon;
  const latestPointerClientRef = useRef<{ clientX: number; clientY: number } | null>(null);
  const pointerMoveRafRef = useRef<number | null>(null);
  const latestMoveHandlerRef = useRef<() => void>(() => {});

  useEffect(() => {
    return () => {
      if (pointerMoveRafRef.current !== null) {
        window.cancelAnimationFrame(pointerMoveRafRef.current);
        pointerMoveRafRef.current = null;
      }
      if (panRafRef.current !== null) {
        window.cancelAnimationFrame(panRafRef.current);
        panRafRef.current = null;
      }
      if (wheelRafRef.current !== null) {
        window.cancelAnimationFrame(wheelRafRef.current);
        wheelRafRef.current = null;
      }
      if (wheelSettleTimerRef.current !== null) {
        window.clearTimeout(wheelSettleTimerRef.current);
        wheelSettleTimerRef.current = null;
      }
      if (pinchRafRef.current !== null) {
        window.cancelAnimationFrame(pinchRafRef.current);
        pinchRafRef.current = null;
      }
    };
  }, []);

  // Atomically sync or clear temporary GPU transform on React pan/zoom commits
  useLayoutEffect(() => {
    domPanRef.current = { x: pan.x, y: pan.y };
    domZoomRef.current = zoom;
    panCommitTargetRef.current = null;

    const svgEl = svgRef.current;
    if (!svgEl) return;

    const drag = panDragRef.current;
    if (drag && drag.active) {
      const tx = drag.basePanX + drag.latestDx - pan.x;
      const ty = drag.basePanY + drag.latestDy - pan.y;
      svgEl.style.transform =
        Math.abs(tx) < 0.01 && Math.abs(ty) < 0.01
          ? 'translate3d(0px, 0px, 0)'
          : `translate3d(${tx}px, ${ty}px, 0)`;
      return;
    }

    const zg = zoomGestureRef.current;
    if (zg) {
      const relScale = zg.targetZoom / zoom;
      const tx = zg.targetPanX - relScale * pan.x;
      const ty = zg.targetPanY - relScale * pan.y;
      zg.baseZoom = zoom;
      zg.basePanX = pan.x;
      zg.basePanY = pan.y;
      svgEl.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${relScale})`;
      return;
    }

    const ps = pinchStateRef.current;
    if (ps) {
      const relScale = ps.targetZoom / zoom;
      const tx = ps.targetPanX - relScale * pan.x;
      const ty = ps.targetPanY - relScale * pan.y;
      ps.baseZoom = zoom;
      ps.basePanX = pan.x;
      ps.basePanY = pan.y;
      svgEl.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${relScale})`;
      return;
    }

    if (svgEl.style.transform) {
      svgEl.style.transform = '';
    }
  }, [isPanning, isZooming, pan.x, pan.y, zoom]);

  // Display toggles
  const [showOutlines, setShowOutlines] = useState<boolean>(
    displayPreferences?.showOutlines ?? true
  );
  const [showAxesAndLabels, setShowAxesAndLabels] = useState<boolean>(
    displayPreferences?.showAxesAndLabels ?? true
  );
  const [showMaskOverlay, setShowMaskOverlay] = useState<boolean>(
    displayPreferences?.showMaskOverlay ?? true
  );
  const [showAlignmentOverlay, setShowAlignmentOverlay] = useState<boolean>(
    displayPreferences?.showAlignmentOverlay ?? true
  );
  const [renderMode, setRenderMode] = useState<'hatch' | 'solid'>(
    displayPreferences?.renderMode ?? 'hatch'
  );
  const [showLegend, setShowLegend] = useState<boolean>(
    displayPreferences?.showLegend ?? true
  );
  const legendFormulaOnly = Boolean(displayPreferences?.legendFormulaOnly);

  const prevDisplayPrefsRef = useRef(displayPreferences);
  useEffect(() => {
    if (!displayPreferences) return;
    const prev = prevDisplayPrefsRef.current;
    if (prev?.renderMode !== displayPreferences.renderMode) {
      setRenderMode(displayPreferences.renderMode);
    }
    if (prev?.showOutlines !== displayPreferences.showOutlines) {
      setShowOutlines(displayPreferences.showOutlines);
    }
    if (prev?.showAxesAndLabels !== displayPreferences.showAxesAndLabels) {
      setShowAxesAndLabels(displayPreferences.showAxesAndLabels);
    }
    if (prev?.showMaskOverlay !== displayPreferences.showMaskOverlay) {
      setShowMaskOverlay(displayPreferences.showMaskOverlay);
    }
    if (prev?.showAlignmentOverlay !== displayPreferences.showAlignmentOverlay) {
      setShowAlignmentOverlay(displayPreferences.showAlignmentOverlay);
    }
    if (prev?.showLegend !== displayPreferences.showLegend) {
      setShowLegend(displayPreferences.showLegend);
    }
    if (prev?.caliperSnap !== displayPreferences.caliperSnap) {
      setCaliperSnap(displayPreferences.caliperSnap);
    }
    if (prev?.caliperAngleSnap !== displayPreferences.caliperAngleSnap) {
      setCaliperAngleSnap(displayPreferences.caliperAngleSnap);
    }
    prevDisplayPrefsRef.current = displayPreferences;
  }, [displayPreferences]);
  const [showNotes, setShowNotes] = useState<boolean>(true);
  const [notesMinimized, setNotesMinimized] = useState<boolean>(false);
  const [insetExpanded, setInsetExpanded] = useState<boolean>(false);
  const [stackProbeMode, setStackProbeMode] = useState<boolean>(false);
  const [releaseDragSelection, setReleaseDragSelection] = useState<{
    startX: number;
    startY: number;
    endX: number;
    endY: number;
  } | null>(null);
  const [hoveredReleaseRegionId, setHoveredReleaseRegionId] = useState<string | null>(null);
  const [draggingReleaseRegion, setDraggingReleaseRegion] = useState<{
    regionId: string;
    mode: 'move' | 'w' | 'e' | 'n' | 's' | 'nw' | 'ne' | 'sw' | 'se';
    startClientX: number;
    startClientY: number;
    startWorldX: number;
    startWorldY: number;
    origXStart: number;
    origXEnd: number;
    origYMin?: number;
    origYMax?: number;
    curXStart: number;
    curXEnd: number;
    curYMin?: number;
    curYMax?: number;
  } | null>(null);
  const draggingReleaseRegionRef = useRef(draggingReleaseRegion);
  draggingReleaseRegionRef.current = draggingReleaseRegion;
  const releaseRegionThrottleRef = useRef<number | null>(null);
  const [stackProbes, setStackProbes] = useState<StackProbePoint[]>([]);
  const [draggingProbeId, setDraggingProbeId] = useState<string | null>(null);
  const [stackProbeVisibility, setStackProbeVisibility] = useState<'all' | 'lines-only' | 'hidden'>('all');
  const showStackProbeLines = stackProbeVisibility !== 'hidden';
  const showStackProbeHud = stackProbeVisibility === 'all';
  const cycleStackProbeVisibility = useCallback(() => {
    setStackProbeVisibility((prev) =>
      prev === 'all' ? 'lines-only' : prev === 'lines-only' ? 'hidden' : 'all'
    );
  }, []);
  const [showStackLabelHoverInfo, setShowStackLabelHoverInfo] = useState<boolean>(true);
  const [stackOptionsOpenMobile, setStackOptionsOpenMobile] = useState<boolean>(false);
  const [hoveredStackProbeId, setHoveredStackProbeId] = useState<string | null>(null);
  const [manualProbeXUm, setManualProbeXUm] = useState<string>('');
  const [stackCopied, setStackCopied] = useState<boolean>(false);
  const stackCopyTimerRef = useRef<number | null>(null);
  const [canvasCopied, setCanvasCopied] = useState<'png' | 'svg' | null>(null);
  const canvasCopyTimerRef = useRef<number | null>(null);
  const insetRef = useRef<HTMLDivElement>(null);
  const [insetPos, setInsetPos] = useState<{ x: number; y: number } | null>(null);
  const [insetDrag, setInsetDrag] = useState<{
    startClientX: number;
    startClientY: number;
    initialX: number;
    initialY: number;
    width: number;
    height: number;
  } | null>(null);

  const legendMaterials = useMemo(() => {
    const seen = new Set<string>();
    const list: Material[] = [];
    for (const poly of polygons) {
      if (!seen.has(poly.materialId)) {
        seen.add(poly.materialId);
        list.push(getMaterialById(materials, poly.materialId));
      }
    }
    return list;
  }, [polygons, materials]);

  const legendScrollRef = useRef<HTMLDivElement | null>(null);
  const legendPopoverRef = useRef<HTMLDivElement | null>(null);
  const [legendExpanded, setLegendExpanded] = useState<boolean>(false);
  const [legendOverflow, setLegendOverflow] = useState<{
    isOverflowing: boolean;
    canScrollLeft: boolean;
    canScrollRight: boolean;
    hiddenCount: number;
  }>({
    isOverflowing: false,
    canScrollLeft: false,
    canScrollRight: false,
    hiddenCount: 0,
  });

  const updateLegendOverflow = useCallback(() => {
    const el = legendScrollRef.current;
    if (!el) {
      setLegendOverflow((prev) =>
        prev.isOverflowing || prev.canScrollLeft || prev.canScrollRight || prev.hiddenCount !== 0
          ? { isOverflowing: false, canScrollLeft: false, canScrollRight: false, hiddenCount: 0 }
          : prev
      );
      return;
    }
    const isOverflowing = el.scrollWidth > el.clientWidth + 2;
    const canScrollLeft = el.scrollLeft > 2;
    const canScrollRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    let hiddenCount = 0;
    if (isOverflowing) {
      const cRect = el.getBoundingClientRect();
      const items = el.querySelectorAll<HTMLElement>('[data-legend-item="true"]');
      items.forEach((item) => {
        const r = item.getBoundingClientRect();
        if (r.right > cRect.right + 2 || r.left < cRect.left - 2) {
          hiddenCount += 1;
        }
      });
    }
    setLegendOverflow((prev) =>
      prev.isOverflowing === isOverflowing &&
      prev.canScrollLeft === canScrollLeft &&
      prev.canScrollRight === canScrollRight &&
      prev.hiddenCount === hiddenCount
        ? prev
        : { isOverflowing, canScrollLeft, canScrollRight, hiddenCount }
    );
  }, []);

  useEffect(() => {
    if (!showLegend || legendMaterials.length === 0) {
      setLegendExpanded(false);
    }
    const raf = window.requestAnimationFrame(updateLegendOverflow);
    const el = legendScrollRef.current;
    let observer: ResizeObserver | null = null;
    if (el && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        updateLegendOverflow();
      });
      observer.observe(el);
    }
    window.addEventListener('resize', updateLegendOverflow);
    return () => {
      window.cancelAnimationFrame(raf);
      observer?.disconnect();
      window.removeEventListener('resize', updateLegendOverflow);
    };
  }, [showLegend, legendFormulaOnly, legendMaterials, updateLegendOverflow]);

  useEffect(() => {
    if (!legendExpanded) return;
    const handlePointerDownOutside = (e: MouseEvent) => {
      if (
        legendPopoverRef.current &&
        !legendPopoverRef.current.contains(e.target as Node)
      ) {
        setLegendExpanded(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLegendExpanded(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDownOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDownOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [legendExpanded]);

  const stepById = useMemo(() => {
    const map = new Map<
      string,
      { stepNumber: number; title: string; type: string; notes?: string }
    >();
    if (steps) {
      steps.forEach((s, idx) => {
        map.set(s.id, {
          stepNumber: idx + 1,
          title: s.title,
          type: s.type,
          notes: s.notes,
        });
      });
    } else if (mesh.stepSummaries) {
      mesh.stepSummaries.forEach((s) => {
        map.set(s.stepId, {
          stepNumber: s.stepIndex + 1,
          title: s.title,
          type: '',
        });
      });
    }
    return map;
  }, [steps, mesh.stepSummaries]);

  const trimmedActiveNotes = activeStepNotes?.trim() || '';
  const hasActiveNotes = trimmedActiveNotes.length > 0;

  // Locked projection baseline when user manually zooms or pans so step changes,
  // MaskEditor mounting/unmounting, and sidebar toggles never rescale or shift features.
  const [lockedMetrics, setLockedMetrics] = useState<{
    heightSpan: number;
    rawMinY: number;
    paddingX: number;
    datumScreenY: number;
    contentWidth: number;
    contentHeight: number;
  } | null>(null);
  const isLockedRef = useRef<boolean>(false);
  isLockedRef.current = lockedMetrics !== null;

  // SVG coordinate dimensions derived dynamically from container
  const svgWidth = Math.max(280, containerSize.width);
  const svgHeight = Math.max(220, containerSize.height);

  // Responsive margins
  const paddingX =
    svgWidth < 480
      ? Math.max(20, svgWidth * 0.06)
      : Math.max(40, Math.min(80, svgWidth * 0.08));
  const bottomPadding = Math.max(46, Math.min(75, svgHeight * 0.14));
  const topPadding = Math.max(42, Math.min(75, svgHeight * 0.14));

  const contentWidth = svgWidth - paddingX * 2;
  const contentHeight = svgHeight - bottomPadding - topPadding;
  const datumScreenY = svgHeight - bottomPadding;

  // True mathematical bounding box of the wafer geometry across all layers
  const { boundMinX, boundMaxX, boundMinY, boundMaxY } = useMemo(() => {
    let minX = 0;
    let maxX = waferWidth;
    let minY = mesh.minY ?? 0;
    let maxY = Math.max(mesh.maxY ?? 3000, 2500);

    for (const poly of polygons) {
      if (poly.xMin < minX) minX = poly.xMin;
      if (poly.xMax > maxX) maxX = poly.xMax;
      if (poly.yMin < minY) minY = poly.yMin;
      if (poly.yMax > maxY) maxY = poly.yMax;
      for (const p of poly.points) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
    }

    return {
      boundMinX: minX,
      boundMaxX: maxX,
      boundMinY: minY,
      boundMaxY: maxY,
    };
  }, [polygons, waferWidth, mesh.minY, mesh.maxY]);

  const useSharedYScale = lockSharedYScale && Boolean(sharedYBounds);
  const rawMinY = useSharedYScale
    ? Math.min(boundMinY, sharedYBounds!.minY)
    : boundMinY;
  const rawMaxY = useSharedYScale
    ? Math.max(boundMaxY, sharedYBounds!.maxY, 2500)
    : boundMaxY;
  const actualSpan = Math.max(300, rawMaxY - rawMinY);
  const sharedAutoLandmarks = useSharedYScale ? sharedYBounds?.zLandmarks : undefined;

  // Piecewise Z-axis transform & auto-detection preview
  const zTransform = useMemo(
    () =>
      computePiecewiseZTransform({
        mode: piecewiseMode,
        polygons,
        rawMinY,
        rawMaxY,
        waferWidth,
        autoCompression,
        customConfig: customZConfig,
        sharedLandmarks: sharedAutoLandmarks,
      }),
    [
      piecewiseMode,
      polygons,
      rawMinY,
      rawMaxY,
      waferWidth,
      autoCompression,
      customZConfig,
      sharedAutoLandmarks,
    ]
  );

  const autoPreviewTransform = useMemo(
    () =>
      piecewiseMode === 'auto'
        ? zTransform
        : computePiecewiseZTransform({
            mode: 'auto',
            polygons,
            rawMinY,
            rawMaxY,
            waferWidth,
            autoCompression,
            sharedLandmarks: sharedAutoLandmarks,
          }),
    [
      piecewiseMode,
      zTransform,
      polygons,
      rawMinY,
      rawMaxY,
      waferWidth,
      autoCompression,
      sharedAutoLandmarks,
    ]
  );

  // Subdivide polygon edges at interior Z-breakpoints so diagonal sidewalls remain C^0 exact
  const subdividedPolygons = useMemo(() => {
    if (!zTransform.isActive || zTransform.breakpoints.length === 0) {
      return polygons;
    }
    return polygons.map((poly) => ({
      ...poly,
      points: subdividePolygonAtBreakpoints(poly.points, zTransform.breakpoints),
    }));
  }, [polygons, zTransform]);

  const effectiveMinY = lockedMetrics ? lockedMetrics.rawMinY : rawMinY;
  const effectiveSpan = lockedMetrics ? lockedMetrics.heightSpan : actualSpan;
  const effectivePaddingX = lockedMetrics ? lockedMetrics.paddingX : paddingX;
  const effectiveDatumScreenY = lockedMetrics ? lockedMetrics.datumScreenY : datumScreenY;
  const effectiveContentWidth = lockedMetrics ? lockedMetrics.contentWidth : contentWidth;
  const effectiveContentHeight = lockedMetrics ? lockedMetrics.contentHeight : contentHeight;

  // Coordinate transforms: world nm -> SVG canvas coordinates
  const scaleX = effectiveContentWidth / waferWidth;
  const waferScreenSpan = waferWidth * scaleX;
  // baseScaleY is normalized so that at 2.0x zScale, the wafer occupies ~62% of vertical contentHeight
  const baseScaleY = (effectiveContentHeight * 0.62) / (effectiveSpan * 2.0);
  const effectiveZScale =
    zAspect1to1 && baseScaleY > 0
      ? Math.max(0.05, Math.min(250, scaleX / baseScaleY))
      : zScale;
  const scaleY = baseScaleY * effectiveZScale;

  const formatXTickLabel = useCallback(
    (xNm: number) => {
      if (waferWidth >= 10_000_000) {
        return `${Number((xNm / 1_000_000).toFixed(2))} mm`;
      }
      return `${Number((xNm / 1000).toFixed(2))} µm`;
    },
    [waferWidth]
  );

  const xTicksNm = useMemo(() => {
    const candidates = [10, 5, 4, 2, 1];
    const CHAR_WIDTH_PX = 6.2; // Safe monospace advance estimate for JetBrains Mono 9.5px
    const MIN_GAP_PX = 20;
    const isEdgeCompact = effectivePaddingX < 36;
    for (const intervals of candidates) {
      const ticks = Array.from(
        { length: intervals + 1 },
        (_, i) => (waferWidth / intervals) * i
      );
      const labels = ticks.map(formatXTickLabel);
      const maxLabelChars = labels.reduce((max, label) => Math.max(max, label.length), 0);
      const interiorRequiredPx = maxLabelChars * CHAR_WIDTH_PX + MIN_GAP_PX;
      const lastLabelLen = labels[labels.length - 1]?.length ?? 0;
      const secondLastLabelLen =
        labels.length >= 2 ? labels[labels.length - 2].length : 0;
      const edgeRequiredPx = isEdgeCompact
        ? (lastLabelLen + secondLastLabelLen * 0.5) * CHAR_WIDTH_PX + MIN_GAP_PX
        : 0;
      if (waferScreenSpan / intervals >= Math.max(interiorRequiredPx, edgeRequiredPx)) {
        return ticks;
      }
    }
    return [0, waferWidth];
  }, [waferWidth, waferScreenSpan, effectivePaddingX, formatXTickLabel]);

  const lockViewport = useCallback(() => {
    setLockedMetrics((prev) =>
      prev ?? {
        heightSpan: actualSpan,
        rawMinY,
        paddingX,
        datumScreenY,
        contentWidth,
        contentHeight,
      }
    );
  }, [actualSpan, rawMinY, paddingX, datumScreenY, contentWidth, contentHeight]);

  // World point to Screen point (applies piecewise Z mapping when active)
  const toScreen = useCallback(
    (x: number, y: number) => {
      const sx = effectivePaddingX + x * scaleX;
      const visY = zTransform.mapY(y);
      // Cleanroom physics: bottom of wafer is anchored to bottom datum line
      const sy = effectiveDatumScreenY - (visY - effectiveMinY) * scaleY;
      return { x: sx, y: sy };
    },
    [scaleX, scaleY, effectiveMinY, effectiveDatumScreenY, effectivePaddingX, zTransform]
  );

  // Screen point to World nm (inverts piecewise Z mapping when active)
  const toWorld = useCallback(
    (sx: number, sy: number) => {
      const wx = (sx - effectivePaddingX) / scaleX;
      const visY = effectiveMinY + (effectiveDatumScreenY - sy) / scaleY;
      const wy = zTransform.unmapY(visY);
      return { x: Math.max(0, Math.min(waferWidth, wx)), y: wy };
    },
    [scaleX, scaleY, effectiveMinY, effectiveDatumScreenY, effectivePaddingX, waferWidth, zTransform]
  );

  // Screen-space snap lookup for Ruler (vertices > edge midpoints > edge projections)
  const findGeometrySnap = useCallback(
    (
      unscaledSx: number,
      unscaledSy: number
    ): { point: { x: number; y: number }; kind: 'vertex' | 'midpoint' | 'edge' } | null => {
      if (polygons.length === 0) return null;

      const safeZoom = Math.max(0.12, zoom);
      const vertexThreshold = 12 / safeZoom;
      const midpointThreshold = 9 / safeZoom;
      const edgeThreshold = 10 / safeZoom;
      const minEdgeLenForMidpoint = 16 / safeZoom;

      let bestVertex: { x: number; y: number } | null = null;
      let bestVertexDist = vertexThreshold;

      let bestMidpoint: { x: number; y: number } | null = null;
      let bestMidpointDist = midpointThreshold;

      let bestEdge: { x: number; y: number } | null = null;
      let bestEdgeDist = edgeThreshold;

      // Snap true geometry vertices from original polygons
      for (const poly of polygons) {
        const pts = poly.points;
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i];
          const sA = toScreen(a.x, a.y);
          const vDist = Math.hypot(unscaledSx - sA.x, unscaledSy - sA.y);
          if (vDist < bestVertexDist) {
            bestVertexDist = vDist;
            bestVertex = { x: a.x, y: a.y };
          }
        }
      }

      // Snap midpoints & edges along band-subdivided polygon segments
      for (const poly of subdividedPolygons) {
        const pts = poly.points;
        const n = pts.length;
        if (n < 2) continue;

        for (let i = 0; i < n; i++) {
          const a = pts[i];
          const b = pts[(i + 1) % n];
          const sA = toScreen(a.x, a.y);
          const sB = toScreen(b.x, b.y);
          const dx = sB.x - sA.x;
          const dy = sB.y - sA.y;
          const lenSq = dx * dx + dy * dy;
          if (lenSq < 1e-6) continue;

          if (Math.sqrt(lenSq) >= minEdgeLenForMidpoint) {
            const midSx = (sA.x + sB.x) * 0.5;
            const midSy = (sA.y + sB.y) * 0.5;
            const mDist = Math.hypot(unscaledSx - midSx, unscaledSy - midSy);
            if (mDist < bestMidpointDist) {
              bestMidpointDist = mDist;
              bestMidpoint = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
            }
          }

          const t = Math.max(
            0,
            Math.min(1, ((unscaledSx - sA.x) * dx + (unscaledSy - sA.y) * dy) / lenSq)
          );
          const projSx = sA.x + t * dx;
          const projSy = sA.y + t * dy;
          const eDist = Math.hypot(unscaledSx - projSx, unscaledSy - projSy);
          if (eDist < bestEdgeDist) {
            bestEdgeDist = eDist;
            bestEdge = {
              x: a.x + t * (b.x - a.x),
              y: a.y + t * (b.y - a.y),
            };
          }
        }
      }

      if (bestVertex) return { point: bestVertex, kind: 'vertex' };
      if (bestMidpoint) return { point: bestMidpoint, kind: 'midpoint' };
      if (bestEdge) return { point: bestEdge, kind: 'edge' };
      return null;
    },
    [polygons, subdividedPolygons, zoom, toScreen]
  );

  const activeSnapTarget = useMemo(() => {
    if (!measureMode || !caliperSnap || !hoverSvgPos) return null;
    return findGeometrySnap(hoverSvgPos.x, hoverSvgPos.y);
  }, [measureMode, caliperSnap, hoverSvgPos, findGeometrySnap]);

  const constrainCaliperPoint = useCallback(
    (
      startWorld: { x: number; y: number },
      rawTargetWorld: { x: number; y: number }
    ): { point: { x: number; y: number }; modeLabel: 'H' | 'V' | '45°' } => {
      const s1 = toScreen(startWorld.x, startWorld.y);
      const s2 = toScreen(rawTargetWorld.x, rawTargetWorld.y);
      const sdx = s2.x - s1.x;
      const sdy = s2.y - s1.y;
      if (Math.hypot(sdx, sdy) < 1e-3) {
        return { point: { ...rawTargetWorld }, modeLabel: 'H' };
      }
      const angle = Math.atan2(sdy, sdx);
      const sector = ((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8;

      if (sector === 0 || sector === 4) {
        return {
          point: { x: rawTargetWorld.x, y: startWorld.y },
          modeLabel: 'H',
        };
      }
      if (sector === 2 || sector === 6) {
        return {
          point: { x: startWorld.x, y: rawTargetWorld.y },
          modeLabel: 'V',
        };
      }
      const theta = sector * (Math.PI / 4);
      const ux = Math.cos(theta);
      const uy = Math.sin(theta);
      const proj = sdx * ux + sdy * uy;
      return {
        point: toWorld(s1.x + proj * ux, s1.y + proj * uy),
        modeLabel: '45°',
      };
    },
    [toScreen, toWorld]
  );

  // Track Shift key state dynamically while Caliper mode is active
  useEffect(() => {
    if (!measureMode) {
      setShiftKeyDown(false);
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftKeyDown(true);
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftKeyDown(false);
    };
    const handleBlur = () => setShiftKeyDown(false);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, [measureMode]);

  // Compute local vertical thickness of a hovered polygon at cursor world (x, y)
  const computeLocalThicknessAtPoint = useCallback(
    (poly: RenderedPolygon, worldX: number, worldY: number): number | null => {
      const pts = poly.points;
      if (pts.length >= 3) {
        const eps = 1e-3;
        const xProbe =
          poly.xMax - poly.xMin > eps * 4
            ? Math.max(poly.xMin + eps, Math.min(poly.xMax - eps, worldX))
            : (poly.xMin + poly.xMax) * 0.5;

        const ys: number[] = [];
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i];
          const b = pts[(i + 1) % pts.length];
          if ((a.x <= xProbe && b.x > xProbe) || (b.x <= xProbe && a.x > xProbe)) {
            const t = (xProbe - a.x) / (b.x - a.x);
            ys.push(a.y + t * (b.y - a.y));
          }
        }
        if (ys.length >= 2) {
          ys.sort((u, v) => u - v);
          let bestHeight: number | null = null;
          let bestDist = Infinity;
          for (let k = 0; k + 1 < ys.length; k += 2) {
            const yBot = ys[k];
            const yTop = ys[k + 1];
            const h = yTop - yBot;
            if (worldY >= yBot && worldY <= yTop) {
              return Math.round(h);
            }
            const dist = worldY < yBot ? yBot - worldY : worldY - yTop;
            if (dist < bestDist) {
              bestDist = dist;
              bestHeight = h;
            }
          }
          if (bestHeight !== null) return Math.round(bestHeight);
        }
      }

      if (mesh.columns.length > 0 && mesh.width > 0) {
        const colIdx = Math.max(
          0,
          Math.min(
            mesh.columns.length - 1,
            Math.floor((worldX / mesh.width) * mesh.columns.length)
          )
        );
        const matching = mesh.columns[colIdx].segments.filter(
          (s) =>
            s.materialId === poly.materialId &&
            (!poly.stepId || !s.stepId || s.stepId === poly.stepId)
        );
        if (matching.length > 0) {
          const seg =
            matching.find((s) => worldY >= s.yBottom && worldY <= s.yTop) ||
            matching.reduce((best, cur) => {
              const curDist =
                worldY < cur.yBottom
                  ? cur.yBottom - worldY
                  : worldY > cur.yTop
                  ? worldY - cur.yTop
                  : 0;
              const bestDist =
                worldY < best.yBottom
                  ? best.yBottom - worldY
                  : worldY > best.yTop
                  ? worldY - best.yTop
                  : 0;
              return curDist < bestDist ? cur : best;
            });
          return Math.round(seg.yTop - seg.yBottom);
        }
      }

      return null;
    },
    [mesh.columns, mesh.width]
  );

  // Convert polygon points to SVG path with Z-scale
  const getTransformedPath = useCallback(
    (pts: { x: number; y: number }[]) => {
      if (pts.length < 3) return '';
      const first = toScreen(pts[0].x, pts[0].y);
      let d = `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
      for (let i = 1; i < pts.length; i++) {
        const p = toScreen(pts[i].x, pts[i].y);
        d += ` L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
      }
      d += ' Z';
      return d;
    },
    [toScreen]
  );

  // Memoized SVG paths for main wafer layers so hover/pan/zoom do not rebuild strings
  const waferPolygonPaths = useMemo<WaferPolygonPathItem[]>(
    () =>
      subdividedPolygons.map((poly) => ({
        poly,
        mat: getMaterialById(materials, poly.materialId),
        pathStr: getTransformedPath(poly.points),
      })),
    [subdividedPolygons, materials, getTransformedPath]
  );

  const waferPolygonPathById = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of waferPolygonPaths) {
      map.set(item.poly.id, item.pathStr);
    }
    return map;
  }, [waferPolygonPaths]);

  // Memoized geometry & SVG paths for the optional Final Step Inset preview
  const finalInsetData = useMemo(() => {
    if (
      !showFinalInset ||
      !finalMesh ||
      !finalPolygons ||
      finalPolygons.length === 0 ||
      finalStepNumber === undefined ||
      stepNumber === undefined ||
      stepNumber >= finalStepNumber
    ) {
      return null;
    }

    const insetVbW = 320;
    const insetVbH = 176;
    const padX = 14;
    const padY = 14;
    const availW = insetVbW - padX * 2;
    const availH = insetVbH - padY * 2;

    let fMinX = 0;
    let fMaxX = waferWidth;
    let fMinY = finalMesh.minY ?? 0;
    let fMaxY = Math.max(finalMesh.maxY ?? 3000, 2500);
    for (const poly of finalPolygons) {
      if (poly.xMin < fMinX) fMinX = poly.xMin;
      if (poly.xMax > fMaxX) fMaxX = poly.xMax;
      if (poly.yMin < fMinY) fMinY = poly.yMin;
      if (poly.yMax > fMaxY) fMaxY = poly.yMax;
      for (const p of poly.points) {
        if (p.x < fMinX) fMinX = p.x;
        if (p.x > fMaxX) fMaxX = p.x;
        if (p.y < fMinY) fMinY = p.y;
        if (p.y > fMaxY) fMaxY = p.y;
      }
    }

    const fSpanX = Math.max(100, fMaxX - fMinX);
    const fSpanY = Math.max(300, fMaxY - fMinY);
    const rawSx = availW / fSpanX;
    const rawSy = zAspect1to1
      ? rawSx
      : (availH * 0.65 * (zScale / 2.0)) / fSpanY;
    const rawWaferH = fSpanY * rawSy;
    const fitFactor = rawWaferH > availH ? availH / rawWaferH : 1;
    const insetSx = rawSx * fitFactor;
    const insetSy = rawSy * fitFactor;
    const insetOffsetX = (insetVbW - fSpanX * insetSx) / 2 - fMinX * insetSx;
    const insetCenterY = insetVbH / 2 + (fSpanY * insetSy) / 2;

    const insetZTransform = computePiecewiseZTransform({
      mode: piecewiseMode,
      polygons: finalPolygons,
      rawMinY: fMinY,
      rawMaxY: fMaxY,
      waferWidth,
      autoCompression,
      customConfig: customZConfig,
    });

    const toInset = (x: number, y: number) => ({
      x: insetOffsetX + x * insetSx,
      y: insetCenterY - (insetZTransform.mapY(y) - fMinY) * insetSy,
    });

    const hasBreaks =
      insetZTransform.isActive && insetZTransform.breakpoints.length > 0;

    const polygonItems: {
      id: string;
      d: string;
      matId: string;
      matColor: string;
      strokeColor: string;
    }[] = [];

    for (const poly of finalPolygons) {
      const subPts = hasBreaks
        ? subdividePolygonAtBreakpoints(poly.points, insetZTransform.breakpoints)
        : poly.points;
      if (subPts.length < 3) continue;
      const first = toInset(subPts[0].x, subPts[0].y);
      let d = `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
      for (let i = 1; i < subPts.length; i++) {
        const pt = toInset(subPts[i].x, subPts[i].y);
        d += ` L ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
      }
      d += ' Z';
      const mat = getMaterialById(materials, poly.materialId);
      polygonItems.push({
        id: poly.id,
        d,
        matId: mat.id,
        matColor: mat.color,
        strokeColor: mat.strokeColor || '#1e293b',
      });
    }

    const frameRects = (finalMesh.mountedFrames || []).map((frame, fIdx) => {
      const leftX = toInset(0, 0).x;
      const rightX = toInset(waferWidth, 0).x;
      const yTopPx = toInset(0, frame.yTop).y;
      const yBotPx = toInset(0, frame.yBottom).y;
      return {
        key: `inset_frame_${fIdx}_${frame.side}`,
        leftX: leftX - 8,
        rightX,
        yMinPx: Math.min(yTopPx, yBotPx),
        clampH: Math.max(3, Math.abs(yBotPx - yTopPx)),
      };
    });

    return {
      insetVbW,
      insetVbH,
      fMinX,
      fMaxX,
      fMinY,
      fMaxY,
      fSpanX,
      fSpanY,
      toInset,
      polygonItems,
      frameRects,
      datumLeft: toInset(fMinX, fMinY),
      datumRight: toInset(fMaxX, fMinY),
    };
  }, [
    showFinalInset,
    finalMesh,
    finalPolygons,
    finalStepNumber,
    stepNumber,
    waferWidth,
    zAspect1to1,
    zScale,
    piecewiseMode,
    autoCompression,
    customZConfig,
    materials,
  ]);

  // Flush any in-flight GPU wheel-zoom preview before committing programmatic viewport changes
  const flushPendingZoomGesture = useCallback(() => {
    if (wheelRafRef.current !== null) {
      window.cancelAnimationFrame(wheelRafRef.current);
      wheelRafRef.current = null;
    }
    if (wheelSettleTimerRef.current !== null) {
      window.clearTimeout(wheelSettleTimerRef.current);
      wheelSettleTimerRef.current = null;
    }
    const zg = zoomGestureRef.current;
    zoomGestureRef.current = null;
    if (zg) {
      latestZoomRef.current = zg.targetZoom;
      latestPanRef.current = { x: zg.targetPanX, y: zg.targetPanY };
      setZoom(zg.targetZoom);
      setPan({ x: zg.targetPanX, y: zg.targetPanY });
      setIsZooming(false);
      return { zoom: zg.targetZoom, panX: zg.targetPanX, panY: zg.targetPanY };
    }
    setIsZooming(false);
    return null;
  }, []);

  // Intelligent Fit to Screen: centers the entire wafer bounding box into the viewport with 100% visibility
  const fitToScreen = useCallback(() => {
    if (wheelRafRef.current !== null) {
      window.cancelAnimationFrame(wheelRafRef.current);
      wheelRafRef.current = null;
    }
    if (wheelSettleTimerRef.current !== null) {
      window.clearTimeout(wheelSettleTimerRef.current);
      wheelSettleTimerRef.current = null;
    }
    zoomGestureRef.current = null;
    setIsZooming(false);
    setLockedMetrics(null);

    const actualBaseScaleY = (contentHeight * 0.62) / (actualSpan * 2.0);
    const actualScaleX = contentWidth / waferWidth;
    const actualEffectiveZScale =
      zAspect1to1 && actualBaseScaleY > 0
        ? Math.max(0.05, Math.min(250, actualScaleX / actualBaseScaleY))
        : zScale;
    const actualScaleY = actualBaseScaleY * actualEffectiveZScale;
    const project = (x: number, y: number) => ({
      x: paddingX + x * actualScaleX,
      y: (svgHeight - bottomPadding) - (y - rawMinY) * actualScaleY,
    });

    const fitMinX =
      useSharedYScale && sharedYBounds?.minX !== undefined
        ? Math.min(boundMinX, sharedYBounds.minX)
        : boundMinX;
    const fitMaxX =
      useSharedYScale && sharedYBounds?.maxX !== undefined
        ? Math.max(boundMaxX, sharedYBounds.maxX)
        : boundMaxX;

    const pBL = project(fitMinX, zTransform.mapY(rawMinY));
    const pTR = project(fitMaxX, zTransform.mapY(rawMaxY));

    const waferScreenW = Math.max(20, Math.abs(pTR.x - pBL.x));
    const waferScreenH = Math.max(20, Math.abs(pBL.y - pTR.y));

    // Target viewport area leaving comfortable clearance on all sides
    const targetAvailW = Math.max(150, svgWidth - paddingX * 2 - 30);
    const targetAvailH = Math.max(120, svgHeight - bottomPadding - topPadding - 30);

    const zoomW = targetAvailW / waferScreenW;
    const zoomH = targetAvailH / waferScreenH;
    // Apply 92% factor so nothing touches the screen border
    const optimalZoom = Math.min(zoomW, zoomH) * 0.92;
    const safeZoom = Math.max(0.12, Math.min(4.0, optimalZoom));

    // Center of wafer in unscaled screen coordinates
    const waferCenterX = (pBL.x + pTR.x) / 2;
    // Shift up slightly (by 10px) to provide ample room for the bottom coordinate axis labels
    const waferCenterY = (pBL.y + pTR.y) / 2 - 10;

    const panX = svgWidth / 2 - waferCenterX * safeZoom;
    const panY = svgHeight / 2 - waferCenterY * safeZoom;

    setZoom(safeZoom);
    setPan({ x: panX, y: panY });
    setMeasurePoints([]);
  }, [
    boundMinX,
    boundMaxX,
    useSharedYScale,
    sharedYBounds?.minX,
    sharedYBounds?.maxX,
    rawMinY,
    rawMaxY,
    actualSpan,
    waferWidth,
    zScale,
    zAspect1to1,
    zTransform,
    contentWidth,
    contentHeight,
    svgWidth,
    svgHeight,
    paddingX,
    bottomPadding,
    topPadding,
  ]);

  // Reset viewport lock and probes when switching to a different flow preset
  useEffect(() => {
    setLockedMetrics(null);
    setStackProbes([]);
    setHoveredStackProbeId(null);
    setStackProbeVisibility('all');
    if (customZConfigProp === undefined) {
      setInternalCustomZConfig({ breakpointsNm: [], zoneGains: [1] });
    }
    if (piecewiseModeProp === undefined) {
      setInternalPiecewiseMode((prev) => (prev === 'custom' ? 'auto' : prev));
    }
  }, [flowId, customZConfigProp, piecewiseModeProp]);

  useEffect(() => {
    if (!showStackProbeLines || !showStackLabelHoverInfo || draggingProbeId) {
      setHoveredStackProbeId(null);
    }
    if (!showStackProbeLines) {
      setDraggingProbeId(null);
    }
  }, [showStackProbeLines, showStackLabelHoverInfo, draggingProbeId]);

  useEffect(() => {
    if (hoveredStackProbeId && !stackProbes.some((p) => p.id === hoveredStackProbeId)) {
      setHoveredStackProbeId(null);
    }
  }, [hoveredStackProbeId, stackProbes]);

  useEffect(() => {
    setPinnedMeasurements([]);
    setMeasurePoints([]);
    setActiveMeasureLabelOffsetPx(DEFAULT_MEASURE_LABEL_OFFSET_PX);
  }, [flowId]);

  // Clear locked viewport metrics when shared Y or piecewise mode changes (locally or from Process Flow Chart)
  useEffect(() => {
    setLockedMetrics(null);
  }, [lockSharedYScale, piecewiseMode]);

  const handleSeedCustomFromAuto = useCallback(() => {
    const bps = [...autoPreviewTransform.breakpoints];
    const gains = autoPreviewTransform.bands.map((b) =>
      Math.max(0.01, Math.round(b.localGain * 100) / 100)
    );
    setCustomZConfig({
      breakpointsNm: bps,
      zoneGains: gains.length === bps.length + 1 ? gains : [1],
    });
    setPiecewiseMode('custom');
    setLockedMetrics(null);
  }, [autoPreviewTransform, setCustomZConfig, setPiecewiseMode]);

  const handleChangePiecewiseMode = useCallback(
    (next: PiecewiseZMode) => {
      if (next === 'custom' && customZConfig.breakpointsNm.length === 0 && autoPreviewTransform.isActive) {
        handleSeedCustomFromAuto();
        return;
      }
      setPiecewiseMode(next);
      setLockedMetrics(null);
    },
    [customZConfig.breakpointsNm.length, autoPreviewTransform.isActive, handleSeedCustomFromAuto, setPiecewiseMode]
  );

  // Close Piecewise Z popover when clicking outside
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
    window.addEventListener('pointerdown', handleOutside);
    return () => window.removeEventListener('pointerdown', handleOutside);
  }, [showPiecewisePopover]);

  // Reset custom-zone canvas tools when leaving Custom Z mode or disabling editing
  useEffect(() => {
    if (piecewiseMode !== 'custom') {
      setCustomZEditing(false);
    }
    if (piecewiseMode !== 'custom' || !customZEditing) {
      setCustomZTool('none');
      setSelectedCustomZoneIdx(null);
      setHoveredCustomZoneIdx(null);
      setDraggingBreakpointIdx(null);
      draggedBreakpointPreviewRef.current = null;
      setDraggedBreakpointPreviewNm(null);
      setHoveredBreakpointIdx(null);
    }
  }, [piecewiseMode, customZEditing]);

  useEffect(() => {
    if (selectedCustomZoneIdx !== null && selectedCustomZoneIdx >= zTransform.bands.length) {
      setSelectedCustomZoneIdx(zTransform.bands.length > 0 ? zTransform.bands.length - 1 : null);
    }
  }, [selectedCustomZoneIdx, zTransform.bands.length]);

  const zLandmarks = useMemo(
    () => collectZLandmarks(polygons, rawMinY, rawMaxY, waferWidth),
    [polygons, rawMinY, rawMaxY, waferWidth]
  );

  const findZoneIndexAtWorldY = useCallback(
    (worldY: number): number | null => {
      if (zTransform.bands.length === 0) return null;
      if (worldY < rawMinY - actualSpan * 0.08 || worldY > rawMaxY + actualSpan * 0.08) {
        return null;
      }
      const clampedY = Math.max(rawMinY, Math.min(rawMaxY, worldY));
      for (let i = 0; i < zTransform.bands.length; i++) {
        const b = zTransform.bands[i];
        if (clampedY <= b.yMax + 1e-6 || i === zTransform.bands.length - 1) {
          return b.index;
        }
      }
      return null;
    },
    [zTransform.bands, rawMinY, rawMaxY, actualSpan]
  );

  const resolveBreakInsertionTarget = useCallback(
    (unscaledY: number, disableSnap: boolean) => {
      const worldPt = toWorld(effectivePaddingX, unscaledY);
      let yNm = worldPt.y;
      let snapped = false;

      if (!disableSnap) {
        const snapThreshPx = 8 / Math.max(0.25, zoom);
        let bestDistPx = snapThreshPx;
        for (const lm of zLandmarks) {
          if (lm <= rawMinY + 5 || lm >= rawMaxY - 5) continue;
          const lmScreenY = toScreen(0, lm).y;
          const distPx = Math.abs(unscaledY - lmScreenY);
          if (distPx < bestDistPx) {
            bestDistPx = distPx;
            yNm = lm;
            snapped = true;
          }
        }
      }

      const valid =
        yNm >= rawMinY + 5 &&
        yNm <= rawMaxY - 5 &&
        !zTransform.breakpoints.some((bp) => Math.abs(bp - yNm) < 5);

      return { yNm, snapped, valid };
    },
    [toWorld, toScreen, effectivePaddingX, zoom, zLandmarks, rawMinY, rawMaxY, zTransform.breakpoints]
  );

  const handleUpdateCustomZoneGain = useCallback(
    (zoneIdx: number, nextGain: number) => {
      const safeGain = Math.max(MIN_CUSTOM_Z_GAIN, Math.min(MAX_CUSTOM_Z_GAIN, nextGain));
      const bps = [...customZConfig.breakpointsNm]
        .filter((y) => Number.isFinite(y) && y > rawMinY + 1 && y < rawMaxY - 1)
        .sort((a, b) => a - b);
      const gains =
        customZConfig.zoneGains.length === bps.length + 1
          ? [...customZConfig.zoneGains]
          : new Array(bps.length + 1).fill(1);
      if (zoneIdx >= 0 && zoneIdx < gains.length) {
        gains[zoneIdx] = safeGain;
      }
      setCustomZConfig({ breakpointsNm: bps, zoneGains: gains });
      setLockedMetrics(null);
    },
    [customZConfig, rawMinY, rawMaxY, setCustomZConfig]
  );

  const handleUpdateCustomZoneShare = useCallback(
    (zoneIdx: number, targetPct: number) => {
      const bps = [...customZConfig.breakpointsNm]
        .filter((y) => Number.isFinite(y) && y > rawMinY + 1 && y < rawMaxY - 1)
        .sort((a, b) => a - b);
      const nextGains = computeZoneGainsForTargetShare(
        zTransform.bands,
        zoneIdx,
        targetPct
      );
      setCustomZConfig({ breakpointsNm: bps, zoneGains: nextGains });
      setLockedMetrics(null);
    },
    [customZConfig.breakpointsNm, rawMinY, rawMaxY, zTransform.bands, setCustomZConfig]
  );

  const handleCompressCustomCore = useCallback(() => {
    const preset = buildCompressedSubstrateConfig(
      polygons,
      rawMinY,
      rawMaxY,
      waferWidth,
      18
    );
    if (!preset) return;
    setCustomZConfig(preset);
    setSelectedCustomZoneIdx(null);
    setLockedMetrics(null);
  }, [polygons, rawMinY, rawMaxY, waferWidth, setCustomZConfig]);

  const handleSnapCustomInterfaces = useCallback(() => {
    const preset = buildLayerInterfaceZConfig(
      polygons,
      rawMinY,
      rawMaxY,
      waferWidth,
      10
    );
    if (!preset) return;
    setCustomZConfig(preset);
    setSelectedCustomZoneIdx(null);
    setLockedMetrics(null);
  }, [polygons, rawMinY, rawMaxY, waferWidth, setCustomZConfig]);

  const handleRemoveCustomBreakpoint = useCallback(
    (bpIdx: number) => {
      const bps = [...customZConfig.breakpointsNm]
        .filter((y) => Number.isFinite(y) && y > rawMinY + 1 && y < rawMaxY - 1)
        .sort((a, b) => a - b);
      if (bpIdx < 0 || bpIdx >= bps.length) return;
      const gains =
        customZConfig.zoneGains.length === bps.length + 1
          ? [...customZConfig.zoneGains]
          : new Array(bps.length + 1).fill(1);
      const mergedGain = Math.sqrt(gains[bpIdx] * gains[bpIdx + 1]);
      bps.splice(bpIdx, 1);
      gains.splice(bpIdx, 2, Math.round(mergedGain * 1000) / 1000);
      setCustomZConfig({ breakpointsNm: bps, zoneGains: gains });
      setSelectedCustomZoneIdx((prev) =>
        prev === null ? null : Math.min(prev, Math.max(0, bps.length))
      );
      setLockedMetrics(null);
    },
    [customZConfig, rawMinY, rawMaxY, setCustomZConfig]
  );

  const handleInsertCustomBreakpointAtY = useCallback(
    (yNm: number) => {
      const res = insertCustomZBreakpoint(customZConfig, rawMinY, rawMaxY, yNm);
      if (!res) return false;
      setCustomZConfig(res.nextConfig);
      setSelectedCustomZoneIdx(res.upperZoneIdx);
      setLockedMetrics(null);
      return true;
    },
    [customZConfig, rawMinY, rawMaxY, setCustomZConfig]
  );

  const activateCustomZTool = useCallback(
    (next: CustomZCanvasTool) => {
      setCustomZTool(next);
      if (next !== 'none') {
        setRegionZoomMode(false);
        setZoomSelection(null);
        setMeasureMode(false);
        setStackProbeMode(false);
        if (pickReleaseMode && onTogglePickReleaseMode) {
          onTogglePickReleaseMode();
        }
      }
    },
    [pickReleaseMode, onTogglePickReleaseMode]
  );

  useEffect(() => {
    setLockedMetrics(null);
    setStackProbes((prev) =>
      prev.map((p) => ({
        ...p,
        xNm: Math.max(0, Math.min(waferWidth, p.xNm)),
      }))
    );
  }, [waferWidth]);

  // Keep the inspected center feature anchored when container resizes (e.g. MaskEditor mounting on litho steps)
  const prevSvgSizeRef = useRef<{ width: number; height: number }>({
    width: svgWidth,
    height: svgHeight,
  });

  useLayoutEffect(() => {
    const prev = prevSvgSizeRef.current;
    const dw = svgWidth - prev.width;
    const dh = svgHeight - prev.height;
    prevSvgSizeRef.current = { width: svgWidth, height: svgHeight };

    if (lockedMetrics !== null && (dw !== 0 || dh !== 0)) {
      setPan((p) => ({
        x: p.x + dw / 2,
        y: p.y + dh / 2,
      }));
    }
  }, [svgWidth, svgHeight, lockedMetrics]);

  // Auto-fit ONLY when user has not manually zoomed/panned
  useEffect(() => {
    if (lockedMetrics !== null) return;
    fitToScreen();
  }, [
    lockedMetrics,
    stepNumber,
    waferWidth,
    zScale,
    containerSize.width,
    containerSize.height,
    fitToScreen,
  ]);

  // Convert client pointer position to SVG viewBox coordinates
  const clientToSvg = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const svgP = pt.matrixTransform(ctm.inverse());
    return { x: svgP.x, y: svgP.y };
  }, []);

  // Uniform zoom around a pivot in SVG coordinates (never distorts geometry aspect ratio)
  const zoomAroundPoint = useCallback(
    (targetZoom: number, pivotSvgX: number, pivotSvgY: number) => {
      const flushed = flushPendingZoomGesture();
      const baseZoom = flushed ? flushed.zoom : latestZoomRef.current;
      const basePanX = flushed ? flushed.panX : latestPanRef.current.x;
      const basePanY = flushed ? flushed.panY : latestPanRef.current.y;
      lockViewport();
      const clampedZoom = Math.max(0.12, Math.min(25.0, targetZoom));
      const ux = (pivotSvgX - basePanX) / baseZoom;
      const uy = (pivotSvgY - basePanY) / baseZoom;
      setZoom(clampedZoom);
      setPan({
        x: pivotSvgX - ux * clampedZoom,
        y: pivotSvgY - uy * clampedZoom,
      });
    },
    [flushPendingZoomGesture, lockViewport]
  );

  // Commit selected region zoom uniformly so selection aspect ratio never stretches geometry
  const commitRegionZoom = useCallback(
    (
      sel: { startX: number; startY: number; endX: number; endY: number },
      isZoomOut = false
    ) => {
      const selLeft = Math.min(sel.startX, sel.endX);
      const selRight = Math.max(sel.startX, sel.endX);
      const selTop = Math.min(sel.startY, sel.endY);
      const selBottom = Math.max(sel.startY, sel.endY);
      const selW = selRight - selLeft;
      const selH = selBottom - selTop;

      if (selW < 8 && selH < 8) {
        // Single click in magnifying glass mode zooms 2x in (or 2x out when holding Ctrl)
        zoomAroundPoint(isZoomOut ? zoom * 0.5 : zoom * 2.0, sel.startX, sel.startY);
        return;
      }

      lockViewport();
      const safeSelW = Math.max(8, selW);
      const safeSelH = Math.max(8, selH);

      // Selection center in unscaled SVG coordinates
      const selCenterSvgX = (selLeft + selRight) / 2;
      const selCenterSvgY = (selTop + selBottom) / 2;
      const uCenterX = (selCenterSvgX - pan.x) / zoom;
      const uCenterY = (selCenterSvgY - pan.y) / zoom;

      // Apply uniform scalar zoom based on tightest axis so entire region fits without distortion
      const regionScale = Math.min(
        (svgWidth * 0.92) / safeSelW,
        (svgHeight * 0.92) / safeSelH
      );
      const newZoom = isZoomOut
        ? Math.max(0.12, Math.min(25.0, zoom / Math.max(1.25, Math.min(8.0, regionScale))))
        : Math.max(0.12, Math.min(25.0, zoom * regionScale));

      setZoom(newZoom);
      setPan({
        x: svgWidth / 2 - uCenterX * newZoom,
        y: svgHeight / 2 - uCenterY * newZoom,
      });
    },
    [pan.x, pan.y, zoom, svgWidth, svgHeight, zoomAroundPoint, lockViewport]
  );

  // Keyboard shortcuts: 'F' to fit to screen, 'Escape' to cancel region zoom / caliper
  useEffect(() => {
    const hasBlockingOverlay = () => {
      const overlays = document.querySelectorAll('.fixed.inset-0');
      for (let i = 0; i < overlays.length; i++) {
        const el = overlays[i];
        if (el === cardRef.current || cardRef.current?.contains(el)) continue;
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) return true;
      }
      return false;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }
      if (hasBlockingOverlay()) return;

      if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        fitToScreen();
      } else if (e.key === 'Escape') {
        if (showPiecewisePopover) {
          setShowPiecewisePopover(false);
        } else if (releaseDragSelection) {
          setReleaseDragSelection(null);
        } else if (pickReleaseMode && onTogglePickReleaseMode) {
          onTogglePickReleaseMode();
        } else if (pickRefPlaneMode && onTogglePickRefPlaneMode) {
          onTogglePickRefPlaneMode();
        } else if (zoomSelection) {
          setZoomSelection(null);
        } else if (regionZoomMode) {
          setRegionZoomMode(false);
        } else if (measureMode) {
          setMeasureMode(false);
          setMeasurePoints([]);
        } else if (stackProbeMode) {
          setStackProbeMode(false);
        } else if (customZTool !== 'none') {
          setCustomZTool('none');
        } else if (selectedCustomZoneIdx !== null) {
          setSelectedCustomZoneIdx(null);
        } else if (customZEditing) {
          setCustomZEditing(false);
        } else if (isCssFullscreen) {
          setIsCssFullscreen(false);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    fitToScreen,
    showPiecewisePopover,
    releaseDragSelection,
    pickReleaseMode,
    onTogglePickReleaseMode,
    zoomSelection,
    regionZoomMode,
    measureMode,
    stackProbeMode,
    customZTool,
    selectedCustomZoneIdx,
    customZEditing,
    isCssFullscreen,
  ]);

  useEffect(() => {
    const syncModifiers = (e: KeyboardEvent) => {
      setCtrlKeyDown(e.ctrlKey);
      setShiftKeyDown(e.shiftKey);
    };
    const resetModifiers = () => {
      setCtrlKeyDown(false);
      setShiftKeyDown(false);
    };
    window.addEventListener('keydown', syncModifiers);
    window.addEventListener('keyup', syncModifiers);
    window.addEventListener('blur', resetModifiers);
    return () => {
      window.removeEventListener('keydown', syncModifiers);
      window.removeEventListener('keyup', syncModifiers);
      window.removeEventListener('blur', resetModifiers);
    };
  }, []);

  // Listen to fullscreen change
  useEffect(() => {
    const handleFullscreenChange = () => {
      const isFs = !!document.fullscreenElement && document.fullscreenElement === cardRef.current;
      setIsFullscreen(isFs);
      if (isFs) {
        setIsCssFullscreen(false);
      }
      // Only auto-fit on fullscreen toggle if user hasn't locked a custom zoom/pan
      if (!isLockedRef.current) {
        setTimeout(fitToScreen, 120);
      }
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, [fitToScreen]);

  useEffect(() => {
    if (!isLockedRef.current) {
      const id = window.setTimeout(fitToScreen, 80);
      return () => window.clearTimeout(id);
    }
  }, [isCssFullscreen, fitToScreen]);

  // Complete marquee drag even if pointer leaves SVG bounds
  useEffect(() => {
    if (!zoomSelection) return;
    const handleWindowPointerMove = (e: PointerEvent) => {
      setCtrlKeyDown(e.ctrlKey);
      const svgP = clientToSvg(e.clientX, e.clientY);
      if (!svgP) return;
      setZoomSelection((prev) =>
        prev
          ? {
              ...prev,
              endX: Math.max(0, Math.min(svgWidth, svgP.x)),
              endY: Math.max(0, Math.min(svgHeight, svgP.y)),
            }
          : null
      );
    };
    const handleWindowPointerUp = (e: PointerEvent) => {
      const isCancel = e.type === 'pointercancel';
      const isZoomOut = e.ctrlKey || ctrlKeyDown;
      setZoomSelection((prev) => {
        if (prev && !isCancel) {
          commitRegionZoom(prev, isZoomOut);
        }
        return null;
      });
    };
    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);
    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
    };
  }, [zoomSelection !== null, clientToSvg, commitRegionZoom, svgWidth, svgHeight, ctrlKeyDown]);

  // Clear conflicting tools when entering Sacrificial Release Pick Mode
  useEffect(() => {
    if (pickReleaseMode) {
      setRegionZoomMode(false);
      setZoomSelection(null);
      setMeasureMode(false);
      setMeasurePoints([]);
      setStackProbeMode(false);
      setCustomZTool('none');
    } else {
      setReleaseDragSelection(null);
      setHoveredGhostPolygon(null);
    }
  }, [pickReleaseMode]);

  const releaseSourceMesh = pickReleaseMode && preReleaseMesh ? preReleaseMesh : mesh;
  const releaseSourcePolygons = pickReleaseMode && preReleasePolygons ? preReleasePolygons : polygons;

  // Identify pre-release polygons eligible for sacrificial release on the selected material & side
  const pickablePolygonIds = useMemo(() => {
    const ids = new Set<string>();
    if (
      !pickReleaseMode ||
      !activeReleaseConfig ||
      releaseSourceMesh.columns.length === 0 ||
      releaseSourceMesh.width <= 0
    ) {
      return ids;
    }
    const { targetMaterialId, side } = activeReleaseConfig;
    const cols = releaseSourceMesh.columns;
    const nCols = cols.length;
    for (const poly of releaseSourcePolygons) {
      if (poly.materialId !== targetMaterialId) continue;
      const startCol = Math.max(0, Math.floor((poly.xMin / releaseSourceMesh.width) * nCols));
      const endCol = Math.min(nCols - 1, Math.ceil((poly.xMax / releaseSourceMesh.width) * nCols));
      let matched = false;
      for (let c = startCol; c <= endCol && !matched; c++) {
        const col = cols[c];
        if (col.x < poly.xMin - 20 || col.x > poly.xMax + 20) continue;
        for (let sIdx = 0; sIdx < col.segments.length; sIdx++) {
          const seg = col.segments[sIdx];
          if (seg.materialId !== targetMaterialId) continue;
          const midY = (seg.yBottom + seg.yTop) * 0.5;
          if (midY < poly.yMin - 2 || midY > poly.yMax + 2) continue;
          if (doesSegmentMatchReleaseSide(col, sIdx, seg, targetMaterialId, side)) {
            matched = true;
            break;
          }
        }
      }
      if (matched) {
        ids.add(poly.id);
      }
    }
    return ids;
  }, [pickReleaseMode, activeReleaseConfig, releaseSourcePolygons, releaseSourceMesh]);

  const subdividedPickableGhostPolygons = useMemo(() => {
    if (!pickReleaseMode || pickablePolygonIds.size === 0) return [];
    const pickable = releaseSourcePolygons.filter((p) => pickablePolygonIds.has(p.id));
    if (!zTransform.isActive || zTransform.breakpoints.length === 0) {
      return pickable;
    }
    return pickable.map((poly) => ({
      ...poly,
      points: subdividePolygonAtBreakpoints(poly.points, zTransform.breakpoints),
    }));
  }, [pickReleaseMode, pickablePolygonIds, releaseSourcePolygons, zTransform]);

  const pickableGhostPaths = useMemo<GhostPolygonPathItem[]>(() => {
    if (!pickReleaseMode || subdividedPickableGhostPolygons.length === 0) return [];
    return subdividedPickableGhostPolygons.map((poly) => ({
      poly,
      pathStr: getTransformedPath(poly.points),
    }));
  }, [pickReleaseMode, subdividedPickableGhostPolygons, getTransformedPath]);

  const hasMultipleStackedTargetSegments = useCallback(
    (xStart: number, xEnd: number, targetMaterialId: string, side: ProcessSide) => {
      if (releaseSourceMesh.columns.length === 0 || releaseSourceMesh.width <= 0) return false;
      const nCols = releaseSourceMesh.columns.length;
      const cStart = Math.max(0, Math.floor((xStart / releaseSourceMesh.width) * nCols));
      const cEnd = Math.min(nCols - 1, Math.ceil((xEnd / releaseSourceMesh.width) * nCols));
      for (let c = cStart; c <= cEnd; c++) {
        const col = releaseSourceMesh.columns[c];
        if (col.x < xStart - 1e-6 || col.x > xEnd + 1e-6) continue;
        let count = 0;
        for (let sIdx = 0; sIdx < col.segments.length; sIdx++) {
          const seg = col.segments[sIdx];
          if (
            seg.materialId === targetMaterialId &&
            doesSegmentMatchReleaseSide(col, sIdx, seg, targetMaterialId, side)
          ) {
            count++;
            if (count >= 2) return true;
          }
        }
      }
      return false;
    },
    [releaseSourceMesh]
  );

  // Horizontal interface planes extracted from the cross-section for snapping the spin-coat reference plane picker
  const refPlaneSnapYs = useMemo(() => {
    const counts = new Map<number, number>();
    const addY = (val: number | undefined, weight: number = 1) => {
      if (val === undefined || !Number.isFinite(val)) return;
      const key = Math.round(val);
      counts.set(key, (counts.get(key) || 0) + weight);
    };
    addY(0, 10);
    if (substrateTopY !== undefined) addY(substrateTopY, 10);
    if (mesh?.columns) {
      for (const col of mesh.columns) {
        for (const seg of col.segments) {
          addY(seg.yBottom);
          addY(seg.yTop);
        }
      }
    }
    const candidates: number[] = [];
    counts.forEach((cnt, y) => {
      if (cnt >= 2) candidates.push(y);
    });
    candidates.sort((a, b) => a - b);
    return candidates;
  }, [mesh, substrateTopY]);

  const resolveSnappedRefPlane = useCallback(
    (worldY: number): { y: number; snapped: boolean } => {
      if (refPlaneSnapYs.length === 0) {
        return { y: Math.round(worldY), snapped: false };
      }
      const targetScreenY = toScreen(0, worldY).y;
      const snapPx = 14 / Math.max(0.12, latestZoomRef.current);
      let bestY = Math.round(worldY);
      let bestDistPx = Infinity;
      for (const candY of refPlaneSnapYs) {
        const dPx = Math.abs(toScreen(0, candY).y - targetScreenY);
        if (dPx < bestDistPx) {
          bestDistPx = dPx;
          bestY = candY;
        }
      }
      if (bestDistPx <= snapPx) {
        return { y: bestY, snapped: true };
      }
      return { y: Math.round(worldY), snapped: false };
    },
    [refPlaneSnapYs, toScreen]
  );

  const findPickablePolygonAtPoint = useCallback(
    (worldX: number, worldY: number): RenderedPolygon | null => {
      if (hoveredGhostPolygon && pickablePolygonIds.has(hoveredGhostPolygon.id)) {
        return hoveredGhostPolygon;
      }
      if (hoveredPolygon && pickablePolygonIds.has(hoveredPolygon.id)) {
        return hoveredPolygon;
      }
      for (const poly of releaseSourcePolygons) {
        if (!pickablePolygonIds.has(poly.id)) continue;
        if (
          worldX < poly.xMin - 2 ||
          worldX > poly.xMax + 2 ||
          worldY < poly.yMin - 2 ||
          worldY > poly.yMax + 2
        ) {
          continue;
        }
        const pts = poly.points;
        let inside = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const xi = pts[i].x;
          const yi = pts[i].y;
          const xj = pts[j].x;
          const yj = pts[j].y;
          const intersect =
            yi > worldY !== yj > worldY &&
            worldX < ((xj - xi) * (worldY - yi)) / (yj - yi + 1e-12) + xi;
          if (intersect) inside = !inside;
        }
        if (inside) return poly;
      }
      return null;
    },
    [hoveredGhostPolygon, hoveredPolygon, pickablePolygonIds, releaseSourcePolygons]
  );

  const commitReleaseSelection = useCallback(
    (sel: { startX: number; startY: number; endX: number; endY: number }) => {
      if (!onAddReleaseRegion || !activeReleaseConfig) return;
      const dxPx = Math.abs(sel.endX - sel.startX);
      const dyPx = Math.abs(sel.endY - sel.startY);
      const { targetMaterialId, side, regions } = activeReleaseConfig;

      const isDuplicate = (cand: { xStart: number; xEnd: number; yMin?: number; yMax?: number }) =>
        regions.some((r) => {
          const rx1 = Math.min(r.xStart, r.xEnd);
          const rx2 = Math.max(r.xStart, r.xEnd);
          if (Math.abs(rx1 - cand.xStart) > 2 || Math.abs(rx2 - cand.xEnd) > 2) return false;
          if (cand.yMin === undefined && r.yMin === undefined) return true;
          if (cand.yMin !== undefined && r.yMin !== undefined && r.yMax !== undefined && cand.yMax !== undefined) {
            return (
              Math.abs(Math.min(r.yMin, r.yMax) - cand.yMin) <= 2 &&
              Math.abs(Math.max(r.yMin, r.yMax) - cand.yMax) <= 2
            );
          }
          return false;
        });

      // Single click: pick the exact highlighted polygon pocket/layer to protect (keep intact)
      if (dxPx < 6 && dyPx < 6) {
        const unscaledX = (sel.startX - pan.x) / zoom;
        const unscaledY = (sel.startY - pan.y) / zoom;
        const worldPt = toWorld(unscaledX, unscaledY);
        const clickedPoly = findPickablePolygonAtPoint(worldPt.x, worldPt.y);
        if (!clickedPoly) return;

        const isStacked = hasMultipleStackedTargetSegments(
          clickedPoly.xMin,
          clickedPoly.xMax,
          targetMaterialId,
          side
        );
        const cand = isStacked
          ? {
              xStart: Math.round(clickedPoly.xMin),
              xEnd: Math.round(clickedPoly.xMax),
              yMin: Math.round(clickedPoly.yMin),
              yMax: Math.round(clickedPoly.yMax),
            }
          : {
              xStart: Math.round(clickedPoly.xMin),
              xEnd: Math.round(clickedPoly.xMax),
            };
        if (!isDuplicate(cand)) {
          onAddReleaseRegion(cand);
        }
        return;
      }

      // Drag box / X-range selection to protect (keep unetched)
      const x1Svg = Math.min(sel.startX, sel.endX);
      const x2Svg = Math.max(sel.startX, sel.endX);
      const y1Svg = Math.min(sel.startY, sel.endY);
      const y2Svg = Math.max(sel.startY, sel.endY);
      const wTL = toWorld((x1Svg - pan.x) / zoom, (y1Svg - pan.y) / zoom);
      const wBR = toWorld((x2Svg - pan.x) / zoom, (y2Svg - pan.y) / zoom);
      const xStart = Math.max(0, Math.min(waferWidth, Math.min(wTL.x, wBR.x)));
      const xEnd = Math.max(0, Math.min(waferWidth, Math.max(wTL.x, wBR.x)));
      const yLo = Math.min(wTL.y, wBR.y);
      const yHi = Math.max(wTL.y, wBR.y);
      if (xEnd - xStart < 5) return;

      const isStacked = hasMultipleStackedTargetSegments(xStart, xEnd, targetMaterialId, side);
      if (isStacked && releaseSourceMesh.columns.length > 0 && releaseSourceMesh.width > 0) {
        // Only apply Z-bounding if the drag vertically isolated a strict subset of stacked layers
        let overlapsAny = false;
        let missesAny = false;
        const nCols = releaseSourceMesh.columns.length;
        const cStart = Math.max(0, Math.floor((xStart / releaseSourceMesh.width) * nCols));
        const cEnd = Math.min(nCols - 1, Math.ceil((xEnd / releaseSourceMesh.width) * nCols));
        for (let c = cStart; c <= cEnd; c++) {
          const col = releaseSourceMesh.columns[c];
          if (col.x < xStart - 1e-6 || col.x > xEnd + 1e-6) continue;
          for (let sIdx = 0; sIdx < col.segments.length; sIdx++) {
            const seg = col.segments[sIdx];
            if (
              seg.materialId !== targetMaterialId ||
              !doesSegmentMatchReleaseSide(col, sIdx, seg, targetMaterialId, side)
            ) {
              continue;
            }
            const segOverlaps = seg.yTop > yLo && seg.yBottom < yHi;
            if (segOverlaps) overlapsAny = true;
            else missesAny = true;
          }
        }
        if (overlapsAny && missesAny) {
          onAddReleaseRegion({ xStart, xEnd, yMin: yLo, yMax: yHi });
          return;
        }
      }

      onAddReleaseRegion({ xStart, xEnd });
    },
    [
      onAddReleaseRegion,
      activeReleaseConfig,
      pan.x,
      pan.y,
      zoom,
      toWorld,
      findPickablePolygonAtPoint,
      hasMultipleStackedTargetSegments,
      waferWidth,
      releaseSourceMesh,
    ]
  );

  // Complete sacrificial release drag selection even if pointer leaves SVG bounds
  useEffect(() => {
    if (!releaseDragSelection) return;
    const handleWindowPointerMove = (e: PointerEvent) => {
      const svgP = clientToSvg(e.clientX, e.clientY);
      if (!svgP) return;
      setReleaseDragSelection((prev) =>
        prev
          ? {
              ...prev,
              endX: Math.max(0, Math.min(svgWidth, svgP.x)),
              endY: Math.max(0, Math.min(svgHeight, svgP.y)),
            }
          : null
      );
    };
    const handleWindowPointerUp = (e: PointerEvent) => {
      const isCancel = e.type === 'pointercancel';
      setReleaseDragSelection((prev) => {
        if (prev && !isCancel) {
          commitReleaseSelection(prev);
        }
        return null;
      });
    };
    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);
    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
    };
  }, [releaseDragSelection !== null, clientToSvg, commitReleaseSelection, svgWidth, svgHeight]);

  const startReleaseRegionDrag = useCallback(
    (
      e: React.PointerEvent<Element>,
      reg: SacrificialReleaseRegion,
      mode: 'move' | 'w' | 'e' | 'n' | 's' | 'nw' | 'ne' | 'sw' | 'se'
    ) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (!onUpdateReleaseRegion) return;
      e.stopPropagation();
      const flushedZoom = flushPendingZoomGesture();
      const curZoom = flushedZoom ? flushedZoom.zoom : latestZoomRef.current;
      const curPanX = flushedZoom ? flushedZoom.panX : latestPanRef.current.x;
      const curPanY = flushedZoom ? flushedZoom.panY : latestPanRef.current.y;
      const svgP = clientToSvg(e.clientX, e.clientY);
      if (!svgP) return;
      lockViewport();
      const worldPt = toWorld((svgP.x - curPanX) / curZoom, (svgP.y - curPanY) / curZoom);
      const origXStart = Math.min(reg.xStart, reg.xEnd);
      const origXEnd = Math.max(reg.xStart, reg.xEnd);
      const hasZ = reg.yMin !== undefined && reg.yMax !== undefined;
      const origYMin = hasZ ? Math.min(reg.yMin!, reg.yMax!) : undefined;
      const origYMax = hasZ ? Math.max(reg.yMin!, reg.yMax!) : undefined;
      setHoveredReleaseRegionId(reg.id);
      setDraggingReleaseRegion({
        regionId: reg.id,
        mode,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startWorldX: worldPt.x,
        startWorldY: worldPt.y,
        origXStart,
        origXEnd,
        origYMin,
        origYMax,
        curXStart: origXStart,
        curXEnd: origXEnd,
        curYMin: origYMin,
        curYMax: origYMax,
      });
    },
    [onUpdateReleaseRegion, flushPendingZoomGesture, clientToSvg, lockViewport, toWorld]
  );

  // Interactive edge/corner/move drag for sacrificial release kept regions on canvas
  useEffect(() => {
    if (!draggingReleaseRegion) return;
    const onUpdate = onUpdateReleaseRegion;
    const MIN_X_SPAN = 10;
    const MIN_Z_SPAN = 10;
    const zPad = Math.max(1000, actualSpan * 0.35);
    const zMinClamp = rawMinY - zPad;
    const zMaxClamp = rawMaxY + zPad;

    const computeUpdated = (clientX: number, clientY: number) => {
      const drag = draggingReleaseRegionRef.current;
      if (!drag) return null;
      const svgP = clientToSvg(clientX, clientY);
      if (!svgP) return null;
      const curZoom = latestZoomRef.current;
      const curPan = latestPanRef.current;
      const worldPt = toWorld((svgP.x - curPan.x) / curZoom, (svgP.y - curPan.y) / curZoom);
      const dx = worldPt.x - drag.startWorldX;
      const dy = worldPt.y - drag.startWorldY;

      let nextXStart = drag.origXStart;
      let nextXEnd = drag.origXEnd;
      let nextYMin = drag.origYMin;
      let nextYMax = drag.origYMax;

      if (drag.mode === 'move') {
        const spanW = drag.origXEnd - drag.origXStart;
        const clampedStart = Math.max(0, Math.min(waferWidth - spanW, drag.origXStart + dx));
        nextXStart = Math.round(clampedStart);
        nextXEnd = Math.round(clampedStart + spanW);
        if (drag.origYMin !== undefined && drag.origYMax !== undefined) {
          const spanH = drag.origYMax - drag.origYMin;
          const clampedBot = Math.max(
            zMinClamp,
            Math.min(zMaxClamp - spanH, drag.origYMin + dy)
          );
          nextYMin = Math.round(clampedBot);
          nextYMax = Math.round(clampedBot + spanH);
        }
      } else {
        if (drag.mode.includes('w')) {
          nextXStart = Math.round(
            Math.max(0, Math.min(drag.origXEnd - MIN_X_SPAN, drag.origXStart + dx))
          );
        }
        if (drag.mode.includes('e')) {
          nextXEnd = Math.round(
            Math.min(waferWidth, Math.max(drag.origXStart + MIN_X_SPAN, drag.origXEnd + dx))
          );
        }

        const isPureVertical = drag.mode === 'n' || drag.mode === 's';
        const isCornerVertical =
          (drag.mode === 'nw' || drag.mode === 'ne' || drag.mode === 'sw' || drag.mode === 'se') &&
          (drag.origYMin !== undefined || Math.abs(clientY - drag.startClientY) >= 4);

        if (isPureVertical || isCornerVertical) {
          const baseYMin = drag.origYMin ?? Math.round(rawMinY);
          const baseYMax = drag.origYMax ?? Math.max(baseYMin + MIN_Z_SPAN, Math.round(rawMaxY));
          nextYMin = baseYMin;
          nextYMax = baseYMax;
          if (drag.mode.includes('n')) {
            nextYMax = Math.round(
              Math.min(zMaxClamp, Math.max(baseYMin + MIN_Z_SPAN, baseYMax + dy))
            );
          }
          if (drag.mode.includes('s')) {
            nextYMin = Math.round(
              Math.max(zMinClamp, Math.min(baseYMax - MIN_Z_SPAN, baseYMin + dy))
            );
          }
        }
      }

      return {
        xStart: nextXStart,
        xEnd: nextXEnd,
        yMin: nextYMin,
        yMax: nextYMax,
      };
    };

    const handleWindowPointerMove = (e: PointerEvent) => {
      const next = computeUpdated(e.clientX, e.clientY);
      if (!next) return;
      setDraggingReleaseRegion((prev) =>
        prev
          ? {
              ...prev,
              curXStart: next.xStart,
              curXEnd: next.xEnd,
              curYMin: next.yMin,
              curYMax: next.yMax,
            }
          : null
      );
      if (onUpdate && releaseRegionThrottleRef.current === null) {
        releaseRegionThrottleRef.current = window.setTimeout(() => {
          releaseRegionThrottleRef.current = null;
          const latest = draggingReleaseRegionRef.current;
          if (latest) {
            onUpdate(latest.regionId, {
              xStart: latest.curXStart,
              xEnd: latest.curXEnd,
              yMin: latest.curYMin,
              yMax: latest.curYMax,
            });
          }
        }, 55);
      }
    };

    const handleWindowPointerUp = (e: PointerEvent) => {
      if (releaseRegionThrottleRef.current !== null) {
        window.clearTimeout(releaseRegionThrottleRef.current);
        releaseRegionThrottleRef.current = null;
      }
      const isCancel = e.type === 'pointercancel';
      const drag = draggingReleaseRegionRef.current;
      const finalVals = !isCancel ? computeUpdated(e.clientX, e.clientY) : null;
      if (drag && onUpdate) {
        if (finalVals) {
          onUpdate(drag.regionId, finalVals);
        } else if (!isCancel) {
          onUpdate(drag.regionId, {
            xStart: drag.curXStart,
            xEnd: drag.curXEnd,
            yMin: drag.curYMin,
            yMax: drag.curYMax,
          });
        }
      }
      setDraggingReleaseRegion(null);
    };

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);
    return () => {
      if (releaseRegionThrottleRef.current !== null) {
        window.clearTimeout(releaseRegionThrottleRef.current);
        releaseRegionThrottleRef.current = null;
      }
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
    };
  }, [
    draggingReleaseRegion !== null,
    onUpdateReleaseRegion,
    clientToSvg,
    toWorld,
    waferWidth,
    rawMinY,
    rawMaxY,
    actualSpan,
  ]);

  // Drag floating step inset smoothly inside the cross-section viewport
  useEffect(() => {
    if (!insetDrag) return;
    const handleWindowPointerMove = (e: PointerEvent) => {
      const dx = e.clientX - insetDrag.startClientX;
      const dy = e.clientY - insetDrag.startClientY;
      const maxX = Math.max(8, containerSize.width - insetDrag.width - 8);
      const maxY = Math.max(8, containerSize.height - insetDrag.height - 8);
      setInsetPos({
        x: Math.max(8, Math.min(maxX, insetDrag.initialX + dx)),
        y: Math.max(8, Math.min(maxY, insetDrag.initialY + dy)),
      });
    };
    const handleWindowPointerUp = () => {
      setInsetDrag(null);
    };
    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);
    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
    };
  }, [insetDrag, containerSize.width, containerSize.height]);

  // Keep moved inset inside canvas bounds when container resizes or inset expands/compacts
  useEffect(() => {
    if (!insetPos || !insetRef.current) return;
    const w = insetRef.current.offsetWidth || (insetExpanded ? 320 : 240);
    const h = insetRef.current.offsetHeight || 180;
    const maxX = Math.max(8, containerSize.width - w - 8);
    const maxY = Math.max(8, containerSize.height - h - 8);
    const clampedX = Math.max(8, Math.min(maxX, insetPos.x));
    const clampedY = Math.max(8, Math.min(maxY, insetPos.y));
    if (clampedX !== insetPos.x || clampedY !== insetPos.y) {
      setInsetPos({ x: clampedX, y: clampedY });
    }
  }, [insetPos, insetExpanded, containerSize.width, containerSize.height]);

  const startInsetDrag = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    const containerEl = containerRef.current;
    const insetEl = insetRef.current;
    if (!containerEl || !insetEl) return;
    const containerRect = containerEl.getBoundingClientRect();
    const insetRect = insetEl.getBoundingClientRect();
    const initialX = insetRect.left - containerRect.left;
    const initialY = insetRect.top - containerRect.top;
    setInsetPos({ x: initialX, y: initialY });
    setInsetDrag({
      startClientX: e.clientX,
      startClientY: e.clientY,
      initialX,
      initialY,
      width: insetRect.width,
      height: insetRect.height,
    });
  }, []);

  // Drag vertical stack probe pins smoothly horizontally along the wafer
  useEffect(() => {
    if (!draggingProbeId) return;
    const handleWindowPointerMove = (e: PointerEvent) => {
      const svgP = clientToSvg(e.clientX, e.clientY);
      if (!svgP) return;
      const unscaledX = (svgP.x - pan.x) / zoom;
      const unscaledY = (svgP.y - pan.y) / zoom;
      const worldPt = toWorld(unscaledX, unscaledY);
      const nextX = Math.max(0, Math.min(waferWidth, Math.round(worldPt.x)));
      setStackProbes((prev) =>
        prev.map((p) => (p.id === draggingProbeId ? { ...p, xNm: nextX } : p))
      );
    };
    const handleWindowPointerUp = () => {
      setDraggingProbeId(null);
    };
    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);
    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
    };
  }, [draggingProbeId, clientToSvg, pan.x, pan.y, zoom, toWorld, waferWidth]);

  // Drag custom piecewise Z break lines vertically across layers (preview while dragging, commit on release)
  useEffect(() => {
    if (draggingBreakpointIdx === null) return;
    const clearDrag = () => {
      draggedBreakpointPreviewRef.current = null;
      setDraggedBreakpointPreviewNm(null);
      setDraggingBreakpointIdx(null);
    };
    const getSortedBps = () =>
      [...customZConfig.breakpointsNm]
        .filter((y) => Number.isFinite(y) && y > rawMinY + 1 && y < rawMaxY - 1)
        .sort((a, b) => a - b);

    const handleWindowPointerMove = (e: PointerEvent) => {
      const svgP = clientToSvg(e.clientX, e.clientY);
      if (!svgP) return;
      const unscaledY = (svgP.y - pan.y) / zoom;
      const bps = getSortedBps();
      if (draggingBreakpointIdx < 0 || draggingBreakpointIdx >= bps.length) return;

      const minAllowed = (draggingBreakpointIdx === 0 ? rawMinY : bps[draggingBreakpointIdx - 1]) + 5;
      const maxAllowed = (draggingBreakpointIdx === bps.length - 1 ? rawMaxY : bps[draggingBreakpointIdx + 1]) - 5;
      if (minAllowed >= maxAllowed) return;

      let nextY = toWorld(effectivePaddingX, unscaledY).y;
      if (!e.shiftKey) {
        const snapThreshPx = 7 / Math.max(0.25, zoom);
        let bestDistPx = snapThreshPx;
        for (const lm of zLandmarks) {
          if (lm < minAllowed || lm > maxAllowed) continue;
          const distPx = Math.abs(unscaledY - toScreen(0, lm).y);
          if (distPx < bestDistPx) {
            bestDistPx = distPx;
            nextY = lm;
          }
        }
      }

      const clampedNm = Math.round(Math.max(minAllowed, Math.min(maxAllowed, nextY)) * 100) / 100;
      draggedBreakpointPreviewRef.current = clampedNm;
      setDraggedBreakpointPreviewNm(clampedNm);
    };
    const handleWindowPointerUp = () => {
      const previewNm = draggedBreakpointPreviewRef.current;
      if (previewNm !== null) {
        const bps = getSortedBps();
        if (
          draggingBreakpointIdx >= 0 &&
          draggingBreakpointIdx < bps.length &&
          Math.abs(bps[draggingBreakpointIdx] - previewNm) > 1e-4
        ) {
          bps[draggingBreakpointIdx] = previewNm;
          const gains =
            customZConfig.zoneGains.length === bps.length + 1
              ? customZConfig.zoneGains
              : new Array(bps.length + 1).fill(1);
          setCustomZConfig({ breakpointsNm: bps, zoneGains: gains });
        }
      }
      clearDrag();
    };
    const handleWindowPointerCancel = () => {
      clearDrag();
    };
    const handleWindowKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        clearDrag();
      }
    };
    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerCancel);
    window.addEventListener('keydown', handleWindowKeyDown);
    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerCancel);
      window.removeEventListener('keydown', handleWindowKeyDown);
    };
  }, [
    draggingBreakpointIdx,
    clientToSvg,
    pan.y,
    zoom,
    customZConfig,
    rawMinY,
    rawMaxY,
    toWorld,
    toScreen,
    effectivePaddingX,
    zLandmarks,
    setCustomZConfig,
  ]);

  // Drag measurement label around the canvas (active or pinned)
  useEffect(() => {
    if (!draggingMeasureLabel) return;
    const handleWindowPointerMove = (e: PointerEvent) => {
      const svgP = clientToSvg(e.clientX, e.clientY);
      if (!svgP) return;
      const dx =
        draggingMeasureLabel.initialOffsetPx.dx +
        (svgP.x - draggingMeasureLabel.startSvgX);
      const dy =
        draggingMeasureLabel.initialOffsetPx.dy +
        (svgP.y - draggingMeasureLabel.startSvgY);
      if (draggingMeasureLabel.target === 'active') {
        setActiveMeasureLabelOffsetPx({ dx, dy });
      } else {
        const targetId = draggingMeasureLabel.target;
        setPinnedMeasurements((prev) =>
          prev.map((m) =>
            m.id === targetId ? { ...m, labelOffsetPx: { dx, dy } } : m
          )
        );
      }
    };
    const handleWindowPointerUp = () => {
      setDraggingMeasureLabel(null);
    };
    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);
    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
    };
  }, [draggingMeasureLabel, clientToSvg]);

  const handlePinActiveMeasurement = useCallback(() => {
    if (measurePoints.length !== 2) return;
    const [p1, p2] = measurePoints;
    setPinnedMeasurements((prev) => [
      ...prev,
      {
        id: `meas_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        p1: { ...p1 },
        p2: { ...p2 },
        labelOffsetPx: { ...activeMeasureLabelOffsetPx },
        color: PINNED_MEASURE_COLORS[prev.length % PINNED_MEASURE_COLORS.length],
      },
    ]);
    setMeasurePoints([]);
    setActiveMeasureLabelOffsetPx(DEFAULT_MEASURE_LABEL_OFFSET_PX);
  }, [measurePoints, activeMeasureLabelOffsetPx]);

  const probedStacks = useMemo(
    () =>
      stackProbes.map((probe, idx) => ({
        probe,
        label: `P${idx + 1}`,
        color: STACK_PROBE_COLORS[idx % STACK_PROBE_COLORS.length],
        sample: sampleStackAtX(mesh, materials, probe.xNm),
      })),
    [stackProbes, mesh, materials]
  );

  const liveHoverStack: StackProbeSample | null = useMemo(() => {
    if (!stackProbeMode || !hoverWorldPos || draggingProbeId) return null;
    return sampleStackAtX(mesh, materials, hoverWorldPos.x);
  }, [stackProbeMode, hoverWorldPos, draggingProbeId, mesh, materials]);

  const handleSampleThreeLocations = useCallback(() => {
    const stamp = Date.now();
    const fracs = [0.15, 0.5, 0.85];
    setStackProbeVisibility((v) => (v === 'hidden' ? 'all' : v));
    setStackProbes(
      fracs.map((f, i) => ({
        id: `probe_${stamp}_${i}`,
        xNm: Math.round(waferWidth * f),
      }))
    );
  }, [waferWidth]);

  const handleAddManualProbe = useCallback(() => {
    const parsedUm = parseFloat(manualProbeXUm);
    if (!Number.isFinite(parsedUm)) return;
    const xNm = Math.max(0, Math.min(waferWidth, Math.round(parsedUm * 1000)));
    setStackProbeVisibility((v) => (v === 'hidden' ? 'all' : v));
    setStackProbes((prev) => [
      ...prev,
      { id: `probe_${Date.now()}_${prev.length}`, xNm },
    ]);
    setManualProbeXUm('');
  }, [manualProbeXUm, waferWidth]);

  const handleCopyStackSummary = useCallback(() => {
    if (probedStacks.length === 0) return;
    const lines: string[] = [
      `Wafer Cross-Section Stack Thickness (${stepNumber === 0 ? 'Substrate' : `Step ${stepNumber}/${totalSteps}`}${activeStepTitle ? ` - ${activeStepTitle}` : ''})`,
      'Probe,X_um,Total_Stack,Overlayer_Stack,Surface_Top_Z,Layers_Top_to_Bottom',
    ];
    probedStacks.forEach(({ label, probe, sample }) => {
      const layersStr = sample.layersTopToBottom
        .map((l) => `${l.materialName}: ${formatThickness(l.thicknessNm, thicknessUnit)}`)
        .join(' | ');
      lines.push(
        `${label},${(probe.xNm / 1000).toFixed(3)},${formatThickness(
          sample.totalMaterialThicknessNm,
          thicknessUnit
        )},${
          sample.hasSubstrateLayers && sample.hasOverlayers
            ? formatThickness(sample.overlayerThicknessNm, thicknessUnit)
            : '-'
        },${formatThickness(sample.surfaceTopY - sample.stackBottomY, thicknessUnit)},"${layersStr}"`
      );
    });
    navigator.clipboard?.writeText(lines.join('\n')).catch(() => {});
    setStackCopied(true);
    if (stackCopyTimerRef.current) {
      window.clearTimeout(stackCopyTimerRef.current);
    }
    stackCopyTimerRef.current = window.setTimeout(() => {
      setStackCopied(false);
    }, 1800);
  }, [probedStacks, stepNumber, totalSteps, activeStepTitle, thicknessUnit]);

  // Prevent mobile browser page pinch-zoom inside the SVG viewport so custom canvas pinch-zoom works
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const preventMultiTouchZoom = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        e.preventDefault();
      }
    };
    el.addEventListener('touchstart', preventMultiTouchZoom, { passive: false });
    el.addEventListener('touchmove', preventMultiTouchZoom, { passive: false });
    return () => {
      el.removeEventListener('touchstart', preventMultiTouchZoom);
      el.removeEventListener('touchmove', preventMultiTouchZoom);
    };
  }, []);

  const toggleFullscreen = () => {
    if (isCssFullscreen) {
      setIsCssFullscreen(false);
      return;
    }
    if (document.fullscreenElement === cardRef.current) {
      document.exitFullscreen().catch(() => {
        setIsFullscreen(false);
      });
      return;
    }
    const el = cardRef.current;
    if (el && typeof el.requestFullscreen === 'function' && document.fullscreenEnabled !== false) {
      el.requestFullscreen().catch(() => {
        setIsCssFullscreen(true);
      });
    } else {
      setIsCssFullscreen(true);
    }
  };

  // Unified pointer pan / pinch-zoom / caliper / region zoom handlers (mouse + touch)
  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    const flushedZoom = flushPendingZoomGesture();
    const curZoom = flushedZoom ? flushedZoom.zoom : latestZoomRef.current;
    const curPanX = flushedZoom ? flushedZoom.panX : latestPanRef.current.x;
    const curPanY = flushedZoom ? flushedZoom.panY : latestPanRef.current.y;

    activePointersRef.current.set(e.pointerId, {
      clientX: e.clientX,
      clientY: e.clientY,
    });

    // Two-finger pinch-to-zoom activation
    if (activePointersRef.current.size === 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[1].clientX - pts[0].clientX, pts[1].clientY - pts[0].clientY);
      const midClientX = (pts[0].clientX + pts[1].clientX) * 0.5;
      const midClientY = (pts[0].clientY + pts[1].clientY) * 0.5;
      const containerRect = containerRef.current?.getBoundingClientRect();
      const midX = containerRect ? midClientX - containerRect.left : svgWidth / 2;
      const midY = containerRect ? midClientY - containerRect.top : svgHeight / 2;

      if (panRafRef.current !== null) {
        window.cancelAnimationFrame(panRafRef.current);
        panRafRef.current = null;
      }
      let effectivePanX = curPanX;
      let effectivePanY = curPanY;
      const activeDrag = panDragRef.current;
      panDragRef.current = null;
      panCommitTargetRef.current = null;
      if (activeDrag && activeDrag.active) {
        effectivePanX = activeDrag.basePanX + activeDrag.latestDx;
        effectivePanY = activeDrag.basePanY + activeDrag.latestDy;
        if (activeDrag.latestDx !== 0 || activeDrag.latestDy !== 0) {
          setPan({ x: effectivePanX, y: effectivePanY });
        }
      }

      setIsPanning(false);
      setZoomSelection(null);
      hoveredPolygonRef.current = null;
      hoveredGhostPolygonRef.current = null;
      setHoveredPolygon(null);
      setHoveredGhostPolygon(null);

      if (containerRect) {
        lockViewport();
        setIsZooming(true);
        pinchStateRef.current = {
          initialDistance: Math.max(10, dist),
          initialZoom: curZoom,
          anchorWorldSvgX: (midX - effectivePanX) / curZoom,
          anchorWorldSvgY: (midY - effectivePanY) / curZoom,
          baseZoom: curZoom,
          basePanX: effectivePanX,
          basePanY: effectivePanY,
          targetZoom: curZoom,
          targetPanX: effectivePanX,
          targetPanY: effectivePanY,
        };
      }
      try {
        (e.currentTarget as Element).setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      return;
    }

    if (activePointersRef.current.size > 2) {
      return;
    }

    const svgP = clientToSvg(e.clientX, e.clientY);

    if (pickRefPlaneMode && svgP && onPickRefPlaneY) {
      const unscaledX = (svgP.x - curPanX) / curZoom;
      const unscaledY = (svgP.y - curPanY) / curZoom;
      const worldPt = toWorld(unscaledX, unscaledY);
      const { y: snappedY } = resolveSnappedRefPlane(worldPt.y);
      onPickRefPlaneY(snappedY);
      if (onTogglePickRefPlaneMode) onTogglePickRefPlaneMode();
      return;
    }

    if (pickReleaseMode && svgP) {
      setReleaseDragSelection({
        startX: svgP.x,
        startY: svgP.y,
        endX: svgP.x,
        endY: svgP.y,
      });
      return;
    }

    if (regionZoomMode && svgP) {
      setCtrlKeyDown(e.ctrlKey);
      setZoomSelection({
        startX: svgP.x,
        startY: svgP.y,
        endX: svgP.x,
        endY: svgP.y,
      });
      return;
    }

    if (measureMode && svgP) {
      setShiftKeyDown(e.shiftKey);
      const clickX = (svgP.x - pan.x) / zoom;
      const clickY = (svgP.y - pan.y) / zoom;
      const snapped = caliperSnap ? findGeometrySnap(clickX, clickY) : null;
      const basePt = snapped ? snapped.point : toWorld(clickX, clickY);

      if (measurePoints.length === 1) {
        const useAngleLock = caliperAngleSnap && (e.shiftKey || shiftKeyDown);
        const finalPt = useAngleLock
          ? constrainCaliperPoint(measurePoints[0], basePt).point
          : basePt;
        if (autoPinMeasures) {
          setPinnedMeasurements((prev) => [
            ...prev,
            {
              id: `meas_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              p1: { ...measurePoints[0] },
              p2: { ...finalPt },
              labelOffsetPx: { ...DEFAULT_MEASURE_LABEL_OFFSET_PX },
              color:
                PINNED_MEASURE_COLORS[prev.length % PINNED_MEASURE_COLORS.length],
            },
          ]);
          setMeasurePoints([]);
          setActiveMeasureLabelOffsetPx(DEFAULT_MEASURE_LABEL_OFFSET_PX);
        } else {
          setMeasurePoints([measurePoints[0], finalPt]);
          setActiveMeasureLabelOffsetPx(DEFAULT_MEASURE_LABEL_OFFSET_PX);
        }
      } else {
        setMeasurePoints([basePt]);
        setActiveMeasureLabelOffsetPx(DEFAULT_MEASURE_LABEL_OFFSET_PX);
      }
      return;
    }

    if (stackProbeMode && svgP) {
      const clickX = (svgP.x - pan.x) / zoom;
      const clickY = (svgP.y - pan.y) / zoom;
      const hitThreshold = 10 / Math.max(0.12, zoom);
      const hitProbe = showStackProbeLines
        ? stackProbes.find((p) => Math.abs(toScreen(p.xNm, 0).x - clickX) <= hitThreshold)
        : undefined;
      if (hitProbe) {
        setDraggingProbeId(hitProbe.id);
        return;
      }
      const worldPt = toWorld(clickX, clickY);
      const xNm = Math.max(0, Math.min(waferWidth, Math.round(worldPt.x)));
      const newId = `probe_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      setStackProbeVisibility((v) => (v === 'hidden' ? 'all' : v));
      setStackProbes((prev) => [...prev, { id: newId, xNm }]);
      setDraggingProbeId(newId);
      return;
    }

    if (piecewiseMode === 'custom' && customZEditing && svgP) {
      const clickX = (svgP.x - pan.x) / zoom;
      const clickY = (svgP.y - pan.y) / zoom;

      if (customZTool === 'insert-break') {
        const target = resolveBreakInsertionTarget(clickY, e.shiftKey);
        if (target.valid) {
          handleInsertCustomBreakpointAtY(target.yNm);
        }
        return;
      }

      // Check if grabbing an existing custom Z break line or spine zigzag
      const bpHitThreshold = 7 / Math.max(0.25, zoom);
      const hitHorizLeft = effectivePaddingX - 72 / Math.max(0.25, zoom);
      const hitHorizRight = effectivePaddingX + waferScreenSpan + 16 / Math.max(0.25, zoom);
      if (clickX >= hitHorizLeft && clickX <= hitHorizRight && zTransform.breakpoints.length > 0) {
        let closestBpIdx: number | null = null;
        let closestDist = bpHitThreshold;
        zTransform.breakpoints.forEach((bp, idx) => {
          const dist = Math.abs(toScreen(0, bp).y - clickY);
          if (dist < closestDist) {
            closestDist = dist;
            closestBpIdx = idx;
          }
        });
        if (closestBpIdx !== null) {
          setDraggingBreakpointIdx(closestBpIdx);
          return;
        }
      }

      if (customZTool === 'select-zone') {
        const worldPt = toWorld(clickX, clickY);
        const zIdx = findZoneIndexAtWorldY(worldPt.y);
        if (zIdx !== null) {
          setSelectedCustomZoneIdx((prev) => (prev === zIdx ? null : zIdx));
        }
        return;
      }
    }

    pointerDownClientRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      pointerId: e.pointerId,
    };

    try {
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (panRafRef.current !== null) {
      window.cancelAnimationFrame(panRafRef.current);
      panRafRef.current = null;
    }
    panCommitTargetRef.current = null;
    panDragRef.current = {
      active: true,
      startClientX: e.clientX,
      startClientY: e.clientY,
      basePanX: curPanX,
      basePanY: curPanY,
      latestDx: 0,
      latestDy: 0,
      didLock: false,
    };
    hoveredPolygonRef.current = null;
    hoveredGhostPolygonRef.current = null;
    setHoveredPolygon(null);
    setHoveredGhostPolygon(null);
    setIsPanning(true);
  };

  const syncHoverPointerAtClient = useCallback(
    (clientX: number, clientY: number) => {
      latestPointerClientRef.current = { clientX, clientY };
      const containerEl = containerRef.current;
      if (containerEl) {
        const rect = containerEl.getBoundingClientRect();
        setMousePos({ x: clientX - rect.left, y: clientY - rect.top });
      }
      const svgP = clientToSvg(clientX, clientY);
      if (svgP) {
        const unscaledX = (svgP.x - pan.x) / zoom;
        const unscaledY = (svgP.y - pan.y) / zoom;
        setHoverWorldPos(toWorld(unscaledX, unscaledY));
      }
    },
    [clientToSvg, pan.x, pan.y, zoom, toWorld]
  );

  const handleHoverPolygon = useCallback(
    (poly: RenderedPolygon | null, clientX?: number, clientY?: number) => {
      hoveredPolygonRef.current = poly;
      setHoveredPolygon(poly);
      if (poly) {
        const coords =
          clientX !== undefined && clientY !== undefined
            ? { clientX, clientY }
            : latestPointerClientRef.current;
        if (coords) {
          syncHoverPointerAtClient(coords.clientX, coords.clientY);
        }
      }
    },
    [syncHoverPointerAtClient]
  );

  const handleHoverGhostPolygon = useCallback(
    (poly: RenderedPolygon | null, clientX?: number, clientY?: number) => {
      hoveredGhostPolygonRef.current = poly;
      setHoveredGhostPolygon(poly);
      if (poly) {
        const coords =
          clientX !== undefined && clientY !== undefined
            ? { clientX, clientY }
            : latestPointerClientRef.current;
        if (coords) {
          syncHoverPointerAtClient(coords.clientX, coords.clientY);
        }
      }
    },
    [syncHoverPointerAtClient]
  );

  latestMoveHandlerRef.current = () => {
    const ptr = latestPointerClientRef.current;
    const svgEl = svgRef.current;
    if (!ptr || !svgEl) return;

    const hasHoveredLayer =
      hoveredPolygonRef.current !== null || hoveredGhostPolygonRef.current !== null;
    const isCustomEditActive = piecewiseMode === 'custom' && customZEditing;
    const needsSvgHover =
      measureMode ||
      (isCustomEditActive &&
        (customZTool === 'insert-break' ||
          customZTool === 'select-zone' ||
          (!isPanning &&
            draggingBreakpointIdx === null &&
            zTransform.breakpoints.length > 0)));
    const needsWorldHover =
      hasHoveredLayer ||
      stackProbeMode ||
      (measureMode && measurePoints.length === 1);

    if (!hasHoveredLayer && !needsSvgHover && !needsWorldHover) {
      return;
    }

    if (hasHoveredLayer) {
      const containerEl = containerRef.current;
      if (containerEl) {
        const rect = containerEl.getBoundingClientRect();
        setMousePos({ x: ptr.clientX - rect.left, y: ptr.clientY - rect.top });
      }
    }

    const svgP = clientToSvg(ptr.clientX, ptr.clientY);
    if (!svgP) return;
    const unscaledX = (svgP.x - pan.x) / zoom;
    const unscaledY = (svgP.y - pan.y) / zoom;

    if (needsSvgHover) {
      setHoverSvgPos({ x: unscaledX, y: unscaledY });
    }

    const worldPt = needsWorldHover || (isCustomEditActive && customZTool === 'select-zone')
      ? toWorld(unscaledX, unscaledY)
      : null;

    if (needsWorldHover && worldPt) {
      setHoverWorldPos(worldPt);
    }

    if (isCustomEditActive && !isPanning && draggingBreakpointIdx === null) {
      if (
        customZTool !== 'insert-break' &&
        zTransform.breakpoints.length > 0 &&
        unscaledX >= effectivePaddingX - 72 / Math.max(0.25, zoom) &&
        unscaledX <= effectivePaddingX + waferScreenSpan + 16 / Math.max(0.25, zoom)
      ) {
        const bpHitThreshold = 7 / Math.max(0.25, zoom);
        let closestBpIdx: number | null = null;
        let closestDist = bpHitThreshold;
        zTransform.breakpoints.forEach((bp, idx) => {
          const dist = Math.abs(toScreen(0, bp).y - unscaledY);
          if (dist < closestDist) {
            closestDist = dist;
            closestBpIdx = idx;
          }
        });
        setHoveredBreakpointIdx((prev) => (prev === closestBpIdx ? prev : closestBpIdx));
      } else if (hoveredBreakpointIdx !== null) {
        setHoveredBreakpointIdx(null);
      }

      if (customZTool === 'select-zone' && worldPt) {
        const zIdx = findZoneIndexAtWorldY(worldPt.y);
        setHoveredCustomZoneIdx((prev) => (prev === zIdx ? prev : zIdx));
      }
    } else if (hoveredBreakpointIdx !== null) {
      setHoveredBreakpointIdx(null);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, {
        clientX: e.clientX,
        clientY: e.clientY,
      });
    }

    if (pinchStateRef.current && activePointersRef.current.size >= 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[1].clientX - pts[0].clientX, pts[1].clientY - pts[0].clientY);
      const midClientX = (pts[0].clientX + pts[1].clientX) * 0.5;
      const midClientY = (pts[0].clientY + pts[1].clientY) * 0.5;
      const containerRect = containerRef.current?.getBoundingClientRect();

      if (containerRect) {
        const ps = pinchStateRef.current;
        const midX = midClientX - containerRect.left;
        const midY = midClientY - containerRect.top;
        const scale = dist / ps.initialDistance;
        const nextZoom = Math.max(0.12, Math.min(25.0, ps.initialZoom * scale));
        ps.targetZoom = nextZoom;
        ps.targetPanX = midX - ps.anchorWorldSvgX * nextZoom;
        ps.targetPanY = midY - ps.anchorWorldSvgY * nextZoom;

        if (pinchRafRef.current === null) {
          pinchRafRef.current = window.requestAnimationFrame(() => {
            pinchRafRef.current = null;
            const cur = pinchStateRef.current;
            const svgEl = svgRef.current;
            if (!cur || !svgEl) return;

            const committedZoom = domZoomRef.current;
            const committedPan = domPanRef.current;
            const relScale = cur.targetZoom / committedZoom;
            const tx = cur.targetPanX - relScale * committedPan.x;
            const ty = cur.targetPanY - relScale * committedPan.y;
            const fitsInBleed =
              tx - relScale * PAN_BLEED_PX <= 2 &&
              tx + relScale * (svgWidth + PAN_BLEED_PX) >= svgWidth - 2 &&
              ty - relScale * PAN_BLEED_PX <= 2 &&
              ty + relScale * (svgHeight + PAN_BLEED_PX) >= svgHeight - 2;

            svgEl.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${relScale})`;

            if (relScale > 1.75 || !fitsInBleed) {
              setZoom(cur.targetZoom);
              setPan({ x: cur.targetPanX, y: cur.targetPanY });
            }
          });
        }
      }
      return;
    }

    latestPointerClientRef.current = { clientX: e.clientX, clientY: e.clientY };

    if (e.shiftKey !== shiftKeyDown) {
      setShiftKeyDown(e.shiftKey);
    }
    if (e.ctrlKey !== ctrlKeyDown) {
      setCtrlKeyDown(e.ctrlKey);
    }

    if (panDragRef.current?.active) {
      const drag = panDragRef.current;
      const dx = e.clientX - drag.startClientX;
      const dy = e.clientY - drag.startClientY;
      drag.latestDx = dx;
      drag.latestDy = dy;

      if (!drag.didLock && (Math.abs(dx) > 2 || Math.abs(dy) > 2)) {
        drag.didLock = true;
        lockViewport();
      }

      if (panRafRef.current === null) {
        panRafRef.current = window.requestAnimationFrame(() => {
          panRafRef.current = null;
          const cur = panDragRef.current;
          const svgEl = svgRef.current;
          if (!cur || !cur.active || !svgEl) return;

          const desiredPanX = cur.basePanX + cur.latestDx;
          const desiredPanY = cur.basePanY + cur.latestDy;
          const tx = desiredPanX - domPanRef.current.x;
          const ty = desiredPanY - domPanRef.current.y;

          svgEl.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;

          if (
            Math.abs(tx) >= PAN_COMMIT_THRESHOLD_PX ||
            Math.abs(ty) >= PAN_COMMIT_THRESHOLD_PX
          ) {
            const pending = panCommitTargetRef.current;
            if (!pending || pending.x !== desiredPanX || pending.y !== desiredPanY) {
              panCommitTargetRef.current = { x: desiredPanX, y: desiredPanY };
              setPan({
                x: desiredPanX,
                y: desiredPanY,
              });
            }
          }
        });
      }
      return;
    }

    const hasHoveredLayer =
      hoveredPolygonRef.current !== null || hoveredGhostPolygonRef.current !== null;
    const needsHoverWork =
      hasHoveredLayer ||
      measureMode ||
      stackProbeMode ||
      (piecewiseMode === 'custom' && customZEditing);

    if (needsHoverWork && pointerMoveRafRef.current === null) {
      pointerMoveRafRef.current = window.requestAnimationFrame(() => {
        pointerMoveRafRef.current = null;
        latestMoveHandlerRef.current();
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    activePointersRef.current.delete(e.pointerId);
    try {
      (e.currentTarget as Element).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (activePointersRef.current.size < 2 && pinchStateRef.current) {
      if (pinchRafRef.current !== null) {
        window.cancelAnimationFrame(pinchRafRef.current);
        pinchRafRef.current = null;
      }
      const ps = pinchStateRef.current;
      pinchStateRef.current = null;
      setZoom(ps.targetZoom);
      setPan({ x: ps.targetPanX, y: ps.targetPanY });
      setIsZooming(false);
    }

    if (panRafRef.current !== null) {
      window.cancelAnimationFrame(panRafRef.current);
      panRafRef.current = null;
    }

    const drag = panDragRef.current;
    panDragRef.current = null;
    panCommitTargetRef.current = null;
    if (drag && drag.active && (drag.latestDx !== 0 || drag.latestDy !== 0)) {
      const finalPanX = drag.basePanX + drag.latestDx;
      const finalPanY = drag.basePanY + drag.latestDy;
      setPan({
        x: finalPanX,
        y: finalPanY,
      });
      if (svgRef.current) {
        const tx = finalPanX - domPanRef.current.x;
        const ty = finalPanY - domPanRef.current.y;
        svgRef.current.style.transform =
          Math.abs(tx) < 0.01 && Math.abs(ty) < 0.01
            ? ''
            : `translate3d(${tx}px, ${ty}px, 0)`;
      }
    } else if (svgRef.current && svgRef.current.style.transform && !pinchStateRef.current) {
      svgRef.current.style.transform = '';
    }

    const down = pointerDownClientRef.current;
    pointerDownClientRef.current = null;
    if (
      down &&
      down.pointerId === e.pointerId &&
      Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 4 &&
      piecewiseMode === 'custom' &&
      customZEditing &&
      customZTool === 'none' &&
      !pickReleaseMode &&
      !regionZoomMode &&
      !measureMode &&
      !stackProbeMode &&
      !draggingProbeId &&
      draggingBreakpointIdx === null
    ) {
      const svgP = clientToSvg(e.clientX, e.clientY);
      if (svgP) {
        const unscaledX = (svgP.x - pan.x) / zoom;
        const unscaledY = (svgP.y - pan.y) / zoom;
        const wx = (unscaledX - effectivePaddingX) / scaleX;
        if (wx >= -waferWidth * 0.05 && wx <= waferWidth * 1.05) {
          const worldPt = toWorld(unscaledX, unscaledY);
          const zIdx = findZoneIndexAtWorldY(worldPt.y);
          if (zIdx !== null) {
            setSelectedCustomZoneIdx((prev) => (prev === zIdx ? null : zIdx));
          } else {
            setSelectedCustomZoneIdx(null);
          }
        }
      }
    }

    setIsPanning(false);
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const stepFactor = e.deltaY < 0 ? 1.15 : 0.88;
    const rect = containerRef.current?.getBoundingClientRect();
    const pivotX = rect ? e.clientX - rect.left : svgWidth / 2;
    const pivotY = rect ? e.clientY - rect.top : svgHeight / 2;

    if (!zoomGestureRef.current) {
      const baseZoom = latestZoomRef.current;
      const basePan = latestPanRef.current;
      zoomGestureRef.current = {
        baseZoom,
        basePanX: basePan.x,
        basePanY: basePan.y,
        targetZoom: baseZoom,
        targetPanX: basePan.x,
        targetPanY: basePan.y,
        didLock: false,
      };
      if (hoveredPolygonRef.current || hoveredGhostPolygonRef.current) {
        hoveredPolygonRef.current = null;
        hoveredGhostPolygonRef.current = null;
        setHoveredPolygon(null);
        setHoveredGhostPolygon(null);
      }
      setIsZooming(true);
    }

    const zg = zoomGestureRef.current;
    const nextZoom = Math.max(0.12, Math.min(25.0, zg.targetZoom * stepFactor));
    const ux = (pivotX - zg.targetPanX) / zg.targetZoom;
    const uy = (pivotY - zg.targetPanY) / zg.targetZoom;
    zg.targetZoom = nextZoom;
    zg.targetPanX = pivotX - ux * nextZoom;
    zg.targetPanY = pivotY - uy * nextZoom;

    if (!zg.didLock) {
      zg.didLock = true;
      lockViewport();
    }

    if (wheelRafRef.current === null) {
      wheelRafRef.current = window.requestAnimationFrame(() => {
        wheelRafRef.current = null;
        const cur = zoomGestureRef.current;
        const svgEl = svgRef.current;
        if (!cur || !svgEl) return;

        const committedZoom = domZoomRef.current;
        const committedPan = domPanRef.current;
        const relScale = cur.targetZoom / committedZoom;
        const tx = cur.targetPanX - relScale * committedPan.x;
        const ty = cur.targetPanY - relScale * committedPan.y;
        const fitsInBleed =
          tx - relScale * PAN_BLEED_PX <= 2 &&
          tx + relScale * (svgWidth + PAN_BLEED_PX) >= svgWidth - 2 &&
          ty - relScale * PAN_BLEED_PX <= 2 &&
          ty + relScale * (svgHeight + PAN_BLEED_PX) >= svgHeight - 2;

        svgEl.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${relScale})`;

        if (relScale > 1.75 || !fitsInBleed) {
          latestZoomRef.current = cur.targetZoom;
          latestPanRef.current = { x: cur.targetPanX, y: cur.targetPanY };
          setZoom(cur.targetZoom);
          setPan({ x: cur.targetPanX, y: cur.targetPanY });
        }
      });
    }

    if (wheelSettleTimerRef.current !== null) {
      window.clearTimeout(wheelSettleTimerRef.current);
    }
    wheelSettleTimerRef.current = window.setTimeout(() => {
      wheelSettleTimerRef.current = null;
      flushPendingZoomGesture();
    }, 120);
  };

  const createExportSvgClone = (): {
    svg: SVGSVGElement;
    width: number;
    height: number;
  } | null => {
    const svgEl = svgRef.current || containerRef.current?.querySelector('svg');
    if (!svgEl) return null;
    const clone = svgEl.cloneNode(true) as SVGSVGElement;
    clone.removeAttribute('style');
    restoreVectorPatternsInSvg(clone, materials);
    const scaleBarGroup = scaleBarSvgRef.current?.querySelector('g');
    if (scaleBarGroup) {
      clone.appendChild(scaleBarGroup.cloneNode(true));
    }

    let totalHeight = svgHeight;
    if (showLegend && legendMaterials.length > 0) {
      const SVG_NS = 'http://www.w3.org/2000/svg';
      const padX = 16;
      const prefixWidth = 76;
      const rowHeight = 20;
      const padTop = 10;
      const padBottom = 8;

      const placements: Array<{
        mat: Material;
        x: number;
        row: number;
      }> = [];
      let curX = padX + prefixWidth;
      let curRow = 0;

      for (const mat of legendMaterials) {
        const label = getMaterialLegendLabel(mat, legendFormulaOnly);
        const estTextW = Math.max(24, label.length * 6.3);
        const itemW = 13 + 6 + estTextW + 16;
        const rowMinX = curRow === 0 ? padX + prefixWidth : padX;
        if (curX > rowMinX && curX + itemW > svgWidth - padX) {
          curRow += 1;
          curX = padX;
        }
        placements.push({ mat, x: curX, row: curRow });
        curX += itemW;
      }

      const legendHeight = padTop + (curRow + 1) * rowHeight + padBottom;
      const legendGroup = document.createElementNS(SVG_NS, 'g');
      legendGroup.setAttribute('id', 'exported-materials-legend');

      const legendBg = isLightCanvas ? '#f1f5f9' : '#0f172a';
      const legendBorder = isLightCanvas ? '#cbd5e1' : '#1e293b';
      const headingColor = isLightCanvas ? '#475569' : '#94a3b8';
      const labelColor = isLightCanvas ? '#0f172a' : '#e2e8f0';

      const footerBg = document.createElementNS(SVG_NS, 'rect');
      footerBg.setAttribute('x', '0');
      footerBg.setAttribute('y', String(svgHeight));
      footerBg.setAttribute('width', String(svgWidth));
      footerBg.setAttribute('height', String(legendHeight));
      footerBg.setAttribute('fill', legendBg);
      legendGroup.appendChild(footerBg);

      const divider = document.createElementNS(SVG_NS, 'line');
      divider.setAttribute('x1', '0');
      divider.setAttribute('y1', String(svgHeight));
      divider.setAttribute('x2', String(svgWidth));
      divider.setAttribute('y2', String(svgHeight));
      divider.setAttribute('stroke', legendBorder);
      divider.setAttribute('stroke-width', '1');
      legendGroup.appendChild(divider);

      const heading = document.createElementNS(SVG_NS, 'text');
      heading.setAttribute('x', String(padX));
      heading.setAttribute('y', String(svgHeight + padTop + 13));
      heading.setAttribute('fill', headingColor);
      heading.setAttribute('font-size', '10');
      heading.setAttribute('font-weight', '700');
      heading.setAttribute('letter-spacing', '0.05em');
      heading.setAttribute('font-family', 'Plus Jakarta Sans, system-ui, sans-serif');
      heading.textContent = 'MATERIALS:';
      legendGroup.appendChild(heading);

      for (const { mat, x, row } of placements) {
        const swatchY = svgHeight + padTop + row * rowHeight + 3;
        const patternId = `mat-fill-${mat.id}`;
        const hasPattern =
          renderMode === 'hatch' &&
          Boolean(
            clone.querySelector(
              `[id="${typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(patternId) : patternId}"]`
            )
          );

        const swatch = document.createElementNS(SVG_NS, 'rect');
        swatch.setAttribute('x', x.toFixed(1));
        swatch.setAttribute('y', String(swatchY));
        swatch.setAttribute('width', '13');
        swatch.setAttribute('height', '13');
        swatch.setAttribute('rx', '2.5');
        swatch.setAttribute('fill', hasPattern ? `url(#${patternId})` : mat.color);
        swatch.setAttribute(
          'stroke',
          mat.strokeColor || (isLightCanvas ? '#475569' : '#64748b')
        );
        swatch.setAttribute('stroke-width', '1');
        legendGroup.appendChild(swatch);

        const text = document.createElementNS(SVG_NS, 'text');
        text.setAttribute('x', (x + 19).toFixed(1));
        text.setAttribute('y', String(swatchY + 10.5));
        text.setAttribute('fill', labelColor);
        text.setAttribute('font-size', '11');
        text.setAttribute('font-weight', '500');
        text.setAttribute('font-family', 'Plus Jakarta Sans, system-ui, sans-serif');
        text.textContent = getMaterialLegendLabel(mat, legendFormulaOnly);
        legendGroup.appendChild(text);
      }

      clone.appendChild(legendGroup);
      totalHeight = svgHeight + legendHeight;
    }

    clone.setAttribute('viewBox', `0 0 ${svgWidth} ${totalHeight}`);
    clone.setAttribute('width', String(svgWidth));
    clone.setAttribute('height', String(totalHeight));
    return { svg: clone, width: svgWidth, height: totalHeight };
  };

  // Download high-res SVG of active canvas
  const handleExportSingleSvg = () => {
    const exported = createExportSvgClone();
    if (!exported) return;
    const { svg: clone } = exported;
    const bgRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bgRect.setAttribute('width', '100%');
    bgRect.setAttribute('height', '100%');
    bgRect.setAttribute('fill', canvasBgColor);
    clone.insertBefore(bgRect, clone.firstChild);
    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(clone);
    const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wafer-cross-section-step-${stepNumber ?? 1}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Copy active cross-section canvas image (PNG with SVG fallback) to clipboard
  const handleCopyCanvasToClipboard = () => {
    const exported = createExportSvgClone();
    if (!exported) return;
    copySvgElementToClipboard(
      exported.svg,
      exported.width,
      exported.height,
      canvasBgColor
    )
      .then((kind) => {
        setCanvasCopied(kind);
        if (canvasCopyTimerRef.current !== null) {
          window.clearTimeout(canvasCopyTimerRef.current);
        }
        canvasCopyTimerRef.current = window.setTimeout(() => {
          setCanvasCopied(null);
          canvasCopyTimerRef.current = null;
        }, 1800);
      })
      .catch((err) => {
        console.error('Copy cross-section to clipboard failed', err);
      });
  };

  return (
    <div
      ref={cardRef}
      data-canvas-card="true"
      className={
        isCssFullscreen
          ? 'fixed inset-0 z-[70] w-screen h-dvh flex flex-col bg-slate-950 overflow-hidden select-none'
          : 'relative z-20 flex flex-col h-full bg-slate-950 border border-slate-800 rounded-2xl overflow-hidden shadow-2xl select-none'
      }
    >
      {/* Viewport Context Header: Active Process Name + Notes on Left, Active Step Breadcrumb on Right */}
      <div className="relative z-40 flex items-center justify-between gap-2 px-2.5 h-8 shrink-0 bg-slate-950/90 border-b border-slate-800 text-xs min-w-0">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          {activeSubstrateColor && (
            <span
              className="w-2 h-2 rounded-[2px] shrink-0"
              style={{ backgroundColor: activeSubstrateColor }}
            />
          )}
          {title !== undefined && (
            isEditingFlowTitle && onUpdateTitle ? (
              <input
                type="text"
                autoFocus
                value={flowTitleDraft}
                onChange={(e) => setFlowTitleDraft(e.target.value)}
                onBlur={() => {
                  setIsEditingFlowTitle(false);
                  if (flowTitleDraft.trim()) {
                    onUpdateTitle(flowTitleDraft.trim());
                  } else {
                    setFlowTitleDraft(title || '');
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    setIsEditingFlowTitle(false);
                    if (flowTitleDraft.trim()) {
                      onUpdateTitle(flowTitleDraft.trim());
                    } else {
                      setFlowTitleDraft(title || '');
                    }
                  } else if (e.key === 'Escape') {
                    setFlowTitleDraft(title || '');
                    setIsEditingFlowTitle(false);
                  }
                }}
                className="px-1.5 py-0.5 rounded bg-slate-900 border border-sky-500 text-xs font-semibold text-slate-50 focus:outline-none min-w-0 max-w-[240px]"
                aria-label="Active process flow name"
              />
            ) : onUpdateTitle ? (
              <button
                type="button"
                onClick={() => {
                  setFlowTitleDraft(title || '');
                  setIsEditingFlowTitle(true);
                }}
                className="group/canvas-title flex items-center gap-1 px-1.5 py-0.5 -ml-1.5 rounded hover:bg-slate-800/80 transition-colors min-w-0 text-left"
                title="Click to rename active process flow"
              >
                <span className="text-xs font-semibold text-slate-100 group-hover/canvas-title:text-sky-300 truncate transition-colors">
                  {title}
                </span>
                <Pencil className="w-2.5 h-2.5 text-slate-500 opacity-0 group-hover/canvas-title:opacity-100 transition-opacity shrink-0" />
              </button>
            ) : (
              <span className="text-xs font-semibold text-slate-100 truncate">
                {title}
              </span>
            )
          )}
          {onUpdateDescription && (
            <ProcessNotesButton
              description={flowDescription}
              onUpdateDescription={onUpdateDescription}
              align="left"
              compact
              showLabel
            />
          )}
        </div>

        {(stepNumber !== undefined || activeStepTitle) && (
          <div className="flex items-center gap-1.5 min-w-0 justify-end max-w-[52%] shrink">
            {stepNumber !== undefined && (
              <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700/80 text-slate-300 font-mono text-[10px] font-semibold tabular-nums whitespace-nowrap shrink-0">
                {stepNumber === 0 ? 'Sub' : `#${stepNumber}/${totalSteps}`}
              </span>
            )}
            {activeStepTitle && (
              <span
                className={`font-medium truncate text-[11px] hidden sm:inline ${
                  activeStepDisabled
                    ? 'text-slate-400 line-through'
                    : 'text-sky-400'
                }`}
                title={activeStepTitle}
              >
                {activeStepTitle}
              </span>
            )}
            {activeStepDisabled && (
              <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40 font-mono text-[9px] font-semibold shrink-0">
                Disabled
              </span>
            )}
            {activeStepSide === 'back' && (
              <span className="px-1 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-mono text-[9px] font-semibold shrink-0">
                -Z
              </span>
            )}
            {activeStepSide === 'both' && (
              <span className="px-1 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-mono text-[9px] font-semibold shrink-0">
                ±Z
              </span>
            )}
          </div>
        )}
      </div>

      {/* Top CAD Control Bar - Fixed single-row height across all steps so Lock Y scale never shifts */}
      <div className="relative z-30 flex items-center justify-between gap-1.5 px-2 h-8 shrink-0 bg-slate-900 border-b border-slate-800 text-xs min-w-0">
        {/* Display Toggles, Scale, Measurement & Export Controls */}
        <div className="flex items-center justify-between gap-1.5 min-w-0 flex-1">
          {/* Scale Group: Z-Scale, Lock Y, Piecewise Z-Map (kept outside overflow-x-auto so popover never clips) */}
          <div className="inline-flex items-center h-6 rounded-md border border-slate-700 bg-slate-800 divide-x divide-slate-700/80 shrink-0">
            <div
              className="flex items-center gap-0.5 px-1 h-full text-slate-300"
              title="Vertical Exaggeration Factor"
            >
              <span className="text-[9px] text-slate-400 font-mono">Z</span>
              <select
                value={zAspect1to1 ? 'aspect-1to1' : zScale.toFixed(1)}
                onChange={(e) => {
                  const rawVal = e.target.value;
                  if (rawVal === 'aspect-1to1') {
                    const nextEffZ =
                      baseScaleY > 0
                        ? Math.max(0.05, Math.min(250, scaleX / baseScaleY))
                        : effectiveZScale;
                    if (lockedMetrics !== null && effectiveZScale > 0) {
                      const uyOld = (svgHeight / 2 - pan.y) / zoom;
                      const uyNew =
                        effectiveDatumScreenY -
                        (effectiveDatumScreenY - uyOld) * (nextEffZ / effectiveZScale);
                      setPan((p) => ({
                        ...p,
                        y: svgHeight / 2 - uyNew * zoom,
                      }));
                    }
                    setZAspect1to1(true);
                    return;
                  }
                  const nextZ = parseFloat(rawVal);
                  if (lockedMetrics !== null && effectiveZScale > 0) {
                    const uyOld = (svgHeight / 2 - pan.y) / zoom;
                    const uyNew =
                      effectiveDatumScreenY -
                      (effectiveDatumScreenY - uyOld) * (nextZ / effectiveZScale);
                    setPan((p) => ({
                      ...p,
                      y: svgHeight / 2 - uyNew * zoom,
                    }));
                  }
                  setZAspect1to1(false);
                  setZScale(nextZ);
                }}
                aria-label="Vertical Exaggeration Factor"
                className="bg-transparent text-slate-50 font-mono text-[10px] focus:outline-none cursor-pointer"
              >
                <option value="1.0" className="bg-slate-900">1.0x</option>
                <option value="1.5" className="bg-slate-900">1.5x</option>
                <option value="2.0" className="bg-slate-900">2.0x</option>
                <option value="3.5" className="bg-slate-900">3.5x</option>
                <option value="5.0" className="bg-slate-900">5.0x</option>
                <option value="aspect-1to1" className="bg-slate-900">1:1</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => {
                if (onToggleLockSharedYScale) {
                  onToggleLockSharedYScale();
                } else {
                  setInternalLockSharedYScale((prev) => !prev);
                }
                setLockedMetrics(null);
              }}
              aria-pressed={lockSharedYScale}
              className={`flex items-center gap-0.5 px-1.5 h-full text-[10px] font-medium transition-colors ${
                lockSharedYScale
                  ? 'bg-amber-500/20 text-amber-200'
                  : 'text-slate-300 hover:text-slate-50 hover:bg-slate-700/60'
              }`}
              title={
                lockSharedYScale
                  ? 'Y-Axis Scale Locked Across All Steps (click to fit each step individually)'
                  : 'Lock Y-Axis Scale Across All Process Steps for 1:1 Thickness Comparison'
              }
              aria-label="Lock Y-Axis Scale Across All Steps"
            >
              {lockSharedYScale ? (
                <Lock className="w-3 h-3 text-amber-300" />
              ) : (
                <Unlock className="w-3 h-3 text-slate-400" />
              )}
              <span className="font-mono text-[9px]">Y</span>
            </button>

            {/* Piecewise Z-Axis Scaling Selector */}
            <div ref={piecewiseMenuRef} className="relative h-full">
              <button
                type="button"
                onClick={() => setShowPiecewisePopover((v) => !v)}
                aria-expanded={showPiecewisePopover}
                className={`flex items-center gap-0.5 px-1.5 h-full rounded-r-[5px] text-[10px] font-medium transition-colors ${
                  piecewiseMode !== 'linear'
                    ? zTransform.isActive
                      ? 'bg-cyan-500/20 text-cyan-200'
                      : 'bg-sky-600/20 text-sky-300'
                    : 'text-slate-300 hover:text-slate-50 hover:bg-slate-700/60'
                }`}
                title="Piecewise Z-Axis Scaling for multi-order-of-magnitude layers"
              >
                <span className="font-mono text-[10px]">
                  {piecewiseMode === 'linear'
                    ? 'Lin'
                    : piecewiseMode === 'auto'
                    ? zTransform.isActive
                      ? `Auto(${zTransform.bands.length})`
                      : 'Auto(1)'
                    : `Cust(${zTransform.bands.length})`}
                </span>
                {piecewiseMode === 'linear' && autoPreviewTransform.isActive && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-cyan-400 shrink-0"
                    title={`${autoPreviewTransform.bands.length} Z-scale regimes detected`}
                  />
                )}
                <ChevronDown className="w-2.5 h-2.5 opacity-70" />
              </button>

              {showPiecewisePopover && (
                <PiecewiseZPopover
                  mode={piecewiseMode}
                  onChangeMode={handleChangePiecewiseMode}
                  autoCompression={autoCompression}
                  onChangeAutoCompression={setAutoCompression}
                  customConfig={customZConfig}
                  onChangeCustomConfig={setCustomZConfig}
                  zTransform={zTransform}
                  autoPreviewTransform={autoPreviewTransform}
                  thicknessUnit={thicknessUnit}
                  onSeedCustomFromAuto={handleSeedCustomFromAuto}
                  onClose={() => setShowPiecewisePopover(false)}
                  polygons={polygons}
                  materials={materials}
                  selectedZoneIdx={selectedCustomZoneIdx}
                  onSelectZone={setSelectedCustomZoneIdx}
                  hoveredZoneIdx={hoveredCustomZoneIdx}
                  onHoverZone={setHoveredCustomZoneIdx}
                  canvasToolMode={customZTool}
                  onChangeCanvasToolMode={activateCustomZTool}
                  isCustomEditing={customZEditing}
                  onToggleCustomEditing={() => setCustomZEditing((v) => !v)}
                  anchorRef={piecewiseMenuRef}
                />
              )}
            </div>
          </div>

          <div
            onWheel={(e) => {
              if (
                Math.abs(e.deltaY) > Math.abs(e.deltaX) &&
                e.currentTarget.scrollWidth > e.currentTarget.clientWidth
              ) {
                e.currentTarget.scrollLeft += e.deltaY;
              }
            }}
            className="flex flex-nowrap items-center gap-1 min-w-0 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {/* Display Layers Group: Hatch, Outline, Axes, Mask, Align, Legend, Notes, Inset */}
            <div className="inline-flex items-center h-6 rounded-md border border-slate-700 bg-slate-800 divide-x divide-slate-700/80 overflow-hidden shrink-0">
              {/* Hatch vs Solid toggle */}
              <button
                type="button"
                onClick={() => {
                  const next = renderMode === 'hatch' ? 'solid' : 'hatch';
                  setRenderMode(next);
                  onChangeRenderMode?.(next);
                }}
                aria-pressed={renderMode === 'hatch'}
                className={`flex items-center justify-center px-1.5 h-full transition-colors ${
                  renderMode === 'hatch'
                    ? 'bg-sky-600/25 text-sky-300'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700/60'
                }`}
                title={
                  renderMode === 'hatch'
                    ? 'Cleanroom Hatching: On (click for solid fills)'
                    : 'Cleanroom Hatching: Off (click for hatch patterns)'
                }
                aria-label="Toggle Cleanroom Hatching Patterns"
              >
                <svg className="w-3 h-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.2">
                  <rect x="1.2" y="1.2" width="9.6" height="9.6" rx="1.2" />
                  <line x1="1.5" y1="6.5" x2="6.5" y2="1.5" />
                  <line x1="1.5" y1="10.5" x2="10.5" y2="1.5" />
                  <line x1="5.5" y1="10.5" x2="10.5" y2="5.5" />
                </svg>
              </button>

              {/* Shape Outline Toggle */}
              <button
                type="button"
                onClick={() => {
                  const next = !showOutlines;
                  setShowOutlines(next);
                  onChangeShowOutlines?.(next);
                }}
                aria-pressed={showOutlines}
                className={`flex items-center justify-center px-1.5 h-full transition-colors ${
                  showOutlines
                    ? 'bg-sky-600/25 text-sky-300'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700/60'
                }`}
                title={showOutlines ? 'Hide Shape Outlines' : 'Show Shape Outlines'}
                aria-label="Toggle Shape Outlines"
              >
                <Square className="w-3 h-3" />
              </button>

              {/* Graph Axes, Grid & Labels Toggle */}
              <button
                type="button"
                onClick={() => setShowAxesAndLabels((v) => !v)}
                aria-pressed={showAxesAndLabels}
                className={`flex items-center justify-center px-1.5 h-full transition-colors ${
                  showAxesAndLabels
                    ? 'bg-sky-600/25 text-sky-300'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700/60'
                }`}
                title={
                  showAxesAndLabels
                    ? 'Hide Graph Axes, Grid & Labels'
                    : 'Show Graph Axes, Grid & Labels'
                }
                aria-label="Toggle Graph Axes, Grid & Labels"
              >
                <Axis3d className="w-3 h-3" />
              </button>

              {/* Photomask Reticle & UV Projection Overlay Toggle */}
              {activeStepType === 'lithography' && (
                <button
                  type="button"
                  onClick={() => setShowMaskOverlay((v) => !v)}
                  aria-pressed={showMaskOverlay}
                  className={`flex items-center justify-center px-1.5 h-full transition-colors ${
                    showMaskOverlay
                      ? 'bg-sky-600/25 text-sky-300'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700/60'
                  }`}
                  title={
                    showMaskOverlay
                      ? 'Hide Photomask Reticle & UV Projection Guides'
                      : 'Show Photomask Reticle & UV Projection Guides'
                  }
                  aria-label="Toggle Photomask Reticle Overlay"
                >
                  <Scan className="w-3 h-3" />
                </button>
              )}

              {/* Global Alignment Marks Toggle */}
              {alignmentMarks.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAlignmentOverlay((v) => !v)}
                  aria-pressed={showAlignmentOverlay}
                  className={`flex items-center justify-center px-1.5 h-full transition-colors ${
                    showAlignmentOverlay
                      ? 'bg-cyan-500/20 text-cyan-300'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700/60'
                  }`}
                  title={
                    showAlignmentOverlay
                      ? 'Hide Substrate Alignment Marks'
                      : 'Show Substrate Alignment Marks'
                  }
                  aria-label="Toggle Substrate Alignment Marks"
                >
                  <Crosshair className="w-3 h-3" />
                </button>
              )}

              {/* Material Legend Toggle */}
              <button
                type="button"
                onClick={() => setShowLegend((v) => !v)}
                aria-pressed={showLegend}
                className={`flex items-center justify-center px-1.5 h-full transition-colors ${
                  showLegend
                    ? 'bg-sky-600/25 text-sky-300'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700/60'
                }`}
                title={showLegend ? 'Hide Material Legend' : 'Show Material Legend'}
                aria-label="Toggle Material Legend"
              >
                <Layers className="w-3 h-3" />
              </button>

              {/* Step Documentation Notes Toggle */}
              <button
                type="button"
                onClick={() => {
                  if (!showNotes) {
                    setShowNotes(true);
                    setNotesMinimized(false);
                  } else {
                    setShowNotes(false);
                  }
                }}
                aria-pressed={showNotes}
                className={`relative flex items-center justify-center px-1.5 h-full transition-colors ${
                  showNotes && hasActiveNotes
                    ? 'bg-cyan-500/20 text-cyan-200'
                    : showNotes
                    ? 'bg-sky-600/25 text-sky-300'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700/60'
                }`}
                title={
                  hasActiveNotes
                    ? showNotes
                      ? 'Hide Process Step Notes overlay'
                      : 'Show Process Step Notes overlay'
                    : 'Toggle Process Step Notes overlay (active step has no notes)'
                }
                aria-label="Toggle Process Step Notes"
              >
                <FileText className="w-3 h-3" />
                {hasActiveNotes && (
                  <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-cyan-400" />
                )}
              </button>

              {/* Step Inset Preview Toggle */}
              {onToggleFinalInset && (canShowInsetButton ?? finalStepNumber !== undefined) && (
                <button
                  type="button"
                  onClick={onToggleFinalInset}
                  aria-pressed={showFinalInset}
                  className={`flex items-center justify-center px-1.5 h-full transition-colors ${
                    showFinalInset
                      ? 'bg-emerald-600/25 text-emerald-300'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700/60'
                  }`}
                  title={
                    insetStepOptions && insetStepOptions.length === 0
                      ? 'Inset preview (active when viewing an earlier step)'
                      : showFinalInset
                      ? 'Hide step inset preview'
                      : 'Show inset preview of a later process step'
                  }
                  aria-label="Toggle Step Inset Preview"
                >
                  <PictureInPicture2 className="w-3 h-3" />
                </button>
              )}
            </div>

            {/* Measurement & Probe Group: Ruler, Snap, Stack Probe */}
            <div className="inline-flex items-center h-6 rounded-md border border-slate-700 bg-slate-800 divide-x divide-slate-700/80 overflow-hidden shrink-0">
              <button
                type="button"
                onClick={() => {
                  const next = !measureMode;
                  setMeasureMode(next);
                  setMeasurePoints([]);
                  if (next) {
                    setRegionZoomMode(false);
                    setZoomSelection(null);
                    setStackProbeMode(false);
                    setCustomZTool('none');
                    if (pickReleaseMode && onTogglePickReleaseMode) {
                      onTogglePickReleaseMode();
                    }
                  }
                }}
                aria-pressed={measureMode}
                className={`flex items-center justify-center gap-0.5 px-1.5 h-full transition-colors ${
                  measureMode
                    ? 'bg-amber-500/20 text-amber-300'
                    : pinnedMeasurements.length > 0
                    ? 'text-amber-300 hover:bg-slate-700/60'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700/60'
                }`}
                title="Measure distances (Ruler) — Pin multiple measurements and drag labels"
                aria-label="Measure distances (Ruler)"
              >
                <Ruler className="w-3 h-3" />
                {pinnedMeasurements.length > 0 && (
                  <span className="px-1 rounded bg-amber-500/25 text-amber-200 font-mono text-[9px] leading-tight">
                    {pinnedMeasurements.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setCaliperSnap((v) => !v)}
                aria-pressed={caliperSnap}
                className={`flex items-center justify-center px-1.5 h-full transition-colors ${
                  caliperSnap
                    ? measureMode
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-sky-600/20 text-sky-300'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700/60'
                }`}
                title={
                  caliperSnap
                    ? 'Snap to Geometry: On (vertices, midpoints, edges)'
                    : 'Snap to Geometry: Off'
                }
                aria-label="Toggle Snap to Geometry"
              >
                <Magnet className="w-3 h-3" />
              </button>

              {/* Stack Thickness Multi-Location Probe */}
              <button
                type="button"
                onClick={() => {
                  const next = !stackProbeMode;
                  setStackProbeMode(next);
                  if (next) {
                    setRegionZoomMode(false);
                    setZoomSelection(null);
                    setMeasureMode(false);
                    setCustomZTool('none');
                    if (pickReleaseMode && onTogglePickReleaseMode) {
                      onTogglePickReleaseMode();
                    }
                  }
                }}
                aria-pressed={stackProbeMode}
                className={`flex items-center gap-0.5 px-1.5 h-full text-[10px] font-medium transition-colors ${
                  stackProbeMode
                    ? 'bg-cyan-500/25 text-cyan-200'
                    : stackProbes.length > 0
                    ? 'text-cyan-300 hover:bg-slate-700/60'
                    : 'text-slate-300 hover:text-slate-50 hover:bg-slate-700/60'
                }`}
                title="Stack Thickness Probe: Click across the cross-section to inspect layer-by-layer stack thickness at multiple locations"
                aria-label="Stack Thickness Probe"
              >
                <svg className="w-3 h-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.25">
                  <line x1="1.5" y1="3" x2="10.5" y2="3" />
                  <line x1="1.5" y1="6" x2="10.5" y2="6" />
                  <line x1="1.5" y1="9" x2="10.5" y2="9" />
                  <line x1="6" y1="0.8" x2="6" y2="11.2" strokeWidth="1.4" />
                </svg>
                {stackProbes.length > 0 && (
                  <span className="px-1 rounded bg-cyan-500/25 text-cyan-200 font-mono text-[9px] leading-tight">
                    {stackProbes.length}
                  </span>
                )}
              </button>

              {stackProbes.length > 0 && (
                <button
                  type="button"
                  onClick={cycleStackProbeVisibility}
                  className={`flex items-center justify-center gap-0.5 px-1.5 h-full transition-colors ${
                    stackProbeVisibility === 'all'
                      ? 'bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25'
                      : stackProbeVisibility === 'lines-only'
                      ? 'bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
                      : 'bg-slate-900/80 text-slate-500 hover:text-slate-200 hover:bg-slate-700/60'
                  }`}
                  title={
                    stackProbeVisibility === 'all'
                      ? 'Stack Probe Display: Lines & Overlay Window (click for Lines Only)'
                      : stackProbeVisibility === 'lines-only'
                      ? 'Stack Probe Display: Lines Only — Overlay Window Hidden (click to Hide All)'
                      : 'Stack Probe Display: All Hidden (click to Show Lines & Overlay Window)'
                  }
                  aria-label={`Cycle stack probe display (currently ${
                    stackProbeVisibility === 'all'
                      ? 'lines and overlay window'
                      : stackProbeVisibility === 'lines-only'
                      ? 'lines only'
                      : 'all hidden'
                  })`}
                >
                  {stackProbeVisibility === 'hidden' ? (
                    <EyeOff className="w-3 h-3" />
                  ) : (
                    <Eye className="w-3 h-3" />
                  )}
                  <span className="font-mono text-[9px]">
                    {stackProbeVisibility === 'all'
                      ? 'All'
                      : stackProbeVisibility === 'lines-only'
                      ? 'Lines'
                      : 'Off'}
                  </span>
                </button>
              )}
            </div>

            {/* Export, Fullscreen & Help Group */}
            <div className="inline-flex items-center h-6 rounded-md border border-slate-700 bg-slate-800 divide-x divide-slate-700/80 overflow-hidden shrink-0">
              <button
                type="button"
                onClick={handleCopyCanvasToClipboard}
                className={`flex items-center justify-center px-1.5 h-full transition-colors ${
                  canvasCopied
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'hover:bg-slate-700/60 text-slate-300 hover:text-slate-50'
                }`}
                title={
                  canvasCopied === 'png'
                    ? 'Copied Cross-Section Image to Clipboard!'
                    : canvasCopied === 'svg'
                    ? 'Copied Cross-Section SVG to Clipboard!'
                    : 'Copy Cross-Section Image to Clipboard'
                }
                aria-label="Copy Cross-Section Image to Clipboard"
              >
                {canvasCopied ? (
                  <Check className="w-3 h-3 text-emerald-400" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
              </button>

              <button
                type="button"
                onClick={handleExportSingleSvg}
                className="flex items-center gap-0.5 px-1.5 h-full hover:bg-slate-700/60 text-slate-300 hover:text-slate-50 text-[10px] transition-colors"
                title="Download Current Step SVG Vector"
                aria-label="Download Current Step SVG Vector"
              >
                <Download className="w-3 h-3" />
                <span className="font-mono text-[9px]">SVG</span>
              </button>

              {onOpenBatchExport && (
                <button
                  type="button"
                  onClick={onOpenBatchExport}
                  className="flex items-center justify-center px-1.5 h-full hover:bg-slate-700/60 text-sky-400 hover:text-sky-200 transition-colors"
                  title="Batch Export All Steps as Individual SVG or PNG Files"
                  aria-label="Batch Export All Steps"
                >
                  <Files className="w-3 h-3" />
                </button>
              )}

              <button
                type="button"
                onClick={toggleFullscreen}
                aria-pressed={isAnyFullscreen}
                className={`flex items-center justify-center px-1.5 h-full transition-colors ${
                  isAnyFullscreen
                    ? 'bg-sky-600/25 text-sky-200'
                    : 'text-slate-300 hover:text-slate-50 hover:bg-slate-700/60'
                }`}
                title={isAnyFullscreen ? 'Exit Full Screen Display (Esc)' : 'Full Screen Cross-Section Display'}
                aria-label={isAnyFullscreen ? 'Exit Full Screen Display' : 'Full Screen Cross-Section Display'}
              >
                {isAnyFullscreen ? (
                  <Minimize className="w-3 h-3" />
                ) : (
                  <Maximize className="w-3 h-3" />
                )}
              </button>

              {onOpenHelp && (
                <button
                  type="button"
                  onClick={onOpenHelp}
                  className="flex items-center justify-center px-1.5 h-full hover:bg-slate-700/60 text-slate-400 hover:text-sky-300 transition-colors"
                  title="Help: Cross-Section Viewport, Z-Scale, Caliper & Stack Probe"
                  aria-label="Help for Cross-Section Viewport"
                >
                  <HelpCircle className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Custom Piecewise Z-Zones Toolbar & Selected Zone Inspector (docked below option ribbon so it never overlaps the ribbon, inset, or SVG on mobile) */}
      {piecewiseMode === 'custom' &&
        customZEditing &&
        !regionZoomMode &&
        !measureMode &&
        !stackProbeMode &&
        !pickReleaseMode && (() => {
          const selectedBand =
            selectedCustomZoneIdx !== null
              ? zTransform.bands.find((b) => b.index === selectedCustomZoneIdx) ?? null
              : null;
          const selectedBandMats = selectedBand
            ? getMaterialsInZBand(polygons, materials, selectedBand.yMin, selectedBand.yMax)
            : [];
          const selectedUserGain = selectedBand?.userGain ?? 1;
          const adjacentBpIdx = selectedBand
            ? selectedBand.index > 0
              ? selectedBand.index - 1
              : zTransform.breakpoints.length > 0
              ? 0
              : null
            : null;

          return (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              className="relative z-[25] shrink-0 max-h-[38vh] overflow-y-auto overscroll-contain flex flex-col gap-1.5 px-2.5 py-1.5 bg-slate-900/95 border-b border-cyan-500/45 text-slate-200 text-[11px]"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono text-[10px] font-semibold text-cyan-300 uppercase tracking-wider shrink-0">
                  Custom Z ({zTransform.bands.length})
                </span>
                <button
                  type="button"
                  onClick={() =>
                    activateCustomZTool(customZTool === 'select-zone' ? 'none' : 'select-zone')
                  }
                  aria-pressed={customZTool === 'select-zone'}
                  className={`flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    customZTool === 'select-zone'
                      ? 'bg-cyan-500/25 border-cyan-400 text-cyan-200'
                      : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-slate-50'
                  }`}
                  title="Click or hover directly on the cross-section canvas to select a Z zone"
                >
                  <MousePointerClick className="w-3 h-3" />
                  <span>Pick Zone</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    activateCustomZTool(customZTool === 'insert-break' ? 'none' : 'insert-break')
                  }
                  aria-pressed={customZTool === 'insert-break'}
                  className={`flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    customZTool === 'insert-break'
                      ? 'bg-sky-500/25 border-sky-400 text-sky-200'
                      : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-slate-50'
                  }`}
                  title="Click directly on the cross-section canvas to insert a horizontal Z break line (hold Shift to ignore layer snap)"
                >
                  <SplitSquareVertical className="w-3 h-3" />
                  <span>+ Insert Break</span>
                </button>
                <button
                  type="button"
                  onClick={handleCompressCustomCore}
                  className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-cyan-600/20 hover:bg-cyan-600/30 border border-cyan-500/45 text-cyan-200 text-[10.5px] font-medium transition-colors whitespace-nowrap shrink-0"
                  title="Bracket the thick wafer core to ~18% height and expand all thin films"
                >
                  <Minimize2 className="w-3 h-3" />
                  <span>Compress Core</span>
                </button>
                <button
                  type="button"
                  onClick={handleSnapCustomInterfaces}
                  className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-200 text-[10.5px] font-medium transition-colors whitespace-nowrap shrink-0"
                  title="Snap breakpoints directly onto material layer interfaces"
                >
                  <span>Snap Interfaces</span>
                </button>
                {customZTool === 'insert-break' ? (
                  <span className="text-[10px] text-sky-300">
                    Tap wafer to place break line
                    <span className="hidden sm:inline"> · Hold Shift to disable snap</span>
                  </span>
                ) : !selectedBand ? (
                  <span className="text-[10px] text-slate-400 hidden sm:inline">
                    Click a zone or Z-spine to inspect impacted materials · Drag break lines vertically
                  </span>
                ) : null}
                {customZTool !== 'none' && (
                  <button
                    type="button"
                    onClick={() => setCustomZTool('none')}
                    className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-slate-50 text-[10px] whitespace-nowrap shrink-0"
                  >
                    Done
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setCustomZEditing(false)}
                  className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/50 text-amber-200 text-[10px] font-medium ml-auto transition-colors whitespace-nowrap shrink-0"
                  title="Stop editing custom Z zones and hide this window"
                >
                  <Check className="w-3 h-3" />
                  <span>Stop Editing</span>
                </button>
              </div>

              {selectedBand && (
                <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-800/90 text-[10px]">
                  <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 border border-cyan-500/40 text-cyan-200 font-mono font-semibold shrink-0">
                    Zone {selectedBand.index + 1} ·{' '}
                    {formatThickness(selectedBand.worldSpan, thicknessUnit)} ·{' '}
                    {formatLocalGain(selectedBand.localGain)}
                  </span>
                  <div className="flex flex-wrap items-center gap-1">
                    {selectedBandMats.length > 0 ? (
                      selectedBandMats.map((mat) => (
                        <span
                          key={mat.id}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-[9.5px] text-slate-200"
                        >
                          <span
                            className="w-2 h-2 rounded-xs shrink-0"
                            style={{ backgroundColor: mat.color }}
                          />
                          <span className="truncate max-w-[100px]">{mat.name}</span>
                        </span>
                      ))
                    ) : (
                      <span className="text-slate-500 italic">No solid layers in zone</span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-slate-400">Share:</span>
                    {[5, 15, 25, 40].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => handleUpdateCustomZoneShare(selectedBand.index, preset)}
                        className={`px-1.5 py-0.5 rounded font-mono border transition-colors ${
                          Math.abs(selectedBand.visualPct - preset) < 0.75
                            ? 'bg-cyan-600/35 border-cyan-400 text-cyan-200'
                            : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-50'
                        }`}
                      >
                        {preset}%
                      </button>
                    ))}
                    <div className="inline-flex items-center gap-0.5">
                      <BufferedNumberInput
                        value={selectedBand.visualPct}
                        min={1}
                        max={96}
                        decimals={1}
                        ariaLabel={`Zone ${selectedBand.index + 1} viewport share percent`}
                        onCommit={(v) => handleUpdateCustomZoneShare(selectedBand.index, v)}
                        className="w-12 px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700 text-slate-50 font-mono text-[10px] text-right focus:outline-none focus:border-cyan-400"
                      />
                      <span className="font-mono text-slate-400 text-[10px]">%</span>
                    </div>
                    <span className="text-slate-600 hidden sm:inline">|</span>
                    <div className="inline-flex items-center gap-0.5">
                      <span className="text-slate-400 mr-0.5">Gain:</span>
                      <BufferedNumberInput
                        value={selectedUserGain}
                        min={MIN_CUSTOM_Z_GAIN}
                        max={MAX_CUSTOM_Z_GAIN}
                        decimals={3}
                        ariaLabel={`Zone ${selectedBand.index + 1} gain factor`}
                        onCommit={(v) => handleUpdateCustomZoneGain(selectedBand.index, v)}
                        className="w-16 px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700 text-slate-50 font-mono text-[10px] text-right focus:outline-none focus:border-sky-400"
                      />
                      <span className="font-mono text-slate-400 text-[10px]">×</span>
                    </div>
                  </div>
                  {adjacentBpIdx !== null && (
                    <button
                      type="button"
                      onClick={() => handleRemoveCustomBreakpoint(adjacentBpIdx)}
                      className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-800 hover:bg-rose-950/60 border border-slate-700 hover:border-rose-500/50 text-slate-300 hover:text-rose-200 transition-colors whitespace-nowrap shrink-0"
                      title={
                        selectedBand.index > 0
                          ? 'Remove lower break line & merge with zone below'
                          : 'Remove upper break line & merge with zone above'
                      }
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Remove Break</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedCustomZoneIdx(null)}
                    className="p-0.5 rounded text-slate-400 hover:text-slate-50 hover:bg-slate-800"
                    title="Clear zone selection"
                    aria-label="Clear zone selection"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>
          );
        })()}

      {/* Main SVG Cross-Section Viewport + Optional Stack Thickness Drawer */}
      <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden">
      <div
        ref={containerRef}
        onWheel={handleWheel}
        style={{ backgroundColor: canvasBgColor }}
        className={`relative isolate flex-1 min-h-0 min-w-0 overflow-hidden touch-none ${
          regionZoomMode
            ? ctrlKeyDown
              ? 'cursor-zoom-out'
              : 'cursor-zoom-in'
            : draggingReleaseRegion
            ? draggingReleaseRegion.mode === 'move'
              ? 'cursor-grabbing'
              : draggingReleaseRegion.mode === 'w' || draggingReleaseRegion.mode === 'e'
              ? 'cursor-ew-resize'
              : draggingReleaseRegion.mode === 'n' || draggingReleaseRegion.mode === 's'
              ? 'cursor-ns-resize'
              : draggingReleaseRegion.mode === 'nw' || draggingReleaseRegion.mode === 'se'
              ? 'cursor-nwse-resize'
              : 'cursor-nesw-resize'
            : draggingBreakpointIdx !== null || hoveredBreakpointIdx !== null
            ? 'cursor-ns-resize'
            : draggingMeasureLabel !== null
            ? 'cursor-grabbing'
            : draggingProbeId
            ? 'cursor-ew-resize'
            : piecewiseMode === 'custom' && customZEditing && customZTool === 'insert-break'
            ? 'cursor-row-resize'
            : piecewiseMode === 'custom' && customZEditing && customZTool === 'select-zone'
            ? 'cursor-pointer'
            : pickReleaseMode || pickRefPlaneMode || measureMode || stackProbeMode
            ? 'cursor-crosshair'
            : isPanning
            ? 'cursor-grabbing'
            : 'cursor-grab'
        }`}
      >
        <svg
          ref={svgRef}
          viewBox={`${-PAN_BLEED_PX} ${-PAN_BLEED_PX} ${svgWidth + PAN_BLEED_PX * 2} ${svgHeight + PAN_BLEED_PX * 2}`}
          className="block touch-none"
          style={{
            position: 'absolute',
            left: `-${PAN_BLEED_PX}px`,
            top: `-${PAN_BLEED_PX}px`,
            width: `${svgWidth + PAN_BLEED_PX * 2}px`,
            height: `${svgHeight + PAN_BLEED_PX * 2}px`,
            transformOrigin: `${PAN_BLEED_PX}px ${PAN_BLEED_PX}px`,
            touchAction: 'none',
            willChange: isPanning || isZooming ? 'transform' : undefined,
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={() => {
            if (pointerMoveRafRef.current !== null) {
              window.cancelAnimationFrame(pointerMoveRafRef.current);
              pointerMoveRafRef.current = null;
            }
            latestPointerClientRef.current = null;
            setHoverSvgPos(null);
            setHoverWorldPos(null);
            setHoveredBreakpointIdx(null);
            if (customZTool === 'select-zone') {
              setHoveredCustomZoneIdx(null);
            }
          }}
        >
          <SvgPatterns materials={materials} rasterize={zoom <= 4 || isZooming} />

          {/* Master Transform Group (Pan & Zoom) */}
          <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
            {/* Grid background */}
            {showAxesAndLabels && (
              <g opacity="0.15">
                {/* Adaptive vertical grid lines */}
                {xTicksNm.map((xNm, i) => {
                  const pt = toScreen(xNm, 0);
                  const datumY = toScreen(0, rawMinY).y;
                  return (
                    <line
                      key={`vgrid_${i}`}
                      x1={pt.x}
                      y1={toScreen(0, rawMaxY).y - 40}
                      x2={pt.x}
                      y2={datumY + 25}
                      stroke={canvasGridStroke}
                      strokeWidth="1"
                      strokeDasharray="3 3"
                    />
                  );
                })}
              </g>
            )}

            {/* Simulated Material Polygons (memoized path strings & group) */}
            <WaferLayersGroup
              items={waferPolygonPaths}
              renderMode={renderMode}
              showOutlines={showOutlines}
              pickReleaseMode={pickReleaseMode}
              isInteracting={isPanning || isZooming}
              onHoverPolygon={handleHoverPolygon}
            />
            {hoveredPolygon && (() => {
              const hoveredPathStr = waferPolygonPathById.get(hoveredPolygon.id);
              if (!hoveredPathStr) return null;
              return (
                <path
                  d={hoveredPathStr}
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth={2.5}
                  pointerEvents="none"
                />
              );
            })()}

            {/* Pre-Release Sacrificial Ghost Pockets (clickable to protect / keep unetched) */}
            {pickReleaseMode && pickableGhostPaths.length > 0 && (
              <GhostLayersGroup
                items={pickableGhostPaths}
                hoveredGhostId={hoveredGhostPolygon?.id}
                onHoverGhostPolygon={handleHoverGhostPolygon}
              />
            )}

            {/* Protected (Non-Etched) Keep Region Overlays */}
            {activeReleaseConfig &&
              activeReleaseConfig.releaseScope === 'regions' &&
              activeReleaseConfig.regions.length > 0 && (() => {
                const invZ = 1 / Math.max(0.12, zoom);
                const fullTopY = toScreen(0, rawMaxY).y - 14 * invZ;
                const fullBotY = toScreen(0, rawMinY).y + 6 * invZ;
                const canAdjustRegions =
                  Boolean(onUpdateReleaseRegion) &&
                  !regionZoomMode &&
                  !measureMode &&
                  !stackProbeMode &&
                  !(piecewiseMode === 'custom' && customZEditing);
                const edgeHitW = 9 * invZ;
                const hs = 6.5 * invZ;

                return (
                  <g id="sacrificial-release-regions" pointerEvents="none">
                    {activeReleaseConfig.regions.map((reg, rIdx) => {
                      const activeDrag =
                        draggingReleaseRegion?.regionId === reg.id ? draggingReleaseRegion : null;
                      const effXStart = activeDrag ? activeDrag.curXStart : reg.xStart;
                      const effXEnd = activeDrag ? activeDrag.curXEnd : reg.xEnd;
                      const effYMin = activeDrag ? activeDrag.curYMin : reg.yMin;
                      const effYMax = activeDrag ? activeDrag.curYMax : reg.yMax;

                      const xLo = Math.max(0, Math.min(waferWidth, Math.min(effXStart, effXEnd)));
                      const xHi = Math.max(0, Math.min(waferWidth, Math.max(effXStart, effXEnd)));
                      if (xHi - xLo < 1) return null;
                      const sx1 = toScreen(xLo, 0).x;
                      const sx2 = toScreen(xHi, 0).x;
                      const hasZBand = effYMin !== undefined && effYMax !== undefined;
                      const yLoWorld = hasZBand ? Math.min(effYMin!, effYMax!) : rawMinY;
                      const yHiWorld = hasZBand ? Math.max(effYMin!, effYMax!) : rawMaxY;
                      const yTopPx = hasZBand ? toScreen(0, yHiWorld).y : fullTopY;
                      const yBotPx = hasZBand ? toScreen(0, yLoWorld).y : fullBotY;
                      const boxTop = Math.min(yTopPx, yBotPx);
                      const boxBot = Math.max(yTopPx, yBotPx);
                      const boxH = Math.max(8 * invZ, boxBot - boxTop);
                      const boxW = Math.max(2 * invZ, sx2 - sx1);
                      const midX = (sx1 + sx2) * 0.5;
                      const midY = (boxTop + boxBot) * 0.5;
                      const isActive =
                        Boolean(activeDrag) || hoveredReleaseRegionId === reg.id;
                      const badgeW = 28 * invZ;
                      const badgeH = 14 * invZ;
                      const badgeY = boxTop - badgeH - 7 * invZ;
                      const showQuickActions =
                        canAdjustRegions && (isActive || pickReleaseMode);

                      return (
                        <g
                          key={reg.id}
                          onPointerEnter={
                            canAdjustRegions
                              ? () => setHoveredReleaseRegionId(reg.id)
                              : undefined
                          }
                          onPointerLeave={
                            canAdjustRegions
                              ? () =>
                                  setHoveredReleaseRegionId((prev) =>
                                    prev === reg.id ? null : prev
                                  )
                              : undefined
                          }
                        >
                          <rect
                            x={sx1}
                            y={boxTop}
                            width={boxW}
                            height={boxH}
                            fill="#10b981"
                            fillOpacity={isActive ? 0.2 : pickReleaseMode ? 0.14 : 0.07}
                            stroke={isActive ? '#34d399' : '#10b981'}
                            strokeWidth={(isActive ? 1.8 : 1.3) * invZ}
                            strokeDasharray={`${5 * invZ} ${3 * invZ}`}
                            pointerEvents="none"
                          />

                          {/* Interactive Edge Hit Targets (X and Z resize) */}
                          {canAdjustRegions && (
                            <>
                              {/* Left edge (X Start) */}
                              <line
                                x1={sx1}
                                y1={boxTop}
                                x2={sx1}
                                y2={boxBot}
                                stroke="transparent"
                                strokeWidth={edgeHitW}
                                pointerEvents="stroke"
                                style={{ cursor: 'ew-resize' }}
                                onPointerDown={(e) => startReleaseRegionDrag(e, reg, 'w')}
                              />
                              {/* Right edge (X End) */}
                              <line
                                x1={sx2}
                                y1={boxTop}
                                x2={sx2}
                                y2={boxBot}
                                stroke="transparent"
                                strokeWidth={edgeHitW}
                                pointerEvents="stroke"
                                style={{ cursor: 'ew-resize' }}
                                onPointerDown={(e) => startReleaseRegionDrag(e, reg, 'e')}
                              />
                              {/* Top edge (Z Max) */}
                              <line
                                x1={sx1}
                                y1={boxTop}
                                x2={sx2}
                                y2={boxTop}
                                stroke="transparent"
                                strokeWidth={edgeHitW}
                                pointerEvents="stroke"
                                style={{ cursor: 'ns-resize' }}
                                onPointerDown={(e) => startReleaseRegionDrag(e, reg, 'n')}
                              />
                              {/* Bottom edge (Z Min) */}
                              <line
                                x1={sx1}
                                y1={boxBot}
                                x2={sx2}
                                y2={boxBot}
                                stroke="transparent"
                                strokeWidth={edgeHitW}
                                pointerEvents="stroke"
                                style={{ cursor: 'ns-resize' }}
                                onPointerDown={(e) => startReleaseRegionDrag(e, reg, 's')}
                              />

                              {/* 4 Edge Midpoint Handles (W, E = emerald X; N, S = cyan Z) */}
                              <rect
                                x={sx1 - hs * 0.5}
                                y={midY - hs * 0.5}
                                width={hs}
                                height={hs}
                                rx={1.5 * invZ}
                                fill="#34d399"
                                stroke="#064e3b"
                                strokeWidth={1 * invZ}
                                pointerEvents="all"
                                style={{ cursor: 'ew-resize' }}
                                onPointerDown={(e) => startReleaseRegionDrag(e, reg, 'w')}
                              />
                              <rect
                                x={sx2 - hs * 0.5}
                                y={midY - hs * 0.5}
                                width={hs}
                                height={hs}
                                rx={1.5 * invZ}
                                fill="#34d399"
                                stroke="#064e3b"
                                strokeWidth={1 * invZ}
                                pointerEvents="all"
                                style={{ cursor: 'ew-resize' }}
                                onPointerDown={(e) => startReleaseRegionDrag(e, reg, 'e')}
                              />
                              <rect
                                x={midX - hs * 0.5}
                                y={boxTop - hs * 0.5}
                                width={hs}
                                height={hs}
                                rx={1.5 * invZ}
                                fill={hasZBand ? '#22d3ee' : '#0f172a'}
                                stroke="#22d3ee"
                                strokeWidth={1.2 * invZ}
                                pointerEvents="all"
                                style={{ cursor: 'ns-resize' }}
                                onPointerDown={(e) => startReleaseRegionDrag(e, reg, 'n')}
                              >
                                <title>
                                  {hasZBand
                                    ? 'Drag to adjust upper Z limit'
                                    : 'Drag down to set upper Z limit'}
                                </title>
                              </rect>
                              <rect
                                x={midX - hs * 0.5}
                                y={boxBot - hs * 0.5}
                                width={hs}
                                height={hs}
                                rx={1.5 * invZ}
                                fill={hasZBand ? '#22d3ee' : '#0f172a'}
                                stroke="#22d3ee"
                                strokeWidth={1.2 * invZ}
                                pointerEvents="all"
                                style={{ cursor: 'ns-resize' }}
                                onPointerDown={(e) => startReleaseRegionDrag(e, reg, 's')}
                              >
                                <title>
                                  {hasZBand
                                    ? 'Drag to adjust lower Z limit'
                                    : 'Drag up to set lower Z limit'}
                                </title>
                              </rect>

                              {/* 4 Corner Handles */}
                              {(
                                [
                                  { mode: 'nw', cx: sx1, cy: boxTop, cursor: 'nwse-resize' },
                                  { mode: 'ne', cx: sx2, cy: boxTop, cursor: 'nesw-resize' },
                                  { mode: 'sw', cx: sx1, cy: boxBot, cursor: 'nesw-resize' },
                                  { mode: 'se', cx: sx2, cy: boxBot, cursor: 'nwse-resize' },
                                ] as const
                              ).map((h) => (
                                <rect
                                  key={h.mode}
                                  x={h.cx - hs * 0.5}
                                  y={h.cy - hs * 0.5}
                                  width={hs}
                                  height={hs}
                                  rx={1.5 * invZ}
                                  fill="#a7f3d0"
                                  stroke="#064e3b"
                                  strokeWidth={1 * invZ}
                                  pointerEvents="all"
                                  style={{ cursor: h.cursor }}
                                  onPointerDown={(e) => startReleaseRegionDrag(e, reg, h.mode)}
                                />
                              ))}
                            </>
                          )}

                          {/* K-Region Badge (also acts as Move handle) */}
                          <g
                            pointerEvents={canAdjustRegions ? 'all' : 'none'}
                            style={
                              canAdjustRegions
                                ? { cursor: activeDrag?.mode === 'move' ? 'grabbing' : 'grab' }
                                : undefined
                            }
                            onPointerDown={
                              canAdjustRegions
                                ? (e) => startReleaseRegionDrag(e, reg, 'move')
                                : undefined
                            }
                          >
                            <rect
                              x={midX - badgeW / 2}
                              y={badgeY}
                              width={badgeW}
                              height={badgeH}
                              rx={3 * invZ}
                              fill={isActive ? '#047857' : '#064e3b'}
                              fillOpacity="0.96"
                              stroke={hasZBand ? '#22d3ee' : '#34d399'}
                              strokeWidth={1.1 * invZ}
                            />
                            <text
                              x={midX}
                              y={badgeY + badgeH - 4 * invZ}
                              fill="#a7f3d0"
                              fontSize={8.5 * invZ}
                              fontWeight="700"
                              fontFamily="JetBrains Mono, monospace"
                              textAnchor="middle"
                            >
                              K{rIdx + 1}
                            </text>
                          </g>

                          {/* Quick Canvas Actions: Reset Full Z & Delete */}
                          {showQuickActions && hasZBand && !activeDrag && (
                            <g
                              pointerEvents="all"
                              style={{ cursor: 'pointer' }}
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                onUpdateReleaseRegion?.(reg.id, {
                                  xStart: xLo,
                                  xEnd: xHi,
                                  yMin: undefined,
                                  yMax: undefined,
                                });
                              }}
                            >
                              <title>Reset to Full Z at this X range</title>
                              <rect
                                x={midX + badgeW / 2 + 3 * invZ}
                                y={badgeY}
                                width={30 * invZ}
                                height={badgeH}
                                rx={3 * invZ}
                                fill="#0f172a"
                                fillOpacity="0.95"
                                stroke="#22d3ee"
                                strokeWidth={0.9 * invZ}
                              />
                              <text
                                x={midX + badgeW / 2 + 18 * invZ}
                                y={badgeY + badgeH - 4 * invZ}
                                fill="#67e8f9"
                                fontSize={7.5 * invZ}
                                fontWeight="600"
                                fontFamily="JetBrains Mono, monospace"
                                textAnchor="middle"
                              >
                                Full Z
                              </text>
                            </g>
                          )}

                          {showQuickActions && onRemoveReleaseRegion && !activeDrag && (() => {
                            const delX =
                              midX +
                              badgeW / 2 +
                              (hasZBand ? 36 * invZ : 3 * invZ);
                            return (
                              <g
                                pointerEvents="all"
                                style={{ cursor: 'pointer' }}
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onRemoveReleaseRegion(reg.id);
                                }}
                              >
                                <title>Remove kept region K{rIdx + 1}</title>
                                <rect
                                  x={delX}
                                  y={badgeY}
                                  width={14 * invZ}
                                  height={badgeH}
                                  rx={3 * invZ}
                                  fill="#0f172a"
                                  fillOpacity="0.95"
                                  stroke="#fb7185"
                                  strokeWidth={0.9 * invZ}
                                />
                                <text
                                  x={delX + 7 * invZ}
                                  y={badgeY + badgeH - 3.5 * invZ}
                                  fill="#fda4af"
                                  fontSize={9 * invZ}
                                  fontWeight="700"
                                  fontFamily="JetBrains Mono, monospace"
                                  textAnchor="middle"
                                >
                                  ×
                                </text>
                              </g>
                            );
                          })()}

                          {/* Live X/Z coordinate readout while dragging */}
                          {activeDrag && (() => {
                            const labelText = hasZBand
                              ? `X: ${(xLo / 1000).toFixed(2)}–${(xHi / 1000).toFixed(2)} µm · Z: ${(yLoWorld / 1000).toFixed(3)}–${(yHiWorld / 1000).toFixed(3)} µm`
                              : `X: ${(xLo / 1000).toFixed(2)}–${(xHi / 1000).toFixed(2)} µm · Full Z`;
                            const pillW = Math.max(130, labelText.length * 5.6 + 14) * invZ;
                            const pillH = 15 * invZ;
                            return (
                              <g pointerEvents="none">
                                <rect
                                  x={midX - pillW * 0.5}
                                  y={boxBot + 8 * invZ}
                                  width={pillW}
                                  height={pillH}
                                  rx={3 * invZ}
                                  fill="#022c22"
                                  fillOpacity="0.96"
                                  stroke="#34d399"
                                  strokeWidth={1 * invZ}
                                />
                                <text
                                  x={midX}
                                  y={boxBot + 8 * invZ + pillH - 4.2 * invZ}
                                  fill="#a7f3d0"
                                  fontSize={8.5 * invZ}
                                  fontWeight="600"
                                  fontFamily="JetBrains Mono, monospace"
                                  textAnchor="middle"
                                >
                                  {labelText}
                                </text>
                              </g>
                            );
                          })()}
                        </g>
                      );
                    })}
                  </g>
                );
              })()}

            {/* Mounted Dicing Tape Ring Frame Brackets */}
            {mesh.mountedFrames && mesh.mountedFrames.length > 0 && (
              <g id="mounted-tape-frames" pointerEvents="none">
                {mesh.mountedFrames.map((frame, fIdx) => {
                  const leftX = toScreen(0, 0).x;
                  const rightX = toScreen(waferWidth, 0).x;
                  const yTopPx = toScreen(0, frame.yTop).y;
                  const yBotPx = toScreen(0, frame.yBottom).y;
                  const yMinPx = Math.min(yTopPx, yBotPx);
                  const yMaxPx = Math.max(yTopPx, yBotPx);
                  const clampH = Math.max(8, yMaxPx - yMinPx);
                  const extW = 24;
                  const jawW = 10;
                  const lip = 4;

                  return (
                    <g key={`tape_frame_${fIdx}_${frame.side}`}>
                      {/* Tape film extensions into ring frame */}
                      <rect
                        x={leftX - extW}
                        y={yMinPx}
                        width={extW}
                        height={clampH}
                        fill="#0284c7"
                        fillOpacity="0.65"
                        stroke="#38bdf8"
                        strokeWidth="1"
                      />
                      <rect
                        x={rightX}
                        y={yMinPx}
                        width={extW}
                        height={clampH}
                        fill="#0284c7"
                        fillOpacity="0.65"
                        stroke="#38bdf8"
                        strokeWidth="1"
                      />

                      {/* Left stainless steel ring frame clamp */}
                      <rect
                        x={leftX - extW - jawW}
                        y={yMinPx - lip}
                        width={jawW + 6}
                        height={clampH + lip * 2}
                        rx="2"
                        fill="#475569"
                        stroke="#94a3b8"
                        strokeWidth="1.2"
                      />
                      <line
                        x1={leftX - extW - jawW + 3}
                        y1={yMinPx - lip + 3}
                        x2={leftX - extW - jawW + 3}
                        y2={yMaxPx + lip - 3}
                        stroke="#cbd5e1"
                        strokeWidth="1"
                      />

                      {/* Right stainless steel ring frame clamp */}
                      <rect
                        x={rightX + extW - 6}
                        y={yMinPx - lip}
                        width={jawW + 6}
                        height={clampH + lip * 2}
                        rx="2"
                        fill="#475569"
                        stroke="#94a3b8"
                        strokeWidth="1.2"
                      />
                      <line
                        x1={rightX + extW + jawW - 3}
                        y1={yMinPx - lip + 3}
                        x2={rightX + extW + jawW - 3}
                        y2={yMaxPx + lip - 3}
                        stroke="#cbd5e1"
                        strokeWidth="1"
                      />

                      {showAxesAndLabels && (
                        <text
                          x={rightX + extW + jawW + 5}
                          y={(yMinPx + yMaxPx) / 2 + 3}
                          fill="#38bdf8"
                          fontSize="8.5"
                          fontWeight="600"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          FRAME
                        </text>
                      )}
                    </g>
                  );
                })}
              </g>
            )}

            {/* Wafer X Axis & Coordinates */}
            {showAxesAndLabels && (
              <g id="wafer-axes">
                {/* Bottom datum line */}
                {(() => {
                  const datumY = toScreen(0, rawMinY).y;
                  return (
                    <>
                      <line
                        x1={effectivePaddingX}
                        y1={datumY}
                        x2={effectivePaddingX + waferScreenSpan}
                        y2={datumY}
                        stroke={canvasAxisLineStroke}
                        strokeWidth="1.5"
                      />

                      {/* Ticks along X */}
                      {xTicksNm.map((xNm, i) => {
                        const pt = toScreen(xNm, 0);
                        const isEdgeCompact = effectivePaddingX < 36;
                        const textAnchor = isEdgeCompact
                          ? i === 0
                            ? 'start'
                            : i === xTicksNm.length - 1
                            ? 'end'
                            : 'middle'
                          : 'middle';
                        return (
                          <g key={`xtick_${i}`} transform={`translate(${pt.x}, ${datumY})`}>
                            <line y1="0" y2="6" stroke={canvasAxisLineStroke} strokeWidth="1" />
                            <text
                              y="18"
                              textAnchor={textAnchor}
                              fill={canvasAxisTextFill}
                              fontSize="9.5"
                              fontFamily="JetBrains Mono, monospace"
                            >
                              {formatXTickLabel(xNm)}
                            </text>
                          </g>
                        );
                      })}

                      {/* Wafer Orientation Markers (Frontside +Z / Backside -Z) */}
                      <text
                        x={effectivePaddingX}
                        y={toScreen(0, boundMaxY).y - 10}
                        fill={
                          activeStepSide === 'front' || !activeStepSide
                            ? isLightCanvas ? '#0284c7' : '#38bdf8'
                            : activeStepSide === 'both'
                            ? isLightCanvas ? '#059669' : '#34d399'
                            : canvasMarkerIdleFill
                        }
                        fontSize="9.5"
                        fontWeight="600"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        ▲ FRONTSIDE (+Z)
                      </text>
                      <text
                        x={effectivePaddingX}
                        y={datumY + 34}
                        fill={
                          activeStepSide === 'back'
                            ? isLightCanvas ? '#d97706' : '#fbbf24'
                            : activeStepSide === 'both'
                            ? isLightCanvas ? '#059669' : '#34d399'
                            : canvasMarkerIdleFill
                        }
                        fontSize="9.5"
                        fontWeight="600"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        ▼ BACKSIDE (-Z)
                      </text>

                      {/* Shared Y-Axis Lock Envelope & Elevation Spine (when linear Z is active) */}
                      {useSharedYScale && (() => {
                        const invZ = Math.min(1.4, Math.max(0.45, 1 / Math.max(0.25, zoom)));
                        const hasFrames = (mesh.mountedFrames?.length ?? 0) > 0;
                        const spineX = effectivePaddingX - (hasFrames ? 42 : 12) * invZ;
                        const topY = toScreen(0, rawMaxY).y;
                        const botY = toScreen(0, rawMinY).y;
                        const curTopY = toScreen(0, boundMaxY).y;
                        const hasHeadroom = rawMaxY - boundMaxY > 25;
                        const hasFloorroom = boundMinY - rawMinY > 25;

                        return (
                          <g id="shared-y-lock-guides" pointerEvents="none">
                            {hasHeadroom && (
                              <>
                                <line
                                  x1={effectivePaddingX}
                                  y1={topY}
                                  x2={effectivePaddingX + waferScreenSpan}
                                  y2={topY}
                                  stroke="#fbbf24"
                                  strokeOpacity="0.45"
                                  strokeWidth={1.1 * invZ}
                                  strokeDasharray={`${5 * invZ} ${4 * invZ}`}
                                />
                                <text
                                  x={effectivePaddingX + waferScreenSpan}
                                  y={topY - 6 * invZ}
                                  textAnchor="end"
                                  fill="#fbbf24"
                                  fillOpacity="0.85"
                                  fontSize={8.5 * invZ}
                                  fontWeight="600"
                                  fontFamily="JetBrains Mono, monospace"
                                >
                                  Y-LOCK PEAK: {formatThickness(rawMaxY - rawMinY, thicknessUnit)}
                                </text>
                              </>
                            )}
                            {hasFloorroom && (
                              <line
                                x1={effectivePaddingX}
                                y1={botY}
                                x2={effectivePaddingX + waferScreenSpan}
                                y2={botY}
                                stroke="#fbbf24"
                                strokeOpacity="0.38"
                                strokeWidth={1.1 * invZ}
                                strokeDasharray={`${5 * invZ} ${4 * invZ}`}
                              />
                            )}
                            {!zTransform.isActive && (
                              <>
                                <line
                                  x1={spineX}
                                  y1={topY}
                                  x2={spineX}
                                  y2={botY}
                                  stroke="#fbbf24"
                                  strokeOpacity="0.55"
                                  strokeWidth={1.4 * invZ}
                                />
                                <line
                                  x1={spineX - 4 * invZ}
                                  y1={topY}
                                  x2={spineX + 4 * invZ}
                                  y2={topY}
                                  stroke="#fbbf24"
                                  strokeWidth={1.2 * invZ}
                                />
                                <text
                                  x={spineX - 7 * invZ}
                                  y={topY + 3 * invZ}
                                  textAnchor="end"
                                  fill="#fcd34d"
                                  fontSize={8.5 * invZ}
                                  fontFamily="JetBrains Mono, monospace"
                                >
                                  {formatThickness(rawMaxY - rawMinY, thicknessUnit)}
                                </text>
                                <line
                                  x1={spineX - 4 * invZ}
                                  y1={botY}
                                  x2={spineX + 4 * invZ}
                                  y2={botY}
                                  stroke="#fbbf24"
                                  strokeWidth={1.2 * invZ}
                                />
                                <text
                                  x={spineX - 7 * invZ}
                                  y={botY + 3 * invZ}
                                  textAnchor="end"
                                  fill="#fcd34d"
                                  fontSize={8.5 * invZ}
                                  fontFamily="JetBrains Mono, monospace"
                                >
                                  0
                                </text>
                                {hasHeadroom && botY - curTopY >= 14 * invZ && curTopY - topY >= 14 * invZ && (
                                  <>
                                    <line
                                      x1={spineX - 3.5 * invZ}
                                      y1={curTopY}
                                      x2={spineX + 3.5 * invZ}
                                      y2={curTopY}
                                      stroke="#38bdf8"
                                      strokeWidth={1.2 * invZ}
                                    />
                                    <text
                                      x={spineX - 7 * invZ}
                                      y={curTopY + 3 * invZ}
                                      textAnchor="end"
                                      fill="#7dd3fc"
                                      fontSize={8 * invZ}
                                      fontFamily="JetBrains Mono, monospace"
                                    >
                                      {formatThickness(boundMaxY - rawMinY, thicknessUnit)}
                                    </text>
                                  </>
                                )}
                              </>
                            )}
                          </g>
                        );
                      })()}

                      {/* Piecewise Z-Axis Elevation Spine, Break Zigzags & Local Scale Badges */}
                      {(zTransform.isActive || piecewiseMode === 'custom') && (() => {
                        const invZ = Math.min(1.4, Math.max(0.45, 1 / Math.max(0.25, zoom)));
                        const hasFrames = (mesh.mountedFrames?.length ?? 0) > 0;
                        const spineX = effectivePaddingX - (hasFrames ? 42 : 12) * invZ;
                        const topY = toScreen(0, rawMaxY).y;
                        const botY = toScreen(0, rawMinY).y;
                        const activeBpIdx = draggingBreakpointIdx ?? hoveredBreakpointIdx;

                        return (
                          <g id="piecewise-z-axis">
                            {/* Dashed horizontal regime boundary lines across wafer */}
                            {zTransform.breakpoints.map((bp, idx) => {
                              const bpY = toScreen(0, bp).y;
                              const isBeingDragged =
                                draggingBreakpointIdx === idx && draggedBreakpointPreviewNm !== null;
                              const isHighlighted = activeBpIdx === idx;
                              const isCustom = piecewiseMode === 'custom';
                              return (
                                <g key={`pw_bp_${idx}`} pointerEvents="none">
                                  <line
                                    x1={spineX}
                                    y1={bpY}
                                    x2={effectivePaddingX + waferScreenSpan}
                                    y2={bpY}
                                    stroke={isHighlighted ? '#fbbf24' : '#38bdf8'}
                                    strokeOpacity={
                                      isBeingDragged ? 0.35 : isHighlighted ? 0.9 : isCustom ? 0.48 : 0.28
                                    }
                                    strokeWidth={(isHighlighted && !isBeingDragged ? 1.8 : 1.05) * invZ}
                                    strokeDasharray={`${5 * invZ} ${4 * invZ}`}
                                  />
                                  {/* Break zig-zag glyph on Z spine */}
                                  <path
                                    d={`M ${spineX - 4 * invZ} ${bpY + 2.5 * invZ} L ${spineX + 4 * invZ} ${bpY + 0.5 * invZ} M ${spineX - 4 * invZ} ${bpY - 0.5 * invZ} L ${spineX + 4 * invZ} ${bpY - 2.5 * invZ}`}
                                    stroke={isHighlighted ? '#fbbf24' : '#38bdf8'}
                                    strokeOpacity={isBeingDragged ? 0.4 : 1}
                                    strokeWidth={(isHighlighted && !isBeingDragged ? 1.9 : 1.3) * invZ}
                                    fill="none"
                                  />
                                  {!isBeingDragged && (
                                    <text
                                      x={spineX - 7 * invZ}
                                      y={bpY + 3 * invZ}
                                      textAnchor="end"
                                      fill={isHighlighted ? '#fde68a' : '#7dd3fc'}
                                      fontSize={8.5 * invZ}
                                      fontWeight={isHighlighted ? '700' : '400'}
                                      fontFamily="JetBrains Mono, monospace"
                                    >
                                      {formatThickness(bp - rawMinY, thicknessUnit)}
                                    </text>
                                  )}
                                </g>
                              );
                            })}

                            {/* Deferred drag preview line (committed on pointer release) */}
                            {draggingBreakpointIdx !== null && draggedBreakpointPreviewNm !== null && (() => {
                              const previewY = toScreen(0, draggedBreakpointPreviewNm).y;
                              const labelText = formatThickness(
                                draggedBreakpointPreviewNm - rawMinY,
                                thicknessUnit
                              );
                              const pillW = Math.max(42, labelText.length * 6 + 10) * invZ;
                              const pillH = 14 * invZ;
                              return (
                                <g pointerEvents="none">
                                  <line
                                    x1={spineX}
                                    y1={previewY}
                                    x2={effectivePaddingX + waferScreenSpan}
                                    y2={previewY}
                                    stroke="#fbbf24"
                                    strokeOpacity={0.95}
                                    strokeWidth={2 * invZ}
                                    strokeDasharray={`${6 * invZ} ${3 * invZ}`}
                                  />
                                  <path
                                    d={`M ${spineX - 4 * invZ} ${previewY + 2.5 * invZ} L ${spineX + 4 * invZ} ${previewY + 0.5 * invZ} M ${spineX - 4 * invZ} ${previewY - 0.5 * invZ} L ${spineX + 4 * invZ} ${previewY - 2.5 * invZ}`}
                                    stroke="#fbbf24"
                                    strokeWidth={2 * invZ}
                                    fill="none"
                                  />
                                  <rect
                                    x={spineX - 6 * invZ - pillW}
                                    y={previewY - pillH / 2}
                                    width={pillW}
                                    height={pillH}
                                    rx={3 * invZ}
                                    fill="#0f172a"
                                    fillOpacity={0.95}
                                    stroke="#fbbf24"
                                    strokeWidth={1.1 * invZ}
                                  />
                                  <text
                                    x={spineX - 6 * invZ - pillW / 2}
                                    y={previewY + 3 * invZ}
                                    textAnchor="middle"
                                    fill="#fde68a"
                                    fontSize={8.5 * invZ}
                                    fontWeight="700"
                                    fontFamily="JetBrains Mono, monospace"
                                  >
                                    {labelText}
                                  </text>
                                </g>
                              );
                            })()}

                            {/* Top & Bottom spine end ticks */}
                            <line
                              x1={spineX - 4 * invZ}
                              y1={topY}
                              x2={spineX + 4 * invZ}
                              y2={topY}
                              stroke="#94a3b8"
                              strokeWidth={1.2 * invZ}
                              pointerEvents="none"
                            />
                            <text
                              x={spineX - 7 * invZ}
                              y={topY + 3 * invZ}
                              textAnchor="end"
                              fill="#94a3b8"
                              fontSize={8.5 * invZ}
                              fontFamily="JetBrains Mono, monospace"
                              pointerEvents="none"
                            >
                              {formatThickness(rawMaxY - rawMinY, thicknessUnit)}
                            </text>
                            <line
                              x1={spineX - 4 * invZ}
                              y1={botY}
                              x2={spineX + 4 * invZ}
                              y2={botY}
                              stroke="#94a3b8"
                              strokeWidth={1.2 * invZ}
                              pointerEvents="none"
                            />
                            <text
                              x={spineX - 7 * invZ}
                              y={botY + 3 * invZ}
                              textAnchor="end"
                              fill="#94a3b8"
                              fontSize={8.5 * invZ}
                              fontFamily="JetBrains Mono, monospace"
                              pointerEvents="none"
                            >
                              0
                            </text>

                            {/* Vertical band segments + local Z gain badges */}
                            {zTransform.bands.map((band) => {
                              const yTopPx = toScreen(0, band.yMax).y;
                              const yBotPx = toScreen(0, band.yMin).y;
                              const gap = 3 * invZ;
                              const segTop = yTopPx + (band.yMax < rawMaxY ? gap : 0);
                              const segBot = yBotPx - (band.yMin > rawMinY ? gap : 0);
                              const segH = Math.abs(segBot - segTop);
                              const isExpanded = band.localGain > 1.15;
                              const isCompressed = band.localGain < 0.85;
                              const isSelected = selectedCustomZoneIdx === band.index;
                              const isHovered = hoveredCustomZoneIdx === band.index;
                              const col =
                                isSelected || isHovered
                                  ? '#22d3ee'
                                  : isExpanded
                                  ? '#22d3ee'
                                  : isCompressed
                                  ? '#f59e0b'
                                  : '#64748b';
                              const midY = (segTop + segBot) * 0.5;

                              const isCustomInteractive = piecewiseMode === 'custom' && customZEditing;

                              return (
                                <g
                                  key={`pw_spine_${band.id}`}
                                  style={isCustomInteractive ? { cursor: 'pointer' } : undefined}
                                  pointerEvents={isCustomInteractive ? 'auto' : 'none'}
                                  onPointerEnter={() => {
                                    if (isCustomInteractive) {
                                      setHoveredCustomZoneIdx(band.index);
                                    }
                                  }}
                                  onPointerLeave={() => {
                                    if (isCustomInteractive) {
                                      setHoveredCustomZoneIdx((prev) =>
                                        prev === band.index ? null : prev
                                      );
                                    }
                                  }}
                                  onPointerDown={(e) => {
                                    if (isCustomInteractive) {
                                      e.stopPropagation();
                                      setSelectedCustomZoneIdx((prev) =>
                                        prev === band.index ? null : band.index
                                      );
                                    }
                                  }}
                                >
                                  {isCustomInteractive && segBot > segTop && (
                                    <rect
                                      x={spineX - 24 * invZ}
                                      y={segTop}
                                      width={32 * invZ}
                                      height={segBot - segTop}
                                      fill="transparent"
                                    />
                                  )}
                                  {segBot > segTop && (
                                    <line
                                      x1={spineX}
                                      y1={segTop}
                                      x2={spineX}
                                      y2={segBot}
                                      stroke={col}
                                      strokeWidth={(isSelected || isHovered ? 3.2 : 2) * invZ}
                                    />
                                  )}
                                  {segH >= 16 * invZ && (
                                    <text
                                      x={spineX - 7 * invZ}
                                      y={midY + 3 * invZ}
                                      textAnchor="end"
                                      fill={col}
                                      fontSize={8 * invZ}
                                      fontWeight={isSelected || isHovered ? '700' : '600'}
                                      fontFamily="JetBrains Mono, monospace"
                                    >
                                      {formatLocalGain(band.localGain)}
                                    </text>
                                  )}
                                </g>
                              );
                            })}
                          </g>
                        );
                      })()}

                      {/* Highlighted Piecewise Z Zone Spotlight & Impacted Materials Callout */}
                      {(() => {
                        const activeZoneIdx =
                          hoveredCustomZoneIdx !== null
                            ? hoveredCustomZoneIdx
                            : selectedCustomZoneIdx;
                        if (activeZoneIdx === null) return null;
                        const band = zTransform.bands.find((b) => b.index === activeZoneIdx);
                        if (!band) return null;

                        const invZ = 1 / Math.max(0.12, zoom);
                        const bandTopY = toScreen(0, band.yMax).y;
                        const bandBotY = toScreen(0, band.yMin).y;
                        const outerTopY = toScreen(0, rawMaxY).y;
                        const outerBotY = toScreen(0, rawMinY).y;
                        const leftX = effectivePaddingX;
                        const rightX = effectivePaddingX + waferScreenSpan;
                        const bandH = Math.max(2 * invZ, bandBotY - bandTopY);

                        const bandMats = getMaterialsInZBand(
                          polygons,
                          materials,
                          band.yMin,
                          band.yMax
                        );
                        const headerLabel = `Zone ${band.index + 1} · ${formatThickness(
                          band.worldSpan,
                          thicknessUnit
                        )} (${formatLocalGain(band.localGain)})`;
                        const shownMats = bandMats.slice(0, 4);
                        const extraMats = Math.max(0, bandMats.length - shownMats.length);
                        const matSummary =
                          shownMats.length > 0
                            ? `${shownMats.map((m) => m.name).join(', ')}${
                                extraMats > 0 ? ` +${extraMats}` : ''
                              }`
                            : 'No solid layers';
                        const pillW = Math.max(
                          156,
                          Math.max(headerLabel.length, matSummary.length + 4) * 5.8 + 20
                        ) * invZ;
                        const pillH = 31 * invZ;
                        const pillX = rightX - pillW - 6 * invZ;
                        const rawPillY =
                          bandH >= pillH + 10 * invZ
                            ? bandTopY + 5 * invZ
                            : Math.max(outerTopY - pillH - 4 * invZ, bandTopY - pillH - 4 * invZ);

                        return (
                          <g id="piecewise-zone-spotlight" pointerEvents="none">
                            {bandTopY > outerTopY && (
                              <rect
                                x={leftX}
                                y={outerTopY - 6 * invZ}
                                width={waferScreenSpan}
                                height={bandTopY - (outerTopY - 6 * invZ)}
                                fill="#060a12"
                                fillOpacity={0.55}
                              />
                            )}
                            {outerBotY > bandBotY && (
                              <rect
                                x={leftX}
                                y={bandBotY}
                                width={waferScreenSpan}
                                height={outerBotY + 6 * invZ - bandBotY}
                                fill="#060a12"
                                fillOpacity={0.55}
                              />
                            )}
                            <rect
                              x={leftX}
                              y={bandTopY}
                              width={waferScreenSpan}
                              height={bandH}
                              fill="#22d3ee"
                              fillOpacity={0.09}
                              stroke="#22d3ee"
                              strokeOpacity={0.85}
                              strokeWidth={1.3 * invZ}
                            />
                            <line
                              x1={leftX}
                              y1={bandTopY}
                              x2={leftX}
                              y2={bandBotY}
                              stroke="#22d3ee"
                              strokeWidth={2.6 * invZ}
                            />
                            <line
                              x1={rightX}
                              y1={bandTopY}
                              x2={rightX}
                              y2={bandBotY}
                              stroke="#22d3ee"
                              strokeWidth={2.6 * invZ}
                            />
                            {/* Zone & Impacted Materials Tag */}
                            <rect
                              x={pillX}
                              y={rawPillY}
                              width={pillW}
                              height={pillH}
                              rx={5 * invZ}
                              fill="#082f49"
                              fillOpacity={0.94}
                              stroke="#22d3ee"
                              strokeWidth={1.05 * invZ}
                            />
                            <text
                              x={pillX + 8 * invZ}
                              y={rawPillY + 12 * invZ}
                              fill="#ecfeff"
                              fontSize={9 * invZ}
                              fontWeight="700"
                              fontFamily="JetBrains Mono, monospace"
                            >
                              {headerLabel}
                            </text>
                            {shownMats.map((m, mIdx) => (
                              <rect
                                key={`spot_mat_${m.id}`}
                                x={pillX + (8 + mIdx * 8.5) * invZ}
                                y={rawPillY + 18.5 * invZ}
                                width={6.5 * invZ}
                                height={6.5 * invZ}
                                rx={1.5 * invZ}
                                fill={m.color}
                                stroke="#0f172a"
                                strokeWidth={0.6 * invZ}
                              />
                            ))}
                            <text
                              x={pillX + (8 + (shownMats.length > 0 ? shownMats.length * 8.5 + 3 : 0)) * invZ}
                              y={rawPillY + 24.5 * invZ}
                              fill="#a5f3fc"
                              fontSize={8 * invZ}
                              fontWeight="500"
                              fontFamily="Inter, system-ui, sans-serif"
                            >
                              {matSummary}
                            </text>
                          </g>
                        );
                      })()}

                      {/* Live Horizontal Preview Laser when Inserting Custom Z Break Line */}
                      {piecewiseMode === 'custom' &&
                        customZEditing &&
                        customZTool === 'insert-break' &&
                        hoverSvgPos &&
                        (() => {
                          const invZ = 1 / Math.max(0.12, zoom);
                          const target = resolveBreakInsertionTarget(hoverSvgPos.y, shiftKeyDown);
                          const previewY = toScreen(0, target.yNm).y;
                          const color = !target.valid
                            ? '#fb7185'
                            : target.snapped
                            ? '#34d399'
                            : '#38bdf8';
                          const zOffsetLabel = `Z = ${formatThickness(
                            target.yNm - rawMinY,
                            thicknessUnit
                          )}${target.snapped ? ' · Snap' : ''}${
                            !target.valid ? ' · Too close' : ''
                          }`;
                          const badgeW = Math.max(96, zOffsetLabel.length * 5.8 + 14) * invZ;
                          const badgeH = 16 * invZ;
                          const badgeX = effectivePaddingX + waferScreenSpan - badgeW - 6 * invZ;

                          return (
                            <g id="piecewise-break-insert-preview" pointerEvents="none">
                              <line
                                x1={effectivePaddingX - 18 * invZ}
                                y1={previewY}
                                x2={effectivePaddingX + waferScreenSpan}
                                y2={previewY}
                                stroke={color}
                                strokeWidth={1.6 * invZ}
                                strokeDasharray={`${5 * invZ} ${3 * invZ}`}
                              />
                              <rect
                                x={badgeX}
                                y={previewY - badgeH - 3 * invZ}
                                width={badgeW}
                                height={badgeH}
                                rx={4 * invZ}
                                fill="#0f172a"
                                fillOpacity={0.94}
                                stroke={color}
                                strokeWidth={1 * invZ}
                              />
                              <text
                                x={badgeX + badgeW / 2}
                                y={previewY - 7 * invZ}
                                textAnchor="middle"
                                fill={color}
                                fontSize={8.5 * invZ}
                                fontWeight="600"
                                fontFamily="JetBrains Mono, monospace"
                              >
                                {zOffsetLabel}
                              </text>
                            </g>
                          );
                        })()}
                    </>
                  );
                })()}
              </g>
            )}

            {/* Global Substrate Alignment Marks */}
            {showAlignmentOverlay && alignmentMarks.length > 0 && (() => {
              const invZ = 1 / Math.max(0.12, zoom);
              const frontSubY = substrateTopY ?? boundMaxY;
              const guideTopY = toScreen(0, boundMaxY).y - 14 * invZ;
              const guideBotY = toScreen(0, rawMinY).y + 12 * invZ;

              return (
                <g id="substrate-alignment-marks" pointerEvents="none">
                  {alignmentMarks.map((mark) => {
                    const xNm = Math.max(0, Math.min(waferWidth, mark.xNm));
                    const sx = toScreen(xNm, 0).x;
                    const color = mark.color || '#22d3ee';
                    const frontAnchorY = toScreen(xNm, frontSubY).y;
                    const backAnchorY = toScreen(xNm, 0).y;
                    const showFrontGlyph = mark.side !== 'back';
                    const showBackGlyph = mark.side === 'back' || mark.side === 'both';
                    const labelTxt = mark.label;
                    const boxW = Math.max(36, labelTxt.length * 5.6 + 10) * invZ;
                    const boxH = 14 * invZ;
                    const labelY = guideTopY - 6 * invZ;

                    return (
                      <g key={`am_svg_${mark.id}`}>
                        {/* Vertical Substrate Datum Reference Line */}
                        <line
                          x1={sx}
                          y1={guideTopY}
                          x2={sx}
                          y2={guideBotY}
                          stroke={color}
                          strokeOpacity={0.5}
                          strokeWidth={1.0 * invZ}
                          strokeDasharray={`${4 * invZ} ${3 * invZ}`}
                        />

                        {/* Frontside Substrate Fiducial V-Notch + Crosshair */}
                        {showFrontGlyph && (
                          <g transform={`translate(${sx}, ${frontAnchorY})`}>
                            <polygon
                              points={`${-5.5 * invZ},0 0,${5.5 * invZ} ${5.5 * invZ},0`}
                              fill="#0f172a"
                              fillOpacity="0.92"
                              stroke={color}
                              strokeWidth={1.3 * invZ}
                            />
                            <line
                              x1={-6.5 * invZ}
                              y1={0}
                              x2={6.5 * invZ}
                              y2={0}
                              stroke={color}
                              strokeWidth={1.2 * invZ}
                            />
                            <circle cx={0} cy={0} r={1.6 * invZ} fill={color} />
                          </g>
                        )}

                        {/* Backside Substrate Fiducial V-Notch + Crosshair */}
                        {showBackGlyph && (
                          <g transform={`translate(${sx}, ${backAnchorY})`}>
                            <polygon
                              points={`${-5.5 * invZ},0 0,${-5.5 * invZ} ${5.5 * invZ},0`}
                              fill="#0f172a"
                              fillOpacity="0.92"
                              stroke={color}
                              strokeWidth={1.3 * invZ}
                            />
                            <line
                              x1={-6.5 * invZ}
                              y1={0}
                              x2={6.5 * invZ}
                              y2={0}
                              stroke={color}
                              strokeWidth={1.2 * invZ}
                            />
                            <circle cx={0} cy={0} r={1.6 * invZ} fill={color} />
                          </g>
                        )}

                        {/* Fiducial Tag Pill */}
                        <rect
                          x={sx - boxW / 2}
                          y={labelY - boxH}
                          width={boxW}
                          height={boxH}
                          rx={3 * invZ}
                          fill="#0f172a"
                          fillOpacity="0.92"
                          stroke={color}
                          strokeOpacity={0.65}
                          strokeWidth={1.0 * invZ}
                        />
                        <text
                          x={sx}
                          y={labelY - 3.5 * invZ}
                          textAnchor="middle"
                          fill={color}
                          fontSize={8.5 * invZ}
                          fontWeight="700"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {labelTxt}
                        </text>
                      </g>
                    );
                  })}
                </g>
              );
            })()}

            {/* Spin-Coat Reference Plane Guide Line (saved or live cursor preview with plane snapping) */}
            {(() => {
              const liveSnap =
                pickRefPlaneMode && hoverWorldPos
                  ? resolveSnappedRefPlane(hoverWorldPos.y)
                  : null;
              const refLineYVal = liveSnap
                ? liveSnap.y
                : activeRefPlaneY !== null && activeRefPlaneY !== undefined
                ? activeRefPlaneY
                : null;
              const isSnapped = Boolean(liveSnap?.snapped);
              if (refLineYVal === null || !Number.isFinite(refLineYVal)) return null;
              const invZ = 1 / Math.max(0.12, zoom);
              const xLeft = toScreen(0, 0).x;
              const xRight = toScreen(waferWidth, 0).x;
              const ry = toScreen(0, refLineYVal).y;
              const label = pickRefPlaneMode
                ? `Set Ref Y: ${formatThickness(refLineYVal, thicknessUnit)}${isSnapped ? ' (snapped)' : ''}`
                : `Ref Plane: ${formatThickness(refLineYVal, thicknessUnit)}`;
              const lw = Math.max(96, label.length * 5.6 + 14) * invZ;
              const lh = 15 * invZ;
              const accent = isSnapped ? '#22d3ee' : pickRefPlaneMode ? '#38bdf8' : '#0ea5e9';
              return (
                <g id="spin-coat-ref-plane-guide" pointerEvents="none">
                  <line
                    x1={xLeft - 14 * invZ}
                    y1={ry}
                    x2={xRight + 14 * invZ}
                    y2={ry}
                    stroke={accent}
                    strokeWidth={(isSnapped ? 2.2 : 1.5) * invZ}
                    strokeDasharray={isSnapped ? undefined : `${6 * invZ} ${4 * invZ}`}
                    opacity={pickRefPlaneMode ? 0.95 : 0.78}
                  />
                  <rect
                    x={xLeft + 4 * invZ}
                    y={ry - lh - 3 * invZ}
                    width={lw}
                    height={lh}
                    rx={3 * invZ}
                    fill={isLightCanvas ? '#f0f9ff' : '#082f49'}
                    stroke={accent}
                    strokeWidth={0.9 * invZ}
                    opacity={0.94}
                  />
                  <text
                    x={xLeft + 10 * invZ}
                    y={ry - 6.5 * invZ}
                    fill={isLightCanvas ? '#0369a1' : '#7dd3fc'}
                    fontSize={8.8 * invZ}
                    fontFamily="JetBrains Mono, monospace"
                    fontWeight="600"
                  >
                    {label}
                  </text>
                </g>
              );
            })()}

            {/* Active Lithography Photomask Reticle & UV Projection Guides */}
            {showMaskOverlay &&
              activeStepType === 'lithography' &&
              activeLithography &&
              (() => {
                const invZ = 1 / Math.max(0.12, zoom);
                const isBackLitho = activeStepSide === 'back';
                const isLightField = activeLithography.maskField === 'light-field';
                const maskY = isBackLitho
                  ? toScreen(0, rawMinY).y + 44 * invZ
                  : toScreen(0, boundMaxY).y - 34 * invZ;
                const plateH = 10 * invZ;
                const plateTop = maskY - plateH / 2;
                const xLeft = toScreen(0, 0).x;
                const xRight = toScreen(waferWidth, 0).x;
                const plateW = xRight - xLeft;
                const resistSurfY = isBackLitho
                  ? toScreen(0, boundMinY).y
                  : toScreen(0, boundMaxY).y;
                const rayStartY = isBackLitho ? plateTop : plateTop + plateH;
                const reticleCenterX = (xLeft + xRight) / 2;
                const definesMarks = Boolean(activeLithography.definesAlignmentMarks);
                const badgeText = definesMarks
                  ? `${activeLithography.maskName || 'Photomask'} · Align Marks`
                  : activeLithography.maskName || 'Photomask';
                const badgeW = Math.max(78, badgeText.length * 5.6 + 14) * invZ;
                const badgeH = 14 * invZ;
                const badgeY = isBackLitho
                  ? plateTop + plateH + 5 * invZ
                  : plateTop - badgeH - 5 * invZ;

                return (
                  <g id="litho-photomask-reticle" pointerEvents="none">
                    {/* Mask Plate Background */}
                    <rect
                      x={xLeft}
                      y={plateTop}
                      width={plateW}
                      height={plateH}
                      rx={2 * invZ}
                      fill={isLightField ? 'rgba(125, 211, 252, 0.2)' : '#0f172a'}
                      fillOpacity={isLightField ? 1 : 0.9}
                      stroke={
                        definesMarks
                          ? '#22d3ee'
                          : isLightField
                          ? '#38bdf8'
                          : '#64748b'
                      }
                      strokeWidth={1.1 * invZ}
                    />

                    {/* Reticle Label Tag */}
                    <rect
                      x={reticleCenterX - badgeW / 2}
                      y={badgeY}
                      width={badgeW}
                      height={badgeH}
                      rx={3 * invZ}
                      fill="#0f172a"
                      fillOpacity="0.92"
                      stroke={definesMarks ? '#22d3ee' : '#38bdf8'}
                      strokeOpacity={definesMarks ? 0.85 : 0.45}
                      strokeWidth={1.0 * invZ}
                    />
                    <text
                      x={reticleCenterX}
                      y={badgeY + 10 * invZ}
                      textAnchor="middle"
                      fill={definesMarks ? '#67e8f9' : '#bae6fd'}
                      fontSize={8.2 * invZ}
                      fontWeight="600"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {badgeText}
                    </text>

                    {/* Aperture / Blocker Ghost Outlines & UV Projection Guides */}
                    {activeLithography.windows.map((win) => {
                      const sx1 = toScreen(win.xStart, 0).x;
                      const sx2 = toScreen(win.xEnd, 0).x;
                      const rw = Math.max(2 * invZ, sx2 - sx1);
                      const isAlignKey = Boolean(win.isAlignKey);
                      const outlineColor = isAlignKey
                        ? '#22d3ee'
                        : isLightField
                        ? '#e2e8f0'
                        : '#38bdf8';
                      const rayColor = isAlignKey ? '#22d3ee' : '#38bdf8';
                      const cx = (sx1 + sx2) / 2;
                      const diamondR = 2.8 * invZ;
                      return (
                        <g key={`reticle_win_${win.id}`}>
                          <rect
                            x={sx1}
                            y={plateTop}
                            width={rw}
                            height={plateH}
                            fill={
                              isAlignKey
                                ? isLightField
                                  ? '#083344'
                                  : 'rgba(34, 211, 238, 0.36)'
                                : isLightField
                                ? '#020617'
                                : 'rgba(56, 189, 248, 0.32)'
                            }
                            stroke={outlineColor}
                            strokeWidth={(isAlignKey ? 1.4 : 1.2) * invZ}
                          />
                          {isAlignKey && (
                            <polygon
                              points={`${cx},${maskY - diamondR} ${cx + diamondR},${maskY} ${cx},${maskY + diamondR} ${cx - diamondR},${maskY}`}
                              fill="#22d3ee"
                              fillOpacity="0.9"
                            />
                          )}
                          {/* Ghost Footprint Outline on Resist Surface */}
                          <rect
                            x={sx1}
                            y={
                              isBackLitho
                                ? resistSurfY - 2.5 * invZ
                                : resistSurfY - 1.5 * invZ
                            }
                            width={rw}
                            height={4 * invZ}
                            fill="none"
                            stroke={outlineColor}
                            strokeOpacity={isAlignKey ? '0.88' : '0.7'}
                            strokeWidth={(isAlignKey ? 1.15 : 1.0) * invZ}
                            strokeDasharray={`${3 * invZ} ${2 * invZ}`}
                          />
                          {/* Dashed UV Projection Guides */}
                          <line
                            x1={sx1}
                            y1={rayStartY}
                            x2={sx1}
                            y2={resistSurfY}
                            stroke={rayColor}
                            strokeOpacity={isAlignKey ? '0.62' : '0.4'}
                            strokeWidth={0.95 * invZ}
                            strokeDasharray={`${2.5 * invZ} ${2.5 * invZ}`}
                          />
                          <line
                            x1={sx2}
                            y1={rayStartY}
                            x2={sx2}
                            y2={resistSurfY}
                            stroke={rayColor}
                            strokeOpacity={isAlignKey ? '0.62' : '0.4'}
                            strokeWidth={0.95 * invZ}
                            strokeDasharray={`${2.5 * invZ} ${2.5 * invZ}`}
                          />
                        </g>
                      );
                    })}
                  </g>
                );
              })()}

            {/* Caliper measurement lines, pinned measurements & geometry snap reticle */}
            {(pinnedMeasurements.length > 0 ||
              measurePoints.length > 0 ||
              (measureMode && activeSnapTarget)) && (() => {
              const invZ = 1 / Math.max(0.12, zoom);
              const rawPreviewEnd =
                measureMode && measurePoints.length === 1
                  ? activeSnapTarget?.point ?? hoverWorldPos
                  : null;
              const isShiftConstrained =
                measureMode &&
                measurePoints.length === 1 &&
                caliperAngleSnap &&
                shiftKeyDown &&
                rawPreviewEnd !== null;
              const constrainedPreview =
                isShiftConstrained && rawPreviewEnd
                  ? constrainCaliperPoint(measurePoints[0], rawPreviewEnd)
                  : null;
              const previewEnd = constrainedPreview
                ? constrainedPreview.point
                : rawPreviewEnd;

              const renderMeasurementSpan = (
                ptA: { x: number; y: number },
                ptB: { x: number; y: number },
                opts: {
                  spanKey: string;
                  isPreview?: boolean;
                  angleBadge?: 'H' | 'V' | '45°';
                  color?: string;
                  labelOffsetPx?: { dx: number; dy: number };
                  pinIndex?: number;
                  pinnedId?: string;
                  interactive?: boolean;
                }
              ) => {
                const p1 = toScreen(ptA.x, ptA.y);
                const p2 = toScreen(ptB.x, ptB.y);
                const dxNm = Math.abs(ptB.x - ptA.x);
                const dyNm = Math.abs(ptB.y - ptA.y);
                const midX = (p1.x + p2.x) / 2;
                const midY = (p1.y + p2.y) / 2;

                const offsetPx = opts.labelOffsetPx ?? DEFAULT_MEASURE_LABEL_OFFSET_PX;
                const labelCx = midX + offsetPx.dx * invZ;
                const labelCy = midY + offsetPx.dy * invZ;

                const prefix =
                  opts.pinIndex !== undefined ? `#${opts.pinIndex + 1} ` : '';
                const baseText = `${prefix}ΔX: ${formatThickness(
                  dxNm,
                  thicknessUnit
                )} | ΔY: ${formatThickness(dyNm, thicknessUnit)}`;
                const labelText = opts.angleBadge
                  ? `${baseText} · ${opts.angleBadge}`
                  : baseText;

                const actionSlotW = opts.interactive ? 20 * invZ : 0;
                const textSlotW = Math.max(146, labelText.length * 6.1 + 14) * invZ;
                const boxW = textSlotW + actionSlotW;
                const boxH = 22 * invZ;
                const boxX = labelCx - boxW / 2;
                const boxY = labelCy - boxH / 2;

                const strokeColor = opts.angleBadge
                  ? '#a78bfa'
                  : opts.isPreview
                  ? '#38bdf8'
                  : opts.color || '#f59e0b';
                const textColor = opts.angleBadge
                  ? '#ddd6fe'
                  : opts.isPreview
                  ? '#7dd3fc'
                  : opts.color || '#fbbf24';

                const showLeader =
                  !opts.isPreview &&
                  Math.hypot(offsetPx.dx, offsetPx.dy) > 28;
                const isThisLabelDragging =
                  draggingMeasureLabel?.target === (opts.pinnedId ?? 'active');

                return (
                  <g key={opts.spanKey} opacity={opts.isPreview ? 0.88 : 1}>
                    <line
                      x1={p1.x}
                      y1={p1.y}
                      x2={p2.x}
                      y2={p2.y}
                      stroke={strokeColor}
                      strokeWidth={1.8 * invZ}
                      strokeDasharray={`${4 * invZ} ${3 * invZ}`}
                      pointerEvents="none"
                    />
                    {showLeader && (
                      <g pointerEvents="none" opacity={0.78}>
                        <line
                          x1={midX}
                          y1={midY}
                          x2={labelCx}
                          y2={labelCy}
                          stroke={strokeColor}
                          strokeWidth={1.1 * invZ}
                          strokeDasharray={`${2.5 * invZ} ${2.5 * invZ}`}
                        />
                        <circle
                          cx={midX}
                          cy={midY}
                          r={2.2 * invZ}
                          fill={strokeColor}
                        />
                      </g>
                    )}

                    {/* Draggable Label Box */}
                    <g
                      pointerEvents={opts.interactive ? 'auto' : 'none'}
                      className={
                        opts.interactive
                          ? isThisLabelDragging
                            ? 'cursor-grabbing'
                            : 'cursor-grab'
                          : undefined
                      }
                      onPointerDown={
                        opts.interactive
                          ? (e) => {
                              if (e.button !== 0 && e.pointerType === 'mouse') return;
                              e.stopPropagation();
                              e.preventDefault();
                              const svgP = clientToSvg(e.clientX, e.clientY);
                              if (!svgP) return;
                              setDraggingMeasureLabel({
                                target: opts.pinnedId ?? 'active',
                                startSvgX: svgP.x,
                                startSvgY: svgP.y,
                                initialOffsetPx: { ...offsetPx },
                              });
                            }
                          : undefined
                      }
                      onDoubleClick={
                        opts.interactive
                          ? (e) => {
                              e.stopPropagation();
                              if (opts.pinnedId) {
                                setPinnedMeasurements((prev) =>
                                  prev.map((m) =>
                                    m.id === opts.pinnedId
                                      ? {
                                          ...m,
                                          labelOffsetPx: {
                                            ...DEFAULT_MEASURE_LABEL_OFFSET_PX,
                                          },
                                        }
                                      : m
                                  )
                                );
                              } else {
                                setActiveMeasureLabelOffsetPx({
                                  ...DEFAULT_MEASURE_LABEL_OFFSET_PX,
                                });
                              }
                            }
                          : undefined
                      }
                    >
                      {opts.interactive && (
                        <title>Drag label to move · Double-click to reset position</title>
                      )}
                      <rect
                        x={boxX}
                        y={boxY}
                        width={boxW}
                        height={boxH}
                        rx={5 * invZ}
                        fill="#0f172a"
                        fillOpacity="0.94"
                        stroke={strokeColor}
                        strokeWidth={(isThisLabelDragging ? 1.8 : 1.2) * invZ}
                      />
                      <text
                        x={boxX + textSlotW / 2}
                        y={labelCy + 3.5 * invZ}
                        fill={textColor}
                        fontSize={10 * invZ}
                        fontWeight="600"
                        fontFamily="JetBrains Mono, monospace"
                        textAnchor="middle"
                      >
                        {labelText}
                      </text>

                      {/* Inline Action Button on Label: Remove (pinned) or Pin (active) */}
                      {opts.interactive && opts.pinnedId && (() => {
                        const btnX = boxX + textSlotW - 1 * invZ;
                        const btnCx = btnX + 9 * invZ;
                        return (
                          <g
                            className="cursor-pointer"
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              setPinnedMeasurements((prev) =>
                                prev.filter((m) => m.id !== opts.pinnedId)
                              );
                            }}
                          >
                            <title>Remove pinned measurement</title>
                            <line
                              x1={btnX}
                              y1={boxY + 3 * invZ}
                              x2={btnX}
                              y2={boxY + boxH - 3 * invZ}
                              stroke={strokeColor}
                              strokeOpacity={0.35}
                              strokeWidth={0.9 * invZ}
                            />
                            <rect
                              x={btnX}
                              y={boxY}
                              width={20 * invZ}
                              height={boxH}
                              fill="transparent"
                            />
                            <line
                              x1={btnCx - 3.2 * invZ}
                              y1={labelCy - 3.2 * invZ}
                              x2={btnCx + 3.2 * invZ}
                              y2={labelCy + 3.2 * invZ}
                              stroke="#94a3b8"
                              strokeWidth={1.5 * invZ}
                              strokeLinecap="round"
                            />
                            <line
                              x1={btnCx + 3.2 * invZ}
                              y1={labelCy - 3.2 * invZ}
                              x2={btnCx - 3.2 * invZ}
                              y2={labelCy + 3.2 * invZ}
                              stroke="#94a3b8"
                              strokeWidth={1.5 * invZ}
                              strokeLinecap="round"
                            />
                          </g>
                        );
                      })()}

                      {opts.interactive && !opts.pinnedId && !opts.isPreview && (() => {
                        const btnX = boxX + textSlotW - 1 * invZ;
                        const btnCx = btnX + 9.5 * invZ;
                        return (
                          <g
                            className="cursor-pointer"
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              handlePinActiveMeasurement();
                            }}
                          >
                            <title>Pin measurement to canvas</title>
                            <line
                              x1={btnX}
                              y1={boxY + 3 * invZ}
                              x2={btnX}
                              y2={boxY + boxH - 3 * invZ}
                              stroke={strokeColor}
                              strokeOpacity={0.45}
                              strokeWidth={0.9 * invZ}
                            />
                            <rect
                              x={btnX}
                              y={boxY}
                              width={20 * invZ}
                              height={boxH}
                              fill="transparent"
                            />
                            {/* Minimal vector pushpin glyph */}
                            <path
                              d={`M ${btnCx - 2.6 * invZ} ${labelCy - 4 * invZ} L ${
                                btnCx + 2.6 * invZ
                              } ${labelCy - 4 * invZ} L ${btnCx + 1.8 * invZ} ${
                                labelCy - 0.5 * invZ
                              } L ${btnCx + 3.4 * invZ} ${labelCy + 1.2 * invZ} L ${
                                btnCx - 3.4 * invZ
                              } ${labelCy + 1.2 * invZ} L ${btnCx - 1.8 * invZ} ${
                                labelCy - 0.5 * invZ
                              } Z`}
                              fill={strokeColor}
                            />
                            <line
                              x1={btnCx}
                              y1={labelCy + 1.2 * invZ}
                              x2={btnCx}
                              y2={labelCy + 4.8 * invZ}
                              stroke={strokeColor}
                              strokeWidth={1.4 * invZ}
                              strokeLinecap="round"
                            />
                          </g>
                        );
                      })()}
                    </g>
                  </g>
                );
              };

              return (
                <g id="caliper-measurement">
                  {/* Pinned Measurements */}
                  {pinnedMeasurements.map((pm, pmIdx) => {
                    const s1 = toScreen(pm.p1.x, pm.p1.y);
                    const s2 = toScreen(pm.p2.x, pm.p2.y);
                    return (
                      <g key={pm.id}>
                        <circle
                          cx={s1.x}
                          cy={s1.y}
                          r={3.5 * invZ}
                          fill={pm.color}
                          stroke="#fff"
                          strokeWidth={1.3 * invZ}
                          pointerEvents="none"
                        />
                        <circle
                          cx={s2.x}
                          cy={s2.y}
                          r={3.5 * invZ}
                          fill={pm.color}
                          stroke="#fff"
                          strokeWidth={1.3 * invZ}
                          pointerEvents="none"
                        />
                        {renderMeasurementSpan(pm.p1, pm.p2, {
                          spanKey: `pinned_span_${pm.id}`,
                          color: pm.color,
                          labelOffsetPx: pm.labelOffsetPx,
                          pinIndex: pmIdx,
                          pinnedId: pm.id,
                          interactive: true,
                        })}
                      </g>
                    );
                  })}

                  {/* Active Measurement Endpoints */}
                  {measurePoints.map((pt, i) => {
                    const s = toScreen(pt.x, pt.y);
                    return (
                      <circle
                        key={`meas_pt_${i}`}
                        cx={s.x}
                        cy={s.y}
                        r={4 * invZ}
                        fill="#f59e0b"
                        stroke="#fff"
                        strokeWidth={1.5 * invZ}
                        pointerEvents="none"
                      />
                    );
                  })}

                  {measurePoints.length === 1 &&
                    previewEnd &&
                    renderMeasurementSpan(measurePoints[0], previewEnd, {
                      spanKey: 'active_preview_span',
                      isPreview: true,
                      angleBadge: constrainedPreview?.modeLabel,
                      labelOffsetPx: DEFAULT_MEASURE_LABEL_OFFSET_PX,
                    })}

                  {measurePoints.length === 2 &&
                    renderMeasurementSpan(measurePoints[0], measurePoints[1], {
                      spanKey: 'active_completed_span',
                      isPreview: false,
                      labelOffsetPx: activeMeasureLabelOffsetPx,
                      interactive: true,
                    })}

                  {measureMode && activeSnapTarget && (() => {
                    const s = toScreen(activeSnapTarget.point.x, activeSnapTarget.point.y);
                    const sz = 5.5 * invZ;
                    const color =
                      activeSnapTarget.kind === 'vertex'
                        ? '#34d399'
                        : activeSnapTarget.kind === 'midpoint'
                        ? '#38bdf8'
                        : '#fbbf24';
                    const tag =
                      activeSnapTarget.kind === 'vertex'
                        ? 'VERTEX'
                        : activeSnapTarget.kind === 'midpoint'
                        ? 'MID'
                        : 'EDGE';

                    return (
                      <g pointerEvents="none">
                        {activeSnapTarget.kind === 'vertex' && (
                          <rect
                            x={s.x - sz}
                            y={s.y - sz}
                            width={sz * 2}
                            height={sz * 2}
                            fill="rgba(52, 211, 153, 0.18)"
                            stroke={color}
                            strokeWidth={1.8 * invZ}
                          />
                        )}
                        {activeSnapTarget.kind === 'midpoint' && (
                          <polygon
                            points={`${s.x},${s.y - sz * 1.25} ${s.x + sz * 1.25},${s.y} ${s.x},${s.y + sz * 1.25} ${s.x - sz * 1.25},${s.y}`}
                            fill="rgba(56, 189, 248, 0.18)"
                            stroke={color}
                            strokeWidth={1.8 * invZ}
                          />
                        )}
                        {activeSnapTarget.kind === 'edge' && (
                          <circle
                            cx={s.x}
                            cy={s.y}
                            r={sz}
                            fill="rgba(251, 191, 36, 0.16)"
                            stroke={color}
                            strokeWidth={1.8 * invZ}
                          />
                        )}
                        <circle cx={s.x} cy={s.y} r={2 * invZ} fill={color} />
                        <rect
                          x={s.x + 8 * invZ}
                          y={s.y - 17 * invZ}
                          width={42 * invZ}
                          height={14 * invZ}
                          rx={3 * invZ}
                          fill="#0f172a"
                          fillOpacity="0.92"
                          stroke={color}
                          strokeWidth={0.9 * invZ}
                        />
                        <text
                          x={s.x + 29 * invZ}
                          y={s.y - 7 * invZ}
                          fill={color}
                          fontSize={8.5 * invZ}
                          fontWeight="700"
                          fontFamily="JetBrains Mono, monospace"
                          textAnchor="middle"
                        >
                          {tag}
                        </text>
                      </g>
                    );
                  })()}
                </g>
              );
            })()}

            {/* Vertical Stack Thickness Probes & Live Laser Cursor */}
            {((showStackProbeLines && probedStacks.length > 0) ||
              (stackProbeMode && liveHoverStack)) && (() => {
              const invZ = 1 / Math.max(0.12, zoom);
              const lineTopY = toScreen(0, rawMaxY).y - 26 * invZ;
              const lineBotY = toScreen(0, rawMinY).y + 12 * invZ;

              return (
                <g>
                  {/* Live hover guide when Stack Probe Mode is active */}
                  {stackProbeMode && liveHoverStack && !hoveredStackProbeId && (() => {
                    const sx = toScreen(liveHoverStack.xNm, 0).x;
                    const labelTxt = `${(liveHoverStack.xNm / 1000).toFixed(2)} µm · ${formatThickness(
                      liveHoverStack.totalMaterialThicknessNm,
                      thicknessUnit
                    )}`;
                    const boxW = Math.max(122, labelTxt.length * 6 + 14) * invZ;
                    return (
                      <g pointerEvents="none" opacity={0.85}>
                        <line
                          x1={sx}
                          y1={lineTopY}
                          x2={sx}
                          y2={lineBotY}
                          stroke="#22d3ee"
                          strokeWidth={1.3 * invZ}
                          strokeDasharray={`${4 * invZ} ${3 * invZ}`}
                        />
                        {liveHoverStack.layersTopToBottom.map((layer, lIdx) => {
                          if (layer.kind !== 'material') return null;
                          const ptTop = toScreen(liveHoverStack.xNm, layer.yTop);
                          const ptBot = toScreen(liveHoverStack.xNm, layer.yBottom);
                          return (
                            <g key={`live_tick_${lIdx}`}>
                              <circle cx={sx} cy={ptTop.y} r={2.2 * invZ} fill="#22d3ee" />
                              <circle cx={sx} cy={ptBot.y} r={2.2 * invZ} fill="#22d3ee" />
                            </g>
                          );
                        })}
                        <rect
                          x={sx - boxW / 2}
                          y={lineTopY - 20 * invZ}
                          width={boxW}
                          height={17 * invZ}
                          rx={4 * invZ}
                          fill="#082f49"
                          fillOpacity="0.92"
                          stroke="#22d3ee"
                          strokeWidth={1 * invZ}
                        />
                        <text
                          x={sx}
                          y={lineTopY - 8.5 * invZ}
                          fill="#cffafe"
                          fontSize={9 * invZ}
                          fontWeight="600"
                          fontFamily="JetBrains Mono, monospace"
                          textAnchor="middle"
                        >
                          {labelTxt}
                        </text>
                      </g>
                    );
                  })()}

                  {/* Pinned multi-location probes */}
                  {showStackProbeLines &&
                    probedStacks.map(({ probe, label, color, sample }) => {
                    const sx = toScreen(probe.xNm, 0).x;
                    const badgeTxt = `${label} · ${formatThickness(
                      sample.totalMaterialThicknessNm,
                      thicknessUnit
                    )}`;
                    const pillW = Math.max(76, badgeTxt.length * 6 + 16) * invZ;
                    const pillH = 18 * invZ;
                    const isLabelHovered =
                      showStackLabelHoverInfo &&
                      hoveredStackProbeId === probe.id &&
                      !draggingProbeId;
                    return (
                      <g key={probe.id}>
                        <line
                          x1={sx}
                          y1={lineTopY}
                          x2={sx}
                          y2={lineBotY}
                          stroke={color}
                          strokeWidth={(isLabelHovered ? 2.3 : 1.8) * invZ}
                          strokeDasharray={`${5 * invZ} ${3 * invZ}`}
                          pointerEvents="none"
                        />
                        {sample.layersTopToBottom.map((layer, lIdx) => {
                          if (layer.kind !== 'material') return null;
                          const yTopPx = toScreen(probe.xNm, layer.yTop).y;
                          const yBotPx = toScreen(probe.xNm, layer.yBottom).y;
                          return (
                            <g key={`${probe.id}_tick_${lIdx}`} pointerEvents="none">
                              <line
                                x1={sx - 5 * invZ}
                                y1={yTopPx}
                                x2={sx + 5 * invZ}
                                y2={yTopPx}
                                stroke={color}
                                strokeWidth={1.5 * invZ}
                              />
                              <line
                                x1={sx - 5 * invZ}
                                y1={yBotPx}
                                x2={sx + 5 * invZ}
                                y2={yBotPx}
                                stroke={color}
                                strokeWidth={1.5 * invZ}
                              />
                            </g>
                          );
                        })}
                        {/* Draggable top pin handle */}
                        <g
                          style={{ cursor: 'ew-resize' }}
                          onPointerEnter={() => {
                            if (showStackLabelHoverInfo && !draggingProbeId) {
                              setHoveredStackProbeId(probe.id);
                            }
                          }}
                          onPointerLeave={() => {
                            setHoveredStackProbeId((cur) => (cur === probe.id ? null : cur));
                          }}
                          onPointerDown={(e) => {
                            if (e.pointerType === 'mouse' && e.button !== 0) return;
                            e.stopPropagation();
                            setHoveredStackProbeId(null);
                            setDraggingProbeId(probe.id);
                          }}
                        >
                          <rect
                            x={sx - pillW / 2}
                            y={lineTopY - pillH - 2 * invZ}
                            width={pillW}
                            height={pillH}
                            rx={4.5 * invZ}
                            fill={isLabelHovered ? '#1e293b' : '#0f172a'}
                            fillOpacity="0.96"
                            stroke={color}
                            strokeWidth={(isLabelHovered ? 2 : 1.3) * invZ}
                          />
                          <text
                            x={sx}
                            y={lineTopY - 7.5 * invZ}
                            fill={color}
                            fontSize={9.5 * invZ}
                            fontWeight="700"
                            fontFamily="JetBrains Mono, monospace"
                            textAnchor="middle"
                          >
                            {badgeTxt}
                          </text>
                        </g>
                      </g>
                    );
                  })}
                </g>
              );
            })()}
          </g>

          {/* Magnifying Glass Region Selection Marquee (Screen / Viewport coordinates) */}
          {zoomSelection && (() => {
            const x = Math.min(zoomSelection.startX, zoomSelection.endX);
            const y = Math.min(zoomSelection.startY, zoomSelection.endY);
            const w = Math.abs(zoomSelection.endX - zoomSelection.startX);
            const h = Math.abs(zoomSelection.endY - zoomSelection.startY);
            const w1 = toWorld((x - pan.x) / zoom, (y - pan.y) / zoom);
            const w2 = toWorld((x + w - pan.x) / zoom, (y + h - pan.y) / zoom);
            const dxNm = Math.abs(w2.x - w1.x);
            const dyNm = Math.abs(w2.y - w1.y);
            const strokeCol = ctrlKeyDown ? '#f59e0b' : '#38bdf8';
            const fillCol = ctrlKeyDown ? 'rgba(245, 158, 11, 0.14)' : 'rgba(56, 189, 248, 0.14)';
            const textCol = ctrlKeyDown ? '#fde68a' : '#7dd3fc';
            return (
              <g pointerEvents="none">
                <rect
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  fill={fillCol}
                  stroke={strokeCol}
                  strokeWidth="1.5"
                  strokeDasharray="5 3"
                  rx="2"
                />
                {(w > 24 || h > 24) && (
                  <g transform={`translate(${Math.min(svgWidth - 165, x)}, ${Math.max(20, y - 6)})`}>
                    <rect
                      x="0"
                      y="-14"
                      width="160"
                      height="16"
                      rx="3"
                      fill="#0f172a"
                      fillOpacity="0.92"
                      stroke={strokeCol}
                      strokeWidth="0.8"
                    />
                    <text
                      x="6"
                      y="-3"
                      fill={textCol}
                      fontSize="9.5"
                      fontFamily="JetBrains Mono, monospace"
                      fontWeight="600"
                    >
                      {ctrlKeyDown ? 'Out' : 'In'} {formatThickness(dxNm, thicknessUnit)} × {formatThickness(dyNm, thicknessUnit)}
                    </text>
                  </g>
                )}
              </g>
            );
          })()}

          {/* Sacrificial Release Region Drag Selection Marquee */}
          {releaseDragSelection && (() => {
            const x = Math.min(releaseDragSelection.startX, releaseDragSelection.endX);
            const y = Math.min(releaseDragSelection.startY, releaseDragSelection.endY);
            const w = Math.abs(releaseDragSelection.endX - releaseDragSelection.startX);
            const h = Math.abs(releaseDragSelection.endY - releaseDragSelection.startY);
            const w1 = toWorld((x - pan.x) / zoom, (y - pan.y) / zoom);
            const w2 = toWorld((x + w - pan.x) / zoom, (y + h - pan.y) / zoom);
            const dxNm = Math.abs(w2.x - w1.x);
            return (
              <g pointerEvents="none">
                <rect
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  fill="rgba(16, 185, 129, 0.16)"
                  stroke="#34d399"
                  strokeWidth="1.6"
                  strokeDasharray="5 3"
                  rx="2"
                />
                {(w > 18 || h > 18) && (
                  <g transform={`translate(${Math.min(svgWidth - 155, x)}, ${Math.max(20, y - 6)})`}>
                    <rect
                      x="0"
                      y="-14"
                      width="148"
                      height="16"
                      rx="3"
                      fill="#064e3b"
                      fillOpacity="0.95"
                      stroke="#34d399"
                      strokeWidth="0.9"
                    />
                    <text
                      x="6"
                      y="-3"
                      fill="#a7f3d0"
                      fontSize="9.5"
                      fontFamily="JetBrains Mono, monospace"
                      fontWeight="600"
                    >
                      Keep ΔX {formatThickness(dxNm, thicknessUnit)}
                    </text>
                  </g>
                )}
              </g>
            );
          })()}

        </svg>

        {/* Pinned Cleanroom Scale Bar HUD (isolated from SVG pan transform) */}
        {showAxesAndLabels && (
          <svg
            ref={scaleBarSvgRef}
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            className="absolute inset-0 w-full h-full pointer-events-none"
          >
            <g transform={`translate(${Math.min(paddingX, 40)}, ${svgHeight - 20})`}>
              {(() => {
                const pxPerNm = scaleX * zoom;
                if (!Number.isFinite(pxPerNm) || pxPerNm <= 0) return null;

                const leftOriginX = Math.min(paddingX, 40);
                const maxBarPx = Math.max(64, Math.min(180, svgWidth - leftOriginX - 210));
                const minBarPx = Math.min(44, maxBarPx * 0.45);
                const targetBarPx = Math.max(minBarPx, Math.min(115, maxBarPx * 0.72));

                // Pick the cleanest 1-2-5 * 10^k nm length within [minBarPx, maxBarPx]
                let bestNm = 1000;
                let bestScore = Infinity;
                for (let exp = -1; exp <= 7; exp++) {
                  const pow = Math.pow(10, exp);
                  for (const mult of [1, 2, 5]) {
                    const candidateNm = mult * pow;
                    const px = candidateNm * pxPerNm;
                    if (px > maxBarPx) continue;
                    const penalty = px < minBarPx ? (minBarPx - px) * 5 : 0;
                    const score = Math.abs(px - targetBarPx) + penalty;
                    if (score < bestScore) {
                      bestScore = score;
                      bestNm = candidateNm;
                    }
                  }
                }

                // Fallback if even smallest candidate exceeded maxBarPx
                let barPixels = bestNm * pxPerNm;
                if (barPixels > maxBarPx) {
                  barPixels = maxBarPx;
                  bestNm = maxBarPx / pxPerNm;
                }

                const formatScaleLabel = (nm: number): string => {
                  if (nm >= 1_000_000) {
                    const mm = Math.round((nm / 1_000_000) * 1000) / 1000;
                    return `${mm} mm`;
                  }
                  if (nm >= 1000) {
                    const um = Math.round((nm / 1000) * 1000) / 1000;
                    return `${um} µm`;
                  }
                  const cleanNm = Math.round(nm * 100) / 100;
                  return `${cleanNm} nm`;
                };

                const label = formatScaleLabel(bestNm);
                const labelX = Math.max(22, barPixels / 2);

                return (
                  <g>
                    <line
                      x1="0"
                      y1="0"
                      x2={barPixels}
                      y2="0"
                      stroke={canvasScaleHalo}
                      strokeWidth="5"
                      strokeLinecap="round"
                      opacity="0.7"
                    />
                    <line
                      x1="0"
                      y1="0"
                      x2={barPixels}
                      y2="0"
                      stroke={canvasScaleStroke}
                      strokeWidth="2.5"
                    />
                    <line x1="0" y1="-4.5" x2="0" y2="4.5" stroke={canvasScaleStroke} strokeWidth="2" />
                    <line
                      x1={barPixels}
                      y1="-4.5"
                      x2={barPixels}
                      y2="4.5"
                      stroke={canvasScaleStroke}
                      strokeWidth="2"
                    />
                    <text
                      x={labelX}
                      y="-7"
                      fill={canvasScaleTextFill}
                      stroke={canvasScaleHalo}
                      strokeWidth="3"
                      paintOrder="stroke"
                      fontSize="10.5"
                      fontWeight="600"
                      fontFamily="JetBrains Mono, monospace"
                      textAnchor="middle"
                    >
                      {label}
                    </text>
                  </g>
                );
              })()}
            </g>
          </svg>
        )}

        {/* Top-Left Stacked Canvas Overlays (Mode Banners + Step Documentation Notes) */}
        <div className="absolute top-3 left-3 z-10 flex flex-col items-start gap-2 pointer-events-none max-w-[calc(100%-24px)]">
          {/* Active Sacrificial Release Pick Mode Banner */}
          {pickReleaseMode && !regionZoomMode && activeReleaseConfig && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              className="pointer-events-auto flex flex-wrap items-center gap-2 px-2.5 py-1.5 rounded-lg bg-slate-900/92 border border-emerald-500/60 text-emerald-200 text-[11px] font-medium shadow-lg backdrop-blur-md"
            >
              <Crosshair className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>
                Keep Regions ({getMaterialById(materials, activeReleaseConfig.targetMaterialId).name} ·{' '}
                {activeReleaseConfig.side === 'front'
                  ? 'Front +Z'
                  : activeReleaseConfig.side === 'back'
                  ? 'Back -Z'
                  : 'Both ±Z'}
                ): Click dashed pocket or drag box to protect · Drag edges/handles to adjust X &amp; Z
              </span>
              <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 font-mono text-[10px]">
                {activeReleaseConfig.regions.length} kept
              </span>
              {activeReleaseConfig.regions.length > 0 && onClearReleaseRegions && (
                <button
                  type="button"
                  onClick={onClearReleaseRegions}
                  className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-rose-950/60 text-slate-300 hover:text-rose-200 text-[10px]"
                >
                  Clear
                </button>
              )}
              {onTogglePickReleaseMode && (
                <button
                  type="button"
                  onClick={onTogglePickReleaseMode}
                  className="px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-semibold"
                >
                  Done
                </button>
              )}
            </div>
          )}

          {/* Active Magnifying Glass Mode Banner */}
          {regionZoomMode && (
            <div
              className={`pointer-events-auto flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-slate-900/90 border text-[11px] font-medium shadow-lg backdrop-blur-md transition-colors ${
                ctrlKeyDown
                  ? 'border-amber-500/60 text-amber-300'
                  : 'border-sky-500/60 text-sky-300'
              }`}
            >
              <Search
                className={`w-3.5 h-3.5 shrink-0 ${
                  ctrlKeyDown ? 'text-amber-400' : 'text-sky-400'
                }`}
              />
              <span>
                {ctrlKeyDown
                  ? 'Ctrl held: Drag or click to zoom out · Preserves aspect ratio'
                  : 'Drag region to zoom · Click to zoom 2× · Hold Ctrl to zoom out'}
              </span>
              <button
                type="button"
                onClick={() => {
                  setRegionZoomMode(false);
                  setZoomSelection(null);
                }}
                className="ml-1 px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-slate-50 text-[10px]"
              >
                Done
              </button>
            </div>
          )}

          {/* Active Caliper Mode Banner */}
          {measureMode && !regionZoomMode && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              className="pointer-events-auto flex flex-col gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900/92 border border-amber-500/60 text-amber-200 text-[11px] font-medium shadow-lg backdrop-blur-md max-w-[min(92vw,740px)]"
            >
              <div className="flex flex-wrap items-center gap-2">
                <Ruler className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                {measurePoints.length === 2 ? (() => {
                  const dxNm = Math.abs(measurePoints[1].x - measurePoints[0].x);
                  const dyNm = Math.abs(measurePoints[1].y - measurePoints[0].y);
                  const distNm = Math.hypot(dxNm, dyNm);
                  return (
                    <>
                      <span className="font-mono text-[11px] text-amber-200">
                        ΔX {formatThickness(dxNm, thicknessUnit)} · ΔY {formatThickness(dyNm, thicknessUnit)} · L {formatThickness(distNm, thicknessUnit)}
                      </span>
                      <button
                        type="button"
                        onClick={handlePinActiveMeasurement}
                        className="flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/25 hover:bg-amber-500/35 border border-amber-400/70 text-amber-100 text-[10px] font-semibold transition-colors"
                        title="Pin this measurement to canvas and start another"
                      >
                        <Pin className="w-3 h-3" />
                        <span>Pin</span>
                      </button>
                    </>
                  );
                })() : (
                  <span>
                    {measurePoints.length === 0
                      ? autoPinMeasures
                        ? 'Click start & end points (auto-pins each span)'
                        : 'Click start point to measure'
                      : 'Click end point to measure'}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setAutoPinMeasures((v) => !v)}
                  aria-pressed={autoPinMeasures}
                  className={`flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium transition-colors ${
                    autoPinMeasures
                      ? 'bg-amber-500/25 border-amber-400/70 text-amber-100'
                      : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
                  }`}
                  title="When On, every completed measurement is automatically pinned so you can place multiple measurements rapidly"
                >
                  <Pin className="w-3 h-3" />
                  <span>Auto-Pin: {autoPinMeasures ? 'On' : 'Off'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCaliperSnap((v) => !v)}
                  aria-pressed={caliperSnap}
                  className={`flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium transition-colors ${
                    caliperSnap
                      ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300'
                      : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
                  }`}
                  title="Toggle snapping to polygon vertices, midpoints, and edges"
                >
                  <Magnet className="w-3 h-3" />
                  <span>Snap: {caliperSnap ? 'On' : 'Off'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCaliperAngleSnap((v) => !v)}
                  aria-pressed={caliperAngleSnap}
                  className={`flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium transition-colors ${
                    caliperAngleSnap
                      ? shiftKeyDown && measurePoints.length === 1
                        ? 'bg-violet-500/30 border-violet-400 text-violet-200'
                        : 'bg-sky-500/20 border-sky-500/60 text-sky-300'
                      : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
                  }`}
                  title="When On, holding Shift forces horizontal, vertical, or 45° measurement"
                >
                  <span>Shift H/V/45°: {caliperAngleSnap ? 'On' : 'Off'}</span>
                </button>
                {caliperAngleSnap && shiftKeyDown && measurePoints.length === 1 && (
                  <span className="px-1.5 py-0.5 rounded bg-violet-500/25 border border-violet-400/60 text-violet-200 text-[10px] font-mono font-semibold">
                    {(() => {
                      const target = activeSnapTarget?.point ?? hoverWorldPos;
                      if (!target) return '0/45/90°';
                      const { modeLabel } = constrainCaliperPoint(measurePoints[0], target);
                      return modeLabel === 'H' ? '0° (H)' : modeLabel === 'V' ? '90° (V)' : '45°';
                    })()}
                  </span>
                )}
                {measurePoints.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setMeasurePoints([]);
                      setActiveMeasureLabelOffsetPx(DEFAULT_MEASURE_LABEL_OFFSET_PX);
                    }}
                    className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-slate-50 text-[10px]"
                  >
                    Clear
                  </button>
                )}
                {pinnedMeasurements.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setPinnedMeasurements([])}
                    className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-rose-500/20 border border-slate-700 hover:border-rose-500/40 text-rose-300 text-[10px]"
                    title="Remove all pinned measurements"
                  >
                    Clear Pins ({pinnedMeasurements.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMeasureMode(false);
                    setMeasurePoints([]);
                  }}
                  className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-slate-50 text-[10px]"
                >
                  Done
                </button>
              </div>

              {pinnedMeasurements.length > 0 && (
                <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-slate-800/80 text-[10px]">
                  <span className="text-slate-400 mr-0.5">Pinned:</span>
                  {pinnedMeasurements.map((pm, pmIdx) => {
                    const dx = Math.abs(pm.p2.x - pm.p1.x);
                    const dy = Math.abs(pm.p2.y - pm.p1.y);
                    const dist = Math.hypot(dx, dy);
                    return (
                      <span
                        key={pm.id}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-950/80 border border-slate-700 font-mono text-slate-200"
                      >
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: pm.color }}
                        />
                        <span>
                          #{pmIdx + 1}: L {formatThickness(dist, thicknessUnit)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setPinnedMeasurements((prev) =>
                              prev.map((item) =>
                                item.id === pm.id
                                  ? {
                                      ...item,
                                      labelOffsetPx: {
                                        ...DEFAULT_MEASURE_LABEL_OFFSET_PX,
                                      },
                                    }
                                  : item
                              )
                            )
                          }
                          className="text-slate-400 hover:text-sky-300"
                          title="Reset label position"
                        >
                          <RotateCcw className="w-2.5 h-2.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPinnedMeasurements((prev) =>
                              prev.filter((item) => item.id !== pm.id)
                            )
                          }
                          className="text-slate-400 hover:text-rose-300"
                          title="Remove pinned measurement"
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      </span>
                    );
                  })}
                  <span className="text-slate-500 ml-auto hidden sm:inline">
                    Drag labels on canvas to reposition
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Compact Pinned Measurements HUD when Ruler Mode is closed */}
          {!measureMode && !regionZoomMode && pinnedMeasurements.length > 0 && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              className="pointer-events-auto flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900/90 border border-amber-500/45 text-amber-200 text-[10.5px] font-medium shadow-lg backdrop-blur-md"
            >
              <Pin className="w-3 h-3 text-amber-400 shrink-0" />
              <span className="font-mono text-amber-200">
                {pinnedMeasurements.length}{' '}
                {pinnedMeasurements.length === 1 ? 'measurement' : 'measurements'} pinned
              </span>
              <span className="text-[10px] text-slate-400 hidden sm:inline">
                (drag labels to move)
              </span>
              <button
                type="button"
                onClick={() => {
                  setMeasureMode(true);
                  setRegionZoomMode(false);
                  setStackProbeMode(false);
                  setCustomZTool('none');
                }}
                className="px-1.5 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-200 text-[10px]"
                title="Open Ruler to add more measurements"
              >
                + Measure
              </button>
              <button
                type="button"
                onClick={() => setPinnedMeasurements([])}
                className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-rose-500/20 border border-slate-700 hover:border-rose-500/40 text-slate-300 hover:text-rose-200 text-[10px]"
                title="Clear all pinned measurements"
              >
                Clear
              </button>
            </div>
          )}

          {/* Compact Pinned Stack Probes HUD when Stack Drawer is closed */}
          {showStackProbeHud && !stackProbeMode && !measureMode && !regionZoomMode && probedStacks.length > 0 && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              className="pointer-events-auto flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900/90 border border-cyan-500/45 text-cyan-200 text-[10.5px] font-medium shadow-lg backdrop-blur-md"
            >
              <Crosshair className="w-3 h-3 text-cyan-400 shrink-0" />
              <span className="font-mono text-cyan-200">
                {probedStacks.length}{' '}
                {probedStacks.length === 1 ? 'stack probe' : 'stack probes'}
              </span>
              <button
                type="button"
                onClick={cycleStackProbeVisibility}
                className="flex items-center gap-1 px-1.5 py-0.5 rounded border border-cyan-400/60 bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-100 text-[10px] transition-colors"
                title="Cycle stack probe display: All (Lines + Overlay) → Lines Only (Hide Overlay) → All Hidden"
              >
                <Eye className="w-2.5 h-2.5" />
                <span>View: All</span>
              </button>
              <button
                type="button"
                onClick={() => setShowStackLabelHoverInfo((v) => !v)}
                aria-pressed={showStackLabelHoverInfo}
                className={`flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] transition-colors ${
                  showStackLabelHoverInfo
                    ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-100'
                    : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
                }`}
                title="Show layer-by-layer thickness info when hovering over a stack probe label"
              >
                <Layers className="w-2.5 h-2.5" />
                <span>Hover Info: {showStackLabelHoverInfo ? 'On' : 'Off'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setStackProbeMode(true);
                  setMeasureMode(false);
                  setRegionZoomMode(false);
                  setCustomZTool('none');
                }}
                className="px-1.5 py-0.5 rounded bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-200 text-[10px]"
                title="Open Stack Thickness Inspector"
              >
                Inspect
              </button>
              <button
                type="button"
                onClick={() => {
                  setStackProbes([]);
                  setHoveredStackProbeId(null);
                  setStackProbeVisibility('all');
                }}
                className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-rose-500/20 border border-slate-700 hover:border-rose-500/40 text-slate-300 hover:text-rose-200 text-[10px]"
                title="Clear all stack probes"
              >
                Clear
              </button>
            </div>
          )}

          {/* Active Step Process Documentation Note Label / Floating Card */}
          {showNotes && hasActiveNotes && (
            notesMinimized ? (
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => setNotesMinimized(false)}
                title={trimmedActiveNotes}
                className="pointer-events-auto flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900/92 hover:bg-slate-800/95 border border-cyan-500/40 text-slate-200 text-[11px] shadow-lg backdrop-blur-md max-w-[min(320px,calc(100vw-48px))] transition-colors"
              >
                <FileText className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                <span className="font-mono text-[10px] font-semibold text-cyan-300 shrink-0">
                  {stepNumber && stepNumber > 0 ? `Step ${stepNumber} Note` : 'Note'}:
                </span>
                <span className="truncate text-slate-300">{trimmedActiveNotes}</span>
                <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
              </button>
            ) : (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                onWheel={(e) => e.stopPropagation()}
                className="pointer-events-auto flex flex-col bg-slate-900/92 backdrop-blur-md border border-cyan-500/40 rounded-xl shadow-2xl overflow-hidden max-w-[min(340px,calc(100vw-48px))]"
              >
                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-slate-950/80 border-b border-slate-800/90">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <FileText className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-cyan-300 shrink-0">
                      {stepNumber && stepNumber > 0 ? `Step ${stepNumber} Note` : 'Step Note'}
                    </span>
                    {activeStepTitle && (
                      <span
                        className="text-[11px] text-slate-400 truncate"
                        title={activeStepTitle}
                      >
                        · {activeStepTitle}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setNotesMinimized(true)}
                      className="p-0.5 rounded text-slate-400 hover:text-slate-50 hover:bg-slate-800 transition-colors"
                      title="Collapse note label"
                      aria-label="Collapse step note"
                    >
                      <ChevronUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowNotes(false)}
                      className="p-0.5 rounded text-slate-400 hover:text-rose-300 hover:bg-slate-800 transition-colors"
                      title="Hide step note overlay"
                      aria-label="Hide step note overlay"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="px-3 py-2 max-h-32 overflow-y-auto text-xs text-slate-200 leading-relaxed whitespace-pre-wrap break-words select-text">
                  {trimmedActiveNotes}
                </div>
              </div>
            )
          )}
        </div>

        {/* Floating Later Process Step Inset (Top-Right when earlier step is selected) */}
        {finalInsetData && (() => {
            const {
              insetVbW,
              insetVbH,
              fMinX,
              fMaxX,
              fMinY,
              fMaxY,
              fSpanX,
              fSpanY,
              toInset,
              polygonItems,
              frameRects,
              datumLeft,
              datumRight,
            } = finalInsetData;

            // Main canvas visible world bounds for zoomed-in ROI indicator
            let showRoiBox = false;
            let roiX1 = 0;
            let roiX2 = 0;
            let roiY1 = 0;
            let roiY2 = 0;
            let roiP1 = { x: 0, y: 0 };
            let roiP2 = { x: 0, y: 0 };
            if (lockedMetrics !== null) {
              const visLeftWx = ((0 - pan.x) / zoom - effectivePaddingX) / scaleX;
              const visRightWx = ((svgWidth - pan.x) / zoom - effectivePaddingX) / scaleX;
              const visTopWy = zTransform.unmapY(
                effectiveMinY + (effectiveDatumScreenY - (0 - pan.y) / zoom) / scaleY
              );
              const visBotWy = zTransform.unmapY(
                effectiveMinY + (effectiveDatumScreenY - (svgHeight - pan.y) / zoom) / scaleY
              );
              showRoiBox =
                visRightWx - visLeftWx < fSpanX * 0.88 ||
                visTopWy - visBotWy < fSpanY * 0.88;
              if (showRoiBox) {
                roiX1 = Math.max(fMinX, Math.min(fMaxX, visLeftWx));
                roiX2 = Math.max(fMinX, Math.min(fMaxX, visRightWx));
                roiY1 = Math.max(fMinY, Math.min(fMaxY, visBotWy));
                roiY2 = Math.max(fMinY, Math.min(fMaxY, visTopWy));
                roiP1 = toInset(roiX1, roiY2);
                roiP2 = toInset(roiX2, roiY1);
              }
            }

            const options = insetStepOptions ?? [];
            const currentOptionIdx =
              selectedInsetStepIndex !== undefined
                ? options.findIndex((o) => o.stepIndex === selectedInsetStepIndex)
                : options.length - 1;

            return (
              <div
                ref={insetRef}
                onPointerDown={(e) => e.stopPropagation()}
                onWheel={(e) => e.stopPropagation()}
                style={
                  insetPos
                    ? { left: `${insetPos.x}px`, top: `${insetPos.y}px` }
                    : undefined
                }
                className={`absolute z-20 flex flex-col bg-slate-900/92 backdrop-blur-md border border-emerald-500/40 rounded-xl shadow-2xl overflow-hidden ${
                  insetPos ? '' : 'top-3 right-3'
                } ${
                  insetDrag
                    ? 'ring-2 ring-emerald-400/50 select-none'
                    : insetPos
                    ? ''
                    : 'transition-[width] duration-150'
                } ${
                  insetExpanded
                    ? 'w-72 sm:w-96'
                    : 'w-52 sm:w-64'
                }`}
              >
                {/* Inset Header (Drag Handle) */}
                <div
                  onPointerDown={startInsetDrag}
                  onDoubleClick={() => setInsetPos(null)}
                  title="Drag to move inset (double-click to reset position)"
                  className={`flex items-center justify-between gap-1.5 px-2 py-1.5 bg-slate-950/85 border-b border-slate-800 text-[11px] select-none touch-none ${
                    insetDrag ? 'cursor-grabbing' : 'cursor-grab'
                  }`}
                >
                  <div className="flex items-center gap-1 min-w-0">
                    <GripVertical className="w-3 h-3 text-slate-500 shrink-0" />
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                    <span
                      className={`px-1 py-0.5 rounded font-mono text-[9px] font-semibold shrink-0 border ${
                        isInsetFinalStep
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                      }`}
                    >
                      {isInsetFinalStep ? 'FINAL' : 'STEP'}
                    </span>
                    <span className="text-slate-300 font-mono text-[10px] shrink-0">
                      {finalStepNumber}/{totalSteps}
                    </span>
                    {options.length <= 1 && finalStepTitle && (
                      <span className="text-slate-400 truncate text-[10px]" title={finalStepTitle}>
                        {finalStepTitle}
                      </span>
                    )}
                  </div>
                  <div
                    className="flex items-center gap-0.5 shrink-0"
                    onPointerDown={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                  >
                    {insetPos && (
                      <button
                        type="button"
                        onClick={() => setInsetPos(null)}
                        className="p-1 rounded text-slate-400 hover:text-emerald-300 hover:bg-slate-800 transition-colors"
                        title="Reset inset to top-right corner"
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                    )}
                    {onSelectFinalStep && (
                      <button
                        type="button"
                        onClick={onSelectFinalStep}
                        className="p-1 rounded text-slate-400 hover:text-emerald-300 hover:bg-slate-800 transition-colors"
                        title={`Jump to step (${finalStepNumber}/${totalSteps})`}
                      >
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setInsetExpanded((v) => !v)}
                      className="p-1 rounded text-slate-400 hover:text-slate-50 hover:bg-slate-800 transition-colors"
                      title={insetExpanded ? 'Compact inset' : 'Expand inset'}
                    >
                      {insetExpanded ? (
                        <Minimize2 className="w-3 h-3" />
                      ) : (
                        <Maximize2 className="w-3 h-3" />
                      )}
                    </button>
                    {onToggleFinalInset && (
                      <button
                        type="button"
                        onClick={onToggleFinalInset}
                        className="p-1 rounded text-slate-400 hover:text-rose-300 hover:bg-slate-800 transition-colors"
                        title="Hide inset"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Inset Step Selector (when multiple later steps are available) */}
                {options.length > 1 && onChangeInsetStep && (
                  <div className="flex items-center gap-1 px-2 py-1 bg-slate-900/95 border-b border-slate-800/90 text-[10px]">
                    <button
                      type="button"
                      disabled={currentOptionIdx <= 0}
                      onClick={() => {
                        if (currentOptionIdx > 0) {
                          onChangeInsetStep(options[currentOptionIdx - 1].stepIndex);
                        }
                      }}
                      className="p-0.5 rounded text-slate-400 hover:text-slate-50 hover:bg-slate-800 disabled:opacity-30 disabled:pointer-events-none transition-colors shrink-0"
                      title="Previous later step"
                    >
                      <ChevronLeft className="w-3 h-3" />
                    </button>
                    <select
                      value={selectedInsetStepIndex ?? options[options.length - 1].stepIndex}
                      onChange={(e) => onChangeInsetStep(Number(e.target.value))}
                      aria-label="Select step to preview in inset"
                      className="flex-1 min-w-0 bg-slate-950/90 hover:bg-slate-800/90 text-slate-200 border border-slate-700/70 focus:border-emerald-500/60 rounded px-1.5 py-0.5 text-[10px] font-mono truncate focus:outline-none cursor-pointer"
                      title={finalStepTitle ? `Step ${finalStepNumber}/${totalSteps}: ${finalStepTitle}` : undefined}
                    >
                      {options.map((opt, idx) => {
                        const isLast = idx === options.length - 1;
                        return (
                          <option
                            key={opt.stepIndex}
                            value={opt.stepIndex}
                            className="bg-slate-900 text-slate-100"
                          >
                            {opt.stepNumber}/{totalSteps} · {opt.title}
                            {isLast ? ' (Final)' : ''}
                          </option>
                        );
                      })}
                    </select>
                    <button
                      type="button"
                      disabled={currentOptionIdx < 0 || currentOptionIdx >= options.length - 1}
                      onClick={() => {
                        if (currentOptionIdx >= 0 && currentOptionIdx < options.length - 1) {
                          onChangeInsetStep(options[currentOptionIdx + 1].stepIndex);
                        }
                      }}
                      className="p-0.5 rounded text-slate-400 hover:text-slate-50 hover:bg-slate-800 disabled:opacity-30 disabled:pointer-events-none transition-colors shrink-0"
                      title="Next later step"
                    >
                      <ChevronRight className="w-3 h-3" />
                    </button>
                  </div>
                )}

                {/* Inset Mini Cross-Section SVG (also draggable) */}
                <div
                  onPointerDown={startInsetDrag}
                  onDoubleClick={() => setInsetPos(null)}
                  title="Drag to move inset (double-click to reset position)"
                  style={{ backgroundColor: canvasBgColor }}
                  className={`relative w-full select-none touch-none ${
                    insetDrag ? 'cursor-grabbing' : 'cursor-grab'
                  } ${
                    insetExpanded ? 'h-44 sm:h-52' : 'h-28 sm:h-36'
                  }`}
                >
                  <svg
                    viewBox={`0 0 ${insetVbW} ${insetVbH}`}
                    className="w-full h-full block pointer-events-none"
                    preserveAspectRatio="xMidYMid meet"
                  >
                    <SvgPatterns materials={materials} idPrefix="final-inset-" rasterize />

                    {/* Final step layer polygons (memoized SVG paths) */}
                    <g>
                      {polygonItems.map((item) => (
                        <path
                          key={item.id}
                          d={item.d}
                          fill={
                            renderMode === 'hatch'
                              ? `url(#final-inset-mat-fill-${item.matId})`
                              : item.matColor
                          }
                          stroke={showOutlines ? item.strokeColor : 'none'}
                          strokeWidth={showOutlines ? '0.9' : '0'}
                        />
                      ))}
                    </g>

                    {/* Mounted tape frames if present on final step */}
                    {frameRects.map((fr) => (
                      <g key={fr.key}>
                        <rect
                          x={fr.leftX}
                          y={fr.yMinPx}
                          width={8}
                          height={fr.clampH}
                          fill="#0284c7"
                          fillOpacity="0.65"
                        />
                        <rect
                          x={fr.rightX}
                          y={fr.yMinPx}
                          width={8}
                          height={fr.clampH}
                          fill="#0284c7"
                          fillOpacity="0.65"
                        />
                      </g>
                    ))}

                    {/* Datum reference line */}
                    {showAxesAndLabels && (
                      <line
                        x1={datumLeft.x}
                        y1={datumLeft.y}
                        x2={datumRight.x}
                        y2={datumRight.y}
                        stroke="#475569"
                        strokeWidth="0.9"
                      />
                    )}

                    {/* Zoomed-in region indicator matching current main viewport */}
                    {showRoiBox && roiX2 > roiX1 && roiY2 > roiY1 && (
                      <rect
                        x={roiP1.x}
                        y={roiP1.y}
                        width={Math.max(4, roiP2.x - roiP1.x)}
                        height={Math.max(4, roiP2.y - roiP1.y)}
                        fill="rgba(56, 189, 248, 0.14)"
                        stroke="#38bdf8"
                        strokeWidth="1.2"
                        strokeDasharray="3 2"
                        rx="1.5"
                      />
                    )}
                  </svg>
                </div>
              </div>
            );
          })()}

        {/* FLOATING QUICK-ACTION HUD (Bottom-Right) - Always accessible on canvas */}
        <div className="absolute bottom-3 right-3 z-10 flex items-center gap-1 bg-slate-900/90 backdrop-blur-md border border-slate-700/80 shadow-2xl rounded-xl p-1 text-xs">
          <button
            onClick={() => zoomAroundPoint(zoom * 0.85, svgWidth / 2, svgHeight / 2)}
            className="p-1.5 rounded-lg text-slate-300 hover:text-slate-50 hover:bg-slate-800 transition-colors"
            title="Zoom Out (-)"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => {
              const next = !regionZoomMode;
              setRegionZoomMode(next);
              setZoomSelection(null);
              if (next) {
                setMeasureMode(false);
                setStackProbeMode(false);
                setCustomZTool('none');
                if (pickReleaseMode && onTogglePickReleaseMode) {
                  onTogglePickReleaseMode();
                }
              }
            }}
            className={`p-1.5 rounded-lg transition-colors ${
              regionZoomMode
                ? 'bg-sky-500 text-white shadow-sm'
                : 'text-slate-300 hover:text-slate-50 hover:bg-slate-800'
            }`}
            title="Magnifying Glass: Drag or click to zoom in (hold Ctrl to zoom out)"
          >
            <Search className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={fitToScreen}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium text-[11px] shadow-sm transition-all active:scale-95"
            title="Resize / Fit Wafer to Screen (F)"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span>Fit</span>
          </button>
          <button
            onClick={() => zoomAroundPoint(zoom * 1.18, svgWidth / 2, svgHeight / 2)}
            className="p-1.5 rounded-lg text-slate-300 hover:text-slate-50 hover:bg-slate-800 transition-colors"
            title="Zoom In (+)"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Hover Layer Inspector Tooltip */}
        {(hoveredGhostPolygon || hoveredPolygon) &&
          !zoomSelection &&
          !measureMode &&
          !stackProbeMode &&
          !draggingProbeId &&
          !hoveredStackProbeId &&
          draggingBreakpointIdx === null &&
          customZTool === 'none' && (() => {
            const activePoly = (pickReleaseMode && hoveredGhostPolygon) || hoveredPolygon;
            if (!activePoly) return null;
            const isGhostTarget = Boolean(pickReleaseMode && hoveredGhostPolygon);
            const mat = getMaterialById(materials, activePoly.materialId);
            const zSpanNm = Math.round(activePoly.yMax - activePoly.yMin);
            const localNm = hoverWorldPos
              ? computeLocalThicknessAtPoint(activePoly, hoverWorldPos.x, hoverWorldPos.y)
              : null;
            const isSubstrateOrigin = Boolean(activePoly.stepId?.startsWith('substrate_'));
            const originStep =
              activePoly.stepId && !isSubstrateOrigin
                ? stepById.get(activePoly.stepId)
                : undefined;
            const originNote = originStep?.notes?.trim() || '';
            const hasOriginNote = originNote.length > 0;
            const tooltipMaxW = hasOriginNote ? 280 : 230;
            const tooltipMaxH =
              (hasOriginNote ? 175 : 108) + (activePoly.annealTag ? 28 : 0);

            return (
              <div
                className={`absolute pointer-events-none z-20 px-3 py-2 rounded-xl bg-slate-900/95 border text-slate-50 shadow-2xl backdrop-blur-md max-w-[270px] ${
                  isGhostTarget ? 'border-emerald-500/60' : 'border-sky-500/50'
                }`}
                style={{
                  left: `${Math.min(Math.max(10, svgWidth - tooltipMaxW), Math.max(10, mousePos.x + 15))}px`,
                  top: `${Math.max(10, Math.min(Math.max(10, svgHeight - tooltipMaxH), mousePos.y - 78))}px`,
                }}
              >
                <div className="space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-3 h-3 rounded-full border border-white/20 shrink-0"
                        style={{ backgroundColor: mat.color }}
                      />
                      <span className="font-semibold text-sky-300 truncate">{mat.name}</span>
                    </div>
                    <span className="text-[10px] text-slate-400 capitalize shrink-0">
                      {mat.category}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono space-y-0.5 pt-0.5">
                    <div className="flex items-center justify-between gap-3 text-slate-100">
                      <span className="text-slate-400">Local Thickness:</span>
                      <span className="font-semibold text-emerald-300">
                        {formatThickness(localNm ?? zSpanNm, thicknessUnit)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3 text-slate-300">
                      <span className="text-slate-400">Total Z-Span:</span>
                      <span>{formatThickness(zSpanNm, thicknessUnit)}</span>
                    </div>
                  </div>
                  {activePoly.annealTag && (() => {
                    const tag = activePoly.annealTag;
                    const fromMat = tag.convertedFromMaterialId
                      ? getMaterialById(materials, tag.convertedFromMaterialId)
                      : undefined;
                    const meta = [
                      tag.temperatureC !== undefined ? `${tag.temperatureC}°C` : null,
                      tag.ambient || null,
                    ].filter(Boolean).join(' · ');
                    return (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5 border-t border-slate-800/80 text-[10px]">
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-amber-300 font-semibold leading-none">
                          {tag.label}
                        </span>
                        {fromMat && (
                          <span className="text-slate-300 truncate">
                            from {fromMat.formula}
                          </span>
                        )}
                        {meta && (
                          <span className="text-slate-400 font-mono truncate">
                            {meta}
                          </span>
                        )}
                      </div>
                    );
                  })()}
                  {activePoly.stepId && (
                    <div className="text-[10px] text-slate-400 pt-0.5 border-t border-slate-800/80 truncate">
                      {isSubstrateOrigin
                        ? 'Origin: Starting Substrate Stack'
                        : originStep
                        ? `Step ${originStep.stepNumber}: ${originStep.title}`
                        : `Step: ${activePoly.stepId}`}
                    </div>
                  )}
                  {hasOriginNote && (
                    <div className="pt-1 border-t border-slate-800/80 space-y-0.5">
                      <div className="flex items-center gap-1 text-[10px] font-semibold text-cyan-300">
                        <FileText className="w-3 h-3 text-cyan-400 shrink-0" />
                        <span>Notes</span>
                      </div>
                      <p className="text-[11px] text-slate-200 leading-snug whitespace-pre-wrap break-words line-clamp-4">
                        {originNote}
                      </p>
                    </div>
                  )}
                  {isGhostTarget && (
                    <div className="text-[10px] font-semibold text-emerald-300 pt-0.5 border-t border-emerald-500/30">
                      Click to keep intact (exclude from etch)
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

        {/* Stack Probe Label Hover Thickness Breakdown Card */}
        {showStackProbeLines &&
          showStackLabelHoverInfo &&
          hoveredStackProbeId &&
          !draggingProbeId &&
          !zoomSelection && (() => {
            const idx = probedStacks.findIndex((s) => s.probe.id === hoveredStackProbeId);
            if (idx < 0) return null;
            const { probe, label, color, sample } = probedStacks[idx];
            const baseline = idx > 0 ? probedStacks[0].sample : null;
            const deltaTopNm = baseline
              ? Math.round(
                  (sample.surfaceTopY - sample.stackBottomY) -
                    (baseline.surfaceTopY - baseline.stackBottomY)
                )
              : null;

            const invZ = 1 / Math.max(0.12, zoom);
            const unscaledX = toScreen(probe.xNm, 0).x;
            const unscaledLineTopY = toScreen(0, rawMaxY).y - 26 * invZ;
            const anchorX = unscaledX * zoom + pan.x;
            const anchorY = unscaledLineTopY * zoom + pan.y;

            const cardW = 252;
            const estCardH = Math.min(250, 74 + Math.max(1, sample.layersTopToBottom.length) * 20);
            const leftPx = Math.max(10, Math.min(Math.max(10, svgWidth - cardW - 10), anchorX - cardW / 2));
            const topPx =
              anchorY + 4 + estCardH > svgHeight - 10
                ? Math.max(10, anchorY - 24 - estCardH)
                : Math.max(10, anchorY + 4);

            return (
              <div
                className="absolute pointer-events-none z-30 w-[252px] rounded-xl bg-slate-900/96 border text-slate-50 shadow-2xl backdrop-blur-md overflow-hidden"
                style={{
                  left: `${leftPx}px`,
                  top: `${topPx}px`,
                  borderColor: `${color}88`,
                }}
              >
                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-slate-950/85 border-b border-slate-800">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="px-1.5 py-0.5 rounded font-mono text-[10px] font-bold shrink-0 border"
                      style={{
                        color,
                        borderColor: `${color}66`,
                        backgroundColor: `${color}1f`,
                      }}
                    >
                      {label}
                    </span>
                    <span className="font-mono text-[10.5px] text-slate-300 truncate">
                      X = {(probe.xNm / 1000).toFixed(2)} µm
                    </span>
                  </div>
                  {deltaTopNm !== null && (
                    <span className="font-mono text-[10px] text-amber-300 shrink-0">
                      ΔP1 {deltaTopNm >= 0 ? '+' : '-'}
                      {formatThickness(Math.abs(deltaTopNm), thicknessUnit)}
                    </span>
                  )}
                </div>

                <div className="px-2.5 py-1.5 bg-slate-950/55 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-x-2.5 gap-y-0.5 text-[10px] font-mono">
                  <span className="text-slate-400">
                    Total:{' '}
                    <strong className="text-slate-50">
                      {formatThickness(sample.totalMaterialThicknessNm, thicknessUnit)}
                    </strong>
                  </span>
                  {sample.hasSubstrateLayers && sample.hasOverlayers && (
                    <span className="text-slate-400">
                      Films:{' '}
                      <strong className="text-sky-300">
                        {formatThickness(sample.overlayerThicknessNm, thicknessUnit)}
                      </strong>
                    </span>
                  )}
                  <span className="text-slate-400">
                    Top Z:{' '}
                    <strong className="text-slate-200">
                      {formatThickness(sample.surfaceTopY - sample.stackBottomY, thicknessUnit)}
                    </strong>
                  </span>
                </div>

                <div className="divide-y divide-slate-800/60 max-h-44 overflow-hidden">
                  {sample.layersTopToBottom.length === 0 ? (
                    <div className="px-2.5 py-2 text-[10px] text-slate-500 italic">
                      No material at this X coordinate
                    </div>
                  ) : (
                    sample.layersTopToBottom.slice(0, 8).map((layer, lIdx) => (
                      <div
                        key={`hover_probe_layer_${lIdx}`}
                        className="flex items-center justify-between gap-2 px-2.5 py-1 text-[10.5px]"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`w-2.5 h-2.5 rounded-xs shrink-0 ${
                              layer.kind === 'gap'
                                ? 'border border-dashed border-slate-500 bg-transparent'
                                : 'border border-white/20'
                            }`}
                            style={
                              layer.kind === 'material'
                                ? { backgroundColor: layer.materialColor }
                                : undefined
                            }
                          />
                          <span className="truncate text-slate-200">{layer.materialName}</span>
                          {layer.annealTag && (
                            <span className="px-1 py-px rounded bg-amber-500/20 border border-amber-400/35 text-[8.5px] font-medium text-amber-300 shrink-0 leading-none">
                              {layer.annealTag.label}
                            </span>
                          )}
                          {layer.isSubstrate && (
                            <span className="text-[9px] font-mono text-slate-500 shrink-0">
                              Sub
                            </span>
                          )}
                        </div>
                        <span
                          className={`font-mono font-semibold shrink-0 ${
                            layer.kind === 'gap' ? 'text-amber-300/85' : 'text-emerald-300'
                          }`}
                        >
                          {formatThickness(layer.thicknessNm, thicknessUnit)}
                        </span>
                      </div>
                    ))
                  )}
                  {sample.layersTopToBottom.length > 8 && (
                    <div className="px-2.5 py-1 text-[9.5px] text-slate-400 text-center bg-slate-950/60">
                      +{sample.layersTopToBottom.length - 8} more layers
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
      </div>

      {/* Stack Thickness Multi-Location Inspector Drawer */}
      {stackProbeMode && (
        <aside
          onPointerDown={(e) => e.stopPropagation()}
          className="w-full md:w-80 lg:w-96 max-h-[56%] md:max-h-none flex flex-col border-t md:border-t-0 md:border-l border-slate-800 bg-slate-900/95 shrink-0 min-h-0"
        >
          {/* Drawer Header */}
          <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-800 bg-slate-950/75 shrink-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <Crosshair className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-100 truncate">
                Stack Thickness
              </span>
              {probedStacks.length > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 font-mono text-[10px] shrink-0">
                  {probedStacks.length}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setStackOptionsOpenMobile((v) => !v)}
                aria-expanded={stackOptionsOpenMobile}
                className={`md:hidden flex items-center gap-1 px-1.5 py-1 rounded border text-[10px] font-medium transition-colors ${
                  stackOptionsOpenMobile
                    ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200'
                    : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
                }`}
                title="Show or hide stack probe display options"
                aria-label="Stack probe display options"
              >
                <Eye className="w-3 h-3" />
                <span>View</span>
              </button>
              <button
                type="button"
                onClick={handleSampleThreeLocations}
                className="px-1.5 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] font-medium text-slate-200 transition-colors"
                title="Drop 3 probes across the wafer (15%, 50%, 85%)"
              >
                L / C / R
              </button>
              {probedStacks.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={handleCopyStackSummary}
                    className="flex items-center gap-1 px-1.5 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] font-medium text-slate-200 transition-colors"
                    title="Copy multi-location stack table (CSV)"
                  >
                    {stackCopied ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>{stackCopied ? 'Copied' : 'Copy'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStackProbes([]);
                      setStackProbeVisibility('all');
                    }}
                    className="p-1 rounded text-slate-400 hover:text-rose-300 hover:bg-slate-800 transition-colors"
                    title="Clear all probe locations"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setStackProbeMode(false)}
                className="p-1 rounded text-slate-400 hover:text-slate-50 hover:bg-slate-800 transition-colors"
                title="Close Stack Thickness Panel (Esc)"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Stack Probe Canvas Display Options (collapsible on mobile, always shown on desktop) */}
          <div
            className={`${
              stackOptionsOpenMobile ? 'block' : 'hidden md:block'
            } px-3 py-1.5 border-b border-slate-800/80 bg-slate-950/70 space-y-1.5 shrink-0`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[10.5px] text-slate-300">
                {showStackProbeLines ? (
                  <Eye className="w-3 h-3 text-cyan-400 shrink-0" />
                ) : (
                  <EyeOff className="w-3 h-3 text-slate-500 shrink-0" />
                )}
                <span>Canvas & overlay display</span>
              </span>
              <div
                className="inline-flex items-center rounded-md border border-slate-700 bg-slate-900 p-0.5 gap-0.5 shrink-0"
                role="group"
                aria-label="Stack probe canvas and overlay display"
              >
                {(
                  [
                    { id: 'all', label: 'All', title: 'Show probe lines, labels, and floating overlay window' },
                    { id: 'lines-only', label: 'Lines', title: 'Show probe lines & labels only (hide floating overlay window)' },
                    { id: 'hidden', label: 'Off', title: 'Hide probe lines, labels, and overlay window without clearing probes' },
                  ] as const
                ).map((opt) => {
                  const active = stackProbeVisibility === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setStackProbeVisibility(opt.id)}
                      aria-pressed={active}
                      title={opt.title}
                      className={`px-1.5 py-0.5 rounded text-[9.5px] font-semibold transition-colors ${
                        active
                          ? opt.id === 'all'
                            ? 'bg-cyan-500/25 text-cyan-200'
                            : opt.id === 'lines-only'
                            ? 'bg-sky-500/25 text-sky-200'
                            : 'bg-slate-700 text-slate-200'
                          : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[10.5px] text-slate-300">
                <Layers className="w-3 h-3 text-cyan-400 shrink-0" />
                <span>Thickness info in label on hover</span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={showStackLabelHoverInfo}
                onClick={() => setShowStackLabelHoverInfo((v) => !v)}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-semibold transition-colors shrink-0 ${
                  showStackLabelHoverInfo
                    ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200'
                    : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
                }`}
                title="Show layer-by-layer thickness breakdown when hovering over a stack probe label"
              >
                <span>{showStackLabelHoverInfo ? 'On' : 'Off'}</span>
              </button>
            </div>
          </div>

          {/* Scrollable Body: Live Cursor Readout + Pinned Locations List */}
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col">
          {/* Live Cursor Readout */}
          {(liveHoverStack || probedStacks.length === 0) && (
          <div className="px-3 py-2 border-b border-slate-800 bg-slate-950/50 shrink-0">
            {liveHoverStack ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-mono font-semibold text-cyan-300">
                    Cursor X = {(liveHoverStack.xNm / 1000).toFixed(2)} µm
                  </span>
                  <span className="font-mono font-bold text-slate-50">
                    Total: {formatThickness(liveHoverStack.totalMaterialThicknessNm, thicknessUnit)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] font-mono text-slate-400">
                  {liveHoverStack.hasSubstrateLayers && liveHoverStack.hasOverlayers && (
                    <span>
                      Films (excl. Sub):{' '}
                      <strong className="text-sky-300">
                        {formatThickness(liveHoverStack.overlayerThicknessNm, thicknessUnit)}
                      </strong>
                    </span>
                  )}
                  <span>
                    Top Z:{' '}
                    <strong className="text-slate-200">
                      {formatThickness(
                        liveHoverStack.surfaceTopY - liveHoverStack.stackBottomY,
                        thicknessUnit
                      )}
                    </strong>
                  </span>
                  <span>Layers: {liveHoverStack.layersTopToBottom.filter((l) => l.kind === 'material').length}</span>
                </div>
                {probedStacks.length === 0 && liveHoverStack.layersTopToBottom.length > 0 && (
                  <div className="pt-1 space-y-0.5">
                    {liveHoverStack.layersTopToBottom.map((layer, lIdx) => (
                      <div
                        key={`live_layer_${lIdx}`}
                        className="flex items-center justify-between gap-2 text-[10px]"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`w-2 h-2 rounded-xs shrink-0 ${
                              layer.kind === 'gap'
                                ? 'border border-dashed border-slate-400 bg-transparent'
                                : 'border border-white/15'
                            }`}
                            style={
                              layer.kind === 'material'
                                ? { backgroundColor: layer.materialColor }
                                : undefined
                            }
                          />
                          <span className="truncate text-slate-300">{layer.materialName}</span>
                          {layer.annealTag && (
                            <span className="px-1 py-px rounded bg-amber-500/20 border border-amber-400/35 text-[8.5px] font-medium text-amber-300 shrink-0 leading-none">
                              {layer.annealTag.label}
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-slate-200 shrink-0">
                          {formatThickness(layer.thicknessNm, thicknessUnit)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <p className="text-[11px] text-slate-400">
                Tap anywhere on the cross-section to pin a location, or drag pins horizontally to compare sites.
              </p>
            )}
          </div>
          )}

          {/* Pinned Locations List */}
          <div className="p-2.5 space-y-2.5">
            {probedStacks.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/50 p-4 text-center space-y-2">
                <p className="text-xs font-medium text-slate-300">No pinned locations yet</p>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Click different regions on the wafer (e.g. trench, mesa, field oxide) or use{' '}
                  <span className="text-slate-300 font-medium">L / C / R</span> above to compare layer thicknesses side-by-side.
                </p>
              </div>
            ) : (
              probedStacks.map(({ probe, label, color, sample }, idx) => {
                const baseline = idx > 0 ? probedStacks[0].sample : null;
                const deltaTopNm = baseline
                  ? Math.round(
                      (sample.surfaceTopY - sample.stackBottomY) -
                        (baseline.surfaceTopY - baseline.stackBottomY)
                    )
                  : null;
                const deltaStackNm = baseline
                  ? Math.round(sample.totalMaterialThicknessNm - baseline.totalMaterialThicknessNm)
                  : null;

                return (
                  <div
                    key={probe.id}
                    className="rounded-xl border border-slate-800 bg-slate-950/85 overflow-hidden shadow-sm"
                  >
                    {/* Location Header */}
                    <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-slate-900/90 border-b border-slate-800">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="px-1.5 py-0.5 rounded font-mono text-[10px] font-bold shrink-0 border"
                          style={{
                            color,
                            borderColor: `${color}55`,
                            backgroundColor: `${color}1a`,
                          }}
                        >
                          {label}
                        </span>
                        <label className="flex items-center gap-1 text-[10px] text-slate-400 font-mono">
                          <span>X:</span>
                          <input
                            type="number"
                            step="0.05"
                            min={0}
                            max={Number((waferWidth / 1000).toFixed(3))}
                            value={Number((probe.xNm / 1000).toFixed(2))}
                            onChange={(e) => {
                              const vUm = parseFloat(e.target.value);
                              if (!Number.isFinite(vUm)) return;
                              const clamped = Math.max(
                                0,
                                Math.min(waferWidth, Math.round(vUm * 1000))
                              );
                              setStackProbes((prev) =>
                                prev.map((p) => (p.id === probe.id ? { ...p, xNm: clamped } : p))
                              );
                            }}
                            className="w-16 bg-slate-950 border border-slate-700 focus:border-cyan-500 rounded px-1.5 py-0.5 text-[11px] font-mono text-slate-100 focus:outline-none"
                          />
                          <span>µm</span>
                        </label>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setStackProbes((prev) => prev.filter((p) => p.id !== probe.id))
                        }
                        className="p-1 rounded text-slate-500 hover:text-rose-300 hover:bg-slate-800 transition-colors shrink-0"
                        title={`Remove ${label}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>

                    {/* Stack Totals & Delta vs P1 */}
                    <div className="px-2.5 py-1.5 bg-slate-950/60 border-b border-slate-800/70 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[10px] font-mono">
                      <div className="flex items-center gap-2.5">
                        <span className="text-slate-400">
                          Total:{' '}
                          <strong className="text-slate-50 text-[11px]">
                            {formatThickness(sample.totalMaterialThicknessNm, thicknessUnit)}
                          </strong>
                        </span>
                        {sample.hasSubstrateLayers && sample.hasOverlayers && (
                          <span className="text-slate-400">
                            Films:{' '}
                            <strong className="text-sky-300">
                              {formatThickness(sample.overlayerThicknessNm, thicknessUnit)}
                            </strong>
                          </span>
                        )}
                      </div>
                      {deltaTopNm !== null && deltaStackNm !== null && (
                        <span
                          className="text-amber-300/90"
                          title={`Difference vs P1: Surface ΔZ ${deltaTopNm >= 0 ? '+' : ''}${formatThickness(deltaTopNm, thicknessUnit)}, Total Stack ${deltaStackNm >= 0 ? '+' : ''}${formatThickness(deltaStackNm, thicknessUnit)}`}
                        >
                          ΔP1: {deltaTopNm >= 0 ? '+' : '-'}
                          {formatThickness(Math.abs(deltaTopNm), thicknessUnit)}
                        </span>
                      )}
                    </div>

                    {/* Layer-by-Layer Stack Breakdown (Top -> Bottom) */}
                    <div className="divide-y divide-slate-800/50">
                      {sample.layersTopToBottom.length === 0 ? (
                        <div className="px-2.5 py-2 text-[10px] text-slate-500 italic">
                          No material at this X coordinate (etched/diced trench)
                        </div>
                      ) : (
                        sample.layersTopToBottom.map((layer, lIdx) => (
                          <div
                            key={`${probe.id}_layer_${lIdx}`}
                            className={`flex items-center justify-between gap-2 px-2.5 py-1 text-[11px] ${
                              layer.kind === 'gap' ? 'bg-slate-900/40 text-slate-400' : ''
                            }`}
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className={`w-2.5 h-2.5 rounded-xs shrink-0 ${
                                  layer.kind === 'gap'
                                    ? 'border border-dashed border-slate-500 bg-transparent'
                                    : 'border border-white/20'
                                }`}
                                style={
                                  layer.kind === 'material'
                                    ? { backgroundColor: layer.materialColor }
                                    : undefined
                                }
                              />
                              <span className="truncate text-slate-200">
                                {layer.materialName}
                              </span>
                              {layer.annealTag && (
                                <span
                                  className="px-1 py-px rounded bg-amber-500/20 border border-amber-400/35 text-[8.5px] font-medium text-amber-300 shrink-0 leading-none"
                                  title={[
                                    layer.annealTag.convertedFromMaterialId
                                      ? `Converted from ${getMaterialById(materials, layer.annealTag.convertedFromMaterialId).name}`
                                      : null,
                                    layer.annealTag.temperatureC !== undefined
                                      ? `${layer.annealTag.temperatureC}°C`
                                      : null,
                                    layer.annealTag.ambient || null,
                                  ]
                                    .filter(Boolean)
                                    .join(' · ') || undefined}
                                >
                                  {layer.annealTag.label}
                                </span>
                              )}
                              {layer.isSubstrate && (
                                <span className="text-[9px] font-mono text-slate-500 shrink-0">
                                  Sub
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2 shrink-0 font-mono">
                              <span className="text-[9px] text-slate-500 hidden xl:inline">
                                {formatThickness(layer.yBottom, thicknessUnit)}–
                                {formatThickness(layer.yTop, thicknessUnit)}
                              </span>
                              <span
                                className={`font-semibold ${
                                  layer.kind === 'gap' ? 'text-amber-300/80' : 'text-emerald-300'
                                }`}
                              >
                                {formatThickness(layer.thicknessNm, thicknessUnit)}
                              </span>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
          </div>

          {/* Manual Coordinate Entry */}
          <div className="px-2.5 py-1.5 md:py-2 border-t border-slate-800 bg-slate-950/80 flex items-center gap-1.5 shrink-0">
            <input
              type="number"
              step="0.1"
              min={0}
              max={Number((waferWidth / 1000).toFixed(3))}
              value={manualProbeXUm}
              onChange={(e) => setManualProbeXUm(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddManualProbe();
                }
              }}
              placeholder={`X (0–${(waferWidth / 1000).toFixed(1)} µm)`}
              className="flex-1 min-w-0 bg-slate-900 border border-slate-700 focus:border-cyan-500 rounded-lg px-2 py-1 text-[11px] font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={handleAddManualProbe}
              disabled={!manualProbeXUm.trim()}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 disabled:pointer-events-none text-white text-[11px] font-semibold transition-colors shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add</span>
            </button>
          </div>
        </aside>
      )}
      </div>

      {/* Bottom Step Scrub & Playback Bar (below cross-section viewport) */}
      {stepNumber !== undefined && (
        <div
          className={`${
            isCssFullscreen ? 'flex' : 'hidden lg:flex'
          } items-center gap-2 px-2.5 h-9 shrink-0 bg-slate-900/95 border-t border-slate-800 select-none`}
        >
          {/* Transport Buttons: First, Prev, Play/Pause, Next, Last */}
          <div className="flex items-center gap-1 shrink-0">
            {onSelectStepIndex && (
              <button
                type="button"
                onClick={() => onSelectStepIndex(-1)}
                disabled={stepNumber <= 0}
                className="p-1 rounded bg-slate-800 border border-slate-700/80 text-slate-300 hover:text-slate-50 hover:bg-slate-700 disabled:opacity-30 disabled:pointer-events-none transition-colors"
                title="Jump to Starting Substrate (Step 0)"
                aria-label="Jump to Starting Substrate"
              >
                <SkipBack className="w-3 h-3" />
              </button>
            )}

            {onPrevStep && (
              <button
                type="button"
                onClick={onPrevStep}
                disabled={!canPrevStep}
                className="p-1 rounded bg-slate-800 border border-slate-700/80 text-slate-300 hover:text-slate-50 hover:bg-slate-700 disabled:opacity-30 disabled:pointer-events-none transition-colors"
                title="Previous Step"
                aria-label="Previous Step"
              >
                <ChevronLeft className="w-3 h-3" />
              </button>
            )}

            {onTogglePlay && (
              <button
                type="button"
                onClick={onTogglePlay}
                disabled={!totalSteps}
                className={`flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-semibold transition-colors disabled:opacity-35 disabled:pointer-events-none whitespace-nowrap ${
                  isPlaying
                    ? 'bg-amber-500/20 border-amber-500/45 text-amber-300 hover:bg-amber-500/30'
                    : 'bg-sky-600 hover:bg-sky-500 border-sky-500/70 text-white shadow-sm'
                }`}
                title={
                  !totalSteps
                    ? 'Add at least one process step to play'
                    : isPlaying
                    ? 'Pause Process Playback'
                    : 'Play Process Sequence'
                }
                aria-label={isPlaying ? 'Pause Process Playback' : 'Play Process Sequence'}
              >
                {isPlaying ? (
                  <Pause className="w-3 h-3 fill-current shrink-0" />
                ) : (
                  <Play className="w-3 h-3 fill-current shrink-0" />
                )}
                <span>{isPlaying ? 'Pause' : 'Play'}</span>
              </button>
            )}

            {onNextStep && (
              <button
                type="button"
                onClick={onNextStep}
                disabled={!canNextStep}
                className="p-1 rounded bg-slate-800 border border-slate-700/80 text-slate-300 hover:text-slate-50 hover:bg-slate-700 disabled:opacity-30 disabled:pointer-events-none transition-colors"
                title="Next Step"
                aria-label="Next Step"
              >
                <ChevronRight className="w-3 h-3" />
              </button>
            )}

            {onSelectStepIndex && (
              <button
                type="button"
                onClick={() => {
                  if ((totalSteps ?? 0) > 0) {
                    onSelectStepIndex((totalSteps ?? 1) - 1);
                  }
                }}
                disabled={!totalSteps || stepNumber >= totalSteps}
                className="p-1 rounded bg-slate-800 border border-slate-700/80 text-slate-300 hover:text-slate-50 hover:bg-slate-700 disabled:opacity-30 disabled:pointer-events-none transition-colors"
                title={`Jump to Last Step (Step ${totalSteps ?? 0})`}
                aria-label="Jump to Last Step"
              >
                <SkipForward className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Interactive Step Scrub Slider */}
          {(() => {
            const total = totalSteps ?? steps?.length ?? 0;
            const currentIdx = stepNumber - 1; // -1 = Sub, 0..total-1 = Steps
            const pct =
              total > 0
                ? Math.max(0, Math.min(100, ((currentIdx + 1) / total) * 100))
                : 0;
            return (
              <div className="flex items-center gap-2 flex-1 min-w-0">
                <button
                  type="button"
                  onClick={() => onSelectStepIndex?.(-1)}
                  disabled={!onSelectStepIndex}
                  className={`text-[10px] font-mono px-1 py-0.5 rounded transition-colors shrink-0 ${
                    currentIdx === -1
                      ? 'text-emerald-300 font-semibold'
                      : 'text-slate-400 hover:text-emerald-300'
                  }`}
                  title="Jump to Starting Substrate"
                >
                  Sub
                </button>

                <div className="relative flex-1 min-w-[80px] h-5 flex items-center">
                  {/* Track */}
                  <div className="w-full h-1.5 rounded-full bg-slate-800 border border-slate-700/70 overflow-hidden pointer-events-none">
                    <div
                      className="h-full bg-sky-500/85 transition-[width] duration-75"
                      style={{ width: `${pct}%` }}
                    />
                  </div>

                  {/* Milestone Bookmark Markers on Scrub Track */}
                  {total > 0 &&
                    steps?.map((s, idx) => {
                      if (!s.bookmarked) return null;
                      const markerPct = ((idx + 1) / total) * 100;
                      return (
                        <span
                          key={s.id}
                          className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-amber-400/90 pointer-events-none"
                          style={{ left: `${markerPct}%` }}
                        />
                      );
                    })}

                  {/* Scrub Handle */}
                  <div
                    className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full border-2 border-slate-950 shadow pointer-events-none transition-[left] duration-75 ${
                      currentIdx === -1 ? 'bg-emerald-400' : 'bg-sky-400'
                    }`}
                    style={{ left: `${pct}%` }}
                  />

                  {/* Accessible Range Input Overlay */}
                  <input
                    type="range"
                    min={-1}
                    max={Math.max(-1, total - 1)}
                    step={1}
                    value={currentIdx}
                    disabled={!onSelectStepIndex || total === 0}
                    onChange={(e) => {
                      onSelectStepIndex?.(parseInt(e.target.value, 10));
                    }}
                    aria-label="Scrub Process Timeline"
                    title={
                      currentIdx === -1
                        ? `Substrate (0/${total})`
                        : `Step ${currentIdx + 1}/${total}${activeStepTitle ? `: ${activeStepTitle}` : ''}`
                    }
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-default"
                  />
                </div>

                <span className="text-[10.5px] font-mono text-slate-300 tabular-nums shrink-0 min-w-[46px] text-right">
                  {currentIdx === -1 ? `0/${total}` : `${stepNumber}/${total}`}
                </span>
              </div>
            );
          })()}

          {/* Playback Speed Selector */}
          {onChangePlaySpeed && (
            <div
              className="flex items-center h-6 px-1.5 rounded border border-slate-700/80 bg-slate-800 shrink-0"
              title="Playback Speed"
            >
              <select
                value={playSpeed}
                onChange={(e) => onChangePlaySpeed(parseFloat(e.target.value))}
                aria-label="Playback Speed"
                className="bg-transparent text-sky-400 font-mono font-semibold text-[10px] focus:outline-none cursor-pointer tabular-nums"
              >
                <option value="0.5" className="bg-slate-900 text-slate-200">0.5×</option>
                <option value="1" className="bg-slate-900 text-slate-200">1×</option>
                <option value="1.5" className="bg-slate-900 text-slate-200">1.5×</option>
                <option value="2" className="bg-slate-900 text-slate-200">2×</option>
                <option value="3" className="bg-slate-900 text-slate-200">3×</option>
                <option value="5" className="bg-slate-900 text-slate-200">5×</option>
              </select>
            </div>
          )}
        </div>
      )}

      {/* Bottom Material Legend Bar - Fixed single-row height + expandable All-Materials popover on overflow */}
      {showLegend && (
        <div ref={legendPopoverRef} className="relative shrink-0">
          {/* Expandable Multi-Column Popover Overlay when legend items overflow */}
          {legendExpanded && legendMaterials.length > 0 && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              className="absolute bottom-full right-2 mb-1.5 z-40 w-[min(92vw,540px)] rounded-xl border border-slate-700 bg-slate-900/95 backdrop-blur-md shadow-2xl overflow-hidden"
            >
              <div className="px-3 py-2 border-b border-slate-800 bg-slate-950/90 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Layers className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-100 truncate">
                    Materials Legend
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 font-mono text-[10px] text-sky-300 tabular-nums shrink-0">
                    {legendMaterials.length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setLegendExpanded(false)}
                  className="p-1 rounded text-slate-400 hover:text-slate-50 hover:bg-slate-800 transition-colors shrink-0"
                  title="Close Materials Legend (Esc)"
                  aria-label="Close Materials Legend"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="max-h-60 overflow-y-auto p-2.5 grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {legendMaterials.map((mat) => (
                  <div
                    key={`pop_${mat.id}`}
                    className="flex items-center gap-2 px-2 py-1 rounded-md bg-slate-950/70 border border-slate-800/90 min-w-0"
                    title={`${mat.name}${mat.formula ? ` (${mat.formula})` : ''} · ${mat.category}`}
                  >
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 12 12"
                      className="rounded-[3px] shrink-0 border"
                      style={{ borderColor: mat.strokeColor || '#475569' }}
                    >
                      <rect width="12" height="12" fill={mat.color} />
                      {renderMode === 'hatch' && mat.pattern === 'diagonal-right' && (
                        <line x1="0" y1="0" x2="12" y2="12" stroke="#000" strokeWidth="1.3" strokeOpacity="0.28" />
                      )}
                      {renderMode === 'hatch' && mat.pattern === 'diagonal-left' && (
                        <line x1="12" y1="0" x2="0" y2="12" stroke="#000" strokeWidth="1.3" strokeOpacity="0.28" />
                      )}
                      {renderMode === 'hatch' && mat.pattern === 'crosshatch' && (
                        <path d="M 0 0 L 12 12 M 12 0 L 0 12" stroke="#000" strokeWidth="1.1" strokeOpacity="0.28" />
                      )}
                      {renderMode === 'hatch' && mat.pattern === 'dots' && (
                        <circle cx="6" cy="6" r="1.6" fill="#000" fillOpacity="0.32" />
                      )}
                      {renderMode === 'hatch' && mat.pattern === 'horizontal' && (
                        <line x1="0" y1="6" x2="12" y2="6" stroke="#000" strokeWidth="1.2" strokeOpacity="0.28" />
                      )}
                      {renderMode === 'hatch' && mat.pattern === 'vertical' && (
                        <line x1="6" y1="0" x2="6" y2="12" stroke="#000" strokeWidth="1.2" strokeOpacity="0.28" />
                      )}
                      {renderMode === 'hatch' && mat.pattern === 'stipple' && (
                        <>
                          <circle cx="3" cy="3" r="1.1" fill="#000" fillOpacity="0.32" />
                          <circle cx="9" cy="9" r="1.1" fill="#000" fillOpacity="0.32" />
                        </>
                      )}
                    </svg>
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-medium text-slate-100 truncate">
                        {getMaterialLegendLabel(mat, legendFormulaOnly)}
                      </div>
                      {!legendFormulaOnly && (mat.formula || mat.category) && (
                        <div className="text-[9.5px] font-mono text-slate-500 truncate">
                          {mat.formula || mat.category}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="h-8 border-t border-slate-800 bg-slate-900/90 px-3 flex items-center justify-between gap-2 text-[11px]">
            <div className="relative flex items-center min-w-0 flex-1 gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1 shrink-0">
                <Layers className="w-3 h-3 text-sky-400" />
                <span>Materials:</span>
              </span>

              <div
                ref={legendScrollRef}
                onScroll={updateLegendOverflow}
                onWheel={(e) => {
                  if (
                    Math.abs(e.deltaY) > Math.abs(e.deltaX) &&
                    e.currentTarget.scrollWidth > e.currentTarget.clientWidth
                  ) {
                    e.currentTarget.scrollLeft += e.deltaY;
                  }
                }}
                className="flex flex-nowrap items-center gap-x-3 min-w-0 flex-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                {legendMaterials.length === 0 ? (
                  <span className="text-slate-500 italic shrink-0">No layers visible</span>
                ) : (
                  legendMaterials.map((mat) => (
                    <div
                      key={mat.id}
                      data-legend-item="true"
                      className="inline-flex items-center gap-1.5 text-slate-200 shrink-0"
                      title={`${mat.name}${mat.formula ? ` (${mat.formula})` : ''} · ${mat.category}`}
                    >
                      <svg
                        width="13"
                        height="13"
                        viewBox="0 0 12 12"
                        className="rounded-[3px] shrink-0 border"
                        style={{ borderColor: mat.strokeColor || '#475569' }}
                      >
                        <rect width="12" height="12" fill={mat.color} />
                        {renderMode === 'hatch' && mat.pattern === 'diagonal-right' && (
                          <line x1="0" y1="0" x2="12" y2="12" stroke="#000" strokeWidth="1.3" strokeOpacity="0.28" />
                        )}
                        {renderMode === 'hatch' && mat.pattern === 'diagonal-left' && (
                          <line x1="12" y1="0" x2="0" y2="12" stroke="#000" strokeWidth="1.3" strokeOpacity="0.28" />
                        )}
                        {renderMode === 'hatch' && mat.pattern === 'crosshatch' && (
                          <path d="M 0 0 L 12 12 M 12 0 L 0 12" stroke="#000" strokeWidth="1.1" strokeOpacity="0.28" />
                        )}
                        {renderMode === 'hatch' && mat.pattern === 'dots' && (
                          <circle cx="6" cy="6" r="1.6" fill="#000" fillOpacity="0.32" />
                        )}
                        {renderMode === 'hatch' && mat.pattern === 'horizontal' && (
                          <line x1="0" y1="6" x2="12" y2="6" stroke="#000" strokeWidth="1.2" strokeOpacity="0.28" />
                        )}
                        {renderMode === 'hatch' && mat.pattern === 'vertical' && (
                          <line x1="6" y1="0" x2="6" y2="12" stroke="#000" strokeWidth="1.2" strokeOpacity="0.28" />
                        )}
                        {renderMode === 'hatch' && mat.pattern === 'stipple' && (
                          <>
                            <circle cx="3" cy="3" r="1.1" fill="#000" fillOpacity="0.32" />
                            <circle cx="9" cy="9" r="1.1" fill="#000" fillOpacity="0.32" />
                          </>
                        )}
                      </svg>
                      <span className="font-medium text-slate-200 whitespace-nowrap">
                        {getMaterialLegendLabel(mat, legendFormulaOnly)}
                      </span>
                    </div>
                  ))
                )}
              </div>

              {legendOverflow.canScrollRight && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute right-0 top-0 bottom-0 w-6 bg-gradient-to-l from-slate-900 to-transparent"
                />
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {legendOverflow.isOverflowing && (
                <div className="inline-flex items-center rounded border border-slate-700/80 bg-slate-800 overflow-hidden">
                  <button
                    type="button"
                    disabled={!legendOverflow.canScrollLeft}
                    onClick={() =>
                      legendScrollRef.current?.scrollBy({ left: -140, behavior: 'smooth' })
                    }
                    className="p-0.5 text-slate-300 hover:text-slate-50 hover:bg-slate-700 disabled:opacity-30 disabled:pointer-events-none transition-colors"
                    title="Scroll materials left"
                    aria-label="Scroll materials left"
                  >
                    <ChevronLeft className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    disabled={!legendOverflow.canScrollRight}
                    onClick={() =>
                      legendScrollRef.current?.scrollBy({ left: 140, behavior: 'smooth' })
                    }
                    className="p-0.5 text-slate-300 hover:text-slate-50 hover:bg-slate-700 disabled:opacity-30 disabled:pointer-events-none border-l border-slate-700/80 transition-colors"
                    title="Scroll materials right"
                    aria-label="Scroll materials right"
                  >
                    <ChevronRight className="w-3 h-3" />
                  </button>
                </div>
              )}

              {(legendOverflow.isOverflowing || legendExpanded) && legendMaterials.length > 0 && (
                <button
                  type="button"
                  onClick={() => setLegendExpanded((v) => !v)}
                  aria-expanded={legendExpanded}
                  className={`flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-mono font-semibold whitespace-nowrap transition-colors tabular-nums ${
                    legendExpanded
                      ? 'bg-sky-600/25 border-sky-500/50 text-sky-200'
                      : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-sky-300'
                  }`}
                  title={
                    legendExpanded
                      ? 'Collapse full Materials Legend'
                      : `Show all ${legendMaterials.length} materials in a grid`
                  }
                >
                  <span>
                    {legendOverflow.hiddenCount > 0 && !legendExpanded
                      ? `+${legendOverflow.hiddenCount} · All (${legendMaterials.length})`
                      : `All (${legendMaterials.length})`}
                  </span>
                  {legendExpanded ? (
                    <ChevronDown className="w-3 h-3" />
                  ) : (
                    <ChevronUp className="w-3 h-3" />
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowLegend(false)}
                className="p-1 rounded text-slate-400 hover:text-slate-50 hover:bg-slate-800 transition-colors shrink-0"
                title="Hide Material Legend"
                aria-label="Hide Material Legend"
              >
                <EyeOff className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
