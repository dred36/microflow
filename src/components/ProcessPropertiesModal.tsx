/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  ProcessFlow,
  ProcessStep,
  ProcessStepType,
  ProcessSide,
  SubstrateLayer,
  EtchRecipe,
  CleanroomTool,
  VariableUnit,
  DepositionConfig,
  LithographyConfig,
  EtchConfig,
  StripConfig,
  CmpConfig,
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
import { resolveResistMaterialId, getMaterialById } from '../lib/materials';
import { resolveFlowParameters } from '../lib/variableUtils';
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
  ChevronsDownUp,
  ChevronsUpDown,
} from 'lucide-react';

interface ProcessPropertiesModalProps {
  flow: ProcessFlow;
  thicknessUnit: ThicknessUnit;
  onChangeThicknessUnit: (unit: ThicknessUnit) => void;
  activeStepIndex: number;
  allEtchRecipes: EtchRecipe[];
  allTools: CleanroomTool[];
  onUpdateFlow: (updated: ProcessFlow) => void;
  onUpdateStepAtIndex: (stepIndex: number, updatedStep: ProcessStep) => void;
  onCreateVariable?: (
    name: string,
    value: number,
    unit: VariableUnit,
    description?: string
  ) => void;
  onSelectStepIndex: (stepIndex: number) => void;
  onOpenMaterialsModal: () => void;
  onOpenVariablesModal: () => void;
  onOpenMaskLevelsModal: (maskId?: string) => void;
  onExportCsv: () => void;
  onClose: () => void;
  projectContext?: SimulationProjectContext;
}

type PropertiesTab = 'process' | 'tools' | 'substrate';
type StatusFilter = 'all' | 'enabled' | 'disabled' | 'bound';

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
  'anneal',
];

