/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  Material,
  ProcessFlow,
  ProcessFlowVariant,
  ProcessProject,
  ProcessSpecification,
  ProcessStep,
  ProjectSubstrate,
  SimulationProjectContext,
} from '../types/microfab';
import { DEFAULT_MATERIALS, getMaterialById, getMaterialLegendLabel } from './materials';
import {
  BatchExportOptions,
  BatchStepItem,
  buildBatchStepItems,
  computeFixedLegendRows,
  computeGlobalVerticalBounds,
  renderBatchStepSvg,
  slugifyFilename,
} from './batchExportUtils';
import { formatThickness, ThicknessUnit } from './units';
import {
  CustomZZonesConfig,
  computePiecewiseZTransform,
  subdividePolygonAtBreakpoints,
} from './piecewiseZScale';
import { FlowchartMode } from './flowchartLayout';
import {
  FlowchartExportOptions,
  drawFlowchartHatchOverlayToCanvas,
  drawFlowchartToPdf,
  renderFlowchartSvg,
} from './flowchartExportRenderer';
import {
  drawPdfText,
  measurePdfTextWidth,
  splitPdfTextToSize,
} from './pdfTextUtils';
import { buildSimulationProjectContext } from './projectUtils';
import { buildRenderPolygons, simulateCrossSection } from './simulationEngine';
import { resolveFlowParameters } from './variableUtils';
import { buildProjectWithFlowVariant, getActiveStepVariant, switchStepVariant } from './variantUtils';
import {
  WaferEdgeExportOptions,
  WaferEdgeFocusView,
  getWaferEdgeLegendMaterials,
  renderWaferEdgeSvg,
} from './waferEdgeExportRenderer';
import {
  WaferEdgeSimulationResult,
  simulateWaferEdge,
} from './waferEdgeSimulator';

export type DocExportFormat = 'pptx' | 'pdf';
export type DocGraphicMode = 'png' | 'svg';
export type DocTheme = 'paper' | 'dark';
export type DocBevelMode = 'final' | 'step-by-step' | 'side-by-side';
export type DocPageSize =
  | '16:9'
  | '4:3'
  | 'letter-landscape'
  | 'letter-portrait'
  | 'a4-landscape'
  | 'a4-portrait';
export type DocStepsPerPage = 1 | 2 | 4;

export interface DocTemplateConfig {
  id: string;
  name: string;
  format: DocExportFormat;
  graphicMode: DocGraphicMode;
  pngScale: 2 | 3;
  theme: DocTheme;
  accentColor: string;
  pageSize: DocPageSize;
  headerText: string;
  footerText: string;
  logoDataUrl?: string;
  showPageNumbers: boolean;
  renderMode: 'hatch' | 'solid';
  showOutlines: boolean;
  showAxes: boolean;
  showLegend: boolean;
  unifiedLegend?: boolean;
  sharedScale: boolean;
  zScaleMode: 'linear' | 'auto-piecewise' | 'custom-piecewise';
  includeCover: boolean;
  includeFlowchart?: boolean;
  flowchartMode?: FlowchartMode;
  flowchartCols?: number;
  flowchartGroupByBlock?: boolean;
  flowchartShowBlockSteps?: boolean;
  includeStepVariants?: boolean;
  includeSubstrate: boolean;
  includeSteps: boolean;
  includeBevelView?: boolean;
  bevelMode?: DocBevelMode;
  bevelFocusView?: WaferEdgeFocusView;
  bevelShowHardware?: boolean;
  bevelShowAnnotations?: boolean;
  includeParamsTable: boolean;
  includeSpecsTable: boolean;
  includeNotes: boolean;
  bookmarkedOnly: boolean;
  stepsPerPage: DocStepsPerPage;
  fontScale?: number;
  layoutOverrides?: Record<string, DocRect>;
}

export interface DocRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function resolveDocElementRect(
  overrides: Record<string, DocRect> | undefined,
  key: string,
  fallback: DocRect
): DocRect {
  const ov = overrides?.[key];
  if (
    ov &&
    Number.isFinite(ov.x) &&
    Number.isFinite(ov.y) &&
    Number.isFinite(ov.w) &&
    Number.isFinite(ov.h) &&
    ov.w > 0.1 &&
    ov.h > 0.1
  ) {
    return ov;
  }
  return fallback;
}

export const DOC_TEMPLATE_STORAGE_KEY = 'microflow_doc_export_templates_v1';

export const DEFAULT_DOC_TEMPLATE: DocTemplateConfig = {
  id: 'default_presentation',
  name: 'Cleanroom Slide Deck (16:9)',
  format: 'pptx',
  graphicMode: 'png',
  pngScale: 2,
  theme: 'paper',
  accentColor: '#0284c7',
  pageSize: '16:9',
  headerText: 'MicroFlow Process Report',
  footerText: 'Confidential · Cleanroom Engineering',
  showPageNumbers: true,
  renderMode: 'hatch',
  showOutlines: true,
  showAxes: true,
  showLegend: true,
  unifiedLegend: true,
  sharedScale: true,
  zScaleMode: 'linear',
  includeCover: true,
  includeFlowchart: true,
  flowchartMode: 'horizontal',
  flowchartGroupByBlock: false,
  includeStepVariants: true,
  includeSubstrate: true,
  includeSteps: true,
  includeBevelView: false,
  bevelMode: 'final',
  bevelFocusView: 'full-bevel',
  bevelShowHardware: true,
  bevelShowAnnotations: true,
  includeParamsTable: true,
  includeSpecsTable: true,
  includeNotes: true,
  bookmarkedOnly: false,
  stepsPerPage: 1,
  fontScale: 1,
};

export const BUILTIN_DOC_TEMPLATES: DocTemplateConfig[] = [
  DEFAULT_DOC_TEMPLATE,
  {
    ...DEFAULT_DOC_TEMPLATE,
    id: 'builtin_pdf_report',
    name: 'Engineering PDF Report (A4)',
    format: 'pdf',
    graphicMode: 'svg',
    pageSize: 'a4-landscape',
    stepsPerPage: 2,
    headerText: 'Process Specification & Traveller',
  },
  {
    ...DEFAULT_DOC_TEMPLATE,
    id: 'builtin_dark_review',
    name: 'Dark Design Review (16:9)',
    format: 'pptx',
    graphicMode: 'png',
    theme: 'dark',
    accentColor: '#38bdf8',
    pageSize: '16:9',
    stepsPerPage: 2,
    headerText: 'Fabrication Design Review',
  },
  {
    ...DEFAULT_DOC_TEMPLATE,
    id: 'builtin_compact_grid',
    name: 'Compact Step Grid PDF (Letter)',
    format: 'pdf',
    graphicMode: 'png',
    pageSize: 'letter-landscape',
    stepsPerPage: 4,
    includeParamsTable: false,
    includeSpecsTable: false,
  },
];

