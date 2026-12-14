/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useCallback } from 'react';
import {
  ProcessFlow,
  ProcessFlowVariant,
  ProcessProject,
  ProcessStep,
  ProcessStepVariant,
  ProjectSubstrate,
  CrossSectionMesh,
  RenderedPolygon,
  Material,
  SimulationProjectContext,
} from '../types/microfab';
import {
  createStepVariant,
  duplicateStepVariant,
  switchStepVariant,
  renameStepVariant,
  deleteStepVariant,
  getActiveStepVariant,
  captureProjectActiveStepVariantMap,
  doesProjectMatchFlowVariant,
  createProjectFlowVariant,
  duplicateProjectFlowVariant,
  renameProjectFlowVariant,
  deleteProjectFlowVariant,
  setProjectFlowVariantStepAssignment,
  cycleProjectFlowVariantColor,
  buildProjectWithFlowVariant,
  sanitizeProjectFlowVariants,
} from '../lib/variantUtils';
import { syncStepWindowsToMask, attachNewMaskToLithoStep } from '../lib/maskUtils';
import {
  buildSimulationProjectContext,
  getSubstrateRoleLabel,
  SUBSTRATE_PALETTE,
} from '../lib/projectUtils';
import { getEtchRecipeById, formatDurationCompact } from '../lib/etchRates';
import { ThicknessUnit, formatThickness } from '../lib/units';
import {
  simulateCrossSection,
  buildRenderPolygons,
  computeFlowSharedYBounds,
} from '../lib/simulationEngine';
import { sanitizeZScalingSettings } from '../lib/processExportUtils';
import { getMaterialById } from '../lib/materials';
import { SvgPatterns } from './SvgPatterns';
import {
  PiecewiseZMode,
  CustomZZonesConfig,
  computePiecewiseZTransform,
  subdividePolygonAtBreakpoints,
} from '../lib/piecewiseZScale';
import {
  X,
  GitBranch,
  Plus,
  Copy,
  Trash2,
  Edit2,
  Check,
  Search,
  ArrowUpRight,
  CheckCircle2,
  Circle,
  Sparkles,
  Layers,
  Eye,
  EyeOff,
  Workflow,
  RefreshCw,
  Table2,
  LayoutList,
} from 'lucide-react';

interface PreviewBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

interface SimSnapshot {
  mesh: CrossSectionMesh;
  polygons: RenderedPolygon[];
  bounds: PreviewBounds;
  stepDisabledInFlow: boolean;
  isFinalDisabledNoOp: boolean;
}

function computeSnapshotBounds(
  mesh: CrossSectionMesh,
  polygons: RenderedPolygon[],
  waferWidth: number
): PreviewBounds {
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
  return { minX, maxX, minY, maxY };
}

function mergePreviewBounds(list: (PreviewBounds | null | undefined)[]): PreviewBounds | null {
  const valid = list.filter((b): b is PreviewBounds => Boolean(b));
  if (valid.length === 0) return null;
  return {
    minX: Math.min(...valid.map((b) => b.minX)),
    maxX: Math.max(...valid.map((b) => b.maxX)),
    minY: Math.min(...valid.map((b) => b.minY)),
    maxY: Math.max(...valid.map((b) => b.maxY)),
  };
}

interface CrossSectionPreviewCardProps {
  title: string;
  badgeText: string;
  badgeClass: string;
  accentBorderClass: string;
  snapshot: SimSnapshot;
  sharedBounds?: PreviewBounds | null;
  materials: Material[];
  waferWidth: number;
  thicknessUnit: ThicknessUnit;
  zScale?: number;
  zAspect1to1?: boolean;
  piecewiseMode?: PiecewiseZMode;
  autoCompression?: number;
  customZConfig?: CustomZZonesConfig;
  sharedYBounds?: {
    minY: number;
    maxY: number;
    minX?: number;
    maxX?: number;
    zLandmarks?: number[];
  };
  lockSharedYScale?: boolean;
  patternPrefix: string;
  renderMode?: 'hatch' | 'solid';
  showOutlines?: boolean;
  heightClass?: string;
  actionSlot?: React.ReactNode;
}

const CrossSectionPreviewCard: React.FC<CrossSectionPreviewCardProps> = ({
  title,
  badgeText,
  badgeClass,
  accentBorderClass,
  snapshot,
  sharedBounds,
  materials,
  waferWidth,
  thicknessUnit,
  zScale = 2.0,
  zAspect1to1 = false,
  piecewiseMode = 'linear',
  autoCompression = 0.75,
  customZConfig = { breakpointsNm: [], zoneGains: [1] },
  sharedYBounds,
  lockSharedYScale = false,
  patternPrefix,
  renderMode = 'hatch',
  showOutlines = true,
  heightClass = 'h-40 sm:h-44',
  actionSlot,
}) => {
  const { mesh, polygons, bounds } = snapshot;
  const activeBounds = sharedBounds || bounds;
  const vbW = 360;
  const vbH = 190;
  const padX = 16;
  const padY = 14;
  const availW = vbW - padX * 2;
  const availH = vbH - padY * 2;

  const useSharedYScale = Boolean(lockSharedYScale && sharedYBounds);
  const fMinX =
    useSharedYScale && sharedYBounds?.minX !== undefined
      ? Math.min(activeBounds.minX, sharedYBounds.minX)
      : activeBounds.minX;
  const fMaxX =
    useSharedYScale && sharedYBounds?.maxX !== undefined
      ? Math.max(activeBounds.maxX, sharedYBounds.maxX)
      : activeBounds.maxX;
  const fMinY = useSharedYScale
    ? Math.min(activeBounds.minY, sharedYBounds!.minY)
    : activeBounds.minY;
  const fMaxY = useSharedYScale
    ? Math.max(activeBounds.maxY, sharedYBounds!.maxY, 2500)
    : activeBounds.maxY;

  const fSpanX = Math.max(100, fMaxX - fMinX);
  const fSpanY = Math.max(300, fMaxY - fMinY);
  const rawSx = availW / fSpanX;
  const rawSy = zAspect1to1
    ? rawSx
    : (availH * 0.65 * (zScale / 2.0)) / fSpanY;
  const rawWaferH = fSpanY * rawSy;
  const fitFactor = rawWaferH > availH ? availH / rawWaferH : 1;
  const sx = rawSx * fitFactor;
  const sy = rawSy * fitFactor;
  const offsetX = (vbW - fSpanX * sx) / 2 - fMinX * sx;
  const baseBottomY = vbH / 2 + (fSpanY * sy) / 2;

  const zTransform = computePiecewiseZTransform({
    mode: piecewiseMode,
    polygons,
    rawMinY: fMinY,
    rawMaxY: fMaxY,
    waferWidth,
    autoCompression,
    customConfig: customZConfig,
    sharedLandmarks: useSharedYScale ? sharedYBounds?.zLandmarks : undefined,
  });

  const toScreen = (x: number, y: number) => ({
    x: offsetX + x * sx,
    y: baseBottomY - (zTransform.mapY(y) - fMinY) * sy,
  });

  const buildPath = (pts: { x: number; y: number }[]) => {
    const subPts =
      zTransform.isActive && zTransform.breakpoints.length > 0
        ? subdividePolygonAtBreakpoints(pts, zTransform.breakpoints)
        : pts;
    if (subPts.length < 3) return '';
    const first = toScreen(subPts[0].x, subPts[0].y);
    let d = `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
    for (let i = 1; i < subPts.length; i++) {
      const pt = toScreen(subPts[i].x, subPts[i].y);
      d += ` L ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
    }
    return d + ' Z';
  };

  const datumLeft = toScreen(fMinX, fMinY);
  const datumRight = toScreen(fMaxX, fMinY);
  const breakLines =
    zTransform.isActive && zTransform.breakpoints.length > 0
      ? zTransform.breakpoints.map((bp) => toScreen(fMinX, bp).y)
      : [];
  const spanYLabel =
    thicknessUnit === 'um'
      ? `${((bounds.maxY - bounds.minY) / 1000).toFixed(2)} µm`
      : `${Math.round(bounds.maxY - bounds.minY)} nm`;
  const spanXLabel = `${((bounds.maxX - bounds.minX) / 1000).toFixed(1)} µm`;
  const zScaleLabel = zAspect1to1
    ? '1:1'
    : `${Number.isInteger(zScale) ? zScale : zScale.toFixed(1)}×Z`;

  return (
    <div className={`rounded-xl border ${accentBorderClass} bg-slate-900/90 overflow-hidden shadow-md`}>
      <div className="px-2.5 py-1.5 bg-slate-950/90 border-b border-slate-800/90 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`px-1.5 py-0.5 rounded font-mono text-[9px] font-bold uppercase border shrink-0 ${badgeClass}`}
          >
            {badgeText}
          </span>
          <span className="text-[11px] font-semibold text-slate-200 truncate" title={title}>
            {title}
          </span>
        </div>
        {actionSlot && <div className="shrink-0">{actionSlot}</div>}
      </div>

      <div className={`relative w-full bg-[#060a12] ${heightClass}`}>
        <svg
          viewBox={`0 0 ${vbW} ${vbH}`}
          className="w-full h-full block pointer-events-none"
          preserveAspectRatio="xMidYMid meet"
        >
          <SvgPatterns materials={materials} idPrefix={patternPrefix} />

          <g>
            {polygons.map((poly) => {
              const mat = getMaterialById(materials, poly.materialId);
              const d = buildPath(poly.points);
              if (!d) return null;
              return (
                <path
                  key={poly.id}
                  d={d}
                  fill={
                    renderMode === 'hatch'
                      ? `url(#${patternPrefix}mat-fill-${mat.id})`
                      : mat.color
                  }
                  stroke={showOutlines ? mat.strokeColor || '#1e293b' : 'none'}
                  strokeWidth={showOutlines ? '0.9' : '0'}
                />
              );
            })}
          </g>

          {mesh.mountedFrames &&
            mesh.mountedFrames.map((frame, fIdx) => {
              const leftX = toScreen(0, 0).x;
              const rightX = toScreen(waferWidth, 0).x;
              const yTopPx = toScreen(0, frame.yTop).y;
              const yBotPx = toScreen(0, frame.yBottom).y;
              const yMinPx = Math.min(yTopPx, yBotPx);
              const clampH = Math.max(3, Math.abs(yBotPx - yTopPx));
              return (
                <g key={`vm_frame_${fIdx}_${frame.side}`}>
                  <rect
                    x={leftX - 8}
                    y={yMinPx}
                    width={8}
                    height={clampH}
                    fill="#0284c7"
                    stroke="#38bdf8"
                    strokeWidth="0.7"
                  />
                  <rect
                    x={rightX}
                    y={yMinPx}
                    width={8}
                    height={clampH}
                    fill="#0284c7"
                    stroke="#38bdf8"
                    strokeWidth="0.7"
                  />
                </g>
              );
            })}

          <line
            x1={datumLeft.x}
            y1={datumLeft.y}
            x2={datumRight.x}
            y2={datumRight.y}
            stroke="#334155"
            strokeWidth="0.7"
            strokeDasharray="3 2"
          />
          {breakLines.map((by, bi) => (
            <line
              key={`bp_${bi}`}
              x1={datumLeft.x}
              y1={by}
              x2={datumRight.x}
              y2={by}
              stroke="#38bdf8"
              strokeOpacity="0.35"
              strokeWidth="0.6"
              strokeDasharray="2 2"
            />
          ))}
        </svg>

        <div className="pointer-events-none absolute bottom-1.5 right-2 px-1.5 py-0.5 rounded bg-slate-950/75 border border-slate-800/80 text-[9px] font-mono text-slate-400">
          {spanXLabel} × {spanYLabel} · {zScaleLabel}
        </div>
      </div>
    </div>
  );
};

interface VariantManagerModalProps {
  flow: ProcessFlow;
  project?: ProcessProject;
  projectContext?: SimulationProjectContext;
  isOpen: boolean;
  thicknessUnit?: ThicknessUnit;
  zScale?: number;
  zAspect1to1?: boolean;
  piecewiseMode?: PiecewiseZMode;
  autoCompression?: number;
  customZConfig?: CustomZZonesConfig;
  sharedYBounds?: {
    minY: number;
    maxY: number;
    minX?: number;
    maxX?: number;
    zLandmarks?: number[];
  };
  lockSharedYScale?: boolean;
  renderMode?: 'hatch' | 'solid';
  showOutlines?: boolean;
  onClose: () => void;
  onUpdateFlow: (updatedFlow: ProcessFlow) => void;
  onUpdateProject?: (updatedProject: ProcessProject) => void;
  onSelectStepIndex: (index: number) => void;
  onSelectSubstrateStep?: (substrateId: string, stepIndex: number) => void;
}

interface ProjectStepEntry {
  substrate: ProjectSubstrate;
  subIdx: number;
  color: string;
  roleLabel: string;
  isActiveSub: boolean;
  step: ProcessStep;
  idx: number;
}

