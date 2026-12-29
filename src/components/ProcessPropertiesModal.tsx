/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  ProcessFlow,
  ProcessBlock,
  ProcessStep,
  ProcessStepType,
  ProcessSide,
  ProjectSubstrate,
  DesignVariable,
  PhotomaskLevel,
  SubstrateLayer,
  EtchRecipe,
  CleanroomTool,
  VariableUnit,
  DepositionConfig,
  LithographyConfig,
  EtchConfig,
  StripConfig,
  CmpConfig,
  AnnealConfig,
  BondingConfig,
  DicingConfig,
  TapeFrameConfig,
  ToolRecipe,
  SimulationProjectContext,
} from '../types/microfab';
import {
  buildTimelineItems,
  insertStepIntoTimeline,
  insertStepAfterIndex,
  deleteStepFromTimeline,
  toggleBlockCollapsed,
  assignStepToBlock,
  TimelineItem,
} from '../lib/blockUtils';
import {
  attachNewMaskToLithoStep,
  assignMaskToStep,
  formatMaskLevelTag,
} from '../lib/maskUtils';
import {
  getActiveStepVariant,
  switchStepVariant,
  detachVariantsForDuplicatedStep,
  syncActiveVariantSnapshot,
} from '../lib/variantUtils';
import {
  getEtchRateNmMin,
  formatEtchRate,
  formatDurationCompact,
} from '../lib/etchRates';
import {
  getToolsForStep,
  buildToolRecipeFromTool,
  getMechanismLabel,
  SUB_MECHANISM_OPTIONS,
} from '../lib/toolLibrary';
import { getDefaultStepTitle, getStripActionTitle } from '../lib/stepDefaults';
import {
  resolveResistMaterialId,
  filterPhotoresistsByTone,
  getDefaultResistThicknessNm,
  getMaterialById,
} from '../lib/materials';
import { resolveFlowParameters } from '../lib/variableUtils';
import { getSubstrateRoleLabel } from '../lib/projectUtils';
import {
  isWetEtchType,
  isBothSidesDepositionMethod,
} from '../lib/waferEdgeSimulator';
import {
  ThicknessUnit,
  formatThickness,
  formatCleanDecimal,
} from '../lib/units';
import {
  ParametricThicknessInput,
  ParamBindingBadge,
  ParamBindingPanel,
} from './ParamBindingControl';
import { SUBSTRATE_PRESETS } from './SubstrateEditor';
import {
  X,
  Table2,
  Search,
  Eye,
  EyeOff,
  Copy,
  Trash2,
  ArrowUpRight,
  ArrowUp,
  ArrowDown,
  Plus,
  Layers,
  Wrench,
  Sliders,
  Variable,
  FileSpreadsheet,
  CornerDownRight,
  GitBranch,
  Scan,
  RotateCcw,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ChevronsDownUp,
  ChevronsUpDown,
  CheckSquare,
  SlidersHorizontal,
  MoreHorizontal,
  Pencil,
} from 'lucide-react';

interface ProcessPropertiesModalProps {
  flow: ProcessFlow;
  projectSubstrates?: ProjectSubstrate[];
  activeSubstrateId?: string;
  thicknessUnit: ThicknessUnit;
  onChangeThicknessUnit: (unit: ThicknessUnit) => void;
  activeStepIndex: number;
  allEtchRecipes: EtchRecipe[];
  allTools: CleanroomTool[];
  onUpdateFlow: (updated: ProcessFlow) => void;
  onUpdateSubstrateFlow?: (substrateId: string, updated: ProcessFlow) => void;
  onBatchUpdateSubstrateFlows?: (
    updates: { substrateId: string; flow: ProcessFlow }[]
  ) => void;
  onUpdateStepAtIndex: (stepIndex: number, updatedStep: ProcessStep) => void;
  onUpdateSubstrateStepAtIndex?: (
    substrateId: string,
    stepIndex: number,
    updatedStep: ProcessStep
  ) => void;
  onCreateVariable?: (
    name: string,
    value: number,
    unit: VariableUnit,
    description?: string
  ) => void;
  onSelectStepIndex: (stepIndex: number) => void;
  onSelectSubstrate?: (substrateId: string) => void;
  onSelectSubstrateStep?: (substrateId: string, stepIndex: number) => void;
  onOpenMaterialsModal: () => void;
  onOpenVariablesModal: () => void;
  onOpenMaskLevelsModal: (maskId?: string) => void;
  onExportCsv: () => void;
  onClose: () => void;
  projectContext?: SimulationProjectContext;
  defaultPositiveResistId?: string;
  defaultNegativeResistId?: string;
  defaultResistThicknessesNm?: Record<string, number>;
}

type PropertiesTab = 'process' | 'tools' | 'substrate';
type StatusFilter = 'all' | 'enabled' | 'disabled' | 'bound';

interface FlowEntry {
  substrateId: string;
  seqNum: number;
  name: string;
  roleLabel: string;
  color: string;
  isActive: boolean;
  flow: ProcessFlow;
  blocks: ProcessBlock[];
  variables: DesignVariable[];
  masks: PhotomaskLevel[];
  subLayers: SubstrateLayer[];
  totalSubThickness: number;
  timelineItems: TimelineItem[];
}

const FLOW_FALLBACK_COLORS = [
  '#0284c7',
  '#10b981',
  '#8b5cf6',
  '#f59e0b',
  '#ec4899',
  '#06b6d4',
];

interface BufferedNumberCellProps {
  value: number;
  onChange: (val: number) => void;
  min?: number;
  max?: number;
  step?: number;
  decimals?: number;
  suffix?: string;
  disabled?: boolean;
  className?: string;
  title?: string;
}

const BufferedNumberCell: React.FC<BufferedNumberCellProps> = ({
  value,
  onChange,
  min,
  max,
  step = 1,
  decimals = 2,
  suffix,
  disabled = false,
  className = '',
  title,
}) => {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(() => formatCleanDecimal(value, decimals));

  useEffect(() => {
    if (!focused) {
      setDraft(formatCleanDecimal(value, decimals));
    }
  }, [value, decimals, focused]);

  const commit = (raw: string) => {
    const parsed = parseFloat(raw.trim());
    if (!Number.isFinite(parsed)) {
      setDraft(formatCleanDecimal(value, decimals));
      return;
    }
    let next = parsed;
    if (min !== undefined) next = Math.max(min, next);
    if (max !== undefined) next = Math.min(max, next);
    onChange(next);
    setDraft(formatCleanDecimal(next, decimals));
  };

  return (
    <div className={`inline-flex items-center gap-0.5 ${className}`}>
      <input
        type="number"
        step={step}
        min={min}
        max={max}
        disabled={disabled}
        value={focused ? draft : formatCleanDecimal(value, decimals)}
        title={title}
        onFocus={(e) => {
          setFocused(true);
          setDraft(formatCleanDecimal(value, decimals));
          e.currentTarget.select();
        }}
        onChange={(e) => {
          setDraft(e.target.value);
          const parsed = parseFloat(e.target.value);
          if (Number.isFinite(parsed)) {
            let next = parsed;
            if (min !== undefined) next = Math.max(min, next);
            if (max !== undefined) next = Math.min(max, next);
            if (next === parsed) {
              onChange(next);
            }
          }
        }}
        onBlur={() => {
          setFocused(false);
          commit(draft);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            commit(draft);
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            setDraft(formatCleanDecimal(value, decimals));
            setFocused(false);
            e.currentTarget.blur();
          }
        }}
        className="w-full min-w-0 px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700/80 focus:border-sky-500 text-[11px] font-mono text-slate-100 tabular-nums focus:outline-none disabled:opacity-50"
      />
      {suffix && (
        <span className="text-[10px] text-slate-500 font-mono shrink-0">{suffix}</span>
      )}
    </div>
  );
};

const STEP_TYPE_BADGES: Record<
  ProcessStepType,
  { label: string; cls: string }
> = {
  deposition: {
    label: 'Deposition',
    cls: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
  },
  lithography: {
    label: 'Lithography',
    cls: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
  },
  etch: {
    label: 'Etch',
    cls: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
  },
  strip: {
    label: 'Strip',
    cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
  },
  liftoff: {
    label: 'Lift-off',
    cls: 'bg-teal-500/15 text-teal-300 border-teal-500/35',
  },
  cmp: {
    label: 'CMP / Grind',
    cls: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35',
  },
  bonding: {
    label: 'Bonding',
    cls: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/35',
  },
  dicing: {
    label: 'Dicing',
    cls: 'bg-orange-500/15 text-orange-300 border-orange-500/35',
  },
  'tape-frame': {
    label: 'Tape & Frame',
    cls: 'bg-blue-500/15 text-blue-300 border-blue-500/35',
  },
  'edge-trim': {
    label: 'Edge Trim',
    cls: 'bg-lime-500/15 text-lime-300 border-lime-500/35',
  },
  anneal: {
    label: 'Anneal',
    cls: 'bg-purple-500/15 text-purple-300 border-purple-500/35',
  },
  substrate: {
    label: 'Substrate',
    cls: 'bg-slate-700/60 text-slate-200 border-slate-600',
  },
};

const QUICK_ADD_TYPES: ProcessStepType[] = [
  'deposition',
  'lithography',
  'etch',
  'strip',
  'liftoff',
  'cmp',
  'bonding',
  'dicing',
  'tape-frame',
  'edge-trim',
  'anneal',
];