export function loadSavedDocTemplates(): DocTemplateConfig[] {
  try {
    const raw = localStorage.getItem(DOC_TEMPLATE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((t) => t && typeof t.id === 'string' && typeof t.name === 'string');
  } catch {
    return [];
  }
}

export function saveDocTemplates(templates: DocTemplateConfig[]): void {
  try {
    localStorage.setItem(DOC_TEMPLATE_STORAGE_KEY, JSON.stringify(templates));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export interface DocDimensionsInches {
  width: number;
  height: number;
  orientation: 'landscape' | 'portrait';
}

export function getPageDimensionsInches(size: DocPageSize): DocDimensionsInches {
  switch (size) {
    case '16:9':
      return { width: 13.333, height: 7.5, orientation: 'landscape' };
    case '4:3':
      return { width: 10, height: 7.5, orientation: 'landscape' };
    case 'letter-landscape':
      return { width: 11, height: 8.5, orientation: 'landscape' };
    case 'letter-portrait':
      return { width: 8.5, height: 11, orientation: 'portrait' };
    case 'a4-landscape':
      return { width: 11.69, height: 8.27, orientation: 'landscape' };
    case 'a4-portrait':
      return { width: 8.27, height: 11.69, orientation: 'portrait' };
  }
}

export interface DocParamRow {
  stepLabel: string;
  title: string;
  type: string;
  side: string;
  summary: string;
  tool: string;
  notes: string;
}

export interface DocSpecRow {
  name: string;
  category: string;
  lsl: string;
  target: string;
  usl: string;
  unit: string;
  metrology: string;
}

export type DocPage =
  | {
      kind: 'cover';
      title: string;
      subtitle: string;
      waferLabel: string;
      waferCardLabel?: string;
      stepCount: number;
      maskCount: number;
      specCount: number;
    }
  | {
      kind: 'flowchart';
      titleLabel: string;
      substrates: ProjectSubstrate[];
      projectContext?: SimulationProjectContext;
      includeAltVariants?: boolean;
      compareFlowVariants?: {
        project: ProcessProject;
        substrateId: string;
        variants: ProcessFlowVariant[];
      };
    }
  | {
      kind: 'steps';
      items: BatchStepItem[];
      pageIndexLabel: string;
      flow: ProcessFlow;
      globalBounds?: { minY: number; maxY: number };
      includeBevelSideBySide?: boolean;
      projectContext?: SimulationProjectContext;
      substrateId?: string;
      substrateName?: string;
      substrateColor?: string;
      variantName?: string;
    }
  | {
      kind: 'bevel';
      titleLabel: string;
      flow: ProcessFlow;
      items?: BatchStepItem[];
      projectContext?: SimulationProjectContext;
      substrateId?: string;
      substrateName?: string;
      substrateColor?: string;
      variantName?: string;
    }
  | {
      kind: 'params';
      rows: DocParamRow[];
      chunkLabel: string;
      substrateId?: string;
      substrateName?: string;
      substrateColor?: string;
      variantName?: string;
    }
  | {
      kind: 'specs';
      rows: DocSpecRow[];
      chunkLabel: string;
    };

export interface DocExportProgress {
  completed: number;
  total: number;
  label: string;
}

function summarizeStepForTable(
  step: ProcessStep,
  materials: Material[],
  unit: ThicknessUnit
): string {
  const matName = (id?: string) => {
    if (!id || id === 'all') return 'All exposed';
    const m = getMaterialById(materials, id);
    return m?.formula || m?.name || id;
  };
  switch (step.type) {
    case 'deposition': {
      const d = step.deposition;
      if (!d) return formatThickness(step.thickness || 0, unit);
      const base = `${d.method} · ${matName(step.materialId)} · ${formatThickness(d.thickness, unit)}`;
      if (d.depositionType === 'semi-conformal' && d.stepCoverage !== undefined) {
        return `${base} (Cov ${d.stepCoverage}%)`;
      }
      if (d.depositionType === 'directional' && d.tiltAngle) {
        return `${base} (Tilt ${d.tiltAngle}°)`;
      }
      return base;
    }
    case 'lithography': {
      const l = step.lithography;
      if (!l) return 'Photolithography';
      const ebr = l.ebrEnabled ? ` · EBR ${l.ebrWidthMm ?? 2} mm` : '';
      const bs = l.ebrBacksideRinse ? ' · BS Rinse' : '';
      return `${l.polarity} resist · ${formatThickness(l.resistThickness, unit)} · ${l.windows.length} win${ebr}${bs}`;
    }
    case 'etch': {
      const e = step.etch;
      if (!e) return 'Etch';
      return `${e.etchType.toUpperCase()} · ${matName(e.targetMaterialId)} · ${formatThickness(e.depth, unit)}`;
    }
    case 'strip':
    case 'liftoff': {
      const s = step.strip;
      return s ? `${s.solvent}${s.targetMaterialId ? ` · ${matName(s.targetMaterialId)}` : ''}` : step.type;
    }
    case 'cmp': {
      const c = step.cmp;
      if (!c) return 'CMP';
      if (c.mode === 'stop-on-layer') return `${c.operation === 'grind' ? 'Grind' : 'CMP'} stop on ${matName(c.stopMaterialId)}`;
      return `${c.operation === 'grind' ? 'Grind' : 'CMP'} · ${formatThickness(c.depth || 0, unit)}`;
    }
    case 'anneal': {
      const a = step.anneal;
      if (!a) return 'Anneal';
      const conv =
        a.mode === 'anneal' && a.resultingMaterialId
          ? ` → ${matName(a.resultingMaterialId)}`
          : '';
      const tag = a.mode === 'anneal' && a.annealTagLabel?.trim() ? ` [${a.annealTagLabel.trim()}]` : '';
      return `${a.mode}${conv}${tag} · ${a.temperatureC ?? 400}°C · ${a.durationMin ?? 30} min`;
    }
    case 'bonding': {
      const b = step.bonding;
      return b ? `${b.bondingMethod} bond (${b.sourceType})` : 'Wafer bonding';
    }
    case 'dicing': {
      const d = step.dicing;
      return d ? `${d.method} · ${d.cutMode} · ${formatThickness(d.kerfWidth, unit)} kerf` : 'Dicing';
    }
    case 'tape-frame': {
      const t = step.tapeFrame;
      return t ? `${t.action === 'demount' ? 'Demount' : 'Mount'} · ${matName(t.tapeMaterialId)}` : 'Tape frame';
    }
    case 'edge-trim': {
      const et = step.edgeTrim;
      return et ? `${et.method} · ${et.trimWidthMm.toFixed(2)} mm · ${et.depthMode}` : 'Edge trim';
    }
    default:
      return step.notes || '';
  }
}

interface CachedStepItemsEntry {
  ctx: SimulationProjectContext | undefined;
  items: BatchStepItem[];
}
const stepItemsCache = new WeakMap<ProcessFlow, Map<string, CachedStepItemsEntry>>();

interface CachedVariantProjectEntry {
  fvProject: ProcessProject;
  fvContext: SimulationProjectContext;
}
const variantProjectCache = new WeakMap<
  ProcessProject,
  WeakMap<ProcessFlowVariant, CachedVariantProjectEntry>
>();

const waferEdgeSimCache = new WeakMap<
  ProcessFlow,
  { ctx: SimulationProjectContext | undefined; sim: WaferEdgeSimulationResult }
>();

export function isWaferEdgeSimulationCached(
  targetFlow: ProcessFlow,
  ctx?: SimulationProjectContext
): boolean {
  const cached = waferEdgeSimCache.get(targetFlow);
  return Boolean(cached && cached.ctx === ctx);
}

export function getCachedWaferEdgeSimulation(
  targetFlow: ProcessFlow,
  ctx?: SimulationProjectContext
): WaferEdgeSimulationResult {
  const cached = waferEdgeSimCache.get(targetFlow);
  if (cached && cached.ctx === ctx) return cached.sim;
  const sim = simulateWaferEdge(targetFlow, undefined, ctx);
  waferEdgeSimCache.set(targetFlow, { ctx, sim });
  return sim;
}

function getCachedVariantProject(
  baseProject: ProcessProject,
  fv: ProcessFlowVariant
): CachedVariantProjectEntry {
  let byVariant = variantProjectCache.get(baseProject);
  if (!byVariant) {
    byVariant = new WeakMap();
    variantProjectCache.set(baseProject, byVariant);
  }
  const cached = byVariant.get(fv);
  if (cached) return cached;
  const fvProject = buildProjectWithFlowVariant(baseProject, fv);
  const fvContext = buildSimulationProjectContext(fvProject);
  const entry = { fvProject, fvContext };
  byVariant.set(fv, entry);
  return entry;
}

function buildStepItemsWithVariants(
  rawFlow: ProcessFlow,
  includeSubstrate: boolean,
  bookmarkedOnly: boolean,
  includeAltStepVariants: boolean,
  thicknessUnit: ThicknessUnit,
  projectContext?: SimulationProjectContext
): BatchStepItem[] {
  const cacheKey = `${includeSubstrate ? 1 : 0}|${bookmarkedOnly ? 1 : 0}|${
    includeAltStepVariants ? 1 : 0
  }|${thicknessUnit}`;
  let byKey = stepItemsCache.get(rawFlow);
  const cached = byKey?.get(cacheKey);
  if (cached && cached.ctx === projectContext) {
    return cached.items;
  }

  const baseItems = buildBatchStepItems(
    rawFlow,
    includeSubstrate,
    bookmarkedOnly,
    thicknessUnit,
    projectContext
  );
  const resolvedFlow = resolveFlowParameters(rawFlow);
  const enabledEntries: Array<{ step: ProcessStep; enabledIdx: number }> = [];
  resolvedFlow.steps.forEach((step) => {
    if (step.enabled) {
      enabledEntries.push({ step, enabledIdx: enabledEntries.length });
    }
  });
  const entryByStepId = new Map(enabledEntries.map((e) => [e.step.id, e]));

  const expanded: BatchStepItem[] = [];
  for (const item of baseItems) {
    const entry = entryByStepId.get(item.key);
    const step = entry?.step;
    const hasVariants = Boolean(step?.variants && step.variants.length > 1);
    const activeVar = step && hasVariants ? getActiveStepVariant(step) : null;

    if (hasVariants && activeVar) {
      expanded.push({
        ...item,
        variantBadge: `ACTIVE · ${activeVar.name}`,
      });
    } else {
      expanded.push(item);
    }

    if (includeAltStepVariants && step && entry && hasVariants && step.variants) {
      const altVars = step.variants.filter((v) => !activeVar || v.id !== activeVar.id);
      altVars.forEach((variant, vIdx) => {
        const suffix = vIdx < 26 ? String.fromCharCode(98 + vIdx) : `v${vIdx + 2}`;
        const variantStep: ProcessStep = {
          ...switchStepVariant(step, variant.id),
          enabled: true,
        };
        const variantFlow: ProcessFlow = {
          ...resolvedFlow,
          steps: resolvedFlow.steps.map((s) => (s.id === step.id ? variantStep : s)),
        };
        const vMesh = simulateCrossSection(variantFlow, entry.enabledIdx, projectContext);
        const vPolys = buildRenderPolygons(vMesh, resolvedFlow.materials);
        expanded.push({
          ...item,
          key: `${item.key}__var_${variant.id}`,
          indexLabel: `${item.indexLabel}${suffix}`,
          title: `${variantStep.title || item.title} (${variant.name})`,
          subtitle: summarizeStepForTable(variantStep, resolvedFlow.materials, thicknessUnit),
          stepType: variantStep.type,
          variantBadge: `ALT · ${variant.name}`,
          isAltVariant: true,
          filenameBase: `${item.filenameBase}-${slugifyFilename(variant.name, `var-${vIdx + 2}`)}`,
          mesh: vMesh,
          polygons: vPolys,
        });
      });
    }
  }
  if (!byKey) {
    byKey = new Map();
    stepItemsCache.set(rawFlow, byKey);
  }
  byKey.set(cacheKey, { ctx: projectContext, items: expanded });
  return expanded;
}

export function buildDocumentPages(
  flow: ProcessFlow,
  template: DocTemplateConfig,
  thicknessUnit: ThicknessUnit,
  projectContext?: SimulationProjectContext,
  specifications?: ProcessSpecification[],
  selectedSubstrates?: ProjectSubstrate[],
  projectMeta?: { title?: string; description?: string },
  variantOptions?: {
    project?: ProcessProject;
    selectedFlowVariants?: ProcessFlowVariant[];
  }
): {
  pages: DocPage[];
  stepItems: BatchStepItem[];
  globalBounds?: { minY: number; maxY: number };
  substrates: ProjectSubstrate[];
} {
  const substrates: ProjectSubstrate[] =
    selectedSubstrates && selectedSubstrates.length > 0
      ? selectedSubstrates
      : [
          {
            id: flow.id || 'wafer_1',
            name: flow.title || 'Wafer 1',
            role: 'primary',
            color: '#0284c7',
            flow,
          },
        ];

  const isMultiWafer = substrates.length > 1;
  const subNameById = new Map(substrates.map((s) => [s.id, s.name]));
  const selectedSubIds = new Set(substrates.map((s) => s.id));
  const selectedFlowVariants = variantOptions?.selectedFlowVariants || [];
  const baseProject = variantOptions?.project;
  const isMultiFlowVariant = Boolean(baseProject && selectedFlowVariants.length > 1);
  const includeStepVariants = template.includeStepVariants !== false;

  const variantContexts =
    baseProject && selectedFlowVariants.length > 0
      ? selectedFlowVariants.map((fv) => {
          const { fvProject, fvContext } = getCachedVariantProject(baseProject, fv);
          const fvSubstrates = fvProject.substrates.filter((s) => selectedSubIds.has(s.id));
          return {
            fv,
            fvProject,
            fvContext,
            fvSubstrates: fvSubstrates.length > 0 ? fvSubstrates : substrates,
          };
        })
      : [
          {
            fv: undefined as ProcessFlowVariant | undefined,
            fvProject: baseProject,
            fvContext: projectContext,
            fvSubstrates: substrates,
          },
        ];

  const activeBevelMode: DocBevelMode = template.includeBevelView
    ? template.bevelMode || 'final'
    : 'final';
  const needsStepItems = Boolean(
    template.includeSteps ||
      (template.includeBevelView &&
        (activeBevelMode === 'step-by-step' || activeBevelMode === 'side-by-side'))
  );

  const allStepItems: BatchStepItem[] = [];
  const perVariantData = variantContexts.map(({ fv, fvContext, fvSubstrates }) => {
    const perSubstrateData = fvSubstrates.map((sub) => {
      const items = needsStepItems
        ? buildStepItemsWithVariants(
            sub.flow,
            template.includeSubstrate,
            template.bookmarkedOnly,
            includeStepVariants && !isMultiFlowVariant,
            thicknessUnit,
            fvContext
          )
        : [];
      if (items.length > 0) allStepItems.push(...items);
      const bounds =
        template.sharedScale && items.length > 0 ? computeGlobalVerticalBounds(items) : undefined;
      const enabledSteps = sub.flow.steps.filter((s) => s.enabled);
      return { sub, items, bounds, enabledSteps };
    });
    return { fv, fvContext, fvSubstrates, perSubstrateData };
  });

  const globalBounds =
    perVariantData.length === 1 && perVariantData[0].perSubstrateData.length === 1
      ? perVariantData[0].perSubstrateData[0].bounds
      : undefined;

  const rawSpecs = specifications ?? flow.specifications ?? [];
  const specs = rawSpecs.filter(
    (sp) => sp.enabled && (!sp.substrateId || selectedSubIds.has(sp.substrateId))
  );

  const primaryVariantSubs = perVariantData[0].perSubstrateData;
  const totalEnabledSteps = primaryVariantSubs.reduce(
    (acc, d) => acc + d.enabledSteps.length,
    0
  );
  const totalMasks = primaryVariantSubs.reduce(
    (acc, d) =>
      acc +
      (d.sub.flow.masks?.length ??
        d.enabledSteps.filter((s) => s.type === 'lithography').length),
    0
  );

  const pages: DocPage[] = [];

  if (template.includeCover) {
    const primarySub = substrates[0];
    const singleFlow = primarySub.flow;
    const waferSummary = isMultiFlowVariant
      ? `${selectedFlowVariants.length} routes · ${selectedFlowVariants
          .slice(0, 2)
          .map((v) => v.name)
          .join(', ')}${selectedFlowVariants.length > 2 ? ` +${selectedFlowVariants.length - 2}` : ''}`
      : isMultiWafer
      ? `${substrates.length} wafers · ${substrates
          .slice(0, 2)
          .map((s) => s.name)
          .join(', ')}${substrates.length > 2 ? ` +${substrates.length - 2}` : ''}`
      : `${formatThickness(singleFlow.substrateWidth, thicknessUnit)} slice · ${
          singleFlow.substrateLayers.length
        } substrate layer${singleFlow.substrateLayers.length === 1 ? '' : 's'}`;

    const subtitleText = isMultiFlowVariant
      ? `Process variants comparison: ${selectedFlowVariants.map((v) => v.name).join(' · ')}${
          isMultiWafer ? ` (${substrates.map((s) => s.name).join(', ')})` : ''
        }`
      : isMultiWafer
      ? projectMeta?.description ||
        `Multi-wafer process documentation (${substrates.map((s) => s.name).join(' · ')})`
      : selectedFlowVariants.length === 1
      ? `Process Variant: ${selectedFlowVariants[0].name} · ${
          singleFlow.description || 'Wafer fabrication process documentation'
        }`
      : singleFlow.description || 'Wafer fabrication process documentation';

    pages.push({
      kind: 'cover',
      title:
        isMultiWafer || isMultiFlowVariant
          ? projectMeta?.title || flow.title || 'Microfabrication Project'
          : singleFlow.title || projectMeta?.title || 'Microfabrication Process Flow',
      subtitle: subtitleText,
      waferLabel: waferSummary,
      waferCardLabel: isMultiFlowVariant
        ? 'PROCESS VARIANTS'
        : isMultiWafer
        ? 'SUBSTRATES'
        : 'SUBSTRATE',
      stepCount: totalEnabledSteps,
      maskCount: totalMasks,
      specCount: specs.length,
    });
  }

  if (template.includeFlowchart !== false && substrates.length > 0) {
    if (isMultiFlowVariant && baseProject && !isMultiWafer) {
      pages.push({
        kind: 'flowchart',
        titleLabel: `Process Flow Chart · ${selectedFlowVariants.length} Variants`,
        substrates: perVariantData[0].fvSubstrates,
        projectContext,
        includeAltVariants: false,
        compareFlowVariants: {
          project: baseProject,
          substrateId: substrates[0].id,
          variants: selectedFlowVariants,
        },
      });
    } else if (isMultiFlowVariant && isMultiWafer) {
      for (const { fv, fvContext, fvSubstrates } of perVariantData) {
        pages.push({
          kind: 'flowchart',
          titleLabel: `Process Flow Chart · ${fv?.name || 'Variant'} (${fvSubstrates.length} Wafers)`,
          substrates: fvSubstrates,
          projectContext: fvContext,
          includeAltVariants: false,
        });
      }
    } else {
      const only = perVariantData[0];
      const fvTag = only.fv ? ` · ${only.fv.name}` : '';
      pages.push({
        kind: 'flowchart',
        titleLabel: isMultiWafer
          ? `Process Flow Chart${fvTag} · ${only.fvSubstrates.length} Substrates`
          : `Process Flow Chart${fvTag}`,
        substrates: only.fvSubstrates,
        projectContext: only.fvContext,
        includeAltVariants: includeStepVariants,
      });
    }
  }

  const pageDims = getPageDimensionsInches(template.pageSize);
  const tableFontScale = Math.max(0.7, Math.min(1.6, template.fontScale ?? 1));
  const tableDefaultW = pageDims.width - 0.9;
  const tableDefaultH = Math.max(1.2, pageDims.height - 1.4);
  const tableHeaderHIn = Math.max(0.32, 0.32 * Math.max(1, tableFontScale)) + 0.04;
  const paramsFontPt = (template.format === 'pptx' ? 9 : 7.5) * tableFontScale;
  const specsFontPt = (template.format === 'pptx' ? 9.5 : 7.8) * tableFontScale;
  const paramsColPcts = template.includeNotes
    ? [0.04, 0.21, 0.09, 0.06, 0.31, 0.14, 0.15]
    : [0.05, 0.24, 0.1, 0.07, 0.38, 0.16];
  const specsColPcts = [0.27, 0.16, 0.09, 0.09, 0.09, 0.08, 0.22];
  const paramsMinRowH = Math.max(0.42, 0.32 * tableFontScale);
  const specsMinRowH = Math.max(0.36, 0.28 * tableFontScale);

  const estimateWrappedLines = (text: string, colWidthIn: number, fontSizePt: number): number => {
    const s = String(text || '').trim();
    if (!s) return 1;
    // Conservative width estimate so browser preview, PPTX, and PDF never clip a wrapped line
    const availIn = Math.max(0.16, colWidthIn - 0.18);
    const charsPerLine = Math.max(3, Math.floor((availIn * 72) / (fontSizePt * 0.58)));
    const words = s.split(/\s+/);
    let lines = 1;
    let len = 0;
    for (const w of words) {
      if (w.length > charsPerLine) {
        if (len > 0) {
          lines += 1;
          len = 0;
        }
        const chunks = Math.ceil(w.length / charsPerLine);
        lines += chunks - 1;
        len = w.length % charsPerLine || charsPerLine;
      } else if (len === 0) {
        len = w.length;
      } else if (len + 1 + w.length <= charsPerLine) {
        len += 1 + w.length;
      } else {
        lines += 1;
        len = w.length;
      }
    }
    return Math.max(1, lines);
  };

  const paginateTableRows = <T,>(
    rows: T[],
    getVals: (r: T) => string[],
    colPcts: number[],
    fontSizePt: number,
    minRowHIn: number,
    tableRect?: { w?: number; h?: number }
  ): T[][] => {
    if (rows.length === 0) return [];
    const effW = Math.max(2, tableRect?.w ?? tableDefaultW);
    const effH = Math.max(1.2, tableRect?.h ?? tableDefaultH);
    const colWidthsIn = colPcts.map((p) => p * effW);
    const bodyAvailH = Math.max(minRowHIn, effH - tableHeaderHIn - 0.1);
    const lineIn = (fontSizePt * 1.4) / 72;
    const chunks: T[][] = [];
    let current: T[] = [];
    let usedH = 0;
    for (const row of rows) {
      const vals = getVals(row);
      let maxLines = 1;
      for (let i = 0; i < vals.length; i++) {
        const lc = estimateWrappedLines(vals[i], colWidthsIn[i] ?? 0.8, fontSizePt);
        if (lc > maxLines) maxLines = lc;
      }
      const estRowH = Math.max(minRowHIn, maxLines * lineIn + 0.15);
      if (current.length > 0 && usedH + estRowH > bodyAvailH) {
        chunks.push(current);
        current = [row];
        usedH = estRowH;
      } else {
        current.push(row);
        usedH += estRowH;
      }
    }
    if (current.length > 0) chunks.push(current);
    return chunks;
  };

  for (const { fv, fvContext, perSubstrateData } of perVariantData) {
    const fvPrefix = isMultiFlowVariant && fv ? `${fv.name} · ` : '';

    for (const { sub, items, bounds, enabledSteps } of perSubstrateData) {
      const subPrefix = isMultiWafer ? `${sub.name} · ` : '';
      const prefix = `${fvPrefix}${subPrefix}`;

      const bevelMode: DocBevelMode = template.includeBevelView
        ? template.bevelMode || 'final'
        : 'final';
      const isSideBySide = Boolean(template.includeBevelView && bevelMode === 'side-by-side');
      const shouldEmitSteps = (template.includeSteps || isSideBySide) && items.length > 0;
      const subDisplayName =
        isMultiFlowVariant && fv
          ? isMultiWafer
            ? `${fv.name} · ${sub.name}`
            : fv.name
          : isMultiWafer
          ? sub.name
          : undefined;
      const subDisplayColor =
        isMultiFlowVariant && fv ? fv.color || sub.color : isMultiWafer ? sub.color : undefined;

      if (shouldEmitSteps) {
        const perPage = template.stepsPerPage;
        const totalStepPages = Math.ceil(items.length / perPage);
        for (let i = 0; i < items.length; i += perPage) {
          const chunk = items.slice(i, i + perPage);
          const pageNum = Math.floor(i / perPage) + 1;
          pages.push({
            kind: 'steps',
            items: chunk,
            flow: sub.flow,
            globalBounds: bounds,
            includeBevelSideBySide: isSideBySide,
            projectContext: isSideBySide ? fvContext : undefined,
            substrateId: sub.id,
            substrateName: subDisplayName,
            substrateColor: subDisplayColor,
            variantName: fv?.name,
            pageIndexLabel:
              totalStepPages > 1
                ? `${prefix}${isSideBySide ? 'Cross-Section & Bevel' : 'Cross-Sections'} (${pageNum}/${totalStepPages})`
                : `${prefix}${isSideBySide ? 'Cross-Section & Bevel' : 'Cross-Sections'}`,
          });
        }
      }

      if (template.includeBevelView && bevelMode !== 'side-by-side') {
        const focusLabel =
          template.bevelFocusView === 'top-shoulder'
            ? 'Top Shoulder'
            : template.bevelFocusView === 'bottom-shoulder'
            ? 'Bottom Shoulder'
            : 'Full Bevel';
        if (bevelMode === 'step-by-step' && items.length > 0) {
          const perPage = template.stepsPerPage;
          const totalBevelPages = Math.ceil(items.length / perPage);
          for (let i = 0; i < items.length; i += perPage) {
            const chunk = items.slice(i, i + perPage);
            const pageNum = Math.floor(i / perPage) + 1;
            const titleLabel =
              chunk.length === 1
                ? `${prefix}${chunk[0].indexLabel} · ${chunk[0].title} (${focusLabel})`
                : totalBevelPages > 1
                ? `${prefix}Wafer Edge / Bevel (${focusLabel} · ${pageNum}/${totalBevelPages})`
                : `${prefix}Wafer Edge / Bevel (${focusLabel})`;
            pages.push({
              kind: 'bevel',
              titleLabel,
              flow: sub.flow,
              items: chunk,
              projectContext: fvContext,
              substrateId: sub.id,
              substrateName: subDisplayName,
              substrateColor: subDisplayColor,
              variantName: fv?.name,
            });
          }
        } else {
          pages.push({
            kind: 'bevel',
            titleLabel: `${prefix}Wafer Edge / Bevel View (${focusLabel})`,
            flow: sub.flow,
            projectContext: fvContext,
            substrateId: sub.id,
            substrateName: subDisplayName,
            substrateColor: subDisplayColor,
            variantName: fv?.name,
          });
        }
      }

      if (template.includeParamsTable && enabledSteps.length > 0) {
        const rows: DocParamRow[] = [];
        enabledSteps.forEach((s, idx) => {
          const hasVars = Boolean(s.variants && s.variants.length > 1);
          const activeVar = hasVars ? getActiveStepVariant(s) : null;
          rows.push({
            stepLabel: String(idx + 1),
            title: activeVar ? `${s.title} [${activeVar.name}]` : s.title,
            type: s.type,
            side: s.side === 'back' ? 'Back' : s.side === 'both' ? 'Both' : 'Front',
            summary: summarizeStepForTable(s, sub.flow.materials, thicknessUnit),
            tool: s.toolRecipe?.toolName || '—',
            notes: template.includeNotes ? s.notes || '' : '',
          });
          if (includeStepVariants && !isMultiFlowVariant && hasVars && s.variants) {
            const altVars = s.variants.filter((v) => !activeVar || v.id !== activeVar.id);
            altVars.forEach((variant, vIdx) => {
              const suffix = vIdx < 26 ? String.fromCharCode(98 + vIdx) : `v${vIdx + 2}`;
              const variantStep: ProcessStep = {
                ...switchStepVariant(s, variant.id),
                enabled: true,
              };
              rows.push({
                stepLabel: `${idx + 1}${suffix}`,
                title: `${variantStep.title || s.title} [Alt: ${variant.name}]`,
                type: variantStep.type,
                side:
                  variantStep.side === 'back'
                    ? 'Back'
                    : variantStep.side === 'both'
                    ? 'Both'
                    : 'Front',
                summary: summarizeStepForTable(variantStep, sub.flow.materials, thicknessUnit),
                tool: variantStep.toolRecipe?.toolName || '—',
                notes: template.includeNotes ? variantStep.notes || '' : '',
              });
            });
          }
        });
        const customParamsRect = template.layoutOverrides?.['table:params'];
        const chunks = paginateTableRows(
          rows,
          (r) =>
            template.includeNotes
              ? [r.stepLabel, r.title, r.type, r.side, r.summary, r.tool, r.notes]
              : [r.stepLabel, r.title, r.type, r.side, r.summary, r.tool],
          paramsColPcts,
          paramsFontPt,
          paramsMinRowH,
          customParamsRect
        );
        const totalChunks = chunks.length;
        chunks.forEach((chunkRows, cIdx) => {
          const chunkNum = cIdx + 1;
          pages.push({
            kind: 'params',
            rows: chunkRows,
            substrateId: sub.id,
            substrateName: isMultiWafer ? sub.name : undefined,
            substrateColor: isMultiWafer ? sub.color : undefined,
            variantName: fv?.name,
            chunkLabel:
              totalChunks > 1
                ? `${prefix}Process Parameters (${chunkNum}/${totalChunks})`
                : `${prefix}Process Parameters`,
          });
        });
      }
    }
  }

  if (template.includeSpecsTable && specs.length > 0) {
    const rows: DocSpecRow[] = specs.map((sp) => {
      const ownerName =
        isMultiWafer && sp.substrateId ? subNameById.get(sp.substrateId) : undefined;
      const baseCat = sp.customCategory || sp.category;
      return {
        name: sp.name,
        category: ownerName ? `${ownerName} · ${baseCat}` : baseCat,
        lsl: sp.lsl !== undefined ? String(sp.lsl) : '—',
        target: sp.target !== undefined ? String(sp.target) : '—',
        usl: sp.usl !== undefined ? String(sp.usl) : '—',
        unit: sp.unit || '',
        metrology: sp.metrologyMethod || '—',
      };
    });
    const customSpecsRect = template.layoutOverrides?.['table:specs'];
    const chunks = paginateTableRows(
      rows,
      (r) => [r.name, r.category, r.lsl, r.target, r.usl, r.unit, r.metrology],
      specsColPcts,
      specsFontPt,
      specsMinRowH,
      customSpecsRect
    );
    const totalChunks = chunks.length;
    chunks.forEach((chunkRows, cIdx) => {
      const chunkNum = cIdx + 1;
      pages.push({
        kind: 'specs',
        rows: chunkRows,
        chunkLabel:
          totalChunks > 1
            ? `Process Specifications (${chunkNum}/${totalChunks})`
            : 'Process Specifications',
      });
    });
  }

  return { pages, stepItems: allStepItems, globalBounds, substrates };
}

function getBatchRenderOptions(
  template: DocTemplateConfig,
  thicknessUnit: ThicknessUnit,
  forceSolid?: boolean,
  customZConfig?: CustomZZonesConfig,
  fixedLegendRows?: number,
  legendFormulaOnly?: boolean
): BatchExportOptions {
  return {
    format: template.graphicMode === 'png' ? 'png' : 'svg',
    theme: template.theme,
    delivery: 'individual',
    pngScale: template.pngScale,
    // Force solid fills in SVG/vector mode because PPTX/PDF drop SVG <pattern> hatch tiles
    renderMode: forceSolid ? 'solid' : template.renderMode,
    showOutlines: template.showOutlines,
    showHeader: true,
    showAxes: template.showAxes,
    showLegend: template.showLegend,
    legendFormulaOnly,
    fixedLegendRows,
    sharedScale: template.sharedScale,
    zScaleMode: template.zScaleMode,
    customZConfig,
    thicknessUnit,
    fontScale: template.fontScale ?? 1,
  };
}

export function buildFlowchartExportOptions(
  substrates: ProjectSubstrate[],
  template: DocTemplateConfig,
  thicknessUnit: ThicknessUnit,
  projectContext?: SimulationProjectContext,
  customZConfig?: CustomZZonesConfig,
  forceSolid?: boolean,
  extra?: {
    includeAltVariants?: boolean;
    compareFlowVariants?: {
      project: ProcessProject;
      substrateId: string;
      variants: ProcessFlowVariant[];
    };
    legendFormulaOnly?: boolean;
  }
): FlowchartExportOptions {
  return {
    substrates,
    projectContext,
    theme: template.theme,
    renderMode: forceSolid ? 'solid' : template.renderMode,
    showOutlines: template.showOutlines,
    showLegend: template.showLegend,
    legendFormulaOnly: extra?.legendFormulaOnly,
    includeSubstrate: template.includeSubstrate,
    bookmarkedOnly: template.bookmarkedOnly,
    sharedScale: template.sharedScale,
    zScaleMode: template.zScaleMode,
    customZConfig,
    thicknessUnit,
    flowMode: template.flowchartMode || 'horizontal',
    snakeCols:
      template.flowchartMode === 'snake-2' || template.flowchartMode === 'snake-3'
        ? template.flowchartCols ?? (template.flowchartMode === 'snake-2' ? 2 : 3)
        : undefined,
    blockLastStepOnly: Boolean(template.flowchartGroupByBlock),
    hideBlockStepList: !template.flowchartShowBlockSteps,
    includeAltVariants: extra?.includeAltVariants,
    compareFlowVariants: extra?.compareFlowVariants,
    fontScale: template.fontScale ?? 1,
  };
}

export function resolveStepItemForBevel(
  flow: ProcessFlow,
  item: BatchStepItem
): { flow: ProcessFlow; stepIndex: number; isAltVariant: boolean } {
  if (item.key === 'step_00_substrate') {
    return { flow, stepIndex: -1, isAltVariant: false };
  }
  const varMarker = '__var_';
  const varPos = item.key.indexOf(varMarker);
  if (varPos !== -1) {
    const baseStepId = item.key.slice(0, varPos);
    const variantId = item.key.slice(varPos + varMarker.length);
    const rawIdx = flow.steps.findIndex((s) => s.id === baseStepId);
    if (rawIdx >= 0) {
      const targetStep = flow.steps[rawIdx];
      const variantStep: ProcessStep = {
        ...switchStepVariant(targetStep, variantId),
        enabled: true,
      };
      const variantFlow: ProcessFlow = {
        ...flow,
        steps: flow.steps.map((s, idx) => (idx === rawIdx ? variantStep : s)),
      };
      return { flow: variantFlow, stepIndex: rawIdx, isAltVariant: true };
    }
  }
  const rawIdx = flow.steps.findIndex((s) => s.id === item.key);
  return {
    flow,
    stepIndex: rawIdx >= 0 ? rawIdx : -1,
    isAltVariant: false,
  };
}

export function buildWaferEdgeExportOptions(
  template: DocTemplateConfig,
  thicknessUnit: ThicknessUnit,
  projectContext?: SimulationProjectContext,
  forceSolid?: boolean,
  substrateLabel?: string,
  extra?: {
    stepIndex?: number;
    isFinalSnapshot?: boolean;
    subtitleOverride?: string;
    precomputedSim?: WaferEdgeSimulationResult;
    idSuffix?: string;
    showLegendOverride?: boolean;
    legendFormulaOnly?: boolean;
  }
): WaferEdgeExportOptions {
  return {
    theme: template.theme,
    renderMode: forceSolid ? 'solid' : template.renderMode,
    showOutlines: template.showOutlines,
    showLegend: extra?.showLegendOverride ?? template.showLegend,
    legendFormulaOnly: extra?.legendFormulaOnly,
    focusView: template.bevelFocusView || 'full-bevel',
    showHardwareOverlays: template.bevelShowHardware !== false,
    showAnnotations: template.bevelShowAnnotations !== false,
    thicknessUnit,
    projectContext,
    substrateLabel,
    stepIndex: extra?.stepIndex,
    isFinalSnapshot: extra?.isFinalSnapshot,
    subtitleOverride: extra?.subtitleOverride,
    precomputedSim: extra?.precomputedSim,
    idSuffix: extra?.idSuffix,
    fontScale: template.fontScale ?? 1,
  };
}

function escapeLegendXml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function shouldUseUnifiedLegend(
  page: DocPage,
  template: DocTemplateConfig
): boolean {
  if (!template.showLegend || template.unifiedLegend === false) return false;
  if (page.kind === 'steps') {
    return (
      page.items.length > 1 ||
      Boolean(page.includeBevelSideBySide && page.items.length > 0)
    );
  }
  if (page.kind === 'bevel') {
    return Boolean(page.items && page.items.length > 1);
  }
  return false;
}

export function collectSlideLegendMaterials(
  page: DocPage,
  fallbackFlow: ProcessFlow,
  fallbackCtx?: SimulationProjectContext
): Material[] {
  const seen = new Set<string>();
  const out: Material[] = [];
  const addMat = (mat: Material) => {
    if (!mat?.id || seen.has(mat.id)) return;
    seen.add(mat.id);
    out.push(mat);
  };

  if (page.kind === 'steps') {
    const stepFlow = page.flow || fallbackFlow;
    for (const item of page.items) {
      for (const poly of item.polygons) {
        addMat(getMaterialById(stepFlow.materials, poly.materialId));
      }
    }
    if (page.includeBevelSideBySide && page.items.length > 0) {
      const bCtx = page.projectContext ?? fallbackCtx;
      for (const item of page.items) {
        const resolved = resolveStepItemForBevel(stepFlow, item);
        const sim = getCachedWaferEdgeSimulation(resolved.flow, bCtx);
        for (const m of getWaferEdgeLegendMaterials(resolved.flow, resolved.stepIndex, bCtx, sim)) {
          addMat(m);
        }
      }
    }
  } else if (page.kind === 'bevel') {
    const bFlow = page.flow || fallbackFlow;
    const bCtx = page.projectContext ?? fallbackCtx;
    if (page.items && page.items.length > 0) {
      for (const item of page.items) {
        const resolved = resolveStepItemForBevel(bFlow, item);
        const sim = getCachedWaferEdgeSimulation(resolved.flow, bCtx);
        for (const m of getWaferEdgeLegendMaterials(resolved.flow, resolved.stepIndex, bCtx, sim)) {
          addMat(m);
        }
      }
    } else {
      const sim = getCachedWaferEdgeSimulation(bFlow, bCtx);
      for (const m of getWaferEdgeLegendMaterials(bFlow, undefined, bCtx, sim)) {
        addMat(m);
      }
    }
  }

  return out;
}

export function getUnifiedLegendLayout(
  areaX: number,
  areaY: number,
  areaW: number,
  areaH: number,
  matCount: number,
  fontScale = 1
): { contentH: number; legendRect: DocRect; cols: number; rows: number } {
  const fs = Math.max(0.7, Math.min(1.6, fontScale));
  const minColIn = 1.55 * Math.max(1, fs * 0.92);
  const cols = Math.max(2, Math.min(8, Math.floor(areaW / minColIn)));
  const rows = Math.max(1, Math.ceil(Math.max(1, matCount) / cols));
  const gap = 0.1;
  const headerH = 0.24 * Math.max(0.95, fs * 0.96);
  const rowH = 0.23 * Math.max(0.95, fs * 1.05);
  const maxLegendH = Math.min(1.8, areaH * 0.38);
  const legendH = Math.min(maxLegendH, headerH + rows * rowH);
  return {
    contentH: Math.max(1.2, areaH - legendH - gap),
    legendRect: {
      x: areaX,
      y: areaY + areaH - legendH,
      w: areaW,
      h: legendH,
    },
    cols,
    rows,
  };
}

export function renderUnifiedLegendSvg(
  materials: Material[],
  options: {
    theme: 'paper' | 'dark';
    renderMode: 'hatch' | 'solid';
    showOutlines: boolean;
    widthIn: number;
    heightIn: number;
    cols: number;
    idSuffix?: string;
    fontScale?: number;
    legendFormulaOnly?: boolean;
  }
): { svg: string; width: number; height: number } {
  const INCH = 96;
  const width = Math.max(240, Math.round(options.widthIn * INCH));
  const height = Math.max(36, Math.round(options.heightIn * INCH));
  const isPaper = options.theme === 'paper';
  const cardBg = isPaper ? '#F8FAFC' : '#1E293B';
  const borderCol = isPaper ? '#CBD5E1' : '#334155';
  const labelCol = isPaper ? '#475569' : '#94A3B8';
  const textCol = isPaper ? '#0F172A' : '#E2E8F0';
  const patPrefix = `uleg_mat_${options.idSuffix || ''}`;

  const materialIds = new Set(materials.map((m) => m.id));
  const defMaterials = [
    ...materials,
    ...DEFAULT_MATERIALS.filter((m) => !materialIds.has(m.id)),
  ];
  const defs =
    options.renderMode === 'hatch'
      ? `<defs>${defMaterials
          .map((mat) => {
            const pid = `${patPrefix}${escapeLegendXml(mat.id)}`;
            const baseColor = escapeLegendXml(mat.color || '#64748b');
            let overlay = '';
            switch (mat.pattern) {
              case 'diagonal-right':
                overlay = `<line x1="0" y1="0" x2="10" y2="10" stroke="#000" stroke-width="1.1" stroke-opacity="0.22" />`;
                break;
              case 'diagonal-left':
                overlay = `<line x1="10" y1="0" x2="0" y2="10" stroke="#000" stroke-width="1.1" stroke-opacity="0.22" />`;
                break;
              case 'crosshatch':
                overlay = `<path d="M 0 0 L 10 10 M 10 0 L 0 10" stroke="#000" stroke-width="0.9" stroke-opacity="0.24" />`;
                break;
              case 'dots':
                overlay = `<circle cx="5" cy="5" r="1.4" fill="#000" fill-opacity="0.25" />`;
                break;
              case 'horizontal':
                overlay = `<line x1="0" y1="5" x2="10" y2="5" stroke="#000" stroke-width="1" stroke-opacity="0.22" />`;
                break;
              case 'vertical':
                overlay = `<line x1="5" y1="0" x2="5" y2="10" stroke="#000" stroke-width="1" stroke-opacity="0.22" />`;
                break;
              case 'stipple':
                overlay = `<circle cx="2.5" cy="2.5" r="0.9" fill="#000" fill-opacity="0.25" /><circle cx="7.5" cy="7.5" r="0.9" fill="#000" fill-opacity="0.25" />`;
                break;
              default:
                break;
            }
            return `<pattern id="${pid}" width="10" height="10" patternUnits="userSpaceOnUse"><rect width="10" height="10" fill="${baseColor}" />${overlay}</pattern>`;
          })
          .join('')}</defs>`
      : '';

  const fs = Math.max(0.7, Math.min(1.6, options.fontScale ?? 1));
  const headerFont = +(9.5 * fs).toFixed(2);
  const itemFont = +(10.5 * fs).toFixed(2);
  const padX = 14;
  const headerY = Math.round(headerFont + 6);
  const rows = Math.max(1, Math.ceil(materials.length / Math.max(1, options.cols)));
  const cols = Math.max(1, options.cols);
  const availW = Math.max(80, width - padX * 2);
  const colW = availW / cols;
  const bodyTop = Math.round(headerY + Math.max(7, itemFont * 0.55));
  const availBodyH = Math.max(18, height - bodyTop - 6);
  const rowH = Math.max(14, availBodyH / rows);
  const itemLineH = Math.min(rowH * 0.56, Math.max(10, itemFont * 1.15));
  const maxChars = Math.max(6, Math.floor((colW - 26) / Math.max(3.5, itemFont * 0.56)));

  const wrapLeg = (raw: string, maxLines: number): string[] => {
    const clean = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!clean) return [];
    if (clean.length <= maxChars) return [clean];
    if (maxLines <= 1) return [`${clean.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`];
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
  };

  const allowTwoLines = rowH >= itemFont * 2.15;
  const itemsSvg = materials
    .map((mat, i) => {
      const r = Math.floor(i / cols);
      const c = i % cols;
      const x = padX + c * colW;
      const cy = bodyTop + r * rowH + rowH / 2;
      const swFill =
        options.renderMode === 'hatch'
          ? `url(#${patPrefix}${escapeLegendXml(mat.id)})`
          : escapeLegendXml(mat.color || '#64748b');
      const stroke = options.showOutlines
        ? escapeLegendXml(mat.strokeColor || borderCol)
        : borderCol;
      const lines = wrapLeg(
        getMaterialLegendLabel(mat, options.legendFormulaOnly),
        allowTwoLines ? 2 : 1
      );
      const totalTextH = (lines.length - 1) * itemLineH;
      const firstBaseY = cy + itemFont * 0.34 - totalTextH / 2;
      const tspans = lines
        .map(
          (ln, li) =>
            `<tspan x="${(x + 20).toFixed(1)}" y="${(firstBaseY + li * itemLineH).toFixed(1)}">${escapeLegendXml(ln)}</tspan>`
        )
        .join('');
      return (
        `<rect x="${x.toFixed(1)}" y="${(cy - 5).toFixed(1)}" width="14" height="10" rx="2" fill="${swFill}" stroke="${stroke}" stroke-width="0.9" />` +
        `<text fill="${textCol}" font-size="${itemFont}" font-weight="500" font-family="Plus Jakarta Sans, system-ui, sans-serif">${tspans}</text>`
      );
    })
    .join('');

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    defs +
    `<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="6" fill="${cardBg}" stroke="${borderCol}" stroke-width="1" />` +
    `<text x="${padX}" y="${headerY}" fill="${labelCol}" font-size="${headerFont}" font-weight="700" letter-spacing="0.06em" font-family="Plus Jakarta Sans, system-ui, sans-serif">MATERIALS</text>` +
    itemsSvg +
    `</svg>`;

  return { svg, width, height };
}

function rasterizeSvgToPngDataUrl(
  svg: string,
  width: number,
  height: number,
  scale: number,
  afterDraw?: (ctx: CanvasRenderingContext2D, effScale: number) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    let objectUrl: string | null = null;
    let triedDataUrlFallback = false;
    const dataUrlSource = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    try {
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
        objectUrl = URL.createObjectURL(blob);
      }
    } catch {
      objectUrl = null;
    }

    const cleanup = () => {
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = null;
      }
    };

    const retryWithDataUrl = (): boolean => {
      if (!triedDataUrlFallback && objectUrl) {
        triedDataUrlFallback = true;
        cleanup();
        img.src = dataUrlSource;
        return true;
      }
      return false;
    };

    const drawToPng = () => {
      try {
        if (img.naturalWidth === 0 || img.naturalHeight === 0) {
          if (retryWithDataUrl()) return;
          cleanup();
          reject(new Error('SVG rasterization produced an empty image.'));
          return;
        }
        const safeW = Math.max(1, width);
        const safeH = Math.max(1, height);
        const MAX_DIM = 4096;
        const MAX_AREA = 16_000_000;
        let effScale = scale;
        if (safeW * effScale > MAX_DIM) effScale = MAX_DIM / safeW;
        if (safeH * effScale > MAX_DIM) effScale = Math.min(effScale, MAX_DIM / safeH);
        if (safeW * effScale * (safeH * effScale) > MAX_AREA) {
          effScale = Math.min(effScale, Math.sqrt(MAX_AREA / (safeW * safeH)));
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(safeW * effScale));
        canvas.height = Math.max(1, Math.round(safeH * effScale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          cleanup();
          reject(new Error('Could not initialize 2D canvas context.'));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        if (afterDraw) {
          ctx.save();
          ctx.scale(canvas.width / safeW, canvas.height / safeH);
          afterDraw(ctx, effScale);
          ctx.restore();
        }
        const dataUrl = canvas.toDataURL('image/png');
        cleanup();
        if (!dataUrl || !dataUrl.startsWith('data:image/png')) {
          reject(new Error('Canvas PNG export returned invalid image data.'));
          return;
        }
        resolve(dataUrl);
      } catch (err) {
        cleanup();
        reject(err);
      }
    };

    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().catch(() => undefined).finally(drawToPng);
      } else {
        drawToPng();
      }
    };
    img.onerror = () => {
      if (retryWithDataUrl()) return;
      cleanup();
      reject(new Error('Failed to rasterize SVG cross-section.'));
    };
    img.src = objectUrl ?? dataUrlSource;
  });
}

