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
  SimulationProjectContext,
  AnnealStateTag,
} from '../types/microfab';
import { sliceFlowUpToStepId } from './projectUtils';
import { resolveFlowParameters } from './variableUtils';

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
  /** Optional air gap / void beneath this segment (nm), e.g., dry-film tenting, undercut overhang, or unbonded bevel cavity */
  airGapBelowNm?: number;
  /** Portion of airGapBelowNm caused by macro wafer bevel drop (scaled with waferCompressScale instead of filmScale) */
  macroAirGapBelowNm?: number;
  /** True for macro-scale (>=20 um) bonded wafer core slabs so nanometer films remain legible in visual scaling */
  isMacroWaferCore?: boolean;
  /** Sidewall step coverage factor [0..1] for rendering step-wrapping (1.0 = isotropic conformal, 0 = planar/bottom-up) */
  stepCoverage?: number;
  /** Groups segments pushed by a bonding step so each bonded wafer unit retains its rigid bevel geometry */
  bondedGroupStepId?: string;
  bondedSubRole?: 'mating' | 'core' | 'outer';
  /** Rigid macro recess (nm) of this bonded wafer core away from its flat mating plane across its bevel */
  bondedCoreRecessNm?: number;
  stepId?: string;
  isResist?: boolean;
  isEdgeBead?: boolean;
  isDamaged?: boolean;
  annealTag?: AnnealStateTag;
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
  isDicedThrough?: boolean;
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
  upperEdgeInsetMm?: number;
  upperEdgeTaperMm?: number;
  lowerEdgeInsetMm?: number;
  lowerEdgeTaperMm?: number;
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
  const upperEdgeInsetMm =
    src.upperEdgeInsetMm !== undefined && Number.isFinite(src.upperEdgeInsetMm)
      ? Math.max(0, Math.min(4.0, src.upperEdgeInsetMm))
      : undefined;
  const upperEdgeTaperMm =
    src.upperEdgeTaperMm !== undefined && Number.isFinite(src.upperEdgeTaperMm)
      ? Math.max(0, Math.min(2.0, src.upperEdgeTaperMm))
      : undefined;
  const lowerEdgeInsetMm =
    src.lowerEdgeInsetMm !== undefined && Number.isFinite(src.lowerEdgeInsetMm)
      ? Math.max(0, Math.min(4.0, src.lowerEdgeInsetMm))
      : undefined;
  const lowerEdgeTaperMm =
    src.lowerEdgeTaperMm !== undefined && Number.isFinite(src.lowerEdgeTaperMm)
      ? Math.max(0, Math.min(2.0, src.lowerEdgeTaperMm))
      : undefined;
  const viewSpanMm = Math.max(3.0, Math.min(8.0, src.viewSpanMm ?? 5.5));
  return {
    diameterMm,
    waferThicknessUm,
    matchSubstrateThickness,
    coreLayerId,
    bevelProfile,
    bevelWidthMm,
    upperEdgeInsetMm,
    upperEdgeTaperMm,
    lowerEdgeInsetMm,
    lowerEdgeTaperMm,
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
  if (seg.thicknessNm <= (seg.isMacroWaferCore ? 0.01 : 0.1)) return stack;
  const last = stack[stack.length - 1];
  if (
    last &&
    last.materialId === seg.materialId &&
    last.stepId === seg.stepId &&
    (last.airGapBelowNm || 0) === 0 &&
    (seg.airGapBelowNm || 0) === 0 &&
    last.bondedGroupStepId === seg.bondedGroupStepId &&
    last.bondedSubRole === seg.bondedSubRole &&
    Boolean(last.isMacroWaferCore) === Boolean(seg.isMacroWaferCore) &&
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

function sumAirAndFilmsNm(layers: EdgeFilmSegment[]): number {
  return layers.reduce((acc, l) => acc + l.thicknessNm + (l.airGapBelowNm || 0), 0);
}

function getColFrontPhysNm(col: WaferEdgeColumn): number {
  return (
    col.subTopUm * 1000 +
    sumThicknessNm(col.upperSubstrateLayers) +
    sumAirAndFilmsNm(col.frontLayers)
  );
}

function getColBackPhysNm(col: WaferEdgeColumn): number {
  return col.subBotUm * 1000 - sumAirAndFilmsNm(col.backLayers);
}

function getColFrontMacroPhysNm(col: WaferEdgeColumn): number {
  let macro = col.subTopUm * 1000;
  for (const l of col.frontLayers) {
    if (l.isMacroWaferCore) macro += l.thicknessNm;
    if (l.macroAirGapBelowNm) {
      macro += Math.min(l.airGapBelowNm || 0, l.macroAirGapBelowNm);
    }
  }
  return macro;
}

function getColBackMacroPhysNm(col: WaferEdgeColumn): number {
  let macro = col.subBotUm * 1000;
  for (const l of col.backLayers) {
    if (l.isMacroWaferCore) macro -= l.thicknessNm;
    if (l.macroAirGapBelowNm) {
      macro -= Math.min(l.airGapBelowNm || 0, l.macroAirGapBelowNm);
    }
  }
  return macro;
}

function getColFrontRelNm(col: WaferEdgeColumn): number {
  return (
    (col.subTopUm - col.baseTopUm) * 1000 +
    sumThicknessNm(col.upperSubstrateLayers) +
    sumAirAndFilmsNm(col.frontLayers)
  );
}

function getColBackRelNm(col: WaferEdgeColumn): number {
  return (col.baseBotUm - col.subBotUm) * 1000 + sumAirAndFilmsNm(col.backLayers);
}

function gaussianReflectSmooth1D(
  values: Float64Array,
  active: Uint8Array,
  dxMm: number,
  sigmaMm: number
): Float64Array {
  const n = values.length;
  const out = new Float64Array(n);
  if (n === 0) return out;
  const safeDx = Math.max(1e-5, dxMm);
  const safeSigma = Math.max(safeDx * 0.5, sigmaMm);
  const radiusCols = Math.max(
    1,
    Math.min(n - 1, Math.ceil((2.5 * safeSigma) / safeDx))
  );
  const invTwoSigmaSq = 1 / (2 * safeSigma * safeSigma);
  const kernel = new Float64Array(radiusCols + 1);
  for (let d = 0; d <= radiusCols; d++) {
    const dist = d * safeDx;
    kernel[d] = Math.exp(-(dist * dist) * invTwoSigmaSq);
  }
  for (let i = 0; i < n; i++) {
    if (!active[i]) continue;
    let sumW = 0;
    let sumV = 0;
    for (let off = -radiusCols; off <= radiusCols; off++) {
      let j = i + off;
      if (j < 0) j = -j;
      else if (j >= n) j = 2 * n - 2 - j;
      j = Math.max(0, Math.min(n - 1, j));
      if (!active[j]) continue;
      const w = kernel[Math.abs(off)];
      sumW += w;
      sumV += w * values[j];
    }
    out[i] = sumW > 0 ? sumV / sumW : values[i];
  }
  return out;
}

/**
 * Computes added spin-coat film thickness (nm) per column across micro-topography steps/trenches
 * relative to base wafer bevel while preserving spin edge bead and bevel taper.
 */
function computeEdgeSpinPlanarizedAddedNm(
  relHeightsNm: Float64Array,
  nominalAddedNm: Float64Array,
  active: Uint8Array,
  dxMm: number,
  planarizationPct: number
): Float64Array {
  const n = relHeightsNm.length;
  const added = new Float64Array(n);
  if (n === 0) return added;
  const p = Math.max(0, Math.min(1, planarizationPct / 100));

  let maxH = -Infinity;
  let minH = Infinity;
  for (let i = 0; i < n; i++) {
    if (!active[i]) continue;
    if (relHeightsNm[i] > maxH) maxH = relHeightsNm[i];
    if (relHeightsNm[i] < minH) minH = relHeightsNm[i];
  }
  // Fast exact path when there is no underlying micro-topography step
  if (maxH === -Infinity || maxH - minH < 1) {
    for (let i = 0; i < n; i++) {
      if (active[i]) added[i] = Math.max(0, nominalAddedNm[i]);
    }
    return added;
  }

  // Capillary leveling radius grows with planarization% (viscosity inverse)
  const sigmaMm = dxMm * 1.15 + Math.pow(p, 1.35) * 0.85;
  const smoothedH = gaussianReflectSmooth1D(relHeightsNm, active, dxMm, sigmaMm);

  // Local horizon max within ~1.4 mm so interior steps don't flood infinitely out to wafer bevel apex
  const localHorizonCols = Math.max(2, Math.round(1.4 / Math.max(1e-5, dxMm)));
  const localMaxH = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (!active[i]) continue;
    let lMax = relHeightsNm[i];
    const start = Math.max(0, i - localHorizonCols);
    const end = Math.min(n - 1, i + localHorizonCols);
    for (let j = start; j <= end; j++) {
      if (active[j] && relHeightsNm[j] > lMax) lMax = relHeightsNm[j];
    }
    localMaxH[i] = lMax;
  }

  const globalBlend = Math.pow(p, 1.55);
  const rawTop = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (!active[i]) continue;
    const meniscusBase = Math.max(relHeightsNm[i], smoothedH[i]);
    const leveledBase = meniscusBase + (localMaxH[i] - meniscusBase) * globalBlend;
    rawTop[i] = leveledBase + nominalAddedNm[i];
  }

  const topSigmaMm = dxMm * 1.2 + p * 0.24;
  const smoothTop = gaussianReflectSmooth1D(rawTop, active, dxMm, topSigmaMm);

  for (let i = 0; i < n; i++) {
    if (!active[i]) continue;
    const nom = Math.max(0, nominalAddedNm[i]);
    if (nom <= 0.1) continue;
    const minPeakThick = nom * (1 - 0.35 * p);
    const finalTop = Math.max(relHeightsNm[i] + minPeakThick, smoothTop[i]);
    added[i] = Math.max(0, finalTop - relHeightsNm[i]);
  }
  return added;
}

/**
 * Computes dry-film lamination lower/upper envelope relative to base bevel (tenting & lamination sag).
 * Supports bridging across edge trenches/steps with sin²(πu) clamped-beam arch sag and cosine terrace drape.
 */
function computeEdgeDryFilmProfile(
  relHeightsNm: Float64Array,
  active: Uint8Array,
  dxMm: number,
  laminationSagPct: number
): { envBottomNm: Float64Array; hasBridgeCavity: boolean } {
  const n = relHeightsNm.length;
  const env = new Float64Array(n);
  let hasBridgeCavity = false;
  if (n === 0) return { envBottomNm: env, hasBridgeCavity };

  const s = Math.max(0, Math.min(1, laminationSagPct / 100));
  let activeSpanCols = 0;
  let maxH = -Infinity;
  let minH = Infinity;
  for (let i = 0; i < n; i++) {
    if (!active[i]) continue;
    activeSpanCols += 1;
    if (relHeightsNm[i] > maxH) maxH = relHeightsNm[i];
    if (relHeightsNm[i] < minH) minH = relHeightsNm[i];
  }
  if (maxH === -Infinity) return { envBottomNm: env, hasBridgeCavity };

  if (maxH - minH < 1) {
    for (let i = 0; i < n; i++) {
      if (active[i]) env[i] = relHeightsNm[i];
    }
    return { envBottomNm: env, hasBridgeCavity: false };
  }

  const activeSpanMm = Math.max(dxMm, activeSpanCols * dxMm);
  if (s <= 0.005) {
    for (let i = 0; i < n; i++) {
      if (active[i]) {
        env[i] = maxH;
        if (maxH - relHeightsNm[i] > 2) hasBridgeCavity = true;
      }
    }
    return { envBottomNm: env, hasBridgeCavity };
  }

  // 1. Morphological closing: bridges narrow gaps below 2*bridgeRadius
  const bridgeRadiusMm = Math.max(dxMm * 1.5, (1 - s) * activeSpanMm * 0.36);
  const bridgeCols = Math.max(1, Math.round(bridgeRadiusMm / Math.max(1e-5, dxMm)));

  const dilated = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (!active[i]) continue;
    let lMax = -Infinity;
    const start = Math.max(0, i - bridgeCols);
    const end = Math.min(n - 1, i + bridgeCols);
    for (let j = start; j <= end; j++) {
      if (active[j] && relHeightsNm[j] > lMax) lMax = relHeightsNm[j];
    }
    dilated[i] = lMax > -Infinity ? lMax : relHeightsNm[i];
  }

  const closed = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (!active[i]) continue;
    let lMin = Infinity;
    const start = Math.max(0, i - bridgeCols);
    const end = Math.min(n - 1, i + bridgeCols);
    for (let j = start; j <= end; j++) {
      if (active[j] && dilated[j] < lMin) lMin = dilated[j];
    }
    closed[i] = Math.max(relHeightsNm[i], lMin < Infinity ? lMin : relHeightsNm[i]);
  }

  // 2. Smooth cosine S-curve drape across step-downs onto lower wide terraces
  const drapeMm = Math.max(dxMm * 3, (0.35 - 0.2 * s) * activeSpanMm);
  const drapeCols = Math.max(2, Math.round(drapeMm / Math.max(1e-5, dxMm)));
  for (let i = 0; i < n; i++) {
    if (!active[i]) continue;
    const baseH = closed[i];
    let best = baseH;
    const start = Math.max(0, i - drapeCols);
    const end = Math.min(n - 1, i + drapeCols);
    for (let j = start; j <= end; j++) {
      if (!active[j]) continue;
      const diff = closed[j] - baseH;
      if (diff <= 0) continue;
      const dist = Math.abs(i - j) * dxMm;
      if (dist >= drapeMm) continue;
      const w = 0.5 * (1 + Math.cos((Math.PI * dist) / drapeMm));
      const candidate = baseH + diff * w;
      if (candidate > best) best = candidate;
    }
    env[i] = Math.max(relHeightsNm[i], best);
  }

  // 3. Clamped-beam sin² arch sag across bounded bridged cavities
  const envBeforeSag = new Float64Array(env);
  let idx = 0;
  while (idx < n) {
    if (!active[idx] || envBeforeSag[idx] <= relHeightsNm[idx] + 2) {
      idx++;
      continue;
    }
    const spanStart = idx;
    while (idx < n && active[idx] && envBeforeSag[idx] > relHeightsNm[idx] + 2) {
      idx++;
    }
    const spanEnd = idx - 1;
    const boundedLeft = spanStart > 0 && active[spanStart - 1];
    const boundedRight = spanEnd < n - 1 && active[spanEnd + 1];
    if (!boundedLeft || !boundedRight) continue;

    const spanCount = spanEnd - spanStart + 1;
    if (spanCount < 3) continue;

    const leftAnchor = envBeforeSag[spanStart - 1];
    const rightAnchor = envBeforeSag[spanEnd + 1];
    let minFloor = Infinity;
    for (let k = spanStart; k <= spanEnd; k++) {
      if (relHeightsNm[k] < minFloor) minFloor = relHeightsNm[k];
    }
    if (leftAnchor <= minFloor + 5 || rightAnchor <= minFloor + 5) continue;

    const spanMm = spanCount * dxMm;
    let maxClear = 0;
    for (let k = spanStart; k <= spanEnd; k++) {
      const t = (k - spanStart + 0.5) / spanCount;
      const lineY = leftAnchor + (rightAnchor - leftAnchor) * t;
      const clear = Math.max(0, Math.min(envBeforeSag[k], lineY) - relHeightsNm[k]);
      if (clear > maxClear) maxClear = clear;
    }
    if (maxClear <= 2) continue;

    const spanRatio = Math.min(1.4, spanMm / Math.max(dxMm * 3, activeSpanMm * 0.25));
    const sagFraction = Math.min(1, s * (0.45 + 0.75 * Math.pow(spanRatio, 1.15)));
    const sagDepth = maxClear * sagFraction;
    for (let k = spanStart; k <= spanEnd; k++) {
      const u = (k - spanStart + 0.5) / spanCount;
      const arch = Math.pow(Math.sin(Math.PI * u), 2);
      env[k] = Math.max(relHeightsNm[k], envBeforeSag[k] - sagDepth * arch);
    }
  }

  // 4. Light smoothing over suspended regions
  const passes = Math.max(2, Math.round(4 * s + 2));
  const tmp = new Float64Array(n);
  for (let pIdx = 0; pIdx < passes; pIdx++) {
    tmp.set(env);
    for (let i = 1; i < n - 1; i++) {
      if (!active[i] || env[i] <= relHeightsNm[i] + 1) continue;
      if (!active[i - 1] || !active[i + 1]) continue;
      tmp[i] = Math.max(relHeightsNm[i], 0.25 * env[i - 1] + 0.5 * env[i] + 0.25 * env[i + 1]);
    }
    env.set(tmp);
  }

  for (let i = 0; i < n; i++) {
    if (active[i] && env[i] - relHeightsNm[i] > 2) {
      hasBridgeCavity = true;
      break;
    }
  }
  return { envBottomNm: env, hasBridgeCavity };
}

