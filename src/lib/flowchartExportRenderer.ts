/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  CrossSectionMesh,
  Material,
  ProcessFlow,
  ProcessFlowVariant,
  ProcessProject,
  ProcessStep,
  ProjectSubstrate,
  RenderedPolygon,
  SimulationProjectContext,
} from '../types/microfab';
import { getMaterialById, getMaterialLegendLabel } from './materials';
import { simulateCrossSection, buildRenderPolygons } from './simulationEngine';
import { resolveFlowParameters } from './variableUtils';
import { formatThickness, ThicknessUnit } from './units';
import {
  CustomZZonesConfig,
  PiecewiseZTransform,
  computePiecewiseZTransform,
  subdividePolygonAtBreakpoints,
} from './piecewiseZScale';
import {
  BASE_AVAIL_POLY_H,
  BondLink,
  CARD_HEADER_H,
  CARD_W,
  FlowchartLane,
  FlowchartLayoutResult,
  FlowchartMode,
  FlowchartStage,
  FlowchartVariantNode,
  PAD_X,
  PAD_Y,
  computeFlowchartLayout,
  resolveBondSourceStageIdx,
  wrapSvgTextLines,
} from './flowchartLayout';
import { buildPatternDefsXml } from './batchExportUtils';
import { buildSimulationProjectContext, getSubstrateRoleLabel } from './projectUtils';
import {
  buildProjectWithFlowVariant,
  doesProjectMatchFlowVariant,
  getActiveStepVariant,
  switchStepVariant,
} from './variantUtils';
import { drawPdfText, splitPdfTextToSize } from './pdfTextUtils';

const LANE_FALLBACK_COLORS = [
  '#38bdf8',
  '#a855f7',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#6366f1',
];

const STEP_ACCENT_COLORS: Record<string, string> = {
  substrate: '#10b981',
  deposition: '#0284c7',
  lithography: '#e11d48',
  etch: '#d97706',
  strip: '#059669',
  liftoff: '#10b981',
  cmp: '#0891b2',
  bonding: '#4f46e5',
  dicing: '#ea580c',
  'tape-frame': '#0ea5e9',
  anneal: '#9333ea',
  'edge-trim': '#0d9488',
};

export interface FlowchartExportOptions {
  substrates: ProjectSubstrate[];
  projectContext?: SimulationProjectContext;
  theme: 'paper' | 'dark';
  renderMode: 'hatch' | 'solid';
  showOutlines: boolean;
  showLegend: boolean;
  legendFormulaOnly?: boolean;
  includeSubstrate: boolean;
  bookmarkedOnly: boolean;
  sharedScale: boolean;
  zScaleMode: 'linear' | 'auto-piecewise' | 'custom-piecewise';
  customZConfig?: CustomZZonesConfig;
  thicknessUnit: ThicknessUnit;
  flowMode: FlowchartMode;
  snakeCols?: number;
  blockLastStepOnly: boolean;
  hideBlockStepList?: boolean;
  includeAltVariants?: boolean;
  compareFlowVariants?: {
    project: ProcessProject;
    substrateId: string;
    variants: ProcessFlowVariant[];
  };
  fontScale?: number;
}

export interface LaneZProfile {
  bounds: { minY: number; maxY: number; span: number };
  availPolyH: number;
  headerH: number;
  cardH: number;
  sharedZTransform: PiecewiseZTransform;
}

export interface FlowchartScene {
  lanes: FlowchartLane[];
  bondLinks: BondLink[];
  laneZProfiles: LaneZProfile[];
  layoutGeometry: FlowchartLayoutResult;
  mergedMaterials: Material[];
  legendRows: Material[][];
  width: number;
  height: number;
  isMultiLane: boolean;
  hasAltVariantNodes: boolean;
}

function escapeXml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function getStepLetter(idx: number, prefix?: string): string {
  const core = idx < 26 ? String.fromCharCode(97 + idx) : `${idx + 1}`;
  return prefix ? `(${prefix}${core})` : `(${core})`;
}

function formatFlowchartStepSubtitle(
  step: ProcessStep,
  thicknessUnit: ThicknessUnit,
  substrateNameById: Map<string, string>,
  customSubtitle?: string,
  reticleName?: string
): string {
  if (customSubtitle) return customSubtitle;
  const sidePrefix =
    step.side === 'back' ? '[Backside] ' : step.side === 'both' ? '[Both Sides] ' : '';

  if (step.type === 'deposition') {
    return `${sidePrefix}${step.deposition?.method || 'CVD'} · ${formatThickness(
      step.deposition?.thickness || step.thickness || 200,
      thicknessUnit
    )}`;
  }
  if (step.type === 'lithography') {
    const coatLabel =
      step.lithography?.coatMethod === 'dry-film'
        ? 'Dry Film Litho'
        : step.lithography?.coatMethod === 'lor-bilayer'
        ? `LOR Bilayer (${formatThickness(step.lithography?.lorUndercut ?? 350, thicknessUnit)} UC)`
        : 'Photolithography';
    return `${sidePrefix}${coatLabel} · ${step.lithography?.polarity || 'positive'} resist · ${
      step.lithography?.maskField === 'light-field' ? 'light-field' : 'dark-field'
    }${reticleName ? ` · ${reticleName}` : ''}`;
  }
  if (step.type === 'etch') {
    return `${sidePrefix}Etch: ${(step.etch?.etchType || 'rie').toUpperCase()} · depth ${formatThickness(
      step.etch?.depth || step.thickness || 200,
      thicknessUnit
    )}`;
  }
  if (step.type === 'strip') {
    return `${sidePrefix}${step.strip?.stripType || 'strip'} · ${step.strip?.solvent || 'solvent'}`;
  }
  if (step.type === 'liftoff') return `${sidePrefix}Metal Lift-off`;
  if (step.type === 'cmp') return `${sidePrefix}Grind / Polish / Planarize`;
  if (step.type === 'bonding') {
    const sourceLabel =
      step.bonding?.sourceType === 'project-substrate'
        ? (step.bonding.sourceSubstrateId &&
            substrateNameById.get(step.bonding.sourceSubstrateId)) ||
          step.bonding?.importedFlowTitle ||
          step.bonding?.sourceSubstrateId ||
          'Project Wafer'
        : step.bonding?.sourceType === 'imported-flow'
        ? step.bonding?.importedFlowTitle || 'Imported Wafer'
        : 'Custom Substrate';
    return `${sidePrefix}Wafer Bonding (${step.bonding?.bondingMethod || 'fusion'}) · ${sourceLabel}`;
  }
  if (step.type === 'dicing') {
    return `${sidePrefix}Dicing (${step.dicing?.method || 'blade'}) · ${
      step.dicing?.streets?.length || 1
    } cut${(step.dicing?.streets?.length || 1) === 1 ? '' : 's'} · kerf ${formatThickness(
      step.dicing?.kerfWidth || 400,
      thicknessUnit
    )}`;
  }
  if (step.type === 'tape-frame') {
    return `${sidePrefix}Tape & Frame (${
      step.tapeFrame?.action === 'demount' ? 'UV Demount' : 'Mount'
    })`;
  }
  if (step.type === 'anneal') {
    const a = step.anneal;
    if (!a) return `${sidePrefix}Thermal Anneal`;
    const tempTag = a.temperatureC ? ` · ${a.temperatureC}°C` : '';
    if (a.mode === 'reflow') {
      return `${sidePrefix}Thermal Reflow (${a.reflowStrength ?? 60}%)${tempTag}`;
    }
    if (a.mode === 'diffusion') {
      return `${sidePrefix}Thermal Diffusion · ${formatThickness(a.diffusionDepth ?? 300, thicknessUnit)}${tempTag}`;
    }
    return `${sidePrefix}Thermal Anneal${a.shrinkagePercent ? ` · -${a.shrinkagePercent}%` : ''}${tempTag}`;
  }
  if (step.type === 'edge-trim') {
    const et = step.edgeTrim;
    const w = (et?.trimWidthMm ?? 1.5).toFixed(2);
    const depthLabel =
      et?.depthMode === 'through-core'
        ? 'through-wafer'
        : et?.depthMode === 'remove-top-layers'
        ? 'top layers'
        : `${et?.trimDepthUm ?? 50} µm deep`;
    return `${sidePrefix}Edge Trim (${et?.method || 'blade'}) · ${w} mm · ${depthLabel}`;
  }
  return `${sidePrefix}${step.type}`;
}