async function rasterizeFlowchartToPngDataUrl(
  fcOpts: FlowchartExportOptions,
  scale: number
): Promise<{ dataUrl: string; width: number; height: number }> {
  // Always rasterize a solid base SVG (no <pattern> elements) to avoid browser
  // bugs where SVG <pattern> fills inside <clipPath>/<g transform> fail to
  // paint when drawn via <img> -> <canvas>, then overlay hatch fills natively.
  const baseRendered =
    fcOpts.renderMode === 'hatch'
      ? renderFlowchartSvg({ ...fcOpts, renderMode: 'solid' })
      : renderFlowchartSvg(fcOpts);
  const dataUrl = await rasterizeSvgToPngDataUrl(
    baseRendered.svg,
    baseRendered.width,
    baseRendered.height,
    scale,
    fcOpts.renderMode === 'hatch'
      ? (ctx, effScale) =>
          drawFlowchartHatchOverlayToCanvas(ctx, baseRendered.scene, fcOpts, effScale)
      : undefined
  );
  return { dataUrl, width: baseRendered.width, height: baseRendered.height };
}

function svgToBase64DataUrl(svg: string): string {
  const bytes = new TextEncoder().encode(svg);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `data:image/svg+xml;base64,${btoa(binary)}`;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return [r || 0, g || 0, b || 0];
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return [Number.isFinite(r) ? r : 120, Number.isFinite(g) ? g : 120, Number.isFinite(b) ? b : 120];
  }
  return [100, 116, 139];
}

