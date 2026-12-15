/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ProcessFlow, ProcessStep, ProcessStepType, SubstrateLayer } from '../types/microfab';
import {
  PRESET_MODULES,
  MODULE_PRESET_CATEGORY_LABELS,
  ModulePreset,
  ModulePresetCategory,
  ModulePresetStepBlueprint,
} from '../lib/modulePresets';
import { PRESET_PROCESS_FLOWS } from '../lib/presets';
import { BLOCK_PALETTE } from '../lib/blockUtils';
import { DEFAULT_MATERIALS } from '../lib/materials';
import { SUBSTRATE_PRESETS } from './SubstrateEditor';
import { ThicknessUnit, formatThickness } from '../lib/units';
import {
  X,
  Search,
  Layers,
  Scissors,
  Flame,
  Eraser,
  Sparkles,
  Disc,
  Frame,
  Slice,
  Link2,
  FolderPlus,
  Plus,
  Check,
  Cpu,
  BookOpen,
  Workflow,
  ArrowUpRight,
  Crop,
} from 'lucide-react';

interface PresetLibraryModalProps {
  flow: ProcessFlow;
  activeStepIndex: number;
  thicknessUnit?: ThicknessUnit;
  isOpen: boolean;
  initialTab?: 'modules' | 'flows' | 'substrates';
  onClose: () => void;
  onInsertModule: (
    preset: ModulePreset,
    options: {
      customName: string;
      customColor: string;
      placement: 'end' | 'after-selected';
    }
  ) => void;
  onLoadFlowPreset: (preset: ProcessFlow) => void;
  onApplySubstratePreset?: (layers: SubstrateLayer[]) => void;
}

const STEP_TYPE_BADGE: Record<
  ProcessStepType,
  { label: string; badgeClass: string; icon: React.ReactNode }
> = {
  deposition: {
    label: 'Dep',
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    icon: <Layers className="w-3 h-3 text-sky-400" />,
  },
  lithography: {
    label: 'Litho',
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    icon: <Scissors className="w-3 h-3 text-rose-400" />,
  },
  etch: {
    label: 'Etch',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    icon: <Flame className="w-3 h-3 text-amber-400" />,
  },
  strip: {
    label: 'Strip',
    badgeClass: 'bg-teal-500/15 text-teal-300 border-teal-500/30',
    icon: <Eraser className="w-3 h-3 text-teal-400" />,
  },
  liftoff: {
    label: 'Lift-Off',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    icon: <Sparkles className="w-3 h-3 text-emerald-400" />,
  },
  cmp: {
    label: 'CMP/Grind',
    badgeClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
    icon: <Disc className="w-3 h-3 text-cyan-400" />,
  },
  'tape-frame': {
    label: 'Tape',
    badgeClass: 'bg-sky-500/15 text-sky-200 border-sky-400/30',
    icon: <Frame className="w-3 h-3 text-sky-300" />,
  },
  'edge-trim': {
    label: 'Edge Trim',
    badgeClass: 'bg-lime-500/15 text-lime-300 border-lime-500/30',
    icon: <Crop className="w-3 h-3 text-lime-400" />,
  },
  dicing: {
    label: 'Dicing',
    badgeClass: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
    icon: <Slice className="w-3 h-3 text-orange-400" />,
  },
  bonding: {
    label: 'Bond',
    badgeClass: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
    icon: <Link2 className="w-3 h-3 text-indigo-400" />,
  },
  anneal: {
    label: 'Anneal',
    badgeClass: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
    icon: <Flame className="w-3 h-3 text-orange-400" />,
  },
  substrate: {
    label: 'Sub',
    badgeClass: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
    icon: <Layers className="w-3 h-3 text-slate-400" />,
  },
};