/**
 * Computes local flux incidence & ray-casting shadow factors for tilted directional deposition (-80°..+80°).
 * +tiltAngle = beam angled from outer wafer edge inward; -tiltAngle = beam angled from interior outward.
 */
function computeDirectionalTiltFactors(
  cols: WaferEdgeColumn[],
  targetSide: 'front' | 'back',
  tiltAngleDeg: number,
  dxMm: number,
  stepCovFrac: number,
  isPureLineOfSight: boolean
): { factors: Float64Array; shadowedCols: number } {
  const n = cols.length;
  const factors = new Float64Array(n);
  let shadowedCols = 0;
  if (n === 0) return { factors, shadowedCols };

  const clampedTilt = Math.max(-80, Math.min(80, tiltAngleDeg));
  const tiltRad = (clampedTilt * Math.PI) / 180;
  const sinT = Math.sin(tiltRad);
  const cosT = Math.cos(tiltRad);
  const dxNm = Math.max(100, dxMm * 1e6);

  const heightsNm = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    heightsNm[i] =
      targetSide === 'front' ? getColFrontPhysNm(cols[i]) : getColBackPhysNm(cols[i]);
  }

  // Unit vector pointing FROM surface TOWARD incoming beam source
  const rx = sinT;
  const rz = targetSide === 'front' ? cosT : -cosT;

  // Ray-casting shadow horizon / ceiling across radial profile
  const beamFromRight = clampedTilt > 0;
  const raySlope = cosT / Math.max(1e-4, Math.abs(sinT));
  const shadowBound = new Float64Array(n);
  const hasTilt = Math.abs(clampedTilt) >= 0.5;

  if (hasTilt) {
    if (targetSide === 'front') {
      let running = -Infinity;
      if (beamFromRight) {
        for (let k = n - 1; k >= 0; k--) {
          shadowBound[k] = running - raySlope * 0.5 * dxNm;
          running = Math.max(running - raySlope * dxNm, heightsNm[k]);
        }
      } else {
        for (let k = 0; k < n; k++) {
          shadowBound[k] = running - raySlope * 0.5 * dxNm;
          running = Math.max(running - raySlope * dxNm, heightsNm[k]);
        }
      }
    } else {
      let running = Infinity;
      if (beamFromRight) {
        for (let k = n - 1; k >= 0; k--) {
          shadowBound[k] = running + raySlope * 0.5 * dxNm;
          running = Math.min(running + raySlope * dxNm, heightsNm[k]);
        }
      } else {
        for (let k = 0; k < n; k++) {
          shadowBound[k] = running + raySlope * 0.5 * dxNm;
          running = Math.min(running + raySlope * dxNm, heightsNm[k]);
        }
      }
    }
  } else {
    shadowBound.fill(targetSide === 'front' ? -Infinity : Infinity);
  }

  const tanAbsTilt = Math.abs(Math.tan(tiltRad));

  for (let i = 0; i < n; i++) {
    if (cols[i].isDicedThrough) {
      factors[i] = 0;
      continue;
    }
    const leftIdx = Math.max(0, i - 1);
    const rightIdx = Math.min(n - 1, i + 1);
    const spanXNm = Math.max(1, (rightIdx - leftIdx) * dxNm);
    const slope = (heightsNm[rightIdx] - heightsNm[leftIdx]) / spanXNm;
    const norm = Math.sqrt(1 + slope * slope);

    // Outward normal unit vector (front: upward; back: downward)
    const nx = targetSide === 'front' ? -slope / norm : slope / norm;
    const nz = targetSide === 'front' ? 1 / norm : -1 / norm;

    const rawDot = rx * nx + rz * nz;
    const cosInc = Math.max(0, rawDot);

    const macroShadowed =
      hasTilt &&
      (targetSide === 'front'
        ? shadowBound[i] > heightsNm[i] + 5 || rawDot <= 0.02
        : shadowBound[i] < heightsNm[i] - 5 || rawDot <= 0.02);

    // Sub-column micro-step shadow next to a raised terrace/EBR edge
    let stepShadowFrac = 0;
    if (hasTilt && !macroShadowed) {
      const upstreamIdx = beamFromRight ? i + 1 : i - 1;
      if (upstreamIdx >= 0 && upstreamIdx < n) {
        const stepDropNm =
          targetSide === 'front'
            ? heightsNm[upstreamIdx] - heightsNm[i]
            : heightsNm[i] - heightsNm[upstreamIdx];
        if (stepDropNm > 40) {
          const shadowLenNm = stepDropNm * tanAbsTilt;
          stepShadowFrac = Math.max(0, Math.min(0.88, shadowLenNm / dxNm));
        }
      }
    }

    if (macroShadowed) {
      shadowedCols += 1;
      factors[i] = isPureLineOfSight ? 0 : 0.16 * stepCovFrac;
    } else {
      const shadeMul = isPureLineOfSight
        ? 1 - stepShadowFrac
        : 1 - stepShadowFrac * (1 - 0.35 * stepCovFrac);
      const baseCos = isPureLineOfSight
        ? Math.pow(cosInc, 0.95)
        : Math.max(0.22 * stepCovFrac, Math.pow(cosInc, 1 - 0.65 * stepCovFrac));
      factors[i] = baseCos * shadeMul;
    }
  }

  return { factors, shadowedCols };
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
  overrideConfig?: WaferEdgeConfig,
  projectContext?: SimulationProjectContext
): WaferEdgeSimulationResult {
  return simulateWaferEdgeInternal(flow, overrideConfig, 0, projectContext);
}