interface ExportLogoMetrics {
  dataUrl: string;
  w: number;
  h: number;
  naturalW: number;
  naturalH: number;
}

export function fitLogoBox(
  naturalW: number,
  naturalH: number,
  maxW: number,
  maxH: number
): { w: number; h: number } {
  if (!naturalW || !naturalH || naturalW <= 0 || naturalH <= 0) {
    return { w: maxH, h: maxH };
  }
  const aspect = naturalW / naturalH;
  let w = maxW;
  let h = w / aspect;
  if (h > maxH) {
    h = maxH;
    w = h * aspect;
  }
  return { w, h };
}

function prepareLogoForExport(
  dataUrl: string,
  maxW: number,
  maxH: number
): Promise<ExportLogoMetrics | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const nw = img.naturalWidth || img.width || 1;
      const nh = img.naturalHeight || img.height || 1;
      const box = fitLogoBox(nw, nh, maxW, maxH);
      // Rasterize to a crisp PNG data URL so jsPDF and PowerPoint always embed
      // any uploaded format (PNG, JPEG, SVG, WebP) with exact natural proportions.
      try {
        const targetMaxPx = 640;
        const scale = Math.min(4, targetMaxPx / Math.max(nw, nh));
        const cw = Math.max(1, Math.round(nw * scale));
        const ch = Math.max(1, Math.round(nh * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, cw, ch);
          resolve({
            dataUrl: canvas.toDataURL('image/png'),
            w: box.w,
            h: box.h,
            naturalW: nw,
            naturalH: nh,
          });
          return;
        }
      } catch {
        // Fallback to original data URL if canvas export is unavailable
      }
      resolve({ dataUrl, w: box.w, h: box.h, naturalW: nw, naturalH: nh });
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

function fitContainRect(
  srcW: number,
  srcH: number,
  box: { x: number; y: number; w: number; h: number }
): { x: number; y: number; w: number; h: number } {
  const aspect = Math.max(1, srcW) / Math.max(1, srcH);
  let w = box.w;
  let h = w / aspect;
  if (h > box.h) {
    h = box.h;
    w = h * aspect;
  }
  return {
    x: box.x + (box.w - w) / 2,
    y: box.y + (box.h - h) / 2,
    w,
    h,
  };
}

export function getGridRects(
  areaX: number,
  areaY: number,
  areaW: number,
  areaH: number,
  count: number,
  gap: number
): Array<{ x: number; y: number; w: number; h: number }> {
  if (count <= 1) return [{ x: areaX, y: areaY, w: areaW, h: areaH }];
  if (count === 2) {
    const cellW = (areaW - gap) / 2;
    return [
      { x: areaX, y: areaY, w: cellW, h: areaH },
      { x: areaX + cellW + gap, y: areaY, w: cellW, h: areaH },
    ];
  }
  const cols = 2;
  const rows = Math.ceil(count / cols);
  const cellW = (areaW - gap * (cols - 1)) / cols;
  const cellH = (areaH - gap * (rows - 1)) / rows;
  const out: Array<{ x: number; y: number; w: number; h: number }> = [];
  for (let i = 0; i < count; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    out.push({
      x: areaX + c * (cellW + gap),
      y: areaY + r * (cellH + gap),
      w: cellW,
      h: cellH,
    });
  }
  return out;
}

export function getSideBySideRects(
  areaX: number,
  areaY: number,
  areaW: number,
  areaH: number,
  orientation: 'landscape' | 'portrait',
  gap = 0.2
): [DocRect, DocRect] {
  if (orientation === 'portrait') {
    const cellH = (areaH - gap) / 2;
    return [
      { x: areaX, y: areaY, w: areaW, h: cellH },
      { x: areaX, y: areaY + cellH + gap, w: areaW, h: cellH },
    ];
  }
  const cellW = (areaW - gap) / 2;
  return [
    { x: areaX, y: areaY, w: cellW, h: areaH },
    { x: areaX + cellW + gap, y: areaY, w: cellW, h: areaH },
  ];
}

export function getSideBySideGridRects(
  areaX: number,
  areaY: number,
  areaW: number,
  areaH: number,
  count: number,
  orientation: 'landscape' | 'portrait',
  outerGap = 0.24,
  innerGap = 0.12
): Array<{ step: DocRect; bevel: DocRect }> {
  if (count <= 1) {
    const [step, bevel] = getSideBySideRects(areaX, areaY, areaW, areaH, orientation, 0.2);
    return [{ step, bevel }];
  }
  const cells: DocRect[] =
    count === 2
      ? (() => {
          const rowH = (areaH - outerGap) / 2;
          return [
            { x: areaX, y: areaY, w: areaW, h: rowH },
            { x: areaX, y: areaY + rowH + outerGap, w: areaW, h: rowH },
          ];
        })()
      : getGridRects(areaX, areaY, areaW, areaH, count, outerGap);

  const pairGap = count >= 3 ? Math.min(innerGap, 0.1) : innerGap;
  return cells.map((cell) => {
    const cellOrientation: 'landscape' | 'portrait' =
      cell.w / Math.max(0.01, cell.h) >= 1.85 ? 'landscape' : 'portrait';
    const [step, bevel] = getSideBySideRects(
      cell.x,
      cell.y,
      cell.w,
      cell.h,
      cellOrientation,
      pairGap
    );
    return { step, bevel };
  });
}

