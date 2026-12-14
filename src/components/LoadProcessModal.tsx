/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ProcessFlow,
  ProcessProject,
  ProcessStepType,
} from '../types/microfab';
import { simulateCrossSection, buildRenderPolygons } from '../lib/simulationEngine';
import { getMaterialById } from '../lib/materials';
import {
  describeProcessStep,
  summarizeFlowForPreview,
} from '../lib/flowImportUtils';
import { formatByteSize } from '../lib/processExportUtils';
import { buildSimulationProjectContext, getSubstrateRoleLabel } from '../lib/projectUtils';
import { ThicknessUnit, formatThickness } from '../lib/units';
import { computePiecewiseZTransform } from '../lib/piecewiseZScale';
import { SvgPatterns } from './SvgPatterns';
import {
  X,
  FolderInput,
  Upload,
  Check,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Layers,
  FileJson,
  Eye,
} from 'lucide-react';

interface LoadProcessModalProps {
  previewFlow: ProcessFlow | null;
  previewProject?: ProcessProject | null;
  sourceFilename?: string;
  fileSizeBytes?: number;
  loadError?: string | null;
  thicknessUnit: ThicknessUnit;
  renderMode?: 'hatch' | 'solid';
  showOutlines?: boolean;
  onSelectFile: (file: File) => void;
  onConfirmLoad: (flow: ProcessFlow, filename?: string) => void;
  onConfirmLoadProject?: (project: ProcessProject, filename?: string) => void;
  onClose: () => void;
}

const STEP_TYPE_LABEL: Record<ProcessStepType, string> = {
  substrate: 'Sub',
  deposition: 'Dep',
  lithography: 'Litho',
  etch: 'Etch',
  strip: 'Strip',
  liftoff: 'Lift-off',
  cmp: 'CMP',
  anneal: 'Anneal',
  bonding: 'Bond',
  dicing: 'Dice',
  'edge-trim': 'Trim',
  'tape-frame': 'Tape',
};

const STEP_TYPE_DOT: Record<ProcessStepType, string> = {
  substrate: 'bg-slate-400',
  deposition: 'bg-emerald-400',
  lithography: 'bg-sky-400',
  etch: 'bg-rose-400',
  strip: 'bg-amber-400',
  liftoff: 'bg-fuchsia-400',
  cmp: 'bg-teal-400',
  anneal: 'bg-orange-400',
  bonding: 'bg-indigo-400',
  dicing: 'bg-slate-300',
  'edge-trim': 'bg-lime-400',
  'tape-frame': 'bg-cyan-400',
};

