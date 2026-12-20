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
import { getMaterialById } from './materials';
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
  drawFlowchartToPdf,
  renderFlowchartSvg,
} from './flowchartExportRenderer';
import { buildSimulationProjectContext } from './projectUtils';
import { buildRenderPolygons, simulateCrossSection } from './simulationEngine';
import { resolveFlowParameters } from './variableUtils';
import { buildProjectWithFlowVariant, getActiveStepVariant, switchStepVariant } from './variantUtils';

export type DocExportFormat = 'pptx' | 'pdf';
export type DocGraphicMode = 'png' | 'svg';
export type DocTheme = 'paper' | 'dark';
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
  sharedScale: boolean;
  zScaleMode: 'linear' | 'auto-piecewise' | 'custom-piecewise';
  includeCover: boolean;
  includeFlowchart?: boolean;
  flowchartMode?: FlowchartMode;
  flowchartCols?: number;
  flowchartGroupByBlock?: boolean;
  flowchartHideBlockSteps?: boolean;
  includeStepVariants?: boolean;
  includeSubstrate: boolean;
  includeSteps: boolean;
  includeParamsTable: boolean;
  includeSpecsTable: boolean;
  includeNotes: boolean;
  bookmarkedOnly: boolean;
  stepsPerPage: DocStepsPerPage;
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
  sharedScale: true,
  zScaleMode: 'linear',
  includeCover: true,
  includeFlowchart: true,
  flowchartMode: 'horizontal',
  flowchartGroupByBlock: false,
  includeStepVariants: true,
  includeSubstrate: true,
  includeSteps: true,
  includeParamsTable: true,
  includeSpecsTable: true,
  includeNotes: true,
  bookmarkedOnly: false,
  stepsPerPage: 1,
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
      return `${a.mode} · ${a.temperatureC ?? 400}°C · ${a.durationMin ?? 30} min`;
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