export async function exportDocumentPptx(
  flow: ProcessFlow,
  pages: DocPage[],
  template: DocTemplateConfig,
  thicknessUnit: ThicknessUnit,
  globalBounds?: { minY: number; maxY: number },
  onProgress?: (p: DocExportProgress) => void,
  customZConfig?: CustomZZonesConfig,
  projectContext?: SimulationProjectContext,
  documentTitle?: string,
  legendFormulaOnly?: boolean
): Promise<string> {
  const { default: PptxGenJS } = await import('pptxgenjs');
  const pptx = new PptxGenJS();
  const dims = getPageDimensionsInches(template.pageSize);
  const layoutName = `CUSTOM_${Math.round(dims.width * 100)}x${Math.round(dims.height * 100)}`;
  pptx.defineLayout({ name: layoutName, width: dims.width, height: dims.height });
  pptx.layout = layoutName;
  const docTitle = documentTitle || flow.title;
  pptx.title = docTitle;
  pptx.author = 'MicroFlow CAD';

  const isDark = template.theme === 'dark';
  const bgHex = isDark ? '0F172A' : 'FFFFFF';
  const cardBgHex = isDark ? '1E293B' : 'F8FAFC';
  const borderHex = isDark ? '334155' : 'CBD5E1';
  const textPrimary = isDark ? 'F8FAFC' : '0F172A';
  const textMuted = isDark ? '94A3B8' : '475569';
  const accentHex = template.accentColor.replace('#', '').toUpperCase();

  const fixedLegendRows = template.showLegend
    ? computeFixedLegendRows(pages.flatMap((p) => (p.kind === 'steps' ? p.items : [])))
    : 0;
  const batchOpts = getBatchRenderOptions(
    template,
    thicknessUnit,
    template.graphicMode === 'svg',
    customZConfig,
    fixedLegendRows,
    legendFormulaOnly
  );
  const totalPages = pages.length;

  const headerLogo = template.logoDataUrl
    ? await prepareLogoForExport(template.logoDataUrl, 1.15, 0.38)
    : null;
  const coverLogo = template.logoDataUrl
    ? await prepareLogoForExport(template.logoDataUrl, 2.8, 0.9)
    : null;

  const getBevelSim = getCachedWaferEdgeSimulation;

  for (let pIdx = 0; pIdx < totalPages; pIdx++) {
    const page = pages[pIdx];
    onProgress?.({
      completed: pIdx,
      total: totalPages,
      label: `Building slide ${pIdx + 1} of ${totalPages}...`,
    });

    const slide = pptx.addSlide();
    slide.background = { color: bgHex };

    const ov = template.layoutOverrides;

    const addChrome = (sectionLabel: string) => {
      // Top accent bar
      slide.addShape(pptx.ShapeType.rect, {
        x: 0,
        y: 0,
        w: dims.width,
        h: 0.08,
        fill: { color: accentHex },
        line: { type: 'none' },
      });
      if (headerLogo) {
        const logoBox = resolveDocElementRect(ov, 'chrome:logo', {
          x: 0.45,
          y: 0.19,
          w: headerLogo.w,
          h: 0.38,
        });
        const fit = fitLogoBox(headerLogo.naturalW, headerLogo.naturalH, logoBox.w, logoBox.h);
        slide.addImage({
          data: headerLogo.dataUrl,
          x: logoBox.x,
          y: logoBox.y + (logoBox.h - fit.h) / 2,
          w: fit.w,
          h: fit.h,
        });
      }
      const titleX = headerLogo ? 0.45 + headerLogo.w + 0.16 : 0.45;
      const headerRect = resolveDocElementRect(ov, 'chrome:header', {
        x: titleX,
        y: 0.18,
        w: dims.width - titleX - 2.6,
        h: 0.22,
      });
      const docFs = (base: number) =>
        +(base * Math.max(0.7, Math.min(1.6, template.fontScale ?? 1))).toFixed(2);
      slide.addText(template.headerText || docTitle, {
        x: headerRect.x,
        y: headerRect.y,
        w: headerRect.w,
        h: headerRect.h,
        fontSize: docFs(9),
        bold: true,
        color: accentHex,
        fontFace: 'Calibri',
      });
      const titleRect = resolveDocElementRect(ov, 'chrome:title', {
        x: titleX,
        y: 0.36,
        w: dims.width - titleX - 1.2,
        h: 0.32,
      });
      slide.addText(sectionLabel, {
        x: titleRect.x,
        y: titleRect.y,
        w: titleRect.w,
        h: titleRect.h,
        fontSize: docFs(16),
        bold: true,
        color: textPrimary,
        fontFace: 'Calibri',
      });
      // Footer
      slide.addShape(pptx.ShapeType.line, {
        x: 0.45,
        y: dims.height - 0.42,
        w: dims.width - 0.9,
        h: 0,
        line: { color: borderHex, width: 0.75 },
      });
      if (template.footerText) {
        const footerRect = resolveDocElementRect(ov, 'chrome:footer', {
          x: 0.45,
          y: dims.height - 0.36,
          w: dims.width - 2.2,
          h: 0.24,
        });
        slide.addText(template.footerText, {
          x: footerRect.x,
          y: footerRect.y,
          w: footerRect.w,
          h: footerRect.h,
          fontSize: docFs(8.5),
          color: textMuted,
          fontFace: 'Calibri',
        });
      }
      if (template.showPageNumbers) {
        const pageNumRect = resolveDocElementRect(ov, 'chrome:pageNum', {
          x: dims.width - 1.35,
          y: dims.height - 0.36,
          w: 0.9,
          h: 0.24,
        });
        slide.addText(`${pIdx + 1} / ${totalPages}`, {
          x: pageNumRect.x,
          y: pageNumRect.y,
          w: pageNumRect.w,
          h: pageNumRect.h,
          fontSize: docFs(8.5),
          align: 'right',
          color: textMuted,
          fontFace: 'Calibri',
        });
      }
    };

    if (page.kind === 'cover') {
      slide.addShape(pptx.ShapeType.rect, {
        x: 0,
        y: 0,
        w: 0.22,
        h: dims.height,
        fill: { color: accentHex },
        line: { type: 'none' },
      });
      if (coverLogo) {
        const logoBox = resolveDocElementRect(ov, 'cover:logo', {
          x: 0.8,
          y: 0.75,
          w: coverLogo.w,
          h: 0.9,
        });
        const fit = fitLogoBox(coverLogo.naturalW, coverLogo.naturalH, logoBox.w, logoBox.h);
        slide.addImage({
          data: coverLogo.dataUrl,
          x: logoBox.x,
          y: logoBox.y + (logoBox.h - fit.h) / 2,
          w: fit.w,
          h: fit.h,
        });
      }
      const coverHeaderRect = resolveDocElementRect(ov, 'cover:header', {
        x: 0.8,
        y: coverLogo ? 1.85 : 1.5,
        w: dims.width - 1.6,
        h: 0.32,
      });
      const coverFs = (base: number) =>
        +(base * Math.max(0.7, Math.min(1.6, template.fontScale ?? 1))).toFixed(2);
      slide.addText(template.headerText || 'MicroFlow Process Report', {
        x: coverHeaderRect.x,
        y: coverHeaderRect.y,
        w: coverHeaderRect.w,
        h: coverHeaderRect.h,
        fontSize: coverFs(12),
        bold: true,
        color: accentHex,
        fontFace: 'Calibri',
      });
      const coverTitleRect = resolveDocElementRect(ov, 'cover:title', {
        x: 0.8,
        y: coverLogo ? 2.22 : 1.9,
        w: dims.width - 1.6,
        h: 1.0,
      });
      slide.addText(page.title, {
        x: coverTitleRect.x,
        y: coverTitleRect.y,
        w: coverTitleRect.w,
        h: coverTitleRect.h,
        fontSize: coverFs(32),
        bold: true,
        color: textPrimary,
        fontFace: 'Calibri',
      });
      const coverSubRect = resolveDocElementRect(ov, 'cover:subtitle', {
        x: 0.8,
        y: coverLogo ? 3.25 : 2.95,
        w: dims.width - 2.2,
        h: 0.9,
      });
      slide.addText(page.subtitle, {
        x: coverSubRect.x,
        y: coverSubRect.y,
        w: coverSubRect.w,
        h: coverSubRect.h,
        fontSize: coverFs(14),
        color: textMuted,
        fontFace: 'Calibri',
      });
      const statsRect = resolveDocElementRect(ov, 'cover:stats', {
        x: 0.8,
        y: dims.height - 1.65,
        w: dims.width - 1.6,
        h: 0.82,
      });
      const cards = [
        { label: page.waferCardLabel || 'SUBSTRATE', value: page.waferLabel },
        { label: 'ENABLED STEPS', value: `${page.stepCount}` },
        { label: 'PHOTOMASKS', value: `${page.maskCount}` },
        { label: 'PROCESS SPECS', value: `${page.specCount}` },
      ];
      const cardGap = 0.2;
      const cw = Math.max(0.5, (statsRect.w - cardGap * 3) / 4);
      cards.forEach((c, ci) => {
        const cx = statsRect.x + ci * (cw + cardGap);
        slide.addShape(pptx.ShapeType.roundRect, {
          x: cx,
          y: statsRect.y,
          w: cw,
          h: statsRect.h,
          fill: { color: cardBgHex },
          line: { color: borderHex, width: 0.75 },
          rectRadius: 0.08,
        });
        slide.addText(c.label, {
          x: cx + 0.14,
          y: statsRect.y + 0.12,
          w: cw - 0.28,
          h: 0.2,
          fontSize: coverFs(8),
          bold: true,
          color: accentHex,
          fontFace: 'Calibri',
        });
        slide.addText(c.value, {
          x: cx + 0.14,
          y: statsRect.y + 0.34,
          w: cw - 0.28,
          h: Math.max(0.24, statsRect.h - 0.44),
          fontSize: coverFs(12),
          bold: true,
          color: textPrimary,
          fontFace: 'Calibri',
        });
      });
      if (template.footerText) {
        const coverFooterRect = resolveDocElementRect(ov, 'cover:footer', {
          x: 0.8,
          y: dims.height - 0.45,
          w: dims.width - 1.6,
          h: 0.25,
        });
        slide.addText(template.footerText, {
          x: coverFooterRect.x,
          y: coverFooterRect.y,
          w: coverFooterRect.w,
          h: coverFooterRect.h,
          fontSize: coverFs(9),
          color: textMuted,
          fontFace: 'Calibri',
        });
      }
    } else if (page.kind === 'flowchart') {
      addChrome(page.titleLabel);
      const r = resolveDocElementRect(ov, 'flowchart:canvas', {
        x: 0.45,
        y: 0.82,
        w: dims.width - 0.9,
        h: dims.height - 1.38,
      });
      const fcOpts = buildFlowchartExportOptions(
        page.substrates,
        template,
        thicknessUnit,
        page.projectContext ?? projectContext,
        customZConfig,
        template.graphicMode === 'svg',
        {
          includeAltVariants: page.includeAltVariants,
          compareFlowVariants: page.compareFlowVariants,
          legendFormulaOnly,
        }
      );
      const fcRes =
        template.graphicMode === 'svg'
          ? (() => {
              const rendered = renderFlowchartSvg(fcOpts);
              return {
                dataUrl: svgToBase64DataUrl(rendered.svg),
                width: rendered.width,
                height: rendered.height,
              };
            })()
          : await rasterizeFlowchartToPngDataUrl(fcOpts, template.pngScale);
      const fcFit = fitContainRect(fcRes.width, fcRes.height, r);
      slide.addImage({
        data: fcRes.dataUrl,
        x: fcFit.x,
        y: fcFit.y,
        w: fcFit.w,
        h: fcFit.h,
      });
    } else if (page.kind === 'steps') {
      const subPrefix = page.substrateName ? `${page.substrateName} · ` : '';
      addChrome(
        page.items.length === 1
          ? `${subPrefix}${page.items[0].indexLabel} · ${page.items[0].title}`
          : page.pageIndexLabel
      );
      const areaX = 0.45;
      const areaY = 0.82;
      const areaW = dims.width - 0.9;
      const rawAreaH = dims.height - 1.38;
      const stepFlow = page.flow || flow;
      const stepBounds = page.globalBounds ?? globalBounds;
      const useUnified = shouldUseUnifiedLegend(page, template);
      const unifiedMats = useUnified
        ? collectSlideLegendMaterials(page, stepFlow, page.projectContext ?? projectContext)
        : [];
      const unifiedLayout =
        unifiedMats.length > 0
          ? getUnifiedLegendLayout(areaX, areaY, areaW, rawAreaH, unifiedMats.length, template.fontScale ?? 1)
          : null;
      const areaH = unifiedLayout ? unifiedLayout.contentH : rawAreaH;
      const cardBatchOpts: BatchExportOptions = unifiedLayout
        ? { ...batchOpts, showLegend: false, fixedLegendRows: 0 }
        : batchOpts;

      if (page.includeBevelSideBySide && page.items.length > 0) {
        const pairRects = getSideBySideGridRects(
          areaX,
          areaY,
          areaW,
          areaH,
          page.items.length,
          dims.orientation
        );
        const bCtx = page.projectContext ?? projectContext;
        for (let i = 0; i < page.items.length; i++) {
          const item = page.items[i];
          const pair = pairRects[i];
          const csRect = resolveDocElementRect(ov, `step:${pIdx}:${i}`, pair.step);
          const bevelRect = resolveDocElementRect(ov, `stepBevel:${pIdx}:${i}`, pair.bevel);

          const csRendered = renderBatchStepSvg(item, stepFlow, cardBatchOpts, stepBounds);
          const csImg =
            template.graphicMode === 'svg'
              ? svgToBase64DataUrl(csRendered.svg)
              : await rasterizeSvgToPngDataUrl(
                  csRendered.svg,
                  csRendered.width,
                  csRendered.height,
                  template.pngScale
                );
          const csFit = fitContainRect(csRendered.width, csRendered.height, csRect);
          slide.addImage({
            data: csImg,
            x: csFit.x,
            y: csFit.y,
            w: csFit.w,
            h: csFit.h,
          });

          const resolved = resolveStepItemForBevel(stepFlow, item);
          const precomputedSim = getBevelSim(resolved.flow, bCtx);
          const edgeOpts = buildWaferEdgeExportOptions(
            template,
            thicknessUnit,
            bCtx,
            template.graphicMode === 'svg',
            page.substrateName,
            {
              stepIndex: resolved.stepIndex,
              isFinalSnapshot: false,
              subtitleOverride: `${item.indexLabel} · ${item.title}`,
              precomputedSim,
              idSuffix: `p${pIdx}_sb_${i}_`,
              showLegendOverride: unifiedLayout ? false : undefined,
              legendFormulaOnly,
            }
          );
          const bevelRendered = renderWaferEdgeSvg(resolved.flow, edgeOpts);
          const bevelImg =
            template.graphicMode === 'svg'
              ? svgToBase64DataUrl(bevelRendered.svg)
              : await rasterizeSvgToPngDataUrl(
                  bevelRendered.svg,
                  bevelRendered.width,
                  bevelRendered.height,
                  template.pngScale
                );
          const bevelFit = fitContainRect(bevelRendered.width, bevelRendered.height, bevelRect);
          slide.addImage({
            data: bevelImg,
            x: bevelFit.x,
            y: bevelFit.y,
            w: bevelFit.w,
            h: bevelFit.h,
          });
        }
      } else {
        const rects = getGridRects(areaX, areaY, areaW, areaH, page.items.length, 0.22);
        for (let i = 0; i < page.items.length; i++) {
          const item = page.items[i];
          const r = resolveDocElementRect(ov, `step:${pIdx}:${i}`, rects[i]);
          const rendered = renderBatchStepSvg(item, stepFlow, cardBatchOpts, stepBounds);
          const imgData =
            template.graphicMode === 'svg'
              ? svgToBase64DataUrl(rendered.svg)
              : await rasterizeSvgToPngDataUrl(
                  rendered.svg,
                  rendered.width,
                  rendered.height,
                  template.pngScale
                );

          const fit = fitContainRect(rendered.width, rendered.height, r);
          slide.addImage({
            data: imgData,
            x: fit.x,
            y: fit.y,
            w: fit.w,
            h: fit.h,
          });
        }
      }

      if (unifiedLayout) {
        const legRect = resolveDocElementRect(ov, `legend:${pIdx}`, unifiedLayout.legendRect);
        const legRendered = renderUnifiedLegendSvg(unifiedMats, {
          theme: template.theme,
          renderMode: template.graphicMode === 'svg' ? 'solid' : template.renderMode,
          showOutlines: template.showOutlines,
          widthIn: legRect.w,
          heightIn: legRect.h,
          cols: unifiedLayout.cols,
          fontScale: template.fontScale ?? 1,
          idSuffix: `p${pIdx}_`,
          legendFormulaOnly,
        });
        const legData =
          template.graphicMode === 'svg'
            ? svgToBase64DataUrl(legRendered.svg)
            : await rasterizeSvgToPngDataUrl(
                legRendered.svg,
                legRendered.width,
                legRendered.height,
                template.pngScale
              );
        const legFit = fitContainRect(legRendered.width, legRendered.height, legRect);
        slide.addImage({
          data: legData,
          x: legFit.x,
          y: legFit.y,
          w: legFit.w,
          h: legFit.h,
        });
      }
    } else if (page.kind === 'bevel') {
      addChrome(page.titleLabel);
      const areaX = 0.45;
      const areaY = 0.82;
      const areaW = dims.width - 0.9;
      const rawAreaH = dims.height - 1.38;
      const bFlow = page.flow || flow;
      const bCtx = page.projectContext ?? projectContext;

      if (page.items && page.items.length > 0) {
        const useUnified = shouldUseUnifiedLegend(page, template);
        const unifiedMats = useUnified
          ? collectSlideLegendMaterials(page, bFlow, bCtx)
          : [];
        const unifiedLayout =
          unifiedMats.length > 0
            ? getUnifiedLegendLayout(areaX, areaY, areaW, rawAreaH, unifiedMats.length, template.fontScale ?? 1)
            : null;
        const areaH = unifiedLayout ? unifiedLayout.contentH : rawAreaH;
        const rects = getGridRects(areaX, areaY, areaW, areaH, page.items.length, 0.2);
        for (let i = 0; i < page.items.length; i++) {
          const item = page.items[i];
          const r = resolveDocElementRect(ov, `bevel:${pIdx}:${i}`, rects[i]);
          const resolved = resolveStepItemForBevel(bFlow, item);
          const precomputedSim = getBevelSim(resolved.flow, bCtx);
          const edgeOpts = buildWaferEdgeExportOptions(
            template,
            thicknessUnit,
            bCtx,
            template.graphicMode === 'svg',
            page.substrateName,
            {
              stepIndex: resolved.stepIndex,
              isFinalSnapshot: false,
              subtitleOverride: `${item.indexLabel} · ${item.title}`,
              precomputedSim,
              idSuffix: `p${pIdx}_b${i}_`,
              showLegendOverride: unifiedLayout ? false : undefined,
              legendFormulaOnly,
            }
          );
          const rendered = renderWaferEdgeSvg(resolved.flow, edgeOpts);
          const imgData =
            template.graphicMode === 'svg'
              ? svgToBase64DataUrl(rendered.svg)
              : await rasterizeSvgToPngDataUrl(
                  rendered.svg,
                  rendered.width,
                  rendered.height,
                  template.pngScale
                );
          const fit = fitContainRect(rendered.width, rendered.height, r);
          slide.addImage({
            data: imgData,
            x: fit.x,
            y: fit.y,
            w: fit.w,
            h: fit.h,
          });
        }
        if (unifiedLayout) {
          const legRect = resolveDocElementRect(ov, `legend:${pIdx}`, unifiedLayout.legendRect);
          const legRendered = renderUnifiedLegendSvg(unifiedMats, {
            theme: template.theme,
            renderMode: template.graphicMode === 'svg' ? 'solid' : template.renderMode,
            showOutlines: template.showOutlines,
            widthIn: legRect.w,
            heightIn: legRect.h,
            cols: unifiedLayout.cols,
            fontScale: template.fontScale ?? 1,
            idSuffix: `p${pIdx}_bl_`,
            legendFormulaOnly,
          });
          const legData =
            template.graphicMode === 'svg'
              ? svgToBase64DataUrl(legRendered.svg)
              : await rasterizeSvgToPngDataUrl(
                  legRendered.svg,
                  legRendered.width,
                  legRendered.height,
                  template.pngScale
                );
          const legFit = fitContainRect(legRendered.width, legRendered.height, legRect);
          slide.addImage({
            data: legData,
            x: legFit.x,
            y: legFit.y,
            w: legFit.w,
            h: legFit.h,
          });
        }
      } else {
        const areaH = rawAreaH;
        const r = resolveDocElementRect(ov, 'bevel:canvas', {
          x: areaX,
          y: areaY,
          w: areaW,
          h: areaH,
        });
        const precomputedSim = getBevelSim(bFlow, bCtx);
        const edgeOpts = buildWaferEdgeExportOptions(
          template,
          thicknessUnit,
          bCtx,
          template.graphicMode === 'svg',
          page.substrateName,
          { isFinalSnapshot: true, precomputedSim, idSuffix: `p${pIdx}_bf_`, legendFormulaOnly }
        );
        const rendered = renderWaferEdgeSvg(bFlow, edgeOpts);
        const imgData =
          template.graphicMode === 'svg'
            ? svgToBase64DataUrl(rendered.svg)
            : await rasterizeSvgToPngDataUrl(
                rendered.svg,
                rendered.width,
                rendered.height,
                template.pngScale
              );
        const fit = fitContainRect(rendered.width, rendered.height, r);
        slide.addImage({
          data: imgData,
          x: fit.x,
          y: fit.y,
          w: fit.w,
          h: fit.h,
        });
      }
    } else if (page.kind === 'params') {
      addChrome(page.chunkLabel);
      const headerRow = [
        { text: '#', options: { bold: true, color: 'FFFFFF', fill: { color: accentHex } } },
        { text: 'Step', options: { bold: true, color: 'FFFFFF', fill: { color: accentHex } } },
        { text: 'Type', options: { bold: true, color: 'FFFFFF', fill: { color: accentHex } } },
        { text: 'Side', options: { bold: true, color: 'FFFFFF', fill: { color: accentHex } } },
        { text: 'Key Parameters', options: { bold: true, color: 'FFFFFF', fill: { color: accentHex } } },
        { text: 'Tool', options: { bold: true, color: 'FFFFFF', fill: { color: accentHex } } },
      ];
      if (template.includeNotes) {
        headerRow.push({
          text: 'Notes',
          options: { bold: true, color: 'FFFFFF', fill: { color: accentHex } },
        });
      }
      const tableRows: Array<Array<{ text: string; options?: Record<string, unknown> }>> = [
        headerRow,
      ];
      page.rows.forEach((row, rIdx) => {
        const rowFill = rIdx % 2 === 1 ? cardBgHex : bgHex;
        const cells: Array<{ text: string; options?: Record<string, unknown> }> = [
          { text: row.stepLabel, options: { fill: { color: rowFill }, color: textPrimary } },
          { text: row.title, options: { bold: true, fill: { color: rowFill }, color: textPrimary } },
          { text: row.type, options: { fill: { color: rowFill }, color: textMuted } },
          { text: row.side, options: { fill: { color: rowFill }, color: textMuted } },
          { text: row.summary, options: { fill: { color: rowFill }, color: textPrimary } },
          { text: row.tool, options: { fill: { color: rowFill }, color: textMuted } },
        ];
        if (template.includeNotes) {
          cells.push({ text: row.notes, options: { fill: { color: rowFill }, color: textMuted } });
        }
        tableRows.push(cells);
      });
      const tRect = resolveDocElementRect(ov, 'table:params', {
        x: 0.45,
        y: 0.85,
        w: dims.width - 0.9,
        h: Math.max(1.2, dims.height - 1.4),
      });
      const basePcts = template.includeNotes
        ? [0.04, 0.21, 0.09, 0.06, 0.31, 0.14, 0.15]
        : [0.05, 0.24, 0.1, 0.07, 0.38, 0.16];
      slide.addTable(tableRows, {
        x: tRect.x,
        y: tRect.y,
        w: tRect.w,
        fontSize: +(9 * Math.max(0.7, Math.min(1.6, template.fontScale ?? 1))).toFixed(2),
        fontFace: 'Calibri',
        border: { type: 'solid', color: borderHex, pt: 0.5 },
        valign: 'middle',
        colW: basePcts.map((p) => p * tRect.w),
      });
    } else if (page.kind === 'specs') {
      addChrome(page.chunkLabel);
      const tableRows: Array<Array<{ text: string; options?: Record<string, unknown> }>> = [
        [
          { text: 'Specification', options: { bold: true, color: 'FFFFFF', fill: { color: accentHex } } },
          { text: 'Category', options: { bold: true, color: 'FFFFFF', fill: { color: accentHex } } },
          { text: 'LSL', options: { bold: true, color: 'FFFFFF', fill: { color: accentHex }, align: 'right' } },
          { text: 'Target', options: { bold: true, color: 'FFFFFF', fill: { color: accentHex }, align: 'right' } },
          { text: 'USL', options: { bold: true, color: 'FFFFFF', fill: { color: accentHex }, align: 'right' } },
          { text: 'Unit', options: { bold: true, color: 'FFFFFF', fill: { color: accentHex } } },
          { text: 'Metrology', options: { bold: true, color: 'FFFFFF', fill: { color: accentHex } } },
        ],
      ];
      page.rows.forEach((row, rIdx) => {
        const rowFill = rIdx % 2 === 1 ? cardBgHex : bgHex;
        tableRows.push([
          { text: row.name, options: { bold: true, fill: { color: rowFill }, color: textPrimary } },
          { text: row.category, options: { fill: { color: rowFill }, color: textMuted } },
          { text: row.lsl, options: { fill: { color: rowFill }, color: textPrimary, align: 'right' } },
          { text: row.target, options: { bold: true, fill: { color: rowFill }, color: accentHex, align: 'right' } },
          { text: row.usl, options: { fill: { color: rowFill }, color: textPrimary, align: 'right' } },
          { text: row.unit, options: { fill: { color: rowFill }, color: textMuted } },
          { text: row.metrology, options: { fill: { color: rowFill }, color: textMuted } },
        ]);
      });
      const tRect = resolveDocElementRect(ov, 'table:specs', {
        x: 0.45,
        y: 0.85,
        w: dims.width - 0.9,
        h: Math.max(1.2, dims.height - 1.4),
      });
      slide.addTable(tableRows, {
        x: tRect.x,
        y: tRect.y,
        w: tRect.w,
        fontSize: +(9.5 * Math.max(0.7, Math.min(1.6, template.fontScale ?? 1))).toFixed(2),
        fontFace: 'Calibri',
        border: { type: 'solid', color: borderHex, pt: 0.5 },
        valign: 'middle',
        colW: [0.27, 0.16, 0.09, 0.09, 0.09, 0.08, 0.22].map((p) => p * tRect.w),
      });
    }
  }

  onProgress?.({ completed: totalPages, total: totalPages, label: 'Finalizing PPTX file...' });
  const filename = `${slugifyFilename(docTitle, 'microflow-report')}.pptx`;
  await pptx.writeFile({ fileName: filename });
  return filename;
}

