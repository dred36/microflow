/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo } from 'react';
import {
  ProcessFlow,
  ProcessStep,
  ProcessSpecCategory,
  ProcessSpecification,
  ProjectSubstrate,
} from '../types/microfab';
import { ThicknessUnit, formatCleanDecimal } from '../lib/units';
import { getMaterialById } from '../lib/materials';
import { getSubstrateRoleLabel } from '../lib/projectUtils';
import {
  X,
  Target,
  Plus,
  Trash2,
  Copy,
  Search,
  Eye,
  EyeOff,
  ArrowUp,
  ArrowDown,
  AlertTriangle,
  CheckCircle2,
  Sparkles,
  FileSpreadsheet,
  Layers,
  Link2,
  RefreshCw,
  ArrowUpRight,
  FolderKanban,
  CheckSquare,
  SlidersHorizontal,
  MoreHorizontal,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';

interface ProcessSpecModalProps {
  flow: ProcessFlow;
  projectSubstrates?: ProjectSubstrate[];
  activeSubstrateId?: string;
  projectTitle?: string;
  specifications?: ProcessSpecification[];
  thicknessUnit: ThicknessUnit;
  onUpdateFlow: (updated: ProcessFlow) => void;
  onUpdateSpecifications?: (nextSpecs: ProcessSpecification[]) => void;
  onSelectStepIndex?: (stepIndex: number) => void;
  onSelectSubstrateStep?: (substrateId: string, stepIndex: number) => void;
  onClose: () => void;
}

interface FlowSpecEntry {
  substrateId: string;
  seqNum: number;
  name: string;
  roleLabel: string;
  color: string;
  isActive: boolean;
  flow: ProcessFlow;
}

const SPEC_FLOW_COLORS = [
  '#38bdf8',
  '#a855f7',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#6366f1',
];

export interface SpecCategoryMeta {
  id: ProcessSpecCategory;
  label: string;
  shortLabel: string;
  defaultUnit: string;
  badgeClass: string;
  defaultMetrology: string;
}

export const SPEC_CATEGORIES: SpecCategoryMeta[] = [
  {
    id: 'film-thickness',
    label: 'Film Thickness',
    shortLabel: 'Thickness',
    defaultUnit: 'nm',
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
    defaultMetrology: 'Ellipsometry',
  },
  {
    id: 'etch-depth',
    label: 'Etch Depth',
    shortLabel: 'Etch Depth',
    defaultUnit: 'nm',
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
    defaultMetrology: 'Profilometer / FIB-SEM',
  },
  {
    id: 'critical-dimension',
    label: 'Critical Dimension (CD)',
    shortLabel: 'CD / Linewidth',
    defaultUnit: 'nm',
    badgeClass: 'bg-violet-500/15 text-violet-300 border-violet-500/35',
    defaultMetrology: 'CD-SEM',
  },
  {
    id: 'overlay-alignment',
    label: 'Overlay / Alignment',
    shortLabel: 'Overlay',
    defaultUnit: 'nm',
    badgeClass: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/35',
    defaultMetrology: 'Optical Overlay',
  },
  {
    id: 'uniformity',
    label: 'Cross-Wafer Uniformity',
    shortLabel: 'Uniformity',
    defaultUnit: '%',
    badgeClass: 'bg-teal-500/15 text-teal-300 border-teal-500/35',
    defaultMetrology: '49-Pt Map',
  },
  {
    id: 'step-coverage',
    label: 'Step Coverage / Conformality',
    shortLabel: 'Step Cov.',
    defaultUnit: '%',
    badgeClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35',
    defaultMetrology: 'X-SEM / TEM',
  },
  {
    id: 'selectivity',
    label: 'Etch Selectivity',
    shortLabel: 'Selectivity',
    defaultUnit: ':1',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
    defaultMetrology: 'Blanket Rate Ratio',
  },
  {
    id: 'surface-roughness',
    label: 'Surface Roughness (Ra / RMS)',
    shortLabel: 'Roughness',
    defaultUnit: 'nm',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
    defaultMetrology: 'AFM',
  },
  {
    id: 'stress-bow',
    label: 'Film Stress / Wafer Bow',
    shortLabel: 'Stress / Bow',
    defaultUnit: 'MPa',
    badgeClass: 'bg-orange-500/15 text-orange-300 border-orange-500/35',
    defaultMetrology: 'Laser Bow Gauge',
  },
  {
    id: 'electrical',
    label: 'Electrical / Sheet Resistance',
    shortLabel: 'Electrical',
    defaultUnit: 'Ω/sq',
    badgeClass: 'bg-yellow-500/15 text-yellow-300 border-yellow-500/35',
    defaultMetrology: '4-Point Probe',
  },
  {
    id: 'inspection-metrology',
    label: 'Inspection / Defectivity',
    shortLabel: 'Defectivity',
    defaultUnit: 'defects/cm²',
    badgeClass: 'bg-pink-500/15 text-pink-300 border-pink-500/35',
    defaultMetrology: 'Darkfield Inspection',
  },
  {
    id: 'custom',
    label: 'Custom Category',
    shortLabel: 'Custom',
    defaultUnit: 'nm',
    badgeClass: 'bg-slate-700/60 text-slate-200 border-slate-600',
    defaultMetrology: '',
  },
];

const SPEC_UNITS = [
  'nm',
  'µm',
  'Å',
  '%',
  '°',
  'MPa',
  'Ω/sq',
  'nm/min',
  ':1',
  'defects/cm²',
  'V',
  'mA',
];

const CATEGORY_MAP = new Map<ProcessSpecCategory, SpecCategoryMeta>(
  SPEC_CATEGORIES.map((c) => [c.id, c])
);

const SPEC_PRESET_PACKS: {
  id: string;
  label: string;
  specs: Omit<ProcessSpecification, 'id'>[];
}[] = [
  {
    id: 'cmos-feol',
    label: 'CMOS Gate & FEOL Pack',
    specs: [
      {
        name: 'Gate Oxide Thickness (SiO2)',
        category: 'film-thickness',
        target: 10,
        lsl: 9.2,
        usl: 10.8,
        unit: 'nm',
        metrologyMethod: 'Ellipsometry',
        notes: 'High-accuracy optical gate dielectric control',
        enabled: true,
      },
      {
        name: 'Poly-Si Gate Critical Dimension',
        category: 'critical-dimension',
        target: 250,
        lsl: 230,
        usl: 270,
        unit: 'nm',
        metrologyMethod: 'CD-SEM',
        notes: 'After gate etch ADI/AEI',
        enabled: true,
      },
      {
        name: 'Poly-to-Oxide Etch Selectivity',
        category: 'selectivity',
        target: 35,
        lsl: 20,
        unit: ':1',
        metrologyMethod: 'Blanket Rate Ratio',
        notes: 'Minimum selectivity required at gate oxide stop',
        enabled: true,
      },
      {
        name: 'Gate-to-Active Overlay Error',
        category: 'overlay-alignment',
        target: 0,
        lsl: -35,
        usl: 35,
        unit: 'nm',
        metrologyMethod: 'Optical Overlay',
        notes: '3-sigma alignment tolerance',
        enabled: true,
      },
    ],
  },
  {
    id: 'mems-etch',
    label: 'MEMS Deep Etch & Thin Film Pack',
    specs: [
      {
        name: 'DRIE Trench Etch Depth',
        category: 'etch-depth',
        target: 50,
        lsl: 47.5,
        usl: 52.5,
        unit: 'µm',
        metrologyMethod: 'Profilometer / FIB-SEM',
        notes: 'Bosch DRIE structural trench depth',
        enabled: true,
      },
      {
        name: 'Si3N4 Structural Film Stress',
        category: 'stress-bow',
        target: 150,
        lsl: 50,
        usl: 250,
        unit: 'MPa',
        metrologyMethod: 'Laser Bow Gauge',
        notes: 'Low-stress tensile LPCVD nitride',
        enabled: true,
      },
      {
        name: 'Post-CMP Surface Roughness (Ra)',
        category: 'surface-roughness',
        target: 0.4,
        usl: 1.0,
        unit: 'nm',
        metrologyMethod: 'AFM',
        notes: 'Maximum roughness for direct wafer bonding',
        enabled: true,
      },
      {
        name: 'Wafer-Scale Etch Uniformity (WIWNU)',
        category: 'uniformity',
        target: 2.0,
        usl: 5.0,
        unit: '%',
        metrologyMethod: '49-Pt Map',
        notes: '1-sigma / mean across 200mm wafer',
        enabled: true,
      },
    ],
  },
];

function createSpecId(): string {
  return `spec_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Extracts a nominal numeric value (in `unit` compatible with spec) from a linked process step
 * when the spec category maps directly to a step geometric parameter.
 */
function getLinkedStepNominal(
  step: ProcessStep,
  category: ProcessSpecCategory,
  specUnit: string
): { value: number; unit: string; sourceLabel: string } | null {
  const convertNmToSpecUnit = (nm: number): { value: number; unit: string } | null => {
    if (specUnit === 'nm') return { value: nm, unit: 'nm' };
    if (specUnit === 'µm' || specUnit === 'um') {
      return { value: Number((nm / 1000).toFixed(4)), unit: specUnit };
    }
    if (specUnit === 'Å' || specUnit === 'A') {
      return { value: Number((nm * 10).toFixed(2)), unit: specUnit };
    }
    return null;
  };

  if (category === 'film-thickness') {
    let nm: number | undefined;
    let src = 'Deposition thickness';
    if (step.type === 'deposition') {
      nm = step.deposition?.thickness ?? step.thickness;
    } else if (step.type === 'lithography') {
      nm = step.lithography?.resistThickness;
      src = 'Resist thickness';
    } else if (step.type === 'cmp' && step.cmp?.mode === 'target-height') {
      nm = step.cmp.targetHeight;
      src = 'CMP target height';
    }
    if (nm !== undefined && Number.isFinite(nm)) {
      const conv = convertNmToSpecUnit(nm);
      if (conv) return { ...conv, sourceLabel: src };
    }
  }

  if (category === 'etch-depth') {
    let nm: number | undefined;
    let src = 'Etch depth';
    if (step.type === 'etch') {
      nm = step.etch?.depth ?? step.thickness;
    } else if (step.type === 'cmp' && step.cmp?.mode === 'polish-depth') {
      nm = step.cmp.depth;
      src = 'CMP polish depth';
    } else if (step.type === 'dicing') {
      nm = step.dicing?.cutDepth;
      src = 'Dicing cut depth';
    }
    if (nm !== undefined && Number.isFinite(nm)) {
      const conv = convertNmToSpecUnit(nm);
      if (conv) return { ...conv, sourceLabel: src };
    }
  }

  if (category === 'critical-dimension' && step.type === 'lithography') {
    const windows = step.lithography?.windows || [];
    if (windows.length > 0) {
      const minW = Math.min(...windows.map((w) => Math.max(1, Math.abs(w.xEnd - w.xStart))));
      const conv = convertNmToSpecUnit(minW);
      if (conv) return { ...conv, sourceLabel: 'Min mask aperture' };
    }
  }

  if (category === 'step-coverage' && step.type === 'deposition') {
    const cov = step.deposition?.stepCoverage;
    if (cov !== undefined && Number.isFinite(cov) && specUnit === '%') {
      return {
        value: Number(cov.toFixed(1)),
        unit: '%',
        sourceLabel: 'Deposition step coverage',
      };
    }
  }

  if (category === 'selectivity' && step.type === 'etch') {
    const sel = step.etch?.selectivityToMask;
    if (sel !== undefined && Number.isFinite(sel) && specUnit === ':1') {
      return { value: sel, unit: ':1', sourceLabel: 'Etch selectivity to mask' };
    }
  }

  return null;
}

function computeSyncedSpecPatch(
  spec: ProcessSpecification,
  linkedStep: ProcessStep
): Partial<ProcessSpecification> | null {
  const nom = getLinkedStepNominal(linkedStep, spec.category, spec.unit);
  if (!nom) return null;
  const val = nom.value;
  const tol =
    spec.category === 'step-coverage'
      ? 10
      : spec.category === 'selectivity'
      ? Math.max(2, Number((val * 0.2).toFixed(1)))
      : Number((Math.abs(val) * 0.1).toFixed(2));
  return {
    target: val,
    lsl:
      spec.lsl !== undefined
        ? spec.lsl
        : spec.category === 'step-coverage' || spec.category === 'selectivity'
        ? Math.max(0, Number((val - tol).toFixed(2)))
        : Number((val - tol).toFixed(2)),
    usl:
      spec.usl !== undefined
        ? spec.usl
        : spec.category === 'step-coverage'
        ? Math.min(100, Number((val + tol).toFixed(2)))
        : spec.category === 'selectivity'
        ? undefined
        : Number((val + tol).toFixed(2)),
  };
}

type SpecDiagnostic = {
  hasConflict: boolean;
  conflictMessage?: string;
  nominalStatus?: 'in-spec' | 'out-of-spec';
  nominalLabel?: string;
  toleranceText: string;
};

function evaluateSpec(
  spec: ProcessSpecification,
  linkedStep?: ProcessStep
): SpecDiagnostic {
  const { lsl, target, usl, unit } = spec;
  const hasLsl = typeof lsl === 'number' && Number.isFinite(lsl);
  const hasTarget = typeof target === 'number' && Number.isFinite(target);
  const hasUsl = typeof usl === 'number' && Number.isFinite(usl);

  let hasConflict = false;
  let conflictMessage: string | undefined;

  if (hasLsl && hasUsl && (lsl as number) > (usl as number)) {
    hasConflict = true;
    conflictMessage = 'LSL exceeds USL';
  } else if (hasTarget && hasLsl && (target as number) < (lsl as number)) {
    hasConflict = true;
    conflictMessage = 'Target is below LSL';
  } else if (hasTarget && hasUsl && (target as number) > (usl as number)) {
    hasConflict = true;
    conflictMessage = 'Target exceeds USL';
  }

  let toleranceText = 'No limits set';
  if (hasLsl && hasUsl) {
    if (hasTarget) {
      const plus = (usl as number) - (target as number);
      const minus = (target as number) - (lsl as number);
      if (Math.abs(plus - minus) < 1e-6) {
        toleranceText = `±${formatCleanDecimal(plus)} ${unit}`;
      } else {
        toleranceText = `+${formatCleanDecimal(plus)} / -${formatCleanDecimal(minus)} ${unit}`;
      }
    } else {
      toleranceText = `[${formatCleanDecimal(lsl as number)}, ${formatCleanDecimal(usl as number)}] ${unit}`;
    }
  } else if (hasUsl) {
    toleranceText = `≤ ${formatCleanDecimal(usl as number)} ${unit}`;
  } else if (hasLsl) {
    toleranceText = `≥ ${formatCleanDecimal(lsl as number)} ${unit}`;
  } else if (hasTarget) {
    toleranceText = `Target ${formatCleanDecimal(target as number)} ${unit}`;
  }

  let nominalStatus: 'in-spec' | 'out-of-spec' | undefined;
  let nominalLabel: string | undefined;
  if (linkedStep) {
    const nom = getLinkedStepNominal(linkedStep, spec.category, unit);
    if (nom) {
      nominalLabel = `${formatCleanDecimal(nom.value)} ${nom.unit}`;
      if (hasLsl || hasUsl) {
        const belowLsl = hasLsl && nom.value < (lsl as number) - 1e-9;
        const aboveUsl = hasUsl && nom.value > (usl as number) + 1e-9;
        nominalStatus = belowLsl || aboveUsl ? 'out-of-spec' : 'in-spec';
      }
    }
  }

  return {
    hasConflict,
    conflictMessage,
    nominalStatus,
    nominalLabel,
    toleranceText,
  };
}

export const ProcessSpecModal: React.FC<ProcessSpecModalProps> = ({
  flow,
  projectSubstrates,
  activeSubstrateId,
  projectTitle,
  specifications,
  thicknessUnit,
  onUpdateFlow,
  onUpdateSpecifications,
  onSelectStepIndex,
  onSelectSubstrateStep,
  onClose,
}) => {
  const flowEntries = useMemo<FlowSpecEntry[]>(() => {
    if (projectSubstrates && projectSubstrates.length > 0) {
      return projectSubstrates.map((sub, idx) => ({
        substrateId: sub.id,
        seqNum: idx + 1,
        name: sub.name || sub.flow.title || `Wafer ${idx + 1}`,
        roleLabel: getSubstrateRoleLabel(sub.role),
        color: sub.color || SPEC_FLOW_COLORS[idx % SPEC_FLOW_COLORS.length],
        isActive: activeSubstrateId ? sub.id === activeSubstrateId : idx === 0,
        flow: sub.id === activeSubstrateId ? flow : sub.flow,
      }));
    }
    return [
      {
        substrateId: activeSubstrateId || flow.id || 'single',
        seqNum: 1,
        name: flow.title || 'Wafer 1',
        roleLabel: 'Primary',
        color: '#38bdf8',
        isActive: true,
        flow,
      },
    ];
  }, [projectSubstrates, activeSubstrateId, flow]);

  const hasMultipleFlows = flowEntries.length > 1;
  const totalFlowStepsCount = useMemo(
    () => flowEntries.reduce((sum, e) => sum + e.flow.steps.length, 0),
    [flowEntries]
  );

  const specs = useMemo(
    () => specifications ?? flow.specifications ?? [],
    [specifications, flow.specifications]
  );
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [flowFilter, setFlowFilter] = useState<string>('all'); // 'all' | '__project__' | substrateId
  const [categoryFilter, setCategoryFilter] = useState<ProcessSpecCategory | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'enabled' | 'disabled' | 'alerts'>('all');
  const [groupMode, setGroupMode] = useState<'none' | 'category' | 'flow'>('none');
  const [showPresetMenu, setShowPresetMenu] = useState<boolean>(false);
  const [editingUnitIds, setEditingUnitIds] = useState<Record<string, boolean>>({});
  const [bulkEditOpen, setBulkEditOpen] = useState<boolean>(false);
  const [selectedSpecIds, setSelectedSpecIds] = useState<Set<string>>(() => new Set());
  const [lastSelectedSpecId, setLastSelectedSpecId] = useState<string | null>(null);
  const [bulkDeleteConfirm, setBulkDeleteConfirm] = useState<boolean>(false);
  const [mobileActionsOpen, setMobileActionsOpen] = useState<boolean>(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState<boolean>(false);
  const [mobileViewMode, setMobileViewMode] = useState<'cards' | 'table'>('cards');
  const [expandedMobileSpecIds, setExpandedMobileSpecIds] = useState<Record<string, boolean>>({});

  const effectiveFlowFilter =
    flowFilter === 'all' ||
    flowFilter === '__project__' ||
    flowEntries.some((e) => e.substrateId === flowFilter)
      ? flowFilter
      : 'all';

  const entryBySubId = useMemo(() => {
    const map = new Map<string, FlowSpecEntry>();
    flowEntries.forEach((e) => map.set(e.substrateId, e));
    return map;
  }, [flowEntries]);

  const { stepByCompositeKey, stepByStepId } = useMemo(() => {
    const byComposite = new Map<
      string,
      { entry: FlowSpecEntry; step: ProcessStep; index: number }
    >();
    const byStep = new Map<
      string,
      { entry: FlowSpecEntry; step: ProcessStep; index: number }
    >();
    flowEntries.forEach((entry) => {
      entry.flow.steps.forEach((step, index) => {
        const rec = { entry, step, index };
        byComposite.set(`${entry.substrateId}::${step.id}`, rec);
        if (!byStep.has(step.id)) {
          byStep.set(step.id, rec);
        }
      });
    });
    return { stepByCompositeKey: byComposite, stepByStepId: byStep };
  }, [flowEntries]);

  const resolveLinkedStep = (spec: ProcessSpecification) => {
    if (!spec.stepId) return undefined;
    if (spec.substrateId) {
      const exact = stepByCompositeKey.get(`${spec.substrateId}::${spec.stepId}`);
      if (exact) return exact;
    }
    return stepByStepId.get(spec.stepId);
  };

  const resolveOwnerSubstrateId = (spec: ProcessSpecification): string | undefined => {
    const linked = resolveLinkedStep(spec);
    if (linked) return linked.entry.substrateId;
    if (spec.substrateId && entryBySubId.has(spec.substrateId)) {
      return spec.substrateId;
    }
    return undefined;
  };

  const commitSpecs = (nextSpecs: ProcessSpecification[]) => {
    if (onUpdateSpecifications) {
      onUpdateSpecifications(nextSpecs);
    } else {
      onUpdateFlow({
        ...flow,
        specifications: nextSpecs,
      });
    }
  };

  const handleAddSpec = (category: ProcessSpecCategory = 'film-thickness') => {
    const meta = CATEGORY_MAP.get(category) || SPEC_CATEGORIES[0];
    const defaultUnit =
      meta.defaultUnit === 'nm' && thicknessUnit === 'um' ? 'µm' : meta.defaultUnit;
    const defaultSubId =
      effectiveFlowFilter !== 'all' && effectiveFlowFilter !== '__project__'
        ? effectiveFlowFilter
        : undefined;
    const newSpec: ProcessSpecification = {
      id: createSpecId(),
      name: `${meta.shortLabel} Spec ${specs.length + 1}`,
      category,
      target: undefined,
      lsl: undefined,
      usl: undefined,
      unit: defaultUnit,
      ...(defaultSubId ? { substrateId: defaultSubId } : {}),
      metrologyMethod: meta.defaultMetrology,
      enabled: true,
    };
    commitSpecs([...specs, newSpec]);
  };

  const handleUpdateSpec = (
    specId: string,
    patch: Partial<ProcessSpecification>
  ) => {
    commitSpecs(
      specs.map((s) => (s.id === specId ? { ...s, ...patch } : s))
    );
  };

  const handleDuplicateSpec = (specId: string) => {
    const idx = specs.findIndex((s) => s.id === specId);
    if (idx < 0) return;
    const src = specs[idx];
    const copy: ProcessSpecification = {
      ...src,
      id: createSpecId(),
      name: `${src.name} (Copy)`,
    };
    const next = [...specs];
    next.splice(idx + 1, 0, copy);
    commitSpecs(next);
  };

  const handleDeleteSpec = (specId: string) => {
    commitSpecs(specs.filter((s) => s.id !== specId));
    setSelectedSpecIds((prev) => {
      if (!prev.has(specId)) return prev;
      const next = new Set(prev);
      next.delete(specId);
      return next;
    });
  };

  const handleMoveSpec = (specId: string, direction: -1 | 1) => {
    const idx = specs.findIndex((s) => s.id === specId);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= specs.length) return;
    const next = [...specs];
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved);
    commitSpecs(next);
  };

  const handlePullTargetFromStep = (spec: ProcessSpecification) => {
    const linked = resolveLinkedStep(spec);
    if (!linked) return;
    const patch = computeSyncedSpecPatch(spec, linked.step);
    if (!patch) return;
    handleUpdateSpec(spec.id, patch);
  };

  const handleAutoGenerateFromFlow = () => {
    const existingStepCats = new Set<string>();
    for (const s of specs) {
      if (!s.stepId) continue;
      const ownerId = resolveOwnerSubstrateId(s);
      existingStepCats.add(`${s.stepId}:${s.category}`);
      if (ownerId) {
        existingStepCats.add(`${ownerId}:${s.stepId}:${s.category}`);
      }
    }
    const generated: ProcessSpecification[] = [];
    const preferUm = thicknessUnit === 'um';
    const convertNm = (nm: number) =>
      preferUm ? Number((nm / 1000).toFixed(3)) : Number(nm.toFixed(1));
    const lenUnit = preferUm ? 'µm' : 'nm';

    const targetEntries =
      effectiveFlowFilter !== 'all' && effectiveFlowFilter !== '__project__'
        ? flowEntries.filter((e) => e.substrateId === effectiveFlowFilter)
        : flowEntries;

    targetEntries.forEach((entry) => {
      const f = entry.flow;
      const waferPrefix = hasMultipleFlows ? `W${entry.seqNum} · ` : '';
      f.steps.forEach((step, idx) => {
        if (!step.enabled) return;
        const alreadyHas = (cat: ProcessSpecCategory) =>
          existingStepCats.has(`${entry.substrateId}:${step.id}:${cat}`) ||
          existingStepCats.has(`${step.id}:${cat}`);

        if (step.type === 'deposition') {
          const thick = step.deposition?.thickness ?? step.thickness;
          if (thick && thick > 0 && !alreadyHas('film-thickness')) {
            const mat = step.materialId
              ? getMaterialById(f.materials, step.materialId)
              : undefined;
            const target = convertNm(thick);
            const margin = Number((target * 0.08).toFixed(preferUm ? 3 : 1));
            generated.push({
              id: `${createSpecId()}_w${entry.seqNum}_${idx}`,
              name: `${waferPrefix}${mat?.formula || mat?.name || step.title} Thickness`,
              category: 'film-thickness',
              target,
              lsl: Math.max(0, Number((target - margin).toFixed(3))),
              usl: Number((target + margin).toFixed(3)),
              unit: lenUnit,
              substrateId: entry.substrateId,
              stepId: step.id,
              metrologyMethod: 'Ellipsometry',
              notes: `${hasMultipleFlows ? `${entry.name} · ` : ''}Step ${idx + 1}: ${step.title}`,
              enabled: true,
            });
          }
        } else if (step.type === 'etch') {
          const depth = step.etch?.depth ?? step.thickness;
          if (depth && depth > 0 && !alreadyHas('etch-depth')) {
            const target = convertNm(depth);
            const margin = Number((target * 0.1).toFixed(preferUm ? 3 : 1));
            generated.push({
              id: `${createSpecId()}_w${entry.seqNum}_${idx}`,
              name: `${waferPrefix}${step.title} Depth`,
              category: 'etch-depth',
              target,
              lsl: Math.max(0, Number((target - margin).toFixed(3))),
              usl: Number((target + margin).toFixed(3)),
              unit: lenUnit,
              substrateId: entry.substrateId,
              stepId: step.id,
              metrologyMethod: 'Profilometer / FIB-SEM',
              notes: `${hasMultipleFlows ? `${entry.name} · ` : ''}Step ${idx + 1}: ${step.title}`,
              enabled: true,
            });
          }
        } else if (step.type === 'lithography') {
          const windows = step.lithography?.windows || [];
          if (windows.length > 0 && !alreadyHas('critical-dimension')) {
            const minW = Math.min(
              ...windows.map((w) => Math.max(1, Math.abs(w.xEnd - w.xStart)))
            );
            const target = convertNm(minW);
            const margin = Number((target * 0.08).toFixed(preferUm ? 3 : 1));
            generated.push({
              id: `${createSpecId()}_w${entry.seqNum}_${idx}`,
              name: `${waferPrefix}${step.lithography?.maskName || step.title} Min CD`,
              category: 'critical-dimension',
              target,
              lsl: Math.max(0, Number((target - margin).toFixed(3))),
              usl: Number((target + margin).toFixed(3)),
              unit: lenUnit,
              substrateId: entry.substrateId,
              stepId: step.id,
              metrologyMethod: 'CD-SEM',
              notes: `${hasMultipleFlows ? `${entry.name} · ` : ''}Step ${idx + 1}: ${step.title}`,
              enabled: true,
            });
          }
        } else if (
          step.type === 'cmp' &&
          step.cmp?.mode === 'target-height' &&
          step.cmp.targetHeight !== undefined
        ) {
          if (!alreadyHas('film-thickness')) {
            const target = convertNm(step.cmp.targetHeight);
            const margin = Number((target * 0.05).toFixed(preferUm ? 3 : 1));
            generated.push({
              id: `${createSpecId()}_w${entry.seqNum}_${idx}`,
              name: `${waferPrefix}${step.title} Post-CMP Height`,
              category: 'film-thickness',
              target,
              lsl: Math.max(0, Number((target - margin).toFixed(3))),
              usl: Number((target + margin).toFixed(3)),
              unit: lenUnit,
              substrateId: entry.substrateId,
              stepId: step.id,
              metrologyMethod: 'Ellipsometry',
              notes: `${hasMultipleFlows ? `${entry.name} · ` : ''}Step ${idx + 1}: ${step.title}`,
              enabled: true,
            });
          }
        } else if (
          step.type === 'cmp' &&
          step.cmp?.mode === 'polish-depth' &&
          step.cmp.depth !== undefined
        ) {
          if (!alreadyHas('etch-depth')) {
            const target = convertNm(step.cmp.depth);
            const margin = Number((target * 0.08).toFixed(preferUm ? 3 : 1));
            generated.push({
              id: `${createSpecId()}_w${entry.seqNum}_${idx}`,
              name: `${waferPrefix}${step.title} CMP Polish Depth`,
              category: 'etch-depth',
              target,
              lsl: Math.max(0, Number((target - margin).toFixed(3))),
              usl: Number((target + margin).toFixed(3)),
              unit: lenUnit,
              substrateId: entry.substrateId,
              stepId: step.id,
              metrologyMethod: 'Profilometer',
              notes: `${hasMultipleFlows ? `${entry.name} · ` : ''}Step ${idx + 1}: ${step.title}`,
              enabled: true,
            });
          }
        }
      });
    });

    if (generated.length > 0) {
      commitSpecs([...specs, ...generated]);
    }
  };

  const handleApplyPresetPack = (packId: string) => {
    const pack = SPEC_PRESET_PACKS.find((p) => p.id === packId);
    if (!pack) return;
    const defaultSubId =
      effectiveFlowFilter !== 'all' && effectiveFlowFilter !== '__project__'
        ? effectiveFlowFilter
        : undefined;
    const existingNames = new Set(specs.map((s) => s.name.toLowerCase()));
    const toAdd = pack.specs
      .filter((s) => !existingNames.has(s.name.toLowerCase()))
      .map((s) => ({
        ...s,
        id: createSpecId(),
        ...(defaultSubId ? { substrateId: defaultSubId } : {}),
      }));
    if (toAdd.length > 0) {
      commitSpecs([...specs, ...toAdd]);
    }
    setShowPresetMenu(false);
  };

  const handleExportSpecsCsv = () => {
    const escapeCsv = (val: string | number | undefined) => {
      if (val === undefined || val === null) return '';
      const str = String(val);
      if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const headers = [
      'Spec #',
      'Enabled',
      'Substrate / Flow',
      'Name',
      'Category',
      'Custom Category',
      'LSL',
      'Target',
      'USL',
      'Unit',
      'Linked Step',
      'Metrology Method',
      'Notes',
    ];
    const rows = specs.map((spec, idx) => {
      const catMeta = CATEGORY_MAP.get(spec.category);
      const linked = resolveLinkedStep(spec);
      const ownerId = resolveOwnerSubstrateId(spec);
      const ownerEntry = ownerId ? entryBySubId.get(ownerId) : undefined;
      return [
        idx + 1,
        spec.enabled ? 'Active' : 'Disabled',
        ownerEntry ? `W${ownerEntry.seqNum}: ${ownerEntry.name}` : 'Project-Level',
        spec.name,
        catMeta?.label || spec.category,
        spec.category === 'custom' ? spec.customCategory || '' : '',
        spec.lsl ?? '',
        spec.target ?? '',
        spec.usl ?? '',
        spec.unit,
        linked ? `Step ${linked.index + 1}: ${linked.step.title}` : ownerEntry ? `${ownerEntry.name} (General)` : 'Project-level',
        spec.metrologyMethod || '',
        spec.notes || '',
      ]
        .map(escapeCsv)
        .join(',');
    });

    const csvContent = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const slug = (projectTitle || flow.title || 'process_project')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '');
    a.download = `${slug || 'process'}_specifications.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const diagnosticsById = useMemo(() => {
    const map = new Map<string, SpecDiagnostic>();
    for (const spec of specs) {
      const linked = resolveLinkedStep(spec);
      map.set(spec.id, evaluateSpec(spec, linked?.step));
    }
    return map;
  }, [specs, stepByCompositeKey, stepByStepId]);

  const flowSpecCounts = useMemo(() => {
    const counts = new Map<string, number>();
    let projectGeneralCount = 0;
    for (const spec of specs) {
      const ownerId = resolveOwnerSubstrateId(spec);
      if (ownerId) {
        counts.set(ownerId, (counts.get(ownerId) || 0) + 1);
      } else {
        projectGeneralCount += 1;
      }
    }
    return { bySubId: counts, projectGeneralCount };
  }, [specs, stepByCompositeKey, stepByStepId, entryBySubId]);

  const specsInFlowScope = useMemo(() => {
    if (effectiveFlowFilter === 'all') return specs;
    if (effectiveFlowFilter === '__project__') {
      return specs.filter((spec) => !resolveOwnerSubstrateId(spec));
    }
    return specs.filter((spec) => resolveOwnerSubstrateId(spec) === effectiveFlowFilter);
  }, [specs, effectiveFlowFilter, stepByCompositeKey, stepByStepId, entryBySubId]);

  const summaryStats = useMemo(() => {
    let activeCount = 0;
    let linkedCount = 0;
    let alertCount = 0;
    const categoriesUsed = new Set<string>();
    for (const spec of specsInFlowScope) {
      if (spec.enabled) activeCount += 1;
      if (resolveLinkedStep(spec)) linkedCount += 1;
      categoriesUsed.add(
        spec.category === 'custom' && spec.customCategory?.trim()
          ? `custom:${spec.customCategory.trim().toLowerCase()}`
          : spec.category
      );
      const diag = diagnosticsById.get(spec.id);
      if (diag?.hasConflict || diag?.nominalStatus === 'out-of-spec') {
        alertCount += 1;
      }
    }
    return {
      total: specsInFlowScope.length,
      allProjectTotal: specs.length,
      activeCount,
      linkedCount,
      alertCount,
      categoryCount: categoriesUsed.size,
    };
  }, [specsInFlowScope, specs.length, stepByCompositeKey, stepByStepId, diagnosticsById]);

  const categoryCounts = useMemo(() => {
    const counts = new Map<ProcessSpecCategory, number>();
    for (const spec of specsInFlowScope) {
      counts.set(spec.category, (counts.get(spec.category) || 0) + 1);
    }
    return counts;
  }, [specsInFlowScope]);

  const activeFilterCount =
    (effectiveFlowFilter !== 'all' ? 1 : 0) +
    (categoryFilter !== 'all' ? 1 : 0) +
    (statusFilter !== 'all' ? 1 : 0);

  const hasActiveFilters = activeFilterCount > 0 || searchQuery.trim().length > 0;

  const filteredSpecs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return specsInFlowScope.filter((spec) => {
      if (categoryFilter !== 'all' && spec.category !== categoryFilter) {
        return false;
      }
      const diag = diagnosticsById.get(spec.id);
      if (statusFilter === 'enabled' && !spec.enabled) return false;
      if (statusFilter === 'disabled' && spec.enabled) return false;
      if (
        statusFilter === 'alerts' &&
        !diag?.hasConflict &&
        diag?.nominalStatus !== 'out-of-spec'
      ) {
        return false;
      }
      if (!q) return true;
      const catLabel =
        spec.category === 'custom' && spec.customCategory
          ? spec.customCategory
          : CATEGORY_MAP.get(spec.category)?.label || spec.category;
      const linked = resolveLinkedStep(spec);
      const ownerId = resolveOwnerSubstrateId(spec);
      const ownerEntry = ownerId ? entryBySubId.get(ownerId) : undefined;
      const haystack = [
        spec.name,
        catLabel,
        spec.customCategory || '',
        spec.unit,
        spec.metrologyMethod || '',
        spec.notes || '',
        ownerEntry ? `w${ownerEntry.seqNum} ${ownerEntry.name}` : 'project general',
        linked ? `step ${linked.index + 1} ${linked.step.title}` : '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [
    specsInFlowScope,
    categoryFilter,
    statusFilter,
    searchQuery,
    diagnosticsById,
    stepByCompositeKey,
    stepByStepId,
    entryBySubId,
  ]);

  const groupedSpecs = useMemo(() => {
    if (groupMode === 'none') {
      return [{ key: 'all', label: '', badgeClass: '', accentColor: undefined as string | undefined, items: filteredSpecs }];
    }
    if (groupMode === 'flow') {
      const groups = new Map<
        string,
        {
          key: string;
          label: string;
          badgeClass: string;
          accentColor?: string;
          items: ProcessSpecification[];
        }
      >();
      // Preserve substrate order, then project-level
      flowEntries.forEach((entry) => {
        groups.set(entry.substrateId, {
          key: entry.substrateId,
          label: `W${entry.seqNum} · ${entry.name}`,
          badgeClass: 'bg-slate-800 text-slate-100 border-slate-700',
          accentColor: entry.color,
          items: [],
        });
      });
      groups.set('__project__', {
        key: '__project__',
        label: 'Project-Level (All Substrates)',
        badgeClass: 'bg-teal-500/15 text-teal-200 border-teal-500/35',
        accentColor: '#14b8a6',
        items: [],
      });
      for (const spec of filteredSpecs) {
        const ownerId = resolveOwnerSubstrateId(spec) || '__project__';
        groups.get(ownerId)?.items.push(spec);
      }
      return Array.from(groups.values()).filter((g) => g.items.length > 0);
    }
    const groups = new Map<
      string,
      {
        key: string;
        label: string;
        badgeClass: string;
        accentColor?: string;
        items: ProcessSpecification[];
      }
    >();
    for (const spec of filteredSpecs) {
      const meta = CATEGORY_MAP.get(spec.category) || SPEC_CATEGORIES[0];
      const customName =
        spec.category === 'custom' && spec.customCategory?.trim()
          ? spec.customCategory.trim()
          : null;
      const groupKey = customName ? `custom:${customName.toLowerCase()}` : spec.category;
      const label = customName ? `Custom · ${customName}` : meta.label;
      if (!groups.has(groupKey)) {
        groups.set(groupKey, {
          key: groupKey,
          label,
          badgeClass: meta.badgeClass,
          items: [],
        });
      }
      groups.get(groupKey)!.items.push(spec);
    }
    return Array.from(groups.values());
  }, [filteredSpecs, groupMode, flowEntries, stepByCompositeKey, stepByStepId, entryBySubId]);

  const validSpecIdSet = useMemo(() => new Set(specs.map((s) => s.id)), [specs]);

  const effectiveSelectedSpecIds = useMemo(() => {
    const next = new Set<string>();
    selectedSpecIds.forEach((id) => {
      if (validSpecIdSet.has(id)) next.add(id);
    });
    return next;
  }, [selectedSpecIds, validSpecIdSet]);

  const displayedSpecIds = useMemo(
    () => groupedSpecs.flatMap((g) => g.items.map((s) => s.id)),
    [groupedSpecs]
  );

  const allFilteredSpecsSelected =
    filteredSpecs.length > 0 &&
    filteredSpecs.every((s) => effectiveSelectedSpecIds.has(s.id));

  const someFilteredSpecsSelected =
    filteredSpecs.some((s) => effectiveSelectedSpecIds.has(s.id)) &&
    !allFilteredSpecsSelected;

  const selectedSpecsList = useMemo(
    () => specs.filter((s) => effectiveSelectedSpecIds.has(s.id)),
    [specs, effectiveSelectedSpecIds]
  );

  const syncableSelectedCount = useMemo(() => {
    let count = 0;
    for (const spec of selectedSpecsList) {
      const linked = resolveLinkedStep(spec);
      if (
        linked &&
        getLinkedStepNominal(linked.step, spec.category, spec.unit) !== null
      ) {
        count += 1;
      }
    }
    return count;
  }, [selectedSpecsList, stepByCompositeKey, stepByStepId]);

  const clearSpecSelection = () => {
    setSelectedSpecIds(new Set());
    setLastSelectedSpecId(null);
    setBulkDeleteConfirm(false);
  };

  const handleToggleSpecSelection = (specId: string, shiftKey?: boolean) => {
    setBulkDeleteConfirm(false);
    setSelectedSpecIds((prev) => {
      const next = new Set(Array.from(prev).filter((id) => validSpecIdSet.has(id)));
      if (shiftKey && lastSelectedSpecId && lastSelectedSpecId !== specId) {
        const startIdx = displayedSpecIds.indexOf(lastSelectedSpecId);
        const endIdx = displayedSpecIds.indexOf(specId);
        if (startIdx >= 0 && endIdx >= 0) {
          const [lo, hi] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
          const shouldSelect = !next.has(specId);
          for (let i = lo; i <= hi; i += 1) {
            if (shouldSelect) {
              next.add(displayedSpecIds[i]);
            } else {
              next.delete(displayedSpecIds[i]);
            }
          }
          return next;
        }
      }
      if (next.has(specId)) {
        next.delete(specId);
      } else {
        next.add(specId);
      }
      return next;
    });
    setLastSelectedSpecId(specId);
  };

  const handleToggleAllFilteredSpecs = () => {
    setBulkDeleteConfirm(false);
    setSelectedSpecIds((prev) => {
      const next = new Set(Array.from(prev).filter((id) => validSpecIdSet.has(id)));
      if (allFilteredSpecsSelected) {
        filteredSpecs.forEach((s) => next.delete(s.id));
      } else {
        filteredSpecs.forEach((s) => next.add(s.id));
      }
      return next;
    });
  };

  const handleToggleGroupSpecs = (groupSpecIds: string[]) => {
    setBulkDeleteConfirm(false);
    const allGroupSelected =
      groupSpecIds.length > 0 &&
      groupSpecIds.every((id) => effectiveSelectedSpecIds.has(id));
    setSelectedSpecIds((prev) => {
      const next = new Set(Array.from(prev).filter((id) => validSpecIdSet.has(id)));
      if (allGroupSelected) {
        groupSpecIds.forEach((id) => next.delete(id));
      } else {
        groupSpecIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  const handleBulkToggleSpecsEnabled = (nextEnabled: boolean) => {
    if (effectiveSelectedSpecIds.size === 0) return;
    commitSpecs(
      specs.map((s) =>
        effectiveSelectedSpecIds.has(s.id) ? { ...s, enabled: nextEnabled } : s
      )
    );
    setBulkDeleteConfirm(false);
  };

  const handleBulkSetSpecCategory = (nextCat: ProcessSpecCategory) => {
    if (effectiveSelectedSpecIds.size === 0) return;
    const nextMeta = CATEGORY_MAP.get(nextCat);
    commitSpecs(
      specs.map((s) => {
        if (!effectiveSelectedSpecIds.has(s.id)) return s;
        const patch: Partial<ProcessSpecification> = { category: nextCat };
        if (nextMeta && !s.metrologyMethod?.trim()) {
          patch.metrologyMethod = nextMeta.defaultMetrology;
        }
        if (nextMeta && nextCat !== 'custom') {
          const prevMeta = CATEGORY_MAP.get(s.category);
          if (!s.unit || (prevMeta && s.unit === prevMeta.defaultUnit)) {
            patch.unit =
              nextMeta.defaultUnit === 'nm' && thicknessUnit === 'um'
                ? 'µm'
                : nextMeta.defaultUnit;
          }
        }
        return { ...s, ...patch };
      })
    );
    setBulkDeleteConfirm(false);
  };

  const handleBulkSetSpecUnit = (nextUnit: string) => {
    if (effectiveSelectedSpecIds.size === 0) return;
    commitSpecs(
      specs.map((s) =>
        effectiveSelectedSpecIds.has(s.id) ? { ...s, unit: nextUnit } : s
      )
    );
    if (SPEC_UNITS.includes(nextUnit)) {
      setEditingUnitIds((prev) => {
        const next = { ...prev };
        effectiveSelectedSpecIds.forEach((id) => {
          delete next[id];
        });
        return next;
      });
    }
    setBulkDeleteConfirm(false);
  };

  const handleBulkSetSpecSubstrate = (targetScope: string) => {
    if (effectiveSelectedSpecIds.size === 0) return;
    commitSpecs(
      specs.map((s) => {
        if (!effectiveSelectedSpecIds.has(s.id)) return s;
        if (targetScope === '__project__') {
          return { ...s, substrateId: undefined, stepId: undefined };
        }
        const keepStep = s.substrateId === targetScope ? s.stepId : undefined;
        return { ...s, substrateId: targetScope, stepId: keepStep };
      })
    );
    setBulkDeleteConfirm(false);
  };

  const handleBulkSyncFromSteps = () => {
    if (effectiveSelectedSpecIds.size === 0) return;
    let changed = false;
    const nextSpecs = specs.map((s) => {
      if (!effectiveSelectedSpecIds.has(s.id)) return s;
      const linked = resolveLinkedStep(s);
      if (!linked) return s;
      const patch = computeSyncedSpecPatch(s, linked.step);
      if (!patch) return s;
      changed = true;
      return { ...s, ...patch };
    });
    if (changed) {
      commitSpecs(nextSpecs);
    }
    setBulkDeleteConfirm(false);
  };

  const handleBulkDuplicateSpecs = () => {
    if (effectiveSelectedSpecIds.size === 0) return;
    const next: ProcessSpecification[] = [];
    const baseSeed = createSpecId();
    specs.forEach((s, idx) => {
      next.push(s);
      if (effectiveSelectedSpecIds.has(s.id)) {
        next.push({
          ...s,
          id: `${baseSeed}_${idx}`,
          name: `${s.name} (Copy)`,
        });
      }
    });
    commitSpecs(next);
    setBulkDeleteConfirm(false);
  };

  const handleBulkDeleteSpecs = () => {
    if (effectiveSelectedSpecIds.size === 0) return;
    commitSpecs(specs.filter((s) => !effectiveSelectedSpecIds.has(s.id)));
    clearSpecSelection();
  };

  const renderSpecRow = (spec: ProcessSpecification) => {
    const globalIdx = specs.findIndex((s) => s.id === spec.id);
    const catMeta = CATEGORY_MAP.get(spec.category) || SPEC_CATEGORIES[0];
    const linked = resolveLinkedStep(spec);
    const ownerId = resolveOwnerSubstrateId(spec);
    const ownerEntry = ownerId ? entryBySubId.get(ownerId) : undefined;
    const diag = diagnosticsById.get(spec.id) || evaluateSpec(spec, linked?.step);
    const isCustomUnitMode =
      editingUnitIds[spec.id] || !SPEC_UNITS.includes(spec.unit);
    const stepNominalAvailable =
      linked !== undefined &&
      getLinkedStepNominal(linked.step, spec.category, spec.unit) !== null;
    const isSelected = effectiveSelectedSpecIds.has(spec.id);

    // Visual gauge positioning for LSL - Target - USL
    const hasLsl = typeof spec.lsl === 'number' && Number.isFinite(spec.lsl);
    const hasTarget = typeof spec.target === 'number' && Number.isFinite(spec.target);
    const hasUsl = typeof spec.usl === 'number' && Number.isFinite(spec.usl);
    const targetPct =
      hasLsl && hasUsl && hasTarget && !diag.hasConflict && (spec.usl as number) > (spec.lsl as number)
        ? Math.max(
            0,
            Math.min(
              100,
              (((spec.target as number) - (spec.lsl as number)) /
                ((spec.usl as number) - (spec.lsl as number))) *
                100
            )
          )
        : 50;

    return (
      <tr
        key={spec.id}
        className={`border-b border-slate-800/80 transition-colors align-top ${
          isSelected
            ? 'bg-teal-950/30 hover:bg-teal-950/45'
            : !spec.enabled
            ? 'bg-slate-950/50 opacity-60'
            : diag.hasConflict || diag.nominalStatus === 'out-of-spec'
            ? 'bg-rose-950/15 hover:bg-rose-950/25'
            : 'hover:bg-slate-800/35'
        }`}
      >
        {/* Row Selection Checkbox */}
        <td className="px-2 py-2.5 text-center w-9">
          <input
            type="checkbox"
            checked={isSelected}
            onClick={(e) => {
              e.stopPropagation();
              handleToggleSpecSelection(spec.id, e.shiftKey);
            }}
            onChange={() => {}}
            aria-label={`Select specification ${spec.name || globalIdx + 1}`}
            title="Select specification (Shift+Click for range)"
            className="rounded border-slate-600 bg-slate-950 text-teal-500 focus:ring-0 cursor-pointer"
          />
        </td>
        {/* Index & Enabled */}
        <td className="px-2.5 py-2.5 whitespace-nowrap">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleUpdateSpec(spec.id, { enabled: !spec.enabled })}
              className={`p-1 rounded-md border transition-colors ${
                spec.enabled
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
                  : 'bg-slate-800 border-slate-700 text-slate-500 hover:text-slate-300'
              }`}
              title={spec.enabled ? 'Disable specification' : 'Enable specification'}
            >
              {spec.enabled ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            </button>
            <span className="font-mono text-[11px] text-slate-400 tabular-nums w-5 text-center">
              {globalIdx + 1}
            </span>
          </div>
        </td>

        {/* Spec Name, Metrology & Notes */}
        <td className="px-2.5 py-2.5 min-w-[210px]">
          <input
            type="text"
            value={spec.name}
            onChange={(e) => handleUpdateSpec(spec.id, { name: e.target.value })}
            placeholder="Specification name (e.g. Gate Oxide Thickness)"
            className="w-full px-2 py-1 rounded-md bg-slate-950 border border-slate-700/80 text-xs font-semibold text-slate-50 placeholder-slate-500 focus:outline-none focus:border-teal-400"
          />
          <div className="mt-1.5 flex items-center gap-1.5">
            <input
              type="text"
              value={spec.metrologyMethod || ''}
              onChange={(e) =>
                handleUpdateSpec(spec.id, { metrologyMethod: e.target.value })
              }
              placeholder="Metrology (e.g. Ellipsometry)"
              className="w-36 px-1.5 py-0.5 rounded bg-slate-900/90 border border-slate-800 text-[10.5px] text-slate-300 placeholder-slate-600 focus:outline-none focus:border-teal-500/70"
            />
            <input
              type="text"
              value={spec.notes || ''}
              onChange={(e) => handleUpdateSpec(spec.id, { notes: e.target.value })}
              placeholder="Notes / sampling plan..."
              className="flex-1 min-w-[90px] px-1.5 py-0.5 rounded bg-slate-900/90 border border-slate-800 text-[10.5px] text-slate-400 placeholder-slate-600 focus:outline-none focus:border-teal-500/70"
            />
          </div>
        </td>

        {/* Category */}
        <td className="px-2.5 py-2.5 min-w-[170px]">
          <select
            value={spec.category}
            onChange={(e) => {
              const nextCat = e.target.value as ProcessSpecCategory;
              const nextMeta = CATEGORY_MAP.get(nextCat);
              const patch: Partial<ProcessSpecification> = { category: nextCat };
              if (nextMeta && !spec.metrologyMethod?.trim()) {
                patch.metrologyMethod = nextMeta.defaultMetrology;
              }
              if (nextMeta && nextCat !== 'custom') {
                const prevMeta = CATEGORY_MAP.get(spec.category);
                if (!spec.unit || (prevMeta && spec.unit === prevMeta.defaultUnit)) {
                  patch.unit =
                    nextMeta.defaultUnit === 'nm' && thicknessUnit === 'um'
                      ? 'µm'
                      : nextMeta.defaultUnit;
                }
              }
              handleUpdateSpec(spec.id, patch);
            }}
            className="w-full px-2 py-1 rounded-md bg-slate-950 border border-slate-700/80 text-xs font-medium text-slate-100 focus:outline-none focus:border-teal-400"
          >
            {SPEC_CATEGORIES.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.label}
              </option>
            ))}
          </select>

          {spec.category === 'custom' ? (
            <input
              type="text"
              value={spec.customCategory || ''}
              onChange={(e) =>
                handleUpdateSpec(spec.id, { customCategory: e.target.value })
              }
              placeholder="Enter custom category..."
              className="mt-1.5 w-full px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-[10.5px] text-slate-200 placeholder-slate-500 focus:outline-none focus:border-teal-400"
            />
          ) : (
            <div className="mt-1.5">
              <span
                className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[9.5px] font-mono font-semibold ${catMeta.badgeClass}`}
              >
                {catMeta.shortLabel}
              </span>
            </div>
          )}
        </td>

        {/* Linked Flow & Step */}
        <td className="px-2.5 py-2.5 min-w-[195px]">
          <div className="flex items-center gap-1">
            {hasMultipleFlows ? (
              <select
                value={
                  linked
                    ? `${linked.entry.substrateId}::${linked.step.id}`
                    : ownerEntry
                    ? `__sub__::${ownerEntry.substrateId}`
                    : ''
                }
                onChange={(e) => {
                  const val = e.target.value;
                  if (!val) {
                    handleUpdateSpec(spec.id, {
                      substrateId: undefined,
                      stepId: undefined,
                    });
                  } else if (val.startsWith('__sub__::')) {
                    const subId = val.slice('__sub__::'.length);
                    handleUpdateSpec(spec.id, {
                      substrateId: subId,
                      stepId: undefined,
                    });
                  } else {
                    const sep = val.indexOf('::');
                    const subId = val.slice(0, sep);
                    const stepId = val.slice(sep + 2);
                    handleUpdateSpec(spec.id, {
                      substrateId: subId,
                      stepId,
                    });
                  }
                }}
                className="flex-1 min-w-0 px-2 py-1 rounded-md bg-slate-950 border border-slate-700/80 text-[11px] text-slate-200 focus:outline-none focus:border-teal-400"
              >
                <option value="">Project-level (All Wafers)</option>
                {flowEntries.map((entry) => (
                  <optgroup
                    key={entry.substrateId}
                    label={`W${entry.seqNum} · ${entry.name} (${entry.roleLabel})`}
                  >
                    <option value={`__sub__::${entry.substrateId}`}>
                      W{entry.seqNum} · {entry.name} (General)
                    </option>
                    {entry.flow.steps.map((st, idx) => (
                      <option key={st.id} value={`${entry.substrateId}::${st.id}`}>
                        W{entry.seqNum} · Step {idx + 1}: {st.title}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            ) : (
              <select
                value={spec.stepId || ''}
                onChange={(e) =>
                  handleUpdateSpec(spec.id, {
                    substrateId: e.target.value ? flowEntries[0]?.substrateId : undefined,
                    stepId: e.target.value || undefined,
                  })
                }
                className="flex-1 min-w-0 px-2 py-1 rounded-md bg-slate-950 border border-slate-700/80 text-[11px] text-slate-200 focus:outline-none focus:border-teal-400"
              >
                <option value="">Flow-level (General)</option>
                {flow.steps.map((st, idx) => (
                  <option key={st.id} value={st.id}>
                    Step {idx + 1}: {st.title}
                  </option>
                ))}
              </select>
            )}
            {linked && (onSelectSubstrateStep || onSelectStepIndex) && (
              <button
                type="button"
                onClick={() => {
                  if (onSelectSubstrateStep) {
                    onSelectSubstrateStep(linked.entry.substrateId, linked.index);
                  } else if (onSelectStepIndex) {
                    onSelectStepIndex(linked.index);
                  }
                  onClose();
                }}
                className="p-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-400 shrink-0"
                title={
                  hasMultipleFlows
                    ? `Jump to W${linked.entry.seqNum} (${linked.entry.name}) Step ${linked.index + 1}`
                    : `Jump to Step ${linked.index + 1}`
                }
              >
                <ArrowUpRight className="w-3 h-3" />
              </button>
            )}
          </div>

          <div className="mt-1.5 flex items-center justify-between gap-1 flex-wrap">
            <div className="flex items-center gap-1 min-w-0">
              {hasMultipleFlows && ownerEntry && (
                <span
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700/80 text-[9.5px] font-mono text-slate-200 shrink-0"
                  title={`${ownerEntry.name} (${ownerEntry.roleLabel})`}
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: ownerEntry.color }}
                  />
                  <span>W{ownerEntry.seqNum}</span>
                </span>
              )}
              {diag.nominalLabel ? (
                <span
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border font-mono text-[9.5px] ${
                    diag.nominalStatus === 'out-of-spec'
                      ? 'bg-rose-500/15 border-rose-500/40 text-rose-300 font-semibold'
                      : diag.nominalStatus === 'in-spec'
                      ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                      : 'bg-slate-800 border-slate-700 text-slate-300'
                  }`}
                  title="Current nominal parameter from linked step"
                >
                  <Link2 className="w-2.5 h-2.5 shrink-0" />
                  <span>Step: {diag.nominalLabel}</span>
                </span>
              ) : (
                <span className="text-[10px] text-slate-500 font-mono truncate">
                  {linked ? 'Manual check' : ownerEntry ? ownerEntry.name : 'Project-wide'}
                </span>
              )}
            </div>

            {stepNominalAvailable && (
              <button
                type="button"
                onClick={() => handlePullTargetFromStep(spec)}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-teal-300 text-[9.5px] font-medium shrink-0"
                title="Pull nominal value from linked step as Target (and fill missing limits)"
              >
                <RefreshCw className="w-2.5 h-2.5" />
                <span>Sync</span>
              </button>
            )}
          </div>
        </td>

        {/* LSL */}
        <td className="px-2 py-2.5 min-w-[116px]">
          <input
            type="number"
            step="any"
            value={spec.lsl ?? ''}
            onChange={(e) => {
              const raw = e.target.value;
              const num = raw === '' ? undefined : Number(raw);
              if (num === undefined || Number.isFinite(num)) {
                handleUpdateSpec(spec.id, { lsl: num });
              }
            }}
            placeholder="None"
            className={`w-full min-w-[98px] px-2.5 py-1.5 rounded-md bg-slate-950 border font-mono text-[13px] text-right tabular-nums focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${
              diag.hasConflict
                ? 'border-rose-500/70 text-rose-200 focus:border-rose-400'
                : 'border-slate-700/80 text-slate-100 focus:border-teal-400'
            }`}
          />
          <div className="mt-1 text-[9.5px] font-mono text-slate-500 text-right">
            LSL
          </div>
        </td>

        {/* Target */}
        <td className="px-2 py-2.5 min-w-[120px]">
          <input
            type="number"
            step="any"
            value={spec.target ?? ''}
            onChange={(e) => {
              const raw = e.target.value;
              const num = raw === '' ? undefined : Number(raw);
              if (num === undefined || Number.isFinite(num)) {
                handleUpdateSpec(spec.id, { target: num });
              }
            }}
            placeholder="None"
            className={`w-full min-w-[102px] px-2.5 py-1.5 rounded-md bg-slate-950 border font-mono text-[13px] font-semibold text-right tabular-nums focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${
              diag.hasConflict
                ? 'border-rose-500/70 text-rose-200 focus:border-rose-400'
                : 'border-teal-500/45 text-teal-200 focus:border-teal-400'
            }`}
          />
          <div className="mt-1 text-[9.5px] font-mono text-teal-400/80 text-right">
            Target
          </div>
        </td>

        {/* USL */}
        <td className="px-2 py-2.5 min-w-[116px]">
          <input
            type="number"
            step="any"
            value={spec.usl ?? ''}
            onChange={(e) => {
              const raw = e.target.value;
              const num = raw === '' ? undefined : Number(raw);
              if (num === undefined || Number.isFinite(num)) {
                handleUpdateSpec(spec.id, { usl: num });
              }
            }}
            placeholder="None"
            className={`w-full min-w-[98px] px-2.5 py-1.5 rounded-md bg-slate-950 border font-mono text-[13px] text-right tabular-nums focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${
              diag.hasConflict
                ? 'border-rose-500/70 text-rose-200 focus:border-rose-400'
                : 'border-slate-700/80 text-slate-100 focus:border-teal-400'
            }`}
          />
          <div className="mt-1 text-[9.5px] font-mono text-slate-500 text-right">
            USL
          </div>
        </td>

        {/* Unit */}
        <td className="px-2 py-2.5 min-w-[110px]">
          {isCustomUnitMode ? (
            <div className="flex items-center gap-1 min-w-[96px]">
              <input
                type="text"
                value={spec.unit}
                onChange={(e) => handleUpdateSpec(spec.id, { unit: e.target.value })}
                placeholder="unit"
                className="w-full min-w-[68px] px-2 py-1.5 rounded-md bg-slate-950 border border-slate-700 font-mono text-xs text-slate-100 focus:outline-none focus:border-teal-400"
              />
              <button
                type="button"
                onClick={() => {
                  setEditingUnitIds((prev) => ({ ...prev, [spec.id]: false }));
                  if (!SPEC_UNITS.includes(spec.unit)) {
                    handleUpdateSpec(spec.id, { unit: 'nm' });
                  }
                }}
                className="p-1 rounded bg-slate-800 text-slate-400 hover:text-slate-50 text-[10px] shrink-0"
                title="Switch back to unit presets"
              >
                ×
              </button>
            </div>
          ) : (
            <select
              value={spec.unit}
              onChange={(e) => {
                if (e.target.value === '__custom__') {
                  setEditingUnitIds((prev) => ({ ...prev, [spec.id]: true }));
                } else {
                  handleUpdateSpec(spec.id, { unit: e.target.value });
                }
              }}
              className="w-full min-w-[96px] px-2 py-1.5 rounded-md bg-slate-950 border border-slate-700/80 font-mono text-xs text-slate-100 focus:outline-none focus:border-teal-400"
            >
              {SPEC_UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
              <option value="__custom__">Custom...</option>
            </select>
          )}
        </td>

        {/* Spec Window & Validation */}
        <td className="px-2.5 py-2.5 min-w-[145px]">
          <div className="flex items-center justify-between gap-1.5 text-[10.5px] font-mono">
            <span
              className={
                diag.hasConflict
                  ? 'text-rose-300 font-semibold'
                  : diag.nominalStatus === 'out-of-spec'
                  ? 'text-rose-300 font-semibold'
                  : 'text-slate-200'
              }
            >
              {diag.hasConflict ? diag.conflictMessage : diag.toleranceText}
            </span>
            {diag.hasConflict ? (
              <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            ) : diag.nominalStatus === 'out-of-spec' ? (
              <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            ) : diag.nominalStatus === 'in-spec' ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : null}
          </div>

          {/* Visual Tolerance Bar */}
          <div className="mt-2 h-2 rounded-full bg-slate-950 border border-slate-800 relative overflow-hidden">
            {(hasLsl || hasUsl) && !diag.hasConflict && (
              <div
                className={`absolute inset-y-0 rounded-full ${
                  diag.nominalStatus === 'out-of-spec'
                    ? 'bg-rose-500/35'
                    : 'bg-teal-500/30'
                }`}
                style={{
                  left: hasLsl ? '10%' : '0%',
                  right: hasUsl ? '10%' : '0%',
                }}
              />
            )}
            {hasTarget && !diag.hasConflict && (
              <div
                className="absolute top-0 bottom-0 w-1 -ml-0.5 rounded-full bg-teal-300 shadow"
                style={{
                  left: `${10 + targetPct * 0.8}%`,
                }}
                title={`Target: ${spec.target} ${spec.unit}`}
              />
            )}
          </div>
          {diag.nominalStatus === 'out-of-spec' && (
            <div className="mt-1 text-[9.5px] text-rose-300 font-mono">
              Linked step out of limits
            </div>
          )}
        </td>

        {/* Actions */}
        <td className="px-2 py-2.5 whitespace-nowrap">
          <div className="flex items-center justify-end gap-0.5">
            <button
              type="button"
              onClick={() => handleMoveSpec(spec.id, -1)}
              disabled={globalIdx === 0}
              className="p-1 rounded text-slate-400 hover:text-slate-50 hover:bg-slate-800 disabled:opacity-30 disabled:pointer-events-none"
              title="Move up"
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleMoveSpec(spec.id, 1)}
              disabled={globalIdx === specs.length - 1}
              className="p-1 rounded text-slate-400 hover:text-slate-50 hover:bg-slate-800 disabled:opacity-30 disabled:pointer-events-none"
              title="Move down"
            >
              <ArrowDown className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleDuplicateSpec(spec.id)}
              className="p-1 rounded text-slate-400 hover:text-sky-300 hover:bg-slate-800"
              title="Duplicate specification"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleDeleteSpec(spec.id)}
              className="p-1 rounded text-slate-400 hover:text-rose-400 hover:bg-slate-800"
              title="Delete specification"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </td>
      </tr>
    );
  };

  const renderMobileSpecCard = (spec: ProcessSpecification) => {
    const globalIdx = specs.findIndex((s) => s.id === spec.id);
    const catMeta = CATEGORY_MAP.get(spec.category) || SPEC_CATEGORIES[0];
    const linked = resolveLinkedStep(spec);
    const ownerId = resolveOwnerSubstrateId(spec);
    const ownerEntry = ownerId ? entryBySubId.get(ownerId) : undefined;
    const diag = diagnosticsById.get(spec.id) || evaluateSpec(spec, linked?.step);
    const isCustomUnitMode =
      editingUnitIds[spec.id] || !SPEC_UNITS.includes(spec.unit);
    const stepNominalAvailable =
      linked !== undefined &&
      getLinkedStepNominal(linked.step, spec.category, spec.unit) !== null;
    const isSelected = effectiveSelectedSpecIds.has(spec.id);
    const detailsOpen = Boolean(expandedMobileSpecIds[spec.id]);

    const hasLsl = typeof spec.lsl === 'number' && Number.isFinite(spec.lsl);
    const hasTarget = typeof spec.target === 'number' && Number.isFinite(spec.target);
    const hasUsl = typeof spec.usl === 'number' && Number.isFinite(spec.usl);
    const targetPct =
      hasLsl && hasUsl && hasTarget && !diag.hasConflict && (spec.usl as number) > (spec.lsl as number)
        ? Math.max(
            0,
            Math.min(
              100,
              (((spec.target as number) - (spec.lsl as number)) /
                ((spec.usl as number) - (spec.lsl as number))) *
                100
            )
          )
        : 50;

    return (
      <div
        key={`m_spec_${spec.id}`}
        className={`rounded-xl border p-2.5 space-y-2 transition-colors ${
          isSelected
            ? 'bg-teal-950/35 border-teal-400/60'
            : !spec.enabled
            ? 'bg-slate-950/50 border-slate-800/70 opacity-65'
            : diag.hasConflict || diag.nominalStatus === 'out-of-spec'
            ? 'bg-rose-950/20 border-rose-500/45'
            : 'bg-slate-900/85 border-slate-800'
        }`}
      >
        {/* Row 1: Select / Toggle / # / Name / Expand details */}
        <div className="flex items-center gap-1.5 min-w-0">
          {(bulkEditOpen || effectiveSelectedSpecIds.size > 0) && (
            <input
              type="checkbox"
              checked={isSelected}
              onClick={(e) => {
                e.stopPropagation();
                handleToggleSpecSelection(spec.id, e.shiftKey);
              }}
              onChange={() => {}}
              aria-label={`Select specification ${spec.name || globalIdx + 1}`}
              className="w-4 h-4 rounded border-slate-600 bg-slate-950 text-teal-500 focus:ring-0 cursor-pointer shrink-0"
            />
          )}
          <button
            type="button"
            onClick={() => handleUpdateSpec(spec.id, { enabled: !spec.enabled })}
            className={`p-1 rounded border shrink-0 ${
              spec.enabled
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-slate-800 border-slate-700 text-slate-500'
            }`}
            aria-label={spec.enabled ? 'Disable specification' : 'Enable specification'}
          >
            {spec.enabled ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
          </button>
          <span className="font-mono text-[10.5px] text-slate-400 tabular-nums shrink-0">
            #{globalIdx + 1}
          </span>
          <input
            type="text"
            value={spec.name}
            onChange={(e) => handleUpdateSpec(spec.id, { name: e.target.value })}
            placeholder="Specification name..."
            className="flex-1 min-w-0 px-2 py-1 rounded-md bg-slate-950 border border-slate-700/80 text-xs font-semibold text-slate-50 placeholder-slate-500 focus:outline-none focus:border-teal-400"
          />
          <button
            type="button"
            onClick={() =>
              setExpandedMobileSpecIds((prev) => ({
                ...prev,
                [spec.id]: !prev[spec.id],
              }))
            }
            className={`p-1.5 rounded-md border shrink-0 ${
              detailsOpen
                ? 'bg-slate-700 border-slate-600 text-slate-100'
                : 'bg-slate-800 border-slate-700 text-slate-400'
            }`}
            aria-label="Toggle category, link, and notes"
          >
            {detailsOpen ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        {/* Row 2: LSL | Target | USL | Unit all visible without horizontal scroll */}
        <div className="grid grid-cols-4 gap-1.5">
          <div>
            <label className="block text-[9.5px] font-mono text-slate-400 mb-0.5">
              LSL
            </label>
            <input
              type="number"
              step="any"
              value={spec.lsl ?? ''}
              onChange={(e) => {
                const raw = e.target.value;
                const num = raw === '' ? undefined : Number(raw);
                if (num === undefined || Number.isFinite(num)) {
                  handleUpdateSpec(spec.id, { lsl: num });
                }
              }}
              placeholder="—"
              className={`w-full px-1.5 py-1 rounded-md bg-slate-950 border font-mono text-xs text-right tabular-nums focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${
                diag.hasConflict
                  ? 'border-rose-500/70 text-rose-200'
                  : 'border-slate-700/80 text-slate-100 focus:border-teal-400'
              }`}
            />
          </div>
          <div>
            <label className="block text-[9.5px] font-mono text-teal-400/90 mb-0.5">
              Target
            </label>
            <input
              type="number"
              step="any"
              value={spec.target ?? ''}
              onChange={(e) => {
                const raw = e.target.value;
                const num = raw === '' ? undefined : Number(raw);
                if (num === undefined || Number.isFinite(num)) {
                  handleUpdateSpec(spec.id, { target: num });
                }
              }}
              placeholder="—"
              className={`w-full px-1.5 py-1 rounded-md bg-slate-950 border font-mono text-xs font-semibold text-right tabular-nums focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${
                diag.hasConflict
                  ? 'border-rose-500/70 text-rose-200'
                  : 'border-teal-500/45 text-teal-200 focus:border-teal-400'
              }`}
            />
          </div>
          <div>
            <label className="block text-[9.5px] font-mono text-slate-400 mb-0.5">
              USL
            </label>
            <input
              type="number"
              step="any"
              value={spec.usl ?? ''}
              onChange={(e) => {
                const raw = e.target.value;
                const num = raw === '' ? undefined : Number(raw);
                if (num === undefined || Number.isFinite(num)) {
                  handleUpdateSpec(spec.id, { usl: num });
                }
              }}
              placeholder="—"
              className={`w-full px-1.5 py-1 rounded-md bg-slate-950 border font-mono text-xs text-right tabular-nums focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${
                diag.hasConflict
                  ? 'border-rose-500/70 text-rose-200'
                  : 'border-slate-700/80 text-slate-100 focus:border-teal-400'
              }`}
            />
          </div>
          <div>
            <label className="block text-[9.5px] font-mono text-slate-400 mb-0.5">
              Unit
            </label>
            {isCustomUnitMode ? (
              <div className="flex items-center gap-0.5">
                <input
                  type="text"
                  value={spec.unit}
                  onChange={(e) => handleUpdateSpec(spec.id, { unit: e.target.value })}
                  placeholder="unit"
                  className="w-full min-w-0 px-1 py-1 rounded-md bg-slate-950 border border-slate-700 font-mono text-xs text-slate-100 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    setEditingUnitIds((prev) => ({ ...prev, [spec.id]: false }));
                    if (!SPEC_UNITS.includes(spec.unit)) {
                      handleUpdateSpec(spec.id, { unit: 'nm' });
                    }
                  }}
                  className="p-1 rounded bg-slate-800 text-slate-400 text-[10px] shrink-0"
                >
                  ×
                </button>
              </div>
            ) : (
              <select
                value={spec.unit}
                onChange={(e) => {
                  if (e.target.value === '__custom__') {
                    setEditingUnitIds((prev) => ({ ...prev, [spec.id]: true }));
                  } else {
                    handleUpdateSpec(spec.id, { unit: e.target.value });
                  }
                }}
                className="w-full px-1 py-1 rounded-md bg-slate-950 border border-slate-700/80 font-mono text-xs text-slate-100 focus:outline-none"
              >
                {SPEC_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
                <option value="__custom__">Custom...</option>
              </select>
            )}
          </div>
        </div>

        {/* Row 3: Compact tolerance summary & gauge */}
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2 text-[10.5px]">
            <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
              <span className={`px-1.5 py-0.5 rounded border text-[9.5px] font-mono font-semibold shrink-0 ${catMeta.badgeClass}`}>
                {spec.category === 'custom' && spec.customCategory
                  ? spec.customCategory
                  : catMeta.shortLabel}
              </span>
              {hasMultipleFlows && ownerEntry && (
                <span className="inline-flex items-center gap-1 text-[10px] font-mono text-slate-300 shrink-0">
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{ backgroundColor: ownerEntry.color }}
                  />
                  W{ownerEntry.seqNum}
                </span>
              )}
              {linked && (
                <span className="text-[10px] font-mono text-slate-400 truncate max-w-[110px]">
                  #{linked.index + 1}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 font-mono shrink-0">
              <span
                className={
                  diag.hasConflict || diag.nominalStatus === 'out-of-spec'
                    ? 'text-rose-300 font-semibold'
                    : 'text-slate-300'
                }
              >
                {diag.hasConflict ? diag.conflictMessage : diag.toleranceText}
              </span>
              {diag.hasConflict || diag.nominalStatus === 'out-of-spec' ? (
                <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              ) : diag.nominalStatus === 'in-spec' ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : null}
            </div>
          </div>
          <div className="h-1.5 rounded-full bg-slate-950 border border-slate-800 relative overflow-hidden">
            {(hasLsl || hasUsl) && !diag.hasConflict && (
              <div
                className={`absolute inset-y-0 rounded-full ${
                  diag.nominalStatus === 'out-of-spec'
                    ? 'bg-rose-500/35'
                    : 'bg-teal-500/30'
                }`}
                style={{
                  left: hasLsl ? '10%' : '0%',
                  right: hasUsl ? '10%' : '0%',
                }}
              />
            )}
            {hasTarget && !diag.hasConflict && (
              <div
                className="absolute top-0 bottom-0 w-1 -ml-0.5 rounded-full bg-teal-300"
                style={{ left: `${10 + targetPct * 0.8}%` }}
              />
            )}
          </div>
          {diag.nominalLabel && (
            <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
              <span
                className={
                  diag.nominalStatus === 'out-of-spec'
                    ? 'text-rose-300 font-semibold'
                    : diag.nominalStatus === 'in-spec'
                    ? 'text-emerald-300'
                    : 'text-slate-400'
                }
              >
                Step nominal: {diag.nominalLabel}
              </span>
              {stepNominalAvailable && (
                <button
                  type="button"
                  onClick={() => handlePullTargetFromStep(spec)}
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-teal-300"
                >
                  <RefreshCw className="w-2.5 h-2.5" />
                  <span>Sync</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Expanded metadata & actions drawer */}
        {detailsOpen && (
          <div className="pt-2 border-t border-slate-800/80 space-y-2">
            <div className="grid grid-cols-1 gap-1.5">
              <select
                value={spec.category}
                onChange={(e) => {
                  const nextCat = e.target.value as ProcessSpecCategory;
                  const nextMeta = CATEGORY_MAP.get(nextCat);
                  const patch: Partial<ProcessSpecification> = { category: nextCat };
                  if (nextMeta && !spec.metrologyMethod?.trim()) {
                    patch.metrologyMethod = nextMeta.defaultMetrology;
                  }
                  if (nextMeta && nextCat !== 'custom') {
                    const prevMeta = CATEGORY_MAP.get(spec.category);
                    if (!spec.unit || (prevMeta && spec.unit === prevMeta.defaultUnit)) {
                      patch.unit =
                        nextMeta.defaultUnit === 'nm' && thicknessUnit === 'um'
                          ? 'µm'
                          : nextMeta.defaultUnit;
                    }
                  }
                  handleUpdateSpec(spec.id, patch);
                }}
                className="w-full px-2 py-1.5 rounded-md bg-slate-950 border border-slate-700/80 text-xs text-slate-100 focus:outline-none"
              >
                {SPEC_CATEGORIES.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.label}
                  </option>
                ))}
              </select>

              {spec.category === 'custom' && (
                <input
                  type="text"
                  value={spec.customCategory || ''}
                  onChange={(e) =>
                    handleUpdateSpec(spec.id, { customCategory: e.target.value })
                  }
                  placeholder="Custom category name..."
                  className="w-full px-2 py-1.5 rounded-md bg-slate-950 border border-slate-700 text-xs text-slate-200 focus:outline-none"
                />
              )}

              <div className="flex items-center gap-1.5">
                {hasMultipleFlows ? (
                  <select
                    value={
                      linked
                        ? `${linked.entry.substrateId}::${linked.step.id}`
                        : ownerEntry
                        ? `__sub__::${ownerEntry.substrateId}`
                        : ''
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (!val) {
                        handleUpdateSpec(spec.id, {
                          substrateId: undefined,
                          stepId: undefined,
                        });
                      } else if (val.startsWith('__sub__::')) {
                        handleUpdateSpec(spec.id, {
                          substrateId: val.slice('__sub__::'.length),
                          stepId: undefined,
                        });
                      } else {
                        const sep = val.indexOf('::');
                        handleUpdateSpec(spec.id, {
                          substrateId: val.slice(0, sep),
                          stepId: val.slice(sep + 2),
                        });
                      }
                    }}
                    className="flex-1 min-w-0 px-2 py-1.5 rounded-md bg-slate-950 border border-slate-700/80 text-xs text-slate-200 focus:outline-none"
                  >
                    <option value="">Project-level (All Wafers)</option>
                    {flowEntries.map((entry) => (
                      <optgroup
                        key={entry.substrateId}
                        label={`W${entry.seqNum} · ${entry.name}`}
                      >
                        <option value={`__sub__::${entry.substrateId}`}>
                          W{entry.seqNum} · {entry.name} (General)
                        </option>
                        {entry.flow.steps.map((st, idx) => (
                          <option key={st.id} value={`${entry.substrateId}::${st.id}`}>
                            W{entry.seqNum} · Step {idx + 1}: {st.title}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                ) : (
                  <select
                    value={spec.stepId || ''}
                    onChange={(e) =>
                      handleUpdateSpec(spec.id, {
                        substrateId: e.target.value ? flowEntries[0]?.substrateId : undefined,
                        stepId: e.target.value || undefined,
                      })
                    }
                    className="flex-1 min-w-0 px-2 py-1.5 rounded-md bg-slate-950 border border-slate-700/80 text-xs text-slate-200 focus:outline-none"
                  >
                    <option value="">Flow-level (General)</option>
                    {flow.steps.map((st, idx) => (
                      <option key={st.id} value={st.id}>
                        Step {idx + 1}: {st.title}
                      </option>
                    ))}
                  </select>
                )}
                {linked && (onSelectSubstrateStep || onSelectStepIndex) && (
                  <button
                    type="button"
                    onClick={() => {
                      if (onSelectSubstrateStep) {
                        onSelectSubstrateStep(linked.entry.substrateId, linked.index);
                      } else if (onSelectStepIndex) {
                        onSelectStepIndex(linked.index);
                      }
                      onClose();
                    }}
                    className="p-1.5 rounded-md bg-slate-800 border border-slate-700 text-sky-400 shrink-0"
                    title="Jump to linked step"
                  >
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  value={spec.metrologyMethod || ''}
                  onChange={(e) =>
                    handleUpdateSpec(spec.id, { metrologyMethod: e.target.value })
                  }
                  placeholder="Metrology method"
                  className="w-full px-2 py-1.5 rounded-md bg-slate-950 border border-slate-800 text-xs text-slate-300 placeholder-slate-600 focus:outline-none"
                />
                <input
                  type="text"
                  value={spec.notes || ''}
                  onChange={(e) => handleUpdateSpec(spec.id, { notes: e.target.value })}
                  placeholder="Notes / sampling"
                  className="w-full px-2 py-1.5 rounded-md bg-slate-950 border border-slate-800 text-xs text-slate-300 placeholder-slate-600 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-1 pt-1 border-t border-slate-800/70">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleMoveSpec(spec.id, -1)}
                  disabled={globalIdx === 0}
                  className="p-1.5 rounded-md bg-slate-800 text-slate-300 disabled:opacity-30"
                  aria-label="Move up"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleMoveSpec(spec.id, 1)}
                  disabled={globalIdx === specs.length - 1}
                  className="p-1.5 rounded-md bg-slate-800 text-slate-300 disabled:opacity-30"
                  aria-label="Move down"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleDuplicateSpec(spec.id)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 text-slate-300 text-[11px]"
                >
                  <Copy className="w-3 h-3" />
                  <span>Copy</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteSpec(spec.id)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 hover:bg-rose-500/20 text-rose-300 text-[11px]"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Delete</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-2 bg-black/45 dark:bg-black/75 backdrop-blur-sm animate-in fade-in duration-100">
      <div className="w-full max-w-[1920px] h-[100dvh] sm:h-[94dvh] flex flex-col rounded-none sm:rounded-2xl bg-slate-900 border-0 sm:border border-slate-700/90 shadow-2xl overflow-hidden text-slate-200">
        {/* Top Modal Header */}
        <div className="px-3 sm:px-5 py-2 sm:py-3 bg-slate-950/90 border-b border-slate-800 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg sm:rounded-xl bg-teal-500/15 border border-teal-500/40 flex items-center justify-center text-teal-300 shrink-0">
                <Target className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 sm:gap-2 flex-nowrap sm:flex-wrap">
                  <h2 className="text-sm sm:text-base font-bold text-slate-50 tracking-tight truncate">
                    <span className="sm:hidden">Process Specs</span>
                    <span className="hidden sm:inline">Process Specification Manager</span>
                  </h2>
                  <span className="px-1.5 sm:px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 font-mono text-[10px] sm:text-[10.5px] text-teal-300 shrink-0">
                    {specs.length}
                    <span className="hidden sm:inline">
                      {' '}{specs.length === 1 ? 'spec' : 'specs'}
                    </span>
                  </span>
                  {hasMultipleFlows && (
                    <span className="hidden sm:inline-flex px-2 py-0.5 rounded-md bg-indigo-500/15 border border-indigo-500/35 font-mono text-[10.5px] text-indigo-300">
                      {flowEntries.length} Wafers · Project
                    </span>
                  )}
                  {summaryStats.alertCount > 0 && (
                    <span className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/40 font-mono text-[10px] sm:text-[10.5px] text-rose-300 shrink-0">
                      <AlertTriangle className="w-3 h-3" />
                      <span>{summaryStats.alertCount}</span>
                      <span className="hidden sm:inline">
                        alert{summaryStats.alertCount > 1 ? 's' : ''}
                      </span>
                    </span>
                  )}
                </div>
                <p className="hidden sm:block text-[11px] text-slate-400 truncate">
                  {hasMultipleFlows
                    ? `Project-level Target, LSL, USL, and metrology specs across all ${flowEntries.length} wafers in ${projectTitle || flow.title}`
                    : `Define Target, Lower Spec Limit (LSL), Upper Spec Limit (USL), and specification categories for ${projectTitle || flow.title}`}
                </p>
              </div>
            </div>

            {/* Desktop Header Buttons */}
            <div className="hidden sm:flex items-center gap-1.5 flex-wrap shrink-0">
              <button
                type="button"
                onClick={handleAutoGenerateFromFlow}
                disabled={totalFlowStepsCount === 0}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 text-xs font-medium disabled:opacity-40 transition-colors"
                title={
                  hasMultipleFlows
                    ? 'Auto-create draft specs from enabled steps across project flows'
                    : 'Auto-create draft specs from enabled deposition, etch, lithography, and CMP steps'
                }
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>
                  {hasMultipleFlows && effectiveFlowFilter === 'all'
                    ? 'Pull from All Flows'
                    : 'Pull from Flow'}
                </span>
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowPresetMenu((v) => !v)}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium transition-colors"
                >
                  <Layers className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Templates</span>
                </button>
                {showPresetMenu && (
                  <div className="absolute right-0 mt-1.5 w-64 rounded-xl bg-slate-900 border border-slate-700 shadow-2xl py-1.5 z-30 text-xs">
                    <div className="px-3 py-1 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                      Add Spec Starter Pack
                    </div>
                    {SPEC_PRESET_PACKS.map((pack) => (
                      <button
                        key={pack.id}
                        type="button"
                        onClick={() => handleApplyPresetPack(pack.id)}
                        className="w-full px-3 py-2 text-left hover:bg-slate-800 text-slate-200 flex items-center justify-between gap-2"
                      >
                        <span>{pack.label}</span>
                        <span className="text-[10px] font-mono text-slate-400">
                          +{pack.specs.length}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={handleExportSpecsCsv}
                disabled={specs.length === 0}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-emerald-300 text-xs font-medium disabled:opacity-40 transition-colors"
                title="Export Process Specifications table as CSV"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  handleAddSpec(categoryFilter === 'all' ? 'film-thickness' : categoryFilter)
                }
                className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold shadow-md transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Spec</span>
              </button>

              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-slate-50 transition-colors ml-1"
                aria-label="Close Process Specification Manager"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Mobile Compact Header Actions */}
            <div className="flex sm:hidden items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() =>
                  handleAddSpec(categoryFilter === 'all' ? 'film-thickness' : categoryFilter)
                }
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-teal-600 text-white text-xs font-semibold shrink-0"
                aria-label="Add specification"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add</span>
              </button>
              <button
                type="button"
                onClick={() => setMobileActionsOpen((v) => !v)}
                aria-expanded={mobileActionsOpen}
                aria-label="Toggle spec actions"
                className={`p-1.5 rounded-lg border shrink-0 ${
                  mobileActionsOpen
                    ? 'bg-teal-600/25 border-teal-400/50 text-teal-200'
                    : 'bg-slate-800 border-slate-700 text-slate-300'
                }`}
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-300 shrink-0"
                aria-label="Close Process Specification Manager"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Mobile Collapsible Quick Actions Row */}
          {mobileActionsOpen && (
            <div className="sm:hidden mt-2 pt-2 border-t border-slate-800/80 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  handleAutoGenerateFromFlow();
                  setMobileActionsOpen(false);
                }}
                disabled={totalFlowStepsCount === 0}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-sky-300 text-[11px] font-medium disabled:opacity-40 whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Pull from Flow</span>
              </button>
              {SPEC_PRESET_PACKS.map((pack) => (
                <button
                  key={`m_pack_${pack.id}`}
                  type="button"
                  onClick={() => {
                    handleApplyPresetPack(pack.id);
                    setMobileActionsOpen(false);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-200 text-[11px] whitespace-nowrap"
                >
                  <Layers className="w-3.5 h-3.5 text-indigo-400" />
                  <span>{pack.label.replace(' Pack', '')}</span>
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  handleExportSpecsCsv();
                  setMobileActionsOpen(false);
                }}
                disabled={specs.length === 0}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-emerald-300 text-[11px] font-medium disabled:opacity-40 whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            </div>
          )}
        </div>

        {/* Summary & Filter Toolbar */}
        <div className="px-2.5 sm:px-5 py-1.5 sm:py-2.5 bg-slate-900/95 border-b border-slate-800 space-y-1.5 sm:space-y-2 shrink-0">
          {/* Mobile Single-Row Search + Filters Button */}
          <div className="flex sm:hidden items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search specs, steps..."
                className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-teal-400"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setMobileFiltersOpen((v) => !v)}
              aria-expanded={mobileFiltersOpen}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 ${
                mobileFiltersOpen || activeFilterCount > 0 || bulkEditOpen
                  ? 'bg-teal-600/20 border-teal-500/50 text-teal-200'
                  : 'bg-slate-800 border-slate-700 text-slate-200'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Filters</span>
              {activeFilterCount > 0 && (
                <span className="px-1 rounded bg-teal-500 text-slate-950 font-mono text-[10px] font-bold">
                  {activeFilterCount}
                </span>
              )}
            </button>
            {hasActiveFilters && !mobileFiltersOpen && (
              <button
                type="button"
                onClick={() => {
                  setFlowFilter('all');
                  setSearchQuery('');
                  setCategoryFilter('all');
                  setStatusFilter('all');
                }}
                className="p-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-300 shrink-0"
                aria-label="Reset filters"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Mobile Collapsible Filter Drawer */}
          {mobileFiltersOpen && (
            <div className="sm:hidden pt-1.5 border-t border-slate-800/80 space-y-2">
              {/* Flow Scope (multi-substrate) */}
              {hasMultipleFlows && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  <button
                    type="button"
                    onClick={() => setFlowFilter('all')}
                    className={`px-2 py-1 rounded-lg border text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                      effectiveFlowFilter === 'all'
                        ? 'bg-teal-600 border-teal-500 text-white'
                        : 'bg-slate-950 border-slate-800 text-slate-300'
                    }`}
                  >
                    All ({specs.length})
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setFlowFilter(
                        effectiveFlowFilter === '__project__' ? 'all' : '__project__'
                      )
                    }
                    className={`px-2 py-1 rounded-lg border text-[11px] font-medium whitespace-nowrap shrink-0 ${
                      effectiveFlowFilter === '__project__'
                        ? 'bg-teal-600 border-teal-500 text-white'
                        : 'bg-slate-950 border-slate-800 text-slate-300'
                    }`}
                  >
                    Project ({flowSpecCounts.projectGeneralCount})
                  </button>
                  {flowEntries.map((entry) => {
                    const count = flowSpecCounts.bySubId.get(entry.substrateId) || 0;
                    const isSelected = effectiveFlowFilter === entry.substrateId;
                    return (
                      <button
                        key={`m_fl_${entry.substrateId}`}
                        type="button"
                        onClick={() =>
                          setFlowFilter(isSelected ? 'all' : entry.substrateId)
                        }
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium whitespace-nowrap shrink-0 ${
                          isSelected
                            ? 'bg-teal-600 border-teal-500 text-white'
                            : 'bg-slate-950 border-slate-800 text-slate-200'
                        }`}
                      >
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: entry.color }}
                        />
                        <span>W{entry.seqNum}</span>
                        <span className="font-mono text-[10px] opacity-80">({count})</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Status segmented bar */}
              <div className="flex items-center gap-1 overflow-x-auto bg-slate-950 border border-slate-800 rounded-lg p-0.5 text-[11px]">
                {(
                  [
                    { id: 'all', label: `All (${summaryStats.total})` },
                    { id: 'enabled', label: `Active (${summaryStats.activeCount})` },
                    {
                      id: 'disabled',
                      label: `Off (${summaryStats.total - summaryStats.activeCount})`,
                    },
                    { id: 'alerts', label: `Alerts (${summaryStats.alertCount})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={`m_st_${tab.id}`}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`flex-1 px-2 py-1 rounded-md font-medium whitespace-nowrap transition-colors ${
                      statusFilter === tab.id
                        ? tab.id === 'alerts' && summaryStats.alertCount > 0
                          ? 'bg-rose-600 text-white'
                          : 'bg-teal-600 text-white'
                        : 'text-slate-400'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Category select */}
              <select
                value={categoryFilter}
                onChange={(e) =>
                  setCategoryFilter(e.target.value as ProcessSpecCategory | 'all')
                }
                className="w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-200 focus:outline-none"
              >
                <option value="all">All Categories</option>
                {SPEC_CATEGORIES.map((cat) => {
                  const count = categoryCounts.get(cat.id) || 0;
                  return (
                    <option key={`m_cat_${cat.id}`} value={cat.id}>
                      {cat.shortLabel} {count > 0 ? `(${count})` : ''}
                    </option>
                  );
                })}
              </select>

              {/* View / Group / Bulk controls */}
              <div className="flex items-center justify-between gap-1.5 flex-wrap">
                <div className="flex items-center bg-slate-950 border border-slate-800 rounded-lg p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setMobileViewMode('cards')}
                    className={`px-2 py-1 rounded-md font-medium ${
                      mobileViewMode === 'cards'
                        ? 'bg-teal-600 text-white'
                        : 'text-slate-400'
                    }`}
                  >
                    Cards
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileViewMode('table')}
                    className={`px-2 py-1 rounded-md font-medium ${
                      mobileViewMode === 'table'
                        ? 'bg-teal-600 text-white'
                        : 'text-slate-400'
                    }`}
                  >
                    Table
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setGroupMode((v) =>
                        v === 'none'
                          ? 'category'
                          : v === 'category' && hasMultipleFlows
                          ? 'flow'
                          : 'none'
                      )
                    }
                    className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-[11px] font-medium ${
                      groupMode !== 'none'
                        ? 'bg-teal-600/20 border-teal-500/50 text-teal-200'
                        : 'bg-slate-800 border-slate-700 text-slate-300'
                    }`}
                  >
                    <FolderKanban className="w-3.5 h-3.5" />
                    <span>
                      {groupMode === 'none'
                        ? 'Group'
                        : groupMode === 'category'
                        ? 'By Cat.'
                        : 'By Wafer'}
                    </span>
                  </button>
                  {specs.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (bulkEditOpen) {
                          setBulkEditOpen(false);
                          setBulkDeleteConfirm(false);
                        } else {
                          setBulkEditOpen(true);
                        }
                      }}
                      className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-[11px] font-semibold ${
                        bulkEditOpen || effectiveSelectedSpecIds.size > 0
                          ? 'bg-teal-600/25 border-teal-400/60 text-teal-100'
                          : 'bg-slate-800 border-slate-700 text-slate-200'
                      }`}
                    >
                      <CheckSquare className="w-3.5 h-3.5" />
                      <span>Bulk</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Desktop Project Flow Filter Strip (multi-substrate) */}
          {hasMultipleFlows && (
            <div className="hidden sm:flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 shrink-0 mr-1">
                Flow Scope:
              </span>
              <button
                type="button"
                onClick={() => setFlowFilter('all')}
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold whitespace-nowrap transition-colors ${
                  effectiveFlowFilter === 'all'
                    ? 'bg-teal-600 border-teal-500 text-white shadow-sm'
                    : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600'
                }`}
              >
                All Flows ({specs.length})
              </button>
              <button
                type="button"
                onClick={() =>
                  setFlowFilter(
                    effectiveFlowFilter === '__project__' ? 'all' : '__project__'
                  )
                }
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium whitespace-nowrap transition-colors ${
                  effectiveFlowFilter === '__project__'
                    ? 'bg-teal-600 border-teal-500 text-white shadow-sm'
                    : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600'
                }`}
              >
                Project-Level ({flowSpecCounts.projectGeneralCount})
              </button>
              {flowEntries.map((entry) => {
                const count = flowSpecCounts.bySubId.get(entry.substrateId) || 0;
                const isSelected = effectiveFlowFilter === entry.substrateId;
                return (
                  <button
                    key={entry.substrateId}
                    type="button"
                    onClick={() =>
                      setFlowFilter(isSelected ? 'all' : entry.substrateId)
                    }
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium whitespace-nowrap transition-colors ${
                      isSelected
                        ? 'bg-teal-600 border-teal-500 text-white shadow-sm'
                        : 'bg-slate-950 border-slate-800 text-slate-200 hover:border-slate-600'
                    }`}
                    title={`${entry.name} (${entry.roleLabel})`}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: entry.color }}
                    />
                    <span className="font-mono text-[10px] opacity-80">
                      W{entry.seqNum}
                    </span>
                    <span className="truncate max-w-[140px]">{entry.name}</span>
                    {entry.isActive && (
                      <span
                        className={`px-1 rounded text-[9px] font-mono uppercase ${
                          isSelected
                            ? 'bg-white/20 text-white'
                            : 'bg-sky-500/20 text-sky-300'
                        }`}
                      >
                        Active
                      </span>
                    )}
                    <span className="font-mono text-[10px] opacity-80">({count})</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Desktop Search, Status, Group & Bulk row */}
          <div className="hidden sm:flex flex-wrap items-center justify-between gap-2">
            {/* Search & Status Filters */}
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
              <div className="relative flex-1 max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search specs, wafers, categories, steps..."
                  className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-teal-400"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              <div className="flex items-center bg-slate-950 border border-slate-800 rounded-lg p-0.5 text-[11px]">
                {(
                  [
                    { id: 'all', label: `All (${summaryStats.total})` },
                    { id: 'enabled', label: `Active (${summaryStats.activeCount})` },
                    {
                      id: 'disabled',
                      label: `Off (${summaryStats.total - summaryStats.activeCount})`,
                    },
                    { id: 'alerts', label: `Alerts (${summaryStats.alertCount})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`px-2 py-1 rounded-md font-medium transition-colors ${
                      statusFilter === tab.id
                        ? tab.id === 'alerts' && summaryStats.alertCount > 0
                          ? 'bg-rose-600 text-white'
                          : 'bg-teal-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Grouping Toggle & Quick Metrics */}
            <div className="flex items-center gap-2 text-[11px]">
              <span className="hidden md:inline text-slate-400 font-mono">
                {summaryStats.categoryCount} {summaryStats.categoryCount === 1 ? 'category' : 'categories'} · {summaryStats.linkedCount} step-linked
              </span>
              {hasMultipleFlows ? (
                <div className="inline-flex items-center bg-slate-950 border border-slate-800 rounded-lg p-0.5 text-[11px]">
                  <span className="px-2 text-slate-500 flex items-center gap-1">
                    <FolderKanban className="w-3 h-3" />
                    <span className="hidden sm:inline">Group:</span>
                  </span>
                  {(
                    [
                      { id: 'none', label: 'Flat' },
                      { id: 'flow', label: 'Wafer' },
                      { id: 'category', label: 'Category' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setGroupMode(opt.id)}
                      className={`px-2 py-1 rounded-md font-medium transition-colors ${
                        groupMode === opt.id
                          ? 'bg-teal-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    setGroupMode((v) => (v === 'category' ? 'none' : 'category'))
                  }
                  aria-pressed={groupMode === 'category'}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                    groupMode === 'category'
                      ? 'bg-teal-600/20 border-teal-500/50 text-teal-200'
                      : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
                  }`}
                >
                  <FolderKanban className="w-3.5 h-3.5" />
                  <span>Group by Category</span>
                </button>
              )}
              {specs.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (bulkEditOpen) {
                      setBulkEditOpen(false);
                      setBulkDeleteConfirm(false);
                    } else {
                      setBulkEditOpen(true);
                    }
                  }}
                  aria-pressed={bulkEditOpen || effectiveSelectedSpecIds.size > 0}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${
                    bulkEditOpen || effectiveSelectedSpecIds.size > 0
                      ? 'bg-teal-600/25 border-teal-400/60 text-teal-100'
                      : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                  }`}
                  title="Select multiple specifications to bulk enable, disable, update category/unit, sync, duplicate, or delete"
                >
                  <CheckSquare className="w-3.5 h-3.5" />
                  <span>
                    Bulk Edit
                    {effectiveSelectedSpecIds.size > 0
                      ? ` (${effectiveSelectedSpecIds.size})`
                      : ''}
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Desktop Category Filter Strip */}
          <div className="hidden sm:flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={`px-2 py-0.5 rounded-md border text-[10.5px] font-medium whitespace-nowrap transition-colors ${
                categoryFilter === 'all'
                  ? 'bg-teal-600 border-teal-500 text-white'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              All Categories
            </button>
            {SPEC_CATEGORIES.map((cat) => {
              const count = categoryCounts.get(cat.id) || 0;
              const isSelected = categoryFilter === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() =>
                    setCategoryFilter(isSelected ? 'all' : cat.id)
                  }
                  className={`px-2 py-0.5 rounded-md border text-[10.5px] font-medium whitespace-nowrap transition-colors flex items-center gap-1 ${
                    isSelected
                      ? 'bg-teal-600 border-teal-500 text-white'
                      : count > 0
                      ? 'bg-slate-950 border-slate-700 text-slate-200 hover:border-slate-500'
                      : 'bg-slate-950/60 border-slate-800/80 text-slate-500 hover:text-slate-300'
                  }`}
                >
                  <span>{cat.shortLabel}</span>
                  {count > 0 && (
                    <span className="font-mono text-[9.5px] opacity-80">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Bulk Edit Action Bar */}
        {specs.length > 0 &&
          (bulkEditOpen || effectiveSelectedSpecIds.size > 0) && (
            <div className="px-3 sm:px-5 py-1.5 sm:py-2 border-b border-teal-500/35 bg-teal-950/30 flex flex-nowrap overflow-x-auto sm:flex-wrap items-center justify-between gap-1.5 sm:gap-2 shrink-0 text-xs">
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-teal-600/25 border border-teal-400/50 text-teal-100 font-semibold whitespace-nowrap">
                  <CheckSquare className="w-3.5 h-3.5 text-teal-300" />
                  <span>
                    {effectiveSelectedSpecIds.size > 0
                      ? `${effectiveSelectedSpecIds.size} sel`
                      : 'Bulk Edit'}
                  </span>
                </span>
                {effectiveSelectedSpecIds.size === 0 && (
                  <span className="hidden sm:inline text-[11px] text-slate-300">
                    Check specs below (Shift+Click for range) or select all visible.
                  </span>
                )}
                {filteredSpecs.length > 0 && !allFilteredSpecsSelected && (
                  <button
                    type="button"
                    onClick={() => {
                      setBulkDeleteConfirm(false);
                      setSelectedSpecIds((prev) => {
                        const next = new Set(
                          Array.from(prev).filter((id) => validSpecIdSet.has(id))
                        );
                        filteredSpecs.forEach((s) => next.add(s.id));
                        return next;
                      });
                    }}
                    className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-sky-300 font-medium transition-colors whitespace-nowrap shrink-0"
                  >
                    All ({filteredSpecs.length})
                  </button>
                )}
                {effectiveSelectedSpecIds.size > 0 && (
                  <button
                    type="button"
                    onClick={clearSpecSelection}
                    className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-slate-300 transition-colors whitespace-nowrap shrink-0"
                  >
                    Clear
                  </button>
                )}
              </div>

              {effectiveSelectedSpecIds.size > 0 && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleBulkToggleSpecsEnabled(true)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-200 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0"
                    title="Enable all selected specifications"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Enable</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleBulkToggleSpecsEnabled(false)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0"
                    title="Disable all selected specifications"
                  >
                    <EyeOff className="w-3.5 h-3.5" />
                    <span>Disable</span>
                  </button>

                  <select
                    value=""
                    onChange={(e) => {
                      if (!e.target.value) return;
                      handleBulkSetSpecCategory(
                        e.target.value as ProcessSpecCategory
                      );
                    }}
                    className="px-2 py-1 rounded-md bg-slate-900 border border-slate-700 text-[11px] text-slate-200 focus:outline-none cursor-pointer max-w-[160px] shrink-0"
                    title="Set category for all selected specifications"
                  >
                    <option value="">Set Category...</option>
                    {SPEC_CATEGORIES.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.shortLabel}
                      </option>
                    ))}
                  </select>

                  <select
                    value=""
                    onChange={(e) => {
                      if (!e.target.value) return;
                      handleBulkSetSpecUnit(e.target.value);
                    }}
                    className="px-2 py-1 rounded-md bg-slate-900 border border-slate-700 text-[11px] text-slate-200 focus:outline-none cursor-pointer shrink-0"
                    title="Set unit for all selected specifications"
                  >
                    <option value="">Set Unit...</option>
                    {SPEC_UNITS.map((u) => (
                      <option key={u} value={u}>
                        Unit: {u}
                      </option>
                    ))}
                  </select>

                  {hasMultipleFlows && (
                    <select
                      value=""
                      onChange={(e) => {
                        if (!e.target.value) return;
                        handleBulkSetSpecSubstrate(e.target.value);
                      }}
                      className="px-2 py-1 rounded-md bg-slate-900 border border-slate-700 text-[11px] text-slate-200 focus:outline-none cursor-pointer max-w-[180px] shrink-0"
                      title="Assign selected specifications to a wafer flow or project scope"
                    >
                      <option value="">Set Wafer Scope...</option>
                      <option value="__project__">Project-level (All Wafers)</option>
                      {flowEntries.map((entry) => (
                        <option key={entry.substrateId} value={entry.substrateId}>
                          W{entry.seqNum} · {entry.name}
                        </option>
                      ))}
                    </select>
                  )}

                  {syncableSelectedCount > 0 && (
                    <button
                      type="button"
                      onClick={handleBulkSyncFromSteps}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-200 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0"
                      title="Pull nominal target and default ±tolerance from linked process steps"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Sync ({syncableSelectedCount})</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleBulkDuplicateSpecs}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0"
                    title="Duplicate all selected specifications"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Duplicate</span>
                  </button>

                  {bulkDeleteConfirm ? (
                    <div className="inline-flex items-center gap-1 pl-1 shrink-0">
                      <button
                        type="button"
                        onClick={handleBulkDeleteSpecs}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold shadow-sm transition-colors whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Confirm ({effectiveSelectedSpecIds.size})</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setBulkDeleteConfirm(false)}
                        className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-[11px] whitespace-nowrap"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setBulkDeleteConfirm(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/45 text-rose-200 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0"
                      title="Delete all selected specifications"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete ({effectiveSelectedSpecIds.size})</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

        {/* Specifications Table / Mobile Card Body */}
        <div className="flex-1 overflow-auto overscroll-contain bg-slate-950/40">
          {specs.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center p-6 sm:p-8 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-teal-500/10 border border-teal-500/30 flex items-center justify-center text-teal-400">
                <Target className="w-6 h-6" />
              </div>
              <div className="space-y-1 max-w-md">
                <h3 className="text-sm font-bold text-slate-50">
                  No Process Specifications Defined Yet
                </h3>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Add project-level process control limits (LSL, Target, USL) across any wafer or step such as Film Thickness, Etch Depth, Critical Dimension, Overlay, Uniformity, or custom metrics.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => handleAddSpec('film-thickness')}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold shadow-lg transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add First Specification</span>
                </button>
                {totalFlowStepsCount > 0 && (
                  <button
                    type="button"
                    onClick={handleAutoGenerateFromFlow}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 text-xs font-medium transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>
                      {hasMultipleFlows
                        ? 'Auto-Generate from All Flows'
                        : 'Auto-Generate from Flow Steps'}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleApplyPresetPack('cmos-feol')}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium transition-colors"
                >
                  <Layers className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Load CMOS Starter Specs</span>
                </button>
              </div>
            </div>
          ) : filteredSpecs.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <div className="text-xs font-semibold text-slate-300">
                No specifications match the active filters
              </div>
              <button
                type="button"
                onClick={() => {
                  setFlowFilter('all');
                  setSearchQuery('');
                  setCategoryFilter('all');
                  setStatusFilter('all');
                }}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-teal-300 text-xs font-medium"
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <>
              {/* Mobile Card List (zero horizontal scrolling) */}
              {mobileViewMode === 'cards' && (
                <div className="sm:hidden p-2.5 space-y-2.5">
                  {groupedSpecs.map((group) => {
                    const groupIds = group.items.map((s) => s.id);
                    const allGroupSelected =
                      groupIds.length > 0 &&
                      groupIds.every((id) => effectiveSelectedSpecIds.has(id));
                    return (
                      <div key={`m_grp_${group.key}`} className="space-y-2">
                        {groupMode !== 'none' && (
                          <div className="flex items-center gap-2 px-1">
                            {(bulkEditOpen || effectiveSelectedSpecIds.size > 0) && (
                              <input
                                type="checkbox"
                                checked={allGroupSelected}
                                onChange={() => handleToggleGroupSpecs(groupIds)}
                                className="rounded border-slate-600 bg-slate-950 text-teal-500"
                              />
                            )}
                            <span
                              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[10px] font-mono font-semibold ${group.badgeClass}`}
                            >
                              {group.accentColor && (
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: group.accentColor }}
                                />
                              )}
                              <span>{group.label}</span>
                            </span>
                            <span className="text-[10px] font-mono text-slate-400">
                              {group.items.length}
                            </span>
                          </div>
                        )}
                        {group.items.map((spec) => renderMobileSpecCard(spec))}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Desktop Table (and optional mobile Table mode) */}
              <table
                className={`${
                  mobileViewMode === 'cards' ? 'hidden sm:table' : 'table'
                } w-full min-w-[1180px] border-collapse text-left`}
              >
                <thead className="sticky top-0 z-10 bg-slate-900/95 backdrop-blur-sm border-b border-slate-800 text-[10.5px] font-mono uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="px-2 py-2 text-center w-9">
                      <input
                        type="checkbox"
                        checked={allFilteredSpecsSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = someFilteredSpecsSelected;
                        }}
                        onChange={handleToggleAllFilteredSpecs}
                        aria-label="Select all visible specifications"
                        title="Select / deselect all visible specifications"
                        className="rounded border-slate-600 bg-slate-950 text-teal-500 focus:ring-0 cursor-pointer"
                      />
                    </th>
                    <th className="px-2.5 py-2 w-16"># / On</th>
                    <th className="px-2.5 py-2">Specification / Metrology / Notes</th>
                    <th className="px-2.5 py-2">Category</th>
                    <th className="px-2.5 py-2">
                      {hasMultipleFlows ? 'Linked Flow / Step' : 'Linked Step'}
                    </th>
                    <th className="px-2 py-2 text-right min-w-[116px]">LSL</th>
                    <th className="px-2 py-2 text-right text-teal-300 min-w-[120px]">Target</th>
                    <th className="px-2 py-2 text-right min-w-[116px]">USL</th>
                    <th className="px-2 py-2 min-w-[110px]">Unit</th>
                    <th className="px-2.5 py-2">Spec Window</th>
                    <th className="px-2 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {groupedSpecs.map((group) => {
                    const groupIds = group.items.map((s) => s.id);
                    const allGroupSelected =
                      groupIds.length > 0 &&
                      groupIds.every((id) => effectiveSelectedSpecIds.has(id));
                    const someGroupSelected =
                      groupIds.some((id) => effectiveSelectedSpecIds.has(id)) &&
                      !allGroupSelected;

                    return (
                      <React.Fragment key={group.key}>
                        {groupMode !== 'none' && (
                          <tr className="bg-slate-900/80 border-b border-slate-800">
                            <td colSpan={11} className="px-2 py-1.5">
                              <div className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={allGroupSelected}
                                  ref={(el) => {
                                    if (el) el.indeterminate = someGroupSelected;
                                  }}
                                  onChange={() => handleToggleGroupSpecs(groupIds)}
                                  aria-label={`Select all specifications in ${group.label}`}
                                  title={`Select / deselect all specifications in ${group.label}`}
                                  className="rounded border-slate-600 bg-slate-950 text-teal-500 focus:ring-0 cursor-pointer ml-1.5 mr-0.5"
                                />
                                <span
                                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[10px] font-mono font-semibold ${group.badgeClass}`}
                                >
                                  {group.accentColor && (
                                    <span
                                      className="w-2 h-2 rounded-full shrink-0"
                                      style={{ backgroundColor: group.accentColor }}
                                    />
                                  )}
                                  <span>{group.label}</span>
                                </span>
                                <span className="text-[10.5px] font-mono text-slate-400">
                                  {group.items.length}{' '}
                                  {group.items.length === 1 ? 'spec' : 'specs'}
                                </span>
                              </div>
                            </td>
                          </tr>
                        )}
                        {group.items.map((spec) => renderSpecRow(spec))}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-3 sm:px-5 py-2 sm:py-2.5 bg-slate-950/90 border-t border-slate-800 flex items-center justify-between gap-2 text-[11px] text-slate-400 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="sm:hidden font-mono text-[10.5px] text-slate-400 truncate">
              {filteredSpecs.length === specs.length
                ? `${specs.length} ${specs.length === 1 ? 'spec' : 'specs'}`
                : `${filteredSpecs.length} of ${specs.length}`}
            </span>
            <span className="hidden sm:inline">
              Leave <strong className="text-slate-300">LSL</strong> or{' '}
              <strong className="text-slate-300">USL</strong> blank for one-sided specifications (e.g. max roughness or min selectivity).
            </span>
            <span className="hidden md:inline text-slate-600">|</span>
            <span className="hidden md:inline">
              Saved at project level with your JSON.
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-semibold text-xs transition-colors shrink-0"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