export const PresetLibraryModal: React.FC<PresetLibraryModalProps> = ({
  flow,
  activeStepIndex,
  thicknessUnit = 'nm',
  isOpen,
  initialTab = 'modules',
  onClose,
  onInsertModule,
  onLoadFlowPreset,
  onApplySubstratePreset,
}) => {
  const [libraryTab, setLibraryTab] = useState<'modules' | 'flows' | 'substrates'>(initialTab);
  const [selectedCategory, setSelectedCategory] = useState<'all' | ModulePresetCategory>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedModuleId, setSelectedModuleId] = useState<string>(PRESET_MODULES[0].id);
  const [selectedFlowId, setSelectedFlowId] = useState<string>(PRESET_PROCESS_FLOWS[0].id);
  const [selectedSubstrateName, setSelectedSubstrateName] = useState<string>(
    SUBSTRATE_PRESETS[0].name
  );

  const existingBlocksCount = (flow.blocks || []).length;

  const selectedModule = useMemo(
    () => PRESET_MODULES.find((m) => m.id === selectedModuleId) || PRESET_MODULES[0],
    [selectedModuleId]
  );

  const selectedFlowPreset = useMemo(
    () =>
      PRESET_PROCESS_FLOWS.find((f) => f.id === selectedFlowId) || PRESET_PROCESS_FLOWS[0],
    [selectedFlowId]
  );

  const [customName, setCustomName] = useState<string>(
    () => `Module ${existingBlocksCount + 1}: ${PRESET_MODULES[0].name}`
  );
  const [customColor, setCustomColor] = useState<string>(PRESET_MODULES[0].color);
  const [placement, setPlacement] = useState<'end' | 'after-selected'>('end');

  useEffect(() => {
    if (!isOpen) return;
    setLibraryTab(initialTab);
    const defaultMod = PRESET_MODULES[0];
    setSelectedModuleId(defaultMod.id);
    setCustomName(`Module ${existingBlocksCount + 1}: ${defaultMod.name}`);
    setCustomColor(defaultMod.color);
    setPlacement('end');
    setSelectedFlowId(PRESET_PROCESS_FLOWS[0].id);
    setSelectedSubstrateName(SUBSTRATE_PRESETS[0].name);
    setSearchQuery('');
    setSelectedCategory('all');
  }, [isOpen, initialTab, existingBlocksCount]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  const resolveMaterialObj = (matId?: string) => {
    if (!matId || matId === 'all') return undefined;
    return (
      flow.materials.find((m) => m.id === matId) ||
      DEFAULT_MATERIALS.find((m) => m.id === matId)
    );
  };

  const resolveMaterialName = (matId?: string): string => {
    if (!matId || matId === 'all') return 'All exposed';
    const found = resolveMaterialObj(matId);
    return found?.formula || found?.name || matId;
  };

  const filteredModulesBySearch = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return PRESET_MODULES.filter((mod) => {
      if (!q) return true;
      if (
        mod.name.toLowerCase().includes(q) ||
        mod.description.toLowerCase().includes(q) ||
        MODULE_PRESET_CATEGORY_LABELS[mod.category].toLowerCase().includes(q)
      ) {
        return true;
      }
      return mod.steps.some(
        (s) =>
          s.title.toLowerCase().includes(q) ||
          (s.notes || '').toLowerCase().includes(q) ||
          s.type.toLowerCase().includes(q) ||
          resolveMaterialName(s.materialId).toLowerCase().includes(q)
      );
    });
  }, [searchQuery, flow.materials]);

  const filteredModules = useMemo(() => {
    if (selectedCategory === 'all') return filteredModulesBySearch;
    return filteredModulesBySearch.filter((mod) => mod.category === selectedCategory);
  }, [filteredModulesBySearch, selectedCategory]);

  const filteredFlowPresets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return PRESET_PROCESS_FLOWS;
    return PRESET_PROCESS_FLOWS.filter((pf) => {
      if (
        pf.title.toLowerCase().includes(q) ||
        pf.description.toLowerCase().includes(q)
      ) {
        return true;
      }
      return pf.steps.some(
        (s) =>
          s.title.toLowerCase().includes(q) ||
          (s.notes || '').toLowerCase().includes(q) ||
          s.type.toLowerCase().includes(q) ||
          resolveMaterialName(s.materialId).toLowerCase().includes(q)
      );
    });
  }, [searchQuery, flow.materials]);

  const filteredSubstratePresets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return SUBSTRATE_PRESETS;
    return SUBSTRATE_PRESETS.filter((sp) => {
      if (
        sp.name.toLowerCase().includes(q) ||
        sp.description.toLowerCase().includes(q)
      ) {
        return true;
      }
      return sp.layers.some(
        (l) =>
          (l.name || '').toLowerCase().includes(q) ||
          resolveMaterialName(l.materialId).toLowerCase().includes(q)
      );
    });
  }, [searchQuery, flow.materials]);

  const selectedSubstratePreset = useMemo(
    () =>
      SUBSTRATE_PRESETS.find((s) => s.name === selectedSubstrateName) ||
      SUBSTRATE_PRESETS[0],
    [selectedSubstrateName]
  );

  const handleSelectModule = (mod: ModulePreset) => {
    setSelectedModuleId(mod.id);
    setCustomName(`Module ${existingBlocksCount + 1}: ${mod.name}`);
    setCustomColor(mod.color);
  };

  const formatBlueprintSummary = (bp: ModulePresetStepBlueprint): string => {
    const sidePrefix =
      bp.side === 'back' ? 'Backside · ' : bp.side === 'both' ? 'Double-sided · ' : '';
    if (bp.type === 'deposition' && bp.deposition) {
      return `${sidePrefix}${bp.deposition.method} · ${resolveMaterialName(
        bp.materialId
      )} · ${formatThickness(bp.deposition.thickness, thicknessUnit)}`;
    }
    if (bp.type === 'lithography' && bp.lithography) {
      const coat = bp.lithography.coatMethod === 'lor-bilayer' ? 'LOR Bilayer · ' : '';
      return `${sidePrefix}${coat}${bp.lithography.polarity} resist (${formatThickness(
        bp.lithography.resistThickness,
        thicknessUnit
      )}) · ${bp.lithography.windowFractions.length} opening${
        bp.lithography.windowFractions.length === 1 ? '' : 's'
      }`;
    }
    if (bp.type === 'etch' && bp.etch) {
      return `${sidePrefix}${bp.etch.etchType.toUpperCase()} · ${resolveMaterialName(
        bp.etch.targetMaterialId
      )} · ${formatThickness(bp.etch.depth, thicknessUnit)}`;
    }
    if ((bp.type === 'strip' || bp.type === 'liftoff') && bp.strip) {
      if (bp.strip.stripType === 'sacrificial-release') {
        return `${sidePrefix}Release ${resolveMaterialName(
          bp.strip.targetMaterialId
        )} · ${bp.strip.solvent}`;
      }
      return `${sidePrefix}${bp.strip.solvent}`;
    }
    if (bp.type === 'cmp' && bp.cmp) {
      if (bp.cmp.mode === 'stop-on-layer' && bp.cmp.stopMaterialId) {
        return `${sidePrefix}${bp.cmp.operation === 'grind' ? 'Grind' : 'CMP'} stop on ${resolveMaterialName(
          bp.cmp.stopMaterialId
        )}`;
      }
      return `${sidePrefix}${bp.cmp.operation === 'grind' ? 'Backgrind' : 'Planarize'} ${formatThickness(
        bp.cmp.depth || 250,
        thicknessUnit
      )}`;
    }
    if (bp.type === 'tape-frame' && bp.tapeFrame) {
      return `${sidePrefix}${bp.tapeFrame.action === 'demount' ? 'Demount' : 'Mount'} ${resolveMaterialName(
        bp.tapeFrame.tapeMaterialId
      )}`;
    }
    if (bp.type === 'dicing' && bp.dicing) {
      return `${sidePrefix}${bp.dicing.method} · ${bp.dicing.cutMode} (${formatThickness(
        bp.dicing.kerfWidth,
        thicknessUnit
      )} kerf)`;
    }
    return bp.notes || '';
  };

  const formatProcessStepSummary = (step: ProcessStep): string => {
    const sidePrefix =
      step.side === 'back' ? 'Backside · ' : step.side === 'both' ? 'Double-sided · ' : '';
    if (step.type === 'deposition' && step.deposition) {
      return `${sidePrefix}${step.deposition.method} · ${resolveMaterialName(
        step.materialId
      )} · ${formatThickness(step.deposition.thickness, thicknessUnit)}`;
    }
    if (step.type === 'lithography' && step.lithography) {
      const coat = step.lithography.coatMethod === 'lor-bilayer' ? 'LOR Bilayer · ' : '';
      return `${sidePrefix}${coat}${step.lithography.polarity} resist (${formatThickness(
        step.lithography.resistThickness,
        thicknessUnit
      )}) · ${step.lithography.windows.length} opening${
        step.lithography.windows.length === 1 ? '' : 's'
      }`;
    }
    if (step.type === 'etch' && step.etch) {
      return `${sidePrefix}${step.etch.etchType.toUpperCase()} · ${resolveMaterialName(
        step.etch.targetMaterialId
      )} · ${formatThickness(step.etch.depth, thicknessUnit)}`;
    }
    if ((step.type === 'strip' || step.type === 'liftoff') && step.strip) {
      return `${sidePrefix}${step.strip.solvent}`;
    }
    if (step.type === 'cmp' && step.cmp) {
      if (step.cmp.mode === 'stop-on-layer' && step.cmp.stopMaterialId) {
        return `${sidePrefix}CMP stop on ${resolveMaterialName(step.cmp.stopMaterialId)}`;
      }
      return `${sidePrefix}Planarize ${formatThickness(step.cmp.depth || 250, thicknessUnit)}`;
    }
    return step.notes || '';
  };

  if (!isOpen) return null;

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-5xl max-h-[92dvh] sm:max-h-[88vh] bg-slate-900 border border-slate-700/90 rounded-2xl shadow-2xl flex flex-col text-slate-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5 border-b border-slate-800 bg-slate-900 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
              <BookOpen className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-50 truncate">
                Semiconductor Preset Library
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                Browse, search, and inspect standard semiconductor unit modules, starting substrates, and full reference flows
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 ml-auto">
            {/* Mode Tabs */}
            <div className="inline-flex items-center bg-slate-950 border border-slate-800 rounded-lg p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setLibraryTab('modules')}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-semibold transition-colors ${
                  libraryTab === 'modules'
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Cpu className="w-3.5 h-3.5" />
                <span>Unit Modules</span>
                <span
                  className={`px-1.5 py-0.2 rounded text-[10px] font-mono tabular-nums ${
                    libraryTab === 'modules'
                      ? 'bg-sky-700/80 text-sky-100'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {filteredModulesBySearch.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setLibraryTab('flows')}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-semibold transition-colors ${
                  libraryTab === 'flows'
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Workflow className="w-3.5 h-3.5" />
                <span>Full Flows</span>
                <span
                  className={`px-1.5 py-0.2 rounded text-[10px] font-mono tabular-nums ${
                    libraryTab === 'flows'
                      ? 'bg-sky-700/80 text-sky-100'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {filteredFlowPresets.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setLibraryTab('substrates')}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-semibold transition-colors ${
                  libraryTab === 'substrates'
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Substrates</span>
                <span
                  className={`px-1.5 py-0.2 rounded text-[10px] font-mono tabular-nums ${
                    libraryTab === 'substrates'
                      ? 'bg-sky-700/80 text-sky-100'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {filteredSubstratePresets.length}
                </span>
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-50 hover:bg-slate-800 transition-colors shrink-0"
              aria-label="Close Preset Library"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Search & Category Filter Toolbar */}
        <div className="px-4 py-2.5 border-b border-slate-800 bg-slate-950/50 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="relative flex items-center w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 pointer-events-none" />
            <input
              type="text"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search presets, materials, etch, litho..."
              className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-sky-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 text-slate-500 hover:text-slate-300 text-xs"
                aria-label="Clear search"
              >
                ✕
              </button>
            )}
          </div>

          {libraryTab === 'modules' ? (
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setSelectedCategory('all')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                  selectedCategory === 'all'
                    ? 'bg-sky-600 border-sky-500 text-white'
                    : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                }`}
              >
                All ({filteredModulesBySearch.length})
              </button>
              {(Object.keys(MODULE_PRESET_CATEGORY_LABELS) as ModulePresetCategory[]).map(
                (cat) => {
                  const count = filteredModulesBySearch.filter((m) => m.category === cat).length;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                        selectedCategory === cat
                          ? 'bg-sky-600 border-sky-500 text-white'
                          : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                      }`}
                    >
                      {MODULE_PRESET_CATEGORY_LABELS[cat]} ({count})
                    </button>
                  );
                }
              )}
            </div>
          ) : libraryTab === 'flows' ? (
            <span className="text-[11px] text-slate-400">
              Complete end-to-end wafer fabrication templates
            </span>
          ) : (
            <span className="text-[11px] text-slate-400">
              Standard starting wafer &amp; multi-layer substrate stacks
            </span>
          )}
        </div>

        {/* Main 2-Pane Browser */}
        {libraryTab === 'modules' ? (
          <>
            <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
              {/* Left: Modules Catalog */}
              <div className="md:w-[42%] border-b md:border-b-0 md:border-r border-slate-800 overflow-y-auto p-3 space-y-1.5 max-h-[34vh] md:max-h-none">
                {filteredModules.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500 space-y-2">
                    <div>No unit modules match &ldquo;{searchQuery}&rdquo;.</div>
                    {filteredFlowPresets.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setLibraryTab('flows')}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 text-[11px] font-medium"
                      >
                        View {filteredFlowPresets.length} matching Full Flow
                        {filteredFlowPresets.length === 1 ? '' : 's'} →
                      </button>
                    )}
                  </div>
                ) : (
                  filteredModules.map((mod) => {
                    const isSelected = mod.id === selectedModule.id;
                    const lithoCount = mod.steps.filter((s) => s.type === 'lithography').length;
                    return (
                      <button
                        key={mod.id}
                        type="button"
                        onClick={() => handleSelectModule(mod)}
                        className={`w-full text-left p-2.5 rounded-xl border transition-all ${
                          isSelected
                            ? 'bg-sky-950/50 border-sky-500/70 ring-1 ring-sky-500/30 shadow-sm'
                            : 'bg-slate-950/60 border-slate-800/90 hover:border-slate-700 hover:bg-slate-900'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-sm shrink-0"
                              style={{ backgroundColor: mod.color }}
                            />
                            <span className="text-xs font-semibold text-slate-100 truncate">
                              {mod.name}
                            </span>
                          </div>
                          <span className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-[10px] font-mono text-slate-400 shrink-0 tabular-nums">
                            {mod.steps.length} steps
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-400 line-clamp-2 leading-snug">
                          {mod.description}
                        </p>
                        <div className="mt-1.5 flex items-center gap-1.5 text-[10px] text-slate-500">
                          <span className="px-1.5 py-0.5 rounded bg-slate-900/90 border border-slate-800 text-slate-400">
                            {MODULE_PRESET_CATEGORY_LABELS[mod.category]}
                          </span>
                          {lithoCount > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-500/10 border border-rose-500/25 text-rose-300">
                              +{lithoCount} reticle mask
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              {/* Right: Module Details & Insert Config */}
              <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 bg-slate-950/35">
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[10px] font-mono uppercase tracking-wider text-sky-400">
                        {MODULE_PRESET_CATEGORY_LABELS[selectedModule.category]}
                      </span>
                      <h3 className="text-sm font-bold text-slate-50">
                        {selectedModule.name}
                      </h3>
                    </div>
                    <span className="px-2 py-0.5 rounded-md bg-slate-900 border border-slate-800 text-[10px] font-mono text-slate-300 shrink-0">
                      {selectedModule.steps.length} sequential steps
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    {selectedModule.description}
                  </p>
                </div>

                {/* Module Name & Accent Color */}
                <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-3 p-3 rounded-xl bg-slate-900/80 border border-slate-800">
                  <div>
                    <label className="block text-[10px] font-medium text-slate-400 mb-1">
                      Module Name when Inserted
                    </label>
                    <input
                      type="text"
                      value={customName}
                      onChange={(e) => setCustomName(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100 font-medium focus:outline-none focus:border-sky-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-medium text-slate-400 mb-1">
                      Accent Color
                    </label>
                    <div className="flex items-center gap-1.5 h-[30px]">
                      {BLOCK_PALETTE.map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setCustomColor(c)}
                          className={`w-4 h-4 rounded-full border transition-all ${
                            customColor === c
                              ? 'scale-125 border-white ring-2 ring-sky-500/50'
                              : 'border-transparent opacity-70 hover:opacity-100'
                          }`}
                          style={{ backgroundColor: c }}
                          aria-label={`Select color ${c}`}
                        />
                      ))}
                    </div>
                  </div>
                </div>

                {/* Sequence Preview */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                      Included Fabrication Sequence
                    </span>
                    <span className="text-[10px] text-slate-500">
                      Scaled to {(flow.substrateWidth / 1000).toFixed(1)} µm wafer
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {selectedModule.steps.map((bp, idx) => {
                      const meta = STEP_TYPE_BADGE[bp.type] || STEP_TYPE_BADGE.deposition;
                      return (
                        <div
                          key={`${selectedModule.id}_step_${idx}`}
                          className="flex items-start gap-2.5 p-2 rounded-lg bg-slate-900/90 border border-slate-800/90"
                        >
                          <span className="w-5 h-5 rounded-md bg-slate-950 border border-slate-800 flex items-center justify-center text-[10px] font-mono text-slate-400 shrink-0 mt-0.5">
                            {idx + 1}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[9.5px] font-mono font-semibold shrink-0 ${meta.badgeClass}`}
                              >
                                {meta.icon}
                                {meta.label}
                              </span>
                              <span className="text-xs font-semibold text-slate-100 truncate">
                                {bp.title}
                              </span>
                              {bp.side === 'back' && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[9px] font-mono text-amber-300">
                                  BACK
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-400 mt-0.5">
                              {formatBlueprintSummary(bp)}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* Footer for Modules Tab */}
            <div className="px-4 py-3 border-t border-slate-800 bg-slate-900 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2 text-[11px]">
                <span className="text-slate-400 font-medium">Placement:</span>
                <div className="inline-flex items-center bg-slate-950 border border-slate-800 rounded-lg p-0.5">
                  <button
                    type="button"
                    onClick={() => setPlacement('end')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors flex items-center gap-1 ${
                      placement === 'end'
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {placement === 'end' && <Check className="w-3 h-3" />}
                    <span>End of Flow</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPlacement('after-selected')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors flex items-center gap-1 ${
                      placement === 'after-selected'
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {placement === 'after-selected' && <Check className="w-3 h-3" />}
                    <span>
                      {activeStepIndex >= 0
                        ? `After Step ${activeStepIndex + 1}`
                        : 'At Flow Start'}
                    </span>
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium transition-colors"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onInsertModule(selectedModule, {
                      customName:
                        customName.trim() ||
                        `Module ${existingBlocksCount + 1}: ${selectedModule.name}`,
                      customColor,
                      placement,
                    });
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold shadow-md transition-colors"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span>Insert Module ({selectedModule.steps.length} Steps)</span>
                  <Plus className="w-3 h-3 opacity-80" />
                </button>
              </div>
            </div>
          </>
        ) : libraryTab === 'flows' ? (
          <>
            <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
              {/* Left: Full Reference Flows Catalog */}
              <div className="md:w-[42%] border-b md:border-b-0 md:border-r border-slate-800 overflow-y-auto p-3 space-y-1.5 max-h-[34vh] md:max-h-none">
                {filteredFlowPresets.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500 space-y-2">
                    <div>No full process flows match &ldquo;{searchQuery}&rdquo;.</div>
                    {filteredModulesBySearch.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setLibraryTab('modules')}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 text-[11px] font-medium"
                      >
                        View {filteredModulesBySearch.length} matching Unit Module
                        {filteredModulesBySearch.length === 1 ? '' : 's'} →
                      </button>
                    )}
                  </div>
                ) : (
                  filteredFlowPresets.map((pf) => {
                    const isSelected = pf.id === selectedFlowPreset.id;
                    const lithoCount = pf.steps.filter((s) => s.type === 'lithography').length;
                    return (
                      <button
                        key={pf.id}
                        type="button"
                        onClick={() => setSelectedFlowId(pf.id)}
                        className={`w-full text-left p-2.5 rounded-xl border transition-all ${
                          isSelected
                            ? 'bg-sky-950/50 border-sky-500/70 ring-1 ring-sky-500/30 shadow-sm'
                            : 'bg-slate-950/60 border-slate-800/90 hover:border-slate-700 hover:bg-slate-900'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-100 leading-snug">
                            {pf.title}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-[10px] font-mono text-slate-400 shrink-0 tabular-nums">
                            {pf.steps.length} steps
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-400 line-clamp-2 leading-snug">
                          {pf.description}
                        </p>
                        <div className="mt-1.5 flex items-center gap-1.5 text-[10px] font-mono text-slate-500">
                          <span>{(pf.substrateWidth / 1000).toFixed(0)} µm wafer</span>
                          <span>·</span>
                          <span>
                            {lithoCount} mask{lithoCount === 1 ? '' : 's'}
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              {/* Right: Full Flow Preview */}
              <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 bg-slate-950/35">
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[10px] font-mono uppercase tracking-wider text-emerald-400">
                        Reference Process Flow
                      </span>
                      <h3 className="text-sm font-bold text-slate-50">
                        {selectedFlowPreset.title}
                      </h3>
                    </div>
                    <span className="px-2 py-0.5 rounded-md bg-slate-900 border border-slate-800 text-[10px] font-mono text-slate-300 shrink-0">
                      {selectedFlowPreset.steps.length} steps
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    {selectedFlowPreset.description}
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-2 p-2.5 rounded-xl bg-slate-900/80 border border-slate-800 text-[11px]">
                  <div>
                    <div className="text-[10px] text-slate-500">Wafer Width</div>
                    <div className="font-mono font-semibold text-slate-200">
                      {(selectedFlowPreset.substrateWidth / 1000).toFixed(1)} µm
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Substrate</div>
                    <div className="font-mono font-semibold text-slate-200 truncate">
                      {resolveMaterialName(selectedFlowPreset.substrateMaterialId)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Litho Masks</div>
                    <div className="font-mono font-semibold text-slate-200">
                      {selectedFlowPreset.steps.filter((s) => s.type === 'lithography').length} levels
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                    Process Sequence
                  </span>
                  <div className="space-y-1.5">
                    {selectedFlowPreset.steps.map((st, idx) => {
                      const meta = STEP_TYPE_BADGE[st.type] || STEP_TYPE_BADGE.deposition;
                      return (
                        <div
                          key={st.id}
                          className="flex items-start gap-2.5 p-2 rounded-lg bg-slate-900/90 border border-slate-800/90"
                        >
                          <span className="w-5 h-5 rounded-md bg-slate-950 border border-slate-800 flex items-center justify-center text-[10px] font-mono text-slate-400 shrink-0 mt-0.5">
                            {idx + 1}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[9.5px] font-mono font-semibold shrink-0 ${meta.badgeClass}`}
                              >
                                {meta.icon}
                                {meta.label}
                              </span>
                              <span className="text-xs font-semibold text-slate-100 truncate">
                                {st.title}
                              </span>
                              {st.side === 'back' && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[9px] font-mono text-amber-300">
                                  BACK
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-400 mt-0.5">
                              {formatProcessStepSummary(st)}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* Footer for Full Flows Tab */}
            <div className="px-4 py-3 border-t border-slate-800 bg-slate-900 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <span className="text-[11px] text-slate-400">
                Loading a full reference flow replaces the current workspace project.
              </span>
              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium transition-colors"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onLoadFlowPreset(selectedFlowPreset);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow-md transition-colors"
                >
                  <span>Load Reference Flow</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
              {/* Left: Substrate Presets Catalog */}
              <div className="md:w-[42%] border-b md:border-b-0 md:border-r border-slate-800 overflow-y-auto p-3 space-y-1.5 max-h-[34vh] md:max-h-none">
                {filteredSubstratePresets.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    No substrate presets match &ldquo;{searchQuery}&rdquo;.
                  </div>
                ) : (
                  filteredSubstratePresets.map((sp) => {
                    const isSelected = sp.name === selectedSubstratePreset.name;
                    const totalNm = sp.layers.reduce((acc, l) => acc + (l.thickness || 0), 0);
                    return (
                      <button
                        key={sp.name}
                        type="button"
                        onClick={() => setSelectedSubstrateName(sp.name)}
                        className={`w-full text-left p-2.5 rounded-xl border transition-all ${
                          isSelected
                            ? 'bg-sky-950/50 border-sky-500/70 ring-1 ring-sky-500/30 shadow-sm'
                            : 'bg-slate-950/60 border-slate-800/90 hover:border-slate-700 hover:bg-slate-900'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-100 leading-snug">
                            {sp.name}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-[10px] font-mono text-slate-400 shrink-0 tabular-nums">
                            {sp.layers.length} {sp.layers.length === 1 ? 'layer' : 'layers'}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-400 line-clamp-2 leading-snug">
                          {sp.description}
                        </p>
                        <div className="mt-2 flex items-center gap-2">
                          <div className="flex items-center gap-0.5 h-2 flex-1 rounded overflow-hidden bg-slate-900 border border-slate-800">
                            {sp.layers.map((l, i) => {
                              const mat = resolveMaterialObj(l.materialId);
                              return (
                                <span
                                  key={`${sp.name}_sw_${i}`}
                                  className="h-full"
                                  style={{
                                    backgroundColor: mat?.color || '#64748b',
                                    flexGrow: Math.max(1, Math.log10((l.thickness || 1) + 10)),
                                  }}
                                />
                              );
                            })}
                          </div>
                          <span className="text-[10px] font-mono text-slate-500 shrink-0 tabular-nums">
                            {formatThickness(totalNm, thicknessUnit)}
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              {/* Right: Substrate Stack Details & Visual Preview */}
              <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 bg-slate-950/35">
                {(() => {
                  const totalNm = selectedSubstratePreset.layers.reduce(
                    (acc, l) => acc + (l.thickness || 0),
                    0
                  );
                  const topDownLayers = [...selectedSubstratePreset.layers].reverse();
                  return (
                    <>
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <span className="text-[10px] font-mono uppercase tracking-wider text-emerald-400">
                              Starting Substrate Preset
                            </span>
                            <h3 className="text-sm font-bold text-slate-50">
                              {selectedSubstratePreset.name}
                            </h3>
                          </div>
                          <span className="px-2 py-0.5 rounded-md bg-slate-900 border border-slate-800 text-[10px] font-mono text-slate-300 shrink-0">
                            {selectedSubstratePreset.layers.length}{' '}
                            {selectedSubstratePreset.layers.length === 1 ? 'layer' : 'layers'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-400 leading-relaxed">
                          {selectedSubstratePreset.description}
                        </p>
                      </div>

                      <div className="grid grid-cols-2 gap-2 p-2.5 rounded-xl bg-slate-900/80 border border-slate-800 text-[11px]">
                        <div>
                          <div className="text-[10px] text-slate-500">Total Stack Thickness</div>
                          <div className="font-mono font-semibold text-slate-200">
                            {formatThickness(totalNm, thicknessUnit)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-500">Active Wafer Width</div>
                          <div className="font-mono font-semibold text-slate-200">
                            {(flow.substrateWidth / 1000).toFixed(1)} µm slice
                          </div>
                        </div>
                      </div>

                      {/* Visual Cross-Section Stack Preview */}
                      <div className="space-y-1.5">
                        <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                          Cross-Section Stack (Top Surface → Bottom)
                        </span>
                        <div className="rounded-xl overflow-hidden border border-slate-800 bg-slate-900/80 p-3 space-y-1">
                          {topDownLayers.map((layer, revIdx) => {
                            const mat = resolveMaterialObj(layer.materialId);
                            const barHeight = Math.max(
                              16,
                              Math.min(54, Math.round(Math.sqrt(layer.thickness || 10) * 1.15))
                            );
                            const isTop = revIdx === 0;
                            const isBottom = revIdx === topDownLayers.length - 1;
                            return (
                              <div
                                key={`${selectedSubstratePreset.name}_prev_${revIdx}`}
                                className="rounded-md px-2.5 flex items-center justify-between gap-2 border border-slate-950/40"
                                style={{
                                  height: `${barHeight}px`,
                                  backgroundColor: mat?.color || '#475569',
                                }}
                              >
                                <span className="text-[11px] font-semibold text-slate-950 bg-white/80 px-1.5 py-0.5 rounded truncate">
                                  {layer.name}
                                  {isTop && topDownLayers.length > 1 ? ' (Top)' : ''}
                                  {isBottom && topDownLayers.length > 1 ? ' (Bottom)' : ''}
                                </span>
                                <span className="text-[10px] font-mono font-semibold text-slate-950 bg-white/80 px-1.5 py-0.5 rounded shrink-0 tabular-nums">
                                  {resolveMaterialName(layer.materialId)} ·{' '}
                                  {formatThickness(layer.thickness, thicknessUnit)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Layer List */}
                      <div className="space-y-1.5">
                        <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                          Included Substrate Layers
                        </span>
                        <div className="space-y-1.5">
                          {topDownLayers.map((layer, idx) => {
                            const mat = resolveMaterialObj(layer.materialId);
                            return (
                              <div
                                key={`${selectedSubstratePreset.name}_row_${idx}`}
                                className="flex items-center justify-between gap-2.5 p-2 rounded-lg bg-slate-900/90 border border-slate-800/90"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <span
                                    className="w-3.5 h-3.5 rounded-sm border border-slate-700 shrink-0"
                                    style={{ backgroundColor: mat?.color || '#64748b' }}
                                  />
                                  <div className="min-w-0">
                                    <div className="text-xs font-semibold text-slate-100 truncate">
                                      {layer.name}
                                    </div>
                                    <div className="text-[11px] text-slate-400 truncate">
                                      {mat?.name || resolveMaterialName(layer.materialId)}
                                    </div>
                                  </div>
                                </div>
                                <span className="text-[11px] font-mono text-slate-300 shrink-0 tabular-nums">
                                  {formatThickness(layer.thickness, thicknessUnit)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </>
                  );
                })()}
              </div>
            </div>

            {/* Footer for Substrates Tab */}
            <div className="px-4 py-3 border-t border-slate-800 bg-slate-900 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <span className="text-[11px] text-slate-400">
                Replaces the starting substrate stack of the active wafer while keeping all process steps.
              </span>
              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium transition-colors"
                >
                  Close
                </button>
                {onApplySubstratePreset && (
                  <button
                    type="button"
                    onClick={() => {
                      const newLayers: SubstrateLayer[] = selectedSubstratePreset.layers.map(
                        (l, i) => ({
                          ...l,
                          id: `sub_layer_${Date.now()}_${i}`,
                        })
                      );
                      onApplySubstratePreset(newLayers);
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow-md transition-colors"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Apply Substrate Stack</span>
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined'
    ? createPortal(modalContent, document.body)
    : modalContent;
};