function createDefaultStep(
  type: ProcessStepType,
  waferWidth: number,
  defaultPositiveResistId?: string,
  defaultResistThicknessesNm?: Record<string, number>
): ProcessStep {
  const id = `step_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
  switch (type) {
    case 'deposition':
      return {
        id,
        title: getDefaultStepTitle('deposition'),
        type: 'deposition',
        enabled: true,
        materialId: 'mat_sio2_thermal',
        thickness: 200,
        deposition: {
          method: 'PECVD',
          depositionType: 'conformal',
          thickness: 200,
        },
      };
    case 'lithography': {
      const resistMatId = defaultPositiveResistId || 'mat_pr_pos';
      return {
        id,
        title: getDefaultStepTitle('lithography'),
        type: 'lithography',
        enabled: true,
        lithography: {
          resistMaterialId: resistMatId,
          resistThickness: getDefaultResistThicknessNm(
            resistMatId,
            defaultResistThicknessesNm
          ),
          polarity: 'positive',
          windows: [
            {
              id: `w_${Date.now()}`,
              xStart: Math.round(waferWidth * 0.35),
              xEnd: Math.round(waferWidth * 0.65),
            },
          ],
          sidewallAngle: 90,
          exposureMethod: 'UV Contact (365nm)',
        },
      };
    }
    case 'etch':
      return {
        id,
        title: getDefaultStepTitle('etch'),
        type: 'etch',
        enabled: true,
        thickness: 200,
        etch: {
          etchType: 'rie',
          depth: 200,
          targetMaterialId: 'all',
          isotropy: 0.05,
          sidewallAngle: 90,
        },
      };
    case 'strip':
      return {
        id,
        title: getDefaultStepTitle('strip'),
        type: 'strip',
        enabled: true,
        strip: {
          stripType: 'resist-strip',
          solvent: 'O₂ Plasma Ashing',
        },
      };
    case 'liftoff':
      return {
        id,
        title: getDefaultStepTitle('liftoff'),
        type: 'liftoff',
        enabled: true,
        strip: {
          stripType: 'metal-liftoff',
          solvent: 'Acetone / NMP Ultrasonic',
        },
      };
    case 'cmp':
      return {
        id,
        title: getDefaultStepTitle('cmp'),
        type: 'cmp',
        enabled: true,
        cmp: {
          operation: 'cmp',
          mode: 'polish-depth',
          depth: 250,
          dishing: 0,
          erosion: 0,
        },
      };
    case 'bonding':
      return {
        id,
        title: getDefaultStepTitle('bonding'),
        type: 'bonding',
        side: 'front',
        enabled: true,
        bonding: {
          sourceType: 'custom-substrate',
          bondingMethod: 'fusion',
          incomingFace: 'front',
          customLayers: [
            {
              id: `bond_layer_${Date.now()}`,
              name: 'Cap Wafer (Silicon <100>)',
              materialId: 'mat_si_sub',
              thickness: 2500,
            },
          ],
        },
      };
    case 'dicing':
      return {
        id,
        title: getDefaultStepTitle('dicing'),
        type: 'dicing',
        side: 'front',
        enabled: true,
        dicing: {
          method: 'blade',
          cutMode: 'through-wafer',
          kerfWidth: 400,
          cutDepth: 1500,
          sidewallAngle: 90,
          tapeOvercut: 120,
          streets: [
            {
              id: `street_${Date.now()}`,
              xCenter: Math.round(waferWidth * 0.5),
            },
          ],
        },
      };
    case 'tape-frame':
      return {
        id,
        title: getDefaultStepTitle('tape-frame'),
        type: 'tape-frame',
        side: 'back',
        enabled: true,
        tapeFrame: {
          action: 'mount',
          tapeMaterialId: 'mat_dicing_tape',
          thickness: 600,
          conformality: 'flat',
          showFrame: true,
        },
      };
    case 'anneal':
      return {
        id,
        title: getDefaultStepTitle('anneal'),
        type: 'anneal',
        side: 'front',
        enabled: true,
        anneal: {
          mode: 'anneal',
          method: 'furnace',
          temperatureC: 950,
          durationMin: 30,
          ambient: 'N₂',
          targetMaterialId: 'all',
          shrinkagePercent: 0,
          diffusionDepth: 300,
          lateralFactor: 0.8,
          dopantMaterialId: 'mat_si_n',
          maskedByOtherLayers: true,
          reflowStrength: 60,
          conserveVolume: true,
        },
      };
    case 'edge-trim':
      return {
        id,
        title: getDefaultStepTitle('edge-trim'),
        type: 'edge-trim',
        side: 'front',
        enabled: true,
        edgeTrim: {
          method: 'blade',
          trimWidthMm: 1.5,
          depthMode: 'partial-depth',
          trimDepthUm: 100,
          targetMaterialId: 'all',
          sidewallAngle: 90,
          edgeFinish: 'chamfered',
          includeUpperLayers: true,
        },
      };
    default:
      return {
        id,
        title: getDefaultStepTitle(type),
        type,
        enabled: true,
      };
  }
}

export const ProcessPropertiesModal: React.FC<ProcessPropertiesModalProps> = ({
  flow,
  projectSubstrates,
  activeSubstrateId,
  thicknessUnit,
  onChangeThicknessUnit,
  activeStepIndex,
  allEtchRecipes,
  allTools,
  onUpdateFlow,
  onUpdateSubstrateFlow,
  onBatchUpdateSubstrateFlows,
  onUpdateStepAtIndex,
  onUpdateSubstrateStepAtIndex,
  onCreateVariable,
  onSelectStepIndex,
  onSelectSubstrate,
  onSelectSubstrateStep,
  onOpenMaterialsModal,
  onOpenVariablesModal,
  onOpenMaskLevelsModal,
  onExportCsv,
  onClose,
  projectContext,
  defaultPositiveResistId,
  defaultNegativeResistId,
  defaultResistThicknessesNm,
}) => {
  const preferredResists = {
    positive: defaultPositiveResistId,
    negative: defaultNegativeResistId,
  };
  const getResistDefaultNm = (matId?: string) =>
    getDefaultResistThicknessNm(matId, defaultResistThicknessesNm);
  const [activeTab, setActiveTab] = useState<PropertiesTab>('process');
  const [flowFilter, setFlowFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [moduleFilter, setModuleFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [collapsedFlowIds, setCollapsedFlowIds] = useState<Record<string, boolean>>({});
  const [deleteConfirmKey, setDeleteConfirmKey] = useState<string | null>(null);
  const [bulkEditOpen, setBulkEditOpen] = useState<boolean>(false);
  const [selectedStepKeys, setSelectedStepKeys] = useState<Set<string>>(() => new Set());
  const [lastSelectedStepKey, setLastSelectedStepKey] = useState<string | null>(null);
  const [bulkDeleteConfirm, setBulkDeleteConfirm] = useState<boolean>(false);
  const [addTargetSubId, setAddTargetSubId] = useState<string>(
    () => activeSubstrateId || projectSubstrates?.[0]?.id || flow.id || 'default'
  );
  const [addStepType, setAddStepType] = useState<ProcessStepType>('deposition');
  const [addPlacement, setAddPlacement] = useState<'end' | 'start' | number>('end');
  const [inlineInsertKey, setInlineInsertKey] = useState<string | null>(null);
  const [openBindingKey, setOpenBindingKey] = useState<string | null>(null);
  const [waferBindOpenBySubId, setWaferBindOpenBySubId] = useState<Record<string, boolean>>({});
  const [mobileActionsOpen, setMobileActionsOpen] = useState<boolean>(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState<boolean>(false);
  const [mobileAddOpen, setMobileAddOpen] = useState<boolean>(false);
  const [mobileViewMode, setMobileViewMode] = useState<'cards' | 'table'>('cards');
  const [expandedMobileStepKeys, setExpandedMobileStepKeys] = useState<Set<string>>(
    () => new Set()
  );

  const toggleMobileStepExpanded = (key: string) => {
    setExpandedMobileStepKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const flowEntries = useMemo<FlowEntry[]>(() => {
    const subs =
      projectSubstrates && projectSubstrates.length > 0 ? projectSubstrates : null;
    const rawList: {
      substrateId: string;
      name: string;
      roleLabel: string;
      color: string;
      isActive: boolean;
      flow: ProcessFlow;
    }[] = subs
      ? subs.map((sub, idx) => {
          const isAct =
            activeSubstrateId !== undefined
              ? sub.id === activeSubstrateId
              : idx === 0;
          return {
            substrateId: sub.id,
            name: sub.name,
            roleLabel: getSubstrateRoleLabel(sub.role).toUpperCase(),
            color:
              sub.color || FLOW_FALLBACK_COLORS[idx % FLOW_FALLBACK_COLORS.length],
            isActive: isAct,
            flow: isAct ? flow : sub.flow,
          };
        })
      : [
          {
            substrateId: activeSubstrateId || flow.id || 'default',
            name: flow.title || 'Primary Flow',
            roleLabel: 'DEVICE',
            color: '#0284c7',
            isActive: true,
            flow,
          },
        ];

    return rawList.map((item, idx) => {
      const f = item.flow;
      const subLayers: SubstrateLayer[] = f.substrateLayers || [
        {
          id: 'sub_default',
          name: 'Bulk Silicon <100>',
          materialId: f.substrateMaterialId || 'mat_si_sub',
          thickness: f.substrateThickness || 3000,
        },
      ];
      const totalSubThickness = subLayers.reduce(
        (acc, l) => acc + (l.thickness || 0),
        0
      );
      return {
        substrateId: item.substrateId,
        seqNum: idx + 1,
        name: item.name,
        roleLabel: item.roleLabel,
        color: item.color,
        isActive: item.isActive,
        flow: f,
        blocks: f.blocks || [],
        variables: f.variables || [],
        masks: f.masks || [],
        subLayers,
        totalSubThickness,
        timelineItems: buildTimelineItems(f),
      };
    });
  }, [projectSubstrates, activeSubstrateId, flow]);

  const hasMultipleFlows = flowEntries.length > 1;

  const effectiveFlowFilter =
    flowFilter !== 'all' && flowEntries.some((e) => e.substrateId === flowFilter)
      ? flowFilter
      : 'all';

  const visibleFlowEntries = useMemo(
    () =>
      effectiveFlowFilter === 'all'
        ? flowEntries
        : flowEntries.filter((e) => e.substrateId === effectiveFlowFilter),
    [flowEntries, effectiveFlowFilter]
  );

  // Sync moduleFilter if user switches flowFilter to a flow without that block
  useEffect(() => {
    if (moduleFilter === 'all' || moduleFilter === '__ungrouped__') return;
    if (effectiveFlowFilter === 'all') return;
    const [modSubId] = moduleFilter.split('::');
    if (modSubId && modSubId !== effectiveFlowFilter) {
      setModuleFilter('all');
    }
  }, [effectiveFlowFilter, moduleFilter]);

  const totalStepsCount = useMemo(
    () => flowEntries.reduce((sum, e) => sum + e.flow.steps.length, 0),
    [flowEntries]
  );
  const totalBlocksCount = useMemo(
    () => flowEntries.reduce((sum, e) => sum + e.blocks.length, 0),
    [flowEntries]
  );
  const totalSubLayersCount = useMemo(
    () => flowEntries.reduce((sum, e) => sum + e.subLayers.length, 0),
    [flowEntries]
  );
  const visibleStepsCount = useMemo(
    () => visibleFlowEntries.reduce((sum, e) => sum + e.flow.steps.length, 0),
    [visibleFlowEntries]
  );
  const visibleSubLayersCount = useMemo(
    () => visibleFlowEntries.reduce((sum, e) => sum + e.subLayers.length, 0),
    [visibleFlowEntries]
  );
  const visibleBlocks = useMemo(
    () =>
      visibleFlowEntries.flatMap((entry) =>
        entry.blocks.map((block) => ({ entry, block }))
      ),
    [visibleFlowEntries]
  );

  const variables = flow.variables || [];

  const hasStepFilters =
    searchQuery.trim().length > 0 ||
    typeFilter !== 'all' ||
    moduleFilter !== 'all' ||
    statusFilter !== 'all';

  const hasFilters = hasStepFilters || effectiveFlowFilter !== 'all';

  const activeFilterCount =
    (effectiveFlowFilter !== 'all' ? 1 : 0) +
    (typeFilter !== 'all' ? 1 : 0) +
    (moduleFilter !== 'all' ? 1 : 0) +
    (statusFilter !== 'all' ? 1 : 0);

  const stepMatchesFilters = (
    entry: FlowEntry,
    step: ProcessStep,
    idx: number
  ): boolean => {
    if (typeFilter !== 'all' && step.type !== typeFilter) return false;
    if (moduleFilter === '__ungrouped__' && step.blockId) return false;
    if (moduleFilter !== 'all' && moduleFilter !== '__ungrouped__') {
      const sepIdx = moduleFilter.indexOf('::');
      if (sepIdx >= 0) {
        const targetSubId = moduleFilter.slice(0, sepIdx);
        const targetBlkId = moduleFilter.slice(sepIdx + 2);
        if (entry.substrateId !== targetSubId || step.blockId !== targetBlkId) {
          return false;
        }
      } else if (step.blockId !== moduleFilter) {
        return false;
      }
    }
    if (statusFilter === 'enabled' && !step.enabled) return false;
    if (statusFilter === 'disabled' && step.enabled) return false;
    if (
      statusFilter === 'bound' &&
      (!step.paramBindings || Object.keys(step.paramBindings).length === 0)
    ) {
      return false;
    }

    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;

    const blockName =
      entry.blocks.find((b) => b.id === step.blockId)?.name.toLowerCase() || '';
    const matName = step.materialId
      ? getMaterialById(entry.flow.materials, step.materialId).name.toLowerCase()
      : '';
    const recipeName = step.etch?.etchRecipeId
      ? (
          allEtchRecipes.find((r) => r.id === step.etch?.etchRecipeId)?.name || ''
        ).toLowerCase()
      : '';
    const toolText = [
      step.toolRecipe?.toolName,
      step.toolRecipe?.gases,
      step.toolRecipe?.temperature,
      step.toolRecipe?.pressure,
      step.toolRecipe?.power,
      step.toolRecipe?.inspectionNotes,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    const haystack = [
      String(idx + 1),
      entry.name,
      `w${entry.seqNum}`,
      step.title,
      step.type,
      blockName,
      matName,
      recipeName,
      step.deposition?.method,
      step.lithography?.exposureMethod,
      step.lithography?.maskName,
      step.etch?.etchType,
      step.strip?.solvent,
      step.notes,
      toolText,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    return haystack.includes(q);
  };

  const filteredStepsBySubId = useMemo(() => {
    const map = new Map<string, { step: ProcessStep; idx: number }[]>();
    visibleFlowEntries.forEach((entry) => {
      const list = entry.flow.steps
        .map((step, idx) => ({ step, idx }))
        .filter(({ step, idx }) => stepMatchesFilters(entry, step, idx));
      map.set(entry.substrateId, list);
    });
    return map;
  }, [
    visibleFlowEntries,
    searchQuery,
    typeFilter,
    moduleFilter,
    statusFilter,
    allEtchRecipes,
  ]);

  const clearFilters = () => {
    setFlowFilter('all');
    setSearchQuery('');
    setTypeFilter('all');
    setModuleFilter('all');
    setStatusFilter('all');
  };

  const entryBySubId = useMemo(() => {
    const map = new Map<string, FlowEntry>();
    flowEntries.forEach((e) => map.set(e.substrateId, e));
    return map;
  }, [flowEntries]);

  const allValidStepKeys = useMemo(() => {
    const set = new Set<string>();
    flowEntries.forEach((entry) => {
      entry.flow.steps.forEach((step) => {
        set.add(`${entry.substrateId}:${step.id}`);
      });
    });
    return set;
  }, [flowEntries]);

  const effectiveSelectedStepKeys = useMemo(() => {
    const next = new Set<string>();
    selectedStepKeys.forEach((k) => {
      if (allValidStepKeys.has(k)) next.add(k);
    });
    return next;
  }, [selectedStepKeys, allValidStepKeys]);

  const visibleStepItems = useMemo(() => {
    const list: { rowKey: string; entry: FlowEntry; step: ProcessStep; idx: number }[] = [];
    if (hasStepFilters) {
      visibleFlowEntries.forEach((entry) => {
        const matched = filteredStepsBySubId.get(entry.substrateId) || [];
        matched.forEach(({ step, idx }) => {
          list.push({
            rowKey: `${entry.substrateId}:${step.id}`,
            entry,
            step,
            idx,
          });
        });
      });
      return list;
    }

    visibleFlowEntries.forEach((entry) => {
      const isFlowCollapsed =
        hasMultipleFlows && Boolean(collapsedFlowIds[entry.substrateId]);
      if (isFlowCollapsed) return;
      entry.timelineItems.forEach((item) => {
        if (item.kind === 'block') {
          if (item.block.collapsed) return;
          item.steps.forEach(({ step, idx }) => {
            list.push({
              rowKey: `${entry.substrateId}:${step.id}`,
              entry,
              step,
              idx,
            });
          });
        } else {
          list.push({
            rowKey: `${entry.substrateId}:${item.step.id}`,
            entry,
            step: item.step,
            idx: item.idx,
          });
        }
      });
    });
    return list;
  }, [
    hasStepFilters,
    visibleFlowEntries,
    filteredStepsBySubId,
    hasMultipleFlows,
    collapsedFlowIds,
  ]);

  const visibleStepsBySubId = useMemo(() => {
    const map = new Map<string, string[]>();
    visibleStepItems.forEach((item) => {
      const arr = map.get(item.entry.substrateId);
      if (arr) arr.push(item.rowKey);
      else map.set(item.entry.substrateId, [item.rowKey]);
    });
    return map;
  }, [visibleStepItems]);

  const allVisibleStepsSelected =
    visibleStepItems.length > 0 &&
    visibleStepItems.every((item) => effectiveSelectedStepKeys.has(item.rowKey));

  const someVisibleStepsSelected =
    visibleStepItems.some((item) => effectiveSelectedStepKeys.has(item.rowKey)) &&
    !allVisibleStepsSelected;

  const selectedStepRecords = useMemo(() => {
    if (effectiveSelectedStepKeys.size === 0) return [];
    const list: { rowKey: string; entry: FlowEntry; step: ProcessStep; idx: number }[] = [];
    flowEntries.forEach((entry) => {
      entry.flow.steps.forEach((step, idx) => {
        const rowKey = `${entry.substrateId}:${step.id}`;
        if (effectiveSelectedStepKeys.has(rowKey)) {
          list.push({ rowKey, entry, step, idx });
        }
      });
    });
    return list;
  }, [flowEntries, effectiveSelectedStepKeys]);

  const singleSelectedSubEntry = useMemo(() => {
    if (selectedStepRecords.length === 0) return null;
    const firstSubId = selectedStepRecords[0].entry.substrateId;
    if (selectedStepRecords.every((r) => r.entry.substrateId === firstSubId)) {
      return selectedStepRecords[0].entry;
    }
    return null;
  }, [selectedStepRecords]);

  const selectedSubstrateCount = useMemo(() => {
    const ids = new Set<string>();
    selectedStepRecords.forEach((r) => ids.add(r.entry.substrateId));
    return ids.size;
  }, [selectedStepRecords]);

  const handleToggleStepSelection = (rowKey: string, shiftKey: boolean) => {
    setBulkDeleteConfirm(false);
    setSelectedStepKeys((prev) => {
      const next = new Set(
        Array.from(prev).filter((k) => allValidStepKeys.has(k))
      );
      if (shiftKey && lastSelectedStepKey && lastSelectedStepKey !== rowKey) {
        const anchorIdx = visibleStepItems.findIndex(
          (item) => item.rowKey === lastSelectedStepKey
        );
        const curIdx = visibleStepItems.findIndex(
          (item) => item.rowKey === rowKey
        );
        if (anchorIdx >= 0 && curIdx >= 0) {
          const start = Math.min(anchorIdx, curIdx);
          const end = Math.max(anchorIdx, curIdx);
          const targetChecked = !next.has(rowKey);
          for (let i = start; i <= end; i++) {
            const k = visibleStepItems[i].rowKey;
            if (targetChecked) next.add(k);
            else next.delete(k);
          }
          return next;
        }
      }
      if (next.has(rowKey)) next.delete(rowKey);
      else next.add(rowKey);
      return next;
    });
    setLastSelectedStepKey(rowKey);
  };

  const handleToggleAllVisibleSteps = () => {
    setBulkDeleteConfirm(false);
    setSelectedStepKeys((prev) => {
      const next = new Set(
        Array.from(prev).filter((k) => allValidStepKeys.has(k))
      );
      if (allVisibleStepsSelected) {
        visibleStepItems.forEach((item) => next.delete(item.rowKey));
      } else {
        visibleStepItems.forEach((item) => next.add(item.rowKey));
      }
      return next;
    });
  };

  const handleToggleFlowStepsSelection = (substrateId: string) => {
    setBulkDeleteConfirm(false);
    const keys = visibleStepsBySubId.get(substrateId) || [];
    const targetKeys =
      keys.length > 0
        ? keys
        : (entryBySubId.get(substrateId)?.flow.steps || []).map(
            (s) => `${substrateId}:${s.id}`
          );
    if (targetKeys.length === 0) return;
    setSelectedStepKeys((prev) => {
      const next = new Set(
        Array.from(prev).filter((k) => allValidStepKeys.has(k))
      );
      const allSelected = targetKeys.every((k) => next.has(k));
      targetKeys.forEach((k) => {
        if (allSelected) next.delete(k);
        else next.add(k);
      });
      return next;
    });
  };

  const clearStepSelection = () => {
    setSelectedStepKeys(new Set());
    setLastSelectedStepKey(null);
    setBulkDeleteConfirm(false);
  };

  const updateEntryFlow = (entry: FlowEntry, nextFlow: ProcessFlow) => {
    if (entry.isActive || !onUpdateSubstrateFlow) {
      onUpdateFlow(nextFlow);
    } else {
      onUpdateSubstrateFlow(entry.substrateId, nextFlow);
    }
  };

  const commitBatchFlowUpdates = (
    updates: { substrateId: string; flow: ProcessFlow }[]
  ) => {
    if (updates.length === 0) return;
    if (onBatchUpdateSubstrateFlows) {
      onBatchUpdateSubstrateFlows(updates);
      return;
    }
    updates.forEach(({ substrateId, flow: nextFlow }) => {
      const entry = entryBySubId.get(substrateId);
      if (entry) {
        updateEntryFlow(entry, nextFlow);
      }
    });
  };

  const handleBulkToggleStepsEnabled = (nextEnabled: boolean) => {
    if (selectedStepRecords.length === 0) return;
    const bySub = new Map<string, Set<string>>();
    selectedStepRecords.forEach(({ entry, step }) => {
      let s = bySub.get(entry.substrateId);
      if (!s) {
        s = new Set<string>();
        bySub.set(entry.substrateId, s);
      }
      s.add(step.id);
    });

    const updates: { substrateId: string; flow: ProcessFlow }[] = [];
    bySub.forEach((stepIds, substrateId) => {
      const entry = entryBySubId.get(substrateId);
      if (!entry) return;
      const nextSteps = entry.flow.steps.map((st) =>
        stepIds.has(st.id)
          ? syncActiveVariantSnapshot({ ...st, enabled: nextEnabled })
          : st
      );
      updates.push({
        substrateId,
        flow: resolveFlowParameters({ ...entry.flow, steps: nextSteps }),
      });
    });
    commitBatchFlowUpdates(updates);
  };

  const handleBulkSetStepsSide = (nextSide: ProcessSide) => {
    if (selectedStepRecords.length === 0) return;
    const supportsBoth = (t: ProcessStepType) =>
      t === 'deposition' ||
      t === 'etch' ||
      t === 'strip' ||
      t === 'cmp' ||
      t === 'anneal';
    const bySub = new Map<string, Set<string>>();
    selectedStepRecords.forEach(({ entry, step }) => {
      if (nextSide === 'both' && !supportsBoth(step.type)) return;
      let s = bySub.get(entry.substrateId);
      if (!s) {
        s = new Set<string>();
        bySub.set(entry.substrateId, s);
      }
      s.add(step.id);
    });

    const updates: { substrateId: string; flow: ProcessFlow }[] = [];
    bySub.forEach((stepIds, substrateId) => {
      const entry = entryBySubId.get(substrateId);
      if (!entry) return;
      const nextSteps = entry.flow.steps.map((st) =>
        stepIds.has(st.id)
          ? syncActiveVariantSnapshot({ ...st, side: nextSide })
          : st
      );
      updates.push({
        substrateId,
        flow: resolveFlowParameters({ ...entry.flow, steps: nextSteps }),
      });
    });
    commitBatchFlowUpdates(updates);
  };

  const handleBulkAssignStepsModule = (targetBlockId: string) => {
    if (!singleSelectedSubEntry || selectedStepRecords.length === 0) return;
    let workingFlow = singleSelectedSubEntry.flow;
    const blockIdOrNull = targetBlockId || null;
    for (const { step } of selectedStepRecords) {
      workingFlow = assignStepToBlock(workingFlow, step.id, blockIdOrNull);
    }
    updateEntryFlow(singleSelectedSubEntry, resolveFlowParameters(workingFlow));
  };

  const handleBulkDuplicateSteps = () => {
    if (selectedStepRecords.length === 0) return;
    const bySub = new Map<string, number[]>();
    selectedStepRecords.forEach(({ entry, idx }) => {
      const list = bySub.get(entry.substrateId);
      if (list) list.push(idx);
      else bySub.set(entry.substrateId, [idx]);
    });

    const baseSeed = Date.now();
    let seq = 0;
    const updates: { substrateId: string; flow: ProcessFlow }[] = [];

    bySub.forEach((indices, substrateId) => {
      const entry = entryBySubId.get(substrateId);
      if (!entry) return;
      const sortedDesc = [...indices].sort((a, b) => b - a);
      let nextFlow: ProcessFlow = {
        ...entry.flow,
        steps: [...entry.flow.steps],
      };

      for (const idx of sortedDesc) {
        const source = nextFlow.steps[idx];
        if (!source) continue;
        seq += 1;
        const seed = baseSeed + seq * 17;
        const clonedBase: ProcessStep = JSON.parse(JSON.stringify(source));
        clonedBase.id = `step_${seed}_${seq}`;
        clonedBase.title = `${source.title} (Copy)`;
        if (clonedBase.lithography) {
          clonedBase.lithography = {
            ...clonedBase.lithography,
            maskId: undefined,
            maskName: undefined,
            windows: (clonedBase.lithography.windows || []).map((w, wIdx) => ({
              ...w,
              id: `w_${seed}_${wIdx}`,
            })),
          };
        }
        const cloned = detachVariantsForDuplicatedStep(clonedBase, seed);
        const updatedSteps = [...nextFlow.steps];
        updatedSteps.splice(idx + 1, 0, cloned);
        nextFlow = { ...nextFlow, steps: updatedSteps };
        if (cloned.type === 'lithography') {
          nextFlow = attachNewMaskToLithoStep(nextFlow, cloned.id);
        }
      }

      updates.push({
        substrateId,
        flow: resolveFlowParameters(nextFlow),
      });
    });

    commitBatchFlowUpdates(updates);
  };

  const handleBulkDeleteSteps = () => {
    if (selectedStepRecords.length === 0) return;
    const bySub = new Map<string, number[]>();
    selectedStepRecords.forEach(({ entry, idx }) => {
      const list = bySub.get(entry.substrateId);
      if (list) list.push(idx);
      else bySub.set(entry.substrateId, [idx]);
    });

    const updates: { substrateId: string; flow: ProcessFlow }[] = [];
    bySub.forEach((indices, substrateId) => {
      const entry = entryBySubId.get(substrateId);
      if (!entry) return;
      let workingFlow = entry.flow;
      const sortedDesc = [...indices].sort((a, b) => b - a);
      for (const idx of sortedDesc) {
        workingFlow = deleteStepFromTimeline(workingFlow, idx);
      }
      updates.push({
        substrateId,
        flow: resolveFlowParameters(workingFlow),
      });
    });

    commitBatchFlowUpdates(updates);
    clearStepSelection();
    setDeleteConfirmKey(null);
  };

  const updateEntryStepAtIndex = (
    entry: FlowEntry,
    stepIdx: number,
    updatedStep: ProcessStep
  ) => {
    if (onUpdateSubstrateStepAtIndex) {
      onUpdateSubstrateStepAtIndex(entry.substrateId, stepIdx, updatedStep);
      return;
    }
    if (entry.isActive || !onUpdateSubstrateFlow) {
      onUpdateStepAtIndex(stepIdx, updatedStep);
      return;
    }
    const nextFlow = resolveFlowParameters({
      ...entry.flow,
      steps: entry.flow.steps.map((s, i) => (i === stepIdx ? updatedStep : s)),
    });
    onUpdateSubstrateFlow(entry.substrateId, nextFlow);
  };

  const jumpToEntryStep = (entry: FlowEntry, stepIdx: number) => {
    if (onSelectSubstrateStep) {
      onSelectSubstrateStep(entry.substrateId, stepIdx);
    } else {
      onSelectStepIndex(stepIdx);
    }
    onClose();
  };

  const bindStepParam = (
    entry: FlowEntry,
    stepIdx: number,
    step: ProcessStep,
    bindingKey: string,
    expr: string | undefined
  ) => {
    const nextBindings = { ...(step.paramBindings || {}) };
    if (expr && expr.trim()) {
      nextBindings[bindingKey] = expr.trim();
    } else {
      delete nextBindings[bindingKey];
    }
    updateEntryStepAtIndex(entry, stepIdx, {
      ...step,
      paramBindings: Object.keys(nextBindings).length > 0 ? nextBindings : undefined,
    });
  };

  const createAndBindStepParam = (
    entry: FlowEntry,
    stepIdx: number,
    step: ProcessStep,
    bindingKey: string,
    varName: string,
    val: number,
    unit: VariableUnit,
    desc?: string
  ) => {
    const newVar = {
      id: `var_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: varName,
      value: val,
      unit,
      description: desc,
    };
    const nextBindings = {
      ...(step.paramBindings || {}),
      [bindingKey]: varName,
    };
    const nextSteps = entry.flow.steps.map((s, i) =>
      i === stepIdx ? { ...step, paramBindings: nextBindings } : s
    );
    updateEntryFlow(
      entry,
      resolveFlowParameters({
        ...entry.flow,
        variables: [...entry.variables, newVar],
        steps: nextSteps,
      })
    );
  };

  const handleDuplicateStep = (entry: FlowEntry, idx: number) => {
    const source = entry.flow.steps[idx];
    if (!source) return;
    const seed = Date.now();
    const clonedBase: ProcessStep = JSON.parse(JSON.stringify(source));
    clonedBase.id = `step_${seed}`;
    clonedBase.title = `${source.title} (Copy)`;
    if (clonedBase.lithography) {
      clonedBase.lithography = {
        ...clonedBase.lithography,
        maskId: undefined,
        maskName: undefined,
        windows: (clonedBase.lithography.windows || []).map((w, wIdx) => ({
          ...w,
          id: `w_${seed}_${wIdx}`,
        })),
      };
    }
    const cloned = detachVariantsForDuplicatedStep(clonedBase, seed);
    const updatedSteps = [...entry.flow.steps];
    updatedSteps.splice(idx + 1, 0, cloned);
    let nextFlow: ProcessFlow = { ...entry.flow, steps: updatedSteps };
    if (cloned.type === 'lithography') {
      nextFlow = attachNewMaskToLithoStep(nextFlow, cloned.id);
    }
    updateEntryFlow(entry, resolveFlowParameters(nextFlow));
  };

  const handleDeleteStep = (entry: FlowEntry, idx: number) => {
    const deletedStepId = entry.flow.steps[idx]?.id;
    const nextFlow = deleteStepFromTimeline(entry.flow, idx);
    updateEntryFlow(entry, resolveFlowParameters(nextFlow));
    setDeleteConfirmKey(null);
    if (deletedStepId) {
      const deletedKey = `${entry.substrateId}:${deletedStepId}`;
      setSelectedStepKeys((prev) => {
        if (!prev.has(deletedKey)) return prev;
        const next = new Set(prev);
        next.delete(deletedKey);
        return next;
      });
    }
  };

  const insertNewStep = (
    entry: FlowEntry,
    type: ProcessStepType,
    placement: 'end' | 'start' | number
  ) => {
    const newStep = createDefaultStep(
      type,
      entry.flow.substrateWidth,
      resolveResistMaterialId('positive', undefined, entry.flow.materials, preferredResists),
      defaultResistThicknessesNm
    );
    let insertedFlow: ProcessFlow;

    if (placement === 'start') {
      insertedFlow = insertStepAfterIndex(entry.flow, newStep, -1).flow;
    } else if (typeof placement === 'number' && entry.flow.steps.length > 0) {
      const clampedIdx = Math.max(
        0,
        Math.min(entry.flow.steps.length - 1, placement)
      );
      const anchorBlockId = entry.flow.steps[clampedIdx]?.blockId;
      insertedFlow = insertStepAfterIndex(entry.flow, newStep, clampedIdx).flow;
      if (anchorBlockId && insertedFlow.blocks) {
        insertedFlow = {
          ...insertedFlow,
          blocks: insertedFlow.blocks.map((b) =>
            b.id === anchorBlockId ? { ...b, collapsed: false } : b
          ),
        };
      }
    } else {
      let targetBlockId: string | null = null;
      if (moduleFilter !== 'all' && moduleFilter !== '__ungrouped__') {
        const sepIdx = moduleFilter.indexOf('::');
        if (sepIdx >= 0) {
          const modSubId = moduleFilter.slice(0, sepIdx);
          const modBlkId = moduleFilter.slice(sepIdx + 2);
          if (modSubId === entry.substrateId) {
            targetBlockId = modBlkId;
          }
        } else {
          targetBlockId = moduleFilter;
        }
      }
      insertedFlow = insertStepIntoTimeline(
        entry.flow,
        newStep,
        targetBlockId
      ).flow;
    }

    const withMask =
      type === 'lithography'
        ? attachNewMaskToLithoStep(insertedFlow, newStep.id)
        : insertedFlow;
    updateEntryFlow(entry, resolveFlowParameters(withMask));
    setInlineInsertKey(null);
  };

  const resolvedAddTargetEntry = useMemo(() => {
    if (effectiveFlowFilter !== 'all') {
      return (
        flowEntries.find((e) => e.substrateId === effectiveFlowFilter) ??
        flowEntries[0]
      );
    }
    return (
      flowEntries.find((e) => e.substrateId === addTargetSubId) ??
      flowEntries.find((e) => e.isActive) ??
      flowEntries[0]
    );
  }, [effectiveFlowFilter, flowEntries, addTargetSubId]);

  const handleQuickAddStep = () => {
    const targetEntry = resolvedAddTargetEntry;
    if (!targetEntry) return;
    const effectivePlacement =
      typeof addPlacement === 'number' &&
      addPlacement >= targetEntry.flow.steps.length
        ? 'end'
        : addPlacement;
    insertNewStep(targetEntry, addStepType, effectivePlacement);
  };

  const handleChangeStepType = (
    entry: FlowEntry,
    stepIdx: number,
    step: ProcessStep,
    nextType: ProcessStepType
  ) => {
    if (step.type === nextType) return;
    const template = createDefaultStep(
      nextType,
      entry.flow.substrateWidth,
      resolveResistMaterialId('positive', undefined, entry.flow.materials, preferredResists),
      defaultResistThicknessesNm
    );
    const oldDefaultTitle = getDefaultStepTitle(step.type).trim().toLowerCase();
    const currentTitle = step.title.trim();
    const nextStripTypeForTitle =
      nextType === 'strip' && step.strip?.stripType === 'sacrificial-release'
        ? 'sacrificial-release'
        : nextType === 'liftoff'
        ? 'metal-liftoff'
        : nextType === 'strip'
        ? 'resist-strip'
        : undefined;
    const nextTitle =
      !currentTitle || currentTitle.toLowerCase() === oldDefaultTitle
        ? nextStripTypeForTitle
          ? getStripActionTitle(nextStripTypeForTitle)
          : getDefaultStepTitle(nextType)
        : step.title;

    const nextSide = step.side !== undefined ? step.side : template.side;
    const sharedThickness =
      step.thickness && step.thickness > 0 ? step.thickness : template.thickness;
    const nextMaterialId =
      nextType === 'deposition'
        ? step.materialId || template.materialId
        : template.materialId;

    const converted: ProcessStep = {
      id: step.id,
      title: nextTitle,
      type: nextType,
      enabled: step.enabled,
      ...(nextSide !== undefined ? { side: nextSide } : {}),
      ...(step.blockId ? { blockId: step.blockId } : {}),
      ...(step.notes !== undefined ? { notes: step.notes } : {}),
      ...(step.variants ? { variants: step.variants } : {}),
      ...(step.activeVariantId ? { activeVariantId: step.activeVariantId } : {}),
      ...(step.toolRecipe ? { toolRecipe: step.toolRecipe } : {}),
      ...(nextMaterialId !== undefined ? { materialId: nextMaterialId } : {}),
      ...(template.thickness !== undefined ? { thickness: sharedThickness } : {}),
      ...(template.deposition
        ? {
            deposition: {
              ...template.deposition,
              thickness: sharedThickness ?? template.deposition.thickness,
            },
          }
        : {}),
      ...(template.lithography ? { lithography: template.lithography } : {}),
      ...(template.etch
        ? {
            etch: {
              ...template.etch,
              depth: sharedThickness ?? template.etch.depth,
            },
          }
        : {}),
      ...(template.strip
        ? {
            strip:
              step.strip && (nextType === 'strip' || nextType === 'liftoff')
                ? {
                    ...step.strip,
                    stripType:
                      nextType === 'liftoff'
                        ? 'metal-liftoff'
                        : step.strip.stripType === 'metal-liftoff'
                        ? 'resist-strip'
                        : step.strip.stripType,
                  }
                : template.strip,
          }
        : {}),
      ...(template.cmp
        ? {
            cmp: {
              ...template.cmp,
              depth: sharedThickness ?? template.cmp.depth,
            },
          }
        : {}),
      ...(template.bonding ? { bonding: template.bonding } : {}),
      ...(template.dicing ? { dicing: template.dicing } : {}),
      ...(template.tapeFrame ? { tapeFrame: template.tapeFrame } : {}),
    };

    setOpenBindingKey(null);
    updateEntryStepAtIndex(entry, stepIdx, converted);
  };

  const handleApplyEtchRecipeToRow = (
    entry: FlowEntry,
    stepIdx: number,
    step: ProcessStep,
    recipeId: string
  ) => {
    const prevEtch: EtchConfig = step.etch || {
      etchType: 'rie',
      depth: step.thickness ?? 200,
      targetMaterialId: 'all',
      isotropy: 0.05,
      sidewallAngle: 90,
    };

    if (!recipeId) {
      updateEntryStepAtIndex(entry, stepIdx, {
        ...step,
        etch: { ...prevEtch, etchRecipeId: undefined },
      });
      return;
    }

    const recipe = allEtchRecipes.find((r) => r.id === recipeId);
    if (!recipe) return;

    const rateMode = prevEtch.rateMode || 'manual';
    const etchTimeSec = prevEtch.etchTimeSec ?? 60;
    const refMatId =
      prevEtch.referenceMaterialId ||
      (prevEtch.targetMaterialId !== 'all'
        ? prevEtch.targetMaterialId
        : recipe.primaryMaterialId);
    const refRate = getEtchRateNmMin(recipe, refMatId);
    const derivedDepth =
      rateMode === 'time-rate' && refRate > 0
        ? Math.max(5, Math.round((refRate * etchTimeSec) / 60))
        : prevEtch.depth ?? step.thickness ?? 300;

    const matchedTool = recipe.toolName
      ? allTools.find(
          (t) =>
            (t.name.toLowerCase() === recipe.toolName!.toLowerCase() ||
              t.defaultRecipe?.toolName?.toLowerCase() ===
                recipe.toolName!.toLowerCase()) &&
            t.capabilities.some((c) => c.mechanism === 'etch')
        )
      : undefined;

    const wasWet = isWetEtchType(prevEtch.etchType);
    const isNextWet = isWetEtchType(recipe.etchType);

    updateEntryStepAtIndex(entry, stepIdx, {
      ...step,
      ...(isNextWet && !wasWet ? { side: 'both' as const } : {}),
      thickness: derivedDepth,
      etch: {
        ...prevEtch,
        etchRecipeId: recipe.id,
        etchType: recipe.etchType,
        isotropy: recipe.isotropy,
        sidewallAngle: recipe.sidewallAngle,
        scallopEffect: recipe.scallopEffect ?? recipe.etchType === 'drie-bosch',
        scallopDepth: recipe.scallopDepth ?? prevEtch.scallopDepth,
        scallopPitch: recipe.scallopPitch ?? prevEtch.scallopPitch,
        oxideNotchEffect: recipe.oxideNotchEffect ?? prevEtch.oxideNotchEffect,
        oxideNotchWidth: recipe.oxideNotchWidth ?? prevEtch.oxideNotchWidth,
        oxideNotchHeight: recipe.oxideNotchHeight ?? prevEtch.oxideNotchHeight,
        ardeEnabled: recipe.ardeEnabled ?? prevEtch.ardeEnabled,
        ardeStrength: recipe.ardeStrength ?? prevEtch.ardeStrength,
        rateMode,
        etchTimeSec,
        depth: derivedDepth,
        ...(isNextWet ? { edgeRingEnabled: false } : {}),
      },
      toolRecipe: {
        ...(step.toolRecipe || {
          toolName: '',
          gases: '',
          power: '',
          pressure: '',
          temperature: '',
          duration: '',
        }),
        toolId: matchedTool
          ? matchedTool.id
          : recipe.toolName
          ? undefined
          : step.toolRecipe?.toolId,
        toolName: recipe.toolName || step.toolRecipe?.toolName || '',
        gases: recipe.gases || recipe.chemistry,
        power: recipe.power || '',
        pressure: recipe.pressure || '',
        temperature: recipe.temperature || '',
        duration: formatDurationCompact(etchTimeSec),
        targetRate: refRate > 0 ? formatEtchRate(refRate, thicknessUnit) : '',
      },
    });
  };

  // Substrate tab helpers (per flow entry)
  const handleUpdateLayersForEntry = (
    entry: FlowEntry,
    updatedLayers: SubstrateLayer[]
  ) => {
    updateEntryFlow(
      entry,
      resolveFlowParameters({
        ...entry.flow,
        substrateLayers: updatedLayers,
        substrateThickness: updatedLayers.reduce(
          (acc, l) => acc + (l.thickness || 0),
          0
        ),
        substrateMaterialId: updatedLayers[0]?.materialId || 'mat_si_sub',
      })
    );
  };

  const handleUpdateSubstrateLayerForEntry = (
    entry: FlowEntry,
    idx: number,
    patch: Partial<SubstrateLayer>
  ) => {
    const updated = entry.subLayers.map((l, i) =>
      i === idx ? { ...l, ...patch } : l
    );
    handleUpdateLayersForEntry(entry, updated);
  };

  const handleMoveSubstrateLayerForEntry = (
    entry: FlowEntry,
    idx: number,
    dir: 'up' | 'down'
  ) => {
    const targetIdx = dir === 'up' ? idx + 1 : idx - 1;
    if (targetIdx < 0 || targetIdx >= entry.subLayers.length) return;
    const updated = [...entry.subLayers];
    const tmp = updated[idx];
    updated[idx] = updated[targetIdx];
    updated[targetIdx] = tmp;
    handleUpdateLayersForEntry(entry, updated);
  };

  const handleDuplicateSubstrateLayerForEntry = (
    entry: FlowEntry,
    idx: number
  ) => {
    const orig = entry.subLayers[idx];
    if (!orig) return;
    const cloned: SubstrateLayer = {
      ...orig,
      id: `sub_layer_${Date.now()}`,
      name: `${orig.name || 'Layer'} (Copy)`,
    };
    const updated = [...entry.subLayers];
    updated.splice(idx + 1, 0, cloned);
    handleUpdateLayersForEntry(entry, updated);
  };

  const renderMaterialSelect = (
    materials: ProcessFlow['materials'],
    value: string,
    onChange: (matId: string) => void,
    options?: {
      includeAllOption?: boolean;
      allLabel?: string;
      includeNoneOption?: boolean;
      noneLabel?: string;
    }
  ) => {
    const isSpecial =
      (options?.includeAllOption && value === 'all') ||
      (options?.includeNoneOption && !value);
    const mat = !isSpecial ? getMaterialById(materials, value) : null;
    return (
      <div className="flex items-center gap-1 min-w-0">
        <span
          className="w-2.5 h-2.5 rounded-sm border border-white/20 shrink-0"
          style={{ backgroundColor: mat ? mat.color : '#475569' }}
        />
        <select
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="w-full min-w-0 px-1.5 py-1 rounded bg-slate-950 border border-slate-700/80 focus:border-sky-500 text-[11px] text-slate-200 focus:outline-none cursor-pointer truncate"
        >
          {options?.includeAllOption && (
            <option value="all" className="bg-slate-900">
              {options.allLabel || 'All Exposed Materials'}
            </option>
          )}
          {options?.includeNoneOption && (
            <option value="" className="bg-slate-900">
              {options.noneLabel || 'None (No Stop)'}
            </option>
          )}
          {materials.map((m) => (
            <option key={m.id} value={m.id} className="bg-slate-900">
              {m.name} ({m.formula})
            </option>
          ))}
        </select>
      </div>
    );
  };

  const renderProcessRow = (
    entry: FlowEntry,
    step: ProcessStep,
    idx: number,
    moduleAccentColor?: string
  ) => {
    const isActive = entry.isActive && idx === activeStepIndex;
    const rowKey = `${entry.substrateId}:${step.id}`;
    const insertKey = `${entry.substrateId}:${idx}`;
    const badge = STEP_TYPE_BADGES[step.type] || STEP_TYPE_BADGES.substrate;
    const isNested = Boolean(moduleAccentColor);
    const activeVar =
      step.variants && step.variants.length > 1
        ? getActiveStepVariant(step)
        : null;

    const dep: DepositionConfig | undefined = step.deposition;
    const litho: LithographyConfig | undefined = step.lithography;
    const etch: EtchConfig | undefined = step.etch;
    const strip: StripConfig | undefined = step.strip;
    const cmp: CmpConfig | undefined = step.cmp;
    const anneal: AnnealConfig | undefined = step.anneal;
    const bonding: BondingConfig | undefined = step.bonding;
    const dicing: DicingConfig | undefined = step.dicing;
    const tape: TapeFrameConfig | undefined = step.tapeFrame;

    const patchDep = (patch: Partial<DepositionConfig>) => {
      const base: DepositionConfig = dep || {
        method: 'PECVD',
        depositionType: 'conformal',
        thickness: step.thickness ?? 200,
      };
      const next = { ...base, ...patch };
      updateEntryStepAtIndex(entry, idx, {
        ...step,
        thickness: next.thickness,
        deposition: next,
      });
    };

    const patchLitho = (patch: Partial<LithographyConfig>) => {
      const defaultResistId = resolveResistMaterialId(
        'positive',
        undefined,
        entry.flow.materials,
        preferredResists
      );
      const base: LithographyConfig = litho || {
        resistMaterialId: defaultResistId,
        resistThickness: getResistDefaultNm(defaultResistId),
        polarity: 'positive',
        windows: [],
        sidewallAngle: 90,
        exposureMethod: 'UV Contact (365nm)',
      };
      updateEntryStepAtIndex(entry, idx, {
        ...step,
        lithography: { ...base, ...patch },
      });
    };

    const patchEtch = (patch: Partial<EtchConfig>) => {
      const base: EtchConfig = etch || {
        etchType: 'rie',
        depth: step.thickness ?? 200,
        targetMaterialId: 'all',
        isotropy: 0.05,
        sidewallAngle: 90,
      };
      const next = { ...base, ...patch };
      updateEntryStepAtIndex(entry, idx, {
        ...step,
        thickness: next.depth,
        etch: next,
      });
    };

    const patchStrip = (patch: Partial<StripConfig>) => {
      const base: StripConfig = strip || {
        stripType: step.type === 'liftoff' ? 'metal-liftoff' : 'resist-strip',
        solvent: 'O₂ Plasma Ashing',
      };
      updateEntryStepAtIndex(entry, idx, {
        ...step,
        strip: { ...base, ...patch },
      });
    };

    const patchCmp = (patch: Partial<CmpConfig>) => {
      const base: CmpConfig = cmp || {
        operation: 'cmp',
        mode: 'polish-depth',
        depth: 250,
      };
      updateEntryStepAtIndex(entry, idx, {
        ...step,
        cmp: { ...base, ...patch },
      });
    };

    const patchBonding = (patch: Partial<BondingConfig>) => {
      const base: BondingConfig = bonding || {
        sourceType: 'custom-substrate',
        bondingMethod: 'fusion',
        incomingFace: 'front',
      };
      updateEntryStepAtIndex(entry, idx, {
        ...step,
        bonding: { ...base, ...patch },
      });
    };

    const patchDicing = (patch: Partial<DicingConfig>) => {
      const base: DicingConfig = dicing || {
        method: 'blade',
        cutMode: 'through-wafer',
        kerfWidth: 400,
        streets: [],
      };
      updateEntryStepAtIndex(entry, idx, {
        ...step,
        dicing: { ...base, ...patch },
      });
    };

    const patchTape = (patch: Partial<TapeFrameConfig>) => {
      const base: TapeFrameConfig = tape || {
        action: 'mount',
        tapeMaterialId: 'mat_dicing_tape',
        thickness: 600,
        conformality: 'flat',
        showFrame: true,
      };
      updateEntryStepAtIndex(entry, idx, {
        ...step,
        tapeFrame: { ...base, ...patch },
      });
    };

    const patchAnneal = (patch: Partial<AnnealConfig>) => {
      const base: AnnealConfig = anneal || {
        mode: 'anneal',
        method: 'furnace',
        temperatureC: 900,
        durationMin: 30,
        ambient: 'N₂',
        targetMaterialId: 'all',
      };
      updateEntryStepAtIndex(entry, idx, {
        ...step,
        anneal: { ...base, ...patch },
      });
    };

    const linkedMask =
      step.type === 'lithography'
        ? entry.masks.find(
            (m) =>
              m.id === litho?.maskId ||
              (m.assignedStepId === step.id &&
                (!activeVar ||
                  !m.assignedVariantId ||
                  m.assignedVariantId === activeVar.id))
          )
        : undefined;

    const etchRecipe =
      step.type === 'etch' && etch?.etchRecipeId
        ? allEtchRecipes.find((r) => r.id === etch.etchRecipeId)
        : undefined;
    const etchRefMatId =
      etch?.referenceMaterialId ||
      (etch?.targetMaterialId && etch.targetMaterialId !== 'all'
        ? etch.targetMaterialId
        : etchRecipe?.primaryMaterialId || 'mat_si_sub');
    const etchRefRate = etchRecipe
      ? getEtchRateNmMin(etchRecipe, etchRefMatId)
      : 0;

    const isBulkSelected = effectiveSelectedStepKeys.has(rowKey);

    return (
      <tr
        key={rowKey}
        className={`border-b border-slate-800/80 transition-colors ${
          isBulkSelected
            ? 'bg-indigo-950/35 hover:bg-indigo-950/45'
            : isActive
            ? 'bg-sky-950/35 hover:bg-sky-950/45'
            : isNested
            ? 'bg-slate-950/35 hover:bg-slate-900/60'
            : 'hover:bg-slate-900/50'
        } ${!step.enabled ? 'opacity-50' : ''}`}
      >
        {/* 0. Bulk Select Checkbox */}
        <td
          className="px-2 py-2 text-center align-top w-9"
          style={
            isNested
              ? { borderLeft: `3px solid ${moduleAccentColor}` }
              : undefined
          }
        >
          <input
            type="checkbox"
            checked={isBulkSelected}
            onChange={() => {}}
            onClick={(e) => handleToggleStepSelection(rowKey, e.shiftKey)}
            aria-label={`Select ${entry.name} Step ${idx + 1}: ${step.title}`}
            title="Select step for bulk edit (Shift+Click for range)"
            className="mt-1 rounded border-slate-600 bg-slate-950 text-indigo-500 focus:ring-0 cursor-pointer"
          />
        </td>

        {/* 1. Step # */}
        <td className="px-2 py-2 text-center align-top font-mono text-[11px] font-bold">
          <button
            type="button"
            onClick={() => jumpToEntryStep(entry, idx)}
            className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded transition-colors ${
              isActive
                ? 'bg-sky-600 text-white'
                : 'text-sky-400 hover:bg-slate-800'
            }`}
            title={`Jump to ${entry.name} Step ${idx + 1} on Cross-Section Canvas`}
          >
            {isNested && <CornerDownRight className="w-2.5 h-2.5 opacity-70" />}
            <span>{idx + 1}</span>
          </button>
        </td>

        {/* 2. Enable / Skip */}
        <td className="px-1.5 py-2 text-center align-top">
          <button
            type="button"
            onClick={() =>
              updateEntryStepAtIndex(entry, idx, { ...step, enabled: !step.enabled })
            }
            className={`p-1 rounded border transition-colors ${
              step.enabled
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/20'
                : 'bg-slate-800 border-slate-700 text-slate-500 hover:text-slate-300'
            }`}
            title={step.enabled ? 'Enabled (click to skip)' : 'Skipped (click to enable)'}
          >
            {step.enabled ? (
              <Eye className="w-3.5 h-3.5" />
            ) : (
              <EyeOff className="w-3.5 h-3.5" />
            )}
          </button>
        </td>

        {/* 3. Step Title + Variant */}
        <td className="px-2 py-2 align-top min-w-[155px]">
          <input
            type="text"
            value={step.title}
            onChange={(e) =>
              updateEntryStepAtIndex(entry, idx, { ...step, title: e.target.value })
            }
            className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700/80 focus:border-sky-500 text-[11.5px] font-medium text-slate-100 focus:outline-none"
          />
          {step.variants && step.variants.length > 1 && (
            <div className="mt-1 flex items-center gap-1">
              <GitBranch className="w-3 h-3 text-violet-400 shrink-0" />
              <select
                value={activeVar?.id || ''}
                onChange={(e) => {
                  const switched = switchStepVariant(step, e.target.value);
                  updateEntryStepAtIndex(entry, idx, switched);
                }}
                className="flex-1 min-w-0 px-1.5 py-0.5 rounded bg-violet-950/40 border border-violet-500/40 text-[10px] font-mono text-violet-200 focus:outline-none cursor-pointer"
                title="Switch active step variant"
              >
                {step.variants.map((v) => (
                  <option key={v.id} value={v.id} className="bg-slate-900">
                    {v.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </td>

        {/* 4. Module */}
        <td className="px-2 py-2 align-top min-w-[115px]">
          <select
            value={step.blockId || ''}
            onChange={(e) =>
              updateEntryStepAtIndex(entry, idx, {
                ...step,
                blockId: e.target.value || undefined,
              })
            }
            className="w-full px-1.5 py-1 rounded bg-slate-950 border border-slate-700/80 focus:border-sky-500 text-[11px] text-slate-300 focus:outline-none cursor-pointer"
          >
            <option value="" className="bg-slate-900 text-slate-400">
              — Ungrouped —
            </option>
            {entry.blocks.map((b) => (
              <option key={b.id} value={b.id} className="bg-slate-900">
                {b.name}
              </option>
            ))}
          </select>
        </td>

        {/* 5. Type & Method */}
        <td className="px-2 py-2 align-top min-w-[145px] space-y-1">
          <div className="flex items-center gap-1.5">
            <select
              value={step.type}
              onChange={(e) =>
                handleChangeStepType(entry, idx, step, e.target.value as ProcessStepType)
              }
              aria-label={`Process type for step ${idx + 1}`}
              title="Switch process type (Deposition, Lithography, Etch, etc.)"
              className={`w-full px-1.5 py-0.5 rounded border text-[10px] font-semibold uppercase tracking-wider cursor-pointer focus:outline-none focus:ring-1 focus:ring-sky-500 ${badge.cls}`}
            >
              {step.type === 'substrate' && (
                <option value="substrate" className="bg-slate-900 text-slate-200">
                  Substrate
                </option>
              )}
              {QUICK_ADD_TYPES.map((t) => (
                <option key={t} value={t} className="bg-slate-900 text-slate-100">
                  {STEP_TYPE_BADGES[t].label}
                </option>
              ))}
            </select>
          </div>

          {step.type === 'deposition' && dep && (
            <div className="space-y-1">
              <select
                value={dep.method}
                onChange={(e) => {
                  const method = e.target.value as DepositionConfig['method'];
                  let depositionType = dep.depositionType;
                  if (method === 'ALD' || method === 'LPCVD' || method === 'Thermal Oxidation') {
                    depositionType = 'conformal';
                  } else if (method === 'E-Beam Evaporation') {
                    depositionType = 'directional';
                  } else if (method === 'PECVD' || method === 'Sputter') {
                    depositionType = 'semi-conformal';
                  } else if (method === 'Spin Coat') {
                    depositionType = 'spin-coat';
                  } else if (method === 'Electroplating' || method === 'Electroless Plating') {
                    depositionType = 'bottom-up';
                  } else if (method === 'Dry Film Lamination') {
                    depositionType = 'dry-film';
                  }
                  const wasPlating =
                    dep.method === 'Electroplating' ||
                    dep.method === 'Electroless Plating';
                  const isNextPlating =
                    method === 'Electroplating' ||
                    method === 'Electroless Plating';
                  const wasBothSides = isBothSidesDepositionMethod(dep.method);
                  const isNextBothSides = isBothSidesDepositionMethod(method);
                  updateEntryStepAtIndex(entry, idx, {
                    ...step,
                    ...(isNextBothSides && !wasBothSides
                      ? { side: 'both' as const }
                      : {}),
                    thickness: dep.thickness,
                    deposition: {
                      ...dep,
                      method,
                      depositionType,
                      ...(isNextPlating && !wasPlating
                        ? {
                            platingSelective: dep.platingSelective ?? true,
                            platingSeedScope: dep.platingSeedScope ?? 'conductive',
                          }
                        : {}),
                    },
                  });
                }}
                className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700/80 text-[10.5px] text-slate-200 focus:outline-none cursor-pointer"
              >
                {SUB_MECHANISM_OPTIONS.deposition.map((opt) => (
                  <option key={opt.value} value={opt.value} className="bg-slate-900">
                    {opt.label}
                  </option>
                ))}
              </select>
              <select
                value={dep.depositionType}
                onChange={(e) =>
                  patchDep({
                    depositionType: e.target.value as DepositionConfig['depositionType'],
                  })
                }
                className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-[10px] text-slate-400 focus:outline-none cursor-pointer"
                title="Conformality Profile"
              >
                <option value="conformal">Conformal</option>
                <option value="semi-conformal">Semi-Conformal</option>
                <option value="directional">Directional (Line-of-Sight)</option>
                <option value="spin-coat">Spin Coat (Planarizing)</option>
                <option value="bottom-up">Bottom-Up Plating</option>
                <option value="dry-film">Dry Film Tenting</option>
              </select>
            </div>
          )}

          {step.type === 'lithography' && litho && (
            <div className="space-y-1">
              <select
                value={litho.exposureMethod}
                onChange={(e) =>
                  patchLitho({
                    exposureMethod: e.target.value as LithographyConfig['exposureMethod'],
                  })
                }
                className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700/80 text-[10.5px] text-slate-200 focus:outline-none cursor-pointer"
              >
                <option value="UV Contact (365nm)">UV Contact (365nm)</option>
                <option value="DUV Stepper (248nm)">DUV Stepper (248nm)</option>
                <option value="E-Beam Litho">E-Beam Litho (EBL)</option>
                <option value="Direct Write Laser">Direct Write Laser</option>
              </select>
              <select
                value={litho.coatMethod || 'spin-coat'}
                onChange={(e) => {
                  const nextCoat = e.target.value as LithographyConfig['coatMethod'];
                  const hasDfr = entry.flow.materials.some((m) => m.id === 'mat_dfr');
                  const toneDefaultId = resolveResistMaterialId(
                    litho.polarity || 'positive',
                    undefined,
                    entry.flow.materials,
                    preferredResists
                  );
                  patchLitho({
                    coatMethod: nextCoat,
                    ...(nextCoat === 'lor-bilayer'
                      ? {
                          lorMaterialId: litho.lorMaterialId || 'mat_pr_lor',
                          lorThickness:
                            litho.lorThickness ?? getResistDefaultNm('mat_pr_lor'),
                          lorUndercut: litho.lorUndercut ?? 350,
                          ...(litho.resistMaterialId === 'mat_dfr'
                            ? {
                                resistMaterialId: toneDefaultId,
                                resistThickness: getResistDefaultNm(toneDefaultId),
                              }
                            : {}),
                        }
                      : nextCoat === 'dry-film' &&
                        hasDfr &&
                        litho.resistMaterialId !== 'mat_dfr'
                      ? {
                          resistMaterialId: 'mat_dfr',
                          resistThickness: getResistDefaultNm('mat_dfr'),
                        }
                      : nextCoat === 'spin-coat' && litho.resistMaterialId === 'mat_dfr'
                      ? {
                          resistMaterialId: toneDefaultId,
                          resistThickness: getResistDefaultNm(toneDefaultId),
                        }
                      : {}),
                  });
                }}
                className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-[10px] text-slate-400 focus:outline-none cursor-pointer"
                title="Resist Coat Method"
              >
                <option value="spin-coat">Spin Coat (Single)</option>
                <option value="lor-bilayer">LOR Bilayer Lift-Off</option>
                <option value="dry-film">Dry Film Lamination</option>
              </select>
            </div>
          )}

          {step.type === 'etch' && etch && (
            <div className="space-y-1">
              <select
                value={etch.etchType}
                onChange={(e) => {
                  const nextEtchType = e.target.value as EtchConfig['etchType'];
                  const wasWet = isWetEtchType(etch.etchType);
                  const isNextWet = isWetEtchType(nextEtchType);
                  updateEntryStepAtIndex(entry, idx, {
                    ...step,
                    ...(isNextWet && !wasWet ? { side: 'both' as const } : {}),
                    thickness: etch.depth,
                    etch: {
                      ...etch,
                      etchType: nextEtchType,
                      etchRecipeId: undefined,
                      ...(isNextWet ? { edgeRingEnabled: false } : {}),
                    },
                  });
                }}
                className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700/80 text-[10.5px] text-slate-200 focus:outline-none cursor-pointer"
              >
                {SUB_MECHANISM_OPTIONS.etch.map((opt) => (
                  <option key={opt.value} value={opt.value} className="bg-slate-900">
                    {opt.label}
                  </option>
                ))}
              </select>
              <select
                value={etch.etchRecipeId || ''}
                onChange={(e) =>
                  handleApplyEtchRecipeToRow(entry, idx, step, e.target.value)
                }
                className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-[10px] text-amber-300/90 focus:outline-none cursor-pointer"
                title="Linked Etch Rate Library Recipe"
              >
                <option value="">Manual Etch Profile</option>
                {allEtchRecipes.map((r) => (
                  <option key={r.id} value={r.id} className="bg-slate-900">
                    {r.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {step.type === 'strip' && strip && (
            <select
              value={strip.stripType}
              onChange={(e) => {
                const nextStripType = e.target.value as StripConfig['stripType'];
                updateEntryStepAtIndex(entry, idx, {
                  ...step,
                  title: getStripActionTitle(nextStripType),
                  strip: { ...strip, stripType: nextStripType },
                });
              }}
              className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700/80 text-[10.5px] text-slate-200 focus:outline-none cursor-pointer"
            >
              <option value="resist-strip">Resist Strip</option>
              <option value="metal-liftoff">Metal Lift-off</option>
              <option value="sacrificial-release">Sacrificial Release</option>
            </select>
          )}

          {step.type === 'cmp' && cmp && (
            <div className="space-y-1">
              <select
                value={cmp.operation || 'cmp'}
                onChange={(e) =>
                  patchCmp({
                    operation: e.target.value as CmpConfig['operation'],
                  })
                }
                className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700/80 text-[10.5px] text-slate-200 focus:outline-none cursor-pointer"
              >
                <option value="cmp">CMP Planarization</option>
                <option value="grind">Mechanical Grind</option>
                <option value="polish">Fine Polish</option>
              </select>
              <select
                value={cmp.mode}
                onChange={(e) =>
                  patchCmp({ mode: e.target.value as CmpConfig['mode'] })
                }
                className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-[10px] text-slate-400 focus:outline-none cursor-pointer"
              >
                <option value="polish-depth">Fixed Removal Depth</option>
                <option value="stop-on-layer">Stop on Layer</option>
                <option value="target-height">Target Z Height</option>
              </select>
            </div>
          )}

          {step.type === 'bonding' && bonding && (
            <select
              value={bonding.bondingMethod}
              onChange={(e) =>
                patchBonding({
                  bondingMethod: e.target.value as BondingConfig['bondingMethod'],
                })
              }
              className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700/80 text-[10.5px] text-slate-200 focus:outline-none cursor-pointer"
            >
              {SUB_MECHANISM_OPTIONS.bonding.map((opt) => (
                <option key={opt.value} value={opt.value} className="bg-slate-900">
                  {opt.label}
                </option>
              ))}
            </select>
          )}

          {step.type === 'dicing' && dicing && (
            <div className="space-y-1">
              <select
                value={dicing.method}
                onChange={(e) =>
                  patchDicing({
                    method: e.target.value as DicingConfig['method'],
                  })
                }
                className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700/80 text-[10.5px] text-slate-200 focus:outline-none cursor-pointer"
              >
                {SUB_MECHANISM_OPTIONS.dicing.map((opt) => (
                  <option key={opt.value} value={opt.value} className="bg-slate-900">
                    {opt.label}
                  </option>
                ))}
              </select>
              <select
                value={dicing.cutMode}
                onChange={(e) =>
                  patchDicing({
                    cutMode: e.target.value as DicingConfig['cutMode'],
                  })
                }
                className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-[10px] text-slate-400 focus:outline-none cursor-pointer"
              >
                <option value="through-wafer">Through-Wafer Cut</option>
                <option value="partial-depth">Partial Depth Cut</option>
              </select>
            </div>
          )}

          {step.type === 'tape-frame' && tape && (
            <select
              value={tape.action}
              onChange={(e) =>
                patchTape({
                  action: e.target.value as TapeFrameConfig['action'],
                })
              }
              className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700/80 text-[10.5px] text-slate-200 focus:outline-none cursor-pointer"
            >
              <option value="mount">Mount Carrier Tape</option>
              <option value="demount">UV Demount / Release</option>
            </select>
          )}
        </td>

        {/* 6. Wafer Side */}
        <td className="px-2 py-2 align-top min-w-[85px]">
          <select
            value={step.side || 'front'}
            onChange={(e) =>
              updateEntryStepAtIndex(entry, idx, {
                ...step,
                side: e.target.value as ProcessSide,
              })
            }
            className="w-full px-1.5 py-1 rounded bg-slate-950 border border-slate-700/80 focus:border-sky-500 text-[11px] text-slate-200 focus:outline-none cursor-pointer"
          >
            <option value="front">Front</option>
            <option value="back">Back</option>
            {(step.type === 'deposition' ||
              step.type === 'etch' ||
              step.type === 'strip' ||
              step.type === 'cmp' ||
              step.type === 'anneal') && <option value="both">Both</option>}
          </select>
        </td>

        {/* 7. Material / Target / Mask */}
        <td className="px-2 py-2 align-top min-w-[155px] space-y-1">
          {step.type === 'deposition' &&
            renderMaterialSelect(
              entry.flow.materials,
              step.materialId || 'mat_sio2_thermal',
              (matId) => updateEntryStepAtIndex(entry, idx, { ...step, materialId: matId })
            )}

          {step.type === 'lithography' && litho && (
            <div className="space-y-1">
              {renderMaterialSelect(
                filterPhotoresistsByTone(entry.flow.materials, litho.polarity || 'positive'),
                resolveResistMaterialId(
                  litho.polarity || 'positive',
                  litho.resistMaterialId,
                  entry.flow.materials,
                  preferredResists
                ),
                (matId) =>
                  patchLitho({
                    resistMaterialId: matId,
                    resistThickness: getResistDefaultNm(matId),
                  })
              )}
              <div className="flex items-center gap-1">
                <select
                  value={linkedMask?.id || ''}
                  onChange={(e) => {
                    const nextMaskId = e.target.value;
                    if (!nextMaskId) return;
                    const nextFlow = assignMaskToStep(
                      entry.flow,
                      nextMaskId,
                      step.id,
                      activeVar?.id || null
                    );
                    updateEntryFlow(entry, resolveFlowParameters(nextFlow));
                  }}
                  className="flex-1 min-w-0 px-1.5 py-0.5 rounded bg-slate-950 border border-sky-500/35 text-[10px] text-sky-300 focus:outline-none cursor-pointer truncate"
                  title="Assigned Photomask Level"
                >
                  {!linkedMask && <option value="">— No Mask —</option>}
                  {entry.masks.map((m) => (
                    <option key={m.id} value={m.id} className="bg-slate-900">
                      {m.layerCode ||
                        (m.levelNumber ? `LVL-${formatMaskLevelTag(m.levelNumber)}` : 'MASK')}
                      : {m.name}
                    </option>
                  ))}
                </select>
                {linkedMask && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!entry.isActive && onSelectSubstrate) {
                        onSelectSubstrate(entry.substrateId);
                      }
                      onOpenMaskLevelsModal(linkedMask.id);
                    }}
                    className="p-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-400"
                    title="Open in Mask Manager"
                  >
                    <Scan className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
          )}

          {step.type === 'etch' &&
            etch &&
            renderMaterialSelect(
              entry.flow.materials,
              etch.targetMaterialId || 'all',
              (matId) => patchEtch({ targetMaterialId: matId }),
              { includeAllOption: true, allLabel: 'All Exposed Materials' }
            )}

          {(step.type === 'strip' || step.type === 'liftoff') && strip && (
            <div className="space-y-1">
              {strip.stripType === 'sacrificial-release' ? (
                renderMaterialSelect(
                  entry.flow.materials,
                  strip.targetMaterialId || 'mat_sio2_thermal',
                  (matId) => patchStrip({ targetMaterialId: matId })
                )
              ) : (
                <span className="inline-block text-[10.5px] text-slate-400 font-mono">
                  {strip.stripType === 'metal-liftoff'
                    ? 'Lifts resist + top metal'
                    : 'Strips photoresist'}
                </span>
              )}
            </div>
          )}

          {step.type === 'cmp' && cmp && (
            <div>
              {cmp.mode === 'stop-on-layer' ? (
                renderMaterialSelect(
                  entry.flow.materials,
                  cmp.stopMaterialId || 'mat_si3n4',
                  (matId) => patchCmp({ stopMaterialId: matId })
                )
              ) : (
                <span className="text-[10.5px] text-slate-500">
                  {cmp.mode === 'target-height' ? 'Levels to Z target' : 'Uniform polish'}
                </span>
              )}
            </div>
          )}

          {step.type === 'tape-frame' &&
            tape &&
            renderMaterialSelect(
              entry.flow.materials,
              tape.tapeMaterialId || 'mat_dicing_tape',
              (matId) => patchTape({ tapeMaterialId: matId })
            )}

          {step.type === 'bonding' && bonding && (
            <div className="space-y-1 text-[10.5px]">
              <select
                value={bonding.incomingFace || 'front'}
                onChange={(e) =>
                  patchBonding({
                    incomingFace: e.target.value as 'front' | 'back',
                  })
                }
                className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700/80 text-[10.5px] text-slate-200 focus:outline-none cursor-pointer"
                title="Incoming Wafer Bond Face"
              >
                <option value="front">Face: Incoming Front</option>
                <option value="back">Face: Incoming Back</option>
              </select>
              <span className="block text-[10px] text-slate-400 truncate">
                {bonding.sourceType === 'project-substrate'
                  ? (bonding.sourceSubstrateId &&
                      projectContext?.substratesById[bonding.sourceSubstrateId]?.name) ||
                    bonding.importedFlowTitle ||
                    bonding.sourceSubstrateId ||
                    'Project Wafer'
                  : bonding.sourceType === 'imported-flow'
                  ? bonding.importedFlowTitle || 'Imported Flow Wafer'
                  : `${bonding.customLayers?.length || 0} cap layer(s)`}
              </span>
            </div>
          )}

          {step.type === 'dicing' && dicing && (
            <span className="inline-block px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-[10.5px] font-mono text-slate-300">
              {dicing.streets?.length || 0} dicing{' '}
              {(dicing.streets?.length || 0) === 1 ? 'street' : 'streets'}
            </span>
          )}

          {(step.type === 'anneal' || step.type === 'substrate') && (
            <span className="text-[10.5px] text-slate-500">
              {step.toolRecipe?.temperature || 'Thermal step'}
            </span>
          )}
        </td>

        {/* 8. Primary Spec (Thickness / Depth / Resist Thick / Kerf / Time) */}
        <td className="px-2 py-2 align-top min-w-[145px]">
          {step.type === 'deposition' && dep && (
            <ParametricThicknessInput
              valueNm={dep.thickness ?? step.thickness ?? 100}
              onChangeNm={(nm) => patchDep({ thickness: Math.max(1, nm) })}
              unit={thicknessUnit}
              minNm={1}
              stepNm={25}
              expression={step.paramBindings?.['deposition.thickness']}
              variables={entry.variables}
              waferWidth={entry.flow.substrateWidth}
              suggestedVarName="dep_thick"
              targetLabel="Deposition Thickness"
              onChangeExpression={(expr) =>
                bindStepParam(entry, idx, step, 'deposition.thickness', expr)
              }
              onCreateAndBind={(name, val, u, desc) =>
                createAndBindStepParam(
                  entry,
                  idx,
                  step,
                  'deposition.thickness',
                  name,
                  val,
                  u,
                  desc
                )
              }
              onOpenVariablesModal={() => {
                if (!entry.isActive && onSelectSubstrate) {
                  onSelectSubstrate(entry.substrateId);
                }
                onOpenVariablesModal();
              }}
            />
          )}

          {step.type === 'lithography' && litho && (
            <ParametricThicknessInput
              valueNm={
                litho.resistThickness ?? getResistDefaultNm(litho.resistMaterialId)
              }
              onChangeNm={(nm) => patchLitho({ resistThickness: Math.max(10, nm) })}
              unit={thicknessUnit}
              minNm={10}
              stepNm={50}
              expression={step.paramBindings?.['lithography.resistThickness']}
              variables={entry.variables}
              waferWidth={entry.flow.substrateWidth}
              suggestedVarName="resist_thick"
              targetLabel="Resist Thickness"
              onChangeExpression={(expr) =>
                bindStepParam(entry, idx, step, 'lithography.resistThickness', expr)
              }
              onCreateAndBind={(name, val, u, desc) =>
                createAndBindStepParam(
                  entry,
                  idx,
                  step,
                  'lithography.resistThickness',
                  name,
                  val,
                  u,
                  desc
                )
              }
              onOpenVariablesModal={() => {
                if (!entry.isActive && onSelectSubstrate) {
                  onSelectSubstrate(entry.substrateId);
                }
                onOpenVariablesModal();
              }}
            />
          )}

          {step.type === 'etch' && etch && (
            <div className="space-y-1">
              {etch.rateMode === 'time-rate' && etch.etchRecipeId ? (
                <div className="space-y-1">
                  <div className="flex items-center gap-1">
                    {step.paramBindings?.['etch.etchTimeSec'] ? (
                      <button
                        type="button"
                        onClick={() =>
                          setOpenBindingKey(
                            openBindingKey === `${rowKey}:etch.etchTimeSec`
                              ? null
                              : `${rowKey}:etch.etchTimeSec`
                          )
                        }
                        className="flex-1 px-1.5 py-0.5 rounded bg-violet-950/40 border border-violet-500/50 text-[10.5px] font-mono text-violet-200 text-left truncate"
                      >
                        {etch.etchTimeSec ?? 60} s (={step.paramBindings['etch.etchTimeSec']})
                      </button>
                    ) : (
                      <BufferedNumberCell
                        value={etch.etchTimeSec ?? 60}
                        onChange={(sec) => {
                          const nextDepth =
                            etchRefRate > 0
                              ? Math.max(5, Math.round((etchRefRate * sec) / 60))
                              : etch.depth;
                          patchEtch({ etchTimeSec: Math.max(1, sec), depth: nextDepth });
                        }}
                        min={1}
                        step={5}
                        decimals={1}
                        suffix="s"
                        className="flex-1"
                      />
                    )}
                    <ParamBindingBadge
                      expression={step.paramBindings?.['etch.etchTimeSec']}
                      isOpen={openBindingKey === `${rowKey}:etch.etchTimeSec`}
                      onToggle={() =>
                        setOpenBindingKey(
                          openBindingKey === `${rowKey}:etch.etchTimeSec`
                            ? null
                            : `${rowKey}:etch.etchTimeSec`
                        )
                      }
                      compact
                    />
                  </div>
                  {openBindingKey === `${rowKey}:etch.etchTimeSec` && (
                    <ParamBindingPanel
                      expression={step.paramBindings?.['etch.etchTimeSec']}
                      variables={entry.variables}
                      waferWidth={entry.flow.substrateWidth}
                      currentValue={etch.etchTimeSec ?? 60}
                      unit="sec"
                      suggestedVarName="etch_time"
                      targetLabel="Etch Duration (s)"
                      onChangeExpression={(expr) =>
                        bindStepParam(entry, idx, step, 'etch.etchTimeSec', expr)
                      }
                      onCreateAndBind={(name, val, u, desc) =>
                        createAndBindStepParam(
                          entry,
                          idx,
                          step,
                          'etch.etchTimeSec',
                          name,
                          val,
                          u,
                          desc
                        )
                      }
                      onOpenVariablesModal={() => {
                        if (!entry.isActive && onSelectSubstrate) {
                          onSelectSubstrate(entry.substrateId);
                        }
                        onOpenVariablesModal();
                      }}
                      onClose={() => setOpenBindingKey(null)}
                    />
                  )}
                  <div className="text-[10px] font-mono text-amber-300/90">
                    ≈ {formatThickness(etch.depth, thicknessUnit)}
                  </div>
                </div>
              ) : (
                <ParametricThicknessInput
                  valueNm={etch.depth ?? step.thickness ?? 200}
                  onChangeNm={(nm) => patchEtch({ depth: Math.max(1, nm) })}
                  unit={thicknessUnit}
                  minNm={1}
                  stepNm={25}
                  expression={step.paramBindings?.['etch.depth']}
                  variables={entry.variables}
                  waferWidth={entry.flow.substrateWidth}
                  suggestedVarName="etch_depth"
                  targetLabel="Etch Depth"
                  onChangeExpression={(expr) =>
                    bindStepParam(entry, idx, step, 'etch.depth', expr)
                  }
                  onCreateAndBind={(name, val, u, desc) =>
                    createAndBindStepParam(
                      entry,
                      idx,
                      step,
                      'etch.depth',
                      name,
                      val,
                      u,
                      desc
                    )
                  }
                  onOpenVariablesModal={() => {
                    if (!entry.isActive && onSelectSubstrate) {
                      onSelectSubstrate(entry.substrateId);
                    }
                    onOpenVariablesModal();
                  }}
                />
              )}
            </div>
          )}

          {step.type === 'cmp' && cmp && (
            <>
              {cmp.mode === 'polish-depth' && (
                <ParametricThicknessInput
                  valueNm={cmp.depth ?? 250}
                  onChangeNm={(nm) => patchCmp({ depth: Math.max(1, nm) })}
                  unit={thicknessUnit}
                  minNm={1}
                  stepNm={25}
                  expression={step.paramBindings?.['cmp.depth']}
                  variables={entry.variables}
                  waferWidth={entry.flow.substrateWidth}
                  suggestedVarName="cmp_depth"
                  targetLabel="CMP Removal Depth"
                  onChangeExpression={(expr) =>
                    bindStepParam(entry, idx, step, 'cmp.depth', expr)
                  }
                  onCreateAndBind={(name, val, u, desc) =>
                    createAndBindStepParam(entry, idx, step, 'cmp.depth', name, val, u, desc)
                  }
                  onOpenVariablesModal={() => {
                    if (!entry.isActive && onSelectSubstrate) {
                      onSelectSubstrate(entry.substrateId);
                    }
                    onOpenVariablesModal();
                  }}
                />
              )}
              {cmp.mode === 'target-height' && (
                <ParametricThicknessInput
                  valueNm={cmp.targetHeight ?? 3000}
                  onChangeNm={(nm) => patchCmp({ targetHeight: Math.max(0, nm) })}
                  unit={thicknessUnit}
                  minNm={0}
                  stepNm={50}
                  expression={step.paramBindings?.['cmp.targetHeight']}
                  variables={entry.variables}
                  waferWidth={entry.flow.substrateWidth}
                  suggestedVarName="cmp_target_z"
                  targetLabel="CMP Target Height"
                  onChangeExpression={(expr) =>
                    bindStepParam(entry, idx, step, 'cmp.targetHeight', expr)
                  }
                  onCreateAndBind={(name, val, u, desc) =>
                    createAndBindStepParam(
                      entry,
                      idx,
                      step,
                      'cmp.targetHeight',
                      name,
                      val,
                      u,
                      desc
                    )
                  }
                  onOpenVariablesModal={() => {
                    if (!entry.isActive && onSelectSubstrate) {
                      onSelectSubstrate(entry.substrateId);
                    }
                    onOpenVariablesModal();
                  }}
                />
              )}
              {cmp.mode === 'stop-on-layer' && (
                <span className="inline-block px-1.5 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/30 text-[10px] text-cyan-300 font-mono">
                  Stop-on-Film
                </span>
              )}
            </>
          )}

          {step.type === 'dicing' && dicing && (
            <div className="space-y-1">
              <div className="text-[9.5px] text-slate-400">Kerf Width</div>
              <ParametricThicknessInput
                valueNm={dicing.kerfWidth ?? 400}
                onChangeNm={(nm) => patchDicing({ kerfWidth: Math.max(10, nm) })}
                unit={thicknessUnit}
                minNm={10}
                stepNm={25}
                expression={step.paramBindings?.['dicing.kerfWidth']}
                variables={entry.variables}
                waferWidth={entry.flow.substrateWidth}
                suggestedVarName="kerf_width"
                targetLabel="Dicing Kerf Width"
                onChangeExpression={(expr) =>
                  bindStepParam(entry, idx, step, 'dicing.kerfWidth', expr)
                }
                onCreateAndBind={(name, val, u, desc) =>
                  createAndBindStepParam(
                    entry,
                    idx,
                    step,
                    'dicing.kerfWidth',
                    name,
                    val,
                    u,
                    desc
                  )
                }
                onOpenVariablesModal={() => {
                  if (!entry.isActive && onSelectSubstrate) {
                    onSelectSubstrate(entry.substrateId);
                  }
                  onOpenVariablesModal();
                }}
              />
            </div>
          )}

          {step.type === 'tape-frame' && tape && (
            <>
              {tape.action === 'mount' ? (
                <ParametricThicknessInput
                  valueNm={tape.thickness ?? 600}
                  onChangeNm={(nm) => patchTape({ thickness: Math.max(20, nm) })}
                  unit={thicknessUnit}
                  minNm={20}
                  stepNm={50}
                  expression={step.paramBindings?.['tapeFrame.thickness']}
                  variables={entry.variables}
                  waferWidth={entry.flow.substrateWidth}
                  suggestedVarName="tape_thick"
                  targetLabel="Tape Thickness"
                  onChangeExpression={(expr) =>
                    bindStepParam(entry, idx, step, 'tapeFrame.thickness', expr)
                  }
                  onCreateAndBind={(name, val, u, desc) =>
                    createAndBindStepParam(
                      entry,
                      idx,
                      step,
                      'tapeFrame.thickness',
                      name,
                      val,
                      u,
                      desc
                    )
                  }
                  onOpenVariablesModal={() => {
                    if (!entry.isActive && onSelectSubstrate) {
                      onSelectSubstrate(entry.substrateId);
                    }
                    onOpenVariablesModal();
                  }}
                />
              ) : (
                <span className="text-[10.5px] text-slate-500">UV Demount</span>
              )}
            </>
          )}

          {step.type === 'bonding' && bonding && (
            <span className="text-[10.5px] font-mono text-slate-300">
              {bonding.interfaceLayer?.enabled
                ? `Ifc: ${formatThickness(bonding.interfaceLayer.thickness, thicknessUnit)}`
                : 'Direct Interface'}
            </span>
          )}

          {(step.type === 'strip' ||
            step.type === 'liftoff' ||
            step.type === 'anneal' ||
            step.type === 'substrate') && (
            <span className="text-[10.5px] text-slate-500">—</span>
          )}
        </td>

        {/* 9. Secondary Parameters */}
        <td className="px-2 py-2 align-top min-w-[175px]">
          {step.type === 'deposition' && dep && (() => {
            const isSpinCoat = dep.depositionType === 'spin-coat' || dep.method === 'Spin Coat';
            const isDryFilm = dep.depositionType === 'dry-film' || dep.method === 'Dry Film Lamination';
            const isPlating =
              dep.depositionType === 'bottom-up' ||
              dep.method === 'Electroplating' ||
              dep.method === 'Electroless Plating';
            const isPvd = dep.method === 'Sputter' || dep.method === 'E-Beam Evaporation';

            if (isSpinCoat) {
              return (
                <div className="text-[10px]">
                  <label className="space-y-0.5 block max-w-[95px]">
                    <span className="block text-slate-400">Planar %</span>
                    <BufferedNumberCell
                      value={dep.planarization ?? 100}
                      onChange={(v) => patchDep({ planarization: v })}
                      min={0}
                      max={100}
                      step={5}
                      decimals={0}
                      suffix="%"
                    />
                  </label>
                </div>
              );
            }

            if (isDryFilm) {
              return (
                <div className="text-[10px]">
                  <label className="space-y-0.5 block max-w-[95px]">
                    <span className="block text-slate-400">Sag %</span>
                    <BufferedNumberCell
                      value={dep.laminationSag ?? 0}
                      onChange={(v) => patchDep({ laminationSag: v })}
                      min={0}
                      max={100}
                      step={5}
                      decimals={0}
                      suffix="%"
                    />
                  </label>
                </div>
              );
            }

            if (isPlating) {
              return (
                <div className="space-y-1 text-[10px]">
                  <label className="inline-flex items-center gap-1 text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(dep.platingSelective)}
                      onChange={(e) => patchDep({ platingSelective: e.target.checked })}
                      className="rounded border-slate-600 bg-slate-950 text-sky-500 focus:ring-0"
                    />
                    <span>Selective plating</span>
                  </label>
                  {dep.platingSelective && (
                    <select
                      value={dep.platingSeedScope || 'conductive'}
                      onChange={(e) =>
                        patchDep({
                          platingSeedScope: e.target.value as 'conductive' | 'metal-only',
                        })
                      }
                      className="w-full px-1 py-0.5 rounded bg-slate-950 border border-slate-700/80 text-[10px] text-slate-200 focus:outline-none cursor-pointer"
                      title="Plating seed surface scope"
                    >
                      <option value="conductive">Seed: Metal + Si</option>
                      <option value="metal-only">Seed: Metal Only</option>
                    </select>
                  )}
                </div>
              );
            }

            const isSemiConformal = dep.depositionType === 'semi-conformal';
            const isDirectional = dep.depositionType === 'directional';

            return (
              <div className="space-y-1 text-[10px]">
                {isSemiConformal ? (
                  <div className="grid grid-cols-2 gap-1.5">
                    <label className="space-y-0.5">
                      <span className="block text-slate-400">Step Cov</span>
                      <BufferedNumberCell
                        value={dep.stepCoverage ?? 60}
                        onChange={(v) => patchDep({ stepCoverage: v })}
                        min={10}
                        max={100}
                        step={5}
                        decimals={0}
                        suffix="%"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1 text-slate-300 cursor-pointer self-end pb-1">
                      <input
                        type="checkbox"
                        checked={Boolean(dep.convexCornerEffect)}
                        onChange={(e) => patchDep({ convexCornerEffect: e.target.checked })}
                        className="rounded border-slate-600 bg-slate-950 text-sky-500 focus:ring-0"
                      />
                      <span title="Enhanced deposition around convex corners (bread-loafing)">
                        Bread-loaf
                      </span>
                    </label>
                  </div>
                ) : isDirectional ? (
                  <label className="space-y-0.5 block max-w-[95px]">
                    <span className="block text-slate-400">Tilt Angle</span>
                    <BufferedNumberCell
                      value={dep.tiltAngle ?? 0}
                      onChange={(v) => patchDep({ tiltAngle: v })}
                      min={-75}
                      max={75}
                      step={5}
                      decimals={0}
                      suffix="°"
                    />
                  </label>
                ) : (
                  <label className="inline-flex items-center gap-1 text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(dep.convexCornerEffect)}
                      onChange={(e) => patchDep({ convexCornerEffect: e.target.checked })}
                      className="rounded border-slate-600 bg-slate-950 text-sky-500 focus:ring-0"
                    />
                    <span title="Enhanced deposition around convex corners (bread-loafing)">
                      Bread-loaf
                    </span>
                  </label>
                )}
                {isPvd && (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 border-t border-slate-800/80">
                    <label
                      className="inline-flex items-center gap-1 text-slate-300 cursor-pointer shrink-0"
                      title="PVD shadow/clip ring shielding wafer bevel & perimeter"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(dep.edgeShadowShieldEnabled)}
                        onChange={(e) =>
                          patchDep({
                            edgeShadowShieldEnabled: e.target.checked,
                            edgeShadowShieldMm: dep.edgeShadowShieldMm ?? 2.0,
                          })
                        }
                        className="rounded border-slate-600 bg-slate-950 text-cyan-500 focus:ring-0"
                      />
                      <span className={dep.edgeShadowShieldEnabled ? 'text-cyan-300' : undefined}>
                        Shadow Shield
                      </span>
                    </label>
                    {dep.edgeShadowShieldEnabled && (
                      <div className="w-[62px] shrink-0">
                        <BufferedNumberCell
                          value={dep.edgeShadowShieldMm ?? 2.0}
                          onChange={(v) =>
                            patchDep({ edgeShadowShieldMm: Math.max(0.5, Math.min(6.0, v)) })
                          }
                          min={0.5}
                          max={6.0}
                          step={0.1}
                          decimals={1}
                          suffix="mm"
                          title="Shadow shield exclusion width from wafer edge (mm)"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {step.type === 'lithography' && litho && (
            <div className="space-y-1.5 text-[10px]">
              <div className="grid grid-cols-3 gap-1">
                <select
                  value={litho.polarity}
                  onChange={(e) => {
                    const nextPolarity = e.target.value as 'positive' | 'negative';
                    const nextResistId = resolveResistMaterialId(
                      nextPolarity,
                      litho.resistMaterialId,
                      entry.flow.materials,
                      preferredResists
                    );
                    patchLitho({
                      polarity: nextPolarity,
                      resistMaterialId: nextResistId,
                      ...(nextResistId !== litho.resistMaterialId
                        ? { resistThickness: getResistDefaultNm(nextResistId) }
                        : {}),
                    });
                  }}
                  className="px-1 py-0.5 rounded bg-slate-950 border border-slate-700/80 text-[10px] text-slate-200 focus:outline-none cursor-pointer"
                  title="Resist Tone"
                >
                  <option value="positive">Pos</option>
                  <option value="negative">Neg</option>
                </select>
                <select
                  value={litho.maskField || 'dark-field'}
                  onChange={(e) =>
                    patchLitho({
                      maskField: e.target.value as LithographyConfig['maskField'],
                    })
                  }
                  className="px-1 py-0.5 rounded bg-slate-950 border border-slate-700/80 text-[10px] text-slate-200 focus:outline-none cursor-pointer"
                  title="Mask Field"
                >
                  <option value="dark-field">Dark</option>
                  <option value="light-field">Light</option>
                </select>
                <BufferedNumberCell
                  value={litho.sidewallAngle ?? 90}
                  onChange={(v) => patchLitho({ sidewallAngle: v })}
                  min={45}
                  max={135}
                  step={1}
                  decimals={1}
                  suffix="°"
                  title="Resist Sidewall Angle (°)"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <label className="inline-flex items-center gap-1 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(litho.definesAlignmentMarks)}
                    onChange={(e) =>
                      patchLitho({ definesAlignmentMarks: e.target.checked })
                    }
                    className="rounded border-slate-600 bg-slate-950 text-sky-500 focus:ring-0"
                  />
                  <span>Align Marks</span>
                </label>
                <span className="text-slate-500 font-mono">
                  {litho.windows?.length || 0} win
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 border-t border-slate-800/80">
                <div className="w-[62px] shrink-0" title={litho.coatMethod === 'dry-film' ? 'Dry-film lamination sag (%)' : 'Spin-coat planarization (%)'}>
                  {litho.coatMethod === 'dry-film' ? (
                    <BufferedNumberCell
                      value={litho.laminationSag ?? 0}
                      onChange={(v) => patchLitho({ laminationSag: v })}
                      min={0}
                      max={100}
                      step={5}
                      decimals={0}
                      suffix="% sag"
                    />
                  ) : (
                    <BufferedNumberCell
                      value={litho.planarization ?? 100}
                      onChange={(v) => patchLitho({ planarization: v })}
                      min={0}
                      max={100}
                      step={5}
                      decimals={0}
                      suffix="% pln"
                    />
                  )}
                </div>
                <label
                  className="inline-flex items-center gap-1 text-slate-300 cursor-pointer shrink-0"
                  title={litho.coatMethod === 'dry-film' ? 'Edge pullback / exclusion from wafer edge' : 'Frontside Edge Bead Removal (EBR)'}
                >
                  <input
                    type="checkbox"
                    checked={Boolean(litho.ebrEnabled)}
                    onChange={(e) => {
                      const nextEbr = e.target.checked;
                      patchLitho({
                        ebrEnabled: nextEbr,
                        ebrWidthMm: litho.ebrWidthMm ?? 2.0,
                        ebrBacksideRinse:
                          litho.coatMethod === 'dry-film'
                            ? litho.ebrBacksideRinse
                            : litho.ebrBacksideRinse ?? nextEbr,
                      });
                    }}
                    className="rounded border-slate-600 bg-slate-950 text-cyan-500 focus:ring-0"
                  />
                  <span className={litho.ebrEnabled ? 'text-cyan-300' : undefined}>EBR</span>
                </label>
                {litho.ebrEnabled && (
                  <div className="w-[62px] shrink-0">
                    <BufferedNumberCell
                      value={litho.ebrWidthMm ?? 2.0}
                      onChange={(v) =>
                        patchLitho({ ebrWidthMm: Math.max(0.5, Math.min(5.0, v)) })
                      }
                      min={0.5}
                      max={5.0}
                      step={0.1}
                      decimals={1}
                      suffix="mm"
                      title="EBR Cut Width from wafer edge (mm)"
                    />
                  </div>
                )}
                {litho.coatMethod !== 'dry-film' && (
                  <label
                    className="inline-flex items-center gap-1 text-slate-300 cursor-pointer shrink-0"
                    title="Include backside bevel solvent rinse (independent of frontside EBR)"
                  >
                    <input
                      type="checkbox"
                      checked={
                        litho.ebrBacksideRinse !== undefined
                          ? Boolean(litho.ebrBacksideRinse)
                          : Boolean(litho.ebrEnabled)
                      }
                      onChange={(e) =>
                        patchLitho({ ebrBacksideRinse: e.target.checked })
                      }
                      className="rounded border-slate-600 bg-slate-950 text-cyan-500 focus:ring-0"
                    />
                    <span
                      className={
                        (
                          litho.ebrBacksideRinse !== undefined
                            ? litho.ebrBacksideRinse
                            : litho.ebrEnabled
                        )
                          ? 'text-cyan-300'
                          : undefined
                      }
                    >
                      BS Rinse
                    </span>
                  </label>
                )}
              </div>
              {litho.coatMethod === 'lor-bilayer' && (
                <div className="grid grid-cols-2 gap-1 pt-0.5 border-t border-slate-800/80">
                  <label className="space-y-0.5">
                    <span className="block text-violet-300">LOR Thick (nm)</span>
                    <BufferedNumberCell
                      value={litho.lorThickness ?? getResistDefaultNm('mat_pr_lor')}
                      onChange={(v) => patchLitho({ lorThickness: Math.max(20, v) })}
                      min={20}
                      step={25}
                      decimals={0}
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="block text-violet-300">Undercut (nm)</span>
                    <BufferedNumberCell
                      value={litho.lorUndercut ?? 350}
                      onChange={(v) => patchLitho({ lorUndercut: Math.max(0, v) })}
                      min={0}
                      step={25}
                      decimals={0}
                    />
                  </label>
                </div>
              )}
            </div>
          )}

          {step.type === 'etch' && etch && (() => {
            const isWet = etch.etchType === 'wet-isotropic' || etch.etchType === 'wet-koh';
            const isKoh = etch.etchType === 'wet-koh';
            const isWetIso = etch.etchType === 'wet-isotropic';
            const isAshing = etch.etchType === 'ashing';
            const isBosch = etch.etchType === 'drie-bosch';
            const showIsotropy = !isKoh;
            const showWallAngle = !isWetIso && !isAshing;

            return (
              <div className="space-y-1 text-[10px]">
                <div className={`grid gap-1 ${showIsotropy && showWallAngle ? 'grid-cols-3' : 'grid-cols-2'}`}>
                  {showIsotropy && (
                    <label className="space-y-0.5">
                      <span className="block text-slate-400">Isotropy</span>
                      <BufferedNumberCell
                        value={etch.isotropy ?? 0.05}
                        onChange={(v) => patchEtch({ isotropy: v })}
                        min={0}
                        max={1}
                        step={0.05}
                        decimals={2}
                      />
                    </label>
                  )}
                  {showWallAngle && (
                    <label className="space-y-0.5">
                      <span className="block text-slate-400">Wall °</span>
                      <BufferedNumberCell
                        value={etch.sidewallAngle ?? (isKoh ? 54.7 : 90)}
                        onChange={(v) => patchEtch({ sidewallAngle: v })}
                        min={30}
                        max={120}
                        step={1}
                        decimals={1}
                        suffix="°"
                      />
                    </label>
                  )}
                  <label className="space-y-0.5">
                    <span className="block text-slate-400">Mode</span>
                    <select
                      value={etch.rateMode || 'manual'}
                      disabled={!etch.etchRecipeId}
                      onChange={(e) =>
                        patchEtch({
                          rateMode: e.target.value as 'manual' | 'time-rate',
                        })
                      }
                      className="w-full px-1 py-0.5 rounded bg-slate-950 border border-slate-700/80 text-[10px] text-slate-200 focus:outline-none disabled:opacity-45 cursor-pointer"
                      title={
                        etch.etchRecipeId
                          ? 'Depth vs Time-Rate mode'
                          : 'Select an Etch Recipe to enable Time-Rate mode'
                      }
                    >
                      <option value="manual">Depth</option>
                      <option value="time-rate">Time</option>
                    </select>
                  </label>
                </div>
                <div className="pt-0.5">
                  {renderMaterialSelect(
                    entry.flow.materials,
                    etch.stopLayerMaterialId || '',
                    (matId) =>
                      patchEtch({ stopLayerMaterialId: matId || undefined }),
                    { includeNoneOption: true, noneLabel: 'Stop: None' }
                  )}
                </div>
                {!isWet && (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 border-t border-slate-800/80">
                    {!isAshing && (
                      <label
                        className="inline-flex items-center gap-1 text-slate-300 cursor-pointer shrink-0"
                        title="Aspect Ratio Dependent Etching (RIE lag)"
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(etch.ardeEnabled)}
                          onChange={(e) => patchEtch({ ardeEnabled: e.target.checked })}
                          className="rounded border-slate-600 bg-slate-950 text-sky-500 focus:ring-0"
                        />
                        <span>ARDE</span>
                      </label>
                    )}
                    {isBosch && (
                      <>
                        <label
                          className="inline-flex items-center gap-1 text-slate-300 cursor-pointer shrink-0"
                          title="Bosch DRIE sidewall scallops"
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(etch.scallopEffect)}
                            onChange={(e) => patchEtch({ scallopEffect: e.target.checked })}
                            className="rounded border-slate-600 bg-slate-950 text-sky-500 focus:ring-0"
                          />
                          <span>Scallop</span>
                        </label>
                        <label
                          className="inline-flex items-center gap-1 text-slate-300 cursor-pointer shrink-0"
                          title="Lateral footing/notching on oxide stop"
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(etch.oxideNotchEffect)}
                            onChange={(e) => patchEtch({ oxideNotchEffect: e.target.checked })}
                            className="rounded border-slate-600 bg-slate-950 text-sky-500 focus:ring-0"
                          />
                          <span>Notch</span>
                        </label>
                      </>
                    )}
                    <label
                      className="inline-flex items-center gap-1 text-slate-300 cursor-pointer shrink-0"
                      title="Dry-etch hardware edge ring protecting wafer perimeter"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(etch.edgeRingEnabled)}
                        onChange={(e) =>
                          patchEtch({
                            edgeRingEnabled: e.target.checked,
                            edgeRingExclusionMm: etch.edgeRingExclusionMm ?? 2.0,
                          })
                        }
                        className="rounded border-slate-600 bg-slate-950 text-cyan-500 focus:ring-0"
                      />
                      <span className={etch.edgeRingEnabled ? 'text-cyan-300' : undefined}>
                        Edge Ring
                      </span>
                    </label>
                    {etch.edgeRingEnabled && (
                      <div className="w-[62px] shrink-0">
                        <BufferedNumberCell
                          value={etch.edgeRingExclusionMm ?? 2.0}
                          onChange={(v) =>
                            patchEtch({ edgeRingExclusionMm: Math.max(0.5, Math.min(6.0, v)) })
                          }
                          min={0.5}
                          max={6.0}
                          step={0.1}
                          decimals={1}
                          suffix="mm"
                          title="Edge ring exclusion width (mm)"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {(step.type === 'strip' || step.type === 'liftoff') && strip && (
            <div className="space-y-1 text-[10px]">
              <input
                type="text"
                value={strip.solvent || ''}
                onChange={(e) => patchStrip({ solvent: e.target.value })}
                placeholder="Solvent / plasma chemistry"
                className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700/80 text-[10.5px] text-slate-200 focus:outline-none"
              />
              {strip.stripType === 'sacrificial-release' && (
                <select
                  value={strip.releaseScope || 'all'}
                  onChange={(e) =>
                    patchStrip({
                      releaseScope: e.target.value as 'all' | 'regions',
                    })
                  }
                  className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-[10px] text-slate-300 focus:outline-none cursor-pointer"
                >
                  <option value="all">Release: All Exposed</option>
                  <option value="regions">
                    Release: Regions ({strip.releaseRegions?.length || 0})
                  </option>
                </select>
              )}
            </div>
          )}

          {step.type === 'cmp' && cmp && (
            cmp.operation === 'grind' ? (
              <input
                type="text"
                value={step.notes || ''}
                onChange={(e) =>
                  updateEntryStepAtIndex(entry, idx, { ...step, notes: e.target.value })
                }
                placeholder="Grind notes..."
                className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700/80 text-[10.5px] text-slate-300 focus:outline-none"
              />
            ) : (
              <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                <label className="space-y-0.5">
                  <span className="block text-slate-400">Dishing</span>
                  <BufferedNumberCell
                    value={cmp.dishing ?? 0}
                    onChange={(v) => patchCmp({ dishing: v })}
                    min={0}
                    max={100}
                    step={5}
                    decimals={0}
                    suffix="%"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="block text-slate-400">Erosion</span>
                  <BufferedNumberCell
                    value={cmp.erosion ?? 0}
                    onChange={(v) => patchCmp({ erosion: v })}
                    min={0}
                    max={100}
                    step={5}
                    decimals={0}
                    suffix="%"
                  />
                </label>
              </div>
            )
          )}

          {step.type === 'dicing' && dicing && (
            <div className="grid grid-cols-2 gap-1.5 text-[10px]">
              <label className="space-y-0.5">
                <span className="block text-slate-400">Wall °</span>
                <BufferedNumberCell
                  value={dicing.sidewallAngle ?? 90}
                  onChange={(v) => patchDicing({ sidewallAngle: v })}
                  min={45}
                  max={90}
                  step={1}
                  decimals={0}
                  suffix="°"
                />
              </label>
              {dicing.cutMode === 'partial-depth' ? (
                <label className="space-y-0.5">
                  <span className="block text-slate-400">Depth (nm)</span>
                  <BufferedNumberCell
                    value={dicing.cutDepth ?? 1500}
                    onChange={(v) => patchDicing({ cutDepth: Math.max(10, v) })}
                    min={10}
                    step={50}
                    decimals={0}
                  />
                </label>
              ) : (
                <label className="space-y-0.5">
                  <span className="block text-slate-400">Overcut (nm)</span>
                  <BufferedNumberCell
                    value={dicing.tapeOvercut ?? 120}
                    onChange={(v) => patchDicing({ tapeOvercut: Math.max(0, v) })}
                    min={0}
                    step={20}
                    decimals={0}
                  />
                </label>
              )}
            </div>
          )}

          {step.type === 'tape-frame' && tape && (
            <div className="flex items-center gap-2 text-[10px]">
              <select
                value={tape.conformality}
                onChange={(e) =>
                  patchTape({
                    conformality: e.target.value as 'flat' | 'conformal',
                  })
                }
                className="flex-1 px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700/80 text-[10.5px] text-slate-200 focus:outline-none cursor-pointer"
              >
                <option value="flat">Flat Bridge</option>
                <option value="conformal">Conformal</option>
              </select>
              <label className="inline-flex items-center gap-1 text-slate-300 cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={tape.showFrame}
                  onChange={(e) => patchTape({ showFrame: e.target.checked })}
                  className="rounded border-slate-600 bg-slate-950 text-sky-500 focus:ring-0"
                />
                <span>Frame</span>
              </label>
            </div>
          )}

          {step.type === 'bonding' && bonding && (
            <div className="flex items-center gap-2 text-[10px]">
              <select
                value={bonding.widthMismatchMode || 'rescale'}
                onChange={(e) =>
                  patchBonding({
                    widthMismatchMode: e.target.value as 'rescale' | 'crop-pad',
                  })
                }
                className="flex-1 px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700/80 text-[10.5px] text-slate-200 focus:outline-none cursor-pointer"
              >
                <option value="rescale">Rescale Width</option>
                <option value="crop-pad">Crop / Pad</option>
              </select>
              <label className="inline-flex items-center gap-1 text-slate-300 cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={Boolean(bonding.mirrorHorizontal)}
                  onChange={(e) =>
                    patchBonding({ mirrorHorizontal: e.target.checked })
                  }
                  className="rounded border-slate-600 bg-slate-950 text-sky-500 focus:ring-0"
                />
                <span>Mirror</span>
              </label>
            </div>
          )}

          {step.type === 'anneal' && anneal && (
            <div className="space-y-1 text-[10px]">
              <div className="grid grid-cols-3 gap-1">
                <label className="space-y-0.5">
                  <span className="block text-slate-400">Temp</span>
                  <BufferedNumberCell
                    value={anneal.temperatureC ?? 900}
                    onChange={(v) => patchAnneal({ temperatureC: Math.max(0, v) })}
                    min={0}
                    max={1500}
                    step={25}
                    decimals={0}
                    suffix="°C"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="block text-slate-400">Time</span>
                  <BufferedNumberCell
                    value={anneal.durationMin ?? 30}
                    onChange={(v) => patchAnneal({ durationMin: Math.max(0.1, v) })}
                    min={0.1}
                    max={1440}
                    step={5}
                    decimals={1}
                    suffix="m"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="block text-slate-400">Ambient</span>
                  <input
                    type="text"
                    value={anneal.ambient || ''}
                    onChange={(e) => patchAnneal({ ambient: e.target.value })}
                    placeholder="N₂"
                    className="w-full px-1 py-0.5 rounded bg-slate-950 border border-slate-700/80 text-[10px] text-slate-200 focus:outline-none"
                  />
                </label>
              </div>
              {anneal.mode === 'anneal' && (
                <div className="grid grid-cols-[78px_1fr] gap-1 items-end">
                  <label className="space-y-0.5 block">
                    <span className="block text-slate-400">Shrink %</span>
                    <BufferedNumberCell
                      value={anneal.shrinkagePercent ?? 0}
                      onChange={(v) => patchAnneal({ shrinkagePercent: Math.max(0, Math.min(30, v)) })}
                      min={0}
                      max={30}
                      step={1}
                      decimals={1}
                      suffix="%"
                    />
                  </label>
                  <label className="space-y-0.5 block min-w-0">
                    <span className="block text-slate-400 truncate">Convert To</span>
                    <select
                      value={anneal.resultingMaterialId || ''}
                      onChange={(e) =>
                        patchAnneal({ resultingMaterialId: e.target.value || undefined })
                      }
                      className="w-full px-1 py-0.5 rounded bg-slate-950 border border-slate-700/80 text-[10px] text-slate-200 focus:outline-none"
                    >
                      <option value="">Keep (Tag Only)</option>
                      {entry.flow.materials.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.formula || m.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
              {anneal.mode === 'diffusion' && (
                <div className="grid grid-cols-2 gap-1">
                  <label className="space-y-0.5">
                    <span className="block text-slate-400">Depth (nm)</span>
                    <BufferedNumberCell
                      value={anneal.diffusionDepth ?? 200}
                      onChange={(v) => patchAnneal({ diffusionDepth: Math.max(5, v) })}
                      min={5}
                      step={25}
                      decimals={0}
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="block text-slate-400">Lat Ratio</span>
                    <BufferedNumberCell
                      value={anneal.lateralFactor ?? 0.8}
                      onChange={(v) => patchAnneal({ lateralFactor: Math.max(0.3, Math.min(1.2, v)) })}
                      min={0.3}
                      max={1.2}
                      step={0.05}
                      decimals={2}
                    />
                  </label>
                </div>
              )}
              {anneal.mode === 'reflow' && (
                <div className="grid grid-cols-2 gap-1">
                  <label className="space-y-0.5">
                    <span className="block text-slate-400">Reflow %</span>
                    <BufferedNumberCell
                      value={anneal.reflowStrength ?? 50}
                      onChange={(v) => patchAnneal({ reflowStrength: Math.max(0, Math.min(100, v)) })}
                      min={0}
                      max={100}
                      step={5}
                      decimals={0}
                      suffix="%"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="block text-slate-400">Radius (nm)</span>
                    <BufferedNumberCell
                      value={anneal.reflowRadiusNm ?? 200}
                      onChange={(v) => patchAnneal({ reflowRadiusNm: Math.max(10, v) })}
                      min={10}
                      step={25}
                      decimals={0}
                    />
                  </label>
                </div>
              )}
            </div>
          )}

          {step.type === 'substrate' && (
            <input
              type="text"
              value={step.notes || ''}
              onChange={(e) =>
                updateEntryStepAtIndex(entry, idx, { ...step, notes: e.target.value })
              }
              placeholder="Step notes..."
              className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700/80 text-[10.5px] text-slate-300 focus:outline-none"
            />
          )}
        </td>

        {/* 10. Row Quick Actions */}
        <td className="px-2 py-2 align-top text-right whitespace-nowrap">
          {deleteConfirmKey === rowKey ? (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => handleDeleteStep(entry, idx)}
                className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-semibold"
              >
                Delete
              </button>
              <button
                type="button"
                onClick={() => setDeleteConfirmKey(null)}
                className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px]"
              >
                No
              </button>
            </div>
          ) : (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  setInlineInsertKey((prev) => (prev === insertKey ? null : insertKey))
                }
                className={`p-1 rounded border transition-colors ${
                  inlineInsertKey === insertKey
                    ? 'bg-emerald-600 border-emerald-400 text-white'
                    : 'bg-slate-800 hover:bg-emerald-600/25 border-slate-700 hover:border-emerald-500/50 text-emerald-400'
                }`}
                title={`Insert new step after Step ${idx + 1}`}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => jumpToEntryStep(entry, idx)}
                className="p-1 rounded bg-slate-800 hover:bg-sky-600/30 border border-slate-700 hover:border-sky-500/50 text-sky-400 transition-colors"
                title="Inspect step cross-section"
              >
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleDuplicateStep(entry, idx)}
                className="p-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-slate-50 transition-colors"
                title="Duplicate step"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setDeleteConfirmKey(rowKey)}
                className="p-1 rounded bg-slate-800 hover:bg-rose-500/20 border border-slate-700 hover:border-rose-500/40 text-slate-400 hover:text-rose-300 transition-colors"
                title="Delete step"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </td>
      </tr>
    );
  };

  const renderToolSopRow = (
    entry: FlowEntry,
    step: ProcessStep,
    idx: number,
    moduleAccentColor?: string
  ) => {
    const isActive = entry.isActive && idx === activeStepIndex;
    const rowKey = `${entry.substrateId}:${step.id}`;
    const insertKey = `${entry.substrateId}:${idx}`;
    const isNested = Boolean(moduleAccentColor);
    const badge = STEP_TYPE_BADGES[step.type] || STEP_TYPE_BADGES.substrate;
    const r: ToolRecipe = step.toolRecipe || {
      toolName: '',
      gases: '',
      power: '',
      pressure: '',
      temperature: '',
      duration: '',
      targetRate: '',
      inspectionNotes: '',
    };

    const patchToolRecipe = (patch: Partial<ToolRecipe>) => {
      updateEntryStepAtIndex(entry, idx, {
        ...step,
        toolRecipe: { ...r, ...patch },
      });
    };

    const { exactMatches, mechanismMatches, otherTools } = getToolsForStep(
      allTools,
      step
    );

    const isBulkSelected = effectiveSelectedStepKeys.has(rowKey);

    return (
      <tr
        key={rowKey}
        className={`border-b border-slate-800/80 transition-colors ${
          isBulkSelected
            ? 'bg-indigo-950/35 hover:bg-indigo-950/45'
            : isActive
            ? 'bg-sky-950/35 hover:bg-sky-950/45'
            : isNested
            ? 'bg-slate-950/35 hover:bg-slate-900/60'
            : 'hover:bg-slate-900/50'
        } ${!step.enabled ? 'opacity-50' : ''}`}
      >
        <td
          className="px-2 py-2 text-center align-top w-9"
          style={
            isNested
              ? { borderLeft: `3px solid ${moduleAccentColor}` }
              : undefined
          }
        >
          <input
            type="checkbox"
            checked={isBulkSelected}
            onChange={() => {}}
            onClick={(e) => handleToggleStepSelection(rowKey, e.shiftKey)}
            aria-label={`Select ${entry.name} Step ${idx + 1}: ${step.title}`}
            title="Select step for bulk edit (Shift+Click for range)"
            className="mt-1 rounded border-slate-600 bg-slate-950 text-indigo-500 focus:ring-0 cursor-pointer"
          />
        </td>

        <td className="px-2 py-2 text-center align-top font-mono text-[11px] font-bold">
          <button
            type="button"
            onClick={() => jumpToEntryStep(entry, idx)}
            className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded transition-colors ${
              isActive
                ? 'bg-sky-600 text-white'
                : 'text-sky-400 hover:bg-slate-800'
            }`}
            title={`Jump to ${entry.name} Step ${idx + 1}`}
          >
            {isNested && <CornerDownRight className="w-2.5 h-2.5 opacity-70" />}
            <span>{idx + 1}</span>
          </button>
        </td>

        <td className="px-1.5 py-2 text-center align-top">
          <button
            type="button"
            onClick={() =>
              updateEntryStepAtIndex(entry, idx, { ...step, enabled: !step.enabled })
            }
            className={`p-1 rounded border transition-colors ${
              step.enabled
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/20'
                : 'bg-slate-800 border-slate-700 text-slate-500 hover:text-slate-300'
            }`}
          >
            {step.enabled ? (
              <Eye className="w-3.5 h-3.5" />
            ) : (
              <EyeOff className="w-3.5 h-3.5" />
            )}
          </button>
        </td>

        <td className="px-2 py-2 align-top min-w-[145px] space-y-1">
          <input
            type="text"
            value={step.title}
            onChange={(e) =>
              updateEntryStepAtIndex(entry, idx, { ...step, title: e.target.value })
            }
            className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700/80 focus:border-sky-500 text-[11.5px] font-medium text-slate-100 focus:outline-none"
          />
          <select
            value={step.type}
            onChange={(e) =>
              handleChangeStepType(entry, idx, step, e.target.value as ProcessStepType)
            }
            aria-label={`Process type for step ${idx + 1}`}
            title="Switch process type (Deposition, Lithography, Etch, etc.)"
            className={`inline-block px-1.5 py-0.5 rounded border text-[9px] font-semibold uppercase tracking-wider cursor-pointer focus:outline-none focus:ring-1 focus:ring-sky-500 ${badge.cls}`}
          >
            {step.type === 'substrate' && (
              <option value="substrate" className="bg-slate-900 text-slate-200">
                Substrate
              </option>
            )}
            {QUICK_ADD_TYPES.map((t) => (
              <option key={t} value={t} className="bg-slate-900 text-slate-100">
                {STEP_TYPE_BADGES[t].label}
              </option>
            ))}
          </select>
        </td>

        <td className="px-2 py-2 align-top min-w-[140px]">
          <select
            value={r.toolId || ''}
            onChange={(e) => {
              const tool = allTools.find((t) => t.id === e.target.value);
              if (!tool) {
                patchToolRecipe({ toolId: undefined });
                return;
              }
              const nextRecipe = buildToolRecipeFromTool(tool, step.toolRecipe);
              updateEntryStepAtIndex(entry, idx, {
                ...step,
                toolRecipe: nextRecipe,
              });
            }}
            className="w-full px-1.5 py-1 rounded bg-slate-950 border border-slate-700/80 focus:border-sky-500 text-[11px] text-sky-300 focus:outline-none cursor-pointer"
          >
            <option value="">— Custom / Unlinked —</option>
            {exactMatches.length > 0 && (
              <optgroup label="Exact Mechanism Match">
                {exactMatches.map((t) => (
                  <option key={t.id} value={t.id} className="bg-slate-900">
                    {t.name}
                  </option>
                ))}
              </optgroup>
            )}
            {mechanismMatches.length > 0 && (
              <optgroup label={`All ${getMechanismLabel(step.type, true)} Tools`}>
                {mechanismMatches.map((t) => (
                  <option key={t.id} value={t.id} className="bg-slate-900">
                    {t.name}
                  </option>
                ))}
              </optgroup>
            )}
            {otherTools.length > 0 && (
              <optgroup label="Other Cleanroom Tools">
                {otherTools.map((t) => (
                  <option key={t.id} value={t.id} className="bg-slate-900">
                    {t.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </td>

        <td className="px-2 py-2 align-top min-w-[130px]">
          <input
            type="text"
            value={r.toolName || ''}
            onChange={(e) => patchToolRecipe({ toolName: e.target.value })}
            placeholder="Tool / Bench name"
            className="w-full px-1.5 py-1 rounded bg-slate-950 border border-slate-700/80 focus:border-sky-500 text-[11px] text-slate-200 focus:outline-none"
          />
        </td>

        <td className="px-2 py-2 align-top min-w-[95px]">
          <input
            type="text"
            value={r.temperature || ''}
            onChange={(e) => patchToolRecipe({ temperature: e.target.value })}
            placeholder="22 °C"
            className="w-full px-1.5 py-1 rounded bg-slate-950 border border-slate-700/80 focus:border-sky-500 text-[11px] font-mono text-amber-200 focus:outline-none"
          />
        </td>

        <td className="px-2 py-2 align-top min-w-[100px]">
          <input
            type="text"
            value={r.pressure || ''}
            onChange={(e) => patchToolRecipe({ pressure: e.target.value })}
            placeholder="760 Torr"
            className="w-full px-1.5 py-1 rounded bg-slate-950 border border-slate-700/80 focus:border-sky-500 text-[11px] font-mono text-slate-200 focus:outline-none"
          />
        </td>

        <td className="px-2 py-2 align-top min-w-[110px]">
          <input
            type="text"
            value={r.power || ''}
            onChange={(e) => patchToolRecipe({ power: e.target.value })}
            placeholder="RF / Dose"
            className="w-full px-1.5 py-1 rounded bg-slate-950 border border-slate-700/80 focus:border-sky-500 text-[11px] font-mono text-slate-200 focus:outline-none"
          />
        </td>

        <td className="px-2 py-2 align-top min-w-[110px] space-y-1">
          <input
            type="text"
            value={r.duration || ''}
            onChange={(e) => patchToolRecipe({ duration: e.target.value })}
            placeholder="Time (e.g. 5 min)"
            className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700/80 focus:border-sky-500 text-[10.5px] font-mono text-slate-200 focus:outline-none"
          />
          <input
            type="text"
            value={r.targetRate || ''}
            onChange={(e) => patchToolRecipe({ targetRate: e.target.value })}
            placeholder="Rate (nm/min)"
            className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 focus:border-sky-500 text-[10px] font-mono text-slate-400 focus:outline-none"
          />
        </td>

        <td className="px-2 py-2 align-top min-w-[140px]">
          <input
            type="text"
            value={r.gases || ''}
            onChange={(e) => patchToolRecipe({ gases: e.target.value })}
            placeholder="Gases / Chemistry"
            className="w-full px-1.5 py-1 rounded bg-slate-950 border border-slate-700/80 focus:border-sky-500 text-[11px] text-slate-200 focus:outline-none"
          />
        </td>

        <td className="px-2 py-2 align-top min-w-[160px] space-y-1">
          <input
            type="text"
            value={r.inspectionNotes || ''}
            onChange={(e) =>
              patchToolRecipe({ inspectionNotes: e.target.value })
            }
            placeholder="SOP metrology / inspection..."
            className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700/80 focus:border-sky-500 text-[10.5px] text-slate-200 focus:outline-none"
          />
          <input
            type="text"
            value={step.notes || ''}
            onChange={(e) =>
              updateEntryStepAtIndex(entry, idx, { ...step, notes: e.target.value })
            }
            placeholder="General step notes..."
            className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 focus:border-sky-500 text-[10px] text-slate-400 focus:outline-none"
          />
        </td>

        <td className="px-2 py-2 align-top text-right whitespace-nowrap">
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() =>
                setInlineInsertKey((prev) => (prev === insertKey ? null : insertKey))
              }
              className={`p-1 rounded border transition-colors ${
                inlineInsertKey === insertKey
                  ? 'bg-emerald-600 border-emerald-400 text-white'
                  : 'bg-slate-800 hover:bg-emerald-600/25 border-slate-700 hover:border-emerald-500/50 text-emerald-400'
              }`}
              title={`Insert new step after Step ${idx + 1}`}
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => jumpToEntryStep(entry, idx)}
              className="p-1 rounded bg-slate-800 hover:bg-sky-600/30 border border-slate-700 hover:border-sky-500/50 text-sky-400 transition-colors"
              title="Inspect step cross-section"
            >
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </td>
      </tr>
    );
  };

  const renderModuleHeaderRow = (
    entry: FlowEntry,
    item: Extract<TimelineItem, { kind: 'block' }>,
    modSeq: number,
    colSpan: number
  ) => {
    const isCollapsed = Boolean(item.block.collapsed);
    const hasActiveStep =
      entry.isActive && item.steps.some(({ idx }) => idx === activeStepIndex);
    const firstIdx = item.steps[0]?.idx;
    const lastIdx = item.steps[item.steps.length - 1]?.idx;
    const stepRangeLabel =
      firstIdx !== undefined && lastIdx !== undefined
        ? firstIdx === lastIdx
          ? `Step ${firstIdx + 1}`
          : `Steps ${firstIdx + 1}–${lastIdx + 1}`
        : null;

    return (
      <tr
        key={`mod_hdr_${entry.substrateId}_${item.block.id}`}
        onClick={() =>
          updateEntryFlow(entry, toggleBlockCollapsed(entry.flow, item.block.id))
        }
        className="bg-slate-900/95 hover:bg-slate-800/80 border-b border-slate-800 cursor-pointer transition-colors select-none"
        title={isCollapsed ? 'Click to expand module' : 'Click to collapse module'}
      >
        <td
          colSpan={colSpan}
          className="px-3 py-1.5"
          style={{ borderLeft: `4px solid ${item.block.color}` }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  updateEntryFlow(
                    entry,
                    toggleBlockCollapsed(entry.flow, item.block.id)
                  );
                }}
                aria-expanded={!isCollapsed}
                aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${item.block.name}`}
                className="p-0.5 rounded text-slate-400 hover:text-slate-50 hover:bg-slate-700/70 transition-colors shrink-0"
              >
                {isCollapsed ? (
                  <ChevronRight className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
              <span
                className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold text-[#020617] shrink-0"
                style={{ backgroundColor: item.block.color }}
              >
                M{modSeq}
              </span>
              <span className="text-xs font-bold text-slate-100 truncate">
                {item.block.name}
              </span>
              {hasActiveStep && isCollapsed && (
                <span className="px-1.5 py-0.5 rounded bg-sky-500/20 border border-sky-500/40 text-sky-300 text-[9.5px] font-semibold shrink-0">
                  Active
                </span>
              )}
              {item.block.description && (
                <span className="text-[11px] text-slate-400 truncate hidden sm:inline">
                  — {item.block.description}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0 text-[10px] font-mono text-slate-400">
              {isCollapsed && stepRangeLabel && (
                <span className="text-slate-500 hidden sm:inline">{stepRangeLabel}</span>
              )}
              <span>
                {item.steps.length} {item.steps.length === 1 ? 'step' : 'steps'}
              </span>
            </div>
          </div>
        </td>
      </tr>
    );
  };

  const allVisibleBlocksCollapsed =
    visibleBlocks.length > 0 &&
    visibleBlocks.every(({ block }) => Boolean(block.collapsed));

  const handleToggleAllModulesCollapsed = () => {
    if (visibleBlocks.length === 0) return;
    const nextCollapsed = !allVisibleBlocksCollapsed;
    visibleFlowEntries.forEach((entry) => {
      if (entry.blocks.length === 0) return;
      updateEntryFlow(entry, {
        ...entry.flow,
        blocks: entry.blocks.map((b) => ({ ...b, collapsed: nextCollapsed })),
      });
    });
  };

  const renderInlineInsertRow = (
    entry: FlowEntry,
    placement: 'start' | number,
    colSpan: number
  ) => {
    const isStart = placement === 'start';
    const anchorStep =
      typeof placement === 'number' ? entry.flow.steps[placement] : undefined;
    const anchorBlock = anchorStep?.blockId
      ? entry.blocks.find((b) => b.id === anchorStep.blockId)
      : undefined;

    return (
      <tr
        key={`inline_insert_${entry.substrateId}_${placement}`}
        className="bg-emerald-950/25 border-b border-emerald-500/40"
      >
        <td colSpan={colSpan} className="px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-300 mr-1">
                <Plus className="w-3.5 h-3.5" />
                {hasMultipleFlows ? `[W${entry.seqNum}] ` : ''}
                {isStart
                  ? 'Insert new Step 1 (before all steps):'
                  : `Insert after Step ${(placement as number) + 1}${
                      anchorBlock ? ` (in ${anchorBlock.name})` : ''
                    }:`}
              </span>
              {QUICK_ADD_TYPES.map((t) => {
                const badge = STEP_TYPE_BADGES[t];
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => insertNewStep(entry, t, placement)}
                    className={`px-2 py-0.5 rounded border text-[10.5px] font-semibold hover:brightness-125 transition-all ${
                      badge?.cls || 'bg-slate-800 text-slate-200 border-slate-700'
                    }`}
                  >
                    + {badge?.label || t}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {placement === 0 && (
                <button
                  type="button"
                  onClick={() => setInlineInsertKey(`${entry.substrateId}:start`)}
                  className="text-[10.5px] text-sky-300 hover:text-sky-200 underline underline-offset-2"
                >
                  Insert before Step 1 instead
                </button>
              )}
              <button
                type="button"
                onClick={() => setInlineInsertKey(null)}
                className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-[10.5px]"
              >
                Cancel
              </button>
            </div>
          </div>
        </td>
      </tr>
    );
  };

  const renderStepWithInlineInsert = (
    entry: FlowEntry,
    step: ProcessStep,
    idx: number,
    mode: 'process' | 'tools',
    colSpan: number,
    blockColor?: string
  ) => (
    <React.Fragment key={`${entry.substrateId}:${step.id}`}>
      {mode === 'process'
        ? renderProcessRow(entry, step, idx, blockColor)
        : renderToolSopRow(entry, step, idx, blockColor)}
      {inlineInsertKey === `${entry.substrateId}:${idx}` &&
        renderInlineInsertRow(entry, idx, colSpan)}
    </React.Fragment>
  );

  const renderFlowSectionRow = (
    entry: FlowEntry,
    matchedCount: number,
    colSpan: number
  ) => {
    const isCollapsed = !hasStepFilters && Boolean(collapsedFlowIds[entry.substrateId]);
    const isFocusedFlow = effectiveFlowFilter === entry.substrateId;
    const totalCount = entry.flow.steps.length;
    const flowSelectableKeys =
      visibleStepsBySubId.get(entry.substrateId) ||
      entry.flow.steps.map((s) => `${entry.substrateId}:${s.id}`);
    const flowAllSelected =
      flowSelectableKeys.length > 0 &&
      flowSelectableKeys.every((k) => effectiveSelectedStepKeys.has(k));
    const flowSomeSelected =
      flowSelectableKeys.some((k) => effectiveSelectedStepKeys.has(k)) &&
      !flowAllSelected;

    return (
      <tr
        key={`flow_hdr_${entry.substrateId}`}
        onClick={() => {
          if (hasStepFilters) return;
          setCollapsedFlowIds((prev) => ({
            ...prev,
            [entry.substrateId]: !prev[entry.substrateId],
          }));
        }}
        className={`bg-slate-900 border-y border-slate-700/80 select-none ${
          hasStepFilters ? '' : 'hover:bg-slate-800/90 cursor-pointer'
        } transition-colors`}
      >
        <td
          colSpan={colSpan}
          className="px-3 py-2"
          style={{ borderLeft: `4px solid ${entry.color}` }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {flowSelectableKeys.length > 0 && (
                <input
                  type="checkbox"
                  checked={flowAllSelected}
                  ref={(el) => {
                    if (el) el.indeterminate = flowSomeSelected;
                  }}
                  onClick={(e) => e.stopPropagation()}
                  onChange={() => handleToggleFlowStepsSelection(entry.substrateId)}
                  aria-label={`Select all steps in ${entry.name}`}
                  title={`Select / deselect all visible steps in ${entry.name}`}
                  className="rounded border-slate-600 bg-slate-950 text-indigo-500 focus:ring-0 cursor-pointer shrink-0"
                />
              )}
              {!hasStepFilters && (
                <span className="p-0.5 rounded text-slate-400 shrink-0">
                  {isCollapsed ? (
                    <ChevronRight className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </span>
              )}
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: entry.color }}
              />
              <span
                className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold text-[#020617] shrink-0"
                style={{ backgroundColor: entry.color }}
              >
                W{entry.seqNum}
              </span>
              <span className="text-xs font-bold text-slate-50 truncate">
                {entry.name}
              </span>
              {entry.flow.title &&
                entry.flow.title.trim().toLowerCase() !==
                  entry.name.trim().toLowerCase() && (
                  <span className="text-[11px] text-slate-400 truncate hidden md:inline">
                    — {entry.flow.title}
                  </span>
                )}
              <span
                className={`px-1.5 py-0.5 rounded border text-[9.5px] font-mono font-semibold shrink-0 ${
                  entry.isActive
                    ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                    : 'bg-slate-800 border-slate-700 text-slate-400'
                }`}
              >
                {entry.isActive ? `${entry.roleLabel} · ACTIVE` : entry.roleLabel}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0 text-[10.5px] font-mono">
              <span className="text-slate-400">
                {hasStepFilters
                  ? `${matchedCount} / ${totalCount} matching`
                  : `${totalCount} ${totalCount === 1 ? 'step' : 'steps'}`}{' '}
                · {formatCleanDecimal(entry.flow.substrateWidth / 1000, 2)} µm
              </span>
              {!entry.isActive && onSelectSubstrate && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectSubstrate(entry.substrateId);
                  }}
                  className="px-2 py-0.5 rounded bg-slate-800 hover:bg-sky-600/25 border border-slate-700 hover:border-sky-500/50 text-sky-300 text-[10px] font-sans font-medium transition-colors"
                  title={`Set ${entry.name} as the active canvas substrate`}
                >
                  Set Active
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setFlowFilter(isFocusedFlow ? 'all' : entry.substrateId);
                }}
                className={`px-2 py-0.5 rounded border text-[10px] font-sans font-medium transition-colors ${
                  isFocusedFlow
                    ? 'bg-indigo-600/30 border-indigo-400/50 text-indigo-100 hover:bg-indigo-600/45'
                    : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
                }`}
                title={
                  isFocusedFlow
                    ? 'Show all substrate flows'
                    : `Filter table to ${entry.name} only`
                }
              >
                {isFocusedFlow ? 'Show All Flows' : 'Filter This Flow'}
              </button>
            </div>
          </div>
        </td>
      </tr>
    );
  };

  const renderStepTableBody = (mode: 'process' | 'tools', colSpan: number) => {
    if (visibleStepsCount === 0 && !hasStepFilters && !hasMultipleFlows) {
      return (
        <tr>
          <td colSpan={colSpan} className="py-12 text-center text-sm text-slate-500">
            No fabrication steps in this flow yet. Use the quick-add bar below to add a step.
          </td>
        </tr>
      );
    }

    if (hasStepFilters) {
      const totalMatched = visibleFlowEntries.reduce(
        (sum, e) => sum + (filteredStepsBySubId.get(e.substrateId)?.length || 0),
        0
      );
      if (totalMatched === 0) {
        return (
          <tr>
            <td colSpan={colSpan} className="py-10 text-center text-xs text-slate-400">
              No steps match your current search/filter criteria.
            </td>
          </tr>
        );
      }

      return (
        <>
          {visibleFlowEntries.map((entry) => {
            const matched = filteredStepsBySubId.get(entry.substrateId) || [];
            if (matched.length === 0) return null;
            return (
              <React.Fragment key={`filtered_flow_${entry.substrateId}`}>
                {hasMultipleFlows &&
                  renderFlowSectionRow(entry, matched.length, colSpan)}
                {inlineInsertKey === `${entry.substrateId}:start` &&
                  renderInlineInsertRow(entry, 'start', colSpan)}
                {matched.map(({ step, idx }) => {
                  const blk = step.blockId
                    ? entry.blocks.find((b) => b.id === step.blockId)
                    : undefined;
                  return renderStepWithInlineInsert(
                    entry,
                    step,
                    idx,
                    mode,
                    colSpan,
                    blk?.color
                  );
                })}
              </React.Fragment>
            );
          })}
        </>
      );
    }

    return (
      <>
        {visibleFlowEntries.map((entry) => {
          const isFlowCollapsed =
            hasMultipleFlows && Boolean(collapsedFlowIds[entry.substrateId]);
          let modSeq = 0;
          return (
            <React.Fragment key={`flow_sec_${entry.substrateId}`}>
              {hasMultipleFlows &&
                renderFlowSectionRow(entry, entry.flow.steps.length, colSpan)}
              {!isFlowCollapsed && (
                <>
                  {inlineInsertKey === `${entry.substrateId}:start` &&
                    renderInlineInsertRow(entry, 'start', colSpan)}
                  {entry.flow.steps.length === 0 ? (
                    <tr className="bg-slate-950/30 border-b border-slate-800/80">
                      <td
                        colSpan={colSpan}
                        className="px-6 py-4 text-center text-xs italic text-slate-500"
                        style={
                          hasMultipleFlows
                            ? { borderLeft: `3px solid ${entry.color}` }
                            : undefined
                        }
                      >
                        No fabrication steps in {entry.name} yet. Use the quick-add bar below to add a step.
                      </td>
                    </tr>
                  ) : (
                    entry.timelineItems.map((item) => {
                      if (item.kind === 'block') {
                        modSeq += 1;
                        const isCollapsed = Boolean(item.block.collapsed);
                        return (
                          <React.Fragment
                            key={`${entry.substrateId}_${item.block.id}`}
                          >
                            {renderModuleHeaderRow(entry, item, modSeq, colSpan)}
                            {!isCollapsed &&
                              (item.steps.length === 0 ? (
                                <tr className="bg-slate-950/30 border-b border-slate-800/80">
                                  <td
                                    colSpan={colSpan}
                                    className="px-6 py-2 text-[11px] italic text-slate-500"
                                    style={{
                                      borderLeft: `3px solid ${item.block.color}`,
                                    }}
                                  >
                                    Empty module — assign any step&apos;s Module dropdown to move it here.
                                  </td>
                                </tr>
                              ) : (
                                item.steps.map(({ step, idx }) =>
                                  renderStepWithInlineInsert(
                                    entry,
                                    step,
                                    idx,
                                    mode,
                                    colSpan,
                                    item.block.color
                                  )
                                )
                              ))}
                          </React.Fragment>
                        );
                      }
                      return renderStepWithInlineInsert(
                        entry,
                        item.step,
                        item.idx,
                        mode,
                        colSpan
                      );
                    })
                  )}
                </>
              )}
            </React.Fragment>
          );
        })}
      </>
    );
  };

  const renderMobileStepCard = (
    entry: FlowEntry,
    step: ProcessStep,
    idx: number,
    mode: 'process' | 'tools',
    accentColor?: string
  ) => {
    const rowKey = `${entry.substrateId}:${step.id}`;
    const cardExpandKey = `${mode}:${rowKey}`;
    const isExpanded = expandedMobileStepKeys.has(cardExpandKey);
    const isSelected = effectiveSelectedStepKeys.has(rowKey);
    const isActive = entry.isActive && idx === activeStepIndex;
    const badge = STEP_TYPE_BADGES[step.type] || STEP_TYPE_BADGES.deposition;
    const matName = step.materialId
      ? getMaterialById(entry.flow.materials, step.materialId).name
      : undefined;
    const blockName = entry.blocks.find((b) => b.id === step.blockId)?.name;
    const primaryDimNm =
      step.type === 'deposition'
        ? step.deposition?.thickness ?? step.thickness
        : step.type === 'etch'
        ? step.etch?.depth ?? step.thickness
        : step.type === 'lithography'
        ? step.lithography?.resistThickness
        : step.type === 'cmp'
        ? step.cmp?.mode === 'target-height'
          ? step.cmp.targetHeight
          : step.cmp?.depth
        : step.type === 'tape-frame'
        ? step.tapeFrame?.thickness
        : step.type === 'dicing'
        ? step.dicing?.cutDepth
        : undefined;
    const methodLabel =
      step.type === 'deposition'
        ? step.deposition?.method
        : step.type === 'etch'
        ? step.etch?.etchType?.toUpperCase()
        : step.type === 'lithography'
        ? step.lithography?.exposureMethod
        : step.type === 'strip' || step.type === 'liftoff'
        ? step.strip?.solvent
        : step.type === 'cmp'
        ? step.cmp?.operation?.toUpperCase()
        : step.type === 'anneal'
        ? step.anneal?.method?.toUpperCase()
        : step.type === 'bonding'
        ? step.bonding?.bondingMethod
        : step.type === 'dicing'
        ? step.dicing?.method
        : undefined;
    const bindingCount = step.paramBindings
      ? Object.keys(step.paramBindings).length
      : 0;

    // Helpers for inline editing (only allocated/used when expanded)
    const activeVar =
      isExpanded && step.variants && step.variants.length > 1
        ? getActiveStepVariant(step)
        : null;
    const dep: DepositionConfig | undefined = step.deposition;
    const litho: LithographyConfig | undefined = step.lithography;
    const etch: EtchConfig | undefined = step.etch;
    const strip: StripConfig | undefined = step.strip;
    const cmp: CmpConfig | undefined = step.cmp;
    const anneal: AnnealConfig | undefined = step.anneal;
    const bonding: BondingConfig | undefined = step.bonding;
    const dicing: DicingConfig | undefined = step.dicing;
    const tape: TapeFrameConfig | undefined = step.tapeFrame;

    const patchDep = (patch: Partial<DepositionConfig>) => {
      const base: DepositionConfig = dep || {
        method: 'PECVD',
        depositionType: 'conformal',
        thickness: step.thickness ?? 200,
      };
      const next = { ...base, ...patch };
      updateEntryStepAtIndex(entry, idx, {
        ...step,
        thickness: next.thickness,
        deposition: next,
      });
    };

    const patchLitho = (patch: Partial<LithographyConfig>) => {
      const defaultResistId = resolveResistMaterialId(
        'positive',
        undefined,
        entry.flow.materials,
        preferredResists
      );
      const base: LithographyConfig = litho || {
        resistMaterialId: defaultResistId,
        resistThickness: getResistDefaultNm(defaultResistId),
        polarity: 'positive',
        windows: [],
        sidewallAngle: 90,
        exposureMethod: 'UV Contact (365nm)',
      };
      updateEntryStepAtIndex(entry, idx, {
        ...step,
        lithography: { ...base, ...patch },
      });
    };

    const patchEtch = (patch: Partial<EtchConfig>) => {
      const base: EtchConfig = etch || {
        etchType: 'rie',
        depth: step.thickness ?? 200,
        targetMaterialId: 'all',
        isotropy: 0.05,
        sidewallAngle: 90,
      };
      const next = { ...base, ...patch };
      updateEntryStepAtIndex(entry, idx, {
        ...step,
        thickness: next.depth,
        etch: next,
      });
    };

    const patchStrip = (patch: Partial<StripConfig>) => {
      const base: StripConfig = strip || {
        stripType: step.type === 'liftoff' ? 'metal-liftoff' : 'resist-strip',
        solvent: 'O₂ Plasma Ashing',
      };
      updateEntryStepAtIndex(entry, idx, {
        ...step,
        strip: { ...base, ...patch },
      });
    };

    const patchCmp = (patch: Partial<CmpConfig>) => {
      const base: CmpConfig = cmp || {
        operation: 'cmp',
        mode: 'polish-depth',
        depth: 250,
      };
      updateEntryStepAtIndex(entry, idx, {
        ...step,
        cmp: { ...base, ...patch },
      });
    };

    const patchBonding = (patch: Partial<BondingConfig>) => {
      const base: BondingConfig = bonding || {
        sourceType: 'custom-substrate',
        bondingMethod: 'fusion',
        incomingFace: 'front',
      };
      updateEntryStepAtIndex(entry, idx, {
        ...step,
        bonding: { ...base, ...patch },
      });
    };

    const patchDicing = (patch: Partial<DicingConfig>) => {
      const base: DicingConfig = dicing || {
        method: 'blade',
        cutMode: 'through-wafer',
        kerfWidth: 400,
        streets: [],
      };
      updateEntryStepAtIndex(entry, idx, {
        ...step,
        dicing: { ...base, ...patch },
      });
    };

    const patchTape = (patch: Partial<TapeFrameConfig>) => {
      const base: TapeFrameConfig = tape || {
        action: 'mount',
        tapeMaterialId: 'mat_dicing_tape',
        thickness: 600,
        conformality: 'flat',
        showFrame: true,
      };
      updateEntryStepAtIndex(entry, idx, {
        ...step,
        tapeFrame: { ...base, ...patch },
      });
    };

    const patchAnneal = (patch: Partial<AnnealConfig>) => {
      const base: AnnealConfig = anneal || {
        mode: 'anneal',
        method: 'furnace',
        temperatureC: 900,
        durationMin: 30,
        ambient: 'N₂',
        targetMaterialId: 'all',
      };
      updateEntryStepAtIndex(entry, idx, {
        ...step,
        anneal: { ...base, ...patch },
      });
    };

    const r: ToolRecipe = step.toolRecipe || {
      toolName: '',
      gases: '',
      power: '',
      pressure: '',
      temperature: '',
      duration: '',
      targetRate: '',
      inspectionNotes: '',
    };

    const patchToolRecipe = (patch: Partial<ToolRecipe>) => {
      updateEntryStepAtIndex(entry, idx, {
        ...step,
        toolRecipe: { ...r, ...patch },
      });
    };

    const fieldLabelCls =
      'block text-[10px] font-medium uppercase tracking-wider text-slate-500 mb-0.5';
    const fieldSelectCls =
      'w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700/80 focus:border-sky-500 text-xs text-slate-100 focus:outline-none cursor-pointer';
    const fieldInputCls =
      'w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700/80 focus:border-sky-500 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none';

    return (
      <div
        key={`m_card_${rowKey}`}
        className={`rounded-xl border p-2.5 space-y-2 transition-colors ${
          isSelected
            ? 'bg-indigo-950/35 border-indigo-400/60'
            : !step.enabled
            ? 'bg-slate-950/50 border-slate-800/70 opacity-65'
            : isExpanded
            ? 'bg-slate-900 border-sky-500/50'
            : isActive
            ? 'bg-slate-900 border-sky-500/60'
            : 'bg-slate-900/80 border-slate-800'
        }`}
        style={
          accentColor ? { boxShadow: `inset 3px 0 0 ${accentColor}` } : undefined
        }
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {(bulkEditOpen || effectiveSelectedStepKeys.size > 0) && (
            <input
              type="checkbox"
              checked={isSelected}
              onClick={(e) => {
                e.stopPropagation();
                handleToggleStepSelection(rowKey, e.shiftKey);
              }}
              onChange={() => {}}
              aria-label={`Select step ${idx + 1}: ${step.title}`}
              className="w-4 h-4 rounded border-slate-600 bg-slate-950 text-indigo-500 focus:ring-0 cursor-pointer shrink-0"
            />
          )}
          <button
            type="button"
            onClick={() => jumpToEntryStep(entry, idx)}
            className={`px-1.5 py-0.5 rounded font-mono text-[11px] font-bold shrink-0 ${
              isActive
                ? 'bg-sky-600 text-white'
                : 'bg-slate-800 text-sky-300 border border-slate-700'
            }`}
            title="Jump to step"
          >
            {idx + 1}
          </button>
          <button
            type="button"
            onClick={() =>
              updateEntryStepAtIndex(entry, idx, { ...step, enabled: !step.enabled })
            }
            className={`p-1 rounded border shrink-0 ${
              step.enabled
                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                : 'bg-slate-800 border-slate-700 text-slate-500'
            }`}
            aria-label={step.enabled ? 'Skip step' : 'Enable step'}
          >
            {step.enabled ? (
              <Eye className="w-3.5 h-3.5" />
            ) : (
              <EyeOff className="w-3.5 h-3.5" />
            )}
          </button>
          <input
            type="text"
            value={step.title}
            onChange={(e) =>
              updateEntryStepAtIndex(entry, idx, { ...step, title: e.target.value })
            }
            className="flex-1 min-w-0 px-1.5 py-0.5 rounded bg-transparent focus:bg-slate-950 border border-transparent focus:border-sky-500 text-xs font-semibold text-slate-100 focus:outline-none truncate"
          />
          <button
            type="button"
            onClick={() => jumpToEntryStep(entry, idx)}
            className="p-1.5 rounded-lg bg-slate-800 border border-slate-700 text-sky-300 shrink-0"
            title="Jump to step on canvas"
            aria-label="Jump to step on canvas"
          >
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Summary (tap to expand/collapse inline editor) */}
        <button
          type="button"
          onClick={() => toggleMobileStepExpanded(cardExpandKey)}
          className="w-full text-left block focus:outline-none"
          aria-expanded={isExpanded}
        >
          {mode === 'process' ? (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-300 pl-0.5">
              <span className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${badge.cls}`}>
                {badge.label}
              </span>
              {methodLabel && (
                <span className="text-slate-400 truncate max-w-[140px]">
                  {methodLabel}
                </span>
              )}
              {step.side && (
                <span className="font-mono text-[10px] uppercase text-slate-400">
                  {step.side}
                </span>
              )}
              {matName && (
                <span className="text-slate-200 truncate max-w-[160px]">
                  {matName}
                </span>
              )}
              {primaryDimNm !== undefined && Number.isFinite(primaryDimNm) && (
                <span className="font-mono font-semibold text-sky-300 tabular-nums ml-auto">
                  {formatThickness(primaryDimNm, thicknessUnit)}
                </span>
              )}
              {blockName && (
                <span className="text-[10px] text-slate-500 truncate max-w-full">
                  Module: {blockName}
                </span>
              )}
              {bindingCount > 0 && (
                <span className="text-[10px] font-mono text-violet-300">
                  fx:{bindingCount}
                </span>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] pl-0.5">
              <div className="col-span-2 flex items-center justify-between gap-2 min-w-0">
                <span className="text-slate-200 font-medium truncate">
                  {step.toolRecipe?.toolName || 'No tool assigned'}
                </span>
                {step.toolRecipe?.duration && (
                  <span className="font-mono text-slate-400 shrink-0 tabular-nums">
                    {step.toolRecipe.duration}
                  </span>
                )}
              </div>
              {step.toolRecipe?.temperature && (
                <div className="text-slate-400 truncate">
                  <span className="text-slate-500">Temp:</span>{' '}
                  <span className="font-mono text-slate-200">
                    {step.toolRecipe.temperature}
                  </span>
                </div>
              )}
              {step.toolRecipe?.pressure && (
                <div className="text-slate-400 truncate">
                  <span className="text-slate-500">P:</span>{' '}
                  <span className="font-mono text-slate-200">
                    {step.toolRecipe.pressure}
                  </span>
                </div>
              )}
              {step.toolRecipe?.power && (
                <div className="text-slate-400 truncate">
                  <span className="text-slate-500">Pwr:</span>{' '}
                  <span className="font-mono text-slate-200">
                    {step.toolRecipe.power}
                  </span>
                </div>
              )}
              {step.toolRecipe?.gases && (
                <div className="col-span-2 text-slate-400 truncate">
                  <span className="text-slate-500">Gas:</span>{' '}
                  <span className="text-slate-200">{step.toolRecipe.gases}</span>
                </div>
              )}
              {step.toolRecipe?.inspectionNotes && (
                <div className="col-span-2 text-[10.5px] text-slate-400 line-clamp-2">
                  {step.toolRecipe.inspectionNotes}
                </div>
              )}
              {!step.toolRecipe?.toolName &&
                !step.toolRecipe?.temperature &&
                !step.toolRecipe?.pressure &&
                !step.toolRecipe?.power &&
                !step.toolRecipe?.gases &&
                !step.toolRecipe?.inspectionNotes && (
                  <div className="col-span-2 text-[10.5px] italic text-slate-500">
                    No tool or SOP parameters set. Tap Edit to add them.
                  </div>
                )}
            </div>
          )}
        </button>

        {/* Expandable Inline Property Editor */}
        {isExpanded && mode === 'process' && (() => {
          const linkedMask =
            step.type === 'lithography'
              ? entry.masks.find(
                  (m) =>
                    m.id === litho?.maskId ||
                    (m.assignedStepId === step.id &&
                      (!activeVar ||
                        !m.assignedVariantId ||
                        m.assignedVariantId === activeVar.id))
                )
              : undefined;
          const etchRecipe =
            step.type === 'etch' && etch?.etchRecipeId
              ? allEtchRecipes.find((er) => er.id === etch.etchRecipeId)
              : undefined;
          const etchRefMatId =
            etch?.referenceMaterialId ||
            (etch?.targetMaterialId && etch.targetMaterialId !== 'all'
              ? etch.targetMaterialId
              : etchRecipe?.primaryMaterialId || 'mat_si_sub');
          const etchRefRate = etchRecipe
            ? getEtchRateNmMin(etchRecipe, etchRefMatId)
            : 0;
          const openVars = () => {
            if (!entry.isActive && onSelectSubstrate) {
              onSelectSubstrate(entry.substrateId);
            }
            onOpenVariablesModal();
          };
          const timeBindKey = `m:${rowKey}:etch.etchTimeSec`;

          return (
            <div className="pt-2 border-t border-slate-800/80 space-y-2.5">
              {/* Type + Side */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <span className={fieldLabelCls}>Type</span>
                  <select
                    value={step.type}
                    onChange={(e) =>
                      handleChangeStepType(
                        entry,
                        idx,
                        step,
                        e.target.value as ProcessStepType
                      )
                    }
                    className={fieldSelectCls}
                  >
                    {step.type === 'substrate' && (
                      <option value="substrate" className="bg-slate-900">
                        Substrate
                      </option>
                    )}
                    {QUICK_ADD_TYPES.map((t) => (
                      <option key={t} value={t} className="bg-slate-900">
                        {STEP_TYPE_BADGES[t].label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <span className={fieldLabelCls}>Wafer Side</span>
                  <select
                    value={step.side || 'front'}
                    onChange={(e) =>
                      updateEntryStepAtIndex(entry, idx, {
                        ...step,
                        side: e.target.value as ProcessSide,
                      })
                    }
                    className={fieldSelectCls}
                  >
                    <option value="front">Front</option>
                    <option value="back">Back</option>
                    {(step.type === 'deposition' ||
                      step.type === 'etch' ||
                      step.type === 'strip' ||
                      step.type === 'cmp' ||
                      step.type === 'anneal') && <option value="both">Both</option>}
                  </select>
                </div>
              </div>

              {/* Module */}
              {entry.blocks.length > 0 && (
                <div>
                  <span className={fieldLabelCls}>Module</span>
                  <select
                    value={step.blockId || ''}
                    onChange={(e) =>
                      updateEntryStepAtIndex(entry, idx, {
                        ...step,
                        blockId: e.target.value || undefined,
                      })
                    }
                    className={fieldSelectCls}
                  >
                    <option value="">— Ungrouped —</option>
                    {entry.blocks.map((b) => (
                      <option key={b.id} value={b.id} className="bg-slate-900">
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Deposition Controls */}
              {step.type === 'deposition' && dep && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className={fieldLabelCls}>Method</span>
                      <select
                        value={dep.method}
                        onChange={(e) => {
                          const method = e.target.value as DepositionConfig['method'];
                          let depositionType = dep.depositionType;
                          if (
                            method === 'ALD' ||
                            method === 'LPCVD' ||
                            method === 'Thermal Oxidation'
                          ) {
                            depositionType = 'conformal';
                          } else if (method === 'E-Beam Evaporation') {
                            depositionType = 'directional';
                          } else if (method === 'PECVD' || method === 'Sputter') {
                            depositionType = 'semi-conformal';
                          } else if (method === 'Spin Coat') {
                            depositionType = 'spin-coat';
                          } else if (
                            method === 'Electroplating' ||
                            method === 'Electroless Plating'
                          ) {
                            depositionType = 'bottom-up';
                          } else if (method === 'Dry Film Lamination') {
                            depositionType = 'dry-film';
                          }
                          const wasPlating =
                            dep.method === 'Electroplating' ||
                            dep.method === 'Electroless Plating';
                          const isNextPlating =
                            method === 'Electroplating' ||
                            method === 'Electroless Plating';
                          const wasBothSides = isBothSidesDepositionMethod(dep.method);
                          const isNextBothSides = isBothSidesDepositionMethod(method);
                          updateEntryStepAtIndex(entry, idx, {
                            ...step,
                            ...(isNextBothSides && !wasBothSides
                              ? { side: 'both' as const }
                              : {}),
                            thickness: dep.thickness,
                            deposition: {
                              ...dep,
                              method,
                              depositionType,
                              ...(isNextPlating && !wasPlating
                                ? {
                                    platingSelective: dep.platingSelective ?? true,
                                    platingSeedScope: dep.platingSeedScope ?? 'conductive',
                                  }
                                : {}),
                            },
                          });
                        }}
                        className={fieldSelectCls}
                      >
                        {SUB_MECHANISM_OPTIONS.deposition.map((opt) => (
                          <option key={opt.value} value={opt.value} className="bg-slate-900">
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <span className={fieldLabelCls}>Profile</span>
                      <select
                        value={dep.depositionType}
                        onChange={(e) =>
                          patchDep({
                            depositionType: e.target.value as DepositionConfig['depositionType'],
                          })
                        }
                        className={fieldSelectCls}
                      >
                        <option value="conformal">Conformal</option>
                        <option value="semi-conformal">Semi-Conformal</option>
                        <option value="directional">Directional</option>
                        <option value="spin-coat">Spin Coat</option>
                        <option value="bottom-up">Bottom-Up Plating</option>
                        <option value="dry-film">Dry Film Tenting</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <span className={fieldLabelCls}>Material</span>
                    {renderMaterialSelect(
                      entry.flow.materials,
                      step.materialId || 'mat_sio2_thermal',
                      (matId) =>
                        updateEntryStepAtIndex(entry, idx, { ...step, materialId: matId })
                    )}
                  </div>
                  <div>
                    <span className={fieldLabelCls}>
                      Thickness ({thicknessUnit === 'um' ? 'µm' : 'nm'})
                    </span>
                    <ParametricThicknessInput
                      valueNm={dep.thickness ?? step.thickness ?? 100}
                      onChangeNm={(nm) => patchDep({ thickness: Math.max(1, nm) })}
                      unit={thicknessUnit}
                      minNm={1}
                      stepNm={25}
                      expression={step.paramBindings?.['deposition.thickness']}
                      variables={entry.variables}
                      waferWidth={entry.flow.substrateWidth}
                      suggestedVarName="dep_thick"
                      targetLabel="Deposition Thickness"
                      onChangeExpression={(expr) =>
                        bindStepParam(entry, idx, step, 'deposition.thickness', expr)
                      }
                      onCreateAndBind={(name, val, u, desc) =>
                        createAndBindStepParam(
                          entry,
                          idx,
                          step,
                          'deposition.thickness',
                          name,
                          val,
                          u,
                          desc
                        )
                      }
                      onOpenVariablesModal={openVars}
                    />
                  </div>
                </div>
              )}

              {/* Lithography Controls */}
              {step.type === 'lithography' && litho && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className={fieldLabelCls}>Exposure</span>
                      <select
                        value={litho.exposureMethod}
                        onChange={(e) =>
                          patchLitho({
                            exposureMethod: e.target
                              .value as LithographyConfig['exposureMethod'],
                          })
                        }
                        className={fieldSelectCls}
                      >
                        <option value="UV Contact (365nm)">UV Contact (365nm)</option>
                        <option value="DUV Stepper (248nm)">DUV Stepper (248nm)</option>
                        <option value="E-Beam Litho">E-Beam Litho (EBL)</option>
                        <option value="Direct Write Laser">Direct Write Laser</option>
                      </select>
                    </div>
                    <div>
                      <span className={fieldLabelCls}>Coat</span>
                      <select
                        value={litho.coatMethod || 'spin-coat'}
                        onChange={(e) => {
                          const nextCoat = e.target
                            .value as LithographyConfig['coatMethod'];
                          const hasDfr = entry.flow.materials.some(
                            (m) => m.id === 'mat_dfr'
                          );
                          const toneDefaultId = resolveResistMaterialId(
                            litho.polarity || 'positive',
                            undefined,
                            entry.flow.materials,
                            preferredResists
                          );
                          patchLitho({
                            coatMethod: nextCoat,
                            ...(nextCoat === 'lor-bilayer'
                              ? {
                                  lorMaterialId: litho.lorMaterialId || 'mat_pr_lor',
                                  lorThickness:
                                    litho.lorThickness ??
                                    getResistDefaultNm('mat_pr_lor'),
                                  lorUndercut: litho.lorUndercut ?? 350,
                                  ...(litho.resistMaterialId === 'mat_dfr'
                                    ? {
                                        resistMaterialId: toneDefaultId,
                                        resistThickness:
                                          getResistDefaultNm(toneDefaultId),
                                      }
                                    : {}),
                                }
                              : nextCoat === 'dry-film' &&
                                hasDfr &&
                                litho.resistMaterialId !== 'mat_dfr'
                              ? {
                                  resistMaterialId: 'mat_dfr',
                                  resistThickness: getResistDefaultNm('mat_dfr'),
                                }
                              : nextCoat === 'spin-coat' &&
                                litho.resistMaterialId === 'mat_dfr'
                              ? {
                                  resistMaterialId: toneDefaultId,
                                  resistThickness: getResistDefaultNm(toneDefaultId),
                                }
                              : {}),
                          });
                        }}
                        className={fieldSelectCls}
                      >
                        <option value="spin-coat">Spin Coat</option>
                        <option value="lor-bilayer">LOR Bilayer</option>
                        <option value="dry-film">Dry Film</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <span className={fieldLabelCls}>Resist Material</span>
                    {renderMaterialSelect(
                      filterPhotoresistsByTone(entry.flow.materials, litho.polarity || 'positive'),
                      resolveResistMaterialId(
                        litho.polarity || 'positive',
                        litho.resistMaterialId,
                        entry.flow.materials,
                        preferredResists
                      ),
                      (matId) =>
                        patchLitho({
                          resistMaterialId: matId,
                          resistThickness: getResistDefaultNm(matId),
                        })
                    )}
                  </div>
                  <div>
                    <span className={fieldLabelCls}>Assigned Mask</span>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={linkedMask?.id || ''}
                        onChange={(e) => {
                          const nextMaskId = e.target.value;
                          if (!nextMaskId) return;
                          const nextFlow = assignMaskToStep(
                            entry.flow,
                            nextMaskId,
                            step.id,
                            activeVar?.id || null
                          );
                          updateEntryFlow(entry, resolveFlowParameters(nextFlow));
                        }}
                        className={`${fieldSelectCls} flex-1 min-w-0 text-sky-300 border-sky-500/35`}
                      >
                        {!linkedMask && <option value="">— No Mask —</option>}
                        {entry.masks.map((m) => (
                          <option key={m.id} value={m.id} className="bg-slate-900">
                            {m.layerCode ||
                              (m.levelNumber
                                ? `LVL-${formatMaskLevelTag(m.levelNumber)}`
                                : 'MASK')}
                            : {m.name}
                          </option>
                        ))}
                      </select>
                      {linkedMask && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!entry.isActive && onSelectSubstrate) {
                              onSelectSubstrate(entry.substrateId);
                            }
                            onOpenMaskLevelsModal(linkedMask.id);
                          }}
                          className="p-1.5 rounded-lg bg-slate-800 border border-slate-700 text-sky-400 shrink-0"
                          title="Open in Mask Manager"
                        >
                          <Scan className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div>
                    <span className={fieldLabelCls}>
                      Resist Thickness ({thicknessUnit === 'um' ? 'µm' : 'nm'})
                    </span>
                    <ParametricThicknessInput
                      valueNm={
                        litho.resistThickness ??
                        getResistDefaultNm(litho.resistMaterialId)
                      }
                      onChangeNm={(nm) =>
                        patchLitho({ resistThickness: Math.max(10, nm) })
                      }
                      unit={thicknessUnit}
                      minNm={10}
                      stepNm={50}
                      expression={step.paramBindings?.['lithography.resistThickness']}
                      variables={entry.variables}
                      waferWidth={entry.flow.substrateWidth}
                      suggestedVarName="resist_thick"
                      targetLabel="Resist Thickness"
                      onChangeExpression={(expr) =>
                        bindStepParam(
                          entry,
                          idx,
                          step,
                          'lithography.resistThickness',
                          expr
                        )
                      }
                      onCreateAndBind={(name, val, u, desc) =>
                        createAndBindStepParam(
                          entry,
                          idx,
                          step,
                          'lithography.resistThickness',
                          name,
                          val,
                          u,
                          desc
                        )
                      }
                      onOpenVariablesModal={openVars}
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <span className={fieldLabelCls}>Tone</span>
                      <select
                        value={litho.polarity}
                        onChange={(e) => {
                          const nextPolarity = e.target.value as 'positive' | 'negative';
                          const nextResistId = resolveResistMaterialId(
                            nextPolarity,
                            litho.resistMaterialId,
                            entry.flow.materials,
                            preferredResists
                          );
                          patchLitho({
                            polarity: nextPolarity,
                            resistMaterialId: nextResistId,
                            ...(nextResistId !== litho.resistMaterialId
                              ? { resistThickness: getResistDefaultNm(nextResistId) }
                              : {}),
                          });
                        }}
                        className={fieldSelectCls}
                      >
                        <option value="positive">Pos</option>
                        <option value="negative">Neg</option>
                      </select>
                    </div>
                    <div>
                      <span className={fieldLabelCls}>Field</span>
                      <select
                        value={litho.maskField || 'dark-field'}
                        onChange={(e) =>
                          patchLitho({
                            maskField: e.target.value as LithographyConfig['maskField'],
                          })
                        }
                        className={fieldSelectCls}
                      >
                        <option value="dark-field">Dark</option>
                        <option value="light-field">Light</option>
                      </select>
                    </div>
                    <div>
                      <span className={fieldLabelCls}>Wall °</span>
                      <BufferedNumberCell
                        value={litho.sidewallAngle ?? 90}
                        onChange={(v) => patchLitho({ sidewallAngle: v })}
                        min={45}
                        max={135}
                        step={1}
                        decimals={1}
                        suffix="°"
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[11px] pt-0.5">
                    <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(litho.definesAlignmentMarks)}
                        onChange={(e) =>
                          patchLitho({ definesAlignmentMarks: e.target.checked })
                        }
                        className="rounded border-slate-600 bg-slate-950 text-sky-500 focus:ring-0"
                      />
                      <span>Defines Alignment Marks</span>
                    </label>
                    <span className="text-slate-500 font-mono">
                      {litho.windows?.length || 0} win
                    </span>
                  </div>
                </div>
              )}

              {/* Etch Controls */}
              {step.type === 'etch' && etch && (() => {
                const isKoh = etch.etchType === 'wet-koh';
                const isWetIso = etch.etchType === 'wet-isotropic';
                const isAshing = etch.etchType === 'ashing';
                const showIsotropy = !isKoh;
                const showWallAngle = !isWetIso && !isAshing;
                return (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <span className={fieldLabelCls}>Etch Type</span>
                        <select
                          value={etch.etchType}
                          onChange={(e) => {
                            const nextEtchType = e.target
                              .value as EtchConfig['etchType'];
                            const wasWet = isWetEtchType(etch.etchType);
                            const isNextWet = isWetEtchType(nextEtchType);
                            updateEntryStepAtIndex(entry, idx, {
                              ...step,
                              ...(isNextWet && !wasWet ? { side: 'both' as const } : {}),
                              thickness: etch.depth,
                              etch: {
                                ...etch,
                                etchType: nextEtchType,
                                etchRecipeId: undefined,
                                ...(isNextWet ? { edgeRingEnabled: false } : {}),
                              },
                            });
                          }}
                          className={fieldSelectCls}
                        >
                          {SUB_MECHANISM_OPTIONS.etch.map((opt) => (
                            <option key={opt.value} value={opt.value} className="bg-slate-900">
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <span className={fieldLabelCls}>Etch Recipe</span>
                        <select
                          value={etch.etchRecipeId || ''}
                          onChange={(e) =>
                            handleApplyEtchRecipeToRow(entry, idx, step, e.target.value)
                          }
                          className={`${fieldSelectCls} text-amber-300/90`}
                        >
                          <option value="">Manual Profile</option>
                          {allEtchRecipes.map((er) => (
                            <option key={er.id} value={er.id} className="bg-slate-900">
                              {er.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div>
                      <span className={fieldLabelCls}>Target Material</span>
                      {renderMaterialSelect(
                        entry.flow.materials,
                        etch.targetMaterialId || 'all',
                        (matId) => patchEtch({ targetMaterialId: matId }),
                        { includeAllOption: true, allLabel: 'All Exposed Materials' }
                      )}
                    </div>
                    <div>
                      <span className={fieldLabelCls}>
                        {etch.rateMode === 'time-rate' && etch.etchRecipeId
                          ? 'Etch Time (s)'
                          : `Etch Depth (${thicknessUnit === 'um' ? 'µm' : 'nm'})`}
                      </span>
                      {etch.rateMode === 'time-rate' && etch.etchRecipeId ? (
                        <div className="space-y-1">
                          <div className="flex items-center gap-1.5">
                            {step.paramBindings?.['etch.etchTimeSec'] ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setOpenBindingKey(
                                    openBindingKey === timeBindKey ? null : timeBindKey
                                  )
                                }
                                className="flex-1 px-2 py-1.5 rounded-lg bg-violet-950/40 border border-violet-500/50 text-xs font-mono text-violet-200 text-left truncate"
                              >
                                {etch.etchTimeSec ?? 60} s (=
                                {step.paramBindings['etch.etchTimeSec']})
                              </button>
                            ) : (
                              <BufferedNumberCell
                                value={etch.etchTimeSec ?? 60}
                                onChange={(sec) => {
                                  const nextDepth =
                                    etchRefRate > 0
                                      ? Math.max(5, Math.round((etchRefRate * sec) / 60))
                                      : etch.depth;
                                  patchEtch({
                                    etchTimeSec: Math.max(1, sec),
                                    depth: nextDepth,
                                  });
                                }}
                                min={1}
                                step={5}
                                decimals={1}
                                suffix="s"
                                className="flex-1"
                              />
                            )}
                            <ParamBindingBadge
                              expression={step.paramBindings?.['etch.etchTimeSec']}
                              isOpen={openBindingKey === timeBindKey}
                              onToggle={() =>
                                setOpenBindingKey(
                                  openBindingKey === timeBindKey ? null : timeBindKey
                                )
                              }
                              compact
                            />
                          </div>
                          {openBindingKey === timeBindKey && (
                            <ParamBindingPanel
                              expression={step.paramBindings?.['etch.etchTimeSec']}
                              variables={entry.variables}
                              waferWidth={entry.flow.substrateWidth}
                              currentValue={etch.etchTimeSec ?? 60}
                              unit="sec"
                              suggestedVarName="etch_time"
                              targetLabel="Etch Duration (s)"
                              onChangeExpression={(expr) =>
                                bindStepParam(entry, idx, step, 'etch.etchTimeSec', expr)
                              }
                              onCreateAndBind={(name, val, u, desc) =>
                                createAndBindStepParam(
                                  entry,
                                  idx,
                                  step,
                                  'etch.etchTimeSec',
                                  name,
                                  val,
                                  u,
                                  desc
                                )
                              }
                              onOpenVariablesModal={openVars}
                              onClose={() => setOpenBindingKey(null)}
                            />
                          )}
                          <div className="text-[10.5px] font-mono text-amber-300/90">
                            ≈ {formatThickness(etch.depth, thicknessUnit)}
                          </div>
                        </div>
                      ) : (
                        <ParametricThicknessInput
                          valueNm={etch.depth ?? step.thickness ?? 200}
                          onChangeNm={(nm) => patchEtch({ depth: Math.max(1, nm) })}
                          unit={thicknessUnit}
                          minNm={1}
                          stepNm={25}
                          expression={step.paramBindings?.['etch.depth']}
                          variables={entry.variables}
                          waferWidth={entry.flow.substrateWidth}
                          suggestedVarName="etch_depth"
                          targetLabel="Etch Depth"
                          onChangeExpression={(expr) =>
                            bindStepParam(entry, idx, step, 'etch.depth', expr)
                          }
                          onCreateAndBind={(name, val, u, desc) =>
                            createAndBindStepParam(
                              entry,
                              idx,
                              step,
                              'etch.depth',
                              name,
                              val,
                              u,
                              desc
                            )
                          }
                          onOpenVariablesModal={openVars}
                        />
                      )}
                    </div>
                    <div
                      className={`grid gap-2 ${
                        showIsotropy && showWallAngle ? 'grid-cols-3' : 'grid-cols-2'
                      }`}
                    >
                      {showIsotropy && (
                        <div>
                          <span className={fieldLabelCls}>Isotropy</span>
                          <BufferedNumberCell
                            value={etch.isotropy ?? 0.05}
                            onChange={(v) => patchEtch({ isotropy: v })}
                            min={0}
                            max={1}
                            step={0.05}
                            decimals={2}
                          />
                        </div>
                      )}
                      {showWallAngle && (
                        <div>
                          <span className={fieldLabelCls}>Wall °</span>
                          <BufferedNumberCell
                            value={etch.sidewallAngle ?? (isKoh ? 54.7 : 90)}
                            onChange={(v) => patchEtch({ sidewallAngle: v })}
                            min={30}
                            max={120}
                            step={1}
                            decimals={1}
                            suffix="°"
                          />
                        </div>
                      )}
                      <div>
                        <span className={fieldLabelCls}>Mode</span>
                        <select
                          value={etch.rateMode || 'manual'}
                          disabled={!etch.etchRecipeId}
                          onChange={(e) =>
                            patchEtch({
                              rateMode: e.target.value as 'manual' | 'time-rate',
                            })
                          }
                          className={`${fieldSelectCls} disabled:opacity-45`}
                        >
                          <option value="manual">Depth</option>
                          <option value="time-rate">Time</option>
                        </select>
                      </div>
                    </div>
                    <div>
                      <span className={fieldLabelCls}>Stop Layer</span>
                      {renderMaterialSelect(
                        entry.flow.materials,
                        etch.stopLayerMaterialId || '',
                        (matId) =>
                          patchEtch({ stopLayerMaterialId: matId || undefined }),
                        { includeNoneOption: true, noneLabel: 'Stop: None' }
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Strip / Liftoff Controls */}
              {(step.type === 'strip' || step.type === 'liftoff') && strip && (
                <div className="space-y-2">
                  <div>
                    <span className={fieldLabelCls}>Action</span>
                    <select
                      value={strip.stripType}
                      onChange={(e) => {
                        const nextStripType = e.target.value as StripConfig['stripType'];
                        updateEntryStepAtIndex(entry, idx, {
                          ...step,
                          title: getStripActionTitle(nextStripType),
                          strip: { ...strip, stripType: nextStripType },
                        });
                      }}
                      className={fieldSelectCls}
                    >
                      <option value="resist-strip">Resist Strip</option>
                      <option value="metal-liftoff">Metal Lift-off</option>
                      <option value="sacrificial-release">Sacrificial Release</option>
                    </select>
                  </div>
                  {strip.stripType === 'sacrificial-release' && (
                    <>
                      <div>
                        <span className={fieldLabelCls}>Target Material</span>
                        {renderMaterialSelect(
                          entry.flow.materials,
                          strip.targetMaterialId || 'mat_sio2_thermal',
                          (matId) => patchStrip({ targetMaterialId: matId })
                        )}
                      </div>
                      <div>
                        <span className={fieldLabelCls}>Release Scope</span>
                        <select
                          value={strip.releaseScope || 'all'}
                          onChange={(e) =>
                            patchStrip({
                              releaseScope: e.target.value as 'all' | 'regions',
                            })
                          }
                          className={fieldSelectCls}
                        >
                          <option value="all">All Exposed</option>
                          <option value="regions">
                            Regions ({strip.releaseRegions?.length || 0})
                          </option>
                        </select>
                      </div>
                    </>
                  )}
                  <div>
                    <span className={fieldLabelCls}>Solvent / Chemistry</span>
                    <input
                      type="text"
                      value={strip.solvent || ''}
                      onChange={(e) => patchStrip({ solvent: e.target.value })}
                      placeholder="Solvent / plasma chemistry"
                      className={fieldInputCls}
                    />
                  </div>
                </div>
              )}

              {/* CMP Controls */}
              {step.type === 'cmp' && cmp && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className={fieldLabelCls}>Operation</span>
                      <select
                        value={cmp.operation || 'cmp'}
                        onChange={(e) =>
                          patchCmp({
                            operation: e.target.value as CmpConfig['operation'],
                          })
                        }
                        className={fieldSelectCls}
                      >
                        <option value="cmp">CMP Planarization</option>
                        <option value="grind">Mechanical Grind</option>
                        <option value="polish">Fine Polish</option>
                      </select>
                    </div>
                    <div>
                      <span className={fieldLabelCls}>Mode</span>
                      <select
                        value={cmp.mode}
                        onChange={(e) =>
                          patchCmp({ mode: e.target.value as CmpConfig['mode'] })
                        }
                        className={fieldSelectCls}
                      >
                        <option value="polish-depth">Removal Depth</option>
                        <option value="stop-on-layer">Stop on Layer</option>
                        <option value="target-height">Target Height</option>
                      </select>
                    </div>
                  </div>
                  {cmp.mode === 'stop-on-layer' && (
                    <div>
                      <span className={fieldLabelCls}>Stop Layer</span>
                      {renderMaterialSelect(
                        entry.flow.materials,
                        cmp.stopMaterialId || 'mat_si3n4',
                        (matId) => patchCmp({ stopMaterialId: matId })
                      )}
                    </div>
                  )}
                  {cmp.mode === 'polish-depth' && (
                    <div>
                      <span className={fieldLabelCls}>
                        Removal Depth ({thicknessUnit === 'um' ? 'µm' : 'nm'})
                      </span>
                      <ParametricThicknessInput
                        valueNm={cmp.depth ?? 250}
                        onChangeNm={(nm) => patchCmp({ depth: Math.max(1, nm) })}
                        unit={thicknessUnit}
                        minNm={1}
                        stepNm={25}
                        expression={step.paramBindings?.['cmp.depth']}
                        variables={entry.variables}
                        waferWidth={entry.flow.substrateWidth}
                        suggestedVarName="cmp_depth"
                        targetLabel="CMP Removal Depth"
                        onChangeExpression={(expr) =>
                          bindStepParam(entry, idx, step, 'cmp.depth', expr)
                        }
                        onCreateAndBind={(name, val, u, desc) =>
                          createAndBindStepParam(
                            entry,
                            idx,
                            step,
                            'cmp.depth',
                            name,
                            val,
                            u,
                            desc
                          )
                        }
                        onOpenVariablesModal={openVars}
                      />
                    </div>
                  )}
                  {cmp.mode === 'target-height' && (
                    <div>
                      <span className={fieldLabelCls}>
                        Target Height ({thicknessUnit === 'um' ? 'µm' : 'nm'})
                      </span>
                      <ParametricThicknessInput
                        valueNm={cmp.targetHeight ?? 3000}
                        onChangeNm={(nm) => patchCmp({ targetHeight: Math.max(0, nm) })}
                        unit={thicknessUnit}
                        minNm={0}
                        stepNm={50}
                        expression={step.paramBindings?.['cmp.targetHeight']}
                        variables={entry.variables}
                        waferWidth={entry.flow.substrateWidth}
                        suggestedVarName="cmp_target_z"
                        targetLabel="CMP Target Height"
                        onChangeExpression={(expr) =>
                          bindStepParam(entry, idx, step, 'cmp.targetHeight', expr)
                        }
                        onCreateAndBind={(name, val, u, desc) =>
                          createAndBindStepParam(
                            entry,
                            idx,
                            step,
                            'cmp.targetHeight',
                            name,
                            val,
                            u,
                            desc
                          )
                        }
                        onOpenVariablesModal={openVars}
                      />
                    </div>
                  )}
                  {cmp.operation !== 'grind' && (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <span className={fieldLabelCls}>Dishing %</span>
                        <BufferedNumberCell
                          value={cmp.dishing ?? 0}
                          onChange={(v) => patchCmp({ dishing: v })}
                          min={0}
                          max={100}
                          step={5}
                          decimals={0}
                          suffix="%"
                        />
                      </div>
                      <div>
                        <span className={fieldLabelCls}>Erosion %</span>
                        <BufferedNumberCell
                          value={cmp.erosion ?? 0}
                          onChange={(v) => patchCmp({ erosion: v })}
                          min={0}
                          max={100}
                          step={5}
                          decimals={0}
                          suffix="%"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Anneal Controls */}
              {step.type === 'anneal' && anneal && (
                <div className="space-y-2">
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <span className={fieldLabelCls}>Temp</span>
                      <BufferedNumberCell
                        value={anneal.temperatureC ?? 900}
                        onChange={(v) => patchAnneal({ temperatureC: Math.max(0, v) })}
                        min={0}
                        max={1500}
                        step={25}
                        decimals={0}
                        suffix="°C"
                      />
                    </div>
                    <div>
                      <span className={fieldLabelCls}>Time</span>
                      <BufferedNumberCell
                        value={anneal.durationMin ?? 30}
                        onChange={(v) => patchAnneal({ durationMin: Math.max(0.1, v) })}
                        min={0.1}
                        max={1440}
                        step={5}
                        decimals={1}
                        suffix="m"
                      />
                    </div>
                    <div>
                      <span className={fieldLabelCls}>Ambient</span>
                      <input
                        type="text"
                        value={anneal.ambient || ''}
                        onChange={(e) => patchAnneal({ ambient: e.target.value })}
                        placeholder="N₂"
                        className={fieldInputCls}
                      />
                    </div>
                  </div>
                  {anneal.mode === 'anneal' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <span className={fieldLabelCls}>Shrink %</span>
                        <BufferedNumberCell
                          value={anneal.shrinkagePercent ?? 0}
                          onChange={(v) =>
                            patchAnneal({
                              shrinkagePercent: Math.max(0, Math.min(30, v)),
                            })
                          }
                          min={0}
                          max={30}
                          step={1}
                          decimals={1}
                          suffix="%"
                        />
                      </div>
                      <div>
                        <span className={fieldLabelCls}>Convert To Material</span>
                        <select
                          value={anneal.resultingMaterialId || ''}
                          onChange={(e) =>
                            patchAnneal({ resultingMaterialId: e.target.value || undefined })
                          }
                          className={fieldInputCls}
                        >
                          <option value="">Keep Original (Tag Only)</option>
                          {entry.flow.materials.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name} ({m.formula})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  )}
                  {anneal.mode === 'diffusion' && (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <span className={fieldLabelCls}>Depth (nm)</span>
                        <BufferedNumberCell
                          value={anneal.diffusionDepth ?? 200}
                          onChange={(v) =>
                            patchAnneal({ diffusionDepth: Math.max(5, v) })
                          }
                          min={5}
                          step={25}
                          decimals={0}
                        />
                      </div>
                      <div>
                        <span className={fieldLabelCls}>Lat Ratio</span>
                        <BufferedNumberCell
                          value={anneal.lateralFactor ?? 0.8}
                          onChange={(v) =>
                            patchAnneal({
                              lateralFactor: Math.max(0.3, Math.min(1.2, v)),
                            })
                          }
                          min={0.3}
                          max={1.2}
                          step={0.05}
                          decimals={2}
                        />
                      </div>
                    </div>
                  )}
                  {anneal.mode === 'reflow' && (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <span className={fieldLabelCls}>Reflow %</span>
                        <BufferedNumberCell
                          value={anneal.reflowStrength ?? 50}
                          onChange={(v) =>
                            patchAnneal({
                              reflowStrength: Math.max(0, Math.min(100, v)),
                            })
                          }
                          min={0}
                          max={100}
                          step={5}
                          decimals={0}
                          suffix="%"
                        />
                      </div>
                      <div>
                        <span className={fieldLabelCls}>Radius (nm)</span>
                        <BufferedNumberCell
                          value={anneal.reflowRadiusNm ?? 200}
                          onChange={(v) =>
                            patchAnneal({ reflowRadiusNm: Math.max(10, v) })
                          }
                          min={10}
                          step={25}
                          decimals={0}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Bonding Controls */}
              {step.type === 'bonding' && bonding && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <span className={fieldLabelCls}>Method</span>
                    <select
                      value={bonding.bondingMethod}
                      onChange={(e) =>
                        patchBonding({
                          bondingMethod: e.target
                            .value as BondingConfig['bondingMethod'],
                        })
                      }
                      className={fieldSelectCls}
                    >
                      {SUB_MECHANISM_OPTIONS.bonding.map((opt) => (
                        <option key={opt.value} value={opt.value} className="bg-slate-900">
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <span className={fieldLabelCls}>Incoming Face</span>
                    <select
                      value={bonding.incomingFace || 'front'}
                      onChange={(e) =>
                        patchBonding({
                          incomingFace: e.target.value as 'front' | 'back',
                        })
                      }
                      className={fieldSelectCls}
                    >
                      <option value="front">Front</option>
                      <option value="back">Back</option>
                    </select>
                  </div>
                </div>
              )}

              {/* Dicing Controls */}
              {step.type === 'dicing' && dicing && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className={fieldLabelCls}>Method</span>
                      <select
                        value={dicing.method}
                        onChange={(e) =>
                          patchDicing({
                            method: e.target.value as DicingConfig['method'],
                          })
                        }
                        className={fieldSelectCls}
                      >
                        {SUB_MECHANISM_OPTIONS.dicing.map((opt) => (
                          <option key={opt.value} value={opt.value} className="bg-slate-900">
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <span className={fieldLabelCls}>Cut Mode</span>
                      <select
                        value={dicing.cutMode}
                        onChange={(e) =>
                          patchDicing({
                            cutMode: e.target.value as DicingConfig['cutMode'],
                          })
                        }
                        className={fieldSelectCls}
                      >
                        <option value="through-wafer">Through-Wafer</option>
                        <option value="partial-depth">Partial Depth</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <span className={fieldLabelCls}>
                      Kerf Width ({thicknessUnit === 'um' ? 'µm' : 'nm'})
                    </span>
                    <ParametricThicknessInput
                      valueNm={dicing.kerfWidth ?? 400}
                      onChangeNm={(nm) => patchDicing({ kerfWidth: Math.max(10, nm) })}
                      unit={thicknessUnit}
                      minNm={10}
                      stepNm={25}
                      expression={step.paramBindings?.['dicing.kerfWidth']}
                      variables={entry.variables}
                      waferWidth={entry.flow.substrateWidth}
                      suggestedVarName="kerf_width"
                      targetLabel="Dicing Kerf Width"
                      onChangeExpression={(expr) =>
                        bindStepParam(entry, idx, step, 'dicing.kerfWidth', expr)
                      }
                      onCreateAndBind={(name, val, u, desc) =>
                        createAndBindStepParam(
                          entry,
                          idx,
                          step,
                          'dicing.kerfWidth',
                          name,
                          val,
                          u,
                          desc
                        )
                      }
                      onOpenVariablesModal={openVars}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className={fieldLabelCls}>Wall °</span>
                      <BufferedNumberCell
                        value={dicing.sidewallAngle ?? 90}
                        onChange={(v) => patchDicing({ sidewallAngle: v })}
                        min={45}
                        max={90}
                        step={1}
                        decimals={0}
                        suffix="°"
                      />
                    </div>
                    {dicing.cutMode === 'partial-depth' ? (
                      <div>
                        <span className={fieldLabelCls}>Depth (nm)</span>
                        <BufferedNumberCell
                          value={dicing.cutDepth ?? 1500}
                          onChange={(v) => patchDicing({ cutDepth: Math.max(10, v) })}
                          min={10}
                          step={50}
                          decimals={0}
                        />
                      </div>
                    ) : (
                      <div>
                        <span className={fieldLabelCls}>Overcut (nm)</span>
                        <BufferedNumberCell
                          value={dicing.tapeOvercut ?? 120}
                          onChange={(v) =>
                            patchDicing({ tapeOvercut: Math.max(0, v) })
                          }
                          min={0}
                          step={20}
                          decimals={0}
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Tape Frame Controls */}
              {step.type === 'tape-frame' && tape && (
                <div className="space-y-2">
                  <div>
                    <span className={fieldLabelCls}>Action</span>
                    <select
                      value={tape.action}
                      onChange={(e) =>
                        patchTape({
                          action: e.target.value as TapeFrameConfig['action'],
                        })
                      }
                      className={fieldSelectCls}
                    >
                      <option value="mount">Mount Carrier Tape</option>
                      <option value="demount">UV Demount / Release</option>
                    </select>
                  </div>
                  <div>
                    <span className={fieldLabelCls}>Tape Material</span>
                    {renderMaterialSelect(
                      entry.flow.materials,
                      tape.tapeMaterialId || 'mat_dicing_tape',
                      (matId) => patchTape({ tapeMaterialId: matId })
                    )}
                  </div>
                  {tape.action === 'mount' && (
                    <div>
                      <span className={fieldLabelCls}>
                        Tape Thickness ({thicknessUnit === 'um' ? 'µm' : 'nm'})
                      </span>
                      <ParametricThicknessInput
                        valueNm={tape.thickness ?? 600}
                        onChangeNm={(nm) => patchTape({ thickness: Math.max(20, nm) })}
                        unit={thicknessUnit}
                        minNm={20}
                        stepNm={50}
                        expression={step.paramBindings?.['tapeFrame.thickness']}
                        variables={entry.variables}
                        waferWidth={entry.flow.substrateWidth}
                        suggestedVarName="tape_thick"
                        targetLabel="Tape Thickness"
                        onChangeExpression={(expr) =>
                          bindStepParam(entry, idx, step, 'tapeFrame.thickness', expr)
                        }
                        onCreateAndBind={(name, val, u, desc) =>
                          createAndBindStepParam(
                            entry,
                            idx,
                            step,
                            'tapeFrame.thickness',
                            name,
                            val,
                            u,
                            desc
                          )
                        }
                        onOpenVariablesModal={openVars}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Notes */}
              <div>
                <span className={fieldLabelCls}>Step Notes</span>
                <input
                  type="text"
                  value={step.notes || ''}
                  onChange={(e) =>
                    updateEntryStepAtIndex(entry, idx, {
                      ...step,
                      notes: e.target.value,
                    })
                  }
                  placeholder="Optional notes for this step..."
                  className={fieldInputCls}
                />
              </div>
            </div>
          );
        })()}

        {/* Expandable Inline Tool / SOP Editor */}
        {isExpanded && mode === 'tools' && (() => {
          const { exactMatches, mechanismMatches, otherTools } = getToolsForStep(
            allTools,
            step
          );
          return (
            <div className="pt-2 border-t border-slate-800/80 space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <span className={fieldLabelCls}>Type</span>
                  <select
                    value={step.type}
                    onChange={(e) =>
                      handleChangeStepType(
                        entry,
                        idx,
                        step,
                        e.target.value as ProcessStepType
                      )
                    }
                    className={fieldSelectCls}
                  >
                    {step.type === 'substrate' && (
                      <option value="substrate" className="bg-slate-900">
                        Substrate
                      </option>
                    )}
                    {QUICK_ADD_TYPES.map((t) => (
                      <option key={t} value={t} className="bg-slate-900">
                        {STEP_TYPE_BADGES[t].label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <span className={fieldLabelCls}>Library Tool</span>
                  <select
                    value={r.toolId || ''}
                    onChange={(e) => {
                      const tool = allTools.find((t) => t.id === e.target.value);
                      if (!tool) {
                        patchToolRecipe({ toolId: undefined });
                        return;
                      }
                      const nextRecipe = buildToolRecipeFromTool(
                        tool,
                        step.toolRecipe
                      );
                      updateEntryStepAtIndex(entry, idx, {
                        ...step,
                        toolRecipe: nextRecipe,
                      });
                    }}
                    className={`${fieldSelectCls} text-sky-300`}
                  >
                    <option value="">— Custom —</option>
                    {exactMatches.length > 0 && (
                      <optgroup label="Exact Match">
                        {exactMatches.map((t) => (
                          <option key={t.id} value={t.id} className="bg-slate-900">
                            {t.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {mechanismMatches.length > 0 && (
                      <optgroup label={`All ${getMechanismLabel(step.type, true)}`}>
                        {mechanismMatches.map((t) => (
                          <option key={t.id} value={t.id} className="bg-slate-900">
                            {t.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {otherTools.length > 0 && (
                      <optgroup label="Other Tools">
                        {otherTools.map((t) => (
                          <option key={t.id} value={t.id} className="bg-slate-900">
                            {t.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>
              </div>

              <div>
                <span className={fieldLabelCls}>Tool / Bench Name</span>
                <input
                  type="text"
                  value={r.toolName || ''}
                  onChange={(e) => patchToolRecipe({ toolName: e.target.value })}
                  placeholder="Tool / Bench name"
                  className={fieldInputCls}
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <span className={fieldLabelCls}>Temperature</span>
                  <input
                    type="text"
                    value={r.temperature || ''}
                    onChange={(e) => patchToolRecipe({ temperature: e.target.value })}
                    placeholder="22 °C"
                    className={`${fieldInputCls} font-mono text-amber-200`}
                  />
                </div>
                <div>
                  <span className={fieldLabelCls}>Pressure</span>
                  <input
                    type="text"
                    value={r.pressure || ''}
                    onChange={(e) => patchToolRecipe({ pressure: e.target.value })}
                    placeholder="760 Torr"
                    className={`${fieldInputCls} font-mono`}
                  />
                </div>
                <div>
                  <span className={fieldLabelCls}>Power / Dose</span>
                  <input
                    type="text"
                    value={r.power || ''}
                    onChange={(e) => patchToolRecipe({ power: e.target.value })}
                    placeholder="RF / Dose"
                    className={`${fieldInputCls} font-mono`}
                  />
                </div>
                <div>
                  <span className={fieldLabelCls}>Duration</span>
                  <input
                    type="text"
                    value={r.duration || ''}
                    onChange={(e) => patchToolRecipe({ duration: e.target.value })}
                    placeholder="e.g. 5 min"
                    className={`${fieldInputCls} font-mono`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <span className={fieldLabelCls}>Target Rate</span>
                  <input
                    type="text"
                    value={r.targetRate || ''}
                    onChange={(e) => patchToolRecipe({ targetRate: e.target.value })}
                    placeholder="nm/min"
                    className={`${fieldInputCls} font-mono`}
                  />
                </div>
                <div>
                  <span className={fieldLabelCls}>Gases / Chem</span>
                  <input
                    type="text"
                    value={r.gases || ''}
                    onChange={(e) => patchToolRecipe({ gases: e.target.value })}
                    placeholder="Gases / Chemistry"
                    className={fieldInputCls}
                  />
                </div>
              </div>

              <div>
                <span className={fieldLabelCls}>SOP Metrology / Inspection</span>
                <input
                  type="text"
                  value={r.inspectionNotes || ''}
                  onChange={(e) =>
                    patchToolRecipe({ inspectionNotes: e.target.value })
                  }
                  placeholder="SOP metrology / inspection..."
                  className={fieldInputCls}
                />
              </div>

              <div>
                <span className={fieldLabelCls}>General Step Notes</span>
                <input
                  type="text"
                  value={step.notes || ''}
                  onChange={(e) =>
                    updateEntryStepAtIndex(entry, idx, {
                      ...step,
                      notes: e.target.value,
                    })
                  }
                  placeholder="General step notes..."
                  className={fieldInputCls}
                />
              </div>
            </div>
          );
        })()}

        <div className="flex items-center justify-between gap-1 pt-1 border-t border-slate-800/70">
          <button
            type="button"
            onClick={() => toggleMobileStepExpanded(cardExpandKey)}
            aria-expanded={isExpanded}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10.5px] font-medium border transition-colors ${
              isExpanded
                ? 'bg-sky-600/20 border-sky-500/50 text-sky-200'
                : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
            }`}
          >
            {isExpanded ? (
              <>
                <ChevronUp className="w-3 h-3" />
                <span>Done Editing</span>
              </>
            ) : (
              <>
                <Pencil className="w-3 h-3" />
                <span>Edit</span>
              </>
            )}
          </button>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => handleDuplicateStep(entry, idx)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10.5px]"
            >
              <Copy className="w-3 h-3" />
              <span>Copy</span>
            </button>
            {deleteConfirmKey === rowKey ? (
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleDeleteStep(entry, idx)}
                  className="px-2 py-1 rounded-md bg-rose-600 text-white text-[10.5px] font-semibold"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteConfirmKey(null)}
                  className="px-2 py-1 rounded-md bg-slate-800 text-slate-300 text-[10.5px]"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setDeleteConfirmKey(rowKey)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 text-[10.5px]"
              >
                <Trash2 className="w-3 h-3" />
                <span>Delete</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderMobileStepList = (mode: 'process' | 'tools') => {
    const totalMatches = visibleFlowEntries.reduce(
      (sum, entry) => sum + (filteredStepsBySubId.get(entry.substrateId)?.length || 0),
      0
    );

    if (hasStepFilters && totalMatches === 0) {
      return (
        <div className="p-8 text-center text-xs text-slate-400 space-y-2">
          <p>No steps match your current search or filter criteria.</p>
          <button
            type="button"
            onClick={clearFilters}
            className="px-3 py-1.5 rounded-lg bg-slate-800 text-sky-300 font-medium"
          >
            Reset Filters
          </button>
        </div>
      );
    }

    return (
      <div className="p-2.5 space-y-2.5">
        {visibleFlowEntries.map((entry) => {
          const isFlowCollapsed =
            hasMultipleFlows && Boolean(collapsedFlowIds[entry.substrateId]);
          const items = hasStepFilters
            ? filteredStepsBySubId.get(entry.substrateId) || []
            : null;
          return (
            <div key={`m_flow_${entry.substrateId}`} className="space-y-2">
              {hasMultipleFlows && (
                <button
                  type="button"
                  onClick={() =>
                    setCollapsedFlowIds((prev) => ({
                      ...prev,
                      [entry.substrateId]: !prev[entry.substrateId],
                    }))
                  }
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-800 text-left"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {isFlowCollapsed ? (
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    )}
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: entry.color }}
                    />
                    <span className="font-mono text-[10px] text-slate-400 shrink-0">
                      W{entry.seqNum}
                    </span>
                    <span className="text-xs font-semibold text-slate-100 truncate">
                      {entry.name}
                    </span>
                  </div>
                  <span className="font-mono text-[10px] text-slate-400 shrink-0">
                    {entry.flow.steps.length}
                  </span>
                </button>
              )}

              {!isFlowCollapsed &&
                (items ? (
                  items.map(({ step, idx }) =>
                    renderMobileStepCard(entry, step, idx, mode, entry.color)
                  )
                ) : entry.flow.steps.length === 0 ? (
                  <div className="p-4 rounded-xl border border-slate-800/80 bg-slate-950/30 text-center text-xs italic text-slate-500">
                    No fabrication steps yet. Tap Add Step below.
                  </div>
                ) : (
                  entry.timelineItems.map((item) => {
                    if (item.kind === 'block') {
                      const isCollapsed = Boolean(item.block.collapsed);
                      return (
                        <div
                          key={`m_blk_${entry.substrateId}_${item.block.id}`}
                          className="space-y-1.5"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              updateEntryFlow(
                                entry,
                                toggleBlockCollapsed(entry.flow, item.block.id)
                              )
                            }
                            className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-900/90 border border-slate-800 text-left"
                            style={{ borderLeft: `3px solid ${item.block.color}` }}
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              {isCollapsed ? (
                                <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              )}
                              <span className="text-[11px] font-semibold text-slate-200 truncate">
                                {item.block.name}
                              </span>
                            </div>
                            <span className="text-[10px] font-mono text-slate-400 shrink-0">
                              {item.steps.length}
                            </span>
                          </button>
                          {!isCollapsed &&
                            item.steps.map(({ step, idx }) =>
                              renderMobileStepCard(
                                entry,
                                step,
                                idx,
                                mode,
                                item.block.color
                              )
                            )}
                        </div>
                      );
                    }
                    return renderMobileStepCard(entry, item.step, item.idx, mode);
                  })
                ))}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-0 sm:p-2"
      onClick={onClose}
    >
      <div
        className="bg-slate-900 border-0 sm:border border-slate-800 rounded-none sm:rounded-2xl w-full max-w-[1920px] h-[100dvh] sm:h-[94dvh] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header */}
        <div className="px-3 sm:px-5 py-2 sm:py-3 border-b border-slate-800 bg-slate-950/70 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="p-1.5 sm:p-2 rounded-lg bg-cyan-500/15 border border-cyan-500/30 text-cyan-400 shrink-0">
                <Table2 className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-slate-50 truncate">
                  <span className="sm:hidden">Process Properties</span>
                  <span className="hidden sm:inline">Process Properties Manager</span>
                </h3>
                <p className="hidden sm:block text-[11px] text-slate-400 truncate">
                  {hasMultipleFlows ? (
                    effectiveFlowFilter === 'all' ? (
                      <>
                        {flowEntries.length} substrate flows · {totalStepsCount} total{' '}
                        {totalStepsCount === 1 ? 'step' : 'steps'} · {totalBlocksCount}{' '}
                        {totalBlocksCount === 1 ? 'module' : 'modules'}
                      </>
                    ) : (
                      <>
                        Filtered: W{visibleFlowEntries[0]?.seqNum} ({visibleFlowEntries[0]?.name}) ·{' '}
                        {visibleSubLayersCount} substrate{' '}
                        {visibleSubLayersCount === 1 ? 'layer' : 'layers'} ·{' '}
                        {visibleStepsCount} fabrication{' '}
                        {visibleStepsCount === 1 ? 'step' : 'steps'} ·{' '}
                        {formatCleanDecimal((visibleFlowEntries[0]?.flow.substrateWidth || 10000) / 1000, 2)} µm
                      </>
                    )
                  ) : (
                    <>
                      {totalSubLayersCount} substrate{' '}
                      {totalSubLayersCount === 1 ? 'layer' : 'layers'} ·{' '}
                      {totalStepsCount} fabrication{' '}
                      {totalStepsCount === 1 ? 'step' : 'steps'} ·{' '}
                      {totalBlocksCount} {totalBlocksCount === 1 ? 'module' : 'modules'} · Wafer{' '}
                      {formatCleanDecimal(flow.substrateWidth / 1000, 2)} µm
                    </>
                  )}
                </p>
              </div>
            </div>

            {/* Desktop Header Controls */}
            <div className="hidden sm:flex flex-wrap items-center gap-1.5 shrink-0">
              {/* Unit Switcher */}
              <div
                className="flex items-center bg-slate-900 p-0.5 rounded-lg border border-slate-700 text-[11px]"
                title="Display & Input Length Unit"
              >
                <button
                  type="button"
                  onClick={() => onChangeThicknessUnit('nm')}
                  className={`px-2 py-1 rounded-md font-mono font-semibold transition-colors ${
                    thicknessUnit === 'nm'
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-400 hover:text-slate-50'
                  }`}
                >
                  nm
                </button>
                <button
                  type="button"
                  onClick={() => onChangeThicknessUnit('um')}
                  className={`px-2 py-1 rounded-md font-mono font-semibold transition-colors ${
                    thicknessUnit === 'um'
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-400 hover:text-slate-50'
                  }`}
                >
                  µm
                </button>
              </div>

              <button
                type="button"
                onClick={onOpenVariablesModal}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-violet-300 transition-colors"
                title="Open Design Variables Manager"
              >
                <Variable className="w-3.5 h-3.5 text-violet-400" />
                <span>Variables</span>
                {variables.length > 0 && (
                  <span className="px-1 rounded bg-violet-500/20 border border-violet-500/40 font-mono text-[10px]">
                    {variables.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={onOpenMaterialsModal}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-emerald-300 transition-colors"
                title="Open Materials Library"
              >
                <Sliders className="w-3.5 h-3.5 text-emerald-400" />
                <span>Materials</span>
              </button>

              <button
                type="button"
                onClick={onExportCsv}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-emerald-300 transition-colors"
                title="Export Process Flow CSV"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
                <span>CSV</span>
              </button>

              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-slate-50 border border-slate-700 transition-colors"
                title="Close Properties Manager"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Mobile Header Controls (compact single row) */}
            <div className="flex sm:hidden items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setMobileActionsOpen((v) => !v)}
                aria-expanded={mobileActionsOpen}
                aria-label="Toggle tools and export actions"
                className={`p-1.5 rounded-lg border transition-colors ${
                  mobileActionsOpen
                    ? 'bg-cyan-600/25 border-cyan-400/50 text-cyan-200'
                    : 'bg-slate-800 border-slate-700 text-slate-300'
                }`}
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg bg-slate-800 text-slate-300 border border-slate-700"
                aria-label="Close Properties Manager"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Mobile Collapsible Quick Actions Row */}
          {mobileActionsOpen && (
            <div className="sm:hidden mt-2 pt-2 border-t border-slate-800/80 flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <div className="flex items-center bg-slate-900 p-0.5 rounded-lg border border-slate-700 text-[11px] shrink-0">
                <button
                  type="button"
                  onClick={() => onChangeThicknessUnit('nm')}
                  className={`px-2 py-1 rounded-md font-mono font-semibold ${
                    thicknessUnit === 'nm'
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-400'
                  }`}
                >
                  nm
                </button>
                <button
                  type="button"
                  onClick={() => onChangeThicknessUnit('um')}
                  className={`px-2 py-1 rounded-md font-mono font-semibold ${
                    thicknessUnit === 'um'
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-400'
                  }`}
                >
                  µm
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMobileActionsOpen(false);
                  onOpenVariablesModal();
                }}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-[11px] font-medium text-violet-300 whitespace-nowrap shrink-0"
              >
                <Variable className="w-3.5 h-3.5 text-violet-400" />
                <span>Variables{variables.length > 0 ? ` (${variables.length})` : ''}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileActionsOpen(false);
                  onOpenMaterialsModal();
                }}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-[11px] font-medium text-emerald-300 whitespace-nowrap shrink-0"
              >
                <Sliders className="w-3.5 h-3.5 text-emerald-400" />
                <span>Materials</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileActionsOpen(false);
                  onExportCsv();
                }}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-[11px] font-medium text-emerald-300 whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
                <span>CSV</span>
              </button>
            </div>
          )}
        </div>

        {/* View Tabs + Filter Toolbar */}
        <div className="px-2.5 sm:px-5 py-1.5 sm:py-2.5 border-b border-slate-800 bg-slate-900/90 flex flex-col gap-1.5 sm:gap-2 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2.5">
            <div className="grid grid-cols-3 sm:flex items-center gap-1 bg-slate-950 p-0.5 sm:p-1 rounded-xl border border-slate-800 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => setActiveTab('process')}
                className={`flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg text-[11.5px] sm:text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeTab === 'process'
                    ? 'bg-cyan-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                }`}
              >
                <Sliders className="w-3.5 h-3.5 shrink-0" />
                <span className="sm:hidden">Steps</span>
                <span className="hidden sm:inline">Process Specs</span>
                <span className="px-1 sm:px-1.5 py-0.2 rounded bg-black/25 font-mono text-[10px]">
                  {visibleStepsCount}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('tools')}
                className={`flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg text-[11.5px] sm:text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeTab === 'tools'
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                }`}
              >
                <Wrench className="w-3.5 h-3.5 shrink-0" />
                <span className="sm:hidden">Tools</span>
                <span className="hidden sm:inline">Tool &amp; SOP</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('substrate')}
                className={`flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg text-[11.5px] sm:text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeTab === 'substrate'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                }`}
              >
                <Layers className="w-3.5 h-3.5 shrink-0" />
                <span className="sm:hidden">Substrate</span>
                <span className="hidden sm:inline">Substrate &amp; Flow</span>
                <span className="px-1 sm:px-1.5 py-0.2 rounded bg-black/25 font-mono text-[10px]">
                  {visibleSubLayersCount}
                </span>
              </button>
            </div>

            {/* Mobile single-row Search + Filters button */}
            {activeTab !== 'substrate' && (
              <div className="flex sm:hidden items-center gap-1.5 w-full">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search steps, materials..."
                    className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-slate-950 border border-slate-700/80 focus:border-sky-500 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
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
                      ? 'bg-cyan-600/20 border-cyan-500/50 text-cyan-200'
                      : 'bg-slate-800 border-slate-700 text-slate-200'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Filters</span>
                  {activeFilterCount > 0 && (
                    <span className="px-1 rounded bg-cyan-500 text-slate-950 font-mono text-[10px] font-bold">
                      {activeFilterCount}
                    </span>
                  )}
                </button>
                {hasFilters && !mobileFiltersOpen && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="p-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-300 shrink-0"
                    aria-label="Reset filters"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {/* Mobile Substrate Flow filter button if multiple flows */}
            {activeTab === 'substrate' && hasMultipleFlows && (
              <div className="flex sm:hidden items-center gap-1.5 w-full overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => setFlowFilter('all')}
                  className={`px-2 py-1 rounded-lg border text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                    effectiveFlowFilter === 'all'
                      ? 'bg-indigo-600/30 border-indigo-400/60 text-indigo-100'
                      : 'bg-slate-950 border-slate-700/80 text-slate-300'
                  }`}
                >
                  All ({flowEntries.length})
                </button>
                {flowEntries.map((entry) => {
                  const selected = effectiveFlowFilter === entry.substrateId;
                  return (
                    <button
                      key={`m_subf_${entry.substrateId}`}
                      type="button"
                      onClick={() =>
                        setFlowFilter(selected ? 'all' : entry.substrateId)
                      }
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium whitespace-nowrap shrink-0 ${
                        selected
                          ? 'bg-sky-600/25 border-sky-400/60 text-sky-100'
                          : 'bg-slate-950 border-slate-700/80 text-slate-300'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: entry.color }}
                      />
                      <span>W{entry.seqNum}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Desktop Filters (always visible on sm+) */}
            {activeTab !== 'substrate' && (
              <div className="hidden sm:flex flex-wrap items-center gap-1.5 flex-1 justify-end min-w-[260px]">
                <div className="relative flex-1 min-w-[170px] max-w-[260px]">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search steps, materials, tools..."
                    className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-slate-950 border border-slate-700/80 focus:border-sky-500 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                <select
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                  className="px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700/80 text-xs text-slate-200 focus:outline-none cursor-pointer"
                  title="Filter by Operation Type"
                >
                  <option value="all">All Operations</option>
                  <option value="deposition">Deposition</option>
                  <option value="lithography">Lithography</option>
                  <option value="etch">Etch</option>
                  <option value="strip">Strip</option>
                  <option value="liftoff">Lift-off</option>
                  <option value="cmp">CMP / Grind</option>
                  <option value="bonding">Bonding</option>
                  <option value="dicing">Dicing</option>
                  <option value="tape-frame">Tape &amp; Frame</option>
                  <option value="edge-trim">Edge Trim</option>
                  <option value="anneal">Anneal</option>
                </select>

                {visibleBlocks.length > 0 && (
                  <select
                    value={moduleFilter}
                    onChange={(e) => setModuleFilter(e.target.value)}
                    className="px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700/80 text-xs text-slate-200 focus:outline-none cursor-pointer max-w-[180px]"
                    title="Filter by Module"
                  >
                    <option value="all">All Modules</option>
                    <option value="__ungrouped__">Ungrouped</option>
                    {hasMultipleFlows && effectiveFlowFilter === 'all'
                      ? visibleFlowEntries.map((entry) =>
                          entry.blocks.length > 0 ? (
                            <optgroup
                              key={entry.substrateId}
                              label={`W${entry.seqNum}: ${entry.name}`}
                            >
                              {entry.blocks.map((b) => (
                                <option
                                  key={`${entry.substrateId}::${b.id}`}
                                  value={`${entry.substrateId}::${b.id}`}
                                >
                                  {b.name}
                                </option>
                              ))}
                            </optgroup>
                          ) : null
                        )
                      : visibleBlocks.map(({ entry, block }) => (
                          <option
                            key={`${entry.substrateId}::${block.id}`}
                            value={`${entry.substrateId}::${block.id}`}
                          >
                            {block.name}
                          </option>
                        ))}
                  </select>
                )}

                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                  className="px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700/80 text-xs text-slate-200 focus:outline-none cursor-pointer"
                  title="Filter by Step Status"
                >
                  <option value="all">All Status</option>
                  <option value="enabled">Enabled Only</option>
                  <option value="disabled">Skipped Only</option>
                  <option value="bound">Bound (fx) Only</option>
                </select>

                {visibleBlocks.length > 0 && !hasStepFilters && (
                  <button
                    type="button"
                    onClick={handleToggleAllModulesCollapsed}
                    className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-slate-200 transition-colors"
                    title={
                      allVisibleBlocksCollapsed
                        ? 'Expand all process modules'
                        : 'Collapse all process modules'
                    }
                  >
                    {allVisibleBlocksCollapsed ? (
                      <ChevronsUpDown className="w-3.5 h-3.5 text-sky-400" />
                    ) : (
                      <ChevronsDownUp className="w-3.5 h-3.5 text-slate-400" />
                    )}
                    <span>
                      {allVisibleBlocksCollapsed ? 'Expand All' : 'Collapse All'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    if (effectiveSelectedStepKeys.size > 0) {
                      clearStepSelection();
                      setBulkEditOpen(false);
                    } else {
                      setBulkEditOpen((v) => !v);
                    }
                  }}
                  className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors ${
                    bulkEditOpen || effectiveSelectedStepKeys.size > 0
                      ? 'bg-indigo-600/25 border-indigo-400/60 text-indigo-100'
                      : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                  }`}
                  title="Select multiple steps to bulk enable, skip, move, duplicate, or delete"
                >
                  <CheckSquare className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Bulk Edit</span>
                  {effectiveSelectedStepKeys.size > 0 && (
                    <span className="px-1.5 rounded bg-indigo-500 text-white font-mono text-[10px]">
                      {effectiveSelectedStepKeys.size}
                    </span>
                  )}
                </button>

                {hasFilters && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-slate-300"
                    title="Reset all filters"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Mobile Collapsible Filter & View Drawer */}
          {activeTab !== 'substrate' && mobileFiltersOpen && (
            <div className="sm:hidden pt-2 border-t border-slate-800/80 space-y-2">
              {hasMultipleFlows && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  <button
                    type="button"
                    onClick={() => setFlowFilter('all')}
                    className={`px-2 py-1 rounded-lg border text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                      effectiveFlowFilter === 'all'
                        ? 'bg-indigo-600/30 border-indigo-400/60 text-indigo-100'
                        : 'bg-slate-950 border-slate-700/80 text-slate-300'
                    }`}
                  >
                    All ({flowEntries.length})
                  </button>
                  {flowEntries.map((entry) => {
                    const selected = effectiveFlowFilter === entry.substrateId;
                    return (
                      <button
                        key={`mf_${entry.substrateId}`}
                        type="button"
                        onClick={() =>
                          setFlowFilter(selected ? 'all' : entry.substrateId)
                        }
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium whitespace-nowrap shrink-0 ${
                          selected
                            ? 'bg-sky-600/25 border-sky-400/60 text-sky-100'
                            : 'bg-slate-950 border-slate-700/80 text-slate-300'
                        }`}
                      >
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: entry.color }}
                        />
                        <span>W{entry.seqNum}</span>
                        <span className="max-w-[90px] truncate">{entry.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="grid grid-cols-2 gap-1.5">
                <select
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700/80 text-xs text-slate-200 focus:outline-none"
                >
                  <option value="all">All Operations</option>
                  <option value="deposition">Deposition</option>
                  <option value="lithography">Lithography</option>
                  <option value="etch">Etch</option>
                  <option value="strip">Strip</option>
                  <option value="liftoff">Lift-off</option>
                  <option value="cmp">CMP / Grind</option>
                  <option value="bonding">Bonding</option>
                  <option value="dicing">Dicing</option>
                  <option value="tape-frame">Tape &amp; Frame</option>
                  <option value="edge-trim">Edge Trim</option>
                  <option value="anneal">Anneal</option>
                </select>

                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                  className="w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700/80 text-xs text-slate-200 focus:outline-none"
                >
                  <option value="all">All Status</option>
                  <option value="enabled">Enabled Only</option>
                  <option value="disabled">Skipped Only</option>
                  <option value="bound">Bound (fx) Only</option>
                </select>

                {visibleBlocks.length > 0 && (
                  <select
                    value={moduleFilter}
                    onChange={(e) => setModuleFilter(e.target.value)}
                    className="col-span-2 w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700/80 text-xs text-slate-200 focus:outline-none"
                  >
                    <option value="all">All Modules</option>
                    <option value="__ungrouped__">Ungrouped</option>
                    {visibleBlocks.map(({ entry, block }) => (
                      <option
                        key={`m_mod_${entry.substrateId}::${block.id}`}
                        value={`${entry.substrateId}::${block.id}`}
                      >
                        {hasMultipleFlows ? `W${entry.seqNum}: ` : ''}{block.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center bg-slate-950 border border-slate-800 rounded-lg p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setMobileViewMode('cards')}
                    className={`px-2 py-1 rounded-md font-medium ${
                      mobileViewMode === 'cards'
                        ? 'bg-cyan-600 text-white'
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
                        ? 'bg-cyan-600 text-white'
                        : 'text-slate-400'
                    }`}
                  >
                    Table
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  {visibleBlocks.length > 0 && !hasStepFilters && (
                    <button
                      type="button"
                      onClick={handleToggleAllModulesCollapsed}
                      className="p-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-200"
                      aria-label={allVisibleBlocksCollapsed ? 'Expand all modules' : 'Collapse all modules'}
                    >
                      {allVisibleBlocksCollapsed ? (
                        <ChevronsUpDown className="w-3.5 h-3.5 text-sky-400" />
                      ) : (
                        <ChevronsDownUp className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (effectiveSelectedStepKeys.size > 0) {
                        clearStepSelection();
                        setBulkEditOpen(false);
                      } else {
                        setBulkEditOpen((v) => !v);
                      }
                    }}
                    className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-[11px] font-semibold ${
                      bulkEditOpen || effectiveSelectedStepKeys.size > 0
                        ? 'bg-indigo-600/25 border-indigo-400/60 text-indigo-100'
                        : 'bg-slate-800 border-slate-700 text-slate-200'
                    }`}
                  >
                    <CheckSquare className="w-3.5 h-3.5 text-indigo-400" />
                    <span>Bulk</span>
                  </button>
                  {hasFilters && (
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-[11px] text-slate-300"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reset</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Desktop Quick Flow Filter Strip (shown whenever project has multiple substrate flows) */}
          {hasMultipleFlows && (
            <div className="hidden sm:flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-800/70">
              <div
                className="flex flex-wrap items-center gap-1.5"
                role="group"
                aria-label="Filter by substrate flow"
              >
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400 mr-0.5">
                  Flow Filter:
                </span>
                <button
                  type="button"
                  onClick={() => setFlowFilter('all')}
                  aria-pressed={effectiveFlowFilter === 'all'}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${
                    effectiveFlowFilter === 'all'
                      ? 'bg-indigo-600/30 border-indigo-400/60 text-indigo-100'
                      : 'bg-slate-950 border-slate-700/80 text-slate-300 hover:text-slate-100 hover:border-slate-600'
                  }`}
                >
                  <span>All Flows</span>
                  <span className="px-1 rounded bg-black/25 font-mono text-[10px]">
                    {flowEntries.length}
                  </span>
                </button>
                {flowEntries.map((entry) => {
                  const selected = effectiveFlowFilter === entry.substrateId;
                  const countBadge =
                    activeTab === 'substrate'
                      ? entry.subLayers.length
                      : entry.flow.steps.length;
                  return (
                    <button
                      key={entry.substrateId}
                      type="button"
                      onClick={() =>
                        setFlowFilter(selected ? 'all' : entry.substrateId)
                      }
                      aria-pressed={selected}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                        selected
                          ? 'bg-sky-600/25 border-sky-400/60 text-sky-100'
                          : 'bg-slate-950 border-slate-700/80 text-slate-300 hover:text-slate-100 hover:border-slate-600'
                      }`}
                      title={
                        selected
                          ? `Showing ${entry.name} only (click to show all flows)`
                          : `Filter to ${entry.name} only`
                      }
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: entry.color }}
                      />
                      <span className="font-mono text-[10px] text-slate-400">
                        W{entry.seqNum}
                      </span>
                      <span className="truncate max-w-[150px]">{entry.name}</span>
                      {entry.isActive && (
                        <span className="px-1 py-0.2 rounded bg-sky-500/20 text-sky-300 text-[9px] font-mono font-semibold">
                          Active
                        </span>
                      )}
                      <span className="px-1 rounded bg-black/25 font-mono text-[10px] text-slate-400">
                        {countBadge}
                      </span>
                    </button>
                  );
                })}
              </div>

              {flowEntries.length > 4 && (
                <select
                  value={effectiveFlowFilter}
                  onChange={(e) => setFlowFilter(e.target.value)}
                  aria-label="Filter by substrate flow dropdown"
                  className="px-2 py-1 rounded-lg bg-slate-950 border border-slate-700/80 text-[11px] text-slate-200 focus:outline-none cursor-pointer"
                >
                  <option value="all">All Flows ({flowEntries.length})</option>
                  {flowEntries.map((entry) => (
                    <option key={entry.substrateId} value={entry.substrateId}>
                      W{entry.seqNum}: {entry.name} ({entry.flow.steps.length})
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
        </div>

        {/* Bulk Edit Action Bar (Step Tables) */}
        {activeTab !== 'substrate' &&
          (bulkEditOpen || effectiveSelectedStepKeys.size > 0) && (
            <div className="px-3 sm:px-5 py-1.5 sm:py-2 border-b border-indigo-500/35 bg-indigo-950/35 flex flex-nowrap overflow-x-auto sm:flex-wrap items-center justify-between gap-1.5 sm:gap-2 shrink-0 text-xs">
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-600/25 border border-indigo-400/50 text-indigo-100 font-semibold whitespace-nowrap">
                  <CheckSquare className="w-3.5 h-3.5 text-indigo-300" />
                  <span>
                    {effectiveSelectedStepKeys.size > 0
                      ? `${effectiveSelectedStepKeys.size} sel${
                          selectedSubstrateCount > 1
                            ? ` (${selectedSubstrateCount} flows)`
                            : ''
                        }`
                      : 'Bulk Edit'}
                  </span>
                </span>
                {effectiveSelectedStepKeys.size === 0 && (
                  <span className="hidden sm:inline text-[11px] text-slate-300">
                    Check steps below (Shift+Click for range) or select all visible.
                  </span>
                )}
                {visibleStepItems.length > 0 && !allVisibleStepsSelected && (
                  <button
                    type="button"
                    onClick={() => {
                      setBulkDeleteConfirm(false);
                      setSelectedStepKeys((prev) => {
                        const next = new Set(
                          Array.from(prev).filter((k) => allValidStepKeys.has(k))
                        );
                        visibleStepItems.forEach((item) => next.add(item.rowKey));
                        return next;
                      });
                    }}
                    className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-sky-300 font-medium transition-colors whitespace-nowrap shrink-0"
                  >
                    All ({visibleStepItems.length})
                  </button>
                )}
                {effectiveSelectedStepKeys.size > 0 && (
                  <button
                    type="button"
                    onClick={clearStepSelection}
                    className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-slate-300 transition-colors whitespace-nowrap shrink-0"
                  >
                    Clear
                  </button>
                )}
              </div>

              {effectiveSelectedStepKeys.size > 0 && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleBulkToggleStepsEnabled(true)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-200 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0"
                    title="Enable all selected steps"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Enable</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleBulkToggleStepsEnabled(false)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0"
                    title="Skip (disable) all selected steps"
                  >
                    <EyeOff className="w-3.5 h-3.5" />
                    <span>Skip</span>
                  </button>

                  <select
                    value=""
                    onChange={(e) => {
                      if (!e.target.value) return;
                      handleBulkSetStepsSide(e.target.value as ProcessSide);
                    }}
                    className="px-2 py-1 rounded-md bg-slate-900 border border-slate-700 text-[11px] text-slate-200 focus:outline-none cursor-pointer shrink-0"
                    title="Set wafer side for all selected steps"
                  >
                    <option value="">Set Side...</option>
                    <option value="front">Side: Front</option>
                    <option value="back">Side: Back</option>
                    <option value="both">Side: Both (where supported)</option>
                  </select>

                  {singleSelectedSubEntry &&
                    singleSelectedSubEntry.blocks.length > 0 && (
                      <select
                        value=""
                        onChange={(e) => {
                          if (e.target.value === '') return;
                          handleBulkAssignStepsModule(
                            e.target.value === '__ungrouped__'
                              ? ''
                              : e.target.value
                          );
                        }}
                        className="px-2 py-1 rounded-md bg-slate-900 border border-slate-700 text-[11px] text-slate-200 focus:outline-none cursor-pointer max-w-[175px] shrink-0"
                        title="Assign all selected steps to a fabrication module"
                      >
                        <option value="">Move to Module...</option>
                        <option value="__ungrouped__">— Ungrouped —</option>
                        {singleSelectedSubEntry.blocks.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </select>
                    )}

                  <button
                    type="button"
                    onClick={handleBulkDuplicateSteps}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0"
                    title="Duplicate all selected steps"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Duplicate</span>
                  </button>

                  {bulkDeleteConfirm ? (
                    <div className="inline-flex items-center gap-1 pl-1 shrink-0">
                      <button
                        type="button"
                        onClick={handleBulkDeleteSteps}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold shadow-sm transition-colors whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Confirm ({effectiveSelectedStepKeys.size})</span>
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
                      title="Delete all selected steps"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete ({effectiveSelectedStepKeys.size})</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

        {/* Main Scrollable Table / Editor Content */}
        <div className="flex-1 overflow-auto overscroll-contain bg-slate-950/50">
          {activeTab === 'process' && (
            <>
              {mobileViewMode === 'cards' && (
                <div className="sm:hidden">{renderMobileStepList('process')}</div>
              )}
              <table
                className={`${
                  mobileViewMode === 'cards' ? 'hidden sm:table' : 'table'
                } w-full text-left border-collapse`}
              >
                <thead className="sticky top-0 z-10 bg-slate-900 border-b border-slate-800 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="px-2 py-2.5 text-center w-9">
                      <input
                        type="checkbox"
                        checked={allVisibleStepsSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = someVisibleStepsSelected;
                        }}
                        onChange={handleToggleAllVisibleSteps}
                        aria-label="Select all visible steps"
                        title="Select / deselect all visible steps"
                        className="rounded border-slate-600 bg-slate-950 text-indigo-500 focus:ring-0 cursor-pointer"
                      />
                    </th>
                    <th className="px-2 py-2.5 text-center w-12">#</th>
                    <th className="px-1.5 py-2.5 text-center w-10">On</th>
                    <th className="px-2 py-2.5">Step Title &amp; Variant</th>
                    <th className="px-2 py-2.5">Module</th>
                    <th className="px-2 py-2.5">Operation / Method</th>
                    <th className="px-2 py-2.5">Side</th>
                    <th className="px-2 py-2.5">Material / Target / Mask</th>
                    <th className="px-2 py-2.5">
                      Thick / Depth / Dim ({thicknessUnit === 'um' ? 'µm' : 'nm'})
                    </th>
                    <th className="px-2 py-2.5">Key Process Parameters</th>
                    <th className="px-2 py-2.5 text-right w-24">Actions</th>
                  </tr>
                </thead>
                <tbody>{renderStepTableBody('process', 11)}</tbody>
              </table>
            </>
          )}

          {activeTab === 'tools' && (
            <>
              {mobileViewMode === 'cards' && (
                <div className="sm:hidden">{renderMobileStepList('tools')}</div>
              )}
              <table
                className={`${
                  mobileViewMode === 'cards' ? 'hidden sm:table' : 'table'
                } w-full text-left border-collapse`}
              >
                <thead className="sticky top-0 z-10 bg-slate-900 border-b border-slate-800 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="px-2 py-2.5 text-center w-9">
                      <input
                        type="checkbox"
                        checked={allVisibleStepsSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = someVisibleStepsSelected;
                        }}
                        onChange={handleToggleAllVisibleSteps}
                        aria-label="Select all visible steps"
                        title="Select / deselect all visible steps"
                        className="rounded border-slate-600 bg-slate-950 text-indigo-500 focus:ring-0 cursor-pointer"
                      />
                    </th>
                    <th className="px-2 py-2.5 text-center w-12">#</th>
                    <th className="px-1.5 py-2.5 text-center w-10">On</th>
                    <th className="px-2 py-2.5">Step Title</th>
                    <th className="px-2 py-2.5">Library Tool</th>
                    <th className="px-2 py-2.5">Equipment / Tool Name</th>
                    <th className="px-2 py-2.5">Temp</th>
                    <th className="px-2 py-2.5">Pressure</th>
                    <th className="px-2 py-2.5">Power / Dose</th>
                    <th className="px-2 py-2.5">Time / Rate</th>
                    <th className="px-2 py-2.5">Gases / Chemistry</th>
                    <th className="px-2 py-2.5">SOP Metrology &amp; Notes</th>
                    <th className="px-2 py-2.5 text-right w-14">View</th>
                  </tr>
                </thead>
                <tbody>{renderStepTableBody('tools', 13)}</tbody>
              </table>
            </>
          )}

          {activeTab === 'substrate' && (
            <div className="p-3 sm:p-5 space-y-4 sm:space-y-6">
              {visibleFlowEntries.map((entry) => {
                const entryFlow = entry.flow;
                const waferBindOpen = Boolean(waferBindOpenBySubId[entry.substrateId]);
                return (
                  <div
                    key={`sub_tab_${entry.substrateId}`}
                    className={`space-y-4 ${
                      hasMultipleFlows
                        ? 'p-4 rounded-2xl border border-slate-800 bg-slate-900/40'
                        : ''
                    }`}
                  >
                    {hasMultipleFlows && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: entry.color }}
                          />
                          <span
                            className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold text-[#020617] shrink-0"
                            style={{ backgroundColor: entry.color }}
                          >
                            W{entry.seqNum}
                          </span>
                          <span className="text-sm font-bold text-slate-50 truncate">
                            {entry.name}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[9.5px] font-mono font-semibold shrink-0 ${
                              entry.isActive
                                ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                                : 'bg-slate-800 border-slate-700 text-slate-400'
                            }`}
                          >
                            {entry.isActive
                              ? `${entry.roleLabel} · ACTIVE`
                              : entry.roleLabel}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {!entry.isActive && onSelectSubstrate && (
                            <button
                              type="button"
                              onClick={() => onSelectSubstrate(entry.substrateId)}
                              className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-sky-600/25 border border-slate-700 hover:border-sky-500/50 text-sky-300 text-[11px] font-medium transition-colors"
                            >
                              Set Active
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setFlowFilter(
                                effectiveFlowFilter === entry.substrateId
                                  ? 'all'
                                  : entry.substrateId
                              )
                            }
                            className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-[11px] font-medium transition-colors"
                          >
                            {effectiveFlowFilter === entry.substrateId
                              ? 'Show All Flows'
                              : 'Filter This Flow'}
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Flow Metadata Card */}
                    <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 space-y-3">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                        Flow &amp; Wafer Slice Properties
                      </h4>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <label className="space-y-1">
                          <span className="block text-[11px] font-medium text-slate-400">
                            Process Flow Title
                          </span>
                          <input
                            type="text"
                            value={entryFlow.title}
                            onChange={(e) =>
                              updateEntryFlow(entry, {
                                ...entryFlow,
                                title: e.target.value,
                              })
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700/80 focus:border-sky-500 text-xs text-slate-100 focus:outline-none"
                          />
                        </label>
                        <label className="space-y-1 md:col-span-2">
                          <span className="block text-[11px] font-medium text-slate-400">
                            Process Description
                          </span>
                          <input
                            type="text"
                            value={entryFlow.description || ''}
                            onChange={(e) =>
                              updateEntryFlow(entry, {
                                ...entryFlow,
                                description: e.target.value,
                              })
                            }
                            placeholder="Brief summary of device architecture or process goal..."
                            className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700/80 focus:border-sky-500 text-xs text-slate-200 focus:outline-none"
                          />
                        </label>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
                        <div className="space-y-1">
                          <span className="block text-[11px] font-medium text-slate-400">
                            Wafer Cross-Section Width (µm)
                          </span>
                          <div className="flex items-center gap-1">
                            {entryFlow.paramBindings?.substrateWidth ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setWaferBindOpenBySubId((prev) => ({
                                    ...prev,
                                    [entry.substrateId]: !prev[entry.substrateId],
                                  }))
                                }
                                className="flex-1 px-2.5 py-1.5 rounded-lg bg-violet-950/40 border border-violet-500/50 text-xs font-mono text-violet-200 text-left truncate"
                              >
                                {formatCleanDecimal(entryFlow.substrateWidth / 1000, 3)} µm (=
                                {entryFlow.paramBindings.substrateWidth})
                              </button>
                            ) : (
                              <BufferedNumberCell
                                value={entryFlow.substrateWidth / 1000}
                                onChange={(um) => {
                                  const maxUm =
                                    (entryFlow.waferEdge?.diameterMm &&
                                    entryFlow.waferEdge.diameterMm > 0
                                      ? entryFlow.waferEdge.diameterMm
                                      : 200) * 1000;
                                  const clamped = Math.max(1, Math.min(maxUm, um));
                                  updateEntryFlow(
                                    entry,
                                    resolveFlowParameters({
                                      ...entryFlow,
                                      substrateWidth: Math.round(clamped * 1000),
                                    })
                                  );
                                }}
                                min={1}
                                max={
                                  (entryFlow.waferEdge?.diameterMm &&
                                  entryFlow.waferEdge.diameterMm > 0
                                    ? entryFlow.waferEdge.diameterMm
                                    : 200) * 1000
                                }
                                step={0.5}
                                decimals={3}
                                suffix="µm"
                                className="flex-1"
                              />
                            )}
                            <ParamBindingBadge
                              expression={entryFlow.paramBindings?.substrateWidth}
                              isOpen={waferBindOpen}
                              onToggle={() =>
                                setWaferBindOpenBySubId((prev) => ({
                                  ...prev,
                                  [entry.substrateId]: !prev[entry.substrateId],
                                }))
                              }
                              compact
                            />
                          </div>
                          {waferBindOpen && (
                            <ParamBindingPanel
                              expression={entryFlow.paramBindings?.substrateWidth}
                              variables={entry.variables}
                              waferWidth={entryFlow.substrateWidth}
                              currentValue={entryFlow.substrateWidth}
                              unit="um"
                              suggestedVarName="wafer_w"
                              targetLabel="Wafer Slice Width"
                              onChangeExpression={(expr) => {
                                const nextBindings = {
                                  ...(entryFlow.paramBindings || {}),
                                };
                                if (expr && expr.trim()) {
                                  nextBindings.substrateWidth = expr.trim();
                                } else {
                                  delete nextBindings.substrateWidth;
                                }
                                updateEntryFlow(
                                  entry,
                                  resolveFlowParameters({
                                    ...entryFlow,
                                    paramBindings:
                                      Object.keys(nextBindings).length > 0
                                        ? nextBindings
                                        : undefined,
                                  })
                                );
                              }}
                              onCreateVariable={
                                entry.isActive ? onCreateVariable : undefined
                              }
                              onOpenVariablesModal={() => {
                                if (!entry.isActive && onSelectSubstrate) {
                                  onSelectSubstrate(entry.substrateId);
                                }
                                onOpenVariablesModal();
                              }}
                              onClose={() =>
                                setWaferBindOpenBySubId((prev) => ({
                                  ...prev,
                                  [entry.substrateId]: false,
                                }))
                              }
                            />
                          )}
                        </div>

                        <label className="space-y-1">
                          <span className="block text-[11px] font-medium text-slate-400">
                            Load Starting Substrate Preset
                          </span>
                          <select
                            value=""
                            onChange={(e) => {
                              const preset = SUBSTRATE_PRESETS.find(
                                (p) => p.name === e.target.value
                              );
                              if (!preset) return;
                              const newLayers: SubstrateLayer[] = preset.layers.map(
                                (l, i) => ({
                                  ...l,
                                  id: `sub_layer_${Date.now()}_${i}`,
                                })
                              );
                              handleUpdateLayersForEntry(entry, newLayers);
                            }}
                            className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700/80 text-xs text-slate-200 focus:outline-none cursor-pointer"
                          >
                            <option value="">Choose a substrate preset...</option>
                            {SUBSTRATE_PRESETS.map((p) => (
                              <option key={p.name} value={p.name} className="bg-slate-900">
                                {p.name}
                              </option>
                            ))}
                          </select>
                        </label>

                        <div className="flex items-end">
                          <div className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 flex items-center justify-between text-xs">
                            <span className="text-slate-400">Total Substrate Thickness</span>
                            <span className="font-mono font-bold text-emerald-300">
                              {formatThickness(entry.totalSubThickness, thicknessUnit)}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Substrate Stack Table */}
                    <div className="bg-slate-900/90 border border-slate-800 rounded-xl overflow-hidden">
                      <div className="px-3 sm:px-4 py-2.5 border-b border-slate-800 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <h4 className="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-slate-200 truncate">
                            Starting Substrate Stack
                            <span className="hidden sm:inline"> (Bottom → Top Surface)</span>
                          </h4>
                          <span className="sm:hidden block text-[10px] text-slate-500">
                            Bottom → Top Surface
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const newLayer: SubstrateLayer = {
                              id: `sub_layer_${Date.now()}`,
                              name: `Substrate Film #${entry.subLayers.length + 1}`,
                              materialId: 'mat_sio2_thermal',
                              thickness: 300,
                            };
                            handleUpdateLayersForEntry(entry, [
                              ...entry.subLayers,
                              newLayer,
                            ]);
                          }}
                          className="shrink-0 flex items-center gap-1 px-2.5 py-1.5 sm:py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Add Layer</span>
                        </button>
                      </div>

                      {/* Mobile Substrate Layer Cards */}
                      <div className="sm:hidden divide-y divide-slate-800/80">
                        {entry.subLayers.map((layer, lIdx) => (
                          <div key={layer.id} className="p-3 space-y-2.5">
                            <div className="flex items-center gap-2">
                              <div className="shrink-0 flex items-center gap-1">
                                <span className="px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 font-mono text-[10px] font-semibold text-slate-300">
                                  L{lIdx + 1}
                                </span>
                                {lIdx === entry.subLayers.length - 1 && (
                                  <span className="text-[9px] font-semibold uppercase tracking-wide text-emerald-400">
                                    Top
                                  </span>
                                )}
                                {lIdx === 0 && entry.subLayers.length > 1 && (
                                  <span className="text-[9px] font-semibold uppercase tracking-wide text-slate-500">
                                    Base
                                  </span>
                                )}
                              </div>
                              <input
                                type="text"
                                value={layer.name || ''}
                                onChange={(e) =>
                                  handleUpdateSubstrateLayerForEntry(entry, lIdx, {
                                    name: e.target.value,
                                  })
                                }
                                placeholder="Layer name"
                                className="flex-1 min-w-0 px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700/80 focus:border-emerald-500 text-xs text-slate-100 focus:outline-none"
                              />
                              <div className="shrink-0 flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={lIdx === entry.subLayers.length - 1}
                                  onClick={() =>
                                    handleMoveSubstrateLayerForEntry(entry, lIdx, 'up')
                                  }
                                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 border border-slate-700 text-slate-300"
                                  title="Move layer up (toward top surface)"
                                >
                                  <ArrowUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={lIdx === 0}
                                  onClick={() =>
                                    handleMoveSubstrateLayerForEntry(entry, lIdx, 'down')
                                  }
                                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 border border-slate-700 text-slate-300"
                                  title="Move layer down (toward base)"
                                >
                                  <ArrowDown className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 gap-2">
                              <div>
                                <span className="block text-[10px] font-medium uppercase tracking-wider text-slate-500 mb-1">
                                  Material
                                </span>
                                {renderMaterialSelect(
                                  entryFlow.materials,
                                  layer.materialId,
                                  (matId) =>
                                    handleUpdateSubstrateLayerForEntry(entry, lIdx, {
                                      materialId: matId,
                                    })
                                )}
                              </div>
                              <div className="flex items-end gap-2">
                                <div className="flex-1 min-w-0">
                                  <span className="block text-[10px] font-medium uppercase tracking-wider text-slate-500 mb-1">
                                    Thickness ({thicknessUnit === 'um' ? 'µm' : 'nm'})
                                  </span>
                                  <ParametricThicknessInput
                                    valueNm={layer.thickness}
                                    onChangeNm={(nm) =>
                                      handleUpdateSubstrateLayerForEntry(entry, lIdx, {
                                        thickness: Math.max(1, nm),
                                      })
                                    }
                                    unit={thicknessUnit}
                                    minNm={1}
                                    stepNm={50}
                                    expression={layer.paramBindings?.thickness}
                                    variables={entry.variables}
                                    waferWidth={entryFlow.substrateWidth}
                                    suggestedVarName={`sub_l${lIdx + 1}_t`}
                                    targetLabel={`${
                                      layer.name || `Layer ${lIdx + 1}`
                                    } Thickness`}
                                    onChangeExpression={(expr) => {
                                      const nextBindings = {
                                        ...(layer.paramBindings || {}),
                                      };
                                      if (expr && expr.trim()) {
                                        nextBindings.thickness = expr.trim();
                                      } else {
                                        delete nextBindings.thickness;
                                      }
                                      handleUpdateSubstrateLayerForEntry(entry, lIdx, {
                                        paramBindings:
                                          Object.keys(nextBindings).length > 0
                                            ? nextBindings
                                            : undefined,
                                      });
                                    }}
                                    onCreateVariable={
                                      entry.isActive ? onCreateVariable : undefined
                                    }
                                    onOpenVariablesModal={() => {
                                      if (!entry.isActive && onSelectSubstrate) {
                                        onSelectSubstrate(entry.substrateId);
                                      }
                                      onOpenVariablesModal();
                                    }}
                                  />
                                </div>
                                <div className="shrink-0 flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleDuplicateSubstrateLayerForEntry(entry, lIdx)
                                    }
                                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300"
                                    title="Duplicate layer"
                                  >
                                    <Copy className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={entry.subLayers.length <= 1}
                                    onClick={() => {
                                      if (entry.subLayers.length <= 1) return;
                                      handleUpdateLayersForEntry(
                                        entry,
                                        entry.subLayers.filter((_, i) => i !== lIdx)
                                      );
                                    }}
                                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-500/20 disabled:opacity-35 border border-slate-700 text-slate-400 hover:text-rose-300"
                                    title="Delete layer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="hidden sm:block overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                          <thead className="bg-slate-950/70 border-b border-slate-800 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                            <tr>
                              <th className="px-3 py-2 text-center w-14">Stack</th>
                              <th className="px-3 py-2">Layer Name</th>
                              <th className="px-3 py-2">Material</th>
                              <th className="px-3 py-2 w-56">
                                Thickness ({thicknessUnit === 'um' ? 'µm' : 'nm'})
                              </th>
                              <th className="px-3 py-2 text-right w-32">Actions</th>
                            </tr>
                          </thead>
                          <tbody>
                            {entry.subLayers.map((layer, lIdx) => (
                              <tr
                                key={layer.id}
                                className="border-b border-slate-800/80 hover:bg-slate-900/60"
                              >
                                <td className="px-3 py-2 text-center font-mono text-[11px] text-slate-400">
                                  L{lIdx + 1}
                                  {lIdx === entry.subLayers.length - 1 && (
                                    <span className="block text-[9px] text-emerald-400">
                                      Top
                                    </span>
                                  )}
                                  {lIdx === 0 && entry.subLayers.length > 1 && (
                                    <span className="block text-[9px] text-slate-500">
                                      Base
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2 min-w-[200px]">
                                  <input
                                    type="text"
                                    value={layer.name || ''}
                                    onChange={(e) =>
                                      handleUpdateSubstrateLayerForEntry(entry, lIdx, {
                                        name: e.target.value,
                                      })
                                    }
                                    className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700/80 focus:border-emerald-500 text-xs text-slate-100 focus:outline-none"
                                  />
                                </td>
                                <td className="px-3 py-2 min-w-[220px]">
                                  {renderMaterialSelect(
                                    entryFlow.materials,
                                    layer.materialId,
                                    (matId) =>
                                      handleUpdateSubstrateLayerForEntry(entry, lIdx, {
                                        materialId: matId,
                                      })
                                  )}
                                </td>
                                <td className="px-3 py-2">
                                  <ParametricThicknessInput
                                    valueNm={layer.thickness}
                                    onChangeNm={(nm) =>
                                      handleUpdateSubstrateLayerForEntry(entry, lIdx, {
                                        thickness: Math.max(1, nm),
                                      })
                                    }
                                    unit={thicknessUnit}
                                    minNm={1}
                                    stepNm={50}
                                    expression={layer.paramBindings?.thickness}
                                    variables={entry.variables}
                                    waferWidth={entryFlow.substrateWidth}
                                    suggestedVarName={`sub_l${lIdx + 1}_t`}
                                    targetLabel={`${
                                      layer.name || `Layer ${lIdx + 1}`
                                    } Thickness`}
                                    onChangeExpression={(expr) => {
                                      const nextBindings = {
                                        ...(layer.paramBindings || {}),
                                      };
                                      if (expr && expr.trim()) {
                                        nextBindings.thickness = expr.trim();
                                      } else {
                                        delete nextBindings.thickness;
                                      }
                                      handleUpdateSubstrateLayerForEntry(entry, lIdx, {
                                        paramBindings:
                                          Object.keys(nextBindings).length > 0
                                            ? nextBindings
                                            : undefined,
                                      });
                                    }}
                                    onCreateVariable={
                                      entry.isActive ? onCreateVariable : undefined
                                    }
                                    onOpenVariablesModal={() => {
                                      if (!entry.isActive && onSelectSubstrate) {
                                        onSelectSubstrate(entry.substrateId);
                                      }
                                      onOpenVariablesModal();
                                    }}
                                  />
                                </td>
                                <td className="px-3 py-2 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={lIdx === entry.subLayers.length - 1}
                                      onClick={() =>
                                        handleMoveSubstrateLayerForEntry(entry, lIdx, 'up')
                                      }
                                      className="p-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-35 border border-slate-700 text-slate-300"
                                      title="Move layer up (toward top surface)"
                                    >
                                      <ArrowUp className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={lIdx === 0}
                                      onClick={() =>
                                        handleMoveSubstrateLayerForEntry(
                                          entry,
                                          lIdx,
                                          'down'
                                        )
                                      }
                                      className="p-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-35 border border-slate-700 text-slate-300"
                                      title="Move layer down (toward base)"
                                    >
                                      <ArrowDown className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleDuplicateSubstrateLayerForEntry(entry, lIdx)
                                      }
                                      className="p-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300"
                                      title="Duplicate layer"
                                    >
                                      <Copy className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={entry.subLayers.length <= 1}
                                      onClick={() => {
                                        if (entry.subLayers.length <= 1) return;
                                        handleUpdateLayersForEntry(
                                          entry,
                                          entry.subLayers.filter((_, i) => i !== lIdx)
                                        );
                                      }}
                                      className="p-1 rounded bg-slate-800 hover:bg-rose-500/20 disabled:opacity-35 border border-slate-700 text-slate-400 hover:text-rose-300"
                                      title="Delete layer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer Bar */}
        <div className="border-t border-slate-800 bg-slate-950/90 shrink-0 text-xs">
          {/* Mobile expandable Add Step panel */}
          {activeTab !== 'substrate' && mobileAddOpen && (
            <div className="sm:hidden px-3 py-2.5 border-b border-slate-800 bg-slate-900 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-200">
                  Add Process Step
                </span>
                <button
                  type="button"
                  onClick={() => setMobileAddOpen(false)}
                  className="text-slate-400 hover:text-slate-200"
                  aria-label="Collapse add step panel"
                >
                  <ChevronDown className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {hasMultipleFlows && effectiveFlowFilter === 'all' && (
                  <select
                    value={resolvedAddTargetEntry?.substrateId || ''}
                    onChange={(e) => setAddTargetSubId(e.target.value)}
                    className="col-span-2 w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100 focus:outline-none"
                  >
                    {flowEntries.map((entry) => (
                      <option
                        key={`m_add_f_${entry.substrateId}`}
                        value={entry.substrateId}
                        className="bg-slate-900"
                      >
                        W{entry.seqNum}: {entry.name}
                      </option>
                    ))}
                  </select>
                )}
                <select
                  value={addStepType}
                  onChange={(e) =>
                    setAddStepType(e.target.value as ProcessStepType)
                  }
                  className="w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-200 focus:outline-none"
                >
                  {QUICK_ADD_TYPES.map((t) => (
                    <option key={`m_t_${t}`} value={t} className="bg-slate-900">
                      {STEP_TYPE_BADGES[t]?.label || t}
                    </option>
                  ))}
                </select>
                {(resolvedAddTargetEntry?.flow.steps.length || 0) > 0 && (
                  <select
                    value={
                      typeof addPlacement === 'number' &&
                      addPlacement >= (resolvedAddTargetEntry?.flow.steps.length || 0)
                        ? 'end'
                        : String(addPlacement)
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === 'end' || val === 'start') {
                        setAddPlacement(val);
                      } else {
                        const idxNum = Number(val);
                        setAddPlacement(Number.isFinite(idxNum) ? idxNum : 'end');
                      }
                    }}
                    className="w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-200 focus:outline-none"
                  >
                    <option value="end" className="bg-slate-900">
                      At End
                    </option>
                    <option value="start" className="bg-slate-900">
                      At Start
                    </option>
                    {(resolvedAddTargetEntry?.flow.steps || []).map((s, sIdx) => (
                      <option
                        key={`m_pl_${s.id}`}
                        value={String(sIdx)}
                        className="bg-slate-900"
                      >
                        After #{sIdx + 1}: {s.title}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  handleQuickAddStep();
                  setMobileAddOpen(false);
                }}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>
                  {addPlacement === 'end' ||
                  (resolvedAddTargetEntry?.flow.steps.length || 0) === 0
                    ? 'Add Step'
                    : 'Insert Step'}
                </span>
              </button>
            </div>
          )}

          <div className="px-3 sm:px-5 py-2 sm:py-2.5 flex items-center justify-between gap-2">
            {/* Mobile compact footer row */}
            <div className="flex sm:hidden items-center gap-2 min-w-0">
              {activeTab !== 'substrate' ? (
                <button
                  type="button"
                  onClick={() => setMobileAddOpen((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Step</span>
                  {mobileAddOpen ? (
                    <ChevronDown className="w-3 h-3 opacity-80" />
                  ) : (
                    <ChevronUp className="w-3 h-3 opacity-80" />
                  )}
                </button>
              ) : (
                <span className="text-[11px] text-slate-400 truncate">
                  {visibleSubLayersCount} substrate {visibleSubLayersCount === 1 ? 'layer' : 'layers'}
                </span>
              )}
            </div>

            {/* Desktop full footer controls */}
            <div className="hidden sm:flex flex-wrap items-center gap-2">
              {activeTab !== 'substrate' ? (
                <>
                  {hasMultipleFlows && effectiveFlowFilter === 'all' && (
                    <select
                      value={resolvedAddTargetEntry?.substrateId || ''}
                      onChange={(e) => setAddTargetSubId(e.target.value)}
                      className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 focus:outline-none cursor-pointer max-w-[175px]"
                      title="Choose which substrate flow receives the new step"
                    >
                      {flowEntries.map((entry) => (
                        <option
                          key={entry.substrateId}
                          value={entry.substrateId}
                          className="bg-slate-900"
                        >
                          W{entry.seqNum}: {entry.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <select
                    value={addStepType}
                    onChange={(e) =>
                      setAddStepType(e.target.value as ProcessStepType)
                    }
                    className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200 focus:outline-none cursor-pointer"
                  >
                    {QUICK_ADD_TYPES.map((t) => (
                      <option key={t} value={t} className="bg-slate-900">
                        {STEP_TYPE_BADGES[t]?.label || t}
                      </option>
                    ))}
                  </select>
                  {(resolvedAddTargetEntry?.flow.steps.length || 0) > 0 && (
                    <select
                      value={
                        typeof addPlacement === 'number' &&
                        addPlacement >= (resolvedAddTargetEntry?.flow.steps.length || 0)
                          ? 'end'
                          : String(addPlacement)
                      }
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === 'end' || val === 'start') {
                          setAddPlacement(val);
                        } else {
                          const idxNum = Number(val);
                          setAddPlacement(Number.isFinite(idxNum) ? idxNum : 'end');
                        }
                      }}
                      className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200 focus:outline-none cursor-pointer max-w-[230px]"
                      title="Choose where to insert the new step in the process flow"
                    >
                      <option value="end" className="bg-slate-900">
                        At End of Flow
                      </option>
                      <option value="start" className="bg-slate-900">
                        Before Step 1 (Start)
                      </option>
                      {(resolvedAddTargetEntry?.flow.steps || []).map((s, sIdx) => (
                        <option key={s.id} value={String(sIdx)} className="bg-slate-900">
                          After Step {sIdx + 1}: {s.title}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    onClick={handleQuickAddStep}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>
                      {addPlacement === 'end' ||
                      (resolvedAddTargetEntry?.flow.steps.length || 0) === 0
                        ? 'Add Step'
                        : 'Insert Step'}
                    </span>
                  </button>
                  <span className="text-[11px] text-slate-500 hidden xl:inline">
                    Tip: Click + on any row to insert right after that step.
                  </span>
                </>
              ) : (
                <span className="text-[11px] text-slate-500">
                  All starting substrate edits immediately update downstream steps.
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="px-3.5 sm:px-4 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold transition-colors ml-auto shrink-0"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