function buildStagesForFlow(
  rawFlow: ProcessFlow,
  simContext: SimulationProjectContext | undefined,
  substrateNameById: Map<string, string>,
  opts: {
    includeSubstrate: boolean;
    bookmarkedOnly: boolean;
    blockLastStepOnly: boolean;
    hideBlockStepList?: boolean;
    thicknessUnit: ThicknessUnit;
    letterPrefix?: string;
    includeAltVariants?: boolean;
    baselineFlowVariant?: ProcessFlowVariant;
    fontScale?: number;
  }
): FlowchartStage[] {
  const targetFlow = resolveFlowParameters(rawFlow);
  const list: FlowchartStage[] = [];
  const targetWaferW = targetFlow.substrateWidth || 10000;

  const enabledEntries: {
    step: ProcessStep;
    stepIndex: number;
    enabledSimIndex: number;
  }[] = [];
  let enabledCounter = 0;
  targetFlow.steps.forEach((step, stepIndex) => {
    if (step.enabled) {
      enabledEntries.push({ step, stepIndex, enabledSimIndex: enabledCounter });
      enabledCounter += 1;
    }
  });

  const flowHasBlocks = enabledEntries.some(({ step }) => Boolean(step.blockId));
  const flowHasBookmarks = targetFlow.steps.some((s) => Boolean(s.bookmarked));
  const lastByBlock = new Map<string, number>();
  for (const { step, stepIndex } of enabledEntries) {
    if (step.blockId) lastByBlock.set(step.blockId, stepIndex);
  }

  const subLayers =
    targetFlow.substrateLayers && targetFlow.substrateLayers.length > 0
      ? targetFlow.substrateLayers
      : [
          {
            id: 'sub_default',
            name: 'Bulk Silicon <100>',
            materialId: targetFlow.substrateMaterialId || 'mat_si_sub',
            thickness: targetFlow.substrateThickness || 3000,
          },
        ];

  if (opts.includeSubstrate && !(opts.bookmarkedOnly && flowHasBookmarks)) {
    const subMesh = simulateCrossSection(targetFlow, -1, simContext);
    const subPolys = buildRenderPolygons(subMesh, targetFlow.materials);
    const subDesc = subLayers
      .map((l) => `${l.name || l.materialId} (${formatThickness(l.thickness, opts.thicknessUnit)})`)
      .join(' · ');

    list.push({
      key: `stage_substrate_${targetFlow.id}`,
      kind: 'substrate',
      letter: getStepLetter(0, opts.letterPrefix),
      flowStepIndex: -1,
      step: {
        id: 'step_init_sub',
        title: 'Starting Substrate Stack',
        type: 'deposition',
        enabled: true,
      },
      mesh: subMesh,
      polygons: subPolys,
      waferWidth: targetWaferW,
      customSubtitle: `Pre-fab Stack: ${subDesc}`,
      totalVariantCount: 0,
      altVariants: [],
      extraDescH: 0,
    });
  }

  let filtered = enabledEntries;
  if (opts.blockLastStepOnly && flowHasBlocks) {
    filtered = filtered.filter(
      ({ step, stepIndex }) => !step.blockId || lastByBlock.get(step.blockId) === stepIndex
    );
  }
  if (opts.bookmarkedOnly && flowHasBookmarks) {
    filtered = filtered.filter(({ step }) => Boolean(step.bookmarked));
  }

  const letterOffset = list.length;

  const fcFontScale = Math.max(0.7, Math.min(1.6, opts.fontScale ?? 1));
  const blkFontNum = 8.5 * fcFontScale;
  const maxBlockChars = Math.max(
    14,
    Math.floor((CARD_W - PAD_X * 2 - 4) / Math.max(3.5, blkFontNum * 0.62))
  );
  const maxBlockIndentedChars = Math.max(
    12,
    Math.floor((CARD_W - PAD_X * 2 - 12) / Math.max(3.5, blkFontNum * 0.62))
  );
  const blkLnStep = Math.max(12, Math.ceil(blkFontNum * 1.32));
  const blkTopPad = Math.max(12, Math.ceil(blkFontNum + 4));

  const buildBlockStepLines = (
    entries: typeof enabledEntries
  ): NonNullable<FlowchartStage['blockStepLines']> => {
    const lines: NonNullable<FlowchartStage['blockStepLines']> = [
      { text: `BLOCK STEPS (${entries.length}):`, kind: 'header' },
    ];
    entries.forEach(({ step: bStep, stepIndex: bIdx }) => {
      const bMaskId = bStep.lithography?.maskId;
      const bMask = bMaskId ? targetFlow.masks?.find((m) => m.id === bMaskId) : undefined;
      const bReticle = bMask ? `${bMask.layerCode} ${bMask.name}` : undefined;
      const baseSpec = formatFlowchartStepSubtitle(
        bStep,
        opts.thicknessUnit,
        substrateNameById,
        undefined,
        bReticle
      );
      const titleLine = `${bIdx + 1}. ${bStep.title}`;
      const combined = `${titleLine} · ${baseSpec}`;
      if (combined.length <= maxBlockChars) {
        lines.push({ text: combined, kind: 'step' });
      } else {
        wrapSvgTextLines(titleLine, maxBlockChars).forEach((ln) =>
          lines.push({ text: ln, kind: 'step' })
        );
        wrapSvgTextLines(baseSpec, maxBlockIndentedChars).forEach((ln) =>
          lines.push({ text: ln, kind: 'spec' })
        );
      }
      const noteText = bStep.notes?.trim();
      if (noteText) {
        wrapSvgTextLines(`Note: ${noteText}`, maxBlockIndentedChars).forEach((ln) =>
          lines.push({ text: ln, kind: 'note' })
        );
      }
    });
    return lines;
  };

  filtered.forEach(({ step, stepIndex, enabledSimIndex }, renderIdx) => {
    const mesh = simulateCrossSection(targetFlow, enabledSimIndex, simContext);
    const polygons = buildRenderPolygons(mesh, targetFlow.materials);
    const block = targetFlow.blocks?.find((b) => b.id === step.blockId);
    const maskId = step.lithography?.maskId;
    const mask = maskId ? targetFlow.masks?.find((m) => m.id === maskId) : undefined;

    const isBlockCollapsed = Boolean(opts.blockLastStepOnly && flowHasBlocks && block);
    const blockEntries =
      isBlockCollapsed && block
        ? enabledEntries.filter((item) => item.step.blockId === block.id)
        : [];
    const blockStepsSummary =
      isBlockCollapsed && blockEntries.length > 0
        ? blockEntries.map(({ step: bStep }) => bStep.title).join(' → ')
        : undefined;

    const blockVariantSteps = isBlockCollapsed
      ? blockEntries.filter((item) => (item.step.variants?.length || 0) > 1)
      : [];
    const activeVar =
      !isBlockCollapsed && step.variants && step.variants.length > 1
        ? getActiveStepVariant(step)
        : isBlockCollapsed && blockVariantSteps.length > 0
        ? getActiveStepVariant(blockVariantSteps[0].step)
        : null;
    const totalVariantCount = isBlockCollapsed
      ? blockVariantSteps.reduce((sum, item) => sum + (item.step.variants?.length || 0), 0)
      : step.variants?.length || 0;
    const activeVariantName = isBlockCollapsed
      ? blockVariantSteps.length === 1
        ? activeVar?.name
        : blockVariantSteps.length > 1
        ? `${blockVariantSteps.length} branches`
        : undefined
      : activeVar?.name;

    const baselineVarId = opts.baselineFlowVariant?.stepVariantIds[step.id];
    const variantDiffersFromBaseline = isBlockCollapsed
      ? Boolean(
          opts.baselineFlowVariant &&
            blockVariantSteps.some(({ step: bStep }) => {
              const bActive = getActiveStepVariant(bStep);
              const bBaseId = opts.baselineFlowVariant?.stepVariantIds[bStep.id];
              return bActive && bBaseId && bActive.id !== bBaseId;
            })
        )
      : Boolean(
          opts.baselineFlowVariant &&
            activeVar &&
            baselineVarId &&
            activeVar.id !== baselineVarId
        );

    let blockStepLines: FlowchartStage['blockStepLines'];
    let maxLineCount = 0;
    if (isBlockCollapsed && blockEntries.length > 0 && !opts.hideBlockStepList) {
      blockStepLines = buildBlockStepLines(blockEntries);
      maxLineCount = blockStepLines.length;
    }

    const altVariants: FlowchartVariantNode[] = [];
    if (opts.includeAltVariants) {
      if (isBlockCollapsed && blockVariantSteps.length > 0) {
        blockVariantSteps.forEach(({ step: bStep, stepIndex: bStepIdx }) => {
          const bActive = getActiveStepVariant(bStep);
          bStep.variants?.forEach((variant) => {
            if (bActive && variant.id === bActive.id) return;
            const variantStep: ProcessStep = {
              ...switchStepVariant(bStep, variant.id),
              enabled: true,
            };
            const variantFlow: ProcessFlow = {
              ...targetFlow,
              steps: targetFlow.steps.map((s, idx) =>
                idx === bStepIdx ? variantStep : s
              ),
            };
            const vMesh = simulateCrossSection(
              variantFlow,
              enabledSimIndex,
              simContext
            );
            const vPolys = buildRenderPolygons(vMesh, targetFlow.materials);
            const vMaskId = variantStep.lithography?.maskId;
            const vMask = vMaskId
              ? targetFlow.masks?.find((m) => m.id === vMaskId)
              : undefined;
            const varBlockStepLines =
              blockEntries.length > 0 && !opts.hideBlockStepList
                ? buildBlockStepLines(
                    blockEntries.map((item) =>
                      item.stepIndex === bStepIdx
                        ? { ...item, step: variantStep }
                        : item
                    )
                  )
                : undefined;
            if (varBlockStepLines && varBlockStepLines.length > maxLineCount) {
              maxLineCount = varBlockStepLines.length;
            }
            altVariants.push({
              variantId: variant.id,
              variantName: variant.name,
              sourceStepIndex: bStepIdx,
              blockVariantSummary: `${bStep.title}: ${variant.name}`,
              step: variantStep,
              mesh: vMesh,
              polygons: vPolys,
              reticleName: vMask ? `${vMask.layerCode} ${vMask.name}` : undefined,
              blockStepLines: varBlockStepLines,
            });
          });
        });
      } else if (step.variants && step.variants.length > 1) {
        step.variants.forEach((variant) => {
          if (activeVar && variant.id === activeVar.id) return;
          const variantStep: ProcessStep = {
            ...switchStepVariant(step, variant.id),
            enabled: true,
          };
          const variantFlow: ProcessFlow = {
            ...targetFlow,
            steps: targetFlow.steps.map((s, idx) =>
              idx === stepIndex ? variantStep : s
            ),
          };
          const vMesh = simulateCrossSection(variantFlow, enabledSimIndex, simContext);
          const vPolys = buildRenderPolygons(vMesh, targetFlow.materials);
          const vMaskId = variantStep.lithography?.maskId;
          const vMask = vMaskId
            ? targetFlow.masks?.find((m) => m.id === vMaskId)
            : undefined;
          altVariants.push({
            variantId: variant.id,
            variantName: variant.name,
            sourceStepIndex: stepIndex,
            step: variantStep,
            mesh: vMesh,
            polygons: vPolys,
            reticleName: vMask ? `${vMask.layerCode} ${vMask.name}` : undefined,
          });
        });
      }
    }

    const extraDescH = maxLineCount > 0 ? blkTopPad + maxLineCount * blkLnStep + 10 : 0;
    const bondSourceLabel =
      step.type === 'bonding' &&
      step.bonding?.sourceType === 'project-substrate' &&
      step.bonding.sourceSubstrateId
        ? substrateNameById.get(step.bonding.sourceSubstrateId) ||
          step.bonding.importedFlowTitle ||
          'Linked Wafer'
        : undefined;

    list.push({
      key: step.id,
      kind: 'step',
      letter: getStepLetter(renderIdx + letterOffset, opts.letterPrefix),
      flowStepIndex: stepIndex,
      step,
      mesh,
      polygons,
      waferWidth: targetWaferW,
      blockId: block?.id,
      blockName: block?.name,
      blockColor: block?.color,
      blockStepsSummary,
      reticleName: mask ? `${mask.layerCode} ${mask.name}` : undefined,
      activeVariantId: activeVar?.id,
      activeVariantName,
      variantDiffersFromBaseline,
      totalVariantCount,
      altVariants,
      blockStepLines,
      extraDescH,
      bondSourceLabel,
    });
  });

  return list;
}