function createDefaultStep(
  type: ProcessStepType,
  waferWidth: number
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
    case 'lithography':
      return {
        id,
        title: getDefaultStepTitle('lithography'),
        type: 'lithography',
        enabled: true,
        lithography: {
          resistMaterialId: 'mat_pr_pos',
          resistThickness: 1000,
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
        enabled: true,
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
  thicknessUnit,
  onChangeThicknessUnit,
  activeStepIndex,
  allEtchRecipes,
  allTools,
  onUpdateFlow,
  onUpdateStepAtIndex,
  onCreateVariable,
  onSelectStepIndex,
  onOpenMaterialsModal,
  onOpenVariablesModal,
  onOpenMaskLevelsModal,
  onExportCsv,
  onClose,
  projectContext,
}) => {
  const [activeTab, setActiveTab] = useState<PropertiesTab>('process');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [moduleFilter, setModuleFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [deleteConfirmStepId, setDeleteConfirmStepId] = useState<string | null>(null);
  const [addStepType, setAddStepType] = useState<ProcessStepType>('deposition');
  const [addPlacement, setAddPlacement] = useState<'end' | 'start' | number>('end');
  const [inlineInsertAfterIdx, setInlineInsertAfterIdx] = useState<
    number | 'start' | null
  >(null);
  const [openBindingKey, setOpenBindingKey] = useState<string | null>(null);
  const [waferBindOpen, setWaferBindOpen] = useState<boolean>(false);

  const blocks = flow.blocks || [];
  const variables = flow.variables || [];
  const masks = flow.masks || [];
  const subLayers: SubstrateLayer[] = flow.substrateLayers || [
    {
      id: 'sub_default',
      name: 'Bulk Silicon <100>',
      materialId: flow.substrateMaterialId || 'mat_si_sub',
      thickness: flow.substrateThickness || 3000,
    },
  ];
  const totalSubThickness = subLayers.reduce((acc, l) => acc + (l.thickness || 0), 0);

  const timelineItems = useMemo(() => buildTimelineItems(flow), [flow]);

  const hasFilters =
    searchQuery.trim().length > 0 ||
    typeFilter !== 'all' ||
    moduleFilter !== 'all' ||
    statusFilter !== 'all';

  const stepMatchesFilters = (step: ProcessStep, idx: number): boolean => {
    if (typeFilter !== 'all' && step.type !== typeFilter) return false;
    if (moduleFilter === '__ungrouped__' && step.blockId) return false;
    if (
      moduleFilter !== 'all' &&
      moduleFilter !== '__ungrouped__' &&
      step.blockId !== moduleFilter
    ) {
      return false;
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
      blocks.find((b) => b.id === step.blockId)?.name.toLowerCase() || '';
    const matName = step.materialId
      ? getMaterialById(flow.materials, step.materialId).name.toLowerCase()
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

  const filteredSteps = useMemo(() => {
    return flow.steps
      .map((step, idx) => ({ step, idx }))
      .filter(({ step, idx }) => stepMatchesFilters(step, idx));
  }, [flow.steps, searchQuery, typeFilter, moduleFilter, statusFilter, blocks, flow.materials, allEtchRecipes]);

  const clearFilters = () => {
    setSearchQuery('');
    setTypeFilter('all');
    setModuleFilter('all');
    setStatusFilter('all');
  };

  const bindStepParam = (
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
    onUpdateStepAtIndex(stepIdx, {
      ...step,
      paramBindings: Object.keys(nextBindings).length > 0 ? nextBindings : undefined,
    });
  };

  const createAndBindStepParam = (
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
    const nextSteps = flow.steps.map((s, i) =>
      i === stepIdx ? { ...step, paramBindings: nextBindings } : s
    );
    onUpdateFlow(
      resolveFlowParameters({
        ...flow,
        variables: [...variables, newVar],
        steps: nextSteps,
      })
    );
  };

  const handleDuplicateStep = (idx: number) => {
    const source = flow.steps[idx];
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
    const updatedSteps = [...flow.steps];
    updatedSteps.splice(idx + 1, 0, cloned);
    let nextFlow: ProcessFlow = { ...flow, steps: updatedSteps };
    if (cloned.type === 'lithography') {
      nextFlow = attachNewMaskToLithoStep(nextFlow, cloned.id);
    }
    onUpdateFlow(resolveFlowParameters(nextFlow));
  };

  const handleDeleteStep = (idx: number) => {
    const nextFlow = deleteStepFromTimeline(flow, idx);
    onUpdateFlow(resolveFlowParameters(nextFlow));
    setDeleteConfirmStepId(null);
  };

  const insertNewStep = (
    type: ProcessStepType,
    placement: 'end' | 'start' | number
  ) => {
    const newStep = createDefaultStep(type, flow.substrateWidth);
    let insertedFlow: ProcessFlow;

    if (placement === 'start') {
      insertedFlow = insertStepAfterIndex(flow, newStep, -1).flow;
    } else if (typeof placement === 'number' && flow.steps.length > 0) {
      const clampedIdx = Math.max(0, Math.min(flow.steps.length - 1, placement));
      const anchorBlockId = flow.steps[clampedIdx]?.blockId;
      insertedFlow = insertStepAfterIndex(flow, newStep, clampedIdx).flow;
      if (anchorBlockId && insertedFlow.blocks) {
        insertedFlow = {
          ...insertedFlow,
          blocks: insertedFlow.blocks.map((b) =>
            b.id === anchorBlockId ? { ...b, collapsed: false } : b
          ),
        };
      }
    } else {
      const targetBlockId =
        moduleFilter !== 'all' && moduleFilter !== '__ungrouped__'
          ? moduleFilter
          : null;
      insertedFlow = insertStepIntoTimeline(flow, newStep, targetBlockId).flow;
    }

    const withMask =
      type === 'lithography'
        ? attachNewMaskToLithoStep(insertedFlow, newStep.id)
        : insertedFlow;
    onUpdateFlow(resolveFlowParameters(withMask));
    setInlineInsertAfterIdx(null);
  };

  const handleQuickAddStep = () => {
    const effectivePlacement =
      typeof addPlacement === 'number' && addPlacement >= flow.steps.length
        ? 'end'
        : addPlacement;
    insertNewStep(addStepType, effectivePlacement);
  };

  const handleChangeStepType = (
    stepIdx: number,
    step: ProcessStep,
    nextType: ProcessStepType
  ) => {
    if (step.type === nextType) return;
    const template = createDefaultStep(nextType, flow.substrateWidth);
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
    onUpdateStepAtIndex(stepIdx, converted);
  };

  const handleApplyEtchRecipeToRow = (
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
      onUpdateStepAtIndex(stepIdx, {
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

    onUpdateStepAtIndex(stepIdx, {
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

  // Substrate tab helpers
  const handleUpdateLayers = (updatedLayers: SubstrateLayer[]) => {
    onUpdateFlow(
      resolveFlowParameters({
        ...flow,
        substrateLayers: updatedLayers,
        substrateThickness: updatedLayers.reduce(
          (acc, l) => acc + (l.thickness || 0),
          0
        ),
        substrateMaterialId: updatedLayers[0]?.materialId || 'mat_si_sub',
      })
    );
  };

  const handleUpdateSubstrateLayer = (
    idx: number,
    patch: Partial<SubstrateLayer>
  ) => {
    const updated = subLayers.map((l, i) => (i === idx ? { ...l, ...patch } : l));
    handleUpdateLayers(updated);
  };

  const handleMoveSubstrateLayer = (idx: number, dir: 'up' | 'down') => {
    const targetIdx = dir === 'up' ? idx + 1 : idx - 1;
    if (targetIdx < 0 || targetIdx >= subLayers.length) return;
    const updated = [...subLayers];
    const tmp = updated[idx];
    updated[idx] = updated[targetIdx];
    updated[targetIdx] = tmp;
    handleUpdateLayers(updated);
  };

  const handleDuplicateSubstrateLayer = (idx: number) => {
    const orig = subLayers[idx];
    if (!orig) return;
    const cloned: SubstrateLayer = {
      ...orig,
      id: `sub_layer_${Date.now()}`,
      name: `${orig.name || 'Layer'} (Copy)`,
    };
    const updated = [...subLayers];
    updated.splice(idx + 1, 0, cloned);
    handleUpdateLayers(updated);
  };

  const renderMaterialSelect = (
    value: string,
    onChange: (matId: string) => void,
    options?: { includeAllOption?: boolean; allLabel?: string; includeNoneOption?: boolean; noneLabel?: string }
  ) => {
    const isSpecial =
      (options?.includeAllOption && value === 'all') ||
      (options?.includeNoneOption && !value);
    const mat = !isSpecial ? getMaterialById(flow.materials, value) : null;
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
          {flow.materials.map((m) => (
            <option key={m.id} value={m.id} className="bg-slate-900">
              {m.name} ({m.formula})
            </option>
          ))}
        </select>
      </div>
    );
  };

  const renderProcessRow = (
    step: ProcessStep,
    idx: number,
    moduleAccentColor?: string
  ) => {
    const isActive = idx === activeStepIndex;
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
      onUpdateStepAtIndex(idx, {
        ...step,
        thickness: next.thickness,
        deposition: next,
      });
    };

    const patchLitho = (patch: Partial<LithographyConfig>) => {
      const base: LithographyConfig = litho || {
        resistMaterialId: 'mat_pr_pos',
        resistThickness: 1000,
        polarity: 'positive',
        windows: [],
        sidewallAngle: 90,
        exposureMethod: 'UV Contact (365nm)',
      };
      onUpdateStepAtIndex(idx, {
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
      onUpdateStepAtIndex(idx, {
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
      onUpdateStepAtIndex(idx, {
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
      onUpdateStepAtIndex(idx, {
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
      onUpdateStepAtIndex(idx, {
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
      onUpdateStepAtIndex(idx, {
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
      onUpdateStepAtIndex(idx, {
        ...step,
        tapeFrame: { ...base, ...patch },
      });
    };

    const linkedMask =
      step.type === 'lithography'
        ? masks.find(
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

    return (
      <tr
        key={step.id}
        className={`border-b border-slate-800/80 transition-colors ${
          isActive
            ? 'bg-sky-950/35 hover:bg-sky-950/45'
            : isNested
            ? 'bg-slate-950/35 hover:bg-slate-900/60'
            : 'hover:bg-slate-900/50'
        } ${!step.enabled ? 'opacity-50' : ''}`}
      >
        {/* 1. Step # */}
        <td
          className="px-2 py-2 text-center align-top font-mono text-[11px] font-bold"
          style={
            isNested
              ? { borderLeft: `3px solid ${moduleAccentColor}` }
              : undefined
          }
        >
          <button
            type="button"
            onClick={() => {
              onSelectStepIndex(idx);
              onClose();
            }}
            className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded transition-colors ${
              isActive
                ? 'bg-sky-600 text-white'
                : 'text-sky-400 hover:bg-slate-800'
            }`}
            title={`Jump to Step ${idx + 1} on Cross-Section Canvas`}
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
              onUpdateStepAtIndex(idx, { ...step, enabled: !step.enabled })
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
        <td className="px-2 py-2 align-top min-w-[180px]">
          <input
            type="text"
            value={step.title}
            onChange={(e) =>
              onUpdateStepAtIndex(idx, { ...step, title: e.target.value })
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
                  onUpdateStepAtIndex(idx, switched);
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
        <td className="px-2 py-2 align-top min-w-[130px]">
          <select
            value={step.blockId || ''}
            onChange={(e) =>
              onUpdateStepAtIndex(idx, {
                ...step,
                blockId: e.target.value || undefined,
              })
            }
            className="w-full px-1.5 py-1 rounded bg-slate-950 border border-slate-700/80 focus:border-sky-500 text-[11px] text-slate-300 focus:outline-none cursor-pointer"
          >
            <option value="" className="bg-slate-900 text-slate-400">
              — Ungrouped —
            </option>
            {blocks.map((b) => (
              <option key={b.id} value={b.id} className="bg-slate-900">
                {b.name}
              </option>
            ))}
          </select>
        </td>

        {/* 5. Type & Method */}
        <td className="px-2 py-2 align-top min-w-[165px] space-y-1">
          <div className="flex items-center gap-1.5">
            <select
              value={step.type}
              onChange={(e) =>
                handleChangeStepType(idx, step, e.target.value as ProcessStepType)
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
                  onUpdateStepAtIndex(idx, {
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
                onChange={(e) =>
                  patchLitho({
                    coatMethod: e.target.value as LithographyConfig['coatMethod'],
                  })
                }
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
                  onUpdateStepAtIndex(idx, {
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
                  handleApplyEtchRecipeToRow(idx, step, e.target.value)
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
                onUpdateStepAtIndex(idx, {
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
              onUpdateStepAtIndex(idx, {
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
        <td className="px-2 py-2 align-top min-w-[175px] space-y-1">
          {step.type === 'deposition' &&
            renderMaterialSelect(step.materialId || 'mat_sio2_thermal', (matId) =>
              onUpdateStepAtIndex(idx, { ...step, materialId: matId })
            )}

          {step.type === 'lithography' && litho && (
            <div className="space-y-1">
              {renderMaterialSelect(
                litho.resistMaterialId || 'mat_pr_pos',
                (matId) => patchLitho({ resistMaterialId: matId })
              )}
              <div className="flex items-center gap-1">
                <select
                  value={linkedMask?.id || ''}
                  onChange={(e) => {
                    const nextMaskId = e.target.value;
                    if (!nextMaskId) return;
                    const nextFlow = assignMaskToStep(
                      flow,
                      nextMaskId,
                      step.id,
                      activeVar?.id || null
                    );
                    onUpdateFlow(resolveFlowParameters(nextFlow));
                  }}
                  className="flex-1 min-w-0 px-1.5 py-0.5 rounded bg-slate-950 border border-sky-500/35 text-[10px] text-sky-300 focus:outline-none cursor-pointer truncate"
                  title="Assigned Photomask Level"
                >
                  {!linkedMask && <option value="">— No Mask —</option>}
                  {masks.map((m) => (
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
                    onClick={() => onOpenMaskLevelsModal(linkedMask.id)}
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
              etch.targetMaterialId || 'all',
              (matId) => patchEtch({ targetMaterialId: matId }),
              { includeAllOption: true, allLabel: 'All Exposed Materials' }
            )}

          {(step.type === 'strip' || step.type === 'liftoff') && strip && (
            <div className="space-y-1">
              {strip.stripType === 'sacrificial-release' ? (
                renderMaterialSelect(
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
            renderMaterialSelect(tape.tapeMaterialId || 'mat_dicing_tape', (matId) =>
              patchTape({ tapeMaterialId: matId })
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
              variables={variables}
              waferWidth={flow.substrateWidth}
              suggestedVarName="dep_thick"
              targetLabel="Deposition Thickness"
              onChangeExpression={(expr) =>
                bindStepParam(idx, step, 'deposition.thickness', expr)
              }
              onCreateAndBind={(name, val, u, desc) =>
                createAndBindStepParam(
                  idx,
                  step,
                  'deposition.thickness',
                  name,
                  val,
                  u,
                  desc
                )
              }
              onOpenVariablesModal={onOpenVariablesModal}
            />
          )}

          {step.type === 'lithography' && litho && (
            <ParametricThicknessInput
              valueNm={litho.resistThickness ?? 1000}
              onChangeNm={(nm) => patchLitho({ resistThickness: Math.max(10, nm) })}
              unit={thicknessUnit}
              minNm={10}
              stepNm={50}
              expression={step.paramBindings?.['lithography.resistThickness']}
              variables={variables}
              waferWidth={flow.substrateWidth}
              suggestedVarName="resist_thick"
              targetLabel="Resist Thickness"
              onChangeExpression={(expr) =>
                bindStepParam(idx, step, 'lithography.resistThickness', expr)
              }
              onCreateAndBind={(name, val, u, desc) =>
                createAndBindStepParam(
                  idx,
                  step,
                  'lithography.resistThickness',
                  name,
                  val,
                  u,
                  desc
                )
              }
              onOpenVariablesModal={onOpenVariablesModal}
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
                            openBindingKey === `${step.id}:etch.etchTimeSec`
                              ? null
                              : `${step.id}:etch.etchTimeSec`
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
                      isOpen={openBindingKey === `${step.id}:etch.etchTimeSec`}
                      onToggle={() =>
                        setOpenBindingKey(
                          openBindingKey === `${step.id}:etch.etchTimeSec`
                            ? null
                            : `${step.id}:etch.etchTimeSec`
                        )
                      }
                      compact
                    />
                  </div>
                  {openBindingKey === `${step.id}:etch.etchTimeSec` && (
                    <ParamBindingPanel
                      expression={step.paramBindings?.['etch.etchTimeSec']}
                      variables={variables}
                      waferWidth={flow.substrateWidth}
                      currentValue={etch.etchTimeSec ?? 60}
                      unit="sec"
                      suggestedVarName="etch_time"
                      targetLabel="Etch Duration (s)"
                      onChangeExpression={(expr) =>
                        bindStepParam(idx, step, 'etch.etchTimeSec', expr)
                      }
                      onCreateAndBind={(name, val, u, desc) =>
                        createAndBindStepParam(
                          idx,
                          step,
                          'etch.etchTimeSec',
                          name,
                          val,
                          u,
                          desc
                        )
                      }
                      onOpenVariablesModal={onOpenVariablesModal}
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
                  variables={variables}
                  waferWidth={flow.substrateWidth}
                  suggestedVarName="etch_depth"
                  targetLabel="Etch Depth"
                  onChangeExpression={(expr) =>
                    bindStepParam(idx, step, 'etch.depth', expr)
                  }
                  onCreateAndBind={(name, val, u, desc) =>
                    createAndBindStepParam(
                      idx,
                      step,
                      'etch.depth',
                      name,
                      val,
                      u,
                      desc
                    )
                  }
                  onOpenVariablesModal={onOpenVariablesModal}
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
                  variables={variables}
                  waferWidth={flow.substrateWidth}
                  suggestedVarName="cmp_depth"
                  targetLabel="CMP Removal Depth"
                  onChangeExpression={(expr) =>
                    bindStepParam(idx, step, 'cmp.depth', expr)
                  }
                  onCreateAndBind={(name, val, u, desc) =>
                    createAndBindStepParam(idx, step, 'cmp.depth', name, val, u, desc)
                  }
                  onOpenVariablesModal={onOpenVariablesModal}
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
                  variables={variables}
                  waferWidth={flow.substrateWidth}
                  suggestedVarName="cmp_target_z"
                  targetLabel="CMP Target Height"
                  onChangeExpression={(expr) =>
                    bindStepParam(idx, step, 'cmp.targetHeight', expr)
                  }
                  onCreateAndBind={(name, val, u, desc) =>
                    createAndBindStepParam(
                      idx,
                      step,
                      'cmp.targetHeight',
                      name,
                      val,
                      u,
                      desc
                    )
                  }
                  onOpenVariablesModal={onOpenVariablesModal}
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
                variables={variables}
                waferWidth={flow.substrateWidth}
                suggestedVarName="kerf_width"
                targetLabel="Dicing Kerf Width"
                onChangeExpression={(expr) =>
                  bindStepParam(idx, step, 'dicing.kerfWidth', expr)
                }
                onCreateAndBind={(name, val, u, desc) =>
                  createAndBindStepParam(
                    idx,
                    step,
                    'dicing.kerfWidth',
                    name,
                    val,
                    u,
                    desc
                  )
                }
                onOpenVariablesModal={onOpenVariablesModal}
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
                  variables={variables}
                  waferWidth={flow.substrateWidth}
                  suggestedVarName="tape_thick"
                  targetLabel="Tape Thickness"
                  onChangeExpression={(expr) =>
                    bindStepParam(idx, step, 'tapeFrame.thickness', expr)
                  }
                  onCreateAndBind={(name, val, u, desc) =>
                    createAndBindStepParam(
                      idx,
                      step,
                      'tapeFrame.thickness',
                      name,
                      val,
                      u,
                      desc
                    )
                  }
                  onOpenVariablesModal={onOpenVariablesModal}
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
        <td className="px-2 py-2 align-top min-w-[210px]">
          {step.type === 'deposition' && dep && (
            <div className="grid grid-cols-2 gap-1.5 text-[10px]">
              <label className="space-y-0.5">
                <span className="block text-slate-400">Step Cov</span>
                <BufferedNumberCell
                  value={
                    dep.stepCoverage ??
                    (dep.depositionType === 'conformal'
                      ? 100
                      : dep.depositionType === 'directional'
                      ? 0
                      : 50)
                  }
                  onChange={(v) => patchDep({ stepCoverage: v })}
                  min={0}
                  max={100}
                  step={5}
                  decimals={0}
                  suffix="%"
                />
              </label>
              {dep.depositionType === 'spin-coat' ? (
                <label className="space-y-0.5">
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
              ) : dep.depositionType === 'dry-film' ? (
                <label className="space-y-0.5">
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
              ) : (
                <label className="space-y-0.5">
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
              )}
            </div>
          )}

          {step.type === 'lithography' && litho && (
            <div className="space-y-1.5 text-[10px]">
              <div className="grid grid-cols-3 gap-1">
                <select
                  value={litho.polarity}
                  onChange={(e) => {
                    const nextPolarity = e.target.value as 'positive' | 'negative';
                    patchLitho({
                      polarity: nextPolarity,
                      resistMaterialId: resolveResistMaterialId(
                        nextPolarity,
                        litho.resistMaterialId
                      ),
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
              {litho.coatMethod === 'lor-bilayer' && (
                <div className="grid grid-cols-2 gap-1 pt-0.5 border-t border-slate-800/80">
                  <label className="space-y-0.5">
                    <span className="block text-violet-300">LOR Thick (nm)</span>
                    <BufferedNumberCell
                      value={litho.lorThickness ?? 400}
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

          {step.type === 'etch' && etch && (
            <div className="space-y-1 text-[10px]">
              <div className="grid grid-cols-3 gap-1">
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
                <label className="space-y-0.5">
                  <span className="block text-slate-400">Wall °</span>
                  <BufferedNumberCell
                    value={etch.sidewallAngle ?? 90}
                    onChange={(v) => patchEtch({ sidewallAngle: v })}
                    min={30}
                    max={120}
                    step={1}
                    decimals={1}
                    suffix="°"
                  />
                </label>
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
                  etch.stopLayerMaterialId || '',
                  (matId) =>
                    patchEtch({ stopLayerMaterialId: matId || undefined }),
                  { includeNoneOption: true, noneLabel: 'Stop: None' }
                )}
              </div>
            </div>
          )}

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

          {(step.type === 'anneal' || step.type === 'substrate') && (
            <input
              type="text"
              value={step.notes || ''}
              onChange={(e) =>
                onUpdateStepAtIndex(idx, { ...step, notes: e.target.value })
              }
              placeholder="Step notes..."
              className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700/80 text-[10.5px] text-slate-300 focus:outline-none"
            />
          )}
        </td>

        {/* 10. Row Quick Actions */}
        <td className="px-2 py-2 align-top text-right whitespace-nowrap">
          {deleteConfirmStepId === step.id ? (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => handleDeleteStep(idx)}
                className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-semibold"
              >
                Delete
              </button>
              <button
                type="button"
                onClick={() => setDeleteConfirmStepId(null)}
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
                  setInlineInsertAfterIdx((prev) => (prev === idx ? null : idx))
                }
                className={`p-1 rounded border transition-colors ${
                  inlineInsertAfterIdx === idx
                    ? 'bg-emerald-600 border-emerald-400 text-white'
                    : 'bg-slate-800 hover:bg-emerald-600/25 border-slate-700 hover:border-emerald-500/50 text-emerald-400'
                }`}
                title={`Insert new step after Step ${idx + 1}`}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  onSelectStepIndex(idx);
                  onClose();
                }}
                className="p-1 rounded bg-slate-800 hover:bg-sky-600/30 border border-slate-700 hover:border-sky-500/50 text-sky-400 transition-colors"
                title="Inspect step cross-section"
              >
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleDuplicateStep(idx)}
                className="p-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-slate-50 transition-colors"
                title="Duplicate step"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setDeleteConfirmStepId(step.id)}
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
    step: ProcessStep,
    idx: number,
    moduleAccentColor?: string
  ) => {
    const isActive = idx === activeStepIndex;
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
      onUpdateStepAtIndex(idx, {
        ...step,
        toolRecipe: { ...r, ...patch },
      });
    };

    const { exactMatches, mechanismMatches, otherTools } = getToolsForStep(
      allTools,
      step
    );

    return (
      <tr
        key={step.id}
        className={`border-b border-slate-800/80 transition-colors ${
          isActive
            ? 'bg-sky-950/35 hover:bg-sky-950/45'
            : isNested
            ? 'bg-slate-950/35 hover:bg-slate-900/60'
            : 'hover:bg-slate-900/50'
        } ${!step.enabled ? 'opacity-50' : ''}`}
      >
        <td
          className="px-2 py-2 text-center align-top font-mono text-[11px] font-bold"
          style={
            isNested
              ? { borderLeft: `3px solid ${moduleAccentColor}` }
              : undefined
          }
        >
          <button
            type="button"
            onClick={() => {
              onSelectStepIndex(idx);
              onClose();
            }}
            className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded transition-colors ${
              isActive
                ? 'bg-sky-600 text-white'
                : 'text-sky-400 hover:bg-slate-800'
            }`}
            title={`Jump to Step ${idx + 1}`}
          >
            {isNested && <CornerDownRight className="w-2.5 h-2.5 opacity-70" />}
            <span>{idx + 1}</span>
          </button>
        </td>

        <td className="px-1.5 py-2 text-center align-top">
          <button
            type="button"
            onClick={() =>
              onUpdateStepAtIndex(idx, { ...step, enabled: !step.enabled })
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

        <td className="px-2 py-2 align-top min-w-[165px] space-y-1">
          <input
            type="text"
            value={step.title}
            onChange={(e) =>
              onUpdateStepAtIndex(idx, { ...step, title: e.target.value })
            }
            className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700/80 focus:border-sky-500 text-[11.5px] font-medium text-slate-100 focus:outline-none"
          />
          <select
            value={step.type}
            onChange={(e) =>
              handleChangeStepType(idx, step, e.target.value as ProcessStepType)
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

        <td className="px-2 py-2 align-top min-w-[165px]">
          <select
            value={r.toolId || ''}
            onChange={(e) => {
              const tool = allTools.find((t) => t.id === e.target.value);
              if (!tool) {
                patchToolRecipe({ toolId: undefined });
                return;
              }
              const nextRecipe = buildToolRecipeFromTool(tool, step.toolRecipe);
              onUpdateStepAtIndex(idx, {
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

        <td className="px-2 py-2 align-top min-w-[150px]">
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

        <td className="px-2 py-2 align-top min-w-[165px]">
          <input
            type="text"
            value={r.gases || ''}
            onChange={(e) => patchToolRecipe({ gases: e.target.value })}
            placeholder="Gases / Chemistry"
            className="w-full px-1.5 py-1 rounded bg-slate-950 border border-slate-700/80 focus:border-sky-500 text-[11px] text-slate-200 focus:outline-none"
          />
        </td>

        <td className="px-2 py-2 align-top min-w-[190px] space-y-1">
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
              onUpdateStepAtIndex(idx, { ...step, notes: e.target.value })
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
                setInlineInsertAfterIdx((prev) => (prev === idx ? null : idx))
              }
              className={`p-1 rounded border transition-colors ${
                inlineInsertAfterIdx === idx
                  ? 'bg-emerald-600 border-emerald-400 text-white'
                  : 'bg-slate-800 hover:bg-emerald-600/25 border-slate-700 hover:border-emerald-500/50 text-emerald-400'
              }`}
              title={`Insert new step after Step ${idx + 1}`}
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                onSelectStepIndex(idx);
                onClose();
              }}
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
    item: Extract<TimelineItem, { kind: 'block' }>,
    modSeq: number,
    colSpan: number
  ) => {
    const isCollapsed = Boolean(item.block.collapsed);
    const hasActiveStep = item.steps.some(({ idx }) => idx === activeStepIndex);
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
        key={`mod_hdr_${item.block.id}`}
        onClick={() => onUpdateFlow(toggleBlockCollapsed(flow, item.block.id))}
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
                  onUpdateFlow(toggleBlockCollapsed(flow, item.block.id));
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

  const allBlocksCollapsed =
    blocks.length > 0 && blocks.every((b) => Boolean(b.collapsed));

  const handleToggleAllModulesCollapsed = () => {
    if (blocks.length === 0) return;
    const nextCollapsed = !allBlocksCollapsed;
    onUpdateFlow({
      ...flow,
      blocks: blocks.map((b) => ({ ...b, collapsed: nextCollapsed })),
    });
  };

  const renderInlineInsertRow = (
    placement: 'start' | number,
    colSpan: number
  ) => {
    const isStart = placement === 'start';
    const anchorStep =
      typeof placement === 'number' ? flow.steps[placement] : undefined;
    const anchorBlock = anchorStep?.blockId
      ? blocks.find((b) => b.id === anchorStep.blockId)
      : undefined;

    return (
      <tr
        key={`inline_insert_${placement}`}
        className="bg-emerald-950/25 border-b border-emerald-500/40"
      >
        <td colSpan={colSpan} className="px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-300 mr-1">
                <Plus className="w-3.5 h-3.5" />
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
                    onClick={() => insertNewStep(t, placement)}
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
                  onClick={() => setInlineInsertAfterIdx('start')}
                  className="text-[10.5px] text-sky-300 hover:text-sky-200 underline underline-offset-2"
                >
                  Insert before Step 1 instead
                </button>
              )}
              <button
                type="button"
                onClick={() => setInlineInsertAfterIdx(null)}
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
    step: ProcessStep,
    idx: number,
    mode: 'process' | 'tools',
    colSpan: number,
    blockColor?: string
  ) => (
    <React.Fragment key={step.id}>
      {mode === 'process'
        ? renderProcessRow(step, idx, blockColor)
        : renderToolSopRow(step, idx, blockColor)}
      {inlineInsertAfterIdx === idx && renderInlineInsertRow(idx, colSpan)}
    </React.Fragment>
  );

  const renderStepTableBody = (mode: 'process' | 'tools', colSpan: number) => {
    if (flow.steps.length === 0) {
      return (
        <tr>
          <td colSpan={colSpan} className="py-12 text-center text-sm text-slate-500">
            No fabrication steps in this flow yet. Use the quick-add bar below to add a step.
          </td>
        </tr>
      );
    }

    if (hasFilters) {
      if (filteredSteps.length === 0) {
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
          {inlineInsertAfterIdx === 'start' &&
            renderInlineInsertRow('start', colSpan)}
          {filteredSteps.map(({ step, idx }) => {
            const blk = step.blockId
              ? blocks.find((b) => b.id === step.blockId)
              : undefined;
            return renderStepWithInlineInsert(step, idx, mode, colSpan, blk?.color);
          })}
        </>
      );
    }

    let modSeq = 0;
    return (
      <>
        {inlineInsertAfterIdx === 'start' &&
          renderInlineInsertRow('start', colSpan)}
        {timelineItems.map((item) => {
          if (item.kind === 'block') {
            modSeq += 1;
            const isCollapsed = Boolean(item.block.collapsed);
            return (
              <React.Fragment key={item.block.id}>
                {renderModuleHeaderRow(item, modSeq, colSpan)}
                {!isCollapsed &&
                  (item.steps.length === 0 ? (
                    <tr className="bg-slate-950/30 border-b border-slate-800/80">
                      <td
                        colSpan={colSpan}
                        className="px-6 py-2 text-[11px] italic text-slate-500"
                        style={{ borderLeft: `3px solid ${item.block.color}` }}
                      >
                        Empty module — assign any step&apos;s Module dropdown to move it here.
                      </td>
                    </tr>
                  ) : (
                    item.steps.map(({ step, idx }) =>
                      renderStepWithInlineInsert(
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
          return renderStepWithInlineInsert(item.step, item.idx, mode, colSpan);
        })}
      </>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-7xl max-h-[92dvh] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header */}
        <div className="px-4 sm:px-5 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-950/70 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-lg bg-cyan-500/15 border border-cyan-500/30 text-cyan-400 shrink-0">
              <Table2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-slate-50 truncate">
                Process Properties Manager
              </h3>
              <p className="text-[11px] text-slate-400 truncate">
                {subLayers.length} substrate {subLayers.length === 1 ? 'layer' : 'layers'} ·{' '}
                {flow.steps.length} fabrication {flow.steps.length === 1 ? 'step' : 'steps'} ·{' '}
                {blocks.length} {blocks.length === 1 ? 'module' : 'modules'} · Wafer{' '}
                {formatCleanDecimal(flow.substrateWidth / 1000, 2)} µm
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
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
              <span className="hidden sm:inline">Variables</span>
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
              <span className="hidden sm:inline">Materials</span>
            </button>

            <button
              type="button"
              onClick={onExportCsv}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-emerald-300 transition-colors"
              title="Export Process Flow CSV"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
              <span className="hidden sm:inline">CSV</span>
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
        </div>

        {/* View Tabs + Filter Toolbar */}
        <div className="px-4 sm:px-5 py-2.5 border-b border-slate-800 bg-slate-900/90 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800">
            <button
              type="button"
              onClick={() => setActiveTab('process')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                activeTab === 'process'
                  ? 'bg-cyan-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Process Specs</span>
              <span className="px-1.5 py-0.2 rounded bg-black/25 font-mono text-[10px]">
                {flow.steps.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('tools')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                activeTab === 'tools'
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
              }`}
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>Tool &amp; SOP</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('substrate')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                activeTab === 'substrate'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Substrate &amp; Flow</span>
              <span className="px-1.5 py-0.2 rounded bg-black/25 font-mono text-[10px]">
                {subLayers.length}
              </span>
            </button>
          </div>

          {activeTab !== 'substrate' && (
            <div className="flex flex-wrap items-center gap-1.5 flex-1 justify-end min-w-[260px]">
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
                <option value="anneal">Anneal</option>
              </select>

              {blocks.length > 0 && (
                <select
                  value={moduleFilter}
                  onChange={(e) => setModuleFilter(e.target.value)}
                  className="px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700/80 text-xs text-slate-200 focus:outline-none cursor-pointer max-w-[165px]"
                  title="Filter by Module"
                >
                  <option value="all">All Modules</option>
                  <option value="__ungrouped__">Ungrouped</option>
                  {blocks.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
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

              {blocks.length > 0 && !hasFilters && (
                <button
                  type="button"
                  onClick={handleToggleAllModulesCollapsed}
                  className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-slate-200 transition-colors"
                  title={
                    allBlocksCollapsed
                      ? 'Expand all process modules'
                      : 'Collapse all process modules'
                  }
                >
                  {allBlocksCollapsed ? (
                    <ChevronsUpDown className="w-3.5 h-3.5 text-sky-400" />
                  ) : (
                    <ChevronsDownUp className="w-3.5 h-3.5 text-slate-400" />
                  )}
                  <span className="hidden sm:inline">
                    {allBlocksCollapsed ? 'Expand All' : 'Collapse All'}
                  </span>
                </button>
              )}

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

        {/* Main Scrollable Table / Editor Content */}
        <div className="flex-1 overflow-auto bg-slate-950/50">
          {activeTab === 'process' && (
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 z-10 bg-slate-900 border-b border-slate-800 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                <tr>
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
              <tbody>{renderStepTableBody('process', 10)}</tbody>
            </table>
          )}

          {activeTab === 'tools' && (
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 z-10 bg-slate-900 border-b border-slate-800 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                <tr>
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
              <tbody>{renderStepTableBody('tools', 12)}</tbody>
            </table>
          )}

          {activeTab === 'substrate' && (
            <div className="p-4 sm:p-5 space-y-5">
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
                      value={flow.title}
                      onChange={(e) =>
                        onUpdateFlow({ ...flow, title: e.target.value })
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
                      value={flow.description || ''}
                      onChange={(e) =>
                        onUpdateFlow({ ...flow, description: e.target.value })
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
                      {flow.paramBindings?.substrateWidth ? (
                        <button
                          type="button"
                          onClick={() => setWaferBindOpen((v) => !v)}
                          className="flex-1 px-2.5 py-1.5 rounded-lg bg-violet-950/40 border border-violet-500/50 text-xs font-mono text-violet-200 text-left truncate"
                        >
                          {formatCleanDecimal(flow.substrateWidth / 1000, 3)} µm (={flow.paramBindings.substrateWidth})
                        </button>
                      ) : (
                        <BufferedNumberCell
                          value={flow.substrateWidth / 1000}
                          onChange={(um) => {
                            const clamped = Math.max(1, Math.min(1000, um));
                            onUpdateFlow(
                              resolveFlowParameters({
                                ...flow,
                                substrateWidth: Math.round(clamped * 1000),
                              })
                            );
                          }}
                          min={1}
                          max={1000}
                          step={0.5}
                          decimals={3}
                          suffix="µm"
                          className="flex-1"
                        />
                      )}
                      <ParamBindingBadge
                        expression={flow.paramBindings?.substrateWidth}
                        isOpen={waferBindOpen}
                        onToggle={() => setWaferBindOpen((v) => !v)}
                        compact
                      />
                    </div>
                    {waferBindOpen && (
                      <ParamBindingPanel
                        expression={flow.paramBindings?.substrateWidth}
                        variables={variables}
                        waferWidth={flow.substrateWidth}
                        currentValue={flow.substrateWidth}
                        unit="um"
                        suggestedVarName="wafer_w"
                        targetLabel="Wafer Slice Width"
                        onChangeExpression={(expr) => {
                          const nextBindings = { ...(flow.paramBindings || {}) };
                          if (expr && expr.trim()) {
                            nextBindings.substrateWidth = expr.trim();
                          } else {
                            delete nextBindings.substrateWidth;
                          }
                          onUpdateFlow(
                            resolveFlowParameters({
                              ...flow,
                              paramBindings:
                                Object.keys(nextBindings).length > 0
                                  ? nextBindings
                                  : undefined,
                            })
                          );
                        }}
                        onCreateVariable={onCreateVariable}
                        onOpenVariablesModal={onOpenVariablesModal}
                        onClose={() => setWaferBindOpen(false)}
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
                        handleUpdateLayers(newLayers);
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
                        {formatThickness(totalSubThickness, thicknessUnit)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Substrate Stack Table */}
              <div className="bg-slate-900/90 border border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-200">
                      Starting Substrate Stack (Bottom → Top Surface)
                    </h4>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const newLayer: SubstrateLayer = {
                        id: `sub_layer_${Date.now()}`,
                        name: `Substrate Film #${subLayers.length + 1}`,
                        materialId: 'mat_sio2_thermal',
                        thickness: 300,
                      };
                      handleUpdateLayers([...subLayers, newLayer]);
                    }}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Layer</span>
                  </button>
                </div>

                <div className="overflow-x-auto">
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
                      {subLayers.map((layer, lIdx) => (
                        <tr
                          key={layer.id}
                          className="border-b border-slate-800/80 hover:bg-slate-900/60"
                        >
                          <td className="px-3 py-2 text-center font-mono text-[11px] text-slate-400">
                            L{lIdx + 1}
                            {lIdx === subLayers.length - 1 && (
                              <span className="block text-[9px] text-emerald-400">
                                Top
                              </span>
                            )}
                            {lIdx === 0 && subLayers.length > 1 && (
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
                                handleUpdateSubstrateLayer(lIdx, {
                                  name: e.target.value,
                                })
                              }
                              className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700/80 focus:border-emerald-500 text-xs text-slate-100 focus:outline-none"
                            />
                          </td>
                          <td className="px-3 py-2 min-w-[220px]">
                            {renderMaterialSelect(layer.materialId, (matId) =>
                              handleUpdateSubstrateLayer(lIdx, {
                                materialId: matId,
                              })
                            )}
                          </td>
                          <td className="px-3 py-2">
                            <ParametricThicknessInput
                              valueNm={layer.thickness}
                              onChangeNm={(nm) =>
                                handleUpdateSubstrateLayer(lIdx, {
                                  thickness: Math.max(1, nm),
                                })
                              }
                              unit={thicknessUnit}
                              minNm={1}
                              stepNm={50}
                              expression={layer.paramBindings?.thickness}
                              variables={variables}
                              waferWidth={flow.substrateWidth}
                              suggestedVarName={`sub_l${lIdx + 1}_t`}
                              targetLabel={`${layer.name || `Layer ${lIdx + 1}`} Thickness`}
                              onChangeExpression={(expr) => {
                                const nextBindings = {
                                  ...(layer.paramBindings || {}),
                                };
                                if (expr && expr.trim()) {
                                  nextBindings.thickness = expr.trim();
                                } else {
                                  delete nextBindings.thickness;
                                }
                                handleUpdateSubstrateLayer(lIdx, {
                                  paramBindings:
                                    Object.keys(nextBindings).length > 0
                                      ? nextBindings
                                      : undefined,
                                });
                              }}
                              onCreateVariable={onCreateVariable}
                              onOpenVariablesModal={onOpenVariablesModal}
                            />
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={lIdx === subLayers.length - 1}
                                onClick={() => handleMoveSubstrateLayer(lIdx, 'up')}
                                className="p-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-35 border border-slate-700 text-slate-300"
                                title="Move layer up (toward top surface)"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={lIdx === 0}
                                onClick={() =>
                                  handleMoveSubstrateLayer(lIdx, 'down')
                                }
                                className="p-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-35 border border-slate-700 text-slate-300"
                                title="Move layer down (toward base)"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDuplicateSubstrateLayer(lIdx)}
                                className="p-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300"
                                title="Duplicate layer"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={subLayers.length <= 1}
                                onClick={() => {
                                  if (subLayers.length <= 1) return;
                                  handleUpdateLayers(
                                    subLayers.filter((_, i) => i !== lIdx)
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
          )}
        </div>

        {/* Footer Bar */}
        <div className="px-4 sm:px-5 py-2.5 border-t border-slate-800 bg-slate-950/80 flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
          {activeTab !== 'substrate' ? (
            <div className="flex flex-wrap items-center gap-2">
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
              {flow.steps.length > 0 && (
                <select
                  value={
                    typeof addPlacement === 'number' &&
                    addPlacement >= flow.steps.length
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
                  {flow.steps.map((s, sIdx) => (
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
                  {addPlacement === 'end' || flow.steps.length === 0
                    ? 'Add Step'
                    : 'Insert Step'}
                </span>
              </button>
              <span className="text-[11px] text-slate-500 hidden xl:inline">
                Tip: Click + on any row to insert right after that step.
              </span>
            </div>
          ) : (
            <span className="text-[11px] text-slate-500">
              All starting substrate edits immediately update downstream steps.
            </span>
          )}

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold transition-colors ml-auto"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
