/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Material, RenderedPolygon } from '../types/microfab';
import {
  PiecewiseZMode,
  PiecewiseZTransform,
  CustomZZonesConfig,
  MIN_CUSTOM_Z_GAIN,
  MAX_CUSTOM_Z_GAIN,
  formatLocalGain,
  getMaterialsInZBand,
  computeZoneGainsForTargetShare,
  buildCompressedSubstrateConfig,
  buildLayerInterfaceZConfig,
} from '../lib/piecewiseZScale';
import { ThicknessUnit, formatThickness } from '../lib/units';
import {
  Plus,
  Trash2,
  Sparkles,
  X,
  MousePointerClick,
  SplitSquareVertical,
  Pencil,
  Check,
  Minimize2,
  Layers,
} from 'lucide-react';

interface BufferedNumberInputProps {
  value: number;
  min?: number;
  max?: number;
  decimals?: number;
  onCommit: (next: number) => void;
  className?: string;
  ariaLabel?: string;
}

export const BufferedNumberInput: React.FC<BufferedNumberInputProps> = ({
  value,
  min,
  max,
  decimals = 3,
  onCommit,
  className = '',
  ariaLabel,
}) => {
  const formatVal = (n: number) =>
    Number(n.toFixed(decimals)).toString();

  const [draft, setDraft] = useState<string>(() => formatVal(value));
  const [focused, setFocused] = useState<boolean>(false);

  useEffect(() => {
    if (!focused) {
      setDraft(formatVal(value));
    }
  }, [value, focused]);

  const commit = () => {
    const parsed = parseFloat(draft);
    if (!Number.isFinite(parsed)) {
      setDraft(formatVal(value));
      return;
    }
    let next = parsed;
    if (min !== undefined && next < min) next = min;
    if (max !== undefined && next > max) next = max;
    onCommit(next);
    setDraft(formatVal(next));
  };

  return (
    <input
      type="number"
      step="any"
      aria-label={ariaLabel}
      value={draft}
      onFocus={(e) => {
        setFocused(true);
        e.currentTarget.select();
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setFocused(false);
        commit();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          commit();
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          setDraft(formatVal(value));
          e.currentTarget.blur();
        }
      }}
      className={className}
    />
  );
};

export type CustomZCanvasTool = 'none' | 'select-zone' | 'insert-break';

interface PiecewiseZPopoverProps {
  mode: PiecewiseZMode;
  onChangeMode: (next: PiecewiseZMode) => void;
  autoCompression: number;
  onChangeAutoCompression: (next: number) => void;
  customConfig: CustomZZonesConfig;
  onChangeCustomConfig: (next: CustomZZonesConfig) => void;
  zTransform: PiecewiseZTransform;
  autoPreviewTransform: PiecewiseZTransform;
  thicknessUnit: ThicknessUnit;
  onSeedCustomFromAuto: () => void;
  onClose: () => void;
  polygons?: RenderedPolygon[];
  materials?: Material[];
  selectedZoneIdx?: number | null;
  onSelectZone?: (zoneIdx: number | null) => void;
  hoveredZoneIdx?: number | null;
  onHoverZone?: (zoneIdx: number | null) => void;
  canvasToolMode?: CustomZCanvasTool;
  onChangeCanvasToolMode?: (next: CustomZCanvasTool) => void;
  isCustomEditing?: boolean;
  onToggleCustomEditing?: () => void;
  anchorRef?: React.RefObject<HTMLElement | null>;
}