export function buildFlowchartScene(options: FlowchartExportOptions): FlowchartScene {
  const substrates = options.substrates;
  const compareCfg = options.compareFlowVariants;
  const isComparingRoutes = Boolean(compareCfg && compareCfg.variants.length > 1);

  const substrateNameById = new Map<string, string>();
  substrates.forEach((s) => substrateNameById.set(s.id, s.name));
  if (compareCfg) {
    compareCfg.project.substrates.forEach((s) => {
      if (!substrateNameById.has(s.id)) substrateNameById.set(s.id, s.name);
    });
  }
  if (options.projectContext?.substratesById) {
    Object.values(options.projectContext.substratesById).forEach((s) => {
      if (!substrateNameById.has(s.id)) substrateNameById.set(s.id, s.name);
    });
  }

  let baseLanes: FlowchartLane[] = [];
  const bondLinks: BondLink[] = [];
  const matMap = new Map<string, Material>();

  if (isComparingRoutes && compareCfg) {
    const baselineFv = compareCfg.variants[0];
    baseLanes = compareCfg.variants.map((fv, idx) => {
      const fvProject = buildProjectWithFlowVariant(compareCfg.project, fv);
      const fvSub =
        fvProject.substrates.find((s) => s.id === compareCfg.substrateId) ||
        fvProject.substrates[0];
      const fvFlow = resolveFlowParameters(fvSub.flow);
      fvFlow.materials.forEach((m) => {
        if (!matMap.has(m.id)) matMap.set(m.id, m);
      });
      const fvContext = buildSimulationProjectContext(fvProject);
      const matchesLive = doesProjectMatchFlowVariant(compareCfg.project, fv);
      const isActive = compareCfg.project.activeFlowVariantId === fv.id && matchesLive;

      const stages = buildStagesForFlow(fvFlow, fvContext, substrateNameById, {
        includeSubstrate: options.includeSubstrate,
        bookmarkedOnly: options.bookmarkedOnly,
        blockLastStepOnly: options.blockLastStepOnly,
        hideBlockStepList: options.hideBlockStepList,
        thicknessUnit: options.thicknessUnit,
        includeAltVariants: false,
        baselineFlowVariant: idx > 0 ? baselineFv : undefined,
        fontScale: options.fontScale,
      });
      const enabledCount = fvFlow.steps.filter((s) => s.enabled).length;
      return {
        id: fv.id,
        kind: 'flow-variant',
        flowVariantId: fv.id,
        title: fv.name,
        badgeText: isActive ? 'ACTIVE' : matchesLive ? 'LIVE' : `ROUTE ${idx + 1}`,
        subBadgeText: `${enabledCount} step${enabledCount === 1 ? '' : 's'}`,
        color: fv.color || LANE_FALLBACK_COLORS[idx % LANE_FALLBACK_COLORS.length],
        isActive,
        flow: fvFlow,
        waferWidth: fvFlow.substrateWidth || 10000,
        stages,
        endLabel: `END · ${fv.name.toUpperCase()}`,
      };
    });
  } else {
    const isMultiSubstrate = substrates.length > 1;
    substrates.forEach((sub) => {
      sub.flow.materials.forEach((m) => {
        if (!matMap.has(m.id)) matMap.set(m.id, m);
      });
    });

    baseLanes = substrates.map((sub, idx) => {
      const resolvedFlow = resolveFlowParameters(sub.flow);
      const stages = buildStagesForFlow(resolvedFlow, options.projectContext, substrateNameById, {
        includeSubstrate: options.includeSubstrate,
        bookmarkedOnly: options.bookmarkedOnly,
        blockLastStepOnly: options.blockLastStepOnly,
        hideBlockStepList: options.hideBlockStepList,
        thicknessUnit: options.thicknessUnit,
        letterPrefix: isMultiSubstrate ? `W${idx + 1}·` : undefined,
        includeAltVariants: Boolean(options.includeAltVariants),
        fontScale: options.fontScale,
      });
      const enabledCount = resolvedFlow.steps.filter((s) => s.enabled).length;
      return {
        id: sub.id,
        kind: isMultiSubstrate ? 'substrate' : 'single',
        substrateId: sub.id,
        title: sub.name || resolvedFlow.title || `Wafer ${idx + 1}`,
        badgeText: isMultiSubstrate ? getSubstrateRoleLabel(sub.role).toUpperCase() : undefined,
        subBadgeText: isMultiSubstrate
          ? `${enabledCount} step${enabledCount === 1 ? '' : 's'}`
          : undefined,
        color: sub.color || LANE_FALLBACK_COLORS[idx % LANE_FALLBACK_COLORS.length],
        isActive: idx === 0,
        flow: resolvedFlow,
        waferWidth: resolvedFlow.substrateWidth || 10000,
        stages,
        endLabel: isMultiSubstrate
          ? `END · ${(sub.name || `Wafer ${idx + 1}`).toUpperCase()}`
          : 'END · FINAL STACK',
      };
    });

    if (isMultiSubstrate) {
      const laneIdxBySubId = new Map<string, number>();
      baseLanes.forEach((lane, idx) => {
        if (lane.substrateId) laneIdxBySubId.set(lane.substrateId, idx);
      });
      baseLanes.forEach((dstLane, dstLaneIdx) => {
        dstLane.stages.forEach((stage, dstStageIdx) => {
          if (
            stage.kind !== 'step' ||
            stage.step.type !== 'bonding' ||
            stage.step.bonding?.sourceType !== 'project-substrate' ||
            !stage.step.bonding.sourceSubstrateId
          ) {
            return;
          }
          const srcLaneIdx = laneIdxBySubId.get(stage.step.bonding.sourceSubstrateId);
          if (srcLaneIdx === undefined || srcLaneIdx === dstLaneIdx) return;
          const srcLane = baseLanes[srcLaneIdx];
          const srcStageIdx = resolveBondSourceStageIdx(
            srcLane,
            stage.step.bonding.sourceUpToStepId
          );
          if (srcStageIdx < 0) return;
          bondLinks.push({
            id: `bond_${dstLane.id}_${stage.key}_from_${srcLane.id}`,
            srcLaneIdx,
            srcStageIdx,
            dstLaneIdx,
            dstStageIdx,
            methodLabel: (stage.step.bonding.bondingMethod || 'fusion').toUpperCase(),
          });
        });
      });
    }
  }

  const isMultiLane = baseLanes.length > 1;
  const piecewiseMode =
    options.zScaleMode === 'auto-piecewise'
      ? 'auto'
      : options.zScaleMode === 'custom-piecewise'
      ? 'custom'
      : 'linear';

  const compareSharedBounds = (() => {
    if (!isComparingRoutes) return null;
    let minY = Infinity;
    let maxY = -Infinity;
    const allPolys: RenderedPolygon[] = [];
    const inspect = (mesh: CrossSectionMesh, polys: RenderedPolygon[]) => {
      if (Number.isFinite(mesh.minY) && mesh.minY < minY) minY = mesh.minY;
      if (Number.isFinite(mesh.maxY) && mesh.maxY > maxY) maxY = mesh.maxY;
      for (const poly of polys) {
        if (Number.isFinite(poly.yMin) && poly.yMin < minY) minY = poly.yMin;
        if (Number.isFinite(poly.yMax) && poly.yMax > maxY) maxY = poly.yMax;
        allPolys.push(poly);
      }
    };
    baseLanes.forEach((lane) => {
      lane.stages.forEach((st) => {
        inspect(st.mesh, st.polygons);
        st.altVariants.forEach((av) => inspect(av.mesh, av.polygons));
      });
    });
    if (!Number.isFinite(minY)) minY = 0;
    if (!Number.isFinite(maxY)) maxY = 3500;
    if (maxY - minY < 1000) maxY = minY + 1000;
    return {
      bounds: { minY, maxY, span: Math.max(1000, maxY - minY) },
      allPolys,
    };
  })();

  const laneZProfiles: LaneZProfile[] = baseLanes.map((lane) => {
    let minY = Infinity;
    let maxY = -Infinity;
    const allPolys: RenderedPolygon[] = [];
    if (compareSharedBounds) {
      minY = compareSharedBounds.bounds.minY;
      maxY = compareSharedBounds.bounds.maxY;
      allPolys.push(...compareSharedBounds.allPolys);
    } else {
      const inspect = (mesh: CrossSectionMesh, polys: RenderedPolygon[]) => {
        if (Number.isFinite(mesh.minY) && mesh.minY < minY) minY = mesh.minY;
        if (Number.isFinite(mesh.maxY) && mesh.maxY > maxY) maxY = mesh.maxY;
        for (const poly of polys) {
          if (Number.isFinite(poly.yMin) && poly.yMin < minY) minY = poly.yMin;
          if (Number.isFinite(poly.yMax) && poly.yMax > maxY) maxY = poly.yMax;
          allPolys.push(poly);
        }
      };
      lane.stages.forEach((st) => {
        inspect(st.mesh, st.polygons);
        st.altVariants.forEach((av) => inspect(av.mesh, av.polygons));
      });
      if (!Number.isFinite(minY)) minY = 0;
      if (!Number.isFinite(maxY)) maxY = 3500;
      if (maxY - minY < 1000) maxY = minY + 1000;
    }
    const bounds = { minY, maxY, span: Math.max(1000, maxY - minY) };
    const availPolyH = BASE_AVAIL_POLY_H;
    const fcFontScale = Math.max(0.7, Math.min(1.6, options.fontScale ?? 1));
    const subFontPx = +(8.8 * fcFontScale).toFixed(2);
    const titleFontPx = +(11 * fcFontScale).toFixed(2);
    const subLineH = Math.ceil(subFontPx * 1.24);
    const titleBaseY = Math.max(17, Math.min(24, Math.round(titleFontPx + 8)));
    const subBaseY = Math.min(
      Math.max(35, titleBaseY + Math.ceil(subFontPx * 1.18) + 2),
      45
    );
    const subAvailW = Math.max(120, CARD_W - PAD_X * 2 + 4);
    const maxSubChars = Math.max(8, Math.floor(subAvailW / Math.max(3.5, subFontPx * 0.61)));
    let maxSubLines = 0;
    const measureSub = (text: string) => {
      if (!text) return;
      const lines = wrapSvgTextLines(text, maxSubChars);
      if (lines.length > maxSubLines) maxSubLines = lines.length;
    };
    lane.stages.forEach((st) => {
      const isBlockCard = Boolean(options.blockLastStepOnly && st.blockName);
      if (isBlockCard) {
        const hasTrunkList = Boolean(st.blockStepLines && st.blockStepLines.length > 0);
        if (!hasTrunkList) {
          measureSub(st.blockStepsSummary || '');
        }
        st.altVariants.forEach((av) => {
          const hasVarList = Boolean(
            (av.blockStepLines && av.blockStepLines.length > 0) || hasTrunkList
          );
          if (!hasVarList) {
            measureSub(av.blockVariantSummary || st.blockStepsSummary || '');
          }
        });
      } else {
        measureSub(
          formatFlowchartStepSubtitle(
            st.step,
            options.thicknessUnit,
            substrateNameById,
            st.customSubtitle,
            st.reticleName
          )
        );
        st.altVariants.forEach((av) =>
          measureSub(
            formatFlowchartStepSubtitle(
              av.step,
              options.thicknessUnit,
              substrateNameById,
              undefined,
              av.reticleName
            )
          )
        );
      }
    });
    const headerH =
      maxSubLines > 0
        ? Math.max(CARD_HEADER_H, subBaseY + (maxSubLines - 1) * subLineH + 12)
        : CARD_HEADER_H;
    const cardH = headerH + availPolyH + PAD_Y;
    const sharedZTransform = computePiecewiseZTransform({
      mode: piecewiseMode,
      polygons: allPolys,
      rawMinY: bounds.minY,
      rawMaxY: bounds.maxY,
      waferWidth: lane.waferWidth || 10000,
      autoCompression: 0.72,
      customConfig: options.customZConfig,
    });
    return { bounds, availPolyH, headerH, cardH, sharedZTransform };
  });

  const lanes: FlowchartLane[] = baseLanes.map((lane, idx) => ({
    ...lane,
    cardH: laneZProfiles[idx]?.cardH,
  }));

  const defaultCardH = laneZProfiles[0]?.cardH ?? CARD_HEADER_H + BASE_AVAIL_POLY_H + PAD_Y;
  const layoutGeometry = computeFlowchartLayout(
    lanes,
    bondLinks,
    options.flowMode,
    defaultCardH,
    options.snakeCols
  );

  const mergedMaterials = Array.from(matMap.values());

  const usedMatIds = new Set<string>();
  let hasAltVariantNodes = false;
  lanes.forEach((lane) => {
    lane.stages.forEach((st) => {
      st.polygons.forEach((p) => usedMatIds.add(p.materialId));
      if (st.altVariants.length > 0) hasAltVariantNodes = true;
      st.altVariants.forEach((av) => {
        av.polygons.forEach((p) => usedMatIds.add(p.materialId));
      });
    });
  });
  const usedMaterials = Array.from(usedMatIds).map((id) =>
    getMaterialById(mergedMaterials, id)
  );

  const fontScaleForScene = Math.max(0.7, Math.min(1.6, options.fontScale ?? 1));
  const legendRows: Material[][] = [];
  if (options.showLegend && usedMaterials.length > 0) {
    const itemW = Math.round(165 * Math.max(1, fontScaleForScene * 0.96));
    const leadW = Math.round(150 * Math.max(1, fontScaleForScene));
    const usableW = Math.max(260, layoutGeometry.contentWidth - leadW);
    const itemsPerRow = Math.max(1, Math.floor(usableW / itemW));
    for (let i = 0; i < usedMaterials.length; i += itemsPerRow) {
      legendRows.push(usedMaterials.slice(i, i + itemsPerRow));
    }
  }
  const legendRowStep = Math.round(22 * Math.max(1, fontScaleForScene * 1.05));
  const legendH =
    legendRows.length > 0
      ? legendRows.length * legendRowStep + Math.round(34 * Math.max(1, fontScaleForScene * 0.88))
      : 0;

  return {
    lanes,
    bondLinks,
    laneZProfiles,
    layoutGeometry,
    mergedMaterials,
    legendRows,
    width: layoutGeometry.contentWidth,
    height: layoutGeometry.contentHeight + legendH,
    isMultiLane,
    hasAltVariantNodes,
  };
}

function wrapFlowchartLines(
  text: string,
  maxWidthPx: number,
  fontSizePx: number,
  charFactor: number,
  maxLines: number
): string[] {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const estCharW = Math.max(2.5, fontSizePx * charFactor);
  const maxChars = Math.max(5, Math.floor(maxWidthPx / estCharW));
  if (clean.length <= maxChars) return [clean];
  const words = clean.split(' ');
  const lines: string[] = [];
  let i = 0;
  while (i < words.length && lines.length < maxLines) {
    const isLast = lines.length === maxLines - 1;
    let line = words[i];
    i++;
    while (i < words.length && `${line} ${words[i]}`.length <= maxChars) {
      line = `${line} ${words[i]}`;
      i++;
    }
    if (isLast && i < words.length) {
      const rem = `${line} ${words.slice(i).join(' ')}`;
      line = rem.length > maxChars ? `${rem.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…` : rem;
      i = words.length;
    } else if (line.length > maxChars) {
      line = `${line.slice(0, Math.max(1, maxChars - 1))}…`;
    }
    lines.push(line);
  }
  return lines;
}