export const LoadProcessModal: React.FC<LoadProcessModalProps> = ({
  previewFlow,
  previewProject = null,
  sourceFilename,
  fileSizeBytes,
  loadError,
  thicknessUnit,
  renderMode = 'hatch',
  showOutlines = true,
  onSelectFile,
  onConfirmLoad,
  onConfirmLoadProject,
  onClose,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const [inspectedStepIndex, setInspectedStepIndex] = useState<number>(-1);
  const [selectedSubstrateId, setSelectedSubstrateId] = useState<string>('');

  useEffect(() => {
    if (previewProject && previewProject.substrates.length > 0) {
      setSelectedSubstrateId(
        previewProject.activeSubstrateId || previewProject.substrates[0].id
      );
    } else {
      setSelectedSubstrateId('');
    }
  }, [previewProject]);

  const activePreviewFlow = useMemo(() => {
    if (previewProject && previewProject.substrates.length > 0) {
      return (
        previewProject.substrates.find((s) => s.id === selectedSubstrateId)?.flow ||
        previewProject.substrates[0].flow
      );
    }
    return previewFlow;
  }, [previewProject, selectedSubstrateId, previewFlow]);

  const previewProjectContext = useMemo(
    () => (previewProject ? buildSimulationProjectContext(previewProject) : undefined),
    [previewProject]
  );

  // Default to the final enabled step whenever a new activePreviewFlow arrives
  useEffect(() => {
    if (!activePreviewFlow) {
      setInspectedStepIndex(-1);
      return;
    }
    let lastEnabled = -1;
    activePreviewFlow.steps.forEach((step, idx) => {
      if (step.enabled !== false) {
        lastEnabled = idx;
      }
    });
    setInspectedStepIndex(
      lastEnabled >= 0 ? lastEnabled : activePreviewFlow.steps.length - 1
    );
  }, [activePreviewFlow]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const flowSummary = useMemo(
    () =>
      activePreviewFlow
        ? summarizeFlowForPreview(activePreviewFlow, previewProjectContext)
        : null,
    [activePreviewFlow, previewProjectContext]
  );

  const previewRender = useMemo(() => {
    if (!activePreviewFlow) return null;
    const clampedRawIdx = Math.max(
      -1,
      Math.min(activePreviewFlow.steps.length - 1, inspectedStepIndex)
    );
    let enabledUpToRaw = 0;
    for (let i = 0; i <= clampedRawIdx; i++) {
      if (activePreviewFlow.steps[i]?.enabled !== false) {
        enabledUpToRaw++;
      }
    }
    const simIdx = clampedRawIdx < 0 ? -1 : enabledUpToRaw - 1;
    const mesh = simulateCrossSection(
      activePreviewFlow,
      simIdx,
      previewProjectContext
    );
    const polygons = buildRenderPolygons(mesh, activePreviewFlow.materials);
    return { mesh, polygons, stepIndex: clampedRawIdx };
  }, [activePreviewFlow, inspectedStepIndex, previewProjectContext]);

  const gdsStats = useMemo(() => {
    if (!activePreviewFlow?.gdsLayout) return null;
    const shapes = activePreviewFlow.gdsLayout.shapes?.length || 0;
    const layers = activePreviewFlow.gdsLayout.layers?.length || 0;
    if (shapes === 0 && layers === 0) return null;
    return { shapes, layers };
  }, [activePreviewFlow]);

  const blockMap = useMemo(() => {
    const map = new Map<string, string>();
    (activePreviewFlow?.blocks || []).forEach((b) => {
      map.set(b.id, b.name);
    });
    return map;
  }, [activePreviewFlow]);

  const zScalingSummary = useMemo(() => {
    const zs = activePreviewFlow?.zScaling;
    if (!zs) return null;
    const parts: string[] = [];
    if (zs.zAspect1to1) {
      parts.push('1:1 Aspect');
    } else if (typeof zs.zScale === 'number') {
      const zLbl = Number.isInteger(zs.zScale)
        ? zs.zScale.toString()
        : zs.zScale.toFixed(1);
      parts.push(`${zLbl}× Z`);
    }
    if (zs.lockSharedYScale) {
      parts.push('Shared Y');
    }
    if (zs.piecewiseMode === 'auto') {
      const pct = Math.round((zs.autoCompression ?? 0.75) * 100);
      parts.push(`Piecewise Auto (${pct}%)`);
    } else if (zs.piecewiseMode === 'custom') {
      const zones = (zs.customZConfig?.breakpointsNm.length ?? 0) + 1;
      parts.push(`Piecewise Custom (${zones} zone${zones === 1 ? '' : 's'})`);
    } else if (zs.piecewiseMode === 'linear') {
      parts.push('Linear Z');
    }
    return parts.length > 0 ? parts.join(' · ') : null;
  }, [activePreviewFlow]);

  const inspectedStep =
    activePreviewFlow && inspectedStepIndex >= 0
      ? activePreviewFlow.steps[inspectedStepIndex]
      : null;

  const renderCrossSectionSvg = () => {
    if (!activePreviewFlow || !previewRender) return null;

    const vbW = 760;
    const vbH = 260;
    const padX = 24;
    const padY = 16;
    const availW = vbW - padX * 2;
    const availH = vbH - padY * 2;
    const waferWidth = activePreviewFlow.substrateWidth || 10000;

    let fMinX = 0;
    let fMaxX = waferWidth;
    let fMinY = previewRender.mesh.minY ?? 0;
    let fMaxY = Math.max(previewRender.mesh.maxY ?? 3000, 2200);
    for (const poly of previewRender.polygons) {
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

    const zs = activePreviewFlow.zScaling;
    const zTransform = computePiecewiseZTransform({
      mode: zs?.piecewiseMode || 'linear',
      polygons: previewRender.polygons,
      rawMinY: fMinY,
      rawMaxY: fMaxY,
      waferWidth,
      autoCompression: zs?.autoCompression ?? 0.75,
      customConfig: zs?.customZConfig,
    });

    const spanX = Math.max(100, fMaxX - fMinX);
    const spanY = Math.max(300, fMaxY - fMinY);
    const rawSx = availW / spanX;
    const rawSy = zs?.zAspect1to1
      ? rawSx
      : ((availH * 0.68) / spanY) * ((zs?.zScale ?? 2.0) / 2.0);
    const rawWaferH = spanY * rawSy;
    const fitFactor = rawWaferH > availH ? availH / rawWaferH : 1;
    const sx = rawSx * fitFactor;
    const sy = rawSy * fitFactor;
    const offsetX = (vbW - spanX * sx) / 2 - fMinX * sx;
    const baseY = vbH / 2 + (spanY * sy) / 2;

    const toSvg = (x: number, y: number) => ({
      x: offsetX + x * sx,
      y: baseY - (zTransform.mapY(y) - fMinY) * sy,
    });

    const buildPath = (pts: { x: number; y: number }[]) => {
      if (pts.length < 3) return '';
      const first = toSvg(pts[0].x, pts[0].y);
      let d = `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
      for (let i = 1; i < pts.length; i++) {
        const pt = toSvg(pts[i].x, pts[i].y);
        d += ` L ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
      }
      return `${d} Z`;
    };

    const datumLeft = toSvg(fMinX, fMinY);
    const datumRight = toSvg(fMaxX, fMinY);

    return (
      <svg
        viewBox={`0 0 ${vbW} ${vbH}`}
        className="w-full h-full block select-none"
        preserveAspectRatio="xMidYMid meet"
      >
        <SvgPatterns materials={activePreviewFlow.materials} idPrefix="load-prev-" />
        <g>
          {previewRender.polygons.map((poly) => {
            const mat = getMaterialById(activePreviewFlow.materials, poly.materialId);
            const d = buildPath(poly.points);
            if (!d) return null;
            return (
              <path
                key={poly.id}
                d={d}
                fill={
                  renderMode === 'hatch'
                    ? `url(#load-prev-mat-fill-${mat.id})`
                    : mat.color
                }
                stroke={showOutlines ? mat.strokeColor || '#1e293b' : 'none'}
                strokeWidth={showOutlines ? '0.85' : '0'}
                strokeLinejoin="round"
              />
            );
          })}
          <line
            x1={datumLeft.x}
            y1={datumLeft.y}
            x2={datumRight.x}
            y2={datumRight.y}
            stroke="#38bdf8"
            strokeOpacity={0.35}
            strokeWidth="1"
            strokeDasharray="3 3"
          />
        </g>
      </svg>
    );
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onSelectFile(file);
    }
    e.target.value = '';
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-md p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="relative flex flex-col w-full max-w-5xl h-[100dvh] sm:h-[90vh] sm:max-h-[820px] bg-slate-950 border-0 sm:border sm:border-slate-800 rounded-none sm:rounded-2xl shadow-2xl overflow-hidden text-slate-100"
        onDragOver={(e) => {
          e.preventDefault();
          setIsDraggingFile(true);
        }}
        onDragLeave={() => setIsDraggingFile(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDraggingFile(false);
          const file = e.dataTransfer.files?.[0];
          if (file) onSelectFile(file);
        }}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          onChange={handleFileChange}
          className="hidden"
        />

        {/* Header */}
        <div className="px-4 py-3 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-500/40 flex items-center justify-center text-sky-400 shrink-0">
              <FolderInput className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-50 tracking-tight truncate">
                Load Process — Preview
              </h2>
              <p className="text-[11px] text-slate-400 truncate font-mono tabular-nums">
                {sourceFilename || 'Select a MicroFlow .json file'}
                {typeof fileSizeBytes === 'number' && fileSizeBytes > 0
                  ? ` · ${formatByteSize(fileSizeBytes)}`
                  : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-medium text-slate-200 transition-colors"
            >
              <Upload className="w-3.5 h-3.5 text-sky-400" />
              <span>Choose File</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-slate-50 transition-colors"
              title="Close (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Drag-and-drop highlight overlay */}
        {isDraggingFile && (
          <div className="absolute inset-0 z-30 bg-sky-950/75 border-2 border-dashed border-sky-400 flex items-center justify-center pointer-events-none">
            <div className="px-5 py-3 rounded-xl bg-slate-900 border border-sky-500/60 text-sm font-semibold text-sky-200 shadow-2xl">
              Drop .json file to preview process
            </div>
          </div>
        )}

        {/* Validation Error Banner */}
        {loadError && (
          <div className="px-4 py-2.5 bg-rose-950/60 border-b border-rose-500/40 text-rose-200 text-xs flex items-center gap-2 shrink-0">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span className="leading-snug">{loadError}</span>
          </div>
        )}

        {/* Main Content */}
        {!activePreviewFlow ? (
          <div className="flex-1 flex items-center justify-center p-6">
            <div
              onClick={() => fileInputRef.current?.click()}
              className="w-full max-w-lg border-2 border-dashed border-slate-700 hover:border-sky-500/60 rounded-2xl p-8 text-center bg-slate-900/50 hover:bg-slate-900/80 cursor-pointer transition-colors"
            >
              <div className="w-11 h-11 rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-400 flex items-center justify-center mx-auto mb-3">
                <FileJson className="w-5 h-5" />
              </div>
              <p className="text-sm font-semibold text-slate-50">
                Choose or drop a MicroFlow <span className="font-mono text-sky-300">.json</span> file
              </p>
              <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                A complete preview of the process steps, substrate stack, and simulated cross-section will appear here before replacing your workspace.
              </p>
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            {previewProject && previewProject.substrates.length > 1 && (
              <div className="px-3.5 py-2 bg-slate-900/90 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-indigo-300 shrink-0">
                    Multi-Wafer Project ({previewProject.substrates.length})
                  </span>
                  <span className="text-xs font-semibold text-slate-100 truncate">
                    {previewProject.title}
                  </span>
                </div>
                <div className="flex items-center gap-1 overflow-x-auto">
                  {previewProject.substrates.map((sub) => {
                    const isSubActive = sub.id === activePreviewFlow.id || sub.id === selectedSubstrateId;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => setSelectedSubstrateId(sub.id)}
                        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                          isSubActive
                            ? 'bg-indigo-600/25 border-indigo-400/70 text-indigo-100'
                            : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                        }`}
                      >
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: sub.color || '#38bdf8' }}
                        />
                        <span>{sub.name}</span>
                        <span className="text-[9.5px] font-mono text-slate-400">
                          ({getSubstrateRoleLabel(sub.role)} · {sub.flow.steps.length})
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
            {/* LEFT COLUMN: Process Metadata & Step List */}
            <div className="lg:w-[44%] flex flex-col min-h-0 border-b lg:border-b-0 lg:border-r border-slate-800 overflow-hidden">
              {/* Summary Header */}
              <div className="p-3.5 bg-slate-900/60 border-b border-slate-800 space-y-2.5 shrink-0">
                <div>
                  <h3 className="text-sm font-bold text-slate-50 leading-snug">
                    {activePreviewFlow.title}
                  </h3>
                  {activePreviewFlow.description && activePreviewFlow.description.trim() && (
                    <p className="text-[11.5px] text-slate-300 mt-1 leading-relaxed whitespace-pre-line line-clamp-3">
                      {activePreviewFlow.description}
                    </p>
                  )}
                </div>

                {flowSummary && (
                  <div className="grid grid-cols-2 gap-x-3 gap-y-2 pt-2 border-t border-slate-800/80 text-[11px]">
                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-500">
                        Starting Substrate
                      </div>
                      <div className="text-slate-200 font-medium mt-0.5 truncate" title={flowSummary.substrateSummary}>
                        {flowSummary.substrateSummary}
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-500">
                        Wafer &amp; Stack Span
                      </div>
                      <div className="text-slate-200 font-mono tabular-nums mt-0.5">
                        {formatThickness(flowSummary.waferWidthNm, thicknessUnit)} wide ·{' '}
                        {formatThickness(flowSummary.finalHeightNm, thicknessUnit)} tall
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-500">
                        Steps ({flowSummary.enabledStepCount}/{flowSummary.stepCount} active)
                      </div>
                      <div className="text-slate-200 font-mono tabular-nums mt-0.5 truncate">
                        {Object.entries(flowSummary.typeCounts)
                          .filter(([, count]) => (count ?? 0) > 0)
                          .map(
                            ([type, count]) =>
                              `${count} ${STEP_TYPE_LABEL[type as ProcessStepType] || type}`
                          )
                          .join(' · ') || 'No process steps'}
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-500">
                        Masks, Modules &amp; GDS
                      </div>
                      <div className="text-slate-200 font-mono tabular-nums mt-0.5 truncate">
                        {flowSummary.maskCount} mask{flowSummary.maskCount === 1 ? '' : 's'}
                        {flowSummary.blockCount > 0 ? ` · ${flowSummary.blockCount} mod` : ''}
                        {flowSummary.variableCount > 0 ? ` · ${flowSummary.variableCount} var` : ''}
                        {gdsStats ? ` · ${gdsStats.shapes} GDS` : ''}
                      </div>
                    </div>

                    {zScalingSummary && (
                      <div className="col-span-2">
                        <div className="text-[10px] uppercase tracking-wider text-slate-500">
                          Saved Z-Scaling View
                        </div>
                        <div className="text-sky-300 font-mono tabular-nums mt-0.5 truncate">
                          {zScalingSummary}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Step Sequence Checklist */}
              <div className="px-3.5 py-2 bg-slate-900/30 border-b border-slate-800 flex items-center justify-between text-[11px] shrink-0">
                <span className="font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-sky-400" />
                  <span>Process Sequence</span>
                </span>
                <span className="text-slate-500 text-[10.5px]">
                  Click a step to inspect cross-section
                </span>
              </div>

              <div className="flex-1 overflow-y-auto p-2 space-y-1">
                {/* Substrate Row */}
                <button
                  type="button"
                  onClick={() => setInspectedStepIndex(-1)}
                  className={`w-full text-left px-2.5 py-2 rounded-lg border transition-colors flex items-center justify-between gap-2 ${
                    inspectedStepIndex === -1
                      ? 'bg-sky-950/45 border-sky-500/60 text-slate-50'
                      : 'bg-slate-900/40 border-slate-800/80 text-slate-300 hover:bg-slate-900 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-5 text-[10.5px] font-mono tabular-nums text-slate-500 shrink-0">
                      00
                    </span>
                    <span className="w-2 h-2 rounded-full bg-slate-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">
                        Starting Substrate
                      </div>
                      <div className="text-[10.5px] text-slate-400 truncate">
                        {flowSummary?.substrateSummary}
                      </div>
                    </div>
                  </div>
                  {inspectedStepIndex === -1 && (
                    <Eye className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  )}
                </button>

                {activePreviewFlow.steps.map((step, idx) => {
                  const isSelected = inspectedStepIndex === idx;
                  const isDisabled = step.enabled === false;
                  const moduleName = step.blockId ? blockMap.get(step.blockId) : undefined;
                  return (
                    <button
                      key={step.id || `step_${idx}`}
                      type="button"
                      onClick={() => setInspectedStepIndex(idx)}
                      className={`w-full text-left px-2.5 py-2 rounded-lg border transition-colors flex items-center justify-between gap-2 ${
                        isSelected
                          ? 'bg-sky-950/45 border-sky-500/60 text-slate-50'
                          : isDisabled
                          ? 'bg-slate-950/40 border-slate-800/50 text-slate-500 hover:bg-slate-900/60'
                          : 'bg-slate-900/40 border-slate-800/80 text-slate-200 hover:bg-slate-900 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-5 text-[10.5px] font-mono tabular-nums text-slate-500 shrink-0">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            STEP_TYPE_DOT[step.type] || 'bg-slate-400'
                          } ${isDisabled ? 'opacity-40' : ''}`}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={`text-xs font-semibold truncate ${
                                isDisabled ? 'line-through text-slate-500' : ''
                              }`}
                            >
                              {step.title}
                            </span>
                            {isDisabled && (
                              <span className="text-[9.5px] font-mono uppercase text-amber-400/80 shrink-0">
                                disabled
                              </span>
                            )}
                            {moduleName && (
                              <span className="text-[9.5px] text-slate-400 font-mono truncate shrink-0">
                                · {moduleName}
                              </span>
                            )}
                          </div>
                          <div className="text-[10.5px] text-slate-400 truncate">
                            {describeProcessStep(
                              step,
                              activePreviewFlow.materials,
                              activePreviewFlow.masks,
                              previewProjectContext
                            )}
                          </div>
                        </div>
                      </div>
                      {isSelected && (
                        <Eye className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* RIGHT COLUMN: Live Simulated Cross-Section Preview */}
            <div className="flex-1 flex flex-col min-h-0 bg-slate-950 overflow-y-auto">
              {/* Scrubber Controls */}
              <div className="px-3.5 py-2 bg-slate-900/50 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                  <Eye className="w-3.5 h-3.5 text-sky-400" />
                  <span>Cross-Section Preview</span>
                </span>

                {activePreviewFlow.steps.length > 0 && (
                  <div className="flex items-center gap-1 text-[11px] font-mono tabular-nums">
                    <button
                      type="button"
                      disabled={inspectedStepIndex <= -1}
                      onClick={() =>
                        setInspectedStepIndex((i) => Math.max(-1, i - 1))
                      }
                      className="p-1 rounded bg-slate-900 border border-slate-800 text-slate-300 hover:text-slate-50 disabled:opacity-35"
                      title="Previous step"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setInspectedStepIndex(-1)}
                      className={`px-2 py-0.5 rounded border ${
                        inspectedStepIndex === -1
                          ? 'bg-sky-950/60 border-sky-500/60 text-sky-300'
                          : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Sub
                    </button>
                    <span className="px-1.5 text-slate-300">
                      {inspectedStepIndex < 0
                        ? `0 / ${activePreviewFlow.steps.length}`
                        : `${inspectedStepIndex + 1} / ${activePreviewFlow.steps.length}`}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setInspectedStepIndex(activePreviewFlow.steps.length - 1)
                      }
                      className={`px-2 py-0.5 rounded border ${
                        inspectedStepIndex === activePreviewFlow.steps.length - 1
                          ? 'bg-sky-950/60 border-sky-500/60 text-sky-300'
                          : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Final
                    </button>
                    <button
                      type="button"
                      disabled={
                        inspectedStepIndex >= activePreviewFlow.steps.length - 1
                      }
                      onClick={() =>
                        setInspectedStepIndex((i) =>
                          Math.min(activePreviewFlow.steps.length - 1, i + 1)
                        )
                      }
                      className="p-1 rounded bg-slate-900 border border-slate-800 text-slate-300 hover:text-slate-50 disabled:opacity-35"
                      title="Next step"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {/* SVG Preview Card */}
              <div className="p-3.5 space-y-3 flex-1 flex flex-col">
                <div className="rounded-xl border border-slate-800 bg-[#060a12] overflow-hidden flex flex-col">
                  <div className="px-3 py-1.5 bg-slate-900/75 border-b border-slate-800 flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold text-slate-200 truncate flex items-center gap-2">
                      <span>
                        {inspectedStep
                          ? `Step #${inspectedStepIndex + 1}: ${inspectedStep.title}`
                          : 'Starting Substrate Stack'}
                      </span>
                      {inspectedStep?.enabled === false && (
                        <span className="text-[10px] font-mono text-amber-300">
                          (disabled — skipped)
                        </span>
                      )}
                    </span>
                    <span className="font-mono tabular-nums text-slate-400 shrink-0">
                      {formatThickness(activePreviewFlow.substrateWidth, thicknessUnit)} wide
                    </span>
                  </div>

                  <div className="h-[240px] w-full">
                    {renderCrossSectionSvg()}
                  </div>

                  <div className="px-3 py-1.5 bg-slate-950/90 border-t border-slate-800/80 text-[11px] text-slate-400 truncate">
                    {inspectedStep
                      ? describeProcessStep(
                          inspectedStep,
                          activePreviewFlow.materials,
                          activePreviewFlow.masks,
                          previewProjectContext
                        )
                      : flowSummary?.substrateSummary}
                  </div>
                </div>

                {/* Materials Present in Previewed Flow */}
                {flowSummary && flowSummary.finalMaterials.length > 0 && (
                  <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-3">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500 mb-1.5">
                      Materials in Final Structure
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[11px] text-slate-300">
                      {flowSummary.finalMaterials.map((mat) => (
                        <span
                          key={mat.id}
                          className="inline-flex items-center gap-1.5"
                        >
                          <svg
                            width="10"
                            height="10"
                            viewBox="0 0 10 10"
                            className="shrink-0 rounded-[2px] border border-white/20"
                          >
                            <rect width="10" height="10" fill={mat.color} />
                          </svg>
                          <span>
                            {mat.name}
                            {mat.formula ? (
                              <span className="text-slate-500 font-mono ml-1">
                                ({mat.formula})
                              </span>
                            ) : null}
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="px-4 py-3 bg-slate-900 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] text-slate-400">
            {previewProject && previewProject.substrates.length > 1
              ? `Loading will replace the current workspace with this ${previewProject.substrates.length}-wafer project.`
              : activePreviewFlow
              ? 'Loading will replace the current workspace process flow.'
              : 'Select a MicroFlow .json process file to preview before loading.'}
          </span>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-slate-50 text-xs font-medium whitespace-nowrap transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!activePreviewFlow}
              onClick={() => {
                if (previewProject && onConfirmLoadProject) {
                  onConfirmLoadProject(previewProject, sourceFilename);
                } else if (activePreviewFlow) {
                  onConfirmLoad(activePreviewFlow, sourceFilename);
                }
              }}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold whitespace-nowrap transition-colors shadow-sm"
            >
              <Check className="w-3.5 h-3.5 shrink-0" />
              <span>
                {previewProject && previewProject.substrates.length > 1
                  ? `Load Project (${previewProject.substrates.length} Wafers)`
                  : 'Load into Workspace'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