function buildStepItemsWithVariants(
  rawFlow: ProcessFlow,
  includeSubstrate: boolean,
  bookmarkedOnly: boolean,
  includeAltStepVariants: boolean,
  thicknessUnit: ThicknessUnit,
  projectContext?: SimulationProjectContext
): BatchStepItem[] {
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
          const fvProject = buildProjectWithFlowVariant(baseProject, fv);
          const fvSubstrates = fvProject.substrates.filter((s) => selectedSubIds.has(s.id));
          return {
            fv,
            fvProject,
            fvContext: buildSimulationProjectContext(fvProject),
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

  const allStepItems: BatchStepItem[] = [];
  const perVariantData = variantContexts.map(({ fv, fvContext, fvSubstrates }) => {
    const perSubstrateData = fvSubstrates.map((sub) => {
      const items = buildStepItemsWithVariants(
        sub.flow,
        template.includeSubstrate,
        template.bookmarkedOnly,
        includeStepVariants && !isMultiFlowVariant,
        thicknessUnit,
        fvContext
      );
      allStepItems.push(...items);
      const bounds = template.sharedScale ? computeGlobalVerticalBounds(items) : undefined;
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

  const rowsPerPage = template.pageSize.includes('portrait') ? 16 : 11;

  for (const { fv, perSubstrateData } of perVariantData) {
    const fvPrefix = isMultiFlowVariant && fv ? `${fv.name} · ` : '';

    for (const { sub, items, bounds, enabledSteps } of perSubstrateData) {
      const subPrefix = isMultiWafer ? `${sub.name} · ` : '';
      const prefix = `${fvPrefix}${subPrefix}`;

      if (template.includeSteps && items.length > 0) {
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
            substrateId: sub.id,
            substrateName:
              isMultiFlowVariant && fv
                ? isMultiWafer
                  ? `${fv.name} · ${sub.name}`
                  : fv.name
                : isMultiWafer
                ? sub.name
                : undefined,
            substrateColor: isMultiFlowVariant && fv ? fv.color || sub.color : isMultiWafer ? sub.color : undefined,
            variantName: fv?.name,
            pageIndexLabel:
              totalStepPages > 1
                ? `${prefix}Cross-Sections (${pageNum}/${totalStepPages})`
                : `${prefix}Cross-Sections`,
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
        const totalChunks = Math.ceil(rows.length / rowsPerPage);
        for (let i = 0; i < rows.length; i += rowsPerPage) {
          const chunkNum = Math.floor(i / rowsPerPage) + 1;
          pages.push({
            kind: 'params',
            rows: rows.slice(i, i + rowsPerPage),
            substrateId: sub.id,
            substrateName: isMultiWafer ? sub.name : undefined,
            substrateColor: isMultiWafer ? sub.color : undefined,
            variantName: fv?.name,
            chunkLabel:
              totalChunks > 1
                ? `${prefix}Process Parameters (${chunkNum}/${totalChunks})`
                : `${prefix}Process Parameters`,
          });
        }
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
    const totalChunks = Math.ceil(rows.length / rowsPerPage);
    for (let i = 0; i < rows.length; i += rowsPerPage) {
      const chunkNum = Math.floor(i / rowsPerPage) + 1;
      pages.push({
        kind: 'specs',
        rows: rows.slice(i, i + rowsPerPage),
        chunkLabel:
          totalChunks > 1
            ? `Process Specifications (${chunkNum}/${totalChunks})`
            : 'Process Specifications',
      });
    }
  }

  return { pages, stepItems: allStepItems, globalBounds, substrates };
}

function getBatchRenderOptions(
  template: DocTemplateConfig,
  thicknessUnit: ThicknessUnit,
  forceSolid?: boolean,
  customZConfig?: CustomZZonesConfig,
  fixedLegendRows?: number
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
    fixedLegendRows,
    sharedScale: template.sharedScale,
    zScaleMode: template.zScaleMode,
    customZConfig,
    thicknessUnit,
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
  }
): FlowchartExportOptions {
  return {
    substrates,
    projectContext,
    theme: template.theme,
    renderMode: forceSolid ? 'solid' : template.renderMode,
    showOutlines: template.showOutlines,
    showLegend: template.showLegend,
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
    hideBlockStepList: Boolean(template.flowchartHideBlockSteps),
    includeAltVariants: extra?.includeAltVariants,
    compareFlowVariants: extra?.compareFlowVariants,
  };
}

function rasterizeSvgToPngDataUrl(
  svg: string,
  width: number,
  height: number,
  scale: number
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const encoded = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    img.onload = () => {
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
        reject(new Error('Could not initialize 2D canvas context.'));
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('Failed to rasterize SVG cross-section.'));
    img.src = encoded;
  });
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

export async function exportDocumentPptx(
  flow: ProcessFlow,
  pages: DocPage[],
  template: DocTemplateConfig,
  thicknessUnit: ThicknessUnit,
  globalBounds?: { minY: number; maxY: number },
  onProgress?: (p: DocExportProgress) => void,
  customZConfig?: CustomZZonesConfig,
  projectContext?: SimulationProjectContext,
  documentTitle?: string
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
    fixedLegendRows
  );
  const totalPages = pages.length;

  const headerLogo = template.logoDataUrl
    ? await prepareLogoForExport(template.logoDataUrl, 1.15, 0.38)
    : null;
  const coverLogo = template.logoDataUrl
    ? await prepareLogoForExport(template.logoDataUrl, 2.8, 0.9)
    : null;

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
      slide.addText(template.headerText || docTitle, {
        x: headerRect.x,
        y: headerRect.y,
        w: headerRect.w,
        h: headerRect.h,
        fontSize: 9,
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
        fontSize: 16,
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
          fontSize: 8.5,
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
          fontSize: 8.5,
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
      slide.addText(template.headerText || 'MicroFlow Process Report', {
        x: coverHeaderRect.x,
        y: coverHeaderRect.y,
        w: coverHeaderRect.w,
        h: coverHeaderRect.h,
        fontSize: 12,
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
        fontSize: 32,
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
        fontSize: 14,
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
          fontSize: 8,
          bold: true,
          color: accentHex,
          fontFace: 'Calibri',
        });
        slide.addText(c.value, {
          x: cx + 0.14,
          y: statsRect.y + 0.34,
          w: cw - 0.28,
          h: Math.max(0.24, statsRect.h - 0.44),
          fontSize: 12,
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
          fontSize: 9,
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
        }
      );
      const rendered = renderFlowchartSvg(fcOpts);
      const imgData =
        template.graphicMode === 'svg'
          ? svgToBase64DataUrl(rendered.svg)
          : await rasterizeSvgToPngDataUrl(
              rendered.svg,
              rendered.width,
              rendered.height,
              template.pngScale
            );
      slide.addImage({
        data: imgData,
        x: r.x,
        y: r.y,
        w: r.w,
        h: r.h,
        sizing: { type: 'contain', w: r.w, h: r.h },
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
      const areaH = dims.height - 1.38;
      const rects = getGridRects(areaX, areaY, areaW, areaH, page.items.length, 0.22);
      const stepFlow = page.flow || flow;
      const stepBounds = page.globalBounds ?? globalBounds;

      for (let i = 0; i < page.items.length; i++) {
        const item = page.items[i];
        const r = resolveDocElementRect(ov, `step:${pIdx}:${i}`, rects[i]);
        const rendered = renderBatchStepSvg(item, stepFlow, batchOpts, stepBounds);
        const imgData =
          template.graphicMode === 'svg'
            ? svgToBase64DataUrl(rendered.svg)
            : await rasterizeSvgToPngDataUrl(
                rendered.svg,
                rendered.width,
                rendered.height,
                template.pngScale
              );

        slide.addImage({
          data: imgData,
          x: r.x,
          y: r.y,
          w: r.w,
          h: r.h,
          sizing: { type: 'contain', w: r.w, h: r.h },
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
        fontSize: 9,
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
        fontSize: 9.5,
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
  documentTitle?: string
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
    fixedLegendRows
  );
  const totalPages = pages.length;

  const headerLogo = template.logoDataUrl
    ? await prepareLogoForExport(template.logoDataUrl, 1.15, 0.38)
    : null;
  const coverLogo = template.logoDataUrl
    ? await prepareLogoForExport(template.logoDataUrl, 2.8, 0.9)
    : null;

  const drawVectorStep = (
    item: BatchStepItem,
    stepFlow: ProcessFlow,
    stepBounds: { minY: number; maxY: number } | undefined,
    rx: number,
    ry: number,
    rw: number,
    rh: number
  ) => {
    doc.setFillColor(...cardRgb);
    doc.setDrawColor(...borderRgb);
    doc.setLineWidth(0.012);
    doc.roundedRect(rx, ry, rw, rh, 0.06, 0.06, 'FD');

    const pad = 0.14;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...primaryRgb);
    doc.text(
      `${item.indexLabel} · ${item.title}`.slice(0, item.variantBadge ? 44 : 62),
      rx + pad,
      ry + pad + 0.12
    );

    if (item.variantBadge) {
      const clipped = item.variantBadge.slice(0, 22);
      const bw = Math.min(1.65, Math.max(0.68, clipped.length * 0.062 + 0.16));
      const bx = rx + rw - pad - bw;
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
      doc.roundedRect(bx, by, bw, 0.18, 0.04, 0.04, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.5);
      doc.setTextColor(...vText);
      doc.text(clipped, bx + bw / 2, by + 0.115, { align: 'center' });
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...mutedRgb);
    doc.text(item.subtitle.slice(0, 78), rx + pad, ry + pad + 0.27);

    const plotX = rx + pad;
    const plotY = ry + pad + 0.36;
    const plotW = Math.max(0.5, rw - pad * 2);
    const plotH = Math.max(0.5, rh - pad * 2 - 0.56);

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
      doc.setFontSize(6.5);
      doc.setTextColor(...mutedRgb);
      doc.text(`0`, plotX, plotY + plotH + 0.12);
      doc.text(formatThickness(waferW, thicknessUnit), plotX + plotW, plotY + plotH + 0.12, {
        align: 'right',
      });
      doc.text(formatThickness(maxY, thicknessUnit), plotX + 0.03, plotY + 0.1);
      doc.text(formatThickness(minY, thicknessUnit), plotX + 0.03, plotY + plotH - 0.04);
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
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(...accentRgb);
      doc.text(template.headerText || docTitle, headerRect.x, headerRect.y + 0.13);
      const titleRect = resolveDocElementRect(ov, 'chrome:title', {
        x: tx,
        y: 0.36,
        w: dims.width - tx - 1.2,
        h: 0.32,
      });
      doc.setFontSize(14);
      doc.setTextColor(...primaryRgb);
      doc.text(sectionLabel, titleRect.x, titleRect.y + 0.18);

      doc.setDrawColor(...borderRgb);
      doc.setLineWidth(0.01);
      doc.line(0.45, dims.height - 0.42, dims.width - 0.45, dims.height - 0.42);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(...mutedRgb);
      if (template.footerText) {
        const footerRect = resolveDocElementRect(ov, 'chrome:footer', {
          x: 0.45,
          y: dims.height - 0.36,
          w: dims.width - 2.2,
          h: 0.24,
        });
        doc.text(template.footerText, footerRect.x, footerRect.y + 0.12);
      }
      if (template.showPageNumbers) {
        const pageNumRect = resolveDocElementRect(ov, 'chrome:pageNum', {
          x: dims.width - 1.35,
          y: dims.height - 0.36,
          w: 0.9,
          h: 0.24,
        });
        doc.text(`${pIdx + 1} / ${totalPages}`, pageNumRect.x + pageNumRect.w, pageNumRect.y + 0.12, {
          align: 'right',
        });
      }
    };

    if (page.kind === 'cover') {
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
      doc.setFontSize(11);
      doc.setTextColor(...accentRgb);
      doc.text(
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
      doc.setFontSize(26);
      doc.setTextColor(...primaryRgb);
      const titleLines = doc.splitTextToSize(page.title, coverTitleRect.w);
      doc.text(titleLines, coverTitleRect.x, coverTitleRect.y + 0.28);
      const coverSubRect = resolveDocElementRect(ov, 'cover:subtitle', {
        x: 0.8,
        y: coverLogo ? 3.25 : 2.95,
        w: dims.width - 2.2,
        h: 0.9,
      });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(12);
      doc.setTextColor(...mutedRgb);
      const subLines = doc.splitTextToSize(page.subtitle, coverSubRect.w);
      doc.text(subLines, coverSubRect.x, coverSubRect.y + 0.18);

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
        doc.setFontSize(7.5);
        doc.setTextColor(...accentRgb);
        doc.text(c.label, cx + 0.14, statsRect.y + 0.24);
        doc.setFontSize(10.5);
        doc.setTextColor(...primaryRgb);
        doc.text(c.value, cx + 0.14, statsRect.y + 0.54);
      });
      if (template.footerText) {
        const coverFooterRect = resolveDocElementRect(ov, 'cover:footer', {
          x: 0.8,
          y: dims.height - 0.45,
          w: dims.width - 1.6,
          h: 0.25,
        });
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(...mutedRgb);
        doc.text(template.footerText, coverFooterRect.x, coverFooterRect.y + 0.12);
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
        }
      );
      const rendered = renderFlowchartSvg(fcOpts);
      if (template.graphicMode === 'svg') {
        drawFlowchartToPdf(doc, rendered.scene, fcOpts, r.x, r.y, r.w, r.h);
      } else {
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
      const areaH = dims.height - 1.38;
      const rects = getGridRects(areaX, areaY, areaW, areaH, page.items.length, 0.22);
      const stepFlow = page.flow || flow;
      const stepBounds = page.globalBounds ?? globalBounds;

      for (let i = 0; i < page.items.length; i++) {
        const item = page.items[i];
        const r = resolveDocElementRect(ov, `step:${pIdx}:${i}`, rects[i]);
        if (template.graphicMode === 'svg') {
          drawVectorStep(item, stepFlow, stepBounds, r.x, r.y, r.w, r.h);
        } else {
          const rendered = renderBatchStepSvg(item, stepFlow, batchOpts, stepBounds);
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
      const rowH = 0.42;
      doc.setFillColor(...accentRgb);
      doc.rect(tRect.x, cy, tableW, 0.3, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(255, 255, 255);
      let cx = tRect.x;
      headers.forEach((h, hi) => {
        doc.text(h, cx + 0.06, cy + 0.19);
        cx += cols[hi] * tableW;
      });
      cy += 0.3;
      page.rows.forEach((row, rIdx) => {
        doc.setFillColor(...(rIdx % 2 === 1 ? cardRgb : bgRgb));
        doc.rect(tRect.x, cy, tableW, rowH, 'F');
        doc.setDrawColor(...borderRgb);
        doc.setLineWidth(0.006);
        doc.rect(tRect.x, cy, tableW, rowH, 'S');
        const vals = template.includeNotes
          ? [row.stepLabel, row.title, row.type, row.side, row.summary, row.tool, row.notes]
          : [row.stepLabel, row.title, row.type, row.side, row.summary, row.tool];
        cx = tRect.x;
        vals.forEach((val, vi) => {
          doc.setFont('helvetica', vi === 1 ? 'bold' : 'normal');
          doc.setFontSize(7.2);
          doc.setTextColor(...(vi === 1 || vi === 4 ? primaryRgb : mutedRgb));
          const maxChars = Math.max(6, Math.floor(cols[vi] * tableW * 15));
          const lines = doc.splitTextToSize(val || '', cols[vi] * tableW - 0.1).slice(0, 2);
          doc.text(lines.length > 0 ? lines : [String(val).slice(0, maxChars)], cx + 0.06, cy + 0.16);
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
      const rowH = 0.36;
      doc.setFillColor(...accentRgb);
      doc.rect(tRect.x, cy, tableW, 0.3, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(255, 255, 255);
      let cx = tRect.x;
      headers.forEach((h, hi) => {
        doc.text(h, cx + 0.06, cy + 0.19);
        cx += cols[hi] * tableW;
      });
      cy += 0.3;
      page.rows.forEach((row, rIdx) => {
        doc.setFillColor(...(rIdx % 2 === 1 ? cardRgb : bgRgb));
        doc.rect(tRect.x, cy, tableW, rowH, 'F');
        doc.setDrawColor(...borderRgb);
        doc.setLineWidth(0.006);
        doc.rect(tRect.x, cy, tableW, rowH, 'S');
        const vals = [row.name, row.category, row.lsl, row.target, row.usl, row.unit, row.metrology];
        cx = tRect.x;
        vals.forEach((val, vi) => {
          doc.setFont('helvetica', vi === 0 || vi === 3 ? 'bold' : 'normal');
          doc.setFontSize(7.5);
          doc.setTextColor(...(vi === 3 ? accentRgb : vi === 0 ? primaryRgb : mutedRgb));
          doc.text(val || '', cx + 0.06, cy + 0.22);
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