export function renderFlowchartSvg(
  options: FlowchartExportOptions
): { svg: string; width: number; height: number; scene: FlowchartScene } {
  const fontScale = Math.max(0.7, Math.min(1.6, options.fontScale ?? 1));
  const fszNum = (base: number) => +(base * fontScale).toFixed(2);
  const fsz = (base: number) => String(fszNum(base));
  const scene = buildFlowchartScene(options);
  const {
    lanes,
    laneZProfiles,
    layoutGeometry,
    mergedMaterials,
    legendRows,
    width,
    height,
  } = scene;
  const isPaper = options.theme === 'paper';

  const bgMain = isPaper ? '#ffffff' : '#090f1d';
  const trunkStroke = isPaper ? '#475569' : '#64748b';
  const branchStroke = isPaper ? '#7c3aed' : '#a78bfa';
  const rejoinStroke = isPaper ? '#64748b' : '#475569';
  const bondStroke = isPaper ? '#4f46e5' : '#818cf8';

  const substrateNameById = new Map<string, string>();
  options.substrates.forEach((s) => substrateNameById.set(s.id, s.name));
  options.compareFlowVariants?.project.substrates.forEach((s) => {
    if (!substrateNameById.has(s.id)) substrateNameById.set(s.id, s.name);
  });

  const uniqueHeights = new Set<number>();
  lanes.forEach((lane, lIdx) => {
    const cH = laneZProfiles[lIdx]?.cardH ?? 190;
    uniqueHeights.add(cH);
    lane.stages.forEach((st) => uniqueHeights.add(cH + st.extraDescH));
  });

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`
  );
  const patternDefsInner =
    options.renderMode === 'hatch'
      ? buildPatternDefsXml(mergedMaterials)
          .replace(/^<defs>/, '')
          .replace(/<\/defs>$/, '')
      : '';
  parts.push(`<defs>
    ${patternDefsInner}
    <marker id="fc-arrow-trunk" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto"><path d="M 0 1 L 7 4 L 0 7 Z" fill="${trunkStroke}" /></marker>
    <marker id="fc-arrow-branch" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto"><path d="M 0 1 L 7 4 L 0 7 Z" fill="${branchStroke}" /></marker>
    <marker id="fc-arrow-rejoin" markerWidth="7" markerHeight="7" refX="5" refY="3.5" orient="auto"><path d="M 0 1 L 6 3.5 L 0 6 Z" fill="${rejoinStroke}" /></marker>
    <marker id="fc-arrow-bond" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M 0 1 L 8 4.5 L 0 8 Z" fill="${bondStroke}" /></marker>
    ${Array.from(uniqueHeights)
      .map(
        (h) =>
          `<clipPath id="fc-card-clip-${h}"><rect x="0" y="0" width="${CARD_W}" height="${h}" rx="10" /></clipPath>`
      )
      .join('')}
  </defs>`);

  parts.push(
    `<rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="${bgMain}" />`
  );

  // Layer 0: Swimlanes (Multi-substrate or Flow Variant comparison)
  const pillScale = Math.max(1, fontScale);
  const lanePillH = Math.max(18, Math.ceil(fszNum(8.5) * 1.6));
  const laneHeaderH = Math.max(30, lanePillH + 10);
  for (const lb of layoutGeometry.laneBoxes) {
    const headerInnerW = Math.max(220, lb.width - 24);
    const badgeStr = lb.badgeText || '';
    const badgeW = badgeStr
      ? Math.min(175, Math.max(48, Math.ceil(badgeStr.length * 6 * pillScale + 14)))
      : 0;
    const subStr = lb.subBadgeText || '';
    const subW = subStr
      ? Math.min(155, Math.max(44, Math.ceil(subStr.length * 5.8 * pillScale + 14)))
      : 0;
    const rightPillsW = badgeW + (subW ? subW + (badgeW ? 5 : 0) : 0);
    const titleFont = fszNum(11);
    const displayLaneTitle =
      wrapFlowchartLines(
        lb.title,
        Math.max(80, headerInnerW - 28 - rightPillsW - 10),
        titleFont,
        0.58,
        1
      )[0] || '';
    const badgeX = lb.x + lb.width - 20 - badgeW;
    const subBadgeX = badgeX - (badgeW ? 5 : 0) - subW;
    const headerMidY = lb.y + 8 + laneHeaderH / 2;
    const pillY = headerMidY - lanePillH / 2;

    parts.push(`<g>
      <rect x="${lb.x}" y="${lb.y}" width="${lb.width}" height="${lb.height}" rx="16" fill="${escapeXml(lb.color)}" fill-opacity="${lb.isActive ? (isPaper ? '0.04' : '0.08') : isPaper ? '0.025' : '0.045'}" stroke="${escapeXml(lb.color)}" stroke-opacity="${lb.isActive ? '0.75' : '0.45'}" stroke-width="${lb.isActive ? '1.8' : '1.3'}"${lb.isActive ? '' : ' stroke-dasharray="6 4"'} />
      <rect x="${lb.x + 12}" y="${lb.y + 8}" width="${headerInnerW}" height="${laneHeaderH}" rx="8" fill="${isPaper ? '#ffffff' : '#0f172a'}" stroke="${escapeXml(lb.color)}" stroke-opacity="0.55" stroke-width="1" />
      <circle cx="${lb.x + 24}" cy="${headerMidY}" r="4.5" fill="${escapeXml(lb.color)}" />
      <text x="${lb.x + 35}" y="${(headerMidY + titleFont * 0.35).toFixed(1)}" fill="${isPaper ? '#0f172a' : '#f8fafc'}" font-size="${fsz(11)}" font-weight="700" font-family="system-ui, -apple-system, sans-serif">${escapeXml(displayLaneTitle)}</text>`);
    if (subStr) {
      const clippedSub =
        wrapFlowchartLines(subStr, Math.max(24, subW - 8), fszNum(8.5), 0.61, 1)[0] || subStr;
      parts.push(`<g transform="translate(${subBadgeX}, ${pillY})">
        <rect width="${subW}" height="${lanePillH}" rx="4" fill="${isPaper ? '#f1f5f9' : '#1e293b'}" />
        <text x="${subW / 2}" y="${(lanePillH / 2 + fszNum(8.5) * 0.34).toFixed(1)}" text-anchor="middle" fill="${isPaper ? '#475569' : '#cbd5e1'}" font-size="${fsz(8.5)}" font-weight="600" font-family="monospace">${escapeXml(clippedSub)}</text>
      </g>`);
    }
    if (badgeStr) {
      const clippedBadge =
        wrapFlowchartLines(badgeStr, Math.max(24, badgeW - 8), fszNum(8.5), 0.61, 1)[0] || badgeStr;
      parts.push(`<g transform="translate(${badgeX}, ${pillY})">
        <rect width="${badgeW}" height="${lanePillH}" rx="4" fill="${escapeXml(lb.color)}" fill-opacity="${isPaper ? '0.14' : '0.26'}" stroke="${escapeXml(lb.color)}" stroke-opacity="0.5" stroke-width="0.7" />
        <text x="${badgeW / 2}" y="${(lanePillH / 2 + fszNum(8.5) * 0.34).toFixed(1)}" text-anchor="middle" fill="${escapeXml(lb.color)}" font-size="${fsz(8.5)}" font-weight="700" font-family="monospace">${escapeXml(clippedBadge)}</text>
      </g>`);
    }
    parts.push(`</g>`);
  }

  // Layer 1: Process Block / Module boxes
  if (!options.blockLastStepOnly) {
    const blkFont = fszNum(9.5);
    const blkH = Math.max(18, Math.ceil(blkFont * 1.65));
    for (const box of layoutGeometry.blockBoxes) {
      const labelW = Math.min(box.width - 24, Math.max(120, Math.ceil(box.name.length * blkFont * 0.62 + 24)));
      const labelText =
        wrapFlowchartLines(box.name, Math.max(40, labelW - 18), blkFont, 0.58, 1)[0] || '';
      parts.push(`<g>
        <rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="14" fill="${escapeXml(box.color)}" fill-opacity="${isPaper ? '0.04' : '0.06'}" stroke="${escapeXml(box.color)}" stroke-opacity="0.5" stroke-width="1.2" stroke-dasharray="6 4" />
        <rect x="${box.x + 12}" y="${box.y - blkH / 2}" width="${labelW}" height="${blkH}" rx="5" fill="${isPaper ? '#ffffff' : '#0f172a'}" stroke="${escapeXml(box.color)}" stroke-width="1" />
        <text x="${box.x + 20}" y="${(box.y + blkFont * 0.34).toFixed(1)}" fill="${isPaper ? '#1e293b' : '#e2e8f0'}" font-size="${fsz(9.5)}" font-weight="700" font-family="system-ui, -apple-system, sans-serif">${escapeXml(labelText)}</text>
      </g>`);
    }
  }

  // Layer 2: Connectors
  for (const conn of layoutGeometry.connectors) {
    if (conn.kind === 'trunk') {
      parts.push(
        `<path d="${conn.d}" fill="none" stroke="${trunkStroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" marker-end="url(#fc-arrow-trunk)" />`
      );
    } else if (conn.kind === 'branch') {
      parts.push(
        `<path d="${conn.d}" fill="none" stroke="${branchStroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" marker-end="url(#fc-arrow-branch)" />`
      );
    } else {
      parts.push(
        `<path d="${conn.d}" fill="none" stroke="${rejoinStroke}" stroke-width="1.3" stroke-dasharray="4 3" stroke-linecap="round" stroke-linejoin="round" marker-end="url(#fc-arrow-rejoin)" />`
      );
    }
  }

  // Layer 2B: Cross-substrate Bonding Connectors
  const bondFont = fszNum(8);
  const bondPillH = Math.max(18, Math.ceil(bondFont * 1.75));
  for (const bc of layoutGeometry.bondConnectors) {
    const pillW = Math.max(78, Math.ceil(bc.label.length * bondFont * 0.64 + 16));
    parts.push(`<g>
      <path d="${bc.d}" fill="none" stroke="${bondStroke}" stroke-width="2.1" stroke-dasharray="6 3" stroke-linecap="round" stroke-linejoin="round" marker-end="url(#fc-arrow-bond)" />
      <g transform="translate(${bc.labelX - pillW / 2}, ${bc.labelY - bondPillH / 2})">
        <rect width="${pillW}" height="${bondPillH}" rx="${bondPillH / 2}" fill="${isPaper ? '#eef2ff' : '#1e1b4b'}" stroke="${bondStroke}" stroke-width="1" />
        <text x="${pillW / 2}" y="${(bondPillH / 2 + bondFont * 0.34).toFixed(1)}" text-anchor="middle" fill="${isPaper ? '#4338ca' : '#c7d2fe'}" font-size="${fsz(8)}" font-weight="700" font-family="monospace">${escapeXml(bc.label)}</text>
      </g>
    </g>`);
  }

  // Layer 3: Variant Branch Decision Diamonds
  for (const dm of layoutGeometry.diamonds) {
    parts.push(`<g transform="translate(${dm.cx}, ${dm.cy})">
      <path d="M 0 -13 L 15 0 L 0 13 L -15 0 Z" fill="${isPaper ? '#f5f3ff' : '#1e1b4b'}" stroke="${branchStroke}" stroke-width="1.6" />
      <text x="0" y="3.5" text-anchor="middle" fill="${isPaper ? '#5b21b6' : '#ddd6fe'}" font-size="${fsz(8.5)}" font-weight="700" font-family="monospace">${dm.count}×</text>
      <text x="-21" y="3.5" text-anchor="end" fill="${isPaper ? '#6d28d9' : '#c4b5fd'}" font-size="${fsz(8.5)}" font-weight="600" font-family="monospace">BRANCH</text>
    </g>`);
  }

  // Layer 4: Step & Variant Cards
  const piecewiseMode =
    options.zScaleMode === 'auto-piecewise'
      ? 'auto'
      : options.zScaleMode === 'custom-piecewise'
      ? 'custom'
      : 'linear';

  for (const node of layoutGeometry.nodes) {
    const lane = lanes[node.laneIdx];
    const laneProfile = laneZProfiles[node.laneIdx];
    if (!lane || !laneProfile) continue;
    const stage = lane.stages[node.stageIdx];
    if (!stage) continue;

    const isAltVariant = node.variantIdx >= 0;
    const altVar = isAltVariant ? stage.altVariants[node.variantIdx] : null;
    const laneCardH = laneProfile.cardH;
    const laneAvailPolyH = laneProfile.availPolyH;
    const renderStep = altVar ? altVar.step : stage.step;
    const renderMesh = altVar ? altVar.mesh : stage.mesh;
    const renderPolygons = altVar ? altVar.polygons : stage.polygons;
    const renderReticle = altVar ? altVar.reticleName : stage.reticleName;
    const variantLabel = altVar ? altVar.variantName : stage.activeVariantName;
    const hasStepVariants = stage.totalVariantCount > 1;
    const isBlockCard = Boolean(options.blockLastStepOnly && stage.blockName);

    const accentColor =
      stage.kind === 'substrate'
        ? STEP_ACCENT_COLORS.substrate
        : isAltVariant
        ? branchStroke
        : stage.variantDiffersFromBaseline
        ? lane.color
        : isBlockCard && stage.blockColor
        ? stage.blockColor
        : STEP_ACCENT_COLORS[renderStep.type] || '#0284c7';

    const cardBg = isAltVariant
      ? isPaper
        ? '#faf5ff'
        : '#141028'
      : isPaper
      ? '#fafafa'
      : '#0f172a';
    const cardBorder = isAltVariant
      ? branchStroke
      : stage.variantDiffersFromBaseline
      ? lane.color
      : renderStep.bookmarked
      ? '#f59e0b'
      : stage.kind === 'substrate'
      ? '#10b981'
      : isPaper
      ? '#cbd5e1'
      : '#1e293b';

    const stageWaferW = stage.waferWidth || 10000;
    const scaleX = (CARD_W - PAD_X * 2) / stageWaferW;
    let cardMinY = laneProfile.bounds.minY;
    let cardMaxY = laneProfile.bounds.maxY;
    if (!options.sharedScale) {
      let sMinY = Number.isFinite(renderMesh.minY) ? renderMesh.minY : Infinity;
      let sMaxY = Number.isFinite(renderMesh.maxY) ? renderMesh.maxY : -Infinity;
      for (const poly of renderPolygons) {
        if (Number.isFinite(poly.yMin) && poly.yMin < sMinY) sMinY = poly.yMin;
        if (Number.isFinite(poly.yMax) && poly.yMax > sMaxY) sMaxY = poly.yMax;
      }
      if (!Number.isFinite(sMinY)) sMinY = 0;
      if (!Number.isFinite(sMaxY)) sMaxY = 3000;
      if (sMaxY - sMinY < 300) sMaxY = sMinY + 300;
      cardMinY = sMinY;
      cardMaxY = sMaxY;
    }
    const cardSpanY = Math.max(100, cardMaxY - cardMinY);
    const scaleY = laneAvailPolyH / cardSpanY;

    const cardZTransform = options.sharedScale
      ? laneProfile.sharedZTransform
      : piecewiseMode === 'linear'
      ? null
      : computePiecewiseZTransform({
          mode: piecewiseMode,
          polygons: renderPolygons,
          rawMinY: cardMinY,
          rawMaxY: cardMaxY,
          waferWidth: stageWaferW,
          autoCompression: 0.72,
          customConfig: options.customZConfig,
        });

    const polysToRender =
      cardZTransform && cardZTransform.isActive && cardZTransform.breakpoints.length > 0
        ? renderPolygons.map((poly) => ({
            ...poly,
            points: subdividePolygonAtBreakpoints(poly.points, cardZTransform.breakpoints),
          }))
        : renderPolygons;

    const toScreenLocal = (x: number, y: number) => {
      const visY = cardZTransform && cardZTransform.isActive ? cardZTransform.mapY(y) : y;
      return {
        x: PAD_X + x * scaleX,
        y: laneCardH - PAD_Y - (visY - cardMinY) * scaleY,
      };
    };

    const badgeText = isAltVariant
      ? `ALT · ${variantLabel}`
      : stage.kind === 'substrate'
      ? 'START'
      : hasStepVariants && variantLabel
      ? stage.variantDiffersFromBaseline
        ? `Δ · ${variantLabel}`
        : `ACTIVE · ${variantLabel}`
      : isBlockCard
      ? ''
      : stage.bondSourceLabel
      ? 'BOND ←'
      : renderStep.type.toUpperCase();
    const showBadge = badgeText.length > 0;
    const badgeFill = isAltVariant
      ? isPaper
        ? '#ede9fe'
        : '#2e1065'
      : stage.kind === 'substrate'
      ? isPaper
        ? '#d1fae5'
        : '#064e3b'
      : stage.variantDiffersFromBaseline
      ? isPaper
        ? '#f5f3ff'
        : '#2e1065'
      : hasStepVariants
      ? isPaper
        ? '#e0f2fe'
        : '#0c4a6e'
      : stage.bondSourceLabel
      ? isPaper
        ? '#eef2ff'
        : '#1e1b4b'
      : isPaper
      ? '#f1f5f9'
      : '#1e293b';
    const badgeTextFill = isAltVariant
      ? isPaper
        ? '#6d28d9'
        : '#ddd6fe'
      : stage.kind === 'substrate'
      ? isPaper
        ? '#047857'
        : '#6ee7b7'
      : stage.variantDiffersFromBaseline
      ? lane.color
      : hasStepVariants
      ? isPaper
        ? '#0369a1'
        : '#7dd3fc'
      : stage.bondSourceLabel
      ? isPaper
        ? '#4338ca'
        : '#a5b4fc'
      : isPaper
      ? '#475569'
      : '#94a3b8';
    const badgeFont = fszNum(8.5);
    const badgeH = Math.max(16, Math.ceil(badgeFont * 1.65));
    const badgeWidth = showBadge
      ? Math.min(Math.floor(CARD_W * 0.44), Math.max(52, Math.ceil(badgeText.length * badgeFont * 0.62 + 14)))
      : 0;
    const clippedBadge = showBadge
      ? wrapFlowchartLines(badgeText, Math.max(26, badgeWidth - 10), badgeFont, 0.61, 1)[0] || badgeText
      : '';
    const titleFont = fszNum(11);
    const subFont = fszNum(8.8);
    const cardTitleLabel =
      isBlockCard && stage.blockName ? stage.blockName : renderStep.title;
    const rawTitle = `${stage.letter} ${cardTitleLabel}`;
    const titleAvailW = Math.max(80, CARD_W - badgeWidth - PAD_X - (showBadge ? 18 : 6));
    const displayTitle =
      wrapFlowchartLines(rawTitle, titleAvailW, titleFont, 0.57, 1)[0] || rawTitle;

    const blockStepLines = isAltVariant
      ? altVar?.blockStepLines ?? stage.blockStepLines
      : stage.blockStepLines;
    const hideRedundantBlockSub = Boolean(isBlockCard && blockStepLines && blockStepLines.length > 0);
    const subtitleText = hideRedundantBlockSub
      ? ''
      : isBlockCard
      ? isAltVariant && altVar?.blockVariantSummary
        ? altVar.blockVariantSummary
        : stage.blockStepsSummary || ''
      : formatFlowchartStepSubtitle(
          renderStep,
          options.thicknessUnit,
          substrateNameById,
          isAltVariant ? undefined : stage.customSubtitle,
          renderReticle
        );
    const subAvailW = Math.max(120, CARD_W - PAD_X * 2 + 4);
    const maxSubChars = Math.max(8, Math.floor(subAvailW / Math.max(3.5, subFont * 0.61)));
    const subLines = subtitleText ? wrapSvgTextLines(subtitleText, maxSubChars) : [];
    const subLineH = Math.ceil(subFont * 1.24);
    const nodeH = laneCardH + stage.extraDescH;
    const titleBaseY = Math.max(17, Math.min(24, Math.round(titleFont + 8)));
    const subBaseY = Math.min(
      Math.max(35, titleBaseY + Math.ceil(subFont * 1.18) + 2),
      45
    );
    parts.push(`<g transform="translate(${node.x}, ${node.y})">
      <rect width="${CARD_W}" height="${nodeH}" rx="10" fill="${cardBg}" stroke="${escapeXml(cardBorder)}" stroke-width="${
      isAltVariant || renderStep.bookmarked || stage.kind === 'substrate' || stage.variantDiffersFromBaseline
        ? '1.6'
        : '1.2'
    }"${isAltVariant ? ' stroke-dasharray="5 3"' : ''} />
      <g clip-path="url(#fc-card-clip-${nodeH})">
        <rect x="0" y="0" width="5" height="${nodeH}" fill="${escapeXml(accentColor)}" />`);

    if (showBadge) {
      const badgeStroke = isAltVariant
        ? branchStroke
        : stage.variantDiffersFromBaseline
        ? lane.color
        : 'none';
      const badgeY = Math.max(6, Math.round(titleBaseY - badgeH * 0.72));
      parts.push(`<rect x="${CARD_W - badgeWidth - 10}" y="${badgeY}" width="${badgeWidth}" height="${badgeH}" rx="4" fill="${badgeFill}" stroke="${escapeXml(badgeStroke)}" stroke-width="0.6" />
        <text x="${CARD_W - 10 - badgeWidth / 2}" y="${(badgeY + badgeH / 2 + badgeFont * 0.34).toFixed(1)}" text-anchor="middle" fill="${escapeXml(badgeTextFill)}" font-size="${fsz(8.5)}" font-weight="700" font-family="monospace">${escapeXml(clippedBadge)}</text>`);
    }

    parts.push(
      `<text x="${PAD_X - 4}" y="${titleBaseY}" fill="${isPaper ? '#0f172a' : '#f8fafc'}" font-size="${fsz(11)}" font-weight="700" font-family="system-ui, -apple-system, sans-serif">${escapeXml(displayTitle)}</text>`
    );
    if (subLines.length > 0) {
      const subTspans = subLines
        .map(
          (ln, li) =>
            `<tspan x="${PAD_X - 4}" y="${subBaseY + li * subLineH}">${escapeXml(ln)}</tspan>`
        )
        .join('');
      parts.push(
        `<text fill="${isPaper ? '#64748b' : '#94a3b8'}" font-size="${fsz(8.8)}" font-family="monospace">${subTspans}</text>`
      );
    }

    for (const poly of polysToRender) {
      if (poly.points.length < 3) continue;
      const mat = getMaterialById(mergedMaterials, poly.materialId);
      const first = toScreenLocal(poly.points[0].x, poly.points[0].y);
      let d = `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
      for (let pi = 1; pi < poly.points.length; pi++) {
        const pt = toScreenLocal(poly.points[pi].x, poly.points[pi].y);
        d += ` L ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
      }
      d += ' Z';
      const fill =
        options.renderMode === 'hatch'
          ? `url(#mat-fill-${escapeXml(mat.id)})`
          : escapeXml(mat.color || '#64748b');
      const stroke = options.showOutlines
        ? isPaper
          ? '#0f172a'
          : mat.strokeColor || '#1e293b'
        : 'none';
      parts.push(
        `<path d="${d}" fill="${fill}" stroke="${escapeXml(stroke)}" stroke-width="${
          options.showOutlines ? '1.1' : '0'
        }" />`
      );
    }

    if (blockStepLines && blockStepLines.length > 0) {
      parts.push(
        `<line x1="${PAD_X - 4}" y1="${laneCardH - 4}" x2="${CARD_W - PAD_X + 4}" y2="${laneCardH - 4}" stroke="${isPaper ? '#e2e8f0' : '#1e293b'}" stroke-width="1" />`
      );
      const blkFontNum = fszNum(8.5);
      const lnStep = Math.max(12, Math.ceil(blkFontNum * 1.32));
      const topPad = Math.max(12, Math.ceil(blkFontNum + 4));
      for (let lIdx = 0; lIdx < blockStepLines.length; lIdx++) {
        const ln = blockStepLines[lIdx];
        const isIndented = ln.kind === 'spec' || ln.kind === 'note';
        const ly = laneCardH + topPad + lIdx * lnStep;
        const fill =
          ln.kind === 'header'
            ? stage.blockColor || accentColor
            : ln.kind === 'step'
            ? isPaper
              ? '#0f172a'
              : '#e2e8f0'
            : ln.kind === 'note'
            ? isPaper
              ? '#0369a1'
              : '#7dd3fc'
            : isPaper
            ? '#64748b'
            : '#94a3b8';
        parts.push(
          `<text x="${isIndented ? PAD_X + 6 : PAD_X - 2}" y="${ly}" fill="${escapeXml(fill)}" font-size="${fsz(ln.kind === 'header' ? 8.2 : 8.5)}" font-weight="${ln.kind === 'header' ? '700' : ln.kind === 'step' ? '600' : '400'}"${ln.kind === 'note' ? ' font-style="italic"' : ''} font-family="monospace">${escapeXml(ln.text)}</text>`
        );
      }
    }

    parts.push(`</g></g>`);
  }

  // Layer 5: End Badges
  const ebFont = fszNum(9.5);
  for (const eb of layoutGeometry.endBadges) {
    const ebW = Math.max(eb.width, Math.ceil(Math.min(eb.label.length, 28) * ebFont * 0.62 + 24));
    const ebH = Math.max(eb.height, Math.ceil(ebFont * 1.9));
    const label =
      wrapFlowchartLines(eb.label, Math.max(60, ebW - 18), ebFont, 0.61, 1)[0] || eb.label;
    parts.push(`<g transform="translate(${eb.x}, ${eb.y})">
      <rect width="${ebW}" height="${ebH}" rx="${ebH / 2}" fill="${isPaper ? '#ecfdf5' : '#064e3b'}" stroke="#10b981" stroke-width="1.4" />
      <text x="${ebW / 2}" y="${(ebH / 2 + ebFont * 0.34).toFixed(1)}" text-anchor="middle" fill="${isPaper ? '#047857' : '#a7f3d0'}" font-size="${fsz(9.5)}" font-weight="700" font-family="monospace">${escapeXml(label)}</text>
    </g>`);
  }

  // Layer 6: Materials Legend
  if (options.showLegend && legendRows.length > 0) {
    const legLeadX = Math.round(124 * Math.max(1, fontScale));
    const legItemW = Math.round(165 * Math.max(1, fontScale * 0.96));
    const legRowStep = Math.round(22 * Math.max(1, fontScale * 1.05));
    const legFont = fszNum(10);
    parts.push(`<g transform="translate(24, ${layoutGeometry.contentHeight + 12})">`);
    parts.push(
      `<text x="0" y="${Math.round(fszNum(11) + 1)}" fill="${isPaper ? '#334155' : '#94a3b8'}" font-size="${fsz(11)}" font-weight="700" font-family="system-ui, -apple-system, sans-serif">Materials Legend:</text>`
    );
    legendRows.forEach((rowMats, rIdx) => {
      rowMats.forEach((mat, cIdx) => {
        const fill =
          options.renderMode === 'hatch'
            ? `url(#mat-fill-${escapeXml(mat.id)})`
            : escapeXml(mat.color || '#64748b');
        const matLabel = getMaterialLegendLabel(mat, options.legendFormulaOnly);
        const label =
          wrapFlowchartLines(matLabel, Math.max(50, legItemW - 28), legFont, 0.56, 1)[0] ||
          matLabel;
        parts.push(`<g transform="translate(${legLeadX + cIdx * legItemW}, ${rIdx * legRowStep})">
          <rect width="14" height="14" rx="2" fill="${fill}" stroke="${isPaper ? '#334155' : '#64748b'}" stroke-width="1" />
          <text x="20" y="${Math.round(Math.max(11, legFont * 0.95 + 1))}" fill="${isPaper ? '#0f172a' : '#e2e8f0'}" font-size="${fsz(10)}" font-family="system-ui, -apple-system, sans-serif">${escapeXml(label)}</text>
        </g>`);
      });
    });
    parts.push(`</g>`);
  }

  parts.push('</svg>');
  return { svg: parts.join(''), width, height, scene };
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = (hex || '#64748b').replace('#', '').trim();
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) || 0,
      parseInt(clean[1] + clean[1], 16) || 0,
      parseInt(clean[2] + clean[2], 16) || 0,
    ];
  }
  if (clean.length >= 6) {
    return [
      parseInt(clean.slice(0, 2), 16) || 0,
      parseInt(clean.slice(2, 4), 16) || 0,
      parseInt(clean.slice(4, 6), 16) || 0,
    ];
  }
  return [100, 116, 139];
}

