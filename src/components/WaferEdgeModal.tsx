/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState, useEffect, useRef, useCallback } from 'react';
import {
  Material,
  ProcessFlow,
  ProcessStep,
  ProjectSubstrate,
  WaferEdgeBevelProfile,
  WaferEdgeConfig,
  SimulationProjectContext,
} from '../types/microfab';
import {
  simulateWaferEdge,
  resolveWaferEdgeConfig,
  isWetEtchType,
  EdgeFilmSegment,
  WaferEdgeColumn,
  EdgeDiagnosticSeverity,
} from '../lib/waferEdgeSimulator';
import { getMaterialById, getMaterialLegendLabel } from '../lib/materials';
import { buildStepScrubSummary } from '../lib/stepDefaults';
import { ThicknessUnit, formatThickness } from '../lib/units';
import { isLightHexColor } from '../lib/appSettings';
import {
  LayerBand,
  computeVisualSubTop,
  computeVisualSubBot,
  computeSegThicknessVisDz,
  computeSegAirGapVisDz,
  computeStackZEnvelope,
  buildFilmBands,
} from '../lib/waferEdgeGeometry';
import { SvgPatterns } from './SvgPatterns';
import {
  X,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  Play,
  Pause,
  Shield,
  Droplets,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  ZoomIn,
  ZoomOut,
  Search,
  Maximize2,
  Eye,
  EyeOff,
  SlidersHorizontal,
  ArrowLeftRight,
  ListOrdered,
  ArrowUpRight,
  Layers,
} from 'lucide-react';

interface WaferEdgeModalProps {
  flow: ProcessFlow;
  projectSubstrates?: ProjectSubstrate[];
  activeSubstrateId?: string;
  onSelectSubstrate?: (substrateId: string) => void;
  projectContext?: SimulationProjectContext;
  activeStepIndex: number;
  thicknessUnit: ThicknessUnit;
  canvasBgColor?: string;
  renderMode?: 'hatch' | 'solid';
  showOutlines?: boolean;
  legendFormulaOnly?: boolean;
  onUpdateFlow: (updated: ProcessFlow) => void;
  onUpdateStepAtIndex: (stepIndex: number, updatedStep: ProcessStep) => void;
  onSelectStepIndex: (stepIndex: number) => void;
  onJumpToProcessStep?: (stepIndex: number) => void;
  onClose: () => void;
}

const SVG_W = 920;
const SVG_H = 440;
const PAD_L = 54;
const PAD_R = 74; // Space past wafer apex (r = 0 mm) for bevel wrap & hardware ring edge
const PAD_T = 62;
const PAD_B = 46;

function statusMeta(sev: EdgeDiagnosticSeverity) {
  if (sev === 'critical') {
    return {
      glyph: '✖',
      label: 'Critical',
      textClass: 'text-rose-300',
      borderClass: 'border-rose-500/40 bg-rose-950/30',
      icon: XCircle,
    };
  }
  if (sev === 'caution') {
    return {
      glyph: '▲',
      label: 'Caution',
      textClass: 'text-amber-300',
      borderClass: 'border-amber-500/40 bg-amber-950/25',
      icon: AlertTriangle,
    };
  }
  return {
    glyph: '●',
    label: 'Nominal',
    textClass: 'text-emerald-300',
    borderClass: 'border-emerald-500/35 bg-emerald-950/20',
    icon: CheckCircle2,
  };
}


