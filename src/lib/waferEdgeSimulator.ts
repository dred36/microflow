/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  ProcessFlow,
  ProcessStep,
  Material,
  SubstrateLayer,
  WaferEdgeConfig,
  WaferEdgeBevelProfile,
  DepositionConfig,
  EtchConfig,
  EtchRecipe,
} from '../types/microfab';

export function isWetEtchType(etchType?: EtchConfig['etchType']): boolean {
  return etchType === 'wet-isotropic' || etchType === 'wet-koh';
}

export function isBothSidesDepositionMethod(
  method?: DepositionConfig['method']
): boolean {
  return (
    method === 'Thermal Oxidation' ||
    method === 'LPCVD' ||
    method === 'ALD'
  );
}
import {
  getMaterialById,
  isSiliconOxideMaterial,
  isThermalOxidizableSiliconMaterial,
  CARRIER_TAPE_IDS,
} from './materials';
import { getEtchRecipes, getEtchRateNmMin } from './etchRates';

export interface EdgeFilmSegment {
  materialId: string;
  thicknessNm: number;
  stepId?: string;
  isResist?: boolean;
  isEdgeBead?: boolean;
  isDamaged?: boolean;
}

export interface WaferEdgeColumn {
  /** Distance inward from the outermost wafer apex (mm): 0 = apex, viewSpanMm = inner flat */
  distFromEdgeMm: number;
  /** Plot X coordinate from left edge of view window (mm): 0 = inner flat, viewSpanMm = wafer apex */
  xMm: number;
  /** Bevel normalized Z factor [0..1] (0 at apex, 1 on flat shoulder) */
  bevelNormZ: number;
  /** Local surface cosine relative to normal incidence (1 on flat, drops on bevel) */
  slopeCos: number;
  /** Base substrate half-thickness at this radial position before top/bot etch losses (µm) */
  baseTopUm: number;
  baseBotUm: number;
  /** Actual substrate top & bottom Z (µm relative to wafer mid-plane) after Si consumption/etch */
  subTopUm: number;
  subBotUm: number;
  /** Upper substrate stack layers (e.g. BOX + SOI device layer) above base wafer */
  upperSubstrateLayers: EdgeFilmSegment[];
  /** Deposited / coated / oxidized front-side films above substrate */
  frontLayers: EdgeFilmSegment[];
  /** Backside films below substrate bottom */
  backLayers: EdgeFilmSegment[];
  /** Diagnostic flags per radial column */
  subEtchedNm: number;
  subEtchedTopNm: number;
  subEtchedBotNm: number;
  subCmpRemovedTopNm: number;
  subCmpRemovedBotNm: number;
  hasEdgeBead: boolean;
  hasClampOnResist: boolean;
  hasExposedGapEtch: boolean;
  hasBevelAttack: boolean;
  hasBackBevelAttack: boolean;
  hasBevelMetalContamination: boolean;
  hasFrontBevelMetal: boolean;
  hasBackBevelMetal: boolean;
}

export type EdgeDiagnosticSeverity = 'nominal' | 'caution' | 'critical';

export interface WaferEdgeDiagnostic {
  id: string;
  severity: EdgeDiagnosticSeverity;
  title: string;
  detail: string;
  zoneMm?: [number, number]; // [fromEdgeMm, toEdgeMm]
  stepIndex?: number;
}

export interface WaferEdgeHardwareOverlay {
  ebrActive: boolean;
  ebrWidthMm?: number;
  ebrBacksideRinse?: boolean;
  edgeRingActive: boolean;
  edgeRingExclusionMm?: number;
  edgeRingType?: 'focus-ring' | 'clamp-ring' | 'bevel-shield';
  etchCategory?: 'dry' | 'wet';
  etchSide?: 'front' | 'back' | 'both';
  shadowShieldActive?: boolean;
  shadowShieldWidthMm?: number;
}

export interface WaferEdgeStepSnapshot {
  /** -1 = Starting Substrate, 0..N-1 = flow.steps index */
  stepIndex: number;
  stepId: string;
  stepNumber: number; // 0 for substrate, 1..N for steps
  title: string;
  stepType: ProcessStep['type'] | 'substrate';
  columns: WaferEdgeColumn[];
  hardware: WaferEdgeHardwareOverlay;
  diagnostics: WaferEdgeDiagnostic[];
  overallStatus: EdgeDiagnosticSeverity;
  metrics: {
    peakEdgeBeadNm: number;
    bevelFilmNm: number;
    exposedSiZoneMm: number;
    maxEdgeTrenchNm: number;
    interiorFilmNm: number;
    ebrWidthMm: number | null;
    edgeRingExclusionMm: number | null;
    shadowShieldWidthMm: number | null;
    exposedBevelMetals: string[];
  };
}

export interface ResolvedWaferEdgeConfig {
  diameterMm: number;
  waferThicknessUm?: number;
  matchSubstrateThickness?: boolean;
  coreLayerId?: string;
  bevelProfile: WaferEdgeBevelProfile;
  bevelWidthMm: number;
  viewSpanMm: number;
}

export type WaferThicknessSource =
  | 'custom'
  | 'substrate-core'
  | 'diameter-default';

export interface WaferEdgeSimulationResult {
  config: ResolvedWaferEdgeConfig;
  nominalWaferThicknessUm: number;
  thicknessSource: WaferThicknessSource;
  diameterDefaultThicknessUm: number;
  baseSubLayerId: string;
  baseSubLayerName: string;
  baseSubMaterialId: string;
  coreLayerIndex: number;
  substrateCoreThicknessUm: number;
  lowerSubstrateLayerCount: number;
  upperSubstrateLayerCount: number;
  snapshots: WaferEdgeStepSnapshot[];
}

export const DEFAULT_WAFER_THICKNESS_BY_DIAMETER: Record<number, number> = {
  100: 525,
  150: 675,
  200: 725,
  300: 775,
};

export function resolveWaferEdgeConfig(
  flow: ProcessFlow,
  override?: WaferEdgeConfig
): ResolvedWaferEdgeConfig {
  const src = override ?? flow.waferEdge ?? {};
  const diameterMm = src.diameterMm ?? 200;
  const rawThickness = src.waferThicknessUm;
  const waferThicknessUm =
    rawThickness !== undefined && Number.isFinite(rawThickness) && rawThickness > 0
      ? Math.max(0.5, Math.min(3000, rawThickness))
      : undefined;
  const matchSubstrateThickness = src.matchSubstrateThickness;
  const coreLayerId = src.coreLayerId ? src.coreLayerId : undefined;
  const bevelProfile: WaferEdgeBevelProfile = src.bevelProfile ?? 'rounded';
  const bevelWidthMm = Math.max(0.15, Math.min(1.2, src.bevelWidthMm ?? 0.45));
  const viewSpanMm = Math.max(3.0, Math.min(8.0, src.viewSpanMm ?? 5.5));
  return {
    diameterMm,
    waferThicknessUm,
    matchSubstrateThickness,
    coreLayerId,
    bevelProfile,
    bevelWidthMm,
    viewSpanMm,
  };
}

/**
 * Identifies the bulk wafer core layer within a multi-layer substrate stack
 * instead of assuming substrateLayers[0] is always the wafer core.
 */
export function resolveWaferCoreLayerIndex(
  substrateLayers: SubstrateLayer[],
  materials: Material[],
  preferredCoreLayerId?: string
): number {
  if (substrateLayers.length <= 1) return 0;

  if (preferredCoreLayerId) {
    const explicitIdx = substrateLayers.findIndex(
      (l) => l.id === preferredCoreLayerId
    );
    if (explicitIdx >= 0) return explicitIdx;
  }

  // Macroscopic layers (>= 20 µm = 20,000 nm) unambiguously identify physical wafer handles/cores
  const maxThickNm = Math.max(...substrateLayers.map((l) => l.thickness || 0));
  if (maxThickNm >= 20000) {
    let bestIdx = 0;
    let bestScore = -Infinity;
    substrateLayers.forEach((layer, idx) => {
      const mat = getMaterialById(materials, layer.materialId);
      const t = layer.thickness || 0;
      const name = layer.name || '';
      const hasCoreName = /\b(bulk|wafer|handle|core|substrate)\b/i.test(name);
      const tieBonus =
        (mat.category === 'substrate' ? maxThickNm * 0.08 : 0) +
        (hasCoreName ? maxThickNm * 0.04 : 0) +
        (mat.category === 'semiconductor' ? maxThickNm * 0.02 : 0);
      const score = t + tieBonus;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    });
    return bestIdx;
  }

  // Representative micro-scale stack (< 20 µm): rank by material role, layer naming, and thickness
  let bestIdx = 0;
  let bestScore = -Infinity;
  substrateLayers.forEach((layer, idx) => {
    const mat = getMaterialById(materials, layer.materialId);
    const name = layer.name || '';
    let score = 0;
    if (mat.category === 'substrate') score += 1000;
    else if (mat.category === 'semiconductor') score += 350;
    else if (mat.category === 'metal' || mat.category === 'photoresist') score -= 300;

    if (/\b(bulk|wafer|handle|core)\b/i.test(name)) score += 900;
    else if (/\bsubstrate\b/i.test(name)) score += 450;

    // Modest thickness tie-breaker so thicker structural layers win within the same class
    score += Math.min(250, (layer.thickness || 0) / 40);

    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  });

  return bestIdx;
}

function computeBevelProfile(
  distFromEdgeMm: number,
  bevelWidthMm: number,
  profile: WaferEdgeBevelProfile,
  nominalWaferThicknessUm: number
): { normZ: number; slopeCos: number } {
  if (distFromEdgeMm >= bevelWidthMm) {
    return { normZ: 1, slopeCos: 1 };
  }
  const safeBevelMm = Math.max(0.05, bevelWidthMm);
  const u = Math.max(0, Math.min(1, distFromEdgeMm / safeBevelMm));
  // Physical bevel slope aspect: half-wafer thickness (mm) divided by radial bevel width (mm)
  const halfThickMm = Math.max(0.005, nominalWaferThicknessUm / 2000);
  const bevelAspect = halfThickMm / safeBevelMm;

  if (profile === 'square') {
    const lip = 0.06;
    if (u >= lip) return { normZ: 1, slopeCos: 1 };
    const dNorm = 1 / lip;
    const slopeCos = Math.max(
      0.12,
      Math.min(1, 1 / Math.sqrt(1 + Math.pow(bevelAspect * dNorm, 2)))
    );
    return {
      normZ: u / lip,
      slopeCos,
    };
  }

  if (profile === 'chamfered') {
    // Lower steep apex nose (0..0.16) + primary bevel chamfer (0.16..1.0)
    if (u < 0.16) {
      const dNorm = 0.28 / 0.16;
      const slopeCos = Math.max(
        0.16,
        Math.min(1, 1 / Math.sqrt(1 + Math.pow(bevelAspect * dNorm, 2)))
      );
      return {
        normZ: (u / 0.16) * 0.28,
        slopeCos,
      };
    }
    const dNorm = 0.72 / 0.84;
    const slopeCos = Math.max(
      0.32,
      Math.min(0.98, 1 / Math.sqrt(1 + Math.pow(bevelAspect * dNorm, 2)))
    );
    return {
      normZ: 0.28 + ((u - 0.16) / 0.84) * 0.72,
      slopeCos,
    };
  }

  // 'rounded' SEMI T-profile elliptical bevel
  const normZ = Math.sqrt(Math.max(0, 1 - (1 - u) * (1 - u)));
  const dNorm = (1 - u) / Math.max(0.12, normZ);
  const slopeCos = Math.max(
    0.14,
    Math.min(1, 1 / Math.sqrt(1 + Math.pow(bevelAspect * dNorm, 2)))
  );
  return { normZ, slopeCos };
}