export const PiecewiseZPopover: React.FC<PiecewiseZPopoverProps> = ({
  mode,
  onChangeMode,
  autoCompression,
  onChangeAutoCompression,
  customConfig,
  onChangeCustomConfig,
  zTransform,
  autoPreviewTransform,
  thicknessUnit,
  onSeedCustomFromAuto,
  onClose,
  polygons,
  materials,
  selectedZoneIdx = null,
  onSelectZone,
  hoveredZoneIdx = null,
  onHoverZone,
  canvasToolMode = 'none',
  onChangeCanvasToolMode,
  isCustomEditing = false,
  onToggleCustomEditing,
  anchorRef,
}) => {
  const popoverRef = useRef<HTMLDivElement>(null);
  const markerRef = useRef<HTMLSpanElement>(null);
  const [portalStyle, setPortalStyle] = useState<React.CSSProperties>({
    position: 'fixed',
    top: -9999,
    left: -9999,
    visibility: 'hidden',
  });
  const [customControlMode, setCustomControlMode] = useState<'share' | 'gain'>('share');
  const { rawMinY, rawMaxY } = zTransform;
  const worldSpan = Math.max(10, rawMaxY - rawMinY);

  const estimatedWaferWidth = useMemo(() => {
    if (!polygons || polygons.length === 0) return 10000;
    let minX = Infinity;
    let maxX = -Infinity;
    for (const poly of polygons) {
      if (Number.isFinite(poly.xMin) && poly.xMin < minX) minX = poly.xMin;
      if (Number.isFinite(poly.xMax) && poly.xMax > maxX) maxX = poly.xMax;
    }
    return Number.isFinite(minX) && Number.isFinite(maxX) && maxX > minX
      ? maxX - minX
      : 10000;
  }, [polygons]);

  const updatePosition = useCallback(() => {
    const anchorEl = anchorRef?.current ?? markerRef.current?.parentElement ?? null;
    if (!anchorEl) return;
    const vw = window.visualViewport?.width ?? window.innerWidth;
    const vh = window.visualViewport?.height ?? window.innerHeight;
    const vOffsetTop = window.visualViewport?.offsetTop ?? 0;
    const vOffsetLeft = window.visualViewport?.offsetLeft ?? 0;
    const anchorRect = anchorEl.getBoundingClientRect();
    const margin = 8;
    const bottomMargin = 12;
    const targetW = vw >= 640 ? 360 : 340;
    const popWidth = Math.max(220, Math.min(targetW, vw - margin * 2));

    let left = anchorRect.right - popWidth;
    const minLeft = vOffsetLeft + margin;
    const maxLeft = vOffsetLeft + vw - popWidth - margin;
    if (left < minLeft) left = anchorRect.left;
    left = Math.max(minLeft, Math.min(maxLeft, left));

    const top = Math.max(vOffsetTop + margin, anchorRect.bottom + 6);
    const maxHeight = Math.max(160, vOffsetTop + vh - top - bottomMargin);

    setPortalStyle({
      position: 'fixed',
      top: Math.round(top),
      left: Math.round(left),
      width: Math.round(popWidth),
      maxHeight: Math.round(maxHeight),
      visibility: 'visible',
    });
  }, [anchorRef]);

  useLayoutEffect(() => {
    updatePosition();
  }, [updatePosition, mode, isCustomEditing, zTransform.bands.length]);

  useEffect(() => {
    const handleRelayout = () => updatePosition();
    window.addEventListener('resize', handleRelayout);
    window.addEventListener('scroll', handleRelayout, true);
    window.visualViewport?.addEventListener('resize', handleRelayout);
    window.visualViewport?.addEventListener('scroll', handleRelayout);
    return () => {
      window.removeEventListener('resize', handleRelayout);
      window.removeEventListener('scroll', handleRelayout, true);
      window.visualViewport?.removeEventListener('resize', handleRelayout);
      window.visualViewport?.removeEventListener('scroll', handleRelayout);
    };
  }, [updatePosition]);

  // Display bands top-to-bottom so top surface films appear at the top
  const bandsTopToBottom = [...zTransform.bands].reverse();

  const materialsByBandId = useMemo(() => {
    const map = new Map<string, Material[]>();
    if (!polygons || !materials) return map;
    for (const band of zTransform.bands) {
      map.set(band.id, getMaterialsInZBand(polygons, materials, band.yMin, band.yMax));
    }
    return map;
  }, [polygons, materials, zTransform.bands]);

  const handleUpdateBreakpointUm = (bpIdx: number, nextUm: number) => {
    const sorted = [...customConfig.breakpointsNm]
      .filter((y) => y > rawMinY + 1 && y < rawMaxY - 1)
      .sort((a, b) => a - b);
    if (bpIdx < 0 || bpIdx >= sorted.length) return;

    const minAllowed = (bpIdx === 0 ? rawMinY : sorted[bpIdx - 1]) + 5;
    const maxAllowed = (bpIdx === sorted.length - 1 ? rawMaxY : sorted[bpIdx + 1]) - 5;
    if (minAllowed >= maxAllowed) return;

    const clampedNm = Math.max(minAllowed, Math.min(maxAllowed, nextUm * 1000));
    sorted[bpIdx] = Math.round(clampedNm * 100) / 100;

    onChangeCustomConfig({
      breakpointsNm: sorted,
      zoneGains:
        customConfig.zoneGains.length === sorted.length + 1
          ? customConfig.zoneGains
          : new Array(sorted.length + 1).fill(1),
    });
  };

  const handleUpdateZoneGain = (zoneIdx: number, nextGain: number) => {
    const safeGain = Math.max(MIN_CUSTOM_Z_GAIN, Math.min(MAX_CUSTOM_Z_GAIN, nextGain));
    const bps = [...customConfig.breakpointsNm]
      .filter((y) => y > rawMinY + 1 && y < rawMaxY - 1)
      .sort((a, b) => a - b);
    const gains =
      customConfig.zoneGains.length === bps.length + 1
        ? [...customConfig.zoneGains]
        : new Array(bps.length + 1).fill(1);
    if (zoneIdx >= 0 && zoneIdx < gains.length) {
      gains[zoneIdx] = safeGain;
    }
    onChangeCustomConfig({ breakpointsNm: bps, zoneGains: gains });
  };

  const handleUpdateZoneShare = (zoneIdx: number, targetPct: number) => {
    const bps = [...customConfig.breakpointsNm]
      .filter((y) => y > rawMinY + 1 && y < rawMaxY - 1)
      .sort((a, b) => a - b);
    const nextGains = computeZoneGainsForTargetShare(
      zTransform.bands,
      zoneIdx,
      targetPct
    );
    onChangeCustomConfig({ breakpointsNm: bps, zoneGains: nextGains });
  };

  const handleCompressCore = () => {
    if (!polygons || polygons.length === 0) return;
    const preset = buildCompressedSubstrateConfig(
      polygons,
      rawMinY,
      rawMaxY,
      estimatedWaferWidth,
      18
    );
    if (!preset) return;
    onChangeCustomConfig(preset);
    if (mode !== 'custom') onChangeMode('custom');
  };

  const handleSnapInterfaces = () => {
    if (!polygons || polygons.length === 0) return;
    const preset = buildLayerInterfaceZConfig(
      polygons,
      rawMinY,
      rawMaxY,
      estimatedWaferWidth,
      10
    );
    if (!preset) return;
    onChangeCustomConfig(preset);
    if (mode !== 'custom') onChangeMode('custom');
  };

  const handleRemoveBreakpoint = (bpIdx: number) => {
    const bps = [...customConfig.breakpointsNm]
      .filter((y) => y > rawMinY + 1 && y < rawMaxY - 1)
      .sort((a, b) => a - b);
    if (bpIdx < 0 || bpIdx >= bps.length) return;
    const gains =
      customConfig.zoneGains.length === bps.length + 1
        ? [...customConfig.zoneGains]
        : new Array(bps.length + 1).fill(1);
    const mergedGain = Math.sqrt(gains[bpIdx] * gains[bpIdx + 1]);
    bps.splice(bpIdx, 1);
    gains.splice(bpIdx, 2, Math.round(mergedGain * 1000) / 1000);
    onChangeCustomConfig({ breakpointsNm: bps, zoneGains: gains });
  };

  const handleSplitTallestZone = () => {
    const bps = [...customConfig.breakpointsNm]
      .filter((y) => y > rawMinY + 1 && y < rawMaxY - 1)
      .sort((a, b) => a - b);
    const gains =
      customConfig.zoneGains.length === bps.length + 1
        ? [...customConfig.zoneGains]
        : new Array(bps.length + 1).fill(1);

    const boundaries = [rawMinY, ...bps, rawMaxY];
    let tallestIdx = 0;
    let tallestSpan = -1;
    for (let i = 0; i < boundaries.length - 1; i++) {
      const sp = boundaries[i + 1] - boundaries[i];
      if (sp > tallestSpan) {
        tallestSpan = sp;
        tallestIdx = i;
      }
    }
    if (tallestSpan < 20) return;

    // Default first split near 90% height on thick substrates, otherwise midpoint
    const newBp =
      bps.length === 0 && worldSpan > 5000
        ? Math.round(rawMinY + tallestSpan * 0.9)
        : Math.round((boundaries[tallestIdx] + boundaries[tallestIdx + 1]) * 0.5);

    const nextBps = [...bps, newBp].sort((a, b) => a - b);
    const baseGain = gains[tallestIdx] ?? 1;
    const nextGains = [...gains];
    // Give upper split slightly higher gain when splitting substrate for the first time
    if (bps.length === 0) {
      nextGains.splice(tallestIdx, 1, Math.max(0.05, baseGain * 0.25), Math.max(1, baseGain * 5));
    } else {
      nextGains.splice(tallestIdx, 1, baseGain, baseGain);
    }

    onChangeCustomConfig({ breakpointsNm: nextBps, zoneGains: nextGains });
  };

  const popoverContent = (
    <div
      ref={popoverRef}
      data-piecewise-z-popover="true"
      style={portalStyle}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      className="z-[80] flex flex-col bg-slate-900/98 backdrop-blur-md border border-slate-700 rounded-xl shadow-2xl p-3 text-xs text-slate-200 gap-2.5 overflow-hidden overscroll-contain"
    >
      {/* Header */}
      <div className="shrink-0 flex items-center justify-between gap-2">
        <div>
          <h4 className="font-semibold text-slate-100 text-xs">Piecewise Z-Axis Scaling</h4>
          <p className="text-[10px] text-slate-400">
            Compress thick substrates while keeping thin films legible
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded text-slate-400 hover:text-slate-50 hover:bg-slate-800 transition-colors"
          title="Close"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Mode Switcher */}
      <div className="shrink-0 grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-slate-950 border border-slate-800">
        {(['linear', 'auto', 'custom'] as PiecewiseZMode[]).map((m) => {
          const active = mode === m;
          const label = m === 'linear' ? 'Linear (1:1)' : m === 'auto' ? 'Auto' : 'Custom Zones';
          return (
            <button
              key={m}
              type="button"
              onClick={() => onChangeMode(m)}
              className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors ${
                active
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pr-0.5 space-y-2.5">
      {/* Linear Mode Content */}
      {mode === 'linear' && (
        <div className="rounded-lg bg-slate-950/70 border border-slate-800/90 p-2.5 space-y-2">
          <p className="text-[11px] text-slate-400 leading-relaxed">
            True 1:1 vertical coordinate mapping across the entire{' '}
            <span className="font-mono text-slate-200">
              {formatThickness(worldSpan, thicknessUnit)}
            </span>{' '}
            stack height.
          </p>
          {autoPreviewTransform.isActive && (
            <button
              type="button"
              onClick={() => onChangeMode('auto')}
              className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-200 text-[11px] font-medium transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>
                Enable Auto Piecewise ({autoPreviewTransform.bands.length} scale bands detected)
              </span>
            </button>
          )}
        </div>
      )}

      {/* Auto Mode Content */}
      {mode === 'auto' && (
        <div className="space-y-2.5">
          <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-300 font-medium">Scale Compression</span>
              <span className="font-mono text-cyan-300 font-semibold">
                {Math.round(autoCompression * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={autoCompression}
              onChange={(e) => onChangeAutoCompression(parseFloat(e.target.value))}
              className="w-full accent-cyan-400 cursor-pointer h-1.5 bg-slate-800 rounded-lg"
            />
            <div className="flex justify-between text-[9.5px] text-slate-500">
              <span>Linear (0%)</span>
              <span>Balanced (75%)</span>
              <span>Max Balance (100%)</span>
            </div>
          </div>

          {zTransform.isActive ? (
            <div className="space-y-1">
              {bandsTopToBottom.map((band) => {
                const isExpanded = band.localGain > 1.15;
                const isCompressed = band.localGain < 0.85;
                const bandMats = materialsByBandId.get(band.id) || [];
                return (
                  <div
                    key={band.id}
                    onMouseEnter={() => onHoverZone?.(band.index)}
                    onMouseLeave={() => onHoverZone?.(null)}
                    className="flex flex-col gap-1 px-2 py-1.5 rounded-lg bg-slate-950/80 border border-slate-800/90 hover:border-cyan-500/40 text-[10.5px] transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono text-slate-200 truncate">
                          {formatThickness(band.worldSpan, thicknessUnit)}
                        </div>
                        <div className="text-[9.5px] font-mono text-slate-500 truncate">
                          Z: {(band.yMin / 1000).toFixed(2)}–{(band.yMax / 1000).toFixed(2)} µm
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 font-mono">
                        <span className="text-[10px] text-slate-400">
                          {Math.round(band.visualPct)}%
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${
                            isExpanded
                              ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
                              : isCompressed
                              ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                              : 'bg-slate-800 border-slate-700 text-slate-300'
                          }`}
                        >
                          {formatLocalGain(band.localGain)}
                        </span>
                      </div>
                    </div>
                    {bandMats.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        {bandMats.map((mat) => (
                          <span
                            key={mat.id}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-[9.5px] text-slate-300"
                          >
                            <span
                              className="w-2 h-2 rounded-xs shrink-0"
                              style={{ backgroundColor: mat.color }}
                            />
                            <span className="truncate max-w-[96px]">{mat.name}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-2 text-[10.5px] text-slate-400">
              All layers span a single order of magnitude — linear 1:1 scaling is active. Use{' '}
              <button
                type="button"
                onClick={onSeedCustomFromAuto}
                className="text-sky-400 hover:underline font-medium"
              >
                Custom Zones
              </button>{' '}
              to manually magnify any region.
            </div>
          )}

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={handleCompressCore}
              disabled={!polygons || polygons.length === 0}
              className="flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/30 border border-cyan-500/45 text-cyan-200 text-[11px] font-medium transition-colors disabled:opacity-40"
              title="Cap the thick wafer core to ~18% height and expand all thin films"
            >
              <Minimize2 className="w-3 h-3 shrink-0" />
              <span>Compress Core</span>
            </button>
            <button
              type="button"
              onClick={onSeedCustomFromAuto}
              className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-medium transition-colors"
            >
              Edit Custom →
            </button>
          </div>
        </div>
      )}

      {/* Custom Mode Content */}
      {mode === 'custom' && (
        <div className="space-y-2">
          {/* Edit Mode Toggle */}
          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-950/90 border border-slate-800">
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-slate-200">
                {isCustomEditing ? 'Custom Z Editing Active' : 'Custom Z Editing Off'}
              </div>
              <div className="text-[9.5px] text-slate-400">
                {isCustomEditing
                  ? 'Canvas Custom Z bar & break tools visible'
                  : 'Toggle editing to modify zones & show canvas bar'}
              </div>
            </div>
            {onToggleCustomEditing && (
              <button
                type="button"
                onClick={onToggleCustomEditing}
                aria-pressed={isCustomEditing}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[10.5px] font-semibold shrink-0 transition-colors ${
                  isCustomEditing
                    ? 'bg-amber-500/20 hover:bg-amber-500/30 border-amber-400/70 text-amber-200'
                    : 'bg-sky-600 hover:bg-sky-500 border-sky-500 text-white shadow-sm'
                }`}
                title={
                  isCustomEditing
                    ? 'Stop editing custom Z zones and hide the canvas Custom Z window'
                    : 'Allow editing custom Z zones and show the canvas Custom Z window'
                }
              >
                {isCustomEditing ? (
                  <>
                    <Check className="w-3 h-3" />
                    <span>Stop Editing</span>
                  </>
                ) : (
                  <>
                    <Pencil className="w-3 h-3" />
                    <span>Allow Editing</span>
                  </>
                )}
              </button>
            )}
          </div>

          {isCustomEditing && onChangeCanvasToolMode && (
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const next = canvasToolMode === 'select-zone' ? 'none' : 'select-zone';
                  onChangeCanvasToolMode(next);
                  if (next !== 'none') onClose();
                }}
                aria-pressed={canvasToolMode === 'select-zone'}
                className={`flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg border text-[10.5px] font-medium transition-colors ${
                  canvasToolMode === 'select-zone'
                    ? 'bg-cyan-500/20 border-cyan-400/70 text-cyan-200'
                    : 'bg-slate-950 hover:bg-slate-800 border-slate-700 text-slate-200'
                }`}
                title="Click or hover directly on the cross-section canvas to pick & inspect a Z zone"
              >
                <MousePointerClick className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                <span>Pick Zone on Canvas</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = canvasToolMode === 'insert-break' ? 'none' : 'insert-break';
                  onChangeCanvasToolMode(next);
                  if (next !== 'none') onClose();
                }}
                aria-pressed={canvasToolMode === 'insert-break'}
                className={`flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg border text-[10.5px] font-medium transition-colors ${
                  canvasToolMode === 'insert-break'
                    ? 'bg-sky-500/20 border-sky-400/70 text-sky-200'
                    : 'bg-slate-950 hover:bg-slate-800 border-slate-700 text-slate-200'
                }`}
                title="Click directly on the cross-section canvas to insert a horizontal Z break line"
              >
                <SplitSquareVertical className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span>Insert Break Line</span>
              </button>
            </div>
          )}

          {/* Share % vs Weight × Toggle + Quick Ultra-Thin Presets */}
          <div className="space-y-1.5">
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={handleCompressCore}
                disabled={!polygons || polygons.length === 0}
                className="flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/30 border border-cyan-500/45 text-cyan-200 text-[10.5px] font-medium transition-colors disabled:opacity-40"
                title="Bracket the thickest bulk wafer core to ~18% height and expand thin front/back films"
              >
                <Minimize2 className="w-3 h-3 shrink-0" />
                <span>Compress Core</span>
              </button>
              <button
                type="button"
                onClick={handleSnapInterfaces}
                disabled={!polygons || polygons.length === 0}
                className="flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-sky-600/15 hover:bg-sky-600/25 border border-sky-500/40 text-sky-200 text-[10.5px] font-medium transition-colors disabled:opacity-40"
                title="Snap breakpoints directly onto material layer interfaces (great for 10–50 nm films)"
              >
                <Layers className="w-3 h-3 shrink-0" />
                <span>Snap Interfaces</span>
              </button>
            </div>

            {isCustomEditing && (
              <div className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-slate-950/75 border border-slate-800/90 text-[10px]">
                <span className="text-slate-400">Adjust zones by:</span>
                <div className="inline-flex p-0.5 rounded-md bg-slate-900 border border-slate-800">
                  <button
                    type="button"
                    onClick={() => setCustomControlMode('share')}
                    className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors ${
                      customControlMode === 'share'
                        ? 'bg-cyan-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                    title="Set exact percentage of canvas height per zone"
                  >
                    Share %
                  </button>
                  <button
                    type="button"
                    onClick={() => setCustomControlMode('gain')}
                    className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors ${
                      customControlMode === 'gain'
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                    title="Set relative Z magnification multiplier (up to 1,000,000×)"
                  >
                    Weight ×
                  </button>
                </div>
              </div>
            )}
          </div>

          <div
            className="space-y-1.5"
            onMouseLeave={() => onHoverZone?.(null)}
          >
            {bandsTopToBottom.map((band, renderIdx) => {
              const zoneIdx = band.index;
              const userGain = band.userGain ?? 1;
              // Breakpoint immediately BELOW this band (between zoneIdx-1 and zoneIdx)
              const lowerBpIdx = zoneIdx - 1;
              const isSelected = isCustomEditing && selectedZoneIdx === zoneIdx;
              const isHovered = hoveredZoneIdx === zoneIdx;
              const bandMats = materialsByBandId.get(band.id) || [];
              return (
                <React.Fragment key={band.id}>
                  <div
                    onMouseEnter={() => onHoverZone?.(zoneIdx)}
                    onClick={() => {
                      if (!isCustomEditing) return;
                      onSelectZone?.(isSelected ? null : zoneIdx);
                    }}
                    className={`rounded-lg border p-2 space-y-1.5 transition-colors ${
                      isCustomEditing ? 'cursor-pointer' : ''
                    } ${
                      isSelected
                        ? 'bg-cyan-950/35 border-cyan-400/75 shadow-[0_0_0_1px_rgba(34,211,238,0.25)]'
                        : isHovered
                        ? 'bg-slate-900 border-sky-500/60'
                        : 'bg-slate-950/85 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[10.5px]">
                      <div className="min-w-0 flex items-center gap-1.5">
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            isSelected
                              ? 'bg-cyan-400'
                              : isHovered
                              ? 'bg-sky-400'
                              : 'bg-slate-600'
                          }`}
                        />
                        <span className="font-semibold text-slate-200">
                          Zone {zoneIdx + 1}
                        </span>
                        <span className="font-mono text-slate-400">
                          ({formatThickness(band.worldSpan, thicknessUnit)})
                        </span>
                      </div>
                      <span className="font-mono text-[10px] text-cyan-300 shrink-0">
                        {Math.round(band.visualPct)}% · {formatLocalGain(band.localGain)}
                      </span>
                    </div>

                    {/* Impacted Materials in this Zone */}
                    {bandMats.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        {bandMats.map((mat) => (
                          <span
                            key={mat.id}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-900/90 border border-slate-800 text-[9.5px] text-slate-300"
                          >
                            <span
                              className="w-2 h-2 rounded-xs shrink-0"
                              style={{ backgroundColor: mat.color }}
                            />
                            <span className="truncate max-w-[92px]">{mat.name}</span>
                          </span>
                        ))}
                      </div>
                    )}

                    {isCustomEditing && zTransform.bands.length > 1 && (
                      customControlMode === 'share' ? (
                        <div
                          className="flex items-center justify-between gap-2"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <span className="text-[10px] text-slate-400">Share (%):</span>
                          <div className="flex items-center gap-1">
                            {[5, 15, 25, 40].map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => handleUpdateZoneShare(zoneIdx, preset)}
                                className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono border transition-colors ${
                                  Math.abs(band.visualPct - preset) < 0.75
                                    ? 'bg-cyan-600/35 border-cyan-400 text-cyan-200'
                                    : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-50'
                                }`}
                              >
                                {preset}%
                              </button>
                            ))}
                            <BufferedNumberInput
                              value={band.visualPct}
                              min={1}
                              max={96}
                              decimals={1}
                              ariaLabel={`Zone ${zoneIdx + 1} viewport share percent`}
                              onCommit={(v) => handleUpdateZoneShare(zoneIdx, v)}
                              className="w-12 px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-50 font-mono text-[10.5px] text-right focus:outline-none focus:border-cyan-400"
                            />
                          </div>
                        </div>
                      ) : (
                        <div
                          className="flex items-center justify-between gap-2"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <span className="text-[10px] text-slate-400">Weight (×):</span>
                          <div className="flex items-center gap-1">
                            {[
                              { label: '0.1×', value: 0.1 },
                              { label: '1×', value: 1 },
                              { label: '100×', value: 100 },
                              { label: '10k×', value: 10000 },
                            ].map((preset) => (
                              <button
                                key={preset.value}
                                type="button"
                                onClick={() => handleUpdateZoneGain(zoneIdx, preset.value)}
                                className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono border transition-colors ${
                                  Math.abs(userGain - preset.value) < 1e-4
                                    ? 'bg-sky-600/30 border-sky-500 text-sky-200'
                                    : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-50'
                                }`}
                              >
                                {preset.label}
                              </button>
                            ))}
                            <BufferedNumberInput
                              value={userGain}
                              min={MIN_CUSTOM_Z_GAIN}
                              max={MAX_CUSTOM_Z_GAIN}
                              decimals={3}
                              ariaLabel={`Zone ${zoneIdx + 1} weight`}
                              onCommit={(v) => handleUpdateZoneGain(zoneIdx, v)}
                              className="w-16 px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-50 font-mono text-[10.5px] text-right focus:outline-none focus:border-sky-500"
                            />
                          </div>
                        </div>
                      )
                    )}
                  </div>

                  {lowerBpIdx >= 0 && renderIdx < bandsTopToBottom.length - 1 && (
                    <div className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-slate-800/50 border border-dashed border-slate-700 text-[10px]">
                      <span className="text-sky-300 font-medium shrink-0">
                        Break Z (µm):
                      </span>
                      {isCustomEditing ? (
                        <div className="flex items-center gap-1.5">
                          <BufferedNumberInput
                            value={band.yMin / 1000}
                            min={(rawMinY + 5) / 1000}
                            max={(rawMaxY - 5) / 1000}
                            decimals={3}
                            ariaLabel={`Breakpoint ${lowerBpIdx + 1} in microns`}
                            onCommit={(v) => handleUpdateBreakpointUm(lowerBpIdx, v)}
                            className="w-20 px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700 text-slate-50 font-mono text-[10.5px] text-right focus:outline-none focus:border-sky-500"
                          />
                          <button
                            type="button"
                            onClick={() => handleRemoveBreakpoint(lowerBpIdx)}
                            className="p-0.5 rounded text-slate-400 hover:text-rose-300 hover:bg-slate-800 transition-colors"
                            title="Remove breakpoint (merge zones)"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <span className="font-mono text-slate-300">
                          {(band.yMin / 1000).toFixed(3)} µm
                        </span>
                      )}
                    </div>
                  )}
                </React.Fragment>
              );
            })}
          </div>

          {isCustomEditing && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleSplitTallestZone}
                className="flex-1 flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/40 text-sky-200 text-[11px] font-medium transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Split Zone</span>
              </button>
              <button
                type="button"
                onClick={onSeedCustomFromAuto}
                className="flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-slate-50 text-[11px] font-medium transition-colors"
                title="Reset breakpoints from Auto decade detection"
              >
                <Sparkles className="w-3 h-3" />
                <span>Auto-Detect</span>
              </button>
            </div>
          )}
        </div>
      )}
      </div>
    </div>
  );

  return (
    <>
      <span ref={markerRef} className="hidden" aria-hidden="true" />
      {typeof document !== 'undefined'
        ? createPortal(popoverContent, document.body)
        : popoverContent}
    </>
  );
};
