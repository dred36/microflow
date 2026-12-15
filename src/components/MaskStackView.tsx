/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ProcessFlow,
  PhotomaskLevel,
  MaskWindow,
  ProjectSubstrate,
} from '../types/microfab';
import {
  calculateMaskMetrics,
  getMaskArrowStepSizes,
  getMaskVariantLinks,
  MaskWindowArrayOptions,
  RETICLE_PALETTE,
} from '../lib/maskUtils';
import { getSubstrateRoleLabel } from '../lib/projectUtils';
import { MaskWindowArrayPanel } from './MaskWindowArrayPanel';
import {
  Copy,
  Crosshair,
  Hand,
  Layers,
  LayoutGrid,
  Maximize2,
  MoveHorizontal,
  Plus,
  Redo2,
  Sliders,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

type MaskCoordUnit = 'um' | 'nm';

export interface CrossLayerWindowRef {
  substrateId: string;
  maskId: string;
  winId: string;
}

export interface CrossLayerMaskUpdate {
  substrateId: string;
  maskId: string;
  windows: MaskWindow[];
}

interface MaskStackViewProps {
  flow: ProcessFlow;
  masks: PhotomaskLevel[];
  selectedMaskId: string;
  onSelectMask: (maskId: string) => void;
  projectSubstrates?: ProjectSubstrate[];
  activeSubstrateId?: string;
  selectedSubstrateId?: string;
  onSelectMaskEntry?: (maskId: string, substrateId: string) => void;
  waferWidth: number;
  apertureUnit: MaskCoordUnit;
  onChangeApertureUnit: (unit: MaskCoordUnit) => void;
  dragPreviewWindows: MaskWindow[] | null;
  dragState: {
    winId: string;
    type: 'resize-start' | 'resize-end' | 'move';
    initialWindows?: Array<{ id: string; xStart: number; xEnd: number }>;
  } | null;
  trackMarquee: {
    startNm: number;
    currentNm: number;
  } | null;
  selectedWindowIds: string[];
  activeTrackRef: React.RefObject<HTMLDivElement | null>;
  onTrackPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onWindowPointerDown: (
    e: React.PointerEvent<HTMLDivElement>,
    win: MaskWindow,
    type: 'resize-start' | 'resize-end' | 'move'
  ) => void;
  onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => void;
  onOpenSingleTrack: () => void;
  onAddWindow?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  multiLayerMode?: boolean;
  onToggleMultiLayerMode?: () => void;
  crossLayerSelection?: CrossLayerWindowRef[];
  onChangeCrossLayerSelection?: (items: CrossLayerWindowRef[]) => void;
  crossLayerDragPreview?: Record<string, MaskWindow[]> | null;
  onBeginCrossLayerDrag?: () => void;
  onSyncCrossLayerDrag?: (updates: CrossLayerMaskUpdate[]) => void;
  onEndCrossLayerDrag?: (updates: CrossLayerMaskUpdate[]) => void;
  onShiftCrossLayerWindows?: (deltaNm: number) => void;
  onDeleteCrossLayerWindows?: () => void;
  onUpdateWindowWidth?: (winId: string, targetWidthNm: number) => void;
  onDuplicateWindow?: (winId: string) => void;
  arraySourceWinId?: string | null;
  arrayDraftOptions?: MaskWindowArrayOptions | null;
  arrayGhostPreview?: {
    sourceWinId: string;
    direction: 'right' | 'left' | 'center';
    totalPlaced: number;
    addedCount: number;
    ghosts: MaskWindow[];
  } | null;
  onToggleArrayPanel?: (win: MaskWindow) => void;
  onChangeArrayDraftOptions?: (opts: MaskWindowArrayOptions | null) => void;
  onApplyWindowArray?: (sourceId: string, opts: MaskWindowArrayOptions) => void;
  onCloseArrayPanel?: () => void;
}

interface StackRowEntry {
  substrateId: string;
  substrateName: string;
  substrateRole?: ProjectSubstrate['role'];
  substrateColor: string;
  isActiveSubstrate: boolean;
  substrateWidth: number;
  mask: PhotomaskLevel;
  origIdx: number;
  stepNumber: number | null;
  stepTitle: string | null;
  isAssigned: boolean;
  isActiveVariant: boolean;
  color: string;
}

const fmtCoord = (nm: number, unit: MaskCoordUnit, umDecimals = 3): string => {
  if (unit === 'nm') return `${Math.round(nm).toLocaleString()} nm`;
  return `${Number((nm / 1000).toFixed(umDecimals))} µm`;
};

const fmtTick = (nm: number, unit: MaskCoordUnit, viewSpanNm?: number): string => {
  if (unit === 'nm') return `${Math.round(nm).toLocaleString()} nm`;
  const decimals = viewSpanNm !== undefined && viewSpanNm <= 1500 ? 3 : 2;
  return `${Number((nm / 1000).toFixed(decimals))} µm`;
};

export const MaskStackView: React.FC<MaskStackViewProps> = ({
  flow,
  masks,
  selectedMaskId,
  onSelectMask,
  projectSubstrates,
  activeSubstrateId,
  selectedSubstrateId,
  onSelectMaskEntry,
  waferWidth,
  apertureUnit,
  onChangeApertureUnit,
  dragPreviewWindows,
  dragState,
  trackMarquee,
  selectedWindowIds,
  activeTrackRef,
  onTrackPointerDown,
  onWindowPointerDown,
  onPointerMove,
  onPointerUp,
  onOpenSingleTrack,
  onAddWindow,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
  multiLayerMode = false,
  onToggleMultiLayerMode,
  crossLayerSelection = [],
  onChangeCrossLayerSelection,
  crossLayerDragPreview = null,
  onBeginCrossLayerDrag,
  onSyncCrossLayerDrag,
  onEndCrossLayerDrag,
  onShiftCrossLayerWindows,
  onDeleteCrossLayerWindows,
  onUpdateWindowWidth,
  onDuplicateWindow,
  arraySourceWinId = null,
  arrayDraftOptions = null,
  arrayGhostPreview = null,
  onToggleArrayPanel,
  onChangeArrayDraftOptions,
  onApplyWindowArray,
  onCloseArrayPanel,
}) => {
  const [scope, setScope] = useState<'all' | 'assigned'>('all');
  const [waferFilter, setWaferFilter] = useState<'all' | 'selected'>('all');
  const [showGuides, setShowGuides] = useState<boolean>(true);
  const [showComposite, setShowComposite] = useState<boolean>(true);
  const [hoverNm, setHoverNm] = useState<number | null>(null);
  const [rawViewRange, setRawViewRange] = useState<{
    startNm: number;
    spanNm: number;
  } | null>(null);
  const [stackTool, setStackTool] = useState<'edit' | 'pan' | 'zoom-area'>('edit');
  const [navDrag, setNavDrag] = useState<
    | {
        kind: 'pan';
        startClientX: number;
        initialStartNm: number;
      }
    | {
        kind: 'zoom-area';
        startClientX: number;
        currentClientX: number;
        startNm: number;
        currentNm: number;
      }
    | {
        kind: 'minimap-pan' | 'minimap-left' | 'minimap-right';
        startClientX: number;
        initialStartNm: number;
        initialSpanNm: number;
      }
    | null
  >(null);
  const overlayColumnRef = useRef<HTMLDivElement>(null);
  const rulerTrackRef = useRef<HTMLDivElement>(null);
  const stackScrollRef = useRef<HTMLDivElement>(null);
  const stackRowsContainerRef = useRef<HTMLDivElement>(null);
  const minimapTrackRef = useRef<HTMLDivElement>(null);

  const [localCrossPreview, setLocalCrossPreview] = useState<Record<string, MaskWindow[]> | null>(
    null
  );
  const latestLocalCrossPreviewRef = useRef<Record<string, MaskWindow[]> | null>(null);
  const lastMultiDragSigRef = useRef<string>('');
  const [multiDragState, setMultiDragState] = useState<{
    leadKey: string;
    type: 'move' | 'resize-start' | 'resize-end';
    startClientX: number;
    targets: Array<{
      substrateId: string;
      maskId: string;
      winId: string;
      xStart: number;
      xEnd: number;
      substrateWidth: number;
    }>;
    initialMaskWindows: Record<string, MaskWindow[]>;
  } | null>(null);
  const [multiMarquee, setMultiMarquee] = useState<{
    startClientX: number;
    startClientY: number;
    currentClientX: number;
    currentClientY: number;
    startNm: number;
    currentNm: number;
    additive: boolean;
    clickedMaskId: string;
    clickedSubstrateId: string;
  } | null>(null);

  const normalizedSubstrates = useMemo<ProjectSubstrate[]>(() => {
    if (projectSubstrates && projectSubstrates.length > 0) {
      return projectSubstrates;
    }
    return [
      {
        id: selectedSubstrateId || activeSubstrateId || '__active__',
        name: flow.title || 'Wafer 1',
        role: 'primary',
        color: '#38bdf8',
        flow,
      },
    ];
  }, [projectSubstrates, selectedSubstrateId, activeSubstrateId, flow]);

  const isMultiSubstrate = normalizedSubstrates.length > 1;
  const effectiveSelectedSubId =
    selectedSubstrateId || activeSubstrateId || normalizedSubstrates[0]?.id || '__active__';

  const orderedRows = useMemo(() => {
    const subsToScan =
      isMultiSubstrate && waferFilter === 'selected'
        ? normalizedSubstrates.filter((s) => s.id === effectiveSelectedSubId)
        : normalizedSubstrates;

    const allEntries: StackRowEntry[] = [];
    const assignedEntries: StackRowEntry[] = [];

    for (const sub of subsToScan) {
      const subFlow = sub.id === effectiveSelectedSubId ? flow : sub.flow;
      const subMasks = subFlow.masks || [];
      const subWidth = subFlow.substrateWidth || 10000;
      const lithoStepIndexById = new Map<string, { stepNumber: number; title: string }>();
      subFlow.steps.forEach((step, idx) => {
        if (step.type === 'lithography') {
          lithoStepIndexById.set(step.id, { stepNumber: idx + 1, title: step.title });
        }
      });

      const enrichedSub: StackRowEntry[] = subMasks.map((mask, origIdx) => {
        const links = getMaskVariantLinks(subFlow, mask);
        const primaryLink = links.find((l) => l.isActiveVariant) || links[0];
        const fallbackStep = mask.assignedStepId
          ? lithoStepIndexById.get(mask.assignedStepId) || null
          : null;
        const stepNumber = primaryLink
          ? primaryLink.stepIndex + 1
          : fallbackStep?.stepNumber ?? null;
        const stepTitle = primaryLink
          ? primaryLink.step.title
          : fallbackStep?.title ?? null;
        const isActiveVariant =
          links.length === 0 ? true : links.some((l) => l.isActiveVariant);

        return {
          substrateId: sub.id,
          substrateName: sub.name,
          substrateRole: sub.role,
          substrateColor: sub.color || '#38bdf8',
          isActiveSubstrate: sub.id === activeSubstrateId,
          substrateWidth: subWidth,
          mask,
          origIdx,
          stepNumber,
          stepTitle,
          isAssigned: stepNumber !== null,
          isActiveVariant,
          color: mask.color || RETICLE_PALETTE[origIdx % RETICLE_PALETTE.length],
        };
      });

      const subAssigned = enrichedSub
        .filter((r) => r.isAssigned)
        .sort((a, b) => (a.stepNumber ?? 9999) - (b.stepNumber ?? 9999));
      const subUnassigned = enrichedSub.filter((r) => !r.isAssigned);

      assignedEntries.push(...subAssigned);
      allEntries.push(...subAssigned, ...subUnassigned);
    }

    return {
      totalCount: allEntries.length,
      assigned: assignedEntries,
      displayed: scope === 'assigned' ? assignedEntries : allEntries,
    };
  }, [
    isMultiSubstrate,
    waferFilter,
    normalizedSubstrates,
    effectiveSelectedSubId,
    flow,
    activeSubstrateId,
    scope,
  ]);

  const stackSpanNm = useMemo(() => {
    let maxW = waferWidth || 10000;
    for (const row of orderedRows.displayed) {
      if (row.substrateWidth > maxW) maxW = row.substrateWidth;
    }
    return Math.max(100, maxW);
  }, [orderedRows.displayed, waferWidth]);

  const minSpanNm = useMemo(
    () => Math.max(100, Math.min(stackSpanNm, Math.round(stackSpanNm / 100))),
    [stackSpanNm]
  );

  const viewSpanNm = useMemo(
    () =>
      rawViewRange
        ? Math.max(minSpanNm, Math.min(stackSpanNm, rawViewRange.spanNm))
        : stackSpanNm,
    [rawViewRange, minSpanNm, stackSpanNm]
  );

  const viewStartNm = useMemo(
    () =>
      rawViewRange
        ? Math.max(0, Math.min(stackSpanNm - viewSpanNm, rawViewRange.startNm))
        : 0,
    [rawViewRange, stackSpanNm, viewSpanNm]
  );

  const viewEndNm = viewStartNm + viewSpanNm;
  const zoomFactor = stackSpanNm / viewSpanNm;
  const isZoomed = viewSpanNm < stackSpanNm - 1;

  const viewStateRef = useRef({
    startNm: viewStartNm,
    spanNm: viewSpanNm,
    stackSpanNm,
    minSpanNm,
  });
  viewStateRef.current = {
    startNm: viewStartNm,
    spanNm: viewSpanNm,
    stackSpanNm,
    minSpanNm,
  };

  const selectedMask = useMemo(
    () => masks.find((m) => m.id === selectedMaskId) || masks[0] || null,
    [masks, selectedMaskId]
  );

  const selectedMaskWindows = useMemo(() => {
    if (!selectedMask) return [];
    return dragPreviewWindows ?? selectedMask.windows ?? [];
  }, [selectedMask, dragPreviewWindows]);

  const selectedSingleWinInfo = useMemo(() => {
    if (multiLayerMode || !selectedMask || selectedWindowIds.length !== 1) return null;
    const winId = selectedWindowIds[0];
    const idx = selectedMaskWindows.findIndex((w) => w.id === winId);
    if (idx < 0) return null;
    return { win: selectedMaskWindows[idx], idx };
  }, [multiLayerMode, selectedMask, selectedWindowIds, selectedMaskWindows]);

  const selectedSingleWin = selectedSingleWinInfo?.win ?? null;
  const selectedSingleWinIdx = selectedSingleWinInfo?.idx ?? -1;
  const [widthInputText, setWidthInputText] = useState<string>('');
  const [widthInputFocused, setWidthInputFocused] = useState<boolean>(false);

  useEffect(() => {
    if (!selectedSingleWin) {
      setWidthInputText('');
      return;
    }
    if (widthInputFocused) return;
    const rawNm = Math.max(0, selectedSingleWin.xEnd - selectedSingleWin.xStart);
    const formatted =
      apertureUnit === 'nm'
        ? String(Math.round(rawNm))
        : String(Number((rawNm / 1000).toFixed(3)));
    setWidthInputText(formatted);
  }, [
    selectedSingleWin?.id,
    selectedSingleWin?.xStart,
    selectedSingleWin?.xEnd,
    apertureUnit,
    widthInputFocused,
  ]);

  const commitWidthInput = () => {
    if (!selectedSingleWin || !onUpdateWindowWidth || selectedSingleWin.paramBindings?.width) {
      return;
    }
    const parsed = Number(widthInputText.trim());
    if (!Number.isFinite(parsed) || parsed <= 0) {
      const rawNm = Math.max(0, selectedSingleWin.xEnd - selectedSingleWin.xStart);
      setWidthInputText(
        apertureUnit === 'nm'
          ? String(Math.round(rawNm))
          : String(Number((rawNm / 1000).toFixed(3)))
      );
      return;
    }
    const targetNm = apertureUnit === 'nm' ? Math.round(parsed) : Math.round(parsed * 1000);
    const currentNm = Math.round(selectedSingleWin.xEnd - selectedSingleWin.xStart);
    if (targetNm !== currentNm) {
      onUpdateWindowWidth(selectedSingleWin.id, targetNm);
    }
  };

  const activeCrossPreview = multiLayerMode ? localCrossPreview ?? crossLayerDragPreview : null;

  const crossSelectedKeySet = useMemo(() => {
    const s = new Set<string>();
    for (const item of crossLayerSelection) {
      s.add(`${item.substrateId}::${item.maskId}::${item.winId}`);
    }
    return s;
  }, [crossLayerSelection]);

  const crossLayerStats = useMemo(() => {
    const maskKeys = new Set<string>();
    const maskColors: string[] = [];
    const seenColorKeys = new Set<string>();
    for (const item of crossLayerSelection) {
      const mKey = `${item.substrateId}::${item.maskId}`;
      maskKeys.add(mKey);
      if (!seenColorKeys.has(mKey)) {
        seenColorKeys.add(mKey);
        const row = orderedRows.displayed.find(
          (r) => r.substrateId === item.substrateId && r.mask.id === item.maskId
        );
        if (row) maskColors.push(row.color);
      }
    }
    return {
      objectCount: crossLayerSelection.length,
      maskCount: maskKeys.size,
      colors: maskColors,
    };
  }, [crossLayerSelection, orderedRows.displayed]);

  const alignmentEdges = useMemo(() => {
    if (!showGuides) return [];
    const seen = new Set<number>();
    const edges: number[] = [];
    if (multiLayerMode && crossLayerSelection.length > 0) {
      for (const item of crossLayerSelection) {
        const mKey = `${item.substrateId}::${item.maskId}`;
        const row = orderedRows.displayed.find(
          (r) => r.substrateId === item.substrateId && r.mask.id === item.maskId
        );
        if (!row) continue;
        const wins = activeCrossPreview?.[mKey] ?? row.mask.windows;
        const win = wins.find((w) => w.id === item.winId);
        if (!win) continue;
        const s = Math.round(win.xStart);
        const e = Math.round(win.xEnd);
        if (!seen.has(s)) {
          seen.add(s);
          edges.push(s);
        }
        if (!seen.has(e)) {
          seen.add(e);
          edges.push(e);
        }
      }
      return edges;
    }
    if (!selectedMask) return [];
    for (const w of selectedMaskWindows) {
      const s = Math.round(w.xStart);
      const e = Math.round(w.xEnd);
      if (!seen.has(s)) {
        seen.add(s);
        edges.push(s);
      }
      if (!seen.has(e)) {
        seen.add(e);
        edges.push(e);
      }
    }
    return edges;
  }, [
    showGuides,
    multiLayerMode,
    crossLayerSelection,
    orderedRows.displayed,
    activeCrossPreview,
    selectedMask,
    selectedMaskWindows,
  ]);

  const selectedColor = useMemo(() => {
    const row = orderedRows.displayed.find(
      (r) =>
        r.mask.id === selectedMask?.id &&
        (!isMultiSubstrate || r.substrateId === effectiveSelectedSubId)
    );
    return row?.color || selectedMask?.color || '#38bdf8';
  }, [orderedRows.displayed, selectedMask, isMultiSubstrate, effectiveSelectedSubId]);

  const { fineNm, coarseNm } = useMemo(
    () => getMaskArrowStepSizes(waferWidth),
    [waferWidth]
  );

  const zoomByFactor = (factor: number, anchorRatio = 0.5) => {
    const { startNm, spanNm, stackSpanNm: totalNm, minSpanNm: minSpan } = viewStateRef.current;
    const nextSpan = Math.max(minSpan, Math.min(totalNm, Math.round(spanNm * factor)));
    if (nextSpan >= totalNm - 1) {
      setRawViewRange(null);
      setStackTool((prev) => (prev === 'pan' ? 'edit' : prev));
      return;
    }
    const clampedRatio = Math.max(0, Math.min(1, anchorRatio));
    const anchorNm = startNm + clampedRatio * spanNm;
    const nextStart = Math.max(
      0,
      Math.min(totalNm - nextSpan, Math.round(anchorNm - clampedRatio * nextSpan))
    );
    setRawViewRange({ startNm: nextStart, spanNm: nextSpan });
  };

  const resetZoom = () => {
    setRawViewRange(null);
    setStackTool((prev) => (prev === 'pan' ? 'edit' : prev));
  };

  const zoomToRange = (targetStart: number, targetEnd: number, paddingRatio = 0) => {
    const { stackSpanNm: totalNm, minSpanNm: minSpan } = viewStateRef.current;
    let a = Math.max(0, Math.min(totalNm, Math.min(targetStart, targetEnd)));
    let b = Math.max(0, Math.min(totalNm, Math.max(targetStart, targetEnd)));
    const rawSpan = Math.max(minSpan, b - a);
    const pad = Math.round(rawSpan * paddingRatio);
    a = Math.max(0, a - pad);
    b = Math.min(totalNm, b + pad);
    let nextSpan = Math.max(minSpan, Math.min(totalNm, Math.round(b - a)));
    if (nextSpan >= totalNm - 1) {
      setRawViewRange(null);
      return;
    }
    const center = (a + b) / 2;
    const nextStart = Math.max(0, Math.min(totalNm - nextSpan, Math.round(center - nextSpan / 2)));
    setRawViewRange({ startNm: nextStart, spanNm: nextSpan });
  };

  const hasAnySelectionForZoom = useMemo(() => {
    if (multiLayerMode) return crossLayerSelection.length > 0;
    if (!selectedMask) return false;
    return selectedWindowIds.length > 0 || selectedMaskWindows.length > 0;
  }, [
    multiLayerMode,
    crossLayerSelection.length,
    selectedMask,
    selectedWindowIds.length,
    selectedMaskWindows.length,
  ]);

  const handleZoomToSelection = () => {
    const boxes: Array<{ xStart: number; xEnd: number }> = [];
    if (multiLayerMode) {
      for (const item of crossLayerSelection) {
        const mKey = `${item.substrateId}::${item.maskId}`;
        const row = orderedRows.displayed.find(
          (r) => r.substrateId === item.substrateId && r.mask.id === item.maskId
        );
        if (!row) continue;
        const wins = activeCrossPreview?.[mKey] ?? row.mask.windows;
        const w = wins.find((win) => win.id === item.winId);
        if (w) boxes.push(w);
      }
    } else if (selectedMask) {
      const targetIds =
        selectedWindowIds.length > 0
          ? new Set(selectedWindowIds)
          : new Set(selectedMaskWindows.map((w) => w.id));
      for (const w of selectedMaskWindows) {
        if (targetIds.has(w.id)) boxes.push(w);
      }
    }
    if (boxes.length === 0) return;
    const minX = Math.min(...boxes.map((b) => b.xStart));
    const maxX = Math.max(...boxes.map((b) => b.xEnd));
    zoomToRange(minX, maxX, 0.35);
  };

  useEffect(() => {
    const el = stackScrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const { startNm, spanNm, stackSpanNm: totalNm, minSpanNm: minSpan } = viewStateRef.current;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const trackEl = rulerTrackRef.current || overlayColumnRef.current;
        const rect = trackEl?.getBoundingClientRect();
        const anchorRatio =
          rect && rect.width > 0
            ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
            : 0.5;
        const factor = Math.max(0.45, Math.min(2.2, Math.exp(e.deltaY * 0.0025)));
        const nextSpan = Math.max(minSpan, Math.min(totalNm, Math.round(spanNm * factor)));
        if (nextSpan >= totalNm - 1) {
          setRawViewRange(null);
          return;
        }
        const anchorNm = startNm + anchorRatio * spanNm;
        const nextStart = Math.max(
          0,
          Math.min(totalNm - nextSpan, Math.round(anchorNm - anchorRatio * nextSpan))
        );
        setRawViewRange({ startNm: nextStart, spanNm: nextSpan });
        return;
      }

      const isHorizontalPan = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
      if (isHorizontalPan && spanNm < totalNm - 1) {
        e.preventDefault();
        const trackEl = rulerTrackRef.current || overlayColumnRef.current;
        const rect = trackEl?.getBoundingClientRect();
        const widthPx = rect && rect.width > 0 ? rect.width : 500;
        const deltaPx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        const deltaNm = (deltaPx / widthPx) * spanNm;
        const nextStart = Math.max(0, Math.min(totalNm - spanNm, Math.round(startNm + deltaNm)));
        setRawViewRange({ startNm: nextStart, spanNm });
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [orderedRows.displayed.length]);

  useEffect(() => {
    if (!navDrag) return;
    const onMove = (e: PointerEvent) => {
      const { startNm: curStart, spanNm, stackSpanNm: totalNm, minSpanNm: minSpan } =
        viewStateRef.current;
      if (navDrag.kind === 'pan') {
        const trackEl = rulerTrackRef.current || overlayColumnRef.current;
        const rect = trackEl?.getBoundingClientRect();
        if (!rect || rect.width <= 0) return;
        const deltaPx = e.clientX - navDrag.startClientX;
        const deltaNm = (deltaPx / rect.width) * spanNm;
        const nextStart = Math.max(
          0,
          Math.min(totalNm - spanNm, Math.round(navDrag.initialStartNm - deltaNm))
        );
        setRawViewRange({ startNm: nextStart, spanNm });
      } else if (navDrag.kind === 'zoom-area') {
        const trackEl = rulerTrackRef.current || overlayColumnRef.current;
        const rect = trackEl?.getBoundingClientRect();
        if (!rect || rect.width <= 0) return;
        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const nm = Math.round(curStart + ratio * spanNm);
        setNavDrag((prev) =>
          prev && prev.kind === 'zoom-area'
            ? { ...prev, currentClientX: e.clientX, currentNm: nm }
            : prev
        );
      } else if (navDrag.kind === 'minimap-pan') {
        const mEl = minimapTrackRef.current;
        const rect = mEl?.getBoundingClientRect();
        if (!rect || rect.width <= 0) return;
        const deltaNm = ((e.clientX - navDrag.startClientX) / rect.width) * totalNm;
        const nextStart = Math.max(
          0,
          Math.min(
            totalNm - navDrag.initialSpanNm,
            Math.round(navDrag.initialStartNm + deltaNm)
          )
        );
        setRawViewRange({ startNm: nextStart, spanNm: navDrag.initialSpanNm });
      } else if (navDrag.kind === 'minimap-left') {
        const mEl = minimapTrackRef.current;
        const rect = mEl?.getBoundingClientRect();
        if (!rect || rect.width <= 0) return;
        const deltaNm = ((e.clientX - navDrag.startClientX) / rect.width) * totalNm;
        const fixedEnd = navDrag.initialStartNm + navDrag.initialSpanNm;
        const nextStart = Math.max(
          0,
          Math.min(fixedEnd - minSpan, Math.round(navDrag.initialStartNm + deltaNm))
        );
        const nextSpan = fixedEnd - nextStart;
        if (nextSpan >= totalNm - 1) setRawViewRange(null);
        else setRawViewRange({ startNm: nextStart, spanNm: nextSpan });
      } else if (navDrag.kind === 'minimap-right') {
        const mEl = minimapTrackRef.current;
        const rect = mEl?.getBoundingClientRect();
        if (!rect || rect.width <= 0) return;
        const deltaNm = ((e.clientX - navDrag.startClientX) / rect.width) * totalNm;
        const nextEnd = Math.min(
          totalNm,
          Math.max(
            navDrag.initialStartNm + minSpan,
            Math.round(navDrag.initialStartNm + navDrag.initialSpanNm + deltaNm)
          )
        );
        const nextSpan = nextEnd - navDrag.initialStartNm;
        if (nextSpan >= totalNm - 1) setRawViewRange(null);
        else setRawViewRange({ startNm: navDrag.initialStartNm, spanNm: nextSpan });
      }
    };

    const onUp = () => {
      if (navDrag.kind === 'zoom-area') {
        const distPx = Math.abs(navDrag.currentClientX - navDrag.startClientX);
        if (distPx >= 6) {
          zoomToRange(navDrag.startNm, navDrag.currentNm, 0);
          setStackTool('edit');
        } else {
          const { startNm, spanNm } = viewStateRef.current;
          const anchorRatio = spanNm > 0 ? (navDrag.startNm - startNm) / spanNm : 0.5;
          zoomByFactor(0.5, anchorRatio);
        }
      }
      setNavDrag(null);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [navDrag]);

  const handleTrackColumnMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = rulerTrackRef.current || overlayColumnRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const nm = Math.max(0, Math.min(stackSpanNm, viewStartNm + ratio * viewSpanNm));
    setHoverNm(Math.round(nm));
  };

  const clientXToStackNm = (clientX: number): number => {
    const el = rulerTrackRef.current || overlayColumnRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.max(0, Math.min(stackSpanNm, viewStartNm + ratio * viewSpanNm));
  };

  const handleTrackCellPointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    const isMiddle = e.button === 1;
    const isAltPan = e.button === 0 && e.altKey;
    const isPanTool = e.button === 0 && stackTool === 'pan';
    const isZoomAreaTool = e.button === 0 && stackTool === 'zoom-area';

    if (!isMiddle && !isAltPan && !isPanTool && !isZoomAreaTool) return;

    e.stopPropagation();
    e.preventDefault();

    if (isZoomAreaTool && !isMiddle && !isAltPan) {
      const nm = Math.round(clientXToStackNm(e.clientX));
      setNavDrag({
        kind: 'zoom-area',
        startClientX: e.clientX,
        currentClientX: e.clientX,
        startNm: nm,
        currentNm: nm,
      });
      return;
    }

    setNavDrag({
      kind: 'pan',
      startClientX: e.clientX,
      initialStartNm: viewStartNm,
    });
  };

  const previewMapToUpdates = (
    preview: Record<string, MaskWindow[]>
  ): CrossLayerMaskUpdate[] => {
    const updates: CrossLayerMaskUpdate[] = [];
    for (const [mKey, windows] of Object.entries(preview)) {
      const sepIdx = mKey.indexOf('::');
      if (sepIdx < 0) continue;
      updates.push({
        substrateId: mKey.slice(0, sepIdx),
        maskId: mKey.slice(sepIdx + 2),
        windows,
      });
    }
    return updates;
  };

  const handleMultiTrackPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    row: StackRowEntry
  ) => {
    if (!multiLayerMode || e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.focus({ preventScroll: true });
    const startNm = clientXToStackNm(e.clientX);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setMultiMarquee({
      startClientX: e.clientX,
      startClientY: e.clientY,
      currentClientX: e.clientX,
      currentClientY: e.clientY,
      startNm,
      currentNm: startNm,
      additive: e.shiftKey || e.ctrlKey || e.metaKey,
      clickedMaskId: row.mask.id,
      clickedSubstrateId: row.substrateId,
    });
  };

  const handleMultiWindowPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    row: StackRowEntry,
    win: MaskWindow,
    type: 'move' | 'resize-start' | 'resize-end'
  ) => {
    if (!multiLayerMode) return;
    e.preventDefault();
    e.stopPropagation();

    const isAdditive = e.shiftKey || e.ctrlKey || e.metaKey;
    const winKey = `${row.substrateId}::${row.mask.id}::${win.id}`;
    const alreadySelected = crossSelectedKeySet.has(winKey);

    let nextSelection: CrossLayerWindowRef[];
    if (type === 'move' && isAdditive) {
      if (alreadySelected) {
        onChangeCrossLayerSelection?.(
          crossLayerSelection.filter(
            (item) =>
              !(
                item.substrateId === row.substrateId &&
                item.maskId === row.mask.id &&
                item.winId === win.id
              )
          )
        );
        return;
      }
      nextSelection = [
        ...crossLayerSelection,
        { substrateId: row.substrateId, maskId: row.mask.id, winId: win.id },
      ];
      onChangeCrossLayerSelection?.(nextSelection);
    } else if (type === 'move' && alreadySelected) {
      nextSelection = crossLayerSelection;
    } else {
      nextSelection = [{ substrateId: row.substrateId, maskId: row.mask.id, winId: win.id }];
      onChangeCrossLayerSelection?.(nextSelection);
    }

    if (onSelectMaskEntry) {
      onSelectMaskEntry(row.mask.id, row.substrateId);
    } else {
      onSelectMask(row.mask.id);
    }

    const targets: Array<{
      substrateId: string;
      maskId: string;
      winId: string;
      xStart: number;
      xEnd: number;
      substrateWidth: number;
    }> = [];
    const initialMaskWindows: Record<string, MaskWindow[]> = {};

    for (const item of nextSelection) {
      const mKey = `${item.substrateId}::${item.maskId}`;
      const itemRow = orderedRows.displayed.find(
        (r) => r.substrateId === item.substrateId && r.mask.id === item.maskId
      );
      if (!itemRow) continue;
      const rowWins = activeCrossPreview?.[mKey] ?? itemRow.mask.windows;
      if (!initialMaskWindows[mKey]) {
        initialMaskWindows[mKey] = rowWins.map((w) => ({ ...w }));
      }
      const wObj = rowWins.find((w) => w.id === item.winId);
      if (!wObj) continue;
      targets.push({
        substrateId: item.substrateId,
        maskId: item.maskId,
        winId: item.winId,
        xStart: wObj.xStart,
        xEnd: wObj.xEnd,
        substrateWidth: itemRow.substrateWidth,
      });
    }

    if (targets.length === 0) return;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    lastMultiDragSigRef.current = Object.entries(initialMaskWindows)
      .map(([k, ws]) => `${k}=${ws.map((w) => `${w.xStart}:${w.xEnd}`).join(',')}`)
      .join('|');
    latestLocalCrossPreviewRef.current = null;
    onBeginCrossLayerDrag?.();
    setMultiDragState({
      leadKey: winKey,
      type,
      startClientX: e.clientX,
      targets,
      initialMaskWindows,
    });
  };

  const handleMultiPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (multiMarquee) {
      const currentNm = clientXToStackNm(e.clientX);
      setMultiMarquee((prev) =>
        prev
          ? {
              ...prev,
              currentClientX: e.clientX,
              currentClientY: e.clientY,
              currentNm,
            }
          : null
      );
      return;
    }

    if (!multiDragState) return;
    const trackEl = rulerTrackRef.current || overlayColumnRef.current;
    const rect = trackEl?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;

    const deltaPx = e.clientX - multiDragState.startClientX;
    const deltaNm = (deltaPx / rect.width) * viewSpanNm;
    const snapTo = (val: number) => Math.round(val / 50) * 50;

    const nextPreview: Record<string, MaskWindow[]> = {};
    if (multiDragState.type === 'move') {
      const snappedDelta = snapTo(deltaNm);
      const minDelta = -Math.min(...multiDragState.targets.map((t) => t.xStart));
      const maxDelta = Math.min(
        ...multiDragState.targets.map((t) => t.substrateWidth - t.xEnd)
      );
      const clampedDelta = Math.max(minDelta, Math.min(maxDelta, snappedDelta));

      const movedByMask = new Map<string, Map<string, { xStart: number; xEnd: number }>>();
      for (const t of multiDragState.targets) {
        const mKey = `${t.substrateId}::${t.maskId}`;
        let winMap = movedByMask.get(mKey);
        if (!winMap) {
          winMap = new Map();
          movedByMask.set(mKey, winMap);
        }
        winMap.set(t.winId, {
          xStart: t.xStart + clampedDelta,
          xEnd: t.xEnd + clampedDelta,
        });
      }

      for (const [mKey, baseWins] of Object.entries(multiDragState.initialMaskWindows)) {
        const winMap = movedByMask.get(mKey);
        nextPreview[mKey] = baseWins.map((w) => {
          const moved = winMap?.get(w.id);
          return moved ? { ...w, xStart: moved.xStart, xEnd: moved.xEnd } : w;
        });
      }
    } else {
      const lead =
        multiDragState.targets.find(
          (t) => `${t.substrateId}::${t.maskId}::${t.winId}` === multiDragState.leadKey
        ) || multiDragState.targets[0];
      if (!lead) return;
      const mKey = `${lead.substrateId}::${lead.maskId}`;
      const baseWins = multiDragState.initialMaskWindows[mKey] || [];
      nextPreview[mKey] = baseWins.map((w) => {
        if (w.id !== lead.winId) return w;
        if (multiDragState.type === 'resize-start') {
          const nextStart = Math.max(
            0,
            Math.min(lead.xEnd - 50, snapTo(lead.xStart + deltaNm))
          );
          return { ...w, xStart: nextStart };
        }
        const nextEnd = Math.min(
          lead.substrateWidth,
          Math.max(lead.xStart + 50, snapTo(lead.xEnd + deltaNm))
        );
        return { ...w, xEnd: nextEnd };
      });
    }

    const sig = Object.entries(nextPreview)
      .map(([k, ws]) => `${k}=${ws.map((w) => `${w.xStart}:${w.xEnd}`).join(',')}`)
      .join('|');
    if (sig === lastMultiDragSigRef.current) return;
    lastMultiDragSigRef.current = sig;

    latestLocalCrossPreviewRef.current = nextPreview;
    setLocalCrossPreview(nextPreview);
    onSyncCrossLayerDrag?.(previewMapToUpdates(nextPreview));
  };

  const handleMultiPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (multiMarquee) {
      const dist = Math.hypot(
        multiMarquee.currentClientX - multiMarquee.startClientX,
        multiMarquee.currentClientY - multiMarquee.startClientY
      );
      if (dist >= 4) {
        const minY = Math.min(multiMarquee.startClientY, multiMarquee.currentClientY);
        const maxY = Math.max(multiMarquee.startClientY, multiMarquee.currentClientY);
        const minNm = Math.min(multiMarquee.startNm, multiMarquee.currentNm);
        const maxNm = Math.max(multiMarquee.startNm, multiMarquee.currentNm);

        const rowEls = stackRowsContainerRef.current?.querySelectorAll<HTMLElement>(
          '[data-stack-row-key]'
        );
        const touchedKeys = new Set<string>();
        rowEls?.forEach((el) => {
          const r = el.getBoundingClientRect();
          if (r.bottom >= minY && r.top <= maxY) {
            const key = el.dataset.stackRowKey;
            if (key) touchedKeys.add(key);
          }
        });

        const hits: CrossLayerWindowRef[] = [];
        for (const row of orderedRows.displayed) {
          const rowKey = `${row.substrateId}::${row.mask.id}`;
          if (!touchedKeys.has(rowKey)) continue;
          const rowWins = activeCrossPreview?.[rowKey] ?? row.mask.windows;
          for (const w of rowWins) {
            if (w.xEnd >= minNm && w.xStart <= maxNm) {
              hits.push({ substrateId: row.substrateId, maskId: row.mask.id, winId: w.id });
            }
          }
        }

        if (multiMarquee.additive) {
          const merged = [...crossLayerSelection];
          const existing = new Set(
            merged.map((i) => `${i.substrateId}::${i.maskId}::${i.winId}`)
          );
          for (const h of hits) {
            const hk = `${h.substrateId}::${h.maskId}::${h.winId}`;
            if (!existing.has(hk)) {
              existing.add(hk);
              merged.push(h);
            }
          }
          onChangeCrossLayerSelection?.(merged);
        } else {
          onChangeCrossLayerSelection?.(hits);
        }
      } else {
        if (!multiMarquee.additive) {
          onChangeCrossLayerSelection?.([]);
        }
        if (onSelectMaskEntry) {
          onSelectMaskEntry(multiMarquee.clickedMaskId, multiMarquee.clickedSubstrateId);
        } else {
          onSelectMask(multiMarquee.clickedMaskId);
        }
      }

      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      setMultiMarquee(null);
      return;
    }

    if (multiDragState) {
      const finalPreview = latestLocalCrossPreviewRef.current;
      latestLocalCrossPreviewRef.current = null;
      setLocalCrossPreview(null);
      setMultiDragState(null);
      onEndCrossLayerDrag?.(finalPreview ? previewMapToUpdates(finalPreview) : []);
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  const selectedFeatureSummary = useMemo(() => {
    if (!selectedMask) return null;
    const wins = selectedMaskWindows;
    const targetIds =
      selectedWindowIds.length > 0
        ? selectedWindowIds
        : wins.length === 1
        ? [wins[0].id]
        : [];
    if (targetIds.length === 0) {
      return `${wins.length} ${selectedMask.maskField === 'light-field' ? 'blocker' : 'window'}${wins.length === 1 ? '' : 's'}`;
    }
    if (targetIds.length === 1) {
      const idx = wins.findIndex((w) => w.id === targetIds[0]);
      const win = idx >= 0 ? wins[idx] : null;
      if (!win) return null;
      return `W-${idx + 1}: ${fmtCoord(win.xStart, apertureUnit)} → ${fmtCoord(win.xEnd, apertureUnit)} (Δ ${fmtCoord(win.xEnd - win.xStart, apertureUnit)})`;
    }
    return `${targetIds.length} features selected`;
  }, [selectedMask, selectedMaskWindows, selectedWindowIds, apertureUnit]);

  const isRowSelectedEntry = (row: StackRowEntry) =>
    Boolean(selectedMask) &&
    row.mask.id === selectedMask?.id &&
    (!isMultiSubstrate || row.substrateId === effectiveSelectedSubId);

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-slate-950 overflow-hidden">
      {/* Compact Stack Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-slate-900/75 border-b border-slate-800 shrink-0">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
            <Layers className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span>Aligned Reticle Stack</span>
          </div>

          {isMultiSubstrate && (
            <div className="inline-flex items-center bg-slate-950 border border-slate-800 rounded-md p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setWaferFilter('all')}
                className={`px-2 py-0.5 rounded font-medium transition-colors ${
                  waferFilter === 'all'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
                title="Show photomasks from all substrates in the project"
              >
                All Wafers
              </button>
              <button
                type="button"
                onClick={() => setWaferFilter('selected')}
                className={`px-2 py-0.5 rounded font-medium transition-colors ${
                  waferFilter === 'selected'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
                title="Show only photomasks on the currently inspected wafer"
              >
                This Wafer
              </button>
            </div>
          )}

          {/* Scope filter */}
          <div className="inline-flex items-center bg-slate-950 border border-slate-800 rounded-md p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`px-2 py-0.5 rounded font-medium transition-colors ${
                scope === 'all'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              All ({orderedRows.totalCount})
            </button>
            <button
              type="button"
              onClick={() => setScope('assigned')}
              className={`px-2 py-0.5 rounded font-medium transition-colors ${
                scope === 'assigned'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Assigned ({orderedRows.assigned.length})
            </button>
          </div>

          {/* Toggles */}
          <button
            type="button"
            onClick={() => setShowGuides((v) => !v)}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium transition-colors ${
              showGuides
                ? 'bg-amber-500/15 border-amber-500/45 text-amber-200'
                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
            title="Project vertical edge alignment lines from the selected mask across every other reticle"
          >
            <Crosshair className="w-3 h-3" />
            <span>Guides</span>
          </button>

          <button
            type="button"
            onClick={() => setShowComposite((v) => !v)}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium transition-colors ${
              showComposite
                ? 'bg-sky-500/15 border-sky-500/45 text-sky-200'
                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
            title="Show semi-transparent composite overlay strip of all visible masks"
          >
            <span>Composite</span>
          </button>

          {onToggleMultiLayerMode && (
            <button
              type="button"
              onClick={onToggleMultiLayerMode}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium transition-colors ${
                multiLayerMode
                  ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200 shadow-xs'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
              title="Select and move objects on different mask levels at the same time (Shift/Ctrl+click or drag a box across rows)"
            >
              <MoveHorizontal className="w-3 h-3" />
              <span>Multi-Layer</span>
            </button>
          )}

          {/* Zoom & Pan Controls */}
          <div className="inline-flex items-center bg-slate-950 border border-slate-800 rounded-md p-0.5 text-[10.5px]">
            <button
              type="button"
              onClick={() => zoomByFactor(1.5)}
              disabled={!isZoomed}
              className="p-1 rounded text-slate-300 hover:text-slate-50 hover:bg-slate-800 disabled:opacity-35 disabled:pointer-events-none transition-colors"
              title="Zoom out (Ctrl + Scroll down)"
            >
              <ZoomOut className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={resetZoom}
              disabled={!isZoomed}
              className={`px-1.5 py-0.5 rounded font-mono tabular-nums font-semibold transition-colors ${
                isZoomed
                  ? 'text-sky-300 hover:bg-slate-800'
                  : 'text-slate-400 cursor-default'
              }`}
              title={isZoomed ? 'Click to reset zoom to full wafer (1×)' : 'Full wafer view (1×)'}
            >
              {zoomFactor >= 10
                ? `${Math.round(zoomFactor)}×`
                : zoomFactor >= 1.05
                ? `${zoomFactor.toFixed(1)}×`
                : '1×'}
            </button>
            <button
              type="button"
              onClick={() => zoomByFactor(1 / 1.5)}
              disabled={viewSpanNm <= minSpanNm}
              className="p-1 rounded text-slate-300 hover:text-slate-50 hover:bg-slate-800 disabled:opacity-35 disabled:pointer-events-none transition-colors"
              title="Zoom in (Ctrl + Scroll up)"
            >
              <ZoomIn className="w-3 h-3" />
            </button>
            <div className="w-px h-3.5 bg-slate-800 mx-0.5" />
            <button
              type="button"
              onClick={() =>
                setStackTool((prev) => (prev === 'zoom-area' ? 'edit' : 'zoom-area'))
              }
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-medium transition-colors ${
                stackTool === 'zoom-area'
                  ? 'bg-cyan-600 text-white'
                  : 'text-slate-300 hover:text-slate-50 hover:bg-slate-800'
              }`}
              title="Zoom Region: drag across part of the track to zoom in on it (or click to zoom 2×)"
            >
              <ZoomIn className="w-3 h-3" />
              <span className="hidden sm:inline">Area</span>
            </button>
            <button
              type="button"
              onClick={() => setStackTool((prev) => (prev === 'pan' ? 'edit' : 'pan'))}
              disabled={!isZoomed && stackTool !== 'pan'}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-medium transition-colors disabled:opacity-35 disabled:pointer-events-none ${
                stackTool === 'pan'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-300 hover:text-slate-50 hover:bg-slate-800'
              }`}
              title="Pan Tool: drag horizontally along the track (or Middle-click / Alt+drag / Shift+Scroll anytime)"
            >
              <Hand className="w-3 h-3" />
              <span className="hidden sm:inline">Pan</span>
            </button>
            {hasAnySelectionForZoom && (
              <button
                type="button"
                onClick={handleZoomToSelection}
                className="px-1.5 py-0.5 rounded text-amber-300 hover:text-amber-200 hover:bg-slate-800 font-medium transition-colors"
                title="Zoom to selected feature(s)"
              >
                Sel
              </button>
            )}
            {isZoomed && (
              <button
                type="button"
                onClick={resetZoom}
                className="p-1 rounded text-sky-300 hover:text-sky-200 hover:bg-slate-800 transition-colors"
                title="Fit full wafer width"
              >
                <Maximize2 className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {/* Unit switcher */}
          <div className="inline-flex items-center bg-slate-950 border border-slate-800 rounded-md p-0.5 text-[10.5px] font-mono">
            <button
              type="button"
              onClick={() => onChangeApertureUnit('um')}
              className={`px-1.5 py-0.5 rounded font-semibold transition-colors ${
                apertureUnit === 'um'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              µm
            </button>
            <button
              type="button"
              onClick={() => onChangeApertureUnit('nm')}
              className={`px-1.5 py-0.5 rounded font-semibold transition-colors ${
                apertureUnit === 'nm'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              nm
            </button>
          </div>

          {onUndo && onRedo && (
            <div className="inline-flex items-center bg-slate-950 border border-slate-800 rounded-md p-0.5">
              <button
                type="button"
                onClick={onUndo}
                disabled={!canUndo}
                className="p-1 rounded text-slate-300 hover:text-slate-50 hover:bg-slate-800 disabled:opacity-35 disabled:pointer-events-none transition-colors"
                title="Undo edit (Ctrl+Z)"
              >
                <Undo2 className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={onRedo}
                disabled={!canRedo}
                className="p-1 rounded text-slate-300 hover:text-slate-50 hover:bg-slate-800 disabled:opacity-35 disabled:pointer-events-none transition-colors"
                title="Redo edit (Ctrl+Y)"
              >
                <Redo2 className="w-3 h-3" />
              </button>
            </div>
          )}

          {onAddWindow && selectedMask && (
            <button
              type="button"
              onClick={onAddWindow}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold transition-colors"
              title={`Add feature to ${selectedMask.name}`}
            >
              <Plus className="w-3 h-3" />
              <span>Add</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenSingleTrack}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-medium transition-colors"
            title="Switch to full 1D Track & coordinate table for selected mask"
          >
            <Sliders className="w-3 h-3 text-sky-400" />
            <span>Details</span>
          </button>
        </div>
      </div>

      {/* Selected Object Quick-Edit Bar (standard single-layer mode) */}
      {!multiLayerMode && selectedSingleWin && selectedMask && (() => {
        const isLFSelected = selectedMask.maskField === 'light-field';
        const featNoun = isLFSelected ? 'Blocker' : 'Aperture';
        const widthNm = Math.round(selectedSingleWin.xEnd - selectedSingleWin.xStart);
        const isWidthBound = Boolean(selectedSingleWin.paramBindings?.width);
        const isArrayOpen = arraySourceWinId === selectedSingleWin.id;
        return (
          <div className="border-b border-slate-800 bg-slate-900/75 shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1 text-[11px]">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/35 text-sky-200 font-mono font-semibold text-[10px] shrink-0">
                  W-{selectedSingleWinIdx + 1}
                </span>
                <span className="hidden sm:inline font-mono text-[10px] text-slate-400 tabular-nums shrink-0">
                  {fmtCoord(selectedSingleWin.xStart, apertureUnit)} –{' '}
                  {fmtCoord(selectedSingleWin.xEnd, apertureUnit)}
                </span>

                {onUpdateWindowWidth && (
                  <div className="flex items-center gap-1 shrink-0">
                    <label
                      htmlFor="stack-quick-width"
                      className="text-[10px] font-medium text-slate-400"
                    >
                      Width
                    </label>
                    <div className="flex items-center rounded-md bg-slate-950 border border-slate-700 focus-within:border-sky-500 overflow-hidden">
                      <input
                        id="stack-quick-width"
                        type="number"
                        step={apertureUnit === 'nm' ? 10 : 0.05}
                        min={apertureUnit === 'nm' ? 10 : 0.01}
                        disabled={isWidthBound}
                        value={widthInputText}
                        onFocus={() => setWidthInputFocused(true)}
                        onChange={(e) => setWidthInputText(e.target.value)}
                        onBlur={() => {
                          setWidthInputFocused(false);
                          commitWidthInput();
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.currentTarget.blur();
                          } else if (e.key === 'Escape') {
                            setWidthInputText(
                              apertureUnit === 'nm'
                                ? String(widthNm)
                                : String(Number((widthNm / 1000).toFixed(3)))
                            );
                            setWidthInputFocused(false);
                            e.currentTarget.blur();
                          }
                        }}
                        className={`w-20 px-2 py-0.5 bg-transparent font-mono text-[11px] tabular-nums focus:outline-none ${
                          isWidthBound ? 'text-violet-300 opacity-75 cursor-not-allowed' : 'text-slate-100'
                        }`}
                        title={
                          isWidthBound
                            ? `Width bound to expression (${selectedSingleWin.paramBindings?.width})`
                            : `Type exact ${featNoun.toLowerCase()} width in ${apertureUnit === 'nm' ? 'nm' : 'µm'} (Enter to apply)`
                        }
                      />
                      <span className="px-1.5 text-[10px] font-mono text-slate-400 border-l border-slate-800 select-none">
                        {apertureUnit === 'nm' ? 'nm' : 'µm'}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {onDuplicateWindow && (
                  <button
                    type="button"
                    onClick={() => onDuplicateWindow(selectedSingleWin.id)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[10.5px] font-medium transition-colors"
                    title={`Duplicate W-${selectedSingleWinIdx + 1}`}
                  >
                    <Copy className="w-3 h-3 text-sky-400" />
                    <span>Duplicate</span>
                  </button>
                )}
                {onToggleArrayPanel && (
                  <button
                    type="button"
                    onClick={() => onToggleArrayPanel(selectedSingleWin)}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10.5px] font-medium transition-colors ${
                      isArrayOpen
                        ? 'bg-sky-500/20 border-sky-400/60 text-sky-200'
                        : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                    }`}
                    title={`Create 1D array from W-${selectedSingleWinIdx + 1}`}
                  >
                    <LayoutGrid className="w-3 h-3 text-sky-400" />
                    <span>Array</span>
                  </button>
                )}
              </div>
            </div>

            {isArrayOpen && onApplyWindowArray && (
              <div className="px-3 pb-2 pt-1 border-t border-slate-800/80 bg-slate-950/60">
                <MaskWindowArrayPanel
                  sourceWindow={selectedSingleWin}
                  sourceIndex={selectedSingleWinIdx}
                  waferWidth={waferWidth}
                  featureNounCap={featNoun}
                  unit={apertureUnit}
                  options={arrayDraftOptions || undefined}
                  onOptionsChange={onChangeArrayDraftOptions}
                  onApply={(opts) => onApplyWindowArray(selectedSingleWin.id, opts)}
                  onClose={() => onCloseArrayPanel?.()}
                />
              </div>
            )}
          </div>
        );
      })()}

      {/* Multi-Layer Cross-Mask Selection & Move Bar */}
      {multiLayerMode && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1 bg-emerald-950/30 border-b border-emerald-500/30 text-[11px] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 font-semibold text-[10px] uppercase tracking-wider shrink-0">
              Multi-Layer
            </span>
            {crossLayerStats.objectCount > 0 ? (
              <div className="flex items-center gap-1.5 min-w-0">
                <div className="flex items-center -space-x-1 shrink-0">
                  {crossLayerStats.colors.slice(0, 5).map((col, cIdx) => (
                    <span
                      key={`cl_col_${cIdx}`}
                      className="w-2.5 h-2.5 rounded-full ring-1 ring-slate-950"
                      style={{ backgroundColor: col }}
                    />
                  ))}
                </div>
                <span className="font-mono font-semibold text-emerald-200 tabular-nums truncate">
                  {crossLayerStats.objectCount}{' '}
                  {crossLayerStats.objectCount === 1 ? 'object' : 'objects'} across{' '}
                  {crossLayerStats.maskCount}{' '}
                  {crossLayerStats.maskCount === 1 ? 'mask' : 'masks'}
                </span>
                {onDeleteCrossLayerWindows && (
                  <button
                    type="button"
                    onClick={onDeleteCrossLayerWindows}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-950/60 hover:bg-rose-900/70 border border-rose-500/35 text-rose-300 text-[10px] font-medium transition-colors shrink-0"
                    title="Delete selected shapes across mask levels (Delete)"
                  >
                    <Trash2 className="w-2.5 h-2.5" />
                    <span>Delete</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onChangeCrossLayerSelection?.([])}
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 text-[10px] transition-colors shrink-0"
                  title="Clear cross-layer selection (Esc)"
                >
                  <X className="w-2.5 h-2.5" />
                  <span>Clear</span>
                </button>
              </div>
            ) : (
              <span className="text-slate-300 truncate">
                Shift/Ctrl+click features or drag a box across rows to select &amp; move across mask levels together
              </span>
            )}
          </div>

          {crossLayerStats.objectCount > 0 && onShiftCrossLayerWindows && (() => {
            const fineTxt = fmtCoord(fineNm, apertureUnit, 3).replace(' ', '');
            const coarseTxt = fmtCoord(coarseNm, apertureUnit, 3).replace(' ', '');
            return (
              <div className="flex items-center gap-1 bg-slate-950/90 border border-emerald-500/30 rounded-md px-1.5 py-0.5 shrink-0">
                <span className="text-[10px] text-emerald-300 font-medium">Move All:</span>
                <button
                  type="button"
                  onClick={() => onShiftCrossLayerWindows(-coarseNm)}
                  className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-sky-300 font-mono text-[10px] transition-colors"
                  title={`Coarse shift all selected objects left -${fmtCoord(coarseNm, apertureUnit, 3)} (Shift+←)`}
                >
                  -{coarseTxt}
                </button>
                <button
                  type="button"
                  onClick={() => onShiftCrossLayerWindows(-fineNm)}
                  className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 font-mono text-[10px] transition-colors"
                  title={`Fine shift all selected objects left -${fmtCoord(fineNm, apertureUnit, 3)} (←)`}
                >
                  -{fineTxt}
                </button>
                <button
                  type="button"
                  onClick={() => onShiftCrossLayerWindows(fineNm)}
                  className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 font-mono text-[10px] transition-colors"
                  title={`Fine shift all selected objects right +${fmtCoord(fineNm, apertureUnit, 3)} (→)`}
                >
                  +{fineTxt}
                </button>
                <button
                  type="button"
                  onClick={() => onShiftCrossLayerWindows(coarseNm)}
                  className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-sky-300 font-mono text-[10px] transition-colors"
                  title={`Coarse shift all selected objects right +${fmtCoord(coarseNm, apertureUnit, 3)} (Shift+→)`}
                >
                  +{coarseTxt}
                </button>
              </div>
            );
          })()}
        </div>
      )}

      {/* Main Aligned Stack Grid */}
      {orderedRows.displayed.length === 0 ? (
        <div className="flex-1 flex items-center justify-center p-6 text-xs text-slate-500">
          {orderedRows.totalCount === 0
            ? 'No mask levels defined yet. Create a mask level to inspect alignment.'
            : 'No assigned masks found for this filter. Switch filter to "All" to view unassigned reticles.'}
        </div>
      ) : (
        <div
          ref={stackScrollRef}
          className="flex-1 overflow-y-auto min-h-0"
          onMouseLeave={() => setHoverNm(null)}
        >
          <div className="relative min-w-0">
            {/* Sticky Shared Ruler & Composite Strip */}
            <div className="sticky top-0 z-20 bg-slate-950/95 backdrop-blur-xs border-b border-slate-800">
              {/* Overview Minimap & Pan Scrubber (shown when zoomed in) */}
              {isZoomed && (
                <div className="flex items-stretch border-b border-slate-800/80 bg-slate-900/75">
                  <div className="w-36 sm:w-48 md:w-52 shrink-0 px-2.5 py-1 border-r border-slate-800/90 flex items-center justify-between text-[10px]">
                    <span className="font-semibold text-sky-300 truncate">Overview</span>
                    <span className="font-mono text-[9.5px] text-slate-400 tabular-nums truncate">
                      {fmtTick(viewStartNm, apertureUnit, viewSpanNm)}–
                      {fmtTick(viewEndNm, apertureUnit, viewSpanNm)}
                    </span>
                  </div>
                  <div className="flex-1 min-w-0 px-2 py-1">
                    <div
                      ref={minimapTrackRef}
                      onPointerDown={(e) => {
                        if (e.button !== 0 || !minimapTrackRef.current) return;
                        const rect = minimapTrackRef.current.getBoundingClientRect();
                        if (rect.width <= 0) return;
                        const clickNm = Math.max(
                          0,
                          Math.min(
                            stackSpanNm,
                            ((e.clientX - rect.left) / rect.width) * stackSpanNm
                          )
                        );
                        const nextStart = Math.max(
                          0,
                          Math.min(
                            stackSpanNm - viewSpanNm,
                            Math.round(clickNm - viewSpanNm / 2)
                          )
                        );
                        setRawViewRange({ startNm: nextStart, spanNm: viewSpanNm });
                        setNavDrag({
                          kind: 'minimap-pan',
                          startClientX: e.clientX,
                          initialStartNm: nextStart,
                          initialSpanNm: viewSpanNm,
                        });
                      }}
                      className="relative h-4 rounded bg-slate-950 border border-slate-800 overflow-hidden cursor-pointer select-none touch-none"
                      title="Drag highlighted window to pan, drag its edges to resize zoom, or click to jump"
                    >
                      {orderedRows.displayed.map((row) => {
                        const rowKey = `${row.substrateId}::${row.mask.id}`;
                        const isSel = isRowSelectedEntry(row);
                        const wins =
                          activeCrossPreview?.[rowKey] ??
                          (isSel ? selectedMaskWindows : row.mask.windows);
                        return wins.map((w, wIdx) => (
                          <div
                            key={`mini_${rowKey}_${w.id || wIdx}`}
                            className="absolute top-1 bottom-1 rounded-[1px] pointer-events-none opacity-45"
                            style={{
                              left: `${(w.xStart / stackSpanNm) * 100}%`,
                              width: `${Math.max(0.5, ((w.xEnd - w.xStart) / stackSpanNm) * 100)}%`,
                              backgroundColor: row.color,
                            }}
                          />
                        ));
                      })}

                      {/* Active Viewport Window Thumb */}
                      <div
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          if (e.button !== 0) return;
                          setNavDrag({
                            kind: 'minimap-pan',
                            startClientX: e.clientX,
                            initialStartNm: viewStartNm,
                            initialSpanNm: viewSpanNm,
                          });
                        }}
                        style={{
                          left: `${(viewStartNm / stackSpanNm) * 100}%`,
                          width: `${Math.max(2, (viewSpanNm / stackSpanNm) * 100)}%`,
                        }}
                        className="absolute top-0 bottom-0 bg-sky-400/20 border-x-2 border-y border-sky-400 cursor-grab active:cursor-grabbing"
                      >
                        <div
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            if (e.button !== 0) return;
                            setNavDrag({
                              kind: 'minimap-left',
                              startClientX: e.clientX,
                              initialStartNm: viewStartNm,
                              initialSpanNm: viewSpanNm,
                            });
                          }}
                          className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-sky-300/60"
                          title="Drag to adjust left zoom bound"
                        />
                        <div
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            if (e.button !== 0) return;
                            setNavDrag({
                              kind: 'minimap-right',
                              startClientX: e.clientX,
                              initialStartNm: viewStartNm,
                              initialSpanNm: viewSpanNm,
                            });
                          }}
                          className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-sky-300/60"
                          title="Drag to adjust right zoom bound"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Coordinate Scale Header Row */}
              <div className="flex items-stretch">
                <div className="w-36 sm:w-48 md:w-52 shrink-0 px-2.5 py-1.5 border-r border-slate-800/90 flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-slate-400">
                  <span>Reticle Layer</span>
                  <span className="text-slate-500 tabular-nums">
                    {orderedRows.displayed.length}L
                  </span>
                </div>

                {/* Shared Coordinate Ruler */}
                <div
                  ref={overlayColumnRef}
                  onMouseMove={handleTrackColumnMouseMove}
                  onPointerDownCapture={handleTrackCellPointerDownCapture}
                  className={`relative flex-1 min-w-0 px-2 py-1 select-none ${
                    stackTool === 'pan'
                      ? navDrag?.kind === 'pan'
                        ? 'cursor-grabbing'
                        : 'cursor-grab'
                      : stackTool === 'zoom-area'
                      ? 'cursor-zoom-in'
                      : ''
                  }`}
                >
                  <div
                    ref={rulerTrackRef}
                    className="relative h-4 flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-400"
                  >
                    <span>{fmtTick(viewStartNm, apertureUnit, viewSpanNm)}</span>
                    <span className="hidden sm:inline">
                      {fmtTick(viewStartNm + viewSpanNm * 0.25, apertureUnit, viewSpanNm)}
                    </span>
                    <span>{fmtTick(viewStartNm + viewSpanNm * 0.5, apertureUnit, viewSpanNm)}</span>
                    <span className="hidden sm:inline">
                      {fmtTick(viewStartNm + viewSpanNm * 0.75, apertureUnit, viewSpanNm)}
                    </span>
                    <span>{fmtTick(viewEndNm, apertureUnit, viewSpanNm)}</span>

                    {/* Hover X Readout floating on ruler */}
                    {hoverNm !== null && hoverNm >= viewStartNm && hoverNm <= viewEndNm && (
                      <div
                        className="absolute top-0 -translate-x-1/2 px-1.5 py-0 rounded bg-cyan-600/95 text-white font-mono text-[9.5px] font-bold tabular-nums pointer-events-none shadow-sm whitespace-nowrap"
                        style={{
                          left: `${Math.max(4, Math.min(96, ((hoverNm - viewStartNm) / viewSpanNm) * 100))}%`,
                        }}
                      >
                        {fmtCoord(hoverNm, apertureUnit)}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Optional Composite Overlay Row */}
              {showComposite && (
                <div className="flex items-stretch border-t border-slate-800/70 bg-slate-900/45">
                  <div className="w-36 sm:w-48 md:w-52 shrink-0 px-2.5 py-1 border-r border-slate-800/90 flex items-center justify-between text-[10px]">
                    <span className="font-semibold text-slate-300 truncate">
                      Composite Overlay
                    </span>
                    <span className="font-mono text-[9.5px] text-slate-500 tabular-nums">
                      All
                    </span>
                  </div>
                  <div
                    className="flex-1 min-w-0 px-2 py-1"
                    onMouseMove={handleTrackColumnMouseMove}
                    onPointerDownCapture={handleTrackCellPointerDownCapture}
                  >
                    <div className="relative h-5 rounded bg-slate-950 border border-slate-800 overflow-hidden">
                      {/* Viewport-aligned Quarter Gridlines */}
                      {[25, 50, 75].map((pct) => (
                        <div
                          key={pct}
                          className="absolute top-0 bottom-0 w-px bg-slate-800/70 pointer-events-none"
                          style={{ left: `${pct}%` }}
                        />
                      ))}

                      <div
                        className="absolute top-0 bottom-0 pointer-events-none"
                        style={{
                          left: `${(-viewStartNm / viewSpanNm) * 100}%`,
                          width: `${(stackSpanNm / viewSpanNm) * 100}%`,
                        }}
                      >
                        {orderedRows.displayed.map((row) => {
                          const isSel = isRowSelectedEntry(row);
                          const rowKey = `${row.substrateId}::${row.mask.id}`;
                          const wins =
                            activeCrossPreview?.[rowKey] ??
                            (isSel ? selectedMaskWindows : row.mask.windows);
                          return wins.map((w, wIdx) => {
                            const leftPct = (w.xStart / stackSpanNm) * 100;
                            const widthPct = ((w.xEnd - w.xStart) / stackSpanNm) * 100;
                            const isWinHighlighted = multiLayerMode
                              ? crossSelectedKeySet.has(`${rowKey}::${w.id}`)
                              : isSel;
                            return (
                              <div
                                key={`comp_${row.substrateId}_${row.mask.id}_${w.id || wIdx}`}
                                className="absolute top-0.5 bottom-0.5 rounded-[2px] pointer-events-none"
                                style={{
                                  left: `${leftPct}%`,
                                  width: `${Math.max(0.3, widthPct)}%`,
                                  backgroundColor: row.color,
                                  opacity: isWinHighlighted ? 0.72 : 0.3,
                                  border: isWinHighlighted ? `1px solid ${row.color}` : undefined,
                                }}
                              />
                            );
                          });
                        })}
                      </div>

                      {hoverNm !== null && hoverNm >= viewStartNm && hoverNm <= viewEndNm && (
                        <div
                          className="absolute top-0 bottom-0 w-px bg-cyan-400/90 pointer-events-none z-20"
                          style={{ left: `${((hoverNm - viewStartNm) / viewSpanNm) * 100}%` }}
                        />
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Stacked Mask Rows */}
            <div ref={stackRowsContainerRef} className="relative divide-y divide-slate-800/75">
              {/* Zoom-Area Marquee Box across rows */}
              {navDrag?.kind === 'zoom-area' && (() => {
                const containerRect = stackRowsContainerRef.current?.getBoundingClientRect();
                const trackRect = (rulerTrackRef.current || overlayColumnRef.current)?.getBoundingClientRect();
                if (!containerRect) return null;
                const minBound = trackRect ? trackRect.left : containerRect.left;
                const maxBound = trackRect ? trackRect.right : containerRect.right;
                const rawLeft = Math.min(navDrag.startClientX, navDrag.currentClientX);
                const rawRight = Math.max(navDrag.startClientX, navDrag.currentClientX);
                const clampedLeft = Math.max(minBound, Math.min(maxBound, rawLeft));
                const clampedRight = Math.max(minBound, Math.min(maxBound, rawRight));
                const widthPx = clampedRight - clampedLeft;
                if (Math.abs(navDrag.currentClientX - navDrag.startClientX) < 4 || widthPx <= 0) {
                  return null;
                }
                return (
                  <div
                    className="absolute top-0 bottom-0 bg-cyan-400/20 border-x-2 border-cyan-400 pointer-events-none z-40"
                    style={{
                      left: `${clampedLeft - containerRect.left}px`,
                      width: `${Math.max(2, widthPx)}px`,
                    }}
                  />
                );
              })()}

              {/* Multi-Layer 2D Marquee Box across rows */}
              {multiLayerMode && multiMarquee && (() => {
                const dist = Math.hypot(
                  multiMarquee.currentClientX - multiMarquee.startClientX,
                  multiMarquee.currentClientY - multiMarquee.startClientY
                );
                const containerRect = stackRowsContainerRef.current?.getBoundingClientRect();
                if (dist < 4 || !containerRect) return null;
                const leftPx =
                  Math.min(multiMarquee.startClientX, multiMarquee.currentClientX) -
                  containerRect.left;
                const widthPx = Math.abs(
                  multiMarquee.currentClientX - multiMarquee.startClientX
                );
                const topPx =
                  Math.min(multiMarquee.startClientY, multiMarquee.currentClientY) -
                  containerRect.top;
                const heightPx = Math.abs(
                  multiMarquee.currentClientY - multiMarquee.startClientY
                );
                return (
                  <div
                    className="absolute bg-emerald-400/15 border border-emerald-400/90 rounded-xs pointer-events-none z-40"
                    style={{
                      left: `${leftPx}px`,
                      width: `${Math.max(2, widthPx)}px`,
                      top: `${topPx}px`,
                      height: `${Math.max(2, heightPx)}px`,
                    }}
                  />
                );
              })()}

              {orderedRows.displayed.map((row, displayIdx) => {
                const { mask, stepNumber, isAssigned, isActiveVariant, color, substrateWidth } = row;
                const isSelected = isRowSelectedEntry(row);
                const isLF = mask.maskField === 'light-field';
                const rowKey = `${row.substrateId}::${mask.id}`;
                const wins =
                  activeCrossPreview?.[rowKey] ?? (isSelected ? selectedMaskWindows : mask.windows);
                const mMetrics = calculateMaskMetrics(
                  isSelected ? { ...mask, windows: wins } : mask,
                  substrateWidth
                );
                const prevRow = displayIdx > 0 ? orderedRows.displayed[displayIdx - 1] : null;
                const showWaferHeader =
                  isMultiSubstrate &&
                  (!prevRow || prevRow.substrateId !== row.substrateId);
                const sameWaferPrev =
                  prevRow && prevRow.substrateId === row.substrateId ? prevRow : null;
                const showUnassignedHeader =
                  scope === 'all' &&
                  !isAssigned &&
                  (!sameWaferPrev || sameWaferPrev.isAssigned);

                return (
                  <React.Fragment key={`${row.substrateId}::${mask.id}`}>
                    {showWaferHeader && (
                      <div className="px-2.5 py-1 bg-slate-900/90 border-y border-slate-800 flex items-center justify-between gap-2 text-[10.5px]">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: row.substrateColor }}
                          />
                          <span className="font-semibold text-slate-200 truncate">
                            {row.substrateName}
                          </span>
                          <span className="text-[9.5px] text-slate-400 shrink-0">
                            {getSubstrateRoleLabel(row.substrateRole)}
                          </span>
                          {row.isActiveSubstrate && (
                            <span className="px-1 py-0 rounded bg-sky-500/15 border border-sky-500/35 text-[9px] font-semibold text-sky-300 shrink-0">
                              Active
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-[9.5px] text-slate-400 tabular-nums shrink-0">
                          {fmtCoord(substrateWidth, apertureUnit, 1)}
                        </span>
                      </div>
                    )}
                    {showUnassignedHeader && (
                      <div className="px-2.5 py-0.5 bg-slate-900/50 text-[9.5px] font-mono uppercase tracking-wider text-amber-400/90">
                        Unassigned Reticles
                      </div>
                    )}
                    <div
                      data-stack-row-key={rowKey}
                      onClick={() => {
                        if (multiLayerMode) {
                          if (onSelectMaskEntry) {
                            onSelectMaskEntry(mask.id, row.substrateId);
                          } else {
                            onSelectMask(mask.id);
                          }
                          return;
                        }
                        if (onSelectMaskEntry) {
                          onSelectMaskEntry(mask.id, row.substrateId);
                        } else {
                          onSelectMask(mask.id);
                        }
                      }}
                      className={`group flex items-stretch cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-sky-950/30 ring-1 ring-inset ring-sky-500/45'
                          : 'hover:bg-slate-900/50'
                      }`}
                    >
                      {/* Left Label Cell (strictly fixed width so all tracks stay vertically aligned) */}
                      <div className="w-36 sm:w-48 md:w-52 shrink-0 px-2.5 py-1.5 border-r border-slate-800/90 flex flex-col justify-center min-w-0">
                        <div className="flex items-center justify-between gap-1.5 min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: color }}
                            />
                            <span className="font-mono text-[10.5px] font-semibold text-slate-400 shrink-0">
                              {mask.layerCode || `L${row.origIdx + 1}`}
                            </span>
                            <span
                              className={`text-xs font-semibold truncate ${
                                isSelected ? 'text-slate-50' : 'text-slate-200 group-hover:text-sky-200'
                              }`}
                              title={mask.name}
                            >
                              {mask.name}
                            </span>
                          </div>
                          {stepNumber !== null ? (
                            <span
                              className={`font-mono text-[10px] tabular-nums shrink-0 ${
                                isActiveVariant ? 'text-sky-400' : 'text-slate-500'
                              }`}
                              title={row.stepTitle ? `Step ${stepNumber}: ${row.stepTitle}` : undefined}
                            >
                              S{stepNumber}
                            </span>
                          ) : (
                            <span className="font-mono text-[9.5px] text-amber-400/80 shrink-0">
                              --
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1 text-[9.5px] font-mono tabular-nums text-slate-400 truncate">
                          <span className={isLF ? 'text-sky-300' : 'text-slate-300'}>
                            {isLF ? 'LF' : 'DF'}
                          </span>
                          <span>·</span>
                          <span>{mask.polarity === 'negative' ? 'Neg' : 'Pos'}</span>
                          <span>·</span>
                          <span>{wins.length}f</span>
                          <span>·</span>
                          <span className="text-amber-400/90">{mMetrics.clearPercentage}%</span>
                        </div>
                      </div>

                      {/* Right Aligned Track Cell */}
                      <div
                        className="relative flex-1 min-w-0 px-2 py-1.5 flex items-center"
                        onMouseMove={handleTrackColumnMouseMove}
                        onPointerDownCapture={handleTrackCellPointerDownCapture}
                      >
                        <div className="relative w-full h-8 flex items-center">
                          {/* Outer clipped viewport representing [viewStartNm .. viewEndNm] */}
                          <div
                            className={`relative w-full h-8 rounded-md overflow-hidden select-none touch-none border ${
                              isLF
                                ? isSelected
                                  ? 'bg-[#bae6fd]/30 border-[#38bdf8]/60'
                                  : 'bg-[#bae6fd]/20 border-[#38bdf8]/40'
                                : isSelected
                                ? 'bg-[#020617] border-sky-500/60'
                                : multiLayerMode
                                ? 'bg-[#020617] border-slate-700 hover:border-emerald-500/40'
                                : 'bg-[#020617] border-slate-700'
                            } ${
                              stackTool === 'pan'
                                ? navDrag?.kind === 'pan'
                                  ? 'cursor-grabbing'
                                  : 'cursor-grab'
                                : stackTool === 'zoom-area'
                                ? 'cursor-zoom-in'
                                : ''
                            }`}
                          >
                            {/* Quarter Gridlines matching top ruler */}
                            {[25, 50, 75].map((pct) => (
                              <div
                                key={pct}
                                className="absolute top-0 bottom-0 w-px bg-slate-800/60 pointer-events-none"
                                style={{ left: `${pct}%` }}
                              />
                            ))}

                            {/* Scaled & panned wafer track [0 .. substrateWidth] */}
                            <div
                              ref={isSelected ? activeTrackRef : undefined}
                              tabIndex={isSelected || multiLayerMode ? 0 : -1}
                              onPointerDown={
                                multiLayerMode
                                  ? (e) => handleMultiTrackPointerDown(e, row)
                                  : isSelected
                                  ? onTrackPointerDown
                                  : undefined
                              }
                              onPointerMove={
                                multiLayerMode
                                  ? handleMultiPointerMove
                                  : isSelected
                                  ? onPointerMove
                                  : undefined
                              }
                              onPointerUp={
                                multiLayerMode
                                  ? handleMultiPointerUp
                                  : isSelected
                                  ? onPointerUp
                                  : undefined
                              }
                              onPointerCancel={
                                multiLayerMode
                                  ? handleMultiPointerUp
                                  : isSelected
                                  ? onPointerUp
                                  : undefined
                              }
                              style={{
                                left: `${(-viewStartNm / viewSpanNm) * 100}%`,
                                width: `${(substrateWidth / viewSpanNm) * 100}%`,
                              }}
                              className="absolute top-0 bottom-0 select-none touch-none focus:outline-none"
                            >
                              {/* Selected-Mask Alignment Projection Guides across all rows */}
                              {showGuides &&
                                alignmentEdges.map((edgeNm) =>
                                  edgeNm <= substrateWidth ? (
                                    <div
                                      key={`g_${edgeNm}`}
                                      className="absolute top-0 bottom-0 w-px pointer-events-none z-20"
                                      style={{
                                        left: `${(edgeNm / substrateWidth) * 100}%`,
                                        backgroundImage: isSelected
                                          ? `repeating-linear-gradient(to bottom, ${selectedColor}cc 0, ${selectedColor}cc 3px, transparent 3px, transparent 6px)`
                                          : 'repeating-linear-gradient(to bottom, rgba(251,191,36,0.55) 0, rgba(251,191,36,0.55) 3px, transparent 3px, transparent 6px)',
                                      }}
                                    />
                                  ) : null
                                )}

                              {/* Marquee on selected row */}
                              {isSelected && trackMarquee && (() => {
                                const minPct =
                                  (Math.min(trackMarquee.startNm, trackMarquee.currentNm) /
                                    substrateWidth) *
                                  100;
                                const maxPct =
                                  (Math.max(trackMarquee.startNm, trackMarquee.currentNm) /
                                    substrateWidth) *
                                  100;
                                return (
                                  <div
                                    className="absolute top-0 bottom-0 bg-sky-400/20 border-x border-sky-400 pointer-events-none z-30"
                                    style={{
                                      left: `${minPct}%`,
                                      width: `${Math.max(0.3, maxPct - minPct)}%`,
                                    }}
                                  />
                                );
                              })()}

                              {/* Apertures / Chrome Blockers */}
                              {wins.map((win, wIdx) => {
                                const leftPct = (win.xStart / substrateWidth) * 100;
                                const widthPct = ((win.xEnd - win.xStart) / substrateWidth) * 100;
                                const visualWidthPct = ((win.xEnd - win.xStart) / viewSpanNm) * 100;
                                const isCrossSelected =
                                  multiLayerMode &&
                                  (crossSelectedKeySet.has(`${rowKey}::${win.id}`) ||
                                    Boolean(
                                      multiDragState?.targets.some(
                                        (t) =>
                                          t.substrateId === row.substrateId &&
                                          t.maskId === mask.id &&
                                          t.winId === win.id
                                      )
                                    ));
                                const isFeatActive = multiLayerMode
                                  ? isCrossSelected
                                  : isSelected &&
                                    (selectedWindowIds.includes(win.id) ||
                                      Boolean(
                                        dragState?.initialWindows?.some((t) => t.id === win.id)
                                      ));
                                const canInteract =
                                  stackTool === 'edit' && (multiLayerMode || isSelected);
                                const widthNm = Math.round(win.xEnd - win.xStart);
                                const isArraySourceDimmed =
                                  !multiLayerMode &&
                                  isSelected &&
                                  Boolean(
                                    arrayGhostPreview &&
                                      arrayGhostPreview.direction === 'center' &&
                                      arrayGhostPreview.sourceWinId === win.id
                                  );

                                return (
                                  <div
                                    key={win.id || `stack_w_${wIdx}`}
                                    onClick={(e) => {
                                      if (!canInteract) return;
                                      e.stopPropagation();
                                    }}
                                    onPointerDown={
                                      !canInteract
                                        ? undefined
                                        : multiLayerMode
                                        ? (e) => handleMultiWindowPointerDown(e, row, win, 'move')
                                        : isSelected
                                        ? (e) => onWindowPointerDown(e, win, 'move')
                                        : undefined
                                    }
                                    className={`absolute top-0.5 bottom-0.5 rounded flex items-center justify-center ${
                                      stackTool === 'pan'
                                        ? 'cursor-grab'
                                        : stackTool === 'zoom-area'
                                        ? 'cursor-zoom-in'
                                        : canInteract
                                        ? 'cursor-grab'
                                        : 'cursor-pointer'
                                    } ${
                                      isArraySourceDimmed
                                        ? 'z-10 opacity-35'
                                        : isFeatActive
                                        ? 'ring-2 ring-white z-20 brightness-110'
                                        : canInteract
                                        ? 'z-10 hover:brightness-110'
                                        : 'z-10 opacity-85 hover:opacity-100'
                                    } ${isLF ? 'border' : ''}`}
                                    style={{
                                      left: `${leftPct}%`,
                                      width: `${Math.max(0.4, widthPct)}%`,
                                      backgroundColor: isLF ? '#0f172a' : color,
                                      borderColor: isLF ? color : undefined,
                                    }}
                                    title={`${row.substrateName} · ${mask.name} · W-${wIdx + 1}: ${fmtCoord(win.xStart, apertureUnit)} – ${fmtCoord(win.xEnd, apertureUnit)} (Δ ${fmtCoord(widthNm, apertureUnit)})`}
                                  >
                                    {canInteract && (
                                      <>
                                        <div
                                          className="absolute left-0 top-0 bottom-0 w-2.5 cursor-ew-resize hover:bg-white/30"
                                          onPointerDown={
                                            multiLayerMode
                                              ? (e) =>
                                                  handleMultiWindowPointerDown(
                                                    e,
                                                    row,
                                                    win,
                                                    'resize-start'
                                                  )
                                              : (e) => onWindowPointerDown(e, win, 'resize-start')
                                          }
                                          title="Drag to resize left edge"
                                        />
                                        {visualWidthPct >= 7 && (
                                          <span className="font-mono text-[9.5px] font-bold px-1 rounded bg-black/50 text-white pointer-events-none truncate tabular-nums">
                                            {fmtCoord(widthNm, apertureUnit)}
                                          </span>
                                        )}
                                        <div
                                          className="absolute right-0 top-0 bottom-0 w-2.5 cursor-ew-resize hover:bg-white/30"
                                          onPointerDown={
                                            multiLayerMode
                                              ? (e) =>
                                                  handleMultiWindowPointerDown(
                                                    e,
                                                    row,
                                                    win,
                                                    'resize-end'
                                                  )
                                              : (e) => onWindowPointerDown(e, win, 'resize-end')
                                          }
                                          title="Drag to resize right edge"
                                        />
                                      </>
                                    )}
                                  </div>
                                );
                              })}

                              {/* Ghost Preview Shapes for 1D Array Setup */}
                              {!multiLayerMode &&
                                isSelected &&
                                arrayGhostPreview &&
                                arrayGhostPreview.ghosts.map((ghost, gIdx) => {
                                  const leftPct = (ghost.xStart / substrateWidth) * 100;
                                  const widthPct = ((ghost.xEnd - ghost.xStart) / substrateWidth) * 100;
                                  const visualWidthPct =
                                    ((ghost.xEnd - ghost.xStart) / viewSpanNm) * 100;
                                  const ghostTag =
                                    arrayGhostPreview.direction === 'center'
                                      ? `#${gIdx + 1}`
                                      : `+${gIdx + 1}`;
                                  return (
                                    <div
                                      key={`stack_arr_ghost_${ghost.id || gIdx}`}
                                      className={`absolute top-0.5 bottom-0.5 rounded border-2 border-dashed flex items-center justify-center pointer-events-none z-25 ${
                                        isLF
                                          ? 'bg-slate-900/55 border-sky-300/95'
                                          : 'bg-sky-400/20 border-sky-300/95'
                                      }`}
                                      style={{
                                        left: `${leftPct}%`,
                                        width: `${Math.max(0.4, widthPct)}%`,
                                        boxShadow: '0 0 0 1px rgba(56, 189, 248, 0.25) inset',
                                        ...(isLF
                                          ? {
                                              backgroundImage:
                                                'repeating-linear-gradient(135deg, rgba(125,211,252,0.18) 0, rgba(125,211,252,0.18) 4px, transparent 4px, transparent 8px)',
                                            }
                                          : {}),
                                      }}
                                    >
                                      {visualWidthPct >= 3.2 && (
                                        <span className="font-mono text-[9px] font-bold px-1 rounded bg-slate-950/80 text-sky-200 border border-sky-400/40 truncate">
                                          {ghostTag}
                                        </span>
                                      )}
                                    </div>
                                  );
                                })}

                              {/* Vertical hover hairline */}
                              {hoverNm !== null && hoverNm <= substrateWidth && (
                                <div
                                  className="absolute top-0 bottom-0 w-px bg-cyan-400/80 pointer-events-none z-30"
                                  style={{ left: `${(hoverNm / substrateWidth) * 100}%` }}
                                />
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Compact Stack Footer Status Line */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-t border-slate-800 bg-slate-900/60 text-[11px] shrink-0">
        <div className="flex items-center gap-2 min-w-0 truncate">
          {selectedMask ? (
            <>
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: selectedColor }}
              />
              {isMultiSubstrate && (
                <span className="text-[10px] text-slate-400 font-medium shrink-0">
                  {normalizedSubstrates.find((s) => s.id === effectiveSelectedSubId)?.name}:
                </span>
              )}
              <span className="font-semibold text-slate-200 truncate">
                {selectedMask.layerCode ? `${selectedMask.layerCode} · ` : ''}
                {selectedMask.name}
              </span>
              {selectedFeatureSummary && (
                <span className="font-mono text-[10.5px] text-sky-300 tabular-nums truncate">
                  · {selectedFeatureSummary}
                </span>
              )}
            </>
          ) : (
            <span className="text-slate-500">Select any row to inspect or adjust alignment</span>
          )}
        </div>
        <span className="hidden md:inline font-mono text-[10px] text-slate-500 tabular-nums shrink-0">
          {multiLayerMode
            ? 'Drag any selected object or box-select across rows'
            : 'Drag/resize selected row'}{' '}
          · ←/→ {fmtCoord(fineNm, apertureUnit)} (Shift {fmtCoord(coarseNm, apertureUnit)}) · Del remove
        </span>
      </div>
    </div>
  );
};