function isResistMat(mat: Material): boolean {
  return (
    mat.category === 'photoresist' ||
    mat.id.startsWith('mat_pr_') ||
    mat.id === 'mat_dfr'
  );
}

function mergeTopLayer(
  stack: EdgeFilmSegment[],
  seg: EdgeFilmSegment
): EdgeFilmSegment[] {
  if (seg.thicknessNm <= 0.1) return stack;
  const last = stack[stack.length - 1];
  if (
    last &&
    last.materialId === seg.materialId &&
    last.stepId === seg.stepId &&
    Boolean(last.isEdgeBead) === Boolean(seg.isEdgeBead) &&
    Boolean(last.isDamaged) === Boolean(seg.isDamaged)
  ) {
    const next = [...stack];
    next[next.length - 1] = {
      ...last,
      thicknessNm: last.thicknessNm + seg.thicknessNm,
    };
    return next;
  }
  return [...stack, seg];
}

function cloneColumns(cols: WaferEdgeColumn[]): WaferEdgeColumn[] {
  return cols.map((c) => ({
    ...c,
    upperSubstrateLayers: c.upperSubstrateLayers.map((l) => ({ ...l })),
    frontLayers: c.frontLayers.map((l) => ({ ...l })),
    backLayers: c.backLayers.map((l) => ({ ...l })),
  }));
}

function sumThicknessNm(layers: EdgeFilmSegment[]): number {
  return layers.reduce((acc, l) => acc + l.thicknessNm, 0);
}

function getEffectiveOxideNmAboveSi(
  col: WaferEdgeColumn,
  materials: Material[]
): number {
  let oxideNm = 0;
  for (let i = col.frontLayers.length - 1; i >= 0; i--) {
    const seg = col.frontLayers[i];
    const mat = getMaterialById(materials, seg.materialId);
    if (isSiliconOxideMaterial(mat)) {
      oxideNm += seg.thicknessNm;
    } else if (isThermalOxidizableSiliconMaterial(mat)) {
      break;
    }
  }
  return oxideNm;
}

function getEffectiveBackOxideNmAboveSi(
  col: WaferEdgeColumn,
  materials: Material[]
): number {
  let oxideNm = 0;
  for (let i = col.backLayers.length - 1; i >= 0; i--) {
    const seg = col.backLayers[i];
    const mat = getMaterialById(materials, seg.materialId);
    if (isSiliconOxideMaterial(mat)) {
      oxideNm += seg.thicknessNm;
    } else if (isThermalOxidizableSiliconMaterial(mat)) {
      break;
    }
  }
  return oxideNm;
}

function computeStatusFromDiagnostics(
  diags: WaferEdgeDiagnostic[]
): EdgeDiagnosticSeverity {
  if (diags.some((d) => d.severity === 'critical')) return 'critical';
  if (diags.some((d) => d.severity === 'caution')) return 'caution';
  return 'nominal';
}

function inspectBevelMetalExposure(
  columns: WaferEdgeColumn[],
  bevelWidthMm: number,
  materials: Material[]
): {
  exposedMetals: string[];
  hasMobileOrApexMetal: boolean;
  minD: number;
  maxD: number;
} {
  const metalFormulaSet = new Set<string>();
  let hasMobileOrApexMetal = false;
  let minD = Infinity;
  let maxD = -Infinity;

  const bevelLimit = bevelWidthMm + 0.15;
  for (const col of columns) {
    col.hasBevelMetalContamination = false;
    col.hasFrontBevelMetal = false;
    col.hasBackBevelMetal = false;
    if (col.distFromEdgeMm > bevelLimit) continue;

    const topFront =
      col.frontLayers.length > 0
        ? col.frontLayers[col.frontLayers.length - 1]
        : col.upperSubstrateLayers[col.upperSubstrateLayers.length - 1];
    const topBack =
      col.backLayers.length > 0
        ? col.backLayers[col.backLayers.length - 1]
        : undefined;

    const checks: { seg?: EdgeFilmSegment; side: 'front' | 'back' }[] = [
      { seg: topFront, side: 'front' },
      { seg: topBack, side: 'back' },
    ];

    for (const { seg, side } of checks) {
      if (!seg || seg.thicknessNm < 1.5) continue;
      const mat = getMaterialById(materials, seg.materialId);
      if (mat.category === 'metal') {
        col.hasBevelMetalContamination = true;
        if (side === 'front') col.hasFrontBevelMetal = true;
        else col.hasBackBevelMetal = true;
        metalFormulaSet.add(mat.formula || mat.name);
        minD = Math.min(minD, col.distFromEdgeMm);
        maxD = Math.max(maxD, col.distFromEdgeMm);
        const isMobile =
          mat.id === 'mat_cu' ||
          mat.id === 'mat_au' ||
          mat.id === 'mat_pt' ||
          /\b(cu|au|pt|ag|fe|ni)\b/i.test(`${mat.formula} ${mat.name}`);
        if (isMobile || col.distFromEdgeMm <= bevelWidthMm * 0.75) {
          hasMobileOrApexMetal = true;
        }
      }
    }
  }

  return {
    exposedMetals: Array.from(metalFormulaSet),
    hasMobileOrApexMetal,
    minD: Number.isFinite(minD) ? minD : 0,
    maxD: Number.isFinite(maxD) ? maxD : 0,
  };
}

function buildSnapshotMetrics(
  columns: WaferEdgeColumn[],
  bevelWidthMm: number,
  ebrWidthMm: number | null,
  edgeRingExclusionMm: number | null,
  shadowShieldWidthMm: number | null,
  exposedBevelMetals: string[]
) {
  let peakEdgeBeadNm = 0;
  let bevelFilmSum = 0;
  let bevelCount = 0;
  let exposedSiCols = 0;
  let maxEdgeTrenchNm = 0;

  for (const col of columns) {
    const resistNm = col.frontLayers
      .filter((l) => l.isResist)
      .reduce((acc, l) => acc + l.thicknessNm, 0);
    if (col.hasEdgeBead && resistNm > peakEdgeBeadNm) {
      peakEdgeBeadNm = resistNm;
    } else if (col.distFromEdgeMm <= 2.2 && resistNm > peakEdgeBeadNm) {
      peakEdgeBeadNm = resistNm;
    }
    const frontTotal = sumThicknessNm(col.frontLayers);
    if (col.distFromEdgeMm <= bevelWidthMm + 0.05) {
      bevelFilmSum += frontTotal;
      bevelCount += 1;
    }
    if (frontTotal < 1 && col.upperSubstrateLayers.length === 0) {
      exposedSiCols += 1;
    }
    if (col.subEtchedNm > maxEdgeTrenchNm) {
      maxEdgeTrenchNm = col.subEtchedNm;
    }
  }

  const colSpacingMm =
    columns.length > 1
      ? Math.abs(columns[1].distFromEdgeMm - columns[0].distFromEdgeMm)
      : 0;
  const interiorCol = columns[0];
  const interiorFilmNm = interiorCol ? sumThicknessNm(interiorCol.frontLayers) : 0;

  return {
    peakEdgeBeadNm: Math.round(peakEdgeBeadNm),
    bevelFilmNm: bevelCount > 0 ? Math.round(bevelFilmSum / bevelCount) : 0,
    exposedSiZoneMm: +(exposedSiCols * colSpacingMm).toFixed(2),
    maxEdgeTrenchNm: Math.round(maxEdgeTrenchNm),
    interiorFilmNm: Math.round(interiorFilmNm),
    ebrWidthMm,
    edgeRingExclusionMm,
    shadowShieldWidthMm,
    exposedBevelMetals,
  };
}

/**
 * Simulates the radial wafer edge & bevel condition across the entire process flow.
 * Tracks spin-coat edge beads, EBR solvent clearing, edge ring shielding, thermal oxidation,
 * plasma bevel attack, and EBR/edge-ring mismatch defects.
 */