function simulateWaferEdgeInternal(
  flow: ProcessFlow,
  overrideConfig?: WaferEdgeConfig,
  recursionDepth: number = 0,
  projectContext?: SimulationProjectContext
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
      const soiEdgeInsetMm =
        config.upperEdgeInsetMm !== undefined
          ? config.upperEdgeInsetMm
          : Math.max(config.bevelWidthMm + 0.15, 0.65);
      const upperTaperMm =
        config.upperEdgeTaperMm !== undefined ? config.upperEdgeTaperMm : 0.15;
      if (distFromEdgeMm >= soiEdgeInsetMm) {
        const taper =
          upperTaperMm > 1e-4
            ? Math.min(1, (distFromEdgeMm - soiEdgeInsetMm) / upperTaperMm)
            : 1;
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
      const lowerEdgeInsetMm =
        config.lowerEdgeInsetMm !== undefined
          ? config.lowerEdgeInsetMm
          : config.bevelWidthMm * 0.45;
      const lowerTaperMm =
        config.lowerEdgeTaperMm !== undefined
          ? config.lowerEdgeTaperMm
          : Math.max(0.12, config.bevelWidthMm * 0.55);
      if (distFromEdgeMm >= lowerEdgeInsetMm) {
        const taper =
          lowerTaperMm > 1e-4
            ? Math.min(1, (distFromEdgeMm - lowerEdgeInsetMm) / lowerTaperMm)
            : 1;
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
      isDicedThrough: false,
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

    const dxMm = config.viewSpanMm / Math.max(1, cols.length - 1);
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
      const tiltAngleDeg = dep.tiltAngle ?? 0;
      const isDirectionalOrSemi =
        !isThermalOx && !isSpin && !isDryFilm && !isConformal && !isBottomUp && !(isPlatingMethod && dep.depositionType === 'conformal');
      const isPureLineOfSight =
        dep.depositionType === 'directional' || dep.method === 'E-Beam Evaporation';
      const hasSignificantTilt = isDirectionalOrSemi && Math.abs(tiltAngleDeg) >= 2;

      let dryFilmFrontCavity = false;
      let dryFilmBackCavity = false;
      let shadowedColCount = 0;

      if (isSpin) {
        const planarizationPct = dep.planarization ?? 100;
        const activeFront = new Uint8Array(cols.length);
        const activeBack = new Uint8Array(cols.length);
        const relFrontH = new Float64Array(cols.length);
        const relBackH = new Float64Array(cols.length);
        const nomArr = new Float64Array(cols.length);
        const beadGaussArr = new Float64Array(cols.length);

        for (let ci = 0; ci < cols.length; ci++) {
          const col = cols[ci];
          if (col.isDicedThrough) continue;
          const d = col.distFromEdgeMm;
          const onBevel = d < config.bevelWidthMm;
          const beadGaussian = Math.exp(-Math.pow((d - 1.05) / 0.42, 2));
          const bevelDrop = onBevel ? Math.max(0.15, d / config.bevelWidthMm) : 1;
          beadGaussArr[ci] = beadGaussian;
          nomArr[ci] = thicknessNm * (1 + 0.34 * beadGaussian) * bevelDrop;
          if (side === 'front' || side === 'both') {
            activeFront[ci] = 1;
            relFrontH[ci] = getColFrontRelNm(col);
          }
          if (side === 'back' || side === 'both') {
            activeBack[ci] = 1;
            relBackH[ci] = getColBackRelNm(col);
          }
        }

        if (side === 'front' || side === 'both') {
          const addedFront = computeEdgeSpinPlanarizedAddedNm(
            relFrontH,
            nomArr,
            activeFront,
            dxMm,
            planarizationPct
          );
          for (let ci = 0; ci < cols.length; ci++) {
            const col = cols[ci];
            if (!activeFront[ci] || addedFront[ci] <= 0.1) continue;
            col.frontLayers = mergeTopLayer(col.frontLayers, {
              materialId: matId,
              thicknessNm: addedFront[ci],
              stepId: step.id,
              isEdgeBead: beadGaussArr[ci] > 0.25,
            });
            if (beadGaussArr[ci] > 0.3) col.hasEdgeBead = true;
          }
        }

        if (side === 'back' || side === 'both') {
          const addedBack = computeEdgeSpinPlanarizedAddedNm(
            relBackH,
            nomArr,
            activeBack,
            dxMm,
            planarizationPct
          );
          for (let ci = 0; ci < cols.length; ci++) {
            const col = cols[ci];
            if (!activeBack[ci] || addedBack[ci] <= 0.1) continue;
            col.backLayers = mergeTopLayer(col.backLayers, {
              materialId: matId,
              thicknessNm: addedBack[ci],
              stepId: step.id,
            });
          }
        }
      } else if (isDryFilm) {
        const sagPct = dep.laminationSag ?? 0;
        const activeMask = new Uint8Array(cols.length);
        const relFrontH = new Float64Array(cols.length);
        const relBackH = new Float64Array(cols.length);
        for (let ci = 0; ci < cols.length; ci++) {
          const col = cols[ci];
          if (col.isDicedThrough) continue;
          if (col.distFromEdgeMm >= 0.8) {
            activeMask[ci] = 1;
            relFrontH[ci] = getColFrontRelNm(col);
            relBackH[ci] = getColBackRelNm(col);
          }
        }

        if (side === 'front' || side === 'both') {
          const { envBottomNm, hasBridgeCavity } = computeEdgeDryFilmProfile(
            relFrontH,
            activeMask,
            dxMm,
            sagPct
          );
          dryFilmFrontCavity = hasBridgeCavity;
          for (let ci = 0; ci < cols.length; ci++) {
            const col = cols[ci];
            if (!activeMask[ci]) continue;
            const taper = Math.min(1, (col.distFromEdgeMm - 0.8) / 0.12);
            const airGap = Math.max(0, envBottomNm[ci] - relFrontH[ci]);
            col.frontLayers = mergeTopLayer(col.frontLayers, {
              materialId: matId,
              thicknessNm: thicknessNm * taper,
              airGapBelowNm: airGap > 2 ? airGap : undefined,
              stepId: step.id,
            });
          }
        }

        if (side === 'back' || side === 'both') {
          const { envBottomNm, hasBridgeCavity } = computeEdgeDryFilmProfile(
            relBackH,
            activeMask,
            dxMm,
            sagPct
          );
          dryFilmBackCavity = hasBridgeCavity;
          for (let ci = 0; ci < cols.length; ci++) {
            const col = cols[ci];
            if (!activeMask[ci]) continue;
            const taper = Math.min(1, (col.distFromEdgeMm - 0.8) / 0.12);
            const airGap = Math.max(0, envBottomNm[ci] - relBackH[ci]);
            col.backLayers = mergeTopLayer(col.backLayers, {
              materialId: matId,
              thicknessNm: thicknessNm * taper,
              airGapBelowNm: airGap > 2 ? airGap : undefined,
              stepId: step.id,
            });
          }
        }
      } else {
        const frontTiltInfo = isDirectionalOrSemi
          ? computeDirectionalTiltFactors(
              cols,
              'front',
              tiltAngleDeg,
              dxMm,
              stepCov,
              isPureLineOfSight
            )
          : null;
        const backTiltInfo = isDirectionalOrSemi
          ? computeDirectionalTiltFactors(
              cols,
              'back',
              tiltAngleDeg,
              dxMm,
              stepCov,
              isPureLineOfSight
            )
          : null;
        if (frontTiltInfo && (side === 'front' || side === 'both')) {
          shadowedColCount += frontTiltInfo.shadowedCols;
        }
        if (backTiltInfo && (side === 'back' || side === 'both')) {
          shadowedColCount += backTiltInfo.shadowedCols;
        }

        for (let ci = 0; ci < cols.length; ci++) {
          const col = cols[ci];
          if (col.isDicedThrough) continue;
          const d = col.distFromEdgeMm;
          const onBevel = d < config.bevelWidthMm;

          if (isThermalOx) {
            // Deal-Grove oxidation of exposed silicon (46% Si consumed / 54% added oxide)
            if (side === 'front' || side === 'both' || onBevel || d <= 2.0) {
              const existingOxNm = getEffectiveOxideNmAboveSi(col, materials);
              const dgFactor = existingOxNm > 0 ? 1 / (1 + existingOxNm / Math.max(40, thicknessNm)) : 1;
              const frontGrowthNm =
                side === 'front' || side === 'both' ? thicknessNm * dgFactor : thicknessNm * dgFactor * 0.85;
              const topSeg = col.frontLayers[col.frontLayers.length - 1];
              const topUpper = col.upperSubstrateLayers[col.upperSubstrateLayers.length - 1];
              const topMat = topSeg
                ? getMaterialById(materials, topSeg.materialId)
                : topUpper
                ? getMaterialById(materials, topUpper.materialId)
                : getMaterialById(materials, baseSubLayer.materialId);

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
                  col.frontLayers = col.frontLayers.filter(
                    (l) => l.thicknessNm > (l.isMacroWaferCore ? 0.01 : 0.2)
                  );
                  col.frontLayers = mergeTopLayer(col.frontLayers, {
                    materialId: matId,
                    thicknessNm: actualOx,
                    stepId: step.id,
                    stepCoverage: 1.0,
                  });
                } else {
                  col.subTopUm = Math.max(col.subBotUm, col.subTopUm - consumedSi / 1000);
                  col.frontLayers = mergeTopLayer(col.frontLayers, {
                    materialId: matId,
                    thicknessNm: frontGrowthNm,
                    stepId: step.id,
                    stepCoverage: 1.0,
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
                  side === 'back' || side === 'both' ? thicknessNm * backDg : thicknessNm * backDg * 0.85;
                const consumedBackSi = backGrowth * 0.46;
                if (backTopSeg && isThermalOxidizableSiliconMaterial(backTopMat)) {
                  const actualConsumed = Math.min(backTopSeg.thicknessNm, consumedBackSi);
                  backTopSeg.thicknessNm -= actualConsumed;
                  const actualOx = actualConsumed / 0.46;
                  col.backLayers = col.backLayers.filter(
                    (l) => l.thicknessNm > (l.isMacroWaferCore ? 0.01 : 0.2)
                  );
                  col.backLayers = mergeTopLayer(col.backLayers, {
                    materialId: matId,
                    thicknessNm: actualOx,
                    stepId: step.id,
                    stepCoverage: 1.0,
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
                    stepCoverage: 1.0,
                  });
                }
              }
            }
          } else if (isConformal) {
            // Conformal deposition maintains uniform layer thickness across both flat shoulder, step walls, and wafer bevel
            if (side === 'front' || side === 'both') {
              col.frontLayers = mergeTopLayer(col.frontLayers, {
                materialId: matId,
                thicknessNm,
                stepId: step.id,
                stepCoverage: 1.0,
              });
            } else if (d <= 1.4) {
              const wrapFactor = Math.max(0, 1 - d / 1.4) * 0.72;
              if (wrapFactor > 0.05) {
                col.frontLayers = mergeTopLayer(col.frontLayers, {
                  materialId: matId,
                  thicknessNm: thicknessNm * wrapFactor,
                  stepId: step.id,
                  stepCoverage: 1.0,
                });
              }
            }
            if (side === 'back' || side === 'both') {
              col.backLayers = mergeTopLayer(col.backLayers, {
                materialId: matId,
                thicknessNm,
                stepId: step.id,
                stepCoverage: 1.0,
              });
            } else if (d <= 1.4) {
              const wrapFactor = Math.max(0, 1 - d / 1.4) * 0.72;
              if (wrapFactor > 0.05) {
                col.backLayers = mergeTopLayer(col.backLayers, {
                  materialId: matId,
                  thicknessNm: thicknessNm * wrapFactor,
                  stepId: step.id,
                  stepCoverage: 1.0,
                });
              }
            }
          } else {
            // Bottom-up vertical growth, plating, or directional/semi-conformal deposition (with tilt & ray shadowing)
            const baseFrontDirFactor = isBottomUp
              ? !onBevel || (col.slopeCos >= 0.995 && col.bevelNormZ >= 0.995)
                ? 1.0
                : Math.pow(col.slopeCos, 2) * Math.pow(col.bevelNormZ, 2.5)
              : isPlatingMethod && dep.depositionType === 'conformal'
              ? 1.0
              : frontTiltInfo
              ? frontTiltInfo.factors[ci]
              : dep.method === 'Sputter'
              ? Math.max(0.22, Math.pow(col.slopeCos, 0.72))
              : dep.depositionType === 'directional'
              ? Math.pow(col.slopeCos, 0.95)
              : Math.pow(col.slopeCos, 1 - 0.65 * stepCov);

            const baseBackDirFactor = isBottomUp
              ? !onBevel || (col.slopeCos >= 0.995 && col.bevelNormZ >= 0.995)
                ? 1.0
                : Math.pow(col.slopeCos, 2) * Math.pow(col.bevelNormZ, 2.5)
              : isPlatingMethod && dep.depositionType === 'conformal'
              ? 1.0
              : backTiltInfo
              ? backTiltInfo.factors[ci]
              : baseFrontDirFactor;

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

            const frontLocalNm = thicknessNm * baseFrontDirFactor * shieldMask;
            const backLocalNm = thicknessNm * baseBackDirFactor * shieldMask;
            const segStepCov = isBottomUp
              ? 0
              : isPlatingMethod && dep.depositionType === 'conformal'
              ? 1.0
              : isPureLineOfSight
              ? 0.05
              : dep.method === 'Sputter'
              ? Math.max(0.22, stepCov * 0.45)
              : stepCov;

            if ((side === 'front' || side === 'both') && frontLocalNm > 0.5) {
              const frontSeeded =
                !isPlatingMethod || hasExposedSeedOnSide(col, 'front');
              if (frontSeeded) {
                col.frontLayers = mergeTopLayer(col.frontLayers, {
                  materialId: matId,
                  thicknessNm: frontLocalNm,
                  stepId: step.id,
                  stepCoverage: segStepCov,
                });
                if (isPlatingMethod) {
                  platedColCount += 1;
                  if (onBevel) bevelPlatedColCount += 1;
                }
              } else if (selectivePlating) {
                skippedNoSeedColCount += 1;
              }
            }
            if ((side === 'back' || side === 'both') && backLocalNm > 0.5) {
              const backSeeded =
                !isPlatingMethod || hasExposedSeedOnSide(col, 'back');
              if (backSeeded) {
                col.backLayers = mergeTopLayer(col.backLayers, {
                  materialId: matId,
                  thicknessNm: backLocalNm,
                  stepId: step.id,
                  stepCoverage: segStepCov,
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
        const planPct = Math.round(dep.planarization ?? 100);
        stepDiags.push({
          id: `dep_spin_${step.id}`,
          severity: 'caution',
          title: `Spin-Coated Film Edge Bead (~1.0 mm · ${planPct}% Leveling)`,
          detail: `Centrifugal surface tension leaves a +34% ${depMat.formula} edge bead near ~1.0 mm while ${planPct}% planarization levels underlying shoulder steps/trenches.`,
          zoneMm: [0.3, 1.8],
          stepIndex: idx,
        });
      } else if (isDryFilm) {
        const sagPct = Math.round(dep.laminationSag ?? 0);
        const hasCav = dryFilmFrontCavity || dryFilmBackCavity;
        stepDiags.push({
          id: `dep_dfr_${step.id}`,
          severity: hasCav ? 'caution' : 'nominal',
          title: hasCav
            ? `Dry-Film Lamination Tenting (Sag ${sagPct}%)`
            : `Dry-Film Laminated Edge Stop (0.80 mm)`,
          detail: hasCav
            ? `${depMat.formula} stops cleanly 0.80 mm from bevel and bridges across recessed edge steps/trenches with ${sagPct}% lamination sag.`
            : `${depMat.name} laminates cleanly onto flat shoulder and stops 0.80 mm inside the bevel apex.`,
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
          title: hasSignificantTilt
            ? `${dep.method} Tilted Coverage (${tiltAngleDeg > 0 ? '+' : ''}${Math.round(tiltAngleDeg)}°)`
            : `${dep.method} Edge Coverage Profile`,
          detail: hasSignificantTilt
            ? `${depMat.name} arrives at ${tiltAngleDeg > 0 ? `+${Math.round(tiltAngleDeg)}° from edge inward` : `${Math.round(tiltAngleDeg)}° from center outward`}, modulating bevel flux${shadowedColCount > 0 ? ` and casting ray shadows across ${shadowedColCount} beveled/step-adjacent zone(s)` : ''}.`
            : `${depMat.name} deposits across the flat shoulder and tapers along the bevel angle.`,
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
      const planarizationPct = litho.planarization ?? 100;
      const laminationSagPct = litho.laminationSag ?? 0;

      const ebrEnabled = Boolean(litho.ebrEnabled);
      const ebrWidthMm = Math.max(0.3, Math.min(6.0, litho.ebrWidthMm ?? 2.0));
      const ebrBacksideRinse =
        litho.ebrBacksideRinse !== undefined
          ? Boolean(litho.ebrBacksideRinse)
          : ebrEnabled;

      const linkedMask = litho.maskId
        ? flow.masks?.find((m) => m.id === litho.maskId)
        : undefined;
      const effectiveMaskField =
        linkedMask?.maskField || litho.maskField || 'dark-field';
      const isFieldExposed = effectiveMaskField === 'light-field';
      const resistPolarity = litho.polarity || 'positive';
      const isResistClearedInField =
        (resistPolarity === 'positive' && isFieldExposed) ||
        (resistPolarity === 'negative' && !isFieldExposed);
      const maskToneLabel = isFieldExposed ? 'Light-Field' : 'Dark-Field';
      const polarityLabel =
        resistPolarity === 'negative' ? 'Negative' : 'Positive';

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

      let dfrHasBridge = false;

      if (coatMethod === 'dry-film') {
        const cutoff = ebrEnabled ? Math.max(0.8, ebrWidthMm) : 0.8;
        if (!isResistClearedInField) {
          const activeMask = new Uint8Array(cols.length);
          const relFrontH = new Float64Array(cols.length);
          const relBackH = new Float64Array(cols.length);
          for (let ci = 0; ci < cols.length; ci++) {
            const col = cols[ci];
            if (col.isDicedThrough) continue;
            if (col.distFromEdgeMm >= cutoff) {
              activeMask[ci] = 1;
              relFrontH[ci] = getColFrontRelNm(col);
              relBackH[ci] = getColBackRelNm(col);
            }
          }
          if (coatFront) {
            const { envBottomNm, hasBridgeCavity } = computeEdgeDryFilmProfile(
              relFrontH,
              activeMask,
              dxMm,
              laminationSagPct
            );
            if (hasBridgeCavity) dfrHasBridge = true;
            for (let ci = 0; ci < cols.length; ci++) {
              const col = cols[ci];
              if (!activeMask[ci]) continue;
              const taper = Math.min(1, (col.distFromEdgeMm - cutoff) / 0.12);
              const airGap = Math.max(0, envBottomNm[ci] - relFrontH[ci]);
              col.frontLayers = mergeTopLayer(col.frontLayers, {
                materialId: prMatId,
                thicknessNm: prThickNm * taper,
                airGapBelowNm: airGap > 2 ? airGap : undefined,
                stepId: step.id,
                isResist: true,
              });
            }
          }
          if (coatBack) {
            const { envBottomNm, hasBridgeCavity } = computeEdgeDryFilmProfile(
              relBackH,
              activeMask,
              dxMm,
              laminationSagPct
            );
            if (hasBridgeCavity) dfrHasBridge = true;
            for (let ci = 0; ci < cols.length; ci++) {
              const col = cols[ci];
              if (!activeMask[ci]) continue;
              const taper = Math.min(1, (col.distFromEdgeMm - cutoff) / 0.12);
              const airGap = Math.max(0, envBottomNm[ci] - relBackH[ci]);
              col.backLayers = mergeTopLayer(col.backLayers, {
                materialId: prMatId,
                thicknessNm: prThickNm * taper,
                airGapBelowNm: airGap > 2 ? airGap : undefined,
                stepId: step.id,
                isResist: true,
              });
            }
          }
        }
      } else {
        // Spin-coated resist (+ optional LOR bilayer) with planarization% + edge bead + EBR cut
        const nCols = cols.length;
        const activeCoated = new Uint8Array(nCols);
        const ebrKeepArr = new Float64Array(nCols);
        const nomPrArr = new Float64Array(nCols);
        const nomLorArr = new Float64Array(nCols);
        const isBeadArr = new Uint8Array(nCols);

        for (let ci = 0; ci < nCols; ci++) {
          const col = cols[ci];
          if (col.isDicedThrough) continue;
          const d = col.distFromEdgeMm;
          const onBevel = d < config.bevelWidthMm;
          const beadCenterMm = 0.95;
          const beadPeak = Math.exp(-Math.pow((d - beadCenterMm) / 0.45, 2));
          const bevelFactor = onBevel
            ? Math.max(0.22, 0.22 + 0.78 * (d / config.bevelWidthMm))
            : 1.0;

          let ebrKeepFactor = 1.0;
          if (ebrEnabled) {
            if (d <= ebrWidthMm - 0.08) {
              ebrKeepFactor = 0;
            } else if (d < ebrWidthMm + 0.08) {
              ebrKeepFactor = (d - (ebrWidthMm - 0.08)) / 0.16;
            }
          }

          // Determine post-develop resist retention on the wafer edge/field based on BOTH mask field and resist polarity:
          // - Dark-field (opaque background) + Positive resist => resist REMAINS in field/edge
          // - Light-field (clear background) + Negative resist => resist REMAINS (cross-linked) in field/edge
          // - Light-field + Positive resist => resist CLEARS in exposed field (slight defocused edge-bead/bevel tail may persist if EBR is off)
          // - Dark-field + Negative resist => resist CLEARS in unexposed field
          let toneFactor = 1.0;
          if (isResistClearedInField) {
            if (!ebrEnabled && resistPolarity === 'positive' && d < config.bevelWidthMm + 0.55) {
              // Thick edge bead / bevel slope is often under-exposed during light-field positive exposure
              const rimT = Math.max(0, 1 - d / (config.bevelWidthMm + 0.55));
              toneFactor = 0.25 * rimT;
            } else {
              toneFactor = 0;
            }
          }

          activeCoated[ci] = 1;
          ebrKeepArr[ci] = ebrKeepFactor;
          nomPrArr[ci] = prThickNm * (1 + 0.36 * beadPeak) * bevelFactor * toneFactor;
          nomLorArr[ci] =
            lorThickNm *
            (1 + 0.25 * beadPeak) *
            bevelFactor *
            (isResistClearedInField ? toneFactor : 1.0);
          isBeadArr[ci] =
            !ebrEnabled &&
            toneFactor > 0.05 &&
            (beadPeak > 0.2 || d < config.bevelWidthMm + 0.8)
              ? 1
              : 0;
        }

        const applySpinResistSide = (targetCoatSide: 'front' | 'back') => {
          const relH = new Float64Array(nCols);
          for (let ci = 0; ci < nCols; ci++) {
            if (!activeCoated[ci]) continue;
            relH[ci] =
              targetCoatSide === 'front'
                ? getColFrontRelNm(cols[ci])
                : getColBackRelNm(cols[ci]);
          }
          let addedLor: Float64Array | null = null;
          const relAfterLor = new Float64Array(relH);
          if (lorThickNm > 0) {
            addedLor = computeEdgeSpinPlanarizedAddedNm(
              relH,
              nomLorArr,
              activeCoated,
              dxMm,
              planarizationPct
            );
            for (let ci = 0; ci < nCols; ci++) {
              relAfterLor[ci] += addedLor[ci] * ebrKeepArr[ci];
            }
          }
          const addedPr = computeEdgeSpinPlanarizedAddedNm(
            relAfterLor,
            nomPrArr,
            activeCoated,
            dxMm,
            planarizationPct
          );

          for (let ci = 0; ci < nCols; ci++) {
            const col = cols[ci];
            if (!activeCoated[ci]) continue;
            const localLorNm = addedLor ? addedLor[ci] * ebrKeepArr[ci] : 0;
            const localPrNm = addedPr[ci] * ebrKeepArr[ci];
            const isBeadHere = Boolean(isBeadArr[ci]);

            if (targetCoatSide === 'back') {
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
            } else {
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
            }
            if (isBeadHere && localPrNm > 2) {
              col.hasEdgeBead = true;
            }
          }
        };

        if (coatBack) {
          applySpinResistSide('back');
          if (!coatFront && !ebrBacksideRinse) {
            for (const col of cols) {
              if (col.isDicedThrough) continue;
              const d = col.distFromEdgeMm;
              if (d <= 0.75) {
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
          }
        }
        if (coatFront) {
          applySpinResistSide('front');
          if (!coatBack && !ebrBacksideRinse) {
            for (const col of cols) {
              if (col.isDicedThrough) continue;
              const d = col.distFromEdgeMm;
              if (d <= 0.75) {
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
          }
        }
      }

      if (coatMethod === 'dry-film') {
        const cutoffDesc = ebrEnabled ? `${ebrWidthMm.toFixed(2)} mm` : '0.80 mm';
        stepDiags.push({
          id: `litho_dfr_${step.id}`,
          severity: dfrHasBridge ? 'caution' : 'nominal',
          title: isResistClearedInField
            ? `Dry-Film Cleared in Field (${maskToneLabel} · ${polarityLabel})`
            : dfrHasBridge
            ? `Dry-Film Resist Tenting (Sag ${Math.round(laminationSagPct)}%)`
            : 'Dry-Film Laminated Resist Edge',
          detail: isResistClearedInField
            ? `${maskToneLabel} mask with ${polarityLabel.toLowerCase()} dry-film resist develops away across the outer wafer field and edge.`
            : dfrHasBridge
            ? `Dry film (${maskToneLabel} · ${polarityLabel}) stops cleanly ${cutoffDesc} from wafer edge and bridges across underlying steps/trenches with ${Math.round(laminationSagPct)}% lamination sag.`
            : `Dry film (${maskToneLabel} · ${polarityLabel}) stops cleanly ${cutoffDesc} from wafer edge with no spin edge bead.`,
          stepIndex: idx,
        });
        lastLithoHadResidue = false;
      } else if (ebrEnabled) {
        lastLithoHadResidue = !ebrBacksideRinse;
        stepDiags.push({
          id: `litho_ebr_on_${step.id}`,
          severity: ebrBacksideRinse ? 'nominal' : 'caution',
          title: `EBR Active (${ebrWidthMm.toFixed(2)} mm · ${maskToneLabel} / ${polarityLabel})`,
          detail: ebrBacksideRinse
            ? `Top solvent nozzle & backside rinse cleanly strip photoresist and edge bead from 0.00–${ebrWidthMm.toFixed(2)} mm (${Math.round(planarizationPct)}% spin leveling). Field is ${isResistClearedInField ? 'cleared after develop' : 'resist-protected'}.`
            : side === 'back'
            ? `Backside EBR clears 0.00–${ebrWidthMm.toFixed(2)} mm, but opposite-side Rinse is OFF leaving resist lip wrap on the frontside bevel.`
            : `Top EBR clears 0.00–${ebrWidthMm.toFixed(2)} mm, but Backside Rinse is OFF leaving resist lip wrap on the underside bevel.`,
          zoneMm: [0, ebrWidthMm],
          stepIndex: idx,
        });
      } else if (isResistClearedInField) {
        const hasDefocusedTail = resistPolarity === 'positive';
        lastLithoHadResidue = hasDefocusedTail;
        stepDiags.push({
          id: `litho_field_cleared_${step.id}`,
          severity: 'nominal',
          title: `Edge Field Cleared (${maskToneLabel} · ${polarityLabel})`,
          detail: hasDefocusedTail
            ? `${maskToneLabel} mask exposes the wafer field, developing away ${polarityLabel.toLowerCase()} resist on the shoulder${hasDefocusedTail ? ' (a thin under-exposed lip may linger on the outer bevel slope without EBR).' : '.'}`
            : `${maskToneLabel} mask leaves the wafer field unexposed, so ${polarityLabel.toLowerCase()} resist develops away cleanly across the shoulder and bevel.`,
          stepIndex: idx,
        });
      } else if (ebrBacksideRinse) {
        lastLithoHadResidue = !isResistClearedInField;
        stepDiags.push({
          id: `litho_bs_rinse_only_${step.id}`,
          severity: isResistClearedInField ? 'nominal' : 'caution',
          title: `Backside Rinse Only — No Frontside EBR (${maskToneLabel} · ${polarityLabel})`,
          detail:
            side === 'back'
              ? `Opposite-side rinse strips wrap-around resist from the frontside bevel while backside EBR remains off.`
              : `Backside bevel solvent rinse clears wrap-around resist on the underside bevel; frontside EBR is off so the frontside edge bead remains unstripped.`,
          zoneMm: [0, 1.8],
          stepIndex: idx,
        });
      } else {
        lastLithoHadResidue = true;
        stepDiags.push({
          id: `litho_ebr_off_${step.id}`,
          severity: 'caution',
          title: `No EBR — Resist Edge Bead Remains (${maskToneLabel} · ${polarityLabel})`,
          detail: `${maskToneLabel} mask with ${polarityLabel.toLowerCase()} resist leaves the outer wafer field coated; thick spin-coat edge bead (+36% around ~0.95 mm, ${Math.round(planarizationPct)}% leveling) and bevel wrap remain unstripped.`,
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

      // Isotropic lateral undercut factor (matches simulationEngine.ts behavior)
      const lateralFrac =
        etch.etchType === 'wet-isotropic'
          ? Math.max(0.85, etch.isotropy ?? 0.95)
          : etch.etchType === 'wet-koh'
          ? Math.max(0.15, etch.isotropy ?? 0.25)
          : etch.etchType === 'ashing'
          ? Math.max(0.55, etch.isotropy ?? 0.65)
          : Math.max(0, etch.isotropy ?? 0);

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
      let maxLateralUndercutNm = 0;
      let undercutColumnCount = 0;

      const isTargetableMat = (matId: string): boolean => {
        if (stopMatId && matId === stopMatId) return false;
        if (targetMatId === 'all' || matId === targetMatId) return true;
        if (linkedRecipe) {
          return getEtchRateNmMin(linkedRecipe, matId) > 0;
        }
        return false;
      };

      for (const tSide of targetSides) {
        const exposedEtched = new Uint8Array(cols.length);
        const etchWinLoPhys = new Float64Array(cols.length);
        const etchWinHiPhys = new Float64Array(cols.length);

        for (let ci = 0; ci < cols.length; ci++) {
          const col = cols[ci];
          if (col.isDicedThrough) continue;
          const d = col.distFromEdgeMm;
          const onBevel = d < config.bevelWidthMm;
          const shielded = edgeRingEnabled && d <= edgeRingExclusionMm;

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

          const beforeSurfPhysNm =
            tSide === 'back' ? getColBackPhysNm(col) : getColFrontPhysNm(col);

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
            col.backLayers = sideLayers.filter((l) => l.thicknessNm > (l.isMacroWaferCore ? 0.01 : 0.5));
          } else {
            col.frontLayers = sideLayers.filter((l) => l.thicknessNm > (l.isMacroWaferCore ? 0.01 : 0.5));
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

          const afterSurfPhysNm =
            tSide === 'back' ? getColBackPhysNm(col) : getColFrontPhysNm(col);

          const totalEtchedSpanNm =
            tSide === 'back'
              ? afterSurfPhysNm - beforeSurfPhysNm
              : beforeSurfPhysNm - afterSurfPhysNm;
          if (!shielded && !isInteriorProtected && totalEtchedSpanNm > 5) {
            exposedEtched[ci] = 1;
            if (tSide === 'back') {
              etchWinLoPhys[ci] = beforeSurfPhysNm;
              etchWinHiPhys[ci] = afterSurfPhysNm;
            } else {
              etchWinLoPhys[ci] = afterSurfPhysNm;
              etchWinHiPhys[ci] = beforeSurfPhysNm;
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

        // Isotropic 2D lateral undercut wavefront beneath photoresist, hard masks, EBR edges & focus rings
        const lateralReachNm = depthNm * lateralFrac;
        if (lateralFrac > 0.05 && lateralReachNm > 20) {
          const lateralReachMm = lateralReachNm / 1e6;
          const reachCols = Math.ceil(lateralReachMm / Math.max(1e-6, dxMm));

          for (let ci = 0; ci < cols.length; ci++) {
            const col = cols[ci];
            if (col.isDicedThrough || exposedEtched[ci]) continue;
            const d = col.distFromEdgeMm;
            const shielded = edgeRingEnabled && d <= edgeRingExclusionMm;
            if (shielded && edgeRingType === 'clamp-ring') continue;

            // Check nearest open exposed etched pocket
            let bestWindowLo = Infinity;
            let bestWindowHi = -Infinity;
            let minDrMm = Infinity;
            const scanMin = Math.max(0, ci - Math.max(1, reachCols));
            const scanMax = Math.min(cols.length - 1, ci + Math.max(1, reachCols));

            for (let ei = scanMin; ei <= scanMax; ei++) {
              if (!exposedEtched[ei]) continue;
              const drMm = Math.abs(col.xMm - cols[ei].xMm);
              if (drMm === 0) continue;

              const isImmediateEdge = Math.abs(ei - ci) === 1;
              if (drMm <= lateralReachMm) {
                const radialFrac = Math.sqrt(
                  Math.max(0, 1 - Math.pow(drMm / Math.max(1e-6, lateralReachMm), 2))
                );
                const midZ = 0.5 * (etchWinLoPhys[ei] + etchWinHiPhys[ei]);
                const halfH = 0.5 * (etchWinHiPhys[ei] - etchWinLoPhys[ei]) * radialFrac;
                if (halfH > 4) {
                  bestWindowLo = Math.min(bestWindowLo, midZ - halfH);
                  bestWindowHi = Math.max(bestWindowHi, midZ + halfH);
                  minDrMm = Math.min(minDrMm, drMm);
                }
              } else if (isImmediateEdge && lateralReachNm >= 250) {
                // Sub-column undercut transition (< 1 radial column pitch) at exposed mask/EBR edge
                const subReachFrac = Math.min(
                  0.85,
                  lateralReachNm / Math.max(1, dxMm * 1e6)
                );
                const midZ = 0.5 * (etchWinLoPhys[ei] + etchWinHiPhys[ei]);
                const halfH =
                  0.5 * (etchWinHiPhys[ei] - etchWinLoPhys[ei]) * Math.max(0.25, subReachFrac);
                if (halfH > 8) {
                  bestWindowLo = Math.min(bestWindowLo, midZ - halfH);
                  bestWindowHi = Math.max(bestWindowHi, midZ + halfH);
                  minDrMm = Math.min(minDrMm, lateralReachMm);
                }
              }
            }

            if (!(bestWindowHi > bestWindowLo)) continue;

            const sideLayers = tSide === 'back' ? col.backLayers : col.frontLayers;
            const hasOverlyingCap = sideLayers.some(
              (l) => l.isResist || !isTargetableMat(l.materialId)
            );
            const isAsh = etch.etchType === 'ashing';
            let undercutRemovedHere = 0;

            if (tSide === 'front') {
              let zCursor =
                col.subTopUm * 1000 + sumThicknessNm(col.upperSubstrateLayers);
              const nextFront: EdgeFilmSegment[] = [];
              let pendingGapNm = 0;

              for (let li = 0; li < col.frontLayers.length; li++) {
                const seg = col.frontLayers[li];
                const gapBelow = seg.airGapBelowNm || 0;
                const segBot = zCursor + gapBelow;
                const segTop = segBot + seg.thicknessNm;
                zCursor = segTop;

                const canEtchThisSeg = isAsh
                  ? seg.isResist || isTargetableMat(seg.materialId)
                  : !seg.isResist && isTargetableMat(seg.materialId);

                if (canEtchThisSeg && segTop > bestWindowLo && segBot < bestWindowHi) {
                  const overlapLo = Math.max(segBot, bestWindowLo);
                  const overlapHi = Math.min(segTop, bestWindowHi);
                  const overlapNm = Math.max(0, overlapHi - overlapLo);
                  const cut = Math.min(seg.thicknessNm, overlapNm);
                  const remain = seg.thicknessNm - cut;
                  undercutRemovedHere += cut;

                  if (remain > 0.5) {
                    const overhangCapAbove = li < col.frontLayers.length - 1 || remain > 1;
                    nextFront.push({
                      ...seg,
                      thicknessNm: remain,
                      airGapBelowNm:
                        gapBelow + pendingGapNm + (overhangCapAbove && hasOverlyingCap ? cut : 0),
                    });
                    pendingGapNm = 0;
                  } else {
                    pendingGapNm += gapBelow + cut;
                  }
                } else {
                  nextFront.push({
                    ...seg,
                    airGapBelowNm: gapBelow + pendingGapNm,
                  });
                  pendingGapNm = 0;
                }
              }
              col.frontLayers = nextFront;

              // Check buried upperSubstrateLayers undercut if window reaches them
              if (col.upperSubstrateLayers.length > 0) {
                let uCursor = col.subTopUm * 1000;
                for (let ui = 0; ui < col.upperSubstrateLayers.length; ui++) {
                  const seg = col.upperSubstrateLayers[ui];
                  const segBot = uCursor;
                  const segTop = uCursor + seg.thicknessNm;
                  uCursor = segTop;
                  if (isTargetableMat(seg.materialId) && segTop > bestWindowLo && segBot < bestWindowHi) {
                    const cut = Math.min(
                      seg.thicknessNm,
                      Math.max(0, Math.min(segTop, bestWindowHi) - Math.max(segBot, bestWindowLo))
                    );
                    if (cut > 1) {
                      seg.thicknessNm -= cut;
                      undercutRemovedHere += cut;
                      if (col.frontLayers.length > 0) {
                        col.frontLayers[0].airGapBelowNm =
                          (col.frontLayers[0].airGapBelowNm || 0) + cut;
                      }
                    }
                  }
                }
                col.upperSubstrateLayers = col.upperSubstrateLayers.filter(
                  (l) => l.thicknessNm > 0.5
                );
              }
            } else {
              // Backside lateral undercut (stacking outward downward from col.subBotUm * 1000)
              let zCursor = col.subBotUm * 1000;
              const nextBack: EdgeFilmSegment[] = [];
              let pendingGapNm = 0;

              for (let li = 0; li < col.backLayers.length; li++) {
                const seg = col.backLayers[li];
                const gapAbove = seg.airGapBelowNm || 0;
                const segTop = zCursor - gapAbove;
                const segBot = segTop - seg.thicknessNm;
                zCursor = segBot;

                const canEtchThisSeg = isAsh
                  ? seg.isResist || isTargetableMat(seg.materialId)
                  : !seg.isResist && isTargetableMat(seg.materialId);

                if (canEtchThisSeg && segTop > bestWindowLo && segBot < bestWindowHi) {
                  const overlapLo = Math.max(segBot, bestWindowLo);
                  const overlapHi = Math.min(segTop, bestWindowHi);
                  const overlapNm = Math.max(0, overlapHi - overlapLo);
                  const cut = Math.min(seg.thicknessNm, overlapNm);
                  const remain = seg.thicknessNm - cut;
                  undercutRemovedHere += cut;

                  if (remain > 0.5) {
                    nextBack.push({
                      ...seg,
                      thicknessNm: remain,
                      airGapBelowNm: gapAbove + pendingGapNm + (hasOverlyingCap ? cut : 0),
                    });
                    pendingGapNm = 0;
                  } else {
                    pendingGapNm += gapAbove + cut;
                  }
                } else {
                  nextBack.push({
                    ...seg,
                    airGapBelowNm: gapAbove + pendingGapNm,
                  });
                  pendingGapNm = 0;
                }
              }
              col.backLayers = nextBack;
            }

            if (undercutRemovedHere > 1) {
              undercutColumnCount += 1;
              maxLateralUndercutNm = Math.max(maxLateralUndercutNm, lateralReachNm, minDrMm * 1e6);
              if (d < config.bevelWidthMm + 0.5) {
                if (tSide === 'back') col.hasBackBevelAttack = true;
                else col.hasBevelAttack = true;
              }
            }
          }

          // Also report sub-column isotropic boundary undercut along exposed/masked mask boundaries
          if (maxLateralUndercutNm === 0) {
            for (let ci = 1; ci < cols.length - 1; ci++) {
              const hasBoundary =
                (!exposedEtched[ci] && (exposedEtched[ci - 1] || exposedEtched[ci + 1])) &&
                !cols[ci].isDicedThrough;
              if (hasBoundary) {
                const sideLayers = tSide === 'back' ? cols[ci].backLayers : cols[ci].frontLayers;
                if (sideLayers.some((l) => l.isResist || isTargetableMat(l.materialId))) {
                  maxLateralUndercutNm = Math.max(maxLateralUndercutNm, lateralReachNm);
                  break;
                }
              }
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
      const undercutLabel =
        maxLateralUndercutNm >= 1000
          ? `${+(maxLateralUndercutNm / 1000).toFixed(2)} µm`
          : `${Math.round(maxLateralUndercutNm)} nm`;

      // Generate diagnostic summary for this etch step
      if (isWet) {
        const wetLabel =
          etch.etchType === 'wet-koh'
            ? 'Wet KOH/TMAH Etch'
            : 'Wet Chemical Etch (Isotropic)';
        const wetAttackPeak = Math.max(gapMaxDepthNm, bevelMaxDepthNm);
        if (wetAttackPeak > 5 || maxLateralUndercutNm > 20) {
          stepDiags.push({
            id: `etch_wet_bevel_${step.id}`,
            severity: wetAttackPeak > 200 || undercutColumnCount > 0 ? 'critical' : 'caution',
            title: `${wetLabel} Attacks Exposed Bevel (${sideDesc})${maxLateralUndercutNm > 20 ? ` · ~${undercutLabel} Lateral Undercut` : ''}`,
            detail: `Wet chemical etching has no edge ring hardware: etchant attacks ~${Math.round(wetAttackPeak)} nm across exposed ${sideDesc}${lastEbrActive ? ` and the 0.00–${lastEbrWidthMm?.toFixed(2)} mm EBR-cleared perimeter` : ' and wafer bevel'}${maxLateralUndercutNm > 20 ? `, driving ~${undercutLabel} isotropic lateral undercut beneath adjacent resist/mask edges.` : '.'}`,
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
            detail: `EBR cut (${lastEbrWidthMm?.toFixed(2)} mm) extends beyond Edge Ring shield (${edgeRingExclusionMm.toFixed(2)} mm), etching ~${Math.round(gapMaxDepthNm)} nm into bare edge films/Si on ${sideDesc} across ${edgeRingExclusionMm.toFixed(2)}–${lastEbrWidthMm?.toFixed(2)} mm${maxLateralUndercutNm > 20 ? ` with ~${undercutLabel} lateral undercut.` : '.'}`,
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
        // Dry etch / ashing with Edge Ring OFF
        if (totalGapCount > 0 || totalBevelCount > 0 || maxLateralUndercutNm > 20) {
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
                : `No Edge Ring — Exposed Bevel & Perimeter Etched (${attackedSidesLabel})${maxLateralUndercutNm > 20 ? ` · ~${undercutLabel} Undercut` : ''}`,
            detail: lastEbrActive
              ? `Dry Edge Ring is OFF: EBR-cleared zone (0.00–${lastEbrWidthMm?.toFixed(2)} mm) and ${attackedSidesLabel} etched ~${Math.round(peakAttack)} nm without perimeter shielding${maxLateralUndercutNm > 20 ? `, producing ~${undercutLabel} lateral mask undercut.` : '.'}`
              : `Dry Edge Ring is OFF${lastLithoHadResidue ? ' (with unstripped resist edge bead)' : ''}: plasma attacks ~${Math.round(peakAttack)} nm on the ${attackedSidesLabel} & shoulder${maxLateralUndercutNm > 20 ? ` (~${undercutLabel} lateral undercut).` : '.'}`,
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
    } else if (step.type === 'anneal' && step.anneal && step.anneal.mode === 'anneal') {
      const a = step.anneal;
      const targetMatId = a.targetMaterialId || 'all';
      const shrinkFrac = Math.max(0, Math.min(0.5, (a.shrinkagePercent ?? 0) / 100));
      const resultingMatId =
        a.resultingMaterialId && materials.some((m) => m.id === a.resultingMaterialId)
          ? a.resultingMaterialId
          : undefined;
      const tagLabel =
        a.annealTagLabel?.trim() || (shrinkFrac > 1e-6 ? 'Densified' : 'Annealed');
      const baseTag: AnnealStateTag = {
        label: tagLabel,
        ...(a.temperatureC !== undefined ? { temperatureC: a.temperatureC } : {}),
        ...(a.durationMin !== undefined ? { durationMin: a.durationMin } : {}),
        ...(a.ambient ? { ambient: a.ambient } : {}),
        ...(a.method ? { method: a.method } : {}),
        stepId: step.id,
      };
      const doFront = side === 'front' || side === 'both';
      const doBack = side === 'back' || side === 'both';
      let convertedCount = 0;
      let taggedCount = 0;

      const processSide = (layers: EdgeFilmSegment[]) => {
        for (let li = 0; li < layers.length; li++) {
          const seg = layers[li];
          const isMacro = Boolean(seg.isMacroWaferCore);
          const matches = targetMatId === 'all' ? !isMacro : seg.materialId === targetMatId;
          if (!matches) continue;
          if (shrinkFrac > 1e-6) {
            seg.thicknessNm = Math.max(0.5, seg.thicknessNm * (1 - shrinkFrac));
          }
          const prevMatId = seg.materialId;
          const didConvert = Boolean(resultingMatId && resultingMatId !== prevMatId);
          if (didConvert && resultingMatId) {
            seg.materialId = resultingMatId;
            convertedCount++;
          }
          seg.annealTag = didConvert
            ? { ...baseTag, convertedFromMaterialId: prevMatId }
            : {
                ...baseTag,
                ...(seg.annealTag?.convertedFromMaterialId
                  ? { convertedFromMaterialId: seg.annealTag.convertedFromMaterialId }
                  : {}),
              };
          taggedCount++;
        }
      };

      for (const col of cols) {
        if (doFront) processSide(col.frontLayers);
        if (doBack) processSide(col.backLayers);
      }

      if (taggedCount > 0) {
        const resMat = resultingMatId ? getMaterialById(materials, resultingMatId) : undefined;
        const tgtMat =
          targetMatId !== 'all' ? getMaterialById(materials, targetMatId) : undefined;
        const tempDesc = a.temperatureC ? ` at ${a.temperatureC}°C` : '';
        const shrinkDesc = shrinkFrac > 1e-6 ? `, -${Math.round(shrinkFrac * 100)}% thickness` : '';
        stepDiags.push({
          id: `anneal_${step.id}`,
          severity: 'nominal',
          title:
            convertedCount > 0 && resMat
              ? `${tagLabel}: ${tgtMat?.formula || 'Target'} → ${resMat.formula}`
              : `${tagLabel} (${tgtMat?.formula || 'Deposited Films'})`,
          detail:
            convertedCount > 0 && resMat
              ? `Converted ${tgtMat?.name || 'target layer'} to ${resMat.name}${tempDesc}${shrinkDesc} across the bevel and shoulder.`
              : `Tagged ${tgtMat?.name || 'exposed films'} as ${tagLabel}${tempDesc}${shrinkDesc} across the bevel and shoulder.`,
          stepIndex: idx,
        });
      }
    } else if ((step.type === 'strip' && step.strip) || step.type === 'liftoff') {
      const stripType =
        step.strip?.stripType ??
        (step.type === 'liftoff' ? 'metal-liftoff' : 'resist-strip');
      const targetMatId = step.strip?.targetMaterialId;
      const stripFront = side === 'front' || side === 'both';
      const stripBack = side === 'back' || side === 'both';
      const isResistSeg = (l: EdgeFilmSegment) =>
        Boolean(l.isResist || isResistMat(getMaterialById(materials, l.materialId)));

      let liftedOverlyingCols = 0;
      let directBevelFilmLeftCols = 0;

      let exposedStrippedCols = 0;
      let buriedUndercutCols = 0;
      let exposedFrontHit = false;
      let exposedBackHit = false;
      let buriedFrontHit = false;
      let buriedBackHit = false;

      if (stripType === 'sacrificial-release' && targetMatId) {
        const isBevelUndercutZone = (distMm: number) => distMm <= 1.4;
        for (const col of cols) {
          if (col.isDicedThrough) continue;
          const d = col.distFromEdgeMm;
          let colExposedHit = false;
          let colBuriedHit = false;

          if (stripFront) {
            // 1. Strip exposed top-most target layers across the entire wafer span
            while (
              col.frontLayers.length > 0 &&
              col.frontLayers[col.frontLayers.length - 1].materialId === targetMatId
            ) {
              col.frontLayers.pop();
              colExposedHit = true;
              exposedFrontHit = true;
            }
            if (col.frontLayers.length === 0) {
              while (
                col.upperSubstrateLayers.length > 0 &&
                col.upperSubstrateLayers[col.upperSubstrateLayers.length - 1].materialId ===
                  targetMatId
              ) {
                col.upperSubstrateLayers.pop();
                colExposedHit = true;
                exposedFrontHit = true;
              }
            }
            if (colExposedHit && !col.frontLayers.some((l) => l.isEdgeBead)) {
              col.hasEdgeBead = false;
            }

            // 2. Buried target layers (capped by another material above) only undercut near the bevel edge
            if (isBevelUndercutZone(d)) {
              const beforeFrontLen = col.frontLayers.length;
              const beforeUpperLen = col.upperSubstrateLayers.length;
              col.frontLayers = col.frontLayers.filter(
                (l) => l.materialId !== targetMatId
              );
              col.upperSubstrateLayers = col.upperSubstrateLayers.filter(
                (l) => l.materialId !== targetMatId
              );
              if (
                col.frontLayers.length < beforeFrontLen ||
                col.upperSubstrateLayers.length < beforeUpperLen
              ) {
                col.hasBevelAttack = true;
                colBuriedHit = true;
                buriedFrontHit = true;
              }
            }
          }

          if (stripBack) {
            // 1. Strip exposed outermost backside target layers across the entire wafer span
            while (
              col.backLayers.length > 0 &&
              col.backLayers[col.backLayers.length - 1].materialId === targetMatId
            ) {
              col.backLayers.pop();
              colExposedHit = true;
              exposedBackHit = true;
            }

            // 2. Buried backside target layers only undercut near the bevel edge
            if (isBevelUndercutZone(d)) {
              const beforeBackLen = col.backLayers.length;
              col.backLayers = col.backLayers.filter(
                (l) => l.materialId !== targetMatId
              );
              if (col.backLayers.length < beforeBackLen) {
                col.hasBackBevelAttack = true;
                colBuriedHit = true;
                buriedBackHit = true;
              }
            }
          }

          if (colExposedHit) exposedStrippedCols += 1;
          if (colBuriedHit) buriedUndercutCols += 1;
        }
      } else {
        for (const col of cols) {
          if (col.isDicedThrough) continue;
          const d = col.distFromEdgeMm;
          if (stripType === 'metal-liftoff') {
            if (stripFront) {
              const firstResistIdx = col.frontLayers.findIndex(isResistSeg);
              if (firstResistIdx >= 0) {
                const liftedNonResistNm = col.frontLayers
                  .slice(firstResistIdx)
                  .filter((l) => !isResistSeg(l))
                  .reduce((acc, l) => acc + l.thicknessNm, 0);
                if (liftedNonResistNm > 2) liftedOverlyingCols += 1;
                // Remove photoresist and all overlying layers resting above the resist
                col.frontLayers = col.frontLayers.slice(0, firstResistIdx);
                col.hasEdgeBead = false;
              }
              if (
                d <= config.bevelWidthMm + 0.15 &&
                col.frontLayers.some((l) => !isResistSeg(l) && getMaterialById(materials, l.materialId).category === 'metal')
              ) {
                directBevelFilmLeftCols += 1;
              }
            }
            if (stripBack) {
              const firstBackResistIdx = col.backLayers.findIndex(isResistSeg);
              if (firstBackResistIdx >= 0) {
                const liftedNonResistNm = col.backLayers
                  .slice(firstBackResistIdx)
                  .filter((l) => !isResistSeg(l))
                  .reduce((acc, l) => acc + l.thicknessNm, 0);
                if (liftedNonResistNm > 2) liftedOverlyingCols += 1;
                col.backLayers = col.backLayers.slice(0, firstBackResistIdx);
              }
            }
          } else if (stripType === 'resist-strip') {
            if (stripFront) {
              col.frontLayers = col.frontLayers.filter((l) => !isResistSeg(l));
              col.hasEdgeBead = false;
            }
            if (stripBack) {
              col.backLayers = col.backLayers.filter((l) => !isResistSeg(l));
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
          severity:
            stripType === 'metal-liftoff' && directBevelFilmLeftCols > 0
              ? 'caution'
              : 'nominal',
          title:
            stripType === 'metal-liftoff'
              ? liftedOverlyingCols > 0
                ? 'Metal Lift-Off Lifted Resist & Overlying Films'
                : 'Metal Lift-Off Perimeter Clean'
              : 'Photoresist & Edge Bead Stripped',
          detail:
            stripType === 'metal-liftoff'
              ? directBevelFilmLeftCols > 0
                ? `Solvent dissolved sacrificial photoresist and lifted off overlying films across coated regions, but metal deposited directly onto bare EBR-cleared bevel silicon remains anchored (${directBevelFilmLeftCols} bevel cols).`
                : 'Solvent dissolved sacrificial photoresist and lifted off overlying layers stacked on top of the resist.'
              : 'Solvent/plasma strip removed residual photoresist and edge bead from the wafer perimeter.',
          stepIndex: idx,
        });
      } else {
        const targetMatName = targetMatId
          ? getMaterialById(materials, targetMatId).name
          : 'target material';
        const formatSides = (f: boolean, b: boolean) =>
          f && b ? 'frontside and backside' : b ? 'backside' : 'frontside';

        if (exposedStrippedCols > 0) {
          stepDiags.push({
            id: `strip_rel_exp_${step.id}`,
            severity: 'nominal',
            title: `Exposed ${targetMatName} Stripped`,
            detail: `Removed exposed ${targetMatName} across the full simulated ${formatSides(
              exposedFrontHit,
              exposedBackHit
            )} wafer span.`,
            stepIndex: idx,
          });
        }
        if (buriedUndercutCols > 0) {
          stepDiags.push({
            id: `strip_rel_${step.id}`,
            severity: 'caution',
            title: 'Sacrificial Release Bevel Undercut',
            detail: `Etchant penetrated buried ${targetMatName} from the ${formatSides(
              buriedFrontHit,
              buriedBackHit
            )} bevel edge (~1.4 mm lateral edge undercut), potentially loosening top edge films.`,
            zoneMm: [0, 1.4],
            stepIndex: idx,
          });
        }
        if (exposedStrippedCols === 0 && buriedUndercutCols === 0) {
          stepDiags.push({
            id: `strip_rel_none_${step.id}`,
            severity: 'nominal',
            title: `No ${targetMatName} Removed`,
            detail: `No ${targetMatName} layer was found on the selected ${formatSides(
              stripFront,
              stripBack
            )} within the simulated span.`,
            stepIndex: idx,
          });
        }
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
      const frontOffsetSimToPhysNm = lowerSubThickNm + coreSubThickNm - halfWaferUm * 1000;
      const backOffsetSimToPhysNm = lowerSubThickNm + halfWaferUm * 1000;

      const getColFrontSimZ = (c: WaferEdgeColumn): number =>
        frontOffsetSimToPhysNm + getColFrontPhysNm(c);
      const getColBackSimZ = (c: WaferEdgeColumn): number =>
        backOffsetSimToPhysNm + getColBackPhysNm(c);

      const activeCols = cols.filter((c) => !c.isDicedThrough);
      const flatCols = activeCols.filter((c) => c.distFromEdgeMm >= config.bevelWidthMm);
      const refScanCols = flatCols.length > 0 ? flatCols : activeCols;
      const interiorCol = refScanCols[0] ?? cols[0];
      const requestedDepthNm = Math.max(0, cmpCfg.depth ?? step.thickness ?? 300);

      // Determine stop-layer target plane in 2D simulation coordinates when mode === 'stop-on-layer'
      let highestFrontStopSimZ = -Infinity;
      let lowestBackStopSimZ = Infinity;
      if (mode === 'stop-on-layer' && cmpCfg.stopMaterialId) {
        const scanForStop = (targetList: WaferEdgeColumn[]) => {
          for (const c of targetList) {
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
              zFront += (seg.airGapBelowNm || 0) + seg.thicknessNm;
              if (seg.materialId === cmpCfg.stopMaterialId) {
                highestFrontStopSimZ = Math.max(highestFrontStopSimZ, zFront);
              }
            }

            let zBack = lowerSubThickNm + (c.subBotUm - c.baseBotUm) * 1000;
            if (baseSubLayer.materialId === cmpCfg.stopMaterialId) {
              lowestBackStopSimZ = Math.min(lowestBackStopSimZ, zBack);
            }
            for (const seg of c.backLayers) {
              zBack -= (seg.airGapBelowNm || 0) + seg.thicknessNm;
              if (seg.materialId === cmpCfg.stopMaterialId) {
                lowestBackStopSimZ = Math.min(lowestBackStopSimZ, zBack);
              }
            }
          }
        };
        scanForStop(refScanCols);
        if (highestFrontStopSimZ === -Infinity || lowestBackStopSimZ === Infinity) {
          scanForStop(activeCols);
        }
      }

      const flatMaxFrontSimZ =
        refScanCols.length > 0
          ? Math.max(...refScanCols.map(getColFrontSimZ))
          : interiorCol
          ? getColFrontSimZ(interiorCol)
          : 0;
      const flatMinBackSimZ =
        refScanCols.length > 0
          ? Math.min(...refScanCols.map(getColBackSimZ))
          : interiorCol
          ? getColBackSimZ(interiorCol)
          : 0;

      const frontTargetPlaneSimZ =
        mode === 'target-height' && cmpCfg.targetHeight !== undefined
          ? cmpCfg.targetHeight
          : mode === 'stop-on-layer'
          ? highestFrontStopSimZ > -Infinity
            ? highestFrontStopSimZ
            : flatMaxFrontSimZ - 200
          : flatMaxFrontSimZ - requestedDepthNm;

      const backTargetPlaneSimZ =
        mode === 'target-height' && cmpCfg.targetHeight !== undefined
          ? cmpCfg.targetHeight
          : mode === 'stop-on-layer'
          ? lowestBackStopSimZ < Infinity
            ? lowestBackStopSimZ
            : flatMinBackSimZ + 200
          : flatMinBackSimZ + requestedDepthNm;

      const frontStopPhysNm = frontTargetPlaneSimZ - frontOffsetSimToPhysNm;
      const backStopPhysNm = backTargetPlaneSimZ - backOffsetSimToPhysNm;

      const rollZone = Math.max(0.25, 1.6 - config.bevelWidthMm);
      let maxRemovedFrontNm = 0;
      let maxRemovedBackNm = 0;
      let interiorRemovedFrontNm = 0;
      let interiorRemovedBackNm = 0;
      let bevelRemovedFrontNm = 0;
      let bevelRemovedBackNm = 0;
      let hitStopFront = false;
      let hitStopBack = false;

      for (let ci = 0; ci < cols.length; ci++) {
        const col = cols[ci];
        if (col.isDicedThrough) continue;
        const d = col.distFromEdgeMm;
        const onBevel = d < config.bevelWidthMm;

        // Soft-pad CMP/polish has slight edge roll-off on outer flat shoulder (bevelWidth..1.6 mm);
        // any material (including on the bevel zone) sitting higher than the stop plane is trimmed down to it.
        const rollOffBoost =
          operation === 'grind' || onBevel
            ? 1.0
            : d < 1.6
            ? 1 + 0.22 * Math.max(0, 1 - (d - config.bevelWidthMm) / rollZone)
            : 1.0;

        if (polishFront) {
          const colFrontPhysNm = getColFrontPhysNm(col);
          const excessAboveStop = Math.max(0, colFrontPhysNm - frontStopPhysNm);
          let rem = onBevel ? excessAboveStop : excessAboveStop * rollOffBoost;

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
              if (seg.thicknessNm <= 0.5 && seg.airGapBelowNm && seg.airGapBelowNm > 0 && rem > 0.5) {
                const gapCross = Math.min(seg.airGapBelowNm, rem);
                seg.airGapBelowNm -= gapCross;
                if (seg.macroAirGapBelowNm !== undefined) {
                  seg.macroAirGapBelowNm = Math.min(seg.airGapBelowNm, seg.macroAirGapBelowNm);
                }
                rem -= gapCross;
              }
            }
            col.frontLayers = col.frontLayers.filter((l) => l.thicknessNm > (l.isMacroWaferCore ? 0.01 : 0.5));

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
            if (onBevel) bevelRemovedFrontNm = Math.max(bevelRemovedFrontNm, removedHere);
            if (ci === 0) interiorRemovedFrontNm = removedHere;
          }
        }

        if (polishBack) {
          const colBackPhysNm = getColBackPhysNm(col);
          const excessPastStop = Math.max(0, backStopPhysNm - colBackPhysNm);
          let rem = onBevel ? excessPastStop : excessPastStop * rollOffBoost;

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
              if (seg.thicknessNm <= 0.5 && seg.airGapBelowNm && seg.airGapBelowNm > 0 && rem > 0.5) {
                const gapCross = Math.min(seg.airGapBelowNm, rem);
                seg.airGapBelowNm -= gapCross;
                if (seg.macroAirGapBelowNm !== undefined) {
                  seg.macroAirGapBelowNm = Math.min(seg.airGapBelowNm, seg.macroAirGapBelowNm);
                }
                rem -= gapCross;
              }
            }
            col.backLayers = col.backLayers.filter((l) => l.thicknessNm > (l.isMacroWaferCore ? 0.01 : 0.5));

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
            if (onBevel) bevelRemovedBackNm = Math.max(bevelRemovedBackNm, removedHere);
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
      const bevelRemovedPeakNm = Math.max(bevelRemovedFrontNm, bevelRemovedBackNm);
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
            : bevelRemovedPeakNm > 5
            ? `${opLabel} · Trimmed Bevel Above Stop (${removedSummary} removed)`
            : `${opLabel} · Edge Roll-Off & Bevel Step (${removedSummary} removed)`,
        detail:
          operation === 'grind'
            ? `${modeDesc} on ${sideDesc}; grinding wheel removed ${removedSummary} across the wafer shoulder${bevelRemovedPeakNm > 5 ? ` and leveled ${fmtNm(bevelRemovedPeakNm)} extending above the stop height on the bevel.` : '.'}`
            : `${modeDesc} on ${sideDesc}; polishing pad removed ${removedSummary} across the flat die field with ~22% edge roll-off near ${config.bevelWidthMm.toFixed(2)}–1.60 mm${bevelRemovedPeakNm > 5 ? ` and removed up to ${fmtNm(bevelRemovedPeakNm)} from bevel features protruding above the stop plane.` : ' while recessed bevel slopes remained below the pad plane.'}`,
        zoneMm: [0, 1.6],
        stepIndex: idx,
      });
    } else if (step.type === 'bonding' && step.bonding) {
      const bonding = step.bonding;
      const targetSide: 'front' | 'back' = side === 'back' ? 'back' : 'front';
      const incomingFace: 'front' | 'back' = bonding.incomingFace ?? 'front';
      const activeCols = cols.filter((c) => !c.isDicedThrough);
      const flatCols = activeCols.filter((c) => c.distFromEdgeMm >= config.bevelWidthMm);
      const bondRefCols = flatCols.length > 0 ? flatCols : activeCols;

      const bondContactPhysNm =
        bondRefCols.length > 0
          ? targetSide === 'back'
            ? Math.min(...bondRefCols.map((c) => getColBackPhysNm(c)))
            : Math.max(...bondRefCols.map((c) => getColFrontPhysNm(c)))
          : 0;
      const bondContactMacroNm =
        bondRefCols.length > 0
          ? targetSide === 'back'
            ? Math.min(...bondRefCols.map((c) => getColBackMacroPhysNm(c)))
            : Math.max(...bondRefCols.map((c) => getColFrontMacroPhysNm(c)))
          : 0;

      const ifaceEnabled = Boolean(
        bonding.interfaceLayer?.enabled &&
          bonding.interfaceLayer.materialId &&
          bonding.interfaceLayer.thickness > 0
      );
      const ifaceMatId = bonding.interfaceLayer?.materialId || 'mat_sio2';
      const ifaceThickNm = ifaceEnabled
        ? Math.max(10, bonding.interfaceLayer!.thickness)
        : 0;
      const adhesiveConformNm =
        bonding.bondingMethod === 'adhesive' && ifaceEnabled
          ? ifaceThickNm * 0.65
          : 0;

      let voidMaxMm = 0;
      let bondedTotalNominalNm = ifaceThickNm;
      let bondedDescLabel = 'Custom Stack';

      let resolvedEdgeFlowB: ProcessFlow | null = null;
      let resolvedEdgeLabelB = 'Imported Wafer';
      let nextProjectContextForB = projectContext;

      if (
        bonding.sourceType === 'imported-flow' &&
        bonding.importedFlow &&
        recursionDepth < 3
      ) {
        resolvedEdgeFlowB = resolveFlowParameters(bonding.importedFlow);
        resolvedEdgeLabelB =
          bonding.importedFlowTitle ||
          bonding.importedFlow.title ||
          'Imported Wafer';
      } else if (
        bonding.sourceType === 'project-substrate' &&
        bonding.sourceSubstrateId &&
        projectContext &&
        recursionDepth < 3
      ) {
        const targetSub = projectContext.substratesById?.[bonding.sourceSubstrateId];
        const visiting =
          projectContext.visitingSubstrateIds ||
          (projectContext.activeSubstrateId ? [projectContext.activeSubstrateId] : []);
        if (targetSub && !visiting.includes(bonding.sourceSubstrateId)) {
          resolvedEdgeFlowB = resolveFlowParameters(
            sliceFlowUpToStepId(targetSub.flow, bonding.sourceUpToStepId)
          );
          resolvedEdgeLabelB = targetSub.name || targetSub.flow.title || 'Project Wafer';
          nextProjectContextForB = {
            ...projectContext,
            activeSubstrateId: bonding.sourceSubstrateId,
            visitingSubstrateIds: [...visiting, bonding.sourceSubstrateId],
          };
        }
      }

      if (resolvedEdgeFlowB && recursionDepth < 3) {
        const importedEdgeRaw = resolvedEdgeFlowB.waferEdge;
        const simB = simulateWaferEdgeInternal(
          resolvedEdgeFlowB,
          {
            diameterMm: importedEdgeRaw?.diameterMm ?? config.diameterMm,
            bevelProfile: importedEdgeRaw?.bevelProfile ?? config.bevelProfile,
            bevelWidthMm: importedEdgeRaw?.bevelWidthMm ?? config.bevelWidthMm,
            viewSpanMm: config.viewSpanMm,
            waferThicknessUm: importedEdgeRaw?.waferThicknessUm,
            matchSubstrateThickness: importedEdgeRaw?.matchSubstrateThickness,
            coreLayerId: importedEdgeRaw?.coreLayerId,
          },
          recursionDepth + 1,
          nextProjectContextForB
        );
        const snapB = simB.snapshots[simB.snapshots.length - 1];
        const colsB = snapB?.columns ?? [];
        const flatBCols = colsB.filter(
          (c) => !c.isDicedThrough && c.distFromEdgeMm >= simB.config.bevelWidthMm
        );
        const bRefCols = flatBCols.length > 0 ? flatBCols : colsB;

        const bMatingFlatPhysNm =
          bRefCols.length > 0
            ? incomingFace === 'front'
              ? Math.max(...bRefCols.map((c) => getColFrontPhysNm(c)))
              : Math.min(...bRefCols.map((c) => getColBackPhysNm(c)))
            : 0;
        const bMatingFlatMacroNm =
          bRefCols.length > 0
            ? incomingFace === 'front'
              ? Math.max(...bRefCols.map((c) => getColFrontMacroPhysNm(c)))
              : Math.min(...bRefCols.map((c) => getColBackMacroPhysNm(c)))
            : 0;

        const bCoreFlatTopNm =
          bRefCols.length > 0
            ? Math.max(...bRefCols.map((c) => c.subTopUm * 1000))
            : 0;
        const bCoreFlatBotNm =
          bRefCols.length > 0
            ? Math.min(...bRefCols.map((c) => c.subBotUm * 1000))
            : 0;
        const bCoreFlatThickNm = Math.max(0, bCoreFlatTopNm - bCoreFlatBotNm);
        const isRigidBondedB = simB.nominalWaferThicknessUm >= 20;

        bondedTotalNominalNm += simB.nominalWaferThicknessUm * 1000;
        bondedDescLabel = resolvedEdgeLabelB;

        for (let ci = 0; ci < cols.length; ci++) {
          const colA = cols[ci];
          const colB = colsB[ci];
          if (colA.isDicedThrough || !colB || colB.isDicedThrough) continue;

          const gapANm =
            targetSide === 'back'
              ? Math.max(0, getColBackPhysNm(colA) - bondContactPhysNm)
              : Math.max(0, bondContactPhysNm - getColFrontPhysNm(colA));
          const macroGapANm =
            targetSide === 'back'
              ? Math.max(0, Math.min(gapANm, getColBackMacroPhysNm(colA) - bondContactMacroNm))
              : Math.max(0, Math.min(gapANm, bondContactMacroNm - getColFrontMacroPhysNm(colA)));

          const bMatingPhysNm =
            incomingFace === 'front'
              ? getColFrontPhysNm(colB)
              : getColBackPhysNm(colB);
          const bMatingMacroNm =
            incomingFace === 'front'
              ? getColFrontMacroPhysNm(colB)
              : getColBackMacroPhysNm(colB);
          const gapBNm =
            incomingFace === 'front'
              ? Math.max(0, bMatingFlatPhysNm - bMatingPhysNm)
              : Math.max(0, bMatingPhysNm - bMatingFlatPhysNm);
          const macroGapBNm =
            incomingFace === 'front'
              ? Math.max(0, Math.min(gapBNm, bMatingFlatMacroNm - bMatingMacroNm))
              : Math.max(0, Math.min(gapBNm, bMatingMacroNm - bMatingFlatMacroNm));

          const rawGapNm = gapANm + gapBNm;
          const rawMacroGapNm = macroGapANm + macroGapBNm;
          const rawMicroGapNm = Math.max(0, rawGapNm - rawMacroGapNm);
          // Rigid macro wafers do not sag into bevel/trench cavities; adhesive cushions thin pockets only for metrics & flexible foils
          const finalMicroGapNm = isRigidBondedB
            ? rawMicroGapNm
            : Math.max(0, rawMicroGapNm - adhesiveConformNm);
          const remConform = isRigidBondedB
            ? 0
            : Math.max(0, adhesiveConformNm - rawMicroGapNm);
          const finalMacroGapNm = Math.max(0, rawMacroGapNm - remConform);
          const voidGapNm = finalMicroGapNm + finalMacroGapNm;
          if (Math.max(0, voidGapNm - (isRigidBondedB ? adhesiveConformNm : 0)) > 20) {
            voidMaxMm = Math.max(voidMaxMm, colA.distFromEdgeMm);
          }

          // Order wafer B layers from bottom to top, keeping the bevel apex point (0.05 nm tip) so bevel geometry closes cleanly.
          // Reverse colB.backLayers while shifting airGapBelowNm onto the upward-facing side inside the bottom-to-top stack.
          const bBackRev = [...colB.backLayers].reverse();
          const bBackBottomToTop: EdgeFilmSegment[] = [];
          let pendingBackGapNm = 0;
          let pendingBackMacroGapNm = 0;
          for (const orig of bBackRev) {
            bBackBottomToTop.push({
              ...orig,
              airGapBelowNm: pendingBackGapNm > 0 ? pendingBackGapNm : undefined,
              macroAirGapBelowNm:
                pendingBackMacroGapNm > 0 ? pendingBackMacroGapNm : undefined,
              bondedGroupStepId: orig.bondedGroupStepId || step.id,
              bondedSubRole:
                orig.bondedSubRole ??
                (incomingFace === 'front' ? 'outer' : 'mating'),
            });
            pendingBackGapNm = orig.airGapBelowNm || 0;
            pendingBackMacroGapNm = orig.macroAirGapBelowNm || 0;
          }

          const bCoreThickNm = Math.max(0, (colB.subTopUm - colB.subBotUm) * 1000);
          const includeCoreApex =
            bCoreThickNm > 0.2 ||
            (colB.distFromEdgeMm <= 0.002 && colB.bevelNormZ <= 0.05);
          const bCoreRecessNm =
            incomingFace === 'front'
              ? Math.max(0, bCoreFlatTopNm - colB.subTopUm * 1000)
              : Math.max(0, colB.subBotUm * 1000 - bCoreFlatBotNm);

          const bCoreSegs: EdgeFilmSegment[] = includeCoreApex
            ? [
                {
                  materialId: simB.baseSubMaterialId,
                  thicknessNm: Math.max(0.05, bCoreThickNm),
                  airGapBelowNm: pendingBackGapNm > 0 ? pendingBackGapNm : undefined,
                  macroAirGapBelowNm:
                    pendingBackMacroGapNm > 0 ? pendingBackMacroGapNm : undefined,
                  stepId: step.id,
                  isMacroWaferCore: isRigidBondedB,
                  bondedGroupStepId: step.id,
                  bondedSubRole: 'core',
                  bondedCoreRecessNm: bCoreRecessNm,
                },
              ]
            : [];

          const bUpperAndFront: EdgeFilmSegment[] = [
            ...colB.upperSubstrateLayers.map((l) => ({
              ...l,
              bondedGroupStepId: l.bondedGroupStepId || step.id,
              bondedSubRole:
                l.bondedSubRole ??
                (incomingFace === 'front' ? 'mating' : 'outer'),
            })),
            ...colB.frontLayers.map((l) => ({
              ...l,
              bondedGroupStepId: l.bondedGroupStepId || step.id,
              bondedSubRole:
                l.bondedSubRole ??
                (incomingFace === 'front' ? 'mating' : 'outer'),
            })),
          ];
          if (!includeCoreApex && pendingBackGapNm > 0 && bUpperAndFront.length > 0) {
            bUpperAndFront[0] = {
              ...bUpperAndFront[0],
              airGapBelowNm:
                (bUpperAndFront[0].airGapBelowNm || 0) + pendingBackGapNm,
              macroAirGapBelowNm:
                pendingBackMacroGapNm > 0
                  ? (bUpperAndFront[0].macroAirGapBelowNm || 0) +
                    pendingBackMacroGapNm
                  : bUpperAndFront[0].macroAirGapBelowNm,
            };
          }

          const bBottomToTop: EdgeFilmSegment[] = [
            ...bBackBottomToTop,
            ...bCoreSegs,
            ...bUpperAndFront,
          ];

          let orientedB: EdgeFilmSegment[];
          if (incomingFace === 'front') {
            orientedB = [...bBottomToTop].reverse().map((l) => {
              const isNestedGroup =
                l.bondedGroupStepId && l.bondedGroupStepId !== step.id;
              return {
                ...l,
                airGapBelowNm: undefined,
                macroAirGapBelowNm: undefined,
                bondedSubRole: isNestedGroup
                  ? l.bondedSubRole === 'mating'
                    ? 'outer'
                    : l.bondedSubRole === 'outer'
                    ? 'mating'
                    : l.bondedSubRole
                  : l.bondedSubRole,
                bondedCoreRecessNm:
                  isNestedGroup && l.bondedSubRole === 'core'
                    ? Math.max(
                        0,
                        bCoreFlatThickNm -
                          l.thicknessNm -
                          (l.bondedCoreRecessNm || 0)
                      )
                    : l.bondedCoreRecessNm,
              };
            });
            const m = bBottomToTop.length;
            for (let bi = 1; bi < m; bi++) {
              const g = bBottomToTop[bi].airGapBelowNm || 0;
              const mg = bBottomToTop[bi].macroAirGapBelowNm || 0;
              if (g > 0 && m - bi < m) {
                orientedB[m - bi] = {
                  ...orientedB[m - bi],
                  airGapBelowNm: (orientedB[m - bi].airGapBelowNm || 0) + g,
                  macroAirGapBelowNm:
                    mg > 0
                      ? (orientedB[m - bi].macroAirGapBelowNm || 0) + mg
                      : orientedB[m - bi].macroAirGapBelowNm,
                };
              }
            }
          } else {
            orientedB = bBottomToTop;
          }

          const additions: EdgeFilmSegment[] = [];
          if (ifaceEnabled) {
            additions.push({
              materialId: ifaceMatId,
              thicknessNm: ifaceThickNm,
              stepId: step.id,
              bondedGroupStepId: step.id,
              bondedSubRole: 'mating',
            });
          }
          for (const seg of orientedB) {
            additions.push({
              ...seg,
              stepId: seg.stepId || step.id,
            });
          }
          if (additions.length > 0 && voidGapNm > 10) {
            additions[0] = {
              ...additions[0],
              airGapBelowNm: (additions[0].airGapBelowNm || 0) + voidGapNm,
              macroAirGapBelowNm:
                finalMacroGapNm > 0
                  ? (additions[0].macroAirGapBelowNm || 0) + finalMacroGapNm
                  : additions[0].macroAirGapBelowNm,
            };
          }

          if (targetSide === 'back') {
            colA.backLayers.push(...additions);
          } else {
            colA.frontLayers.push(...additions);
            colA.hasEdgeBead = false;
          }
        }
      } else {
        // Custom substrate bonding with bevel taper & macro thickness mapping for substrate wafers
        const rawCustom = (bonding.customLayers ?? []).filter(
          (l) => (l.thickness || 0) > 0
        );
        const customCoreRawIdx = resolveWaferCoreLayerIndex(rawCustom, materials);
        const coreCandidate = rawCustom[customCoreRawIdx];
        const coreCandidateMat = coreCandidate
          ? getMaterialById(materials, coreCandidate.materialId)
          : undefined;
        const maxRawCustomNm = rawCustom.reduce(
          (m, l) => Math.max(m, l.thickness || 0),
          0
        );
        const hasMacroCustomWafer =
          maxRawCustomNm >= 20000 ||
          Boolean(
            coreCandidate &&
              coreCandidateMat &&
              (coreCandidateMat.category === 'substrate' ||
                /\b(bulk|wafer|handle|substrate|quartz|sapphire|glass)\b/i.test(
                  `${coreCandidate.name || ''} ${coreCandidateMat.name}`
                ))
          );

        const resolvedCustom = rawCustom.map((l, idx) => {
          const isExplicitMacro = l.thickness >= 20000;
          const isPromotedMicroCore =
            !isExplicitMacro &&
            hasMacroCustomWafer &&
            idx === customCoreRawIdx &&
            l.thickness < 15000;
          const physicalThickNm = isPromotedMicroCore
            ? diameterDefaultThicknessUm * 1000
            : l.thickness;
          return {
            ...l,
            physicalThickNm,
            isMacroCore:
              isExplicitMacro ||
              isPromotedMicroCore ||
              (hasMacroCustomWafer && getMaterialById(materials, l.materialId).category === 'substrate'),
          };
        });

        const orderedCustom =
          incomingFace === 'front' ? [...resolvedCustom].reverse() : [...resolvedCustom];
        const firstCustomCoreIdx = orderedCustom.findIndex((l) => l.isMacroCore);
        const customMacroSumNm = orderedCustom.reduce(
          (a, l) => a + (l.isMacroCore ? l.physicalThickNm : 0),
          0
        );
        const customMatingFilmBeforeCoreNm = orderedCustom.reduce(
          (a, l, idx) =>
            a +
            (!l.isMacroCore && (firstCustomCoreIdx < 0 || idx < firstCustomCoreIdx)
              ? l.physicalThickNm
              : 0),
          0
        );
        const customTotalPhysNm = orderedCustom.reduce(
          (a, l) => a + l.physicalThickNm,
          0
        );
        const customBevelRefUm = Math.max(
          1,
          (customMacroSumNm > 0 ? customMacroSumNm : customTotalPhysNm) / 1000
        );
        bondedTotalNominalNm += customTotalPhysNm;
        bondedDescLabel = `${orderedCustom.length || 1}-Layer Custom Substrate`;

        for (let ci = 0; ci < cols.length; ci++) {
          const colA = cols[ci];
          if (colA.isDicedThrough) continue;

          const gapANm =
            targetSide === 'back'
              ? Math.max(0, getColBackPhysNm(colA) - bondContactPhysNm)
              : Math.max(0, bondContactPhysNm - getColFrontPhysNm(colA));
          const macroGapANm =
            targetSide === 'back'
              ? Math.max(0, Math.min(gapANm, getColBackMacroPhysNm(colA) - bondContactMacroNm))
              : Math.max(0, Math.min(gapANm, bondContactMacroNm - getColFrontMacroPhysNm(colA)));

          const customBevel = hasMacroCustomWafer
            ? computeBevelProfile(
                colA.distFromEdgeMm,
                config.bevelWidthMm,
                config.bevelProfile,
                customBevelRefUm
              )
            : { normZ: 1, slopeCos: 1 };

          // Symmetric opposing bevel drop for custom wafer substrates
          const customMacroDropNm = hasMacroCustomWafer
            ? (1 - customBevel.normZ) * (customMacroSumNm * 0.5)
            : 0;
          const customFilmDropNm =
            hasMacroCustomWafer && customBevel.normZ < 0.15
              ? customMatingFilmBeforeCoreNm * (1 - customBevel.normZ / 0.15)
              : 0;

          const rawGapNm = gapANm + customMacroDropNm + customFilmDropNm;
          const rawMacroGapNm = macroGapANm + customMacroDropNm;
          const rawMicroGapNm = Math.max(0, rawGapNm - rawMacroGapNm);
          const finalMicroGapNm = hasMacroCustomWafer
            ? rawMicroGapNm
            : Math.max(0, rawMicroGapNm - adhesiveConformNm);
          const remConform = hasMacroCustomWafer
            ? 0
            : Math.max(0, adhesiveConformNm - rawMicroGapNm);
          const finalMacroGapNm = Math.max(0, rawMacroGapNm - remConform);
          const voidGapNm = finalMicroGapNm + finalMacroGapNm;
          if (Math.max(0, voidGapNm - (hasMacroCustomWafer ? adhesiveConformNm : 0)) > 20) {
            voidMaxMm = Math.max(voidMaxMm, colA.distFromEdgeMm);
          }

          const additions: EdgeFilmSegment[] = [];
          if (ifaceEnabled) {
            additions.push({
              materialId: ifaceMatId,
              thicknessNm: ifaceThickNm,
              stepId: step.id,
              bondedGroupStepId: step.id,
              bondedSubRole: 'mating',
            });
          }
          for (let li = 0; li < orderedCustom.length; li++) {
            const l = orderedCustom[li];
            const role: 'mating' | 'core' | 'outer' = l.isMacroCore
              ? 'core'
              : firstCustomCoreIdx >= 0 && li < firstCustomCoreIdx
              ? 'mating'
              : 'outer';
            if (hasMacroCustomWafer) {
              const tNm = l.isMacroCore
                ? Math.max(0.05, l.physicalThickNm * customBevel.normZ)
                : l.physicalThickNm * Math.min(1, customBevel.normZ / 0.15);
              if (tNm > 0.04 || l.isMacroCore) {
                additions.push({
                  materialId: l.materialId,
                  thicknessNm: tNm,
                  stepId: step.id,
                  isMacroWaferCore: l.isMacroCore,
                  bondedGroupStepId: step.id,
                  bondedSubRole: role,
                  bondedCoreRecessNm: l.isMacroCore ? customMacroDropNm : undefined,
                });
              }
            } else {
              additions.push({
                materialId: l.materialId,
                thicknessNm: l.physicalThickNm,
                stepId: step.id,
                isMacroWaferCore: false,
                bondedGroupStepId: step.id,
                bondedSubRole: role,
              });
            }
          }
          if (additions.length > 0 && voidGapNm > 10) {
            additions[0] = {
              ...additions[0],
              airGapBelowNm: (additions[0].airGapBelowNm || 0) + voidGapNm,
              macroAirGapBelowNm:
                finalMacroGapNm > 0
                  ? (additions[0].macroAirGapBelowNm || 0) + finalMacroGapNm
                  : additions[0].macroAirGapBelowNm,
            };
          }

          if (targetSide === 'back') {
            colA.backLayers.push(...additions);
          } else {
            colA.frontLayers.push(...additions);
            colA.hasEdgeBead = false;
          }
        }
      }

      const bondedLabel =
        bondedTotalNominalNm >= 1000
          ? `${+(bondedTotalNominalNm / 1000).toFixed(1)} µm`
          : `${Math.round(bondedTotalNominalNm)} nm`;
      const voidReportMm = Math.max(config.bevelWidthMm, voidMaxMm);
      stepDiags.push({
        id: `bond_${step.id}`,
        severity: voidReportMm > 0.15 ? 'caution' : 'nominal',
        title: `${bonding.bondingMethod[0].toUpperCase() + bonding.bondingMethod.slice(1)} Bond (${bondedDescLabel}, ${bondedLabel}) · Edge Void ~${voidReportMm.toFixed(2)} mm`,
        detail: `${bondedDescLabel} (${incomingFace}-face mating onto wafer ${targetSide}) bonded with ${ifaceEnabled ? `${getMaterialById(materials, ifaceMatId).formula} interface (${Math.round(ifaceThickNm)} nm)` : 'direct bond'}. Opposing bevel taper leaves an unbonded perimeter gap out to ~${voidReportMm.toFixed(2)} mm (edge-trim recommended prior to thinned grinding).`,
        zoneMm: [0, Math.max(config.bevelWidthMm, voidReportMm)],
        stepIndex: idx,
      });
    } else if (step.type === 'dicing' && step.dicing) {
      const dice = step.dicing;
      const cutFromBack = side === 'back';
      const kerfNm = Math.max(1000, dice.kerfWidth || 40000);
      const sidewallAngle = Math.max(30, Math.min(90, dice.sidewallAngle ?? 90));
      const substrateSpanNm = Math.max(1000, flow.substrateWidth || 10000);

      // Map cross-section dicing streets onto the radial shoulder [0.45 mm .. viewSpan - bevelWidth - 0.35 mm]
      const minStreetXMm = 0.45;
      const maxStreetXMm = Math.max(
        minStreetXMm + 0.4,
        config.viewSpanMm - config.bevelWidthMm - 0.35
      );
      const streetXPositionsMm =
        dice.streets && dice.streets.length > 0
          ? dice.streets.map((s) => {
              const u = Math.max(0, Math.min(1, s.xCenter / substrateSpanNm));
              return minStreetXMm + u * (maxStreetXMm - minStreetXMm);
            })
          : [maxStreetXMm - 0.55];

      const halfKerfMm = Math.max(dxMm * 0.9, Math.min(0.42, kerfNm / 2e6));
      let partialCutCols = 0;
      let throughCutCols = 0;
      let tapeBridgedCols = 0;
      let unsupportedThroughCut = false;

      for (const col of cols) {
        if (col.isDicedThrough) continue;
        let minDistMm = Infinity;
        for (const sx of streetXPositionsMm) {
          minDistMm = Math.min(minDistMm, Math.abs(col.xMm - sx));
        }
        if (minDistMm > halfKerfMm) continue;

        const normDist = minDistMm / Math.max(1e-6, halfKerfMm);
        const taperFrac =
          sidewallAngle < 89.5
            ? Math.max(
                0.18,
                1 - Math.pow(normDist, 1.4) * Math.min(0.75, (90 - sidewallAngle) / 45)
              )
            : 1.0;

        if (dice.cutMode === 'partial-depth') {
          let rem = Math.max(50, (dice.cutDepth ?? 50000) * taperFrac);
          if (cutFromBack) {
            for (let i = col.backLayers.length - 1; i >= 0 && rem > 0.5; i--) {
              const seg = col.backLayers[i];
              const cut = Math.min(seg.thicknessNm, rem);
              seg.thicknessNm -= cut;
              rem -= cut;
              if (seg.thicknessNm <= 0.5 && seg.airGapBelowNm && seg.airGapBelowNm > 0 && rem > 0.5) {
                const g = Math.min(seg.airGapBelowNm, rem);
                seg.airGapBelowNm -= g;
                rem -= g;
              }
            }
            col.backLayers = col.backLayers.filter((l) => l.thicknessNm > 0.5);
            if (rem > 0.5) {
              const availCore = Math.max(0, (col.subTopUm - col.subBotUm) * 1000 - 50);
              const coreCut = Math.min(availCore, rem);
              col.subBotUm += coreCut / 1000;
              col.subEtchedBotNm += coreCut;
              col.subEtchedNm += coreCut;
            }
          } else {
            for (let i = col.frontLayers.length - 1; i >= 0 && rem > 0.5; i--) {
              const seg = col.frontLayers[i];
              const cut = Math.min(seg.thicknessNm, rem);
              seg.thicknessNm -= cut;
              rem -= cut;
              if (seg.thicknessNm <= 0.5 && seg.airGapBelowNm && seg.airGapBelowNm > 0 && rem > 0.5) {
                const g = Math.min(seg.airGapBelowNm, rem);
                seg.airGapBelowNm -= g;
                rem -= g;
              }
            }
            col.frontLayers = col.frontLayers.filter((l) => l.thicknessNm > 0.5);
            for (let i = col.upperSubstrateLayers.length - 1; i >= 0 && rem > 0.5; i--) {
              const seg = col.upperSubstrateLayers[i];
              const cut = Math.min(seg.thicknessNm, rem);
              seg.thicknessNm -= cut;
              rem -= cut;
            }
            col.upperSubstrateLayers = col.upperSubstrateLayers.filter(
              (l) => l.thicknessNm > 0.5
            );
            if (rem > 0.5) {
              const availCore = Math.max(0, (col.subTopUm - col.subBotUm) * 1000 - 50);
              const coreCut = Math.min(availCore, rem);
              col.subTopUm -= coreCut / 1000;
              col.subEtchedTopNm += coreCut;
              col.subEtchedNm += coreCut;
            }
          }
          partialCutCols += 1;
        } else {
          // Through-wafer dicing kerf
          const oppLayers = cutFromBack ? col.frontLayers : col.backLayers;
          const tapeIdx = oppLayers.findIndex((l) => CARRIER_TAPE_IDS.has(l.materialId));
          col.upperSubstrateLayers = [];

          if (cutFromBack) {
            col.backLayers = [];
            col.subBotUm = col.subTopUm;
            if (tapeIdx >= 0) {
              const preservedTape = oppLayers
                .filter((l) => CARRIER_TAPE_IDS.has(l.materialId))
                .map((t) => ({ ...t }));
              let overcutRem = Math.max(0, (dice.tapeOvercut ?? 12000) * taperFrac);
              for (let i = 0; i < preservedTape.length && overcutRem > 0; i++) {
                const cap = preservedTape[i].thicknessNm * 0.7;
                const cut = Math.min(cap, overcutRem);
                preservedTape[i].thicknessNm -= cut;
                overcutRem -= cut;
              }
              col.frontLayers = preservedTape.filter((l) => l.thicknessNm > 5);
              tapeBridgedCols += 1;
            } else {
              col.frontLayers = [];
              col.isDicedThrough = true;
              unsupportedThroughCut = true;
            }
          } else {
            col.frontLayers = [];
            col.subTopUm = col.subBotUm;
            if (tapeIdx >= 0) {
              const preservedTape = oppLayers
                .filter((l) => CARRIER_TAPE_IDS.has(l.materialId))
                .map((t) => ({ ...t }));
              let overcutRem = Math.max(0, (dice.tapeOvercut ?? 12000) * taperFrac);
              for (let i = 0; i < preservedTape.length && overcutRem > 0; i++) {
                const cap = preservedTape[i].thicknessNm * 0.7;
                const cut = Math.min(cap, overcutRem);
                preservedTape[i].thicknessNm -= cut;
                overcutRem -= cut;
              }
              col.backLayers = preservedTape.filter((l) => l.thicknessNm > 5);
              tapeBridgedCols += 1;
            } else {
              col.backLayers = [];
              col.isDicedThrough = true;
              unsupportedThroughCut = true;
            }
          }
          throughCutCols += 1;
        }
      }

      const methodLabel =
        dice.method === 'blade'
          ? 'Diamond Blade'
          : dice.method === 'laser-ablation'
          ? 'Laser Ablation'
          : dice.method === 'stealth'
          ? 'Stealth Dicing'
          : 'Plasma Dicing';
      const kerfUm = +(kerfNm / 1000).toFixed(1);
      stepDiags.push({
        id: `dicing_${step.id}`,
        severity: unsupportedThroughCut ? 'critical' : 'nominal',
        title:
          dice.cutMode === 'through-wafer'
            ? `${methodLabel} Through-Cut (${streetXPositionsMm.length} Street${streetXPositionsMm.length > 1 ? 's' : ''}, ${kerfUm} µm Kerf)`
            : `${methodLabel} Partial Kerf (${streetXPositionsMm.length} Street${streetXPositionsMm.length > 1 ? 's' : ''}, ${kerfUm} µm Wide)`,
        detail:
          dice.cutMode === 'through-wafer'
            ? unsupportedThroughCut
              ? `Through-wafer kerf singulated edge die (${throughCutCols} kerf cols) WITHOUT mounted dicing carrier tape — outer bevel ring detaches completely.`
              : `Through-wafer kerf singulated ${throughCutCols} cols (${tapeBridgedCols} cols supported across dicing tape with up to ${+((dice.tapeOvercut ?? 12000) / 1000).toFixed(1)} µm tape overcut).`
            : `Partial-depth kerf scribed ${partialCutCols} cols along the wafer shoulder (${sidewallAngle.toFixed(0)}° kerf sidewall).`,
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
    } else if (step.type === 'edge-trim' && step.edgeTrim) {
      const trim = step.edgeTrim;
      const trimWidthMm = Math.max(0.05, Math.min(config.viewSpanMm * 0.9, trim.trimWidthMm || 1.5));
      const depthMode = trim.depthMode || 'partial-depth';
      const trimDepthUm = Math.max(0.1, trim.trimDepthUm ?? 50);
      const trimSide = step.side || 'front';
      const targetMatId = trim.targetMaterialId && trim.targetMaterialId !== 'all' ? trim.targetMaterialId : null;
      const includeUpper = trim.includeUpperLayers !== false;
      const angleDeg = Math.max(30, Math.min(90, trim.sidewallAngle ?? 90));
      const edgeFinish = trim.edgeFinish || 'sharp';
      const defaultTaperMm =
        depthMode === 'partial-depth' && angleDeg < 89.5
          ? Math.min(
              0.8,
              (trimDepthUm / 1000) / Math.max(0.2, Math.tan((angleDeg * Math.PI) / 180))
            )
          : edgeFinish === 'chamfered'
          ? 0.08
          : edgeFinish === 'rounded'
          ? 0.12
          : 0;
      const taperWidthMm = Math.max(0, Math.min(trimWidthMm * 0.6, trim.kerfTaperMm ?? defaultTaperMm));

      let trimmedCols = 0;
      let removedFilmNmTotal = 0;
      let coreTrimmedMaxUm = 0;

      const filterLayersForTrim = (layers: EdgeFilmSegment[]): EdgeFilmSegment[] => {
        if (!targetMatId) {
          for (const l of layers) removedFilmNmTotal += l.thicknessNm;
          return [];
        }
        const next: EdgeFilmSegment[] = [];
        for (const l of layers) {
          if (l.materialId === targetMatId) {
            removedFilmNmTotal += l.thicknessNm;
          } else {
            next.push(l);
          }
        }
        return next;
      };

      for (const col of cols) {
        if (col.distFromEdgeMm > trimWidthMm) continue;
        trimmedCols++;

        // Normalized depth factor along the inner trim step wall (0 at trim boundary -> 1 inside flat trim floor)
        let wallFrac = 1;
        if (taperWidthMm > 1e-4 && col.distFromEdgeMm > trimWidthMm - taperWidthMm) {
          const t = Math.max(0, Math.min(1, (trimWidthMm - col.distFromEdgeMm) / taperWidthMm));
          wallFrac = edgeFinish === 'rounded' ? Math.sin(t * Math.PI * 0.5) : t;
        }

        const trimFront = trimSide === 'front' || trimSide === 'both';
        const trimBack = trimSide === 'back' || trimSide === 'both';

        if (depthMode === 'through-core') {
          col.frontLayers = filterLayersForTrim(col.frontLayers);
          if (includeUpper) {
            col.upperSubstrateLayers = filterLayersForTrim(col.upperSubstrateLayers);
          }
          col.backLayers = filterLayersForTrim(col.backLayers);
          if (!targetMatId) {
            col.hasEdgeBead = false;
            col.hasFrontBevelMetal = false;
            col.hasBackBevelMetal = false;
            col.hasBevelMetalContamination = false;
            if (wallFrac >= 0.99) {
              col.isDicedThrough = true;
              col.subTopUm = 0;
              col.subBotUm = 0;
              coreTrimmedMaxUm = Math.max(coreTrimmedMaxUm, nominalWaferThicknessUm);
            } else {
              const targetHalf = halfWaferUm * (1 - wallFrac);
              col.subTopUm = Math.min(col.subTopUm, targetHalf);
              col.subBotUm = Math.max(col.subBotUm, -targetHalf);
            }
          }
          continue;
        }

        // Remove deposited layers on active side(s)
        if (trimFront && wallFrac > 0.05) {
          col.frontLayers = filterLayersForTrim(col.frontLayers);
          if (includeUpper && col.upperSubstrateLayers.length > 0) {
            if (wallFrac >= 0.95) {
              col.upperSubstrateLayers = filterLayersForTrim(col.upperSubstrateLayers);
            } else if (!targetMatId) {
              col.upperSubstrateLayers = col.upperSubstrateLayers.map((ul) => ({
                ...ul,
                thicknessNm: Math.max(1, ul.thicknessNm * (1 - wallFrac)),
              }));
            }
          }
          if (!targetMatId) {
            col.hasEdgeBead = false;
            col.hasFrontBevelMetal = false;
          }
        }

        if (trimBack && wallFrac > 0.05) {
          col.backLayers = filterLayersForTrim(col.backLayers);
          if (!targetMatId) {
            col.hasBackBevelMetal = false;
          }
        }

        if (depthMode === 'partial-depth' && !targetMatId) {
          const cutUm = trimDepthUm * wallFrac;
          if (trimFront) {
            const newTop = Math.max(col.subBotUm + 1, col.subTopUm - cutUm);
            const delta = Math.max(0, col.subTopUm - newTop);
            col.subTopUm = newTop;
            col.subEtchedTopNm += delta * 1000;
            col.subEtchedNm += delta * 1000;
            coreTrimmedMaxUm = Math.max(coreTrimmedMaxUm, delta);
          }
          if (trimBack) {
            const newBot = Math.min(col.subTopUm - 1, col.subBotUm + cutUm);
            const delta = Math.max(0, newBot - col.subBotUm);
            col.subBotUm = newBot;
            col.subEtchedBotNm += delta * 1000;
            col.subEtchedNm += delta * 1000;
            coreTrimmedMaxUm = Math.max(coreTrimmedMaxUm, delta);
          }
        }

        if (!col.hasFrontBevelMetal && !col.hasBackBevelMetal) {
          col.hasBevelMetalContamination = false;
        }
      }

      const methodLabel =
        trim.method === 'grinding'
          ? 'Edge Grinding'
          : trim.method === 'laser'
          ? 'Laser Edge Trim'
          : trim.method === 'plasma'
          ? 'Plasma Edge Trim'
          : 'Blade Edge Trim';

      const thinRimWarning =
        depthMode === 'partial-depth' &&
        !targetMatId &&
        nominalWaferThicknessUm - coreTrimmedMaxUm < 60 &&
        trimmedCols > 0;

      stepDiags.push({
        id: `edge_trim_${step.id}`,
        severity: thinRimWarning ? 'caution' : 'nominal',
        title: `${methodLabel} (${trimWidthMm.toFixed(2)} mm Radial)`,
        detail:
          depthMode === 'through-core'
            ? `Trimmed outer ${trimWidthMm.toFixed(2)} mm rim through wafer core (${trimmedCols} radial cols removed).`
            : depthMode === 'remove-top-layers'
            ? `Cleared ${targetMatId ? getMaterialById(materials, targetMatId).formula : 'all top films'} across outer ${trimWidthMm.toFixed(2)} mm (${Math.round(removedFilmNmTotal / Math.max(1, trimmedCols))} nm avg removed).`
            : `Trimmed outer ${trimWidthMm.toFixed(2)} mm by up to ${coreTrimmedMaxUm.toFixed(1)} µm (${edgeFinish} finish, ${angleDeg.toFixed(0)}° wall)${
                thinRimWarning ? ' — thin remaining rim (<60 µm) increases edge chipping risk.' : '.'
              }`,
        zoneMm: [0, trimWidthMm],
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