function parsePolylinePath(d: string): Array<[number, number]> {
  const tokens = d.replace(/[ML]/g, ' ').trim().split(/[\s,]+/);
  const pts: Array<[number, number]> = [];
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    const x = parseFloat(tokens[i]);
    const y = parseFloat(tokens[i + 1]);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      pts.push([x, y]);
    }
  }
  return pts;
}

export function drawFlowchartToPdf(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  doc: any,
  scene: FlowchartScene,
  options: FlowchartExportOptions,
  rx: number,
  ry: number,
  rw: number,
  rh: number
): void {
  const { lanes, laneZProfiles, layoutGeometry, mergedMaterials, legendRows, width, height } = scene;
  const isPaper = options.theme === 'paper';
  const branchStrokeHex = isPaper ? '#7c3aed' : '#a78bfa';
  const scale = Math.min(rw / Math.max(1, width), rh / Math.max(1, height));
  const ox = rx + (rw - width * scale) / 2;
  const oy = ry + (rh - height * scale) / 2;

  const px = (vx: number) => ox + vx * scale;
  const py = (vy: number) => oy + vy * scale;
  const ps = (v: number) => v * scale;

  const fontScale = Math.max(0.7, Math.min(1.6, options.fontScale ?? 1));
  const ptFont = (svgPx: number) =>
    Math.max(3.2, Math.min(18, svgPx * fontScale * scale * 72 * 0.88));

  const substrateNameById = new Map<string, string>();
  options.substrates.forEach((s) => substrateNameById.set(s.id, s.name));
  options.compareFlowVariants?.project.substrates.forEach((s) => {
    if (!substrateNameById.has(s.id)) substrateNameById.set(s.id, s.name);
  });

  doc.setFillColor(...hexToRgb(isPaper ? '#ffffff' : '#090f1d'));
  doc.setDrawColor(...hexToRgb(isPaper ? '#e2e8f0' : '#1e293b'));
  doc.setLineWidth(0.008);
  doc.roundedRect(ox, oy, ps(width), ps(height), 0.06, 0.06, 'FD');

  // Layer 0: Swimlanes
  for (const lb of layoutGeometry.laneBoxes) {
    const laneRgb = hexToRgb(lb.color);
    const tintRgb: [number, number, number] = isPaper
      ? [
          Math.round(255 * 0.94 + laneRgb[0] * 0.06),
          Math.round(255 * 0.94 + laneRgb[1] * 0.06),
          Math.round(255 * 0.94 + laneRgb[2] * 0.06),
        ]
      : [
          Math.round(15 * 0.9 + laneRgb[0] * 0.1),
          Math.round(23 * 0.9 + laneRgb[1] * 0.1),
          Math.round(42 * 0.9 + laneRgb[2] * 0.1),
        ];
    doc.setFillColor(...tintRgb);
    doc.setDrawColor(...laneRgb);
    doc.setLineWidth(Math.max(0.006, ps(1.4)));
    doc.roundedRect(px(lb.x), py(lb.y), ps(lb.width), ps(lb.height), ps(14), ps(14), 'FD');

    const headerInnerW = Math.max(220, lb.width - 24);
    doc.setFillColor(...hexToRgb(isPaper ? '#ffffff' : '#0f172a'));
    doc.setLineWidth(Math.max(0.004, ps(0.9)));
    doc.roundedRect(px(lb.x + 12), py(lb.y + 8), ps(headerInnerW), ps(30), ps(8), ps(8), 'FD');
    doc.setFillColor(...laneRgb);
    doc.circle(px(lb.x + 24), py(lb.y + 23), ps(4.2), 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(ptFont(11));
    doc.setTextColor(...hexToRgb(isPaper ? '#0f172a' : '#f8fafc'));
    drawPdfText(doc, lb.title.slice(0, 42), px(lb.x + 35), py(lb.y + 26.5));

    if (lb.badgeText) {
      const badgeW = Math.min(130, Math.max(48, lb.badgeText.length * 6 + 14));
      const bx = lb.x + lb.width - 20 - badgeW;
      doc.setFillColor(...tintRgb);
      doc.setDrawColor(...laneRgb);
      doc.setLineWidth(Math.max(0.003, ps(0.7)));
      doc.roundedRect(px(bx), py(lb.y + 14), ps(badgeW), ps(18), ps(4), ps(4), 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(ptFont(8));
      doc.setTextColor(...laneRgb);
      drawPdfText(doc, lb.badgeText.slice(0, 18), px(bx + badgeW / 2), py(lb.y + 25.5), {
        align: 'center',
      });
    }
  }

  // Layer 1: Process Blocks
  if (!options.blockLastStepOnly) {
    for (const box of layoutGeometry.blockBoxes) {
      doc.setDrawColor(...hexToRgb(box.color));
      doc.setLineWidth(Math.max(0.004, ps(1.1)));
      doc.roundedRect(px(box.x), py(box.y), ps(box.width), ps(box.height), ps(12), ps(12), 'S');

      const labelW = Math.min(box.width - 24, Math.max(120, box.name.length * 6.5 * Math.max(1, fontScale) + 24));
      doc.setFillColor(...hexToRgb(isPaper ? '#ffffff' : '#0f172a'));
      doc.roundedRect(px(box.x + 12), py(box.y - 9), ps(labelW), ps(18), ps(5), ps(5), 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(ptFont(9));
      doc.setTextColor(...hexToRgb(isPaper ? '#1e293b' : '#e2e8f0'));
      const fittedBoxName = splitPdfTextToSize(doc, box.name, Math.max(0.2, ps(labelW - 14)))[0] || '';
      drawPdfText(doc, fittedBoxName, px(box.x + 18), py(box.y + 3));
    }
  }

  const drawPolyline = (pts: Array<[number, number]>, colorHex: string, widthPx: number) => {
    if (pts.length < 2) return;
    const rgb = hexToRgb(colorHex);
    doc.setDrawColor(...rgb);
    doc.setFillColor(...rgb);
    doc.setLineWidth(Math.max(0.005, ps(widthPx)));
    for (let i = 1; i < pts.length; i++) {
      doc.line(px(pts[i - 1][0]), py(pts[i - 1][1]), px(pts[i][0]), py(pts[i][1]));
    }
    const [x1, y1] = pts[pts.length - 2];
    const [x2, y2] = pts[pts.length - 1];
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const len = 7;
    const spread = 0.5;
    const tipX = px(x2);
    const tipY = py(y2);
    const leftX = px(x2 - len * Math.cos(angle - spread));
    const leftY = py(y2 - len * Math.sin(angle - spread));
    const rightX = px(x2 - len * Math.cos(angle + spread));
    const rightY = py(y2 - len * Math.sin(angle + spread));
    doc.lines(
      [
        [leftX - tipX, leftY - tipY],
        [rightX - leftX, rightY - leftY],
      ],
      tipX,
      tipY,
      [1, 1],
      'F',
      true
    );
  };

  for (const conn of layoutGeometry.connectors) {
    const col =
      conn.kind === 'branch'
        ? branchStrokeHex
        : isPaper
        ? '#475569'
        : '#64748b';
    drawPolyline(parsePolylinePath(conn.d), col, conn.kind === 'trunk' ? 1.8 : 1.4);
  }

  for (const bc of layoutGeometry.bondConnectors) {
    const bondCol = isPaper ? '#4f46e5' : '#818cf8';
    drawPolyline(parsePolylinePath(bc.d), bondCol, 2.0);
    const pillW = Math.max(78, bc.label.length * 5.6 * Math.max(1, fontScale) + 14);
    doc.setFillColor(...hexToRgb(isPaper ? '#eef2ff' : '#1e1b4b'));
    doc.setDrawColor(...hexToRgb(bondCol));
    doc.setLineWidth(Math.max(0.004, ps(1)));
    doc.roundedRect(
      px(bc.labelX - pillW / 2),
      py(bc.labelY - 9),
      ps(pillW),
      ps(18),
      ps(8),
      ps(8),
      'FD'
    );
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(ptFont(8));
    doc.setTextColor(...hexToRgb(isPaper ? '#4338ca' : '#c7d2fe'));
    drawPdfText(doc, bc.label, px(bc.labelX), py(bc.labelY + 2.5), { align: 'center' });
  }

  // Layer 3: Variant Branch Decision Diamonds
  for (const dm of layoutGeometry.diamonds) {
    const topX = px(dm.cx);
    const topY = py(dm.cy - 13);
    const rX = px(dm.cx + 15);
    const rY = py(dm.cy);
    const bX = px(dm.cx);
    const bY = py(dm.cy + 13);
    const lX = px(dm.cx - 15);
    const lY = py(dm.cy);
    doc.setFillColor(...hexToRgb(isPaper ? '#f5f3ff' : '#1e1b4b'));
    doc.setDrawColor(...hexToRgb(branchStrokeHex));
    doc.setLineWidth(Math.max(0.004, ps(1.4)));
    doc.lines(
      [
        [rX - topX, rY - topY],
        [bX - rX, bY - rY],
        [lX - bX, lY - bY],
      ],
      topX,
      topY,
      [1, 1],
      'FD',
      true
    );
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(ptFont(8));
    doc.setTextColor(...hexToRgb(isPaper ? '#5b21b6' : '#ddd6fe'));
    doc.text(`${dm.count}x`, px(dm.cx), py(dm.cy + 2.8), { align: 'center' });
  }

  // Layer 4: Step & Variant Cards
  const piecewiseMode =
    options.zScaleMode === 'auto-piecewise'
      ? 'auto'
      : options.zScaleMode === 'custom-piecewise'
      ? 'custom'
      : 'linear';

  for (const node of layoutGeometry.nodes) {
    const lane = lanes[node.laneIdx];
    const laneProfile = laneZProfiles[node.laneIdx];
    if (!lane || !laneProfile) continue;
    const stage = lane.stages[node.stageIdx];
    if (!stage) continue;

    const isAltVariant = node.variantIdx >= 0;
    const altVar = isAltVariant ? stage.altVariants[node.variantIdx] : null;
    const laneCardH = laneProfile.cardH;
    const laneAvailPolyH = laneProfile.availPolyH;
    const renderStep = altVar ? altVar.step : stage.step;
    const renderMesh = altVar ? altVar.mesh : stage.mesh;
    const renderPolygons = altVar ? altVar.polygons : stage.polygons;
    const renderReticle = altVar ? altVar.reticleName : stage.reticleName;
    const variantLabel = altVar ? altVar.variantName : stage.activeVariantName;
    const hasStepVariants = stage.totalVariantCount > 1;
    const isBlockCard = Boolean(options.blockLastStepOnly && stage.blockName);
    const nodeH = laneCardH + stage.extraDescH;

    const accentColor =
      stage.kind === 'substrate'
        ? STEP_ACCENT_COLORS.substrate
        : isAltVariant
        ? branchStrokeHex
        : stage.variantDiffersFromBaseline
        ? lane.color
        : isBlockCard && stage.blockColor
        ? stage.blockColor
        : STEP_ACCENT_COLORS[renderStep.type] || '#0284c7';

    const cardBg = isAltVariant
      ? isPaper
        ? '#faf5ff'
        : '#141028'
      : isPaper
      ? '#fafafa'
      : '#0f172a';
    const cardBorder = isAltVariant
      ? branchStrokeHex
      : stage.variantDiffersFromBaseline
      ? lane.color
      : renderStep.bookmarked
      ? '#f59e0b'
      : stage.kind === 'substrate'
      ? '#10b981'
      : isPaper
      ? '#cbd5e1'
      : '#1e293b';

    doc.setFillColor(...hexToRgb(cardBg));
    doc.setDrawColor(...hexToRgb(cardBorder));
    doc.setLineWidth(Math.max(0.004, ps(isAltVariant ? 1.5 : 1.2)));
    doc.roundedRect(px(node.x), py(node.y), ps(CARD_W), ps(nodeH), ps(8), ps(8), 'FD');

    doc.setFillColor(...hexToRgb(accentColor));
    doc.rect(px(node.x), py(node.y + 4), ps(4.5), ps(Math.max(4, nodeH - 8)), 'F');

    const badgeText = isAltVariant
      ? `ALT · ${variantLabel}`
      : hasStepVariants && variantLabel
      ? stage.variantDiffersFromBaseline
        ? `Δ · ${variantLabel}`
        : `ACTIVE · ${variantLabel}`
      : '';
    let pdfBadgeW = 0;
    if (badgeText) {
      pdfBadgeW = Math.min(CARD_W * 0.44, Math.max(52, badgeText.length * 5.8 * Math.max(1, fontScale) + 14));
      const bx = node.x + CARD_W - pdfBadgeW - 10;
      const bFill = isAltVariant
        ? isPaper
          ? '#ede9fe'
          : '#2e1065'
        : stage.variantDiffersFromBaseline
        ? isPaper
          ? '#f5f3ff'
          : '#2e1065'
        : isPaper
        ? '#e0f2fe'
        : '#0c4a6e';
      const bText = isAltVariant
        ? isPaper
          ? '#6d28d9'
          : '#ddd6fe'
        : stage.variantDiffersFromBaseline
        ? lane.color
        : isPaper
        ? '#0369a1'
        : '#7dd3fc';
      doc.setFillColor(...hexToRgb(bFill));
      doc.setDrawColor(...hexToRgb(isAltVariant ? branchStrokeHex : accentColor));
      doc.setLineWidth(Math.max(0.003, ps(0.6)));
      doc.roundedRect(px(bx), py(node.y + 9), ps(pdfBadgeW), ps(16), ps(4), ps(4), 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(ptFont(7.8));
      doc.setTextColor(...hexToRgb(bText));
      const fittedBadge = splitPdfTextToSize(doc, badgeText, Math.max(0.2, ps(pdfBadgeW - 8)))[0] || '';
      drawPdfText(doc, fittedBadge, px(bx + pdfBadgeW / 2), py(node.y + 19.5), {
        align: 'center',
      });
    }

    const cardTitleLabel =
      isBlockCard && stage.blockName ? stage.blockName : renderStep.title;
    const rawTitle = `${stage.letter} ${cardTitleLabel}`;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(ptFont(10.5));
    doc.setTextColor(...hexToRgb(isPaper ? '#0f172a' : '#f8fafc'));
    const titleMaxIn = Math.max(0.2, ps(CARD_W - pdfBadgeW - PAD_X - (badgeText ? 18 : 6)));
    const fittedTitle = splitPdfTextToSize(doc, rawTitle, titleMaxIn)[0] || '';
    drawPdfText(doc, fittedTitle, px(node.x + PAD_X - 4), py(node.y + 21));

    const blockStepLines = isAltVariant
      ? altVar?.blockStepLines ?? stage.blockStepLines
      : stage.blockStepLines;
    const hideRedundantBlockSub = Boolean(isBlockCard && blockStepLines && blockStepLines.length > 0);
    const subtitleText = hideRedundantBlockSub
      ? ''
      : isBlockCard
      ? isAltVariant && altVar?.blockVariantSummary
        ? altVar.blockVariantSummary
        : stage.blockStepsSummary || ''
      : formatFlowchartStepSubtitle(
          renderStep,
          options.thicknessUnit,
          substrateNameById,
          isAltVariant ? undefined : stage.customSubtitle,
          renderReticle
        );
    if (subtitleText) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(ptFont(8.2));
      doc.setTextColor(...hexToRgb(isPaper ? '#64748b' : '#94a3b8'));
      const subMaxIn = Math.max(0.2, ps(CARD_W - PAD_X * 2 + 4));
      const subLines = splitPdfTextToSize(doc, subtitleText, subMaxIn);
      const subLineStep = Math.max(9.5, 8.8 * fontScale * 1.24);
      const subStartY = Math.min(
        Math.max(35, Math.max(17, Math.min(24, Math.round(11 * fontScale + 8))) + Math.ceil(8.8 * fontScale * 1.18) + 2),
        45
      );
      const maxPdfSubLines = Math.max(
        1,
        Math.floor(Math.max(subLineStep, laneProfile.headerH - subStartY) / subLineStep)
      );
      subLines.slice(0, maxPdfSubLines).forEach((ln, li) => {
        drawPdfText(doc, ln, px(node.x + PAD_X - 4), py(node.y + subStartY + li * subLineStep));
      });
    }

    const stageWaferW = stage.waferWidth || 10000;
    const scaleX = (CARD_W - PAD_X * 2) / stageWaferW;
    let cardMinY = laneProfile.bounds.minY;
    let cardMaxY = laneProfile.bounds.maxY;
    if (!options.sharedScale) {
      let sMinY = Number.isFinite(renderMesh.minY) ? renderMesh.minY : Infinity;
      let sMaxY = Number.isFinite(renderMesh.maxY) ? renderMesh.maxY : -Infinity;
      for (const poly of renderPolygons) {
        if (Number.isFinite(poly.yMin) && poly.yMin < sMinY) sMinY = poly.yMin;
        if (Number.isFinite(poly.yMax) && poly.yMax > sMaxY) sMaxY = poly.yMax;
      }
      if (!Number.isFinite(sMinY)) sMinY = 0;
      if (!Number.isFinite(sMaxY)) sMaxY = 3000;
      if (sMaxY - sMinY < 300) sMaxY = sMinY + 300;
      cardMinY = sMinY;
      cardMaxY = sMaxY;
    }
    const cardSpanY = Math.max(100, cardMaxY - cardMinY);
    const scaleY = laneAvailPolyH / cardSpanY;

    const cardZTransform = options.sharedScale
      ? laneProfile.sharedZTransform
      : piecewiseMode === 'linear'
      ? null
      : computePiecewiseZTransform({
          mode: piecewiseMode,
          polygons: renderPolygons,
          rawMinY: cardMinY,
          rawMaxY: cardMaxY,
          waferWidth: stageWaferW,
          autoCompression: 0.72,
          customConfig: options.customZConfig,
        });

    const polysToRender =
      cardZTransform && cardZTransform.isActive && cardZTransform.breakpoints.length > 0
        ? renderPolygons.map((poly) => ({
            ...poly,
            points: subdividePolygonAtBreakpoints(poly.points, cardZTransform.breakpoints),
          }))
        : renderPolygons;

    const toPdfPt = (x: number, y: number): [number, number] => {
      const visY = cardZTransform && cardZTransform.isActive ? cardZTransform.mapY(y) : y;
      const sx = node.x + PAD_X + x * scaleX;
      const sy = node.y + laneCardH - PAD_Y - (visY - cardMinY) * scaleY;
      return [px(sx), py(sy)];
    };

    for (const poly of polysToRender) {
      if (!poly.points || poly.points.length < 3) continue;
      const mat = getMaterialById(mergedMaterials, poly.materialId);
      doc.setFillColor(...hexToRgb(mat?.color || '#64748b'));
      doc.setDrawColor(...hexToRgb(mat?.strokeColor || (isPaper ? '#0f172a' : '#1e293b')));
      doc.setLineWidth(options.showOutlines ? Math.max(0.003, ps(0.9)) : 0);

      const [startX, startY] = toPdfPt(poly.points[0].x, poly.points[0].y);
      const deltas: Array<[number, number]> = [];
      let prevX = startX;
      let prevY = startY;
      for (let pi = 1; pi < poly.points.length; pi++) {
        const [nx, ny] = toPdfPt(poly.points[pi].x, poly.points[pi].y);
        deltas.push([nx - prevX, ny - prevY]);
        prevX = nx;
        prevY = ny;
      }
      doc.lines(deltas, startX, startY, [1, 1], options.showOutlines ? 'FD' : 'F', true);
    }

    if (blockStepLines && blockStepLines.length > 0) {
      doc.setDrawColor(...hexToRgb(isPaper ? '#e2e8f0' : '#1e293b'));
      doc.setLineWidth(Math.max(0.002, ps(0.8)));
      doc.line(
        px(node.x + PAD_X - 4),
        py(node.y + laneCardH - 4),
        px(node.x + CARD_W - PAD_X + 4),
        py(node.y + laneCardH - 4)
      );
      const blkFontNum = 8.5 * fontScale;
      const lnStep = Math.max(12, Math.ceil(blkFontNum * 1.32));
      const topPad = Math.max(12, Math.ceil(blkFontNum + 4));
      blockStepLines.forEach((ln, lIdx) => {
        const isIndented = ln.kind === 'spec' || ln.kind === 'note';
        const ly = node.y + laneCardH + topPad + lIdx * lnStep;
        const fill =
          ln.kind === 'header'
            ? stage.blockColor || accentColor
            : ln.kind === 'step'
            ? isPaper
              ? '#0f172a'
              : '#e2e8f0'
            : ln.kind === 'note'
            ? isPaper
              ? '#0369a1'
              : '#7dd3fc'
            : isPaper
            ? '#64748b'
            : '#94a3b8';
        doc.setFont(
          'courier',
          ln.kind === 'header' || ln.kind === 'step'
            ? 'bold'
            : ln.kind === 'note'
            ? 'italic'
            : 'normal'
        );
        doc.setFontSize(ptFont(ln.kind === 'header' ? 8.2 : 8.5));
        doc.setTextColor(...hexToRgb(fill));
        drawPdfText(doc, ln.text, px(node.x + (isIndented ? PAD_X + 6 : PAD_X - 2)), py(ly));
      });
    }
  }

  // Layer 5: End Badges
  for (const eb of layoutGeometry.endBadges) {
    doc.setFillColor(...hexToRgb(isPaper ? '#ecfdf5' : '#064e3b'));
    doc.setDrawColor(...hexToRgb('#10b981'));
    doc.setLineWidth(Math.max(0.004, ps(1.2)));
    doc.roundedRect(
      px(eb.x),
      py(eb.y),
      ps(eb.width),
      ps(eb.height),
      ps(eb.height / 2),
      ps(eb.height / 2),
      'FD'
    );
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(ptFont(9));
    doc.setTextColor(...hexToRgb(isPaper ? '#047857' : '#a7f3d0'));
    drawPdfText(doc, eb.label.slice(0, 28), px(eb.x + eb.width / 2), py(eb.y + eb.height / 2 + 3), {
      align: 'center',
    });
  }

  // Layer 6: Materials Legend
  if (options.showLegend && legendRows.length > 0) {
    const legY = layoutGeometry.contentHeight + 12;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(ptFont(10));
    doc.setTextColor(...hexToRgb(isPaper ? '#334155' : '#94a3b8'));
    drawPdfText(doc, 'Materials Legend:', px(24), py(legY + 11));
    legendRows.forEach((rowMats, rIdx) => {
      rowMats.forEach((mat, cIdx) => {
        const lx = 24 + 124 + cIdx * 165;
        const ly = legY + rIdx * 22;
        doc.setFillColor(...hexToRgb(mat.color || '#64748b'));
        doc.setDrawColor(...hexToRgb(isPaper ? '#334155' : '#64748b'));
        doc.setLineWidth(Math.max(0.003, ps(0.9)));
        doc.rect(px(lx), py(ly), ps(14), ps(14), 'FD');
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(ptFont(9.5));
        doc.setTextColor(...hexToRgb(isPaper ? '#0f172a' : '#e2e8f0'));
        drawPdfText(
          doc,
          getMaterialLegendLabel(mat, options.legendFormulaOnly).slice(0, 20),
          px(lx + 20),
          py(ly + 10.5)
        );
      });
    });
  }
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function createMaterialCanvasFill(
  ctx: CanvasRenderingContext2D,
  mat: Material,
  effScale: number
): string | CanvasPattern {
  const baseColor = mat.color || '#64748b';
  if (!mat.pattern || mat.pattern === 'solid') return baseColor;

  const canScalePattern = typeof DOMMatrix === 'function';
  const tileScale = canScalePattern ? Math.max(1, Math.min(4, Math.ceil(effScale || 1))) : 1;
  const tile = document.createElement('canvas');
  tile.width = 12 * tileScale;
  tile.height = 12 * tileScale;
  const tctx = tile.getContext('2d');
  if (!tctx) return baseColor;

  tctx.scale(tileScale, tileScale);
  tctx.fillStyle = baseColor;
  tctx.fillRect(0, 0, 12, 12);

  switch (mat.pattern) {
    case 'diagonal-right':
      tctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
      tctx.lineWidth = 1.2;
      tctx.lineCap = 'square';
      tctx.beginPath();
      tctx.moveTo(-12, 0);
      tctx.lineTo(0, 12);
      tctx.moveTo(0, 0);
      tctx.lineTo(12, 12);
      tctx.moveTo(12, 0);
      tctx.lineTo(24, 12);
      tctx.stroke();
      break;
    case 'diagonal-left':
      tctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
      tctx.lineWidth = 1.2;
      tctx.lineCap = 'square';
      tctx.beginPath();
      tctx.moveTo(0, 0);
      tctx.lineTo(-12, 12);
      tctx.moveTo(12, 0);
      tctx.lineTo(0, 12);
      tctx.moveTo(24, 0);
      tctx.lineTo(12, 12);
      tctx.stroke();
      break;
    case 'crosshatch':
      tctx.strokeStyle = 'rgba(0, 0, 0, 0.24)';
      tctx.lineWidth = 1;
      tctx.lineCap = 'square';
      tctx.beginPath();
      tctx.moveTo(-12, 0);
      tctx.lineTo(0, 12);
      tctx.moveTo(0, 0);
      tctx.lineTo(12, 12);
      tctx.moveTo(12, 0);
      tctx.lineTo(24, 12);
      tctx.moveTo(0, 0);
      tctx.lineTo(-12, 12);
      tctx.moveTo(12, 0);
      tctx.lineTo(0, 12);
      tctx.moveTo(24, 0);
      tctx.lineTo(12, 12);
      tctx.stroke();
      break;
    case 'dots':
      tctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
      tctx.beginPath();
      tctx.arc(6, 6, 1.5, 0, Math.PI * 2);
      tctx.fill();
      break;
    case 'horizontal':
      tctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
      tctx.lineWidth = 1;
      tctx.beginPath();
      tctx.moveTo(0, 6);
      tctx.lineTo(12, 6);
      tctx.stroke();
      break;
    case 'vertical':
      tctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
      tctx.lineWidth = 1;
      tctx.beginPath();
      tctx.moveTo(6, 0);
      tctx.lineTo(6, 12);
      tctx.stroke();
      break;
    case 'stipple':
      tctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
      tctx.beginPath();
      tctx.arc(3, 3, 1, 0, Math.PI * 2);
      tctx.arc(9, 9, 1, 0, Math.PI * 2);
      tctx.fill();
      break;
    default:
      break;
  }

  const pat = ctx.createPattern(tile, 'repeat');
  if (!pat) return baseColor;
  if (canScalePattern && tileScale !== 1 && typeof pat.setTransform === 'function') {
    pat.setTransform(new DOMMatrix().scale(1 / tileScale));
  }
  return pat;
}

export function drawFlowchartHatchOverlayToCanvas(
  ctx: CanvasRenderingContext2D,
  scene: FlowchartScene,
  options: FlowchartExportOptions,
  effScale: number
): void {
  const { lanes, laneZProfiles, layoutGeometry, mergedMaterials, legendRows } = scene;
  const isPaper = options.theme === 'paper';
  const fontScale = Math.max(0.7, Math.min(1.6, options.fontScale ?? 1));
  const fillCache = new Map<string, string | CanvasPattern>();

  const getFill = (mat: Material): string | CanvasPattern => {
    const cached = fillCache.get(mat.id);
    if (cached) return cached;
    const fill = createMaterialCanvasFill(ctx, mat, effScale);
    fillCache.set(mat.id, fill);
    return fill;
  };

  const piecewiseMode =
    options.zScaleMode === 'auto-piecewise'
      ? 'auto'
      : options.zScaleMode === 'custom-piecewise'
      ? 'custom'
      : 'linear';

  for (const node of layoutGeometry.nodes) {
    const lane = lanes[node.laneIdx];
    const laneProfile = laneZProfiles[node.laneIdx];
    if (!lane || !laneProfile) continue;
    const stage = lane.stages[node.stageIdx];
    if (!stage) continue;

    const isAltVariant = node.variantIdx >= 0;
    const altVar = isAltVariant ? stage.altVariants[node.variantIdx] : null;
    const laneCardH = laneProfile.cardH;
    const laneAvailPolyH = laneProfile.availPolyH;
    const renderMesh = altVar ? altVar.mesh : stage.mesh;
    const renderPolygons = altVar ? altVar.polygons : stage.polygons;
    const nodeH = laneCardH + stage.extraDescH;

    const stageWaferW = stage.waferWidth || 10000;
    const scaleX = (CARD_W - PAD_X * 2) / stageWaferW;
    let cardMinY = laneProfile.bounds.minY;
    let cardMaxY = laneProfile.bounds.maxY;
    if (!options.sharedScale) {
      let sMinY = Number.isFinite(renderMesh.minY) ? renderMesh.minY : Infinity;
      let sMaxY = Number.isFinite(renderMesh.maxY) ? renderMesh.maxY : -Infinity;
      for (const poly of renderPolygons) {
        if (Number.isFinite(poly.yMin) && poly.yMin < sMinY) sMinY = poly.yMin;
        if (Number.isFinite(poly.yMax) && poly.yMax > sMaxY) sMaxY = poly.yMax;
      }
      if (!Number.isFinite(sMinY)) sMinY = 0;
      if (!Number.isFinite(sMaxY)) sMaxY = 3000;
      if (sMaxY - sMinY < 300) sMaxY = sMinY + 300;
      cardMinY = sMinY;
      cardMaxY = sMaxY;
    }
    const cardSpanY = Math.max(100, cardMaxY - cardMinY);
    const scaleY = laneAvailPolyH / cardSpanY;

    const cardZTransform = options.sharedScale
      ? laneProfile.sharedZTransform
      : piecewiseMode === 'linear'
      ? null
      : computePiecewiseZTransform({
          mode: piecewiseMode,
          polygons: renderPolygons,
          rawMinY: cardMinY,
          rawMaxY: cardMaxY,
          waferWidth: stageWaferW,
          autoCompression: 0.72,
          customConfig: options.customZConfig,
        });

    const polysToRender =
      cardZTransform && cardZTransform.isActive && cardZTransform.breakpoints.length > 0
        ? renderPolygons.map((poly) => ({
            ...poly,
            points: subdividePolygonAtBreakpoints(poly.points, cardZTransform.breakpoints),
          }))
        : renderPolygons;

    const toLocal = (x: number, y: number) => {
      const visY = cardZTransform && cardZTransform.isActive ? cardZTransform.mapY(y) : y;
      return {
        x: PAD_X + x * scaleX,
        y: laneCardH - PAD_Y - (visY - cardMinY) * scaleY,
      };
    };

    ctx.save();
    ctx.translate(node.x, node.y);
    traceRoundedRect(ctx, 0, 0, CARD_W, nodeH, 10);
    ctx.clip();

    for (const poly of polysToRender) {
      if (poly.points.length < 3) continue;
      const mat = getMaterialById(mergedMaterials, poly.materialId);
      const first = toLocal(poly.points[0].x, poly.points[0].y);
      ctx.beginPath();
      ctx.moveTo(first.x, first.y);
      for (let pi = 1; pi < poly.points.length; pi++) {
        const pt = toLocal(poly.points[pi].x, poly.points[pi].y);
        ctx.lineTo(pt.x, pt.y);
      }
      ctx.closePath();
      ctx.fillStyle = getFill(mat);
      ctx.fill();
      if (options.showOutlines) {
        ctx.strokeStyle = isPaper ? '#0f172a' : mat.strokeColor || '#1e293b';
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  if (options.showLegend && legendRows.length > 0) {
    const legLeadX = Math.round(124 * Math.max(1, fontScale));
    const legItemW = Math.round(165 * Math.max(1, fontScale * 0.96));
    const legRowStep = Math.round(22 * Math.max(1, fontScale * 1.05));
    const legOriginY = layoutGeometry.contentHeight + 12;

    legendRows.forEach((rowMats, rIdx) => {
      rowMats.forEach((mat, cIdx) => {
        ctx.save();
        ctx.translate(24 + legLeadX + cIdx * legItemW, legOriginY + rIdx * legRowStep);
        traceRoundedRect(ctx, 0, 0, 14, 14, 2);
        ctx.fillStyle = getFill(mat);
        ctx.fill();
        ctx.strokeStyle = isPaper ? '#334155' : '#64748b';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      });
    });
  }
}