export function simulateWaferEdge(
  flow: ProcessFlow,
  overrideConfig?: WaferEdgeConfig
): WaferEdgeSimulationResult {
  const config = resolveWaferEdgeConfig(flow, overrideConfig);
  const materials = flow.materials || [];
  const etchRecipes: EtchRecipe[] = getEtchRecipes(flow.etchLibrary);

  const substrateLayers =
    flow.substrateLayers && flow.substrateLayers.length > 0
      ? flow.substrateLayers
      : [
          {
            id: 'sub_default',
            name: 'Silicon Substrate',
            materialId: flow.substrateMaterialId || 'mat_si_sub',
            thickness: flow.substrateThickness || 3000,
          },
        ];

  const coreLayerIndex = resolveWaferCoreLayerIndex(
    substrateLayers,
    materials,
    config.coreLayerId
  );
  const baseSubLayer = substrateLayers[coreLayerIndex];
  const baseSubMat = getMaterialById(materials, baseSubLayer.materialId);
  const lowerSubLayers = substrateLayers.slice(0, coreLayerIndex);
  const upperSubLayers = substrateLayers.slice(coreLayerIndex + 1);

  // Physical wafer thickness in µm for macro bevel geometry & slope physics
  const substrateCoreThicknessUm = Math.max(
    0.05,
    (baseSubLayer?.thickness || 3000) / 1000
  );
  const diameterDefaultThicknessUm =
    DEFAULT_WAFER_THICKNESS_BY_DIAMETER[config.diameterMm] ?? 725;
  let nominalWaferThicknessUm: number;
  let thicknessSource: WaferThicknessSource;
  if (config.matchSubstrateThickness === true) {
    nominalWaferThicknessUm = substrateCoreThicknessUm;
    thicknessSource = 'substrate-core';
  } else if (config.matchSubstrateThickness === false) {
    if (config.waferThicknessUm !== undefined) {
      nominalWaferThicknessUm = config.waferThicknessUm;
      thicknessSource = 'custom';
    } else {
      nominalWaferThicknessUm = diameterDefaultThicknessUm;
      thicknessSource = 'diameter-default';
    }
  } else if (config.waferThicknessUm !== undefined) {
    nominalWaferThicknessUm = config.waferThicknessUm;
    thicknessSource = 'custom';
  } else if (substrateCoreThicknessUm >= 15) {
    // Respect physical core wafer thicknesses (>= 15 µm, including thinned MEMS/3DIC wafers)
    nominalWaferThicknessUm = substrateCoreThicknessUm;
    thicknessSource = 'substrate-core';
  } else {
    // Micro cross-section slice heights (< 15 µm, e.g. 3000 nm) map to SEMI diameter nominal thickness
    nominalWaferThicknessUm = diameterDefaultThicknessUm;
    thicknessSource = 'diameter-default';
  }
  const halfWaferUm = nominalWaferThicknessUm / 2;

  const numCols = 220;
  const initialCols: WaferEdgeColumn[] = [];
  for (let i = 0; i < numCols; i++) {
    const xMm = (i / (numCols - 1)) * config.viewSpanMm;
    const distFromEdgeMm = Math.max(0, config.viewSpanMm - xMm);
    const { normZ, slopeCos } = computeBevelProfile(
      distFromEdgeMm,
      config.bevelWidthMm,
      config.bevelProfile,
      nominalWaferThicknessUm
    );
    const baseTopUm = halfWaferUm * normZ;
    const baseBotUm = -halfWaferUm * normZ;

    // Upper substrate layers (above core, e.g. BOX + SOI device layer) inset inside the bevel shoulder
    const upperLayers: EdgeFilmSegment[] = [];
    if (upperSubLayers.length > 0) {
      const soiEdgeInsetMm = Math.max(config.bevelWidthMm + 0.15, 0.65);
      if (distFromEdgeMm >= soiEdgeInsetMm) {
        const taper = Math.min(1, (distFromEdgeMm - soiEdgeInsetMm) / 0.15);
        for (const ul of upperSubLayers) {
          upperLayers.push({
            materialId: ul.materialId,
            thicknessNm: Math.max(1, ul.thickness * taper),
            stepId: 'substrate',
          });
        }
      }
    }

    // Lower/backside substrate layers (below core) stack outward from subBotUm downward
    const lowerBackLayers: EdgeFilmSegment[] = [];
    if (lowerSubLayers.length > 0) {
      const lowerEdgeInsetMm = config.bevelWidthMm * 0.45;
      if (distFromEdgeMm >= lowerEdgeInsetMm) {
        const taper = Math.min(
          1,
          (distFromEdgeMm - lowerEdgeInsetMm) /
            Math.max(0.12, config.bevelWidthMm * 0.55)
        );
        for (let li = lowerSubLayers.length - 1; li >= 0; li--) {
          const ll = lowerSubLayers[li];
          lowerBackLayers.push({
            materialId: ll.materialId,
            thicknessNm: Math.max(1, ll.thickness * taper),
            stepId: 'substrate',
          });
        }
      }
    }

    initialCols.push({
      distFromEdgeMm,
      xMm,
      bevelNormZ: normZ,
      slopeCos,
      baseTopUm,
      baseBotUm,
      subTopUm: baseTopUm,
      subBotUm: baseBotUm,
      upperSubstrateLayers: upperLayers,
      frontLayers: [],
      backLayers: lowerBackLayers,
      subEtchedNm: 0,
      subEtchedTopNm: 0,
      subEtchedBotNm: 0,
      subCmpRemovedTopNm: 0,
      subCmpRemovedBotNm: 0,
      hasEdgeBead: false,
      hasClampOnResist: false,
      hasExposedGapEtch: false,
      hasBevelAttack: false,
      hasBackBevelAttack: false,
      hasBevelMetalContamination: false,
      hasFrontBevelMetal: false,
      hasBackBevelMetal: false,
    });
  }

  const initMetalExposure = inspectBevelMetalExposure(
    initialCols,
    config.bevelWidthMm,
    materials
  );

  const stackSummaryParts: string[] = [];
  if (lowerSubLayers.length > 0) {
    stackSummaryParts.push(`${lowerSubLayers.length} lower/backside`);
  }
  if (upperSubLayers.length > 0) {
    stackSummaryParts.push(`${upperSubLayers.length} upper/frontside`);
  }
  const thicknessDesc =
    thicknessSource === 'substrate-core'
      ? `${+nominalWaferThicknessUm.toFixed(1)} µm from substrate core`
      : thicknessSource === 'custom'
      ? `${+nominalWaferThicknessUm.toFixed(1)} µm custom thickness`
      : `${Math.round(nominalWaferThicknessUm)} µm SEMI default (core slice ${+substrateCoreThicknessUm.toFixed(1)} µm)`;

  const baseDiagnostics: WaferEdgeDiagnostic[] = [
    {
      id: 'sub_init',
      severity: 'nominal',
      title: `${config.diameterMm} mm Wafer Bevel Initialized`,
      detail: `${config.bevelProfile.toUpperCase()} bevel (${config.bevelWidthMm.toFixed(2)} mm transition, ${thicknessDesc}); core #${coreLayerIndex + 1} "${baseSubLayer.name || baseSubMat.name}" (${baseSubMat.formula})${
        stackSummaryParts.length > 0
          ? ` with ${stackSummaryParts.join(' & ')} substrate layer(s).`
          : '.'
      }`,
    },
  ];

  const snapshots: WaferEdgeStepSnapshot[] = [
    {
      stepIndex: -1,
      stepId: 'substrate',
      stepNumber: 0,
      title: 'Starting Substrate & Edge Bevel',
      stepType: 'substrate',
      columns: cloneColumns(initialCols),
      hardware: {
        ebrActive: false,
        edgeRingActive: false,
      },
      diagnostics: baseDiagnostics,
      overallStatus: 'nominal',
      metrics: buildSnapshotMetrics(
        initialCols,
        config.bevelWidthMm,
        null,
        null,
        null,
        initMetalExposure.exposedMetals
      ),
    },
  ];

  let currentCols = cloneColumns(initialCols);
  let lastEbrActive = false;
  let lastEbrWidthMm: number | null = null;
  let lastFrontEbrActive = false;
  let lastFrontEbrWidthMm: number | null = null;
  let lastBackEbrActive = false;
  let lastBackEbrWidthMm: number | null = null;
  let lastLithoHadResidue = false;

  flow.steps.forEach((step, idx) => {
    if (!step.enabled) return;

    const cols = cloneColumns(currentCols);
    // Clear step-transient highlight flags before applying current step
    for (const c of cols) {
      c.hasClampOnResist = false;
      c.hasExposedGapEtch = false;
      c.hasBevelAttack = false;
      c.hasBackBevelAttack = false;
      c.hasBevelMetalContamination = false;
      c.hasFrontBevelMetal = false;
      c.hasBackBevelMetal = false;
    }

    const side = step.side || 'front';
    const stepDiags: WaferEdgeDiagnostic[] = [];
    const hardware: WaferEdgeHardwareOverlay = {
      ebrActive: false,
      edgeRingActive: false,
    };

    if (step.type === 'deposition' && step.deposition) {
      const dep = step.deposition;
      const matId = step.materialId || 'mat_sio2_pecvd';
      const depMat = getMaterialById(materials, matId);
      const thicknessNm = Math.max(1, dep.thickness ?? step.thickness ?? 200);
      const isThermalOx = dep.method === 'Thermal Oxidation';
      const isSpin = dep.depositionType === 'spin-coat' || dep.method === 'Spin Coat';
      const isDryFilm =
        dep.depositionType === 'dry-film' || dep.method === 'Dry Film Lamination';
      const isPlatingMethod =
        dep.method === 'Electroplating' || dep.method === 'Electroless Plating';
      const isBottomUp = dep.depositionType === 'bottom-up';
      const isConformal =
        !isPlatingMethod &&
        (dep.depositionType === 'conformal' ||
          ((dep.method === 'LPCVD' || dep.method === 'ALD') && !dep.depositionType));
      const selectivePlating =
        isPlatingMethod && Boolean(dep.platingSelective);
      const seedScope = dep.platingSeedScope ?? 'conductive';
      const isSeedMaterial = (checkMatId: string): boolean => {
        if (!selectivePlating) return true;
        const m = getMaterialById(materials, checkMatId);
        if (seedScope === 'metal-only') {
          return m.category === 'metal';
        }
        return (
          m.category === 'metal' ||
          m.category === 'semiconductor' ||
          (m.category === 'substrate' && !isSiliconOxideMaterial(m))
        );
      };
      const hasExposedSeedOnSide = (
        c: WaferEdgeColumn,
        targetSide: 'front' | 'back'
      ): boolean => {
        if (!selectivePlating) return true;
        if (targetSide === 'back') {
          const topBack = c.backLayers[c.backLayers.length - 1];
          return isSeedMaterial(
            topBack ? topBack.materialId : baseSubLayer.materialId
          );
        }
        const topFront = c.frontLayers[c.frontLayers.length - 1];
        if (topFront) return isSeedMaterial(topFront.materialId);
        const topUpper =
          c.upperSubstrateLayers[c.upperSubstrateLayers.length - 1];
        if (topUpper) return isSeedMaterial(topUpper.materialId);
        return isSeedMaterial(baseSubLayer.materialId);
      };
      let platedColCount = 0;
      let bevelPlatedColCount = 0;
      let skippedNoSeedColCount = 0;

      const isPvdMethod =
        dep.method === 'Sputter' || dep.method === 'E-Beam Evaporation';
      const shadowShieldEnabled =
        isPvdMethod && Boolean(dep.edgeShadowShieldEnabled);
      const shadowShieldWidthMm = Math.max(
        0.3,
        Math.min(6.0, dep.edgeShadowShieldMm ?? 2.0)
      );
      if (shadowShieldEnabled) {
        hardware.shadowShieldActive = true;
        hardware.shadowShieldWidthMm = shadowShieldWidthMm;
      }
      const stepCov = Math.max(0.1, Math.min(1, (dep.stepCoverage ?? 85) / 100));

      for (const col of cols) {
        const d = col.distFromEdgeMm;
        const onBevel = d < config.bevelWidthMm;

        if (isThermalOx) {
          // Deal-Grove oxidation of exposed silicon (46% Si consumed / 54% added oxide)
          if (side === 'front' || side === 'both' || onBevel || d <= 2.0) {
            const existingOxNm = getEffectiveOxideNmAboveSi(col, materials);
            const dgFactor = existingOxNm > 0 ? 1 / (1 + existingOxNm / Math.max(40, thicknessNm)) : 1;
            const frontGrowthNm =
              (side === 'front' || side === 'both' ? thicknessNm * dgFactor : thicknessNm * dgFactor * 0.85);
            const topSeg = col.frontLayers[col.frontLayers.length - 1];
            const topUpper = col.upperSubstrateLayers[col.upperSubstrateLayers.length - 1];
            const topMat = topSeg
              ? getMaterialById(materials, topSeg.materialId)
              : topUpper
              ? getMaterialById(materials, topUpper.materialId)
              : getMaterialById(materials, baseSubLayer.materialId);

            // Check if barrier (e.g. Si3N4 or metal, or non-oxidizable upper/core substrate) blocks oxidation
            const topIsBarrier = topSeg
              ? !isSiliconOxideMaterial(topMat) &&
                !isThermalOxidizableSiliconMaterial(topMat)
              : topUpper
              ? !isSiliconOxideMaterial(topMat) &&
                !isThermalOxidizableSiliconMaterial(topMat)
              : !isThermalOxidizableSiliconMaterial(topMat);

            if (!topIsBarrier) {
              const consumedSi = frontGrowthNm * 0.46;
              if (topSeg && isThermalOxidizableSiliconMaterial(topMat)) {
                const actualConsumed = Math.min(topSeg.thicknessNm, consumedSi);
                topSeg.thicknessNm -= actualConsumed;
                const actualOx = actualConsumed / 0.46;
                col.frontLayers = col.frontLayers.filter((l) => l.thicknessNm > 0.2);
                col.frontLayers = mergeTopLayer(col.frontLayers, {
                  materialId: matId,
                  thicknessNm: actualOx,
                  stepId: step.id,
                });
              } else {
                col.subTopUm = Math.max(col.subBotUm, col.subTopUm - consumedSi / 1000);
                col.frontLayers = mergeTopLayer(col.frontLayers, {
                  materialId: matId,
                  thicknessNm: frontGrowthNm,
                  stepId: step.id,
                });
              }
            }
          }

          // Thermal oxidation also grows on backside/bevel in furnace unless blocked by backside barrier
          if (side === 'back' || side === 'both' || onBevel || d <= 2.0) {
            const backTopSeg = col.backLayers[col.backLayers.length - 1];
            const backTopMat = backTopSeg
              ? getMaterialById(materials, backTopSeg.materialId)
              : baseSubMat;
            const backIsBarrier = backTopSeg
              ? !isSiliconOxideMaterial(backTopMat) &&
                !isThermalOxidizableSiliconMaterial(backTopMat)
              : !isThermalOxidizableSiliconMaterial(backTopMat);
            if (!backIsBarrier) {
              const existingBackOxNm = getEffectiveBackOxideNmAboveSi(col, materials);
              const backDg =
                existingBackOxNm > 0
                  ? 1 / (1 + existingBackOxNm / Math.max(40, thicknessNm))
                  : 1;
              const backGrowth =
                (side === 'back' || side === 'both' ? thicknessNm * backDg : thicknessNm * backDg * 0.85);
              const consumedBackSi = backGrowth * 0.46;
              if (backTopSeg && isThermalOxidizableSiliconMaterial(backTopMat)) {
                const actualConsumed = Math.min(backTopSeg.thicknessNm, consumedBackSi);
                backTopSeg.thicknessNm -= actualConsumed;
                const actualOx = actualConsumed / 0.46;
                col.backLayers = col.backLayers.filter((l) => l.thicknessNm > 0.2);
                col.backLayers = mergeTopLayer(col.backLayers, {
                  materialId: matId,
                  thicknessNm: actualOx,
                  stepId: step.id,
                });
              } else {
                col.subBotUm = Math.min(
                  col.subTopUm,
                  col.subBotUm + consumedBackSi / 1000
                );
                col.backLayers = mergeTopLayer(col.backLayers, {
                  materialId: matId,
                  thicknessNm: backGrowth,
                  stepId: step.id,
                });
              }
            }
          }
        } else if (isSpin) {
          // Spin-coated polymer/dielectric forms an edge bead hump near ~0.7–1.6 mm
          const beadGaussian = Math.exp(-Math.pow((d - 1.05) / 0.42, 2));
          const bevelDrop = onBevel ? Math.max(0.15, d / config.bevelWidthMm) : 1;
          const localNm = thicknessNm * (1 + 0.34 * beadGaussian) * bevelDrop;
          if (side === 'front' || side === 'both') {
            col.frontLayers = mergeTopLayer(col.frontLayers, {
              materialId: matId,
              thicknessNm: localNm,
              stepId: step.id,
              isEdgeBead: beadGaussian > 0.25,
            });
            if (beadGaussian > 0.3) col.hasEdgeBead = true;
          }
          if (side === 'back' || side === 'both') {
            col.backLayers = mergeTopLayer(col.backLayers, {
              materialId: matId,
              thicknessNm: localNm,
              stepId: step.id,
            });
          }
        } else if (isDryFilm) {
          // Dry film lamination stops cleanly ~0.8 mm inside the bevel apex
          if (d >= 0.8) {
            const taper = Math.min(1, (d - 0.8) / 0.12);
            if (side === 'front' || side === 'both') {
              col.frontLayers = mergeTopLayer(col.frontLayers, {
                materialId: matId,
                thicknessNm: thicknessNm * taper,
                stepId: step.id,
              });
            }
            if (side === 'back' || side === 'both') {
              col.backLayers = mergeTopLayer(col.backLayers, {
                materialId: matId,
                thicknessNm: thicknessNm * taper,
                stepId: step.id,
              });
            }
          }
        } else if (isConformal) {
          // Conformal deposition maintains uniform layer thickness across both flat shoulder and wafer bevel
          if (side === 'front' || side === 'both') {
            col.frontLayers = mergeTopLayer(col.frontLayers, {
              materialId: matId,
              thicknessNm,
              stepId: step.id,
            });
          } else if (d <= 1.4) {
            // Frontside bevel wraparound when conformal deposition is run on backside
            const wrapFactor = Math.max(0, 1 - d / 1.4) * 0.72;
            if (wrapFactor > 0.05) {
              col.frontLayers = mergeTopLayer(col.frontLayers, {
                materialId: matId,
                thicknessNm: thicknessNm * wrapFactor,
                stepId: step.id,
              });
            }
          }
          if (side === 'back' || side === 'both') {
            col.backLayers = mergeTopLayer(col.backLayers, {
              materialId: matId,
              thicknessNm,
              stepId: step.id,
            });
          } else if (d <= 1.4) {
            // Backside bevel wraparound typical in tubular LPCVD / ALD reactors
            const wrapFactor = Math.max(0, 1 - d / 1.4) * 0.72;
            if (wrapFactor > 0.05) {
              col.backLayers = mergeTopLayer(col.backLayers, {
                materialId: matId,
                thicknessNm: thicknessNm * wrapFactor,
                stepId: step.id,
              });
            }
          }
        } else {
          // Bottom-up vertical growth, plating, or directional/semi-conformal deposition
          const dirFactor = isBottomUp
            ? !onBevel || (col.slopeCos >= 0.995 && col.bevelNormZ >= 0.995)
              ? 1.0
              : Math.pow(col.slopeCos, 2) * Math.pow(col.bevelNormZ, 2.5)
            : isPlatingMethod && dep.depositionType === 'conformal'
            ? 1.0
            : dep.method === 'Sputter'
            ? Math.max(0.22, Math.pow(col.slopeCos, 0.72))
            : dep.depositionType === 'directional'
            ? Math.pow(col.slopeCos, 0.95)
            : Math.pow(col.slopeCos, 1 - 0.65 * stepCov);

          // Edge Shadow Shield exclusion for Sputter or E-Beam Evaporation
          let shieldMask = 1.0;
          if (shadowShieldEnabled) {
            const penumbraHalfMm = dep.method === 'Sputter' ? 0.14 : 0.06;
            if (d <= shadowShieldWidthMm - penumbraHalfMm) {
              shieldMask = 0;
            } else if (d < shadowShieldWidthMm + penumbraHalfMm) {
              shieldMask =
                (d - (shadowShieldWidthMm - penumbraHalfMm)) /
                (2 * penumbraHalfMm);
            }
          }

          const localNm = thicknessNm * dirFactor * shieldMask;
          if (localNm > 0.5) {
            if (side === 'front' || side === 'both') {
              const frontSeeded =
                !isPlatingMethod || hasExposedSeedOnSide(col, 'front');
              if (frontSeeded) {
                col.frontLayers = mergeTopLayer(col.frontLayers, {
                  materialId: matId,
                  thicknessNm: localNm,
                  stepId: step.id,
                });
                if (isPlatingMethod) {
                  platedColCount += 1;
                  if (onBevel) bevelPlatedColCount += 1;
                }
              } else if (selectivePlating) {
                skippedNoSeedColCount += 1;
              }
            }
            if (side === 'back' || side === 'both') {
              const backSeeded =
                !isPlatingMethod || hasExposedSeedOnSide(col, 'back');
              if (backSeeded) {
                col.backLayers = mergeTopLayer(col.backLayers, {
                  materialId: matId,
                  thicknessNm: localNm,
                  stepId: step.id,
                });
                if (isPlatingMethod) {
                  platedColCount += 1;
                  if (onBevel) bevelPlatedColCount += 1;
                }
              } else if (selectivePlating) {
                skippedNoSeedColCount += 1;
              }
            }
          }
        }
      }

      if (isThermalOx) {
        stepDiags.push({
          id: `dep_tox_${step.id}`,
          severity: 'nominal',
          title: 'Thermal Oxidation Bevel Passivation',
          detail:
            side === 'both'
              ? `Grew ${depMat.formula} across both wafer faces and bevel (0.46 Si consumed / 0.54 added thickness), forming continuous bevel oxide protection.`
              : side === 'back'
              ? `Grew ${depMat.formula} across backside shoulder, bevel, and ~2.0 mm front wrap lip (0.46 Si consumed / 0.54 added thickness).`
              : `Grew ${depMat.formula} across top shoulder, bevel, and ~2.0 mm backside wrap lip (0.46 Si consumed / 0.54 added thickness).`,
          stepIndex: idx,
        });
      } else if (isConformal) {
        stepDiags.push({
          id: `dep_conf_${step.id}`,
          severity: 'nominal',
          title: `${dep.method} Conformal Bevel Wrap`,
          detail:
            side === 'both'
              ? `${depMat.name} coats front, back, and bevel uniformly.`
              : side === 'back'
              ? `${depMat.name} coats the backside & bevel uniformly and wraps ~1.4 mm onto the frontside lip.`
              : `${depMat.name} coats the front & bevel uniformly and wraps ~1.4 mm onto the backside lip.`,
          stepIndex: idx,
        });
      } else if (isSpin) {
        stepDiags.push({
          id: `dep_spin_${step.id}`,
          severity: 'caution',
          title: 'Spin-Coated Film Edge Bead (~1.0 mm)',
          detail: `Centrifugal surface tension leaves a +34% ${depMat.formula} thickness hump near ~1.0 mm from the bevel.`,
          zoneMm: [0.3, 1.8],
          stepIndex: idx,
        });
      } else if (shadowShieldEnabled) {
        const clearsBevel = shadowShieldWidthMm > config.bevelWidthMm + 0.15;
        stepDiags.push({
          id: `dep_pvd_shield_${step.id}`,
          severity: clearsBevel ? 'nominal' : 'caution',
          title: `${dep.method} Edge Shadow Shield Active (${shadowShieldWidthMm.toFixed(2)} mm)`,
          detail: clearsBevel
            ? `PVD shadow ring excludes ${depMat.formula} from 0.00–${shadowShieldWidthMm.toFixed(2)} mm, keeping the bevel free of deposited film.`
            : `Shadow shield (${shadowShieldWidthMm.toFixed(2)} mm) barely covers the bevel (${config.bevelWidthMm.toFixed(2)} mm); increase exclusion above ${(config.bevelWidthMm + 0.6).toFixed(1)} mm for clean margin.`,
          zoneMm: [0, shadowShieldWidthMm],
          stepIndex: idx,
        });
      } else if (isPlatingMethod) {
        const scopeLabel =
          seedScope === 'metal-only' ? 'Metals Only' : 'Metals & Si';
        const sideLabel =
          side === 'both' ? 'front & back' : side === 'back' ? 'backside' : 'front side';
        if (selectivePlating && platedColCount === 0) {
          stepDiags.push({
            id: `dep_plate_noseed_${step.id}`,
            severity: 'caution',
            title: `${dep.method}: No Exposed Seed Layer (${scopeLabel})`,
            detail: `Selective plating found no exposed ${scopeLabel.toLowerCase()} seed surface on the ${sideLabel}; overlying resist or dielectric blocked plating across the perimeter.`,
            stepIndex: idx,
          });
        } else if (selectivePlating && bevelPlatedColCount === 0) {
          stepDiags.push({
            id: `dep_plate_sel_${step.id}`,
            severity: 'nominal',
            title: `${dep.method} Selective to Seed (${scopeLabel})`,
            detail: `Plated ${depMat.formula} strictly onto exposed ${scopeLabel.toLowerCase()} seed regions (${skippedNoSeedColCount > 0 ? 'unseeded bevel & dielectric/resist zones stayed unplated' : 'seed-only selectivity active'}).`,
            stepIndex: idx,
          });
        } else if (selectivePlating) {
          stepDiags.push({
            id: `dep_plate_bevel_${step.id}`,
            severity: 'nominal',
            title: `${dep.method} Plated on Exposed Bevel Seed (${scopeLabel})`,
            detail: `Seed surface (${scopeLabel.toLowerCase()}) is exposed on the bevel, so ${depMat.formula} plated onto shoulder and bevel seed areas while skipping areas without seed.`,
            stepIndex: idx,
          });
        } else {
          stepDiags.push({
            id: `dep_plate_blanket_${step.id}`,
            severity: 'nominal',
            title: `${dep.method} Blanket Edge Coverage`,
            detail: `Selective Seed-Surface Plating is OFF: ${depMat.formula} plated across both shoulder and bevel regardless of underlying seed material.`,
            stepIndex: idx,
          });
        }
      } else if (isBottomUp) {
        stepDiags.push({
          id: `dep_bottom_up_${step.id}`,
          severity: 'nominal',
          title: `${dep.method} Bottom-Up Vertical Growth`,
          detail: `${depMat.name} grows uniformly upward on flat horizontal terraces and tapers cleanly to zero along steep bevel slopes.`,
          stepIndex: idx,
        });
      } else {
        stepDiags.push({
          id: `dep_dir_${step.id}`,
          severity: 'nominal',
          title: `${dep.method} Edge Coverage Profile`,
          detail: `${depMat.name} deposits across the flat shoulder and tapers along the bevel angle.`,
          stepIndex: idx,
        });
      }
    } else if (step.type === 'lithography' && step.lithography) {
      const litho = step.lithography;
      const coatMethod = litho.coatMethod ?? 'spin-coat';
      const prMatId = litho.resistMaterialId || 'mat_pr_pos';
      const prThickNm = Math.max(50, litho.resistThickness ?? 1000);
      const lorThickNm =
        coatMethod === 'lor-bilayer' ? Math.max(50, litho.lorThickness ?? 400) : 0;
      const lorMatId = litho.lorMaterialId || 'mat_pr_lor';

      const ebrEnabled = Boolean(litho.ebrEnabled);
      const ebrWidthMm = Math.max(0.3, Math.min(6.0, litho.ebrWidthMm ?? 2.0));
      const ebrBacksideRinse = litho.ebrBacksideRinse ?? true;

      hardware.ebrActive = ebrEnabled;
      hardware.ebrWidthMm = ebrWidthMm;
      hardware.ebrBacksideRinse = ebrBacksideRinse;
      lastEbrActive = ebrEnabled;
      lastEbrWidthMm = ebrEnabled ? ebrWidthMm : null;
      const coatFront = side === 'front' || side === 'both';
      const coatBack = side === 'back' || side === 'both';
      if (coatFront) {
        lastFrontEbrActive = ebrEnabled;
        lastFrontEbrWidthMm = ebrEnabled ? ebrWidthMm : null;
      }
      if (coatBack) {
        lastBackEbrActive = ebrEnabled;
        lastBackEbrWidthMm = ebrEnabled ? ebrWidthMm : null;
      }

      for (const col of cols) {
        const d = col.distFromEdgeMm;
        const onBevel = d < config.bevelWidthMm;

        if (coatMethod === 'dry-film') {
          // Dry-film resist sheet stops cleanly ~0.8 mm from bevel unless EBR strips further
          const cutoff = ebrEnabled ? Math.max(0.8, ebrWidthMm) : 0.8;
          if (d >= cutoff) {
            const taper = Math.min(1, (d - cutoff) / 0.12);
            if (coatFront) {
              col.frontLayers = mergeTopLayer(col.frontLayers, {
                materialId: prMatId,
                thicknessNm: prThickNm * taper,
                stepId: step.id,
                isResist: true,
              });
            }
            if (coatBack) {
              col.backLayers = mergeTopLayer(col.backLayers, {
                materialId: prMatId,
                thicknessNm: prThickNm * taper,
                stepId: step.id,
                isResist: true,
              });
            }
          }
          continue;
        }

        // Spin-coated resist + edge bead profile
        const beadCenterMm = 0.95;
        const beadPeak = Math.exp(-Math.pow((d - beadCenterMm) / 0.45, 2));
        const bevelFactor = onBevel
          ? Math.max(0.22, 0.22 + 0.78 * (d / config.bevelWidthMm))
          : 1.0;

        // Tapered meniscus transition at EBR cut boundary
        let ebrKeepFactor = 1.0;
        if (ebrEnabled) {
          if (d <= ebrWidthMm - 0.08) {
            ebrKeepFactor = 0;
          } else if (d < ebrWidthMm + 0.08) {
            ebrKeepFactor = (d - (ebrWidthMm - 0.08)) / 0.16;
          }
        }

        // For negative resist with EBR OFF, unexposed interior develops away inside ~1.5 mm, leaving tacky edge-bead/bevel skin
        const toneFactor =
          litho.polarity === 'negative' && !ebrEnabled
            ? d < 1.35
              ? Math.max(0.35, 1 - Math.max(0, d - 0.8) / 0.65)
              : 0.92
            : 1.0;

        const localPrNm = prThickNm * (1 + 0.36 * beadPeak) * bevelFactor * ebrKeepFactor * toneFactor;
        const localLorNm = lorThickNm * (1 + 0.25 * beadPeak) * bevelFactor * ebrKeepFactor;
        const isBeadHere = !ebrEnabled && (beadPeak > 0.2 || d < config.bevelWidthMm + 0.8);

        if (coatBack) {
          if (localLorNm > 2) {
            col.backLayers = mergeTopLayer(col.backLayers, {
              materialId: lorMatId,
              thicknessNm: localLorNm,
              stepId: step.id,
              isResist: true,
              isEdgeBead: isBeadHere,
            });
          }
          if (localPrNm > 2) {
            col.backLayers = mergeTopLayer(col.backLayers, {
              materialId: prMatId,
              thicknessNm: localPrNm,
              stepId: step.id,
              isResist: true,
              isEdgeBead: isBeadHere,
            });
          }
          // Frontside wrap-around resist droplet lip if EBR or backside rinse is OFF (and frontside wasn't already coated)
          if (!coatFront && (!ebrEnabled || !ebrBacksideRinse) && d <= 0.75) {
            const frontWrapNm = prThickNm * 0.28 * Math.max(0, 1 - d / 0.75);
            if (frontWrapNm > 5) {
              col.frontLayers = mergeTopLayer(col.frontLayers, {
                materialId: prMatId,
                thicknessNm: frontWrapNm,
                stepId: step.id,
                isResist: true,
                isEdgeBead: true,
              });
            }
          }
        }
        if (coatFront) {
          if (localLorNm > 2) {
            col.frontLayers = mergeTopLayer(col.frontLayers, {
              materialId: lorMatId,
              thicknessNm: localLorNm,
              stepId: step.id,
              isResist: true,
              isEdgeBead: isBeadHere,
            });
          }
          if (localPrNm > 2) {
            col.frontLayers = mergeTopLayer(col.frontLayers, {
              materialId: prMatId,
              thicknessNm: localPrNm,
              stepId: step.id,
              isResist: true,
              isEdgeBead: isBeadHere,
            });
          }
          // Backside wrap-around resist droplet lip if EBR or backside rinse is OFF (and backside wasn't already coated)
          if (!coatBack && (!ebrEnabled || !ebrBacksideRinse) && d <= 0.75) {
            const backWrapNm = prThickNm * 0.28 * Math.max(0, 1 - d / 0.75);
            if (backWrapNm > 5) {
              col.backLayers = mergeTopLayer(col.backLayers, {
                materialId: prMatId,
                thicknessNm: backWrapNm,
                stepId: step.id,
                isResist: true,
                isEdgeBead: true,
              });
            }
          }
        }

        if (isBeadHere && localPrNm > 2) {
          col.hasEdgeBead = true;
        }
      }

      if (coatMethod === 'dry-film') {
        stepDiags.push({
          id: `litho_dfr_${step.id}`,
          severity: 'nominal',
          title: 'Dry-Film Laminated Resist Edge',
          detail: `Dry film stops cleanly ${ebrEnabled ? `${ebrWidthMm.toFixed(2)} mm` : '0.80 mm'} from wafer edge with no spin edge bead.`,
          stepIndex: idx,
        });
        lastLithoHadResidue = false;
      } else if (ebrEnabled) {
        lastLithoHadResidue = !ebrBacksideRinse;
        stepDiags.push({
          id: `litho_ebr_on_${step.id}`,
          severity: ebrBacksideRinse ? 'nominal' : 'caution',
          title: `EBR Active (${ebrWidthMm.toFixed(2)} mm Edge Cut)`,
          detail: ebrBacksideRinse
            ? `Top solvent nozzle & backside rinse cleanly strip photoresist and edge bead from 0.00–${ebrWidthMm.toFixed(2)} mm.`
            : side === 'back'
            ? `Backside EBR clears 0.00–${ebrWidthMm.toFixed(2)} mm, but opposite-side Rinse is OFF leaving resist lip wrap on the frontside bevel.`
            : `Top EBR clears 0.00–${ebrWidthMm.toFixed(2)} mm, but Backside Rinse is OFF leaving resist lip wrap on the underside bevel.`,
          zoneMm: [0, ebrWidthMm],
          stepIndex: idx,
        });
      } else {
        lastLithoHadResidue = true;
        stepDiags.push({
          id: `litho_ebr_off_${step.id}`,
          severity: 'caution',
          title: 'No EBR — Resist Edge Bead & Bevel Wrap Present',
          detail: `Thick spin-coat edge bead (+36% around ~0.95 mm) and bevel wrap remain unstripped. High risk of chuck contamination, flaking under clamp rings, or peeling.`,
          zoneMm: [0, 1.8],
          stepIndex: idx,
        });
      }
    } else if (step.type === 'etch' && step.etch) {
      const etch = step.etch;
      const depthNm = Math.max(5, etch.depth ?? step.thickness ?? 300);
      const targetMatId = etch.targetMaterialId || 'all';
      const stopMatId = etch.stopLayerMaterialId;
      const linkedRecipe = etch.etchRecipeId
        ? etchRecipes.find((r) => r.id === etch.etchRecipeId)
        : undefined;
      const selectivityToMask = Math.max(1, etch.selectivityToMask ?? 18);

      const isWet = isWetEtchType(etch.etchType);
      const edgeRingEnabled = !isWet && Boolean(etch.edgeRingEnabled);
      const edgeRingExclusionMm = Math.max(
        0.3,
        Math.min(6.0, etch.edgeRingExclusionMm ?? 2.0)
      );
      const edgeRingType = etch.edgeRingType ?? 'focus-ring';

      hardware.etchCategory = isWet ? 'wet' : 'dry';
      hardware.etchSide = side;
      hardware.edgeRingActive = edgeRingEnabled;
      hardware.edgeRingExclusionMm = edgeRingEnabled ? edgeRingExclusionMm : undefined;
      hardware.edgeRingType = edgeRingEnabled ? edgeRingType : undefined;

      // Determine reference rate if linked recipe is present
      const refMatId =
        etch.referenceMaterialId ||
        (targetMatId !== 'all' ? targetMatId : linkedRecipe?.primaryMaterialId || 'mat_si_sub');
      const refRate = linkedRecipe ? getEtchRateNmMin(linkedRecipe, refMatId) : 0;

      const targetSides: ('front' | 'back')[] =
        side === 'both' ? ['front', 'back'] : [side];

      let clampTouchedResistCount = 0;
      let frontGapEtchedCount = 0;
      let frontGapMaxDepthNm = 0;
      let backGapEtchedCount = 0;
      let backGapMaxDepthNm = 0;
      let frontBevelEtchedCount = 0;
      let frontBevelMaxDepthNm = 0;
      let backBevelEtchedCount = 0;
      let backBevelMaxDepthNm = 0;

      for (const col of cols) {
        const d = col.distFromEdgeMm;
        const onBevel = d < config.bevelWidthMm;
        const shielded = edgeRingEnabled && d <= edgeRingExclusionMm;

        for (const tSide of targetSides) {
          const sideLayers = tSide === 'back' ? col.backLayers : col.frontLayers;
          const hasResistHere = sideLayers.some(
            (l) => l.isResist && l.thicknessNm > 5
          );

          if (shielded) {
            if (hasResistHere) {
              col.hasClampOnResist = true;
              clampTouchedResistCount += 1;
              if (edgeRingType === 'clamp-ring') {
                sideLayers.forEach((l) => {
                  if (l.isResist) l.isDamaged = true;
                });
              }
            }
            const bleedFactor =
              edgeRingType === 'focus-ring' && d > edgeRingExclusionMm - 0.15
                ? 0.04
                : 0;
            if (bleedFactor === 0) continue;
          }

          const isInteriorProtected = hasResistHere;
          let budgetNm = depthNm * (isInteriorProtected ? 1 / selectivityToMask : 1.0);
          if (shielded && edgeRingType === 'focus-ring') {
            budgetNm *= 0.04;
          }

          const sideEbrActive =
            tSide === 'back' ? lastBackEbrActive || lastEbrActive : lastFrontEbrActive || lastEbrActive;
          const sideEbrWidthMm =
            tSide === 'back'
              ? lastBackEbrWidthMm ?? lastEbrWidthMm
              : lastFrontEbrWidthMm ?? lastEbrWidthMm;

          const inExposedEbrZone =
            !isInteriorProtected &&
            !shielded &&
            sideEbrActive &&
            sideEbrWidthMm !== null &&
            d <= sideEbrWidthMm;

          let remaining = budgetNm;
          let actualRemovedSubstrateOrFilm = 0;

          for (let li = sideLayers.length - 1; li >= 0 && remaining > 0.5; li--) {
            const seg = sideLayers[li];
            if (stopMatId && seg.materialId === stopMatId) {
              remaining = 0;
              break;
            }
            if (targetMatId !== 'all' && seg.materialId !== targetMatId && !seg.isResist) {
              if (linkedRecipe) {
                const rate = getEtchRateNmMin(linkedRecipe, seg.materialId);
                if (rate <= 0) {
                  remaining = 0;
                  break;
                }
              } else {
                remaining = 0;
                break;
              }
            }

            let relRate = 1.0;
            if (seg.isResist) {
              relRate =
                etch.etchType === 'ashing'
                  ? 1.0
                  : linkedRecipe && refRate > 0
                  ? getEtchRateNmMin(linkedRecipe, seg.materialId) / refRate
                  : 1 / selectivityToMask;
            } else if (linkedRecipe && refRate > 0) {
              relRate = getEtchRateNmMin(linkedRecipe, seg.materialId) / refRate;
            }
            if (relRate <= 0.001) {
              remaining = 0;
              break;
            }

            const maxEtchHere = remaining * relRate;
            const cut = Math.min(seg.thicknessNm, maxEtchHere);
            seg.thicknessNm -= cut;
            remaining -= cut / relRate;
            if (!seg.isResist) actualRemovedSubstrateOrFilm += cut;
          }

          if (tSide === 'back') {
            col.backLayers = sideLayers.filter((l) => l.thicknessNm > 0.5);
          } else {
            col.frontLayers = sideLayers.filter((l) => l.thicknessNm > 0.5);
          }

          // Upper substrate layers (front side only)
          if (tSide === 'front' && remaining > 0.5 && col.upperSubstrateLayers.length > 0) {
            for (
              let ui = col.upperSubstrateLayers.length - 1;
              ui >= 0 && remaining > 0.5;
              ui--
            ) {
              const seg = col.upperSubstrateLayers[ui];
              if (stopMatId && seg.materialId === stopMatId) {
                remaining = 0;
                break;
              }
              if (targetMatId !== 'all' && seg.materialId !== targetMatId) {
                remaining = 0;
                break;
              }
              const cut = Math.min(seg.thicknessNm, remaining);
              seg.thicknessNm -= cut;
              remaining -= cut;
              actualRemovedSubstrateOrFilm += cut;
            }
            col.upperSubstrateLayers = col.upperSubstrateLayers.filter(
              (l) => l.thicknessNm > 0.5
            );
          }

          // Base substrate silicon etch (front or back; wet etches full rate around bevel, directional dry scales with bevel slopeCos)
          const baseBlocked =
            (stopMatId && stopMatId === baseSubLayer.materialId) ||
            (targetMatId !== 'all' && targetMatId !== baseSubLayer.materialId);
          if (remaining > 0.5 && !baseBlocked) {
            const bevelRateFactor =
              !onBevel || isWet || etch.etchType === 'ashing'
                ? 1.0
                : Math.max(0.35, col.slopeCos);
            const remainingCoreNm = Math.max(0, (col.subTopUm - col.subBotUm) * 1000);
            const siCut = Math.min(
              remainingCoreNm * 0.92,
              remaining * bevelRateFactor
            );
            if (siCut > 0.5) {
              if (tSide === 'back') {
                col.subBotUm += siCut / 1000;
                col.subEtchedBotNm += siCut;
              } else {
                col.subTopUm -= siCut / 1000;
                col.subEtchedTopNm += siCut;
              }
              col.subEtchedNm += siCut;
              actualRemovedSubstrateOrFilm += siCut;
            }
          }

          if (inExposedEbrZone && actualRemovedSubstrateOrFilm > 5) {
            col.hasExposedGapEtch = true;
            if (tSide === 'back') {
              backGapEtchedCount += 1;
              backGapMaxDepthNm = Math.max(backGapMaxDepthNm, actualRemovedSubstrateOrFilm);
            } else {
              frontGapEtchedCount += 1;
              frontGapMaxDepthNm = Math.max(frontGapMaxDepthNm, actualRemovedSubstrateOrFilm);
            }
          } else if (!shielded && !isInteriorProtected && onBevel && actualRemovedSubstrateOrFilm > 5) {
            if (tSide === 'back') {
              col.hasBackBevelAttack = true;
              backBevelEtchedCount += 1;
              backBevelMaxDepthNm = Math.max(backBevelMaxDepthNm, actualRemovedSubstrateOrFilm);
            } else {
              col.hasBevelAttack = true;
              frontBevelEtchedCount += 1;
              frontBevelMaxDepthNm = Math.max(frontBevelMaxDepthNm, actualRemovedSubstrateOrFilm);
            }
          }
        }
      }

      const sideDesc =
        side === 'both' ? 'front & back sides' : side === 'back' ? 'backside' : 'front side';
      const totalGapCount = frontGapEtchedCount + backGapEtchedCount;
      const gapMaxDepthNm = Math.max(frontGapMaxDepthNm, backGapMaxDepthNm);
      const totalBevelCount = frontBevelEtchedCount + backBevelEtchedCount;
      const bevelMaxDepthNm = Math.max(frontBevelMaxDepthNm, backBevelMaxDepthNm);

      // Generate diagnostic summary for this etch step
      if (isWet) {
        const wetLabel =
          etch.etchType === 'wet-koh'
            ? 'Wet KOH/TMAH Etch'
            : 'Wet Chemical Etch (Isotropic)';
        const wetAttackPeak = Math.max(gapMaxDepthNm, bevelMaxDepthNm);
        if (wetAttackPeak > 5) {
          stepDiags.push({
            id: `etch_wet_bevel_${step.id}`,
            severity: wetAttackPeak > 200 ? 'critical' : 'caution',
            title: `${wetLabel} Attacks Exposed Bevel (${sideDesc})`,
            detail: `Wet chemical etching has no edge ring hardware: etchant attacks ~${Math.round(wetAttackPeak)} nm across exposed ${sideDesc}${lastEbrActive ? ` and the 0.00–${lastEbrWidthMm?.toFixed(2)} mm EBR-cleared perimeter` : ' and wafer bevel'}.`,
            zoneMm: [0, lastEbrWidthMm ?? config.bevelWidthMm],
            stepIndex: idx,
          });
        } else {
          stepDiags.push({
            id: `etch_wet_safe_${step.id}`,
            severity: 'nominal',
            title: `${wetLabel} (${sideDesc}, No Edge Ring)`,
            detail: `Wet bath selectively avoided eroding the bevel substrate (${sideDesc}; no edge ring applicable for wet etching).`,
            stepIndex: idx,
          });
        }
      } else if (edgeRingEnabled) {
        if (clampTouchedResistCount > 2) {
          const isClamp = edgeRingType === 'clamp-ring';
          stepDiags.push({
            id: `etch_clamp_pr_${step.id}`,
            severity: isClamp ? 'critical' : 'caution',
            title: isClamp
              ? 'Clamp-on-Resist Flaking Hazard'
              : 'Edge Ring Shadows Unstripped Resist Bead',
            detail: isClamp
              ? `Mechanical clamp ring (${edgeRingExclusionMm.toFixed(2)} mm) lands directly onto residual photoresist (${lastEbrActive ? `EBR ${lastEbrWidthMm?.toFixed(2)} mm` : 'EBR OFF'}). Causes clamp sticking, resist peeling & particle bursts.`
              : `Focus/bevel shield (${edgeRingExclusionMm.toFixed(2)} mm) overlaps unstripped resist (${lastEbrActive ? `EBR ${lastEbrWidthMm?.toFixed(2)} mm` : 'EBR OFF'}). Increases polymer flaking & plasma edge arcing risk.`,
            zoneMm: [
              lastEbrActive && lastEbrWidthMm ? lastEbrWidthMm : 0,
              edgeRingExclusionMm,
            ],
            stepIndex: idx,
          });
        }

        if (totalGapCount > 2) {
          stepDiags.push({
            id: `etch_ebr_gap_${step.id}`,
            severity: gapMaxDepthNm > 180 ? 'critical' : 'caution',
            title: 'EBR / Edge-Ring Exclusion Mismatch Trench',
            detail: `EBR cut (${lastEbrWidthMm?.toFixed(2)} mm) extends beyond Edge Ring shield (${edgeRingExclusionMm.toFixed(2)} mm), etching ~${Math.round(gapMaxDepthNm)} nm into bare edge films/Si on ${sideDesc} across ${edgeRingExclusionMm.toFixed(2)}–${lastEbrWidthMm?.toFixed(2)} mm.`,
            zoneMm: [edgeRingExclusionMm, lastEbrWidthMm ?? edgeRingExclusionMm],
            stepIndex: idx,
          });
        }

        if (clampTouchedResistCount <= 2 && totalGapCount <= 2) {
          const ringLabel =
            edgeRingType === 'clamp-ring'
              ? 'Clamp Ring'
              : edgeRingType === 'bevel-shield'
              ? 'Bevel Shield'
              : 'Focus Ring';
          stepDiags.push({
            id: `etch_ring_ok_${step.id}`,
            severity: 'nominal',
            title: `${ringLabel} (${edgeRingExclusionMm.toFixed(2)} mm) Protected Edge (${sideDesc})`,
            detail: lastEbrActive
              ? `Matched edge exclusion: EBR (${lastEbrWidthMm?.toFixed(2)} mm) aligns cleanly with ${ringLabel} (${edgeRingExclusionMm.toFixed(2)} mm), preventing bevel trenching and resist flaking.`
              : `${ringLabel} shields the 0.00–${edgeRingExclusionMm.toFixed(2)} mm bevel & perimeter on ${sideDesc} from plasma attack.`,
            zoneMm: [0, edgeRingExclusionMm],
            stepIndex: idx,
          });
        }
      } else {
        // Dry etch with Edge Ring OFF
        if (totalGapCount > 0 || totalBevelCount > 0) {
          const peakAttack = Math.max(gapMaxDepthNm, bevelMaxDepthNm);
          const attackedSidesLabel =
            frontBevelEtchedCount + frontGapEtchedCount > 0 &&
            backBevelEtchedCount + backGapEtchedCount > 0
              ? 'top & bottom bevels'
              : backBevelEtchedCount + backGapEtchedCount > 0
              ? 'bottom bevel'
              : 'top bevel';
          stepDiags.push({
            id: `etch_no_ring_${step.id}`,
            severity: peakAttack > 200 || etch.etchType === 'drie-bosch' ? 'critical' : 'caution',
            title:
              etch.etchType === 'drie-bosch'
                ? `Unprotected Bevel (${attackedSidesLabel}) — Silicon Grass & Edge Trenching Risk`
                : `No Edge Ring — Exposed Bevel & Perimeter Etched (${attackedSidesLabel})`,
            detail: lastEbrActive
              ? `Dry Edge Ring is OFF: EBR-cleared zone (0.00–${lastEbrWidthMm?.toFixed(2)} mm) and ${attackedSidesLabel} etched ~${Math.round(peakAttack)} nm without perimeter shielding.`
              : `Dry Edge Ring is OFF${lastLithoHadResidue ? ' (with unstripped resist edge bead)' : ''}: plasma attacks ~${Math.round(peakAttack)} nm on the ${attackedSidesLabel} & shoulder.`,
            zoneMm: [0, lastEbrWidthMm ?? config.bevelWidthMm],
            stepIndex: idx,
          });
        } else {
          stepDiags.push({
            id: `etch_ring_off_safe_${step.id}`,
            severity: 'nominal',
            title: `Edge Ring OFF (${sideDesc}, Masked/Stop-Protected)`,
            detail: 'Etch selectivity or overlying mask prevented bevel substrate erosion.',
            stepIndex: idx,
          });
        }
      }
    } else if (step.type === 'strip' && step.strip) {
      const stripType = step.strip.stripType;
      const targetMatId = step.strip.targetMaterialId;
      const stripFront = side === 'front' || side === 'both';
      const stripBack = side === 'back' || side === 'both';

      for (const col of cols) {
        const d = col.distFromEdgeMm;
        if (stripType === 'resist-strip' || stripType === 'metal-liftoff') {
          if (stripFront) {
            col.frontLayers = col.frontLayers.filter((l) => !l.isResist);
            col.hasEdgeBead = false;
          }
          if (stripBack) {
            col.backLayers = col.backLayers.filter((l) => !l.isResist);
          }
        } else if (stripType === 'sacrificial-release' && targetMatId) {
          if (d <= 1.4) {
            if (stripFront) {
              const beforeLen = col.frontLayers.length;
              col.frontLayers = col.frontLayers.filter(
                (l) => l.materialId !== targetMatId
              );
              col.upperSubstrateLayers = col.upperSubstrateLayers.filter(
                (l) => l.materialId !== targetMatId
              );
              if (col.frontLayers.length < beforeLen) {
                col.hasBevelAttack = true;
              }
            }
            if (stripBack) {
              const beforeBackLen = col.backLayers.length;
              col.backLayers = col.backLayers.filter(
                (l) => l.materialId !== targetMatId
              );
              if (col.backLayers.length < beforeBackLen) {
                col.hasBackBevelAttack = true;
              }
            }
          }
        }
      }

      if (stripType === 'resist-strip' || stripType === 'metal-liftoff') {
        if (stripFront) {
          lastFrontEbrActive = false;
          lastFrontEbrWidthMm = null;
        }
        if (stripBack) {
          lastBackEbrActive = false;
          lastBackEbrWidthMm = null;
        }
        if (stripFront && stripBack) {
          lastEbrActive = false;
          lastEbrWidthMm = null;
          lastLithoHadResidue = false;
        } else if (stripFront) {
          lastEbrActive = false;
          lastEbrWidthMm = null;
          lastLithoHadResidue = false;
        }
        stepDiags.push({
          id: `strip_pr_${step.id}`,
          severity: 'nominal',
          title:
            stripType === 'metal-liftoff'
              ? 'Resist & Lift-Off Edge Clean'
              : 'Photoresist & Edge Bead Stripped',
          detail:
            'Solvent/plasma strip removed residual photoresist and edge bead from the wafer perimeter.',
          stepIndex: idx,
        });
      } else {
        stepDiags.push({
          id: `strip_rel_${step.id}`,
          severity: 'caution',
          title: 'Sacrificial Release Bevel Undercut',
          detail:
            'Etchant penetrates exposed sacrificial layer at the bevel edge (~1.4 mm lateral edge undercut), potentially loosening top edge films.',
          zoneMm: [0, 1.4],
          stepIndex: idx,
        });
      }
    } else if (step.type === 'cmp') {
      const cmpCfg = step.cmp ?? {
        operation: 'cmp' as const,
        mode: 'polish-depth' as const,
        depth: step.thickness ?? 300,
      };
      const operation = cmpCfg.operation ?? 'cmp';
      const mode = cmpCfg.mode ?? 'polish-depth';
      const polishFront = side === 'front' || side === 'both';
      const polishBack = side === 'back' || side === 'both';

      const lowerSubThickNm = lowerSubLayers.reduce(
        (acc, l) => acc + Math.max(0, l.thickness || 0),
        0
      );
      const coreSubThickNm = Math.max(0, baseSubLayer.thickness || 0);
      const getColFrontSimZ = (c: WaferEdgeColumn): number =>
        lowerSubThickNm +
        coreSubThickNm +
        (c.subTopUm - c.baseTopUm) * 1000 +
        sumThicknessNm(c.upperSubstrateLayers) +
        sumThicknessNm(c.frontLayers);
      const getColBackSimZ = (c: WaferEdgeColumn): number =>
        lowerSubThickNm +
        (c.subBotUm - c.baseBotUm) * 1000 -
        sumThicknessNm(c.backLayers);

      const flatCols = cols.filter((c) => c.distFromEdgeMm >= config.bevelWidthMm);
      const interiorCol = cols[0];
      const requestedDepthNm = Math.max(0, cmpCfg.depth ?? step.thickness ?? 300);

      // Determine stop-layer target plane in 2D simulation coordinates when mode === 'stop-on-layer'
      let highestFrontStopSimZ = -Infinity;
      let lowestBackStopSimZ = Infinity;
      if (mode === 'stop-on-layer' && cmpCfg.stopMaterialId) {
        for (const c of flatCols) {
          let zFront = lowerSubThickNm + coreSubThickNm + (c.subTopUm - c.baseTopUm) * 1000;
          if (baseSubLayer.materialId === cmpCfg.stopMaterialId) {
            highestFrontStopSimZ = Math.max(highestFrontStopSimZ, zFront);
          }
          for (const seg of c.upperSubstrateLayers) {
            zFront += seg.thicknessNm;
            if (seg.materialId === cmpCfg.stopMaterialId) {
              highestFrontStopSimZ = Math.max(highestFrontStopSimZ, zFront);
            }
          }
          for (const seg of c.frontLayers) {
            zFront += seg.thicknessNm;
            if (seg.materialId === cmpCfg.stopMaterialId) {
              highestFrontStopSimZ = Math.max(highestFrontStopSimZ, zFront);
            }
          }

          let zBack = lowerSubThickNm + (c.subBotUm - c.baseBotUm) * 1000;
          if (baseSubLayer.materialId === cmpCfg.stopMaterialId) {
            lowestBackStopSimZ = Math.min(lowestBackStopSimZ, zBack);
          }
          for (const seg of c.backLayers) {
            zBack -= seg.thicknessNm;
            if (seg.materialId === cmpCfg.stopMaterialId) {
              lowestBackStopSimZ = Math.min(lowestBackStopSimZ, zBack);
            }
          }
        }
      }

      const interiorFrontSimZ = interiorCol ? getColFrontSimZ(interiorCol) : 0;
      const interiorBackSimZ = interiorCol ? getColBackSimZ(interiorCol) : 0;
      const frontTargetPlaneSimZ =
        mode === 'target-height' && cmpCfg.targetHeight !== undefined
          ? cmpCfg.targetHeight
          : mode === 'stop-on-layer'
          ? highestFrontStopSimZ > -Infinity
            ? highestFrontStopSimZ
            : interiorFrontSimZ - 200
          : interiorFrontSimZ - requestedDepthNm;

      const backTargetPlaneSimZ =
        mode === 'target-height' && cmpCfg.targetHeight !== undefined
          ? cmpCfg.targetHeight
          : mode === 'stop-on-layer'
          ? lowestBackStopSimZ < Infinity
            ? lowestBackStopSimZ
            : interiorBackSimZ + 200
          : interiorBackSimZ + requestedDepthNm;

      // For grinding/deep thinning, compute flat core plane in physical bevel µm so bevel protrusions below/above grind wheel also trim
      const frontFlatCoreCutUm =
        interiorCol
          ? interiorCol.subTopUm -
            Math.max(
              0,
              Math.max(0, interiorFrontSimZ - frontTargetPlaneSimZ) -
                sumThicknessNm(interiorCol.frontLayers) -
                sumThicknessNm(interiorCol.upperSubstrateLayers)
            ) /
              1000
          : halfWaferUm;
      const backFlatCoreCutUm =
        interiorCol
          ? interiorCol.subBotUm +
            Math.max(
              0,
              Math.max(0, backTargetPlaneSimZ - interiorBackSimZ) -
                sumThicknessNm(interiorCol.backLayers)
            ) /
              1000
          : -halfWaferUm;

      const rollZone = Math.max(0.25, 1.6 - config.bevelWidthMm);
      let maxRemovedFrontNm = 0;
      let maxRemovedBackNm = 0;
      let interiorRemovedFrontNm = 0;
      let interiorRemovedBackNm = 0;
      let hitStopFront = false;
      let hitStopBack = false;

      for (let ci = 0; ci < cols.length; ci++) {
        const col = cols[ci];
        const d = col.distFromEdgeMm;
        const onBevel = d < config.bevelWidthMm;

        // Soft-pad CMP/polish contacts flat shoulder (d >= bevelWidthMm) with edge roll-off;
        // rigid grinding contacts any wafer column protruding past the flat grind plane.
        const rollOffBoost =
          operation === 'grind'
            ? 1.0
            : d < 1.6
            ? 1 + 0.22 * Math.max(0, 1 - (d - config.bevelWidthMm) / rollZone)
            : 1.0;

        if (polishFront) {
          let rem = 0;
          if (onBevel) {
            if (operation === 'grind' && col.subTopUm > frontFlatCoreCutUm) {
              rem = (col.subTopUm - frontFlatCoreCutUm) * 1000 + sumThicknessNm(col.frontLayers) + sumThicknessNm(col.upperSubstrateLayers);
            }
          } else {
            const colFrontSimZ = getColFrontSimZ(col);
            const baseRemoval =
              mode === 'polish-depth'
                ? Math.max(requestedDepthNm, colFrontSimZ - frontTargetPlaneSimZ)
                : Math.max(0, colFrontSimZ - frontTargetPlaneSimZ);
            rem = baseRemoval * rollOffBoost;
          }

          if (rem > 0.5) {
            let removedHere = 0;
            let stopped = false;

            for (let i = col.frontLayers.length - 1; i >= 0 && rem > 0.5; i--) {
              const seg = col.frontLayers[i];
              if (
                mode === 'stop-on-layer' &&
                cmpCfg.stopMaterialId &&
                seg.materialId === cmpCfg.stopMaterialId
              ) {
                rem = 0;
                stopped = true;
                hitStopFront = true;
                break;
              }
              const cut = Math.min(seg.thicknessNm, rem);
              seg.thicknessNm -= cut;
              rem -= cut;
              removedHere += cut;
            }
            col.frontLayers = col.frontLayers.filter((l) => l.thicknessNm > 0.5);

            if (!stopped && rem > 0.5 && col.upperSubstrateLayers.length > 0) {
              for (
                let i = col.upperSubstrateLayers.length - 1;
                i >= 0 && rem > 0.5;
                i--
              ) {
                const seg = col.upperSubstrateLayers[i];
                if (
                  mode === 'stop-on-layer' &&
                  cmpCfg.stopMaterialId &&
                  seg.materialId === cmpCfg.stopMaterialId
                ) {
                  rem = 0;
                  stopped = true;
                  hitStopFront = true;
                  break;
                }
                const cut = Math.min(seg.thicknessNm, rem);
                seg.thicknessNm -= cut;
                rem -= cut;
                removedHere += cut;
              }
              col.upperSubstrateLayers = col.upperSubstrateLayers.filter(
                (l) => l.thicknessNm > 0.5
              );
            }

            if (!stopped && rem > 0.5) {
              if (
                mode === 'stop-on-layer' &&
                cmpCfg.stopMaterialId &&
                baseSubLayer.materialId === cmpCfg.stopMaterialId
              ) {
                hitStopFront = true;
              } else {
                const remainingCoreNm = Math.max(
                  0,
                  (col.subTopUm - col.subBotUm) * 1000 - 50
                );
                const coreCut = Math.min(remainingCoreNm, rem);
                if (coreCut > 0.5) {
                  col.subTopUm -= coreCut / 1000;
                  col.subCmpRemovedTopNm += coreCut;
                  removedHere += coreCut;
                }
              }
            }

            maxRemovedFrontNm = Math.max(maxRemovedFrontNm, removedHere);
            if (ci === 0) interiorRemovedFrontNm = removedHere;
          }
        }

        if (polishBack) {
          let rem = 0;
          if (onBevel) {
            if (operation === 'grind' && col.subBotUm < backFlatCoreCutUm) {
              rem = (backFlatCoreCutUm - col.subBotUm) * 1000 + sumThicknessNm(col.backLayers);
            }
          } else {
            const colBackSimZ = getColBackSimZ(col);
            const baseRemoval =
              mode === 'polish-depth'
                ? Math.max(requestedDepthNm, backTargetPlaneSimZ - colBackSimZ)
                : Math.max(0, backTargetPlaneSimZ - colBackSimZ);
            rem = baseRemoval * rollOffBoost;
          }

          if (rem > 0.5) {
            let removedHere = 0;
            let stopped = false;

            for (let i = col.backLayers.length - 1; i >= 0 && rem > 0.5; i--) {
              const seg = col.backLayers[i];
              if (
                mode === 'stop-on-layer' &&
                cmpCfg.stopMaterialId &&
                seg.materialId === cmpCfg.stopMaterialId
              ) {
                rem = 0;
                stopped = true;
                hitStopBack = true;
                break;
              }
              const cut = Math.min(seg.thicknessNm, rem);
              seg.thicknessNm -= cut;
              rem -= cut;
              removedHere += cut;
            }
            col.backLayers = col.backLayers.filter((l) => l.thicknessNm > 0.5);

            if (!stopped && rem > 0.5) {
              if (
                mode === 'stop-on-layer' &&
                cmpCfg.stopMaterialId &&
                baseSubLayer.materialId === cmpCfg.stopMaterialId
              ) {
                hitStopBack = true;
              } else {
                const remainingCoreNm = Math.max(
                  0,
                  (col.subTopUm - col.subBotUm) * 1000 - 50
                );
                const coreCut = Math.min(remainingCoreNm, rem);
                if (coreCut > 0.5) {
                  col.subBotUm += coreCut / 1000;
                  col.subCmpRemovedBotNm += coreCut;
                  removedHere += coreCut;
                }
              }
            }

            maxRemovedBackNm = Math.max(maxRemovedBackNm, removedHere);
            if (ci === 0) interiorRemovedBackNm = removedHere;
          }
        }
      }

      const opLabel =
        operation === 'grind'
          ? 'Wafer Grinding / Thinning'
          : operation === 'polish'
          ? 'Fine Lapping / Polishing'
          : 'CMP Planarization';
      const sideDesc =
        side === 'both' ? 'front & back' : side === 'back' ? 'backside' : 'front side';
      const fmtNm = (v: number) =>
        v >= 1000 ? `${+(v / 1000).toFixed(2)} µm` : `${Math.round(v)} nm`;
      const removedSummary =
        side === 'both'
          ? `front ${fmtNm(interiorRemovedFrontNm || maxRemovedFrontNm)}, back ${fmtNm(interiorRemovedBackNm || maxRemovedBackNm)}`
          : side === 'back'
          ? fmtNm(interiorRemovedBackNm || maxRemovedBackNm)
          : fmtNm(interiorRemovedFrontNm || maxRemovedFrontNm);
      const modeDesc =
        mode === 'stop-on-layer' && cmpCfg.stopMaterialId
          ? `Stop on ${getMaterialById(materials, cmpCfg.stopMaterialId).formula}${
              hitStopFront || hitStopBack ? ' (barrier reached)' : ''
            }`
          : mode === 'target-height'
          ? `Target Z = ${fmtNm(cmpCfg.targetHeight ?? 0)}`
          : `Fixed removal = ${fmtNm(requestedDepthNm)}`;

      stepDiags.push({
        id: `cmp_${step.id}`,
        severity: operation === 'grind' ? 'nominal' : 'caution',
        title:
          operation === 'grind'
            ? `${opLabel} (${sideDesc}, -${removedSummary})`
            : `${opLabel} · Edge Roll-Off & Bevel Step (${removedSummary} removed)`,
        detail:
          operation === 'grind'
            ? `${modeDesc} on ${sideDesc}; grinding wheel removed ${removedSummary} across the wafer shoulder and thinned the bevel profile.`
            : `${modeDesc} on ${sideDesc}; polishing pad removed ${removedSummary} across the flat die field with ~22% edge roll-off near ${config.bevelWidthMm.toFixed(2)}–1.60 mm while leaving unpolished film buildup on the bevel slope.`,
        zoneMm: [0, 1.6],
        stepIndex: idx,
      });
    } else if (step.type === 'bonding' && step.bonding) {
      // Wafer-to-wafer bonding creates an unbonded edge void (~1.2 mm) due to opposing rounded bevels
      const voidMm = Math.max(config.bevelWidthMm + 0.5, 1.15);
      const bondMatId =
        step.bonding.interfaceLayer?.enabled && step.bonding.interfaceLayer.materialId
          ? step.bonding.interfaceLayer.materialId
          : step.bonding.customLayers?.[0]?.materialId || 'mat_si_sub';
      const bondThickNm = step.bonding.interfaceLayer?.enabled
        ? Math.max(50, step.bonding.interfaceLayer.thickness)
        : 1200;

      for (const col of cols) {
        const d = col.distFromEdgeMm;
        if (d >= voidMm) {
          const taper = Math.min(1, (d - voidMm) / 0.2);
          col.frontLayers = mergeTopLayer(col.frontLayers, {
            materialId: bondMatId,
            thicknessNm: bondThickNm * taper,
            stepId: step.id,
          });
        }
      }
      stepDiags.push({
        id: `bond_${step.id}`,
        severity: 'caution',
        title: `Unbonded Bevel Edge Void (~${voidMm.toFixed(2)} mm)`,
        detail: `Bevel curvature prevents wafer-to-wafer contact out to ${voidMm.toFixed(2)} mm; unsupported overhang risks edge chipping during backside grinding unless edge-trimmed.`,
        zoneMm: [0, voidMm],
        stepIndex: idx,
      });
    } else if (step.type === 'tape-frame' && step.tapeFrame) {
      const tf = step.tapeFrame;
      if (tf.action === 'mount') {
        const tapeThick = Math.max(100, tf.thickness || 5000);
        for (const col of cols) {
          col.backLayers = mergeTopLayer(col.backLayers, {
            materialId: tf.tapeMaterialId || 'mat_dicing_tape',
            thicknessNm: tapeThick,
            stepId: step.id,
          });
        }
      } else {
        for (const col of cols) {
          col.backLayers = col.backLayers.filter(
            (l) => !CARRIER_TAPE_IDS.has(l.materialId)
          );
        }
      }
      stepDiags.push({
        id: `tape_${step.id}`,
        severity: 'nominal',
        title:
          tf.action === 'mount'
            ? 'Carrier Tape Mounted Along Backside Bevel'
            : 'Carrier Tape Demounted',
        detail:
          tf.action === 'mount'
            ? 'Pressure-sensitive tape adheres up to the backside bevel shoulder.'
            : 'Carrier tape cleanly peeled from wafer backside.',
        stepIndex: idx,
      });
    } else {
      stepDiags.push({
        id: `other_${step.id}`,
        severity: 'nominal',
        title: `${step.title}`,
        detail: `No direct bevel material removal or coating change during ${step.type} step.`,
        stepIndex: idx,
      });
    }

    const metalExposure = inspectBevelMetalExposure(
      cols,
      config.bevelWidthMm,
      materials
    );
    if (metalExposure.exposedMetals.length > 0) {
      const metalList = metalExposure.exposedMetals.join(', ');
      const isPvdDep =
        step.type === 'deposition' &&
        (step.deposition?.method === 'Sputter' ||
          step.deposition?.method === 'E-Beam Evaporation');
      stepDiags.push({
        id: `metal_bevel_${step.id}`,
        severity: metalExposure.hasMobileOrApexMetal ? 'critical' : 'caution',
        title: `Metallic Contamination Warning: ${metalList} Exposed on Bevel`,
        detail: isPvdDep
          ? step.deposition?.edgeShadowShieldEnabled
            ? `PVD Edge Shadow Shield (${(step.deposition.edgeShadowShieldMm ?? 2.0).toFixed(2)} mm) did not fully clear ${metalList} from the bevel (${metalExposure.minD.toFixed(2)}–${metalExposure.maxD.toFixed(2)} mm). Increase shield exclusion ≥ ${(config.bevelWidthMm + 1.0).toFixed(1)} mm to prevent robotic handler & cross-tool metallic contamination.`
            : `${step.deposition?.method} deposited unshielded ${metalList} onto the wafer bevel (${metalExposure.minD.toFixed(2)}–${metalExposure.maxD.toFixed(2)} mm). Exposed bevel metal poses a severe metallic cross-contamination hazard in FOUPs, wafer handlers, and downstream baths — enable Edge Shadow Shield.`
          : `Unpassivated ${metalList} is exposed on the wafer bevel (${metalExposure.minD.toFixed(2)}–${metalExposure.maxD.toFixed(2)} mm), creating metallic contamination risk for chuck contacts, transfer blades, and downstream wet/thermal tools.`,
        zoneMm: [metalExposure.minD, metalExposure.maxD],
        stepIndex: idx,
      });
    }

    snapshots.push({
      stepIndex: idx,
      stepId: step.id,
      stepNumber: idx + 1,
      title: step.title,
      stepType: step.type,
      columns: cols,
      hardware,
      diagnostics: stepDiags,
      overallStatus: computeStatusFromDiagnostics(stepDiags),
      metrics: buildSnapshotMetrics(
        cols,
        config.bevelWidthMm,
        hardware.ebrActive
          ? hardware.ebrWidthMm ?? null
          : lastEbrWidthMm,
        hardware.edgeRingActive ? hardware.edgeRingExclusionMm ?? null : null,
        hardware.shadowShieldActive ? hardware.shadowShieldWidthMm ?? null : null,
        metalExposure.exposedMetals
      ),
    });

    currentCols = cols;
  });

  return {
    config,
    nominalWaferThicknessUm,
    thicknessSource,
    diameterDefaultThicknessUm,
    baseSubLayerId: baseSubLayer.id,
    baseSubLayerName: baseSubLayer.name || baseSubMat.name,
    baseSubMaterialId: baseSubLayer.materialId,
    coreLayerIndex,
    substrateCoreThicknessUm,
    lowerSubstrateLayerCount: lowerSubLayers.length,
    upperSubstrateLayerCount: upperSubLayers.length,
    snapshots,
  };
}