export async function exportDocumentPdf(
  flow: ProcessFlow,
  pages: DocPage[],
  template: DocTemplateConfig,
  thicknessUnit: ThicknessUnit,
  globalBounds?: { minY: number; maxY: number },
  onProgress?: (p: DocExportProgress) => void,
  customZConfig?: CustomZZonesConfig,
  projectContext?: SimulationProjectContext,
  documentTitle?: string,
  legendFormulaOnly?: boolean
): Promise<string> {
  const { jsPDF } = await import('jspdf');
  const docTitle = documentTitle || flow.title;
  const dims = getPageDimensionsInches(template.pageSize);
  const doc = new jsPDF({
    orientation: dims.orientation,
    unit: 'in',
    format: [dims.width, dims.height],
    compress: true,
  });

  const isDark = template.theme === 'dark';
  const bgRgb = hexToRgb(isDark ? '#0f172a' : '#ffffff');
  const cardRgb = hexToRgb(isDark ? '#1e293b' : '#f8fafc');
  const borderRgb = hexToRgb(isDark ? '#334155' : '#cbd5e1');
  const primaryRgb = hexToRgb(isDark ? '#f8fafc' : '#0f172a');
  const mutedRgb = hexToRgb(isDark ? '#94a3b8' : '#475569');
  const accentRgb = hexToRgb(template.accentColor);

  const fixedLegendRows = template.showLegend
    ? computeFixedLegendRows(pages.flatMap((p) => (p.kind === 'steps' ? p.items : [])))
    : 0;
  const batchOpts = getBatchRenderOptions(
    template,
    thicknessUnit,
    template.graphicMode === 'svg',
    customZConfig,
    fixedLegendRows,
    legendFormulaOnly
  );
  const totalPages = pages.length;

  const headerLogo = template.logoDataUrl
    ? await prepareLogoForExport(template.logoDataUrl, 1.15, 0.38)
    : null;
  const coverLogo = template.logoDataUrl
    ? await prepareLogoForExport(template.logoDataUrl, 2.8, 0.9)
    : null;

  const getBevelSim = getCachedWaferEdgeSimulation;

  const drawVectorStep = (
    item: BatchStepItem,
    stepFlow: ProcessFlow,
    stepBounds: { minY: number; maxY: number } | undefined,
    rawRx: number,
    rawRy: number,
    rawRw: number,
    rawRh: number
  ) => {
    // Aspect-fit the vector card to match renderBatchStepSvg preview proportions
    // so wafer cross-sections are never stretched in wide or tall grid cells.
    const fitted = fitContainRect(960, 525, { x: rawRx, y: rawRy, w: rawRw, h: rawRh });
    const { x: rx, y: ry, w: rw, h: rh } = fitted;

    doc.setFillColor(...cardRgb);
    doc.setDrawColor(...borderRgb);
    doc.setLineWidth(0.012);
    doc.roundedRect(rx, ry, rw, rh, 0.06, 0.06, 'FD');

    const pad = 0.14;
    const vFs = Math.max(0.7, Math.min(1.6, template.fontScale ?? 1));
    const titlePt = 9.5 * vFs;
    const subPt = 7.5 * vFs;
    const badgePt = 6.5 * vFs;
    const axisPt = 6.5 * vFs;

    let badgeW = 0;
    let clippedBadge = '';
    if (item.variantBadge) {
      clippedBadge = item.variantBadge.slice(0, 22);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(badgePt);
      badgeW = Math.min(rw * 0.42, Math.max(0.68, measurePdfTextWidth(doc, clippedBadge) + 0.18));
      const badgeH = Math.max(0.18, (badgePt / 72) * 1.65);
      const bx = rx + rw - pad - badgeW;
      const by = ry + pad - 0.01;
      const vFill = hexToRgb(
        item.isAltVariant
          ? isDark
            ? '#2e1065'
            : '#ede9fe'
          : isDark
          ? '#0c4a6e'
          : '#e0f2fe'
      );
      const vStroke = hexToRgb(item.isAltVariant ? '#7c3aed' : template.accentColor);
      const vText = hexToRgb(
        item.isAltVariant
          ? isDark
            ? '#ddd6fe'
            : '#6d28d9'
          : isDark
          ? '#bae6fd'
          : '#0369a1'
      );
      doc.setFillColor(...vFill);
      doc.setDrawColor(...vStroke);
      doc.setLineWidth(0.008);
      doc.roundedRect(bx, by, badgeW, badgeH, 0.04, 0.04, 'FD');
      doc.setTextColor(...vText);
      drawPdfText(doc, clippedBadge, bx + badgeW / 2, by + badgeH / 2 + (badgePt / 72) * 0.34, {
        align: 'center',
      });
    }

    const titleAvailW = Math.max(0.5, rw - pad * 2 - (badgeW > 0 ? badgeW + 0.1 : 0));
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(titlePt);
    doc.setTextColor(...primaryRgb);
    const titleLines = splitPdfTextToSize(doc, `${item.indexLabel} · ${item.title}`, titleAvailW).slice(0, 2);
    const titleLineH = (titlePt / 72) * 1.24;
    const titleStartY = ry + pad + (titlePt / 72) * 0.9;
    drawPdfText(doc, titleLines, rx + pad, titleStartY);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(subPt);
    doc.setTextColor(...mutedRgb);
    const subLines = splitPdfTextToSize(doc, item.subtitle, Math.max(0.5, rw - pad * 2)).slice(0, 2);
    const subLineH = (subPt / 72) * 1.25;
    const subStartY = titleStartY + (titleLines.length - 1) * titleLineH + (subPt / 72) * 1.25 + 0.02;
    drawPdfText(doc, subLines, rx + pad, subStartY);

    const headerBottomY =
      subStartY + (subLines.length - 1) * subLineH + 0.09;
    const plotX = rx + pad;
    const plotY = Math.max(ry + pad + 0.36, headerBottomY);
    const plotW = Math.max(0.5, rw - pad * 2);
    const axisBottomReserve = template.showAxes ? Math.max(0.2, (axisPt / 72) * 1.8 + 0.08) : 0.06;
    const plotH = Math.max(0.4, ry + rh - pad - axisBottomReserve - plotY);

    const waferW = Math.max(100, stepFlow.substrateWidth || 10000);
    const minY = stepBounds
      ? stepBounds.minY
      : Math.min(0, ...item.polygons.map((p) => p.yMin));
    const maxY = stepBounds
      ? stepBounds.maxY
      : Math.max(500, ...item.polygons.map((p) => p.yMax));
    const spanY = Math.max(100, maxY - minY);
    const padY = spanY * 0.06;
    const yLo = minY - padY;
    const yHi = maxY + padY;
    const totalY = yHi - yLo;

    const zTransform = computePiecewiseZTransform({
      mode:
        template.zScaleMode === 'auto-piecewise'
          ? 'auto'
          : template.zScaleMode === 'custom-piecewise'
          ? 'custom'
          : 'linear',
      polygons: item.polygons,
      rawMinY: minY,
      rawMaxY: maxY,
      waferWidth: waferW,
      autoCompression: 0.72,
      customConfig: customZConfig,
    });
    const vectorPolys = zTransform.isActive
      ? item.polygons.map((poly) => ({
          ...poly,
          points: subdividePolygonAtBreakpoints(poly.points, zTransform.breakpoints),
        }))
      : item.polygons;

    const toPdfX = (wx: number) => plotX + (wx / waferW) * plotW;
    const toPdfY = (wy: number) => {
      const visY = zTransform.isActive ? zTransform.mapY(wy) : wy;
      return plotY + plotH - ((visY - yLo) / totalY) * plotH;
    };

    // Draw polygons as true PDF vector paths (solid fills, crisp outlines)
    for (const poly of vectorPolys) {
      if (!poly.points || poly.points.length < 3) continue;
      const mat = getMaterialById(stepFlow.materials, poly.materialId);
      const fillRgb = hexToRgb(mat?.color || '#64748b');
      const strokeRgb = hexToRgb(mat?.strokeColor || (isDark ? '#0f172a' : '#334155'));
      doc.setFillColor(...fillRgb);
      doc.setDrawColor(...strokeRgb);
      doc.setLineWidth(template.showOutlines ? 0.008 : 0);

      const startX = toPdfX(poly.points[0].x);
      const startY = toPdfY(poly.points[0].y);
      const deltas: Array<[number, number]> = [];
      for (let pi = 1; pi < poly.points.length; pi++) {
        deltas.push([
          toPdfX(poly.points[pi].x) - toPdfX(poly.points[pi - 1].x),
          toPdfY(poly.points[pi].y) - toPdfY(poly.points[pi - 1].y),
        ]);
      }
      doc.lines(deltas, startX, startY, [1, 1], template.showOutlines ? 'FD' : 'F', true);
    }

    // Optional datum & axis labels
    if (template.showAxes) {
      doc.setDrawColor(...borderRgb);
      doc.setLineWidth(0.008);
      doc.rect(plotX, plotY, plotW, plotH, 'S');
      doc.setFontSize(axisPt);
      doc.setTextColor(...mutedRgb);
      drawPdfText(doc, `0`, plotX, plotY + plotH + (axisPt / 72) * 1.15);
      drawPdfText(
        doc,
        formatThickness(waferW, thicknessUnit),
        plotX + plotW,
        plotY + plotH + (axisPt / 72) * 1.15,
        { align: 'right' }
      );
      drawPdfText(doc, formatThickness(maxY, thicknessUnit), plotX + 0.03, plotY + (axisPt / 72) * 1.05);
      drawPdfText(doc, formatThickness(minY, thicknessUnit), plotX + 0.03, plotY + plotH - 0.04);
    }
  };

  for (let pIdx = 0; pIdx < totalPages; pIdx++) {
    if (pIdx > 0) doc.addPage([dims.width, dims.height], dims.orientation);
    const page = pages[pIdx];
    onProgress?.({
      completed: pIdx,
      total: totalPages,
      label: `Rendering page ${pIdx + 1} of ${totalPages}...`,
    });

    doc.setFillColor(...bgRgb);
    doc.rect(0, 0, dims.width, dims.height, 'F');

    const ov = template.layoutOverrides;

    const drawChrome = (sectionLabel: string) => {
      doc.setFillColor(...accentRgb);
      doc.rect(0, 0, dims.width, 0.08, 'F');
      if (headerLogo) {
        try {
          const logoBox = resolveDocElementRect(ov, 'chrome:logo', {
            x: 0.45,
            y: 0.19,
            w: headerLogo.w,
            h: 0.38,
          });
          const fit = fitLogoBox(headerLogo.naturalW, headerLogo.naturalH, logoBox.w, logoBox.h);
          doc.addImage(
            headerLogo.dataUrl,
            'PNG',
            logoBox.x,
            logoBox.y + (logoBox.h - fit.h) / 2,
            fit.w,
            fit.h
          );
        } catch {
          // Ignore unreadable logo errors
        }
      }
      const tx = headerLogo ? 0.45 + headerLogo.w + 0.16 : 0.45;
      const headerRect = resolveDocElementRect(ov, 'chrome:header', {
        x: tx,
        y: 0.18,
        w: dims.width - tx - 2.6,
        h: 0.22,
      });
      const pdfFs = (base: number) =>
        +(base * Math.max(0.7, Math.min(1.6, template.fontScale ?? 1))).toFixed(2);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(pdfFs(8.5));
      doc.setTextColor(...accentRgb);
      drawPdfText(doc, template.headerText || docTitle, headerRect.x, headerRect.y + 0.13);
      const titleRect = resolveDocElementRect(ov, 'chrome:title', {
        x: tx,
        y: 0.36,
        w: dims.width - tx - 1.2,
        h: 0.32,
      });
      doc.setFontSize(pdfFs(14));
      doc.setTextColor(...primaryRgb);
      drawPdfText(doc, sectionLabel, titleRect.x, titleRect.y + 0.18);

      doc.setDrawColor(...borderRgb);
      doc.setLineWidth(0.01);
      doc.line(0.45, dims.height - 0.42, dims.width - 0.45, dims.height - 0.42);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(pdfFs(7.5));
      doc.setTextColor(...mutedRgb);
      if (template.footerText) {
        const footerRect = resolveDocElementRect(ov, 'chrome:footer', {
          x: 0.45,
          y: dims.height - 0.36,
          w: dims.width - 2.2,
          h: 0.24,
        });
        drawPdfText(doc, template.footerText, footerRect.x, footerRect.y + 0.12);
      }
      if (template.showPageNumbers) {
        const pageNumRect = resolveDocElementRect(ov, 'chrome:pageNum', {
          x: dims.width - 1.35,
          y: dims.height - 0.36,
          w: 0.9,
          h: 0.24,
        });
        drawPdfText(doc, `${pIdx + 1} / ${totalPages}`, pageNumRect.x + pageNumRect.w, pageNumRect.y + 0.12, {
          align: 'right',
        });
      }
    };

    if (page.kind === 'cover') {
      const pdfCoverFs = (base: number) =>
        +(base * Math.max(0.7, Math.min(1.6, template.fontScale ?? 1))).toFixed(2);
      doc.setFillColor(...accentRgb);
      doc.rect(0, 0, 0.22, dims.height, 'F');
      if (coverLogo) {
        try {
          const logoBox = resolveDocElementRect(ov, 'cover:logo', {
            x: 0.8,
            y: 0.75,
            w: coverLogo.w,
            h: 0.9,
          });
          const fit = fitLogoBox(coverLogo.naturalW, coverLogo.naturalH, logoBox.w, logoBox.h);
          doc.addImage(
            coverLogo.dataUrl,
            'PNG',
            logoBox.x,
            logoBox.y + (logoBox.h - fit.h) / 2,
            fit.w,
            fit.h
          );
        } catch {
          // Ignore unreadable logo errors
        }
      }
      const coverHeaderRect = resolveDocElementRect(ov, 'cover:header', {
        x: 0.8,
        y: coverLogo ? 1.85 : 1.5,
        w: dims.width - 1.6,
        h: 0.32,
      });
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(pdfCoverFs(11));
      doc.setTextColor(...accentRgb);
      drawPdfText(
        doc,
        template.headerText || 'MicroFlow Process Report',
        coverHeaderRect.x,
        coverHeaderRect.y + 0.15
      );
      const coverTitleRect = resolveDocElementRect(ov, 'cover:title', {
        x: 0.8,
        y: coverLogo ? 2.22 : 1.9,
        w: dims.width - 1.6,
        h: 1.0,
      });
      doc.setFontSize(pdfCoverFs(26));
      doc.setTextColor(...primaryRgb);
      const titleLines = splitPdfTextToSize(doc, page.title, coverTitleRect.w);
      drawPdfText(doc, titleLines, coverTitleRect.x, coverTitleRect.y + 0.28);
      const coverSubRect = resolveDocElementRect(ov, 'cover:subtitle', {
        x: 0.8,
        y: coverLogo ? 3.25 : 2.95,
        w: dims.width - 2.2,
        h: 0.9,
      });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(pdfCoverFs(12));
      doc.setTextColor(...mutedRgb);
      const subLines = splitPdfTextToSize(doc, page.subtitle, coverSubRect.w);
      drawPdfText(doc, subLines, coverSubRect.x, coverSubRect.y + 0.18);

      const statsRect = resolveDocElementRect(ov, 'cover:stats', {
        x: 0.8,
        y: dims.height - 1.65,
        w: dims.width - 1.6,
        h: 0.82,
      });
      const cards = [
        { label: page.waferCardLabel || 'SUBSTRATE', value: page.waferLabel },
        { label: 'ENABLED STEPS', value: String(page.stepCount) },
        { label: 'PHOTOMASKS', value: String(page.maskCount) },
        { label: 'PROCESS SPECS', value: String(page.specCount) },
      ];
      const cardGap = 0.2;
      const cw = Math.max(0.5, (statsRect.w - cardGap * 3) / 4);
      cards.forEach((c, ci) => {
        const cx = statsRect.x + ci * (cw + cardGap);
        doc.setFillColor(...cardRgb);
        doc.setDrawColor(...borderRgb);
        doc.setLineWidth(0.012);
        doc.roundedRect(cx, statsRect.y, cw, statsRect.h, 0.08, 0.08, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(pdfCoverFs(7.5));
        doc.setTextColor(...accentRgb);
        drawPdfText(doc, c.label, cx + 0.14, statsRect.y + 0.24);
        doc.setFontSize(pdfCoverFs(10.5));
        doc.setTextColor(...primaryRgb);
        drawPdfText(doc, c.value, cx + 0.14, statsRect.y + 0.54);
      });
      if (template.footerText) {
        const coverFooterRect = resolveDocElementRect(ov, 'cover:footer', {
          x: 0.8,
          y: dims.height - 0.45,
          w: dims.width - 1.6,
          h: 0.25,
        });
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(pdfCoverFs(8.5));
        doc.setTextColor(...mutedRgb);
        drawPdfText(doc, template.footerText, coverFooterRect.x, coverFooterRect.y + 0.12);
      }
    } else if (page.kind === 'flowchart') {
      drawChrome(page.titleLabel);
      const r = resolveDocElementRect(ov, 'flowchart:canvas', {
        x: 0.45,
        y: 0.82,
        w: dims.width - 0.9,
        h: dims.height - 1.38,
      });
      const fcOpts = buildFlowchartExportOptions(
        page.substrates,
        template,
        thicknessUnit,
        page.projectContext ?? projectContext,
        customZConfig,
        template.graphicMode === 'svg',
        {
          includeAltVariants: page.includeAltVariants,
          compareFlowVariants: page.compareFlowVariants,
          legendFormulaOnly,
        }
      );
      if (template.graphicMode === 'svg') {
        const rendered = renderFlowchartSvg(fcOpts);
        drawFlowchartToPdf(doc, rendered.scene, fcOpts, r.x, r.y, r.w, r.h);
      } else {
        const pngRes = await rasterizeFlowchartToPngDataUrl(fcOpts, template.pngScale);
        const aspect = pngRes.width / Math.max(1, pngRes.height);
        let drawW = r.w;
        let drawH = drawW / aspect;
        if (drawH > r.h) {
          drawH = r.h;
          drawW = drawH * aspect;
        }
        const ox = r.x + (r.w - drawW) / 2;
        const oy = r.y + (r.h - drawH) / 2;
        doc.addImage(pngRes.dataUrl, 'PNG', ox, oy, drawW, drawH);
      }
    } else if (page.kind === 'steps') {
      const subPrefix = page.substrateName ? `${page.substrateName} · ` : '';
      drawChrome(
        page.items.length === 1
          ? `${subPrefix}${page.items[0].indexLabel} · ${page.items[0].title}`
          : page.pageIndexLabel
      );
      const areaX = 0.45;
      const areaY = 0.82;
      const areaW = dims.width - 0.9;
      const rawAreaH = dims.height - 1.38;
      const stepFlow = page.flow || flow;
      const stepBounds = page.globalBounds ?? globalBounds;
      const useUnified = shouldUseUnifiedLegend(page, template);
      const unifiedMats = useUnified
        ? collectSlideLegendMaterials(page, stepFlow, page.projectContext ?? projectContext)
        : [];
      const unifiedLayout =
        unifiedMats.length > 0
          ? getUnifiedLegendLayout(areaX, areaY, areaW, rawAreaH, unifiedMats.length, template.fontScale ?? 1)
          : null;
      const areaH = unifiedLayout ? unifiedLayout.contentH : rawAreaH;
      const cardBatchOpts: BatchExportOptions = unifiedLayout
        ? { ...batchOpts, showLegend: false, fixedLegendRows: 0 }
        : batchOpts;

      if (page.includeBevelSideBySide && page.items.length > 0) {
        const pairRects = getSideBySideGridRects(
          areaX,
          areaY,
          areaW,
          areaH,
          page.items.length,
          dims.orientation
        );
        const bCtx = page.projectContext ?? projectContext;
        for (let i = 0; i < page.items.length; i++) {
          const item = page.items[i];
          const pair = pairRects[i];
          const csRect = resolveDocElementRect(ov, `step:${pIdx}:${i}`, pair.step);
          const bevelRect = resolveDocElementRect(ov, `stepBevel:${pIdx}:${i}`, pair.bevel);

          if (template.graphicMode === 'svg') {
            drawVectorStep(item, stepFlow, stepBounds, csRect.x, csRect.y, csRect.w, csRect.h);
          } else {
            const rendered = renderBatchStepSvg(item, stepFlow, cardBatchOpts, stepBounds);
            const pngUrl = await rasterizeSvgToPngDataUrl(
              rendered.svg,
              rendered.width,
              rendered.height,
              template.pngScale
            );
            const aspect = rendered.width / Math.max(1, rendered.height);
            let drawW = csRect.w;
            let drawH = drawW / aspect;
            if (drawH > csRect.h) {
              drawH = csRect.h;
              drawW = drawH * aspect;
            }
            const ox = csRect.x + (csRect.w - drawW) / 2;
            const oy = csRect.y + (csRect.h - drawH) / 2;
            doc.addImage(pngUrl, 'PNG', ox, oy, drawW, drawH);
          }

          const resolved = resolveStepItemForBevel(stepFlow, item);
          const precomputedSim = getBevelSim(resolved.flow, bCtx);
          const edgeOpts = buildWaferEdgeExportOptions(
            template,
            thicknessUnit,
            bCtx,
            template.graphicMode === 'svg',
            page.substrateName,
            {
              stepIndex: resolved.stepIndex,
              isFinalSnapshot: false,
              subtitleOverride: `${item.indexLabel} · ${item.title}`,
              precomputedSim,
              idSuffix: `pdf_p${pIdx}_sb_${i}_`,
              showLegendOverride: unifiedLayout ? false : undefined,
              legendFormulaOnly,
            }
          );
          const bevelRendered = renderWaferEdgeSvg(resolved.flow, edgeOpts);
          const bevelPng = await rasterizeSvgToPngDataUrl(
            bevelRendered.svg,
            bevelRendered.width,
            bevelRendered.height,
            template.graphicMode === 'svg' ? 3 : template.pngScale
          );
          const bAspect = bevelRendered.width / Math.max(1, bevelRendered.height);
          let bDrawW = bevelRect.w;
          let bDrawH = bDrawW / bAspect;
          if (bDrawH > bevelRect.h) {
            bDrawH = bevelRect.h;
            bDrawW = bDrawH * bAspect;
          }
          const bOx = bevelRect.x + (bevelRect.w - bDrawW) / 2;
          const bOy = bevelRect.y + (bevelRect.h - bDrawH) / 2;
          doc.addImage(bevelPng, 'PNG', bOx, bOy, bDrawW, bDrawH);
        }
      } else {
        const rects = getGridRects(areaX, areaY, areaW, areaH, page.items.length, 0.22);
        for (let i = 0; i < page.items.length; i++) {
          const item = page.items[i];
          const r = resolveDocElementRect(ov, `step:${pIdx}:${i}`, rects[i]);
          if (template.graphicMode === 'svg') {
            drawVectorStep(item, stepFlow, stepBounds, r.x, r.y, r.w, r.h);
          } else {
            const rendered = renderBatchStepSvg(item, stepFlow, cardBatchOpts, stepBounds);
            const pngUrl = await rasterizeSvgToPngDataUrl(
              rendered.svg,
              rendered.width,
              rendered.height,
              template.pngScale
            );
            const aspect = rendered.width / Math.max(1, rendered.height);
            let drawW = r.w;
            let drawH = drawW / aspect;
            if (drawH > r.h) {
              drawH = r.h;
              drawW = drawH * aspect;
            }
            const ox = r.x + (r.w - drawW) / 2;
            const oy = r.y + (r.h - drawH) / 2;
            doc.addImage(pngUrl, 'PNG', ox, oy, drawW, drawH);
          }
        }
      }

      if (unifiedLayout) {
        const legRect = resolveDocElementRect(ov, `legend:${pIdx}`, unifiedLayout.legendRect);
        const legRendered = renderUnifiedLegendSvg(unifiedMats, {
          theme: template.theme,
          renderMode: template.graphicMode === 'svg' ? 'solid' : template.renderMode,
          showOutlines: template.showOutlines,
          widthIn: legRect.w,
          heightIn: legRect.h,
          cols: unifiedLayout.cols,
          fontScale: template.fontScale ?? 1,
          idSuffix: `pdf_p${pIdx}_`,
          legendFormulaOnly,
        });
        const legPng = await rasterizeSvgToPngDataUrl(
          legRendered.svg,
          legRendered.width,
          legRendered.height,
          template.graphicMode === 'svg' ? 3 : template.pngScale
        );
        const lAspect = legRendered.width / Math.max(1, legRendered.height);
        let lDrawW = legRect.w;
        let lDrawH = lDrawW / lAspect;
        if (lDrawH > legRect.h) {
          lDrawH = legRect.h;
          lDrawW = lDrawH * lAspect;
        }
        doc.addImage(
          legPng,
          'PNG',
          legRect.x + (legRect.w - lDrawW) / 2,
          legRect.y + (legRect.h - lDrawH) / 2,
          lDrawW,
          lDrawH
        );
      }
    } else if (page.kind === 'bevel') {
      drawChrome(page.titleLabel);
      const areaX = 0.45;
      const areaY = 0.82;
      const areaW = dims.width - 0.9;
      const rawAreaH = dims.height - 1.38;
      const bFlow = page.flow || flow;
      const bCtx = page.projectContext ?? projectContext;

      if (page.items && page.items.length > 0) {
        const useUnified = shouldUseUnifiedLegend(page, template);
        const unifiedMats = useUnified
          ? collectSlideLegendMaterials(page, bFlow, bCtx)
          : [];
        const unifiedLayout =
          unifiedMats.length > 0
            ? getUnifiedLegendLayout(areaX, areaY, areaW, rawAreaH, unifiedMats.length, template.fontScale ?? 1)
            : null;
        const areaH = unifiedLayout ? unifiedLayout.contentH : rawAreaH;
        const rects = getGridRects(areaX, areaY, areaW, areaH, page.items.length, 0.2);
        for (let i = 0; i < page.items.length; i++) {
          const item = page.items[i];
          const r = resolveDocElementRect(ov, `bevel:${pIdx}:${i}`, rects[i]);
          const resolved = resolveStepItemForBevel(bFlow, item);
          const precomputedSim = getBevelSim(resolved.flow, bCtx);
          const edgeOpts = buildWaferEdgeExportOptions(
            template,
            thicknessUnit,
            bCtx,
            template.graphicMode === 'svg',
            page.substrateName,
            {
              stepIndex: resolved.stepIndex,
              isFinalSnapshot: false,
              subtitleOverride: `${item.indexLabel} · ${item.title}`,
              precomputedSim,
              idSuffix: `pdf_p${pIdx}_b${i}_`,
              showLegendOverride: unifiedLayout ? false : undefined,
              legendFormulaOnly,
            }
          );
          const rendered = renderWaferEdgeSvg(resolved.flow, edgeOpts);
          const pngUrl = await rasterizeSvgToPngDataUrl(
            rendered.svg,
            rendered.width,
            rendered.height,
            template.graphicMode === 'svg' ? 3 : template.pngScale
          );
          const aspect = rendered.width / Math.max(1, rendered.height);
          let drawW = r.w;
          let drawH = drawW / aspect;
          if (drawH > r.h) {
            drawH = r.h;
            drawW = drawH * aspect;
          }
          const ox = r.x + (r.w - drawW) / 2;
          const oy = r.y + (r.h - drawH) / 2;
          doc.addImage(pngUrl, 'PNG', ox, oy, drawW, drawH);
        }
        if (unifiedLayout) {
          const legRect = resolveDocElementRect(ov, `legend:${pIdx}`, unifiedLayout.legendRect);
          const legRendered = renderUnifiedLegendSvg(unifiedMats, {
            theme: template.theme,
            renderMode: template.graphicMode === 'svg' ? 'solid' : template.renderMode,
            showOutlines: template.showOutlines,
            widthIn: legRect.w,
            heightIn: legRect.h,
            cols: unifiedLayout.cols,
            fontScale: template.fontScale ?? 1,
            idSuffix: `pdf_p${pIdx}_bl_`,
            legendFormulaOnly,
          });
          const legPng = await rasterizeSvgToPngDataUrl(
            legRendered.svg,
            legRendered.width,
            legRendered.height,
            template.graphicMode === 'svg' ? 3 : template.pngScale
          );
          const lAspect = legRendered.width / Math.max(1, legRendered.height);
          let lDrawW = legRect.w;
          let lDrawH = lDrawW / lAspect;
          if (lDrawH > legRect.h) {
            lDrawH = legRect.h;
            lDrawW = lDrawH * lAspect;
          }
          doc.addImage(
            legPng,
            'PNG',
            legRect.x + (legRect.w - lDrawW) / 2,
            legRect.y + (legRect.h - lDrawH) / 2,
            lDrawW,
            lDrawH
          );
        }
      } else {
        const areaH = rawAreaH;
        const r = resolveDocElementRect(ov, 'bevel:canvas', {
          x: areaX,
          y: areaY,
          w: areaW,
          h: areaH,
        });
        const precomputedSim = getBevelSim(bFlow, bCtx);
        const edgeOpts = buildWaferEdgeExportOptions(
          template,
          thicknessUnit,
          bCtx,
          template.graphicMode === 'svg',
          page.substrateName,
          { isFinalSnapshot: true, precomputedSim, idSuffix: `pdf_p${pIdx}_bf_`, legendFormulaOnly }
        );
        const rendered = renderWaferEdgeSvg(bFlow, edgeOpts);
        const pngUrl = await rasterizeSvgToPngDataUrl(
          rendered.svg,
          rendered.width,
          rendered.height,
          template.graphicMode === 'svg' ? 3 : template.pngScale
        );
        const aspect = rendered.width / Math.max(1, rendered.height);
        let drawW = r.w;
        let drawH = drawW / aspect;
        if (drawH > r.h) {
          drawH = r.h;
          drawW = drawH * aspect;
        }
        const ox = r.x + (r.w - drawW) / 2;
        const oy = r.y + (r.h - drawH) / 2;
        doc.addImage(pngUrl, 'PNG', ox, oy, drawW, drawH);
      }
    } else if (page.kind === 'params') {
      drawChrome(page.chunkLabel);
      const tRect = resolveDocElementRect(ov, 'table:params', {
        x: 0.45,
        y: 0.85,
        w: dims.width - 0.9,
        h: Math.max(1.2, dims.height - 1.4),
      });
      const tableW = tRect.w;
      const cols = template.includeNotes
        ? [0.04, 0.21, 0.09, 0.06, 0.31, 0.14, 0.15]
        : [0.05, 0.24, 0.1, 0.07, 0.38, 0.16];
      const headers = template.includeNotes
        ? ['#', 'Step', 'Type', 'Side', 'Key Parameters', 'Tool', 'Notes']
        : ['#', 'Step', 'Type', 'Side', 'Key Parameters', 'Tool'];
      let cy = tRect.y;
      const pdfTblScale = Math.max(0.7, Math.min(1.6, template.fontScale ?? 1));
      const pdfTblFs = (base: number) => +(base * pdfTblScale).toFixed(2);
      const cellPt = pdfTblFs(7.2);
      const lineStepIn = (cellPt * 1.32) / 72;
      const headH = Math.max(0.3, 0.3 * Math.max(1, pdfTblScale));
      const minRowH = Math.max(0.42, 0.32 * pdfTblScale);
      doc.setFillColor(...accentRgb);
      doc.rect(tRect.x, cy, tableW, headH, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(pdfTblFs(8));
      doc.setTextColor(255, 255, 255);
      let cx = tRect.x;
      headers.forEach((h, hi) => {
        drawPdfText(doc, h, cx + 0.06, cy + headH / 2 + (pdfTblFs(8) * 0.35) / 72);
        cx += cols[hi] * tableW;
      });
      cy += headH;
      page.rows.forEach((row, rIdx) => {
        const vals = template.includeNotes
          ? [row.stepLabel, row.title, row.type, row.side, row.summary, row.tool, row.notes]
          : [row.stepLabel, row.title, row.type, row.side, row.summary, row.tool];
        doc.setFontSize(cellPt);
        const wrappedCols = vals.map((val, vi) => {
          doc.setFont('helvetica', vi === 1 ? 'bold' : 'normal');
          const availW = Math.max(0.15, cols[vi] * tableW - 0.12);
          const lines = splitPdfTextToSize(doc, val || '', availW);
          return lines.length > 0 ? lines : [''];
        });
        const maxLines = wrappedCols.reduce((m, l) => Math.max(m, l.length), 1);
        const rowH = Math.max(minRowH, maxLines * lineStepIn + 0.12);
        doc.setFillColor(...(rIdx % 2 === 1 ? cardRgb : bgRgb));
        doc.rect(tRect.x, cy, tableW, rowH, 'F');
        doc.setDrawColor(...borderRgb);
        doc.setLineWidth(0.006);
        doc.rect(tRect.x, cy, tableW, rowH, 'S');
        cx = tRect.x;
        wrappedCols.forEach((lines, vi) => {
          doc.setFont('helvetica', vi === 1 ? 'bold' : 'normal');
          doc.setFontSize(cellPt);
          doc.setTextColor(...(vi === 1 || vi === 4 ? primaryRgb : mutedRgb));
          const blockH = lines.length * lineStepIn;
          const startY = cy + (rowH - blockH) / 2 + (cellPt * 0.88) / 72;
          lines.forEach((ln, li) => {
            drawPdfText(doc, ln, cx + 0.06, startY + li * lineStepIn);
          });
          cx += cols[vi] * tableW;
        });
        cy += rowH;
      });
    } else if (page.kind === 'specs') {
      drawChrome(page.chunkLabel);
      const tRect = resolveDocElementRect(ov, 'table:specs', {
        x: 0.45,
        y: 0.85,
        w: dims.width - 0.9,
        h: Math.max(1.2, dims.height - 1.4),
      });
      const tableW = tRect.w;
      const cols = [0.27, 0.16, 0.09, 0.09, 0.09, 0.08, 0.22];
      const headers = ['Specification', 'Category', 'LSL', 'Target', 'USL', 'Unit', 'Metrology'];
      let cy = tRect.y;
      const pdfSpecScale = Math.max(0.7, Math.min(1.6, template.fontScale ?? 1));
      const pdfSpecFs = (base: number) => +(base * pdfSpecScale).toFixed(2);
      const cellPt = pdfSpecFs(7.5);
      const lineStepIn = (cellPt * 1.32) / 72;
      const headH = Math.max(0.3, 0.3 * Math.max(1, pdfSpecScale));
      const minRowH = Math.max(0.36, 0.28 * pdfSpecScale);
      doc.setFillColor(...accentRgb);
      doc.rect(tRect.x, cy, tableW, headH, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(pdfSpecFs(8));
      doc.setTextColor(255, 255, 255);
      let cx = tRect.x;
      headers.forEach((h, hi) => {
        drawPdfText(doc, h, cx + 0.06, cy + headH / 2 + (pdfSpecFs(8) * 0.35) / 72);
        cx += cols[hi] * tableW;
      });
      cy += headH;
      page.rows.forEach((row, rIdx) => {
        const vals = [row.name, row.category, row.lsl, row.target, row.usl, row.unit, row.metrology];
        doc.setFontSize(cellPt);
        const wrappedCols = vals.map((val, vi) => {
          doc.setFont('helvetica', vi === 0 || vi === 3 ? 'bold' : 'normal');
          const availW = Math.max(0.15, cols[vi] * tableW - 0.12);
          const lines = splitPdfTextToSize(doc, val || '', availW);
          return lines.length > 0 ? lines : [''];
        });
        const maxLines = wrappedCols.reduce((m, l) => Math.max(m, l.length), 1);
        const rowH = Math.max(minRowH, maxLines * lineStepIn + 0.12);
        doc.setFillColor(...(rIdx % 2 === 1 ? cardRgb : bgRgb));
        doc.rect(tRect.x, cy, tableW, rowH, 'F');
        doc.setDrawColor(...borderRgb);
        doc.setLineWidth(0.006);
        doc.rect(tRect.x, cy, tableW, rowH, 'S');
        cx = tRect.x;
        wrappedCols.forEach((lines, vi) => {
          doc.setFont('helvetica', vi === 0 || vi === 3 ? 'bold' : 'normal');
          doc.setFontSize(cellPt);
          doc.setTextColor(...(vi === 3 ? accentRgb : vi === 0 ? primaryRgb : mutedRgb));
          const blockH = lines.length * lineStepIn;
          const startY = cy + (rowH - blockH) / 2 + (cellPt * 0.88) / 72;
          lines.forEach((ln, li) => {
            drawPdfText(doc, ln, cx + 0.06, startY + li * lineStepIn);
          });
          cx += cols[vi] * tableW;
        });
        cy += rowH;
      });
    }
  }

  onProgress?.({ completed: totalPages, total: totalPages, label: 'Finalizing PDF file...' });
  const filename = `${slugifyFilename(docTitle, 'microflow-report')}.pdf`;
  doc.save(filename);
  return filename;
}