export const WaferEdgeModal: React.FC<WaferEdgeModalProps> = ({
  flow,
  projectSubstrates,
  activeSubstrateId,
  onSelectSubstrate,
  projectContext,
  activeStepIndex,
  thicknessUnit,
  canvasBgColor = '#050b18',
  renderMode = 'hatch',
  showOutlines = true,
  legendFormulaOnly = false,
  onUpdateFlow,
  onUpdateStepAtIndex,
  onSelectStepIndex,
  onJumpToProcessStep,
  onClose,
}) => {
  const isLightCanvas = isLightHexColor(canvasBgColor);
  const edgeConfig = useMemo(() => resolveWaferEdgeConfig(flow), [flow]);

  const simResult = useMemo(
    () => simulateWaferEdge(flow, edgeConfig, projectContext),
    [flow, edgeConfig, projectContext]
  );

  // Map activeStepIndex from parent flow to snapshot index (falling back to latest prior enabled snapshot)
  const initialSnapIdx = useMemo(() => {
    const found = simResult.snapshots.findIndex(
      (s) => s.stepIndex === activeStepIndex
    );
    if (found >= 0) return found;
    let prior = 0;
    for (let i = 0; i < simResult.snapshots.length; i++) {
      if (simResult.snapshots[i].stepIndex <= activeStepIndex) {
        prior = i;
      }
    }
    return prior;
  }, []);

  const [snapIndex, setSnapIndex] = useState<number>(initialSnapIdx);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [filmMagnify, setFilmMagnify] = useState<'auto' | 2 | 5 | 12>('auto');
  const [focusView, setFocusView] = useState<
    'full-bevel' | 'top-shoulder' | 'bottom-shoulder'
  >('full-bevel');
  const [svgZoom, setSvgZoom] = useState<1 | 2 | 3>(1);
  const [svgRegion, setSvgRegion] = useState<'bevel' | 'shoulder' | 'field'>('bevel');
  const [manualViewBox, setManualViewBox] = useState<{
    x: number;
    y: number;
    w: number;
    h: number;
  } | null>(null);
  const [regionZoomMode, setRegionZoomMode] = useState<boolean>(false);
  const [zoomSelection, setZoomSelection] = useState<{
    startX: number;
    startY: number;
    endX: number;
    endY: number;
  } | null>(null);
  const [ctrlKeyDown, setCtrlKeyDown] = useState<boolean>(false);
  const [showLegend, setShowLegend] = useState<boolean>(true);
  const [mobileTab, setMobileTab] = useState<'view' | 'timeline' | 'geometry'>('view');
  const [mobileMetricsOpen, setMobileMetricsOpen] = useState<boolean>(false);
  const [showEbrOverlay, setShowEbrOverlay] = useState<boolean>(true);
  const [showRingOverlay, setShowRingOverlay] = useState<boolean>(true);
  const [hoverColIdx, setHoverColIdx] = useState<number | null>(null);
  const [isThicknessFocused, setIsThicknessFocused] = useState<boolean>(false);
  const [thicknessDraft, setThicknessDraft] = useState<string>(() =>
    String(+simResult.nominalWaferThicknessUm.toFixed(1))
  );
  const [isInteractiveZooming, setIsInteractiveZooming] = useState<boolean>(false);
  const [isMultiTouchActive, setIsMultiTouchActive] = useState<boolean>(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const timelineItemRefs = useRef<Map<string, HTMLDivElement | null>>(new Map());
  const pointerScrubbingRef = useRef<boolean>(false);
  const wasMultiTouchRef = useRef<boolean>(false);
  const singleTouchPendingRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    clientX: number;
    clientY: number;
    timerId: number;
  } | null>(null);
  const activePointersRef = useRef<Map<number, { clientX: number; clientY: number }>>(new Map());
  const pinchStateRef = useRef<{
    initialDistance: number;
    initialViewBox: { x: number; y: number; w: number; h: number };
    anchorSvgX: number;
    anchorSvgY: number;
    targetViewBox: { x: number; y: number; w: number; h: number } | null | undefined;
  } | null>(null);
  const pinchRafRef = useRef<number | null>(null);
  const wheelRafRef = useRef<number | null>(null);
  const wheelAccumRef = useRef<{ factor: number; clientX: number; clientY: number } | null>(null);
  const wheelSettleTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isThicknessFocused) {
      setThicknessDraft(String(+simResult.nominalWaferThicknessUm.toFixed(1)));
    }
  }, [simResult.nominalWaferThicknessUm, isThicknessFocused]);

  // Reset playback, hover, zoom, and align snapshot when switching between project wafers/processes
  const prevSubstrateIdRef = useRef<string | undefined>(activeSubstrateId);
  useEffect(() => {
    if (prevSubstrateIdRef.current === activeSubstrateId) return;
    prevSubstrateIdRef.current = activeSubstrateId;
    setIsPlaying(false);
    setHoverColIdx(null);
    setManualViewBox(null);
    setZoomSelection(null);
    const found = simResult.snapshots.findIndex((s) => s.stepIndex === activeStepIndex);
    if (found >= 0) {
      setSnapIndex(found);
      return;
    }
    let prior = 0;
    for (let i = 0; i < simResult.snapshots.length; i++) {
      if (simResult.snapshots[i].stepIndex <= activeStepIndex) {
        prior = i;
      }
    }
    setSnapIndex(prior);
  }, [activeSubstrateId, activeStepIndex, simResult.snapshots]);

  // Clamp snapshot index when steps change
  const clampedSnapIndex = Math.max(
    0,
    Math.min(simResult.snapshots.length - 1, snapIndex)
  );
  const activeSnapshot = simResult.snapshots[clampedSnapIndex];

  // Keep the active step visible in the bevel simulator timeline during playback, scrubbing, or wafer switching
  useEffect(() => {
    const stepId = activeSnapshot?.stepId;
    if (!stepId) return;
    const rafId = requestAnimationFrame(() => {
      const el = timelineItemRefs.current.get(stepId);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [clampedSnapIndex, activeSnapshot?.stepId, activeSubstrateId, mobileTab]);

  const handleJumpToProcessSteps = (stepIndex: number) => {
    setIsPlaying(false);
    if (onJumpToProcessStep) {
      onJumpToProcessStep(stepIndex);
    } else {
      onSelectStepIndex(stepIndex);
      onClose();
    }
  };

  // Auto-play scrubbed step progression
  useEffect(() => {
    if (!isPlaying) return;
    const timer = setInterval(() => {
      setSnapIndex((prev) => {
        if (prev >= simResult.snapshots.length - 1) {
          setIsPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 1150);
    return () => clearInterval(timer);
  }, [isPlaying, simResult.snapshots.length]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (zoomSelection) {
          setZoomSelection(null);
        } else if (regionZoomMode) {
          setRegionZoomMode(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, zoomSelection, regionZoomMode]);

  const updateWaferEdgeConfig = (patch: Partial<WaferEdgeConfig>) => {
    onUpdateFlow({
      ...flow,
      waferEdge: {
        ...edgeConfig,
        ...patch,
      },
    });
  };

  const baseSubMat = getMaterialById(
    flow.materials,
    simResult.baseSubMaterialId
  );

  // Coordinate mapping for SVG
  const plotW = SVG_W - PAD_L - PAD_R;
  const plotH = SVG_H - PAD_T - PAD_B;
  const spanMm = simResult.config.viewSpanMm;

  const mapX = (xMm: number) => PAD_L + (xMm / spanMm) * plotW;

  // Keep wafer & thin-film visual proportions consistent across focusView, zoom region, and zoom level
  const nominalHalfUm = simResult.nominalWaferThicknessUm / 2;
  const thicknessRatio = Math.max(
    0.12,
    Math.min(2.2, simResult.nominalWaferThicknessUm / 725)
  );
  const visualHalfWaferUm = Math.max(
    10,
    Math.min(44, 30 * Math.pow(thicknessRatio, 0.52))
  );

  // Compute max physical front & back thin-film thickness across all snapshots for stable 'auto' magnification
  // (exclude macro bonded wafer cores/voids so nanometer thin films stay clearly legible)
  const { maxFrontFilmUm, maxBackFilmUm } = useMemo(() => {
    let maxFrontNm = 400;
    let maxBackNm = 400;
    const microGapNm = (l: EdgeFilmSegment) => {
      const g = l.airGapBelowNm || 0;
      if (g <= 0) return 0;
      if (l.macroAirGapBelowNm !== undefined) {
        return Math.max(0, g - l.macroAirGapBelowNm);
      }
      return g < 15000 ? g : 0;
    };
    for (const snap of simResult.snapshots) {
      for (const col of snap.columns) {
        const fSum =
          col.frontLayers.reduce(
            (a, l) =>
              a + (l.isMacroWaferCore ? 0 : l.thicknessNm) + microGapNm(l),
            0
          ) + col.upperSubstrateLayers.reduce((a, l) => a + l.thicknessNm, 0);
        const bSum = col.backLayers.reduce(
          (a, l) =>
            a + (l.isMacroWaferCore ? 0 : l.thicknessNm) + microGapNm(l),
          0
        );
        if (fSum > maxFrontNm) maxFrontNm = fSum;
        if (bSum > maxBackNm) maxBackNm = bSum;
      }
    }
    return {
      maxFrontFilmUm: maxFrontNm / 1000,
      maxBackFilmUm: maxBackNm / 1000,
    };
  }, [simResult.snapshots]);

  const effectiveFilmScale = useMemo(() => {
    if (filmMagnify !== 'auto') return filmMagnify;
    const refUm = Math.max(maxFrontFilmUm, maxBackFilmUm);
    return Math.max(1.5, Math.min(28, 16 / Math.max(0.25, refUm)));
  }, [filmMagnify, maxFrontFilmUm, maxBackFilmUm]);

  const cols = activeSnapshot.columns;

  const { zMinVis, zMaxVis } = useMemo(() => {
    const { peakTop, peakBot } = computeStackZEnvelope(
      cols,
      effectiveFilmScale,
      visualHalfWaferUm,
      nominalHalfUm
    );
    const baseMin =
      focusView === 'top-shoulder'
        ? -4
        : focusView === 'bottom-shoulder'
        ? -visualHalfWaferUm - 26
        : -visualHalfWaferUm - 18;
    const baseMax =
      focusView === 'bottom-shoulder'
        ? 4
        : focusView === 'top-shoulder'
        ? visualHalfWaferUm + 26
        : visualHalfWaferUm + 24;
    return {
      zMinVis:
        focusView === 'top-shoulder' ? baseMin : Math.min(baseMin, peakBot - 5),
      zMaxVis:
        focusView === 'bottom-shoulder' ? baseMax : Math.max(baseMax, peakTop + 6),
    };
  }, [cols, effectiveFilmScale, visualHalfWaferUm, nominalHalfUm, focusView]);

  const pxPerMm = plotW / Math.max(0.1, spanMm);
  const pxPerVisUm = plotH / Math.max(1, zMaxVis - zMinVis);

  const upperBands = useMemo(
    () =>
      buildFilmBands(
        cols,
        'upper',
        effectiveFilmScale,
        visualHalfWaferUm,
        nominalHalfUm,
        pxPerMm,
        pxPerVisUm
      ),
    [cols, effectiveFilmScale, visualHalfWaferUm, nominalHalfUm, pxPerMm, pxPerVisUm]
  );

  const frontBands = useMemo(
    () =>
      buildFilmBands(
        cols,
        'front',
        effectiveFilmScale,
        visualHalfWaferUm,
        nominalHalfUm,
        pxPerMm,
        pxPerVisUm
      ),
    [cols, effectiveFilmScale, visualHalfWaferUm, nominalHalfUm, pxPerMm, pxPerVisUm]
  );

  const backBands = useMemo(
    () =>
      buildFilmBands(
        cols,
        'back',
        effectiveFilmScale,
        visualHalfWaferUm,
        nominalHalfUm,
        pxPerMm,
        pxPerVisUm
      ),
    [cols, effectiveFilmScale, visualHalfWaferUm, nominalHalfUm, pxPerMm, pxPerVisUm]
  );

  const mapZ = (zUm: number) => {
    const t = (zUm - zMinVis) / Math.max(1, zMaxVis - zMinVis);
    return PAD_T + plotH * (1 - t);
  };

  // Build base substrate bevel polygons (splitting cleanly at through-wafer dicing kerfs)
  const substratePaths = useMemo(() => {
    if (cols.length === 0) return [];
    const paths: string[] = [];
    let run: WaferEdgeColumn[] = [];
    const flush = () => {
      if (run.length >= 2) {
        const topPts = run.map((c) => {
          const r = nominalHalfUm > 0 ? c.subTopUm / nominalHalfUm : c.bevelNormZ;
          return `${mapX(c.xMm).toFixed(1)},${mapZ(r * visualHalfWaferUm).toFixed(1)}`;
        });
        const botPts = [...run].reverse().map((c) => {
          const r = nominalHalfUm > 0 ? c.subBotUm / nominalHalfUm : -c.bevelNormZ;
          return `${mapX(c.xMm).toFixed(1)},${mapZ(r * visualHalfWaferUm).toFixed(1)}`;
        });
        paths.push(`M ${topPts.join(' L ')} L ${botPts.join(' L ')} Z`);
      }
      run = [];
    };
    for (const c of cols) {
      if (c.isDicedThrough || c.subTopUm - c.subBotUm <= 0.02) {
        flush();
      } else {
        run.push(c);
      }
    }
    flush();
    return paths;
  }, [cols, nominalHalfUm, visualHalfWaferUm, spanMm, focusView, zMinVis, zMaxVis]);

  const bandToPath = (band: LayerBand) => {
    const topStr = band.pointsTop
      .map((p) => `${mapX(p.x).toFixed(1)},${mapZ(p.zUm).toFixed(1)}`)
      .join(' L ');
    const botStr = [...band.pointsBot]
      .reverse()
      .map((p) => `${mapX(p.x).toFixed(1)},${mapZ(p.zUm).toFixed(1)}`)
      .join(' L ');
    return `M ${topStr} L ${botStr} Z`;
  };

  // Active step in flow.steps (if any) for inline editing
  const activeFlowStep =
    activeSnapshot.stepIndex >= 0 ? flow.steps[activeSnapshot.stepIndex] : undefined;

  const activeScrubSummary = useMemo(
    () =>
      buildStepScrubSummary({
        flow,
        step: activeFlowStep,
        isSubstrate: activeSnapshot.stepIndex < 0,
        thicknessUnit,
        projectSubstrates,
        includeEdgeFlags: true,
      }),
    [flow, activeFlowStep, activeSnapshot.stepIndex, thicknessUnit, projectSubstrates]
  );

  // Radial ruler ticks (distFromEdgeMm = 0, 1, 2, 3, 4, 5...)
  const rulerTicksMm = useMemo(() => {
    const ticks: number[] = [];
    for (let d = 0; d <= Math.floor(spanMm); d += 1) {
      ticks.push(d);
    }
    return ticks;
  }, [spanMm]);

  // Preset zoomed viewBox centered accurately on the selected radial region and vertical geometry bounds
  const presetViewBox = useMemo(() => {
    if (svgZoom === 1) {
      return { x: 0, y: 0, w: SVG_W, h: SVG_H };
    }
    const vbW = SVG_W / svgZoom;
    const vbH = SVG_H / svgZoom;
    const maxVx = SVG_W - vbW;
    const maxVy = SVG_H - vbH;
    const shoulderTargetX = mapX(
      Math.max(0.25, spanMm - simResult.config.bevelWidthMm - 0.55)
    );
    const vx =
      svgRegion === 'bevel'
        ? maxVx
        : svgRegion === 'shoulder'
        ? Math.max(0, Math.min(maxVx, shoulderTargetX - vbW / 2))
        : 0;

    // Frame vertical center around visible geometry within [vx, vx + vbW]
    let minY = Infinity;
    let maxY = -Infinity;
    const considerXY = (xMm: number, zUm: number) => {
      const px = mapX(xMm);
      if (px < vx - 12 || px > vx + vbW + 12) return;
      const py = mapZ(zUm);
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    };

    for (const c of cols) {
      if (focusView !== 'bottom-shoulder') {
        considerXY(
          c.xMm,
          computeVisualSubTop(c, visualHalfWaferUm, nominalHalfUm)
        );
      }
      if (focusView !== 'top-shoulder') {
        considerXY(
          c.xMm,
          computeVisualSubBot(c, visualHalfWaferUm, nominalHalfUm)
        );
      }
    }
    if (focusView !== 'bottom-shoulder') {
      for (const b of upperBands) {
        for (const p of b.pointsTop) considerXY(p.x, p.zUm);
      }
      for (const b of frontBands) {
        for (const p of b.pointsTop) considerXY(p.x, p.zUm);
      }
    }
    if (focusView !== 'top-shoulder') {
      for (const b of backBands) {
        for (const p of b.pointsBot) considerXY(p.x, p.zUm);
      }
    }

    const targetCenterY =
      Number.isFinite(minY) && Number.isFinite(maxY)
        ? 0.5 * (minY + maxY)
        : SVG_H / 2;
    const vy = Math.max(0, Math.min(maxVy, targetCenterY - vbH / 2));

    return { x: vx, y: vy, w: vbW, h: vbH };
  }, [
    svgZoom,
    svgRegion,
    focusView,
    spanMm,
    simResult.config.bevelWidthMm,
    cols,
    upperBands,
    frontBands,
    backBands,
    visualHalfWaferUm,
    nominalHalfUm,
    zMinVis,
    zMaxVis,
  ]);

  const activeViewBox = manualViewBox ?? presetViewBox;
  const activeManualZoomFactor = SVG_W / Math.max(1, activeViewBox.w);

  // Deduplicated visible materials for the bottom legend bar
  const legendMaterials = useMemo(() => {
    const seen = new Set<string>();
    const list: Material[] = [];
    const addMat = (matId: string) => {
      if (!seen.has(matId)) {
        seen.add(matId);
        list.push(getMaterialById(flow.materials, matId));
      }
    };
    if (substratePaths.length > 0) {
      addMat(baseSubMat.id);
    }
    for (const b of upperBands) addMat(b.materialId);
    for (const b of frontBands) addMat(b.materialId);
    for (const b of backBands) addMat(b.materialId);
    return list;
  }, [
    flow.materials,
    substratePaths.length,
    baseSubMat.id,
    upperBands,
    frontBands,
    backBands,
  ]);

  const latestViewBoxRef = useRef(activeViewBox);
  latestViewBoxRef.current = activeViewBox;

  const clientToRenderedSvgNorm = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return null;
    const svgAspect = SVG_W / SVG_H;
    const rectAspect = rect.width / rect.height;
    const renderedW = rectAspect > svgAspect ? rect.height * svgAspect : rect.width;
    const renderedH = renderedW / svgAspect;
    const boxLeft = rect.left + (rect.width - renderedW) * 0.5;
    const boxTop = rect.top + (rect.height - renderedH) * 0.5;
    return {
      relX: (clientX - boxLeft) / Math.max(1, renderedW),
      relY: (clientY - boxTop) / Math.max(1, renderedH),
    };
  }, []);

  const clientToSvg = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const ctm = svg.getScreenCTM();
    if (ctm) {
      const pt = svg.createSVGPoint();
      pt.x = clientX;
      pt.y = clientY;
      const svgP = pt.matrixTransform(ctm.inverse());
      return { x: svgP.x, y: svgP.y };
    }
    const norm = clientToRenderedSvgNorm(clientX, clientY);
    if (norm) {
      return {
        x: activeViewBox.x + norm.relX * activeViewBox.w,
        y: activeViewBox.y + norm.relY * activeViewBox.h,
      };
    }
    return null;
  }, [activeViewBox.x, activeViewBox.y, activeViewBox.w, activeViewBox.h, clientToRenderedSvgNorm]);

  const clampViewBox = useCallback((x: number, y: number, w: number, h: number) => {
    const clampedW = Math.max(SVG_W / 40, Math.min(SVG_W, w));
    const clampedH = clampedW * (SVG_H / SVG_W);
    return {
      x: Math.max(0, Math.min(SVG_W - clampedW, x)),
      y: Math.max(0, Math.min(SVG_H - clampedH, y)),
      w: clampedW,
      h: clampedH,
    };
  }, []);

  const zoomAroundSvgPoint = useCallback(
    (scaleMultiplier: number, pivotSvgX: number, pivotSvgY: number) => {
      const nextW = activeViewBox.w / scaleMultiplier;
      if (nextW >= SVG_W - 0.5) {
        setManualViewBox(null);
        setSvgZoom(1);
        return;
      }
      const clampedW = Math.max(SVG_W / 40, Math.min(SVG_W, nextW));
      const clampedH = clampedW * (SVG_H / SVG_W);
      const relX = (pivotSvgX - activeViewBox.x) / Math.max(1e-6, activeViewBox.w);
      const relY = (pivotSvgY - activeViewBox.y) / Math.max(1e-6, activeViewBox.h);
      const nextX = pivotSvgX - relX * clampedW;
      const nextY = pivotSvgY - relY * clampedH;
      setManualViewBox(clampViewBox(nextX, nextY, clampedW, clampedH));
    },
    [activeViewBox, clampViewBox]
  );

  // Mouse wheel & trackpad pinch zoom anchored at cursor position (non-passive to prevent page scroll)
  useEffect(() => {
    const viewportEl = viewportRef.current;
    if (!viewportEl) return;

    const onWheel = (e: WheelEvent) => {
      let deltaY = e.deltaY;
      if (e.deltaMode === 1) deltaY *= 33.3;
      else if (e.deltaMode === 2) deltaY *= 300;
      if (Math.abs(deltaY) < 0.01) return;

      e.preventDefault();

      const sensitivity = e.ctrlKey ? 2.4 : 1.0;
      const stepFactor = Math.pow(
        1.16,
        Math.max(-2.5, Math.min(2.5, (-deltaY * sensitivity) / 100))
      );

      if (!wheelAccumRef.current) {
        wheelAccumRef.current = {
          factor: stepFactor,
          clientX: e.clientX,
          clientY: e.clientY,
        };
      } else {
        wheelAccumRef.current.factor *= stepFactor;
        wheelAccumRef.current.clientX = e.clientX;
        wheelAccumRef.current.clientY = e.clientY;
      }

      setIsInteractiveZooming(true);
      if (wheelSettleTimerRef.current !== null) {
        window.clearTimeout(wheelSettleTimerRef.current);
      }
      wheelSettleTimerRef.current = window.setTimeout(() => {
        wheelSettleTimerRef.current = null;
        if (!pinchStateRef.current) {
          setIsInteractiveZooming(false);
        }
      }, 140);

      if (wheelRafRef.current === null) {
        wheelRafRef.current = window.requestAnimationFrame(() => {
          wheelRafRef.current = null;
          const acc = wheelAccumRef.current;
          wheelAccumRef.current = null;
          if (!acc) return;

          const vb = latestViewBoxRef.current;
          const nextW = vb.w / acc.factor;
          if (nextW >= SVG_W - 0.5) {
            setManualViewBox(null);
            setSvgZoom(1);
            return;
          }

          const norm = clientToRenderedSvgNorm(acc.clientX, acc.clientY);
          const relX = norm ? norm.relX : 0.5;
          const relY = norm ? norm.relY : 0.5;
          const pivotSvgX = vb.x + relX * vb.w;
          const pivotSvgY = vb.y + relY * vb.h;
          const clampedW = Math.max(SVG_W / 40, Math.min(SVG_W, nextW));
          const clampedH = clampedW * (SVG_H / SVG_W);
          const nextX = pivotSvgX - relX * clampedW;
          const nextY = pivotSvgY - relY * clampedH;
          setManualViewBox(clampViewBox(nextX, nextY, clampedW, clampedH));
        });
      }
    };

    viewportEl.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      viewportEl.removeEventListener('wheel', onWheel);
    };
  }, [clampViewBox, clientToRenderedSvgNorm]);

  useEffect(() => {
    return () => {
      if (singleTouchPendingRef.current) {
        window.clearTimeout(singleTouchPendingRef.current.timerId);
        singleTouchPendingRef.current = null;
      }
      if (pinchRafRef.current !== null) {
        window.cancelAnimationFrame(pinchRafRef.current);
      }
      if (wheelRafRef.current !== null) {
        window.cancelAnimationFrame(wheelRafRef.current);
      }
      if (wheelSettleTimerRef.current !== null) {
        window.clearTimeout(wheelSettleTimerRef.current);
      }
    };
  }, []);

  const commitManualRegionZoom = useCallback(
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

      const clickThresholdW = activeViewBox.w * 0.015;
      const clickThresholdH = activeViewBox.h * 0.015;
      if (selW < clickThresholdW && selH < clickThresholdH) {
        zoomAroundSvgPoint(isZoomOut ? 0.5 : 2.0, sel.startX, sel.startY);
        return;
      }

      const centerX = 0.5 * (selLeft + selRight);
      const centerY = 0.5 * (selTop + selBottom);
      const regionScale = Math.min(
        (activeViewBox.w * 0.94) / Math.max(1e-3, selW),
        (activeViewBox.h * 0.94) / Math.max(1e-3, selH)
      );

      if (isZoomOut) {
        const outMult = 1 / Math.max(1.25, Math.min(8.0, regionScale));
        zoomAroundSvgPoint(outMult, centerX, centerY);
        return;
      }

      const nextW = Math.max(SVG_W / 40, Math.min(SVG_W, activeViewBox.w / regionScale));
      const nextH = nextW * (SVG_H / SVG_W);
      setManualViewBox(clampViewBox(centerX - nextW / 2, centerY - nextH / 2, nextW, nextH));
    },
    [activeViewBox, clampViewBox, zoomAroundSvgPoint]
  );

  // Complete magnifying glass marquee drag even if pointer leaves SVG bounds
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
              endX: Math.max(
                activeViewBox.x,
                Math.min(activeViewBox.x + activeViewBox.w, svgP.x)
              ),
              endY: Math.max(
                activeViewBox.y,
                Math.min(activeViewBox.y + activeViewBox.h, svgP.y)
              ),
            }
          : null
      );
    };
    const handleWindowPointerUp = (e: PointerEvent) => {
      const isCancel = e.type === 'pointercancel';
      const isZoomOut = e.ctrlKey || ctrlKeyDown;
      setZoomSelection((prev) => {
        if (prev && !isCancel) {
          commitManualRegionZoom(prev, isZoomOut);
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
  }, [
    zoomSelection !== null,
    clientToSvg,
    commitManualRegionZoom,
    activeViewBox.x,
    activeViewBox.y,
    activeViewBox.w,
    activeViewBox.h,
    ctrlKeyDown,
  ]);

  const updateProbeFromClientX = (clientX: number, clientY?: number) => {
    if (!svgRef.current || cols.length === 0) return;
    const svgP = clientToSvg(clientX, clientY ?? 0);
    const svgX = svgP
      ? svgP.x
      : (() => {
          const rect = svgRef.current!.getBoundingClientRect();
          const scaleX = activeViewBox.w / Math.max(1, rect.width);
          return activeViewBox.x + (clientX - rect.left) * scaleX;
        })();
    const xMm = ((svgX - PAD_L) / plotW) * spanMm;
    if (xMm < -0.2 || xMm > spanMm + 0.2) {
      return;
    }
    const clampedX = Math.max(0, Math.min(spanMm, xMm));
    const idx = Math.round((clampedX / spanMm) * (cols.length - 1));
    setHoverColIdx(Math.max(0, Math.min(cols.length - 1, idx)));
  };

  const updateProbeRef = useRef(updateProbeFromClientX);
  updateProbeRef.current = updateProbeFromClientX;

  const clearPendingSingleTouch = () => {
    if (singleTouchPendingRef.current) {
      window.clearTimeout(singleTouchPendingRef.current.timerId);
      singleTouchPendingRef.current = null;
    }
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    activePointersRef.current.set(e.pointerId, {
      clientX: e.clientX,
      clientY: e.clientY,
    });

    if (activePointersRef.current.size >= 2) {
      clearPendingSingleTouch();
      wasMultiTouchRef.current = true;
      pointerScrubbingRef.current = false;
      setIsMultiTouchActive(true);
      setHoverColIdx(null);
      setZoomSelection(null);
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(
        pts[1].clientX - pts[0].clientX,
        pts[1].clientY - pts[0].clientY
      );
      const midClientX = 0.5 * (pts[0].clientX + pts[1].clientX);
      const midClientY = 0.5 * (pts[0].clientY + pts[1].clientY);
      const vb = latestViewBoxRef.current;
      const norm = clientToRenderedSvgNorm(midClientX, midClientY);
      const relX = norm ? norm.relX : 0.5;
      const relY = norm ? norm.relY : 0.5;
      pinchStateRef.current = {
        initialDistance: Math.max(10, dist),
        initialViewBox: { ...vb },
        anchorSvgX: vb.x + relX * vb.w,
        anchorSvgY: vb.y + relY * vb.h,
        targetViewBox: undefined,
      };
      setIsInteractiveZooming(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore if unsupported
      }
      return;
    }

    if (regionZoomMode) {
      setCtrlKeyDown(e.ctrlKey);
      const svgP = clientToSvg(e.clientX, e.clientY);
      if (svgP) {
        setZoomSelection({
          startX: svgP.x,
          startY: svgP.y,
          endX: svgP.x,
          endY: svgP.y,
        });
      }
      return;
    }

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if unsupported
    }

    if (e.pointerType === 'mouse') {
      pointerScrubbingRef.current = true;
      updateProbeFromClientX(e.clientX, e.clientY);
      return;
    }

    // For touch/pen, delay single-finger probe briefly (55ms) so placing a second finger
    // for pinch/pan doesn't flash the cut line or telemetry info.
    clearPendingSingleTouch();
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const timerId = window.setTimeout(() => {
      const pending = singleTouchPendingRef.current;
      if (
        !pending ||
        pending.pointerId !== pointerId ||
        wasMultiTouchRef.current ||
        activePointersRef.current.size !== 1
      ) {
        return;
      }
      singleTouchPendingRef.current = null;
      pointerScrubbingRef.current = true;
      updateProbeRef.current(pending.clientX, pending.clientY);
    }, 55);
    singleTouchPendingRef.current = {
      pointerId,
      startX,
      startY,
      clientX: startX,
      clientY: startY,
      timerId,
    };
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, {
        clientX: e.clientX,
        clientY: e.clientY,
      });
    }

    if (pinchStateRef.current && activePointersRef.current.size >= 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(
        pts[1].clientX - pts[0].clientX,
        pts[1].clientY - pts[0].clientY
      );
      const midClientX = 0.5 * (pts[0].clientX + pts[1].clientX);
      const midClientY = 0.5 * (pts[0].clientY + pts[1].clientY);
      const ps = pinchStateRef.current;
      const scale = dist / ps.initialDistance;
      const nextW = ps.initialViewBox.w / Math.max(0.05, scale);

      if (nextW >= SVG_W - 0.5) {
        ps.targetViewBox = null;
      } else {
        const clampedW = Math.max(SVG_W / 40, Math.min(SVG_W, nextW));
        const clampedH = clampedW * (SVG_H / SVG_W);
        const norm = clientToRenderedSvgNorm(midClientX, midClientY);
        const relX = norm ? norm.relX : 0.5;
        const relY = norm ? norm.relY : 0.5;
        const nextX = ps.anchorSvgX - relX * clampedW;
        const nextY = ps.anchorSvgY - relY * clampedH;
        ps.targetViewBox = clampViewBox(nextX, nextY, clampedW, clampedH);
      }

      if (pinchRafRef.current === null) {
        pinchRafRef.current = window.requestAnimationFrame(() => {
          pinchRafRef.current = null;
          const cur = pinchStateRef.current;
          if (!cur || cur.targetViewBox === undefined) return;
          if (cur.targetViewBox === null) {
            setManualViewBox(null);
            setSvgZoom(1);
          } else {
            setManualViewBox(cur.targetViewBox);
          }
        });
      }
      return;
    }

    if (wasMultiTouchRef.current || activePointersRef.current.size >= 2) {
      return;
    }

    if (regionZoomMode) {
      setCtrlKeyDown(e.ctrlKey);
      return;
    }

    const pending = singleTouchPendingRef.current;
    if (pending && pending.pointerId === e.pointerId) {
      pending.clientX = e.clientX;
      pending.clientY = e.clientY;
      if (Math.hypot(e.clientX - pending.startX, e.clientY - pending.startY) >= 8) {
        clearPendingSingleTouch();
        pointerScrubbingRef.current = true;
        updateProbeFromClientX(e.clientX, e.clientY);
      }
      return;
    }

    if (e.pointerType === 'mouse' || pointerScrubbingRef.current) {
      updateProbeFromClientX(e.clientX, e.clientY);
    }
  };

  const handleSvgPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    activePointersRef.current.delete(e.pointerId);
    const pending = singleTouchPendingRef.current;
    const isCancelled = e.type === 'pointercancel';
    pointerScrubbingRef.current = false;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    if (pinchStateRef.current && activePointersRef.current.size < 2) {
      if (pinchRafRef.current !== null) {
        window.cancelAnimationFrame(pinchRafRef.current);
        pinchRafRef.current = null;
      }
      const ps = pinchStateRef.current;
      pinchStateRef.current = null;
      if (ps.targetViewBox === null) {
        setManualViewBox(null);
        setSvgZoom(1);
      } else if (ps.targetViewBox !== undefined) {
        setManualViewBox(ps.targetViewBox);
      }
      setIsInteractiveZooming(false);
    }

    if (pending && pending.pointerId === e.pointerId) {
      clearPendingSingleTouch();
      if (!isCancelled && !wasMultiTouchRef.current && activePointersRef.current.size === 0 && !regionZoomMode) {
        updateProbeFromClientX(e.clientX, e.clientY);
      }
    }

    if (activePointersRef.current.size === 0) {
      wasMultiTouchRef.current = false;
      setIsMultiTouchActive(false);
    }
  };

  const hoveredCol = !isMultiTouchActive && hoverColIdx !== null ? cols[hoverColIdx] : null;
  const activeMeta = statusMeta(activeSnapshot.overallStatus);

  // Quick helper to match Edge Ring shield width to last active EBR cut width
  const handleMatchRingToPreviousEbr = () => {
    if (!activeFlowStep || activeFlowStep.type !== 'etch') return;
    let prevEbrWidth: number | undefined;
    for (let i = activeSnapshot.stepIndex - 1; i >= 0; i--) {
      const s = flow.steps[i];
      if (!s.enabled) continue;
      if (s.type === 'strip' && s.strip?.stripType === 'resist-strip') break;
      if (s.type === 'lithography' && s.lithography?.ebrEnabled) {
        prevEbrWidth = s.lithography.ebrWidthMm ?? 2.0;
        break;
      }
    }
    const nextWidth = prevEbrWidth ?? 2.0;
    onUpdateStepAtIndex(activeSnapshot.stepIndex, {
      ...activeFlowStep,
      etch: {
        ...(activeFlowStep.etch || {
          etchType: 'rie',
          depth: activeFlowStep.thickness || 300,
          targetMaterialId: 'all',
          isotropy: 0.05,
          sidewallAngle: 90,
        }),
        edgeRingEnabled: true,
        edgeRingExclusionMm: nextWidth,
      },
    });
  };

  const handleEnableShadowShieldForPvd = () => {
    if (!activeFlowStep || activeFlowStep.type !== 'deposition' || !activeFlowStep.deposition) {
      return;
    }
    const targetMm = Math.max(
      2.0,
      +(simResult.config.bevelWidthMm + 1.0).toFixed(1)
    );
    onUpdateStepAtIndex(activeSnapshot.stepIndex, {
      ...activeFlowStep,
      deposition: {
        ...activeFlowStep.deposition,
        edgeShadowShieldEnabled: true,
        edgeShadowShieldMm: Math.max(
          targetMm,
          activeFlowStep.deposition.edgeShadowShieldMm ?? targetMm
        ),
      },
    });
  };

  // Highlight defect zones for SVG overlays
  const hw = activeSnapshot.hardware;
  const ebrCutX = hw.ebrWidthMm !== undefined ? mapX(spanMm - hw.ebrWidthMm) : null;
  const ringCutX =
    hw.edgeRingExclusionMm !== undefined ? mapX(spanMm - hw.edgeRingExclusionMm) : null;
  const shadowCutX =
    hw.shadowShieldWidthMm !== undefined ? mapX(spanMm - hw.shadowShieldWidthMm) : null;
  const apexX = mapX(spanMm);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 dark:bg-black/75 backdrop-blur-sm sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full h-dvh sm:w-[96vw] sm:max-w-[1440px] sm:h-[92vh] bg-slate-900 border-0 sm:border sm:border-slate-700/90 sm:rounded-xl shadow-2xl flex flex-col overflow-hidden text-slate-100">
        {/* Top Modal Header */}
        <div className="shrink-0 px-3 sm:px-4 py-2 sm:py-2.5 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-500/40 flex items-center justify-center shrink-0">
              <Shield className="w-4 h-4 text-cyan-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-xs sm:text-sm font-semibold text-slate-50 tracking-tight truncate">
                  Wafer Edge Condition Simulator
                </h2>
                <span className="hidden sm:inline text-slate-600">·</span>
                <span className="hidden sm:inline text-xs font-mono text-slate-400 tabular-nums">
                  {simResult.config.diameterMm} mm {simResult.config.bevelProfile} bevel ·{' '}
                  {+simResult.nominalWaferThicknessUm.toFixed(1)} µm thick ·{' '}
                  {spanMm.toFixed(1)} mm perimeter
                </span>
              </div>
              <p className="text-[10.5px] sm:text-[11px] text-slate-400 truncate sm:hidden font-mono tabular-nums">
                {simResult.config.diameterMm} mm · {+simResult.nominalWaferThicknessUm.toFixed(1)} µm ·{' '}
                {activeSnapshot.stepNumber === 0 ? 'Substrate' : `Step ${activeSnapshot.stepNumber}/${simResult.snapshots.length - 1}`}
              </p>
              <p className="hidden sm:block text-[11px] text-slate-400 truncate">
                Simulates spin-coat edge beads, EBR solvent cuts, clamp/focus edge rings, thermal bevel oxidation &amp; exclusion mismatches across {flow.steps.filter((s) => s.enabled).length} process steps
              </p>
            </div>
          </div>

          {/* Quick Access to Process Steps, Desktop Step Scrubber & Close */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleJumpToProcessSteps(activeSnapshot.stepIndex)}
              className="min-h-[36px] flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 hover:border-cyan-500/50 text-cyan-300 hover:text-cyan-200 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors"
              title={
                activeSnapshot.stepIndex >= 0
                  ? `Jump to Step ${activeSnapshot.stepNumber} in Process Steps Editor`
                  : 'Open Substrate & Process Steps Editor'
              }
            >
              <ListOrdered className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <span className="hidden sm:inline">
                {activeSnapshot.stepIndex >= 0
                  ? `Edit Step ${activeSnapshot.stepNumber}`
                  : 'Process Steps'}
              </span>
              <span className="sm:hidden">Edit</span>
              <ArrowUpRight className="w-3 h-3 shrink-0" />
            </button>

            <div className="hidden lg:flex items-center bg-slate-900 border border-slate-700 rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setSnapIndex((i) => Math.max(0, i - 1));
                }}
                disabled={clampedSnapIndex <= 0}
                className="p-1.5 rounded text-slate-300 hover:text-slate-50 hover:bg-slate-800 disabled:opacity-35 transition-colors"
                title="Previous Step"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (clampedSnapIndex >= simResult.snapshots.length - 1) {
                    setSnapIndex(0);
                  }
                  setIsPlaying((p) => !p);
                }}
                className="px-2 py-1 rounded text-sky-300 hover:text-slate-50 hover:bg-slate-800 flex items-center gap-1 text-[11px] font-medium whitespace-nowrap shrink-0"
                title={isPlaying ? 'Pause Progression' : 'Play Edge Progression'}
              >
                {isPlaying ? (
                  <Pause className="w-3 h-3" />
                ) : (
                  <Play className="w-3 h-3" />
                )}
                <span className="font-mono tabular-nums">
                  {activeSnapshot.stepNumber === 0
                    ? 'Sub'
                    : `Step ${activeSnapshot.stepNumber}`}
                  /{simResult.snapshots.length - 1}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setSnapIndex((i) =>
                    Math.min(simResult.snapshots.length - 1, i + 1)
                  );
                }}
                disabled={clampedSnapIndex >= simResult.snapshots.length - 1}
                className="p-1.5 rounded text-slate-300 hover:text-slate-50 hover:bg-slate-800 disabled:opacity-35 transition-colors"
                title="Next Step"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="min-h-[36px] min-w-[36px] flex items-center justify-center p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-slate-50 transition-colors"
              title="Close (Esc)"
              aria-label="Close Wafer Edge Simulator"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Quick Wafer / Process Switcher Bar (shown when project has multiple substrates) */}
        {projectSubstrates && projectSubstrates.length > 1 && onSelectSubstrate && (
          <div className="shrink-0 px-3 sm:px-4 py-1.5 bg-slate-950/75 border-b border-slate-800/90 flex items-center gap-2 overflow-x-auto">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 shrink-0 pr-1 border-r border-slate-800">
              <Layers className="w-3 h-3 text-cyan-400 shrink-0" />
              <span>Wafer / Process</span>
            </div>
            <div className="flex items-center gap-1.5 min-w-0">
              {projectSubstrates.map((sub) => {
                const isActive = sub.id === activeSubstrateId;
                const enabledCount = sub.flow.steps.filter((s) => s.enabled).length;
                const subColor = sub.color || '#38bdf8';
                return (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => {
                      if (!isActive) {
                        onSelectSubstrate(sub.id);
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                      isActive
                        ? 'bg-cyan-500/15 border-cyan-400/60 text-cyan-100 shadow-sm'
                        : 'bg-slate-900/90 hover:bg-slate-800 border-slate-700/80 text-slate-300 hover:text-slate-100'
                    }`}
                    title={`Switch bevel simulator to ${sub.name} (${enabledCount} enabled ${enabledCount === 1 ? 'step' : 'steps'})`}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: subColor }}
                    />
                    <span className="max-w-[180px] truncate">{sub.name}</span>
                    <span
                      className={`font-mono text-[10px] tabular-nums ${
                        isActive ? 'text-cyan-300' : 'text-slate-500'
                      }`}
                    >
                      {enabledCount}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Main Asymmetric Split Console (Desktop Split / Mobile Tabbed) */}
        <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
          {/* Left Console: Wafer Edge Parameters & Interactive Step Timeline */}
          <aside
            className={`${
              mobileTab === 'view' ? 'hidden lg:flex' : 'flex flex-1 lg:flex-initial'
            } w-full lg:w-[355px] shrink-0 lg:border-r border-slate-800 bg-slate-900/70 flex-col min-h-0`}
          >
            {/* Wafer Geometry Config */}
            <div
              className={`${
                mobileTab === 'geometry'
                  ? 'flex-1 overflow-y-auto block'
                  : 'hidden lg:block'
              } p-3 border-b border-slate-800 space-y-2.5 shrink-0`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-400" />
                  Wafer Bevel Geometry
                </span>
                <span className="text-[10.5px] font-mono text-slate-400 tabular-nums">
                  {simResult.config.diameterMm} mm
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] text-slate-400 mb-0.5">
                    Wafer Diameter
                  </label>
                  <select
                    value={simResult.config.diameterMm}
                    onChange={(e) =>
                      updateWaferEdgeConfig({
                        diameterMm: parseInt(e.target.value, 10),
                      })
                    }
                    className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-slate-200 text-[11px] font-mono focus:outline-none focus:border-cyan-500"
                  >
                    <option value={100}>100 mm (4&quot; · 525 µm)</option>
                    <option value={150}>150 mm (6&quot; · 675 µm)</option>
                    <option value={200}>200 mm (8&quot; · 725 µm)</option>
                    <option value={300}>300 mm (12&quot; · 775 µm)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] text-slate-400 mb-0.5">
                    Bevel Profile
                  </label>
                  <select
                    value={simResult.config.bevelProfile}
                    onChange={(e) =>
                      updateWaferEdgeConfig({
                        bevelProfile: e.target.value as WaferEdgeBevelProfile,
                      })
                    }
                    className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-slate-200 text-[11px] focus:outline-none focus:border-cyan-500"
                  >
                    <option value="rounded">Rounded (SEMI T-Profile)</option>
                    <option value="chamfered">Chamfered (22° Facet)</option>
                    <option value="square">Square / Diced Edge</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <div className="flex justify-between text-[10px] text-slate-400 mb-0.5">
                    <span>Bevel Width</span>
                    <span className="font-mono text-cyan-300 tabular-nums">
                      {simResult.config.bevelWidthMm.toFixed(2)} mm
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.20"
                    max="0.90"
                    step="0.05"
                    value={simResult.config.bevelWidthMm}
                    onChange={(e) =>
                      updateWaferEdgeConfig({
                        bevelWidthMm: parseFloat(e.target.value),
                      })
                    }
                    className="w-full accent-cyan-500"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-[10px] text-slate-400 mb-0.5">
                    <span>Radial Window</span>
                    <span className="font-mono text-cyan-300 tabular-nums">
                      {simResult.config.viewSpanMm.toFixed(1)} mm
                    </span>
                  </div>
                  <input
                    type="range"
                    min="3.5"
                    max="8.0"
                    step="0.5"
                    value={simResult.config.viewSpanMm}
                    onChange={(e) =>
                      updateWaferEdgeConfig({
                        viewSpanMm: parseFloat(e.target.value),
                      })
                    }
                    className="w-full accent-cyan-500"
                  />
                </div>
              </div>

              {/* Wafer Thickness & Core Layer Detection */}
              <div className="space-y-1.5 pt-0.5">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="flex items-center justify-between gap-1 text-[10px] text-slate-400 mb-0.5">
                      <span>Wafer Thickness</span>
                      {simResult.thicknessSource === 'custom' ? (
                        <button
                          type="button"
                          onClick={() =>
                            updateWaferEdgeConfig({
                              matchSubstrateThickness: undefined,
                              waferThicknessUm: undefined,
                            })
                          }
                          className="text-[9.5px] font-mono text-cyan-400 hover:text-cyan-300 hover:underline whitespace-nowrap shrink-0"
                          title="Reset wafer thickness to automatic Substrate Core / SEMI default"
                        >
                          Reset Auto
                        </button>
                      ) : (
                        <span
                          className="text-[9.5px] font-mono text-slate-500 truncate"
                          title={
                            simResult.thicknessSource === 'substrate-core'
                              ? `Matched to Substrate Core #${simResult.coreLayerIndex + 1} (${+simResult.substrateCoreThicknessUm.toFixed(2)} µm)`
                              : `Substrate core slice is ${+simResult.substrateCoreThicknessUm.toFixed(2)} µm, using ${simResult.config.diameterMm} mm SEMI standard (${simResult.diameterDefaultThicknessUm} µm)`
                          }
                        >
                          {simResult.thicknessSource === 'substrate-core'
                            ? `Core #${simResult.coreLayerIndex + 1}`
                            : 'SEMI Auto'}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min={0.5}
                        max={3000}
                        step="any"
                        value={
                          isThicknessFocused
                            ? thicknessDraft
                            : String(+simResult.nominalWaferThicknessUm.toFixed(1))
                        }
                        onFocus={(e) => {
                          setIsThicknessFocused(true);
                          setThicknessDraft(
                            String(+simResult.nominalWaferThicknessUm.toFixed(1))
                          );
                          e.target.select();
                        }}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setThicknessDraft(raw);
                          const parsed = parseFloat(raw);
                          if (Number.isFinite(parsed) && parsed >= 0.5 && parsed <= 3000) {
                            updateWaferEdgeConfig({
                              matchSubstrateThickness: false,
                              waferThicknessUm: parsed,
                            });
                          }
                        }}
                        onBlur={() => {
                          const parsed = parseFloat(thicknessDraft);
                          if (Number.isFinite(parsed) && parsed > 0) {
                            const clamped = Math.max(0.5, Math.min(3000, parsed));
                            updateWaferEdgeConfig({
                              matchSubstrateThickness: false,
                              waferThicknessUm: clamped,
                            });
                            setThicknessDraft(String(+clamped.toFixed(1)));
                          } else {
                            setThicknessDraft(
                              String(+simResult.nominalWaferThicknessUm.toFixed(1))
                            );
                          }
                          setIsThicknessFocused(false);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            (e.target as HTMLInputElement).blur();
                          } else if (e.key === 'Escape') {
                            setThicknessDraft(
                              String(+simResult.nominalWaferThicknessUm.toFixed(1))
                            );
                            setIsThicknessFocused(false);
                            (e.target as HTMLInputElement).blur();
                          }
                        }}
                        aria-label="Wafer thickness in micrometers"
                        className="w-full min-w-0 px-2 py-1 rounded bg-slate-950 border border-slate-700 text-slate-200 text-[11px] font-mono tabular-nums focus:outline-none focus:border-cyan-500"
                      />
                      <span className="text-[10.5px] font-mono text-slate-400 shrink-0">
                        µm
                      </span>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-1 text-[10px] text-slate-400 mb-0.5">
                      <span>Wafer Core</span>
                      {simResult.config.coreLayerId ? (
                        <button
                          type="button"
                          onClick={() =>
                            updateWaferEdgeConfig({ coreLayerId: undefined })
                          }
                          className="text-[9.5px] font-mono text-cyan-400 hover:text-cyan-300 hover:underline whitespace-nowrap shrink-0"
                          title="Auto-detect bulk wafer core layer"
                        >
                          Auto
                        </button>
                      ) : (
                        <span className="text-[9.5px] font-mono text-slate-500 tabular-nums shrink-0">
                          {simResult.lowerSubstrateLayerCount > 0 ||
                          simResult.upperSubstrateLayerCount > 0
                            ? `${simResult.lowerSubstrateLayerCount}B / ${simResult.upperSubstrateLayerCount}T`
                            : 'Single'}
                        </span>
                      )}
                    </div>
                    {(flow.substrateLayers?.length ?? 0) > 1 ? (
                      <select
                        value={simResult.baseSubLayerId}
                        onChange={(e) =>
                          updateWaferEdgeConfig({ coreLayerId: e.target.value })
                        }
                        aria-label="Wafer core substrate layer"
                        className="w-full px-1.5 py-1 rounded bg-slate-950 border border-slate-700 text-slate-200 text-[10.5px] focus:outline-none focus:border-cyan-500 truncate"
                      >
                        {flow.substrateLayers.map((sl, idx) => {
                          const sm = getMaterialById(flow.materials, sl.materialId);
                          return (
                            <option key={sl.id} value={sl.id}>
                              #{idx + 1} {sl.name || sm.name} ({sm.formula})
                            </option>
                          );
                        })}
                      </select>
                    ) : (
                      <div
                        className="w-full px-2 py-1 rounded bg-slate-950/70 border border-slate-800 text-slate-300 text-[10.5px] truncate"
                        title={`${simResult.baseSubLayerName} (${baseSubMat.formula})`}
                      >
                        #1 {baseSubMat.formula}
                      </div>
                    )}
                  </div>
                </div>

                <label className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-slate-950/60 border border-slate-800/90 hover:border-slate-700 cursor-pointer text-[10.5px] text-slate-300 select-none transition-colors">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={
                        simResult.config.matchSubstrateThickness ??
                        simResult.thicknessSource === 'substrate-core'
                      }
                      onChange={(e) =>
                        updateWaferEdgeConfig({
                          matchSubstrateThickness: e.target.checked,
                          waferThicknessUm: undefined,
                        })
                      }
                      className="rounded bg-slate-800 border-slate-600 text-cyan-500 focus:ring-0"
                    />
                    <span className="truncate">Match substrate thickness</span>
                  </span>
                  <span className="font-mono text-[10px] text-cyan-300/90 tabular-nums shrink-0">
                    {+simResult.substrateCoreThicknessUm.toFixed(2)} µm
                  </span>
                </label>
              </div>
            </div>

            {/* Process Steps & Inline EBR / Edge Ring / CMP Editor */}
            <div
              className={`${
                mobileTab === 'timeline'
                  ? 'flex-1 overflow-y-auto block'
                  : 'hidden lg:block lg:flex-1 lg:overflow-y-auto'
              } p-2.5 space-y-1.5 min-h-0`}
            >
              <div className="px-1 pb-1 flex items-center justify-between gap-2 text-[10.5px]">
                <span className="font-semibold uppercase tracking-wider text-slate-400">
                  Process Edge Timeline
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono text-slate-500 tabular-nums">
                    {simResult.snapshots.length} states
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      handleJumpToProcessSteps(activeSnapshot.stepIndex)
                    }
                    className="inline-flex items-center gap-0.5 text-cyan-400 hover:text-cyan-300 hover:underline font-medium whitespace-nowrap shrink-0 transition-colors"
                    title="Jump to Process Steps Timeline & Editor"
                  >
                    <span>Process Steps</span>
                    <ArrowUpRight className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {simResult.snapshots.map((snap, sIdx) => {
                const isSelected = sIdx === clampedSnapIndex;
                const sm = statusMeta(snap.overallStatus);
                const flowStep =
                  snap.stepIndex >= 0 ? flow.steps[snap.stepIndex] : undefined;
                const isLitho = flowStep?.type === 'lithography';
                const isEtch = flowStep?.type === 'etch';
                const isCmp = flowStep?.type === 'cmp';
                const isPvdDep =
                  flowStep?.type === 'deposition' &&
                  (flowStep.deposition?.method === 'Sputter' ||
                    flowStep.deposition?.method === 'E-Beam Evaporation');
                const isPlatingDep =
                  flowStep?.type === 'deposition' &&
                  (flowStep.deposition?.method === 'Electroplating' ||
                    flowStep.deposition?.method === 'Electroless Plating');

                return (
                  <div
                    key={snap.stepId}
                    ref={(el) => {
                      if (el) {
                        timelineItemRefs.current.set(snap.stepId, el);
                      } else {
                        timelineItemRefs.current.delete(snap.stepId);
                      }
                    }}
                    className={`rounded-lg border transition-colors ${
                      isSelected
                        ? 'bg-slate-800/90 border-cyan-500/60'
                        : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start gap-1 pr-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setIsPlaying(false);
                          setSnapIndex(sIdx);
                          if (snap.stepIndex >= 0) {
                            onSelectStepIndex(snap.stepIndex);
                          }
                        }}
                        className="flex-1 min-w-0 pl-2.5 py-2 text-left flex items-start justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-200 truncate">
                            <span className="font-mono text-slate-400 shrink-0 tabular-nums">
                              {snap.stepNumber === 0 ? '0.' : `${snap.stepNumber}.`}
                            </span>
                            <span className="truncate">{snap.title}</span>
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5 text-[10px] text-slate-400 font-mono tabular-nums">
                            <span>{snap.stepType}</span>
                            {isLitho && (
                              <>
                                <span className="text-slate-600">·</span>
                                <span
                                  className={
                                    flowStep.lithography?.ebrEnabled ||
                                    flowStep.lithography?.ebrBacksideRinse
                                      ? 'text-cyan-300'
                                      : 'text-amber-300'
                                  }
                                >
                                  {flowStep.lithography?.ebrEnabled
                                    ? `EBR ${(flowStep.lithography.ebrWidthMm ?? 2.0).toFixed(1)} mm`
                                    : flowStep.lithography?.ebrBacksideRinse
                                    ? 'BS Rinse'
                                    : 'EBR OFF'}
                                </span>
                              </>
                            )}
                            {isEtch && (
                              <>
                                <span className="text-slate-600">·</span>
                                <span className="text-slate-400">
                                  {flowStep.side === 'both'
                                    ? 'Both Sides'
                                    : flowStep.side === 'back'
                                    ? 'Back'
                                    : 'Front'}
                                </span>
                                <span className="text-slate-600">·</span>
                                {isWetEtchType(flowStep.etch?.etchType) ? (
                                  <span className="text-sky-300">
                                    Wet Etch (No Ring)
                                  </span>
                                ) : (
                                  <span
                                    className={
                                      flowStep.etch?.edgeRingEnabled
                                        ? 'text-emerald-300'
                                        : 'text-rose-300'
                                    }
                                  >
                                    {flowStep.etch?.edgeRingEnabled
                                      ? `Ring ${(flowStep.etch.edgeRingExclusionMm ?? 2.0).toFixed(1)} mm`
                                      : 'Ring OFF'}
                                  </span>
                                )}
                              </>
                            )}
                            {isPvdDep && (
                              <>
                                <span className="text-slate-600">·</span>
                                <span
                                  className={
                                    flowStep.deposition?.edgeShadowShieldEnabled
                                      ? 'text-violet-300'
                                      : 'text-amber-300'
                                  }
                                >
                                  {flowStep.deposition?.edgeShadowShieldEnabled
                                    ? `Shield ${(flowStep.deposition.edgeShadowShieldMm ?? 2.0).toFixed(1)} mm`
                                    : 'No Shield'}
                                </span>
                              </>
                            )}
                            {isPlatingDep && (
                              <>
                                <span className="text-slate-600">·</span>
                                <span
                                  className={
                                    flowStep.deposition?.platingSelective
                                      ? 'text-cyan-300'
                                      : 'text-amber-300'
                                  }
                                >
                                  {flowStep.deposition?.platingSelective
                                    ? flowStep.deposition.platingSeedScope === 'metal-only'
                                      ? 'Seed: Metals'
                                      : 'Seed: Metals/Si'
                                    : 'Blanket Plating'}
                                </span>
                              </>
                            )}
                            {isCmp && (
                              <>
                                <span className="text-slate-600">·</span>
                                <span className="text-slate-400">
                                  {flowStep.side === 'both'
                                    ? 'Both'
                                    : flowStep.side === 'back'
                                    ? 'Back'
                                    : 'Front'}
                                </span>
                                <span className="text-slate-600">·</span>
                                <span className="text-indigo-300">
                                  {flowStep.cmp?.operation === 'grind' ? 'Grind' : 'Polish'}{' '}
                                  {flowStep.cmp?.mode === 'target-height'
                                    ? `→ ${formatThickness(
                                        flowStep.cmp.targetHeight ?? 3000,
                                        thicknessUnit
                                      )}`
                                    : flowStep.cmp?.mode === 'stop-on-layer'
                                    ? `Stop: ${
                                        getMaterialById(
                                          flow.materials,
                                          flowStep.cmp.stopMaterialId || ''
                                        ).formula || 'Layer'
                                      }`
                                    : `-${formatThickness(
                                        flowStep.cmp?.depth ?? flowStep.thickness ?? 300,
                                        thicknessUnit
                                      )}`}
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <span
                          className={`text-[10px] font-mono shrink-0 whitespace-nowrap ${sm.textClass}`}
                        >
                          {sm.glyph} {sm.label}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleJumpToProcessSteps(snap.stepIndex)}
                        className="mt-1.5 p-1 rounded text-slate-500 hover:text-cyan-300 hover:bg-slate-800/80 transition-colors shrink-0"
                        title={
                          snap.stepIndex >= 0
                            ? `Open Step ${snap.stepNumber} in Process Steps Editor`
                            : 'Open Substrate Stack in Process Steps'
                        }
                        aria-label={
                          snap.stepIndex >= 0
                            ? `Open Step ${snap.stepNumber} in Process Steps`
                            : 'Open Substrate Stack'
                        }
                      >
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Quick Inline EBR Controls for Lithography Steps */}
                    {isSelected && isLitho && flowStep?.lithography && (
                      <div className="px-2.5 pb-2.5 pt-1.5 border-t border-slate-700/70 space-y-2 bg-slate-900/50 rounded-b-lg">
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex items-center gap-1.5 cursor-pointer text-[11px] font-medium text-cyan-200">
                            <input
                              type="checkbox"
                              checked={Boolean(flowStep.lithography.ebrEnabled)}
                              onChange={(e) => {
                                const nextEbr = e.target.checked;
                                onUpdateStepAtIndex(snap.stepIndex, {
                                  ...flowStep,
                                  lithography: {
                                    ...flowStep.lithography!,
                                    ebrEnabled: nextEbr,
                                    ebrWidthMm:
                                      flowStep.lithography?.ebrWidthMm ?? 2.0,
                                    ebrBacksideRinse:
                                      flowStep.lithography?.ebrBacksideRinse ??
                                      nextEbr,
                                  },
                                });
                              }}
                              className="rounded bg-slate-800 border-slate-600 text-cyan-500 focus:ring-0"
                            />
                            <Droplets className="w-3.5 h-3.5 text-cyan-400" />
                            <span>Use Frontside EBR</span>
                          </label>
                        </div>

                        {flowStep.lithography.ebrEnabled && (
                          <div className="space-y-1.5 pl-1">
                            <div>
                              <div className="flex justify-between text-[10px] text-slate-400 mb-0.5">
                                <span>EBR Cut Width (from edge)</span>
                                <span className="font-mono text-cyan-300 tabular-nums">
                                  {(flowStep.lithography.ebrWidthMm ?? 2.0).toFixed(2)} mm
                                </span>
                              </div>
                              <input
                                type="range"
                                min="0.5"
                                max={Math.max(4.5, spanMm - 0.5)}
                                step="0.1"
                                value={flowStep.lithography.ebrWidthMm ?? 2.0}
                                onChange={(e) =>
                                  onUpdateStepAtIndex(snap.stepIndex, {
                                    ...flowStep,
                                    lithography: {
                                      ...flowStep.lithography!,
                                      ebrWidthMm: parseFloat(e.target.value),
                                    },
                                  })
                                }
                                className="w-full accent-cyan-500"
                              />
                            </div>
                          </div>
                        )}

                        <label className="flex items-center gap-1.5 cursor-pointer text-[10px] text-slate-300 pl-0.5">
                          <input
                            type="checkbox"
                            checked={
                              flowStep.lithography.ebrBacksideRinse !== undefined
                                ? Boolean(flowStep.lithography.ebrBacksideRinse)
                                : Boolean(flowStep.lithography.ebrEnabled)
                            }
                            onChange={(e) =>
                              onUpdateStepAtIndex(snap.stepIndex, {
                                ...flowStep,
                                lithography: {
                                  ...flowStep.lithography!,
                                  ebrBacksideRinse: e.target.checked,
                                },
                              })
                            }
                            className="rounded bg-slate-800 border-slate-600 text-cyan-500 focus:ring-0"
                          />
                          <span>Backside bevel solvent rinse</span>
                        </label>
                      </div>
                    )}

                    {/* Quick Inline Edge Ring Controls for Dry Etch Steps (Wet Etch has no Edge Ring) */}
                    {isSelected && isEtch && flowStep?.etch && (
                      <div className="px-2.5 pb-2.5 pt-1.5 border-t border-slate-700/70 space-y-2 bg-slate-900/50 rounded-b-lg">
                        {isWetEtchType(flowStep.etch.etchType) ? (
                          <div className="text-[10px] text-slate-400 leading-snug">
                            <span className="text-sky-300 font-medium block mb-0.5">
                              Wet Chemical Etch · No Edge Ring Applicable
                            </span>
                            Liquid etchant attacks exposed{' '}
                            {flowStep.side === 'both'
                              ? 'front, bevel & backside'
                              : flowStep.side === 'back'
                              ? 'backside & bevel'
                              : 'front & bevel'}{' '}
                            surfaces without perimeter hardware shielding.
                          </div>
                        ) : (
                          <>
                            <div className="flex items-center justify-between gap-2">
                              <label className="flex items-center gap-1.5 cursor-pointer text-[11px] font-medium text-amber-200">
                                <input
                                  type="checkbox"
                                  checked={Boolean(flowStep.etch.edgeRingEnabled)}
                                  onChange={(e) =>
                                    onUpdateStepAtIndex(snap.stepIndex, {
                                      ...flowStep,
                                      etch: {
                                        ...flowStep.etch!,
                                        edgeRingEnabled: e.target.checked,
                                        edgeRingExclusionMm:
                                          flowStep.etch?.edgeRingExclusionMm ?? 2.0,
                                        edgeRingType:
                                          flowStep.etch?.edgeRingType ??
                                          'focus-ring',
                                      },
                                    })
                                  }
                                  className="rounded bg-slate-800 border-slate-600 text-amber-500 focus:ring-0"
                                />
                                <Shield className="w-3.5 h-3.5 text-amber-400" />
                                <span>Edge Ring / Clamp Protection</span>
                              </label>
                            </div>

                            {flowStep.etch.edgeRingEnabled && (
                              <div className="space-y-1.5 pl-1">
                                <div>
                                  <label className="block text-[10px] text-slate-400 mb-0.5">
                                    Shield Hardware Type
                                  </label>
                                  <select
                                    value={
                                      flowStep.etch.edgeRingType ?? 'focus-ring'
                                    }
                                    onChange={(e) =>
                                      onUpdateStepAtIndex(snap.stepIndex, {
                                        ...flowStep,
                                        etch: {
                                          ...flowStep.etch!,
                                          edgeRingType: e.target.value as
                                            | 'focus-ring'
                                            | 'clamp-ring'
                                            | 'bevel-shield',
                                        },
                                      })
                                    }
                                    className="w-full px-1.5 py-1 rounded bg-slate-950 border border-slate-700 text-slate-200 text-[10.5px] focus:outline-none focus:border-amber-500"
                                  >
                                    <option value="focus-ring">
                                      Focus / Shadow Ring (Non-contact)
                                    </option>
                                    <option value="clamp-ring">
                                      Mechanical Clamp Ring (Contact)
                                    </option>
                                    <option value="bevel-shield">
                                      Bevel Guard Shroud (Plasma Shield)
                                    </option>
                                  </select>
                                </div>
                                <div>
                                  <div className="flex justify-between text-[10px] text-slate-400 mb-0.5">
                                    <span>Edge Exclusion Width</span>
                                    <span className="font-mono text-amber-300 tabular-nums">
                                      {(flowStep.etch.edgeRingExclusionMm ?? 2.0).toFixed(2)}{' '}
                                      mm
                                    </span>
                                  </div>
                                  <input
                                    type="range"
                                    min="0.5"
                                    max={Math.max(4.5, spanMm - 0.5)}
                                    step="0.1"
                                    value={flowStep.etch.edgeRingExclusionMm ?? 2.0}
                                    onChange={(e) =>
                                      onUpdateStepAtIndex(snap.stepIndex, {
                                        ...flowStep,
                                        etch: {
                                          ...flowStep.etch!,
                                          edgeRingExclusionMm: parseFloat(
                                            e.target.value
                                          ),
                                        },
                                      })
                                    }
                                    className="w-full accent-amber-500"
                                  />
                                </div>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )}

                    {/* Quick Inline Edge Shadow Shield Controls for Sputter / E-Beam PVD Steps */}
                    {isSelected && isPvdDep && flowStep?.deposition && (
                      <div className="px-2.5 pb-2.5 pt-1.5 border-t border-slate-700/70 space-y-2 bg-slate-900/50 rounded-b-lg">
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex items-center gap-1.5 cursor-pointer text-[11px] font-medium text-violet-200">
                            <input
                              type="checkbox"
                              checked={Boolean(
                                flowStep.deposition.edgeShadowShieldEnabled
                              )}
                              onChange={(e) =>
                                onUpdateStepAtIndex(snap.stepIndex, {
                                  ...flowStep,
                                  deposition: {
                                    ...flowStep.deposition!,
                                    edgeShadowShieldEnabled: e.target.checked,
                                    edgeShadowShieldMm:
                                      flowStep.deposition?.edgeShadowShieldMm ??
                                      2.0,
                                  },
                                })
                              }
                              className="rounded bg-slate-800 border-slate-600 text-violet-500 focus:ring-0"
                            />
                            <Shield className="w-3.5 h-3.5 text-violet-400" />
                            <span>Edge Shadow Shield ({flowStep.deposition.method})</span>
                          </label>
                        </div>

                        {flowStep.deposition.edgeShadowShieldEnabled && (
                          <div className="space-y-1 pl-1">
                            <div className="flex justify-between text-[10px] text-slate-400 mb-0.5">
                              <span>Shadow Exclusion Width</span>
                              <span className="font-mono text-violet-300 tabular-nums">
                                {(
                                  flowStep.deposition.edgeShadowShieldMm ?? 2.0
                                ).toFixed(2)}{' '}
                                mm
                              </span>
                            </div>
                            <input
                              type="range"
                              min="0.5"
                              max={Math.max(4.5, spanMm - 0.5)}
                              step="0.1"
                              value={
                                flowStep.deposition.edgeShadowShieldMm ?? 2.0
                              }
                              onChange={(e) =>
                                onUpdateStepAtIndex(snap.stepIndex, {
                                  ...flowStep,
                                  deposition: {
                                    ...flowStep.deposition!,
                                    edgeShadowShieldMm: parseFloat(
                                      e.target.value
                                    ),
                                  },
                                })
                              }
                              className="w-full accent-violet-500"
                            />
                          </div>
                        )}
                      </div>
                    )}

                    {/* Quick Inline Selective Seed-Surface Plating Controls */}
                    {isSelected && isPlatingDep && flowStep?.deposition && (
                      <div className="px-2.5 pb-2.5 pt-1.5 border-t border-slate-700/70 space-y-2 bg-slate-900/50 rounded-b-lg">
                        <label className="flex items-center gap-1.5 cursor-pointer text-[11px] font-medium text-cyan-200">
                          <input
                            type="checkbox"
                            checked={Boolean(flowStep.deposition.platingSelective)}
                            onChange={(e) =>
                              onUpdateStepAtIndex(snap.stepIndex, {
                                ...flowStep,
                                deposition: {
                                  ...flowStep.deposition!,
                                  platingSelective: e.target.checked,
                                  platingSeedScope:
                                    flowStep.deposition?.platingSeedScope ??
                                    'conductive',
                                },
                              })
                            }
                            className="rounded bg-slate-800 border-slate-600 text-cyan-500 focus:ring-0"
                          />
                          <span>Selective Seed-Surface Plating</span>
                        </label>

                        {flowStep.deposition.platingSelective && (
                          <div className="grid grid-cols-2 gap-1 bg-slate-950 p-0.5 rounded border border-slate-800 text-[10px]">
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateStepAtIndex(snap.stepIndex, {
                                  ...flowStep,
                                  deposition: {
                                    ...flowStep.deposition!,
                                    platingSeedScope: 'conductive',
                                  },
                                })
                              }
                              className={`py-0.5 px-1.5 rounded font-medium transition-colors ${
                                (flowStep.deposition.platingSeedScope ??
                                  'conductive') === 'conductive'
                                  ? 'bg-cyan-600 text-white'
                                  : 'text-slate-400 hover:text-slate-200'
                              }`}
                            >
                              Metals &amp; Si
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateStepAtIndex(snap.stepIndex, {
                                  ...flowStep,
                                  deposition: {
                                    ...flowStep.deposition!,
                                    platingSeedScope: 'metal-only',
                                  },
                                })
                              }
                              className={`py-0.5 px-1.5 rounded font-medium transition-colors ${
                                flowStep.deposition.platingSeedScope ===
                                'metal-only'
                                  ? 'bg-cyan-600 text-white'
                                  : 'text-slate-400 hover:text-slate-200'
                              }`}
                            >
                              Metals Only
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Quick Inline CMP / Grinding Controls */}
                    {isSelected && isCmp && flowStep && (() => {
                      const cmpCfg = flowStep.cmp || {
                        mode: 'polish-depth' as const,
                        depth: flowStep.thickness ?? 300,
                        operation: 'polish' as const,
                      };
                      const cmpMode = cmpCfg.mode ?? 'polish-depth';
                      const cmpOp = cmpCfg.operation ?? 'polish';
                      const cmpDepthNm = cmpCfg.depth ?? flowStep.thickness ?? 300;
                      const cmpTargetNm = cmpCfg.targetHeight ?? 3000;
                      return (
                        <div className="px-2.5 pb-2.5 pt-1.5 border-t border-slate-700/70 space-y-2 bg-slate-900/50 rounded-b-lg">
                          <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
                            <div>
                              <label className="block text-[10px] text-slate-400 mb-0.5">
                                Operation
                              </label>
                              <select
                                value={cmpOp}
                                onChange={(e) =>
                                  onUpdateStepAtIndex(snap.stepIndex, {
                                    ...flowStep,
                                    cmp: {
                                      ...cmpCfg,
                                      operation: e.target.value as 'polish' | 'grind',
                                    },
                                  })
                                }
                                className="w-full px-1.5 py-1 rounded bg-slate-950 border border-slate-700 text-slate-200 text-[10.5px] focus:outline-none focus:border-indigo-400"
                              >
                                <option value="polish">CMP Polish (Slurry)</option>
                                <option value="grind">Mechanical Grind</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-[10px] text-slate-400 mb-0.5">
                                Removal Mode
                              </label>
                              <select
                                value={cmpMode}
                                onChange={(e) =>
                                  onUpdateStepAtIndex(snap.stepIndex, {
                                    ...flowStep,
                                    cmp: {
                                      ...cmpCfg,
                                      mode: e.target.value as
                                        | 'polish-depth'
                                        | 'stop-on-layer'
                                        | 'target-height',
                                    },
                                  })
                                }
                                className="w-full px-1.5 py-1 rounded bg-slate-950 border border-slate-700 text-slate-200 text-[10.5px] focus:outline-none focus:border-indigo-400"
                              >
                                <option value="polish-depth">Removed Thickness</option>
                                <option value="stop-on-layer">Stop on Layer</option>
                                <option value="target-height">Target Z Height</option>
                              </select>
                            </div>
                          </div>

                          {cmpMode === 'polish-depth' && (
                            <div>
                              <div className="flex justify-between text-[10px] text-slate-400 mb-0.5">
                                <span>Removed Thickness (nm)</span>
                                <span className="font-mono text-indigo-300 tabular-nums">
                                  {formatThickness(cmpDepthNm, thicknessUnit)}
                                </span>
                              </div>
                              <input
                                type="number"
                                min={1}
                                step="any"
                                value={cmpDepthNm}
                                onChange={(e) => {
                                  const v = parseFloat(e.target.value);
                                  if (!Number.isFinite(v) || v < 0) return;
                                  onUpdateStepAtIndex(snap.stepIndex, {
                                    ...flowStep,
                                    thickness: v,
                                    cmp: { ...cmpCfg, depth: v },
                                  });
                                }}
                                className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-slate-100 text-[11px] font-mono tabular-nums focus:outline-none focus:border-indigo-400"
                              />
                            </div>
                          )}

                          {cmpMode === 'target-height' && (
                            <div>
                              <div className="flex justify-between text-[10px] text-slate-400 mb-0.5">
                                <span>Target Z Height (nm)</span>
                                <span className="font-mono text-indigo-300 tabular-nums">
                                  {formatThickness(cmpTargetNm, thicknessUnit)}
                                </span>
                              </div>
                              <input
                                type="number"
                                min={0}
                                step="any"
                                value={cmpTargetNm}
                                onChange={(e) => {
                                  const v = parseFloat(e.target.value);
                                  if (!Number.isFinite(v) || v < 0) return;
                                  onUpdateStepAtIndex(snap.stepIndex, {
                                    ...flowStep,
                                    cmp: { ...cmpCfg, targetHeight: v },
                                  });
                                }}
                                className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-slate-100 text-[11px] font-mono tabular-nums focus:outline-none focus:border-indigo-400"
                              />
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                );
              })}
            </div>
          </aside>

          {/* Right Main Area: Interactive Wafer Bevel Canvas + Diagnostics */}
          <div
            className={`${
              mobileTab === 'view' ? 'flex' : 'hidden lg:flex'
            } flex-1 flex-col min-w-0 min-h-0 overflow-y-auto lg:overflow-hidden bg-[#020617]`}
          >
            {/* Canvas Control Bar */}
            <div className="shrink-0 px-2.5 sm:px-3 py-1.5 sm:py-2 border-b border-slate-800/90 bg-slate-950/70 flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 text-[11px]">
              <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                <div className="flex items-center bg-slate-900 border border-slate-800 rounded-md p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setFocusView('full-bevel');
                      setManualViewBox(null);
                    }}
                    className={`min-h-[30px] sm:min-h-0 px-2 py-0.5 rounded text-[10.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      focusView === 'full-bevel'
                        ? 'bg-cyan-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                    title="Show entire wafer bevel from top to bottom shoulder"
                  >
                    <span className="sm:hidden">Full</span>
                    <span className="hidden sm:inline">Full Bevel</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFocusView('top-shoulder');
                      setManualViewBox(null);
                    }}
                    className={`min-h-[30px] sm:min-h-0 px-2 py-0.5 rounded text-[10.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      focusView === 'top-shoulder'
                        ? 'bg-cyan-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                    title="Zoom in on frontside & top bevel shoulder"
                  >
                    <span className="sm:hidden">Top</span>
                    <span className="hidden sm:inline">Top Shoulder</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFocusView('bottom-shoulder');
                      setManualViewBox(null);
                    }}
                    className={`min-h-[30px] sm:min-h-0 px-2 py-0.5 rounded text-[10.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      focusView === 'bottom-shoulder'
                        ? 'bg-cyan-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                    title="Zoom in on backside & bottom bevel shoulder"
                  >
                    <span className="sm:hidden">Bottom</span>
                    <span className="hidden sm:inline">Bottom Shoulder</span>
                  </button>
                </div>

                <div className="flex items-center gap-0.5 sm:gap-1 bg-slate-900 border border-slate-800 rounded-md px-1.5 py-0.5">
                  <ZoomIn className="w-3 h-3 text-slate-400 hidden sm:inline" />
                  <span className="text-[10px] text-slate-400">Film:</span>
                  {(['auto', 2, 5, 12] as const).map((m) => (
                    <button
                      key={String(m)}
                      type="button"
                      onClick={() => setFilmMagnify(m)}
                      className={`px-1.5 py-0.5 rounded font-mono text-[10px] transition-colors ${
                        filmMagnify === m
                          ? 'bg-slate-700 text-cyan-300'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {m === 'auto' ? 'Auto' : `${m}×`}
                    </button>
                  ))}
                </div>

                {/* Radial Zoom Framing + Magnifying Glass Manual Zoom */}
                <div className="flex items-center gap-0.5 bg-slate-900 border border-slate-800 rounded-md px-1.5 py-0.5">
                  <span className="text-[10px] text-slate-400">Zoom:</span>
                  {([1, 2, 3] as const).map((z) => (
                    <button
                      key={z}
                      type="button"
                      onClick={() => {
                        setManualViewBox(null);
                        setSvgZoom(z);
                      }}
                      className={`px-1.5 py-0.5 rounded font-mono text-[10px] transition-colors ${
                        !manualViewBox && svgZoom === z
                          ? 'bg-slate-700 text-sky-300'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {z}×
                    </button>
                  ))}
                  {!manualViewBox && svgZoom > 1 && (
                    <select
                      value={svgRegion}
                      onChange={(e) => {
                        setManualViewBox(null);
                        setSvgRegion(
                          e.target.value as 'bevel' | 'shoulder' | 'field'
                        );
                      }}
                      aria-label="Zoom focus zone"
                      className="ml-0.5 bg-slate-950 border border-slate-700 rounded px-1 py-0.5 text-[10px] font-mono text-slate-200 focus:outline-none"
                    >
                      <option value="bevel">Apex</option>
                      <option value="shoulder">Shoulder</option>
                      <option value="field">Die Field</option>
                    </select>
                  )}
                  {manualViewBox && (
                    <span className="ml-0.5 px-1.5 py-0.5 rounded bg-sky-500/20 border border-sky-500/40 text-sky-300 font-mono text-[10px] tabular-nums">
                      {activeManualZoomFactor.toFixed(1)}×
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const next = !regionZoomMode;
                      setRegionZoomMode(next);
                      setZoomSelection(null);
                    }}
                    aria-pressed={regionZoomMode}
                    className={`ml-0.5 p-1 rounded transition-colors ${
                      regionZoomMode
                        ? 'bg-sky-500 text-white'
                        : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800'
                    }`}
                    title="Magnifying Glass: Drag region or click to zoom (hold Ctrl to zoom out)"
                    aria-label="Toggle Magnifying Glass Zoom"
                  >
                    <Search className="w-3 h-3" />
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2.5 sm:gap-3 text-[10.5px] flex-wrap">
                <label className="flex items-center gap-1 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    checked={showEbrOverlay}
                    onChange={(e) => setShowEbrOverlay(e.target.checked)}
                    className="rounded bg-slate-800 border-slate-600 text-cyan-500 focus:ring-0"
                  />
                  <Eye className="w-3 h-3 text-cyan-400" />
                  <span>EBR Zone</span>
                </label>
                <label className="flex items-center gap-1 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    checked={showRingOverlay}
                    onChange={(e) => setShowRingOverlay(e.target.checked)}
                    className="rounded bg-slate-800 border-slate-600 text-amber-500 focus:ring-0"
                  />
                  <Shield className="w-3 h-3 text-amber-400" />
                  <span>Edge Ring / Shield</span>
                </label>
                <button
                  type="button"
                  onClick={() => setShowLegend((v) => !v)}
                  aria-pressed={showLegend}
                  className={`flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10.5px] transition-colors ${
                    showLegend
                      ? 'bg-sky-600/20 border-sky-500/40 text-sky-300'
                      : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200'
                  }`}
                  title={showLegend ? 'Hide Material Legend' : 'Show Material Legend'}
                  aria-label="Toggle Material Legend"
                >
                  <Layers className="w-3 h-3" />
                  <span>Legend</span>
                </button>
              </div>
            </div>

            {/* SVG Radial Cross-Section Viewport */}
            <div
              ref={viewportRef}
              style={{ backgroundColor: canvasBgColor }}
              className={`flex-1 relative ${
                mobileMetricsOpen ? 'min-h-[140px] lg:min-h-[210px]' : 'min-h-[210px]'
              } flex items-center justify-center p-1 sm:p-2 overflow-hidden touch-none`}
            >
              <svg
                ref={svgRef}
                viewBox={`${activeViewBox.x} ${activeViewBox.y} ${activeViewBox.w} ${activeViewBox.h}`}
                className={`w-full h-full max-h-full select-none touch-none ${
                  regionZoomMode
                    ? ctrlKeyDown
                      ? 'cursor-zoom-out'
                      : 'cursor-zoom-in'
                    : 'cursor-crosshair'
                }`}
                style={{ touchAction: 'none' }}
                onPointerDown={handleSvgPointerDown}
                onPointerMove={handleSvgPointerMove}
                onPointerUp={handleSvgPointerUp}
                onPointerCancel={handleSvgPointerUp}
                onPointerLeave={(e) => {
                  if (e.pointerType === 'mouse' && !pointerScrubbingRef.current) {
                    setHoverColIdx(null);
                  }
                }}
              >
                <SvgPatterns
                  materials={flow.materials}
                  idPrefix="edge_"
                  rasterize={activeManualZoomFactor <= 4 || isInteractiveZooming}
                />
                <defs>
                  <clipPath id="wafer-edge-plot-clip">
                    <rect
                      x={PAD_L}
                      y={PAD_T}
                      width={plotW + PAD_R - 14}
                      height={plotH}
                    />
                  </clipPath>
                </defs>

                {/* Subtle Blueprint Grid */}
                <rect
                  x={PAD_L}
                  y={PAD_T}
                  width={plotW + PAD_R - 14}
                  height={plotH}
                  fill={canvasBgColor}
                  stroke={isLightCanvas ? '#cbd5e1' : '#1e293b'}
                  strokeWidth="1"
                />

                {rulerTicksMm.map((dMm) => {
                  const gx = mapX(spanMm - dMm);
                  return (
                    <g key={`grid_${dMm}`}>
                      <line
                        x1={gx}
                        y1={PAD_T}
                        x2={gx}
                        y2={PAD_T + plotH}
                        stroke={
                          dMm === 0
                            ? isLightCanvas
                              ? '#64748b'
                              : '#475569'
                            : isLightCanvas
                            ? '#e2e8f0'
                            : '#0f172a'
                        }
                        strokeWidth={dMm === 0 ? 1.2 : 1}
                        strokeDasharray={dMm === 0 ? '4 3' : undefined}
                      />
                      <text
                        x={gx}
                        y={PAD_T + plotH + 16}
                        textAnchor="middle"
                        fill={isLightCanvas ? '#334155' : '#94a3b8'}
                        className="font-mono text-[10px]"
                      >
                        {dMm.toFixed(0)} mm
                      </text>
                    </g>
                  );
                })}

                <text
                  x={PAD_L + plotW / 2}
                  y={SVG_H - 8}
                  textAnchor="middle"
                  fill={isLightCanvas ? '#475569' : '#64748b'}
                  className="font-mono text-[10px]"
                >
                  Radial Distance Inward from Wafer Apex (mm) · Interior Die Field ← → Wafer Bevel Apex
                </text>

                {/* Bevel Shoulder Marker */}
                {(() => {
                  const bevelX = mapX(spanMm - simResult.config.bevelWidthMm);
                  return (
                    <g>
                      <line
                        x1={bevelX}
                        y1={PAD_T}
                        x2={bevelX}
                        y2={PAD_T + plotH}
                        stroke={isLightCanvas ? '#94a3b8' : '#334155'}
                        strokeWidth="1"
                        strokeDasharray="2 3"
                      />
                      <text
                        x={bevelX - 4}
                        y={PAD_T + 14}
                        textAnchor="end"
                        fill={isLightCanvas ? '#475569' : '#64748b'}
                        className="font-mono text-[9px]"
                      >
                        Bevel ({simResult.config.bevelWidthMm.toFixed(2)} mm) →
                      </text>
                    </g>
                  );
                })()}

                {/* EBR Solvent Rinse Zone Overlay */}
                {showEbrOverlay && hw.ebrActive && ebrCutX !== null && (
                  <g>
                    <rect
                      x={ebrCutX}
                      y={PAD_T}
                      width={Math.max(4, apexX - ebrCutX)}
                      height={plotH}
                      fill="#06b6d4"
                      fillOpacity="0.08"
                    />
                    <line
                      x1={ebrCutX}
                      y1={PAD_T}
                      x2={ebrCutX}
                      y2={PAD_T + plotH}
                      stroke="#22d3ee"
                      strokeWidth="1.5"
                      strokeDasharray="5 3"
                    />
                    {/* EBR Solvent Nozzle Schematic */}
                    <g transform={`translate(${(ebrCutX + apexX) / 2}, ${PAD_T - 34})`}>
                      <rect
                        x="-36"
                        y="0"
                        width="72"
                        height="18"
                        rx="3"
                        fill="#083344"
                        stroke="#22d3ee"
                        strokeWidth="1"
                      />
                      <text
                        x="0"
                        y="12"
                        textAnchor="middle"
                        className="fill-cyan-200 font-mono text-[9.5px] font-semibold"
                      >
                        EBR {hw.ebrWidthMm?.toFixed(2)} mm
                      </text>
                      <line
                        x1="0"
                        y1="18"
                        x2="0"
                        y2="34"
                        stroke="#22d3ee"
                        strokeWidth="1.4"
                        strokeDasharray="2 2"
                      />
                    </g>
                  </g>
                )}

                {/* Hardware Edge Ring / Clamp Ring Overlay */}
                {showRingOverlay && hw.edgeRingActive && ringCutX !== null && (
                  <g>
                    <rect
                      x={ringCutX}
                      y={PAD_T}
                      width={Math.max(4, apexX - ringCutX + 26)}
                      height={plotH}
                      fill="#f59e0b"
                      fillOpacity="0.07"
                    />
                    <line
                      x1={ringCutX}
                      y1={PAD_T}
                      x2={ringCutX}
                      y2={PAD_T + plotH}
                      stroke="#fbbf24"
                      strokeWidth="1.5"
                      strokeDasharray="4 3"
                    />
                    {/* Ring Silhouette above perimeter */}
                    {(() => {
                      const ringTopY = PAD_T - 26;
                      const ringBotY =
                        hw.edgeRingType === 'clamp-ring'
                          ? focusView === 'bottom-shoulder'
                            ? PAD_T + 14
                            : Math.min(PAD_T + plotH - 10, mapZ(visualHalfWaferUm + 1.5))
                          : PAD_T + 28;
                      const rightEdge = apexX + 34;
                      return (
                        <g>
                          <path
                            d={`M ${ringCutX} ${ringTopY} L ${rightEdge} ${ringTopY} L ${rightEdge} ${ringBotY + 18} L ${apexX + 12} ${ringBotY + 18} L ${apexX + 12} ${ringBotY} L ${ringCutX} ${ringBotY} Z`}
                            fill="#451a03"
                            fillOpacity="0.55"
                            stroke="#f59e0b"
                            strokeWidth="1.3"
                          />
                          <text
                            x={(ringCutX + rightEdge) / 2}
                            y={ringTopY + 14}
                            textAnchor="middle"
                            className="fill-amber-200 font-mono text-[9.5px] font-semibold"
                          >
                            {hw.edgeRingType === 'clamp-ring'
                              ? 'Clamp Ring'
                              : hw.edgeRingType === 'bevel-shield'
                              ? 'Bevel Shield'
                              : 'Focus Ring'}{' '}
                            ({hw.edgeRingExclusionMm?.toFixed(2)} mm)
                          </text>
                        </g>
                      );
                    })()}
                  </g>
                )}

                {/* PVD Edge Shadow Shield Overlay (Sputter / E-Beam Evaporation) */}
                {showRingOverlay && hw.shadowShieldActive && shadowCutX !== null && (
                  <g>
                    <rect
                      x={shadowCutX}
                      y={PAD_T}
                      width={Math.max(4, apexX - shadowCutX + 26)}
                      height={plotH}
                      fill="#8b5cf6"
                      fillOpacity="0.08"
                    />
                    <line
                      x1={shadowCutX}
                      y1={PAD_T}
                      x2={shadowCutX}
                      y2={PAD_T + plotH}
                      stroke="#a78bfa"
                      strokeWidth="1.5"
                      strokeDasharray="4 3"
                    />
                    {(() => {
                      const shieldTopY = PAD_T - 28;
                      const shieldBotY = PAD_T + 26;
                      const rightEdge = apexX + 34;
                      return (
                        <g>
                          <path
                            d={`M ${shadowCutX} ${shieldTopY} L ${rightEdge} ${shieldTopY} L ${rightEdge} ${shieldBotY + 24} L ${apexX + 14} ${shieldBotY + 24} L ${apexX + 14} ${shieldBotY} L ${shadowCutX} ${shieldBotY} Z`}
                            fill="#2e1065"
                            fillOpacity="0.6"
                            stroke="#a78bfa"
                            strokeWidth="1.3"
                          />
                          <text
                            x={(shadowCutX + rightEdge) / 2}
                            y={shieldTopY + 15}
                            textAnchor="middle"
                            className="fill-violet-200 font-mono text-[9.5px] font-semibold"
                          >
                            Shadow Shield ({hw.shadowShieldWidthMm?.toFixed(2)} mm)
                          </text>
                        </g>
                      );
                    })()}
                  </g>
                )}

                {/* Clipped Wafer Geometry, Films & Defect Callouts inside Blueprint Viewport */}
                <g clipPath="url(#wafer-edge-plot-clip)">
                  {/* Base Wafer Substrate + Bevel (split at through-dicing kerfs) */}
                  {substratePaths.map((p, sIdx) => (
                    <path
                      key={`sub_seg_${sIdx}`}
                      d={p}
                      fill={
                        renderMode === 'hatch'
                          ? `url(#edge_mat-fill-${baseSubMat.id})`
                          : baseSubMat.color
                      }
                      stroke={showOutlines ? baseSubMat.strokeColor || '#475569' : 'none'}
                      strokeWidth={showOutlines ? '1.4' : '0'}
                    />
                  ))}

                  {/* Wafer Mid-Thickness Break Indicator (when full bevel compressed) */}
                  {focusView === 'full-bevel' && (
                    <g opacity="0.6">
                      <line
                        x1={PAD_L + 18}
                        y1={mapZ(0)}
                        x2={PAD_L + 135}
                        y2={mapZ(0)}
                        stroke="#94a3b8"
                        strokeWidth="0.9"
                        strokeDasharray="6 4"
                      />
                      <text
                        x={PAD_L + 22}
                        y={mapZ(0) - 5}
                        fill={isLightCanvas ? '#334155' : '#cbd5e1'}
                        className="font-mono text-[9.5px]"
                      >
                        Wafer Core · {baseSubMat.formula} ({+simResult.nominalWaferThicknessUm.toFixed(1)} µm total, vertical scale compressed)
                      </text>
                    </g>
                  )}

                  {/* Upper Substrate Layers (e.g. SOI BOX / Device Layer) */}
                  {upperBands.map((band) => {
                    const mat = getMaterialById(flow.materials, band.materialId);
                    return (
                      <path
                        key={band.key}
                        d={bandToPath(band)}
                        fill={
                          renderMode === 'hatch'
                            ? `url(#edge_mat-fill-${mat.id})`
                            : mat.color
                        }
                        stroke={showOutlines ? mat.strokeColor || '#334155' : 'none'}
                        strokeWidth={showOutlines ? '0.9' : '0'}
                      />
                    );
                  })}

                  {/* Backside Film Layers */}
                  {backBands.map((band) => {
                    const mat = getMaterialById(flow.materials, band.materialId);
                    return (
                      <path
                        key={band.key}
                        d={bandToPath(band)}
                        fill={
                          renderMode === 'hatch'
                            ? `url(#edge_mat-fill-${mat.id})`
                            : mat.color
                        }
                        stroke={
                          band.isDamaged
                            ? '#f43f5e'
                            : showOutlines
                            ? mat.strokeColor || '#334155'
                            : 'none'
                        }
                        strokeWidth={band.isDamaged ? '1.6' : showOutlines ? '0.9' : '0'}
                        strokeDasharray={band.isDamaged ? '4 2' : undefined}
                      />
                    );
                  })}

                  {/* Frontside Film Layers */}
                  {frontBands.map((band) => {
                    const mat = getMaterialById(flow.materials, band.materialId);
                    return (
                      <path
                        key={band.key}
                        d={bandToPath(band)}
                        fill={
                          renderMode === 'hatch'
                            ? `url(#edge_mat-fill-${mat.id})`
                            : mat.color
                        }
                        stroke={
                          band.isDamaged
                            ? '#f43f5e'
                            : showOutlines
                            ? mat.strokeColor || '#334155'
                            : 'none'
                        }
                        strokeWidth={band.isDamaged ? '1.6' : showOutlines ? '1.0' : '0'}
                        strokeDasharray={band.isDamaged ? '4 2' : undefined}
                      />
                    );
                  })}

                  {/* Defect & Metallic Contamination Markers Along Top & Bottom Bevels */}
                  {cols.map((col, ci) => {
                    if (ci % 4 !== 0) return null;
                    const topHasFlag =
                      col.hasExposedGapEtch ||
                      col.hasBevelAttack ||
                      col.hasClampOnResist ||
                      col.hasFrontBevelMetal;
                    const botHasFlag =
                      col.hasBackBevelAttack || col.hasBackBevelMetal;
                    if (!topHasFlag && !botHasFlag) return null;

                    const cx = mapX(col.xMm);
                    const rTop =
                      nominalHalfUm > 0 ? col.subTopUm / nominalHalfUm : col.bevelNormZ;
                    const cyTop = mapZ(rTop * visualHalfWaferUm);
                    const rBot =
                      nominalHalfUm > 0 ? col.subBotUm / nominalHalfUm : -col.bevelNormZ;
                    const cyBot = mapZ(rBot * visualHalfWaferUm);

                    return (
                      <g key={`def_${ci}`}>
                        {topHasFlag && focusView !== 'bottom-shoulder' && (
                          <circle
                            cx={cx}
                            cy={cyTop - 3}
                            r={col.hasFrontBevelMetal ? '2.8' : '2.4'}
                            fill={
                              col.hasExposedGapEtch ||
                              col.hasClampOnResist ||
                              col.hasFrontBevelMetal
                                ? '#fb7185'
                                : '#fbbf24'
                            }
                          />
                        )}
                        {botHasFlag && focusView !== 'top-shoulder' && (
                          <circle
                            cx={cx}
                            cy={cyBot + 3}
                            r={col.hasBackBevelMetal ? '2.8' : '2.4'}
                            fill={
                              col.hasBackBevelMetal ? '#fb7185' : '#fbbf24'
                            }
                          />
                        )}
                      </g>
                    );
                  })}

                  {/* Bevel Metallic Contamination Callout */}
                  {activeSnapshot.metrics.exposedBevelMetals.length > 0 && (() => {
                    const bevelApexY = mapZ(0);
                    const downLeader = focusView === 'bottom-shoulder';
                    return (
                      <g>
                        <line
                          x1={apexX - 4}
                          y1={downLeader ? bevelApexY + 4 : bevelApexY - 4}
                          x2={apexX - 24}
                          y2={downLeader ? bevelApexY + 26 : bevelApexY - 26}
                          stroke="#fb7185"
                          strokeWidth="1.2"
                        />
                        <text
                          x={apexX - 28}
                          y={downLeader ? bevelApexY + 34 : bevelApexY - 28}
                          textAnchor="end"
                          className="fill-rose-300 font-mono text-[10px] font-semibold"
                        >
                          Bevel Metal Exposed ({activeSnapshot.metrics.exposedBevelMetals.join(', ')})
                        </text>
                      </g>
                    );
                  })()}

                  {/* Edge Bead Annotation when visible on top shoulder */}
                  {focusView !== 'bottom-shoulder' &&
                    activeSnapshot.metrics.peakEdgeBeadNm > 0 && (() => {
                      const beadCol = cols.find(
                        (c) =>
                          c.hasEdgeBead &&
                          c.distFromEdgeMm >= 0.7 &&
                          c.distFromEdgeMm <= 1.25
                      );
                      if (!beadCol) return null;
                      const waferCompressScale =
                        nominalHalfUm > 0
                          ? visualHalfWaferUm / nominalHalfUm
                          : effectiveFilmScale;
                      let topFilmUm = computeVisualSubTop(
                        beadCol,
                        visualHalfWaferUm,
                        nominalHalfUm
                      );
                      for (const l of beadCol.upperSubstrateLayers) {
                        topFilmUm +=
                          computeSegAirGapVisDz(l, effectiveFilmScale, waferCompressScale) +
                          computeSegThicknessVisDz(l, effectiveFilmScale, waferCompressScale);
                      }
                      for (const l of beadCol.frontLayers) {
                        topFilmUm +=
                          computeSegAirGapVisDz(l, effectiveFilmScale, waferCompressScale) +
                          computeSegThicknessVisDz(l, effectiveFilmScale, waferCompressScale);
                      }
                      const bx = mapX(beadCol.xMm);
                      const by = mapZ(topFilmUm);
                      return (
                        <g>
                          <line
                            x1={bx}
                            y1={by - 2}
                            x2={bx - 16}
                            y2={by - 22}
                            stroke="#fb7185"
                            strokeWidth="1.2"
                          />
                          <text
                            x={bx - 18}
                            y={by - 26}
                            textAnchor="end"
                            className="fill-rose-300 font-mono text-[10px] font-semibold"
                          >
                            Edge Bead ({formatThickness(activeSnapshot.metrics.peakEdgeBeadNm, thicknessUnit)})
                          </text>
                        </g>
                      );
                    })()}
                </g>

                {/* Interactive Crosshair Probe */}
                {hoveredCol && (
                  <g pointerEvents="none">
                    <line
                      x1={mapX(hoveredCol.xMm)}
                      y1={PAD_T}
                      x2={mapX(hoveredCol.xMm)}
                      y2={PAD_T + plotH}
                      stroke="#38bdf8"
                      strokeWidth="1"
                      strokeDasharray="3 3"
                    />
                    <text
                      x={Math.min(SVG_W - 140, Math.max(PAD_L + 8, mapX(hoveredCol.xMm) + 6))}
                      y={PAD_T + 26}
                      fill={isLightCanvas ? '#0369a1' : '#7dd3fc'}
                      className="font-mono text-[10px]"
                    >
                      r = {hoveredCol.distFromEdgeMm.toFixed(2)} mm
                    </text>
                  </g>
                )}

                {/* Legend (top-left inside plot) */}
                <g transform={`translate(${PAD_L + 10}, ${PAD_T + 14})`}>
                  <text
                    fill={isLightCanvas ? '#334155' : '#cbd5e1'}
                    className="font-mono text-[10px] font-semibold"
                  >
                    Film Scale: {effectiveFilmScale.toFixed(1)}× · Apex = 0.00 mm ·{' '}
                    {focusView === 'bottom-shoulder'
                      ? 'Bottom Shoulder'
                      : focusView === 'top-shoulder'
                      ? 'Top Shoulder'
                      : 'Full Bevel'}
                  </text>
                </g>

                {/* Magnifying Glass Region Selection Marquee */}
                {zoomSelection && (() => {
                  const x = Math.min(zoomSelection.startX, zoomSelection.endX);
                  const y = Math.min(zoomSelection.startY, zoomSelection.endY);
                  const w = Math.abs(zoomSelection.endX - zoomSelection.startX);
                  const h = Math.abs(zoomSelection.endY - zoomSelection.startY);
                  const invScale = activeViewBox.w / SVG_W;
                  const dxMm = (w / Math.max(1, plotW)) * spanMm;
                  const strokeCol = ctrlKeyDown ? '#f59e0b' : '#38bdf8';
                  const fillCol = ctrlKeyDown
                    ? 'rgba(245, 158, 11, 0.14)'
                    : 'rgba(56, 189, 248, 0.14)';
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
                        strokeWidth={1.5 * invScale}
                        strokeDasharray={`${5 * invScale} ${3 * invScale}`}
                        rx={2 * invScale}
                      />
                      {(w > 18 * invScale || h > 18 * invScale) && (
                        <g
                          transform={`translate(${x}, ${Math.max(
                            activeViewBox.y + 18 * invScale,
                            y - 4 * invScale
                          )}) scale(${invScale})`}
                        >
                          <rect
                            x="0"
                            y="-14"
                            width="112"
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
                            {ctrlKeyDown
                              ? `Out · Δr ${dxMm.toFixed(2)} mm`
                              : `Zoom · Δr ${dxMm.toFixed(2)} mm`}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })()}
              </svg>

              {/* Active Magnifying Glass Mode Banner */}
              {regionZoomMode && (
                <div
                  className={`absolute top-2.5 left-2.5 z-20 flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-slate-900/92 border text-[11px] font-medium shadow-lg backdrop-blur-md transition-colors ${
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
                      ? 'Ctrl held: Drag or click to zoom out'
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

              {/* Bottom-Right Manual Zoom Toolbar */}
              <div className="absolute bottom-2.5 right-2.5 z-20 flex items-center gap-1 bg-slate-900/90 border border-slate-700/90 rounded-xl p-1 shadow-xl backdrop-blur-md">
                <button
                  type="button"
                  onClick={() =>
                    zoomAroundSvgPoint(
                      1 / 1.35,
                      activeViewBox.x + activeViewBox.w / 2,
                      activeViewBox.y + activeViewBox.h / 2
                    )
                  }
                  disabled={!manualViewBox && svgZoom === 1}
                  className="p-1.5 rounded-lg text-slate-300 hover:text-slate-50 hover:bg-slate-800 disabled:opacity-35 disabled:pointer-events-none transition-colors"
                  title="Zoom Out"
                  aria-label="Zoom Out"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = !regionZoomMode;
                    setRegionZoomMode(next);
                    setZoomSelection(null);
                  }}
                  aria-pressed={regionZoomMode}
                  className={`p-1.5 rounded-lg transition-colors ${
                    regionZoomMode
                      ? 'bg-sky-500 text-white shadow-sm'
                      : 'text-slate-300 hover:text-slate-50 hover:bg-slate-800'
                  }`}
                  title="Magnifying Glass: Drag or click to zoom in (hold Ctrl to zoom out)"
                  aria-label="Magnifying Glass Manual Zoom"
                >
                  <Search className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setManualViewBox(null);
                    setSvgZoom(1);
                  }}
                  className="flex items-center gap-1 px-2 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium text-[11px] shadow-sm transition-all active:scale-95"
                  title="Reset / Fit Bevel to Viewport"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>Fit</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    zoomAroundSvgPoint(
                      1.35,
                      activeViewBox.x + activeViewBox.w / 2,
                      activeViewBox.y + activeViewBox.h / 2
                    )
                  }
                  className="p-1.5 rounded-lg text-slate-300 hover:text-slate-50 hover:bg-slate-800 transition-colors"
                  title="Zoom In"
                  aria-label="Zoom In"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Floating Hover / Touch-Scrub Telemetry Box */}
              {hoveredCol && (
                <div className="absolute top-2 right-2 sm:top-3 sm:right-3 bg-slate-950/92 border border-slate-700 rounded-lg px-2.5 sm:px-3 py-1.5 sm:py-2 text-[10px] sm:text-[10.5px] font-mono shadow-xl max-w-[235px] sm:max-w-[265px]">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-1 mb-1">
                    <span className="text-sky-300 font-semibold tabular-nums">
                      r = {hoveredCol.distFromEdgeMm.toFixed(2)} mm
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-400">
                        {hoveredCol.distFromEdgeMm <= simResult.config.bevelWidthMm
                          ? 'Bevel Slope'
                          : 'Flat Shoulder'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setHoverColIdx(null)}
                        className="lg:hidden p-0.5 rounded text-slate-400 hover:text-slate-50 hover:bg-slate-800"
                        title="Clear probe"
                        aria-label="Clear radial probe"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  <div className="space-y-0.5 text-slate-300 tabular-nums">
                    {hoveredCol.isDicedThrough ? (
                      <div className="text-amber-300 font-semibold">
                        Through-Cut Kerf (Singulated)
                      </div>
                    ) : hoveredCol.frontLayers.length === 0 &&
                      hoveredCol.upperSubstrateLayers.length === 0 ? (
                      <div className="text-slate-400">
                        Bare {baseSubMat.formula}
                        {hoveredCol.subEtchedTopNm > 1
                          ? ` (-${formatThickness(Math.round(hoveredCol.subEtchedTopNm), thicknessUnit)} etch)`
                          : ''}
                        {hoveredCol.subCmpRemovedTopNm > 1
                          ? ` (-${formatThickness(Math.round(hoveredCol.subCmpRemovedTopNm), thicknessUnit)} CMP)`
                          : ''}
                      </div>
                    ) : (
                      [...hoveredCol.upperSubstrateLayers, ...hoveredCol.frontLayers]
                        .slice(-4)
                        .reverse()
                        .map((seg, i) => {
                          const m = getMaterialById(flow.materials, seg.materialId);
                          return (
                            <React.Fragment key={i}>
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate text-slate-300">
                                  {m.formula}
                                  {seg.isEdgeBead ? ' (Bead)' : ''}
                                  {seg.isMacroWaferCore ? ' (Wafer)' : ''}
                                </span>
                                <span className="text-cyan-300 shrink-0">
                                  {formatThickness(
                                    Math.round(seg.thicknessNm),
                                    thicknessUnit
                                  )}
                                </span>
                              </div>
                              {(seg.airGapBelowNm || 0) > 15 && (
                                <div className="flex items-center justify-between gap-2 text-[9.5px] text-amber-300">
                                  <span>Air Cavity Below</span>
                                  <span>
                                    {formatThickness(
                                      Math.round(seg.airGapBelowNm || 0),
                                      thicknessUnit
                                    )}
                                  </span>
                                </div>
                              )}
                            </React.Fragment>
                          );
                        })
                    )}
                    {hoveredCol.subCmpRemovedTopNm > 1 &&
                      (hoveredCol.frontLayers.length > 0 ||
                        hoveredCol.upperSubstrateLayers.length > 0) && (
                        <div className="flex items-center justify-between gap-2 text-[10px] text-indigo-300">
                          <span>Top Sub CMP</span>
                          <span>
                            -{formatThickness(Math.round(hoveredCol.subCmpRemovedTopNm), thicknessUnit)}
                          </span>
                        </div>
                      )}
                    {(hoveredCol.backLayers.length > 0 ||
                      hoveredCol.subEtchedBotNm > 1 ||
                      hoveredCol.subCmpRemovedBotNm > 1) && (
                      <div className="pt-1 mt-1 border-t border-slate-800 space-y-0.5 text-slate-400">
                        <div className="flex items-center justify-between gap-2 text-[10px]">
                          <span>Backside</span>
                          <span className="flex items-center gap-1.5">
                            {hoveredCol.subEtchedBotNm > 1 && (
                              <span className="text-amber-300">
                                -{formatThickness(Math.round(hoveredCol.subEtchedBotNm), thicknessUnit)} etch
                              </span>
                            )}
                            {hoveredCol.subCmpRemovedBotNm > 1 && (
                              <span className="text-indigo-300">
                                -{formatThickness(Math.round(hoveredCol.subCmpRemovedBotNm), thicknessUnit)} CMP
                              </span>
                            )}
                          </span>
                        </div>
                        {hoveredCol.backLayers.length === 0 ? (
                          <div>Bare {baseSubMat.formula}</div>
                        ) : (
                          [...hoveredCol.backLayers]
                            .slice(-4)
                            .reverse()
                            .map((seg, i) => {
                              const m = getMaterialById(flow.materials, seg.materialId);
                              return (
                                <div
                                  key={`b_${i}`}
                                  className="flex items-center justify-between gap-2"
                                >
                                  <span className="truncate text-slate-300">
                                    {m.formula}
                                    {seg.isEdgeBead ? ' (Wrap)' : ''}
                                  </span>
                                  <span className="text-sky-300 shrink-0">
                                    {formatThickness(
                                      Math.round(seg.thicknessNm),
                                      thicknessUnit
                                    )}
                                  </span>
                                </div>
                              );
                            })
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Bottom Material Legend Bar */}
            {showLegend && (
              <div className="shrink-0 border-t border-slate-800 bg-slate-900/90 px-3 py-1.5 flex items-center justify-between gap-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1 shrink-0">
                    <Layers className="w-3 h-3 text-sky-400" />
                    <span>Materials:</span>
                  </span>
                  {legendMaterials.length === 0 ? (
                    <span className="text-slate-500 italic">No layers visible</span>
                  ) : (
                    legendMaterials.map((mat) => (
                      <div
                        key={mat.id}
                        className="inline-flex items-center gap-1.5 text-slate-200"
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
                            <line
                              x1="0"
                              y1="0"
                              x2="12"
                              y2="12"
                              stroke="#000"
                              strokeWidth="1.3"
                              strokeOpacity="0.28"
                            />
                          )}
                          {renderMode === 'hatch' && mat.pattern === 'diagonal-left' && (
                            <line
                              x1="12"
                              y1="0"
                              x2="0"
                              y2="12"
                              stroke="#000"
                              strokeWidth="1.3"
                              strokeOpacity="0.28"
                            />
                          )}
                          {renderMode === 'hatch' && mat.pattern === 'crosshatch' && (
                            <path
                              d="M 0 0 L 12 12 M 12 0 L 0 12"
                              stroke="#000"
                              strokeWidth="1.1"
                              strokeOpacity="0.28"
                            />
                          )}
                          {renderMode === 'hatch' && mat.pattern === 'dots' && (
                            <circle
                              cx="6"
                              cy="6"
                              r="1.6"
                              fill="#000"
                              fillOpacity="0.32"
                            />
                          )}
                          {renderMode === 'hatch' && mat.pattern === 'horizontal' && (
                            <line
                              x1="0"
                              y1="6"
                              x2="12"
                              y2="6"
                              stroke="#000"
                              strokeWidth="1.2"
                              strokeOpacity="0.28"
                            />
                          )}
                          {renderMode === 'hatch' && mat.pattern === 'vertical' && (
                            <line
                              x1="6"
                              y1="0"
                              x2="6"
                              y2="12"
                              stroke="#000"
                              strokeWidth="1.2"
                              strokeOpacity="0.28"
                            />
                          )}
                          {renderMode === 'hatch' && mat.pattern === 'stipple' && (
                            <>
                              <circle
                                cx="3"
                                cy="3"
                                r="1.1"
                                fill="#000"
                                fillOpacity="0.32"
                              />
                              <circle
                                cx="9"
                                cy="9"
                                r="1.1"
                                fill="#000"
                                fillOpacity="0.32"
                              />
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
            )}

            {/* Mobile Step Scrubber Bar (< lg) */}
            <div className="lg:hidden shrink-0 px-2.5 py-1.5 border-t border-slate-800 bg-slate-950/95 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setSnapIndex((i) => Math.max(0, i - 1));
                }}
                disabled={clampedSnapIndex <= 0}
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg bg-slate-900 border border-slate-700 text-slate-200 disabled:opacity-35"
                aria-label="Previous Step"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  if (clampedSnapIndex >= simResult.snapshots.length - 1) {
                    setSnapIndex(0);
                  }
                  setIsPlaying((p) => !p);
                }}
                className="min-h-[46px] flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 flex flex-col items-center justify-center gap-0.5"
                title={
                  [
                    isPlaying ? 'Pause Progression' : 'Play Edge Progression',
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
                    {activeSnapshot.stepNumber === 0
                      ? 'Sub'
                      : `${activeSnapshot.stepNumber}/${simResult.snapshots.length - 1}`}
                  </span>
                  <span className="text-slate-200 font-medium truncate">
                    {activeSnapshot.title}
                  </span>
                  {activeFlowStep?.side === 'back' && (
                    <span className="px-1 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-mono text-[9px] font-semibold shrink-0">
                      -Z
                    </span>
                  )}
                  {activeFlowStep?.side === 'both' && (
                    <span className="px-1 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-mono text-[9px] font-semibold shrink-0">
                      ±Z
                    </span>
                  )}
                  {activeScrubSummary.activeVariantName && (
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
                  setSnapIndex((i) =>
                    Math.min(simResult.snapshots.length - 1, i + 1)
                  );
                }}
                disabled={clampedSnapIndex >= simResult.snapshots.length - 1}
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg bg-slate-900 border border-slate-700 text-slate-200 disabled:opacity-35"
                aria-label="Next Step"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* Bottom Metrics & Edge Diagnostics Tray (Collapsible on Mobile, Always Open on Desktop) */}
            <div
              className={`${
                mobileMetricsOpen
                  ? 'shrink min-h-[200px] max-h-[45dvh] lg:min-h-0 lg:max-h-none flex flex-col'
                  : 'shrink-0'
              } lg:shrink-0 border-t border-slate-800 bg-slate-950/90`}
            >
              {/* Compact Mobile Accordion Toggle (< lg) */}
              <button
                type="button"
                onClick={() => setMobileMetricsOpen((v) => !v)}
                className="lg:hidden shrink-0 w-full min-h-[40px] px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] hover:bg-slate-900/70 transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`font-mono font-semibold shrink-0 ${activeMeta.textClass}`}>
                    {activeMeta.glyph} {activeMeta.label}
                  </span>
                  <span className="text-slate-600 shrink-0">·</span>
                  <span className="font-mono text-slate-300 truncate">
                    {activeSnapshot.metrics.exposedBevelMetals.length > 0
                      ? `Metal: ${activeSnapshot.metrics.exposedBevelMetals.join(', ')}`
                      : activeSnapshot.diagnostics[0]?.title || 'Edge Nominal'}
                  </span>
                </div>
                <span className="flex items-center gap-1 text-cyan-300 font-medium shrink-0">
                  <span>{mobileMetricsOpen ? 'Hide' : 'Metrics'}</span>
                  {mobileMetricsOpen ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronUp className="w-3.5 h-3.5" />
                  )}
                </span>
              </button>

              <div
                className={`${
                  mobileMetricsOpen
                    ? 'flex-1 min-h-0 overflow-y-auto overscroll-contain'
                    : 'hidden lg:block'
                } p-3 pb-4 lg:pb-3 space-y-2.5`}
              >
              {/* Tabular Metrics Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-[11px] font-mono tabular-nums">
                <div className="px-2.5 py-1.5 rounded bg-slate-900 border border-slate-800">
                  <div className="text-[9.5px] font-sans text-slate-400 uppercase tracking-wider">
                    Step Status
                  </div>
                  <div className={`font-semibold mt-0.5 ${activeMeta.textClass}`}>
                    {activeMeta.glyph} {activeMeta.label}
                  </div>
                </div>
                <div className="px-2.5 py-1.5 rounded bg-slate-900 border border-slate-800">
                  <div className="text-[9.5px] font-sans text-slate-400 uppercase tracking-wider">
                    EBR Cut Width
                  </div>
                  <div className="text-cyan-300 font-semibold mt-0.5">
                    {activeSnapshot.metrics.ebrWidthMm !== null
                      ? `${activeSnapshot.metrics.ebrWidthMm.toFixed(2)} mm`
                      : 'OFF'}
                  </div>
                </div>
                <div className="px-2.5 py-1.5 rounded bg-slate-900 border border-slate-800">
                  <div className="text-[9.5px] font-sans text-slate-400 uppercase tracking-wider">
                    Edge Shield
                  </div>
                  <div
                    className={`font-semibold mt-0.5 ${
                      activeSnapshot.metrics.shadowShieldWidthMm !== null
                        ? 'text-violet-300'
                        : hw.etchCategory === 'wet'
                        ? 'text-sky-300'
                        : 'text-amber-300'
                    }`}
                  >
                    {activeSnapshot.metrics.shadowShieldWidthMm !== null
                      ? `Shadow ${activeSnapshot.metrics.shadowShieldWidthMm.toFixed(2)} mm`
                      : hw.etchCategory === 'wet'
                      ? 'N/A (Wet)'
                      : activeSnapshot.metrics.edgeRingExclusionMm !== null
                      ? `Ring ${activeSnapshot.metrics.edgeRingExclusionMm.toFixed(2)} mm`
                      : 'OFF'}
                  </div>
                </div>
                <div className="px-2.5 py-1.5 rounded bg-slate-900 border border-slate-800">
                  <div className="text-[9.5px] font-sans text-slate-400 uppercase tracking-wider">
                    Bevel Metal
                  </div>
                  <div
                    className={`font-semibold mt-0.5 truncate ${
                      activeSnapshot.metrics.exposedBevelMetals.length > 0
                        ? 'text-rose-300'
                        : 'text-emerald-300'
                    }`}
                    title={
                      activeSnapshot.metrics.exposedBevelMetals.length > 0
                        ? `Exposed on bevel: ${activeSnapshot.metrics.exposedBevelMetals.join(', ')}`
                        : 'No exposed metal on bevel'
                    }
                  >
                    {activeSnapshot.metrics.exposedBevelMetals.length > 0
                      ? activeSnapshot.metrics.exposedBevelMetals.join(', ')
                      : 'Clean'}
                  </div>
                </div>
                <div className="px-2.5 py-1.5 rounded bg-slate-900 border border-slate-800">
                  <div className="text-[9.5px] font-sans text-slate-400 uppercase tracking-wider">
                    Peak Edge Bead
                  </div>
                  <div className="text-slate-100 font-semibold mt-0.5">
                    {activeSnapshot.metrics.peakEdgeBeadNm > 0
                      ? formatThickness(
                          activeSnapshot.metrics.peakEdgeBeadNm,
                          thicknessUnit
                        )
                      : '0 (Clean)'}
                  </div>
                </div>
                <div className="px-2.5 py-1.5 rounded bg-slate-900 border border-slate-800">
                  <div className="text-[9.5px] font-sans text-slate-400 uppercase tracking-wider">
                    Max Edge Trench
                  </div>
                  <div
                    className={`font-semibold mt-0.5 ${
                      activeSnapshot.metrics.maxEdgeTrenchNm > 100
                        ? 'text-rose-300'
                        : 'text-slate-100'
                    }`}
                  >
                    {activeSnapshot.metrics.maxEdgeTrenchNm > 0
                      ? formatThickness(
                          activeSnapshot.metrics.maxEdgeTrenchNm,
                          thicknessUnit
                        )
                      : '0 (Intact)'}
                  </div>
                </div>
              </div>

              {/* Active Step Edge Diagnostics */}
              <div className="space-y-1.5 lg:max-h-[120px] lg:overflow-y-auto">
                {activeSnapshot.diagnostics.map((diag) => {
                  const dm = statusMeta(diag.severity);
                  const isPvdStep =
                    activeFlowStep?.type === 'deposition' &&
                    (activeFlowStep.deposition?.method === 'Sputter' ||
                      activeFlowStep.deposition?.method === 'E-Beam Evaporation');
                  return (
                    <div
                      key={diag.id}
                      className={`px-3 py-2 rounded-lg border flex flex-wrap items-center justify-between gap-2 text-[11px] ${dm.borderClass}`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className={`font-mono font-semibold ${dm.textClass}`}>
                            {dm.glyph} {dm.label}
                          </span>
                          <span className="text-slate-500">·</span>
                          <span className="font-semibold text-slate-100">
                            {diag.title}
                          </span>
                        </div>
                        <p className="text-[10.5px] text-slate-300 mt-0.5 leading-snug">
                          {diag.detail}
                        </p>
                      </div>

                      {activeFlowStep?.type === 'etch' &&
                        !isWetEtchType(activeFlowStep.etch?.etchType) &&
                        diag.severity !== 'nominal' && (
                          <button
                            type="button"
                            onClick={handleMatchRingToPreviousEbr}
                            className="flex items-center gap-1 px-2.5 py-1 rounded bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 text-amber-200 text-[10.5px] font-medium whitespace-nowrap shrink-0 transition-colors"
                          >
                            <ArrowLeftRight className="w-3 h-3" />
                            <span>Match Edge Ring to EBR</span>
                          </button>
                        )}

                      {isPvdStep &&
                        diag.id.startsWith('metal_bevel_') &&
                        diag.severity !== 'nominal' && (
                          <button
                            type="button"
                            onClick={handleEnableShadowShieldForPvd}
                            className="flex items-center gap-1 px-2.5 py-1 rounded bg-violet-600/20 hover:bg-violet-600/30 border border-violet-500/40 text-violet-200 text-[10.5px] font-medium whitespace-nowrap shrink-0 transition-colors"
                          >
                            <Shield className="w-3 h-3" />
                            <span>Enable Edge Shadow Shield</span>
                          </button>
                        )}
                    </div>
                  );
                })}
              </div>
              </div>
            </div>
          </div>
        </div>

        {/* Mobile Bottom Tab Switcher (< lg) */}
        <nav className="lg:hidden shrink-0 grid grid-cols-3 bg-slate-950 border-t border-slate-800 text-[11px] font-medium select-none">
          <button
            type="button"
            onClick={() => setMobileTab('view')}
            className={`min-h-[44px] flex items-center justify-center gap-1.5 border-r border-slate-800/80 transition-colors ${
              mobileTab === 'view'
                ? 'bg-cyan-950/50 text-cyan-300 font-semibold'
                : 'text-slate-300 active:bg-slate-800'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Bevel View</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('timeline')}
            className={`min-h-[44px] flex items-center justify-center gap-1.5 border-r border-slate-800/80 transition-colors ${
              mobileTab === 'timeline'
                ? 'bg-cyan-950/50 text-cyan-300 font-semibold'
                : 'text-slate-300 active:bg-slate-800'
            }`}
          >
            <ListOrdered className="w-3.5 h-3.5" />
            <span>Timeline ({simResult.snapshots.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('geometry')}
            className={`min-h-[44px] flex items-center justify-center gap-1.5 transition-colors ${
              mobileTab === 'geometry'
                ? 'bg-cyan-950/50 text-cyan-300 font-semibold'
                : 'text-slate-300 active:bg-slate-800'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Geometry</span>
          </button>
        </nav>
      </div>
    </div>
  );
};
