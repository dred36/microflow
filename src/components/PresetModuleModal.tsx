/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ProcessFlow, ProcessStepType } from '../types/microfab';
import {
  PRESET_MODULES,
  MODULE_PRESET_CATEGORY_LABELS,
  ModulePreset,
  ModulePresetCategory,
  ModulePresetStepBlueprint,
} from '../lib/modulePresets';
import { BLOCK_PALETTE } from '../lib/blockUtils';
import { DEFAULT_MATERIALS } from '../lib/materials';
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
  Crop,
} from 'lucide-react';

interface PresetModuleModalProps {
  flow: ProcessFlow;
  activeStepIndex: number;
  thicknessUnit?: ThicknessUnit;
  isOpen: boolean;
  onClose: () => void;
  onInsertModule: (
    preset: ModulePreset,
    options: {
      customName: string;
      customColor: string;
      placement: 'end' | 'after-selected';
    }
  ) => void;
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

export const PresetModuleModal: React.FC<PresetModuleModalProps> = ({
  flow,
  activeStepIndex,
  thicknessUnit = 'nm',
  isOpen,
  onClose,
  onInsertModule,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<'all' | ModulePresetCategory>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedPresetId, setSelectedPresetId] = useState<string>(PRESET_MODULES[0].id);

  const existingBlocksCount = (flow.blocks || []).length;

  const selectedPreset = useMemo(
    () => PRESET_MODULES.find((m) => m.id === selectedPresetId) || PRESET_MODULES[0],
    [selectedPresetId]
  );

  const [customName, setCustomName] = useState<string>(
    () => `Module ${existingBlocksCount + 1}: ${PRESET_MODULES[0].name}`
  );
  const [customColor, setCustomColor] = useState<string>(PRESET_MODULES[0].color);
  const [placement, setPlacement] = useState<'end' | 'after-selected'>('end');

  useEffect(() => {
    if (!isOpen) return;
    const defaultPreset = PRESET_MODULES[0];
    setSelectedPresetId(defaultPreset.id);
    setCustomName(`Module ${existingBlocksCount + 1}: ${defaultPreset.name}`);
    setCustomColor(defaultPreset.color);
    setPlacement('end');
    setSearchQuery('');
    setSelectedCategory('all');
  }, [isOpen, existingBlocksCount]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  const filteredPresets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return PRESET_MODULES.filter((mod) => {
      if (selectedCategory !== 'all' && mod.category !== selectedCategory) return false;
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
          s.type.toLowerCase().includes(q)
      );
    });
  }, [selectedCategory, searchQuery]);

  const handleSelectPreset = (mod: ModulePreset) => {
    setSelectedPresetId(mod.id);
    setCustomName(`Module ${existingBlocksCount + 1}: ${mod.name}`);
    setCustomColor(mod.color);
  };

  const resolveMaterialName = (matId?: string): string => {
    if (!matId || matId === 'all') return 'All exposed';
    const found =
      flow.materials.find((m) => m.id === matId) ||
      DEFAULT_MATERIALS.find((m) => m.id === matId);
    return found?.formula || found?.name || matId;
  };

  const formatStepSummary = (bp: ModulePresetStepBlueprint): string => {
    const sidePrefix = bp.side === 'back' ? 'Backside · ' : bp.side === 'both' ? 'Double-sided · ' : '';
    if (bp.type === 'deposition' && bp.deposition) {
      return `${sidePrefix}${bp.deposition.method} · ${resolveMaterialName(
        bp.materialId
      )} · ${formatThickness(bp.deposition.thickness, thicknessUnit)}`;
    }
    if (bp.type === 'lithography' && bp.lithography) {
      const coat =
        bp.lithography.coatMethod === 'lor-bilayer'
          ? 'LOR Bilayer · '
          : '';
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

  if (!isOpen) return null;

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-4xl max-h-[92dvh] sm:max-h-[86vh] bg-slate-900 border border-slate-700/90 rounded-2xl shadow-2xl flex flex-col text-slate-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5 border-b border-slate-800 bg-slate-900 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-500/30 flex items-center justify-center shrink-0">
              <Cpu className="w-4 h-4 text-sky-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-50 truncate">
                Insert Preset Semiconductor Module
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                Add a standard multi-step unit process module with preconfigured recipes &amp; photomask levels
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-50 hover:bg-slate-800 transition-colors shrink-0"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Category & Search Toolbar */}
        <div className="px-4 py-2.5 border-b border-slate-800 bg-slate-950/50 flex flex-wrap items-center justify-between gap-2 shrink-0">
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
              All ({PRESET_MODULES.length})
            </button>
            {(Object.keys(MODULE_PRESET_CATEGORY_LABELS) as ModulePresetCategory[]).map(
              (cat) => {
                const count = PRESET_MODULES.filter((m) => m.category === cat).length;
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

          <div className="relative flex items-center w-full sm:w-56">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search modules or steps..."
              className="w-full pl-8 pr-7 py-1 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-sky-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 text-slate-500 hover:text-slate-300 text-xs"
              >
                ✕
              </button>
            )}
          </div>
        </div>

        {/* Main 2-Pane Content */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* Left: Preset List */}
          <div className="md:w-[44%] border-b md:border-b-0 md:border-r border-slate-800 overflow-y-auto p-3 space-y-1.5 max-h-[34vh] md:max-h-none">
            {filteredPresets.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No preset modules match &ldquo;{searchQuery}&rdquo;.
              </div>
            ) : (
              filteredPresets.map((mod) => {
                const isSelected = mod.id === selectedPreset.id;
                const lithoCount = mod.steps.filter((s) => s.type === 'lithography').length;
                return (
                  <button
                    key={mod.id}
                    type="button"
                    onClick={() => handleSelectPreset(mod)}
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

          {/* Right: Step Sequence Preview & Configuration */}
          <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 bg-slate-950/35">
            <div className="space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-[10px] font-mono uppercase tracking-wider text-sky-400">
                    {MODULE_PRESET_CATEGORY_LABELS[selectedPreset.category]}
                  </span>
                  <h3 className="text-sm font-bold text-slate-50">{selectedPreset.name}</h3>
                </div>
                <span className="px-2 py-0.5 rounded-md bg-slate-900 border border-slate-800 text-[10px] font-mono text-slate-300 shrink-0">
                  {selectedPreset.steps.length} sequential steps
                </span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                {selectedPreset.description}
              </p>
            </div>

            {/* Module Customization */}
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-3 p-3 rounded-xl bg-slate-900/80 border border-slate-800">
              <div>
                <label className="block text-[10px] font-medium text-slate-400 mb-1">
                  Module Name in Flow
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

            {/* Step Sequence Preview */}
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
                {selectedPreset.steps.map((bp, idx) => {
                  const meta = STEP_TYPE_BADGE[bp.type] || STEP_TYPE_BADGE.deposition;
                  return (
                    <div
                      key={`${selectedPreset.id}_step_${idx}`}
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
                          {formatStepSummary(bp)}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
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
                title={
                  activeStepIndex >= 0
                    ? `Insert after Step ${activeStepIndex + 1} (or after its containing module)`
                    : 'Insert at the beginning of the process flow'
                }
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
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onInsertModule(selectedPreset, {
                  customName: customName.trim() || `Module ${existingBlocksCount + 1}: ${selectedPreset.name}`,
                  customColor,
                  placement,
                });
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold shadow-md transition-colors"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span>Insert Module ({selectedPreset.steps.length} Steps)</span>
              <Plus className="w-3 h-3 opacity-80" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined'
    ? createPortal(modalContent, document.body)
    : modalContent;
};