export const VariantManagerModal: React.FC<VariantManagerModalProps> = ({
  flow,
  project,
  projectContext,
  isOpen,
  thicknessUnit = 'nm',
  zScale = 2.0,
  zAspect1to1 = false,
  piecewiseMode = 'linear',
  autoCompression = 0.75,
  customZConfig = { breakpointsNm: [], zoneGains: [1] },
  sharedYBounds,
  lockSharedYScale = false,
  renderMode = 'hatch',
  showOutlines = true,
  onClose,
  onUpdateFlow,
  onUpdateProject,
  onSelectStepIndex,
  onSelectSubstrateStep,
}) => {
  const effectiveProject = useMemo<ProcessProject>(() => {
    if (project && project.substrates.length > 0) {
      return {
        ...project,
        flowVariants: project.flowVariants ?? flow.flowVariants,
        activeFlowVariantId: project.activeFlowVariantId ?? flow.activeFlowVariantId,
        substrates: project.substrates.map((s) =>
          s.id === project.activeSubstrateId ? { ...s, flow } : s
        ),
      };
    }
    const singleId = flow.id || 'single_substrate';
    return {
      schemaVersion: 2,
      kind: 'microfab-project',
      id: `proj_${singleId}`,
      title: flow.title || 'Microfabrication Project',
      description: flow.description,
      activeSubstrateId: singleId,
      substrates: [
        {
          id: singleId,
          name: flow.title || 'Wafer 1',
          role: 'primary',
          color: SUBSTRATE_PALETTE[0],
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
  }, [project, flow]);

  const substratesList = effectiveProject.substrates;
  const hasMultipleSubstrates = substratesList.length > 1;
  const effectiveProjectContext = useMemo(
    () => projectContext || buildSimulationProjectContext(effectiveProject),
    [projectContext, effectiveProject]
  );

  const commitProjectUpdate = (nextProject: ProcessProject) => {
    if (onUpdateProject) {
      onUpdateProject(nextProject);
    } else {
      const actSub =
        nextProject.substrates.find((s) => s.id === nextProject.activeSubstrateId) ||
        nextProject.substrates[0];
      if (actSub) {
        onUpdateFlow({
          ...actSub.flow,
          flowVariants: nextProject.flowVariants,
          activeFlowVariantId: nextProject.activeFlowVariantId,
        });
      }
    }
  };

  const allProjectSteps = useMemo<ProjectStepEntry[]>(() => {
    const out: ProjectStepEntry[] = [];
    substratesList.forEach((substrate, subIdx) => {
      const color =
        substrate.color || SUBSTRATE_PALETTE[subIdx % SUBSTRATE_PALETTE.length];
      const roleLabel = getSubstrateRoleLabel(substrate.role);
      const isActiveSub = substrate.id === effectiveProject.activeSubstrateId;
      substrate.flow.steps.forEach((step, idx) => {
        out.push({
          substrate,
          subIdx,
          color,
          roleLabel,
          isActiveSub,
          step,
          idx,
        });
      });
    });
    return out;
  }, [substratesList, effectiveProject.activeSubstrateId]);

  const allBranchedSteps = useMemo(
    () =>
      allProjectSteps.filter(
        ({ step }) => Boolean(step.variants && step.variants.length > 1)
      ),
    [allProjectSteps]
  );

  const branchedStepsCount = allBranchedSteps.length;
  const flowVariants = effectiveProject.flowVariants || [];
  const activeFlowVariantId = effectiveProject.activeFlowVariantId;

  const [substrateFilter, setSubstrateFilter] = useState<string>('all');
  const effectiveSubstrateFilter =
    substrateFilter === 'all' ||
    substratesList.some((s) => s.id === substrateFilter)
      ? substrateFilter
      : 'all';

  const scopedProjectSteps = useMemo(() => {
    if (effectiveSubstrateFilter === 'all') return allProjectSteps;
    return allProjectSteps.filter(
      (entry) => entry.substrate.id === effectiveSubstrateFilter
    );
  }, [allProjectSteps, effectiveSubstrateFilter]);

  const branchedSteps = useMemo(
    () =>
      scopedProjectSteps.filter(
        ({ step }) => Boolean(step.variants && step.variants.length > 1)
      ),
    [scopedProjectSteps]
  );

  const branchedCountBySubId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of allBranchedSteps) {
      counts.set(
        entry.substrate.id,
        (counts.get(entry.substrate.id) || 0) + 1
      );
    }
    return counts;
  }, [allBranchedSteps]);

  const [managerTab, setManagerTab] = useState<'flow' | 'steps'>(() =>
    flowVariants.length > 0 || branchedStepsCount > 0 ? 'flow' : 'steps'
  );
  const [flowViewMode, setFlowViewMode] = useState<'matrix' | 'cards'>('matrix');
  const [filterMode, setFilterMode] = useState<'branched' | 'all'>(() =>
    branchedStepsCount > 0 ? 'branched' : 'all'
  );
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [editingVar, setEditingVar] = useState<{
    substrateId: string;
    stepId: string;
    variantId: string;
    draft: string;
  } | null>(null);
  const [editingFlowVar, setEditingFlowVar] = useState<{
    id: string;
    draft: string;
  } | null>(null);
  const [compareFlowVariantId, setCompareFlowVariantId] = useState<string | null>(null);
  const [previewFlowSubstrateId, setPreviewFlowSubstrateId] = useState<string>(
    () => effectiveProject.activeSubstrateId
  );
  const [showPreviewPane, setShowPreviewPane] = useState<boolean>(true);
  const [selectedPreviewStepId, setSelectedPreviewStepId] = useState<string | null>(null);
  const [previewVariantId, setPreviewVariantId] = useState<string | null>(null);
  const [previewScope, setPreviewScope] = useState<'step' | 'final'>('step');
  const [showBeforeStep, setShowBeforeStep] = useState<boolean>(false);

  const resolvedPreviewSubstrate = useMemo(() => {
    if (
      effectiveSubstrateFilter !== 'all' &&
      substratesList.some((s) => s.id === effectiveSubstrateFilter)
    ) {
      return substratesList.find((s) => s.id === effectiveSubstrateFilter)!;
    }
    return (
      substratesList.find((s) => s.id === previewFlowSubstrateId) ||
      substratesList.find((s) => s.id === effectiveProject.activeSubstrateId) ||
      substratesList[0]
    );
  }, [
    effectiveSubstrateFilter,
    substratesList,
    previewFlowSubstrateId,
    effectiveProject.activeSubstrateId,
  ]);

  // Common variant names appearing in 2+ branched steps across scoped substrates
  const sharedVariantNames = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    scopedProjectSteps.forEach(({ step }) => {
      if (!step.variants || step.variants.length <= 1) return;
      const seenInStep = new Set<string>();
      step.variants.forEach((v) => {
        const key = v.name.trim().toLowerCase();
        if (!key || seenInStep.has(key)) return;
        seenInStep.add(key);
        const existing = counts.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          counts.set(key, { label: v.name.trim(), count: 1 });
        }
      });
    });
    return Array.from(counts.values()).filter((entry) => entry.count >= 2);
  }, [scopedProjectSteps]);

  const blocksBySubAndId = useMemo(() => {
    const map = new Map<string, { name: string; color?: string }>();
    substratesList.forEach((sub) => {
      (sub.flow.blocks || []).forEach((b) =>
        map.set(`${sub.id}::${b.id}`, { name: b.name, color: b.color })
      );
    });
    return map;
  }, [substratesList]);

  const formatVariantSummary = (
    v: Pick<
      ProcessStepVariant,
      | 'type'
      | 'side'
      | 'materialId'
      | 'thickness'
      | 'deposition'
      | 'lithography'
      | 'etch'
      | 'strip'
      | 'cmp'
      | 'anneal'
      | 'bonding'
      | 'dicing'
      | 'edgeTrim'
      | 'tapeFrame'
      | 'toolRecipe'
    >,
    ownerFlow: ProcessFlow = flow
  ): string => {
    const sideTag =
      v.side === 'back' ? 'Backside · ' : v.side === 'both' ? 'Both Sides · ' : '';

    if (v.type === 'deposition') {
      const mat = v.materialId
        ? ownerFlow.materials.find((m) => m.id === v.materialId)?.name
        : undefined;
      return `${sideTag}${v.deposition?.method || 'CVD'}${mat ? ` (${mat})` : ''} · ${formatThickness(
        v.deposition?.thickness || v.thickness || 200,
        thicknessUnit
      )}`;
    }
    if (v.type === 'lithography') {
      const reticle = v.lithography?.maskId
        ? ownerFlow.masks?.find((m) => m.id === v.lithography?.maskId)?.name
        : v.lithography?.maskName;
      const coatTag =
        v.lithography?.coatMethod === 'lor-bilayer'
          ? `LOR bilayer (${formatThickness(v.lithography?.lorUndercut ?? 350, thicknessUnit)} UC) · `
          : v.lithography?.coatMethod === 'dry-film'
          ? 'Dry film · '
          : '';
      return `${sideTag}${coatTag}${v.lithography?.polarity || 'positive'} resist · ${
        v.lithography?.maskField === 'light-field' ? 'LF' : 'DF'
      } · ${v.lithography?.windows?.length || 0} win${
        reticle ? ` · ${reticle}` : ''
      }`;
    }
    if (v.type === 'etch') {
      const rec = v.etch?.etchRecipeId
        ? getEtchRecipeById(ownerFlow.etchLibrary, v.etch.etchRecipeId)
        : undefined;
      const targetMat =
        v.etch?.targetMaterialId && v.etch.targetMaterialId !== 'all'
          ? ownerFlow.materials.find((m) => m.id === v.etch?.targetMaterialId)?.name
          : 'All exposed';
      if (rec && v.etch?.rateMode === 'time-rate') {
        return `${sideTag}${v.etch?.etchType?.toUpperCase() || 'RIE'} · ${formatDurationCompact(
          v.etch?.etchTimeSec ?? 60
        )} · ${rec.chemistry}`;
      }
      return `${sideTag}${v.etch?.etchType?.toUpperCase() || 'RIE'} · ${formatThickness(
        v.etch?.depth || v.thickness || 200,
        thicknessUnit
      )} · ${targetMat}${rec ? ` (${rec.chemistry})` : ''}`;
    }
    if (v.type === 'strip') {
      return `${sideTag}${v.strip?.stripType || 'resist-strip'} · ${
        v.strip?.solvent || 'Standard solvent'
      }`;
    }
    if (v.type === 'liftoff') return `${sideTag}Metal Lift-off`;
    if (v.type === 'cmp') {
      const dishTag = v.cmp?.dishing ? ` · Dish ${v.cmp.dishing}%` : '';
      const erodeTag = v.cmp?.erosion ? ` · Erode ${v.cmp.erosion}%` : '';
      return `${sideTag}CMP (${v.cmp?.mode || 'planarize'}) · ${formatThickness(
        v.cmp?.depth || 200,
        thicknessUnit
      )}${dishTag}${erodeTag}`;
    }
    if (v.type === 'bonding') {
      return `${sideTag}Bond (${v.bonding?.bondingMethod || 'fusion'})`;
    }
    if (v.type === 'dicing') {
      return `${sideTag}Dice (${v.dicing?.method || 'blade'}) · ${
        v.dicing?.streets?.length || 1
      } cut(s)`;
    }
    if (v.type === 'tape-frame') {
      return `${sideTag}${v.tapeFrame?.action === 'demount' ? 'UV Demount' : 'Mount Tape'}`;
    }
    if (v.type === 'anneal') {
      const a = v.anneal;
      const tempTag = a?.temperatureC
        ? ` · ${a.temperatureC}°C`
        : v.toolRecipe?.temperature
        ? ` · ${v.toolRecipe.temperature}`
        : '';
      if (a?.mode === 'reflow') {
        return `${sideTag}Reflow (${a.reflowStrength ?? 60}%)${tempTag}`;
      }
      if (a?.mode === 'diffusion') {
        return `${sideTag}Diffusion · ${formatThickness(a.diffusionDepth ?? 300, thicknessUnit)}${tempTag}`;
      }
      return `${sideTag}Thermal Anneal${a?.shrinkagePercent ? ` · -${a.shrinkagePercent}%` : ''}${tempTag}`;
    }
    if (v.type === 'edge-trim') {
      const et = v.edgeTrim;
      const w = (et?.trimWidthMm ?? 1.5).toFixed(2);
      const d =
        et?.depthMode === 'through-core'
          ? 'through-wafer'
          : et?.depthMode === 'remove-top-layers'
          ? 'top layers'
          : `${et?.trimDepthUm ?? 50} µm`;
      return `${sideTag}Edge Trim (${et?.method || 'blade'}) · ${w} mm · ${d}`;
    }
    return `${sideTag}${v.type}`;
  };

  const applyStepUpdateWithMaskSync = (
    baseFlow: ProcessFlow,
    stepIdx: number,
    nextStep: ProcessStep
  ): ProcessFlow => {
    const prevStep = baseFlow.steps[stepIdx];
    let updatedFlow: ProcessFlow = {
      ...baseFlow,
      steps: baseFlow.steps.map((s, idx) => (idx === stepIdx ? nextStep : s)),
    };

    if (nextStep.type === 'lithography') {
      if (prevStep && prevStep.type !== 'lithography') {
        const validUnclaimedMask = nextStep.lithography?.maskId
          ? (updatedFlow.masks || []).find(
              (m) =>
                m.id === nextStep.lithography?.maskId &&
                (!m.assignedStepId || m.assignedStepId === nextStep.id)
            )
          : undefined;
        updatedFlow = validUnclaimedMask
          ? syncStepWindowsToMask(updatedFlow, nextStep)
          : attachNewMaskToLithoStep(updatedFlow, nextStep.id);
      } else {
        updatedFlow = syncStepWindowsToMask(updatedFlow, nextStep);
      }
    } else if (prevStep && prevStep.type === 'lithography' && updatedFlow.masks) {
      updatedFlow = {
        ...updatedFlow,
        masks: updatedFlow.masks.map((m) =>
          m.assignedStepId === nextStep.id
            ? { ...m, assignedStepId: undefined, assignedVariantId: undefined }
            : m
        ),
      };
    }

    return updatedFlow;
  };

  const updateSubstrateStepInProject = (
    substrateId: string,
    stepIdx: number,
    buildNextStep: (step: ProcessStep) => ProcessStep,
    sanitizeFlowVars: boolean = false
  ) => {
    const sub = substratesList.find((s) => s.id === substrateId);
    if (!sub) return;
    const step = sub.flow.steps[stepIdx];
    if (!step) return;
    const nextStep = buildNextStep(step);
    const updatedSubFlow = applyStepUpdateWithMaskSync(sub.flow, stepIdx, nextStep);
    const nextProject: ProcessProject = {
      ...effectiveProject,
      substrates: effectiveProject.substrates.map((s) =>
        s.id === substrateId ? { ...s, flow: updatedSubFlow } : s
      ),
    };
    commitProjectUpdate(
      sanitizeFlowVars ? sanitizeProjectFlowVariants(nextProject) : nextProject
    );
  };

  const handleSelectVariant = (
    substrateId: string,
    stepIdx: number,
    variantId: string
  ) => {
    const sub = substratesList.find((s) => s.id === substrateId);
    const step = sub?.flow.steps[stepIdx];
    if (!step) return;
    setSelectedPreviewStepId(`${substrateId}::${step.id}`);
    setPreviewVariantId(null);
    updateSubstrateStepInProject(substrateId, stepIdx, (st) =>
      switchStepVariant(st, variantId)
    );
  };

  const handleAddVariant = (substrateId: string, stepIdx: number) => {
    const sub = substratesList.find((s) => s.id === substrateId);
    const step = sub?.flow.steps[stepIdx];
    if (!step) return;
    setSelectedPreviewStepId(`${substrateId}::${step.id}`);
    setPreviewVariantId(null);
    updateSubstrateStepInProject(substrateId, stepIdx, (st) =>
      createStepVariant(st)
    );
  };

  const handleCloneVariant = (
    substrateId: string,
    stepIdx: number,
    variantId: string
  ) => {
    const sub = substratesList.find((s) => s.id === substrateId);
    const step = sub?.flow.steps[stepIdx];
    if (!step) return;
    setSelectedPreviewStepId(`${substrateId}::${step.id}`);
    setPreviewVariantId(null);
    updateSubstrateStepInProject(substrateId, stepIdx, (st) =>
      duplicateStepVariant(st, variantId)
    );
  };

  const handleDeleteVariant = (
    substrateId: string,
    stepIdx: number,
    variantId: string
  ) => {
    const sub = substratesList.find((s) => s.id === substrateId);
    const step = sub?.flow.steps[stepIdx];
    if (!step) return;
    setSelectedPreviewStepId(`${substrateId}::${step.id}`);
    if (previewVariantId === variantId) {
      setPreviewVariantId(null);
    }
    updateSubstrateStepInProject(
      substrateId,
      stepIdx,
      (st) => deleteStepVariant(st, variantId),
      true
    );
  };

  const handleKeepOnlyActiveVariant = (substrateId: string, stepIdx: number) => {
    const sub = substratesList.find((s) => s.id === substrateId);
    const step = sub?.flow.steps[stepIdx];
    if (!step || !step.variants || step.variants.length <= 1) return;
    setSelectedPreviewStepId(`${substrateId}::${step.id}`);
    setPreviewVariantId(null);
    updateSubstrateStepInProject(
      substrateId,
      stepIdx,
      (st) => ({
        ...st,
        variants: undefined,
        activeVariantId: undefined,
      }),
      true
    );
  };

  const handleCommitRename = () => {
    if (!editingVar) return;
    const sub = substratesList.find((s) => s.id === editingVar.substrateId);
    if (sub && editingVar.draft.trim()) {
      const stepIdx = sub.flow.steps.findIndex((s) => s.id === editingVar.stepId);
      if (stepIdx >= 0) {
        updateSubstrateStepInProject(sub.id, stepIdx, (st) =>
          renameStepVariant(st, editingVar.variantId, editingVar.draft)
        );
      }
    }
    setEditingVar(null);
  };

  const handleBulkActivateByName = (targetName: string) => {
    const key = targetName.trim().toLowerCase();
    const targetSubIds =
      effectiveSubstrateFilter === 'all'
        ? null
        : new Set([effectiveSubstrateFilter]);
    let changed = false;
    const nextSubstrates = effectiveProject.substrates.map((sub) => {
      if (targetSubIds && !targetSubIds.has(sub.id)) return sub;
      let nextFlow = sub.flow;
      let subChanged = false;
      for (let i = 0; i < nextFlow.steps.length; i++) {
        const s = nextFlow.steps[i];
        if (!s.variants || s.variants.length <= 1) continue;
        const match = s.variants.find((v) => v.name.trim().toLowerCase() === key);
        if (match && match.id !== s.activeVariantId) {
          const switched = switchStepVariant(s, match.id);
          nextFlow = applyStepUpdateWithMaskSync(nextFlow, i, switched);
          subChanged = true;
          changed = true;
        }
      }
      return subChanged ? { ...sub, flow: nextFlow } : sub;
    });
    if (changed) {
      commitProjectUpdate({
        ...effectiveProject,
        substrates: nextSubstrates,
      });
    }
  };

  // Project-Level Flow Variant Handlers
  const handleCreateFlowVariant = (options?: {
    name?: string;
    activate?: boolean;
    switchToFlowTab?: boolean;
  }) => {
    const shouldActivate = options?.activate ?? flowVariants.length === 0;
    const { project: nextProj, created } = createProjectFlowVariant(effectiveProject, {
      name: options?.name,
      activate: shouldActivate,
    });
    commitProjectUpdate(nextProj);
    if (!shouldActivate) {
      setCompareFlowVariantId(created.id);
    }
    if (options?.switchToFlowTab) {
      setManagerTab('flow');
    }
  };

  const handleCloneFlowVariant = (fvId: string) => {
    const res = duplicateProjectFlowVariant(effectiveProject, fvId);
    if (!res) return;
    commitProjectUpdate(res.project);
    setCompareFlowVariantId(res.created.id);
  };

  const handleActivateFlowVariant = (fvId: string) => {
    const fv = flowVariants.find((item) => item.id === fvId);
    if (!fv) return;
    const nextProj = buildProjectWithFlowVariant(
      effectiveProject,
      fv,
      applyStepUpdateWithMaskSync
    );
    if (compareFlowVariantId === fvId) {
      setCompareFlowVariantId(null);
    }
    commitProjectUpdate(nextProj);
  };

  const handleAssignFlowVariantStep = (
    fvId: string,
    substrateId: string,
    stepId: string,
    variantId: string
  ) => {
    const fv = flowVariants.find((item) => item.id === fvId);
    if (!fv) return;
    const wasActiveAndSynced =
      activeFlowVariantId === fv.id &&
      doesProjectMatchFlowVariant(effectiveProject, fv);
    let nextProj = setProjectFlowVariantStepAssignment(
      effectiveProject,
      fvId,
      stepId,
      variantId
    );
    if (wasActiveAndSynced) {
      const targetSub = nextProj.substrates.find((s) => s.id === substrateId);
      if (targetSub) {
        const stepIdx = targetSub.flow.steps.findIndex((s) => s.id === stepId);
        if (stepIdx >= 0) {
          const switched = switchStepVariant(
            targetSub.flow.steps[stepIdx],
            variantId
          );
          const updatedFlow = applyStepUpdateWithMaskSync(
            targetSub.flow,
            stepIdx,
            switched
          );
          nextProj = {
            ...nextProj,
            substrates: nextProj.substrates.map((s) =>
              s.id === substrateId ? { ...s, flow: updatedFlow } : s
            ),
          };
        }
      }
    } else {
      setCompareFlowVariantId(fvId);
    }
    commitProjectUpdate(nextProj);
  };

  const handleCaptureCurrentIntoFlowVariant = (fvId: string) => {
    const activeMap = captureProjectActiveStepVariantMap(effectiveProject);
    const nextProj: ProcessProject = {
      ...effectiveProject,
      activeFlowVariantId: fvId,
      flowVariants: flowVariants.map((fv) =>
        fv.id === fvId ? { ...fv, stepVariantIds: activeMap } : fv
      ),
    };
    if (compareFlowVariantId === fvId) {
      setCompareFlowVariantId(null);
    }
    commitProjectUpdate(nextProj);
  };

  const handleDeleteFlowVariant = (fvId: string) => {
    if (compareFlowVariantId === fvId) {
      setCompareFlowVariantId(null);
    }
    commitProjectUpdate(deleteProjectFlowVariant(effectiveProject, fvId));
  };

  const handleCommitFlowVarRename = () => {
    if (!editingFlowVar) return;
    if (editingFlowVar.draft.trim()) {
      commitProjectUpdate(
        renameProjectFlowVariant(
          effectiveProject,
          editingFlowVar.id,
          editingFlowVar.draft
        )
      );
    }
    setEditingFlowVar(null);
  };

  const handleCycleFlowVarColor = (fvId: string) => {
    commitProjectUpdate(cycleProjectFlowVariantColor(effectiveProject, fvId));
  };

  const filteredSteps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedProjectSteps.filter(({ substrate, subIdx, step, idx }) => {
      const hasBranches = Boolean(step.variants && step.variants.length > 1);
      if (filterMode === 'branched' && !hasBranches) return false;
      if (!q) return true;
      const blockName = step.blockId
        ? blocksBySubAndId.get(`${substrate.id}::${step.blockId}`)?.name || ''
        : '';
      const variantNames = (step.variants || [])
        .map((v) => `${v.name} ${v.title} ${v.type}`)
        .join(' ');
      const haystack = `w${subIdx + 1} ${substrate.name} step ${idx + 1} ${step.title} ${step.type} ${blockName} ${variantNames}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [scopedProjectSteps, filterMode, searchQuery, blocksBySubAndId]);

  const resolvedPreviewEntry = useMemo(() => {
    if (filteredSteps.length === 0) return null;
    if (selectedPreviewStepId) {
      const match = filteredSteps.find(
        (entry) => `${entry.substrate.id}::${entry.step.id}` === selectedPreviewStepId
      );
      if (match) return match;
    }
    const firstBranched = filteredSteps.find(
      (entry) => entry.step.variants && entry.step.variants.length > 1
    );
    return firstBranched || filteredSteps[0];
  }, [filteredSteps, selectedPreviewStepId]);

  const previewStepVariants = useMemo(() => {
    const s = resolvedPreviewEntry?.step;
    if (!s || !s.variants || s.variants.length <= 1) return null;
    return s.variants;
  }, [resolvedPreviewEntry]);

  const resolvedActiveVariant = useMemo(() => {
    if (!resolvedPreviewEntry || !previewStepVariants) return null;
    return getActiveStepVariant(resolvedPreviewEntry.step);
  }, [resolvedPreviewEntry, previewStepVariants]);

  const resolvedCandidateVariant = useMemo(() => {
    if (!previewStepVariants || !previewVariantId) return null;
    return previewStepVariants.find((v) => v.id === previewVariantId) || null;
  }, [previewStepVariants, previewVariantId]);

  const previewSimulations = useMemo(() => {
    if (!isOpen || !showPreviewPane || !resolvedPreviewEntry) return null;
    const { substrate, step, idx } = resolvedPreviewEntry;
    const ownerFlow = substrate.flow;
    const waferWidth = ownerFlow.substrateWidth || 10000;

    const runForVariant = (variantId?: string): SimSnapshot => {
      const baseCandidate = variantId ? switchStepVariant(step, variantId) : step;
      const forceEnableForStepScope = previewScope === 'step';
      const candidateStep: ProcessStep = forceEnableForStepScope
        ? { ...baseCandidate, enabled: true }
        : baseCandidate;
      const tempFlow: ProcessFlow = {
        ...ownerFlow,
        steps: ownerFlow.steps.map((s, sIdx) => (sIdx === idx ? candidateStep : s)),
      };

      let mesh: CrossSectionMesh;
      if (previewScope === 'step') {
        let enabledCountUpToStep = 0;
        for (let i = 0; i <= idx; i++) {
          if (tempFlow.steps[i].enabled) enabledCountUpToStep++;
        }
        mesh = simulateCrossSection(
          tempFlow,
          enabledCountUpToStep - 1,
          effectiveProjectContext
        );
      } else {
        mesh = simulateCrossSection(tempFlow, undefined, effectiveProjectContext);
      }
      const polygons = buildRenderPolygons(mesh, ownerFlow.materials);
      return {
        mesh,
        polygons,
        bounds: computeSnapshotBounds(mesh, polygons, waferWidth),
        stepDisabledInFlow: !step.enabled,
        isFinalDisabledNoOp: previewScope === 'final' && !step.enabled,
      };
    };

    const activeSnap = runForVariant(undefined);
    const candidateSnap =
      resolvedCandidateVariant &&
      resolvedActiveVariant &&
      resolvedCandidateVariant.id !== resolvedActiveVariant.id
        ? runForVariant(resolvedCandidateVariant.id)
        : null;

    let beforeSnap: SimSnapshot | null = null;
    if (previewScope === 'step' && showBeforeStep) {
      let enabledBeforeCount = 0;
      for (let i = 0; i < idx; i++) {
        if (ownerFlow.steps[i].enabled) enabledBeforeCount++;
      }
      const beforeMesh = simulateCrossSection(
        ownerFlow,
        enabledBeforeCount - 1,
        effectiveProjectContext
      );
      const beforePolygons = buildRenderPolygons(beforeMesh, ownerFlow.materials);
      beforeSnap = {
        mesh: beforeMesh,
        polygons: beforePolygons,
        bounds: computeSnapshotBounds(beforeMesh, beforePolygons, waferWidth),
        stepDisabledInFlow: false,
        isFinalDisabledNoOp: false,
      };
    }

    const sharedBounds = mergePreviewBounds([
      activeSnap.bounds,
      candidateSnap?.bounds,
      beforeSnap?.bounds,
    ]);

    const seenMatIds = new Set<string>();
    const activeMaterials: Material[] = [];
    const targetPolygons = (candidateSnap || activeSnap).polygons;
    for (const poly of targetPolygons) {
      if (!seenMatIds.has(poly.materialId)) {
        seenMatIds.add(poly.materialId);
        activeMaterials.push(getMaterialById(ownerFlow.materials, poly.materialId));
      }
    }

    return {
      activeSnap,
      candidateSnap,
      beforeSnap,
      sharedBounds,
      activeMaterials,
    };
  }, [
    isOpen,
    showPreviewPane,
    resolvedPreviewEntry,
    resolvedActiveVariant,
    resolvedCandidateVariant,
    previewScope,
    showBeforeStep,
    effectiveProjectContext,
  ]);

  const activeMatchedFlowVariant = useMemo(() => {
    if (activeFlowVariantId) {
      const explicit = flowVariants.find((fv) => fv.id === activeFlowVariantId);
      if (explicit && doesProjectMatchFlowVariant(effectiveProject, explicit)) {
        return explicit;
      }
    }
    return null;
  }, [effectiveProject, flowVariants, activeFlowVariantId]);

  const modifiedActiveFlowVariant = useMemo(() => {
    if (!activeFlowVariantId) return null;
    const explicit = flowVariants.find((fv) => fv.id === activeFlowVariantId);
    if (explicit && !doesProjectMatchFlowVariant(effectiveProject, explicit)) {
      return explicit;
    }
    return null;
  }, [effectiveProject, flowVariants, activeFlowVariantId]);

  const filteredFlowVariants = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return flowVariants;
    return flowVariants.filter((fv) => {
      if (fv.name.toLowerCase().includes(q)) return true;
      for (const { substrate, subIdx, step, idx } of allBranchedSteps) {
        const varId = fv.stepVariantIds[step.id];
        const varName = step.variants?.find((v) => v.id === varId)?.name || '';
        const hay = `w${subIdx + 1} ${substrate.name} step ${idx + 1} ${step.title} ${varName}`.toLowerCase();
        if (hay.includes(q)) return true;
      }
      return false;
    });
  }, [flowVariants, searchQuery, allBranchedSteps]);

  const matrixFilter = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return {
        columns: flowVariants,
        stepRows: branchedSteps,
        noMatches: false,
      };
    }

    const matchingCols = flowVariants.filter((fv) => fv.name.toLowerCase().includes(q));
    const matchingSteps = branchedSteps.filter(({ substrate, subIdx, step, idx }) => {
      const varText = (step.variants || [])
        .map((v) => `${v.name} ${v.title} ${v.type}`)
        .join(' ');
      const hay = `w${subIdx + 1} ${substrate.name} step ${idx + 1} s${idx + 1} ${step.title} ${step.type} ${varText}`.toLowerCase();
      return hay.includes(q);
    });

    if (matchingCols.length === 0 && matchingSteps.length === 0) {
      return { columns: [], stepRows: [], noMatches: true };
    }
    return {
      columns: matchingCols.length > 0 ? matchingCols : flowVariants,
      stepRows: matchingSteps.length > 0 ? matchingSteps : branchedSteps,
      noMatches: false,
    };
  }, [flowVariants, branchedSteps, searchQuery]);

  const resolvedCompareFlowVariant = useMemo(() => {
    if (!compareFlowVariantId) return null;
    return flowVariants.find((fv) => fv.id === compareFlowVariantId) || null;
  }, [flowVariants, compareFlowVariantId]);

  const flowVariantSimulations = useMemo(() => {
    if (!isOpen || !showPreviewPane || managerTab !== 'flow' || !resolvedPreviewSubstrate) {
      return null;
    }
    const targetSubId = resolvedPreviewSubstrate.id;
    const targetFlow = resolvedPreviewSubstrate.flow;
    const waferWidth = targetFlow.substrateWidth || 10000;

    const runFinalForProject = (
      proj: ProcessProject,
      ctx: SimulationProjectContext
    ): SimSnapshot => {
      const sub =
        proj.substrates.find((s) => s.id === targetSubId) || proj.substrates[0];
      const f = sub.flow;
      const mesh = simulateCrossSection(f, undefined, ctx);
      const polygons = buildRenderPolygons(mesh, f.materials);
      return {
        mesh,
        polygons,
        bounds: computeSnapshotBounds(mesh, polygons, f.substrateWidth || waferWidth),
        stepDisabledInFlow: false,
        isFinalDisabledNoOp: false,
      };
    };

    const activeSnap = runFinalForProject(effectiveProject, effectiveProjectContext);
    let compareSnap: SimSnapshot | null = null;
    if (
      resolvedCompareFlowVariant &&
      !doesProjectMatchFlowVariant(effectiveProject, resolvedCompareFlowVariant)
    ) {
      const compareProject = buildProjectWithFlowVariant(
        effectiveProject,
        resolvedCompareFlowVariant
      );
      const compareContext = buildSimulationProjectContext(compareProject);
      compareSnap = runFinalForProject(compareProject, compareContext);
    }

    const sharedBounds = mergePreviewBounds([activeSnap.bounds, compareSnap?.bounds]);

    const diffSteps: Array<{
      substrateId: string;
      subNum: number;
      subName: string;
      subColor: string;
      stepNumber: number;
      stepTitle: string;
      activeVarName: string;
      compareVarName: string;
    }> = [];
    if (resolvedCompareFlowVariant) {
      for (const { substrate, subIdx, color, step, idx } of allBranchedSteps) {
        const activeVar = getActiveStepVariant(step);
        const cmpVarId = resolvedCompareFlowVariant.stepVariantIds[step.id];
        const cmpVar = cmpVarId
          ? step.variants?.find((v) => v.id === cmpVarId) || activeVar
          : activeVar;
        if (activeVar && cmpVar && activeVar.id !== cmpVar.id) {
          diffSteps.push({
            substrateId: substrate.id,
            subNum: subIdx + 1,
            subName: substrate.name,
            subColor: color,
            stepNumber: idx + 1,
            stepTitle: step.title,
            activeVarName: activeVar.name,
            compareVarName: cmpVar.name,
          });
        }
      }
    }

    const seenMatIds = new Set<string>();
    const activeMaterials: Material[] = [];
    const targetPolygons = (compareSnap || activeSnap).polygons;
    for (const poly of targetPolygons) {
      if (!seenMatIds.has(poly.materialId)) {
        seenMatIds.add(poly.materialId);
        activeMaterials.push(getMaterialById(targetFlow.materials, poly.materialId));
      }
    }

    return {
      targetFlow,
      activeSnap,
      compareSnap,
      sharedBounds,
      diffSteps,
      activeMaterials,
    };
  }, [
    isOpen,
    showPreviewPane,
    managerTab,
    resolvedPreviewSubstrate,
    effectiveProject,
    effectiveProjectContext,
    resolvedCompareFlowVariant,
    allBranchedSteps,
  ]);

  const activeLiveZScaling = useMemo(
    () => ({
      zScale,
      zAspect1to1,
      lockSharedYScale,
      piecewiseMode,
      autoCompression,
      customZConfig,
    }),
    [
      zScale,
      zAspect1to1,
      lockSharedYScale,
      piecewiseMode,
      autoCompression,
      customZConfig,
    ]
  );

  const resolveSubstrateZScaling = useCallback(
    (targetSub?: ProjectSubstrate | null) => {
      if (!targetSub || targetSub.id === effectiveProject.activeSubstrateId) {
        return activeLiveZScaling;
      }
      const savedZ = sanitizeZScalingSettings(targetSub.flow.zScaling);
      if (!savedZ) {
        return activeLiveZScaling;
      }
      return {
        zScale: savedZ.zScale ?? activeLiveZScaling.zScale,
        zAspect1to1: savedZ.zAspect1to1 ?? activeLiveZScaling.zAspect1to1,
        lockSharedYScale:
          savedZ.lockSharedYScale ?? activeLiveZScaling.lockSharedYScale,
        piecewiseMode: savedZ.piecewiseMode ?? 'linear',
        autoCompression:
          savedZ.autoCompression ?? activeLiveZScaling.autoCompression,
        customZConfig: savedZ.customZConfig ?? {
          breakpointsNm: [],
          zoneGains: [1],
        },
      };
    },
    [effectiveProject.activeSubstrateId, activeLiveZScaling]
  );

  const flowPreviewZ = useMemo(
    () => resolveSubstrateZScaling(resolvedPreviewSubstrate),
    [resolveSubstrateZScaling, resolvedPreviewSubstrate]
  );

  const stepPreviewZ = useMemo(
    () => resolveSubstrateZScaling(resolvedPreviewEntry?.substrate),
    [resolveSubstrateZScaling, resolvedPreviewEntry]
  );

  const flowPreviewSharedYBounds = useMemo(() => {
    if (!isOpen || !showPreviewPane || managerTab !== 'flow' || !resolvedPreviewSubstrate) {
      return undefined;
    }
    if (!flowPreviewZ.lockSharedYScale) return undefined;
    if (
      resolvedPreviewSubstrate.id === effectiveProject.activeSubstrateId &&
      lockSharedYScale &&
      sharedYBounds
    ) {
      return sharedYBounds;
    }
    return computeFlowSharedYBounds(
      resolvedPreviewSubstrate.flow,
      false,
      true,
      effectiveProjectContext
    );
  }, [
    isOpen,
    showPreviewPane,
    managerTab,
    resolvedPreviewSubstrate,
    flowPreviewZ.lockSharedYScale,
    effectiveProject.activeSubstrateId,
    lockSharedYScale,
    sharedYBounds,
    effectiveProjectContext,
  ]);

  const stepPreviewSharedYBounds = useMemo(() => {
    if (!isOpen || !showPreviewPane || managerTab !== 'steps' || !resolvedPreviewEntry) {
      return undefined;
    }
    if (!stepPreviewZ.lockSharedYScale) return undefined;
    const ownerSub = resolvedPreviewEntry.substrate;
    if (
      ownerSub.id === effectiveProject.activeSubstrateId &&
      lockSharedYScale &&
      sharedYBounds
    ) {
      return sharedYBounds;
    }
    return computeFlowSharedYBounds(
      ownerSub.flow,
      false,
      true,
      effectiveProjectContext
    );
  }, [
    isOpen,
    showPreviewPane,
    managerTab,
    resolvedPreviewEntry,
    stepPreviewZ.lockSharedYScale,
    effectiveProject.activeSubstrateId,
    lockSharedYScale,
    sharedYBounds,
    effectiveProjectContext,
  ]);

  if (!isOpen) return null;

  const flowWaferWidth =
    flowVariantSimulations?.targetFlow.substrateWidth ||
    resolvedPreviewSubstrate?.flow.substrateWidth ||
    flow.substrateWidth ||
    10000;
  const stepWaferWidth =
    resolvedPreviewEntry?.substrate.flow.substrateWidth ||
    flow.substrateWidth ||
    10000;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-950/80 backdrop-blur-md">
      <div
        className={`w-full ${
          showPreviewPane
            ? managerTab === 'flow' && flowViewMode === 'matrix'
              ? 'max-w-7xl'
              : 'max-w-6xl'
            : 'max-w-4xl'
        } max-h-[92dvh] sm:max-h-[88vh] flex flex-col rounded-2xl bg-slate-900 border border-slate-800 shadow-2xl overflow-hidden text-slate-100 animate-in fade-in zoom-in-95 duration-150 transition-[max-width] duration-200`}
      >
        {/* Modal Header */}
        <div className="px-4 py-3 sm:px-6 sm:py-4 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-gradient-to-tr from-violet-600 to-indigo-600 flex items-center justify-center text-white shadow-md shadow-violet-950/50 shrink-0">
              <GitBranch className="w-4.5 h-4.5" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm sm:text-base font-bold text-slate-50 tracking-tight">
                  Process Variant Manager
                </h2>
                <span className="px-2 py-0.5 rounded-md bg-violet-500/15 border border-violet-500/35 text-violet-300 font-mono text-[10px] font-semibold">
                  {flowVariants.length} {hasMultipleSubstrates ? 'Project ' : ''}Flow{' '}
                  {flowVariants.length === 1 ? 'Variant' : 'Variants'}
                  {' · '}
                  {branchedStepsCount} {branchedStepsCount === 1 ? 'Branched Step' : 'Branched Steps'}
                  {hasMultipleSubstrates ? ` · ${substratesList.length} Wafers` : ''}
                </span>
              </div>
              <p className="text-xs text-slate-400 truncate">
                {hasMultipleSubstrates
                  ? 'Assign project-level Flow Variants across all substrates or branch steps on any wafer.'
                  : 'Assign step variant combinations into reusable Process Flow Variants or branch individual steps.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Mode Switcher: Flow Variants vs Step Variants */}
            <div className="inline-flex items-center bg-slate-950 border border-slate-800 rounded-lg p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setManagerTab('flow')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-semibold transition-colors ${
                  managerTab === 'flow'
                    ? 'bg-violet-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Workflow className="w-3.5 h-3.5" />
                <span>Flow Variants ({flowVariants.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setManagerTab('steps')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-semibold transition-colors ${
                  managerTab === 'steps'
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <GitBranch className="w-3.5 h-3.5" />
                <span>Step Variants ({branchedStepsCount})</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowPreviewPane((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                showPreviewPane
                  ? 'bg-sky-500/15 border-sky-500/45 text-sky-300 hover:bg-sky-500/25'
                  : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-slate-50 hover:bg-slate-700'
              }`}
              title={
                showPreviewPane
                  ? 'Hide cross-section preview'
                  : 'Show cross-section preview'
              }
            >
              {showPreviewPane ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">Cross-Section</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-50 hover:bg-slate-800 transition-colors"
              title="Close Variant Manager"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Filter & Batch Quick-Select Toolbar */}
        <div className="px-4 py-2.5 sm:px-6 bg-slate-950/60 border-b border-slate-800/90 space-y-2 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Search Box */}
            <div className="relative flex-1 min-w-[180px] max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  managerTab === 'flow'
                    ? 'Search flow variants, wafers, or assigned steps...'
                    : 'Search wafers, steps, or variant names...'
                }
                className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-slate-900 border border-slate-700/80 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-violet-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {managerTab === 'flow' ? (
              <div className="flex flex-wrap items-center gap-2">
                {activeMatchedFlowVariant ? (
                  <span
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-[11px] font-semibold text-emerald-200"
                    title="All substrates in this project match this flow variant"
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: activeMatchedFlowVariant.color || '#10b981' }}
                    />
                    <span>Active: {activeMatchedFlowVariant.name}</span>
                  </span>
                ) : modifiedActiveFlowVariant ? (
                  <span
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/40 text-[11px] font-medium text-amber-200"
                    title="Step variants were modified after activating this flow variant"
                  >
                    <span>Modified from {modifiedActiveFlowVariant.name}</span>
                  </span>
                ) : branchedStepsCount > 0 && flowVariants.length > 0 ? (
                  <span className="text-[11px] text-slate-400 font-mono">
                    Custom project combination
                  </span>
                ) : null}

                {flowVariants.length > 0 && branchedStepsCount > 0 && (
                  <div className="inline-flex items-center bg-slate-900 border border-slate-800 rounded-lg p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setFlowViewMode('matrix')}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium transition-colors ${
                        flowViewMode === 'matrix'
                          ? 'bg-violet-600 text-white shadow-sm'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                      title="Matrix table: step variants as rows, flow variants as columns"
                    >
                      <Table2 className="w-3 h-3" />
                      <span>Matrix</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setFlowViewMode('cards')}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium transition-colors ${
                        flowViewMode === 'cards'
                          ? 'bg-violet-600 text-white shadow-sm'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                      title="Card list view"
                    >
                      <LayoutList className="w-3 h-3" />
                      <span>Cards</span>
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  disabled={branchedStepsCount === 0}
                  onClick={() => handleCreateFlowVariant()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-40 disabled:pointer-events-none text-white text-xs font-semibold shadow-sm transition-colors"
                  title={
                    branchedStepsCount === 0
                      ? 'Branch at least one step first to create a flow variant'
                      : 'Create a new Project Flow Variant from the current active step combination across all substrates'
                  }
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Flow Variant</span>
                </button>
              </div>
            ) : (
              /* Scope Toggle: Branched Only vs All Steps */
              <div className="flex items-center gap-2">
                {branchedStepsCount > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      handleCreateFlowVariant({ switchToFlowTab: true })
                    }
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-violet-600/20 hover:bg-violet-600/35 border border-violet-500/45 text-violet-200 text-[11px] font-semibold transition-colors"
                    title="Save the current active step combination across all substrates as a named Flow Variant"
                  >
                    <Workflow className="w-3.5 h-3.5 text-violet-400" />
                    <span>Save as Flow Variant</span>
                  </button>
                )}
                <div className="flex items-center bg-slate-900 border border-slate-800 rounded-lg p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setFilterMode('branched')}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                      filterMode === 'branched'
                        ? 'bg-violet-600 text-white shadow-sm'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Branched ({branchedSteps.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterMode('all')}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                      filterMode === 'all'
                        ? 'bg-sky-600 text-white shadow-sm'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    All Steps ({scopedProjectSteps.length})
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Multi-Substrate Wafer Filter Strip */}
          {hasMultipleSubstrates && (
            <div className="flex items-center gap-1.5 flex-wrap pt-0.5 text-[11px]">
              <span className="inline-flex items-center gap-1 text-slate-400 font-medium mr-1">
                <Layers className="w-3 h-3 text-sky-400" />
                <span>Wafer Scope:</span>
              </span>
              <button
                type="button"
                onClick={() => setSubstrateFilter('all')}
                className={`px-2 py-0.5 rounded-md border font-medium transition-colors ${
                  effectiveSubstrateFilter === 'all'
                    ? 'bg-sky-600/25 border-sky-400/60 text-sky-100'
                    : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                }`}
              >
                All Wafers ({allBranchedSteps.length} branched)
              </button>
              {substratesList.map((sub, sIdx) => {
                const subColor =
                  sub.color || SUBSTRATE_PALETTE[sIdx % SUBSTRATE_PALETTE.length];
                const isSelected = effectiveSubstrateFilter === sub.id;
                const isActSub = sub.id === effectiveProject.activeSubstrateId;
                const bCount = branchedCountBySubId.get(sub.id) || 0;
                return (
                  <button
                    key={`sub_filter_${sub.id}`}
                    type="button"
                    onClick={() => {
                      setSubstrateFilter(sub.id);
                      setPreviewFlowSubstrateId(sub.id);
                    }}
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border font-medium transition-colors ${
                      isSelected
                        ? 'bg-slate-800 border-sky-400/60 text-slate-50 shadow-sm'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                    }`}
                    title={`${sub.name} (${getSubstrateRoleLabel(sub.role)}) · ${bCount} branched step${bCount === 1 ? '' : 's'}`}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: subColor }}
                    />
                    <span className="font-mono text-[10px] text-slate-300">
                      W{sIdx + 1}
                    </span>
                    <span className="truncate max-w-[120px]">{sub.name}</span>
                    {isActSub && (
                      <span className="px-1 rounded bg-sky-500/20 text-sky-300 text-[9px] font-mono uppercase">
                        Active
                      </span>
                    )}
                    <span className="text-[10px] font-mono text-slate-500">
                      ({bCount})
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Flow-wide Batch Switcher (in Step Variants tab when multiple steps share variant names) */}
          {managerTab === 'steps' && sharedVariantNames.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap pt-1 text-[11px]">
              <span className="inline-flex items-center gap-1 text-slate-400 font-medium mr-1">
                <Sparkles className="w-3 h-3 text-violet-400" />
                <span>Quick Switch All:</span>
              </span>
              {sharedVariantNames.map((entry) => (
                <button
                  key={entry.label}
                  type="button"
                  onClick={() => handleBulkActivateByName(entry.label)}
                  className="px-2 py-0.5 rounded-md bg-violet-500/15 hover:bg-violet-500/30 border border-violet-500/35 text-violet-200 font-medium transition-colors"
                  title={`Activate "${entry.label}" on all ${entry.count} steps containing it`}
                >
                  {entry.label} ({entry.count})
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Main Split Body: Left List + Right Cross-Section Preview */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {/* Scrollable List */}
          <div className="flex-1 min-w-0 overflow-y-auto p-4 sm:p-5 space-y-3 bg-slate-950/40">
            {managerTab === 'flow' ? (
              branchedStepsCount === 0 ? (
                <div className="py-12 px-4 text-center space-y-3 rounded-2xl border border-dashed border-slate-800 bg-slate-900/40">
                  <Workflow className="w-9 h-9 text-violet-400/70 mx-auto" />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-slate-200">
                      Branch at least one process step first
                    </p>
                    <p className="text-xs text-slate-400 max-w-md mx-auto">
                      Project Flow Variants let you save and switch combinations of step variants across {hasMultipleSubstrates ? 'all substrates' : 'the process flow'}. Branch one or more steps in Step Variants to get started.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setManagerTab('steps');
                      setFilterMode('all');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold shadow-sm transition-colors"
                  >
                    <GitBranch className="w-3.5 h-3.5" />
                    <span>Go to Step Variants</span>
                  </button>
                </div>
              ) : branchedSteps.length === 0 ? (
                <div className="py-10 px-4 text-center space-y-3 rounded-2xl border border-dashed border-slate-800 bg-slate-900/40">
                  <Workflow className="w-8 h-8 text-slate-500 mx-auto" />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-slate-200">
                      No branched steps in this wafer filter
                    </p>
                    <p className="text-xs text-slate-400 max-w-md mx-auto">
                      Flow Variants still include branched steps from other substrates. Switch Wafer Scope to All Wafers or branch a step on this wafer.
                    </p>
                  </div>
                  <div className="flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSubstrateFilter('all')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold transition-colors"
                    >
                      <span>Show All Wafers</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setManagerTab('steps');
                        setFilterMode('all');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold transition-colors"
                    >
                      <span>Browse Steps</span>
                    </button>
                  </div>
                </div>
              ) : flowVariants.length === 0 ? (
                <div className="py-10 px-4 text-center space-y-4 rounded-2xl border border-dashed border-violet-500/35 bg-slate-900/45">
                  <Workflow className="w-9 h-9 text-violet-400 mx-auto" />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-slate-100">
                      No Project Flow Variants defined yet
                    </p>
                    <p className="text-xs text-slate-400 max-w-lg mx-auto">
                      You have {allBranchedSteps.length} branched {allBranchedSteps.length === 1 ? 'step' : 'steps'}
                      {hasMultipleSubstrates ? ` across ${substratesList.length} wafers` : ''}. Create Flow Variants to assign specific step variant combinations and switch or compare entire project routes in one click.
                    </p>
                  </div>
                  <div className="max-w-md mx-auto text-left rounded-xl bg-slate-950/75 border border-slate-800 p-3 space-y-1.5">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                      Current Active Combination
                    </div>
                    {allBranchedSteps.map(({ substrate, subIdx, color, step, idx }) => {
                      const act = getActiveStepVariant(step);
                      return (
                        <div
                          key={`${substrate.id}_${step.id}`}
                          className="flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="text-slate-300 truncate flex items-center gap-1.5 min-w-0">
                            {hasMultipleSubstrates && (
                              <span
                                className="inline-flex items-center gap-1 px-1 py-0 rounded bg-slate-900 border border-slate-700 font-mono text-[9.5px] text-slate-300 shrink-0"
                                title={substrate.name}
                              >
                                <span
                                  className="w-1.5 h-1.5 rounded-full shrink-0"
                                  style={{ backgroundColor: color }}
                                />
                                W{subIdx + 1}
                              </span>
                            )}
                            <span className="font-mono text-sky-400 shrink-0">S{idx + 1}</span>
                            <span className="truncate">{step.title}</span>
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-violet-500/15 border border-violet-500/35 text-violet-200 font-mono text-[10px] shrink-0">
                            {act?.name || 'Baseline'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCreateFlowVariant({ activate: true })}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold shadow-sm transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Create First Flow Variant (Baseline Flow)</span>
                  </button>
                </div>
              ) : flowViewMode === 'matrix' ? (
                matrixFilter.noMatches ? (
                  <div className="py-10 px-4 text-center space-y-2 rounded-2xl border border-dashed border-slate-800 bg-slate-900/40">
                    <p className="text-sm font-semibold text-slate-200">
                      No matching Flow Variants or Step Variants
                    </p>
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="text-xs text-sky-400 hover:underline"
                    >
                      Clear search filter
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                      <span>
                        Check one step variant per step in each Project Flow Variant column.
                      </span>
                      <span className="font-mono text-[10px] text-slate-500">
                        {matrixFilter.stepRows.length} branched{' '}
                        {matrixFilter.stepRows.length === 1 ? 'step' : 'steps'} ×{' '}
                        {matrixFilter.columns.length} flow{' '}
                        {matrixFilter.columns.length === 1 ? 'variant' : 'variants'}
                      </span>
                    </div>

                    <div className="overflow-auto rounded-xl border border-slate-800 bg-slate-900/75 shadow-lg max-h-[60vh]">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr>
                            <th className="sticky left-0 top-0 z-20 min-w-[240px] max-w-[300px] bg-slate-950 border-b border-r border-slate-800 px-3 py-2.5 align-bottom">
                              <div className="text-[11px] font-bold text-slate-200">
                                {hasMultipleSubstrates ? 'Wafer / Step / Variant' : 'Step / Step Variant'}
                              </div>
                              <div className="text-[10px] font-normal text-slate-500">
                                Rows = available step variants
                              </div>
                            </th>

                            {matrixFilter.columns.map((fv) => {
                              const matchesLive = doesProjectMatchFlowVariant(effectiveProject, fv);
                              const isMarkedActive = activeFlowVariantId === fv.id;
                              const isActiveExact = isMarkedActive && matchesLive;
                              const isModifiedActive = isMarkedActive && !matchesLive;
                              const isComparing =
                                showPreviewPane &&
                                !matchesLive &&
                                resolvedCompareFlowVariant?.id === fv.id;
                              const isEditingThis = editingFlowVar?.id === fv.id;
                              const accentColor = fv.color || '#8b5cf6';

                              return (
                                <th
                                  key={`col_${fv.id}`}
                                  className={`sticky top-0 z-10 min-w-[168px] border-b border-r last:border-r-0 border-slate-800 px-2.5 py-2 align-top transition-colors ${
                                    isActiveExact
                                      ? 'bg-violet-950/85'
                                      : isComparing
                                      ? 'bg-sky-950/85'
                                      : isModifiedActive
                                      ? 'bg-amber-950/60'
                                      : 'bg-slate-950/95'
                                  }`}
                                >
                                  <div className="space-y-1.5">
                                    {/* Column Title & Color / Radio */}
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (!matchesLive || !isMarkedActive) {
                                            handleActivateFlowVariant(fv.id);
                                          }
                                        }}
                                        className={`shrink-0 transition-colors ${
                                          isActiveExact
                                            ? 'text-violet-400'
                                            : matchesLive
                                            ? 'text-emerald-400 hover:text-violet-300'
                                            : 'text-slate-600 hover:text-violet-300'
                                        }`}
                                        title={
                                          isActiveExact
                                            ? 'Currently active Project Flow Variant'
                                            : `Activate "${fv.name}" across all substrates`
                                        }
                                      >
                                        {isActiveExact ? (
                                          <CheckCircle2 className="w-4 h-4" />
                                        ) : (
                                          <Circle className="w-4 h-4" />
                                        )}
                                      </button>

                                      <button
                                        type="button"
                                        onClick={() => handleCycleFlowVarColor(fv.id)}
                                        className="w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-white/25 hover:scale-110 transition-transform"
                                        style={{ backgroundColor: accentColor }}
                                        title="Cycle flow variant color"
                                      />

                                      {isEditingThis ? (
                                        <div className="flex items-center gap-1 min-w-0 flex-1">
                                          <input
                                            type="text"
                                            autoFocus
                                            value={editingFlowVar.draft}
                                            onChange={(e) =>
                                              setEditingFlowVar({
                                                ...editingFlowVar,
                                                draft: e.target.value,
                                              })
                                            }
                                            onKeyDown={(e) => {
                                              if (e.key === 'Enter') handleCommitFlowVarRename();
                                              if (e.key === 'Escape') setEditingFlowVar(null);
                                            }}
                                            onBlur={handleCommitFlowVarRename}
                                            className="px-1.5 py-0.5 rounded bg-slate-900 border border-violet-400 text-xs font-semibold text-slate-50 focus:outline-none w-full min-w-[90px]"
                                          />
                                          <button
                                            type="button"
                                            onMouseDown={(e) => {
                                              e.preventDefault();
                                              handleCommitFlowVarRename();
                                            }}
                                            className="p-0.5 rounded text-emerald-400 hover:bg-slate-800 shrink-0"
                                            title="Save name"
                                          >
                                            <Check className="w-3.5 h-3.5" />
                                          </button>
                                        </div>
                                      ) : (
                                        <span
                                          className="text-xs font-bold text-slate-100 truncate"
                                          title={fv.name}
                                        >
                                          {fv.name}
                                        </span>
                                      )}
                                    </div>

                                    {/* Status Pills */}
                                    <div className="flex items-center gap-1 flex-wrap min-h-[18px]">
                                      {isActiveExact && (
                                        <span className="px-1.5 py-0 rounded bg-violet-500/25 border border-violet-400/50 text-[9px] font-mono font-bold uppercase text-violet-200">
                                          Active
                                        </span>
                                      )}
                                      {isModifiedActive && (
                                        <span className="px-1.5 py-0 rounded bg-amber-500/20 border border-amber-400/50 text-[9px] font-mono font-bold uppercase text-amber-200">
                                          Modified
                                        </span>
                                      )}
                                      {!isMarkedActive && matchesLive && (
                                        <span className="px-1.5 py-0 rounded bg-emerald-500/15 border border-emerald-500/40 text-[9px] font-mono font-bold uppercase text-emerald-300">
                                          Live
                                        </span>
                                      )}
                                      {isComparing && (
                                        <span className="px-1.5 py-0 rounded bg-sky-500/20 border border-sky-400/50 text-[9px] font-mono font-bold uppercase text-sky-200">
                                          Comparing
                                        </span>
                                      )}
                                    </div>

                                    {/* Column Quick Actions */}
                                    <div className="flex items-center gap-1 pt-0.5">
                                      {isModifiedActive && (
                                        <button
                                          type="button"
                                          onClick={() => handleCaptureCurrentIntoFlowVariant(fv.id)}
                                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-[10px] font-medium text-amber-200 transition-colors"
                                          title="Update this Flow Variant to save the current live step selections across all wafers"
                                        >
                                          <RefreshCw className="w-2.5 h-2.5" />
                                          <span>Save Live</span>
                                        </button>
                                      )}

                                      {!isActiveExact && (
                                        <button
                                          type="button"
                                          onClick={() => handleActivateFlowVariant(fv.id)}
                                          className="px-1.5 py-0.5 rounded bg-violet-600/25 hover:bg-violet-600 border border-violet-500/45 text-[10px] font-semibold text-violet-200 hover:text-white transition-colors"
                                          title={`Activate all step variants assigned to "${fv.name}"`}
                                        >
                                          {isModifiedActive ? 'Re-apply' : 'Activate'}
                                        </button>
                                      )}

                                      {!matchesLive && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setCompareFlowVariantId(isComparing ? null : fv.id);
                                            setShowPreviewPane(true);
                                          }}
                                          className={`p-1 rounded border transition-colors ${
                                            isComparing
                                              ? 'bg-sky-500/25 border-sky-400/60 text-sky-200'
                                              : 'bg-slate-900 hover:bg-slate-800 border-slate-700/80 text-slate-400 hover:text-sky-300'
                                          }`}
                                          title={
                                            isComparing
                                              ? 'Stop comparing'
                                              : `Compare "${fv.name}" final wafer against active flow`
                                          }
                                        >
                                          <Eye className="w-3 h-3" />
                                        </button>
                                      )}

                                      <button
                                        type="button"
                                        onClick={() =>
                                          setEditingFlowVar({ id: fv.id, draft: fv.name })
                                        }
                                        className="p-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-slate-400 hover:text-slate-50 transition-colors"
                                        title="Rename flow variant"
                                      >
                                        <Edit2 className="w-3 h-3" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleCloneFlowVariant(fv.id)}
                                        className="p-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-slate-400 hover:text-sky-300 transition-colors"
                                        title="Duplicate flow variant"
                                      >
                                        <Copy className="w-3 h-3" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteFlowVariant(fv.id)}
                                        className="p-1 rounded bg-slate-900 hover:bg-rose-950/60 border border-slate-700/80 hover:border-rose-500/40 text-slate-400 hover:text-rose-400 transition-colors"
                                        title={`Delete "${fv.name}"`}
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    </div>
                                  </div>
                                </th>
                              );
                            })}
                          </tr>
                        </thead>

                        <tbody>
                          {matrixFilter.stepRows.map((entry, rowIdx) => {
                            const { substrate, subIdx, color, roleLabel, step, idx } = entry;
                            const variants = step.variants || [];
                            const liveActiveVar = getActiveStepVariant(step);
                            const prevSubId =
                              rowIdx > 0 ? matrixFilter.stepRows[rowIdx - 1].substrate.id : null;
                            const showWaferBanner =
                              hasMultipleSubstrates && substrate.id !== prevSubId;

                            return (
                              <React.Fragment key={`matrix_step_${substrate.id}_${step.id}`}>
                                {showWaferBanner && (
                                  <tr className="bg-slate-900/95 border-t border-slate-700/80">
                                    <td className="sticky left-0 z-10 bg-slate-900 border-r border-slate-800 px-3 py-1.5">
                                      <div className="flex items-center gap-2">
                                        <span
                                          className="w-2 h-2 rounded-full shrink-0"
                                          style={{ backgroundColor: color }}
                                        />
                                        <span className="font-mono text-[10px] font-bold text-slate-300">
                                          W{subIdx + 1}
                                        </span>
                                        <span className="text-[11px] font-semibold text-slate-100 truncate">
                                          {substrate.name}
                                        </span>
                                        <span className="px-1.5 py-0 rounded bg-slate-800 border border-slate-700 text-[9px] font-mono uppercase text-slate-400">
                                          {roleLabel}
                                        </span>
                                      </div>
                                    </td>
                                    <td
                                      colSpan={matrixFilter.columns.length}
                                      className="bg-slate-900/60 px-3 py-1 text-[10px] font-mono text-slate-500"
                                    >
                                      {substrate.flow.title}
                                    </td>
                                  </tr>
                                )}

                                {/* Step Group Header Row */}
                                <tr className="bg-slate-950/90 border-t border-slate-800">
                                  <td className="sticky left-0 z-10 bg-slate-950 border-r border-slate-800 px-3 py-1.5">
                                    <div className="flex items-center justify-between gap-2">
                                      <div className="flex items-center gap-1.5 min-w-0">
                                        {hasMultipleSubstrates && (
                                          <span
                                            className="inline-flex items-center gap-1 px-1 py-0 rounded bg-slate-900 border border-slate-700 font-mono text-[9.5px] font-bold text-slate-300 shrink-0"
                                            title={substrate.name}
                                          >
                                            <span
                                              className="w-1.5 h-1.5 rounded-full shrink-0"
                                              style={{ backgroundColor: color }}
                                            />
                                            W{subIdx + 1}
                                          </span>
                                        )}
                                        <span className="px-1.5 py-0 rounded bg-slate-800 border border-slate-700 font-mono text-[10px] font-bold text-sky-400 shrink-0">
                                          S{idx + 1}
                                        </span>
                                        <span
                                          className="text-[11.5px] font-bold text-slate-100 truncate"
                                          title={step.title}
                                        >
                                          {step.title}
                                        </span>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setSelectedPreviewStepId(`${substrate.id}::${step.id}`);
                                          setPreviewVariantId(null);
                                          setManagerTab('steps');
                                        }}
                                        className="p-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-slate-400 hover:text-slate-100 transition-colors shrink-0"
                                        title={`Edit ${hasMultipleSubstrates ? `W${subIdx + 1} ` : ''}Step ${idx + 1} variants`}
                                      >
                                        <ArrowUpRight className="w-3 h-3" />
                                      </button>
                                    </div>
                                  </td>

                                  {matrixFilter.columns.map((fv) => {
                                    const assignedVarId = fv.stepVariantIds[step.id];
                                    const assignedVar = assignedVarId
                                      ? variants.find((v) => v.id === assignedVarId)
                                      : undefined;
                                    const differsFromLive = Boolean(
                                      assignedVar &&
                                        liveActiveVar &&
                                        assignedVar.id !== liveActiveVar.id
                                    );
                                    return (
                                      <td
                                        key={`summary_${fv.id}_${substrate.id}_${step.id}`}
                                        className="border-r last:border-r-0 border-slate-800/80 px-2.5 py-1.5 text-center"
                                      >
                                        {assignedVar ? (
                                          <span
                                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono ${
                                              differsFromLive
                                                ? 'bg-sky-500/10 border border-sky-500/30 text-sky-300'
                                                : 'bg-slate-900 border border-slate-800 text-slate-300'
                                            }`}
                                          >
                                            <span className="truncate max-w-[125px]">
                                              {assignedVar.name}
                                            </span>
                                          </span>
                                        ) : (
                                          <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[9.5px] font-mono text-amber-300">
                                            Unassigned
                                          </span>
                                        )}
                                      </td>
                                    );
                                  })}
                                </tr>

                                {/* Step Variant Sub-Rows */}
                                {variants.map((variant) => {
                                  const isLiveVariant = liveActiveVar?.id === variant.id;
                                  const varSummary = formatVariantSummary(variant, substrate.flow);
                                  return (
                                    <tr
                                      key={`matrix_var_${substrate.id}_${step.id}_${variant.id}`}
                                      className="border-t border-slate-800/70 hover:bg-slate-800/30 transition-colors"
                                    >
                                      <td className="sticky left-0 z-10 bg-slate-900/95 border-r border-slate-800 px-3 py-2 pl-5">
                                        <div className="space-y-0.5 min-w-0">
                                          <div className="flex items-center gap-1.5">
                                            <span className="text-xs font-semibold text-slate-200 truncate">
                                              {variant.name}
                                            </span>
                                            {isLiveVariant && (
                                              <span
                                                className="px-1 py-0 rounded bg-emerald-500/15 border border-emerald-500/35 text-[9px] font-mono font-bold uppercase text-emerald-300 shrink-0"
                                                title="Currently active in the live flow"
                                              >
                                                Live
                                              </span>
                                            )}
                                          </div>
                                          <div
                                            className="text-[10.5px] font-mono text-slate-400 truncate max-w-[250px]"
                                            title={varSummary}
                                          >
                                            {varSummary}
                                          </div>
                                        </div>
                                      </td>

                                      {matrixFilter.columns.map((fv) => {
                                        const isChecked = fv.stepVariantIds[step.id] === variant.id;
                                        const accentColor = fv.color || '#8b5cf6';

                                        return (
                                          <td
                                            key={`cell_${fv.id}_${substrate.id}_${step.id}_${variant.id}`}
                                            className="border-r last:border-r-0 border-slate-800/70 p-0 text-center align-middle"
                                            style={
                                              isChecked
                                                ? { backgroundColor: `${accentColor}16` }
                                                : undefined
                                            }
                                          >
                                            <button
                                              type="button"
                                              role="checkbox"
                                              aria-checked={isChecked}
                                              aria-label={`Assign "${variant.name}" for ${hasMultipleSubstrates ? `W${subIdx + 1} ` : ''}Step ${
                                                idx + 1
                                              } (${step.title}) in "${fv.name}"`}
                                              title={
                                                isChecked
                                                  ? `Selected "${variant.name}" in "${fv.name}"`
                                                  : `Check to use "${variant.name}" for ${hasMultipleSubstrates ? `W${subIdx + 1} ` : ''}Step ${
                                                      idx + 1
                                                    } in "${fv.name}"`
                                              }
                                              onClick={() =>
                                                handleAssignFlowVariantStep(
                                                  fv.id,
                                                  substrate.id,
                                                  step.id,
                                                  variant.id
                                                )
                                              }
                                              className="group/cell w-full h-full min-h-[44px] flex items-center justify-center px-3 py-2 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-400"
                                            >
                                              <span
                                                className={`w-5 h-5 rounded-md border flex items-center justify-center transition-all ${
                                                  isChecked
                                                    ? 'shadow-sm scale-105'
                                                    : 'border-slate-700 bg-slate-950/80 group-hover/cell:border-slate-400 group-hover/cell:bg-slate-800/70'
                                                }`}
                                                style={
                                                  isChecked
                                                    ? {
                                                        backgroundColor: accentColor,
                                                        borderColor: accentColor,
                                                      }
                                                    : undefined
                                                }
                                              >
                                                {isChecked && (
                                                  <Check className="w-3.5 h-3.5 text-white stroke-[3]" />
                                                )}
                                              </span>
                                            </button>
                                          </td>
                                        );
                                      })}
                                    </tr>
                                  );
                                })}
                              </React.Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )
              ) : filteredFlowVariants.length === 0 ? (
                <div className="py-10 px-4 text-center space-y-2 rounded-2xl border border-dashed border-slate-800 bg-slate-900/40">
                  <p className="text-sm font-semibold text-slate-200">
                    No matching Flow Variants
                  </p>
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="text-xs text-sky-400 hover:underline"
                  >
                    Clear search filter
                  </button>
                </div>
              ) : (
                filteredFlowVariants.map((fv) => {
                  const matchesLive = doesProjectMatchFlowVariant(effectiveProject, fv);
                  const isMarkedActive = activeFlowVariantId === fv.id;
                  const isActiveExact = isMarkedActive && matchesLive;
                  const isModifiedActive = isMarkedActive && !matchesLive;
                  const isComparing =
                    showPreviewPane &&
                    !matchesLive &&
                    resolvedCompareFlowVariant?.id === fv.id;
                  const isEditingThis = editingFlowVar?.id === fv.id;
                  const accentColor = fv.color || '#8b5cf6';

                  return (
                    <div
                      key={fv.id}
                      className={`rounded-xl border transition-all overflow-hidden ${
                        isActiveExact
                          ? 'bg-violet-950/20 border-violet-400/70 ring-1 ring-violet-400/40'
                          : isComparing
                          ? 'bg-sky-950/20 border-sky-400/65 ring-1 ring-sky-400/35'
                          : isModifiedActive
                          ? 'bg-amber-950/15 border-amber-500/45'
                          : 'bg-slate-900/80 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      {/* Flow Variant Card Header */}
                      <div className="px-3.5 py-2.5 bg-slate-900/95 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() => {
                              if (!matchesLive || !isMarkedActive) {
                                handleActivateFlowVariant(fv.id);
                              }
                            }}
                            className={`shrink-0 transition-colors ${
                              isActiveExact
                                ? 'text-violet-400'
                                : matchesLive
                                ? 'text-emerald-400 hover:text-violet-300'
                                : 'text-slate-600 hover:text-violet-300'
                            }`}
                            title={
                              isActiveExact
                                ? 'Currently active Project Flow Variant'
                                : `Activate "${fv.name}" across all substrates`
                            }
                          >
                            {isActiveExact ? (
                              <CheckCircle2 className="w-4.5 h-4.5" />
                            ) : (
                              <Circle className="w-4.5 h-4.5" />
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => handleCycleFlowVarColor(fv.id)}
                            className="w-3 h-3 rounded-full shrink-0 ring-1 ring-white/25 hover:scale-110 transition-transform"
                            style={{ backgroundColor: accentColor }}
                            title="Cycle flow variant color"
                          />

                          {isEditingThis ? (
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                autoFocus
                                value={editingFlowVar.draft}
                                onChange={(e) =>
                                  setEditingFlowVar({ ...editingFlowVar, draft: e.target.value })
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') handleCommitFlowVarRename();
                                  if (e.key === 'Escape') setEditingFlowVar(null);
                                }}
                                onBlur={handleCommitFlowVarRename}
                                className="px-2 py-0.5 rounded bg-slate-950 border border-violet-400 text-xs font-semibold text-slate-50 focus:outline-none w-48"
                              />
                              <button
                                type="button"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  handleCommitFlowVarRename();
                                }}
                                className="p-1 rounded text-emerald-400 hover:bg-slate-800"
                                title="Save name"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2 flex-wrap min-w-0">
                              <span className="text-xs sm:text-sm font-bold text-slate-50 truncate">
                                {fv.name}
                              </span>
                              {isActiveExact && (
                                <span className="px-1.5 py-0.2 rounded bg-violet-500/25 border border-violet-400/50 text-[9px] font-mono font-bold uppercase text-violet-200">
                                  Active
                                </span>
                              )}
                              {isModifiedActive && (
                                <span className="px-1.5 py-0.2 rounded bg-amber-500/20 border border-amber-400/50 text-[9px] font-mono font-bold uppercase text-amber-200">
                                  Modified
                                </span>
                              )}
                              {!isMarkedActive && matchesLive && (
                                <span className="px-1.5 py-0.2 rounded bg-emerald-500/15 border border-emerald-500/40 text-[9px] font-mono font-bold uppercase text-emerald-300">
                                  Matches Live
                                </span>
                              )}
                              {isComparing && (
                                <span className="px-1.5 py-0.2 rounded bg-sky-500/20 border border-sky-400/50 text-[9px] font-mono font-bold uppercase text-sky-200">
                                  Comparing
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {isModifiedActive && (
                            <button
                              type="button"
                              onClick={() => handleCaptureCurrentIntoFlowVariant(fv.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-[11px] font-medium text-amber-200 transition-colors"
                              title="Update this Flow Variant to save the current live step selections across all wafers"
                            >
                              <RefreshCw className="w-3 h-3" />
                              <span className="hidden sm:inline">Update to Live</span>
                            </button>
                          )}

                          {!matchesLive && (
                            <button
                              type="button"
                              onClick={() => {
                                setCompareFlowVariantId(isComparing ? null : fv.id);
                                setShowPreviewPane(true);
                              }}
                              className={`p-1.5 rounded-lg border transition-colors ${
                                isComparing
                                  ? 'bg-sky-500/25 border-sky-400/60 text-sky-200'
                                  : 'bg-slate-900 hover:bg-slate-800 border-slate-700/80 text-slate-400 hover:text-sky-300'
                              }`}
                              title={
                                isComparing
                                  ? 'Stop comparing'
                                  : `Compare "${fv.name}" final wafer against active flow`
                              }
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {!isActiveExact && (
                            <button
                              type="button"
                              onClick={() => handleActivateFlowVariant(fv.id)}
                              className="px-2.5 py-1 rounded-lg bg-violet-600/25 hover:bg-violet-600 border border-violet-500/45 text-[11px] font-semibold text-violet-200 hover:text-white transition-colors"
                              title={`Activate all step variants assigned to "${fv.name}"`}
                            >
                              {isModifiedActive ? 'Re-apply' : 'Activate'}
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              setEditingFlowVar({ id: fv.id, draft: fv.name })
                            }
                            className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-slate-400 hover:text-slate-50 transition-colors"
                            title="Rename flow variant"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCloneFlowVariant(fv.id)}
                            className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-slate-400 hover:text-sky-300 transition-colors"
                            title="Duplicate flow variant"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteFlowVariant(fv.id)}
                            className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-950/60 border border-slate-700/80 hover:border-rose-500/40 text-slate-400 hover:text-rose-400 transition-colors"
                            title={`Delete "${fv.name}"`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Assigned Step Variants List */}
                      <div className="p-3 space-y-1.5 bg-slate-950/45">
                        <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-slate-500 pb-0.5">
                          <span>Assigned Step Variants ({branchedSteps.length})</span>
                          <span className="hidden sm:inline">Recipe Combination</span>
                        </div>

                        <div className="space-y-1.5">
                          {branchedSteps.map(({ substrate, subIdx, color, step, idx }) => {
                            const variants = step.variants || [];
                            const assignedVarId = fv.stepVariantIds[step.id];
                            const assignedVar =
                              (assignedVarId && variants.find((v) => v.id === assignedVarId)) ||
                              null;
                            const liveActiveVar = getActiveStepVariant(step);
                            const selectedValue = assignedVar?.id || liveActiveVar?.id || variants[0]?.id || '';
                            const differsFromLive =
                              Boolean(assignedVar && liveActiveVar && assignedVar.id !== liveActiveVar.id);

                            return (
                              <div
                                key={`${fv.id}_${substrate.id}_${step.id}`}
                                className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border ${
                                  differsFromLive
                                    ? 'bg-sky-950/20 border-sky-500/35'
                                    : 'bg-slate-900/70 border-slate-800/90'
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                  {hasMultipleSubstrates && (
                                    <span
                                      className="inline-flex items-center gap-1 px-1 py-0 rounded bg-slate-950 border border-slate-700 font-mono text-[9.5px] font-bold text-slate-300 shrink-0"
                                      title={substrate.name}
                                    >
                                      <span
                                        className="w-1.5 h-1.5 rounded-full shrink-0"
                                        style={{ backgroundColor: color }}
                                      />
                                      W{subIdx + 1}
                                    </span>
                                  )}
                                  <span className="px-1.5 py-0.2 rounded bg-slate-800 border border-slate-700 font-mono text-[10px] font-bold text-sky-400 shrink-0">
                                    S{idx + 1}
                                  </span>
                                  <span className="text-xs font-medium text-slate-200 truncate">
                                    {step.title}
                                  </span>
                                  {!assignedVar && (
                                    <span className="px-1 py-0 rounded bg-amber-500/15 border border-amber-500/30 text-[9px] font-mono text-amber-300 shrink-0">
                                      Unassigned
                                    </span>
                                  )}
                                  {differsFromLive && (
                                    <span
                                      className="px-1 py-0 rounded bg-sky-500/15 border border-sky-500/30 text-[9px] font-mono text-sky-300 shrink-0"
                                      title={`Live flow currently uses "${liveActiveVar?.name}"`}
                                    >
                                      ≠ Live
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <select
                                    value={selectedValue}
                                    onChange={(e) =>
                                      handleAssignFlowVariantStep(
                                        fv.id,
                                        substrate.id,
                                        step.id,
                                        e.target.value
                                      )
                                    }
                                    className="px-2 py-1 rounded-md bg-slate-950 border border-slate-700 focus:border-violet-400 text-xs font-medium text-slate-100 focus:outline-none max-w-[260px]"
                                    title={`Assign variant for ${hasMultipleSubstrates ? `W${subIdx + 1} ` : ''}Step ${idx + 1}: ${step.title}`}
                                  >
                                    {variants.map((v) => (
                                      <option key={v.id} value={v.id}>
                                        {v.name} — {formatVariantSummary(v, substrate.flow)}
                                      </option>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedPreviewStepId(`${substrate.id}::${step.id}`);
                                      setPreviewVariantId(null);
                                      setManagerTab('steps');
                                    }}
                                    className="p-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-400 hover:text-slate-100 transition-colors"
                                    title={`Inspect ${hasMultipleSubstrates ? `W${subIdx + 1} ` : ''}Step ${idx + 1} variants`}
                                  >
                                    <ArrowUpRight className="w-3 h-3" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  );
                })
              )
            ) : filteredSteps.length === 0 ? (
              <div className="py-12 px-4 text-center space-y-3 rounded-2xl border border-dashed border-slate-800 bg-slate-900/40">
                <GitBranch className="w-8 h-8 text-violet-400/70 mx-auto" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-slate-200">
                    {filterMode === 'branched' && branchedSteps.length === 0
                      ? 'No process step variants defined in this scope'
                      : 'No matching steps or variants found'}
                  </p>
                  <p className="text-xs text-slate-400 max-w-md mx-auto">
                    {filterMode === 'branched' && branchedSteps.length === 0
                      ? 'Switch to "All Steps" below to branch any process step into multiple selectable variants (e.g. Baseline vs Wet KOH).'
                      : 'Try clearing your search filter or switching to "All Steps".'}
                  </p>
                </div>
                {filterMode === 'branched' && scopedProjectSteps.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setFilterMode('all');
                      setSearchQuery('');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold shadow-sm transition-colors"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Browse All {scopedProjectSteps.length} Steps</span>
                  </button>
                )}
              </div>
            ) : (
              filteredSteps.map(({ substrate, subIdx, color, roleLabel, isActiveSub, step, idx }) => {
                const variants = step.variants && step.variants.length > 1 ? step.variants : null;
                const activeVar = variants ? getActiveStepVariant(step) : null;
                const blockInfo = step.blockId
                  ? blocksBySubAndId.get(`${substrate.id}::${step.blockId}`)
                  : undefined;
                const compositeStepKey = `${substrate.id}::${step.id}`;
                const isPreviewSelected =
                  resolvedPreviewEntry?.substrate.id === substrate.id &&
                  resolvedPreviewEntry?.step.id === step.id;

                return (
                  <div
                    key={compositeStepKey}
                    onClick={() => {
                      if (!isPreviewSelected) {
                        setSelectedPreviewStepId(compositeStepKey);
                        setPreviewVariantId(null);
                      }
                    }}
                    className={`rounded-xl border transition-all overflow-hidden ${
                      isPreviewSelected && showPreviewPane
                        ? 'ring-1 ring-sky-400/60 border-sky-500/60 bg-slate-900/95'
                        : variants
                        ? 'bg-slate-900/90 border-violet-500/35 hover:border-violet-400/60'
                        : 'bg-slate-900/50 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    {/* Step Header Bar */}
                    <div className="px-3.5 py-2.5 bg-slate-900/95 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {hasMultipleSubstrates && (
                          <span
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700 font-mono text-[10px] font-bold text-slate-200 shrink-0"
                            title={`${substrate.name} (${roleLabel})${isActiveSub ? ' · Active Substrate' : ''}`}
                          >
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: color }}
                            />
                            <span>W{subIdx + 1}</span>
                            <span className="hidden sm:inline font-sans font-medium text-slate-400 truncate max-w-[90px]">
                              {substrate.name}
                            </span>
                          </span>
                        )}
                        <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 font-mono text-[10px] font-bold text-sky-400 shrink-0">
                          Step {idx + 1}
                        </span>
                        <span className="font-semibold text-xs sm:text-sm text-slate-50 truncate">
                          {step.title}
                        </span>
                        {isPreviewSelected && showPreviewPane && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/35 text-[9px] font-mono font-bold uppercase text-sky-300 shrink-0">
                            <Eye className="w-2.5 h-2.5" />
                            Preview
                          </span>
                        )}
                        {!step.enabled && (
                          <span className="px-1.5 py-0.2 rounded bg-rose-500/15 border border-rose-500/30 text-[9px] font-mono font-bold text-rose-300 shrink-0">
                            OFF
                          </span>
                        )}
                        {blockInfo && (
                          <span
                            className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700 text-[10px] text-slate-300 truncate max-w-[160px]"
                            style={{ borderColor: blockInfo.color ? `${blockInfo.color}66` : undefined }}
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-full shrink-0"
                              style={{ backgroundColor: blockInfo.color || '#6366f1' }}
                            />
                            <span className="truncate">{blockInfo.name}</span>
                          </span>
                        )}
                      </div>

                      <div
                        className="flex items-center gap-1.5 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPreviewStepId(compositeStepKey);
                            setPreviewVariantId(null);
                            setShowPreviewPane(true);
                          }}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] transition-colors ${
                            isPreviewSelected && showPreviewPane
                              ? 'bg-sky-500/20 border-sky-500/50 text-sky-200'
                              : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300 hover:text-slate-50'
                          }`}
                          title={`Preview ${hasMultipleSubstrates ? `W${subIdx + 1} ` : ''}Step ${idx + 1} cross-section`}
                        >
                          <Eye className="w-3 h-3" />
                          <span className="hidden sm:inline">Preview</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            if (onSelectSubstrateStep) {
                              onSelectSubstrateStep(substrate.id, idx);
                            } else {
                              onSelectStepIndex(idx);
                            }
                            onClose();
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-slate-300 hover:text-slate-50 transition-colors"
                          title={`Inspect ${hasMultipleSubstrates ? `W${subIdx + 1} ` : ''}Step ${idx + 1} in editor`}
                        >
                          <span>Open</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </button>

                        {variants && (
                          <button
                            type="button"
                            onClick={() => handleKeepOnlyActiveVariant(substrate.id, idx)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-800 hover:bg-rose-950/60 border border-slate-700 hover:border-rose-500/40 text-[11px] text-slate-300 hover:text-rose-300 transition-colors"
                            title="Delete all inactive variants and keep only the active recipe"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span className="hidden sm:inline">Keep Active Only</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleAddVariant(substrate.id, idx)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-600/85 hover:bg-violet-500 text-white text-[11px] font-semibold transition-colors"
                          title={
                            variants
                              ? 'Add another variant branched from the active configuration'
                              : 'Branch this step into Baseline + Variant B'
                          }
                        >
                          <Plus className="w-3 h-3" />
                          <span>{variants ? 'Add Variant' : 'Branch Step'}</span>
                        </button>
                      </div>
                    </div>

                    {/* Variant Cards List OR Unbranched Single Summary */}
                    {variants ? (
                      <div className="p-3 space-y-2">
                        {variants.map((variant) => {
                          const isActive = activeVar?.id === variant.id;
                          const isEditingThis =
                            editingVar?.substrateId === substrate.id &&
                            editingVar?.stepId === step.id &&
                            editingVar?.variantId === variant.id;
                          const isPreviewingCandidate =
                            isPreviewSelected &&
                            showPreviewPane &&
                            resolvedCandidateVariant?.id === variant.id;

                          return (
                            <div
                              key={variant.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (!isActive && !isEditingThis) {
                                  handleSelectVariant(substrate.id, idx, variant.id);
                                } else {
                                  setSelectedPreviewStepId(compositeStepKey);
                                  setPreviewVariantId(null);
                                }
                              }}
                              className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-xl border transition-all ${
                                isActive
                                  ? 'bg-violet-600/15 border-violet-400/70 shadow-sm'
                                  : isPreviewingCandidate
                                  ? 'bg-sky-500/10 border-sky-400/60 cursor-pointer'
                                  : 'bg-slate-950/75 border-slate-800 hover:border-slate-600 cursor-pointer'
                              }`}
                            >
                              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (!isActive) {
                                      handleSelectVariant(substrate.id, idx, variant.id);
                                    } else {
                                      setSelectedPreviewStepId(compositeStepKey);
                                      setPreviewVariantId(null);
                                    }
                                  }}
                                  className={`mt-0.5 shrink-0 transition-colors ${
                                    isActive
                                      ? 'text-violet-400'
                                      : 'text-slate-600 hover:text-violet-300'
                                  }`}
                                  title={isActive ? 'Currently Active' : `Activate "${variant.name}"`}
                                >
                                  {isActive ? (
                                    <CheckCircle2 className="w-4 h-4" />
                                  ) : (
                                    <Circle className="w-4 h-4" />
                                  )}
                                </button>

                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    {isEditingThis ? (
                                      <div
                                        className="flex items-center gap-1"
                                        onClick={(e) => e.stopPropagation()}
                                      >
                                        <input
                                          type="text"
                                          autoFocus
                                          value={editingVar.draft}
                                          onChange={(e) =>
                                            setEditingVar({ ...editingVar, draft: e.target.value })
                                          }
                                          onKeyDown={(e) => {
                                            if (e.key === 'Enter') handleCommitRename();
                                            if (e.key === 'Escape') setEditingVar(null);
                                          }}
                                          onBlur={handleCommitRename}
                                          className="px-2 py-0.5 rounded bg-slate-900 border border-violet-400 text-xs font-semibold text-slate-50 focus:outline-none w-40"
                                        />
                                        <button
                                          type="button"
                                          onMouseDown={(e) => {
                                            e.preventDefault();
                                            handleCommitRename();
                                          }}
                                          className="p-1 rounded text-emerald-400 hover:bg-slate-800"
                                          title="Save name"
                                        >
                                          <Check className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    ) : (
                                      <>
                                        <span
                                          className={`text-xs font-bold ${
                                            isActive ? 'text-slate-50' : 'text-slate-200'
                                          }`}
                                        >
                                          {variant.name}
                                        </span>
                                        {isActive && (
                                          <span className="px-1.5 py-0.2 rounded bg-violet-500/25 border border-violet-400/50 text-[9px] font-mono font-bold uppercase text-violet-200">
                                            Active
                                          </span>
                                        )}
                                        {isPreviewingCandidate && !isActive && (
                                          <span className="px-1.5 py-0.2 rounded bg-sky-500/20 border border-sky-400/50 text-[9px] font-mono font-bold uppercase text-sky-200">
                                            Comparing
                                          </span>
                                        )}
                                        <span className="px-1.5 py-0.2 rounded bg-slate-800 border border-slate-700 text-[9px] font-mono uppercase text-slate-400">
                                          {variant.type}
                                        </span>
                                      </>
                                    )}
                                  </div>

                                  <div className="text-[11px] font-mono text-slate-400 truncate">
                                    {variant.title !== step.title ? `${variant.title} · ` : ''}
                                    {formatVariantSummary(variant, substrate.flow)}
                                  </div>
                                </div>
                              </div>

                              {/* Per-variant actions */}
                              <div
                                className="flex items-center gap-1 shrink-0 self-end sm:self-center"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {!isActive && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSelectedPreviewStepId(compositeStepKey);
                                        setPreviewVariantId(
                                          isPreviewingCandidate ? null : variant.id
                                        );
                                        setShowPreviewPane(true);
                                      }}
                                      className={`p-1.5 rounded-lg border transition-colors ${
                                        isPreviewingCandidate
                                          ? 'bg-sky-500/25 border-sky-400/60 text-sky-200'
                                          : 'bg-slate-900 hover:bg-slate-800 border-slate-700/80 text-slate-400 hover:text-sky-300'
                                      }`}
                                      title={
                                        isPreviewingCandidate
                                          ? 'Stop comparing this variant'
                                          : `Compare "${variant.name}" cross-section against active`
                                      }
                                    >
                                      <Eye className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleSelectVariant(substrate.id, idx, variant.id)
                                      }
                                      className="px-2 py-1 rounded-lg bg-violet-600/25 hover:bg-violet-600 border border-violet-500/40 text-[11px] font-medium text-violet-200 hover:text-slate-50 transition-colors"
                                    >
                                      Activate
                                    </button>
                                  </>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingVar({
                                      substrateId: substrate.id,
                                      stepId: step.id,
                                      variantId: variant.id,
                                      draft: variant.name,
                                    })
                                  }
                                  className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-slate-400 hover:text-slate-50 transition-colors"
                                  title="Rename variant"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleCloneVariant(substrate.id, idx, variant.id)
                                  }
                                  className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-slate-400 hover:text-sky-300 transition-colors"
                                  title="Duplicate variant"
                                >
                                  <Copy className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleDeleteVariant(substrate.id, idx, variant.id)
                                  }
                                  className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-950/60 border border-slate-700/80 hover:border-rose-500/40 text-slate-400 hover:text-rose-400 transition-colors"
                                  title={
                                    variants.length === 2
                                      ? `Delete "${variant.name}" (returns step to single recipe)`
                                      : `Delete "${variant.name}"`
                                  }
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="px-3.5 py-2 text-[11px] font-mono text-slate-400 flex items-center justify-between gap-2">
                        <span className="truncate">
                          Single recipe · {formatVariantSummary(step, substrate.flow)}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Right Docked Panel: Cross-Section Preview */}
          {showPreviewPane && (
            <div className="w-full lg:w-[390px] xl:w-[430px] shrink-0 border-t lg:border-t-0 lg:border-l border-slate-800 bg-slate-950/75 flex flex-col max-h-[42vh] lg:max-h-none overflow-y-auto">
              {managerTab === 'flow' ? (
                flowVariantSimulations && resolvedPreviewSubstrate ? (
                  <div className="p-3.5 sm:p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="px-1.5 py-0.5 rounded bg-violet-500/15 border border-violet-500/35 font-mono text-[10px] font-bold text-violet-300 shrink-0">
                            FINAL WAFER
                          </span>
                          <h3 className="text-xs sm:text-sm font-bold text-slate-50 truncate">
                            Flow Variant Comparison
                          </h3>
                        </div>
                        <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                          {hasMultipleSubstrates
                            ? `${resolvedPreviewSubstrate.name} · after ${resolvedPreviewSubstrate.flow.steps.length} steps`
                            : `Full process cross-section outcome after all ${resolvedPreviewSubstrate.flow.steps.length} steps`}
                        </p>
                      </div>
                    </div>

                    {/* Preview Wafer Selector when multiple substrates exist */}
                    {hasMultipleSubstrates && effectiveSubstrateFilter === 'all' && (
                      <div className="space-y-1">
                        <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                          Preview Wafer Cross-Section
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {substratesList.map((sub, sIdx) => {
                            const subColor =
                              sub.color || SUBSTRATE_PALETTE[sIdx % SUBSTRATE_PALETTE.length];
                            const isPreviewSub = sub.id === resolvedPreviewSubstrate.id;
                            return (
                              <button
                                key={`prev_sub_${sub.id}`}
                                type="button"
                                onClick={() => setPreviewFlowSubstrateId(sub.id)}
                                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-medium transition-colors ${
                                  isPreviewSub
                                    ? 'bg-sky-500/20 border-sky-400/60 text-sky-100'
                                    : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                                }`}
                              >
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: subColor }}
                                />
                                <span className="font-mono text-[10px]">W{sIdx + 1}</span>
                                <span className="truncate max-w-[100px]">{sub.name}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Quick Compare Selector Chips for Flow Variants */}
                    {flowVariants.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                          Compare Flow Variant against Active
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {flowVariants.map((fv) => {
                            const isLiveMatch = doesProjectMatchFlowVariant(effectiveProject, fv);
                            const isComparing =
                              !isLiveMatch && resolvedCompareFlowVariant?.id === fv.id;
                            return (
                              <button
                                key={`fv_chip_${fv.id}`}
                                type="button"
                                onClick={() => {
                                  if (!isLiveMatch) {
                                    setCompareFlowVariantId(isComparing ? null : fv.id);
                                  }
                                }}
                                className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                                  isComparing
                                    ? 'bg-sky-500/20 border-sky-400/60 text-sky-200'
                                    : isLiveMatch
                                    ? 'bg-violet-600/25 border-violet-400/65 text-violet-100'
                                    : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                                }`}
                                title={
                                  isLiveMatch
                                    ? 'Currently active project flow combination'
                                    : isComparing
                                    ? 'Click to clear comparison'
                                    : `Compare "${fv.name}" final wafer against active flow`
                                }
                              >
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: fv.color || '#8b5cf6' }}
                                />
                                <span>{fv.name}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <CrossSectionPreviewCard
                      title={
                        activeMatchedFlowVariant
                          ? activeMatchedFlowVariant.name
                          : modifiedActiveFlowVariant
                          ? `Modified (${modifiedActiveFlowVariant.name})`
                          : 'Current Active Flow'
                      }
                      badgeText="ACTIVE FLOW"
                      badgeClass="bg-violet-500/20 text-violet-200 border-violet-400/50"
                      accentBorderClass="border-violet-500/45"
                      snapshot={flowVariantSimulations.activeSnap}
                      sharedBounds={flowVariantSimulations.sharedBounds}
                      materials={flowVariantSimulations.targetFlow.materials}
                      waferWidth={flowWaferWidth}
                      thicknessUnit={thicknessUnit}
                      zScale={flowPreviewZ.zScale}
                      zAspect1to1={flowPreviewZ.zAspect1to1}
                      piecewiseMode={flowPreviewZ.piecewiseMode}
                      autoCompression={flowPreviewZ.autoCompression}
                      customZConfig={flowPreviewZ.customZConfig}
                      sharedYBounds={flowPreviewSharedYBounds}
                      lockSharedYScale={flowPreviewZ.lockSharedYScale}
                      patternPrefix="fv-prev-active-"
                      renderMode={renderMode}
                      showOutlines={showOutlines}
                      heightClass={
                        flowVariantSimulations.compareSnap ? 'h-36 sm:h-40' : 'h-48 sm:h-56'
                      }
                    />

                    {flowVariantSimulations.compareSnap && resolvedCompareFlowVariant && (
                      <>
                        <CrossSectionPreviewCard
                          title={resolvedCompareFlowVariant.name}
                          badgeText="COMPARING"
                          badgeClass="bg-sky-500/20 text-sky-200 border-sky-400/50"
                          accentBorderClass="border-sky-500/60"
                          snapshot={flowVariantSimulations.compareSnap}
                          sharedBounds={flowVariantSimulations.sharedBounds}
                          materials={flowVariantSimulations.targetFlow.materials}
                          waferWidth={flowWaferWidth}
                          thicknessUnit={thicknessUnit}
                          zScale={flowPreviewZ.zScale}
                          zAspect1to1={flowPreviewZ.zAspect1to1}
                          piecewiseMode={flowPreviewZ.piecewiseMode}
                          autoCompression={flowPreviewZ.autoCompression}
                          customZConfig={flowPreviewZ.customZConfig}
                          sharedYBounds={flowPreviewSharedYBounds}
                          lockSharedYScale={flowPreviewZ.lockSharedYScale}
                          patternPrefix="fv-prev-cmp-"
                          renderMode={renderMode}
                          showOutlines={showOutlines}
                          heightClass="h-36 sm:h-40"
                          actionSlot={
                            <button
                              type="button"
                              onClick={() =>
                                handleActivateFlowVariant(resolvedCompareFlowVariant.id)
                              }
                              className="px-2 py-0.5 rounded bg-violet-600 hover:bg-violet-500 text-white text-[10px] font-semibold transition-colors"
                            >
                              Activate
                            </button>
                          }
                        />

                        {flowVariantSimulations.diffSteps.length > 0 && (
                          <div className="p-2.5 rounded-lg bg-slate-900/80 border border-slate-800 space-y-1">
                            <div className="text-[10px] font-mono uppercase tracking-wider text-sky-300">
                              Changed Steps ({flowVariantSimulations.diffSteps.length})
                            </div>
                            {flowVariantSimulations.diffSteps.map((d) => (
                              <div
                                key={`diff_${d.substrateId}_${d.stepNumber}`}
                                className="flex items-center justify-between gap-2 text-[10.5px]"
                              >
                                <span className="text-slate-300 truncate flex items-center gap-1 min-w-0">
                                  {hasMultipleSubstrates && (
                                    <span
                                      className="inline-flex items-center gap-1 font-mono text-[9.5px] text-slate-400 shrink-0"
                                      title={d.subName}
                                    >
                                      <span
                                        className="w-1.5 h-1.5 rounded-full shrink-0"
                                        style={{ backgroundColor: d.subColor }}
                                      />
                                      W{d.subNum}·
                                    </span>
                                  )}
                                  <span className="font-mono text-slate-500 shrink-0">
                                    S{d.stepNumber}
                                  </span>
                                  <span className="truncate">{d.stepTitle}</span>
                                </span>
                                <span className="font-mono text-[10px] text-sky-300 shrink-0">
                                  {d.activeVarName} → {d.compareVarName}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </>
                    )}

                    {flowVariantSimulations.activeMaterials.length > 0 && (
                      <div className="pt-1 flex flex-wrap gap-1.5">
                        {flowVariantSimulations.activeMaterials.map((mat) => (
                          <span
                            key={`fv_mat_${mat.id}`}
                            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-900 border border-slate-800 text-[10px] text-slate-300"
                          >
                            <span
                              className="w-2.5 h-2.5 rounded-sm border border-slate-700 shrink-0"
                              style={{ backgroundColor: mat.color }}
                            />
                            <span className="truncate max-w-[120px]">{mat.name}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ) : null
              ) : resolvedPreviewEntry && previewSimulations ? (
                <div className="p-3.5 sm:p-4 space-y-3">
                  {/* Preview Header & Scope Toggle */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        {hasMultipleSubstrates && (
                          <span
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 font-mono text-[10px] font-bold text-slate-200 shrink-0"
                            title={resolvedPreviewEntry.substrate.name}
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-full shrink-0"
                              style={{ backgroundColor: resolvedPreviewEntry.color }}
                            />
                            W{resolvedPreviewEntry.subIdx + 1}
                          </span>
                        )}
                        <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/35 font-mono text-[10px] font-bold text-sky-300 shrink-0">
                          Step {resolvedPreviewEntry.idx + 1}
                        </span>
                        <h3 className="text-xs sm:text-sm font-bold text-slate-50 truncate">
                          {resolvedPreviewEntry.step.title}
                        </h3>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                        {hasMultipleSubstrates
                          ? `${resolvedPreviewEntry.substrate.name} · `
                          : ''}
                        {previewScope === 'step'
                          ? `immediately after Step ${resolvedPreviewEntry.idx + 1}`
                          : `at final wafer (with Step ${resolvedPreviewEntry.idx + 1})`}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        if (onSelectSubstrateStep) {
                          onSelectSubstrateStep(
                            resolvedPreviewEntry.substrate.id,
                            resolvedPreviewEntry.idx
                          );
                        } else {
                          onSelectStepIndex(resolvedPreviewEntry.idx);
                        }
                        onClose();
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-medium text-slate-200 transition-colors shrink-0"
                      title="Open this step in the main cross-section canvas"
                    >
                      <span>Open</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                  </div>

                  {/* Scope & Before-Step Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex items-center bg-slate-900 border border-slate-800 rounded-lg p-0.5 text-[10px]">
                      <button
                        type="button"
                        onClick={() => setPreviewScope('step')}
                        className={`px-2 py-1 rounded-md font-semibold transition-colors ${
                          previewScope === 'step'
                            ? 'bg-sky-600 text-white shadow-sm'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        At Step {resolvedPreviewEntry.idx + 1}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewScope('final')}
                        className={`px-2 py-1 rounded-md font-semibold transition-colors ${
                          previewScope === 'final'
                            ? 'bg-emerald-600 text-white shadow-sm'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Final Wafer
                      </button>
                    </div>

                    {previewScope === 'step' && (
                      <button
                        type="button"
                        onClick={() => setShowBeforeStep((v) => !v)}
                        className={`px-2 py-1 rounded-lg border text-[10px] font-medium transition-colors ${
                          showBeforeStep
                            ? 'bg-amber-500/15 border-amber-500/45 text-amber-200'
                            : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                        title="Toggle incoming wafer geometry before this step"
                      >
                        {showBeforeStep ? 'Hide Before Step' : 'Compare Before'}
                      </button>
                    )}
                  </div>

                  {/* Quick Variant Selector Chips inside Preview */}
                  {previewStepVariants && (
                    <div className="space-y-1">
                      <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                        Compare or switch variants
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {previewStepVariants.map((v) => {
                          const isActive = resolvedActiveVariant?.id === v.id;
                          const isComparing = resolvedCandidateVariant?.id === v.id;
                          return (
                            <button
                              key={v.id}
                              type="button"
                              onClick={() => {
                                if (isActive) {
                                  setPreviewVariantId(null);
                                } else {
                                  setPreviewVariantId(isComparing ? null : v.id);
                                }
                              }}
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                                isComparing && !isActive
                                  ? 'bg-sky-500/20 border-sky-400/60 text-sky-200'
                                  : isActive
                                  ? 'bg-violet-600/25 border-violet-400/65 text-violet-100'
                                  : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                              }`}
                              title={
                                isActive
                                  ? 'Active variant'
                                  : isComparing
                                  ? 'Click to clear comparison'
                                  : `Compare "${v.name}" against active variant`
                              }
                            >
                              {isActive && <CheckCircle2 className="w-3 h-3 text-violet-300 shrink-0" />}
                              <span>{v.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Disabled Step Notice */}
                  {previewSimulations.activeSnap.stepDisabledInFlow && (
                    <div className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[10px] text-amber-200">
                      {previewSimulations.activeSnap.isFinalDisabledNoOp
                        ? 'This step is currently OFF in the flow — Final Wafer reflects the flow with this step skipped.'
                        : 'This step is currently OFF in the flow — previewing its geometry as if enabled.'}
                    </div>
                  )}

                  {/* Optional Before-Step Reference */}
                  {previewSimulations.beforeSnap && (
                    <CrossSectionPreviewCard
                      title={
                        resolvedPreviewEntry.idx === 0
                          ? 'Initial Substrate'
                          : `Before Step ${resolvedPreviewEntry.idx + 1}`
                      }
                      badgeText="BEFORE"
                      badgeClass="bg-amber-500/15 text-amber-300 border-amber-500/35"
                      accentBorderClass="border-amber-500/35"
                      snapshot={previewSimulations.beforeSnap}
                      sharedBounds={previewSimulations.sharedBounds}
                      materials={resolvedPreviewEntry.substrate.flow.materials}
                      waferWidth={stepWaferWidth}
                      thicknessUnit={thicknessUnit}
                      zScale={stepPreviewZ.zScale}
                      zAspect1to1={stepPreviewZ.zAspect1to1}
                      piecewiseMode={stepPreviewZ.piecewiseMode}
                      autoCompression={stepPreviewZ.autoCompression}
                      customZConfig={stepPreviewZ.customZConfig}
                      sharedYBounds={stepPreviewSharedYBounds}
                      lockSharedYScale={stepPreviewZ.lockSharedYScale}
                      patternPrefix="vm-prev-before-"
                      renderMode={renderMode}
                      showOutlines={showOutlines}
                      heightClass="h-32 sm:h-36"
                    />
                  )}

                  {/* Active Recipe / Impacted Step Cross-Section */}
                  <CrossSectionPreviewCard
                    title={
                      resolvedActiveVariant
                        ? `${resolvedActiveVariant.name} · ${formatVariantSummary(
                            resolvedActiveVariant,
                            resolvedPreviewEntry.substrate.flow
                          )}`
                        : formatVariantSummary(
                            resolvedPreviewEntry.step,
                            resolvedPreviewEntry.substrate.flow
                          )
                    }
                    badgeText={resolvedActiveVariant ? 'ACTIVE' : `STEP ${resolvedPreviewEntry.idx + 1}`}
                    badgeClass={
                      resolvedActiveVariant
                        ? 'bg-violet-500/20 text-violet-200 border-violet-400/50'
                        : 'bg-sky-500/20 text-sky-200 border-sky-400/50'
                    }
                    accentBorderClass={
                      resolvedActiveVariant ? 'border-violet-500/45' : 'border-sky-500/45'
                    }
                    snapshot={previewSimulations.activeSnap}
                    sharedBounds={previewSimulations.sharedBounds}
                    materials={resolvedPreviewEntry.substrate.flow.materials}
                    waferWidth={stepWaferWidth}
                    thicknessUnit={thicknessUnit}
                    zScale={stepPreviewZ.zScale}
                    zAspect1to1={stepPreviewZ.zAspect1to1}
                    piecewiseMode={stepPreviewZ.piecewiseMode}
                    autoCompression={stepPreviewZ.autoCompression}
                    customZConfig={stepPreviewZ.customZConfig}
                    sharedYBounds={stepPreviewSharedYBounds}
                    lockSharedYScale={stepPreviewZ.lockSharedYScale}
                    patternPrefix="vm-prev-active-"
                    renderMode={renderMode}
                    showOutlines={showOutlines}
                    heightClass={previewSimulations.candidateSnap ? 'h-36 sm:h-40' : 'h-44 sm:h-52'}
                  />

                  {/* Side-by-Side Comparison Candidate Variant Cross-Section */}
                  {previewSimulations.candidateSnap && resolvedCandidateVariant && (
                    <CrossSectionPreviewCard
                      title={`${resolvedCandidateVariant.name} · ${formatVariantSummary(
                        resolvedCandidateVariant,
                        resolvedPreviewEntry.substrate.flow
                      )}`}
                      badgeText="PREVIEW"
                      badgeClass="bg-sky-500/20 text-sky-200 border-sky-400/50"
                      accentBorderClass="border-sky-500/60"
                      snapshot={previewSimulations.candidateSnap}
                      sharedBounds={previewSimulations.sharedBounds}
                      materials={resolvedPreviewEntry.substrate.flow.materials}
                      waferWidth={stepWaferWidth}
                      thicknessUnit={thicknessUnit}
                      zScale={stepPreviewZ.zScale}
                      zAspect1to1={stepPreviewZ.zAspect1to1}
                      piecewiseMode={stepPreviewZ.piecewiseMode}
                      autoCompression={stepPreviewZ.autoCompression}
                      customZConfig={stepPreviewZ.customZConfig}
                      sharedYBounds={stepPreviewSharedYBounds}
                      lockSharedYScale={stepPreviewZ.lockSharedYScale}
                      patternPrefix="vm-prev-candidate-"
                      renderMode={renderMode}
                      showOutlines={showOutlines}
                      heightClass="h-36 sm:h-40"
                      actionSlot={
                        <button
                          type="button"
                          onClick={() =>
                            handleSelectVariant(
                              resolvedPreviewEntry.substrate.id,
                              resolvedPreviewEntry.idx,
                              resolvedCandidateVariant.id
                            )
                          }
                          className="px-2 py-0.5 rounded bg-violet-600 hover:bg-violet-500 text-white text-[10px] font-semibold transition-colors"
                        >
                          Activate
                        </button>
                      }
                    />
                  )}

                  {/* Visible Materials Strip */}
                  {previewSimulations.activeMaterials.length > 0 && (
                    <div className="pt-1 flex flex-wrap gap-1.5">
                      {previewSimulations.activeMaterials.map((mat) => (
                        <span
                          key={mat.id}
                          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-900 border border-slate-800 text-[10px] text-slate-300"
                        >
                          <span
                            className="w-2.5 h-2.5 rounded-sm border border-slate-700 shrink-0"
                            style={{ backgroundColor: mat.color }}
                          />
                          <span className="truncate max-w-[120px]">{mat.name}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-slate-500 space-y-2">
                  <Eye className="w-7 h-7 text-slate-600" />
                  <p className="text-xs font-medium text-slate-400">
                    Select or branch a step to preview its wafer cross-section.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-4 py-2.5 sm:px-6 sm:py-3 bg-slate-900 border-t border-slate-800 flex items-center justify-between gap-3 text-xs shrink-0">
          <div className="flex items-center gap-2 text-slate-400 min-w-0">
            <span className="w-2 h-2 rounded-full bg-violet-400 animate-pulse shrink-0" />
            <span className="truncate">
              {hasMultipleSubstrates
                ? 'Project-level Flow Variants and Step Variants synchronize live across all substrates, flowchart figures, and run sheets.'
                : 'Variant selections synchronize live with wafer simulation, flowchart figures, and SOP run sheets.'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white font-semibold transition-colors shrink-0"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
