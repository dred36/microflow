/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  ProcessFlow,
  ProcessStep,
  Material,
  ColumnProfile,
  CrossSectionMesh,
  RenderedPolygon,
  MaterialSegment,
  ScallopWall,
  MountedTapeFrame,
  EtchRecipe,
  SimulationProjectContext,
  AnnealStateTag,
} from '../types/microfab';
import {
  getMaterialById,
  resolveResistMaterialId,
  CARRIER_TAPE_IDS,
  isCrystallineKohMaterial,
  getKohSidewallAngleForMaterial,
  isSiliconOxideMaterial,
  isThermalOxidizableSiliconMaterial,
} from './materials';
import { getEtchRecipeById, getEtchRateNmMin } from './etchRates';
import { resolveFlowParameters } from './variableUtils';
import { extractPolygonZLandmarks, dedupeZLandmarks } from './piecewiseZScale';
import {
  resolveTargetSubstrateSimIndex,
  sliceFlowUpToStepId,
} from './projectUtils';

const DEFAULT_SAMPLE_COLUMNS = 500;

/**
 * Simulates the wafer cross-section up to a specific step index.
 * If stepIndex is omitted or < 0, simulates all enabled steps.
 */
export function simulateCrossSection(
  flow: ProcessFlow,
  upToStepIndex?: number,
  projectContext?: SimulationProjectContext
): CrossSectionMesh {
  return simulateCrossSectionInternal(flow, upToStepIndex, 0, projectContext);
}

function initSubstrateColumns(
  flow: ProcessFlow
): { width: number; currentY: number; columns: ColumnProfile[] } {
  const width = flow.substrateWidth || 10000; // default 10 µm
  const numCols = DEFAULT_SAMPLE_COLUMNS;
  const dx = width / numCols;

  const columns: ColumnProfile[] = [];
  const subLayers =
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

  let coreLayerIdx = -1;
  if (subLayers.length > 1) {
    let bestCoreScore = -1;
    for (let i = 0; i < subLayers.length; i++) {
      const mat = getMaterialById(flow.materials, subLayers[i].materialId);
      const isBulkCat = mat.category === 'substrate' || mat.category === 'semiconductor';
      const thick = Math.max(1, subLayers[i].thickness);
      const score = (isBulkCat ? 1e9 : 0) + thick;
      if (score > bestCoreScore) {
        bestCoreScore = score;
        coreLayerIdx = i;
      }
    }
  }

  const initialSegments: MaterialSegment[] = [];
  let currentY = 0;
  for (let i = 0; i < subLayers.length; i++) {
    const layer = subLayers[i];
    const layerThick = Math.max(1, layer.thickness);
    const inferredSide: 'front' | 'back' | undefined =
      coreLayerIdx >= 0
        ? i < coreLayerIdx
          ? 'back'
          : i > coreLayerIdx
          ? 'front'
          : undefined
        : undefined;
    initialSegments.push({
      yBottom: currentY,
      yTop: currentY + layerThick,
      materialId: layer.materialId,
      stepId: `substrate_${layer.id}`,
      ...(inferredSide ? { side: inferredSide } : {}),
    });
    currentY += layerThick;
  }

  for (let i = 0; i < numCols; i++) {
    const x = i * dx + dx / 2;
    columns.push({
      x,
      segments: initialSegments.map((s) => ({ ...s })),
    });
  }

  return { width, currentY, columns };
}

interface SimCheckpointState {
  width: number;
  currentY: number;
  columns: ColumnProfile[];
  stepSummaries: { stepId: string; stepIndex: number; title: string }[];
  scallopWalls: ScallopWall[];
  activeFrames: { stepId: string; side: 'front' | 'back'; materialId: string }[];
}

interface CachedBoundsAndLandmarks {
  minX: number;
  maxX: number;
  landmarks: number[];
}

interface CachedPrefixStep {
  stepRef: ProcessStep;
  stepSig: string;
  state: SimCheckpointState;
  rawMinY: number;
  rawMaxY: number;
  boundsAndLandmarks?: CachedBoundsAndLandmarks;
}

interface PrefixSimCache {
  substrateSig: string;
  materialsRef: Material[];
  materialsSig: string;
  etchLibraryRef: EtchRecipe[] | undefined;
  etchLibrarySig: string;
  initState: SimCheckpointState;
  initRawMinY: number;
  initRawMaxY: number;
  initBoundsAndLandmarks?: CachedBoundsAndLandmarks;
  steps: CachedPrefixStep[];
}

const MAX_PREFIX_CACHES = 8;
const prefixSimCaches: PrefixSimCache[] = [];
const stepSimSigCache = new WeakMap<ProcessStep, string>();
const materialsSimSigCache = new WeakMap<Material[], string>();
const etchLibSimSigCache = new WeakMap<EtchRecipe[], string>();

const importedFlowSimSigCache = new WeakMap<ProcessFlow, string>();

function getImportedFlowSimSig(f: ProcessFlow): string {
  let sig = importedFlowSimSigCache.get(f);
  if (sig === undefined) {
    sig = JSON.stringify({
      substrateWidth: f.substrateWidth,
      substrateThickness: f.substrateThickness,
      substrateMaterialId: f.substrateMaterialId,
      substrateLayers: f.substrateLayers,
      materials: f.materials,
      etchLibrary: f.etchLibrary,
      steps: f.steps,
      variables: f.variables,
      masks: f.masks,
    });
    importedFlowSimSigCache.set(f, sig);
  }
  return sig;
}

function cloneSimCheckpointState(state: SimCheckpointState): SimCheckpointState {
  const srcCols = state.columns;
  const colsLen = srcCols.length;
  const columns: ColumnProfile[] = new Array(colsLen);
  for (let i = 0; i < colsLen; i++) {
    const col = srcCols[i];
    const srcSegs = col.segments;
    const segsLen = srcSegs.length;
    const segments: MaterialSegment[] = new Array(segsLen);
    for (let j = 0; j < segsLen; j++) {
      const s = srcSegs[j];
      segments[j] = {
        yBottom: s.yBottom,
        yTop: s.yTop,
        materialId: s.materialId,
        stepId: s.stepId,
        side: s.side,
        ...(s.originSubstrateId ? { originSubstrateId: s.originSubstrateId } : {}),
        ...(s.annealTag ? { annealTag: s.annealTag } : {}),
      };
    }
    columns[i] = { x: col.x, segments };
  }
  const sumLen = state.stepSummaries.length;
  const stepSummaries = new Array(sumLen);
  for (let i = 0; i < sumLen; i++) {
    const ss = state.stepSummaries[i];
    stepSummaries[i] = { stepId: ss.stepId, stepIndex: ss.stepIndex, title: ss.title };
  }
  const wallLen = state.scallopWalls.length;
  const scallopWalls = new Array(wallLen);
  for (let i = 0; i < wallLen; i++) {
    scallopWalls[i] = { ...state.scallopWalls[i] };
  }
  const frameLen = state.activeFrames.length;
  const activeFrames = new Array(frameLen);
  for (let i = 0; i < frameLen; i++) {
    const f = state.activeFrames[i];
    activeFrames[i] = { stepId: f.stepId, side: f.side, materialId: f.materialId };
  }
  return {
    width: state.width,
    currentY: state.currentY,
    columns,
    stepSummaries,
    scallopWalls,
    activeFrames,
  };
}

function computeColumnBounds(columns: ColumnProfile[]): { rawMinY: number; rawMaxY: number } {
  let rawMinY = Infinity;
  let rawMaxY = -Infinity;
  for (let i = 0; i < columns.length; i++) {
    const segs = columns[i].segments;
    for (let j = 0; j < segs.length; j++) {
      const seg = segs[j];
      if (seg.yBottom < rawMinY) rawMinY = seg.yBottom;
      if (seg.yTop > rawMaxY) rawMaxY = seg.yTop;
    }
  }
  return { rawMinY, rawMaxY };
}

function getSubstrateSig(flow: ProcessFlow): string {
  const layers = flow.substrateLayers;
  if (layers && layers.length > 0) {
    let s = `${flow.substrateWidth || 10000}|`;
    for (let i = 0; i < layers.length; i++) {
      const l = layers[i];
      s += `${l.id}:${l.materialId}:${l.thickness};`;
    }
    return s;
  }
  return `${flow.substrateWidth || 10000}|sub:${flow.substrateMaterialId || 'mat_si_sub'}:${flow.substrateThickness || 3000}`;
}

function getMaterialsSimSig(materials: Material[]): string {
  let sig = materialsSimSigCache.get(materials);
  if (sig === undefined) {
    sig = JSON.stringify(materials);
    materialsSimSigCache.set(materials, sig);
  }
  return sig;
}

function getEtchLibSimSig(etchLibrary: EtchRecipe[] | undefined): string {
  if (!etchLibrary || etchLibrary.length === 0) return '';
  let sig = etchLibSimSigCache.get(etchLibrary);
  if (sig === undefined) {
    sig = JSON.stringify(etchLibrary);
    etchLibSimSigCache.set(etchLibrary, sig);
  }
  return sig;
}

function getProjectSubstrateDeepSig(
  substrateId: string,
  sourceUpToStepId: string | undefined,
  projectContext: SimulationProjectContext | undefined,
  visitingIds: Set<string>
): string {
  const targetSub = projectContext?.substratesById?.[substrateId];
  if (!targetSub) return `missing:${substrateId}`;
  if (visitingIds.has(substrateId)) return `cycle:${substrateId}`;

  const nextVisiting = new Set(visitingIds);
  nextVisiting.add(substrateId);

  const sliced = sliceFlowUpToStepId(targetSub.flow, sourceUpToStepId);
  const nestedBondSigs: Record<string, string> = {};
  for (const s of sliced.steps) {
    if (
      s.enabled !== false &&
      s.type === 'bonding' &&
      s.bonding?.sourceType === 'project-substrate' &&
      s.bonding.sourceSubstrateId
    ) {
      nestedBondSigs[s.id] = getProjectSubstrateDeepSig(
        s.bonding.sourceSubstrateId,
        s.bonding.sourceUpToStepId,
        projectContext,
        nextVisiting
      );
    }
  }
  const baseSig = getImportedFlowSimSig(targetSub.flow);
  const nestedKeys = Object.keys(nestedBondSigs);
  if (nestedKeys.length === 0 && !sourceUpToStepId) {
    return `${substrateId}|${baseSig}`;
  }
  return `${substrateId}|${sourceUpToStepId || 'final'}|${baseSig}|${JSON.stringify(nestedBondSigs)}`;
}

function getStepSimSig(
  step: ProcessStep,
  projectContext?: SimulationProjectContext
): string {
  if (
    step.type === 'bonding' &&
    step.bonding?.sourceType === 'project-substrate' &&
    step.bonding.sourceSubstrateId
  ) {
    const initialVisiting = new Set<string>(
      projectContext?.visitingSubstrateIds ||
        (projectContext?.activeSubstrateId ? [projectContext.activeSubstrateId] : [])
    );
    const dynamicTargetSig = getProjectSubstrateDeepSig(
      step.bonding.sourceSubstrateId,
      step.bonding.sourceUpToStepId,
      projectContext,
      initialVisiting
    );
    return JSON.stringify({
      id: step.id,
      type: step.type,
      enabled: step.enabled,
      side: step.side,
      thickness: step.thickness,
      materialId: step.materialId,
      bonding: {
        ...step.bonding,
        importedFlow: undefined,
        dynamicTargetSig,
      },
    });
  }

  let sig = stepSimSigCache.get(step);
  if (sig === undefined) {
    const bondingForSig = step.bonding?.importedFlow
      ? {
          ...step.bonding,
          importedFlow: getImportedFlowSimSig(step.bonding.importedFlow),
        }
      : step.bonding;
    sig = JSON.stringify({
      id: step.id,
      type: step.type,
      enabled: step.enabled,
      side: step.side,
      thickness: step.thickness,
      materialId: step.materialId,
      deposition: step.deposition,
      lithography: step.lithography,
      etch: step.etch,
      strip: step.strip,
      cmp: step.cmp,
      anneal: step.anneal,
      bonding: bondingForSig,
      dicing: step.dicing,
      tapeFrame: step.tapeFrame,
      edgeTrim: step.edgeTrim,
    });
    stepSimSigCache.set(step, sig);
  }
  return sig;
}

function getOrCreatePrefixCache(flow: ProcessFlow): PrefixSimCache {
  const substrateSig = getSubstrateSig(flow);
  const materials = flow.materials;
  const etchLibrary = flow.etchLibrary;

  let hitIndex = prefixSimCaches.findIndex(
    (c) =>
      c.substrateSig === substrateSig &&
      c.materialsRef === materials &&
      c.etchLibraryRef === etchLibrary
  );

  if (hitIndex < 0) {
    const materialsSig = getMaterialsSimSig(materials);
    const etchLibrarySig = getEtchLibSimSig(etchLibrary);
    hitIndex = prefixSimCaches.findIndex(
      (c) =>
        c.substrateSig === substrateSig &&
        c.materialsSig === materialsSig &&
        c.etchLibrarySig === etchLibrarySig
    );
    if (hitIndex >= 0) {
      prefixSimCaches[hitIndex].materialsRef = materials;
      prefixSimCaches[hitIndex].etchLibraryRef = etchLibrary;
    }
  }

  if (hitIndex >= 0) {
    const hit = prefixSimCaches[hitIndex];
    if (hitIndex !== 0) {
      prefixSimCaches.splice(hitIndex, 1);
      prefixSimCaches.unshift(hit);
    }
    return hit;
  }

  const { width, currentY, columns } = initSubstrateColumns(flow);
  const { rawMinY, rawMaxY } = computeColumnBounds(columns);
  const entry: PrefixSimCache = {
    substrateSig,
    materialsRef: materials,
    materialsSig: getMaterialsSimSig(materials),
    etchLibraryRef: etchLibrary,
    etchLibrarySig: getEtchLibSimSig(etchLibrary),
    initState: {
      width,
      currentY,
      columns,
      stepSummaries: [],
      scallopWalls: [],
      activeFrames: [],
    },
    initRawMinY: rawMinY,
    initRawMaxY: rawMaxY,
    steps: [],
  };

  prefixSimCaches.unshift(entry);
  if (prefixSimCaches.length > MAX_PREFIX_CACHES) {
    prefixSimCaches.length = MAX_PREFIX_CACHES;
  }
  return entry;
}

function runCachedPrefixSteps(
  flow: ProcessFlow,
  enabledSteps: ProcessStep[],
  maxIdx: number,
  projectContext?: SimulationProjectContext
): { cache: PrefixSimCache; workingState: SimCheckpointState; rawMinY: number; rawMaxY: number } {
  const cache = getOrCreatePrefixCache(flow);

  let matchedCount = 0;
  const checkLimit = Math.min(Math.max(0, maxIdx + 1), cache.steps.length);
  while (matchedCount < checkLimit) {
    const step = enabledSteps[matchedCount];
    const cached = cache.steps[matchedCount];
    const isLiveProjectBond =
      step.type === 'bonding' && step.bonding?.sourceType === 'project-substrate';
    if (step === cached.stepRef && !isLiveProjectBond) {
      matchedCount++;
    } else {
      const sig = getStepSimSig(step, projectContext);
      if (sig === cached.stepSig) {
        cached.stepRef = step;
        matchedCount++;
      } else {
        break;
      }
    }
  }

  if (maxIdx < 0) {
    return {
      cache,
      workingState: cache.initState,
      rawMinY: cache.initRawMinY,
      rawMaxY: cache.initRawMaxY,
    };
  }

  // Full cache hit: return stored checkpoint read-only with zero geometry cloning,
  // while refreshing display-only step titles in case any step was renamed.
  if (matchedCount > maxIdx) {
    const hit = cache.steps[maxIdx];
    const summaries = hit.state.stepSummaries;
    for (let i = 0; i < summaries.length && i < enabledSteps.length; i++) {
      if (summaries[i].title !== enabledSteps[i].title) {
        summaries[i].title = enabledSteps[i].title;
      }
    }
    return {
      cache,
      workingState: hit.state,
      rawMinY: hit.rawMinY,
      rawMaxY: hit.rawMaxY,
    };
  }

  const baseSnapshot =
    matchedCount > 0 ? cache.steps[matchedCount - 1].state : cache.initState;
  const workingState = cloneSimCheckpointState(baseSnapshot);
  for (let i = 0; i < workingState.stepSummaries.length && i < enabledSteps.length; i++) {
    if (workingState.stepSummaries[i].title !== enabledSteps[i].title) {
      workingState.stepSummaries[i].title = enabledSteps[i].title;
    }
  }
  let lastRawMinY =
    matchedCount > 0 ? cache.steps[matchedCount - 1].rawMinY : cache.initRawMinY;
  let lastRawMaxY =
    matchedCount > 0 ? cache.steps[matchedCount - 1].rawMaxY : cache.initRawMaxY;

  cache.steps.length = matchedCount;
  for (let idx = matchedCount; idx <= maxIdx; idx++) {
    const step = enabledSteps[idx];
    workingState.stepSummaries.push({
      stepId: step.id,
      stepIndex: idx,
      title: step.title,
    });
    applyStep(
      workingState.columns,
      step,
      flow.materials,
      workingState.width,
      0,
      workingState.scallopWalls,
      workingState.activeFrames,
      flow.etchLibrary,
      projectContext
    );
    const bounds = computeColumnBounds(workingState.columns);
    lastRawMinY = bounds.rawMinY;
    lastRawMaxY = bounds.rawMaxY;
    // Only clone intermediate checkpoints; at idx === maxIdx workingState will not be mutated again
    const cachedState =
      idx < maxIdx ? cloneSimCheckpointState(workingState) : workingState;
    cache.steps.push({
      stepRef: step,
      stepSig: getStepSimSig(step, projectContext),
      state: cachedState,
      rawMinY: lastRawMinY,
      rawMaxY: lastRawMaxY,
    });
  }

  return {
    cache,
    workingState,
    rawMinY: lastRawMinY,
    rawMaxY: lastRawMaxY,
  };
}

function computeCheckpointBoundsAndLandmarks(
  state: SimCheckpointState,
  rawMinY: number,
  rawMaxY: number,
  materials: Material[]
): CachedBoundsAndLandmarks {
  const safeMinY = rawMinY === Infinity ? 0 : rawMinY;
  const safeMaxY = rawMaxY === -Infinity ? state.currentY : rawMaxY;
  const polys = buildRenderPolygons(
    {
      width: state.width,
      minY: safeMinY,
      maxY: safeMaxY,
      columns: state.columns,
      stepSummaries: state.stepSummaries,
      scallopWalls: state.scallopWalls,
    },
    materials
  );
  let minX = 0;
  let maxX = state.width;
  for (const poly of polys) {
    if (poly.xMin < minX) minX = poly.xMin;
    if (poly.xMax > maxX) maxX = poly.xMax;
    for (const p of poly.points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
    }
  }
  const landmarks = extractPolygonZLandmarks(polys, state.width);
  return { minX, maxX, landmarks };
}

/**
 * Computes the global vertical bounds (minY, maxY in nm), horizontal bounds (minX, maxX),
 * and optionally shared Z-landmarks across the starting substrate and every enabled step,
 * reusing cached pre-step simulation checkpoints when possible.
 */
export function computeFlowSharedYBounds(
  rawFlow: ProcessFlow,
  alreadyResolved: boolean = false,
  includeZLandmarks: boolean = false,
  projectContext?: SimulationProjectContext
): { minY: number; maxY: number; minX: number; maxX: number; zLandmarks?: number[] } {
  const flow = alreadyResolved ? rawFlow : resolveFlowParameters(rawFlow);
  const enabledSteps = flow.steps.filter((s) => s.enabled !== false);
  const maxIdx = enabledSteps.length - 1;
  const { cache } = runCachedPrefixSteps(flow, enabledSteps, maxIdx, projectContext);

  let minY = cache.initRawMinY;
  let maxY = cache.initRawMaxY;

  for (let idx = 0; idx <= maxIdx; idx++) {
    const cached = cache.steps[idx];
    if (cached.rawMinY < minY) minY = cached.rawMinY;
    if (cached.rawMaxY > maxY) maxY = cached.rawMaxY;
  }

  if (minY === Infinity) minY = 0;
  if (maxY === -Infinity) maxY = cache.initState.currentY;

  let minX = 0;
  let maxX = cache.initState.width || flow.substrateWidth || 10000;
  let zLandmarks: number[] | undefined;

  if (includeZLandmarks) {
    if (!cache.initBoundsAndLandmarks) {
      cache.initBoundsAndLandmarks = computeCheckpointBoundsAndLandmarks(
        cache.initState,
        cache.initRawMinY,
        cache.initRawMaxY,
        flow.materials
      );
    }
    const rawLandmarks: number[] = [...cache.initBoundsAndLandmarks.landmarks];
    if (cache.initBoundsAndLandmarks.minX < minX) minX = cache.initBoundsAndLandmarks.minX;
    if (cache.initBoundsAndLandmarks.maxX > maxX) maxX = cache.initBoundsAndLandmarks.maxX;

    for (let idx = 0; idx <= maxIdx; idx++) {
      const cached = cache.steps[idx];
      if (!cached.boundsAndLandmarks) {
        cached.boundsAndLandmarks = computeCheckpointBoundsAndLandmarks(
          cached.state,
          cached.rawMinY,
          cached.rawMaxY,
          flow.materials
        );
      }
      if (cached.boundsAndLandmarks.minX < minX) minX = cached.boundsAndLandmarks.minX;
      if (cached.boundsAndLandmarks.maxX > maxX) maxX = cached.boundsAndLandmarks.maxX;
      for (let k = 0; k < cached.boundsAndLandmarks.landmarks.length; k++) {
        rawLandmarks.push(cached.boundsAndLandmarks.landmarks[k]);
      }
    }

    zLandmarks = dedupeZLandmarks(rawLandmarks, minY, maxY);
  }

  return { minY, maxY, minX, maxX, zLandmarks };
}

function simulateCrossSectionInternal(
  flow: ProcessFlow,
  upToStepIndex?: number,
  recursionDepth: number = 0,
  projectContext?: SimulationProjectContext
): CrossSectionMesh {
  const enabledSteps = flow.steps.filter((s) => s.enabled !== false);
  const maxIdx =
    upToStepIndex !== undefined
      ? Math.min(upToStepIndex, enabledSteps.length - 1)
      : enabledSteps.length - 1;

  let width: number;
  let currentY: number;
  let columns: ColumnProfile[];
  let stepSummaries: { stepId: string; stepIndex: number; title: string }[];
  let scallopWalls: ScallopWall[];
  let activeFrames: { stepId: string; side: 'front' | 'back'; materialId: string }[];
  let minY: number;
  let maxY: number;

  if (recursionDepth === 0) {
    const res = runCachedPrefixSteps(flow, enabledSteps, maxIdx, projectContext);
    width = res.workingState.width;
    currentY = res.workingState.currentY;
    columns = res.workingState.columns;
    stepSummaries = res.workingState.stepSummaries;
    scallopWalls = res.workingState.scallopWalls;
    activeFrames = res.workingState.activeFrames;
    minY = res.rawMinY;
    maxY = res.rawMaxY;
  } else {
    const init = initSubstrateColumns(flow);
    width = init.width;
    currentY = init.currentY;
    columns = init.columns;
    stepSummaries = [];
    scallopWalls = [];
    activeFrames = [];

    for (let idx = 0; idx <= maxIdx; idx++) {
      const step = enabledSteps[idx];
      stepSummaries.push({
        stepId: step.id,
        stepIndex: idx,
        title: step.title,
      });
      applyStep(
        columns,
        step,
        flow.materials,
        width,
        recursionDepth,
        scallopWalls,
        activeFrames,
        flow.etchLibrary,
        projectContext
      );
    }

    const bounds = computeColumnBounds(columns);
    minY = bounds.rawMinY;
    maxY = bounds.rawMaxY;
  }

  // Resolve surviving mounted tape frame edge geometry for canvas bracket rendering
  const mountedFrames: MountedTapeFrame[] = [];
  if (columns.length > 0 && activeFrames.length > 0) {
    const leftSegs = columns[0].segments;
    const rightSegs = columns[columns.length - 1].segments;
    for (const frame of activeFrames) {
      const matchLeft =
        frame.side === 'back'
          ? leftSegs.find((s) => s.materialId === frame.materialId)
          : [...leftSegs].reverse().find((s) => s.materialId === frame.materialId);
      const matchRight =
        frame.side === 'back'
          ? rightSegs.find((s) => s.materialId === frame.materialId)
          : [...rightSegs].reverse().find((s) => s.materialId === frame.materialId);
      const refSeg = matchLeft || matchRight;
      if (refSeg) {
        mountedFrames.push({
          side: frame.side,
          yBottom: refSeg.yBottom,
          yTop: refSeg.yTop,
          materialId: frame.materialId,
        });
      }
    }
  }

  if (minY === Infinity) minY = 0;
  if (maxY === -Infinity) maxY = currentY;

  return {
    width,
    minY,
    maxY,
    columns,
    stepSummaries,
    scallopWalls,
    mountedFrames: mountedFrames.length > 0 ? mountedFrames : undefined,
  };
}

/**
 * Applies a single process step to the columns array in-place.
 */
function applyStep(
  columns: ColumnProfile[],
  step: ProcessStep,
  materials: Material[],
  totalWidth: number,
  recursionDepth: number = 0,
  scallopWalls: ScallopWall[] = [],
  activeFrames: { stepId: string; side: 'front' | 'back'; materialId: string }[] = [],
  etchLibrary?: EtchRecipe[],
  projectContext?: SimulationProjectContext
): void {
  const side = step.side || 'front';

  switch (step.type) {
    case 'substrate': {
      scallopWalls.length = 0;
      // Re-initialize or reset substrate base
      const thickness = step.thickness || 3000;
      const matId = step.materialId || 'mat_si_sub';
      for (const col of columns) {
        col.segments = [
          {
            yBottom: 0,
            yTop: thickness,
            materialId: matId,
            stepId: step.id,
          },
        ];
      }
      break;
    }

    case 'deposition': {
      if (side === 'front' || side === 'both') {
        applyDepositionSide(columns, step, materials, totalWidth, 'front', scallopWalls);
      }
      if (side === 'back' || side === 'both') {
        applyDepositionSide(columns, step, materials, totalWidth, 'back', scallopWalls);
      }
      break;
    }

    case 'lithography': {
      if (side === 'front' || side === 'both') {
        applyLithographySide(columns, step, totalWidth, 'front');
      }
      if (side === 'back' || side === 'both') {
        applyLithographySide(columns, step, totalWidth, 'back');
      }
      break;
    }

    case 'etch': {
      if (side === 'front' || side === 'both') {
        applyEtchSide(columns, step, materials, totalWidth, 'front', scallopWalls, etchLibrary);
      }
      if (side === 'back' || side === 'both') {
        applyEtchSide(columns, step, materials, totalWidth, 'back', scallopWalls, etchLibrary);
      }
      break;
    }

    case 'strip':
    case 'liftoff': {
      applyStripOrLiftoff(columns, step, materials, side, scallopWalls);
      break;
    }

    case 'cmp': {
      if (side === 'front' || side === 'both') {
        applyCmpSide(columns, step, materials, totalWidth, 'front', scallopWalls);
      }
      if (side === 'back' || side === 'both') {
        applyCmpSide(columns, step, materials, totalWidth, 'back', scallopWalls);
      }
      break;
    }

    case 'anneal': {
      applyAnnealStep(columns, step, materials, totalWidth, side, scallopWalls);
      break;
    }

    case 'bonding': {
      applyBonding(columns, step, totalWidth, recursionDepth, projectContext);
      break;
    }

    case 'dicing': {
      if (side === 'front' || side === 'both') {
        applyDicingSide(columns, step, totalWidth, 'front');
      }
      if (side === 'back' || side === 'both') {
        applyDicingSide(columns, step, totalWidth, 'back');
      }
      break;
    }

    case 'tape-frame': {
      applyTapeFrame(columns, step, totalWidth, activeFrames);
      break;
    }

    case 'edge-trim': {
      // Wafer edge trimming acts exclusively on the outer radial perimeter (modeled in waferEdgeSimulator)
      break;
    }
  }
}

/**
 * Handles layer deposition on either the frontside (top) or backside (bottom):
 * Conformal, Directional, Semi-conformal, Spin-coat, and Bottom-up / Selective Plating
 */
function applyDepositionSide(
  columns: ColumnProfile[],
  step: ProcessStep,
  materials: Material[],
  totalWidth: number,
  targetSide: 'front' | 'back',
  scallopWalls: ScallopWall[] = []
): void {
  const cfg = step.deposition;
  const thickness = cfg?.thickness ?? step.thickness ?? 200;
  const matId = step.materialId ?? 'mat_sio2_thermal';
  const depType = cfg?.depositionType ?? 'conformal';

  if (thickness <= 0) return;

  if (cfg?.method === 'Thermal Oxidation') {
    applyThermalOxidationSide(
      columns,
      step,
      materials,
      totalWidth,
      targetSide,
      thickness,
      matId,
      scallopWalls
    );
    return;
  }

  const isPlatingMethod =
    cfg?.method === 'Electroplating' || cfg?.method === 'Electroless Plating';
  const selectivePlating = Boolean(cfg?.platingSelective) && isPlatingMethod;
  const seedScope = cfg?.platingSeedScope ?? 'conductive';
  const matCategoryById = new Map(materials.map((m) => [m.id, m.category]));

  const isSeedMaterialId = (materialId: string): boolean => {
    if (!selectivePlating) return true;
    const cat = matCategoryById.get(materialId);
    if (!cat) return false;
    if (seedScope === 'metal-only') {
      return cat === 'metal';
    }
    return cat === 'metal' || cat === 'semiconductor' || cat === 'substrate';
  };

  const isSeedColumn = (col: ColumnProfile): boolean => {
    if (col.segments.length === 0) return false;
    if (!selectivePlating) return true;
    const exposedSeg =
      targetSide === 'front' ? col.segments[col.segments.length - 1] : col.segments[0];
    return isSeedMaterialId(exposedSeg.materialId);
  };

  if (targetSide === 'front') {
    if (depType === 'bottom-up') {
      for (const col of columns) {
        if (!isSeedColumn(col)) continue;
        const currentTop = getTopY(col);
        col.segments.push({
          yBottom: currentTop,
          yTop: currentTop + thickness,
          materialId: matId,
          stepId: step.id,
          side: 'front',
        });
      }
      return;
    }

    if (depType === 'dry-film') {
      const sag = cfg?.laminationSag ?? 0;
      const { yBottom, yTop } = computeDryFilmProfile(
        columns,
        totalWidth,
        'front',
        thickness,
        sag
      );
      for (let i = 0; i < columns.length; i++) {
        const col = columns[i];
        if (col.segments.length === 0) continue;
        if (yTop[i] > yBottom[i]) {
          col.segments.push({
            yBottom: yBottom[i],
            yTop: yTop[i],
            materialId: matId,
            stepId: step.id,
            side: 'front',
          });
        }
      }
      return;
    }

    if (depType === 'spin-coat') {
      const planarization = cfg?.planarization ?? 100;
      const targetTops = computeSpinCoatSurface(
        columns,
        totalWidth,
        'front',
        thickness,
        planarization,
        cfg?.spinCoatRefPlaneY
      );
      for (let i = 0; i < columns.length; i++) {
        const col = columns[i];
        if (!isSeedColumn(col)) continue;
        const currentTop = getTopY(col);
        if (targetTops[i] > currentTop) {
          col.segments.push({
            yBottom: currentTop,
            yTop: targetTops[i],
            materialId: matId,
            stepId: step.id,
            side: 'front',
          });
        }
      }
      return;
    }

    if (depType === 'directional') {
      const rawTilt = cfg?.tiltAngle ?? 0;
      const clampedTilt = Math.max(-80, Math.min(80, rawTilt));
      const tiltRad = (clampedTilt * Math.PI) / 180;
      const cosA = Math.cos(tiltRad);
      const sinAbs = Math.abs(Math.sin(tiltRad));
      const th = thickness * cosA;
      const tw = thickness * sinAbs;

      // Normal incidence (0°): purely vertical line-of-sight
      if (Math.abs(clampedTilt) < 0.25 || sinAbs < 1e-4) {
        for (let i = 0; i < columns.length; i++) {
          const col = columns[i];
          if (col.segments.length === 0) continue;
          const topY = getTopY(col);
          col.segments.push({
            yBottom: topY,
            yTop: topY + th,
            materialId: matId,
            stepId: step.id,
            side: 'front',
          });
        }
        return;
      }

      const n = columns.length;
      const dx = totalWidth / Math.max(1, n);
      const slope = cosA / sinAbs; // cot(|tilt|): ray rise per horizontal dx

      const baseTops = new Float64Array(n);
      const hasCol = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        if (columns[i].segments.length > 0) {
          hasCol[i] = 1;
          baseTops[i] = getTopY(columns[i]);
        }
      }

      // Compute incoming-ray shadow ceiling height at each column center
      const shadowHeight = new Float64Array(n);
      const beamFromRight = clampedTilt > 0;
      let runningEdge = -Infinity;

      if (beamFromRight) {
        for (let k = n - 1; k >= 0; k--) {
          shadowHeight[k] = runningEdge - slope * 0.5 * dx;
          const afterK = runningEdge - slope * dx;
          runningEdge = hasCol[k] ? Math.max(afterK, baseTops[k]) : afterK;
        }
      } else {
        for (let k = 0; k < n; k++) {
          shadowHeight[k] = runningEdge - slope * 0.5 * dx;
          const afterK = runningEdge - slope * dx;
          runningEdge = hasCol[k] ? Math.max(afterK, baseTops[k]) : afterK;
        }
      }

      const newBottoms = new Float64Array(n).fill(Infinity);
      const newTops = new Float64Array(n).fill(-Infinity);

      // 1. Horizontal surface deposition where unshadowed
      for (let i = 0; i < n; i++) {
        if (!hasCol[i]) continue;
        if (shadowHeight[i] <= baseTops[i] + 1e-3) {
          newBottoms[i] = baseTops[i];
          newTops[i] = baseTops[i] + th;
        }
      }

      // 2. Sidewall deposition on illuminated vertical/sloped faces facing the beam
      if (tw > 0) {
        const dir = beamFromRight ? 1 : -1;
        const colRadius = Math.max(1, Math.ceil(tw / dx + 0.5));

        for (let i = 0; i < n; i++) {
          if (!hasCol[i]) continue;
          if (shadowHeight[i] > baseTops[i] + 1e-3) continue;

          for (let stepIdx = 1; stepIdx <= colRadius; stepIdx++) {
            const j = i + dir * stepIdx;
            if (j < 0 || j >= n || !hasCol[j]) break;
            if (baseTops[j] >= baseTops[i]) break;

            const distX = (stepIdx - 0.5) * dx;
            let candidateTop: number;
            if (distX <= tw) {
              const normX = Math.max(0, distX / tw);
              candidateTop =
                baseTops[i] + th * Math.sqrt(Math.max(0, 1 - normX * normX));
            } else if (
              stepIdx === 1 &&
              baseTops[i] - baseTops[j] > 1 &&
              tw >= dx * 0.15
            ) {
              candidateTop = baseTops[i] + Math.min(th * 0.15, tw * 0.5);
            } else {
              break;
            }

            const candidateBottom = Math.max(baseTops[j], shadowHeight[j]);
            if (candidateTop <= candidateBottom + 1e-3) continue;

            if (newBottoms[j] === Infinity) {
              newBottoms[j] = candidateBottom;
              newTops[j] = candidateTop;
            } else {
              newBottoms[j] = Math.min(newBottoms[j], candidateBottom);
              newTops[j] = Math.max(newTops[j], candidateTop);
            }
          }
        }
      }

      for (let i = 0; i < n; i++) {
        if (!hasCol[i] || !isSeedColumn(columns[i])) continue;
        if (newBottoms[i] < Infinity && newTops[i] > newBottoms[i]) {
          columns[i].segments.push({
            yBottom: newBottoms[i],
            yTop: newTops[i],
            materialId: matId,
            stepId: step.id,
            side: 'front',
          });
        }
      }
      return;
    }

    applyConformalOrSemiConformalDeposition(
      columns,
      step,
      totalWidth,
      'front',
      thickness,
      matId,
      depType,
      isSeedMaterialId,
      scallopWalls
    );
    return;
  }

  // Backside deposition (grows downward from yBottom of lowest segment)
  if (depType === 'bottom-up') {
    for (const col of columns) {
      if (!isSeedColumn(col)) continue;
      const currentBottom = getBottomY(col);
      col.segments.unshift({
        yBottom: currentBottom - thickness,
        yTop: currentBottom,
        materialId: matId,
        stepId: step.id,
        side: 'back',
      });
    }
    return;
  }

  if (depType === 'dry-film') {
    const sag = cfg?.laminationSag ?? 0;
    const { yBottom, yTop } = computeDryFilmProfile(
      columns,
      totalWidth,
      'back',
      thickness,
      sag
    );
    for (let i = 0; i < columns.length; i++) {
      const col = columns[i];
      if (col.segments.length === 0) continue;
      if (yTop[i] > yBottom[i]) {
        col.segments.unshift({
          yBottom: yBottom[i],
          yTop: yTop[i],
          materialId: matId,
          stepId: step.id,
          side: 'back',
        });
      }
    }
    return;
  }

  if (depType === 'spin-coat') {
    const planarization = cfg?.planarization ?? 100;
    const targetBottoms = computeSpinCoatSurface(
      columns,
      totalWidth,
      'back',
      thickness,
      planarization,
      cfg?.spinCoatRefPlaneY
    );
    for (let i = 0; i < columns.length; i++) {
      const col = columns[i];
      if (!isSeedColumn(col)) continue;
      const currentBottom = getBottomY(col);
      if (targetBottoms[i] < currentBottom) {
        col.segments.unshift({
          yBottom: targetBottoms[i],
          yTop: currentBottom,
          materialId: matId,
          stepId: step.id,
          side: 'back',
        });
      }
    }
    return;
  }

  if (depType === 'directional') {
    const rawTilt = cfg?.tiltAngle ?? 0;
    const clampedTilt = Math.max(-80, Math.min(80, rawTilt));
    const tiltRad = (clampedTilt * Math.PI) / 180;
    const cosA = Math.cos(tiltRad);
    const sinAbs = Math.abs(Math.sin(tiltRad));
    const th = thickness * cosA;
    const tw = thickness * sinAbs;

    if (Math.abs(clampedTilt) < 0.25 || sinAbs < 1e-4) {
      for (let i = 0; i < columns.length; i++) {
        const col = columns[i];
        if (col.segments.length === 0) continue;
        const bottomY = getBottomY(col);
        col.segments.unshift({
          yBottom: bottomY - th,
          yTop: bottomY,
          materialId: matId,
          stepId: step.id,
          side: 'back',
        });
      }
      return;
    }

    const n = columns.length;
    const dx = totalWidth / Math.max(1, n);
    const slope = cosA / sinAbs;

    const baseBottoms = new Float64Array(n);
    const hasCol = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (columns[i].segments.length > 0) {
        hasCol[i] = 1;
        baseBottoms[i] = getBottomY(columns[i]);
      }
    }

    // Shadow ceiling (lowest Y reachable by upward beam from below)
    const shadowCeiling = new Float64Array(n);
    const beamFromRight = clampedTilt > 0;
    let runningEdge = Infinity;

    if (beamFromRight) {
      for (let k = n - 1; k >= 0; k--) {
        shadowCeiling[k] = runningEdge + slope * 0.5 * dx;
        const afterK = runningEdge + slope * dx;
        runningEdge = hasCol[k] ? Math.min(afterK, baseBottoms[k]) : afterK;
      }
    } else {
      for (let k = 0; k < n; k++) {
        shadowCeiling[k] = runningEdge + slope * 0.5 * dx;
        const afterK = runningEdge + slope * dx;
        runningEdge = hasCol[k] ? Math.min(afterK, baseBottoms[k]) : afterK;
      }
    }

    const newBottoms = new Float64Array(n).fill(Infinity);
    const newTops = new Float64Array(n).fill(-Infinity);

    for (let i = 0; i < n; i++) {
      if (!hasCol[i]) continue;
      if (shadowCeiling[i] >= baseBottoms[i] - 1e-3) {
        newBottoms[i] = baseBottoms[i] - th;
        newTops[i] = baseBottoms[i];
      }
    }

    if (tw > 0) {
      const dir = beamFromRight ? 1 : -1;
      const colRadius = Math.max(1, Math.ceil(tw / dx + 0.5));

      for (let i = 0; i < n; i++) {
        if (!hasCol[i]) continue;
        if (shadowCeiling[i] < baseBottoms[i] - 1e-3) continue;

        for (let stepIdx = 1; stepIdx <= colRadius; stepIdx++) {
          const j = i + dir * stepIdx;
          if (j < 0 || j >= n || !hasCol[j]) break;
          if (baseBottoms[j] <= baseBottoms[i]) break;

          const distX = (stepIdx - 0.5) * dx;
          let candidateBottom: number;
          if (distX <= tw) {
            const normX = Math.max(0, distX / tw);
            candidateBottom =
              baseBottoms[i] - th * Math.sqrt(Math.max(0, 1 - normX * normX));
          } else if (
            stepIdx === 1 &&
            baseBottoms[j] - baseBottoms[i] > 1 &&
            tw >= dx * 0.15
          ) {
            candidateBottom = baseBottoms[i] - Math.min(th * 0.15, tw * 0.5);
          } else {
            break;
          }

          const candidateTop = Math.min(baseBottoms[j], shadowCeiling[j]);
          if (candidateTop <= candidateBottom + 1e-3) continue;

          if (newTops[j] === -Infinity) {
            newBottoms[j] = candidateBottom;
            newTops[j] = candidateTop;
          } else {
            newBottoms[j] = Math.min(newBottoms[j], candidateBottom);
            newTops[j] = Math.max(newTops[j], candidateTop);
          }
        }
      }
    }

    for (let i = 0; i < n; i++) {
      if (!hasCol[i] || !isSeedColumn(columns[i])) continue;
      if (newTops[i] > -Infinity && newTops[i] > newBottoms[i]) {
        columns[i].segments.unshift({
          yBottom: newBottoms[i],
          yTop: newTops[i],
          materialId: matId,
          stepId: step.id,
          side: 'back',
        });
      }
    }
    return;
  }

  applyConformalOrSemiConformalDeposition(
    columns,
    step,
    totalWidth,
    'back',
    thickness,
    matId,
    depType,
    isSeedMaterialId,
    scallopWalls
  );
}

type VoidSpan = [number, number];

function intersectVoidSpans(a: VoidSpan[], b: VoidSpan[]): VoidSpan[] {
  const res: VoidSpan[] = [];
  let ia = 0;
  let ib = 0;
  while (ia < a.length && ib < b.length) {
    const lo = Math.max(a[ia][0], b[ib][0]);
    const hi = Math.min(a[ia][1], b[ib][1]);
    if (hi - lo > 0.25) {
      res.push([lo, hi]);
    }
    if (a[ia][1] < b[ib][1]) {
      ia++;
    } else {
      ib++;
    }
  }
  return res;
}

function mergeVoidSpans(spans: VoidSpan[]): VoidSpan[] {
  if (spans.length === 0) return [];
  const sorted = [...spans].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: VoidSpan[] = [[sorted[0][0], sorted[0][1]]];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    const last = merged[merged.length - 1];
    if (cur[0] <= last[1] + 0.25) {
      if (cur[1] > last[1]) last[1] = cur[1];
    } else {
      merged.push([cur[0], cur[1]]);
    }
  }
  return merged;
}

function subtractVoidSpans(a: VoidSpan[], b: VoidSpan[]): VoidSpan[] {
  if (a.length === 0) return [];
  if (b.length === 0) return a.map(([lo, hi]) => [lo, hi] as VoidSpan);
  const res: VoidSpan[] = [];
  for (const [aLo, aHi] of a) {
    let cur = aLo;
    for (const [bLo, bHi] of b) {
      if (bHi <= cur + 0.1) continue;
      if (bLo >= aHi - 0.1) break;
      if (bLo > cur + 0.25) {
        res.push([cur, Math.min(aHi, bLo)]);
      }
      cur = Math.max(cur, bHi);
      if (cur >= aHi - 0.25) break;
    }
    if (aHi - cur > 0.25) {
      res.push([cur, aHi]);
    }
  }
  return res;
}

const OXIDATION_CONSUMED_RATIO = 0.46;
const OXIDATION_ADDED_RATIO = 0.54;
const DEAL_GROVE_A_NM = 150;

/**
 * Deal-Grove oxidation kinetics when silicon already has existing oxide thickness x₀.
 * Bare Si (x₀ = 0) yields targetThickness; thicker existing oxide slows incremental growth:
 * ΔT(x₀) = [sqrt((2·x₀ + A)² + 4·(T₀² + A·T₀)) - (2·x₀ + A)] / 2.
 */
function computeDealGroveDelta(
  targetThickness: number,
  existingOxideThickness: number
): number {
  if (targetThickness <= 0) return 0;
  if (existingOxideThickness <= 0.05) return targetThickness;
  const bTerm = 2 * existingOxideThickness + DEAL_GROVE_A_NM;
  const cTerm =
    targetThickness * targetThickness + DEAL_GROVE_A_NM * targetThickness;
  return Math.max(0, 0.5 * (Math.sqrt(bTerm * bTerm + 4 * cTerm) - bTerm));
}

function spanContainsPoint(
  spans: VoidSpan[],
  y: number,
  tol: number = 0.5
): boolean {
  for (let i = 0; i < spans.length; i++) {
    if (spans[i][0] <= y + tol && spans[i][1] >= y - tol) return true;
  }
  return false;
}

function spanContainsInterval(
  spans: VoidSpan[],
  lo: number,
  hi: number,
  tol: number = 0.5
): boolean {
  const a = Math.min(lo, hi);
  const b = Math.max(lo, hi);
  for (let i = 0; i < spans.length; i++) {
    if (spans[i][0] <= a + tol && spans[i][1] >= b - tol) return true;
  }
  return false;
}

/**
 * Thermal oxidation of silicon (46% Si consumed / 54% added outward thickness)
 * with Deal-Grove slowdown beneath pre-existing silicon oxide layers and diffusion
 * blocking under non-oxide barriers (Si₃N₄, metals, photoresists, etc.).
 */
function applyThermalOxidationSide(
  columns: ColumnProfile[],
  step: ProcessStep,
  materials: Material[],
  totalWidth: number,
  targetSide: 'front' | 'back',
  thickness: number,
  matId: string,
  scallopWalls: ScallopWall[] = []
): void {
  const n = columns.length;
  if (n === 0 || thickness <= 0) return;
  const dx = totalWidth / Math.max(1, n);

  const matById = new Map(materials.map((m) => [m.id, m]));
  const isSiMatId = (id: string): boolean => {
    const m = matById.get(id);
    return m ? isThermalOxidizableSiliconMaterial(m) : false;
  };
  const isOxideMatId = (id: string): boolean => {
    const m = matById.get(id);
    return m ? isSiliconOxideMaterial(m) : false;
  };

  let globalMinY = Infinity;
  let globalMaxY = -Infinity;
  const origSortedSegs: MaterialSegment[][] = new Array(n);
  const origSolids: VoidSpan[][] = new Array(n);
  const origSiSpans: VoidSpan[][] = new Array(n);
  const origOxideSpans: VoidSpan[][] = new Array(n);

  for (let i = 0; i < n; i++) {
    const segs = [...columns[i].segments]
      .map((s) => ({ ...s }))
      .sort((a, b) => a.yBottom - b.yBottom);
    origSortedSegs[i] = segs;
    const solidRaw: VoidSpan[] = [];
    const siRaw: VoidSpan[] = [];
    const oxRaw: VoidSpan[] = [];
    for (const s of segs) {
      if (s.yBottom < globalMinY) globalMinY = s.yBottom;
      if (s.yTop > globalMaxY) globalMaxY = s.yTop;
      if (s.yTop - s.yBottom > 0.1) {
        solidRaw.push([s.yBottom, s.yTop]);
        if (isSiMatId(s.materialId)) {
          siRaw.push([s.yBottom, s.yTop]);
        } else if (isOxideMatId(s.materialId)) {
          oxRaw.push([s.yBottom, s.yTop]);
        }
      }
    }
    origSolids[i] = mergeVoidSpans(solidRaw);
    origSiSpans[i] = mergeVoidSpans(siRaw);
    origOxideSpans[i] = mergeVoidSpans(oxRaw);
  }
  if (globalMinY === Infinity) return;

  const origOpenVoids = extractOpenVoidsFromSolids(
    origSolids,
    targetSide,
    globalMinY,
    globalMaxY
  );

  // Shortest distance through contiguous SiO₂ from (colIdx, y) to any chamber-reachable open void
  const findOxideDiffusionDist = (
    colIdx: number,
    y: number,
    maxSearch: number
  ): number => {
    let best = Infinity;
    const voidsC = origOpenVoids[colIdx];
    const oxC = origOxideSpans[colIdx];
    for (let vi = 0; vi < voidsC.length; vi++) {
      const [vBot, vTop] = voidsC[vi];
      if (vBot <= y + 0.5 && vTop >= y - 0.5) return 0;
      if (vBot > y && vBot < Infinity && spanContainsInterval(oxC, y, vBot)) {
        best = Math.min(best, vBot - y);
      }
      if (vTop < y && vTop > -Infinity && spanContainsInterval(oxC, vTop, y)) {
        best = Math.min(best, y - vTop);
      }
    }

    const searchLimit = Math.min(best, maxSearch);
    const maxCols = Math.ceil(searchLimit / dx) + 1;
    for (const dir of [-1, 1] as const) {
      for (let stepCols = 1; stepCols <= maxCols; stepCols++) {
        const horizMin = (stepCols - 1) * dx;
        if (horizMin >= best) break;
        const k = colIdx + dir * stepCols;
        if (k < 0 || k >= n) break;

        const voidsK = origOpenVoids[k];
        const oxK = origOxideSpans[k];
        for (let vi = 0; vi < voidsK.length; vi++) {
          const [vkBot, vkTop] = voidsK[vi];
          if (vkBot <= y + 0.5 && vkTop >= y - 0.5) {
            best = Math.min(best, horizMin);
            break;
          }
          if (vkBot > y && vkBot < Infinity && spanContainsInterval(oxK, y, vkBot)) {
            const dDiag = Math.hypot((stepCols - 0.5) * dx, vkBot - y);
            if (dDiag < best) best = dDiag;
          }
          if (vkTop < y && vkTop > -Infinity && spanContainsInterval(oxK, vkTop, y)) {
            const dDiag = Math.hypot((stepCols - 0.5) * dx, y - vkTop);
            if (dDiag < best) best = dDiag;
          }
        }
        if (!spanContainsPoint(oxK, y, 0.5)) break;
      }
    }
    return best;
  };

  // Shortest distance through contiguous SiO₂ from exposed oxide point (colIdx, y) to any oxidizable Si
  const findNearestSiDistThroughOxide = (
    colIdx: number,
    y: number,
    maxSearch: number
  ): number => {
    let best = Infinity;
    const oxC = origOxideSpans[colIdx];
    const siC = origSiSpans[colIdx];
    for (let si = 0; si < siC.length; si++) {
      const [sBot, sTop] = siC[si];
      if (sBot <= y + 0.5 && sTop >= y - 0.5) return 0;
      if (sTop <= y + 0.5 && spanContainsInterval(oxC, sTop, y)) {
        best = Math.min(best, Math.max(0, y - sTop));
      }
      if (sBot >= y - 0.5 && spanContainsInterval(oxC, y, sBot)) {
        best = Math.min(best, Math.max(0, sBot - y));
      }
    }

    const searchLimit = Math.min(best, maxSearch);
    const maxCols = Math.ceil(searchLimit / dx) + 1;
    for (const dir of [-1, 1] as const) {
      for (let stepCols = 1; stepCols <= maxCols; stepCols++) {
        const horizMin = (stepCols - 1) * dx;
        if (horizMin >= best) break;
        const k = colIdx + dir * stepCols;
        if (k < 0 || k >= n) break;

        const siK = origSiSpans[k];
        const oxK = origOxideSpans[k];
        for (let si = 0; si < siK.length; si++) {
          const [sBot, sTop] = siK[si];
          if (sBot <= y + 0.5 && sTop >= y - 0.5) {
            best = Math.min(best, horizMin);
            break;
          }
          if (sTop <= y + 0.5 && spanContainsInterval(oxK, sTop, y)) {
            const dDiag = Math.hypot((stepCols - 0.5) * dx, Math.max(0, y - sTop));
            if (dDiag < best) best = dDiag;
          }
          if (sBot >= y - 0.5 && spanContainsInterval(oxK, y, sBot)) {
            const dDiag = Math.hypot((stepCols - 0.5) * dx, Math.max(0, sBot - y));
            if (dDiag < best) best = dDiag;
          }
        }
        if (!spanContainsPoint(oxK, y, 0.5)) break;
      }
    }
    return best;
  };

  interface VertOxOp {
    dir: 'up' | 'down';
    ySiOld: number;
    ySiNew: number;
    vEdge: number;
    added: number;
    hasExistingOxide: boolean;
  }

  const siErodeCuts: VoidSpan[][] = Array.from({ length: n }, () => []);
  const bareErodeCuts: VoidSpan[][] = Array.from({ length: n }, () => []);
  const vertOps: VertOxOp[][] = Array.from({ length: n }, () => []);
  const maxOxSearch = Math.max(thickness * 6, 3000);

  // 1. Vertical oxidation at every chamber-reachable Si / (Oxide + Si) horizontal interface
  for (let i = 0; i < n; i++) {
    const segs = origSortedSegs[i];
    const voids = origOpenVoids[i];
    if (segs.length === 0 || voids.length === 0) continue;

    for (let vi = 0; vi < voids.length; vi++) {
      const [vBot, vTop] = voids[vi];

      let floorOp: {
        ySiOld: number;
        consumed: number;
        added: number;
        hasExistingOxide: boolean;
        isUnderPillar: boolean;
      } | null = null;

      if (vBot > -Infinity) {
        let idx = -1;
        for (let s = segs.length - 1; s >= 0; s--) {
          if (segs[s].yTop <= vBot + 0.5) {
            if (vBot - segs[s].yTop <= 0.5) idx = s;
            break;
          }
        }
        let xVert = 0;
        let expectedTop = vBot;
        while (idx >= 0 && Math.abs(segs[idx].yTop - expectedTop) <= 0.5) {
          if (isOxideMatId(segs[idx].materialId)) {
            xVert += Math.max(0, segs[idx].yTop - segs[idx].yBottom);
            expectedTop = segs[idx].yBottom;
            idx--;
          } else {
            break;
          }
        }
        if (
          idx >= 0 &&
          Math.abs(segs[idx].yTop - expectedTop) <= 0.5 &&
          isSiMatId(segs[idx].materialId)
        ) {
          const ySiOld = segs[idx].yTop;
          const siSpan = origSiSpans[i].find(
            ([sb, st]) => sb <= ySiOld + 0.5 && st >= ySiOld - 0.5
          );
          const availSi = siSpan ? Math.max(0, ySiOld - siSpan[0]) : 0;
          if (availSi > 0.1) {
            const dOx =
              xVert <= 0.25
                ? 0
                : Math.min(xVert, findOxideDiffusionDist(i, ySiOld, xVert));
            const isUnderPillar = xVert > 10 && dOx + 1.5 * dx < xVert;
            const delta = computeDealGroveDelta(thickness, dOx);
            const consumed = Math.min(availSi, OXIDATION_CONSUMED_RATIO * delta);
            const actualDelta = consumed / OXIDATION_CONSUMED_RATIO;
            const added = actualDelta - consumed;
            floorOp = {
              ySiOld,
              consumed,
              added,
              hasExistingOxide: xVert > 0.25,
              isUnderPillar,
            };
          }
        }
      }

      let ceilOp: {
        ySiOld: number;
        consumed: number;
        added: number;
        hasExistingOxide: boolean;
        isUnderPillar: boolean;
      } | null = null;

      if (vTop < Infinity) {
        let idx = -1;
        for (let s = 0; s < segs.length; s++) {
          if (segs[s].yBottom >= vTop - 0.5) {
            if (segs[s].yBottom - vTop <= 0.5) idx = s;
            break;
          }
        }
        let xVert = 0;
        let expectedBot = vTop;
        while (idx >= 0 && idx < segs.length && Math.abs(segs[idx].yBottom - expectedBot) <= 0.5) {
          if (isOxideMatId(segs[idx].materialId)) {
            xVert += Math.max(0, segs[idx].yTop - segs[idx].yBottom);
            expectedBot = segs[idx].yTop;
            idx++;
          } else {
            break;
          }
        }
        if (
          idx >= 0 &&
          idx < segs.length &&
          Math.abs(segs[idx].yBottom - expectedBot) <= 0.5 &&
          isSiMatId(segs[idx].materialId)
        ) {
          const ySiOld = segs[idx].yBottom;
          const siSpan = origSiSpans[i].find(
            ([sb, st]) => sb <= ySiOld + 0.5 && st >= ySiOld - 0.5
          );
          const availSi = siSpan ? Math.max(0, siSpan[1] - ySiOld) : 0;
          if (availSi > 0.1) {
            const dOx =
              xVert <= 0.25
                ? 0
                : Math.min(xVert, findOxideDiffusionDist(i, ySiOld, xVert));
            const isUnderPillar = xVert > 10 && dOx + 1.5 * dx < xVert;
            const delta = computeDealGroveDelta(thickness, dOx);
            const consumed = Math.min(availSi, OXIDATION_CONSUMED_RATIO * delta);
            const actualDelta = consumed / OXIDATION_CONSUMED_RATIO;
            const added = actualDelta - consumed;
            ceilOp = {
              ySiOld,
              consumed,
              added,
              hasExistingOxide: xVert > 0.25,
              isUnderPillar,
            };
          }
        }
      }

      if (vBot > -Infinity && vTop < Infinity) {
        const gap = Math.max(0, vTop - vBot);
        const fAdd = floorOp && !floorOp.isUnderPillar ? floorOp.added : 0;
        const cAdd = ceilOp && !ceilOp.isUnderPillar ? ceilOp.added : 0;
        if (fAdd + cAdd > gap && fAdd + cAdd > 0) {
          const k = gap / (fAdd + cAdd);
          if (floorOp && !floorOp.isUnderPillar) floorOp.added *= k;
          if (ceilOp && !ceilOp.isUnderPillar) ceilOp.added *= k;
        }
      }

      if (floorOp) {
        if (floorOp.consumed > 0.1) {
          siErodeCuts[i].push([floorOp.ySiOld - floorOp.consumed, floorOp.ySiOld]);
          if (!floorOp.hasExistingOxide) {
            bareErodeCuts[i].push([floorOp.ySiOld - floorOp.consumed, floorOp.ySiOld]);
          }
        }
        if (!floorOp.isUnderPillar) {
          vertOps[i].push({
            dir: 'up',
            ySiOld: floorOp.ySiOld,
            ySiNew: floorOp.ySiOld - floorOp.consumed,
            vEdge: vBot,
            added: floorOp.added,
            hasExistingOxide: floorOp.hasExistingOxide,
          });
        }
      }
      if (ceilOp) {
        if (ceilOp.consumed > 0.1) {
          siErodeCuts[i].push([ceilOp.ySiOld, ceilOp.ySiOld + ceilOp.consumed]);
          if (!ceilOp.hasExistingOxide) {
            bareErodeCuts[i].push([ceilOp.ySiOld, ceilOp.ySiOld + ceilOp.consumed]);
          }
        }
        if (!ceilOp.isUnderPillar) {
          vertOps[i].push({
            dir: 'down',
            ySiOld: ceilOp.ySiOld,
            ySiNew: ceilOp.ySiOld + ceilOp.consumed,
            vEdge: vTop,
            added: ceilOp.added,
            hasExistingOxide: ceilOp.hasExistingOxide,
          });
        }
      }
    }
  }

  // 2. 2D sidewall & concave-corner silicon consumption (0.46 * ΔT)
  for (let i = 0; i < n; i++) {
    const siList = origSiSpans[i];
    if (siList.length === 0) continue;

    for (const dir of [-1, 1] as const) {
      const adj = i + dir;
      if (adj < 0 || adj >= n) continue;

      const siWallSpans = subtractVoidSpans(siList, origSiSpans[adj]);
      if (siWallSpans.length === 0) continue;

      const bareWalls = intersectVoidSpans(siWallSpans, origOpenVoids[adj]);
      for (const [wBot, wTop] of bareWalls) {
        const rc = OXIDATION_CONSUMED_RATIO * thickness;
        if (rc <= 0.1) continue;
        const openBotCorner = origOpenVoids[adj].some(
          (v) => Math.abs(v[0] - wBot) < 0.5 && v[1] > wBot
        );
        const openTopCorner = origOpenVoids[adj].some(
          (v) => Math.abs(v[1] - wTop) < 0.5 && v[0] < wTop
        );
        const maxSteps = Math.max(0, Math.floor(rc / dx));
        for (let stepCols = 0; stepCols <= maxSteps; stepCols++) {
          const distX = (stepCols + 0.5) * dx;
          if (distX > rc) break;
          const k = i - dir * stepCols;
          if (k < 0 || k >= n) break;
          const dropY = Math.sqrt(Math.max(0, rc * rc - distX * distX));
          const cutBot = wBot - (openBotCorner ? dropY : 0);
          const cutTop = wTop + (openTopCorner ? dropY : 0);
          clipSpanToIntervals(cutBot, cutTop, origSiSpans[k], siErodeCuts[k]);
          clipSpanToIntervals(cutBot, cutTop, origSiSpans[k], bareErodeCuts[k]);
        }
      }

      const oxWalls = intersectVoidSpans(siWallSpans, origOxideSpans[adj]);
      for (const [wBot, wTop] of oxWalls) {
        const slices = Math.max(
          1,
          Math.min(12, Math.ceil((wTop - wBot) / Math.max(dx * 2, 40)))
        );
        for (let s = 0; s < slices; s++) {
          const sb = wBot + ((wTop - wBot) * s) / slices;
          const st = wBot + ((wTop - wBot) * (s + 1)) / slices;
          const dOx = findOxideDiffusionDist(i, 0.5 * (sb + st), maxOxSearch);
          if (!Number.isFinite(dOx)) continue;
          const delta = computeDealGroveDelta(thickness, dOx);
          const rc = OXIDATION_CONSUMED_RATIO * delta;
          if (rc <= 0.1) continue;
          const maxSteps = Math.max(0, Math.floor(rc / dx));
          for (let stepCols = 0; stepCols <= maxSteps; stepCols++) {
            if ((stepCols + 0.5) * dx > rc) break;
            const k = i - dir * stepCols;
            if (k < 0 || k >= n) break;
            clipSpanToIntervals(sb, st, origSiSpans[k], siErodeCuts[k]);
          }
        }
      }
    }
  }

  // 3. Apply Si consumption & horizontal oxide shifts per column
  const consumedSiSpans: VoidSpan[][] = Array.from({ length: n }, () => []);
  const bareConsumedSiSpans: VoidSpan[][] = Array.from({ length: n }, () => []);
  const remainingSiSpans: VoidSpan[][] = Array.from({ length: n }, () => []);
  const interfacialOxSpans: VoidSpan[][] = Array.from({ length: n }, () => []);
  const workingSegs: MaterialSegment[][] = origSortedSegs.map((list) =>
    list.map((s) => ({ ...s }))
  );

  for (let i = 0; i < n; i++) {
    const cuts = mergeVoidSpans(siErodeCuts[i]);
    const consumed = intersectVoidSpans(origSiSpans[i], cuts);
    consumedSiSpans[i] = consumed;
    bareConsumedSiSpans[i] = intersectVoidSpans(
      origSiSpans[i],
      mergeVoidSpans(bareErodeCuts[i])
    );
    const remSi = subtractVoidSpans(origSiSpans[i], consumed);
    remainingSiSpans[i] = remSi;

    if (consumed.length > 0) {
      const nextSegs: MaterialSegment[] = [];
      for (const seg of workingSegs[i]) {
        if (!isSiMatId(seg.materialId)) {
          nextSegs.push(seg);
          continue;
        }
        const pieces = subtractVoidSpans([[seg.yBottom, seg.yTop]], consumed);
        for (const [pBot, pTop] of pieces) {
          nextSegs.push({
            ...seg,
            yBottom: pBot,
            yTop: pTop,
          });
        }
      }
      workingSegs[i] = nextSegs;
    }

    for (const op of vertOps[i]) {
      if (op.hasExistingOxide && op.added > 0.1) {
        const rangeBot = op.dir === 'up' ? op.ySiOld - 0.25 : op.vEdge - 0.25;
        const rangeTop = op.dir === 'up' ? op.vEdge + 0.25 : op.ySiOld + 0.25;
        const dyShift = op.dir === 'up' ? op.added : -op.added;
        for (const seg of workingSegs[i]) {
          if (
            isOxideMatId(seg.materialId) &&
            seg.yBottom >= rangeBot &&
            seg.yTop <= rangeTop
          ) {
            seg.yBottom += dyShift;
            seg.yTop += dyShift;
          }
        }
        if (op.dir === 'up') {
          interfacialOxSpans[i].push([op.ySiNew, op.ySiOld + op.added]);
        } else {
          interfacialOxSpans[i].push([op.ySiOld - op.added, op.ySiNew]);
        }
      } else if (!op.hasExistingOxide) {
        const stillHasSiAtFace = spanContainsPoint(remSi, op.ySiNew, 0.75);
        if (stillHasSiAtFace) {
          if (op.dir === 'up') {
            interfacialOxSpans[i].push([op.ySiNew, op.vEdge + op.added]);
          } else {
            interfacialOxSpans[i].push([op.vEdge - op.added, op.ySiNew]);
          }
        }
      }
    }
  }

  // Track active ScallopWalls for inward Si recession + outer oxide pinch-off & propagation
  interface ActiveOxWallTracker {
    w: ScallopWall;
    kind: 'si' | 'oxide-outer';
    dir: 1 | -1;
    dOx: number;
    delta: number;
    consumed: number;
    added: number;
    sampleYs: number[];
    openTau: Float64Array;
    topExposedToAmbient: boolean;
  }
  const activeWalls: ActiveOxWallTracker[] = [];
  if (scallopWalls && scallopWalls.length > 0) {
    for (const w of scallopWalls) {
      if (w.targetSide !== targetSide) continue;
      const wallHeight = Math.abs(w.yBot - w.yTop);
      if (wallHeight <= 5) continue;
      const dir: 1 | -1 = w.wallSide === 'left' ? 1 : -1;
      const yMid = 0.5 * (w.yTop + w.yBot);
      const xBaseMid = evalWallXAtY(w, yMid);
      const cSolid = Math.max(
        0,
        Math.min(n - 1, Math.floor((xBaseMid - dir * dx * 0.45) / dx))
      );
      const wallSeg = origSortedSegs[cSolid].find(
        (s) => s.yBottom <= yMid + 1 && s.yTop >= yMid - 1
      );
      if (!wallSeg) continue;

      const isSiWall = isSiMatId(wallSeg.materialId);
      const isOxWall = !isSiWall && isOxideMatId(wallSeg.materialId);
      if (!isSiWall && !isOxWall) continue;

      const cProbeA = Math.max(
        0,
        Math.min(n - 1, Math.floor((xBaseMid + dir * dx * 0.55) / dx))
      );
      const cProbeB = Math.max(
        0,
        Math.min(n - 1, Math.floor((xBaseMid + dir * dx * 1.1) / dx))
      );
      const touchesOpenVoid =
        voidContainsY(origOpenVoids[cProbeA], yMid) ||
        voidContainsY(origOpenVoids[cProbeB], yMid);

      let kind: 'si' | 'oxide-outer' | null = null;
      let dOx = Infinity;
      if (isSiWall) {
        dOx = findOxideDiffusionDist(cSolid, yMid, maxOxSearch);
        if (Number.isFinite(dOx)) kind = 'si';
      } else if (isOxWall && touchesOpenVoid) {
        dOx = findNearestSiDistThroughOxide(cSolid, yMid, maxOxSearch);
        if (Number.isFinite(dOx)) kind = 'oxide-outer';
      }
      if (!kind) continue;

      const delta = computeDealGroveDelta(thickness, dOx);
      const consumed = OXIDATION_CONSUMED_RATIO * delta;
      const added = OXIDATION_ADDED_RATIO * delta;
      if (delta <= 0.25) continue;

      const topVoidCheck = findContainingVoid(origOpenVoids[cSolid], w.yTop, 2);
      const topExposedToAmbient =
        topVoidCheck !== null &&
        (targetSide === 'front'
          ? topVoidCheck[1] === Infinity
          : topVoidCheck[0] === -Infinity);

      const numSamples = 9;
      const sampleYs: number[] = [];
      for (let s = 0; s < numSamples; s++) {
        const frac = (s + 0.5) / numSamples;
        sampleYs.push(w.yTop + frac * (w.yBot - w.yTop));
      }
      activeWalls.push({
        w,
        kind,
        dir,
        dOx,
        delta,
        consumed,
        added,
        sampleYs,
        openTau: new Float64Array(numSamples),
        topExposedToAmbient,
      });
    }
  }

  // 4. Build initial solids post-shift & run 2D progressive Huygens outward growth
  const currentSolids: VoidSpan[][] = Array.from({ length: n }, (_, i) => {
    const raw: VoidSpan[] = [];
    for (const s of workingSegs[i]) {
      if (s.yTop - s.yBottom > 0.1) raw.push([s.yBottom, s.yTop]);
    }
    for (const c of consumedSiSpans[i]) raw.push(c);
    for (const v of interfacialOxSpans[i]) raw.push(v);
    return mergeVoidSpans(raw);
  });

  // Identify 2D Huygens outward seeds:
  // (A) Bare exposed remaining-Si boundaries (radius = thickness)
  // (B) Exposed outer oxide boundaries NOT lifted by vertOps (radius = 0.54 * ΔT(d_ox))
  interface HuygensSeed {
    col: number;
    sBot: number;
    sTop: number;
    radius: number;
    topOpen: boolean;
    botOpen: boolean;
    sourceMatId: string;
    wallThickness: number;
    allowIntoConsumed: boolean;
  }
  const seeds: HuygensSeed[] = [];

  for (let i = 0; i < n; i++) {
    const voidsI = origOpenVoids[i];

    // (A) Remaining bare Si segments with exposed top/bottom/wall
    for (const [sBot, sTop] of remainingSiSpans[i]) {
      if (sTop - sBot <= 0.25) continue;
      // Only seed bare-Si 2D Huygens growth where Si actually touched origOpenVoids directly
      const topVoidI = voidsI.find((v) => Math.abs(v[0] - sTop) < 1);
      const botVoidI = voidsI.find((v) => Math.abs(v[1] - sBot) < 1);

      let touchesBareSidewall = false;
      for (const dir of [-1, 1] as const) {
        const adj = i + dir;
        if (adj < 0 || adj >= n) continue;
        if (
          intersectVoidSpans([[sBot, sTop]], origOpenVoids[adj]).length > 0 ||
          intersectVoidSpans([[sBot, sTop]], bareConsumedSiSpans[adj]).length > 0
        ) {
          touchesBareSidewall = true;
          break;
        }
      }

      // Check top/bottom corner next to bare Si erosion
      const topWasBare =
        Boolean(topVoidI) ||
        origSortedSegs[i].some(
          (s) =>
            isSiMatId(s.materialId) &&
            voidsI.some((v) => Math.abs(v[0] - s.yTop) < 0.5) &&
            Math.abs(sTop - (s.yTop - OXIDATION_CONSUMED_RATIO * thickness)) < 1.5
        );
      const botWasBare =
        Boolean(botVoidI) ||
        origSortedSegs[i].some(
          (s) =>
            isSiMatId(s.materialId) &&
            voidsI.some((v) => Math.abs(v[1] - s.yBottom) < 0.5) &&
            Math.abs(sBot - (s.yBottom + OXIDATION_CONSUMED_RATIO * thickness)) < 1.5
        );

      if (touchesBareSidewall || topWasBare || botWasBare) {
        seeds.push({
          col: i,
          sBot,
          sTop,
          radius: thickness,
          topOpen: topWasBare,
          botOpen: botWasBare,
          sourceMatId: matId,
          wallThickness: 0,
          allowIntoConsumed: true,
        });
      }
    }

    // (B) Exposed outer SiO₂ faces (e.g., oxide-lined trench sidewalls & top shoulders under pillars)
    for (const seg of origSortedSegs[i]) {
      if (!isOxideMatId(seg.materialId)) continue;
      const sBot = seg.yBottom;
      const sTop = seg.yTop;
      if (sTop - sBot <= 0.25) continue;

      const topVoidI = voidsI.find((v) => Math.abs(v[0] - sTop) < 0.5);
      const botVoidI = voidsI.find((v) => Math.abs(v[1] - sBot) < 0.5);

      const hasVertUp = vertOps[i].some(
        (op) => op.dir === 'up' && Math.abs(op.vEdge - sTop) < 1
      );
      const hasVertDown = vertOps[i].some(
        (op) => op.dir === 'down' && Math.abs(op.vEdge - sBot) < 1
      );

      let hasExposedSide = false;
      let estWallThick = sTop - sBot;
      for (const dir of [-1, 1] as const) {
        const adj = i + dir;
        if (adj < 0 || adj >= n) continue;
        if (intersectVoidSpans([[sBot, sTop]], origOpenVoids[adj]).length > 0) {
          hasExposedSide = true;
          // Estimate horizontal oxide wall thickness in -dir back to Si
          let wCols = 1;
          const yProbe = 0.5 * (sBot + sTop);
          while (wCols * dx < maxOxSearch) {
            const k = i - dir * wCols;
            if (k < 0 || k >= n) break;
            if (spanContainsPoint(origOxideSpans[k], yProbe, 0.5)) {
              wCols++;
            } else {
              break;
            }
          }
          estWallThick = wCols * dx;
          break;
        }
      }

      const needTopOut = Boolean(topVoidI) && !hasVertUp;
      const needBotOut = Boolean(botVoidI) && !hasVertDown;
      if (!hasExposedSide && !needTopOut && !needBotOut) continue;

      const yRef = needTopOut
        ? sTop
        : needBotOut
          ? sBot
          : 0.5 * (sBot + sTop);
      const dSi = findNearestSiDistThroughOxide(i, yRef, maxOxSearch);
      if (!Number.isFinite(dSi)) continue;

      const delta = computeDealGroveDelta(thickness, dSi);
      const rOut = OXIDATION_ADDED_RATIO * delta;
      if (rOut <= 0.25) continue;

      seeds.push({
        col: i,
        sBot,
        sTop,
        radius: rOut,
        topOpen: Boolean(topVoidI),
        botOpen: Boolean(botVoidI),
        sourceMatId: seg.materialId,
        wallThickness: estWallThick,
        allowIntoConsumed: false,
      });

      // If an exposed sidewall oxide is a different material (e.g. PECVD SiO₂) than thermal oxide,
      // convert its inner rOut-thick strip bordering consumed Si into matId so thermal oxide grows
      // cleanly at the Si/SiO₂ interface while the existing oxide shifts outward.
      if (hasExposedSide && seg.materialId !== matId) {
        for (const dir of [-1, 1] as const) {
          const adj = i + dir;
          if (adj < 0 || adj >= n) continue;
          if (intersectVoidSpans([[sBot, sTop]], origOpenVoids[adj]).length === 0) {
            continue;
          }
          const innerCount = Math.max(
            0,
            Math.min(
              Math.ceil(estWallThick / dx),
              Math.floor(Math.min(estWallThick, rOut) / dx + 0.5)
            )
          );
          const oxStartCol = i - dir * Math.max(0, Math.round(estWallThick / dx) - 1);
          for (let stepIn = 0; stepIn < innerCount; stepIn++) {
            const cSwap = oxStartCol + dir * stepIn;
            if (cSwap < 0 || cSwap >= n) break;
            if (vertOps[cSwap].some((op) => op.hasExistingOxide)) continue;
            for (const wSeg of workingSegs[cSwap]) {
              if (
                wSeg.materialId === seg.materialId &&
                wSeg.yTop > sBot + 0.25 &&
                wSeg.yBottom < sTop - 0.25
              ) {
                wSeg.materialId = matId;
                wSeg.stepId = step.id;
              }
            }
          }
          break;
        }
      }
    }
  }

  const corridorAllowed: VoidSpan[][] = Array.from({ length: n }, (_, i) =>
    mergeVoidSpans([...origOpenVoids[i], ...consumedSiSpans[i]])
  );

  const maxOutRadius = seeds.reduce((acc, s) => Math.max(acc, s.radius), thickness);
  const stepBudget = Math.max(4, Math.min(12, dx * 0.4));
  const numSteps =
    maxOutRadius <= 1
      ? 1
      : Math.max(4, Math.min(35, Math.ceil(maxOutRadius / stepBudget)));

  // Track material attribution for outer oxide-wall expansion when sourceMatId !== matId
  const customOuterSpans: Array<{ bot: number; top: number; matId: string }[]> =
    Array.from({ length: n }, () => []);

  for (let m = 1; m <= numSteps; m++) {
    const prevFrac = (m - 1) / numSteps;
    const scale = m / numSteps;
    const reachableVoids = extractOpenVoidsFromSolids(
      currentSolids,
      targetSide,
      globalMinY,
      globalMaxY
    );

    // Track per-wall openness for outer oxide walls before step m expansion
    for (const aw of activeWalls) {
      const targetOut = aw.kind === 'si' ? aw.delta : aw.added;
      const baseXOffset = aw.kind === 'si' ? -aw.dir * aw.consumed : 0;
      const probeOffset = Math.max(
        dx * 0.55,
        prevFrac * targetOut + dx * 0.35
      );
      for (let s = 0; s < aw.sampleYs.length; s++) {
        const ys = aw.sampleYs[s];
        const xBase = evalWallXAtY(aw.w, ys) + baseXOffset;
        const cProbe1 = Math.max(
          0,
          Math.min(n - 1, Math.floor((xBase + aw.dir * probeOffset) / dx))
        );
        const cProbe2 = Math.max(
          0,
          Math.min(
            n - 1,
            Math.floor((xBase + aw.dir * (probeOffset + dx * 0.6)) / dx)
          )
        );
        if (
          voidContainsY(reachableVoids[cProbe1], ys) ||
          voidContainsY(reachableVoids[cProbe2], ys)
        ) {
          aw.openTau[s] = scale * targetOut;
        }
      }
    }

    const stepGrown: VoidSpan[][] = Array.from({ length: n }, () => []);

    for (const seed of seeds) {
      const i = seed.col;
      const r = scale * seed.radius;
      if (r <= 0.25) continue;

      const sBot = seed.sBot;
      const sTop = seed.sTop;
      const colRadius = Math.max(1, Math.ceil(r / dx + 0.5));
      const voidsI = seed.allowIntoConsumed ? corridorAllowed[i] : origOpenVoids[i];
      const topV = voidsI.find((v) => Math.abs(v[0] - sTop) < 1);
      const botV = voidsI.find((v) => Math.abs(v[1] - sBot) < 1);

      // Vertical expansion from seed column itself (for oxide shoulder top/bot not handled by vertOps)
      if (seed.topOpen && topV) {
        const yEnd = Math.min(topV[1], sTop + r);
        if (yEnd > sTop + 0.25) {
          clipSpanToIntervals(sTop, yEnd, reachableVoids[i], stepGrown[i]);
        }
      }
      if (seed.botOpen && botV) {
        const yStart = Math.max(botV[0], sBot - r);
        if (sBot > yStart + 0.25) {
          clipSpanToIntervals(yStart, sBot, reachableVoids[i], stepGrown[i]);
        }
      }

      const initCorridor: VoidSpan[] = [
        [botV ? botV[0] : sBot, topV ? topV[1] : sTop],
      ];

      for (const dir of [-1, 1] as const) {
        const adj = i + dir;
        if (adj < 0 || adj >= n) continue;

        const corrGrid = seed.allowIntoConsumed ? corridorAllowed : origOpenVoids;
        const wallSpans = intersectVoidSpans([[sBot, sTop]], corrGrid[adj]);
        const hasExposedWall = wallSpans.length > 0;
        let corridor: VoidSpan[] = initCorridor;

        for (let stepCols = 1; stepCols <= colRadius; stepCols++) {
          const k = i + dir * stepCols;
          if (k < 0 || k >= n) break;

          corridor = intersectVoidSpans(corridor, corrGrid[k]);
          if (corridor.length === 0) break;

          const emitIntervals =
            reachableVoids[k].length > 0
              ? intersectVoidSpans(corridor, reachableVoids[k])
              : [];
          if (emitIntervals.length === 0) continue;

          const distX = (stepCols - 0.5) * dx;
          const withinR = distX <= r;
          const dropFactor = withinR
            ? Math.sqrt(Math.max(0, 1 - (distX / r) * (distX / r)))
            : 0;

          if (hasExposedWall && withinR) {
            for (const [wBot, wTop] of wallSpans) {
              const extTop =
                seed.topOpen && Math.abs(wTop - sTop) < 1 ? r * dropFactor : 0;
              const extBot =
                seed.botOpen && Math.abs(wBot - sBot) < 1 ? r * dropFactor : 0;
              const prevCount = stepGrown[k].length;
              clipSpanToIntervals(
                wBot - extBot,
                wTop + extTop,
                emitIntervals,
                stepGrown[k]
              );
              if (
                seed.sourceMatId !== matId &&
                stepGrown[k].length > prevCount &&
                distX > Math.max(0, seed.radius - seed.wallThickness)
              ) {
                for (let idx = prevCount; idx < stepGrown[k].length; idx++) {
                  customOuterSpans[k].push({
                    bot: stepGrown[k][idx][0],
                    top: stepGrown[k][idx][1],
                    matId: seed.sourceMatId,
                  });
                }
              }
            }
          } else if (withinR) {
            if (seed.topOpen && topV) {
              clipSpanToIntervals(
                sTop,
                sTop + r * dropFactor,
                emitIntervals,
                stepGrown[k]
              );
            }
            if (seed.botOpen && botV) {
              clipSpanToIntervals(
                sBot - r * dropFactor,
                sBot,
                emitIntervals,
                stepGrown[k]
              );
            }
          }
        }
      }
    }

    for (let i = 0; i < n; i++) {
      if (stepGrown[i].length > 0) {
        currentSolids[i] = mergeVoidSpans([...currentSolids[i], ...stepGrown[i]]);
      }
    }
  }

  // Heal isolated 1-col corner pinholes enclosed on all sides
  for (let i = 1; i < n - 1; i++) {
    const solids = currentSolids[i];
    if (solids.length < 2) continue;
    const bridges: VoidSpan[] = [];
    for (let s = 0; s < solids.length - 1; s++) {
      const gBot = solids[s][1];
      const gTop = solids[s + 1][0];
      if (gTop - gBot > dx * 1.1 || gTop - gBot <= 0.1) continue;
      const wasOpen = origOpenVoids[i].some(
        ([ob, ot]) => ob <= gBot + 0.5 && ot >= gTop - 0.5
      );
      if (!wasOpen) continue;
      const leftSolid = currentSolids[i - 1].some(
        ([sb, st]) => sb <= gBot + 0.5 && st >= gTop - 0.5
      );
      const rightSolid = currentSolids[i + 1].some(
        ([sb, st]) => sb <= gBot + 0.5 && st >= gTop - 0.5
      );
      if (leftSolid && rightSolid) bridges.push([gBot, gTop]);
    }
    if (bridges.length > 0) {
      currentSolids[i] = mergeVoidSpans([...solids, ...bridges]);
    }
  }

  // 5. Commit updated segments per column without overlap
  for (let i = 0; i < n; i++) {
    const segs = workingSegs[i];
    const baseSolids = mergeVoidSpans(
      segs
        .filter((s) => s.yTop - s.yBottom > 0.1)
        .map((s) => [s.yBottom, s.yTop] as VoidSpan)
    );
    const grownIntervals = subtractVoidSpans(currentSolids[i], baseSolids);

    // Collect any non-matId outer oxide intervals (e.g., pushed PECVD oxide sidewall)
    const customList = customOuterSpans[i];
    const customIntervals: Array<{ bot: number; top: number; matId: string }> = [];
    if (customList.length > 0 && grownIntervals.length > 0) {
      const byMat = new Map<string, VoidSpan[]>();
      for (const c of customList) {
        const arr = byMat.get(c.matId) || [];
        arr.push([c.bot, c.top]);
        byMat.set(c.matId, arr);
      }
      for (const [cMatId, rawSpans] of byMat.entries()) {
        const clipped = intersectVoidSpans(mergeVoidSpans(rawSpans), grownIntervals);
        for (const [lo, hi] of clipped) {
          customIntervals.push({ bot: lo, top: hi, matId: cMatId });
        }
      }
    }

    let remainingMatIdSpans = grownIntervals;
    for (const c of customIntervals) {
      remainingMatIdSpans = subtractVoidSpans(remainingMatIdSpans, [[c.bot, c.top]]);
      segs.push({
        yBottom: c.bot,
        yTop: c.top,
        materialId: c.matId,
        stepId: step.id,
        side: targetSide,
      });
    }

    for (const [lo, hi] of remainingMatIdSpans) {
      segs.push({
        yBottom: lo,
        yTop: hi,
        materialId: matId,
        stepId: step.id,
        side: targetSide,
      });
    }

    segs.sort((a, b) => a.yBottom - b.yBottom);
    columns[i].segments = segs;
  }

  // 6. Update consumed Si ScallopWalls inward (-0.46 * ΔT) & emit outer oxide ScallopWalls (+0.54 * ΔT)
  if (activeWalls.length > 0 && scallopWalls) {
    const finalOpenVoids = extractOpenVoidsFromSolids(
      currentSolids,
      targetSide,
      globalMinY,
      globalMaxY
    );
    const rawFinalVoids: VoidSpan[][] = new Array(n);
    for (let i = 0; i < n; i++) {
      const segs = currentSolids[i];
      const v: VoidSpan[] = [];
      if (segs.length === 0) {
        v.push(
          targetSide === 'front' ? [globalMinY, Infinity] : [-Infinity, globalMaxY]
        );
      } else {
        if (targetSide === 'back') v.push([-Infinity, segs[0][0]]);
        for (let m = 0; m < segs.length - 1; m++) {
          if (segs[m + 1][0] - segs[m][1] > 1) {
            v.push([segs[m][1], segs[m + 1][0]]);
          }
        }
        if (targetSide === 'front') v.push([segs[segs.length - 1][1], Infinity]);
      }
      rawFinalVoids[i] = v;
    }

    const attenuateScallop = (d0: number, pitch: number, t: number): number => {
      if (d0 <= 0.5) return 0;
      const halfP = Math.max(2, pitch * 0.5);
      const R0 = (d0 * d0 + halfP * halfP) / (2 * d0);
      const R1 = R0 + t;
      const rad = Math.sqrt(Math.max(0, R1 * R1 - halfP * halfP));
      return Math.max(0, R1 - rad);
    };

    const computeWallCol = (
      xTopVal: number,
      xBotVal: number,
      wallSide: 'left' | 'right',
      isReentrant: boolean
    ): { colTop: number; colBot: number } => {
      const isVert = !isReentrant && Math.abs(xTopVal - xBotVal) <= 0.5;
      if (wallSide === 'left') {
        if (isVert) {
          const ct = Math.max(
            0,
            Math.min(n - 2, Math.floor(xTopVal / dx - 0.5 + 1e-6))
          );
          return { colTop: ct, colBot: ct + 1 };
        }
        const ct = Math.max(0, Math.min(n - 1, Math.floor((xTopVal - 1e-6) / dx)));
        const cb = isReentrant
          ? Math.max(0, Math.min(ct, Math.floor((xBotVal + 1e-6) / dx)))
          : Math.max(ct + 1, Math.min(n - 1, Math.ceil(xBotVal / dx - 0.5 - 1e-6)));
        return { colTop: ct, colBot: cb };
      }
      if (isVert) {
        const ct = Math.max(
          1,
          Math.min(n - 1, Math.ceil(xTopVal / dx - 0.5 - 1e-6))
        );
        return { colTop: ct, colBot: ct - 1 };
      }
      const ct = Math.max(0, Math.min(n - 1, Math.floor((xTopVal + 1e-6) / dx)));
      const cb = isReentrant
        ? Math.max(ct, Math.min(n - 1, Math.floor((xBotVal - 1e-6) / dx)))
        : Math.max(0, Math.min(ct - 1, Math.floor(xBotVal / dx - 0.5 + 1e-6)));
      return { colTop: ct, colBot: cb };
    };

    for (const aw of activeWalls) {
      const w = aw.w;
      const dir = aw.dir;

      // Shift Si interface wall inward by -dir * consumed (and adjust top/bot Y if bare)
      if (aw.kind === 'si') {
        const dxLine = w.xBot - w.xTop;
        const dyLine = w.yBot - w.yTop;
        const segLen = Math.hypot(dxLine, dyLine);
        const secAlpha = segLen > 1 ? segLen / Math.max(1, Math.abs(dyLine)) : 1;

        const oldXTop = w.xTop;
        const oldYTop = w.yTop;
        const xTopSi = w.xTop - dir * aw.consumed * secAlpha;
        const xBotSi = w.xBot - dir * aw.consumed * secAlpha;
        const yTopSi = aw.topExposedToAmbient
          ? targetSide === 'front'
            ? w.yTop - aw.consumed
            : w.yTop + aw.consumed
          : w.yTop;
        const yBotSi =
          targetSide === 'front' ? w.yBot - aw.consumed : w.yBot + aw.consumed;

        w.xTop = xTopSi;
        w.xBot = xBotSi;
        w.yTop = yTopSi;
        w.yBot = yBotSi;
        const siCols = computeWallCol(
          xTopSi,
          xBotSi,
          w.wallSide,
          Boolean(w.isReentrant)
        );
        w.colTop = siCols.colTop;
        w.colBot = siCols.colBot;

        // Emit outer thermal oxide wall (+0.54 * ΔT past original wall)
        let maxTau = 0;
        let sumOpenTau = 0;
        let countOpen = 0;
        let openMidVoid: VoidSpan | null = null;
        for (let s = 0; s < aw.sampleYs.length; s++) {
          if (aw.openTau[s] > maxTau) maxTau = aw.openTau[s];
          const ys = aw.sampleYs[s];
          const xProbe =
            evalWallXAtY(
              { ...w, xTop: oldXTop, xBot: xBotSi + dir * aw.consumed * secAlpha, yTop: oldYTop },
              ys
            ) -
            dir * aw.consumed +
            dir * (aw.openTau[s] + dx * 0.65);
          const cProbe = Math.max(0, Math.min(n - 1, Math.floor(xProbe / dx)));
          const vOpen =
            findContainingVoid(finalOpenVoids[cProbe], ys, 2) ||
            findContainingVoid(rawFinalVoids[cProbe], ys, 2);
          if (vOpen) {
            sumOpenTau += aw.openTau[s];
            countOpen++;
            if (
              !openMidVoid ||
              (targetSide === 'front'
                ? vOpen[0] < openMidVoid[0]
                : vOpen[1] > openMidVoid[1])
            ) {
              openMidVoid = vOpen;
            }
          }
        }
        if (countOpen === 0 || maxTau <= 0.5 || !openMidVoid) continue;

        const tWallOut = Math.min(aw.delta, sumOpenTau / countOpen);
        if (tWallOut <= 0.25) continue;

        const topProbeX = xTopSi + dir * (aw.delta + dx * 0.55);
        const cTopProbe = Math.max(0, Math.min(n - 1, Math.floor(topProbeX / dx)));
        const topVoidOpen = findContainingVoid(finalOpenVoids[cTopProbe], yTopSi, 2);
        const topAmbientConnected =
          aw.topExposedToAmbient &&
          topVoidOpen !== null &&
          (targetSide === 'front'
            ? topVoidOpen[1] === Infinity
            : topVoidOpen[0] === -Infinity);

        let yTopInner: number;
        let xTopInner: number;
        if (topAmbientConnected) {
          if (!w.isReentrant && Math.abs(dxLine) > 0.5 && segLen > 1) {
            const nyMag = (tWallOut * Math.abs(dxLine)) / segLen;
            yTopInner =
              targetSide === 'front' ? yTopSi + nyMag : yTopSi - nyMag;
            xTopInner = xTopSi + (dir * tWallOut * Math.abs(dyLine)) / segLen;
          } else {
            yTopInner = yTopSi;
            xTopInner = xTopSi + dir * tWallOut;
          }
        } else if (aw.topExposedToAmbient) {
          yTopInner =
            targetSide === 'front'
              ? Math.min(oldYTop, openMidVoid[1])
              : Math.max(oldYTop, openMidVoid[0]);
          xTopInner = evalWallXAtY(w, yTopInner) + dir * tWallOut * secAlpha;
        } else {
          yTopInner = oldYTop;
          xTopInner = xTopSi + dir * tWallOut * secAlpha;
        }

        const nominalYBot =
          targetSide === 'front' ? yBotSi + tWallOut : yBotSi - tWallOut;
        const yBotInner =
          Number.isFinite(openMidVoid[0]) && Number.isFinite(openMidVoid[1])
            ? targetSide === 'front'
              ? Math.max(yBotSi, openMidVoid[0])
              : Math.min(yBotSi, openMidVoid[1])
            : Number.isFinite(
                targetSide === 'front' ? openMidVoid[0] : openMidVoid[1]
              )
            ? targetSide === 'front'
              ? Math.max(yBotSi, openMidVoid[0])
              : Math.min(yBotSi, openMidVoid[1])
            : nominalYBot;
        const xBotInner = evalWallXAtY(w, yBotInner) + dir * tWallOut * secAlpha;

        const innerHeight =
          targetSide === 'front' ? yTopInner - yBotInner : yBotInner - yTopInner;
        if (innerHeight <= 10) continue;

        const innerCols = computeWallCol(
          xTopInner,
          xBotInner,
          w.wallSide,
          Boolean(w.isReentrant)
        );
        const dTopInner = attenuateScallop(w.scallopDepth, w.scallopPitch, tWallOut);
        const dBotInner = attenuateScallop(
          w.scallopBottomDepth ?? w.scallopDepth,
          w.scallopPitch,
          tWallOut
        );
        const hasVerticalCorner =
          topAmbientConnected &&
          !w.isReentrant &&
          Math.abs(w.xTop - w.xBot) <= 1 &&
          tWallOut > 2;

        scallopWalls.push({
          stepId: step.id,
          targetSide,
          wallSide: w.wallSide,
          colTop: innerCols.colTop,
          colBot: innerCols.colBot,
          xTop: xTopInner,
          xBot: xBotInner,
          yTop: yTopInner,
          yBot: yBotInner,
          scallopPitch: w.scallopPitch,
          scallopDepth: dTopInner,
          ...(dBotInner !== dTopInner ? { scallopBottomDepth: dBotInner } : {}),
          isReentrant: w.isReentrant,
          isDepositionWall: true,
          ...(hasVerticalCorner
            ? { cornerRx: tWallOut, cornerBaseX: xTopSi }
            : {}),
        });
      } else {
        // Outer oxide wall expanding outward by +0.54 * ΔT(d_ox)
        let maxTau = 0;
        let sumOpenTau = 0;
        let countOpen = 0;
        let openMidVoid: VoidSpan | null = null;
        for (let s = 0; s < aw.sampleYs.length; s++) {
          if (aw.openTau[s] > maxTau) maxTau = aw.openTau[s];
          const ys = aw.sampleYs[s];
          const xProbe =
            evalWallXAtY(w, ys) + dir * (aw.openTau[s] + dx * 0.65);
          const cProbe = Math.max(0, Math.min(n - 1, Math.floor(xProbe / dx)));
          const vOpen =
            findContainingVoid(finalOpenVoids[cProbe], ys, 2) ||
            findContainingVoid(rawFinalVoids[cProbe], ys, 2);
          if (vOpen) {
            sumOpenTau += aw.openTau[s];
            countOpen++;
            if (
              !openMidVoid ||
              (targetSide === 'front'
                ? vOpen[0] < openMidVoid[0]
                : vOpen[1] > openMidVoid[1])
            ) {
              openMidVoid = vOpen;
            }
          }
        }
        if (countOpen === 0 || maxTau <= 0.5 || !openMidVoid) continue;

        const tAdd = Math.min(aw.added, sumOpenTau / countOpen);
        if (tAdd <= 0.25) continue;

        const dxLine = w.xBot - w.xTop;
        const dyLine = w.yBot - w.yTop;
        const segLen = Math.hypot(dxLine, dyLine);
        if (segLen <= 1) continue;
        const secAlpha = segLen / Math.max(1, Math.abs(dyLine));

        const topProbeX = w.xTop + dir * (aw.added + dx * 0.55);
        const cTopProbe = Math.max(0, Math.min(n - 1, Math.floor(topProbeX / dx)));
        const topVoidOpen = findContainingVoid(finalOpenVoids[cTopProbe], w.yTop, 2);
        const topAmbientConnected =
          topVoidOpen !== null &&
          (targetSide === 'front'
            ? topVoidOpen[1] === Infinity
            : topVoidOpen[0] === -Infinity);

        const yTopInner = topAmbientConnected
          ? w.yTop
          : targetSide === 'front'
            ? Math.min(w.yTop, openMidVoid[1])
            : Math.max(w.yTop, openMidVoid[0]);
        const xTopInner =
          evalWallXAtY(w, yTopInner) + dir * tAdd * secAlpha;

        const nominalYBot =
          targetSide === 'front' ? w.yBot + tAdd : w.yBot - tAdd;
        const yBotInner = Number.isFinite(
          targetSide === 'front' ? openMidVoid[0] : openMidVoid[1]
        )
          ? targetSide === 'front'
            ? Math.max(w.yBot, openMidVoid[0])
            : Math.min(w.yBot, openMidVoid[1])
          : nominalYBot;
        const xBotInner =
          evalWallXAtY(w, yBotInner) + dir * tAdd * secAlpha;

        const innerHeight =
          targetSide === 'front' ? yTopInner - yBotInner : yBotInner - yTopInner;
        if (innerHeight <= 10) continue;

        const innerCols = computeWallCol(
          xTopInner,
          xBotInner,
          w.wallSide,
          Boolean(w.isReentrant)
        );
        const dTopInner = attenuateScallop(w.scallopDepth, w.scallopPitch, tAdd);
        const dBotInner = attenuateScallop(
          w.scallopBottomDepth ?? w.scallopDepth,
          w.scallopPitch,
          tAdd
        );
        const hasVerticalCorner =
          topAmbientConnected && !w.isReentrant && Math.abs(w.xTop - w.xBot) <= 1 && tAdd > 2;

        scallopWalls.push({
          stepId: step.id,
          targetSide,
          wallSide: w.wallSide,
          colTop: innerCols.colTop,
          colBot: innerCols.colBot,
          xTop: xTopInner,
          xBot: xBotInner,
          yTop: yTopInner,
          yBot: yBotInner,
          scallopPitch: w.scallopPitch,
          scallopDepth: dTopInner,
          ...(dBotInner !== dTopInner ? { scallopBottomDepth: dBotInner } : {}),
          isReentrant: w.isReentrant,
          isDepositionWall: true,
          ...(hasVerticalCorner ? { cornerRx: tAdd, cornerBaseX: w.xTop } : {}),
        });
      }
    }
  }
}

function clipSpanToIntervals(
  bot: number,
  top: number,
  clipList: VoidSpan[],
  out: VoidSpan[]
): void {
  for (let c = 0; c < clipList.length; c++) {
    const lo = Math.max(bot, clipList[c][0]);
    const hi = Math.min(top, clipList[c][1]);
    if (hi - lo > 0.25) {
      out.push([lo, hi]);
    }
  }
}

function extractOpenVoidsFromSolids(
  solids: VoidSpan[][],
  targetSide: 'front' | 'back',
  globalMinY: number,
  globalMaxY: number
): VoidSpan[][] {
  const n = solids.length;
  const rawVoids: VoidSpan[][] = new Array(n);

  for (let i = 0; i < n; i++) {
    const segs = solids[i];
    const voids: VoidSpan[] = [];
    if (segs.length === 0) {
      if (targetSide === 'front') {
        voids.push([globalMinY, Infinity]);
      } else {
        voids.push([-Infinity, globalMaxY]);
      }
    } else {
      if (targetSide === 'back') {
        voids.push([-Infinity, segs[0][0]]);
      }
      for (let m = 0; m < segs.length - 1; m++) {
        const gapBot = segs[m][1];
        const gapTop = segs[m + 1][0];
        if (gapTop - gapBot > 0.25) {
          voids.push([gapBot, gapTop]);
        }
      }
      if (targetSide === 'front') {
        voids.push([segs[segs.length - 1][1], Infinity]);
      }
    }
    rawVoids[i] = voids;
  }

  const openFlags: Uint8Array[] = rawVoids.map((v) => new Uint8Array(v.length));
  const queueC: number[] = [];
  const queueV: number[] = [];

  for (let i = 0; i < n; i++) {
    const voids = rawVoids[i];
    if (voids.length === 0) continue;
    if (targetSide === 'front') {
      const lastIdx = voids.length - 1;
      if (voids[lastIdx][1] === Infinity) {
        openFlags[i][lastIdx] = 1;
        queueC.push(i);
        queueV.push(lastIdx);
      }
    } else {
      if (voids[0][0] === -Infinity) {
        openFlags[i][0] = 1;
        queueC.push(i);
        queueV.push(0);
      }
    }
  }

  let head = 0;
  while (head < queueC.length) {
    const c = queueC[head];
    const vi = queueV[head];
    head++;
    const [a, b] = rawVoids[c][vi];

    for (const nc of [c - 1, c + 1]) {
      if (nc < 0 || nc >= n) continue;
      const nVoids = rawVoids[nc];
      const nFlags = openFlags[nc];
      for (let nvi = 0; nvi < nVoids.length; nvi++) {
        if (nFlags[nvi]) continue;
        const [na, nb] = nVoids[nvi];
        if (Math.min(b, nb) > Math.max(a, na) + 0.25) {
          nFlags[nvi] = 1;
          queueC.push(nc);
          queueV.push(nvi);
        }
      }
    }
  }

  return rawVoids.map((v, i) => v.filter((_, vi) => openFlags[i][vi] === 1));
}

function voidContainsY(voids: VoidSpan[], y: number, tol: number = 1): boolean {
  for (let i = 0; i < voids.length; i++) {
    if (voids[i][0] <= y + tol && voids[i][1] >= y - tol) {
      return true;
    }
  }
  return false;
}

function findContainingVoid(
  voids: VoidSpan[],
  y: number,
  tol: number = 1
): VoidSpan | null {
  for (let i = 0; i < voids.length; i++) {
    if (voids[i][0] <= y + tol && voids[i][1] >= y - tol) {
      return voids[i];
    }
  }
  return null;
}

/**
 * 2D void-aware progressive Huygens conformal / semi-conformal deposition solver.
 * Handles overhangs, wet/DRIE undercuts, retrograde lift-off profiles,
 * interior ceilings & recessed sidewalls, progressive pinch-off freeze (zero deposition
 * inside sealed cavities once pinched), and Huygens-attenuated scalloped / re-entrant walls.
 */
function applyConformalOrSemiConformalDeposition(
  columns: ColumnProfile[],
  step: ProcessStep,
  totalWidth: number,
  targetSide: 'front' | 'back',
  thickness: number,
  matId: string,
  depType: string,
  isSeedMaterialId: (materialId: string) => boolean,
  scallopWalls: ScallopWall[] = []
): void {
  const n = columns.length;
  if (n === 0 || thickness <= 0) return;

  const cfg = step.deposition;
  const isConformal = depType !== 'semi-conformal';
  const stepCoverage = isConformal
    ? 1.0
    : Math.max(0, Math.min(1, (cfg?.stepCoverage ?? 60) / 100));
  const cornerBoostEnabled = Boolean(cfg?.convexCornerEffect);
  const cornerBoostStrength = Math.max(0.05, cfg?.convexCornerStrength ?? 0.6);
  const cornerFactors = cornerBoostEnabled
    ? computeConvexCornerFactors(columns, totalWidth, targetSide, thickness)
    : null;
  const selectivePlating = Boolean(
    cfg?.platingSelective &&
      (cfg?.method === 'Electroplating' || cfg?.method === 'Electroless Plating')
  );

  // 1. Sort segments per column bottom-to-top and determine substrate Y bounds
  let globalMinY = Infinity;
  let globalMaxY = -Infinity;
  const origSortedSegs: MaterialSegment[][] = new Array(n);
  const origSolids: VoidSpan[][] = new Array(n);

  for (let i = 0; i < n; i++) {
    const segs = [...columns[i].segments].sort((a, b) => a.yBottom - b.yBottom);
    origSortedSegs[i] = segs;
    const solidSpans: VoidSpan[] = [];
    for (const s of segs) {
      if (s.yBottom < globalMinY) globalMinY = s.yBottom;
      if (s.yTop > globalMaxY) globalMaxY = s.yTop;
      if (s.yTop - s.yBottom > 0.1) {
        solidSpans.push([s.yBottom, s.yTop]);
      }
    }
    origSolids[i] = mergeVoidSpans(solidSpans);
  }
  if (globalMinY === Infinity) return;

  // 2. Chamber-reachable open voids at t = 0
  const origOpenVoids = extractOpenVoidsFromSolids(
    origSolids,
    targetSide,
    globalMinY,
    globalMaxY
  );
  const currentSolids: VoidSpan[][] = origSolids.map((list) =>
    list.map(([a, b]) => [a, b] as VoidSpan)
  );

  const dx = totalWidth / Math.max(1, n);

  // 3. Identify currently exposed active ScallopWalls to track pinch-off & propagate inner walls
  interface ActiveWallTracker {
    w: ScallopWall;
    dir: 1 | -1;
    sampleYs: number[];
    openTau: Float64Array;
  }
  const activeWalls: ActiveWallTracker[] = [];
  if (scallopWalls && scallopWalls.length > 0 && stepCoverage > 0) {
    for (const w of scallopWalls) {
      if (w.targetSide !== targetSide) continue;
      const wallHeight = Math.abs(w.yBot - w.yTop);
      if (wallHeight <= 5) continue;

      const dir: 1 | -1 = w.wallSide === 'left' ? 1 : -1;
      const yMid = 0.5 * (w.yTop + w.yBot);
      const xBaseMid = evalWallXAtY(w, yMid);
      const wMinY = Math.min(w.yTop, w.yBot);
      const wMaxY = Math.max(w.yTop, w.yBot);

      // Skip walls already covered by a later wall further into the trench
      const shadowed = scallopWalls.some((w2) => {
        if (w2 === w || w2.targetSide !== w.targetSide || w2.wallSide !== w.wallSide) {
          return false;
        }
        const ov = Math.min(wMaxY, Math.max(w2.yTop, w2.yBot)) -
          Math.max(wMinY, Math.min(w2.yTop, w2.yBot));
        if (ov <= wallHeight * 0.4) return false;
        return dir * (evalWallXAtY(w2, yMid) - xBaseMid) > 0.5;
      });
      if (shadowed) continue;

      // Selective plating check against underlying wall material
      if (selectivePlating) {
        const cSolid = Math.max(
          0,
          Math.min(n - 1, Math.floor((xBaseMid - dir * dx * 0.45) / dx))
        );
        const seedSeg = origSortedSegs[cSolid].find(
          (s) => s.yBottom <= yMid + 1 && s.yTop >= yMid - 1
        );
        if (!seedSeg || !isSeedMaterialId(seedSeg.materialId)) continue;
      }

      const cProbeA = Math.max(
        0,
        Math.min(n - 1, Math.floor((xBaseMid + dir * dx * 0.55) / dx))
      );
      const cProbeB = Math.max(
        0,
        Math.min(n - 1, Math.floor((xBaseMid + dir * dx * 1.1) / dx))
      );
      const isExposed =
        voidContainsY(origOpenVoids[cProbeA], yMid) ||
        voidContainsY(origOpenVoids[cProbeB], yMid);
      if (!isExposed) continue;

      const numSamples = 9;
      const sampleYs: number[] = [];
      for (let s = 0; s < numSamples; s++) {
        const frac = (s + 0.5) / numSamples;
        sampleYs.push(w.yTop + frac * (w.yBot - w.yTop));
      }
      activeWalls.push({
        w,
        dir,
        sampleYs,
        openTau: new Float64Array(numSamples),
      });
    }
  }

  // 4. Progressive checkpointed Huygens dilation + BFS chamber reachability
  // Once a throat/mouth pinches off at t_pinch < thickness, cavities behind it drop
  // out of reachableVoids and receive zero further growth.
  const stepBudget = Math.max(4, Math.min(12, dx * 0.4));
  const numSteps =
    thickness <= 1
      ? 1
      : Math.max(4, Math.min(35, Math.ceil(thickness / stepBudget)));

  for (let m = 1; m <= numSteps; m++) {
    const prevTau = (thickness * (m - 1)) / numSteps;
    const tau = (thickness * m) / numSteps;
    const scale = tau / thickness;
    const reachableVoids =
      m === 1
        ? origOpenVoids
        : extractOpenVoidsFromSolids(
            currentSolids,
            targetSide,
            globalMinY,
            globalMaxY
          );

    // Track per-wall sample openness before growing increment [prevTau -> tau]
    for (const aw of activeWalls) {
      const probeOffset = Math.max(dx * 0.55, prevTau * stepCoverage + dx * 0.35);
      for (let s = 0; s < aw.sampleYs.length; s++) {
        const ys = aw.sampleYs[s];
        const xBase = evalWallXAtY(aw.w, ys);
        const cProbe1 = Math.max(
          0,
          Math.min(n - 1, Math.floor((xBase + aw.dir * probeOffset) / dx))
        );
        const cProbe2 = Math.max(
          0,
          Math.min(n - 1, Math.floor((xBase + aw.dir * (probeOffset + dx * 0.6)) / dx))
        );
        if (
          voidContainsY(reachableVoids[cProbe1], ys) ||
          voidContainsY(reachableVoids[cProbe2], ys)
        ) {
          aw.openTau[s] = tau;
        }
      }
    }

    const stepGrown: VoidSpan[][] = Array.from({ length: n }, () => []);

    // 4a. Direct horizontal face growth (floors & undercut ceilings) from origSolids
    for (let i = 0; i < n; i++) {
      const segs = origSortedSegs[i];
      const voids0 = origOpenVoids[i];
      const voidsReach = reachableVoids[i];
      if (voids0.length === 0 || voidsReach.length === 0 || segs.length === 0) {
        continue;
      }

      const cFactor = cornerFactors ? cornerFactors[i] : 0;
      const outerThick = thickness * (1 + cornerBoostStrength * cFactor);

      for (let vi = 0; vi < voids0.length; vi++) {
        const [vBot, vTop] = voids0[vi];

        if (vBot > -Infinity) {
          const floorSeg = segs.find((s) => Math.abs(s.yTop - vBot) < 0.5);
          if (floorSeg && isSeedMaterialId(floorSeg.materialId)) {
            const isOuterSurface = targetSide === 'front' && vTop === Infinity;
            const tFloor =
              scale *
              (isOuterSurface
                ? outerThick
                : thickness * (isConformal ? 1.0 : stepCoverage));
            if (tFloor > 0.25) {
              clipSpanToIntervals(
                vBot,
                Math.min(vTop, vBot + tFloor),
                voidsReach,
                stepGrown[i]
              );
            }
          }
        }

        if (vTop < Infinity) {
          const ceilSeg = segs.find((s) => Math.abs(s.yBottom - vTop) < 0.5);
          if (ceilSeg && isSeedMaterialId(ceilSeg.materialId)) {
            const isOuterSurface = targetSide === 'back' && vBot === -Infinity;
            const tCeil =
              scale *
              (isOuterSurface
                ? outerThick
                : thickness * (isConformal ? 1.0 : stepCoverage * 0.7));
            if (tCeil > 0.25) {
              clipSpanToIntervals(
                Math.max(vBot, vTop - tCeil),
                vTop,
                voidsReach,
                stepGrown[i]
              );
            }
          }
        }
      }
    }

    // 4b. 2D Corridor-Aware Huygens Ellipsoidal Sidewall & Corner Growth
    if (stepCoverage > 0) {
      for (let i = 0; i < n; i++) {
        const segs = origSortedSegs[i];
        if (segs.length === 0) continue;

        const voidsI = origOpenVoids[i];
        const cFactor = cornerFactors ? cornerFactors[i] : 0;
        const outerThick = thickness * (1 + cornerBoostStrength * cFactor);

        for (const seg of segs) {
          if (!isSeedMaterialId(seg.materialId)) continue;
          const sBot = seg.yBottom;
          const sTop = seg.yTop;
          if (sTop - sBot <= 0.25) continue;

          const topVoid = voidsI.find((v) => Math.abs(v[0] - sTop) < 0.5);
          const botVoid = voidsI.find((v) => Math.abs(v[1] - sBot) < 0.5);

          const tzTop = topVoid
            ? scale *
              (topVoid[1] === Infinity && targetSide === 'front'
                ? outerThick
                : thickness * (isConformal ? 1.0 : stepCoverage))
            : 0;
          const tzBot = botVoid
            ? scale *
              (botVoid[0] === -Infinity && targetSide === 'back'
                ? outerThick
                : thickness * (isConformal ? 1.0 : stepCoverage * 0.7))
            : 0;

          const isOuterSegment =
            (targetSide === 'front' && topVoid?.[1] === Infinity) ||
            (targetSide === 'back' && botVoid?.[0] === -Infinity);
          const tx =
            scale * (isOuterSegment ? outerThick : thickness) * stepCoverage;
          if (tx <= 0.25) continue;

          const colRadius = Math.max(1, Math.ceil(tx / dx + 0.5));
          const initCorridor: VoidSpan[] = [
            [botVoid ? botVoid[0] : sBot, topVoid ? topVoid[1] : sTop],
          ];

          for (const dir of [-1, 1] as const) {
            const adjIdx = i + dir;
            if (adjIdx < 0 || adjIdx >= n) continue;

            const wallSpans = intersectVoidSpans(
              [[sBot, sTop]],
              origOpenVoids[adjIdx]
            );
            const hasExposedWall = wallSpans.length > 0;

            let corridor: VoidSpan[] = initCorridor;

            for (let stepCols = 1; stepCols <= colRadius; stepCols++) {
              const k = i + dir * stepCols;
              if (k < 0 || k >= n) break;

              corridor = intersectVoidSpans(corridor, origOpenVoids[k]);
              if (corridor.length === 0) break;

              const emitIntervals =
                reachableVoids[k].length > 0
                  ? intersectVoidSpans(corridor, reachableVoids[k])
                  : [];
              if (emitIntervals.length === 0) continue;

              const distX = (stepCols - 0.5) * dx;
              const withinRx = distX <= tx;
              const dropFactor = withinRx
                ? Math.sqrt(Math.max(0, 1 - (distX / tx) * (distX / tx)))
                : 0;

              if (hasExposedWall) {
                const boundaryX = (i + (dir === 1 ? 1 : 0)) * dx;
                const hasCliffWallAtBoundary =
                  stepCols === 1 &&
                  scallopWalls &&
                  scallopWalls.some((sw) => {
                    if (sw.targetSide !== targetSide) return false;
                    if (!sw.isReentrant && Math.abs(sw.xTop - sw.xBot) > 1) return false;
                    return Math.abs(sw.xTop - boundaryX) <= dx * 0.65;
                  });
                const prevColIdx = i - dir;
                const nextColIdx = k + dir;

                for (const [wBot, wTop] of wallSpans) {
                  const topCornerOpen =
                    Boolean(topVoid) && Math.abs(wTop - sTop) < 0.5;
                  const botCornerOpen =
                    Boolean(botVoid) && Math.abs(wBot - sBot) < 0.5;
                  const segHeight = wTop - wBot;

                  let isFrontContSlope = false;
                  let frontPrevMatch = false;
                  if (
                    stepCols === 1 &&
                    !hasCliffWallAtBoundary &&
                    topCornerOpen &&
                    !botCornerOpen &&
                    segHeight > 0.5
                  ) {
                    const prevV =
                      prevColIdx >= 0 && prevColIdx < n
                        ? origOpenVoids[prevColIdx].find(
                            (v) => v[0] > -Infinity && v[1] > wTop - 0.5
                          )
                        : undefined;
                    const nextV =
                      nextColIdx >= 0 && nextColIdx < n
                        ? origOpenVoids[nextColIdx].find(
                            (v) => v[0] > -Infinity && v[1] > wBot - 0.5
                          )
                        : undefined;
                    const prevDy = prevV ? prevV[0] - wTop : 0;
                    const nextDy = nextV ? wBot - nextV[0] : 0;
                    frontPrevMatch =
                      prevDy > 2 && prevDy >= 0.3 * segHeight && prevDy <= 3.5 * segHeight;
                    const frontNextMatch =
                      nextDy > 2 && nextDy >= 0.3 * segHeight && nextDy <= 3.5 * segHeight;
                    isFrontContSlope = frontPrevMatch || frontNextMatch;
                  }

                  let isBackContSlope = false;
                  let backPrevMatch = false;
                  if (
                    stepCols === 1 &&
                    !hasCliffWallAtBoundary &&
                    botCornerOpen &&
                    !topCornerOpen &&
                    segHeight > 0.5
                  ) {
                    const prevV =
                      prevColIdx >= 0 && prevColIdx < n
                        ? origOpenVoids[prevColIdx].find(
                            (v) => v[1] < Infinity && v[0] < wBot + 0.5
                          )
                        : undefined;
                    const nextV =
                      nextColIdx >= 0 && nextColIdx < n
                        ? origOpenVoids[nextColIdx].find(
                            (v) => v[1] < Infinity && v[0] < wTop + 0.5
                          )
                        : undefined;
                    const prevDy = prevV ? wBot - prevV[1] : 0;
                    const nextDy = nextV ? nextV[1] - wTop : 0;
                    backPrevMatch =
                      prevDy > 2 && prevDy >= 0.3 * segHeight && prevDy <= 3.5 * segHeight;
                    const backNextMatch =
                      nextDy > 2 && nextDy >= 0.3 * segHeight && nextDy <= 3.5 * segHeight;
                    isBackContSlope = backPrevMatch || backNextMatch;
                  }

                  if (isFrontContSlope && (frontPrevMatch || !withinRx || tx <= dx * 1.05)) {
                    const slopeTop = Math.min(
                      wTop + tzTop,
                      wBot + Math.sqrt(tzTop * tzTop + Math.pow((tx * segHeight) / dx, 2))
                    );
                    const extBot = botCornerOpen && withinRx ? tzBot * dropFactor : 0;
                    clipSpanToIntervals(
                      wBot - extBot,
                      slopeTop,
                      emitIntervals,
                      stepGrown[k]
                    );
                  } else if (
                    isBackContSlope &&
                    (backPrevMatch || !withinRx || tx <= dx * 1.05)
                  ) {
                    const slopeBot = Math.max(
                      wBot - tzBot,
                      wTop - Math.sqrt(tzBot * tzBot + Math.pow((tx * segHeight) / dx, 2))
                    );
                    const extTop = topCornerOpen && withinRx ? tzTop * dropFactor : 0;
                    clipSpanToIntervals(
                      slopeBot,
                      wTop + extTop,
                      emitIntervals,
                      stepGrown[k]
                    );
                  } else if (withinRx) {
                    const extTop = topCornerOpen ? tzTop * dropFactor : 0;
                    const extBot = botCornerOpen ? tzBot * dropFactor : 0;
                    clipSpanToIntervals(
                      wBot - extBot,
                      wTop + extTop,
                      emitIntervals,
                      stepGrown[k]
                    );
                  } else if (
                    m === numSteps &&
                    stepCols === 1 &&
                    wTop - wBot > 1 &&
                    tx >= dx * 0.08
                  ) {
                    // Sub-column continuous sidewall strip for very thin (< 0.5*dx) conformal liners,
                    // applied only at the final step when adjacent column remains open so thin films
                    // never prematurely pinch narrow slots.
                    const kNext = k + dir;
                    const hasRoomToStayOpen =
                      kNext >= 0 &&
                      kNext < n &&
                      intersectVoidSpans(reachableVoids[kNext], emitIntervals).length > 0;
                    if (hasRoomToStayOpen) {
                      const bevelTop = topCornerOpen
                        ? Math.min(tzTop * 0.15, tx * 0.5)
                        : 0;
                      const bevelBot = botCornerOpen
                        ? Math.min(tzBot * 0.15, tx * 0.5)
                        : 0;
                      clipSpanToIntervals(
                        wBot - bevelBot,
                        wTop + bevelTop,
                        emitIntervals,
                        stepGrown[k]
                      );
                    }
                  }
                }
              } else if (withinRx) {
                if (topVoid && tzTop > 0.25) {
                  const segTopAtK = origSortedSegs[k].find(
                    (s) => Math.abs(s.yTop - sTop) < 0.5
                  );
                  const allowTopCorner =
                    !selectivePlating ||
                    !segTopAtK ||
                    isSeedMaterialId(segTopAtK.materialId);
                  if (allowTopCorner) {
                    clipSpanToIntervals(
                      sTop,
                      sTop + tzTop * dropFactor,
                      emitIntervals,
                      stepGrown[k]
                    );
                  }
                }
                if (botVoid && tzBot > 0.25) {
                  const segBotAtK = origSortedSegs[k].find(
                    (s) => Math.abs(s.yBottom - sBot) < 0.5
                  );
                  const allowBotCorner =
                    !selectivePlating ||
                    !segBotAtK ||
                    isSeedMaterialId(segBotAtK.materialId);
                  if (allowBotCorner) {
                    clipSpanToIntervals(
                      sBot - tzBot * dropFactor,
                      sBot,
                      emitIntervals,
                      stepGrown[k]
                    );
                  }
                }
              }
            }
          }
        }
      }
    }

    for (let i = 0; i < n; i++) {
      if (stepGrown[i].length > 0) {
        currentSolids[i] = mergeVoidSpans([...currentSolids[i], ...stepGrown[i]]);
      }
    }
  }

  // Heal isolated 1-column sub-grid (<= 1.1*dx) corner pinholes enclosed on all sides
  // by newly deposited film (discretization artifact at acute concave corners).
  for (let i = 1; i < n - 1; i++) {
    const solids = currentSolids[i];
    if (solids.length < 2) continue;
    const bridges: VoidSpan[] = [];
    for (let s = 0; s < solids.length - 1; s++) {
      const gBot = solids[s][1];
      const gTop = solids[s + 1][0];
      if (gTop - gBot > dx * 1.1 || gTop - gBot <= 0.1) continue;
      // Only bridge gaps inside originally open voids whose flanking columns are now completely solid
      const wasOpen = origOpenVoids[i].some(([ob, ot]) => ob <= gBot + 0.5 && ot >= gTop - 0.5);
      if (!wasOpen) continue;
      const leftSolid = currentSolids[i - 1].some(([sb, st]) => sb <= gBot + 0.5 && st >= gTop - 0.5);
      const rightSolid = currentSolids[i + 1].some(([sb, st]) => sb <= gBot + 0.5 && st >= gTop - 0.5);
      if (leftSolid && rightSolid) {
        bridges.push([gBot, gTop]);
      }
    }
    if (bridges.length > 0) {
      currentSolids[i] = mergeVoidSpans([...solids, ...bridges]);
    }
  }

  // 5. Commit deposited film intervals (currentSolids minus origSolids) into columns
  for (let i = 0; i < n; i++) {
    const solids0 = origSolids[i];
    const finalSolids = currentSolids[i];
    const col = columns[i];

    let changed = false;
    for (let [gBot, gTop] of finalSolids) {
      for (const [sBot, sTop] of solids0) {
        if (sTop <= gBot + 0.1) continue;
        if (sBot >= gTop - 0.1) break;
        if (sBot > gBot + 0.25) {
          col.segments.push({
            yBottom: gBot,
            yTop: sBot,
            materialId: matId,
            stepId: step.id,
            side: targetSide,
          });
          changed = true;
        }
        gBot = Math.max(gBot, sTop);
        if (gBot >= gTop - 0.25) break;
      }
      if (gTop - gBot > 0.25) {
        col.segments.push({
          yBottom: gBot,
          yTop: gTop,
          materialId: matId,
          stepId: step.id,
          side: targetSide,
        });
        changed = true;
      }
    }

    if (changed) {
      col.segments.sort((a, b) => a.yBottom - b.yBottom);
    }
  }

  // 6. Propagate inner Huygens-attenuated & pinch-aware ScallopWalls for remaining open walls
  if (activeWalls.length > 0 && scallopWalls) {
    const finalOpenVoids = extractOpenVoidsFromSolids(
      currentSolids,
      targetSide,
      globalMinY,
      globalMaxY
    );
    const rawFinalVoids = (() => {
      // Also capture surviving keyhole pockets that were partially open before pinch-off
      const allVoids: VoidSpan[][] = new Array(n);
      for (let i = 0; i < n; i++) {
        const segs = currentSolids[i];
        const v: VoidSpan[] = [];
        if (segs.length === 0) {
          v.push(
            targetSide === 'front' ? [globalMinY, Infinity] : [-Infinity, globalMaxY]
          );
        } else {
          if (targetSide === 'back') v.push([-Infinity, segs[0][0]]);
          for (let m = 0; m < segs.length - 1; m++) {
            if (segs[m + 1][0] - segs[m][1] > 1) {
              v.push([segs[m][1], segs[m + 1][0]]);
            }
          }
          if (targetSide === 'front') v.push([segs[segs.length - 1][1], Infinity]);
        }
        allVoids[i] = v;
      }
      return allVoids;
    })();

    const attenuateScallop = (d0: number, pitch: number, t: number): number => {
      if (d0 <= 0.5) return 0;
      const halfP = Math.max(2, pitch * 0.5);
      const R0 = (d0 * d0 + halfP * halfP) / (2 * d0);
      const R1 = R0 + t;
      const rad = Math.sqrt(Math.max(0, R1 * R1 - halfP * halfP));
      return Math.max(0, R1 - rad);
    };

    for (const aw of activeWalls) {
      const w = aw.w;
      const dir = aw.dir;
      let maxTau = 0;
      let sumOpenTau = 0;
      let countOpen = 0;
      let openMidVoid: VoidSpan | null = null;

      // Scan mid-to-bottom samples to determine surviving trench/keyhole openness
      for (let s = 0; s < aw.sampleYs.length; s++) {
        if (aw.openTau[s] > maxTau) maxTau = aw.openTau[s];
        const ys = aw.sampleYs[s];
        const xProbe =
          evalWallXAtY(w, ys) + dir * (aw.openTau[s] * stepCoverage + dx * 0.65);
        const cProbe = Math.max(0, Math.min(n - 1, Math.floor(xProbe / dx)));
        const vOpen =
          findContainingVoid(finalOpenVoids[cProbe], ys, 2) ||
          findContainingVoid(rawFinalVoids[cProbe], ys, 2);
        if (vOpen) {
          sumOpenTau += aw.openTau[s];
          countOpen++;
          if (
            !openMidVoid ||
            (targetSide === 'front' ? vOpen[0] < openMidVoid[0] : vOpen[1] > openMidVoid[1])
          ) {
            openMidVoid = vOpen;
          }
        }
      }
      if (countOpen === 0 || maxTau <= 0.5 || !openMidVoid) continue;

      const effTau = Math.min(thickness, sumOpenTau / countOpen);
      const tWall = effTau * stepCoverage;
      if (tWall <= 0.25) continue;

      const dxLine = w.xBot - w.xTop;
      const dyLine = w.yBot - w.yTop;
      const segLen = Math.hypot(dxLine, dyLine);
      if (segLen <= 1) continue;
      const secAlpha = segLen / Math.max(1, Math.abs(dyLine));

      // Check whether mouth at w.yTop stayed open to ambient or pinched into a keyhole
      const topProbeX = w.xTop + dir * (thickness * stepCoverage + dx * 0.55);
      const cTopProbe = Math.max(0, Math.min(n - 1, Math.floor(topProbeX / dx)));
      const topVoidOpen = findContainingVoid(finalOpenVoids[cTopProbe], w.yTop, 2);
      const topAmbientConnected =
        topVoidOpen !== null &&
        (targetSide === 'front'
          ? topVoidOpen[1] === Infinity
          : topVoidOpen[0] === -Infinity);

      let yTopInner: number;
      let xTopInner: number;
      let yBotInner: number;
      let xBotInner: number;

      if (topAmbientConnected) {
        if (!w.isReentrant && Math.abs(dxLine) > 0.5) {
          // Positive taper (<90°): Huygens tangent point sits slightly into the top slope
          const nyMag = (tWall * Math.abs(dxLine)) / segLen;
          yTopInner =
            targetSide === 'front' ? w.yTop + nyMag : w.yTop - nyMag;
          xTopInner = w.xTop + (dir * tWall * Math.abs(dyLine)) / segLen;
        } else {
          yTopInner = w.yTop;
          xTopInner = w.xTop + dir * tWall;
        }
      } else {
        // Mouth pinched off — keyhole roof closes below w.yTop
        yTopInner =
          targetSide === 'front'
            ? Math.min(w.yTop, openMidVoid[1])
            : Math.max(w.yTop, openMidVoid[0]);
        xTopInner = evalWallXAtY(w, yTopInner) + dir * tWall * secAlpha;
      }

      // Compute floor/pocket bottom along openMidVoid
      const expectedFloorT = effTau * (isConformal ? 1.0 : stepCoverage);
      const nominalYBot =
        targetSide === 'front'
          ? w.yBot + expectedFloorT
          : w.yBot - expectedFloorT;
      if (Number.isFinite(openMidVoid[0]) && Number.isFinite(openMidVoid[1])) {
        yBotInner =
          targetSide === 'front'
            ? Math.max(w.yBot, openMidVoid[0])
            : Math.min(w.yBot, openMidVoid[1]);
      } else {
        const toeProbeX =
          w.xBot + dir * (tWall * secAlpha + dx * 1.05);
        const cToe = Math.max(0, Math.min(n - 1, Math.floor(toeProbeX / dx)));
        const toeVoid = findContainingVoid(finalOpenVoids[cToe], nominalYBot, 2);
        const floorLim =
          targetSide === 'front'
            ? Math.max(
                w.yBot,
                toeVoid ? Math.min(openMidVoid[0], toeVoid[0]) : openMidVoid[0]
              )
            : Math.min(
                w.yBot,
                toeVoid ? Math.max(openMidVoid[1], toeVoid[1]) : openMidVoid[1]
              );
        yBotInner = Number.isFinite(floorLim) ? floorLim : nominalYBot;
      }
      xBotInner = evalWallXAtY(w, yBotInner) + dir * tWall * secAlpha;

      const innerHeight =
        targetSide === 'front'
          ? yTopInner - yBotInner
          : yBotInner - yTopInner;
      if (innerHeight <= 10) continue;

      let colTopInner: number;
      let colBotInner: number;
      const isVerticalInner = !w.isReentrant && Math.abs(xTopInner - xBotInner) <= 0.5;
      if (w.wallSide === 'left') {
        if (isVerticalInner) {
          colTopInner = Math.max(
            0,
            Math.min(n - 2, Math.floor(xTopInner / dx - 0.5 + 1e-6))
          );
          colBotInner = colTopInner + 1;
        } else {
          colTopInner = Math.max(
            0,
            Math.min(n - 1, Math.floor((xTopInner - 1e-6) / dx))
          );
          if (w.isReentrant) {
            colBotInner = Math.max(
              0,
              Math.min(colTopInner, Math.floor((xBotInner + 1e-6) / dx))
            );
          } else {
            colBotInner = Math.max(
              colTopInner + 1,
              Math.min(n - 1, Math.ceil(xBotInner / dx - 0.5 - 1e-6))
            );
          }
        }
      } else {
        if (isVerticalInner) {
          colTopInner = Math.max(
            1,
            Math.min(n - 1, Math.ceil(xTopInner / dx - 0.5 - 1e-6))
          );
          colBotInner = colTopInner - 1;
        } else {
          colTopInner = Math.max(
            0,
            Math.min(n - 1, Math.floor((xTopInner + 1e-6) / dx))
          );
          if (w.isReentrant) {
            colBotInner = Math.max(
              colTopInner,
              Math.min(n - 1, Math.floor((xBotInner - 1e-6) / dx))
            );
          } else {
            colBotInner = Math.max(
              0,
              Math.min(colTopInner - 1, Math.floor(xBotInner / dx - 0.5 + 1e-6))
            );
          }
        }
      }

      const dTopInner = attenuateScallop(w.scallopDepth, w.scallopPitch, tWall);
      const dBotInner = attenuateScallop(
        w.scallopBottomDepth ?? w.scallopDepth,
        w.scallopPitch,
        tWall
      );

      if (
        dTopInner > 0.5 ||
        w.isReentrant ||
        Math.abs(xTopInner - xBotInner) > 0.5 ||
        isVerticalInner
      ) {
        const hasVerticalCorner =
          topAmbientConnected && !w.isReentrant && Math.abs(w.xTop - w.xBot) <= 1 && tWall > 2;
        scallopWalls.push({
          stepId: step.id,
          targetSide,
          wallSide: w.wallSide,
          colTop: colTopInner,
          colBot: colBotInner,
          xTop: xTopInner,
          xBot: xBotInner,
          yTop: yTopInner,
          yBot: yBotInner,
          scallopDepth: dTopInner,
          scallopBottomDepth: dBotInner,
          scallopPitch: w.scallopPitch,
          isReentrant: w.isReentrant,
          isDepositionWall: true,
          ...(hasVerticalCorner ? { cornerRx: tWall, cornerBaseX: w.xTop } : {}),
        });
      }
    }
  }
}

/**
 * Handles Photolithography on either frontside or backside:
 * Photoresist coat, UV exposure through mask windows, and developer dissolution
 */
function applyLithographySide(
  columns: ColumnProfile[],
  step: ProcessStep,
  _totalWidth: number,
  targetSide: 'front' | 'back'
): void {
  const cfg = step.lithography;
  const polarity = cfg?.polarity ?? 'positive';
  const maskField = cfg?.maskField ?? 'dark-field';
  const resistMatId = resolveResistMaterialId(polarity, cfg?.resistMaterialId);
  const resistThickness = cfg?.resistThickness ?? 1000;
  const windows = cfg?.windows ?? [];
  const sidewallAngle = cfg?.sidewallAngle ?? 90;

  const coatMethod = cfg?.coatMethod ?? 'spin-coat';
  const isLorBilayer = coatMethod === 'lor-bilayer';
  const lorMatId = cfg?.lorMaterialId || 'mat_pr_lor';
  const lorThickness = isLorBilayer ? Math.max(0, cfg?.lorThickness ?? 400) : 0;
  const lorUndercut = isLorBilayer ? Math.max(0, cfg?.lorUndercut ?? 350) : 0;

  const applySpinCoatLayer = (matId: string, layerThickness: number, planarization: number) => {
    if (layerThickness <= 0) return;
    if (targetSide === 'front') {
      const layerTops = computeSpinCoatSurface(
        columns,
        _totalWidth,
        'front',
        layerThickness,
        planarization,
        cfg?.spinCoatRefPlaneY
      );
      for (let i = 0; i < columns.length; i++) {
        const col = columns[i];
        if (col.segments.length === 0) continue;
        const currentTop = getTopY(col);
        if (layerTops[i] > currentTop) {
          col.segments.push({
            yBottom: currentTop,
            yTop: layerTops[i],
            materialId: matId,
            stepId: step.id,
            side: 'front',
          });
        }
      }
    } else {
      const layerBottoms = computeSpinCoatSurface(
        columns,
        _totalWidth,
        'back',
        layerThickness,
        planarization,
        cfg?.spinCoatRefPlaneY
      );
      for (let i = 0; i < columns.length; i++) {
        const col = columns[i];
        if (col.segments.length === 0) continue;
        const currentBottom = getBottomY(col);
        if (layerBottoms[i] < currentBottom) {
          col.segments.unshift({
            yBottom: layerBottoms[i],
            yTop: currentBottom,
            materialId: matId,
            stepId: step.id,
            side: 'back',
          });
        }
      }
    }
  };

  // 1. Apply photoresist (Single Spin-Coat, LOR Double-Coat Bilayer, OR Dry Film Lamination)
  if (coatMethod === 'dry-film') {
    const sag = cfg?.laminationSag ?? 0;
    const { yBottom, yTop } = computeDryFilmProfile(
      columns,
      _totalWidth,
      targetSide,
      resistThickness,
      sag
    );
    for (let i = 0; i < columns.length; i++) {
      const col = columns[i];
      if (col.segments.length === 0 || yTop[i] <= yBottom[i]) continue;
      const seg: MaterialSegment = {
        yBottom: yBottom[i],
        yTop: yTop[i],
        materialId: resistMatId,
        stepId: step.id,
        side: targetSide,
      };
      if (targetSide === 'front') {
        col.segments.push(seg);
      } else {
        col.segments.unshift(seg);
      }
    }
  } else {
    const planarization = cfg?.planarization ?? 100;
    // First coat (if LOR double coat): sacrificial Lift-Off Resist underlayer
    if (isLorBilayer && lorThickness > 0) {
      applySpinCoatLayer(lorMatId, lorThickness, planarization);
    }
    // Second / top coat: imaging photoresist
    applySpinCoatLayer(resistMatId, resistThickness, planarization);
  }

  // 2. Exposure (Mask Field Polarity) & Development (Resist Tone)
  // Dark-field: windows = clear apertures (exposed inside windows).
  // Light-field: windows = opaque chrome blockers (exposed outside windows).
  const isDissolved: boolean[] = new Array(columns.length).fill(false);

  for (let i = 0; i < columns.length; i++) {
    const x = columns[i].x;

    let inWindow = false;
    for (const win of windows) {
      if (x >= win.xStart && x <= win.xEnd) {
        inWindow = true;
        break;
      }
    }

    const isExposed = maskField === 'light-field' ? !inWindow : inWindow;
    isDissolved[i] = polarity === 'positive' ? isExposed : !isExposed;
  }

  // 3. Sidewall angle shaping (tapered < 90° or retrograde undercut > 90°) on top imaging resist
  if (Math.abs(sidewallAngle - 90) >= 0.25) {
    applyResistAngle(
      columns,
      isDissolved,
      sidewallAngle,
      resistMatId,
      step.id,
      targetSide,
      _totalWidth
    );
  }

  // 4. Remove resist (and LOR underlayer if bilayer) from dissolved columns on this side
  for (let i = 0; i < columns.length; i++) {
    if (isDissolved[i]) {
      const col = columns[i];
      col.segments = col.segments.filter((seg) => {
        if (seg.stepId !== step.id || seg.side !== targetSide) return true;
        if (seg.materialId === resistMatId) return false;
        if (isLorBilayer && seg.materialId === lorMatId) return false;
        return true;
      });
    }
  }

  // 5. Adjustable lateral LOR undercut beneath top imaging resist overhang
  if (isLorBilayer && lorThickness > 0 && lorUndercut > 0) {
    applyLorUndercut(
      columns,
      isDissolved,
      lorUndercut,
      lorMatId,
      resistMatId,
      step.id,
      targetSide,
      _totalWidth
    );
  }
}

function computeDistanceToDissolvedEdge(
  columns: ColumnProfile[],
  isDissolved: boolean[],
  totalWidth: number
): Float64Array {
  const numCols = columns.length;
  const distToEdge = new Float64Array(numCols);
  if (numCols === 0) return distToEdge;

  const dx = totalWidth / numCols;
  const distToOpeningLeft = new Float64Array(numCols);
  const distToOpeningRight = new Float64Array(numCols);

  let lastDissolvedIdx = -1;
  for (let i = 0; i < numCols; i++) {
    if (isDissolved[i]) {
      lastDissolvedIdx = i;
      distToOpeningLeft[i] = 0;
    } else if (lastDissolvedIdx === -1) {
      distToOpeningLeft[i] = Infinity;
    } else {
      const boundX = (lastDissolvedIdx + 1) * dx;
      distToOpeningLeft[i] = columns[i].x - boundX;
    }
  }

  let nextDissolvedIdx = -1;
  for (let i = numCols - 1; i >= 0; i--) {
    if (isDissolved[i]) {
      nextDissolvedIdx = i;
      distToOpeningRight[i] = 0;
    } else if (nextDissolvedIdx === -1) {
      distToOpeningRight[i] = Infinity;
    } else {
      const boundX = nextDissolvedIdx * dx;
      distToOpeningRight[i] = boundX - columns[i].x;
    }
  }

  for (let i = 0; i < numCols; i++) {
    distToEdge[i] = Math.min(distToOpeningLeft[i], distToOpeningRight[i]);
  }
  return distToEdge;
}

/**
 * Isotropic alkaline developer lateral undercut of LOR underlayer beneath the top imaging resist
 */
function applyLorUndercut(
  columns: ColumnProfile[],
  isDissolved: boolean[],
  undercutNm: number,
  lorMatId: string,
  resistMatId: string,
  stepId: string,
  targetSide: 'front' | 'back',
  totalWidth: number
): void {
  const numCols = columns.length;
  if (numCols === 0 || undercutNm <= 0) return;

  const distToEdge = computeDistanceToDissolvedEdge(columns, isDissolved, totalWidth);

  for (let i = 0; i < numCols; i++) {
    if (isDissolved[i]) continue;
    const dEdge = distToEdge[i];
    if (!Number.isFinite(dEdge) || dEdge >= undercutNm) continue;

    const col = columns[i];
    const prSeg = col.segments.find(
      (s) =>
        s.materialId === resistMatId &&
        s.stepId === stepId &&
        s.side === targetSide
    );
    if (prSeg) {
      prSeg.isOverhang = true;
    }

    const lorIdx = col.segments.findIndex(
      (s) =>
        s.materialId === lorMatId &&
        s.stepId === stepId &&
        s.side === targetSide
    );
    if (lorIdx === -1) continue;

    const lorSeg = col.segments[lorIdx];
    const lorHeight = lorSeg.yTop - lorSeg.yBottom;
    if (lorHeight <= 0) {
      col.segments.splice(lorIdx, 1);
      continue;
    }

    // Concave isotropic wet-development fillet near the LOR undercut front,
    // leaving full clear overhang cavity of width `undercutNm` at the LOR/PR interface
    const footRadius = Math.min(undercutNm * 0.4, lorHeight * 0.65);
    if (footRadius <= 1 || dEdge <= undercutNm - footRadius) {
      col.segments.splice(lorIdx, 1);
      continue;
    }

    const u = Math.max(0, Math.min(1, (dEdge - (undercutNm - footRadius)) / footRadius));
    const frac = 1 - Math.sqrt(Math.max(0, 1 - u * u));
    if (lorHeight * frac < 1) {
      col.segments.splice(lorIdx, 1);
      continue;
    }

    if (targetSide === 'front') {
      lorSeg.yTop = lorSeg.yBottom + lorHeight * frac;
    } else {
      lorSeg.yBottom = lorSeg.yTop - lorHeight * frac;
    }
  }
}

/**
 * Tapered (< 90°) and Retrograde / Lift-off Undercut (> 90°) modeling for photoresist sidewalls
 */
function applyResistAngle(
  columns: ColumnProfile[],
  isDissolved: boolean[],
  angle: number,
  resistMatId: string,
  stepId: string,
  targetSide: 'front' | 'back',
  totalWidth: number
): void {
  const numCols = columns.length;
  if (numCols === 0) return;

  const clampedAngle = Math.max(45, Math.min(135, angle));
  const absTan = Math.abs(Math.tan((clampedAngle * Math.PI) / 180));
  if (absTan < 1e-4) return;

  const isRetrograde = clampedAngle > 90;
  const distToEdge = computeDistanceToDissolvedEdge(columns, isDissolved, totalWidth);

  for (let i = 0; i < numCols; i++) {
    if (isDissolved[i]) continue;
    const dEdge = distToEdge[i];
    if (!Number.isFinite(dEdge)) continue;

    const col = columns[i];
    const seg = col.segments.find(
      (s) =>
        s.materialId === resistMatId &&
        s.stepId === stepId &&
        s.side === targetSide
    );
    if (!seg) continue;

    const resistHeight = seg.yTop - seg.yBottom;
    if (resistHeight <= 0) continue;

    const lateralRun = resistHeight / absTan;
    if (lateralRun <= 0 || dEdge >= lateralRun) continue;

    const frac = Math.max(0.03, Math.min(1, dEdge / lateralRun));

    if (!isRetrograde) {
      // Tapered (< 90°): base footprint preserved, outer surface slopes inward
      if (targetSide === 'front') {
        seg.yTop = seg.yBottom + resistHeight * frac;
      } else {
        seg.yBottom = seg.yTop - resistHeight * frac;
      }
    } else {
      // Retrograde / Lift-off Undercut (> 90°): outer lip preserved, base undercut inward
      const cutFrac = 1 - frac;
      if (targetSide === 'front') {
        seg.yBottom = seg.yBottom + resistHeight * cutFrac;
      } else {
        seg.yTop = seg.yTop - resistHeight * cutFrac;
      }
      seg.isOverhang = true;
    }
  }
}

/**
 * Handles Etching on either frontside (top-down) or backside (bottom-up):
 * Anisotropic RIE, DRIE Bosch, Isotropic Wet Etch, KOH
 */
function applyEtchSide(
  columns: ColumnProfile[],
  step: ProcessStep,
  materials: Material[],
  totalWidth: number,
  targetSide: 'front' | 'back',
  scallopWalls?: ScallopWall[],
  etchLibrary?: EtchRecipe[]
): void {
  const cfg = step.etch;
  const linkedRecipe = cfg?.etchRecipeId
    ? getEtchRecipeById(etchLibrary, cfg.etchRecipeId)
    : undefined;
  const activeRecipe = linkedRecipe;
  const isRateDriven = Boolean(activeRecipe);
  const depth = cfg?.depth ?? step.thickness ?? 200;
  const targetMatId = cfg?.targetMaterialId ?? 'all';
  const isotropy =
    cfg?.isotropy ?? (cfg?.etchType === 'wet-isotropic' ? 0.95 : 0);
  const stopLayerId = cfg?.stopLayerMaterialId;
  const sidewallAngle = cfg?.sidewallAngle ?? 90;
  const dx = totalWidth / columns.length;

  const etchTimeMin = (() => {
    if (!linkedRecipe) return 0;
    if (cfg?.rateMode === 'time-rate') {
      return Math.max(0.001, (cfg?.etchTimeSec ?? 60) / 60);
    }
    if (depth <= 0) return 0;
    const refMatId =
      cfg?.referenceMaterialId ||
      (targetMatId !== 'all' ? targetMatId : linkedRecipe.primaryMaterialId);
    const refRate = getEtchRateNmMin(linkedRecipe, refMatId);
    return refRate > 0 ? depth / refRate : 0;
  })();

  if (!isRateDriven && depth <= 0) return;
  if (isRateDriven && etchTimeMin <= 0) return;

  const maskEtchTimeMin = linkedRecipe ? etchTimeMin : 0;

  // 1. Identify which columns have exposed target material at the active surface
  const isColumnExposed: boolean[] = new Array(columns.length).fill(false);
  const wasProtectedResistCol = new Uint8Array(columns.length);

  for (let i = 0; i < columns.length; i++) {
    const col = columns[i];
    if (col.segments.length === 0) continue;
    const surfaceSeg =
      targetSide === 'front'
        ? col.segments[col.segments.length - 1]
        : col.segments[0];

    const mat = getMaterialById(materials, surfaceSeg.materialId);
    const isProtectedResist =
      mat.category === 'photoresist' &&
      cfg?.etchType !== 'ashing' &&
      targetMatId !== surfaceSeg.materialId;

    if (isProtectedResist) {
      isColumnExposed[i] = false;
      wasProtectedResistCol[i] = 1;
    } else if (targetMatId === 'all' || surfaceSeg.materialId === targetMatId) {
      if (activeRecipe) {
        isColumnExposed[i] =
          getEtchRateNmMin(activeRecipe, surfaceSeg.materialId) > 0;
      } else {
        isColumnExposed[i] = true;
      }
    }
  }

  // 2. Nominal vertical etch depth per column (time-and-rate integrated when recipe-driven)
  const baseDepthPerCol = new Float64Array(columns.length);
  let maxBaseDepth = 0;
  for (let i = 0; i < columns.length; i++) {
    if (!isColumnExposed[i]) continue;
    if (!activeRecipe) {
      baseDepthPerCol[i] = depth;
      if (depth > maxBaseDepth) maxBaseDepth = depth;
      continue;
    }

    const col = columns[i];
    const orderedSegs =
      targetSide === 'front' ? [...col.segments].reverse() : [...col.segments];
    let remTime = etchTimeMin;
    let accumDepth = 0;
    for (const seg of orderedSegs) {
      const mat = getMaterialById(materials, seg.materialId);
      if (
        mat.category === 'photoresist' &&
        cfg?.etchType !== 'ashing' &&
        targetMatId !== seg.materialId
      ) {
        break;
      }
      if (stopLayerId && seg.materialId === stopLayerId) break;
      if (targetMatId !== 'all' && seg.materialId !== targetMatId) break;

      const rate = getEtchRateNmMin(activeRecipe, seg.materialId);
      if (rate <= 0) break;

      const segH = seg.yTop - seg.yBottom;
      const timeNeeded = segH / rate;
      if (remTime >= timeNeeded) {
        remTime -= timeNeeded;
        accumDepth += segH;
      } else {
        accumDepth += remTime * rate;
        remTime = 0;
        break;
      }
    }
    baseDepthPerCol[i] = accumDepth;
    if (accumDepth > maxBaseDepth) maxBaseDepth = accumDepth;
  }

  let maxEtchableHorizon = maxBaseDepth;
  if (isRateDriven && activeRecipe && isotropy > 0) {
    let maxRateInWafer = 0;
    for (let i = 0; i < columns.length; i++) {
      const col = columns[i];
      for (let s = 0; s < col.segments.length; s++) {
        const seg = col.segments[s];
        const mat = getMaterialById(materials, seg.materialId);
        if (
          mat.category === 'photoresist' &&
          cfg?.etchType !== 'ashing' &&
          targetMatId !== seg.materialId
        ) {
          continue;
        }
        if (stopLayerId && seg.materialId === stopLayerId) continue;
        if (targetMatId !== 'all' && seg.materialId !== targetMatId) continue;
        const r = getEtchRateNmMin(activeRecipe, seg.materialId);
        if (r > maxRateInWafer) maxRateInWafer = r;
      }
    }
    const horizon = maxRateInWafer * etchTimeMin;
    if (horizon > maxEtchableHorizon) maxEtchableHorizon = horizon;
  }

  const refDepthForScale = isRateDriven
    ? isotropy > 0
      ? maxEtchableHorizon
      : maxBaseDepth
    : depth;
  if (refDepthForScale <= 0) {
    if (linkedRecipe && maskEtchTimeMin > 0) {
      applyPhotoresistMaskConsumption(
        columns,
        wasProtectedResistCol,
        materials,
        linkedRecipe,
        maskEtchTimeMin,
        targetSide,
        targetMatId,
        stopLayerId
      );
    }
    return;
  }

  const rawEtchType = cfg?.etchType || 'rie';
  const isBoschDrie = rawEtchType === 'drie-bosch';
  const isKohEtch = rawEtchType === 'wet-koh';
  const isDryEtch = ['rie', 'drie-bosch', 'ion-beam', 'ashing'].includes(rawEtchType);

  const colSurfaceRate = new Float64Array(columns.length);
  let maxExposedFastRate = 0;
  let fastOpenRefDepth = 0;
  for (let i = 0; i < columns.length; i++) {
    if (!isColumnExposed[i] || columns[i].segments.length === 0) continue;
    if (!activeRecipe) {
      colSurfaceRate[i] = 1;
      maxExposedFastRate = 1;
      if (baseDepthPerCol[i] > fastOpenRefDepth) fastOpenRefDepth = baseDepthPerCol[i];
      continue;
    }
    const surfSeg =
      targetSide === 'front'
        ? columns[i].segments[columns[i].segments.length - 1]
        : columns[i].segments[0];
    const r = getEtchRateNmMin(activeRecipe, surfSeg.materialId);
    colSurfaceRate[i] = r;
    if (r > maxExposedFastRate) maxExposedFastRate = r;
    if (baseDepthPerCol[i] > fastOpenRefDepth) fastOpenRefDepth = baseDepthPerCol[i];
  }
  if (fastOpenRefDepth <= 0) fastOpenRefDepth = refDepthForScale;

  // Classify columns acting as a selective hardmask / slow shoulder relative to fast trench layers
  const isMaskShoulderCol = (colIdx: number): boolean => {
    if (!isColumnExposed[colIdx]) return true;
    if (
      activeRecipe &&
      maxExposedFastRate > 0 &&
      colSurfaceRate[colIdx] < 0.2 * maxExposedFastRate &&
      baseDepthPerCol[colIdx] <= 0.35 * fastOpenRefDepth
    ) {
      return true;
    }
    return false;
  };

  // True Knudsen neutral/radical conductance ARDE solver referenced to open-field dose:
  // dz/dt = R0 / (1 + k * (z + z_pre) / W)  =>  z + (k / W) * (z_pre * z + z^2 / 2) = D0
  const colArdeLagRatio = new Float64Array(columns.length).fill(1);
  const colLocalAR = new Float64Array(columns.length).fill(0);
  const colArdeEffWidth = new Float64Array(columns.length).fill(Infinity);
  const colArdePreDepth = new Float64Array(columns.length).fill(0);

  if (cfg?.ardeEnabled && isDryEtch) {
    const kLag = Math.max(0.05, cfg.ardeStrength ?? 0.5);
    const dOpenField =
      isRateDriven && activeRecipe
        ? Math.max(
            fastOpenRefDepth,
            getEtchRateNmMin(
              activeRecipe,
              cfg?.referenceMaterialId || activeRecipe.primaryMaterialId
            ) * etchTimeMin
          )
        : refDepthForScale;

    const origBaseDepth = Float64Array.from(baseDepthPerCol);
    interface ArdeRun {
      runStart: number;
      runEnd: number;
      effectiveWidth: number;
      preDepth: number;
      rawLagFactor: number;
    }
    const ardeRuns: ArdeRun[] = [];
    let maxRawLag = 0;

    let idx = 0;
    while (idx < columns.length) {
      if (isMaskShoulderCol(idx)) {
        idx++;
        continue;
      }
      const runStart = idx;
      while (idx < columns.length && !isMaskShoulderCol(idx)) {
        idx++;
      }
      const runEnd = idx - 1;

      // Blanket (completely unmasked) wafer experiences no feature-scale ARDE lag
      if (runStart === 0 && runEnd === columns.length - 1) {
        continue;
      }

      const rawWidth = (runEnd - runStart + 1) * dx;
      const touchesBoundary = runStart === 0 || runEnd === columns.length - 1;
      const effectiveWidth = Math.max(10, touchesBoundary ? rawWidth * 2 : rawWidth);

      // Estimate pre-existing mask/trench shoulder height above the opening floor
      let floorSum = 0;
      for (let c = runStart; c <= runEnd; c++) {
        floorSum +=
          targetSide === 'front' ? getTopY(columns[c]) : getBottomY(columns[c]);
      }
      const avgFloorY = floorSum / (runEnd - runStart + 1);

      let shoulderSum = 0;
      let shoulderCount = 0;
      if (runStart > 0 && columns[runStart - 1].segments.length > 0) {
        shoulderSum +=
          targetSide === 'front'
            ? getTopY(columns[runStart - 1])
            : getBottomY(columns[runStart - 1]);
        shoulderCount++;
      }
      if (runEnd < columns.length - 1 && columns[runEnd + 1].segments.length > 0) {
        shoulderSum +=
          targetSide === 'front'
            ? getTopY(columns[runEnd + 1])
            : getBottomY(columns[runEnd + 1]);
        shoulderCount++;
      }
      const avgShoulderY = shoulderCount > 0 ? shoulderSum / shoulderCount : avgFloorY;
      const preDepth =
        targetSide === 'front'
          ? Math.max(0, avgShoulderY - avgFloorY)
          : Math.max(0, avgFloorY - avgShoulderY);

      const a = kLag / (2 * effectiveWidth);
      const b = 1 + (kLag * preDepth) / effectiveWidth;
      const D0 = Math.max(1e-6, dOpenField);
      const laggedRefDepth = (2 * D0) / (b + Math.sqrt(b * b + 4 * a * D0));
      const rawLagFactor = Math.max(0.02, Math.min(1, laggedRefDepth / D0));

      let runHasEtchable = false;
      for (let c = runStart; c <= runEnd; c++) {
        if (origBaseDepth[c] > 0) {
          runHasEtchable = true;
          break;
        }
      }
      if (runHasEtchable && rawLagFactor > maxRawLag) {
        maxRawLag = rawLagFactor;
      }

      ardeRuns.push({
        runStart,
        runEnd,
        effectiveWidth,
        preDepth,
        rawLagFactor,
      });
    }

    // Normalize lag factors so the widest/least-lagged opening achieves 1.0 (matches user depth)
    // while narrower features retain their exact relative Knudsen ARDE lag ratio.
    const normDiv = maxRawLag > 1e-6 ? maxRawLag : 1;

    for (const run of ardeRuns) {
      const lagFactor = Math.max(0.02, Math.min(1, run.rawLagFactor / normDiv));
      for (let c = run.runStart; c <= run.runEnd; c++) {
        if (activeRecipe) {
          const col = columns[c];
          const orderedSegs =
            targetSide === 'front' ? [...col.segments].reverse() : [...col.segments];
          let remTime = etchTimeMin * lagFactor;
          let accumDepth = 0;
          for (const seg of orderedSegs) {
            const mat = getMaterialById(materials, seg.materialId);
            if (
              mat.category === 'photoresist' &&
              cfg?.etchType !== 'ashing' &&
              targetMatId !== seg.materialId
            ) {
              break;
            }
            if (stopLayerId && seg.materialId === stopLayerId) break;
            if (targetMatId !== 'all' && seg.materialId !== targetMatId) break;

            const rate = getEtchRateNmMin(activeRecipe, seg.materialId);
            if (rate <= 0) break;

            const segH = seg.yTop - seg.yBottom;
            const timeNeeded = segH / rate;
            if (remTime >= timeNeeded) {
              remTime -= timeNeeded;
              accumDepth += segH;
            } else {
              accumDepth += remTime * rate;
              remTime = 0;
              break;
            }
          }
          baseDepthPerCol[c] = accumDepth;
        } else {
          baseDepthPerCol[c] = origBaseDepth[c] * lagFactor;
        }
        colArdeLagRatio[c] = lagFactor;
        colLocalAR[c] = (run.preDepth + baseDepthPerCol[c]) / run.effectiveWidth;
        colArdeEffWidth[c] = run.effectiveWidth;
        colArdePreDepth[c] = run.preDepth;
      }
    }
  }

  const isCrystalMat = (materialId: string): boolean => {
    if (!isKohEtch) return true;
    return isCrystallineKohMaterial(getMaterialById(materials, materialId));
  };

  // Honor explicit non-default KOH sidewall angle overrides (e.g. 35.26° inclined <110> planes);
  // otherwise derive the physical {111} intersection angle from each silicon layer's crystal orientation.
  const isDefaultKohAngle =
    !Number.isFinite(cfg?.sidewallAngle) ||
    Math.abs((cfg?.sidewallAngle ?? 54.74) - 54.74) < 0.1;

  const getKohAngleForMat = (materialId: string): number => {
    if (!isDefaultKohAngle) {
      return Math.max(15, Math.min(90, cfg?.sidewallAngle ?? 54.74));
    }
    return getKohSidewallAngleForMaterial(
      getMaterialById(materials, materialId),
      54.74
    );
  };

  const isBarrierSegment = (seg: MaterialSegment): boolean => {
    const mat = getMaterialById(materials, seg.materialId);
    if (
      mat.category === 'photoresist' &&
      cfg?.etchType !== 'ashing' &&
      targetMatId !== seg.materialId
    ) {
      return true;
    }
    if (stopLayerId && seg.materialId === stopLayerId) return true;
    if (targetMatId !== 'all' && seg.materialId !== targetMatId) return true;
    if (activeRecipe && getEtchRateNmMin(activeRecipe, seg.materialId) <= 0) {
      return true;
    }
    return false;
  };

  const computeVerticalReach = (colIdx: number, budget: number): number => {
    const col = columns[colIdx];
    if (col.segments.length === 0) return 0;
    const surfaceY = targetSide === 'front' ? getTopY(col) : getBottomY(col);
    if (budget <= 0 || !isColumnExposed[colIdx]) return surfaceY;

    const ordered =
      targetSide === 'front' ? [...col.segments].reverse() : [...col.segments];
    let rem = budget;
    let reachedY = surfaceY;
    for (const seg of ordered) {
      if (isBarrierSegment(seg)) break;
      const segH = seg.yTop - seg.yBottom;
      if (rem >= segH) {
        rem -= segH;
        reachedY = targetSide === 'front' ? seg.yBottom : seg.yTop;
      } else {
        reachedY =
          targetSide === 'front' ? seg.yTop - rem : seg.yBottom + rem;
        rem = 0;
        break;
      }
    }
    return reachedY;
  };

  // Convex corner acceleration for isotropic etching (wet-isotropic, isotropy >= 0.15, or isotropic materials in wet-koh)
  const isIsotropicEtch =
    cfg?.etchType === 'wet-isotropic' || isotropy >= 0.15 || isKohEtch;
  const convexCornerColScale = new Float64Array(columns.length).fill(1);
  if (cfg?.convexCornerEffect && isIsotropicEtch) {
    const cornerBoostStrength = Math.max(0.05, cfg.convexCornerStrength ?? 0.6);
    const cornerFactors = computeConvexCornerFactors(
      columns,
      totalWidth,
      targetSide,
      refDepthForScale
    );
    for (let i = 0; i < columns.length; i++) {
      if (!isColumnExposed[i] || cornerFactors[i] <= 0) continue;
      if (isKohEtch && isotropy < 0.15 && columns[i].segments.length > 0) {
        const surfSeg =
          targetSide === 'front'
            ? columns[i].segments[columns[i].segments.length - 1]
            : columns[i].segments[0];
        if (surfSeg && isCrystalMat(surfSeg.materialId)) continue;
      }
      const boost = 1 + cornerBoostStrength * cornerFactors[i];
      baseDepthPerCol[i] *= boost;
      convexCornerColScale[i] = boost;
    }
  }

  const supportsPositiveTaper =
    rawEtchType === 'wet-koh' ||
    rawEtchType === 'rie' ||
    rawEtchType === 'ion-beam';
  const isReentrant =
    sidewallAngle > 90.5 &&
    (rawEtchType === 'rie' || rawEtchType === 'drie-bosch');
  const isCrystallographic =
    rawEtchType === 'wet-koh' || (supportsPositiveTaper && sidewallAngle < 89.5);
  const etchDepthPerCol = new Float64Array(baseDepthPerCol);

  // Tapered sidewalls for non-Bosch dry etch (< 89.5°):
  // Non-zero isotropy shifts the sloped wall laterally outward by U = D * isotropy
  // while preserving the target sidewall angle.
  if (isCrystallographic && !isKohEtch) {
    const clampedAngle = Math.max(15, Math.min(89.5, sidewallAngle));
    const angleRad = (clampedAngle * Math.PI) / 180;
    const tanAngle = Math.tan(angleRad);

    for (let i = 0; i < columns.length; i++) {
      if (isMaskShoulderCol(i)) continue;
      const col = columns[i];
      const surfaceY = targetSide === 'front' ? getTopY(col) : getBottomY(col);
      const localDepth = baseDepthPerCol[i];
      const lateralUndercut = localDepth * Math.max(0, isotropy);

      // Only count a masking/shoulder neighbor if it stands at or above this column's surface elevation
      let stepsLeft = 0;
      let leftMaskFound = false;
      while (i - stepsLeft >= 0) {
        const k = i - stepsLeft;
        if (isMaskShoulderCol(k)) {
          if (columns[k].segments.length > 0) {
            const kSurfY =
              targetSide === 'front' ? getTopY(columns[k]) : getBottomY(columns[k]);
            if (targetSide === 'front' ? kSurfY >= surfaceY - 1 : kSurfY <= surfaceY + 1) {
              leftMaskFound = true;
            }
          }
          break;
        }
        stepsLeft++;
      }

      let stepsRight = 0;
      let rightMaskFound = false;
      while (i + stepsRight < columns.length) {
        const k = i + stepsRight;
        if (isMaskShoulderCol(k)) {
          if (columns[k].segments.length > 0) {
            const kSurfY =
              targetSide === 'front' ? getTopY(columns[k]) : getBottomY(columns[k]);
            if (targetSide === 'front' ? kSurfY >= surfaceY - 1 : kSurfY <= surfaceY + 1) {
              rightMaskFound = true;
            }
          }
          break;
        }
        stepsRight++;
      }

      const distToLeftEdge = leftMaskFound ? (stepsLeft - 0.5) * dx : Infinity;
      const distToRightEdge = rightMaskFound ? (stepsRight - 0.5) * dx : Infinity;
      const nearestEdgeDist = Math.min(distToLeftEdge, distToRightEdge);

      if (Number.isFinite(nearestEdgeDist)) {
        const effHorizontalRun = nearestEdgeDist + lateralUndercut;
        etchDepthPerCol[i] = Math.min(localDepth, effHorizontalRun * tanAngle);
      }
    }
  } else if (isCrystallographic && isKohEtch) {
    // KOH / TMAH crystallographic clamping applies strictly to crystalline materials
    // using each layer's crystal orientation (<100>: 54.74°, <110>: 90° vertical, <111>: 70.53°).
    // Non-crystalline layers (poly-Si, Al, SiO2, quartz) etch vertically & isotropically without crystal facets.
    const rawVerticalFloor = new Float64Array(columns.length);
    for (let k = 0; k < columns.length; k++) {
      rawVerticalFloor[k] = computeVerticalReach(k, baseDepthPerCol[k]);
    }

    for (let i = 0; i < columns.length; i++) {
      if (!isColumnExposed[i] || baseDepthPerCol[i] <= 0) continue;
      const col = columns[i];
      const ordered =
        targetSide === 'front' ? [...col.segments].reverse() : [...col.segments];
      let rem = baseDepthPerCol[i];
      let allowedDepth = 0;
      let inCrystalBlock = false;
      let activeCrystalAngle = -1;
      let crystalBlockStartDepth = 0;
      let crystalBlockAllowance = Infinity;

      for (const seg of ordered) {
        if (isBarrierSegment(seg) || rem <= 0) break;
        const segH = seg.yTop - seg.yBottom;
        const want = Math.min(rem, segH);

        if (!isCrystalMat(seg.materialId)) {
          inCrystalBlock = false;
          activeCrystalAngle = -1;
          crystalBlockAllowance = Infinity;
          allowedDepth += want;
          rem -= want;
          continue;
        }

        const segKohAngle = getKohAngleForMat(seg.materialId);
        if (!inCrystalBlock || Math.abs(segKohAngle - activeCrystalAngle) > 0.1) {
          inCrystalBlock = true;
          activeCrystalAngle = segKohAngle;
          crystalBlockStartDepth = allowedDepth;
          const crystalSurfY = targetSide === 'front' ? seg.yTop : seg.yBottom;

          let stepsLeft = 1;
          let leftMaskFound = false;
          while (i - stepsLeft >= 0) {
            const k = i - stepsLeft;
            if (!isColumnExposed[k]) {
              if (columns[k].segments.length > 0) {
                const kSurfY =
                  targetSide === 'front' ? getTopY(columns[k]) : getBottomY(columns[k]);
                if (
                  targetSide === 'front'
                    ? kSurfY >= crystalSurfY - 1
                    : kSurfY <= crystalSurfY + 1
                ) {
                  leftMaskFound = true;
                }
              }
              break;
            } else if (columns[k].segments.length > 0) {
              const kRawFloor = rawVerticalFloor[k];
              if (
                targetSide === 'front'
                  ? kRawFloor > crystalSurfY + 1
                  : kRawFloor < crystalSurfY - 1
              ) {
                leftMaskFound = true;
                break;
              }
            }
            stepsLeft++;
          }

          let stepsRight = 1;
          let rightMaskFound = false;
          while (i + stepsRight < columns.length) {
            const k = i + stepsRight;
            if (!isColumnExposed[k]) {
              if (columns[k].segments.length > 0) {
                const kSurfY =
                  targetSide === 'front' ? getTopY(columns[k]) : getBottomY(columns[k]);
                if (
                  targetSide === 'front'
                    ? kSurfY >= crystalSurfY - 1
                    : kSurfY <= crystalSurfY + 1
                ) {
                  rightMaskFound = true;
                }
              }
              break;
            } else if (columns[k].segments.length > 0) {
              const kRawFloor = rawVerticalFloor[k];
              if (
                targetSide === 'front'
                  ? kRawFloor > crystalSurfY + 1
                  : kRawFloor < crystalSurfY - 1
              ) {
                rightMaskFound = true;
                break;
              }
            }
            stepsRight++;
          }

          const distToLeftEdge = leftMaskFound ? (stepsLeft - 0.5) * dx : Infinity;
          const distToRightEdge = rightMaskFound ? (stepsRight - 0.5) * dx : Infinity;
          const nearestEdgeDist = Math.min(distToLeftEdge, distToRightEdge);

          if (activeCrystalAngle >= 89.5) {
            // Vertical {111} sidewalls (e.g. Si <110> at 90°) impose no diagonal depth clamp
            crystalBlockAllowance = Infinity;
          } else if (Number.isFinite(nearestEdgeDist)) {
            const clampedSegAngle = Math.max(15, Math.min(89.5, activeCrystalAngle));
            const segTanAngle = Math.tan((clampedSegAngle * Math.PI) / 180);
            const lateralUndercut = rem * Math.max(0, isotropy);
            crystalBlockAllowance = (nearestEdgeDist + lateralUndercut) * segTanAngle;
          } else {
            crystalBlockAllowance = Infinity;
          }
        }

        const remAllowance = Math.max(
          0,
          crystalBlockAllowance - (allowedDepth - crystalBlockStartDepth)
        );
        const crystalCap = Math.min(want, remAllowance);
        allowedDepth += crystalCap;
        if (crystalCap < segH - 1e-4) {
          rem = 0;
          break;
        }
        rem -= crystalCap;
      }

      etchDepthPerCol[i] = allowedDepth;
    }
  }

  // Bosch DRIE sidewall scallops are modeled geometrically along the etched trench walls after step 5.

  // 3. Determine vertical etch reach per column before applying 2D lateral wavefront
  const verticalEtchFloor = new Float64Array(columns.length);
  for (let i = 0; i < columns.length; i++) {
    verticalEtchFloor[i] = computeVerticalReach(i, etchDepthPerCol[i]);
  }

  // 4. 2D Lateral Wavefront (Barrier-aware interval propagation for KOH & RIE/Wet)
  const finalFrontReachY = new Float64Array(columns.length);
  interface LateralReachWindow {
    winBot: number;
    winTop: number;
    reachY: number;
    kind: 'all' | 'crystal' | 'isotropic';
    exactInterval?: boolean;
  }
  const colLateralWindows: (LateralReachWindow[] | undefined)[] = new Array(
    columns.length
  );

  for (let j = 0; j < columns.length; j++) {
    finalFrontReachY[j] = verticalEtchFloor[j];
  }

  const subtractBarrierInterval = (
    intervals: [number, number][],
    barBot: number,
    barTop: number
  ): [number, number][] => {
    if (barTop <= barBot || intervals.length === 0) return intervals;
    const next: [number, number][] = [];
    for (const [a, b] of intervals) {
      if (barTop <= a || barBot >= b) {
        next.push([a, b]);
      } else {
        if (a < barBot) next.push([a, barBot]);
        if (barTop < b) next.push([barTop, b]);
      }
    }
    return next;
  };

  const subtractColBarriers = (
    intervals: [number, number][],
    col: ColumnProfile
  ): [number, number][] => {
    let curr = intervals;
    for (const seg of col.segments) {
      if (curr.length === 0) break;
      if (isBarrierSegment(seg)) {
        curr = subtractBarrierInterval(curr, seg.yBottom, seg.yTop);
      }
    }
    return curr;
  };

  const addLateralWindow = (
    colIdx: number,
    winBot: number,
    winTop: number,
    reachY: number,
    kind: 'all' | 'crystal' | 'isotropic' = 'all'
  ) => {
    if (targetSide === 'front') {
      if (reachY >= winTop) return;
    } else {
      if (reachY <= winBot) return;
    }
    let list = colLateralWindows[colIdx];
    if (!list) {
      list = [];
      colLateralWindows[colIdx] = list;
    }
    for (const existing of list) {
      if (
        !existing.exactInterval &&
        existing.kind === kind &&
        Math.abs(existing.winBot - winBot) < 1e-4 &&
        Math.abs(existing.winTop - winTop) < 1e-4
      ) {
        if (targetSide === 'front') {
          if (reachY < existing.reachY) existing.reachY = reachY;
        } else {
          if (reachY > existing.reachY) existing.reachY = reachY;
        }
        return;
      }
    }
    list.push({ winBot, winTop, reachY, kind });
  };

  const addExactLateralCut = (
    colIdx: number,
    cutBot: number,
    cutTop: number,
    kind: 'all' | 'crystal' | 'isotropic' = 'all'
  ) => {
    if (cutTop - cutBot <= 1e-4) return;
    let list = colLateralWindows[colIdx];
    if (!list) {
      list = [];
      colLateralWindows[colIdx] = list;
    }
    list.push({
      winBot: cutBot,
      winTop: cutTop,
      reachY: targetSide === 'front' ? cutBot : cutTop,
      kind,
      exactInterval: true,
    });
  };

  if (isotropy > 0 && isCrystallographic) {
    const defaultClampedAngle = Math.max(15, Math.min(89.5, sidewallAngle));
    const defaultTanAngle = Math.tan((defaultClampedAngle * Math.PI) / 180);

    for (let i = 0; i < columns.length; i++) {
      if (!isColumnExposed[i]) continue;
      const colI = columns[i];
      if (colI.segments.length === 0) continue;

      const yAirI = targetSide === 'front' ? getTopY(colI) : getBottomY(colI);
      let yCrystalAirI = yAirI;
      let localCrystalDepth = baseDepthPerCol[i];
      let maxReachedY = yAirI;
      let crystalMatId = '';

      const orderedSegsI =
        targetSide === 'front' ? [...colI.segments].reverse() : [...colI.segments];

      if (isKohEtch) {
        let rem = baseDepthPerCol[i];
        let foundCrystal = false;
        let crystalDepthAccum = 0;
        let lastCrystalReach = yAirI;
        for (const seg of orderedSegsI) {
          if (isBarrierSegment(seg) || rem <= 0) break;
          const h = seg.yTop - seg.yBottom;
          const used = Math.min(rem, h);
          if (!isCrystalMat(seg.materialId)) {
            if (foundCrystal) break;
            rem -= used;
            continue;
          }
          if (!foundCrystal) {
            foundCrystal = true;
            crystalMatId = seg.materialId;
            yCrystalAirI = targetSide === 'front' ? seg.yTop : seg.yBottom;
          }
          crystalDepthAccum += used;
          if (used >= h) {
            lastCrystalReach = targetSide === 'front' ? seg.yBottom : seg.yTop;
            rem -= h;
          } else {
            lastCrystalReach =
              targetSide === 'front' ? seg.yTop - used : seg.yBottom + used;
            rem = 0;
            break;
          }
        }
        if (!foundCrystal || crystalDepthAccum <= 0) continue;
        localCrystalDepth = crystalDepthAccum;
        maxReachedY = lastCrystalReach;
      } else {
        let rem = baseDepthPerCol[i];
        for (const seg of orderedSegsI) {
          if (isBarrierSegment(seg)) break;
          const h = seg.yTop - seg.yBottom;
          if (rem >= h) {
            rem -= h;
            maxReachedY = targetSide === 'front' ? seg.yBottom : seg.yTop;
          } else {
            maxReachedY =
              targetSide === 'front' ? seg.yTop - rem : seg.yBottom + rem;
            rem = 0;
            break;
          }
        }
      }

      const colKohAngle = isKohEtch && crystalMatId ? getKohAngleForMat(crystalMatId) : sidewallAngle;
      const isVerticalKoh = isKohEtch && colKohAngle >= 89.5;
      const colTanAngle = isKohEtch
        ? Math.tan((Math.max(15, Math.min(89.5, colKohAngle)) * Math.PI) / 180)
        : defaultTanAngle;

      const lateralUndercut = localCrystalDepth * isotropy;
      if (lateralUndercut <= 0) continue;
      const maxEtchableSpan = Math.abs(maxReachedY - yCrystalAirI);
      const winKind: 'all' | 'crystal' = isKohEtch ? 'crystal' : 'all';

      const isLeftMaskEdge = i > 0 && !isColumnExposed[i - 1];
      const isRightMaskEdge =
        i < columns.length - 1 && !isColumnExposed[i + 1];
      const colRadius = Math.ceil(lateralUndercut / dx + 0.5);

      // 4A. Mask undercut preserving crystallographic sidewallAngle (barrier-aware)
      if (isLeftMaskEdge) {
        const maskEdgeX = i * dx;
        let activeIntervals: [number, number][] =
          targetSide === 'front'
            ? [[maxReachedY, Infinity]]
            : [[-Infinity, maxReachedY]];
        activeIntervals = subtractColBarriers(activeIntervals, colI);

        for (let stepCols = 1; stepCols <= colRadius; stepCols++) {
          const j = i - stepCols;
          if (j < 0 || isColumnExposed[j] || activeIntervals.length === 0) break;
          const distUnderMask = maskEdgeX - columns[j].x;
          const remainingRun = lateralUndercut - distUnderMask;
          if (remainingRun <= 0) break;

          activeIntervals = subtractColBarriers(activeIntervals, columns[j]);
          if (activeIntervals.length === 0) break;

          const undercutDepth = isVerticalKoh
            ? maxEtchableSpan
            : Math.min(maxEtchableSpan, remainingRun * colTanAngle);
          if (undercutDepth <= 0) continue;

          if (targetSide === 'front') {
            const rawTargetY = yCrystalAirI - undercutDepth;
            for (const [winBot, winTop] of activeIntervals) {
              const reachY = Math.max(winBot, rawTargetY);
              if (!isKohEtch && winTop === Infinity && reachY < finalFrontReachY[j]) {
                finalFrontReachY[j] = reachY;
              }
              addLateralWindow(j, winBot, winTop, reachY, winKind);
            }
          } else {
            const rawTargetY = yCrystalAirI + undercutDepth;
            for (const [winBot, winTop] of activeIntervals) {
              const reachY = Math.min(winTop, rawTargetY);
              if (!isKohEtch && winBot === -Infinity && reachY > finalFrontReachY[j]) {
                finalFrontReachY[j] = reachY;
              }
              addLateralWindow(j, winBot, winTop, reachY, winKind);
            }
          }
        }
      }

      if (isRightMaskEdge) {
        const maskEdgeX = (i + 1) * dx;
        let activeIntervals: [number, number][] =
          targetSide === 'front'
            ? [[maxReachedY, Infinity]]
            : [[-Infinity, maxReachedY]];
        activeIntervals = subtractColBarriers(activeIntervals, colI);

        for (let stepCols = 1; stepCols <= colRadius; stepCols++) {
          const j = i + stepCols;
          if (j >= columns.length || isColumnExposed[j] || activeIntervals.length === 0) break;
          const distUnderMask = columns[j].x - maskEdgeX;
          const remainingRun = lateralUndercut - distUnderMask;
          if (remainingRun <= 0) break;

          activeIntervals = subtractColBarriers(activeIntervals, columns[j]);
          if (activeIntervals.length === 0) break;

          const undercutDepth = isVerticalKoh
            ? maxEtchableSpan
            : Math.min(maxEtchableSpan, remainingRun * colTanAngle);
          if (undercutDepth <= 0) continue;

          if (targetSide === 'front') {
            const rawTargetY = yCrystalAirI - undercutDepth;
            for (const [winBot, winTop] of activeIntervals) {
              const reachY = Math.max(winBot, rawTargetY);
              if (!isKohEtch && winTop === Infinity && reachY < finalFrontReachY[j]) {
                finalFrontReachY[j] = reachY;
              }
              addLateralWindow(j, winBot, winTop, reachY, winKind);
            }
          } else {
            const rawTargetY = yCrystalAirI + undercutDepth;
            for (const [winBot, winTop] of activeIntervals) {
              const reachY = Math.min(winTop, rawTargetY);
              if (!isKohEtch && winBot === -Infinity && reachY > finalFrontReachY[j]) {
                finalFrontReachY[j] = reachY;
              }
              addLateralWindow(j, winBot, winTop, reachY, winKind);
            }
          }
        }
      }

      // 4B. Open-topography sidewall recession at sidewallAngle
      const vReachI = verticalEtchFloor[i];
      for (const dir of [-1, 1] as const) {
        const wallEdgeX = dir === -1 ? i * dx : (i + 1) * dx;
        let activeIntervals: [number, number][] =
          targetSide === 'front'
            ? [[vReachI, Infinity]]
            : [[-Infinity, vReachI]];
        activeIntervals = subtractColBarriers(activeIntervals, colI);

        for (let stepCols = 1; stepCols <= colRadius; stepCols++) {
          const j = i + dir * stepCols;
          if (j < 0 || j >= columns.length || !isColumnExposed[j]) break;
          const yAirJ =
            targetSide === 'front' ? getTopY(columns[j]) : getBottomY(columns[j]);
          const standsTaller =
            targetSide === 'front' ? yAirJ > yCrystalAirI + 1 : yAirJ < yCrystalAirI - 1;
          if (!standsTaller) break;

          activeIntervals = subtractColBarriers(activeIntervals, columns[j]);
          if (activeIntervals.length === 0) break;

          const distIntoWall = Math.abs(columns[j].x - wallEdgeX);
          const remainingRun = lateralUndercut - distIntoWall;
          if (remainingRun <= 0) break;

          const extraDrop = isVerticalKoh ? maxEtchableSpan : remainingRun * colTanAngle;
          if (targetSide === 'front') {
            const rawTargetY = Math.max(vReachI, verticalEtchFloor[j] - extraDrop);
            const topOpen = activeIntervals.find((iv) => iv[1] === Infinity);
            if (topOpen) {
              const targetY = Math.max(topOpen[0], rawTargetY);
              if (isKohEtch) {
                addLateralWindow(j, topOpen[0], Infinity, targetY, 'crystal');
              } else if (targetY < finalFrontReachY[j]) {
                finalFrontReachY[j] = targetY;
              }
            }
          } else {
            const rawTargetY = Math.min(vReachI, verticalEtchFloor[j] + extraDrop);
            const botOpen = activeIntervals.find((iv) => iv[0] === -Infinity);
            if (botOpen) {
              const targetY = Math.min(botOpen[1], rawTargetY);
              if (isKohEtch) {
                addLateralWindow(j, -Infinity, botOpen[1], targetY, 'crystal');
              } else if (targetY > finalFrontReachY[j]) {
                finalFrontReachY[j] = targetY;
              }
            }
          }
        }
      }
    }
  }

  // Non-crystalline materials in KOH/TMAH (e.g., poly-Si, Al, SiO2, quartz) still etch isotropically
  if (isKohEtch) {
    let maxIsoRadiusAll = 0;
    if (!activeRecipe) {
      maxIsoRadiusAll = refDepthForScale;
    } else {
      const seenNonCrystalMats = new Set<string>();
      for (const col of columns) {
        for (const seg of col.segments) {
          if (isBarrierSegment(seg) || isCrystalMat(seg.materialId)) continue;
          if (seenNonCrystalMats.has(seg.materialId)) continue;
          seenNonCrystalMats.add(seg.materialId);
          const r = getEtchRateNmMin(activeRecipe, seg.materialId) * etchTimeMin;
          if (r > maxIsoRadiusAll) maxIsoRadiusAll = r;
        }
      }
      if (cfg?.convexCornerEffect && maxBaseDepth > maxIsoRadiusAll) {
        maxIsoRadiusAll = maxBaseDepth;
      }
    }

    if (maxIsoRadiusAll > 0) {
      const globalColRadius = Math.min(
        columns.length,
        Math.ceil(maxIsoRadiusAll / dx + 0.5)
      );

      for (let i = 0; i < columns.length; i++) {
        const colI = columns[i];
        if (colI.segments.length === 0) continue;

        const topSurfaceMat = getMaterialById(
          materials,
          targetSide === 'front'
            ? colI.segments[colI.segments.length - 1].materialId
            : colI.segments[0].materialId
        );
        const hasProtectiveResist =
          topSurfaceMat.category === 'photoresist' && cfg?.etchType !== 'ashing';
        if (hasProtectiveResist) continue;

        const yAirI = targetSide === 'front' ? getTopY(colI) : getBottomY(colI);
        const vReachI = verticalEtchFloor[i];
        const maxIsoI = !activeRecipe
          ? baseDepthPerCol[i] > 0
            ? baseDepthPerCol[i]
            : refDepthForScale
          : maxIsoRadiusAll;
        if (maxIsoI <= 0) continue;

        let baseIntervals: [number, number][] =
          targetSide === 'front'
            ? [[vReachI, Infinity]]
            : [[-Infinity, vReachI]];
        baseIntervals = subtractColBarriers(baseIntervals, colI);
        if (baseIntervals.length === 0) continue;

        const colRadiusI = Math.min(
          globalColRadius,
          Math.ceil(maxIsoI / dx + 0.5)
        );

        for (const dir of [-1, 1] as const) {
          let activeIntervals = baseIntervals;

          for (let stepCols = 1; stepCols <= colRadiusI; stepCols++) {
            const j = i + dir * stepCols;
            if (j < 0 || j >= columns.length) break;
            const distX = (stepCols - 0.5) * dx;
            if (distX > maxIsoI) break;

            activeIntervals = subtractColBarriers(activeIntervals, columns[j]);
            // Solid unetched crystal silicon blocks lateral isotropic attack behind it
            for (const seg of columns[j].segments) {
              if (!isCrystalMat(seg.materialId)) continue;
              if (targetSide === 'front') {
                const solidTop = Math.min(seg.yTop, verticalEtchFloor[j]);
                if (solidTop > seg.yBottom) {
                  activeIntervals = subtractBarrierInterval(
                    activeIntervals,
                    seg.yBottom,
                    solidTop
                  );
                }
              } else {
                const solidBot = Math.max(seg.yBottom, verticalEtchFloor[j]);
                if (seg.yTop > solidBot) {
                  activeIntervals = subtractBarrierInterval(
                    activeIntervals,
                    solidBot,
                    seg.yTop
                  );
                }
              }
              if (activeIntervals.length === 0) break;
            }
            if (activeIntervals.length === 0) break;

            for (const seg of columns[j].segments) {
              if (isBarrierSegment(seg) || isCrystalMat(seg.materialId)) continue;

              const rawMatR = activeRecipe
                ? getEtchRateNmMin(activeRecipe, seg.materialId) * etchTimeMin
                : baseDepthPerCol[i] > 0
                ? baseDepthPerCol[i]
                : refDepthForScale;
              let matR = rawMatR;
              if (activeRecipe && cfg?.convexCornerEffect) {
                const surfSeg =
                  targetSide === 'front'
                    ? colI.segments[colI.segments.length - 1]
                    : colI.segments[0];
                if (
                  surfSeg &&
                  surfSeg.materialId === seg.materialId &&
                  baseDepthPerCol[i] > rawMatR
                ) {
                  matR = baseDepthPerCol[i];
                }
              }
              if (matR <= 0 || distX > matR) continue;

              const normX = distX / matR;
              const curveDrop = matR * Math.sqrt(Math.max(0, 1 - normX * normX));

              for (const [ivBot, ivTop] of activeIntervals) {
                const ovBot = Math.max(seg.yBottom, ivBot);
                const ovTop = Math.min(seg.yTop, ivTop);
                if (ovTop <= ovBot) continue;

                if (targetSide === 'front') {
                  if (ovBot >= yAirI) {
                    addLateralWindow(j, ovBot, ovTop, ovBot, 'isotropic');
                  } else if (vReachI < yAirI) {
                    const entryY = Math.min(yAirI, ovTop);
                    const rawY = Math.max(ovBot, vReachI, entryY - curveDrop);
                    if (rawY < ovTop) {
                      addLateralWindow(j, ovBot, ovTop, rawY, 'isotropic');
                    }
                  }
                } else {
                  if (ovTop <= yAirI) {
                    addLateralWindow(j, ovBot, ovTop, ovTop, 'isotropic');
                  } else if (vReachI > yAirI) {
                    const entryY = Math.max(yAirI, ovBot);
                    const rawY = Math.min(ovTop, vReachI, entryY + curveDrop);
                    if (rawY > ovBot) {
                      addLateralWindow(j, ovBot, ovTop, rawY, 'isotropic');
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  const boschPendingWalls: ScallopWall[] = [];

  if (isBoschDrie) {
    // Unified Physics-Based Bosch DRIE Solver:
    // Combines cyclic C4F8 passivation protection, SF6 mask undercut, ion/passivation sidewall taper
    // (80° positive taper w/ V-pinch-off, 90° vertical, >90° re-entrant), hardmask selectivity,
    // and Knudsen ARDE pitch/scallop attenuation into one self-consistent column + wall solution.
    const shouldEmitScallops = Boolean(cfg?.scallopEffect);
    const rawScallopDepth = shouldEmitScallops
      ? Math.max(5, Math.min(300, cfg?.scallopDepth ?? 45))
      : 0;
    const rawScallopPitch = Math.max(20, Math.min(1000, cfg?.scallopPitch ?? 200));
    const isBoschPosTaper = sidewallAngle < 89.5;
    const isBoschReentrant = sidewallAngle > 90.5;
    const tanPosAngle = isBoschPosTaper
      ? Math.tan((Math.max(15, sidewallAngle) * Math.PI) / 180)
      : Infinity;
    const tanReentrantOverhang = isBoschReentrant
      ? Math.tan(((Math.min(135, sidewallAngle) - 90) * Math.PI) / 180)
      : 0;
    const kKn = cfg?.ardeEnabled ? Math.max(0.05, cfg?.ardeStrength ?? 0.5) : 0;
    const notchEnabled = Boolean(cfg?.oxideNotchEffect);
    const rawNotchWidth = notchEnabled
      ? Math.max(10, Math.min(2500, cfg?.oxideNotchWidth ?? 150))
      : 0;
    const rawNotchHeight = notchEnabled
      ? Math.max(10, Math.min(2500, cfg?.oxideNotchHeight ?? 150))
      : 0;

    const hasFastEtchableInSpan = (
      col: ColumnProfile,
      spanBot: number,
      spanTop: number
    ): boolean => {
      for (const seg of col.segments) {
        if (Math.min(seg.yTop, spanTop) <= Math.max(seg.yBottom, spanBot) + 1) continue;
        if (isBarrierSegment(seg)) continue;
        if (activeRecipe && maxExposedFastRate > 0) {
          if (getEtchRateNmMin(activeRecipe, seg.materialId) < 0.2 * maxExposedFastRate) {
            continue;
          }
        }
        return true;
      }
      return false;
    };

    const getFastEtchableIntervals = (
      col: ColumnProfile,
      spanBot: number,
      spanTop: number
    ): [number, number][] => {
      let ivs: [number, number][] = [[spanBot, spanTop]];
      for (const seg of col.segments) {
        if (ivs.length === 0) break;
        const isFastTarget =
          !isBarrierSegment(seg) &&
          (!activeRecipe ||
            maxExposedFastRate <= 0 ||
            getEtchRateNmMin(activeRecipe, seg.materialId) >= 0.2 * maxExposedFastRate);
        if (!isFastTarget) {
          ivs = subtractBarrierInterval(ivs, seg.yBottom, seg.yTop);
        }
      }
      return ivs;
    };

    const getFastNonOxideIntervals = (
      col: ColumnProfile,
      spanBot: number,
      spanTop: number
    ): [number, number][] => {
      let ivs: [number, number][] = [[spanBot, spanTop]];
      for (const seg of col.segments) {
        if (ivs.length === 0) break;
        const mat = getMaterialById(materials, seg.materialId);
        const isTargetNonOxide =
          !isBarrierSegment(seg) &&
          !isSiliconOxideMaterial(mat) &&
          (!activeRecipe ||
            maxExposedFastRate <= 0 ||
            getEtchRateNmMin(activeRecipe, seg.materialId) >= 0.2 * maxExposedFastRate);
        if (!isTargetNonOxide) {
          ivs = subtractBarrierInterval(ivs, seg.yBottom, seg.yTop);
        }
      }
      return ivs;
    };

    const hasFastNonOxideInSpan = (
      col: ColumnProfile,
      spanBot: number,
      spanTop: number
    ): boolean => {
      return getFastNonOxideIntervals(col, spanBot, spanTop).some(([b, t]) => t - b > 1);
    };

    const findOxideLandingInterface = (
      floorColIdx: number,
      yFloor: number,
      yTop: number,
      shoulderColIdx: number
    ): number | null => {
      if (!notchEnabled || rawNotchWidth <= 0 || rawNotchHeight <= 0) return null;
      const floorCol = columns[floorColIdx];
      const shoulderCol = columns[shoulderColIdx];
      if (!floorCol || !shoulderCol) return null;

      for (const seg of floorCol.segments) {
        const mat = getMaterialById(materials, seg.materialId);
        if (!isSiliconOxideMaterial(mat)) continue;
        if (yFloor >= seg.yBottom - 1.5 && yFloor <= seg.yTop + 1.5) {
          const yIface = targetSide === 'front' ? seg.yTop : seg.yBottom;
          const hasWallAbove =
            targetSide === 'front' ? yTop > yIface + 10 : yTop < yIface - 10;
          if (!hasWallAbove) continue;

          const probeH = Math.min(rawNotchHeight, 50);
          const checkBot =
            targetSide === 'front' ? yIface : Math.max(yTop, yIface - probeH);
          const checkTop =
            targetSide === 'front' ? Math.min(yTop, yIface + probeH) : yIface;
          if (checkTop <= checkBot + 1) continue;
          const ivs = getFastNonOxideIntervals(shoulderCol, checkBot, checkTop);
          const touchesInterface = ivs.some(([b, t]) =>
            targetSide === 'front'
              ? Math.abs(b - yIface) <= 2
              : Math.abs(t - yIface) <= 2
          );
          if (touchesInterface) {
            return yIface;
          }
        }
      }
      return null;
    };

    const computeOxideOveretchScale = (
      floorColIdx: number,
      yIface: number
    ): number => {
      const col = columns[floorColIdx];
      if (!col || col.segments.length === 0) return 0;
      const yEntry = targetSide === 'front' ? getTopY(col) : getBottomY(col);
      const dToIface = Math.max(
        0,
        targetSide === 'front' ? yEntry - yIface : yIface - yEntry
      );
      if (dToIface <= 1e-3) return 0;

      const effW = colArdeEffWidth[floorColIdx];
      const zPre = colArdePreDepth[floorColIdx];
      const knTerm = kKn > 0 && Number.isFinite(effW) && effW > 0 ? kKn / effW : 0;
      const openIntegralFactor = 1 + knTerm * (zPre + 0.5 * dToIface);
      const floorFluxRatio = 1 / (1 + knTerm * (zPre + dToIface));

      let localOveretch = 0;
      if (activeRecipe) {
        let baseTimeToIface = 0;
        const ordered =
          targetSide === 'front' ? [...col.segments].reverse() : [...col.segments];
        for (const seg of ordered) {
          if (targetSide === 'front' && seg.yTop <= yIface + 0.5) break;
          if (targetSide === 'back' && seg.yBottom >= yIface - 0.5) break;
          const segMin =
            targetSide === 'front' ? Math.max(seg.yBottom, yIface) : seg.yBottom;
          const segMax =
            targetSide === 'front' ? seg.yTop : Math.min(seg.yTop, yIface);
          const h = Math.max(0, segMax - segMin);
          if (h <= 0) continue;
          const rate = getEtchRateNmMin(activeRecipe, seg.materialId);
          if (rate <= 0) break;
          baseTimeToIface += h / rate;
        }
        const tOpenToIface = baseTimeToIface * openIntegralFactor;
        const tOveretch = Math.max(0, etchTimeMin - tOpenToIface);
        const avgFastRate =
          baseTimeToIface > 0 ? dToIface / baseTimeToIface : maxExposedFastRate;
        localOveretch = tOveretch * floorFluxRatio * avgFastRate;
      } else {
        const dOpenToIface = dToIface * openIntegralFactor;
        const dOveretchOpen = Math.max(0, depth - dOpenToIface);
        localOveretch = dOveretchOpen * floorFluxRatio;
      }

      if (localOveretch <= 1e-3) return 0;
      const oeFrac = localOveretch / Math.max(100, dToIface);
      return 1 - Math.exp(-oeFrac / 0.25);
    };

    let idx = 0;
    while (idx < columns.length) {
      if (isMaskShoulderCol(idx)) {
        idx++;
        continue;
      }
      const runStart = idx;
      while (idx < columns.length && !isMaskShoulderCol(idx)) {
        idx++;
      }
      const runEnd = idx - 1;
      if (runStart === 0 && runEnd === columns.length - 1) continue;

      const xMaskLeft = runStart * dx;
      const xMaskRight = (runEnd + 1) * dx;
      const lagRatioOp = colArdeLagRatio[runStart];
      const arOp = colLocalAR[runStart];
      const localPitch = Math.max(5, rawScallopPitch * lagRatioOp);
      const knScallopBotFactor = cfg?.ardeEnabled ? 1 / (1 + 0.55 * kKn * arOp) : 1;

      // Left boundary metrics
      const hasLeftShoulder =
        runStart > 0 &&
        columns[runStart - 1].segments.length > 0 &&
        isMaskShoulderCol(runStart - 1);
      const yEntryL =
        targetSide === 'front'
          ? getTopY(columns[runStart])
          : getBottomY(columns[runStart]);
      const yFloorL = verticalEtchFloor[runStart];
      const shoulderFloorL = hasLeftShoulder
        ? verticalEtchFloor[runStart - 1]
        : yEntryL;
      const yTopL =
        targetSide === 'front'
          ? Math.min(yEntryL, shoulderFloorL)
          : Math.max(yEntryL, shoulderFloorL);
      const wallHeightL =
        targetSide === 'front' ? yTopL - yFloorL : yFloorL - yTopL;
      const shoulderTallerL =
        hasLeftShoulder &&
        (targetSide === 'front'
          ? shoulderFloorL > yFloorL + 10
          : shoulderFloorL < yFloorL - 10);

      // Right boundary metrics
      const hasRightShoulder =
        runEnd < columns.length - 1 &&
        columns[runEnd + 1].segments.length > 0 &&
        isMaskShoulderCol(runEnd + 1);
      const yEntryR =
        targetSide === 'front' ? getTopY(columns[runEnd]) : getBottomY(columns[runEnd]);
      const yFloorR = verticalEtchFloor[runEnd];
      const shoulderFloorR = hasRightShoulder
        ? verticalEtchFloor[runEnd + 1]
        : yEntryR;
      const yTopR =
        targetSide === 'front'
          ? Math.min(yEntryR, shoulderFloorR)
          : Math.max(yEntryR, shoulderFloorR);
      const wallHeightR =
        targetSide === 'front' ? yTopR - yFloorR : yFloorR - yTopR;
      const shoulderTallerR =
        hasRightShoulder &&
        (targetSide === 'front'
          ? shoulderFloorR > yFloorR + 10
          : shoulderFloorR < yFloorR - 10);

      const leftActive =
        hasLeftShoulder &&
        shoulderTallerL &&
        Number.isFinite(wallHeightL) &&
        wallHeightL > 10;
      const rightActive =
        hasRightShoulder &&
        shoulderTallerR &&
        Number.isFinite(wallHeightR) &&
        wallHeightR > 10;

      if (!leftActive && !rightActive) continue;

      // Measure solid etchable silicon shoulder widths to prevent pillar self-intersection
      let budgetWidthL = 0;
      let leftEtchable = false;
      if (leftActive) {
        const spanMinL = Math.min(yTopL, yFloorL);
        const spanMaxL = Math.max(yTopL, yFloorL);
        leftEtchable = hasFastEtchableInSpan(columns[runStart - 1], spanMinL, spanMaxL);
        let solidLeftCols = 0;
        let k = runStart - 1;
        for (; k >= 0; k--) {
          if (
            !isMaskShoulderCol(k) ||
            columns[k].segments.length === 0 ||
            !hasFastEtchableInSpan(columns[k], spanMinL, spanMaxL)
          ) {
            break;
          }
          solidLeftCols++;
        }
        const oppositeIsTrench =
          k >= 0 && (!isMaskShoulderCol(k) || columns[k].segments.length === 0);
        budgetWidthL = solidLeftCols * dx * (oppositeIsTrench ? 0.48 : 0.92);
      }

      let budgetWidthR = 0;
      let rightEtchable = false;
      if (rightActive) {
        const spanMinR = Math.min(yTopR, yFloorR);
        const spanMaxR = Math.max(yTopR, yFloorR);
        rightEtchable = hasFastEtchableInSpan(columns[runEnd + 1], spanMinR, spanMaxR);
        let solidRightCols = 0;
        let k = runEnd + 1;
        for (; k < columns.length; k++) {
          if (
            !isMaskShoulderCol(k) ||
            columns[k].segments.length === 0 ||
            !hasFastEtchableInSpan(columns[k], spanMinR, spanMaxR)
          ) {
            break;
          }
          solidRightCols++;
        }
        const oppositeIsTrench =
          k < columns.length &&
          (!isMaskShoulderCol(k) || columns[k].segments.length === 0);
        budgetWidthR = solidRightCols * dx * (oppositeIsTrench ? 0.48 : 0.92);
      }

      // Compute mask undercut (U_mask) & endpoint coordinates (xTop, xBot, yBot)
      let xTopL = xMaskLeft;
      let xBotL = xMaskLeft;
      let yBotL = yFloorL;
      let uMaskL = 0;
      let safeDepthL = 0;
      let safeBotDepthL = 0;

      if (leftActive) {
        safeDepthL = shouldEmitScallops
          ? Math.min(rawScallopDepth, budgetWidthL * 0.35, wallHeightL * 0.5)
          : 0;
        safeBotDepthL = safeDepthL * knScallopBotFactor;
        const effIsoDepthL = Math.max(
          wallHeightL,
          Math.min(baseDepthPerCol[runStart] || refDepthForScale, wallHeightL * 2.5)
        );
        uMaskL = leftEtchable
          ? Math.min(budgetWidthL * 0.45, effIsoDepthL * Math.max(0, isotropy))
          : 0;
        xTopL = xMaskLeft - uMaskL;

        if (isBoschReentrant) {
          const maxAvailL = leftEtchable
            ? Math.max(0, budgetWidthL - uMaskL - safeDepthL - dx * 0.1)
            : 0;
          xBotL = xTopL - Math.min(maxAvailL, wallHeightL * tanReentrantOverhang);
        } else if (isBoschPosTaper) {
          xBotL = Math.min(totalWidth, xTopL + wallHeightL / tanPosAngle);
        } else {
          xBotL = xTopL;
        }
      }

      let xTopR = xMaskRight;
      let xBotR = xMaskRight;
      let yBotR = yFloorR;
      let uMaskR = 0;
      let safeDepthR = 0;
      let safeBotDepthR = 0;

      if (rightActive) {
        safeDepthR = shouldEmitScallops
          ? Math.min(rawScallopDepth, budgetWidthR * 0.35, wallHeightR * 0.5)
          : 0;
        safeBotDepthR = safeDepthR * knScallopBotFactor;
        const effIsoDepthR = Math.max(
          wallHeightR,
          Math.min(baseDepthPerCol[runEnd] || refDepthForScale, wallHeightR * 2.5)
        );
        uMaskR = rightEtchable
          ? Math.min(budgetWidthR * 0.45, effIsoDepthR * Math.max(0, isotropy))
          : 0;
        xTopR = xMaskRight + uMaskR;

        if (isBoschReentrant) {
          const maxAvailR = rightEtchable
            ? Math.max(0, budgetWidthR - uMaskR - safeDepthR - dx * 0.1)
            : 0;
          xBotR = xTopR + Math.min(maxAvailR, wallHeightR * tanReentrantOverhang);
        } else if (isBoschPosTaper) {
          xBotR = Math.max(0, xTopR - wallHeightR / tanPosAngle);
        } else {
          xBotR = xTopR;
        }
      }

      // Check narrow-trench V-pinch-off when opposite positive-taper walls intersect
      if (isBoschPosTaper && leftActive && rightActive && xBotL > xBotR) {
        const signY = targetSide === 'front' ? -1 : 1;
        const xPinchRaw =
          (xTopL + xTopR) * 0.5 +
          (signY === -1 ? yTopL - yTopR : yTopR - yTopL) / (2 * tanPosAngle);
        const xPinch = Math.max(xTopL, Math.min(xTopR, xPinchRaw));
        const yPinch = yTopL + signY * (xPinch - xTopL) * tanPosAngle;
        xBotL = xPinch;
        xBotR = xPinch;
        yBotL = yPinch;
        yBotR = yPinch;
        if (shouldEmitScallops) {
          const actualH = Math.abs(yPinch - yTopL);
          safeDepthL = Math.min(safeDepthL, actualH * 0.5);
          safeBotDepthL = safeDepthL * knScallopBotFactor;
          safeDepthR = Math.min(safeDepthR, actualH * 0.5);
          safeBotDepthR = safeDepthR * knScallopBotFactor;
        }
      }

      // Carve coherent mask-undercut & re-entrant wedge windows into columns[j] beneath overhanging masks
      if (leftActive && (uMaskL > 0 || (isBoschReentrant && xBotL < xTopL - 1e-6))) {
        const spanMinL = Math.min(yTopL, yBotL);
        const spanMaxL = Math.max(yTopL, yBotL);
        const minEdgeL = Math.min(xTopL, xBotL);
        for (let j = runStart - 1; j >= 0; j--) {
          if (columns[j].x < minEdgeL - 1e-6) break;
          if (!isMaskShoulderCol(j) || columns[j].segments.length === 0) break;
          if (columns[j].x >= xTopL - 1e-6) {
            const cutReach =
              isBoschPosTaper && columns[j].x < xBotL
                ? targetSide === 'front'
                  ? yTopL - (columns[j].x - xTopL) * tanPosAngle
                  : yTopL + (columns[j].x - xTopL) * tanPosAngle
                : yBotL;
            const ivs = getFastEtchableIntervals(columns[j], spanMinL, spanMaxL);
            for (const [winBot, winTop] of ivs) {
              addLateralWindow(j, winBot, winTop, cutReach);
            }
          } else if (isBoschReentrant && xBotL < xTopL - 1e-6) {
            const frac = (xTopL - columns[j].x) / (xTopL - xBotL);
            const yWallJ = yTopL + frac * (yBotL - yTopL);
            if (targetSide === 'front') {
              const ivs = getFastEtchableIntervals(columns[j], yBotL, yWallJ);
              for (const [winBot, winTop] of ivs) {
                addLateralWindow(j, winBot, winTop, winBot);
              }
            } else {
              const ivs = getFastEtchableIntervals(columns[j], yWallJ, yBotL);
              for (const [winBot, winTop] of ivs) {
                addLateralWindow(j, winBot, winTop, winTop);
              }
            }
          }
        }
      }

      if (rightActive && (uMaskR > 0 || (isBoschReentrant && xBotR > xTopR + 1e-6))) {
        const spanMinR = Math.min(yTopR, yBotR);
        const spanMaxR = Math.max(yTopR, yBotR);
        const maxEdgeR = Math.max(xTopR, xBotR);
        for (let j = runEnd + 1; j < columns.length; j++) {
          if (columns[j].x > maxEdgeR + 1e-6) break;
          if (!isMaskShoulderCol(j) || columns[j].segments.length === 0) break;
          if (columns[j].x <= xTopR + 1e-6) {
            const cutReach =
              isBoschPosTaper && columns[j].x > xBotR
                ? targetSide === 'front'
                  ? yTopR - (xTopR - columns[j].x) * tanPosAngle
                  : yTopR + (xTopR - columns[j].x) * tanPosAngle
                : yBotR;
            const ivs = getFastEtchableIntervals(columns[j], spanMinR, spanMaxR);
            for (const [winBot, winTop] of ivs) {
              addLateralWindow(j, winBot, winTop, cutReach);
            }
          } else if (isBoschReentrant && xBotR > xTopR + 1e-6) {
            const frac = (columns[j].x - xTopR) / (xBotR - xTopR);
            const yWallJ = yTopR + frac * (yBotR - yTopR);
            if (targetSide === 'front') {
              const ivs = getFastEtchableIntervals(columns[j], yBotR, yWallJ);
              for (const [winBot, winTop] of ivs) {
                addLateralWindow(j, winBot, winTop, winBot);
              }
            } else {
              const ivs = getFastEtchableIntervals(columns[j], yWallJ, yBotR);
              for (const [winBot, winTop] of ivs) {
                addLateralWindow(j, winBot, winTop, winTop);
              }
            }
          }
        }
      }

      // Apply positive-taper wall slope cleanly onto exposed trench columns [runStart .. runEnd]
      if (isBoschPosTaper) {
        for (let j = runStart; j <= runEnd; j++) {
          const xj = columns[j].x;
          let reach = finalFrontReachY[j];
          if (leftActive && xj < xBotL) {
            const yL =
              targetSide === 'front'
                ? yTopL - (xj - xTopL) * tanPosAngle
                : yTopL + (xj - xTopL) * tanPosAngle;
            reach = targetSide === 'front' ? Math.max(reach, yL) : Math.min(reach, yL);
          }
          if (rightActive && xj > xBotR) {
            const yR =
              targetSide === 'front'
                ? yTopR - (xTopR - xj) * tanPosAngle
                : yTopR + (xTopR - xj) * tanPosAngle;
            reach = targetSide === 'front' ? Math.max(reach, yR) : Math.min(reach, yR);
          }
          finalFrontReachY[j] = reach;
        }
      }

      // Oxide-interface footing / side notching when Bosch DRIE lands on SiO2 / Quartz
      let subColNotchL:
        | { width: number; height: number; yIface: number }
        | undefined;
      if (notchEnabled && leftActive && leftEtchable) {
        const floorColL = isBoschPosTaper
          ? Math.max(runStart, Math.min(runEnd, Math.floor((xBotL + 1e-6) / dx)))
          : runStart;
        const toeColL = Math.max(
          0,
          Math.min(columns.length - 1, Math.floor((xBotL - 1e-6) / dx))
        );
        const yIfaceL = findOxideLandingInterface(floorColL, yBotL, yTopL, toeColL);
        if (yIfaceL !== null) {
          const probeH = Math.min(rawNotchHeight, 30);
          const bandBot = targetSide === 'front' ? yIfaceL : yIfaceL - probeH;
          const bandTop = targetSide === 'front' ? yIfaceL + probeH : yIfaceL;
          let solidCols = 0;
          let k = toeColL;
          for (; k >= 0; k--) {
            if (
              columns[k].segments.length === 0 ||
              !hasFastNonOxideInSpan(columns[k], bandBot, bandTop)
            ) {
              break;
            }
            solidCols++;
          }
          const oppositeIsTrench =
            k >= 0 &&
            (!isMaskShoulderCol(k) ||
              columns[k].segments.length === 0 ||
              (targetSide === 'front'
                ? verticalEtchFloor[k] <= yIfaceL + 5
                : verticalEtchFloor[k] >= yIfaceL - 5));
          const notchScaleL = computeOxideOveretchScale(floorColL, yIfaceL);
          const maxNotchW =
            solidCols * dx * (oppositeIsTrench ? 0.45 : 0.92);
          const effNotchW = Math.min(rawNotchWidth * notchScaleL, maxNotchW);
          const effNotchH = Math.min(
            rawNotchHeight * notchScaleL,
            Math.max(0, Math.abs(yTopL - yIfaceL) * 0.92)
          );

          if (effNotchW > 0.5 && effNotchH > 5) {
            let carvedAnyColL = false;
            const startJ =
              isBoschReentrant && xBotL < xTopL - 1e-6
                ? Math.min(runStart - 1, Math.floor((xTopL - 1e-6) / dx))
                : toeColL;
            for (let j = startJ; j >= 0; j--) {
              if (columns[j].x < xBotL - effNotchW) break;
              if (columns[j].segments.length === 0) break;
              const dist = Math.max(0, xBotL - columns[j].x);
              const u = Math.max(0, Math.min(1, dist / effNotchW));
              const h = effNotchH * Math.pow(1 - u, 1.25);
              if (h <= 0.5) continue;
              if (targetSide === 'front') {
                const ivs = getFastNonOxideIntervals(
                  columns[j],
                  yIfaceL,
                  yIfaceL + h
                );
                for (const [winBot, winTop] of ivs) {
                  addLateralWindow(j, winBot, winTop, winBot);
                }
                if (ivs.length > 0 && columns[j].x <= xBotL) {
                  carvedAnyColL = true;
                }
              } else {
                const ivs = getFastNonOxideIntervals(
                  columns[j],
                  yIfaceL - h,
                  yIfaceL
                );
                for (const [winBot, winTop] of ivs) {
                  addLateralWindow(j, winBot, winTop, winTop);
                }
                if (ivs.length > 0 && columns[j].x <= xBotL) {
                  carvedAnyColL = true;
                }
              }
            }
            if (!carvedAnyColL) {
              subColNotchL = {
                width: effNotchW,
                height: effNotchH,
                yIface: yIfaceL,
              };
            }
          }
        }
      }

      let subColNotchR:
        | { width: number; height: number; yIface: number }
        | undefined;
      if (notchEnabled && rightActive && rightEtchable) {
        const floorColR = isBoschPosTaper
          ? Math.max(runStart, Math.min(runEnd, Math.floor((xBotR - 1e-6) / dx)))
          : runEnd;
        const toeColR = Math.max(
          0,
          Math.min(columns.length - 1, Math.floor((xBotR + 1e-6) / dx))
        );
        const yIfaceR = findOxideLandingInterface(floorColR, yBotR, yTopR, toeColR);
        if (yIfaceR !== null) {
          const probeH = Math.min(rawNotchHeight, 30);
          const bandBot = targetSide === 'front' ? yIfaceR : yIfaceR - probeH;
          const bandTop = targetSide === 'front' ? yIfaceR + probeH : yIfaceR;
          let solidCols = 0;
          let k = toeColR;
          for (; k < columns.length; k++) {
            if (
              columns[k].segments.length === 0 ||
              !hasFastNonOxideInSpan(columns[k], bandBot, bandTop)
            ) {
              break;
            }
            solidCols++;
          }
          const oppositeIsTrench =
            k < columns.length &&
            (!isMaskShoulderCol(k) ||
              columns[k].segments.length === 0 ||
              (targetSide === 'front'
                ? verticalEtchFloor[k] <= yIfaceR + 5
                : verticalEtchFloor[k] >= yIfaceR - 5));
          const notchScaleR = computeOxideOveretchScale(floorColR, yIfaceR);
          const maxNotchW =
            solidCols * dx * (oppositeIsTrench ? 0.45 : 0.92);
          const effNotchW = Math.min(rawNotchWidth * notchScaleR, maxNotchW);
          const effNotchH = Math.min(
            rawNotchHeight * notchScaleR,
            Math.max(0, Math.abs(yTopR - yIfaceR) * 0.92)
          );

          if (effNotchW > 0.5 && effNotchH > 5) {
            let carvedAnyColR = false;
            const startJ =
              isBoschReentrant && xBotR > xTopR + 1e-6
                ? Math.max(runEnd + 1, Math.floor((xTopR + 1e-6) / dx))
                : toeColR;
            for (let j = startJ; j < columns.length; j++) {
              if (columns[j].x > xBotR + effNotchW) break;
              if (columns[j].segments.length === 0) break;
              const dist = Math.max(0, columns[j].x - xBotR);
              const u = Math.max(0, Math.min(1, dist / effNotchW));
              const h = effNotchH * Math.pow(1 - u, 1.25);
              if (h <= 0.5) continue;
              if (targetSide === 'front') {
                const ivs = getFastNonOxideIntervals(
                  columns[j],
                  yIfaceR,
                  yIfaceR + h
                );
                for (const [winBot, winTop] of ivs) {
                  addLateralWindow(j, winBot, winTop, winBot);
                }
                if (ivs.length > 0 && columns[j].x >= xBotR) {
                  carvedAnyColR = true;
                }
              } else {
                const ivs = getFastNonOxideIntervals(
                  columns[j],
                  yIfaceR - h,
                  yIfaceR
                );
                for (const [winBot, winTop] of ivs) {
                  addLateralWindow(j, winBot, winTop, winTop);
                }
                if (ivs.length > 0 && columns[j].x >= xBotR) {
                  carvedAnyColR = true;
                }
              }
            }
            if (!carvedAnyColR) {
              subColNotchR = {
                width: effNotchW,
                height: effNotchH,
                yIface: yIfaceR,
              };
            }
          }
        }
      }

      // Compute exact colTop / colBot indices consistent with columns[] for ScallopWall rendering
      let colBotL = runStart;
      if (leftActive) {
        let colTopL = runStart - 1;
        while (colTopL > 0 && columns[colTopL].x >= xTopL - 1e-6) {
          colTopL--;
        }
        if (xBotL <= xTopL + 1e-6) {
          colBotL = Math.min(runEnd, colTopL + 1);
        } else {
          colBotL = colTopL + 1;
          while (colBotL < runEnd && columns[colBotL].x < xBotL - 1e-6) {
            colBotL++;
          }
        }
        if (
          Math.abs(yBotL - yTopL) > 10 &&
          (safeDepthL > 0.5 ||
            Math.abs(xTopL - xBotL) > 0.5 ||
            uMaskL > 0.5 ||
            subColNotchL !== undefined ||
            (!isBoschPosTaper && !isBoschReentrant))
        ) {
          boschPendingWalls.push({
            stepId: step.id,
            targetSide,
            wallSide: 'left',
            colTop: colTopL,
            colBot: colBotL,
            xTop: xTopL,
            xBot: xBotL,
            yTop: yTopL,
            yBot: yBotL,
            scallopDepth: safeDepthL,
            scallopBottomDepth: safeBotDepthL,
            scallopPitch: localPitch,
            isReentrant: isBoschReentrant && Math.abs(xTopL - xBotL) > 0.5,
            ...(subColNotchL
              ? {
                  subColNotchWidth: subColNotchL.width,
                  subColNotchHeight: subColNotchL.height,
                  subColNotchY: subColNotchL.yIface,
                }
              : {}),
          });
        }
      }

      if (rightActive) {
        let colTopR = runEnd + 1;
        while (colTopR < columns.length - 1 && columns[colTopR].x <= xTopR + 1e-6) {
          colTopR++;
        }
        let colBotR = runEnd;
        if (xBotR >= xTopR - 1e-6) {
          colBotR = Math.max(runStart, colTopR - 1);
        } else {
          colBotR = colTopR - 1;
          while (colBotR > runStart && columns[colBotR].x > xBotR + 1e-6) {
            colBotR--;
          }
          if (leftActive && colBotR < colBotL) {
            colBotR = colBotL;
          }
        }
        if (
          Math.abs(yBotR - yTopR) > 10 &&
          (safeDepthR > 0.5 ||
            Math.abs(xTopR - xBotR) > 0.5 ||
            uMaskR > 0.5 ||
            subColNotchR !== undefined ||
            (!isBoschPosTaper && !isBoschReentrant))
        ) {
          boschPendingWalls.push({
            stepId: step.id,
            targetSide,
            wallSide: 'right',
            colTop: colTopR,
            colBot: colBotR,
            xTop: xTopR,
            xBot: xBotR,
            yTop: yTopR,
            yBot: yBotR,
            scallopDepth: safeDepthR,
            scallopBottomDepth: safeBotDepthR,
            scallopPitch: localPitch,
            isReentrant: isBoschReentrant && Math.abs(xTopR - xBotR) > 0.5,
            ...(subColNotchR
              ? {
                  subColNotchWidth: subColNotchR.width,
                  subColNotchHeight: subColNotchR.height,
                  subColNotchY: subColNotchR.yIface,
                }
              : {}),
          });
        }
      }
    }
  } else if (isotropy > 0 && !isReentrant && !isCrystallographic) {
    // 2D Fast Marching Eikonal Wavefront Solver for isotropic etching:
    // Propagates continuously through open ambient surfaces, pre-existing undercut air cavities,
    // buried channels, stepped corners, and multi-material rate stacks without clamping buried
    // layers to vertical thickness or top-surface elevation.
    const numCols = columns.length;
    const totalBudget = activeRecipe ? etchTimeMin : depth;

    if (totalBudget > 0 && numCols > 0) {
      let minEtchSegBot = Infinity;
      let maxEtchSegTop = -Infinity;
      let lowestFrontAirY = Infinity;
      let highestBackAirY = -Infinity;
      let hasEmptyCol = false;
      let maxEtchSpeed = 0;

      for (let c = 0; c < numCols; c++) {
        const col = columns[c];
        const colScale = convexCornerColScale[c] * colArdeLagRatio[c];
        if (col.segments.length === 0) {
          hasEmptyCol = true;
          continue;
        }

        const topSeg = col.segments[col.segments.length - 1];
        const botSeg = col.segments[0];
        if (targetSide === 'front') {
          if (topSeg.yTop < lowestFrontAirY) {
            lowestFrontAirY = topSeg.yTop;
          }
        } else {
          if (botSeg.yBottom > highestBackAirY) {
            highestBackAirY = botSeg.yBottom;
          }
        }

        for (let s = 0; s < col.segments.length; s++) {
          const seg = col.segments[s];
          if (s + 1 < col.segments.length) {
            const nextSeg = col.segments[s + 1];
            if (nextSeg.yBottom - seg.yTop > 1e-4) {
              if (seg.yTop < lowestFrontAirY) lowestFrontAirY = seg.yTop;
              if (nextSeg.yBottom > highestBackAirY) highestBackAirY = nextSeg.yBottom;
            }
          }
          if (isBarrierSegment(seg)) continue;
          if (seg.yBottom < minEtchSegBot) minEtchSegBot = seg.yBottom;
          if (seg.yTop > maxEtchSegTop) maxEtchSegTop = seg.yTop;
          const baseSpd = activeRecipe ? getEtchRateNmMin(activeRecipe, seg.materialId) : 1;
          const spd = baseSpd * colScale;
          if (spd > maxEtchSpeed) maxEtchSpeed = spd;
        }
      }

      if (minEtchSegBot < maxEtchSegTop && maxEtchSpeed > 0) {
        const maxVertBudget = maxEtchSpeed * totalBudget;
        const clampMinY =
          targetSide === 'front'
            ? hasEmptyCol || !Number.isFinite(lowestFrontAirY)
              ? minEtchSegBot
              : Math.max(minEtchSegBot, lowestFrontAirY - maxVertBudget - 50)
            : minEtchSegBot;
        const clampMaxY =
          targetSide === 'back'
            ? hasEmptyCol || !Number.isFinite(highestBackAirY)
              ? maxEtchSegTop
              : Math.min(maxEtchSegTop, highestBackAirY + maxVertBudget + 50)
            : maxEtchSegTop;

        if (clampMinY < clampMaxY) {
          let totalReachableSolidSpan = 0;
          for (let c = 0; c < numCols; c++) {
            const segs = columns[c].segments;
            for (let s = 0; s < segs.length; s++) {
              const seg = segs[s];
              if (isBarrierSegment(seg)) continue;
              const lo = Math.max(seg.yBottom, clampMinY);
              const hi = Math.min(seg.yTop, clampMaxY);
              if (hi > lo + 1e-4) totalReachableSolidSpan += hi - lo;
            }
          }

          if (totalReachableSolidSpan > 1e-4) {
            const avgSolidH = totalReachableSolidSpan / numCols;
            const dyTarget = Math.max(dx * 0.6, avgSolidH / 60);
            const maxCellsPerSeg = 80;

            const cellCol: number[] = [];
            const cellYBot: number[] = [];
            const cellYTop: number[] = [];
            const cellYMid: number[] = [];
            const cellH: number[] = [];
            const cellIsAir: number[] = [];
            const cellRate: number[] = [];
            const cellUp: number[] = [];
            const cellDown: number[] = [];
            const cellSegIdx: number[] = [];

            const colCellStart = new Int32Array(numCols);
            const colCellEnd = new Int32Array(numCols);
            const ambientSeedIds: number[] = [];

            const pushCell = (
              col: number,
              yBot: number,
              yTop: number,
              isAir: number,
              rate: number,
              segIdx: number
            ): number => {
              const idx = cellCol.length;
              cellCol.push(col);
              cellYBot.push(yBot);
              cellYTop.push(yTop);
              const finiteBot = Number.isFinite(yBot) ? yBot : yTop - 1;
              const finiteTop = Number.isFinite(yTop) ? yTop : yBot + 1;
              cellYMid.push(0.5 * (finiteBot + finiteTop));
              cellH.push(
                Number.isFinite(yBot) && Number.isFinite(yTop) ? yTop - yBot : 0
              );
              cellIsAir.push(isAir);
              cellRate.push(rate);
              cellUp.push(-1);
              cellDown.push(-1);
              cellSegIdx.push(segIdx);
              return idx;
            };

            for (let c = 0; c < numCols; c++) {
              colCellStart[c] = cellCol.length;
              const col = columns[c];
              const segs = col.segments;
              const colScale = convexCornerColScale[c] * colArdeLagRatio[c];
              let prevNonBarrierIdx = -1;

              if (segs.length === 0) {
                const idx = pushCell(c, -Infinity, Infinity, 1, Infinity, -1);
                ambientSeedIds.push(idx);
                colCellEnd[c] = cellCol.length;
                continue;
              }

              if (targetSide === 'back') {
                const ambIdx = pushCell(c, -Infinity, segs[0].yBottom, 1, Infinity, -1);
                ambientSeedIds.push(ambIdx);
                prevNonBarrierIdx = ambIdx;
              }

              for (let s = 0; s < segs.length; s++) {
                const seg = segs[s];
                if (s > 0) {
                  const prevSeg = segs[s - 1];
                  if (seg.yBottom - prevSeg.yTop > 1e-4) {
                    const gapIdx = pushCell(c, prevSeg.yTop, seg.yBottom, 1, Infinity, -1);
                    if (prevNonBarrierIdx >= 0) {
                      cellUp[prevNonBarrierIdx] = gapIdx;
                      cellDown[gapIdx] = prevNonBarrierIdx;
                    }
                    prevNonBarrierIdx = gapIdx;
                  }
                }

                if (isBarrierSegment(seg)) {
                  prevNonBarrierIdx = -1;
                  continue;
                }

                const lo = Math.max(seg.yBottom, clampMinY);
                const hi = Math.min(seg.yTop, clampMaxY);
                if (hi <= lo + 1e-4) {
                  prevNonBarrierIdx = -1;
                  continue;
                }

                const spanH = hi - lo;
                const k = Math.max(
                  1,
                  Math.min(maxCellsPerSeg, Math.ceil(spanH / dyTarget))
                );
                const subH = spanH / k;
                const baseSpd = activeRecipe
                  ? getEtchRateNmMin(activeRecipe, seg.materialId)
                  : 1;
                const spd = Math.max(1e-9, baseSpd * colScale);

                if (lo > seg.yBottom + 1e-4) {
                  prevNonBarrierIdx = -1;
                }
                for (let sub = 0; sub < k; sub++) {
                  const b = lo + sub * subH;
                  const t = sub === k - 1 ? hi : lo + (sub + 1) * subH;
                  const cIdx = pushCell(c, b, t, 0, spd, s);
                  if (prevNonBarrierIdx >= 0) {
                    cellUp[prevNonBarrierIdx] = cIdx;
                    cellDown[cIdx] = prevNonBarrierIdx;
                  }
                  prevNonBarrierIdx = cIdx;
                }
                if (hi < seg.yTop - 1e-4) {
                  prevNonBarrierIdx = -1;
                }
              }

              if (targetSide === 'front') {
                const topSeg = segs[segs.length - 1];
                const ambIdx = pushCell(c, topSeg.yTop, Infinity, 1, Infinity, -1);
                if (prevNonBarrierIdx >= 0) {
                  cellUp[prevNonBarrierIdx] = ambIdx;
                  cellDown[ambIdx] = prevNonBarrierIdx;
                }
                ambientSeedIds.push(ambIdx);
              }

              colCellEnd[c] = cellCol.length;
            }

            const nCells = cellCol.length;
            const cellT = new Float64Array(nCells).fill(Infinity);
            const cellSettled = new Uint8Array(nCells);
            const cellPureVert = new Uint8Array(nCells);

            // Flat binary min-heap keyed by arrival time `cellT`
            const heap = new Int32Array(nCells);
            const heapPos = new Int32Array(nCells).fill(-1);
            let heapSize = 0;

            const heapSwap = (a: number, b: number) => {
              const ca = heap[a];
              const cb = heap[b];
              heap[a] = cb;
              heap[b] = ca;
              heapPos[cb] = a;
              heapPos[ca] = b;
            };

            const heapPushOrUpdate = (cIdx: number) => {
              let pos = heapPos[cIdx];
              if (pos < 0) {
                pos = heapSize++;
                heap[pos] = cIdx;
                heapPos[cIdx] = pos;
              }
              const key = cellT[cIdx];
              while (pos > 0) {
                const parent = (pos - 1) >> 1;
                if (cellT[heap[parent]] <= key) break;
                heapSwap(pos, parent);
                pos = parent;
              }
            };

            const heapPop = (): number => {
              const top = heap[0];
              heapPos[top] = -1;
              heapSize--;
              if (heapSize > 0) {
                const last = heap[heapSize];
                heap[0] = last;
                heapPos[last] = 0;
                let pos = 0;
                const key = cellT[last];
                while (true) {
                  const left = (pos << 1) + 1;
                  if (left >= heapSize) break;
                  const right = left + 1;
                  let best = left;
                  if (right < heapSize && cellT[heap[right]] < cellT[heap[left]]) {
                    best = right;
                  }
                  if (key <= cellT[heap[best]]) break;
                  heapSwap(pos, best);
                  pos = best;
                }
              }
              return top;
            };

            for (let i = 0; i < ambientSeedIds.length; i++) {
              const id = ambientSeedIds[i];
              cellT[id] = 0;
              cellPureVert[id] = 1;
              heapPushOrUpdate(id);
            }

            const findOverlappingRange = (
              nbCol: number,
              yLo: number,
              yHi: number
            ): [number, number] => {
              const s = colCellStart[nbCol];
              const e = colCellEnd[nbCol];
              if (s >= e) return [0, -1];
              // Binary search for first cell with yTop > yLo + 1e-4
              let lo = s;
              let hi = e;
              while (lo < hi) {
                const mid = (lo + hi) >> 1;
                if (cellYTop[mid] <= yLo + 1e-4) lo = mid + 1;
                else hi = mid;
              }
              const first = lo;
              // Binary search for first cell with yBot >= yHi - 1e-4
              lo = first;
              hi = e;
              while (lo < hi) {
                const mid = (lo + hi) >> 1;
                if (cellYBot[mid] < yHi - 1e-4) lo = mid + 1;
                else hi = mid;
              }
              return [first, lo - 1];
            };

            const relaxSolidCell = (q: number, cornerTimeHint: number = Infinity) => {
              if (cellSettled[q] || cellIsAir[q]) return;
              const qCol = cellCol[q];
              const qRate = cellRate[q];
              const qHorizRate = qRate * isotropy;
              const qH = cellH[q];
              const qMid = cellYMid[q];
              const qBot = cellYBot[q];
              const qTop = cellYTop[q];

              let bestVT = Infinity;
              let bestVS = Infinity;
              let bestVTotal = Infinity;
              let bestVAirOrPure = 0;

              for (const nb of [cellUp[q], cellDown[q]]) {
                if (nb < 0 || !cellSettled[nb]) continue;
                const sV = cellIsAir[nb]
                  ? (0.5 * qH) / qRate
                  : (0.5 * cellH[nb]) / cellRate[nb] + (0.5 * qH) / qRate;
                const cand = cellT[nb] + sV;
                if (cand < bestVTotal) {
                  bestVTotal = cand;
                  bestVT = cellT[nb];
                  bestVS = sV;
                  bestVAirOrPure = cellIsAir[nb] || cellPureVert[nb] ? 1 : 0;
                }
              }

              let bestHT = Infinity;
              let bestHS = Infinity;
              let bestHTotal = Infinity;

              for (const nbCol of [qCol - 1, qCol + 1]) {
                if (nbCol < 0 || nbCol >= numCols) continue;
                const [rStart, rEnd] = findOverlappingRange(nbCol, qBot, qTop);
                for (let nb = rStart; nb <= rEnd; nb++) {
                  if (!cellSettled[nb]) continue;
                  let sH: number;
                  if (cellIsAir[nb]) {
                    const dz =
                      qMid < cellYBot[nb]
                        ? cellYBot[nb] - qMid
                        : qMid > cellYTop[nb]
                        ? qMid - cellYTop[nb]
                        : 0;
                    sH = Math.hypot((0.5 * dx) / qHorizRate, dz / qRate);
                  } else {
                    const dz = Math.abs(qMid - cellYMid[nb]);
                    if (cellPureVert[nb]) {
                      sH = Math.hypot((0.5 * dx) / qHorizRate, dz / qRate);
                    } else {
                      const dHoriz =
                        (0.5 * dx) / (cellRate[nb] * isotropy) +
                        (0.5 * dx) / qHorizRate;
                      const dVert =
                        (0.5 * dz) / cellRate[nb] + (0.5 * dz) / qRate;
                      sH = Math.hypot(dHoriz, dVert);
                    }
                  }
                  const cand = cellT[nb] + sH;
                  if (cand < bestHTotal) {
                    bestHTotal = cand;
                    bestHT = cellT[nb];
                    bestHS = sH;
                  }
                }
              }

              let tNew = Math.min(bestVTotal, bestHTotal, cornerTimeHint);
              if (
                Number.isFinite(bestVT) &&
                Number.isFinite(bestHT) &&
                bestVS > 1e-9 &&
                bestHS > 1e-9
              ) {
                const invH2 = 1 / (bestHS * bestHS);
                const invV2 = 1 / (bestVS * bestVS);
                const a = invH2 + invV2;
                const b = -2 * (bestHT * invH2 + bestVT * invV2);
                const cVal = bestHT * bestHT * invH2 + bestVT * bestVT * invV2 - 1;
                const disc = b * b - 4 * a * cVal;
                if (disc >= 0) {
                  const t2 = (-b + Math.sqrt(disc)) / (2 * a);
                  if (t2 > Math.max(bestHT, bestVT) && t2 < tNew) {
                    tNew = t2;
                  }
                }
              }

              if (tNew < cellT[q] - 1e-9) {
                cellT[q] = tNew;
                cellPureVert[q] =
                  bestVAirOrPure &&
                  bestVTotal <= bestHTotal + 1e-6 &&
                  bestVTotal <= cornerTimeHint + 1e-6
                    ? 1
                    : 0;
                heapPushOrUpdate(q);
              }
            };

            const relaxAirCell = (q: number, candTime: number) => {
              if (cellSettled[q] || !cellIsAir[q]) return;
              if (candTime < cellT[q] - 1e-9) {
                cellT[q] = candTime;
                cellPureVert[q] = 1;
                heapPushOrUpdate(q);
              }
            };

            while (heapSize > 0) {
              const p = heapPop();
              const pt = cellT[p];
              if (pt > totalBudget + 1e-6) break;
              if (cellSettled[p]) continue;
              cellSettled[p] = 1;

              const pCol = cellCol[p];
              const pBot = cellYBot[p];
              const pTop = cellYTop[p];
              const pIsAir = cellIsAir[p];

              for (const nb of [cellUp[p], cellDown[p]]) {
                if (nb < 0 || cellSettled[nb]) continue;
                if (cellIsAir[nb]) {
                  const stepCost = pIsAir ? 0 : (0.5 * cellH[p]) / cellRate[p];
                  relaxAirCell(nb, pt + stepCost);
                } else {
                  relaxSolidCell(nb);
                }
              }

              for (const nbCol of [pCol - 1, pCol + 1]) {
                if (nbCol < 0 || nbCol >= numCols) continue;
                const [rStart, rEnd] = findOverlappingRange(nbCol, pBot, pTop);
                for (let nb = rStart; nb <= rEnd; nb++) {
                  if (cellSettled[nb]) continue;
                  if (cellIsAir[nb]) {
                    const stepCost = pIsAir
                      ? 0
                      : (cellPureVert[p] ? 0.5 * dx : dx) /
                        (cellRate[p] * isotropy);
                    relaxAirCell(nb, pt + stepCost);
                  } else {
                    relaxSolidCell(nb);
                  }
                }

                // Exposed air-corner contact when `p` is air and continues in `pCol` past `pBot`/`pTop`
                if (pIsAir) {
                  if (Number.isFinite(pBot) && cellDown[p] >= 0) {
                    const [cStart, cEnd] = findOverlappingRange(nbCol, pBot - 1, pBot + 0.5);
                    for (let nb = cStart; nb <= cEnd; nb++) {
                      if (cellSettled[nb] || cellIsAir[nb]) continue;
                      if (Math.abs(cellYTop[nb] - pBot) < 1e-3) {
                        const dtCorner = Math.hypot(
                          (0.5 * dx) / (cellRate[nb] * isotropy),
                          (0.5 * cellH[nb]) / cellRate[nb]
                        );
                        relaxSolidCell(nb, pt + dtCorner);
                      }
                    }
                  }
                  if (Number.isFinite(pTop) && cellUp[p] >= 0) {
                    const [cStart, cEnd] = findOverlappingRange(nbCol, pTop - 0.5, pTop + 1);
                    for (let nb = cStart; nb <= cEnd; nb++) {
                      if (cellSettled[nb] || cellIsAir[nb]) continue;
                      if (Math.abs(cellYBot[nb] - pTop) < 1e-3) {
                        const dtCorner = Math.hypot(
                          (0.5 * dx) / (cellRate[nb] * isotropy),
                          (0.5 * cellH[nb]) / cellRate[nb]
                        );
                        relaxSolidCell(nb, pt + dtCorner);
                      }
                    }
                  }
                }
              }
            }

            // Reconstruct exact sub-cell etched intervals per column with zero-sliver boundary interpolation
            for (let c = 0; c < numCols; c++) {
              const col = columns[c];
              if (col.segments.length === 0) continue;
              const surfY = targetSide === 'front' ? getTopY(col) : getBottomY(col);
              finalFrontReachY[c] = surfY;

              const cStart = colCellStart[c];
              const cEnd = colCellEnd[c];
              let pendingBot = NaN;
              let pendingTop = NaN;

              const flushCut = () => {
                if (!Number.isNaN(pendingBot) && pendingTop - pendingBot > 1e-4) {
                  addExactLateralCut(c, pendingBot, pendingTop);
                }
                pendingBot = NaN;
                pendingTop = NaN;
              };

              const pushCut = (b: number, t: number) => {
                if (t - b <= 1e-4) return;
                if (Number.isNaN(pendingBot)) {
                  pendingBot = b;
                  pendingTop = t;
                } else if (b <= pendingTop + 1e-3) {
                  if (t > pendingTop) pendingTop = t;
                } else {
                  flushCut();
                  pendingBot = b;
                  pendingTop = t;
                }
              };

              for (let idx = cStart; idx < cEnd; idx++) {
                if (cellIsAir[idx]) {
                  flushCut();
                  continue;
                }
                const uT = cellT[idx];
                const uBot = cellYBot[idx];
                const uTop = cellYTop[idx];
                const uH = cellH[idx];
                const uRate = cellRate[idx];
                const dtHalf = (0.5 * uH) / uRate;

                const up = cellUp[idx];
                const dn = cellDown[idx];
                const upT = up >= 0 ? cellT[up] : Infinity;
                const dnT = dn >= 0 ? cellT[dn] : Infinity;

                const upDtHalf =
                  up >= 0 && !cellIsAir[up] ? (0.5 * cellH[up]) / cellRate[up] : 0;
                const dnDtHalf =
                  dn >= 0 && !cellIsAir[dn] ? (0.5 * cellH[dn]) / cellRate[dn] : 0;

                // Weight interface arrival time by half-cell travel time (H / 2R) so
                // etch-rate jumps between stacked layers reconstruct exact interfaces.
                let tTopFace =
                  up < 0
                    ? Infinity
                    : cellIsAir[up]
                    ? upT
                    : (upT * dtHalf + uT * upDtHalf) / Math.max(1e-18, dtHalf + upDtHalf);
                let tBotFace =
                  dn < 0
                    ? Infinity
                    : cellIsAir[dn]
                    ? dnT
                    : (dnT * dtHalf + uT * dnDtHalf) / Math.max(1e-18, dtHalf + dnDtHalf);

                if (!Number.isFinite(tBotFace) && Number.isFinite(tTopFace) && uT > tTopFace) {
                  tBotFace = uT + Math.min(dtHalf, uT - tTopFace);
                }
                if (!Number.isFinite(tTopFace) && Number.isFinite(tBotFace) && uT > tBotFace) {
                  tTopFace = uT + Math.min(dtHalf, uT - tBotFace);
                }

                const fromAbove = Number.isFinite(tTopFace) && tTopFace < uT - 1e-7;
                const fromBelow = Number.isFinite(tBotFace) && tBotFace < uT - 1e-7;

                if (fromAbove && (!fromBelow || tTopFace <= tBotFace)) {
                  const endT = Number.isFinite(tBotFace) ? Math.max(uT, tBotFace) : uT + dtHalf;
                  if (totalBudget >= endT - 1e-7) {
                    pushCut(uBot, uTop);
                  } else if (totalBudget > tTopFace + 1e-7) {
                    const frac =
                      totalBudget <= uT
                        ? 0.5 * ((totalBudget - tTopFace) / Math.max(1e-9, uT - tTopFace))
                        : 0.5 + 0.5 * ((totalBudget - uT) / Math.max(1e-9, endT - uT));
                    const cutH = Math.max(0, Math.min(1, frac)) * uH;
                    pushCut(uTop - cutH, uTop);
                  }
                } else if (fromBelow) {
                  const endT = Number.isFinite(tTopFace) ? Math.max(uT, tTopFace) : uT + dtHalf;
                  if (totalBudget >= endT - 1e-7) {
                    pushCut(uBot, uTop);
                  } else if (totalBudget > tBotFace + 1e-7) {
                    const frac =
                      totalBudget <= uT
                        ? 0.5 * ((totalBudget - tBotFace) / Math.max(1e-9, uT - tBotFace))
                        : 0.5 + 0.5 * ((totalBudget - uT) / Math.max(1e-9, endT - uT));
                    const cutH = Math.max(0, Math.min(1, frac)) * uH;
                    pushCut(uBot, uBot + cutH);
                  }
                } else {
                  // Arrived laterally at this elevation
                  if (uT <= totalBudget + 1e-7) {
                    pushCut(uBot, uTop);
                  }
                }
              }
              flushCut();
            }
          }
        }
      }
    }
  }

  // Snapshot protected resist columns BEFORE Step 5 so burn-through never double-subtracts lateral undercut
  const preMaskSegments: (MaterialSegment[] | undefined)[] = new Array(columns.length);
  if (linkedRecipe && maskEtchTimeMin > 0) {
    for (let j = 0; j < columns.length; j++) {
      if (wasProtectedResistCol[j]) {
        preMaskSegments[j] = columns[j].segments.map((s) => ({ ...s }));
      }
    }
  }

  // 5. Apply combined vertical + horizontal etch removal to column segments
  const etchedDelta = new Float64Array(columns.length);
  const etchedTopY = new Float64Array(columns.length).fill(NaN);
  const etchedFloorY = new Float64Array(columns.length).fill(NaN);

  for (let j = 0; j < columns.length; j++) {
    const col = columns[j];
    if (col.segments.length === 0) continue;

    const targetReach = finalFrontReachY[j];
    const latWindows = colLateralWindows[j];
    const hasLatWindows = latWindows !== undefined && latWindows.length > 0;
    const surfaceY = targetSide === 'front' ? getTopY(col) : getBottomY(col);

    if (
      targetSide === 'front' &&
      targetReach >= surfaceY &&
      !hasLatWindows
    ) {
      continue;
    }
    if (
      targetSide === 'back' &&
      targetReach <= surfaceY &&
      !hasLatWindows
    ) {
      continue;
    }

    const orderedSegments =
      targetSide === 'front' ? [...col.segments].reverse() : [...col.segments];
    const processedSegments: MaterialSegment[] = [];
    let blockedBelow = false;

    for (const seg of orderedSegments) {
      const mat = getMaterialById(materials, seg.materialId);

      // Protect photoresist mask unless O2 plasma ashing or explicitly targeting resist
      if (
        mat.category === 'photoresist' &&
        cfg?.etchType !== 'ashing' &&
        targetMatId !== seg.materialId
      ) {
        blockedBelow = true;
        processedSegments.push(seg);
        continue;
      }

      if (stopLayerId && seg.materialId === stopLayerId) {
        blockedBelow = true;
        processedSegments.push(seg);
        continue;
      }

      if (activeRecipe && getEtchRateNmMin(activeRecipe, seg.materialId) <= 0) {
        blockedBelow = true;
        processedSegments.push(seg);
        continue;
      }

      if (targetMatId !== 'all' && seg.materialId !== targetMatId) {
        blockedBelow = true;
        processedSegments.push(seg);
        continue;
      }

      if (blockedBelow || isKohEtch || hasLatWindows) {
        // Check lateral wavefront windows (filtered by crystal vs isotropic kind in wet-koh)
        // plus vertical reach when not vertically blocked.
        const segKind: 'crystal' | 'isotropic' = isCrystalMat(seg.materialId)
          ? 'crystal'
          : 'isotropic';
        let keptPieces: [number, number][] = [[seg.yBottom, seg.yTop]];

        if (!blockedBelow) {
          const verticalReach = targetReach;
          if (targetSide === 'front') {
            if (verticalReach < seg.yTop) {
              const cutBot = Math.max(seg.yBottom, verticalReach);
              keptPieces = subtractBarrierInterval(keptPieces, cutBot, seg.yTop);
              if (verticalReach > seg.yBottom + 0.5) {
                blockedBelow = true;
              }
            } else {
              blockedBelow = true;
            }
          } else {
            if (verticalReach > seg.yBottom) {
              const cutTop = Math.min(seg.yTop, verticalReach);
              keptPieces = subtractBarrierInterval(keptPieces, seg.yBottom, cutTop);
              if (verticalReach < seg.yTop - 0.5) {
                blockedBelow = true;
              }
            } else {
              blockedBelow = true;
            }
          }
        }

        if (hasLatWindows && latWindows && keptPieces.length > 0) {
          for (const w of latWindows) {
            if (w.kind !== 'all' && w.kind !== segKind) continue;
            if (w.winBot >= seg.yTop || w.winTop <= seg.yBottom) continue;
            const cutBot = w.exactInterval
              ? w.winBot
              : targetSide === 'front'
              ? Math.max(w.winBot, w.reachY)
              : w.winBot;
            const cutTop = w.exactInterval
              ? w.winTop
              : targetSide === 'front'
              ? w.winTop
              : Math.min(w.winTop, w.reachY);
            if (cutTop > cutBot) {
              keptPieces = subtractBarrierInterval(keptPieces, cutBot, cutTop);
              if (keptPieces.length === 0) break;
            }
          }
        }

        const origH = seg.yTop - seg.yBottom;
        const keptH = keptPieces.reduce((sum, [a, b]) => sum + Math.max(0, b - a), 0);
        const removed = origH - keptH;
        if (removed > 0.5) {
          etchedDelta[j] += removed;
          if (targetSide === 'front') {
            if (Number.isNaN(etchedTopY[j])) etchedTopY[j] = seg.yTop;
            const lowestTop =
              keptPieces.length > 0
                ? keptPieces[keptPieces.length - 1][1]
                : seg.yBottom;
            etchedFloorY[j] = Math.max(seg.yBottom, lowestTop);
          } else {
            if (Number.isNaN(etchedTopY[j])) etchedTopY[j] = seg.yBottom;
            const highestBot =
              keptPieces.length > 0 ? keptPieces[0][0] : seg.yTop;
            etchedFloorY[j] = Math.min(seg.yTop, highestBot);
          }
        }

        const orderedPieces =
          targetSide === 'front' ? [...keptPieces].reverse() : keptPieces;
        for (const [pBot, pTop] of orderedPieces) {
          if (pTop - pBot > 0.5) {
            processedSegments.push({
              ...seg,
              yBottom: pBot,
              yTop: pTop,
            });
          }
        }
        continue;
      }

      const effectiveReach = targetReach;

      if (targetSide === 'front') {
        if (effectiveReach < seg.yTop) {
          const newFloor = Math.max(seg.yBottom, effectiveReach);
          const removed = seg.yTop - newFloor;
          if (removed > 0.5) {
            etchedDelta[j] += removed;
            if (Number.isNaN(etchedTopY[j])) etchedTopY[j] = seg.yTop;
            etchedFloorY[j] = newFloor;
          }
        }
        if (effectiveReach <= seg.yBottom) {
          // Segment completely etched away
        } else if (effectiveReach < seg.yTop) {
          processedSegments.push({
            ...seg,
            yTop: effectiveReach,
          });
        } else {
          processedSegments.push(seg);
        }
      } else {
        if (effectiveReach > seg.yBottom) {
          const newFloor = Math.min(seg.yTop, effectiveReach);
          const removed = newFloor - seg.yBottom;
          if (removed > 0.5) {
            etchedDelta[j] += removed;
            if (Number.isNaN(etchedTopY[j])) etchedTopY[j] = seg.yBottom;
            etchedFloorY[j] = newFloor;
          }
        }
        if (effectiveReach >= seg.yTop) {
          // Segment completely etched away
        } else if (effectiveReach > seg.yBottom) {
          processedSegments.push({
            ...seg,
            yBottom: effectiveReach,
          });
        } else {
          processedSegments.push(seg);
        }
      }
    }

    col.segments =
      targetSide === 'front' ? processedSegments.reverse() : processedSegments;
  }

  // Invalidate any stale pre-existing scallop/re-entrant walls whose shoulder was etched/re-shaped
  if (scallopWalls && scallopWalls.length > 0) {
    for (let wIdx = scallopWalls.length - 1; wIdx >= 0; wIdx--) {
      const w = scallopWalls[wIdx];
      if (w.targetSide !== targetSide) continue;
      const shoulderCol = columns[w.colTop];
      if (!shoulderCol || shoulderCol.segments.length === 0 || etchedDelta[w.colTop] > 5) {
        scallopWalls.splice(wIdx, 1);
      } else {
        const surf = targetSide === 'front' ? getTopY(shoulderCol) : getBottomY(shoulderCol);
        if (targetSide === 'front' ? surf <= w.yBot + 10 : surf >= w.yBot - 10) {
          scallopWalls.splice(wIdx, 1);
        }
      }
    }
  }

  // 6. Photoresist mask consumption (and burn-through clamping before sidewall wall generation)
  if (linkedRecipe && maskEtchTimeMin > 0) {
    const burnedThroughCols = applyPhotoresistMaskConsumption(
      columns,
      wasProtectedResistCol,
      materials,
      linkedRecipe,
      maskEtchTimeMin,
      targetSide,
      targetMatId,
      stopLayerId,
      preMaskSegments
    );

    // If a mask burned completely through and lowered its substrate, ensure adjacent exposed
    // tapered trench columns don't finish shallower than the burned-through shoulder.
    if (isCrystallographic && burnedThroughCols.some(Boolean)) {
      for (let i = 0; i < columns.length; i++) {
        if (!isColumnExposed[i] || columns[i].segments.length === 0) continue;
        let adjBurnY = targetSide === 'front' ? Infinity : -Infinity;
        for (const neighbor of [i - 1, i + 1]) {
          if (
            neighbor >= 0 &&
            neighbor < columns.length &&
            burnedThroughCols[neighbor] &&
            columns[neighbor].segments.length > 0
          ) {
            const ny =
              targetSide === 'front'
                ? getTopY(columns[neighbor])
                : getBottomY(columns[neighbor]);
            if (targetSide === 'front') {
              if (ny < adjBurnY) adjBurnY = ny;
            } else {
              if (ny > adjBurnY) adjBurnY = ny;
            }
          }
        }
        const curY =
          targetSide === 'front' ? getTopY(columns[i]) : getBottomY(columns[i]);
        const needsClamp =
          targetSide === 'front'
            ? Number.isFinite(adjBurnY) && curY > adjBurnY + 0.5
            : Number.isFinite(adjBurnY) && curY < adjBurnY - 0.5;
        if (needsClamp) {
          const orderedSegs =
            targetSide === 'front'
              ? [...columns[i].segments].reverse()
              : [...columns[i].segments];
          const nextSegs: MaterialSegment[] = [];
          let hitBarrier = false;
          for (let idxS = 0; idxS < orderedSegs.length; idxS++) {
            const seg = orderedSegs[idxS];
            if (hitBarrier || isBarrierSegment(seg)) {
              hitBarrier = true;
              nextSegs.push(seg);
              continue;
            }
            if (targetSide === 'front') {
              if (seg.yTop <= adjBurnY) {
                nextSegs.push(seg);
              } else if (seg.yBottom < adjBurnY) {
                const removed = seg.yTop - adjBurnY;
                etchedDelta[i] += removed;
                etchedFloorY[i] = adjBurnY;
                nextSegs.push({ ...seg, yTop: adjBurnY });
              } else {
                etchedDelta[i] += seg.yTop - seg.yBottom;
                etchedFloorY[i] = seg.yBottom;
              }
            } else {
              if (seg.yBottom >= adjBurnY) {
                nextSegs.push(seg);
              } else if (seg.yTop > adjBurnY) {
                const removed = adjBurnY - seg.yBottom;
                etchedDelta[i] += removed;
                etchedFloorY[i] = adjBurnY;
                nextSegs.push({ ...seg, yBottom: adjBurnY });
              } else {
                etchedDelta[i] += seg.yTop - seg.yBottom;
                etchedFloorY[i] = seg.yTop;
              }
            }
          }
          columns[i].segments =
            targetSide === 'front' ? nextSegs.reverse() : nextSegs;
        }
      }
    }
  }

  // 7. Record Bosch DRIE sidewall scallops, re-entrant (> 90.5°) walls, and sub-column positive dry-etch taper (< 89.5°)
  if (isBoschDrie && scallopWalls) {
    for (const w of boschPendingWalls) {
      const shoulderCol = columns[w.colTop];
      if (!shoulderCol || shoulderCol.segments.length === 0) continue;
      const shoulderSurf =
        targetSide === 'front' ? getTopY(shoulderCol) : getBottomY(shoulderCol);
      const validHeight =
        targetSide === 'front'
          ? shoulderSurf > w.yBot + 10
          : shoulderSurf < w.yBot - 10;
      if (!validHeight) continue;
      if (targetSide === 'front' && shoulderSurf < w.yTop - 0.5) {
        w.xTop = evalWallXAtY(w, shoulderSurf);
        w.yTop = shoulderSurf;
      } else if (targetSide === 'back' && shoulderSurf > w.yTop + 0.5) {
        w.xTop = evalWallXAtY(w, shoulderSurf);
        w.yTop = shoulderSurf;
      }
      scallopWalls.push(w);
    }
  }

  const isDryPosTaper =
    !isBoschDrie &&
    (rawEtchType === 'rie' || rawEtchType === 'ion-beam') &&
    sidewallAngle < 89.5;
  const isNonBoschReentrant = !isBoschDrie && isReentrant;
  const isDryVertical =
    !isBoschDrie &&
    (rawEtchType === 'rie' || rawEtchType === 'ion-beam' || rawEtchType === 'ashing') &&
    sidewallAngle >= 89.5 &&
    !isReentrant;

  if ((isNonBoschReentrant || isDryPosTaper || isDryVertical) && scallopWalls) {
    const rawScallopDepth = 0;
    const rawScallopPitch = Math.max(20, Math.min(1000, cfg?.scallopPitch ?? 200));
    const clampedPosAngle = Math.max(15, Math.min(89.5, sidewallAngle));
    const tanPosAngle = Math.tan((clampedPosAngle * Math.PI) / 180);
    const tanReentrantOverhang = isNonBoschReentrant
      ? Math.tan(((Math.min(135, sidewallAngle) - 90) * Math.PI) / 180)
      : 0;

    const hasEtchableInSpan = (
      col: ColumnProfile,
      spanBot: number,
      spanTop: number
    ): boolean => {
      for (const seg of col.segments) {
        if (Math.min(seg.yTop, spanTop) <= Math.max(seg.yBottom, spanBot) + 1) continue;
        if (!isBarrierSegment(seg)) return true;
      }
      return false;
    };

    const isTrenchCol = (c: number) => etchedDelta[c] > 5 && !isMaskShoulderCol(c);

    let idx = 0;
    while (idx < columns.length) {
      if (!isTrenchCol(idx)) {
        idx++;
        continue;
      }
      const runStart = idx;
      while (idx < columns.length && isTrenchCol(idx)) {
        idx++;
      }
      const runEnd = idx - 1;
      const mid = Math.floor((runStart + runEnd) / 2);

      // Left trench wall
      if (runStart > 0 && columns[runStart - 1].segments.length > 0) {
        const colTop = runStart - 1;
        const colTopSurface =
          targetSide === 'front'
            ? getTopY(columns[colTop])
            : getBottomY(columns[colTop]);
        const yTopEntry =
          targetSide === 'front'
            ? Math.min(etchedTopY[runStart], colTopSurface)
            : Math.max(etchedTopY[runStart], colTopSurface);

        // Find the immediate local trench floor where the sidewall finishes descending
        let bestFloor = etchedFloorY[runStart];
        let colBot = runStart;
        let flatCount = 0;
        for (let c = runStart + 1; c <= mid; c++) {
          if (Number.isNaN(etchedFloorY[c])) continue;
          if (
            targetSide === 'front'
              ? etchedFloorY[c] < bestFloor - 1.5
              : etchedFloorY[c] > bestFloor + 1.5
          ) {
            bestFloor = etchedFloorY[c];
            colBot = c;
            flatCount = 0;
          } else if (
            targetSide === 'front'
              ? etchedFloorY[c] > bestFloor + 1.5
              : etchedFloorY[c] < bestFloor - 1.5
          ) {
            break;
          } else {
            flatCount++;
            if (flatCount >= 2) break;
          }
        }
        const yBotFloor = etchedFloorY[colBot];
        const wallHeight =
          targetSide === 'front' ? yTopEntry - yBotFloor : yBotFloor - yTopEntry;
        const shoulderStandsTaller =
          targetSide === 'front'
            ? colTopSurface > yBotFloor + 10
            : colTopSurface < yBotFloor - 10;

        if (
          Number.isFinite(wallHeight) &&
          wallHeight > 15 &&
          shoulderStandsTaller
        ) {
          const spanMin = Math.min(yTopEntry, yBotFloor);
          const spanMax = Math.max(yTopEntry, yBotFloor);
          const colTopEtchable = hasEtchableInSpan(columns[colTop], spanMin, spanMax);

          // Measure solid etchable width to the left to prevent adjacent trench / narrow pillar self-intersection
          let solidLeftCols = 0;
          let k = colTop;
          for (; k >= 0; k--) {
            if (
              etchedDelta[k] > 5 ||
              columns[k].segments.length === 0 ||
              !hasEtchableInSpan(columns[k], spanMin, spanMax)
            ) {
              break;
            }
            solidLeftCols++;
          }
          const oppositeIsTrench =
            k >= 0 && (isTrenchCol(k) || columns[k].segments.length === 0);
          const solidLeftWidth = solidLeftCols * dx;
          const budgetWidth = oppositeIsTrench
            ? solidLeftWidth * 0.48
            : solidLeftWidth * 0.92;
          const safeDepth = 0;

          const baseMaskEdgeX = (colTop + 1) * dx;
          const effectiveIsoDepth = Math.max(
            wallHeight,
            Math.min(baseDepthPerCol[colBot] || refDepthForScale, wallHeight * 2)
          );
          const undercutShift = isReentrant
            ? colTopEtchable
              ? Math.min(
                  budgetWidth * 0.35,
                  effectiveIsoDepth * Math.max(0, isotropy)
                )
              : 0
            : 0;

          let xTop: number;
          let xBot: number;

          if (isReentrant) {
            xTop = baseMaskEdgeX - undercutShift;
            const maxAvailLeft = colTopEtchable
              ? Math.max(0, budgetWidth - undercutShift - safeDepth - dx * 0.1)
              : 0;
            const reentrantRun = Math.min(
              maxAvailLeft,
              wallHeight * tanReentrantOverhang
            );
            xBot = xTop - reentrantRun;
          } else if (sidewallAngle >= 89.5) {
            xTop = baseMaskEdgeX;
            xBot = colBot === runStart ? xTop : colBot * dx;
          } else {
            let maskEdgeCol = runStart;
            for (let c = runStart; c <= runEnd; c++) {
              if (isColumnExposed[c]) {
                maskEdgeCol = c;
                break;
              }
            }
            const rawMaskEdgeX = maskEdgeCol * dx;
            const nominalUndercut =
              (baseDepthPerCol[maskEdgeCol] || wallHeight) * Math.max(0, isotropy);
            const actualUndercut = colTopEtchable
              ? Math.min(nominalUndercut, budgetWidth * 0.85)
              : 0;
            const minXTop = colTop * dx + dx * 0.1;
            xTop = colTopEtchable
              ? Math.min(rawMaskEdgeX, Math.max(minXTop, rawMaskEdgeX - actualUndercut))
              : baseMaskEdgeX;
            xBot = Math.min((colBot + 1) * dx, xTop + wallHeight / tanPosAngle);
          }

          let wallColTop = colTop;
          if (isReentrant && Math.abs(xTop - xBot) > 1) {
            while (wallColTop > 0 && columns[wallColTop].x >= xTop - 1e-6) {
              wallColTop--;
            }
            const minEdge = Math.min(xTop, xBot);
            const spanMinW = Math.min(yTopEntry, yBotFloor);
            const spanMaxW = Math.max(yTopEntry, yBotFloor);
            for (let j = colTop; j >= 0; j--) {
              if (columns[j].x < minEdge - 1e-6) break;
              if (columns[j].segments.length === 0 || etchedDelta[j] > 5) break;
              let cutBot: number;
              let cutTop: number;
              if (columns[j].x >= xTop - 1e-6) {
                cutBot = spanMinW;
                cutTop = spanMaxW;
              } else {
                const frac = (xTop - columns[j].x) / Math.max(1e-6, xTop - xBot);
                const yWallJ = yTopEntry + frac * (yBotFloor - yTopEntry);
                cutBot = targetSide === 'front' ? yBotFloor : yWallJ;
                cutTop = targetSide === 'front' ? yWallJ : yBotFloor;
              }
              if (cutTop - cutBot > 0.5) {
                const nextSegs: MaterialSegment[] = [];
                for (const seg of columns[j].segments) {
                  const isFast =
                    !isBarrierSegment(seg) &&
                    (!activeRecipe ||
                      maxExposedFastRate <= 0 ||
                      getEtchRateNmMin(activeRecipe, seg.materialId) >=
                        0.2 * maxExposedFastRate);
                  if (!isFast || seg.yTop <= cutBot + 0.5 || seg.yBottom >= cutTop - 0.5) {
                    nextSegs.push(seg);
                    continue;
                  }
                  if (seg.yBottom < cutBot - 0.5) {
                    nextSegs.push({ ...seg, yTop: cutBot });
                  }
                  if (seg.yTop > cutTop + 0.5) {
                    nextSegs.push({ ...seg, yBottom: cutTop });
                  }
                }
                columns[j].segments = nextSegs;
              }
            }
          }

          if (
            safeDepth > 1 ||
            (isReentrant && Math.abs(xTop - xBot) > 1) ||
            (isDryPosTaper && Math.abs(xBot - xTop) > 1) ||
            (isDryVertical && colBot === runStart && Math.abs(xTop - xBot) <= 0.5 && etchedDelta[colTop] <= 5)
          ) {
            scallopWalls.push({
              stepId: step.id,
              targetSide,
              wallSide: 'left',
              colTop: wallColTop,
              colBot,
              xTop,
              xBot,
              yTop: yTopEntry,
              yBot: yBotFloor,
              scallopDepth: safeDepth,
              scallopPitch: rawScallopPitch,
              isReentrant,
            });
          }
        }
      }

      // Right trench wall
      if (runEnd < columns.length - 1 && columns[runEnd + 1].segments.length > 0) {
        const colTop = runEnd + 1;
        const colTopSurface =
          targetSide === 'front'
            ? getTopY(columns[colTop])
            : getBottomY(columns[colTop]);
        const yTopEntry =
          targetSide === 'front'
            ? Math.min(etchedTopY[runEnd], colTopSurface)
            : Math.max(etchedTopY[runEnd], colTopSurface);

        let bestFloor = etchedFloorY[runEnd];
        let colBot = runEnd;
        let flatCount = 0;
        for (let c = runEnd - 1; c >= mid; c--) {
          if (Number.isNaN(etchedFloorY[c])) continue;
          if (
            targetSide === 'front'
              ? etchedFloorY[c] < bestFloor - 1.5
              : etchedFloorY[c] > bestFloor + 1.5
          ) {
            bestFloor = etchedFloorY[c];
            colBot = c;
            flatCount = 0;
          } else if (
            targetSide === 'front'
              ? etchedFloorY[c] > bestFloor + 1.5
              : etchedFloorY[c] < bestFloor - 1.5
          ) {
            break;
          } else {
            flatCount++;
            if (flatCount >= 2) break;
          }
        }
        const yBotFloor = etchedFloorY[colBot];
        const wallHeight =
          targetSide === 'front' ? yTopEntry - yBotFloor : yBotFloor - yTopEntry;
        const shoulderStandsTaller =
          targetSide === 'front'
            ? colTopSurface > yBotFloor + 10
            : colTopSurface < yBotFloor - 10;

        if (
          Number.isFinite(wallHeight) &&
          wallHeight > 15 &&
          shoulderStandsTaller
        ) {
          const spanMin = Math.min(yTopEntry, yBotFloor);
          const spanMax = Math.max(yTopEntry, yBotFloor);
          const colTopEtchable = hasEtchableInSpan(columns[colTop], spanMin, spanMax);

          let solidRightCols = 0;
          let k = colTop;
          for (; k < columns.length; k++) {
            if (
              etchedDelta[k] > 5 ||
              columns[k].segments.length === 0 ||
              !hasEtchableInSpan(columns[k], spanMin, spanMax)
            ) {
              break;
            }
            solidRightCols++;
          }
          const oppositeIsTrench =
            k < columns.length &&
            (isTrenchCol(k) || columns[k].segments.length === 0);
          const solidRightWidth = solidRightCols * dx;
          const budgetWidth = oppositeIsTrench
            ? solidRightWidth * 0.48
            : solidRightWidth * 0.92;
          const safeDepth = 0;

          const baseMaskEdgeX = colTop * dx;
          const effectiveIsoDepth = Math.max(
            wallHeight,
            Math.min(baseDepthPerCol[colBot] || refDepthForScale, wallHeight * 2)
          );
          const undercutShift = isReentrant
            ? colTopEtchable
              ? Math.min(
                  budgetWidth * 0.35,
                  effectiveIsoDepth * Math.max(0, isotropy)
                )
              : 0
            : 0;

          let xTop: number;
          let xBot: number;

          if (isReentrant) {
            xTop = baseMaskEdgeX + undercutShift;
            const maxAvailRight = colTopEtchable
              ? Math.max(0, budgetWidth - undercutShift - safeDepth - dx * 0.1)
              : 0;
            const reentrantRun = Math.min(
              maxAvailRight,
              wallHeight * tanReentrantOverhang
            );
            xBot = xTop + reentrantRun;
          } else if (sidewallAngle >= 89.5) {
            xTop = baseMaskEdgeX;
            xBot = colBot === runEnd ? xTop : (colBot + 1) * dx;
          } else {
            let maskEdgeCol = runEnd;
            for (let c = runEnd; c >= runStart; c--) {
              if (isColumnExposed[c]) {
                maskEdgeCol = c;
                break;
              }
            }
            const rawMaskEdgeX = (maskEdgeCol + 1) * dx;
            const nominalUndercut =
              (baseDepthPerCol[maskEdgeCol] || wallHeight) * Math.max(0, isotropy);
            const actualUndercut = colTopEtchable
              ? Math.min(nominalUndercut, budgetWidth * 0.85)
              : 0;
            const maxXTop = (colTop + 1) * dx - dx * 0.1;
            xTop = colTopEtchable
              ? Math.max(rawMaskEdgeX, Math.min(maxXTop, rawMaskEdgeX + actualUndercut))
              : baseMaskEdgeX;
            xBot = Math.max(colBot * dx, xTop - wallHeight / tanPosAngle);
          }

          let wallColTop = colTop;
          if (isReentrant && Math.abs(xBot - xTop) > 1) {
            while (
              wallColTop < columns.length - 1 &&
              columns[wallColTop].x <= xTop + 1e-6
            ) {
              wallColTop++;
            }
            const maxEdge = Math.max(xTop, xBot);
            const spanMinW = Math.min(yTopEntry, yBotFloor);
            const spanMaxW = Math.max(yTopEntry, yBotFloor);
            for (let j = colTop; j < columns.length; j++) {
              if (columns[j].x > maxEdge + 1e-6) break;
              if (columns[j].segments.length === 0 || etchedDelta[j] > 5) break;
              let cutBot: number;
              let cutTop: number;
              if (columns[j].x <= xTop + 1e-6) {
                cutBot = spanMinW;
                cutTop = spanMaxW;
              } else {
                const frac = (columns[j].x - xTop) / Math.max(1e-6, xBot - xTop);
                const yWallJ = yTopEntry + frac * (yBotFloor - yTopEntry);
                cutBot = targetSide === 'front' ? yBotFloor : yWallJ;
                cutTop = targetSide === 'front' ? yWallJ : yBotFloor;
              }
              if (cutTop - cutBot > 0.5) {
                const nextSegs: MaterialSegment[] = [];
                for (const seg of columns[j].segments) {
                  const isFast =
                    !isBarrierSegment(seg) &&
                    (!activeRecipe ||
                      maxExposedFastRate <= 0 ||
                      getEtchRateNmMin(activeRecipe, seg.materialId) >=
                        0.2 * maxExposedFastRate);
                  if (!isFast || seg.yTop <= cutBot + 0.5 || seg.yBottom >= cutTop - 0.5) {
                    nextSegs.push(seg);
                    continue;
                  }
                  if (seg.yBottom < cutBot - 0.5) {
                    nextSegs.push({ ...seg, yTop: cutBot });
                  }
                  if (seg.yTop > cutTop + 0.5) {
                    nextSegs.push({ ...seg, yBottom: cutTop });
                  }
                }
                columns[j].segments = nextSegs;
              }
            }
          }

          if (
            safeDepth > 1 ||
            (isReentrant && Math.abs(xBot - xTop) > 1) ||
            (isDryPosTaper && Math.abs(xTop - xBot) > 1) ||
            (isDryVertical && colBot === runEnd && Math.abs(xTop - xBot) <= 0.5 && etchedDelta[colTop] <= 5)
          ) {
            scallopWalls.push({
              stepId: step.id,
              targetSide,
              wallSide: 'right',
              colTop: wallColTop,
              colBot,
              xTop,
              xBot,
              yTop: yTopEntry,
              yBot: yBotFloor,
              scallopDepth: safeDepth,
              scallopPitch: rawScallopPitch,
              isReentrant,
            });
          }
        }
      }
    }
  }
}

function applyPhotoresistMaskConsumption(
  columns: ColumnProfile[],
  wasProtectedResistCol: Uint8Array,
  materials: Material[],
  recipe: EtchRecipe,
  maskEtchTimeMin: number,
  targetSide: 'front' | 'back',
  targetMatId: string,
  stopLayerId?: string,
  preMaskSegments?: (MaterialSegment[] | undefined)[]
): Uint8Array {
  const burnedThroughCols = new Uint8Array(columns.length);
  if (maskEtchTimeMin <= 0) return burnedThroughCols;

  for (let j = 0; j < columns.length; j++) {
    if (!wasProtectedResistCol[j]) continue;
    const col = columns[j];
    if (col.segments.length === 0) continue;

    // 1. Compute resist consumption and post-depletion vertical burn-through reach from pre-etch stack
    const refSegs = preMaskSegments?.[j] ?? col.segments;
    const orderedRef =
      targetSide === 'front' ? [...refSegs].reverse() : [...refSegs];
    let remTime = maskEtchTimeMin;
    let maskDepleted = false;
    let burnThroughReachY =
      targetSide === 'front' ? getTopY(col) : getBottomY(col);

    for (const seg of orderedRef) {
      if (remTime <= 0) break;
      const mat = getMaterialById(materials, seg.materialId);
      const isResist = mat.category === 'photoresist';
      if (!maskDepleted && !isResist) {
        remTime = 0;
        break;
      }
      if (maskDepleted) {
        if (stopLayerId && seg.materialId === stopLayerId) {
          remTime = 0;
          break;
        }
        if (targetMatId !== 'all' && seg.materialId !== targetMatId) {
          remTime = 0;
          break;
        }
      }
      const rate = getEtchRateNmMin(recipe, seg.materialId);
      if (rate <= 0) {
        remTime = 0;
        break;
      }
      const segH = seg.yTop - seg.yBottom;
      if (segH <= 0) continue;
      const timeToClear = segH / rate;
      if (remTime >= timeToClear) {
        remTime -= timeToClear;
        if (isResist) maskDepleted = true;
        burnThroughReachY = targetSide === 'front' ? seg.yBottom : seg.yTop;
      } else {
        const loss = remTime * rate;
        remTime = 0;
        burnThroughReachY =
          targetSide === 'front' ? seg.yTop - loss : seg.yBottom + loss;
      }
    }

    // 2. Apply resist thinning & non-double-counted burn-through reach onto actual post-Step-5 column
    const orderedActual =
      targetSide === 'front' ? [...col.segments].reverse() : [...col.segments];
    const remainingSegments: MaterialSegment[] = [];
    let resistRemTime = maskEtchTimeMin;

    for (const seg of orderedActual) {
      const mat = getMaterialById(materials, seg.materialId);
      const isResist = mat.category === 'photoresist';

      if (isResist) {
        if (resistRemTime <= 0) {
          remainingSegments.push(seg);
          continue;
        }
        const rate = getEtchRateNmMin(recipe, seg.materialId);
        if (rate <= 0) {
          resistRemTime = 0;
          remainingSegments.push(seg);
          continue;
        }
        const segH = seg.yTop - seg.yBottom;
        const timeToClear = segH / rate;
        if (resistRemTime >= timeToClear) {
          resistRemTime -= timeToClear;
          // Resist segment completely consumed
        } else {
          const loss = resistRemTime * rate;
          resistRemTime = 0;
          if (targetSide === 'front') {
            if (seg.yTop - loss > seg.yBottom + 0.5) {
              remainingSegments.push({ ...seg, yTop: seg.yTop - loss });
            }
          } else {
            if (seg.yBottom + loss < seg.yTop - 0.5) {
              remainingSegments.push({ ...seg, yBottom: seg.yBottom + loss });
            }
          }
        }
        continue;
      }

      if (!maskDepleted) {
        remainingSegments.push(seg);
        continue;
      }

      burnedThroughCols[j] = 1;
      // Only clamp non-resist segments that still extend past burnThroughReachY (avoid double-counting undercut)
      if (targetSide === 'front') {
        if (seg.yTop <= burnThroughReachY) {
          remainingSegments.push(seg);
        } else if (seg.yBottom < burnThroughReachY - 0.5) {
          remainingSegments.push({ ...seg, yTop: burnThroughReachY });
        }
      } else {
        if (seg.yBottom >= burnThroughReachY) {
          remainingSegments.push(seg);
        } else if (seg.yTop > burnThroughReachY + 0.5) {
          remainingSegments.push({ ...seg, yBottom: burnThroughReachY });
        }
      }
    }

    col.segments =
      targetSide === 'front' ? remainingSegments.reverse() : remainingSegments;
  }

  return burnedThroughCols;
}

/**
 * Handles Resist Strip, Metal Lift-off, and Sacrificial Layer Release
 * respecting front, back, or both sides.
 */
function pruneWallsAfterStrip(
  columns: ColumnProfile[],
  scallopWalls?: ScallopWall[]
): void {
  if (!scallopWalls || scallopWalls.length === 0) return;
  for (let i = scallopWalls.length - 1; i >= 0; i--) {
    const w = scallopWalls[i];
    const col = columns[w.colTop];
    if (!col || col.segments.length === 0) {
      scallopWalls.splice(i, 1);
      continue;
    }
    const surf = w.targetSide === 'front' ? getTopY(col) : getBottomY(col);
    if (w.targetSide === 'front') {
      if (surf <= w.yBot + 10) {
        scallopWalls.splice(i, 1);
      } else if (surf < w.yTop - 0.5) {
        w.xTop = evalWallXAtY(w, surf);
        w.yTop = surf;
      }
    } else {
      if (surf >= w.yBot - 10) {
        scallopWalls.splice(i, 1);
      } else if (surf > w.yTop + 0.5) {
        w.xTop = evalWallXAtY(w, surf);
        w.yTop = surf;
      }
    }
  }
}

export function doesSegmentMatchReleaseSide(
  col: ColumnProfile,
  segIdx: number,
  seg: MaterialSegment,
  targetMat: string,
  side: 'front' | 'back' | 'both'
): boolean {
  if (side === 'both') return true;
  if (seg.side === 'front') return side === 'front';
  if (seg.side === 'back') return side === 'back';

  // Untagged segment (e.g. legacy substrate layer or core): infer side relative to non-target core
  const segs = col.segments;
  let coreIdx = -1;
  let maxOtherSpan = -1;
  for (let i = 0; i < segs.length; i++) {
    if (segs[i].materialId === targetMat) continue;
    const span = segs[i].yTop - segs[i].yBottom;
    if (span > maxOtherSpan) {
      maxOtherSpan = span;
      coreIdx = i;
    }
  }
  if (coreIdx === -1) {
    // Only target material exists in this column (core substrate itself): only remove on 'both'
    return false;
  }
  if (segIdx > coreIdx) return side === 'front';
  if (segIdx < coreIdx) return side === 'back';
  return false;
}

function applyStripOrLiftoff(
  columns: ColumnProfile[],
  step: ProcessStep,
  materials: Material[],
  side: 'front' | 'back' | 'both',
  scallopWalls?: ScallopWall[]
): void {
  const cfg = step.strip;
  const stripType =
    cfg?.stripType ?? (step.type === 'liftoff' ? 'metal-liftoff' : 'resist-strip');

  if (stripType === 'sacrificial-release') {
    const targetMat = cfg?.targetMaterialId ?? 'mat_sio2_thermal';
    const releaseScope = cfg?.releaseScope ?? 'all';
    const regions = cfg?.releaseRegions ?? [];

    for (const col of columns) {
      if (releaseScope === 'regions') {
        // releaseRegions define protected zones that are NOT etched (kept intact)
        const protectedRegions = regions.filter((r) => {
          const xLo = Math.min(r.xStart, r.xEnd);
          const xHi = Math.max(r.xStart, r.xEnd);
          return xHi - xLo > 0.5 && col.x >= xLo - 1e-6 && col.x <= xHi + 1e-6;
        });

        const nextSegs: MaterialSegment[] = [];
        const origSegs = col.segments;
        for (let sIdx = 0; sIdx < origSegs.length; sIdx++) {
          const seg = origSegs[sIdx];
          if (
            seg.materialId !== targetMat ||
            !doesSegmentMatchReleaseSide(col, sIdx, seg, targetMat, side)
          ) {
            nextSegs.push(seg);
            continue;
          }

          if (protectedRegions.length === 0) {
            // Outside all protected regions -> dissolved
            continue;
          }

          const hasFullZProtected = protectedRegions.some(
            (r) => r.yMin === undefined || r.yMax === undefined
          );
          if (hasFullZProtected) {
            nextSegs.push(seg);
            continue;
          }

          // Collect and merge Z-intervals of this segment covered by protected regions
          const rawKept: [number, number][] = [];
          for (const r of protectedRegions) {
            const rLo = Math.min(r.yMin!, r.yMax!) - 1;
            const rHi = Math.max(r.yMin!, r.yMax!) + 1;
            const lo = Math.max(seg.yBottom, rLo);
            const hi = Math.min(seg.yTop, rHi);
            if (hi - lo > 0.5) {
              rawKept.push([lo, hi]);
            }
          }

          if (rawKept.length === 0) continue;

          rawKept.sort((a, b) => a[0] - b[0]);
          const mergedKept: [number, number][] = [rawKept[0]];
          for (let k = 1; k < rawKept.length; k++) {
            const prev = mergedKept[mergedKept.length - 1];
            const cur = rawKept[k];
            if (cur[0] <= prev[1] + 0.5) {
              prev[1] = Math.max(prev[1], cur[1]);
            } else {
              mergedKept.push(cur);
            }
          }

          for (const [a, b] of mergedKept) {
            nextSegs.push({
              ...seg,
              yBottom: a,
              yTop: b,
            });
          }
        }
        col.segments = nextSegs;
      } else {
        col.segments = col.segments.filter((seg, sIdx) => {
          if (seg.materialId !== targetMat) return true;
          return !doesSegmentMatchReleaseSide(col, sIdx, seg, targetMat, side);
        });
      }
    }
    pruneWallsAfterStrip(columns, scallopWalls);
    return;
  }

  if (stripType === 'metal-liftoff') {
    if (side === 'front' || side === 'both') {
      for (const col of columns) {
        const keptSegments: MaterialSegment[] = [];
        let foundFrontResist = false;

        for (const seg of col.segments) {
          const mat = getMaterialById(materials, seg.materialId);
          if (mat.category === 'photoresist' && seg.side !== 'back') {
            foundFrontResist = true;
          } else if (foundFrontResist && seg.side !== 'back') {
            // Lifted off on frontside
          } else {
            keptSegments.push(seg);
          }
        }
        col.segments = keptSegments;
      }
    }

    if (side === 'back' || side === 'both') {
      for (const col of columns) {
        const keptReversed: MaterialSegment[] = [];
        let foundBackResist = false;

        // Scan from top downward toward backside
        const topDown = [...col.segments].reverse();
        for (const seg of topDown) {
          const mat = getMaterialById(materials, seg.materialId);
          if (mat.category === 'photoresist' && seg.side === 'back') {
            foundBackResist = true;
          } else if (foundBackResist && seg.side === 'back') {
            // Lifted off on backside
          } else {
            keptReversed.push(seg);
          }
        }
        col.segments = keptReversed.reverse();
      }
    }
    pruneWallsAfterStrip(columns, scallopWalls);
    return;
  }

  // Standard resist strip: remove photoresist layers on selected side(s)
  for (const col of columns) {
    col.segments = col.segments.filter((seg, sIdx) => {
      const mat = getMaterialById(materials, seg.materialId);
      if (mat.category !== 'photoresist') return true;
      return !doesSegmentMatchReleaseSide(col, sIdx, seg, seg.materialId, side);
    });
  }
  pruneWallsAfterStrip(columns, scallopWalls);
}

/**
 * Relative CMP polish softness rank (higher = polishes faster / dishes more easily).
 * Explicit stop-on-layer barriers always rank lowest (hardest stop).
 */
function getCmpSoftnessRank(mat: Material, stopMaterialId?: string): number {
  if (stopMaterialId && mat.id === stopMaterialId) return 0;
  if (mat.category === 'photoresist' || mat.category === 'polymer') return 5.0;
  if (mat.category === 'metal') {
    if (mat.id === 'mat_cu' || mat.id === 'mat_al' || mat.id === 'mat_au') return 4.0;
    return 3.0;
  }
  if (mat.category === 'dielectric') {
    if (
      mat.id === 'mat_si3n4' ||
      mat.id === 'mat_aln' ||
      mat.id === 'mat_al2o3' ||
      mat.id === 'mat_hafnium'
    ) {
      return 1.0;
    }
    if (mat.id === 'mat_sio2_thermal') return 2.4;
    return 2.6;
  }
  if (mat.id === 'mat_poly_si') return 2.2;
  if (mat.category === 'substrate' || mat.category === 'semiconductor') return 1.5;
  return 2.5;
}

/**
 * Computes per-column CMP recession (erosion + concave feature dishing) at polishPlaneY
 * when multi-material patterns (e.g. Damascene Cu/SiO2 or STI SiO2/Si3N4) are exposed.
 */
function computeCmpDishingAndErosion(
  columns: ColumnProfile[],
  materials: Material[],
  totalWidth: number,
  targetSide: 'front' | 'back',
  polishPlaneY: number,
  dishingPct: number,
  erosionPct: number,
  stopMaterialId?: string
): number[] {
  const n = columns.length;
  const recess = new Array<number>(n).fill(0);
  if (n === 0 || (dishingPct <= 0 && erosionPct <= 0)) return recess;

  const dx = totalWidth / n;
  const exposedMatId: (string | null)[] = new Array(n).fill(null);
  const contiguousThick: number[] = new Array(n).fill(0);
  const matCounts = new Map<string, number>();

  for (let i = 0; i < n; i++) {
    const segs = columns[i].segments;
    if (segs.length === 0) continue;
    if (targetSide === 'front') {
      const topSeg = segs[segs.length - 1];
      if (Math.abs(topSeg.yTop - polishPlaneY) > 0.5) continue;
      exposedMatId[i] = topSeg.materialId;
      matCounts.set(topSeg.materialId, (matCounts.get(topSeg.materialId) || 0) + 1);
      let thick = 0;
      for (let s = segs.length - 1; s >= 0; s--) {
        if (segs[s].materialId === topSeg.materialId) {
          thick += segs[s].yTop - segs[s].yBottom;
        } else {
          break;
        }
      }
      contiguousThick[i] = thick;
    } else {
      const botSeg = segs[0];
      if (Math.abs(botSeg.yBottom - polishPlaneY) > 0.5) continue;
      exposedMatId[i] = botSeg.materialId;
      matCounts.set(botSeg.materialId, (matCounts.get(botSeg.materialId) || 0) + 1);
      let thick = 0;
      for (let s = 0; s < segs.length; s++) {
        if (segs[s].materialId === botSeg.materialId) {
          thick += segs[s].yTop - segs[s].yBottom;
        } else {
          break;
        }
      }
      contiguousThick[i] = thick;
    }
  }

  // Require at least 2 distinct exposed materials for multi-material dishing & erosion
  if (matCounts.size < 2) return recess;

  let minRank = Infinity;
  let maxRank = -Infinity;
  const rankByMat = new Map<string, number>();
  for (const matId of matCounts.keys()) {
    const mat = getMaterialById(materials, matId);
    const rank = getCmpSoftnessRank(mat, stopMaterialId);
    rankByMat.set(matId, rank);
    if (rank < minRank) minRank = rank;
    if (rank > maxRank) maxRank = rank;
  }

  // Tie-breaker if all exposed materials have equal softness rank: minority material dishes
  let majorityMatId: string | null = null;
  if (maxRank <= minRank + 1e-6) {
    let bestCount = -1;
    for (const [mId, cnt] of matCounts.entries()) {
      if (cnt > bestCount) {
        bestCount = cnt;
        majorityMatId = mId;
      }
    }
  }

  const softness = new Array<number>(n).fill(0);
  const featureThicks: number[] = [];
  for (let i = 0; i < n; i++) {
    const mId = exposedMatId[i];
    if (!mId) continue;
    let sVal = 0;
    if (maxRank > minRank + 1e-6) {
      sVal = ((rankByMat.get(mId) ?? minRank) - minRank) / (maxRank - minRank);
    } else {
      sVal = mId === majorityMatId ? 0 : 1;
    }
    softness[i] = sVal;
    if (sVal > 0.2 && contiguousThick[i] > 0) {
      featureThicks.push(contiguousThick[i]);
    }
  }

  if (featureThicks.length === 0) return recess;
  featureThicks.sort((a, b) => a - b);
  const medianFeatureThick = featureThicks[Math.floor(featureThicks.length / 2)];
  const refFeatureThick = Math.max(60, Math.min(2000, medianFeatureThick));

  const maxDishAt100 = Math.min(450, Math.max(90, refFeatureThick * 0.45));
  const maxErosionAt100 = Math.min(260, Math.max(60, refFeatureThick * 0.28));

  // 1. Pattern-density-dependent erosion across pad planarization length L_pad
  if (erosionPct > 0) {
    const halfSpanCols = Math.max(2, Math.round((totalWidth * 0.14) / Math.max(1, dx)));
    const erosionFrac = erosionPct / 100;
    for (let i = 0; i < n; i++) {
      if (!exposedMatId[i]) continue;
      let weightedSoft = 0;
      let weightSum = 0;
      const jMin = Math.max(0, i - halfSpanCols);
      const jMax = Math.min(n - 1, i + halfSpanCols);
      for (let j = jMin; j <= jMax; j++) {
        const w = 0.5 * (1 + Math.cos((Math.PI * Math.abs(j - i)) / (halfSpanCols + 1)));
        weightSum += w;
        if (exposedMatId[j]) {
          weightedSoft += w * softness[j];
        }
      }
      const localDensity = weightSum > 0 ? weightedSoft / weightSum : 0;
      recess[i] += maxErosionAt100 * erosionFrac * Math.pow(localDensity, 0.85);
    }
  }

  // 2. Concave width-dependent dishing inside contiguous soft/inlaid feature runs
  if (dishingPct > 0) {
    const dishFrac = dishingPct / 100;
    const refWidth = Math.max(1000, totalWidth * 0.25);
    let idx = 0;
    while (idx < n) {
      const mId = exposedMatId[idx];
      if (!mId || softness[idx] <= 0.2) {
        idx++;
        continue;
      }
      let endIdx = idx;
      while (
        endIdx + 1 < n &&
        exposedMatId[endIdx + 1] === mId &&
        softness[endIdx + 1] > 0.2
      ) {
        endIdx++;
      }
      const runLen = endIdx - idx + 1;
      const runWidth = runLen * dx;
      const widthFactor = Math.min(1.0, 0.22 + 0.78 * Math.pow(runWidth / refWidth, 0.65));

      for (let k = idx; k <= endIdx; k++) {
        const u = (k - idx + 0.5) / runLen;
        const bowl = Math.sin(Math.PI * u);
        const rawDish = maxDishAt100 * dishFrac * softness[k] * widthFactor * bowl;
        const maxSafeDish = Math.max(0, contiguousThick[k] * 0.85 - recess[k] * 0.25);
        recess[k] += Math.min(rawDish, maxSafeDish);
      }
      idx = endIdx + 1;
    }
  }

  return recess;
}

/**
 * Handles CMP (Chemical Mechanical Polishing / Backside Grinding & Planarization)
 */
function applyCmpSide(
  columns: ColumnProfile[],
  step: ProcessStep,
  materials: Material[],
  totalWidth: number,
  targetSide: 'front' | 'back',
  scallopWalls?: ScallopWall[]
): void {
  const cfg = step.cmp;
  const mode = cfg?.mode ?? 'polish-depth';
  const operation = cfg?.operation ?? 'cmp';
  const dishingPct = operation === 'cmp' ? Math.max(0, Math.min(100, cfg?.dishing ?? 0)) : 0;
  const erosionPct = operation === 'cmp' ? Math.max(0, Math.min(100, cfg?.erosion ?? 0)) : 0;

  if (targetSide === 'front') {
    let currentMaxTop = -Infinity;
    for (const col of columns) {
      if (col.segments.length === 0) continue;
      const top = getTopY(col);
      if (top > currentMaxTop) currentMaxTop = top;
    }
    if (currentMaxTop === -Infinity) return;

    let polishPlaneY = currentMaxTop;

    if (mode === 'target-height' && cfg?.targetHeight !== undefined) {
      polishPlaneY = cfg.targetHeight;
    } else if (mode === 'stop-on-layer' && cfg?.stopMaterialId) {
      let highestStop = -Infinity;
      for (const col of columns) {
        for (const seg of col.segments) {
          if (seg.materialId === cfg.stopMaterialId && seg.yTop > highestStop) {
            highestStop = seg.yTop;
          }
        }
      }
      polishPlaneY = highestStop > -Infinity ? highestStop : currentMaxTop - 200;
    } else if (cfg?.depth !== undefined) {
      polishPlaneY = Math.max(0, currentMaxTop - cfg.depth);
    }

    for (const col of columns) {
      const newSegs: MaterialSegment[] = [];
      for (const seg of col.segments) {
        if (seg.yBottom >= polishPlaneY) {
          continue;
        }
        if (seg.yTop > polishPlaneY) {
          newSegs.push({
            ...seg,
            yTop: polishPlaneY,
          });
        } else {
          newSegs.push(seg);
        }
      }
      col.segments = newSegs;
    }

    if (dishingPct > 0 || erosionPct > 0) {
      const recess = computeCmpDishingAndErosion(
        columns,
        materials,
        totalWidth,
        'front',
        polishPlaneY,
        dishingPct,
        erosionPct,
        mode === 'stop-on-layer' ? cfg?.stopMaterialId : undefined
      );
      for (let i = 0; i < columns.length; i++) {
        const r = recess[i];
        if (r <= 0.05) continue;
        const localPlaneY = polishPlaneY - r;
        const newSegs: MaterialSegment[] = [];
        for (const seg of columns[i].segments) {
          if (seg.yBottom >= localPlaneY) continue;
          if (seg.yTop > localPlaneY) {
            newSegs.push({ ...seg, yTop: localPlaneY });
          } else {
            newSegs.push(seg);
          }
        }
        columns[i].segments = newSegs;
      }
    }

    if (scallopWalls && scallopWalls.length > 0) {
      for (let i = scallopWalls.length - 1; i >= 0; i--) {
        const w = scallopWalls[i];
        if (w.targetSide !== 'front') continue;
        if (polishPlaneY < w.yTop - 0.5) {
          if (polishPlaneY <= w.yBot + 10) {
            scallopWalls.splice(i, 1);
          } else {
            w.xTop = evalWallXAtY(w, polishPlaneY);
            w.yTop = polishPlaneY;
          }
        }
      }
    }
    return;
  }

  // Backside grinding / CMP planarization (bottom-up)
  let currentMinBottom = Infinity;
  for (const col of columns) {
    if (col.segments.length === 0) continue;
    const bot = getBottomY(col);
    if (bot < currentMinBottom) currentMinBottom = bot;
  }
  if (currentMinBottom === Infinity) return;

  let polishPlaneY = currentMinBottom;

  if (mode === 'target-height' && cfg?.targetHeight !== undefined) {
    polishPlaneY = cfg.targetHeight;
  } else if (mode === 'stop-on-layer' && cfg?.stopMaterialId) {
    let lowestStop = Infinity;
    for (const col of columns) {
      for (const seg of col.segments) {
        if (seg.materialId === cfg.stopMaterialId && seg.yBottom < lowestStop) {
          lowestStop = seg.yBottom;
        }
      }
    }
    polishPlaneY = lowestStop < Infinity ? lowestStop : currentMinBottom + 200;
  } else if (cfg?.depth !== undefined) {
    polishPlaneY = currentMinBottom + cfg.depth;
  }

  for (const col of columns) {
    const newSegs: MaterialSegment[] = [];
    for (const seg of col.segments) {
      if (seg.yTop <= polishPlaneY) {
        continue;
      }
      if (seg.yBottom < polishPlaneY) {
        newSegs.push({
          ...seg,
          yBottom: polishPlaneY,
        });
      } else {
        newSegs.push(seg);
      }
    }
    col.segments = newSegs;
  }

  if (dishingPct > 0 || erosionPct > 0) {
    const recess = computeCmpDishingAndErosion(
      columns,
      materials,
      totalWidth,
      'back',
      polishPlaneY,
      dishingPct,
      erosionPct,
      mode === 'stop-on-layer' ? cfg?.stopMaterialId : undefined
    );
    for (let i = 0; i < columns.length; i++) {
      const r = recess[i];
      if (r <= 0.05) continue;
      const localPlaneY = polishPlaneY + r;
      const newSegs: MaterialSegment[] = [];
      for (const seg of columns[i].segments) {
        if (seg.yTop <= localPlaneY) continue;
        if (seg.yBottom < localPlaneY) {
          newSegs.push({ ...seg, yBottom: localPlaneY });
        } else {
          newSegs.push(seg);
        }
      }
      columns[i].segments = newSegs;
    }
  }

  if (scallopWalls && scallopWalls.length > 0) {
    for (let i = scallopWalls.length - 1; i >= 0; i--) {
      const w = scallopWalls[i];
      if (w.targetSide !== 'back') continue;
      if (polishPlaneY > w.yTop + 0.5) {
        if (polishPlaneY >= w.yBot - 10) {
          scallopWalls.splice(i, 1);
        } else {
          w.xTop = evalWallXAtY(w, polishPlaneY);
          w.yTop = polishPlaneY;
        }
      }
    }
  }
}

/**
 * Handles Wafer Bonding:
 * Bonds either a newly user-defined multi-layer substrate or an imported pre-processed wafer flow
 * onto the frontside or backside of the active wafer, preserving enclosed cavities/topography.
 */
const importedBondMeshCache = new WeakMap<
  ProcessFlow,
  Map<number, CrossSectionMesh>
>();

function getCachedImportedBondMesh(
  importedFlow: ProcessFlow,
  nextDepth: number
): CrossSectionMesh {
  let depthMap = importedBondMeshCache.get(importedFlow);
  const hit = depthMap?.get(nextDepth);
  if (hit) return hit;

  const resolvedImported = resolveFlowParameters(importedFlow);
  const meshB = simulateCrossSectionInternal(
    resolvedImported,
    undefined,
    nextDepth
  );
  if (!depthMap) {
    depthMap = new Map<number, CrossSectionMesh>();
    importedBondMeshCache.set(importedFlow, depthMap);
  }
  depthMap.set(nextDepth, meshB);
  return meshB;
}

const projectBondMeshCache = new WeakMap<
  ProcessFlow,
  Map<string, CrossSectionMesh>
>();

function getCachedProjectSubstrateBondMesh(
  sourceSubstrateId: string,
  sourceUpToStepId: string | undefined,
  nextDepth: number,
  projectContext: SimulationProjectContext
): { mesh: CrossSectionMesh; resolvedWidth: number } | null {
  const targetSub = projectContext.substratesById?.[sourceSubstrateId];
  if (!targetSub) return null;

  const visiting = projectContext.visitingSubstrateIds ||
    (projectContext.activeSubstrateId ? [projectContext.activeSubstrateId] : []);
  if (visiting.includes(sourceSubstrateId)) return null;

  const deepSig = getProjectSubstrateDeepSig(
    sourceSubstrateId,
    sourceUpToStepId,
    projectContext,
    new Set(visiting)
  );
  const cacheKey = `${nextDepth}|${deepSig}`;
  let sigMap = projectBondMeshCache.get(targetSub.flow);
  const hit = sigMap?.get(cacheKey);
  if (hit) {
    return {
      mesh: hit,
      resolvedWidth: hit.width || targetSub.flow.substrateWidth,
    };
  }

  const resolvedFlow = resolveFlowParameters(targetSub.flow);
  const upToSimIdx = resolveTargetSubstrateSimIndex(resolvedFlow, sourceUpToStepId);
  const nextContext: SimulationProjectContext = {
    ...projectContext,
    activeSubstrateId: sourceSubstrateId,
    visitingSubstrateIds: [...visiting, sourceSubstrateId],
  };

  const meshB = simulateCrossSectionInternal(
    resolvedFlow,
    upToSimIdx,
    nextDepth,
    nextContext
  );
  if (!sigMap) {
    sigMap = new Map<string, CrossSectionMesh>();
    projectBondMeshCache.set(targetSub.flow, sigMap);
  }
  sigMap.set(cacheKey, meshB);
  return {
    mesh: meshB,
    resolvedWidth: meshB.width || resolvedFlow.substrateWidth,
  };
}

function applyBonding(
  columns: ColumnProfile[],
  step: ProcessStep,
  _totalWidth: number,
  recursionDepth: number,
  projectContext?: SimulationProjectContext
): void {
  if (recursionDepth > 4) return;

  const cfg = step.bonding;
  const targetSide: 'front' | 'back' = step.side === 'back' ? 'back' : 'front';
  const incomingFace: 'front' | 'back' = cfg?.incomingFace || 'front';

  const iface = cfg?.interfaceLayer;
  const ifaceThick =
    iface?.enabled && (iface.thickness ?? 0) > 0 ? iface.thickness : 0;

  let meshB: CrossSectionMesh | null = null;
  let resolvedIncomingWidth: number | undefined;
  let originSubId: string | undefined;

  if (cfg?.sourceType === 'imported-flow' && cfg.importedFlow) {
    meshB = getCachedImportedBondMesh(cfg.importedFlow, recursionDepth + 1);
    resolvedIncomingWidth = meshB.width || cfg.importedFlow.substrateWidth;
  } else if (
    cfg?.sourceType === 'project-substrate' &&
    cfg.sourceSubstrateId &&
    projectContext
  ) {
    const res = getCachedProjectSubstrateBondMesh(
      cfg.sourceSubstrateId,
      cfg.sourceUpToStepId,
      recursionDepth + 1,
      projectContext
    );
    if (res) {
      meshB = res.mesh;
      resolvedIncomingWidth = res.resolvedWidth;
      originSubId = cfg.sourceSubstrateId;
    }
  }

  if (meshB && cfg) {
    const colsB = meshB.columns;
    if (colsB.length === 0) return;

    const totalWidth =
      _totalWidth > 0
        ? _totalWidth
        : columns.length > 0
        ? columns[columns.length - 1].x + columns[0].x
        : 10000;
    const importedWidth = resolvedIncomingWidth || meshB.width || totalWidth;
    const widthsMatch = Math.abs(importedWidth - totalWidth) <= 1;
    const useCropPad = !widthsMatch && cfg.widthMismatchMode === 'crop-pad';
    const alignment = cfg.widthAlignment || 'center';
    const paddingMode = cfg.widthPaddingMode || 'empty';
    const mirrorHoriz = Boolean(cfg.mirrorHorizontal);

    const shiftX =
      alignment === 'custom' &&
      typeof cfg.widthOffsetNm === 'number' &&
      Number.isFinite(cfg.widthOffsetNm)
        ? cfg.widthOffsetNm
        : alignment === 'left'
        ? 0
        : alignment === 'right'
        ? totalWidth - importedWidth
        : (totalWidth - importedWidth) / 2;

    // Pre-map each base column to its corresponding imported column segments (or null if padded empty)
    const mappedColsB: (MaterialSegment[] | null)[] = new Array(columns.length);
    for (let i = 0; i < columns.length; i++) {
      if (!useCropPad) {
        const rawIdxB = Math.min(
          colsB.length - 1,
          Math.floor((i / columns.length) * colsB.length)
        );
        const idxB = mirrorHoriz ? colsB.length - 1 - rawIdxB : rawIdxB;
        mappedColsB[i] = colsB[idxB].segments;
      } else {
        const localX = columns[i].x - shiftX;
        if (localX < 0 || localX > importedWidth) {
          if (paddingMode === 'extend-edges') {
            const clampedLocalX = localX < 0 ? 0 : importedWidth;
            const rawIdxB = Math.min(
              colsB.length - 1,
              Math.max(0, Math.floor((clampedLocalX / importedWidth) * colsB.length))
            );
            const idxB = mirrorHoriz ? colsB.length - 1 - rawIdxB : rawIdxB;
            mappedColsB[i] = colsB[idxB].segments;
          } else {
            mappedColsB[i] = null;
          }
        } else {
          const rawIdxB = Math.min(
            colsB.length - 1,
            Math.max(0, Math.floor((localX / importedWidth) * colsB.length))
          );
          const idxB = mirrorHoriz ? colsB.length - 1 - rawIdxB : rawIdxB;
          mappedColsB[i] = colsB[idxB].segments;
        }
      }
    }

    // Determine contact plane on current wafer across overlapping bonded columns (falling back to all columns)
    let bondPlaneY = targetSide === 'front' ? -Infinity : Infinity;
    for (let i = 0; i < columns.length; i++) {
      const col = columns[i];
      const segsB = mappedColsB[i];
      if (col.segments.length === 0 || !segsB || segsB.length === 0) continue;
      if (targetSide === 'front') {
        const top = getTopY(col);
        if (top > bondPlaneY) bondPlaneY = top;
      } else {
        const bot = getBottomY(col);
        if (bot < bondPlaneY) bondPlaneY = bot;
      }
    }
    if (bondPlaneY === -Infinity || bondPlaneY === Infinity) {
      for (const col of columns) {
        if (col.segments.length === 0) continue;
        if (targetSide === 'front') {
          const top = getTopY(col);
          if (top > bondPlaneY) bondPlaneY = top;
        } else {
          const bot = getBottomY(col);
          if (bot < bondPlaneY) bondPlaneY = bot;
        }
      }
    }
    if (bondPlaneY === -Infinity || bondPlaneY === Infinity) {
      bondPlaneY = 0;
    }

    const incomingContactY =
      targetSide === 'front'
        ? bondPlaneY + ifaceThick
        : bondPlaneY - ifaceThick;

    const buildInterfaceSeg = (): MaterialSegment | null => {
      if (ifaceThick <= 0 || !iface) return null;
      return targetSide === 'front'
        ? {
            yBottom: bondPlaneY,
            yTop: bondPlaneY + ifaceThick,
            materialId: iface.materialId || 'mat_sio2_thermal',
            stepId: step.id,
            side: 'front',
          }
        : {
            yBottom: bondPlaneY - ifaceThick,
            yTop: bondPlaneY,
            materialId: iface.materialId || 'mat_sio2_thermal',
            stepId: step.id,
            side: 'back',
          };
    };

    // Determine effective vertical bounds over surviving imported columns (important when cropping overhanging tall structures)
    let minYB = Infinity;
    let maxYB = -Infinity;
    for (let i = 0; i < mappedColsB.length; i++) {
      const segs = mappedColsB[i];
      if (!segs) continue;
      for (const s of segs) {
        if (s.yBottom < minYB) minYB = s.yBottom;
        if (s.yTop > maxYB) maxYB = s.yTop;
      }
    }
    if (minYB === Infinity) minYB = meshB.minY;
    if (maxYB === -Infinity) maxYB = meshB.maxY;

    for (let i = 0; i < columns.length; i++) {
      const col = columns[i];
      const segsB = mappedColsB[i];
      if (!segsB || segsB.length === 0) continue;

      const addedSegs: MaterialSegment[] = [];
      const ifaceSeg = buildInterfaceSeg();

      if (targetSide === 'front') {
        if (ifaceSeg) addedSegs.push(ifaceSeg);
        if (incomingFace === 'front') {
          // Flip Wafer B upside-down so its front (maxYB) mates with incomingContactY
          for (let k = segsB.length - 1; k >= 0; k--) {
            const s = segsB[k];
            addedSegs.push({
              yBottom: incomingContactY + (maxYB - s.yTop),
              yTop: incomingContactY + (maxYB - s.yBottom),
              materialId: s.materialId,
              stepId: step.id,
              side: 'front',
              ...(s.originSubstrateId || originSubId
                ? { originSubstrateId: s.originSubstrateId || originSubId }
                : {}),
            });
          }
        } else {
          // Wafer B upright so its back (minYB) mates with incomingContactY
          for (const s of segsB) {
            addedSegs.push({
              yBottom: incomingContactY + (s.yBottom - minYB),
              yTop: incomingContactY + (s.yTop - minYB),
              materialId: s.materialId,
              stepId: step.id,
              side: 'front',
              ...(s.originSubstrateId || originSubId
                ? { originSubstrateId: s.originSubstrateId || originSubId }
                : {}),
            });
          }
        }
        col.segments = [...col.segments, ...addedSegs];
      } else {
        // Bonding onto current wafer's backside
        if (incomingFace === 'front') {
          // Wafer B upright below incomingContactY so its front (maxYB) touches incomingContactY
          for (const s of segsB) {
            addedSegs.push({
              yBottom: incomingContactY - (maxYB - s.yBottom),
              yTop: incomingContactY - (maxYB - s.yTop),
              materialId: s.materialId,
              stepId: step.id,
              side: 'back',
              ...(s.originSubstrateId || originSubId
                ? { originSubstrateId: s.originSubstrateId || originSubId }
                : {}),
            });
          }
        } else {
          // Wafer B flipped below incomingContactY so its back (minYB) touches incomingContactY
          for (let k = segsB.length - 1; k >= 0; k--) {
            const s = segsB[k];
            addedSegs.push({
              yBottom: incomingContactY - (s.yTop - minYB),
              yTop: incomingContactY - (s.yBottom - minYB),
              materialId: s.materialId,
              stepId: step.id,
              side: 'back',
              ...(s.originSubstrateId || originSubId
                ? { originSubstrateId: s.originSubstrateId || originSubId }
                : {}),
            });
          }
        }
        if (ifaceSeg) addedSegs.push(ifaceSeg);
        col.segments = [...addedSegs, ...col.segments];
      }
    }
    return;
  }

  // Determine the flat contact plane on the current wafer (rests on highest/lowest point)
  let bondPlaneY = targetSide === 'front' ? -Infinity : Infinity;
  for (const col of columns) {
    if (col.segments.length === 0) continue;
    if (targetSide === 'front') {
      const top = getTopY(col);
      if (top > bondPlaneY) bondPlaneY = top;
    } else {
      const bot = getBottomY(col);
      if (bot < bondPlaneY) bondPlaneY = bot;
    }
  }

  if (bondPlaneY === -Infinity || bondPlaneY === Infinity) {
    bondPlaneY = 0;
  }

  const incomingContactY =
    targetSide === 'front'
      ? bondPlaneY + ifaceThick
      : bondPlaneY - ifaceThick;

  // Helper to append/prepend interface layer if enabled
  const buildInterfaceSeg = (): MaterialSegment | null => {
    if (ifaceThick <= 0 || !iface) return null;
    return targetSide === 'front'
      ? {
          yBottom: bondPlaneY,
          yTop: bondPlaneY + ifaceThick,
          materialId: iface.materialId || 'mat_sio2_thermal',
          stepId: step.id,
          side: 'front',
        }
      : {
          yBottom: bondPlaneY - ifaceThick,
          yTop: bondPlaneY,
          materialId: iface.materialId || 'mat_sio2_thermal',
          stepId: step.id,
          side: 'back',
        };
  };

  // Custom user-defined multi-layer substrate
  const layers =
    cfg?.customLayers && cfg.customLayers.length > 0
      ? cfg.customLayers
      : [
          {
            id: 'bond_sub_default',
            name: 'Bonded Silicon Wafer',
            materialId: 'mat_si_sub',
            thickness: 2500,
          },
        ];

  const orderedLayers =
    (targetSide === 'front' && incomingFace === 'front') ||
    (targetSide === 'back' && incomingFace === 'back')
      ? [...layers].reverse()
      : [...layers];

  for (const col of columns) {
    const addedSegs: MaterialSegment[] = [];
    const ifaceSeg = buildInterfaceSeg();

    if (targetSide === 'front') {
      if (ifaceSeg) addedSegs.push(ifaceSeg);
      let cursorY = incomingContactY;
      for (const l of orderedLayers) {
        const thick = Math.max(1, l.thickness);
        addedSegs.push({
          yBottom: cursorY,
          yTop: cursorY + thick,
          materialId: l.materialId,
          stepId: step.id,
          side: 'front',
        });
        cursorY += thick;
      }
      col.segments = [...col.segments, ...addedSegs];
    } else {
      // Extending downward from incomingContactY (build top-to-bottom, then reverse to bottom-to-top)
      let cursorY = incomingContactY;
      const topDownSegs: MaterialSegment[] = [];
      for (let idx = orderedLayers.length - 1; idx >= 0; idx--) {
        const l = orderedLayers[idx];
        const thick = Math.max(1, l.thickness);
        topDownSegs.push({
          yBottom: cursorY - thick,
          yTop: cursorY,
          materialId: l.materialId,
          stepId: step.id,
          side: 'back',
        });
        cursorY -= thick;
      }
      addedSegs.push(...topDownSegs.reverse());
      if (ifaceSeg) addedSegs.push(ifaceSeg);
      col.segments = [...addedSegs, ...col.segments];
    }
  }
}

/**
 * Handles Thermal Annealing (film densification/shrinkage), Thermal Diffusion / Drive-In
 * (elliptical masked junction or dopant drive-in), and Viscous Thermal Reflow
 * (mass-conserving pairwise-flux surface-tension smoothing for PSG, BPSG, PR, etc.).
 */
function applyAnnealStep(
  columns: ColumnProfile[],
  step: ProcessStep,
  materials: Material[],
  totalWidth: number,
  side: 'front' | 'back' | 'both',
  scallopWalls?: ScallopWall[]
): void {
  const cfg = step.anneal;
  if (!cfg || columns.length === 0) return;

  const mode = cfg.mode || 'anneal';
  const targetMatId = cfg.targetMaterialId || 'all';
  const shrinkFrac = Math.max(0, Math.min(0.5, (cfg.shrinkagePercent ?? 0) / 100));

  const applyShrinkageToSide = (
    targetSide: 'front' | 'back',
    overrideTargetMatId?: string
  ) => {
    if (shrinkFrac <= 1e-6) return;
    const effTarget = overrideTargetMatId ?? targetMatId;
    const n = columns.length;
    const dx = totalWidth / Math.max(1, n);

    // Snapshot pre-shrinkage bounds so local film thickness over step topography
    // is measured against the unshifted underlying interface geometry.
    const origCols = columns.map((col) =>
      col.segments.map((s) => ({
        yBottom: s.yBottom,
        yTop: s.yTop,
        materialId: s.materialId,
      }))
    );

    const estimateLocalThickness = (
      colIdx: number,
      segIdx: number
    ): number => {
      const seg = origCols[colIdx][segIdx];
      const origH = seg.yTop - seg.yBottom;
      if (origH <= 0.5) return 0;

      let bestDist = origH;
      const matId = seg.materialId;

      if (targetSide === 'front') {
        const yQ = seg.yTop;
        for (const dir of [-1, 1] as const) {
          for (let step = 1; ; step++) {
            const j = colIdx + dir * step;
            if (j < 0 || j >= n) break;
            const distX = (step - 0.5) * dx;
            if (distX >= bestDist) break;

            const otherSegs = origCols[j];
            // Ignore any segments sitting on top of the same material (e.g. a capping layer)
            let cutoffIdx = otherSegs.length;
            for (let k = otherSegs.length - 1; k >= 0; k--) {
              if (otherSegs[k].materialId === matId && otherSegs[k].yBottom <= yQ + 0.5) {
                cutoffIdx = k;
                break;
              }
            }
            for (let k = 0; k < cutoffIdx; k++) {
              const other = otherSegs[k];
              if (other.materialId === matId) continue;
              if (other.yBottom >= yQ - 0.5) continue;
              const dy = other.yTop >= yQ ? 0 : yQ - other.yTop;
              if (dy >= bestDist) continue;
              const d = Math.hypot(distX, dy);
              if (d < bestDist) bestDist = d;
            }
          }
        }
      } else {
        const yQ = seg.yBottom;
        for (const dir of [-1, 1] as const) {
          for (let step = 1; ; step++) {
            const j = colIdx + dir * step;
            if (j < 0 || j >= n) break;
            const distX = (step - 0.5) * dx;
            if (distX >= bestDist) break;

            const otherSegs = origCols[j];
            // Ignore any segments sitting below (outer to) the same material on the backside
            let startIdx = 0;
            for (let k = 0; k < otherSegs.length; k++) {
              if (otherSegs[k].materialId === matId && otherSegs[k].yTop >= yQ - 0.5) {
                startIdx = k + 1;
                break;
              }
            }
            for (let k = startIdx; k < otherSegs.length; k++) {
              const other = otherSegs[k];
              if (other.materialId === matId) continue;
              if (other.yTop <= yQ + 0.5) continue;
              const dy = other.yBottom <= yQ ? 0 : other.yBottom - yQ;
              if (dy >= bestDist) continue;
              const d = Math.hypot(distX, dy);
              if (d < bestDist) bestDist = d;
            }
          }
        }
      }

      return Math.max(0, Math.min(origH, bestDist));
    };

    for (let i = 0; i < n; i++) {
      const segs = columns[i].segments;
      if (segs.length === 0) continue;
      if (targetSide === 'front') {
        let shiftDown = 0;
        let prevOrigTop = segs[0].yBottom;
        for (let s = 0; s < segs.length; s++) {
          const seg = segs[s];
          const contiguous = s === 0 || Math.abs(seg.yBottom - prevOrigTop) <= 1.0;
          prevOrigTop = seg.yTop;
          if (!contiguous) {
            shiftDown = 0;
          }
          const origH = seg.yTop - seg.yBottom;
          seg.yBottom -= shiftDown;
          seg.yTop -= shiftDown;
          const isSubstrate = seg.stepId?.startsWith('substrate_');
          const matchesTarget =
            effTarget === 'all' ? !isSubstrate : seg.materialId === effTarget;
          if (matchesTarget && origH > 0.5) {
            const effH = estimateLocalThickness(i, s);
            const delta = effH * shrinkFrac;
            seg.yTop -= delta;
            shiftDown += delta;
          }
        }
        columns[i].segments = segs.filter((s) => s.yTop - s.yBottom > 0.5);
      } else {
        let shiftUp = 0;
        let prevOrigBot = segs[segs.length - 1].yTop;
        for (let s = segs.length - 1; s >= 0; s--) {
          const seg = segs[s];
          const contiguous =
            s === segs.length - 1 || Math.abs(seg.yTop - prevOrigBot) <= 1.0;
          prevOrigBot = seg.yBottom;
          if (!contiguous) {
            shiftUp = 0;
          }
          const origH = seg.yTop - seg.yBottom;
          seg.yBottom += shiftUp;
          seg.yTop += shiftUp;
          const isSubstrate = seg.stepId?.startsWith('substrate_');
          const matchesTarget =
            effTarget === 'all' ? !isSubstrate : seg.materialId === effTarget;
          if (matchesTarget && origH > 0.5) {
            const effH = estimateLocalThickness(i, s);
            const delta = effH * shrinkFrac;
            seg.yBottom += delta;
            shiftUp += delta;
          }
        }
        columns[i].segments = segs.filter((s) => s.yTop - s.yBottom > 0.5);
      }
    }
  };

  if (mode === 'anneal') {
    if (shrinkFrac > 1e-6) {
      if (side === 'front' || side === 'both') applyShrinkageToSide('front');
      if (side === 'back' || side === 'both') applyShrinkageToSide('back');
      if (scallopWalls && scallopWalls.length > 0) {
        pruneWallsAfterStrip(columns, scallopWalls);
      }
    }

    const resultingMatId =
      cfg.resultingMaterialId &&
      materials.some((m) => m.id === cfg.resultingMaterialId)
        ? cfg.resultingMaterialId
        : undefined;
    const tagLabel =
      cfg.annealTagLabel?.trim() ||
      (shrinkFrac > 1e-6 ? 'Densified' : 'Annealed');
    const baseTag: AnnealStateTag = {
      label: tagLabel,
      ...(cfg.temperatureC !== undefined ? { temperatureC: cfg.temperatureC } : {}),
      ...(cfg.durationMin !== undefined ? { durationMin: cfg.durationMin } : {}),
      ...(cfg.ambient ? { ambient: cfg.ambient } : {}),
      ...(cfg.method ? { method: cfg.method } : {}),
      stepId: step.id,
    };

    for (let i = 0; i < columns.length; i++) {
      const segs = columns[i].segments;
      for (let s = 0; s < segs.length; s++) {
        const seg = segs[s];
        const isSubstrate = Boolean(seg.stepId?.startsWith('substrate_'));
        const matchesMat =
          targetMatId === 'all' ? !isSubstrate : seg.materialId === targetMatId;
        if (!matchesMat) continue;
        if (side !== 'both' && seg.side && seg.side !== side) continue;

        const prevMatId = seg.materialId;
        const didConvert = Boolean(resultingMatId && resultingMatId !== prevMatId);
        if (didConvert && resultingMatId) {
          seg.materialId = resultingMatId;
        }
        seg.annealTag = didConvert
          ? { ...baseTag, convertedFromMaterialId: prevMatId }
          : {
              ...baseTag,
              ...(seg.annealTag?.convertedFromMaterialId
                ? { convertedFromMaterialId: seg.annealTag.convertedFromMaterialId }
                : {}),
            };
      }
    }
    return;
  }

  if (mode === 'reflow') {
    const n = columns.length;
    const dx = totalWidth / Math.max(1, n);
    const strength = Math.max(0, Math.min(100, cfg.reflowStrength ?? 60));
    const sigmaNm =
      cfg.reflowRadiusNm !== undefined && cfg.reflowRadiusNm > 0
        ? cfg.reflowRadiusNm
        : (strength / 100) * 600;
    const sigmaCols = sigmaNm / Math.max(1e-6, dx);
    // Target Gaussian variance in column^2 units (no premature 260-pass cap)
    const targetVar = sigmaCols > 0 ? sigmaCols * sigmaCols : 0;
    const hasReflow = targetVar > 0;

    const applyReflowToSide = (targetSide: 'front' | 'back') => {
      // Determine the effective target materialId for reflow & densification when 'all' is selected
      let resolvedTargetId = targetMatId;
      if (resolvedTargetId === 'all') {
        const counts = new Map<string, number>();
        for (let i = 0; i < n; i++) {
          const segs = columns[i].segments;
          if (segs.length === 0) continue;
          const surfSeg = targetSide === 'front' ? segs[segs.length - 1] : segs[0];
          if (surfSeg.stepId?.startsWith('substrate_')) continue;
          const mat = getMaterialById(materials, surfSeg.materialId);
          if (
            mat.category === 'dielectric' ||
            mat.category === 'photoresist' ||
            mat.category === 'polymer'
          ) {
            counts.set(surfSeg.materialId, (counts.get(surfSeg.materialId) || 0) + 1);
          }
        }
        let bestId = '';
        let bestCount = 0;
        counts.forEach((cnt, id) => {
          if (cnt > bestCount) {
            bestCount = cnt;
            bestId = id;
          }
        });
        if (!bestId) {
          // Fallback: pick most common exposed non-substrate surface segment
          for (let i = 0; i < n; i++) {
            const segs = columns[i].segments;
            if (segs.length === 0) continue;
            const surfSeg = targetSide === 'front' ? segs[segs.length - 1] : segs[0];
            if (surfSeg.stepId?.startsWith('substrate_')) continue;
            counts.set(surfSeg.materialId, (counts.get(surfSeg.materialId) || 0) + 1);
          }
          counts.forEach((cnt, id) => {
            if (cnt > bestCount) {
              bestCount = cnt;
              bestId = id;
            }
          });
        }
        if (!bestId) return;
        resolvedTargetId = bestId;
      }

      if (shrinkFrac > 1e-6) {
        applyShrinkageToSide(targetSide, resolvedTargetId);
      }
      if (!hasReflow) {
        if (shrinkFrac > 1e-6 && scallopWalls && scallopWalls.length > 0) {
          pruneWallsAfterStrip(columns, scallopWalls);
        }
        return;
      }

      const yBase = new Float64Array(n);
      const h = new Float64Array(n);
      const hOrig = new Float64Array(n);
      const locked = new Uint8Array(n);
      const donorStepId: (string | undefined)[] = new Array(n);
      let anyTarget = false;
      let fallbackStepId: string | undefined;

      for (let i = 0; i < n; i++) {
        const segs = columns[i].segments;
        if (segs.length === 0) {
          locked[i] = 1;
          continue;
        }
        if (targetSide === 'front') {
          let topIdx = segs.length - 1;
          if (segs[topIdx].materialId === resolvedTargetId) {
            anyTarget = true;
            const runStepId = segs[topIdx].stepId;
            if (!fallbackStepId) fallbackStepId = runStepId;
            donorStepId[i] = runStepId;
            let bottomBound = segs[topIdx].yBottom;
            let topBound = segs[topIdx].yTop;
            let k = topIdx - 1;
            while (
              k >= 0 &&
              segs[k].materialId === resolvedTargetId &&
              Math.abs(segs[k].yTop - bottomBound) <= 1.0
            ) {
              bottomBound = segs[k].yBottom;
              k--;
            }
            yBase[i] = bottomBound;
            const thick = Math.max(0, topBound - bottomBound);
            h[i] = thick;
            hOrig[i] = thick;
          } else {
            // Check if a non-target layer caps the target material beneath it
            const hasBuriedTarget = segs.some((s) => s.materialId === resolvedTargetId);
            if (hasBuriedTarget) {
              locked[i] = 1;
            }
            yBase[i] = segs[topIdx].yTop;
            h[i] = 0;
            hOrig[i] = 0;
          }
        } else {
          let botIdx = 0;
          if (segs[botIdx].materialId === resolvedTargetId) {
            anyTarget = true;
            const runStepId = segs[botIdx].stepId;
            if (!fallbackStepId) fallbackStepId = runStepId;
            donorStepId[i] = runStepId;
            let bottomBound = segs[botIdx].yBottom;
            let topBound = segs[botIdx].yTop;
            let k = botIdx + 1;
            while (
              k < segs.length &&
              segs[k].materialId === resolvedTargetId &&
              Math.abs(segs[k].yBottom - topBound) <= 1.0
            ) {
              topBound = segs[k].yTop;
              k++;
            }
            yBase[i] = topBound;
            const thick = Math.max(0, topBound - bottomBound);
            h[i] = thick;
            hOrig[i] = thick;
          } else {
            const hasBuriedTarget = segs.some((s) => s.materialId === resolvedTargetId);
            if (hasBuriedTarget) {
              locked[i] = 1;
            }
            yBase[i] = segs[botIdx].yBottom;
            h[i] = 0;
            hOrig[i] = 0;
          }
        }
      }

      if (!anyTarget) return;

      // Multi-stride pairwise conservative flux solver:
      // Smooths top/bottom surface elevation accurately up to large sigmaNm (100%+)
      // without hitting a low pass cap, while guaranteeing h >= 0 and exact volume conservation.
      // Prefix sum prevents coarse strides from jumping over locked capping/hardmask columns.
      const lockedPrefix = new Int32Array(n + 1);
      for (let i = 0; i < n; i++) lockedPrefix[i + 1] = lockedPrefix[i] + locked[i];

      const alpha = 0.25;
      const fluxBuf = new Float64Array(Math.max(0, n - 1));
      const ySurf = new Float64Array(n);

      const runStridePasses = (stride: number, count: number) => {
        const limit = n - stride;
        if (limit <= 0 || count <= 0) return;
        for (let p = 0; p < count; p++) {
          if (targetSide === 'front') {
            for (let i = 0; i < n; i++) ySurf[i] = yBase[i] + h[i];
            for (let i = 0; i < limit; i++) {
              if (lockedPrefix[i + stride + 1] !== lockedPrefix[i]) {
                fluxBuf[i] = 0;
                continue;
              }
              const grad = ySurf[i + stride] - ySurf[i];
              let f = alpha * grad; // positive: flows from i+stride into i
              if (f > 0) {
                const maxAvail = h[i + stride] * 0.5;
                if (f > maxAvail) f = maxAvail;
              } else if (f < 0) {
                const maxAvail = h[i] * 0.5;
                if (-f > maxAvail) f = -maxAvail;
              }
              fluxBuf[i] = f;
            }
          } else {
            for (let i = 0; i < n; i++) ySurf[i] = yBase[i] - h[i];
            for (let i = 0; i < limit; i++) {
              if (lockedPrefix[i + stride + 1] !== lockedPrefix[i]) {
                fluxBuf[i] = 0;
                continue;
              }
              const grad = ySurf[i] - ySurf[i + stride];
              let f = alpha * grad; // positive: flows from i+stride into i (lower ySurf is thicker on back)
              if (f > 0) {
                const maxAvail = h[i + stride] * 0.5;
                if (f > maxAvail) f = maxAvail;
              } else if (f < 0) {
                const maxAvail = h[i] * 0.5;
                if (-f > maxAvail) f = -maxAvail;
              }
              fluxBuf[i] = f;
            }
          }
          for (let i = 0; i < limit; i++) {
            const f = fluxBuf[i];
            if (f === 0) continue;
            h[i] += f;
            h[i + stride] -= f;
          }
        }
      };

      // Build coarse-to-fine stride schedule (largest stride <= sigmaCols / 2.5, capped at n/8)
      // Each pass at stride s with alpha=0.25 diffuses variance by ~0.5 * s^2 col^2.
      let remVar = targetVar;
      const maxStride = Math.max(1, Math.min(Math.floor(n / 8), Math.floor(sigmaCols / 2.5)));
      let stride = 1;
      while (stride * 2 <= maxStride) stride *= 2;

      const schedule: { stride: number; count: number }[] = [];
      for (let s = stride; s > 1; s = Math.floor(s / 2)) {
        const varPerPass = 0.5 * s * s;
        // Leave enough variance for finer strides to eliminate any coarse aliasing
        const budget = remVar * 0.6;
        const count = Math.floor(budget / varPerPass);
        if (count > 0) {
          schedule.push({ stride: s, count });
          remVar -= count * varPerPass;
        }
      }
      const finePasses = Math.max(stride === 1 ? 1 : 4, Math.round(remVar / 0.5));
      schedule.push({ stride: 1, count: Math.min(600, finePasses) });

      for (const item of schedule) {
        runStridePasses(item.stride, item.count);
      }

      // If volume conservation is explicitly turned off, do a gentle unconstrained relax?
      // (Default is always true; keeping h untouched preserves exact mass.)

      // Nearest donor stepId propagation for columns that newly received reflowed material
      const resolvedStepIds: (string | undefined)[] = [...donorStepId];
      let lastSeen = fallbackStepId;
      for (let i = 0; i < n; i++) {
        if (resolvedStepIds[i]) lastSeen = resolvedStepIds[i];
        else resolvedStepIds[i] = lastSeen;
      }
      lastSeen = fallbackStepId;
      for (let i = n - 1; i >= 0; i--) {
        if (donorStepId[i]) lastSeen = donorStepId[i];
        else if (!resolvedStepIds[i]) resolvedStepIds[i] = lastSeen;
      }

      // Write reflowed heights back into column segment arrays
      for (let i = 0; i < n; i++) {
        if (locked[i]) continue;
        const newH = h[i];
        const segs = columns[i].segments;
        if (targetSide === 'front') {
          // Remove existing contiguous surface run of resolvedTargetId
          while (
            segs.length > 0 &&
            segs[segs.length - 1].materialId === resolvedTargetId &&
            segs[segs.length - 1].yTop >= yBase[i] - 1.0 &&
            segs[segs.length - 1].yBottom >= yBase[i] - 1.0
          ) {
            segs.pop();
          }
          if (newH > 0.5) {
            segs.push({
              yBottom: yBase[i],
              yTop: yBase[i] + newH,
              materialId: resolvedTargetId,
              stepId: resolvedStepIds[i] || step.id,
              side: 'front',
            });
          }
        } else {
          while (
            segs.length > 0 &&
            segs[0].materialId === resolvedTargetId &&
            segs[0].yBottom <= yBase[i] + 1.0 &&
            segs[0].yTop <= yBase[i] + 1.0
          ) {
            segs.shift();
          }
          if (newH > 0.5) {
            segs.unshift({
              yBottom: yBase[i] - newH,
              yTop: yBase[i],
              materialId: resolvedTargetId,
              stepId: resolvedStepIds[i] || step.id,
              side: 'back',
            });
          }
        }
      }

      // Remove stale sharp vertical scallop/taper wall markers whose height changed on reflowed columns
      if (scallopWalls && scallopWalls.length > 0) {
        for (let wIdx = scallopWalls.length - 1; wIdx >= 0; wIdx--) {
          const w = scallopWalls[wIdx];
          if (w.targetSide !== targetSide) continue;
          const dTop = Math.abs(h[w.colTop] - hOrig[w.colTop]);
          const dBot = Math.abs(h[w.colBot] - hOrig[w.colBot]);
          if (dTop > 1.0 || dBot > 1.0) {
            scallopWalls.splice(wIdx, 1);
          }
        }
      }
    };

    if (side === 'front' || side === 'both') applyReflowToSide('front');
    if (side === 'back' || side === 'both') applyReflowToSide('back');
    return;
  }

  if (mode === 'diffusion') {
    const n = columns.length;
    const dx = totalWidth / Math.max(1, n);
    const depthNm = Math.max(0, cfg.diffusionDepth ?? 300);
    if (depthNm <= 0.5) return;
    const latFactor = Math.max(0.1, Math.min(1.5, cfg.lateralFactor ?? 0.8));
    const latNm = depthNm * latFactor;
    const targetMat = targetMatId !== 'all' ? targetMatId : 'mat_si_sub';
    const resultMat =
      cfg.resultingMaterialId ||
      cfg.dopantMaterialId ||
      (targetMat === 'mat_si_n' ? 'mat_si_sub' : 'mat_si_n');
    const sourceSetting = cfg.dopantSourceMaterialId || 'auto';
    const useExplicitSolidSource =
      sourceSetting !== 'auto' && sourceSetting !== 'surface';
    const maskedByOtherLayers = cfg.maskedByOtherLayers !== false;

    const applyDiffusionToSide = (targetSide: 'front' | 'back') => {
      // Collect per-column diffusion seed Y coordinates:
      // - 'auto': exposed target surface (or buried if unmasked) + existing resultMat interfaces
      // - 'surface': exposed target surface only (or buried if unmasked)
      // - solid source materialId: any interface where sourceSetting touches targetMat (e.g. PSG -> Si)
      const colSeeds: number[][] = new Array(n);
      let anySeed = false;

      for (let i = 0; i < n; i++) {
        const segs = columns[i].segments;
        if (segs.length === 0) continue;
        const seeds: number[] = [];

        if (!useExplicitSolidSource) {
          if (targetSide === 'front') {
            const surfSeg = segs[segs.length - 1];
            if (surfSeg.materialId === targetMat) {
              seeds.push(surfSeg.yTop);
            } else if (!maskedByOtherLayers) {
              for (let s = segs.length - 1; s >= 0; s--) {
                if (segs[s].materialId === targetMat) {
                  seeds.push(segs[s].yTop);
                  break;
                }
              }
            }
          } else {
            const surfSeg = segs[0];
            if (surfSeg.materialId === targetMat) {
              seeds.push(surfSeg.yBottom);
            } else if (!maskedByOtherLayers) {
              for (let s = 0; s < segs.length; s++) {
                if (segs[s].materialId === targetMat) {
                  seeds.push(segs[s].yBottom);
                  break;
                }
              }
            }
          }
        }

        const interfaceSeedMat = useExplicitSolidSource
          ? sourceSetting
          : sourceSetting === 'auto'
          ? resultMat
          : null;

        if (interfaceSeedMat && interfaceSeedMat !== targetMat) {
          for (let s = 0; s < segs.length; s++) {
            const seg = segs[s];
            if (seg.materialId !== interfaceSeedMat) continue;
            if (s > 0 && segs[s - 1].materialId === targetMat) {
              seeds.push(seg.yBottom);
            }
            if (s + 1 < segs.length && segs[s + 1].materialId === targetMat) {
              seeds.push(seg.yTop);
            }
          }
        }

        if (seeds.length > 0) {
          colSeeds[i] = seeds;
          anySeed = true;
        }
      }

      if (!anySeed) return;

      const colRadius = Math.min(n, Math.ceil(latNm / Math.max(1e-6, dx)) + 1);

      for (let j = 0; j < n; j++) {
        const segs = columns[j].segments;
        if (segs.length === 0) continue;
        if (!segs.some((s) => s.materialId === targetMat)) continue;

        const xj = columns[j].x;
        const cMin = Math.max(0, j - colRadius);
        const cMax = Math.min(n - 1, j + colRadius);
        const diffIntervals: [number, number][] = [];

        for (let i = cMin; i <= cMax; i++) {
          const seeds = colSeeds[i];
          if (!seeds) continue;
          const dX = Math.abs(xj - columns[i].x);
          if (dX >= latNm) continue;
          const norm = dX / latNm;
          const dy = depthNm * Math.sqrt(Math.max(0, 1 - norm * norm));
          if (dy <= 0.5) continue;
          for (let k = 0; k < seeds.length; k++) {
            const sy = seeds[k];
            diffIntervals.push([sy - dy, sy + dy]);
          }
        }

        if (diffIntervals.length === 0) continue;

        // Merge overlapping diffusion intervals
        diffIntervals.sort((a, b) => a[0] - b[0]);
        const merged: [number, number][] = [diffIntervals[0]];
        for (let m = 1; m < diffIntervals.length; m++) {
          const last = merged[merged.length - 1];
          const cur = diffIntervals[m];
          if (cur[0] <= last[1] + 0.5) {
            if (cur[1] > last[1]) last[1] = cur[1];
          } else {
            merged.push(cur);
          }
        }

        // Split targetMat segments along merged diffusion intervals -> dopantMat
        const nextSegs: MaterialSegment[] = [];
        for (const seg of segs) {
          if (seg.materialId !== targetMat) {
            nextSegs.push(seg);
            continue;
          }
          let cursor = seg.yBottom;
          for (const [dBot, dTop] of merged) {
            const ovBot = Math.max(cursor, dBot);
            const ovTop = Math.min(seg.yTop, dTop);
            if (ovTop <= ovBot + 0.5) continue;
            if (ovBot > cursor + 0.5) {
              nextSegs.push({
                ...seg,
                yBottom: cursor,
                yTop: ovBot,
              });
            }
            nextSegs.push({
              yBottom: ovBot,
              yTop: ovTop,
              materialId: resultMat,
              stepId: step.id,
              side: targetSide,
            });
            cursor = ovTop;
          }
          if (seg.yTop > cursor + 0.5) {
            nextSegs.push({
              ...seg,
              yBottom: cursor,
              yTop: seg.yTop,
            });
          }
        }
        columns[j].segments = nextSegs;
      }
    };

    if (side === 'front' || side === 'both') applyDiffusionToSide('front');
    if (side === 'back' || side === 'both') applyDiffusionToSide('back');
  }
}

/**
 * Handles Tape & Frame mounting and UV-release / demounting.
 */
function applyTapeFrame(
  columns: ColumnProfile[],
  step: ProcessStep,
  totalWidth: number,
  activeFrames: { stepId: string; side: 'front' | 'back'; materialId: string }[]
): void {
  const cfg = step.tapeFrame;
  const action = cfg?.action ?? 'mount';
  const rawSide = step.side || 'back';
  const targetSide: 'front' | 'back' = rawSide === 'front' ? 'front' : 'back';
  const matId = cfg?.tapeMaterialId || 'mat_dicing_tape';

  if (action === 'demount') {
    for (const col of columns) {
      col.segments = col.segments.filter((seg) => {
        const isTapeMat = CARRIER_TAPE_IDS.has(seg.materialId) || seg.materialId === matId;
        if (!isTapeMat) return true;
        if (rawSide === 'both') return false;
        if (targetSide === 'front') return seg.side !== 'front';
        return seg.side !== 'back';
      });
    }
    for (let k = activeFrames.length - 1; k >= 0; k--) {
      if (rawSide === 'both' || activeFrames[k].side === targetSide) {
        activeFrames.splice(k, 1);
      }
    }
    return;
  }

  // Mount tape onto substrate (with optional ring frame clamps)
  const thickness = Math.max(10, cfg?.thickness ?? step.thickness ?? 600);
  const conformality = cfg?.conformality ?? 'flat';

  if (conformality === 'conformal') {
    const { yBottom, yTop } = computeDryFilmProfile(
      columns,
      totalWidth,
      targetSide,
      thickness,
      70
    );
    for (let i = 0; i < columns.length; i++) {
      const col = columns[i];
      if (col.segments.length === 0 || yTop[i] <= yBottom[i]) continue;
      const seg: MaterialSegment = {
        yBottom: yBottom[i],
        yTop: yTop[i],
        materialId: matId,
        stepId: step.id,
        side: targetSide,
      };
      if (targetSide === 'front') col.segments.push(seg);
      else col.segments.unshift(seg);
    }
  } else {
    // Flat tensioned dicing frame tape: attaches across full width (bridging kerfs/cavities)
    if (targetSide === 'back') {
      let minBottom = Infinity;
      for (const col of columns) {
        if (col.segments.length === 0) continue;
        const b = getBottomY(col);
        if (b < minBottom) minBottom = b;
      }
      if (minBottom === Infinity) minBottom = 0;
      for (const col of columns) {
        col.segments.unshift({
          yBottom: minBottom - thickness,
          yTop: minBottom,
          materialId: matId,
          stepId: step.id,
          side: 'back',
        });
      }
    } else {
      let maxTop = -Infinity;
      for (const col of columns) {
        if (col.segments.length === 0) continue;
        const t = getTopY(col);
        if (t > maxTop) maxTop = t;
      }
      if (maxTop === -Infinity) maxTop = 0;
      for (const col of columns) {
        col.segments.push({
          yBottom: maxTop,
          yTop: maxTop + thickness,
          materialId: matId,
          stepId: step.id,
          side: 'front',
        });
      }
    }
  }

  if (cfg?.showFrame !== false) {
    // Replace any existing frame reference on the same side
    for (let k = activeFrames.length - 1; k >= 0; k--) {
      if (activeFrames[k].side === targetSide) activeFrames.splice(k, 1);
    }
    activeFrames.push({ stepId: step.id, side: targetSide, materialId: matId });
  }
}

/**
 * Handles Wafer Dicing (Blade Saw, Laser Ablation, Stealth, Plasma):
 * - 'through-wafer': Cuts through all wafer/device/DAF layers, scoring into mounted carrier tape (or full cut if no tape)
 * - 'partial-depth': Precision partial kerf cut / pre-groove (e.g. DBG / low-k laser grooving)
 */
function applyDicingSide(
  columns: ColumnProfile[],
  step: ProcessStep,
  totalWidth: number,
  targetSide: 'front' | 'back'
): void {
  const cfg = step.dicing;
  const kerfWidth = Math.max(10, cfg?.kerfWidth ?? 400);
  const halfKerf = kerfWidth / 2;
  const cutMode = cfg?.cutMode ?? 'through-wafer';
  const cutDepth = Math.max(10, cfg?.cutDepth ?? step.thickness ?? 1500);
  const sidewallAngle = Math.max(55, Math.min(90, cfg?.sidewallAngle ?? 90));
  const tapeOvercut = Math.max(0, cfg?.tapeOvercut ?? 120);
  const streets =
    cfg?.streets && cfg.streets.length > 0
      ? cfg.streets
      : [{ id: 'st_default', xCenter: totalWidth * 0.5 }];

  const tanAngle =
    sidewallAngle < 89.5 ? Math.tan((sidewallAngle * Math.PI) / 180) : Infinity;

  const trimSegmentsFromTop = (col: ColumnProfile, cutPlaneY: number) => {
    const nextSegs: MaterialSegment[] = [];
    for (const seg of col.segments) {
      if (seg.yBottom >= cutPlaneY) continue;
      if (seg.yTop > cutPlaneY) {
        nextSegs.push({ ...seg, yTop: cutPlaneY });
      } else {
        nextSegs.push(seg);
      }
    }
    col.segments = nextSegs;
  };

  const trimSegmentsFromBottom = (col: ColumnProfile, cutPlaneY: number) => {
    const nextSegs: MaterialSegment[] = [];
    for (const seg of col.segments) {
      if (seg.yTop <= cutPlaneY) continue;
      if (seg.yBottom < cutPlaneY) {
        nextSegs.push({ ...seg, yBottom: cutPlaneY });
      } else {
        nextSegs.push(seg);
      }
    }
    col.segments = nextSegs;
  };

  for (const col of columns) {
    if (col.segments.length === 0) continue;

    let minDist = Infinity;
    for (const st of streets) {
      const d = Math.abs(col.x - st.xCenter);
      if (d < minDist) minDist = d;
    }
    if (minDist > halfKerf) continue;

    const lateralInset = Math.max(0, halfKerf - minDist);
    const taperMaxDepth =
      tanAngle < Infinity ? lateralInset * tanAngle : Infinity;

    const surfaceY = targetSide === 'front' ? getTopY(col) : getBottomY(col);

    if (cutMode === 'partial-depth') {
      const effectiveDepth = Math.min(cutDepth, taperMaxDepth);
      if (effectiveDepth <= 0) continue;
      if (targetSide === 'front') {
        trimSegmentsFromTop(col, surfaceY - effectiveDepth);
      } else {
        trimSegmentsFromBottom(col, surfaceY + effectiveDepth);
      }
      continue;
    }

    // Through-wafer cut: check for carrier dicing tape at the opposite side
    if (targetSide === 'front') {
      let tapeCount = 0;
      for (let i = 0; i < col.segments.length; i++) {
        if (CARRIER_TAPE_IDS.has(col.segments[i].materialId)) {
          tapeCount++;
        } else {
          break;
        }
      }

      if (tapeCount > 0) {
        const topTapeSeg = col.segments[tapeCount - 1];
        const tapeHeight = topTapeSeg.yTop - col.segments[0].yBottom;
        const safeOvercut = Math.min(tapeOvercut, tapeHeight * 0.65);
        const targetPlaneY = topTapeSeg.yTop - safeOvercut;
        const finalPlaneY =
          taperMaxDepth < Infinity
            ? Math.max(targetPlaneY, surfaceY - taperMaxDepth)
            : targetPlaneY;
        trimSegmentsFromTop(col, finalPlaneY);
      } else if (taperMaxDepth < Infinity) {
        trimSegmentsFromTop(col, surfaceY - taperMaxDepth);
      } else {
        col.segments = [];
      }
    } else {
      let tapeCount = 0;
      for (let i = col.segments.length - 1; i >= 0; i--) {
        if (CARRIER_TAPE_IDS.has(col.segments[i].materialId)) {
          tapeCount++;
        } else {
          break;
        }
      }

      if (tapeCount > 0) {
        const botTapeSeg = col.segments[col.segments.length - tapeCount];
        const tapeHeight = col.segments[col.segments.length - 1].yTop - botTapeSeg.yBottom;
        const safeOvercut = Math.min(tapeOvercut, tapeHeight * 0.65);
        const targetPlaneY = botTapeSeg.yBottom + safeOvercut;
        const finalPlaneY =
          taperMaxDepth < Infinity
            ? Math.min(targetPlaneY, surfaceY + taperMaxDepth)
            : targetPlaneY;
        trimSegmentsFromBottom(col, finalPlaneY);
      } else if (taperMaxDepth < Infinity) {
        trimSegmentsFromBottom(col, surfaceY + taperMaxDepth);
      } else {
        col.segments = [];
      }
    }
  }
}

/**
 * Evaluates straight or scalloped wall position at a given Y elevation along [wall.yTop -> wall.yBot].
 */
function evalWallXAtY(wall: ScallopWall, y: number): number {
  const dyWall = wall.yBot - wall.yTop;
  if (Math.abs(dyWall) < 1e-5) return wall.xTop;
  const tc = Math.max(0, Math.min(1, (y - wall.yTop) / dyWall));
  return wall.xTop + tc * (wall.xBot - wall.xTop);
}

/**
 * Samples semicircular Bosch DRIE sidewall scallops (or straight tapered/re-entrant segments when scallopDepth == 0)
 * between yStart and yEnd anchored in phase to [wall.yTop -> wall.yBot].
 */
function sampleScallopWallPoints(
  wall: ScallopWall,
  yStart: number,
  yEnd: number,
  includeStart: boolean = false
): { x: number; y: number }[] {
  const dyWall = wall.yBot - wall.yTop;
  const wallHeight = Math.abs(dyWall);
  if (wallHeight <= 1) {
    return [];
  }

  const tStart = Math.max(0, Math.min(1, (yStart - wall.yTop) / dyWall));
  const tEnd = Math.max(0, Math.min(1, (yEnd - wall.yTop) / dyWall));
  if (Math.abs(tEnd - tStart) < 1e-5) return [];

  const dir = wall.wallSide === 'left' ? -1 : 1;
  const hasSubColNotch =
    Boolean(wall.subColNotchWidth && wall.subColNotchWidth > 0) &&
    Boolean(wall.subColNotchHeight && wall.subColNotchHeight > 0) &&
    wall.subColNotchY !== undefined;

  const notchOffsetAtY = (y: number): number => {
    if (!hasSubColNotch) return 0;
    const y0 = wall.subColNotchY!;
    const hN = wall.subColNotchHeight!;
    const wN = wall.subColNotchWidth!;
    if (wall.targetSide === 'front') {
      if (y < y0 - 0.1 || y > y0 + hN) return 0;
      const s = Math.max(0, Math.min(1, (y - y0) / hN));
      return wN * Math.pow(1 - s, 1.25);
    } else {
      if (y > y0 + 0.1 || y < y0 - hN) return 0;
      const s = Math.max(0, Math.min(1, (y0 - y) / hN));
      return wN * Math.pow(1 - s, 1.25);
    }
  };

  if (wall.scallopDepth <= 0.5 && !hasSubColNotch) {
    const evalStraight = (t: number) => ({
      x: wall.xTop + t * (wall.xBot - wall.xTop),
      y: wall.yTop + t * dyWall,
    });
    const pts: { x: number; y: number }[] = [];
    if (includeStart) pts.push(evalStraight(tStart));
    pts.push(evalStraight(tEnd));
    return pts;
  }

  const rawCycles =
    wall.scallopDepth > 0.5
      ? Math.max(1, Math.round(wallHeight / Math.max(5, wall.scallopPitch)))
      : 1;
  const numCycles = Math.min(80, rawCycles);
  const ptsPerCycle = wall.scallopDepth > 0.5 ? (numCycles > 35 ? 6 : 10) : 1;
  const totalSteps = numCycles * ptsPerCycle;
  const dTop = wall.scallopDepth > 0.5 ? wall.scallopDepth : 0;
  const dBot = wall.scallopDepth > 0.5 ? (wall.scallopBottomDepth ?? wall.scallopDepth) : 0;

  const evalPointAtT = (t: number) => {
    const tc = Math.max(0, Math.min(1, t));
    const y = wall.yTop + tc * dyWall;
    const xBase = wall.xTop + tc * (wall.xBot - wall.xTop);
    const cyclePos = tc * numCycles;
    const u = cyclePos - Math.floor(cyclePos);
    const localDepth = dTop + tc * (dBot - dTop);
    const indent =
      localDepth > 0 ? localDepth * 2 * Math.sqrt(Math.max(0, u * (1 - u))) : 0;
    return { x: xBase + dir * (indent + notchOffsetAtY(y)), y };
  };

  const tSamples: number[] = [];
  for (let k = 1; k < totalSteps; k++) {
    tSamples.push(k / totalSteps);
  }
  if (hasSubColNotch) {
    const y0 = wall.subColNotchY!;
    const y1 =
      wall.targetSide === 'front'
        ? y0 + wall.subColNotchHeight!
        : y0 - wall.subColNotchHeight!;
    for (let s = 0; s <= 5; s++) {
      const ySample = y0 + (y1 - y0) * (s / 5);
      const tSample = (ySample - wall.yTop) / dyWall;
      if (tSample > 0 && tSample < 1) {
        tSamples.push(tSample);
      }
    }
    tSamples.sort((a, b) => a - b);
  }

  const result: { x: number; y: number }[] = [];
  if (includeStart) {
    result.push(evalPointAtT(tStart));
  }

  if (tEnd > tStart) {
    for (const t of tSamples) {
      if (t > tStart + 1e-5 && t < tEnd - 1e-5) {
        if (result.length === 0 || Math.abs(result[result.length - 1].y - (wall.yTop + t * dyWall)) > 0.2) {
          result.push(evalPointAtT(t));
        }
      }
    }
  } else {
    for (let idx = tSamples.length - 1; idx >= 0; idx--) {
      const t = tSamples[idx];
      if (t < tStart - 1e-5 && t > tEnd + 1e-5) {
        if (result.length === 0 || Math.abs(result[result.length - 1].y - (wall.yTop + t * dyWall)) > 0.2) {
          result.push(evalPointAtT(t));
        }
      }
    }
  }

  result.push(evalPointAtT(tEnd));
  return result;
}

/**
 * Converts mesh column segments into clean SVG polygon outlines for high-performance rendering.
 */
export function buildRenderPolygons(
  mesh: CrossSectionMesh,
  _materials: Material[]
): RenderedPolygon[] {
  const polygons: RenderedPolygon[] = [];
  const { columns, width } = mesh;
  const dx = width / columns.length;
  const scallopWalls = mesh.scallopWalls || [];

  if (columns.length === 0) return polygons;

  type ActiveRegion = {
    regIdx: number;
    materialId: string;
    stepId?: string;
    annealTag?: AnnealStateTag;
    startCol: number;
    endCol: number;
    lastSegIdx: number;
    topYs: number[];
    bottomYs: number[];
  };
  const sameAnnealTagKey = (a?: AnnealStateTag, b?: AnnealStateTag): boolean =>
    (a?.label ?? '') === (b?.label ?? '') &&
    (a?.convertedFromMaterialId ?? '') === (b?.convertedFromMaterialId ?? '');

  // Pre-index photoresist material IDs and wall column buckets once for O(1) matching lookups
  const resistMatIds = new Set<string>();
  for (let mIdx = 0; mIdx < _materials.length; mIdx++) {
    if (_materials[mIdx].category === 'photoresist') {
      resistMatIds.add(_materials[mIdx].id);
    }
  }
  const isResistMat = (matId: string): boolean => {
    if (resistMatIds.has(matId)) return true;
    return getMaterialById(_materials, matId).category === 'photoresist';
  };

  const wallsAtCol: (ScallopWall[] | undefined)[] =
    scallopWalls.length > 0 ? new Array(columns.length) : [];
  if (scallopWalls.length > 0) {
    const nCols = columns.length;
    for (let wIdx = 0; wIdx < scallopWalls.length; wIdx++) {
      const w = scallopWalls[wIdx];
      const cMin = Math.max(
        0,
        Math.min(
          w.colTop,
          w.colBot,
          Math.floor(Math.min(w.xTop, w.xBot) / dx)
        ) - 1
      );
      const cMax = Math.min(
        nCols - 1,
        Math.max(
          w.colTop,
          w.colBot,
          Math.ceil(Math.max(w.xTop, w.xBot) / dx)
        ) + 1
      );
      for (let colK = cMin; colK <= cMax; colK++) {
        let bucket = wallsAtCol[colK];
        if (!bucket) {
          bucket = [];
          wallsAtCol[colK] = bucket;
        }
        bucket.push(w);
      }
    }
  }

  const activeRegions: ActiveRegion[] = [];
  let prevColRegions: ActiveRegion[] = [];

  for (let c = 0; c < columns.length; c++) {
    const col = columns[c];
    const segLen = col.segments.length;
    const prevLen = prevColRegions.length;
    const matchedSeg = new Uint8Array(segLen);
    const matchedPrev = new Uint8Array(prevLen);
    const currColRegions: ActiveRegion[] = [];

    const attach = (r: ActiveRegion, prevRegIdx: number, sIdx: number) => {
      const seg = col.segments[sIdx];
      r.endCol = c;
      r.lastSegIdx = sIdx;
      r.topYs.push(seg.yTop);
      r.bottomYs.push(seg.yBottom);
      matchedSeg[sIdx] = 1;
      matchedPrev[prevRegIdx] = 1;
      currColRegions.push(r);
    };

    // Pass 1: tight match on both top & bottom edges (<100nm), in activeRegions order
    for (let rIdx = 0; rIdx < prevLen; rIdx++) {
      if (matchedPrev[rIdx]) continue;
      const r = prevColRegions[rIdx];
      const prevTop = r.topYs[r.topYs.length - 1];
      const prevBottom = r.bottomYs[r.bottomYs.length - 1];
      let bestIdx = -1;
      let bestCost = Infinity;
      for (let sIdx = 0; sIdx < segLen; sIdx++) {
        if (matchedSeg[sIdx]) continue;
        const seg = col.segments[sIdx];
        if (r.materialId !== seg.materialId || !sameAnnealTagKey(r.annealTag, seg.annealTag)) continue;
        const topDiff = Math.abs(prevTop - seg.yTop);
        const botDiff = Math.abs(prevBottom - seg.yBottom);
        if (topDiff < 100 && botDiff < 100 && topDiff + botDiff < bestCost) {
          bestCost = topDiff + botDiff;
          bestIdx = sIdx;
        }
      }
      if (bestIdx !== -1) attach(r, rIdx, bestIdx);
    }

    // Pass 2: same-step vertical overlap with near-exact top or bottom edge continuity (<5nm)
    // (prevents ceiling/floor regions from jumping onto detached diagonal ribbons)
    for (let rIdx = 0; rIdx < prevLen; rIdx++) {
      if (matchedPrev[rIdx]) continue;
      const r = prevColRegions[rIdx];
      if (!r.stepId) continue;
      const prevTop = r.topYs[r.topYs.length - 1];
      const prevBottom = r.bottomYs[r.bottomYs.length - 1];
      let bestIdx = -1;
      let bestEdgeDiff = Infinity;
      for (let sIdx = 0; sIdx < segLen; sIdx++) {
        if (matchedSeg[sIdx]) continue;
        const seg = col.segments[sIdx];
        if (
          r.materialId !== seg.materialId ||
          r.stepId !== seg.stepId ||
          !sameAnnealTagKey(r.annealTag, seg.annealTag)
        ) continue;
        const overlaps = Math.max(prevBottom, seg.yBottom) <= Math.min(prevTop, seg.yTop) + 5;
        if (!overlaps) continue;
        const minEdgeDiff = Math.min(Math.abs(prevTop - seg.yTop), Math.abs(prevBottom - seg.yBottom));
        if (minEdgeDiff < 5 && minEdgeDiff < bestEdgeDiff) {
          bestEdgeDiff = minEdgeDiff;
          bestIdx = sIdx;
        }
      }
      if (bestIdx !== -1) attach(r, rIdx, bestIdx);
    }

    // Pass 3: remaining same-step vertical overlaps (keeps sloped/tapered polygons continuous)
    for (let rIdx = 0; rIdx < prevLen; rIdx++) {
      if (matchedPrev[rIdx]) continue;
      const r = prevColRegions[rIdx];
      if (!r.stepId) continue;
      const prevTop = r.topYs[r.topYs.length - 1];
      const prevBottom = r.bottomYs[r.bottomYs.length - 1];
      for (let sIdx = 0; sIdx < segLen; sIdx++) {
        if (matchedSeg[sIdx]) continue;
        const seg = col.segments[sIdx];
        if (
          r.materialId !== seg.materialId ||
          r.stepId !== seg.stepId ||
          !sameAnnealTagKey(r.annealTag, seg.annealTag)
        ) continue;
        const overlaps = Math.max(prevBottom, seg.yBottom) <= Math.min(prevTop, seg.yTop) + 5;
        if (overlaps) {
          attach(r, rIdx, sIdx);
          break;
        }
      }
    }

    // Pass 4: slope-continuity pairing for thin/directional/bottom-up layers on steep slopes
    // where vertical thickness < per-column elevation step so [yBottom, yTop] don't overlap.
    if (c > 0 && prevLen > 0) {
      const prevCol = columns[c - 1];
      const colWalls = wallsAtCol[c];
      for (let rIdx = 0; rIdx < prevLen; rIdx++) {
        if (matchedPrev[rIdx]) continue;
        const r = prevColRegions[rIdx];
        if (!r.stepId) continue;
        const prevTop = r.topYs[r.topYs.length - 1];
        const prevBottom = r.bottomYs[r.bottomYs.length - 1];
        const prevThick = prevTop - prevBottom;
        if (prevThick <= 0) continue;

        const prevSegIdx = r.lastSegIdx;
        if (prevSegIdx < 0 || prevSegIdx >= prevCol.segments.length) continue;

        let bestIdx = -1;
        let bestDiff = Infinity;
        for (let sIdx = 0; sIdx < segLen; sIdx++) {
          if (matchedSeg[sIdx]) continue;
          const seg = col.segments[sIdx];
          if (
            r.materialId !== seg.materialId ||
            r.stepId !== seg.stepId ||
            !sameAnnealTagKey(r.annealTag, seg.annealTag)
          ) continue;
          const currThick = seg.yTop - seg.yBottom;
          if (currThick <= 0) continue;
          if (Math.min(prevThick, currThick) < 0.08 * Math.max(prevThick, currThick)) continue;

          // Require direct solid interface contact (never bridge across floating voids/air gaps)
          const prevBelow = prevSegIdx > 0 ? prevCol.segments[prevSegIdx - 1] : undefined;
          const currBelow = sIdx > 0 ? col.segments[sIdx - 1] : undefined;
          const frontTouch =
            (prevSegIdx === 0 && sIdx === 0) ||
            (prevBelow !== undefined &&
              currBelow !== undefined &&
              Math.abs(prevBottom - prevBelow.yTop) <= 2 &&
              Math.abs(seg.yBottom - currBelow.yTop) <= 2);

          const prevAbove =
            prevSegIdx + 1 < prevCol.segments.length
              ? prevCol.segments[prevSegIdx + 1]
              : undefined;
          const currAbove =
            sIdx + 1 < segLen ? col.segments[sIdx + 1] : undefined;
          const backTouch =
            (prevSegIdx === prevCol.segments.length - 1 && sIdx === segLen - 1) ||
            (prevAbove !== undefined &&
              currAbove !== undefined &&
              Math.abs(prevTop - prevAbove.yBottom) <= 2 &&
              Math.abs(seg.yTop - currAbove.yBottom) <= 2);

          if (!frontTouch && !backTouch) continue;

          // Never bridge across a photoresist lift-off step cliff
          if (frontTouch && prevBelow && currBelow) {
            if (isResistMat(prevBelow.materialId) !== isResistMat(currBelow.materialId)) continue;
          }
          if (backTouch && prevAbove && currAbove) {
            if (isResistMat(prevAbove.materialId) !== isResistMat(currAbove.materialId)) continue;
          }

          const dyTop = seg.yTop - prevTop;
          const dyBot = seg.yBottom - prevBottom;
          if (dyTop * dyBot <= 0) continue;
          if (Math.abs(dyTop - dyBot) > Math.max(prevThick, currThick) + 5) continue;

          const spanMin = Math.min(prevBottom, seg.yBottom);
          const spanMax = Math.max(prevTop, seg.yTop);

          // Never bridge across a vertical or re-entrant wall cliff
          let blockedByCliffWall = false;
          if (colWalls) {
            for (let wi = 0; wi < colWalls.length; wi++) {
              const w = colWalls[wi];
              const isVerticalOrReentrant =
                Boolean(w.isReentrant) ||
                (w.scallopDepth <= 0.5 && Math.abs(w.xTop - w.xBot) <= 0.5);
              if (!isVerticalOrReentrant) continue;
              const wMinY = Math.min(w.yTop, w.yBot);
              const wMaxY = Math.max(w.yTop, w.yBot);
              if (wMaxY < spanMin - 5 || wMinY > spanMax + 5) continue;
              const xMin = Math.min(w.xTop, w.xBot);
              const xMax = Math.max(w.xTop, w.xBot);
              if (
                (w.colTop === c - 1 && w.colBot === c) ||
                (w.colTop === c && w.colBot === c - 1) ||
                (xMin <= c * dx + dx * 0.6 && xMax >= c * dx - dx * 0.6)
              ) {
                blockedByCliffWall = true;
                break;
              }
            }
          }
          if (blockedByCliffWall) continue;

          // Connect only when riding a positive-taper wall or a continuous multi-column slope
          let onPosTaperWall = false;
          if (colWalls) {
            for (let wi = 0; wi < colWalls.length; wi++) {
              const w = colWalls[wi];
              if (w.isReentrant || Math.abs(w.xTop - w.xBot) <= 0.5) continue;
              const wMinY = Math.min(w.yTop, w.yBot);
              const wMaxY = Math.max(w.yTop, w.yBot);
              if (wMaxY < spanMin - 5 || wMinY > spanMax + 5) continue;
              const xMin = Math.min(w.xTop, w.xBot);
              const xMax = Math.max(w.xTop, w.xBot);
              if (c * dx >= xMin - dx && c * dx <= xMax + dx) {
                onPosTaperWall = true;
                break;
              }
            }
          }

          const leftDy =
            r.topYs.length >= 2
              ? r.topYs[r.topYs.length - 1] - r.topYs[r.topYs.length - 2]
              : 0;
          const hasLeftSlope =
            r.topYs.length >= 2 &&
            leftDy * dyTop > 0 &&
            Math.abs(leftDy) > 0.15 * Math.abs(dyTop);

          let hasRightSlope = false;
          if (c + 1 < columns.length) {
            const nextSegs = columns[c + 1].segments;
            for (let nIdx = 0; nIdx < nextSegs.length; nIdx++) {
              const ns = nextSegs[nIdx];
              if (ns.materialId !== seg.materialId || ns.stepId !== seg.stepId) continue;
              const nextThick = ns.yTop - ns.yBottom;
              if (Math.min(currThick, nextThick) < 0.35 * Math.max(currThick, nextThick)) {
                continue;
              }
              const rightDy = ns.yTop - seg.yTop;
              if (rightDy * dyTop > 0 && Math.abs(rightDy) > 0.15 * Math.abs(dyTop)) {
                hasRightSlope = true;
                break;
              }
            }
          }

          if (!onPosTaperWall && !hasLeftSlope && !hasRightSlope) continue;
          if (
            Math.min(prevThick, currThick) < 0.35 * Math.max(prevThick, currThick) &&
            !hasLeftSlope &&
            !hasRightSlope
          ) {
            continue;
          }

          const cost = Math.abs(dyTop) + Math.abs(dyBot);
          if (cost < bestDiff) {
            bestDiff = cost;
            bestIdx = sIdx;
          }
        }
        if (bestIdx !== -1) attach(r, rIdx, bestIdx);
      }
    }

    // Preserve exact activeRegions order across Passes 1-4 before appending newly created regions
    if (currColRegions.length > 1) {
      currColRegions.sort((a, b) => a.regIdx - b.regIdx);
    }

    for (let sIdx = 0; sIdx < segLen; sIdx++) {
      if (matchedSeg[sIdx]) continue;
      const seg = col.segments[sIdx];
      const newReg: ActiveRegion = {
        regIdx: activeRegions.length,
        materialId: seg.materialId,
        stepId: seg.stepId,
        ...(seg.annealTag ? { annealTag: seg.annealTag } : {}),
        startCol: c,
        endCol: c,
        lastSegIdx: sIdx,
        topYs: [seg.yTop],
        bottomYs: [seg.yBottom],
      };
      activeRegions.push(newReg);
      currColRegions.push(newReg);
    }

    prevColRegions = currColRegions;
  }

  // Pre-filter reentrant & deposition wall lists once before overhang absorption / polygon emission
  const etchedReentrantWalls: ScallopWall[] = [];
  const allReentrantWalls: ScallopWall[] = [];
  const depWallStepIds = new Set<string>();
  for (let i = 0; i < scallopWalls.length; i++) {
    const w = scallopWalls[i];
    if (w.isDepositionWall && w.stepId) {
      depWallStepIds.add(w.stepId);
    }
    if (w.isReentrant) {
      allReentrantWalls.push(w);
      if (!w.isDepositionWall) {
        etchedReentrantWalls.push(w);
      }
    }
  }

  // Absorb carved re-entrant overhang child regions back into their monolithic etched substrate base
  // (only for etched re-entrant walls, never for deposited conformal inner overhangs).
  if (etchedReentrantWalls.length > 0) {
    for (let k = activeRegions.length - 1; k >= 0; k--) {
      const regOv = activeRegions[k];
      let mergedIntoBase = false;
      for (const w of etchedReentrantWalls) {
        if (regOv.stepId === w.stepId) continue;
        const wMinX = Math.min(w.xTop, w.xBot);
        const wMaxX = Math.max(w.xTop, w.xBot);
        if (
          regOv.startCol * dx < wMinX - dx - 1 ||
          (regOv.endCol + 1) * dx > wMaxX + dx + 1
        ) {
          continue;
        }
        if (w.wallSide === 'left' && regOv.endCol > w.colTop + 1) continue;
        if (w.wallSide === 'right' && regOv.startCol < w.colTop - 1) continue;

        const anchorCol = w.wallSide === 'left' ? regOv.startCol - 1 : regOv.endCol + 1;
        if (anchorCol < 0 || anchorCol >= columns.length) continue;

        const base = activeRegions.find((r, rIdx) => {
          if (rIdx === k) return false;
          if (r.materialId !== regOv.materialId || r.stepId !== regOv.stepId) return false;
          if (
            r.startCol > Math.min(anchorCol, regOv.startCol) ||
            r.endCol < Math.max(anchorCol, regOv.endCol)
          ) {
            return false;
          }
          const aLocal = anchorCol - r.startCol;
          const ovEdge = w.wallSide === 'left' ? 0 : regOv.topYs.length - 1;
          if (w.targetSide === 'front') {
            if (Math.abs(r.topYs[aLocal] - regOv.topYs[ovEdge]) > 120) return false;
            for (let c = regOv.startCol; c <= regOv.endCol; c++) {
              if (r.topYs[c - r.startCol] >= regOv.bottomYs[c - regOv.startCol] - 1) {
                return false;
              }
            }
            return true;
          } else {
            if (Math.abs(r.bottomYs[aLocal] - regOv.bottomYs[ovEdge]) > 120) return false;
            for (let c = regOv.startCol; c <= regOv.endCol; c++) {
              if (r.bottomYs[c - r.startCol] <= regOv.topYs[c - regOv.startCol] + 1) {
                return false;
              }
            }
            return true;
          }
        });

        if (base) {
          for (let c = regOv.startCol; c <= regOv.endCol; c++) {
            if (w.targetSide === 'front') {
              base.topYs[c - base.startCol] = regOv.topYs[c - regOv.startCol];
            } else {
              base.bottomYs[c - base.startCol] = regOv.bottomYs[c - regOv.startCol];
            }
          }
          activeRegions.splice(k, 1);
          mergedIntoBase = true;
          break;
        }
      }
      if (mergedIntoBase) continue;
    }

    // Reunite monolithic etched substrate halves that split when the overhang came first in column order
    // (e.g. backside re-entrant etch left overhang [0..y] before upper roof [y_trench..H]).
    let reunitedAny = true;
    while (reunitedAny) {
      reunitedAny = false;
      for (let a = 0; a < activeRegions.length && !reunitedAny; a++) {
        const rA = activeRegions[a];
        // Never merge conformal/semi-conformal deposited coatings across their own trench air gaps
        if (rA.stepId && depWallStepIds.has(rA.stepId)) {
          continue;
        }
        for (let b = a + 1; b < activeRegions.length && !reunitedAny; b++) {
          const rB = activeRegions[b];
          if (rA.materialId !== rB.materialId || rA.stepId !== rB.stepId) continue;
          const ovStart = Math.max(rA.startCol, rB.startCol);
          const ovEnd = Math.min(rA.endCol, rB.endCol);
          if (ovStart > ovEnd) continue;

          for (const w of etchedReentrantWalls) {
            if (rA.stepId === w.stepId) continue;
            const wMinX = Math.min(w.xTop, w.xBot);
            const wMaxX = Math.max(w.xTop, w.xBot);
            if (ovStart * dx < wMinX - dx - 1 || (ovEnd + 1) * dx > wMaxX + dx + 1) continue;

            const leftReg = rA.startCol <= rB.startCol ? rA : rB;
            const rightReg = leftReg === rA ? rB : rA;
            const rightIdx = rightReg === rA ? a : b;

            if (w.wallSide === 'left' && leftReg.endCol > w.colTop + 1) continue;
            if (w.wallSide === 'right' && rightReg.startCol < w.colTop - 1) continue;

            const extReg = w.wallSide === 'left' ? leftReg : rightReg;
            const baseReg = w.wallSide === 'left' ? rightReg : leftReg;
            const extCol = w.wallSide === 'left' ? ovStart - 1 : ovEnd + 1;
            if (extCol < extReg.startCol || extCol > extReg.endCol) continue;

            const extLocal = extCol - extReg.startCol;
            const ovEdgeCol = w.wallSide === 'left' ? ovStart : ovEnd;
            const ovBaseLocal = ovEdgeCol - baseReg.startCol;
            if (w.targetSide === 'front') {
              if (Math.abs(extReg.bottomYs[extLocal] - baseReg.bottomYs[ovBaseLocal]) > 120) continue;
            } else {
              if (Math.abs(extReg.topYs[extLocal] - baseReg.topYs[ovBaseLocal]) > 120) continue;
            }

            let validGap = true;
            for (let c = ovStart; c <= ovEnd; c++) {
              const extSideTop = extReg.topYs[c - extReg.startCol];
              const extSideBot = extReg.bottomYs[c - extReg.startCol];
              const baseTop = baseReg.topYs[c - baseReg.startCol];
              const baseBot = baseReg.bottomYs[c - baseReg.startCol];
              if (w.targetSide === 'front') {
                if (baseTop >= extSideBot - 1) {
                  validGap = false;
                  break;
                }
              } else {
                if (extSideTop >= baseBot - 1) {
                  validGap = false;
                  break;
                }
              }
            }
            if (!validGap) continue;

            const newStart = Math.min(leftReg.startCol, rightReg.startCol);
            const newEnd = Math.max(leftReg.endCol, rightReg.endCol);
            const newTopYs: number[] = [];
            const newBottomYs: number[] = [];
            for (let c = newStart; c <= newEnd; c++) {
              const inL = c >= leftReg.startCol && c <= leftReg.endCol;
              const inR = c >= rightReg.startCol && c <= rightReg.endCol;
              if (inL && inR) {
                const li = c - leftReg.startCol;
                const ri = c - rightReg.startCol;
                newTopYs.push(Math.max(leftReg.topYs[li], rightReg.topYs[ri]));
                newBottomYs.push(Math.min(leftReg.bottomYs[li], rightReg.bottomYs[ri]));
              } else if (inL) {
                const li = c - leftReg.startCol;
                newTopYs.push(leftReg.topYs[li]);
                newBottomYs.push(leftReg.bottomYs[li]);
              } else {
                const ri = c - rightReg.startCol;
                newTopYs.push(rightReg.topYs[ri]);
                newBottomYs.push(rightReg.bottomYs[ri]);
              }
            }
            leftReg.startCol = newStart;
            leftReg.endCol = newEnd;
            leftReg.topYs = newTopYs;
            leftReg.bottomYs = newBottomYs;
            activeRegions.splice(rightIdx, 1);
            reunitedAny = true;
            break;
          }
        }
      }
    }
  }

  // Precompute true branch-seam boundary columns per (materialId, stepId) where another region
  // actually touches vertically, so interior columns of sloped ribbons never get staircase vertices.
  const stepRegionSeamXs = new Map<string, Set<number>>();
  const regsByStep = new Map<string, ActiveRegion[]>();
  for (const r of activeRegions) {
    const key = `${r.materialId}::${r.stepId || ''}`;
    let list = regsByStep.get(key);
    if (!list) {
      list = [];
      regsByStep.set(key, list);
    }
    list.push(r);
  }
  for (const [key, list] of regsByStep.entries()) {
    if (list.length < 2) continue;
    const xs = new Set<number>();
    for (const r of list) {
      if (r.startCol > 0) xs.add(r.startCol);
      if (r.endCol + 1 < columns.length) xs.add(r.endCol + 1);
    }
    stepRegionSeamXs.set(key, xs);
  }

  const hasTouchingSeamAt = (
    reg: ActiveRegion,
    seamCol: number,
    yLo: number,
    yHi: number
  ): boolean => {
    const list = regsByStep.get(`${reg.materialId}::${reg.stepId || ''}`);
    if (!list || list.length < 2) return false;
    for (const other of list) {
      if (other === reg) continue;
      if (other.startCol === seamCol) {
        if (Math.min(yHi, other.topYs[0]) >= Math.max(yLo, other.bottomYs[0]) - 5) {
          return true;
        }
      } else if (other.endCol + 1 === seamCol) {
        const last = other.topYs.length - 1;
        if (Math.min(yHi, other.topYs[last]) >= Math.max(yLo, other.bottomYs[last]) - 5) {
          return true;
        }
      }
    }
    return false;
  };

  const hasSeparateWedgeRegion = (w: ScallopWall, reg: ActiveRegion): boolean => {
    const list = regsByStep.get(`${reg.materialId}::${reg.stepId || ''}`);
    if (!list || list.length < 2) return false;
    const wMinC = Math.max(0, Math.floor((Math.min(w.xTop, w.xBot) + 1e-6) / dx));
    const wMaxC = Math.min(
      columns.length - 1,
      Math.floor((Math.max(w.xTop, w.xBot) - 1e-6) / dx)
    );
    const wMinY = Math.min(w.yTop, w.yBot);
    const wMaxY = Math.max(w.yTop, w.yBot);
    for (const other of list) {
      if (other === reg) continue;
      const cA = Math.max(other.startCol, wMinC);
      const cB = Math.min(other.endCol, wMaxC);
      if (cA > cB) continue;
      for (let c = cA; c <= cB; c++) {
        const idx = c - other.startCol;
        if (other.bottomYs[idx] < wMaxY - 5 && other.topYs[idx] > wMinY + 5) {
          return true;
        }
      }
    }
    return false;
  };

  const stepOrder = new Map<string, number>();
  for (const ss of mesh.stepSummaries || []) {
    stepOrder.set(ss.stepId, ss.stepIndex);
  }
  const getStepOrder = (stepId?: string): number => {
    if (!stepId || stepId.startsWith('substrate_')) return -1;
    return stepOrder.get(stepId) ?? Number.MAX_SAFE_INTEGER;
  };

  // Can wall `w` trace an outer/etched face of `reg`?
  // Deposition inner walls belong strictly to their own step; etch walls belong only to steps AFTER `reg` was created.
  const canWallShapeRegion = (w: ScallopWall, reg: ActiveRegion): boolean => {
    if (w.isDepositionWall) {
      return Boolean(reg.stepId && w.stepId === reg.stepId);
    }
    if (!reg.stepId || reg.stepId.startsWith('substrate_')) return true;
    const regOrd = stepOrder.get(reg.stepId);
    const wallOrd = stepOrder.get(w.stepId);
    if (regOrd !== undefined && wallOrd !== undefined) {
      return regOrd < wallOrd;
    }
    return w.stepId !== reg.stepId;
  };

  // Can wall `w` act as an underlying surface beneath `reg`?
  // Only walls created strictly BEFORE `reg` was deposited/created.
  const canWallUnderlieRegion = (w: ScallopWall, reg: ActiveRegion): boolean => {
    if (!reg.stepId || reg.stepId.startsWith('substrate_')) return false;
    if (w.stepId === reg.stepId) return false;
    const regOrd = stepOrder.get(reg.stepId);
    const wallOrd = stepOrder.get(w.stepId);
    if (regOrd !== undefined && wallOrd !== undefined) {
      return wallOrd < regOrd;
    }
    return true;
  };

  // Index scallopWalls into 8 exact (targetSide, wallSide, colTop/colBot) maps for O(1) column-loop lookups
  const frontLeftByColTop = new Map<number, ScallopWall[]>();
  const frontLeftByColBot = new Map<number, ScallopWall[]>();
  const frontRightByColTop = new Map<number, ScallopWall[]>();
  const frontRightByColBot = new Map<number, ScallopWall[]>();
  const backLeftByColTop = new Map<number, ScallopWall[]>();
  const backLeftByColBot = new Map<number, ScallopWall[]>();
  const backRightByColTop = new Map<number, ScallopWall[]>();
  const backRightByColBot = new Map<number, ScallopWall[]>();
  const pushMapBucket = (map: Map<number, ScallopWall[]>, key: number, w: ScallopWall) => {
    let arr = map.get(key);
    if (!arr) {
      arr = [];
      map.set(key, arr);
    }
    arr.push(w);
  };
  for (let i = 0; i < scallopWalls.length; i++) {
    const w = scallopWalls[i];
    if (w.targetSide === 'front') {
      if (w.wallSide === 'left') {
        pushMapBucket(frontLeftByColTop, w.colTop, w);
        pushMapBucket(frontLeftByColBot, w.colBot, w);
      } else {
        pushMapBucket(frontRightByColTop, w.colTop, w);
        pushMapBucket(frontRightByColBot, w.colBot, w);
      }
    } else {
      if (w.wallSide === 'left') {
        pushMapBucket(backLeftByColTop, w.colTop, w);
        pushMapBucket(backLeftByColBot, w.colBot, w);
      } else {
        pushMapBucket(backRightByColTop, w.colTop, w);
        pushMapBucket(backRightByColBot, w.colBot, w);
      }
    }
  }

  const findPreferredWallInList = (
    list: ScallopWall[] | undefined,
    pred: (w: ScallopWall) => boolean,
    stepId?: string
  ): ScallopWall | undefined => {
    if (!list || list.length === 0) return undefined;
    let fallback: ScallopWall | undefined;
    for (let i = 0; i < list.length; i++) {
      const w = list[i];
      if (!pred(w)) continue;
      if (stepId && w.stepId === stepId) return w;
      if (!fallback) fallback = w;
    }
    return fallback;
  };

  const findPreferredWall = (pred: (w: ScallopWall) => boolean, stepId?: string): ScallopWall | undefined =>
    findPreferredWallInList(scallopWalls, pred, stepId);

  const findLatestUnderlyingWallInList = (
    list: ScallopWall[] | undefined,
    pred: (w: ScallopWall) => boolean
  ): ScallopWall | undefined => {
    if (!list || list.length === 0) return undefined;
    let best: ScallopWall | undefined;
    let bestOrd = -Infinity;
    for (let i = 0; i < list.length; i++) {
      const w = list[i];
      if (!pred(w)) continue;
      const ord = getStepOrder(w.stepId);
      if (ord >= bestOrd) {
        bestOrd = ord;
        best = w;
      }
    }
    return best;
  };

  let idCounter = 0;
  for (const reg of activeRegions) {
    idCounter++;
    const pts: { x: number; y: number }[] = [];
    const lastIdx = reg.bottomYs.length - 1;
    const sameStepRegs = regsByStep.get(`${reg.materialId}::${reg.stepId || ''}`);
    const seamCols = stepRegionSeamXs.get(`${reg.materialId}::${reg.stepId || ''}`);
    const mouthCols = new Set<number>();
    for (let mIdx = 0; mIdx < etchedReentrantWalls.length; mIdx++) {
      const w = etchedReentrantWalls[mIdx];
      if (w.stepId === reg.stepId) continue;
      mouthCols.add(w.wallSide === 'left' ? w.colTop + 1 : w.colTop);
    }

    // Standalone inner overhang wings (front/back) and outer re-entrant wedge regions
    const standaloneFrontLeftInner = reg.stepId
      ? frontLeftByColTop.get(reg.endCol)?.find(
          (w) =>
            w.stepId === reg.stepId &&
            Boolean(w.isReentrant) &&
            w.colBot < w.colTop &&
            reg.startCol === w.colBot + 1 &&
            reg.bottomYs[0] > w.yBot + 5 &&
            Math.min(reg.topYs[lastIdx], w.yTop) - Math.max(reg.bottomYs[lastIdx], w.yBot) > 5
        )
      : undefined;

    const standaloneFrontRightInner = reg.stepId
      ? frontRightByColTop.get(reg.startCol)?.find(
          (w) =>
            w.stepId === reg.stepId &&
            Boolean(w.isReentrant) &&
            w.colBot > w.colTop &&
            reg.endCol === w.colBot - 1 &&
            reg.bottomYs[lastIdx] > w.yBot + 5 &&
            Math.min(reg.topYs[0], w.yTop) - Math.max(reg.bottomYs[0], w.yBot) > 5
        )
      : undefined;

    const standaloneBackLeftInner = reg.stepId
      ? backLeftByColTop.get(reg.endCol)?.find(
          (w) =>
            w.stepId === reg.stepId &&
            Boolean(w.isReentrant) &&
            w.colBot < w.colTop &&
            reg.startCol === w.colBot + 1 &&
            reg.topYs[0] < w.yBot - 5 &&
            Math.min(reg.topYs[lastIdx], w.yBot) - Math.max(reg.bottomYs[lastIdx], w.yTop) > 5
        )
      : undefined;

    const standaloneBackRightInner = reg.stepId
      ? backRightByColTop.get(reg.startCol)?.find(
          (w) =>
            w.stepId === reg.stepId &&
            Boolean(w.isReentrant) &&
            w.colBot > w.colTop &&
            reg.endCol === w.colBot - 1 &&
            reg.topYs[lastIdx] < w.yBot - 5 &&
            Math.min(reg.topYs[0], w.yBot) - Math.max(reg.bottomYs[0], w.yTop) > 5
        )
      : undefined;

    // Outer re-entrant wedge regions (tucked under/over an earlier re-entrant wall)
    const wedgeFrontLeft =
      allReentrantWalls.length > 0
        ? findPreferredWallInList(
            allReentrantWalls,
            (w) =>
              w.targetSide === 'front' &&
              w.wallSide === 'left' &&
              w.stepId !== reg.stepId &&
              reg.endCol <= w.colTop + 1 &&
              reg.startCol * dx >= Math.min(w.xTop, w.xBot) - dx - 1 &&
              reg.endCol === Math.floor((w.xTop - 1e-6) / dx) &&
              reg.bottomYs[lastIdx] <= w.yBot + 5 &&
              reg.topYs[lastIdx] < w.yTop - 5 &&
              reg.topYs[0] > w.yBot + 5
          )
        : undefined;

    const wedgeBackLeft =
      allReentrantWalls.length > 0
        ? findPreferredWallInList(
            allReentrantWalls,
            (w) =>
              w.targetSide === 'back' &&
              w.wallSide === 'left' &&
              w.stepId !== reg.stepId &&
              reg.endCol <= w.colTop + 1 &&
              reg.startCol * dx >= Math.min(w.xTop, w.xBot) - dx - 1 &&
              reg.endCol === Math.floor((w.xTop - 1e-6) / dx) &&
              reg.topYs[lastIdx] >= w.yBot - 5 &&
              reg.bottomYs[lastIdx] > w.yTop + 5 &&
              reg.bottomYs[0] < w.yBot - 5
          )
        : undefined;

    const wedgeBackRight =
      allReentrantWalls.length > 0
        ? findPreferredWallInList(
            allReentrantWalls,
            (w) =>
              w.targetSide === 'back' &&
              w.wallSide === 'right' &&
              w.stepId !== reg.stepId &&
              reg.startCol === Math.floor((w.xTop + 1e-6) / dx) &&
              (reg.endCol + 1) * dx <= Math.max(w.xTop, w.xBot) + dx + 1 &&
              reg.topYs[0] >= w.yBot - 5 &&
              reg.bottomYs[0] > w.yTop + 5 &&
              reg.bottomYs[lastIdx] < w.yBot - 5
          )
        : undefined;

    // Helper to look up a same-step neighbor region's top or bottom Y at an adjacent column within [yMin, yMax]
    const findNeighborEdgeY = (
      col: number,
      edge: 'top' | 'bottom',
      yMin: number,
      yMax: number
    ): number | undefined => {
      if (!sameStepRegs || sameStepRegs.length < 2) return undefined;
      for (const other of sameStepRegs) {
        if (other === reg) continue;
        if (col >= other.startCol && col <= other.endCol) {
          const idx = col - other.startCol;
          const val = edge === 'top' ? other.topYs[idx] : other.bottomYs[idx];
          if (val >= yMin - 5 && val <= yMax + 5) {
            return val;
          }
        }
      }
      return undefined;
    };

    const getWallBotCol = (w: ScallopWall): number =>
      Math.max(
        0,
        Math.min(
          columns.length - 1,
          Math.floor((w.xBot + (w.wallSide === 'left' ? 1e-6 : -1e-6)) / dx)
        )
      );

    // Split outer re-entrant wall matchers for thin conformal coatings (< overhang width)
    // where a single underlying etched re-entrant wall spans across floor + detached diagonal ribbon(s).
    let partialOuterFrontLeft: { wall: ScallopWall; splitCol: number } | undefined;
    for (const w of allReentrantWalls) {
      const wBotCol = getWallBotCol(w);
      if (
        w.targetSide !== 'front' ||
        w.wallSide !== 'left' ||
        w.stepId === reg.stepId ||
        reg.startCol > w.colTop ||
        reg.startCol < wBotCol - 1 ||
        reg.bottomYs[0] > w.yBot + 5
      ) {
        continue;
      }
      const maxCheck = Math.min(reg.endCol, w.colTop + 1);
      for (let sc = reg.startCol + 1; sc <= maxCheck; sc++) {
        if (!seamCols?.has(sc)) continue;
        const prevY = reg.topYs[sc - 1 - reg.startCol];
        const currY = reg.topYs[sc - reg.startCol];
        if (prevY > w.yBot + 50 && currY < prevY - 50) {
          partialOuterFrontLeft = { wall: w, splitCol: sc };
          break;
        }
      }
      if (partialOuterFrontLeft) break;
    }

    let partialOuterFrontRight: { wall: ScallopWall; splitCol: number } | undefined;
    for (const w of allReentrantWalls) {
      const wBotCol = getWallBotCol(w);
      if (
        w.targetSide !== 'front' ||
        w.wallSide !== 'right' ||
        w.stepId === reg.stepId ||
        reg.endCol < w.colTop ||
        reg.endCol > wBotCol + 1 ||
        reg.bottomYs[lastIdx] > w.yBot + 5
      ) {
        continue;
      }
      const minCheck = Math.max(reg.startCol + 1, w.colTop);
      for (let sc = reg.endCol; sc >= minCheck; sc--) {
        if (!seamCols?.has(sc)) continue;
        const prevY = reg.topYs[sc - 1 - reg.startCol];
        const currY = reg.topYs[sc - reg.startCol];
        if (currY > w.yBot + 50 && prevY < currY - 50) {
          partialOuterFrontRight = { wall: w, splitCol: sc };
          break;
        }
      }
      if (partialOuterFrontRight) break;
    }

    let partialOuterBackRight: { wall: ScallopWall; splitCol: number } | undefined;
    for (const w of allReentrantWalls) {
      const wBotCol = getWallBotCol(w);
      if (
        w.targetSide !== 'back' ||
        w.wallSide !== 'right' ||
        w.stepId === reg.stepId ||
        reg.endCol < w.colTop ||
        reg.endCol > wBotCol + 1 ||
        reg.topYs[lastIdx] < w.yBot - 5
      ) {
        continue;
      }
      const minCheck = Math.max(reg.startCol + 1, w.colTop);
      for (let sc = reg.endCol; sc >= minCheck; sc--) {
        if (!seamCols?.has(sc)) continue;
        const prevY = reg.bottomYs[sc - 1 - reg.startCol];
        const currY = reg.bottomYs[sc - reg.startCol];
        if (currY < w.yBot - 50 && prevY > currY + 50) {
          partialOuterBackRight = { wall: w, splitCol: sc };
          break;
        }
      }
      if (partialOuterBackRight) break;
    }

    let partialOuterBackLeft: { wall: ScallopWall; splitCol: number } | undefined;
    for (const w of allReentrantWalls) {
      const wBotCol = getWallBotCol(w);
      if (
        w.targetSide !== 'back' ||
        w.wallSide !== 'left' ||
        w.stepId === reg.stepId ||
        reg.startCol > w.colTop ||
        reg.startCol < wBotCol - 1 ||
        reg.topYs[0] < w.yBot - 5
      ) {
        continue;
      }
      const maxCheck = Math.min(reg.endCol, w.colTop + 1);
      for (let sc = reg.startCol + 1; sc <= maxCheck; sc++) {
        if (!seamCols?.has(sc)) continue;
        const prevY = reg.bottomYs[sc - 1 - reg.startCol];
        const currY = reg.bottomYs[sc - reg.startCol];
        if (prevY < w.yBot - 50 && currY > prevY + 50) {
          partialOuterBackLeft = { wall: w, splitCol: sc };
          break;
        }
      }
      if (partialOuterBackLeft) break;
    }

    // Detached diagonal ribbon regions resting against upper slice of an underlying re-entrant wall
    const diagOuterFrontLeft = (() => {
      for (const w of allReentrantWalls) {
        const wBotCol = getWallBotCol(w);
        if (
          w.targetSide !== 'front' ||
          w.wallSide !== 'left' ||
          w.stepId === reg.stepId ||
          reg.endCol !== w.colTop ||
          reg.startCol <= wBotCol ||
          reg.bottomYs[0] <= w.yBot + 5
        ) {
          continue;
        }
        const yJoin = findNeighborEdgeY(reg.startCol - 1, 'top', reg.bottomYs[0], reg.topYs[0]);
        if (yJoin !== undefined && yJoin > w.yBot + 5) {
          return { wall: w, yJoin };
        }
      }
      return undefined;
    })();

    const diagOuterFrontRight = (() => {
      for (const w of allReentrantWalls) {
        const wBotCol = getWallBotCol(w);
        if (
          w.targetSide !== 'front' ||
          w.wallSide !== 'right' ||
          w.stepId === reg.stepId ||
          reg.startCol > w.colTop ||
          (reg.startCol < w.colTop && seamCols?.has(w.colTop + 1)) ||
          reg.endCol < w.colTop ||
          reg.endCol >= wBotCol ||
          reg.bottomYs[lastIdx] <= w.yBot + 5
        ) {
          continue;
        }
        const yJoin = findNeighborEdgeY(reg.endCol + 1, 'top', reg.bottomYs[lastIdx], reg.topYs[lastIdx]);
        if (yJoin !== undefined && yJoin > w.yBot + 5) {
          return { wall: w, yJoin };
        }
      }
      return undefined;
    })();

    const diagOuterBackLeft = (() => {
      for (const w of allReentrantWalls) {
        const wBotCol = getWallBotCol(w);
        if (
          w.targetSide !== 'back' ||
          w.wallSide !== 'left' ||
          w.stepId === reg.stepId ||
          reg.endCol !== w.colTop ||
          reg.topYs[lastIdx] >= w.yBot - 5
        ) {
          continue;
        }
        if (reg.startCol <= wBotCol && reg.topYs[0] >= w.yBot - 5 && reg.bottomYs[lastIdx] > w.yTop + 5) {
          return { wall: w, yJoin: w.yBot };
        }
        if (reg.startCol > wBotCol && reg.topYs[0] < w.yBot - 5) {
          const yJoin = findNeighborEdgeY(reg.startCol - 1, 'bottom', reg.bottomYs[0], reg.topYs[0]);
          if (yJoin !== undefined && yJoin < w.yBot - 5) {
            return { wall: w, yJoin };
          }
        }
      }
      return undefined;
    })();

    const diagOuterBackRight = (() => {
      for (const w of allReentrantWalls) {
        const wBotCol = getWallBotCol(w);
        if (
          w.targetSide !== 'back' ||
          w.wallSide !== 'right' ||
          w.stepId === reg.stepId ||
          reg.startCol !== w.colTop ||
          reg.topYs[0] >= w.yBot - 5
        ) {
          continue;
        }
        if (reg.endCol >= wBotCol && reg.topYs[lastIdx] >= w.yBot - 5 && reg.bottomYs[0] > w.yTop + 5) {
          return { wall: w, yJoin: w.yBot };
        }
        if (reg.endCol < wBotCol && reg.topYs[lastIdx] < w.yBot - 5) {
          const yJoin = findNeighborEdgeY(reg.endCol + 1, 'bottom', reg.bottomYs[lastIdx], reg.topYs[lastIdx]);
          if (yJoin !== undefined && yJoin < w.yBot - 5) {
            return { wall: w, yJoin };
          }
        }
      }
      return undefined;
    })();

    // Connected outer climbing / inner overhang walls
    const reentrantOuterFrontLeft =
      partialOuterFrontLeft || diagOuterFrontLeft || allReentrantWalls.length === 0
        ? undefined
        : findPreferredWallInList(
            allReentrantWalls,
            (w) =>
              w.targetSide === 'front' &&
              w.wallSide === 'left' &&
              w.stepId !== reg.stepId &&
              reg.startCol <= w.colTop &&
              reg.endCol > w.colTop &&
              reg.bottomYs[w.colTop - reg.startCol] <= w.yBot + 5 &&
              reg.topYs[w.colTop - reg.startCol] > w.yBot + 5 &&
              reg.topYs[w.colTop + 1 - reg.startCol] < w.yTop - 5 &&
              (w.colTop === reg.startCol ||
                reg.topYs[w.colTop - reg.startCol] - reg.topYs[w.colTop - 1 - reg.startCol] > 50) &&
              reg.startCol * dx <= Math.max(w.xTop, w.xBot) + 1 &&
              reg.startCol * dx >= Math.min(w.xTop, w.xBot) - dx - 1
          );
    const reentrantOuterFrontLeftStartCol = reentrantOuterFrontLeft
      ? Math.max(
          reg.startCol,
          Math.min(
            reentrantOuterFrontLeft.colTop,
            Math.floor((Math.min(reentrantOuterFrontLeft.xTop, reentrantOuterFrontLeft.xBot) + 1e-6) / dx)
          )
        )
      : -1;

    const reentrantInnerFrontRightOverhang =
      !standaloneFrontRightInner && reg.stepId
        ? frontRightByColTop.get(reg.startCol)?.find(
            (w) =>
              w.stepId === reg.stepId &&
              Boolean(w.isReentrant) &&
              w.colBot > w.colTop &&
              reg.endCol > w.colBot &&
              reg.bottomYs[w.colBot + 1 - reg.startCol] >= w.yTop - 5 &&
              (!w.isDepositionWall || reg.bottomYs[w.colBot - reg.startCol] < w.yTop - 5) &&
              Math.min(reg.topYs[0], Math.max(w.yTop, w.yBot)) -
                Math.max(reg.bottomYs[0], Math.min(w.yTop, w.yBot)) >
                5
          )
        : undefined;

    const reentrantInnerBackRightOverhang =
      !standaloneBackRightInner && reg.stepId
        ? backRightByColTop.get(reg.startCol)?.find(
            (w) =>
              w.stepId === reg.stepId &&
              Boolean(w.isReentrant) &&
              w.colBot > w.colTop &&
              reg.endCol > w.colBot &&
              reg.topYs[w.colBot + 1 - reg.startCol] <= w.yTop + 5 &&
              (!w.isDepositionWall || reg.topYs[w.colBot - reg.startCol] > w.yTop + 5) &&
              Math.min(reg.topYs[0], Math.max(w.yTop, w.yBot)) -
                Math.max(reg.bottomYs[0], Math.min(w.yTop, w.yBot)) >
                5
          )
        : undefined;

    const reentrantOuterBackLeft =
      partialOuterBackLeft || diagOuterBackLeft || allReentrantWalls.length === 0
        ? undefined
        : findPreferredWallInList(
            allReentrantWalls,
            (w) =>
              w.targetSide === 'back' &&
              w.wallSide === 'left' &&
              w.stepId !== reg.stepId &&
              reg.startCol <= w.colTop &&
              reg.endCol > w.colTop &&
              reg.topYs[w.colTop - reg.startCol] >= w.yBot - 5 &&
              reg.bottomYs[w.colTop - reg.startCol] < w.yBot - 5 &&
              reg.bottomYs[w.colTop + 1 - reg.startCol] > w.yTop + 5 &&
              (w.colTop === reg.startCol ||
                reg.bottomYs[w.colTop - 1 - reg.startCol] - reg.bottomYs[w.colTop - reg.startCol] > 50) &&
              reg.startCol * dx <= Math.max(w.xTop, w.xBot) + 1 &&
              reg.startCol * dx >= Math.min(w.xTop, w.xBot) - dx - 1
          );
    const reentrantOuterBackLeftEndCol = reentrantOuterBackLeft
      ? Math.max(
          reg.startCol,
          Math.min(
            reentrantOuterBackLeft.colTop,
            Math.floor((Math.min(reentrantOuterBackLeft.xTop, reentrantOuterBackLeft.xBot) + 1e-6) / dx)
          )
        )
      : -1;

    // Left boundary edge (x = reg.startCol * dx): goes bottom -> top
    const xStart = reg.startCol * dx;
    const xEnd = (reg.endCol + 1) * dx;
    const leftEdgeWall =
      standaloneFrontLeftInner ||
      standaloneFrontRightInner ||
      standaloneBackLeftInner ||
      standaloneBackRightInner ||
      wedgeFrontLeft ||
      wedgeBackLeft ||
      wedgeBackRight ||
      partialOuterFrontLeft ||
      partialOuterBackLeft ||
      diagOuterFrontLeft ||
      diagOuterFrontRight ||
      diagOuterBackLeft ||
      diagOuterBackRight
        ? undefined
        : findPreferredWall(
            (w) => {
              if (w.wallSide !== 'right' || !canWallShapeRegion(w, reg)) return false;
              const isEtchedReentrant = Boolean(w.isReentrant) && !w.isDepositionWall;
              if (w.isReentrant && w.stepId !== reg.stepId && !isEtchedReentrant) return false;
              const matchesColTop =
                w.colTop === reg.startCol ||
                (isEtchedReentrant &&
                  reg.startCol === w.colTop + 1 &&
                  Math.abs(reg.startCol * dx - w.xTop) < dx + 1e-4);
              const matchesPartialPos =
                !w.isReentrant &&
                ((w.targetSide === 'front' &&
                  reg.startCol > w.colBot &&
                  reg.endCol >= w.colTop &&
                  reg.topYs[w.colTop - reg.startCol] > w.yBot + 5 &&
                  reg.bottomYs[0] < w.yTop - 5) ||
                  (w.targetSide === 'back' &&
                    reg.startCol > w.colBot &&
                    reg.endCol >= w.colTop &&
                    reg.bottomYs[w.colTop - reg.startCol] < w.yBot - 5 &&
                    reg.topYs[0] > w.yTop + 5));
              if (!matchesColTop && !matchesPartialPos) return false;
              if (isEtchedReentrant) {
                const cFootCheck = Math.min(
                  reg.endCol,
                  Math.max(reg.startCol, Math.ceil(w.xBot / dx - 0.5 + 1e-6))
                );
                const footLocal = cFootCheck - reg.startCol;
                return w.targetSide === 'front'
                  ? reg.topYs[0] > w.yBot + 5 && reg.bottomYs[footLocal] < w.yTop - 5
                  : reg.bottomYs[0] < w.yBot - 5 && reg.topYs[footLocal] > w.yTop + 5;
              }
              return (
                Math.min(reg.topYs[0], Math.max(w.yTop, w.yBot)) -
                  Math.max(reg.bottomYs[0], Math.min(w.yTop, w.yBot)) >
                5
              );
            },
            reg.stepId
          );

    let leftTopTrimX = -Infinity;
    let leftBottomTrimX = -Infinity;
    let topStartIdx = 0;
    let stopBotAtCol = 0;
    let skipBottomLoop = false;

    if (standaloneFrontLeftInner) {
      // Seam edge sits cleanly at xStart from w.yBot up to topYs[0]
      pts.push({ x: xStart, y: standaloneFrontLeftInner.yBot });
      pts.push({ x: xStart, y: reg.topYs[0] });
    } else if (standaloneFrontRightInner) {
      const w = standaloneFrontRightInner;
      pts.push({ x: xEnd, y: w.yBot });
      pts.push({ x: w.xBot, y: w.yBot });
      pts.push(...sampleScallopWallPoints(w, w.yBot, w.yTop, true));
      pts.push({ x: xStart, y: reg.topYs[0] });
      skipBottomLoop = true;
    } else if (standaloneBackLeftInner) {
      const w = standaloneBackLeftInner;
      pts.push({ x: xStart, y: reg.bottomYs[0] });
      pts.push({ x: xStart, y: w.yBot });
      pts.push({ x: w.xBot, y: w.yBot });
      pts.push(...sampleScallopWallPoints(w, w.yBot, w.yTop, true));
      pts.push({ x: w.xTop, y: w.yTop });
      topStartIdx = reg.topYs.length;
    } else if (standaloneBackRightInner) {
      const w = standaloneBackRightInner;
      pts.push({ x: xStart, y: reg.bottomYs[0] });
      pts.push({ x: xStart, y: w.yTop });
      pts.push(...sampleScallopWallPoints(w, w.yTop, w.yBot, true));
      pts.push({ x: xEnd, y: w.yBot });
      topStartIdx = reg.topYs.length;
    } else if (wedgeFrontLeft) {
      pts.push({ x: wedgeFrontLeft.xBot, y: reg.bottomYs[0] });
      leftBottomTrimX = wedgeFrontLeft.xBot;
    } else if (wedgeBackLeft) {
      pts.push({ x: wedgeBackLeft.xBot, y: reg.topYs[0] });
    } else if (wedgeBackRight) {
      pts.push({ x: xStart, y: wedgeBackRight.yTop });
      pts.push({ x: xStart, y: reg.topYs[0] });
    } else if (partialOuterFrontLeft) {
      pts.push({ x: partialOuterFrontLeft.wall.xBot, y: reg.bottomYs[0] });
      leftBottomTrimX = partialOuterFrontLeft.wall.xBot;
    } else if (partialOuterBackLeft) {
      pts.push({ x: partialOuterBackLeft.wall.xBot, y: reg.topYs[0] });
    } else if (diagOuterFrontLeft) {
      pts.push({ x: xStart, y: reg.bottomYs[0] });
      pts.push({ x: xStart, y: diagOuterFrontLeft.yJoin });
    } else if (diagOuterFrontRight) {
      const w = diagOuterFrontRight.wall;
      pts.push({ x: xStart, y: reg.bottomYs[0] });
      if (reg.startCol === w.colTop) {
        pts.push({ x: w.xTop, y: w.yTop });
      } else {
        pts.push({ x: xStart, y: reg.topYs[0] });
      }
    } else if (diagOuterBackLeft) {
      const { wall: w, yJoin } = diagOuterBackLeft;
      if (yJoin === w.yBot) {
        pts.push({ x: w.xBot, y: reg.topYs[0] });
      } else {
        pts.push({ x: xStart, y: yJoin });
        pts.push({ x: xStart, y: reg.topYs[0] });
      }
    } else if (diagOuterBackRight) {
      const w = diagOuterBackRight.wall;
      pts.push({ x: w.xTop, y: w.yTop });
      pts.push({ x: xStart, y: reg.topYs[0] });
    } else if (reentrantOuterFrontLeft && reentrantOuterFrontLeftStartCol === reg.startCol) {
      pts.push({ x: reentrantOuterFrontLeft.xBot, y: reg.bottomYs[0] });
      leftBottomTrimX = reentrantOuterFrontLeft.xBot;
    } else if (reentrantOuterBackLeft && reentrantOuterBackLeftEndCol === reg.startCol) {
      pts.push({ x: reentrantOuterBackLeft.xBot, y: reg.topYs[0] });
    } else if (reentrantInnerFrontRightOverhang) {
      const w = reentrantInnerFrontRightOverhang;
      const anchorX = (w.colBot + 1) * dx;
      const resumeLocal = w.colBot + 1 - reg.startCol;
      const yA = Math.max(w.yBot, reg.bottomYs[resumeLocal]);
      const yB = Math.min(w.yTop, reg.topYs[0]);
      const wallPts = sampleScallopWallPoints(w, yA, yB, true);
      if (yA <= w.yBot + 0.5) {
        pts.push({ x: anchorX, y: w.yBot });
        pts.push(...wallPts);
        leftBottomTrimX = -Infinity;
      } else {
        pts.push(...wallPts);
        leftBottomTrimX = wallPts.length > 0 ? wallPts[0].x : evalWallXAtY(w, yA);
      }
      if (yB < reg.topYs[0] - 0.5) {
        pts.push({ x: xStart, y: reg.topYs[0] });
      } else {
        leftTopTrimX = wallPts.length > 0 ? wallPts[wallPts.length - 1].x : evalWallXAtY(w, reg.topYs[0]);
      }
      stopBotAtCol = resumeLocal;
    } else if (reentrantInnerBackRightOverhang) {
      const w = reentrantInnerBackRightOverhang;
      const anchorX = (w.colBot + 1) * dx;
      const resumeLocal = w.colBot + 1 - reg.startCol;
      const yStartWall = Math.max(w.yTop, reg.bottomYs[0]);
      const yEndWall = Math.min(w.yBot, reg.topYs[resumeLocal]);
      if (yStartWall > reg.bottomYs[0] + 0.5) {
        pts.push({ x: xStart, y: reg.bottomYs[0] });
      }
      pts.push(...sampleScallopWallPoints(w, yStartWall, yEndWall, true));
      if (yEndWall >= w.yBot - 0.5) {
        pts.push({ x: anchorX, y: w.yBot });
      }
      pts.push({ x: anchorX, y: reg.topYs[resumeLocal] });
      topStartIdx = resumeLocal;
      leftTopTrimX = anchorX;
    } else if (leftEdgeWall) {
      const spansPartialRightWall =
        leftEdgeWall.colTop > reg.startCol && leftEdgeWall.colBot < reg.startCol;
      const topLocalIdx = Math.max(0, leftEdgeWall.colTop - reg.startCol);

      if (leftEdgeWall.isReentrant && !leftEdgeWall.isDepositionWall) {
        const w = leftEdgeWall;
        const cFootProbe = Math.min(
          reg.endCol,
          Math.max(reg.startCol, Math.ceil(w.xBot / dx - 0.5 + 1e-6))
        );
        const probeLocal = cFootProbe - reg.startCol;
        if (w.targetSide === 'front') {
          const yA = Math.max(w.yBot, reg.bottomYs[probeLocal]);
          const yB = Math.min(w.yTop, reg.topYs[0]);
          const xWallBot = evalWallXAtY(w, yA);
          const wallPts = sampleScallopWallPoints(w, yA, yB, true);
          const xWallPtsBot = wallPts.length > 0 ? wallPts[0].x : xWallBot;
          if (yA > reg.bottomYs[probeLocal] + 0.5) {
            pts.push({ x: xWallPtsBot, y: reg.bottomYs[probeLocal] });
          }
          pts.push(...wallPts);
          leftBottomTrimX = xWallPtsBot;
          if (yB < reg.topYs[0] - 0.5) {
            pts.push({ x: xStart, y: reg.topYs[0] });
          } else {
            leftTopTrimX =
              wallPts.length > 0 ? wallPts[wallPts.length - 1].x : evalWallXAtY(w, yB);
          }
          const cResume = Math.max(
            reg.startCol,
            Math.ceil(xWallBot / dx - 0.5 + 1e-6)
          );
          stopBotAtCol = Math.min(lastIdx + 1, Math.max(0, cResume - reg.startCol));
        } else {
          const yA = Math.max(w.yTop, reg.bottomYs[0]);
          const yB = Math.min(w.yBot, reg.topYs[probeLocal]);
          if (yA > reg.bottomYs[0] + 0.5) {
            pts.push({ x: xStart, y: reg.bottomYs[0] });
          }
          const wallPts = sampleScallopWallPoints(w, yA, yB, true);
          pts.push(...wallPts);
          leftBottomTrimX =
            wallPts.length > 0 ? wallPts[0].x : evalWallXAtY(w, yA);
          const xWallTop =
            wallPts.length > 0 ? wallPts[wallPts.length - 1].x : evalWallXAtY(w, yB);
          const cResume = Math.max(
            reg.startCol,
            Math.ceil(evalWallXAtY(w, yB) / dx - 0.5 + 1e-6)
          );
          const resumeLocal = Math.min(lastIdx + 1, Math.max(0, cResume - reg.startCol));
          if (resumeLocal <= lastIdx && yB < reg.topYs[resumeLocal] - 0.5) {
            pts.push({ x: xWallTop, y: reg.topYs[resumeLocal] });
          }
          topStartIdx = resumeLocal;
          leftTopTrimX = xWallTop;
        }
      } else if (leftEdgeWall.targetSide === 'front' && spansPartialRightWall) {
        const yA = Math.max(leftEdgeWall.yBot, reg.bottomYs[0]);
        const yB = Math.min(leftEdgeWall.yTop, reg.topYs[topLocalIdx]);
        const xWallBot = evalWallXAtY(leftEdgeWall, yA);
        if (yA > reg.bottomYs[0] + 0.5) {
          pts.push({ x: xWallBot, y: reg.bottomYs[0] });
        }
        const wallPts = sampleScallopWallPoints(leftEdgeWall, yA, yB, true);
        pts.push(...wallPts);
        leftBottomTrimX = wallPts.length > 0 ? wallPts[0].x : xWallBot;
        leftTopTrimX = wallPts.length > 0 ? wallPts[wallPts.length - 1].x : evalWallXAtY(leftEdgeWall, yB);
        topStartIdx = topLocalIdx;
      } else if (
        leftEdgeWall.targetSide === 'back' &&
        (spansPartialRightWall ||
          (reg.startCol === leftEdgeWall.colTop && reg.startCol > leftEdgeWall.colBot))
      ) {
        const yEnd = Math.min(leftEdgeWall.yBot, reg.topYs[0]);
        if (yEnd < reg.topYs[0] - 0.5) {
          pts.push({ x: xStart, y: yEnd });
          pts.push({ x: xStart, y: reg.topYs[0] });
        } else {
          const xEndTop = evalWallXAtY(leftEdgeWall, reg.topYs[0]);
          pts.push({ x: xEndTop, y: reg.topYs[0] });
          leftTopTrimX = xEndTop;
        }
      } else {
        const yMinWall = Math.min(leftEdgeWall.yTop, leftEdgeWall.yBot);
        const yMaxWall = Math.max(leftEdgeWall.yTop, leftEdgeWall.yBot);
        const yA = Math.max(reg.bottomYs[0], yMinWall);
        const yB = Math.min(reg.topYs[0], yMaxWall);
        if (yA > reg.bottomYs[0] + 0.5) {
          pts.push({ x: xStart, y: reg.bottomYs[0] });
        }
        const wallPts = sampleScallopWallPoints(leftEdgeWall, yA, yB, true);
        pts.push(...wallPts);
        leftBottomTrimX =
          yA <= reg.bottomYs[0] + 0.5 && wallPts.length > 0
            ? wallPts[0].x
            : evalWallXAtY(leftEdgeWall, yA);
        leftTopTrimX =
          wallPts.length > 0
            ? wallPts[wallPts.length - 1].x
            : evalWallXAtY(leftEdgeWall, yB);
        if (yB < reg.topYs[0] - 0.5) {
          pts.push({ x: xStart, y: reg.topYs[0] });
          leftTopTrimX = -Infinity;
        }
      }
    } else {
      pts.push({ x: xStart, y: reg.bottomYs[0] });
      pts.push({ x: xStart, y: reg.topYs[0] });
    }

    // Check right boundary edge early
    const rightEdgeWall =
      standaloneFrontLeftInner ||
      standaloneFrontRightInner ||
      standaloneBackLeftInner ||
      standaloneBackRightInner ||
      wedgeFrontLeft ||
      wedgeBackLeft ||
      wedgeBackRight ||
      partialOuterFrontRight ||
      partialOuterBackRight ||
      diagOuterFrontLeft ||
      diagOuterFrontRight ||
      diagOuterBackLeft ||
      diagOuterBackRight
        ? undefined
        : findPreferredWall(
            (w) => {
              if (w.wallSide !== 'left' || !canWallShapeRegion(w, reg)) return false;
              const isEtchedReentrant = Boolean(w.isReentrant) && !w.isDepositionWall;
              if (w.isReentrant && w.stepId !== reg.stepId && !isEtchedReentrant) return false;
              const matchesColTop =
                w.colTop === reg.endCol ||
                (isEtchedReentrant &&
                  reg.endCol === w.colTop - 1 &&
                  Math.abs(w.xTop - (reg.endCol + 1) * dx) < dx + 1e-4);
              if (!matchesColTop) return false;
              if (isEtchedReentrant) {
                const cFootCheck = Math.max(
                  reg.startCol,
                  Math.min(reg.endCol, Math.floor(w.xBot / dx - 0.5 - 1e-6))
                );
                const footLocal = cFootCheck - reg.startCol;
                return w.targetSide === 'front'
                  ? reg.topYs[lastIdx] > w.yBot + 5 && reg.bottomYs[footLocal] < w.yTop - 5
                  : reg.bottomYs[lastIdx] < w.yBot - 5 && reg.topYs[footLocal] > w.yTop + 5;
              }
              return (
                Math.min(reg.topYs[lastIdx], Math.max(w.yTop, w.yBot)) -
                  Math.max(reg.bottomYs[lastIdx], Math.min(w.yTop, w.yBot)) >
                5
              );
            },
            reg.stepId
          );

    const etchedBackLeftReentrantJoinCol =
      rightEdgeWall &&
      rightEdgeWall.targetSide === 'back' &&
      rightEdgeWall.isReentrant &&
      !rightEdgeWall.isDepositionWall
        ? (() => {
            const w = rightEdgeWall;
            const cFootProbe = Math.max(
              reg.startCol,
              Math.min(reg.endCol, Math.floor(w.xBot / dx - 0.5 - 1e-6))
            );
            const yB = Math.min(w.yBot, reg.topYs[cFootProbe - reg.startCol]);
            const cResume = Math.min(
              reg.endCol,
              Math.floor(evalWallXAtY(w, yB) / dx - 0.5 - 1e-6)
            );
            return cResume < reg.endCol ? Math.max(reg.startCol, cResume + 1) : -1;
          })()
        : -1;

    const reentrantOuterFrontRight =
      partialOuterFrontRight || diagOuterFrontRight || allReentrantWalls.length === 0
        ? undefined
        : findPreferredWallInList(
            allReentrantWalls,
            (w) =>
              w.targetSide === 'front' &&
              w.wallSide === 'right' &&
              w.stepId !== reg.stepId &&
              reg.startCol < w.colTop &&
              reg.endCol >= w.colTop &&
              reg.bottomYs[w.colTop - reg.startCol] <= w.yBot + 5 &&
              reg.topYs[w.colTop - reg.startCol] > w.yBot + 5 &&
              reg.topYs[w.colTop - 1 - reg.startCol] < w.yTop - 5 &&
              (w.colTop === reg.endCol ||
                reg.topYs[w.colTop - reg.startCol] - reg.topYs[w.colTop + 1 - reg.startCol] > 50) &&
              (reg.endCol + 1) * dx >= Math.min(w.xTop, w.xBot) - 1 &&
              (reg.endCol + 1) * dx <= Math.max(w.xTop, w.xBot) + dx + 1
          );

    const findBackLeftInnerDropCol = (w: ScallopWall): number => {
      for (const dc of [w.colBot, w.colBot + 1]) {
        if (dc <= reg.startCol || dc >= reg.endCol) continue;
        const local = dc - reg.startCol;
        if (reg.topYs[local - 1] <= w.yTop + 5 && reg.topYs[local] >= w.yBot - 5) {
          return dc;
        }
      }
      return -1;
    };

    const reentrantInnerBackLeftOverhang =
      !standaloneBackLeftInner && reg.stepId
        ? backLeftByColTop.get(reg.endCol)?.find(
            (w) =>
              w.stepId === reg.stepId &&
              Boolean(w.isReentrant) &&
              w.colBot < w.colTop &&
              reg.startCol < w.colBot &&
              (!w.isDepositionWall || reg.topYs[w.colBot - reg.startCol] > w.yTop + 5) &&
              findBackLeftInnerDropCol(w) !== -1 &&
              Math.min(reg.topYs[lastIdx], Math.max(w.yTop, w.yBot)) -
                Math.max(reg.bottomYs[lastIdx], Math.min(w.yTop, w.yBot)) >
                5
          )
        : undefined;
    const reentrantInnerBackLeftDropCol = reentrantInnerBackLeftOverhang
      ? findBackLeftInnerDropCol(reentrantInnerBackLeftOverhang)
      : -1;

    // Top surface left to right
    let minTopXAllowed = leftTopTrimX;
    let handledRightEdgeByWall = false;
    let botStartTrimMaxX = Infinity;
    for (let i = topStartIdx; i < reg.topYs.length; i++) {
      const colIdx = reg.startCol + i;

      // Front left outer wedge (standalone reg under re-entrant wall): trace w up-right to (xEnd, w.yTop)
      if (wedgeFrontLeft && i === 0) {
        pts.push(...sampleScallopWallPoints(wedgeFrontLeft, wedgeFrontLeft.yBot, wedgeFrontLeft.yTop, true));
        pts.push({ x: wedgeFrontLeft.xTop, y: reg.bottomYs[lastIdx] });
        handledRightEdgeByWall = true;
        break;
      }

      // Partial outer front-left re-entrant climb (thin film split before reaching w.colTop)
      if (partialOuterFrontLeft && i === 0) {
        const { wall: w, splitCol } = partialOuterFrontLeft;
        const yStart = Math.max(w.yBot, reg.bottomYs[0]);
        const yJoin = Math.min(w.yTop, reg.topYs[splitCol - 1 - reg.startCol]);
        pts.push(...sampleScallopWallPoints(w, yStart, yJoin, true));
        pts.push({ x: splitCol * dx, y: yJoin });
        pts.push({ x: splitCol * dx, y: reg.topYs[splitCol - reg.startCol] });
        minTopXAllowed = -Infinity;
        i = splitCol - reg.startCol - 1;
        continue;
      }

      // Partial outer front-right re-entrant drop (thin film split before reaching w.colBot)
      if (partialOuterFrontRight && colIdx === partialOuterFrontRight.splitCol) {
        const { wall: w, splitCol } = partialOuterFrontRight;
        const yJoin = Math.min(w.yTop, reg.topYs[i]);
        const yEnd = Math.max(w.yBot, reg.bottomYs[lastIdx]);
        pts.push({ x: splitCol * dx, y: reg.topYs[i - 1] });
        pts.push({ x: splitCol * dx, y: yJoin });
        pts.push(...sampleScallopWallPoints(w, yJoin, yEnd, true));
        if (yEnd > reg.bottomYs[lastIdx] + 0.5) {
          pts.push({ x: w.xBot, y: reg.bottomYs[lastIdx] });
        } else {
          botStartTrimMaxX = w.xBot;
        }
        handledRightEdgeByWall = true;
        break;
      }

      // Detached diagonal ribbon against upper front-left re-entrant wall
      if (diagOuterFrontLeft && i === 0) {
        const { wall: w, yJoin } = diagOuterFrontLeft;
        pts.push(...sampleScallopWallPoints(w, yJoin, w.yTop, true));
        pts.push({ x: xEnd, y: reg.bottomYs[lastIdx] });
        handledRightEdgeByWall = true;
        break;
      }

      // Detached diagonal ribbon against upper front-right re-entrant wall
      if (diagOuterFrontRight && colIdx === diagOuterFrontRight.wall.colTop) {
        const { wall: w, yJoin } = diagOuterFrontRight;
        if (reg.startCol < w.colTop) {
          pts.push({ x: w.xTop, y: w.yTop });
        }
        pts.push(...sampleScallopWallPoints(w, w.yTop, yJoin, true));
        pts.push({ x: xEnd, y: yJoin });
        pts.push({ x: xEnd, y: reg.bottomYs[lastIdx] });
        handledRightEdgeByWall = true;
        break;
      }

      // Re-entrant outer climbing front left wall (regB under left overhang)
      if (reentrantOuterFrontLeft && colIdx === reentrantOuterFrontLeftStartCol) {
        const w = reentrantOuterFrontLeft;
        const dropLocal = w.colTop + 1 - reg.startCol;
        if (w.yBot > reg.bottomYs[0] + 0.5 || i > 0) {
          pts.push({ x: w.xBot, y: w.yBot });
        }
        pts.push(...sampleScallopWallPoints(w, w.yBot, w.yTop, true));
        pts.push({ x: (w.colTop + 1) * dx, y: reg.topYs[dropLocal] });
        minTopXAllowed = -Infinity;
        i = dropLocal;
        continue;
      }

      // Descending outer re-entrant right wall on top edge (e.g. film going down-right into right wedge)
      if (
        seamCols?.has(colIdx) &&
        i > topStartIdx &&
        reg.topYs[i] < reg.topYs[i - 1] - 50
      ) {
        const descendOuterRight =
          allReentrantWalls.length > 0
            ? findPreferredWallInList(
                allReentrantWalls,
                (w) =>
                  w.targetSide === 'front' &&
                  w.wallSide === 'right' &&
                  w.stepId !== reg.stepId &&
                  Math.floor((w.xTop + 1e-6) / dx) === colIdx &&
                  reg.topYs[i - 1] >= w.yTop - 5 &&
                  reg.topYs[i] < w.yTop - 5 &&
                  reg.bottomYs[lastIdx] <= w.yBot + 5
              )
            : undefined;
        if (descendOuterRight) {
          pts.push({ x: descendOuterRight.xTop, y: descendOuterRight.yTop });
          pts.push(
            ...sampleScallopWallPoints(
              descendOuterRight,
              descendOuterRight.yTop,
              descendOuterRight.yBot,
              true
            )
          );
          if (descendOuterRight.yBot > reg.bottomYs[lastIdx] + 0.5) {
            pts.push({ x: descendOuterRight.xBot, y: reg.bottomYs[lastIdx] });
          }
          botStartTrimMaxX = descendOuterRight.xBot;
          handledRightEdgeByWall = true;
          break;
        }
      }

      // Re-entrant outer dropping front right wall (regB under right overhang)
      if (reentrantOuterFrontRight && colIdx === reentrantOuterFrontRight.colTop - 1) {
        const w = reentrantOuterFrontRight;
        pts.push({ x: (colIdx + 1) * dx, y: reg.topYs[i] });
        pts.push(...sampleScallopWallPoints(w, w.yTop, w.yBot, true));
        if (w.yBot > reg.bottomYs[lastIdx] + 0.5) {
          pts.push({ x: xEnd, y: reg.bottomYs[lastIdx] });
        } else {
          botStartTrimMaxX = w.xBot;
        }
        handledRightEdgeByWall = true;
        break;
      }

      // Backside re-entrant inner left overhang exiting right edge (emit vertical branch seam across dropCol)
      if (
        reentrantInnerBackLeftOverhang &&
        colIdx === reentrantInnerBackLeftDropCol - 1
      ) {
        const w = reentrantInnerBackLeftOverhang;
        const dropCol = reentrantInnerBackLeftDropCol;
        const botLocal = dropCol - reg.startCol;
        pts.push({ x: (colIdx + 1) * dx, y: reg.topYs[i] });
        if (reg.topYs[botLocal] > w.yBot + 5) {
          pts.push({ x: dropCol * dx, y: reg.topYs[botLocal] });
          pts.push({ x: (dropCol + 1) * dx, y: reg.topYs[botLocal] });
        }
        pts.push({ x: (dropCol + 1) * dx, y: w.yBot });
        const yB = Math.max(w.yTop, reg.bottomYs[lastIdx]);
        pts.push(...sampleScallopWallPoints(w, w.yBot, yB, true));
        if (yB > reg.bottomYs[lastIdx] + 0.5) {
          pts.push({ x: xEnd, y: reg.bottomYs[lastIdx] });
        } else {
          botStartTrimMaxX = evalWallXAtY(w, reg.bottomYs[lastIdx]);
        }
        handledRightEdgeByWall = true;
        break;
      }

      // Backside etched re-entrant left overhang exiting right edge
      if (
        rightEdgeWall &&
        etchedBackLeftReentrantJoinCol !== -1 &&
        colIdx === etchedBackLeftReentrantJoinCol
      ) {
        const w = rightEdgeWall;
        const cFootProbe = Math.max(
          reg.startCol,
          Math.min(reg.endCol, Math.floor(w.xBot / dx - 0.5 - 1e-6))
        );
        const yB = Math.min(w.yBot, reg.topYs[cFootProbe - reg.startCol]);
        const yA = Math.max(w.yTop, reg.bottomYs[lastIdx]);
        const wallPts = sampleScallopWallPoints(w, yB, yA, true);
        const xEdgeTop =
          wallPts.length > 0 ? wallPts[0].x : evalWallXAtY(w, yB);
        while (
          pts.length > 2 &&
          pts[pts.length - 1].x >= xEdgeTop - 0.1 &&
          Math.abs(pts[pts.length - 1].y - yB) < 5
        ) {
          pts.pop();
        }
        pts.push(...wallPts);
        const xWallBot =
          wallPts.length > 0 ? wallPts[wallPts.length - 1].x : evalWallXAtY(w, yA);
        if (yA > reg.bottomYs[lastIdx] + 0.5) {
          pts.push({ x: xWallBot, y: reg.bottomYs[lastIdx] });
        }
        botStartTrimMaxX = xWallBot;
        handledRightEdgeByWall = true;
        break;
      }

      // Check for frontside left trench wall starting at colTop
      const frontLeftWall = findPreferredWallInList(
        frontLeftByColTop.get(colIdx),
        (w) =>
          canWallShapeRegion(w, reg) &&
          (!w.isReentrant || (w.colBot >= w.colTop && (w.stepId === reg.stepId || reg.endCol > w.colBot))) &&
          reg.topYs[i] > w.yBot + 5 &&
          reg.bottomYs[i] < w.yTop - 5,
        reg.stepId
      );
      if (frontLeftWall) {
        const yStart = Math.min(frontLeftWall.yTop, reg.topYs[i]);
        if (reg.endCol >= frontLeftWall.colBot) {
          let botLocalIdx = frontLeftWall.colBot - reg.startCol;
          if (
            !frontLeftWall.isReentrant &&
            botLocalIdx + 1 < reg.topYs.length &&
            reg.topYs[botLocalIdx] > frontLeftWall.yBot + 5 &&
            reg.topYs[botLocalIdx + 1] <= frontLeftWall.yBot + 5
          ) {
            botLocalIdx++;
          }
          const yEnd = Math.max(frontLeftWall.yBot, reg.topYs[botLocalIdx]);
          if (yStart - yEnd > 5) {
            const xWallStart = evalWallXAtY(frontLeftWall, yStart);
            const xCol = (colIdx + 0.5) * dx;
            let emittedSmoothCorner = false;
            if (
              frontLeftWall.isDepositionWall &&
              !frontLeftWall.isReentrant &&
              frontLeftWall.cornerRx &&
              frontLeftWall.cornerRx > 2 &&
              frontLeftWall.cornerBaseX !== undefined &&
              yStart >= frontLeftWall.yTop - 1
            ) {
              const xCorner = frontLeftWall.cornerBaseX;
              while (
                pts.length > 1 &&
                pts[pts.length - 1].x > xCorner + 0.1 &&
                pts[pts.length - 1].y >= yStart - 0.5
              ) {
                pts.pop();
              }
              const lastPt = pts[pts.length - 1];
              if (
                lastPt &&
                lastPt.x <= xCorner + 0.1 &&
                xCorner > minTopXAllowed + 0.1 &&
                lastPt.y > yStart + 2 &&
                lastPt.y - yStart <= frontLeftWall.cornerRx * 3
              ) {
                const yShoulder = lastPt.y;
                pts.push({ x: xCorner, y: yShoulder });
                for (let s = 1; s <= 5; s++) {
                  const theta = (s / 6) * (Math.PI / 2);
                  pts.push({
                    x: xCorner + (xWallStart - xCorner) * Math.sin(theta),
                    y: yStart + (yShoulder - yStart) * Math.cos(theta),
                  });
                }
                emittedSmoothCorner = true;
              }
            }
            if (!emittedSmoothCorner) {
              while (
                pts.length > 2 &&
                pts[pts.length - 1].x >= xWallStart - 0.1 &&
                Math.abs(pts[pts.length - 1].y - yStart) < 5
              ) {
                pts.pop();
              }
              if (
                xCol > minTopXAllowed + 0.1 &&
                xCol < xWallStart - 0.1 &&
                reg.topYs[i] > yStart + 0.5
              ) {
                pts.push({ x: xCol, y: reg.topYs[i] });
              }
            }
            const wallPts = sampleScallopWallPoints(frontLeftWall, yStart, yEnd, true);
            if (wallPts.length > 0) {
              pts.push(...wallPts);
              if (reg.topYs[botLocalIdx] < frontLeftWall.yBot - 1) {
                pts.push({ x: frontLeftWall.xBot, y: reg.topYs[botLocalIdx] });
              }
              minTopXAllowed = wallPts[wallPts.length - 1].x;
              i = Math.max(i, botLocalIdx - 1);
              continue;
            }
          }
        } else {
          const yEnd = Math.max(frontLeftWall.yBot, reg.bottomYs[lastIdx]);
          if (yStart - yEnd > 5) {
            const xWallStart = evalWallXAtY(frontLeftWall, yStart);
            while (
              pts.length > 2 &&
              pts[pts.length - 1].x >= xWallStart - 0.1 &&
              Math.abs(pts[pts.length - 1].y - yStart) < 5
            ) {
              pts.pop();
            }
            const xCol = (colIdx + 0.5) * dx;
            if (
              xCol > minTopXAllowed + 0.1 &&
              xCol < xWallStart - 0.1 &&
              reg.topYs[i] > yStart + 0.5
            ) {
              pts.push({ x: xCol, y: reg.topYs[i] });
            }
            const wallPts = sampleScallopWallPoints(frontLeftWall, yStart, yEnd, true);
            if (wallPts.length > 0) {
              pts.push(...wallPts);
              const xWallEnd = wallPts[wallPts.length - 1].x;
              if (yEnd > reg.bottomYs[lastIdx] + 0.5) {
                pts.push({ x: xWallEnd, y: reg.bottomYs[lastIdx] });
              }
              botStartTrimMaxX = xWallEnd;
              handledRightEdgeByWall = true;
              break;
            }
          }
        }
      }

      // Check for frontside right trench wall starting at colBot
      const frontRightWall = findPreferredWallInList(
        frontRightByColBot.get(colIdx),
        (w) =>
          canWallShapeRegion(w, reg) &&
          (!w.isReentrant || (w.colBot <= w.colTop && (w.stepId === reg.stepId || reg.startCol < w.colTop))) &&
          reg.endCol >= w.colTop &&
          reg.topYs[w.colTop - reg.startCol] > w.yBot + 5 &&
          reg.bottomYs[w.colTop - reg.startCol] < w.yTop - 5,
        reg.stepId
      );
      if (frontRightWall) {
        const topLocalIdx = frontRightWall.colTop - reg.startCol;
        const yStart = Math.max(frontRightWall.yBot, reg.topYs[i]);
        const yEnd = Math.min(frontRightWall.yTop, reg.topYs[topLocalIdx]);
        if (yEnd - yStart > 5) {
          const wallPts = sampleScallopWallPoints(frontRightWall, yStart, yEnd, true);
          if (wallPts.length > 0) {
            pts.push(...wallPts);
            const xWallEnd = wallPts[wallPts.length - 1].x;
            let emittedSmoothCorner = false;
            if (
              frontRightWall.isDepositionWall &&
              !frontRightWall.isReentrant &&
              frontRightWall.cornerRx &&
              frontRightWall.cornerRx > 2 &&
              frontRightWall.cornerBaseX !== undefined &&
              yEnd >= frontRightWall.yTop - 1
            ) {
              const xCorner = frontRightWall.cornerBaseX;
              const cAfter = Math.max(
                topLocalIdx,
                Math.ceil(xCorner / dx - 0.5 - 1e-6) - reg.startCol
              );
              if (cAfter >= 0 && cAfter < reg.topYs.length) {
                const yShoulder = reg.topYs[cAfter];
                if (
                  yShoulder > yEnd + 2 &&
                  yShoulder - yEnd <= frontRightWall.cornerRx * 3
                ) {
                  for (let s = 1; s <= 5; s++) {
                    const theta = (s / 6) * (Math.PI / 2);
                    pts.push({
                      x: xCorner - (xCorner - xWallEnd) * Math.cos(theta),
                      y: yEnd + (yShoulder - yEnd) * Math.sin(theta),
                    });
                  }
                  pts.push({ x: xCorner, y: yShoulder });
                  minTopXAllowed = xCorner;
                  i = Math.max(i, cAfter - 1);
                  emittedSmoothCorner = true;
                }
              }
            }
            if (!emittedSmoothCorner) {
              minTopXAllowed = evalWallXAtY(frontRightWall, yEnd);
              i = Math.max(i, topLocalIdx - 1);
            }
            continue;
          }
        }
      }

      // Hug underlying backside scalloped / tapered / vertical / re-entrant trench walls on film top edge
      const underlyingBackLeft = findLatestUnderlyingWallInList(
        backLeftByColTop.get(colIdx),
        (w) =>
          canWallUnderlieRegion(w, reg) &&
          (!w.isReentrant || w.colBot >= w.colTop) &&
          reg.endCol >= w.colBot &&
          reg.topYs[i] <= w.yTop + 5 &&
          reg.topYs[w.colBot - reg.startCol] >= w.yBot - 5 &&
          (!w.isReentrant || !hasSeparateWedgeRegion(w, reg))
      );
      if (underlyingBackLeft) {
        const botLocalIdx = underlyingBackLeft.colBot - reg.startCol;
        const yStart = Math.max(underlyingBackLeft.yTop, reg.topYs[i]);
        const yEnd = Math.min(underlyingBackLeft.yBot, reg.topYs[botLocalIdx]);
        if (yEnd - yStart > 5) {
          const xWallStart = evalWallXAtY(underlyingBackLeft, yStart);
          while (
            pts.length > 2 &&
            pts[pts.length - 1].x >= xWallStart - 0.1 &&
            Math.abs(pts[pts.length - 1].y - yStart) < 5
          ) {
            pts.pop();
          }
          const wallPts = sampleScallopWallPoints(underlyingBackLeft, yStart, yEnd, true);
          if (wallPts.length > 0) {
            pts.push(...wallPts);
            minTopXAllowed = wallPts[wallPts.length - 1].x;
            i = Math.max(i, botLocalIdx - 1);
            continue;
          }
        }
      }

      const underlyingBackRight = findLatestUnderlyingWallInList(
        backRightByColBot.get(colIdx),
        (w) =>
          canWallUnderlieRegion(w, reg) &&
          (!w.isReentrant || w.colBot <= w.colTop) &&
          reg.startCol <= w.colTop &&
          reg.topYs[w.colTop - reg.startCol] <= w.yTop + 5 &&
          reg.topYs[i] >= w.yBot - 5 &&
          (!w.isReentrant || !hasSeparateWedgeRegion(w, reg))
      );
      if (underlyingBackRight) {
        const topLocalIdx = underlyingBackRight.colTop - reg.startCol;
        const yStart = Math.min(underlyingBackRight.yBot, reg.topYs[i]);
        const yEnd = Math.max(underlyingBackRight.yTop, reg.topYs[topLocalIdx]);
        if (yStart - yEnd > 5) {
          const wallPts = sampleScallopWallPoints(underlyingBackRight, yStart, yEnd, true);
          if (wallPts.length > 0) {
            pts.push(...wallPts);
            minTopXAllowed = evalWallXAtY(underlyingBackRight, yEnd);
            i = Math.max(i, topLocalIdx - 1);
            continue;
          }
        }
      }

      const x = (colIdx + 0.5) * dx;
      if (x <= minTopXAllowed + 0.1) continue;
      minTopXAllowed = -Infinity;
      pts.push({ x, y: reg.topYs[i] });
      if (i + 1 < reg.topYs.length) {
        const dyNext = reg.topYs[i + 1] - reg.topYs[i];
        const dyPrev = i > topStartIdx ? reg.topYs[i] - reg.topYs[i - 1] : 0;
        const dyAfter = i + 2 < reg.topYs.length ? reg.topYs[i + 2] - reg.topYs[i + 1] : 0;
        const seamLo = Math.min(reg.bottomYs[i], reg.bottomYs[i + 1]);
        const seamHi = Math.max(reg.topYs[i], reg.topYs[i + 1]);
        const isSeamStep =
          seamCols?.has(colIdx + 1) &&
          Math.abs(dyNext) > 15 &&
          hasTouchingSeamAt(reg, colIdx + 1, seamLo, seamHi);
        const isMouthCliff =
          mouthCols.has(colIdx + 1) &&
          Math.abs(dyNext) > 250 &&
          ((i > topStartIdx &&
            (Math.sign(dyPrev) !== Math.sign(dyNext) ||
              Math.abs(dyNext) > 2 * Math.abs(dyPrev) + 50)) ||
            (i + 2 < reg.topYs.length &&
              (Math.sign(dyAfter) !== Math.sign(dyNext) ||
                Math.abs(dyNext) > 2 * Math.abs(dyAfter) + 50)));
        const sameDirCurve =
          dyPrev * dyNext > 0 && Math.abs(dyPrev) > Math.max(2, 0.04 * Math.abs(dyNext));
        const isIsolatedVerticalCliff =
          !sameDirCurve &&
          Math.abs(dyNext) > Math.max(50, 2.5 * dx) &&
          Math.abs(dyPrev) < 0.1 * Math.abs(dyNext) &&
          Math.abs(dyAfter) < 0.08 * Math.abs(dyNext);
        if (isSeamStep || isMouthCliff || isIsolatedVerticalCliff) {
          const xCliff = (colIdx + 1) * dx;
          pts.push({ x: xCliff, y: reg.topYs[i] });
          pts.push({ x: xCliff, y: reg.topYs[i + 1] });
        }
      }
    }

    // Right boundary edge (x = (reg.endCol + 1) * dx): goes top -> bottom
    let rightBottomTrimX = botStartTrimMaxX;
    let botStartIdx = lastIdx;
    if (handledRightEdgeByWall) {
      // Right edge already traced seamlessly via wall exit
    } else if (standaloneFrontLeftInner) {
      const w = standaloneFrontLeftInner;
      pts.push({ x: xEnd, y: w.yTop });
      pts.push(...sampleScallopWallPoints(w, w.yTop, w.yBot, true));
      pts.push({ x: xStart, y: w.yBot });
      skipBottomLoop = true;
    } else if (standaloneFrontRightInner) {
      pts.push({ x: xEnd, y: standaloneFrontRightInner.yBot });
    } else if (standaloneBackLeftInner) {
      pts.push({ x: xEnd, y: reg.bottomYs[lastIdx] });
    } else if (standaloneBackRightInner) {
      pts.push({ x: xEnd, y: reg.bottomYs[lastIdx] });
    } else if (wedgeBackLeft) {
      pts.push({ x: wedgeBackLeft.xTop, y: wedgeBackLeft.yTop });
      pts.push(...sampleScallopWallPoints(wedgeBackLeft, wedgeBackLeft.yTop, wedgeBackLeft.yBot, true));
      skipBottomLoop = true;
    } else if (wedgeBackRight) {
      pts.push({ x: wedgeBackRight.xBot, y: wedgeBackRight.yBot });
      pts.push(...sampleScallopWallPoints(wedgeBackRight, wedgeBackRight.yBot, wedgeBackRight.yTop, true));
      skipBottomLoop = true;
    } else if (partialOuterBackRight) {
      pts.push({ x: partialOuterBackRight.wall.xBot, y: reg.topYs[lastIdx] });
    } else if (diagOuterBackLeft) {
      const { wall: w, yJoin } = diagOuterBackLeft;
      pts.push({ x: w.xTop, y: w.yTop });
      pts.push(...sampleScallopWallPoints(w, w.yTop, yJoin, true));
      if (yJoin !== w.yBot) {
        pts.push({ x: xStart, y: yJoin });
      }
      skipBottomLoop = true;
    } else if (diagOuterBackRight) {
      const { wall: w, yJoin } = diagOuterBackRight;
      if (yJoin !== w.yBot) {
        pts.push({ x: xEnd, y: yJoin });
      } else {
        pts.push({ x: w.xBot, y: reg.topYs[lastIdx] });
      }
      pts.push(...sampleScallopWallPoints(w, yJoin, w.yTop, true));
      skipBottomLoop = true;
    } else if (
      rightEdgeWall &&
      rightEdgeWall.targetSide === 'front' &&
      rightEdgeWall.isReentrant &&
      rightEdgeWall.colBot < rightEdgeWall.colTop &&
      reg.startCol < rightEdgeWall.colBot &&
      reg.bottomYs[rightEdgeWall.colBot - 1 - reg.startCol] >= rightEdgeWall.yTop - 5 &&
      (!rightEdgeWall.isDepositionWall ||
        reg.bottomYs[rightEdgeWall.colBot - reg.startCol] < rightEdgeWall.yTop - 5)
    ) {
      // Frontside re-entrant inner left overhang bottom-right edge (regA)
      const w = rightEdgeWall;
      const yA = Math.min(reg.topYs[lastIdx], w.yTop);
      const resumeLocal = w.colBot - 1 - reg.startCol;
      const yB = Math.max(w.yBot, reg.bottomYs[resumeLocal]);
      if (yA < reg.topYs[lastIdx] - 0.5) {
        pts.push({ x: xEnd, y: reg.topYs[lastIdx] });
      }
      const wallPts = sampleScallopWallPoints(w, yA, yB, true);
      pts.push(...wallPts);
      if (yB <= w.yBot + 0.5) {
        pts.push({ x: w.colBot * dx, y: w.yBot });
        pts.push({ x: w.colBot * dx, y: reg.bottomYs[resumeLocal] });
        rightBottomTrimX = Infinity;
      } else {
        rightBottomTrimX =
          wallPts.length > 0 ? wallPts[wallPts.length - 1].x : evalWallXAtY(w, yB);
      }
      botStartIdx = resumeLocal;
    } else if (
      rightEdgeWall &&
      rightEdgeWall.targetSide === 'front' &&
      rightEdgeWall.isReentrant &&
      !rightEdgeWall.isDepositionWall
    ) {
      const w = rightEdgeWall;
      const cFootProbe = Math.max(
        reg.startCol,
        Math.min(reg.endCol, Math.floor(w.xBot / dx - 0.5 - 1e-6))
      );
      const probeLocal = cFootProbe - reg.startCol;
      const yA = Math.min(reg.topYs[lastIdx], w.yTop);
      const yB = Math.max(w.yBot, reg.bottomYs[probeLocal]);
      const wallPts = sampleScallopWallPoints(w, yA, yB, true);
      const xEdgeTop =
        wallPts.length > 0 ? wallPts[0].x : evalWallXAtY(w, yA);
      while (
        pts.length > 2 &&
        pts[pts.length - 1].x >= xEdgeTop - 0.1 &&
        Math.abs(pts[pts.length - 1].y - yA) < 5
      ) {
        pts.pop();
      }
      if (yA < reg.topYs[lastIdx] - 0.5) {
        pts.push({ x: xEnd, y: reg.topYs[lastIdx] });
      }
      pts.push(...wallPts);
      const xWallBot =
        wallPts.length > 0 ? wallPts[wallPts.length - 1].x : evalWallXAtY(w, yB);
      const cResume = Math.min(
        reg.endCol,
        Math.floor(evalWallXAtY(w, yB) / dx - 0.5 - 1e-6)
      );
      const resumeLocal = cResume - reg.startCol;
      if (resumeLocal >= 0) {
        if (yB > reg.bottomYs[resumeLocal] + 0.5) {
          pts.push({ x: xWallBot, y: reg.bottomYs[resumeLocal] });
        }
        rightBottomTrimX = xWallBot;
        botStartIdx = resumeLocal;
      } else {
        if (yB > reg.bottomYs[0] + 0.5) {
          pts.push({ x: xWallBot, y: reg.bottomYs[0] });
        }
        skipBottomLoop = true;
      }
    } else if (rightEdgeWall) {
      const yMinWall = Math.min(rightEdgeWall.yTop, rightEdgeWall.yBot);
      const yMaxWall = Math.max(rightEdgeWall.yTop, rightEdgeWall.yBot);
      const yA = Math.min(reg.topYs[lastIdx], yMaxWall);
      const yB = Math.max(reg.bottomYs[lastIdx], yMinWall);
      const wallPts = sampleScallopWallPoints(rightEdgeWall, yA, yB, true);
      const xEdgeTop =
        wallPts.length > 0 ? wallPts[0].x : evalWallXAtY(rightEdgeWall, yA);
      while (
        pts.length > 2 &&
        pts[pts.length - 1].x >= xEdgeTop - 0.1 &&
        Math.abs(pts[pts.length - 1].y - yA) < 5
      ) {
        pts.pop();
      }
      if (yA < reg.topYs[lastIdx] - 0.5) {
        pts.push({ x: xEnd, y: reg.topYs[lastIdx] });
      }
      pts.push(...wallPts);
      rightBottomTrimX =
        wallPts.length > 0
          ? wallPts[wallPts.length - 1].x
          : evalWallXAtY(rightEdgeWall, yB);
      if (yB > reg.bottomYs[lastIdx] + 0.5) {
        pts.push({ x: xEnd, y: reg.bottomYs[lastIdx] });
        rightBottomTrimX = Infinity;
      }
    } else {
      const partialBackLeftRightEdge = findPreferredWall(
        (w) =>
          w.targetSide === 'back' &&
          w.wallSide === 'left' &&
          (!w.isReentrant || w.stepId === reg.stepId) &&
          reg.endCol < w.colBot &&
          reg.startCol <= w.colTop &&
          reg.bottomYs[w.colTop - reg.startCol] < w.yBot - 5 &&
          reg.topYs[lastIdx] > w.yTop + 5,
        reg.stepId
      );
      if (partialBackLeftRightEdge) {
        const yB = Math.min(partialBackLeftRightEdge.yBot, reg.topYs[lastIdx]);
        const xWallTop = evalWallXAtY(partialBackLeftRightEdge, yB);
        while (
          pts.length > 2 &&
          pts[pts.length - 1].x >= xWallTop - 0.1 &&
          Math.abs(pts[pts.length - 1].y - yB) < 5
        ) {
          pts.pop();
        }
        if (yB < reg.topYs[lastIdx] - 0.5) {
          pts.push({ x: xEnd, y: reg.topYs[lastIdx] });
        }
        const yBotClip = Math.max(
          partialBackLeftRightEdge.yTop,
          reg.bottomYs[partialBackLeftRightEdge.colTop - reg.startCol]
        );
        pts.push(
          ...sampleScallopWallPoints(
            partialBackLeftRightEdge,
            yB,
            yBotClip,
            true
          )
        );
        rightBottomTrimX = evalWallXAtY(partialBackLeftRightEdge, yBotClip);
        botStartIdx = partialBackLeftRightEdge.colTop - reg.startCol;
      } else {
        pts.push({ x: xEnd, y: reg.topYs[lastIdx] });
        pts.push({ x: xEnd, y: reg.bottomYs[lastIdx] });
      }
    }

    const reentrantOuterBackRight =
      partialOuterBackRight || diagOuterBackRight || allReentrantWalls.length === 0
        ? undefined
        : findPreferredWallInList(
            allReentrantWalls,
            (w) =>
              w.targetSide === 'back' &&
              w.wallSide === 'right' &&
              w.stepId !== reg.stepId &&
              reg.startCol < w.colTop &&
              reg.endCol >= w.colTop &&
              reg.topYs[w.colTop - reg.startCol] >= w.yBot - 5 &&
              reg.bottomYs[w.colTop - reg.startCol] < w.yBot - 5 &&
              reg.bottomYs[w.colTop - 1 - reg.startCol] > w.yTop + 5 &&
              (w.colTop === reg.endCol ||
                reg.bottomYs[w.colTop + 1 - reg.startCol] - reg.bottomYs[w.colTop - reg.startCol] > 50) &&
              (reg.endCol + 1) * dx >= Math.min(w.xTop, w.xBot) - 1 &&
              (reg.endCol + 1) * dx <= Math.max(w.xTop, w.xBot) + dx + 1
          );
    const reentrantOuterBackRightStartCol = reentrantOuterBackRight
      ? Math.min(
          reg.endCol,
          Math.max(
            reentrantOuterBackRight.colTop,
            Math.floor((Math.max(reentrantOuterBackRight.xTop, reentrantOuterBackRight.xBot) - 1e-6) / dx)
          )
        )
      : -1;

    // Bottom surface right to left
    let maxBotXAllowed = rightBottomTrimX;
    for (let i = skipBottomLoop ? -1 : botStartIdx; i >= stopBotAtCol; i--) {
      const colIdx = reg.startCol + i;

      if (partialOuterBackRight && i === lastIdx) {
        const { wall: w, splitCol } = partialOuterBackRight;
        const yStart = Math.min(w.yBot, reg.topYs[lastIdx]);
        const yJoin = Math.max(w.yTop, reg.bottomYs[splitCol - reg.startCol]);
        pts.push(...sampleScallopWallPoints(w, yStart, yJoin, true));
        pts.push({ x: splitCol * dx, y: yJoin });
        pts.push({ x: splitCol * dx, y: reg.bottomYs[splitCol - 1 - reg.startCol] });
        maxBotXAllowed = Infinity;
        i = splitCol - reg.startCol;
        continue;
      }

      if (partialOuterBackLeft && colIdx === partialOuterBackLeft.splitCol - 1) {
        const { wall: w, splitCol } = partialOuterBackLeft;
        const yJoin = Math.max(w.yTop, reg.bottomYs[i]);
        const yEnd = Math.min(w.yBot, reg.topYs[0]);
        pts.push({ x: splitCol * dx, y: reg.bottomYs[i + 1] });
        pts.push({ x: splitCol * dx, y: yJoin });
        pts.push(...sampleScallopWallPoints(w, yJoin, yEnd, true));
        break;
      }

      if (reentrantOuterBackRight && colIdx === reentrantOuterBackRightStartCol) {
        const w = reentrantOuterBackRight;
        const dropLocal = w.colTop - 1 - reg.startCol;
        if (i === lastIdx) {
          pts.pop();
        }
        pts.push({ x: w.xBot, y: w.yBot });
        pts.push(...sampleScallopWallPoints(w, w.yBot, w.yTop, true));
        pts.push({ x: w.colTop * dx, y: reg.bottomYs[dropLocal] });
        maxBotXAllowed = Infinity;
        i = dropLocal;
        continue;
      }

      if (reentrantOuterBackLeft && colIdx === reentrantOuterBackLeft.colTop + 1) {
        const w = reentrantOuterBackLeft;
        pts.push({ x: colIdx * dx, y: reg.bottomYs[i] });
        pts.push(...sampleScallopWallPoints(w, w.yTop, w.yBot, true));
        break;
      }

      // Backside right trench wall (iterating right-to-left: meets colTop first, goes up to colBot)
      const backRightWall = findPreferredWallInList(
        backRightByColTop.get(colIdx),
        (w) =>
          canWallShapeRegion(w, reg) &&
          (!w.isReentrant || (w.colBot <= w.colTop && (w.stepId === reg.stepId || reg.startCol < w.colBot))) &&
          reg.topYs[i] > w.yTop + 5 &&
          reg.bottomYs[i] < w.yBot - 5,
        reg.stepId
      );
      if (backRightWall) {
        const yStart = Math.max(backRightWall.yTop, reg.bottomYs[i]);
        if (reg.startCol <= backRightWall.colBot) {
          let botLocalIdx = backRightWall.colBot - reg.startCol;
          if (
            !backRightWall.isReentrant &&
            botLocalIdx - 1 >= 0 &&
            reg.bottomYs[botLocalIdx] < backRightWall.yBot - 5 &&
            reg.bottomYs[botLocalIdx - 1] >= backRightWall.yBot - 5
          ) {
            botLocalIdx--;
          }
          const yEnd = Math.min(backRightWall.yBot, reg.bottomYs[botLocalIdx]);
          if (yEnd - yStart > 5) {
            const xWallStart = evalWallXAtY(backRightWall, yStart);
            const xCol = (colIdx + 0.5) * dx;
            let emittedSmoothCorner = false;
            if (
              backRightWall.isDepositionWall &&
              !backRightWall.isReentrant &&
              backRightWall.cornerRx &&
              backRightWall.cornerRx > 2 &&
              backRightWall.cornerBaseX !== undefined &&
              yStart <= backRightWall.yTop + 1
            ) {
              const xCorner = backRightWall.cornerBaseX;
              while (
                pts.length > 1 &&
                pts[pts.length - 1].x < xCorner - 0.1 &&
                pts[pts.length - 1].y <= yStart + 0.5
              ) {
                pts.pop();
              }
              const lastPt = pts[pts.length - 1];
              if (
                lastPt &&
                lastPt.x >= xCorner - 0.1 &&
                xCorner < maxBotXAllowed - 0.1 &&
                lastPt.y < yStart - 2 &&
                yStart - lastPt.y <= backRightWall.cornerRx * 3
              ) {
                const yShoulder = lastPt.y;
                pts.push({ x: xCorner, y: yShoulder });
                for (let s = 1; s <= 5; s++) {
                  const theta = (s / 6) * (Math.PI / 2);
                  pts.push({
                    x: xCorner - (xCorner - xWallStart) * Math.sin(theta),
                    y: yStart - (yStart - yShoulder) * Math.cos(theta),
                  });
                }
                emittedSmoothCorner = true;
              }
            }
            if (!emittedSmoothCorner) {
              while (
                pts.length > 2 &&
                pts[pts.length - 1].x <= xWallStart + 0.1 &&
                Math.abs(pts[pts.length - 1].y - yStart) < 5
              ) {
                pts.pop();
              }
              if (
                xCol < maxBotXAllowed - 0.1 &&
                xCol > xWallStart + 0.1 &&
                reg.bottomYs[i] < yStart - 0.5
              ) {
                pts.push({ x: xCol, y: reg.bottomYs[i] });
              }
            }
            const wallPts = sampleScallopWallPoints(backRightWall, yStart, yEnd, true);
            if (wallPts.length > 0) {
              pts.push(...wallPts);
              if (reg.bottomYs[botLocalIdx] > backRightWall.yBot + 1) {
                pts.push({ x: backRightWall.xBot, y: reg.bottomYs[botLocalIdx] });
              }
              maxBotXAllowed = wallPts[wallPts.length - 1].x;
              i = Math.min(i, botLocalIdx + 1);
              continue;
            }
          }
        } else {
          const yEnd = Math.min(backRightWall.yBot, reg.topYs[0]);
          if (yEnd - yStart > 5) {
            const xWallStart = evalWallXAtY(backRightWall, yStart);
            while (
              pts.length > 2 &&
              pts[pts.length - 1].x <= xWallStart + 0.1 &&
              Math.abs(pts[pts.length - 1].y - yStart) < 5
            ) {
              pts.pop();
            }
            const xCol = (colIdx + 0.5) * dx;
            if (
              xCol < maxBotXAllowed - 0.1 &&
              xCol > xWallStart + 0.1 &&
              reg.bottomYs[i] < yStart - 0.5
            ) {
              pts.push({ x: xCol, y: reg.bottomYs[i] });
            }
            const wallPts = sampleScallopWallPoints(backRightWall, yStart, yEnd, true);
            if (wallPts.length > 0) {
              pts.push(...wallPts);
              if (yEnd < reg.topYs[0] - 0.5) {
                pts.push({ x: xStart, y: yEnd });
              }
              break;
            }
          }
        }
      }

      // Backside left trench wall (iterating right-to-left: meets colBot first, goes down to colTop)
      const backLeftWall = findPreferredWallInList(
        backLeftByColBot.get(colIdx),
        (w) =>
          canWallShapeRegion(w, reg) &&
          (!w.isReentrant || (w.colBot >= w.colTop && (w.stepId === reg.stepId || reg.endCol > w.colBot))) &&
          reg.startCol <= w.colTop &&
          reg.bottomYs[i] > w.yTop + 5,
        reg.stepId
      );
      if (backLeftWall) {
        const topLocalIdx = backLeftWall.colTop - reg.startCol;
        const yStart = Math.min(backLeftWall.yBot, reg.bottomYs[i]);
        const yEnd = Math.max(backLeftWall.yTop, reg.bottomYs[topLocalIdx]);
        if (yStart - yEnd > 5) {
          const wallPts = sampleScallopWallPoints(backLeftWall, yStart, yEnd, true);
          if (wallPts.length > 0) {
            pts.push(...wallPts);
            const xWallEnd = wallPts[wallPts.length - 1].x;
            let emittedSmoothCorner = false;
            if (
              backLeftWall.isDepositionWall &&
              !backLeftWall.isReentrant &&
              backLeftWall.cornerRx &&
              backLeftWall.cornerRx > 2 &&
              backLeftWall.cornerBaseX !== undefined &&
              yEnd <= backLeftWall.yTop + 1
            ) {
              const xCorner = backLeftWall.cornerBaseX;
              const cAfter = Math.min(
                topLocalIdx,
                Math.floor(xCorner / dx - 0.5 + 1e-6) - reg.startCol
              );
              if (cAfter >= stopBotAtCol && cAfter >= 0 && cAfter < reg.bottomYs.length) {
                const yShoulder = reg.bottomYs[cAfter];
                if (
                  yShoulder < yEnd - 2 &&
                  yEnd - yShoulder <= backLeftWall.cornerRx * 3
                ) {
                  for (let s = 1; s <= 5; s++) {
                    const theta = (s / 6) * (Math.PI / 2);
                    pts.push({
                      x: xCorner + (xWallEnd - xCorner) * Math.cos(theta),
                      y: yEnd - (yEnd - yShoulder) * Math.sin(theta),
                    });
                  }
                  pts.push({ x: xCorner, y: yShoulder });
                  maxBotXAllowed = xCorner;
                  i = Math.min(i, cAfter + 1);
                  emittedSmoothCorner = true;
                }
              }
            }
            if (!emittedSmoothCorner) {
              maxBotXAllowed = evalWallXAtY(backLeftWall, yEnd);
              i = Math.min(i, topLocalIdx + 1);
            }
            continue;
          }
        }
      }

      // Hug underlying frontside scalloped, tapered, vertical, or re-entrant trench walls cleanly
      const underlyingFrontLeft = findLatestUnderlyingWallInList(
        frontLeftByColBot.get(colIdx),
        (w) =>
          canWallUnderlieRegion(w, reg) &&
          (!w.isReentrant || w.colBot >= w.colTop) &&
          reg.startCol <= w.colTop &&
          reg.bottomYs[w.colTop - reg.startCol] >= w.yTop - 5 &&
          reg.bottomYs[i] <= w.yBot + 5 &&
          (!w.isReentrant || !hasSeparateWedgeRegion(w, reg))
      );
      if (underlyingFrontLeft) {
        const topLocalIdx = underlyingFrontLeft.colTop - reg.startCol;
        const yStart = Math.max(underlyingFrontLeft.yBot, reg.bottomYs[i]);
        const yEnd = Math.min(underlyingFrontLeft.yTop, reg.bottomYs[topLocalIdx]);
        if (yEnd - yStart > 5) {
          const xWallStart = evalWallXAtY(underlyingFrontLeft, yStart);
          while (
            pts.length > 2 &&
            pts[pts.length - 1].x <= xWallStart + 0.1 &&
            Math.abs(pts[pts.length - 1].y - yStart) < 5
          ) {
            pts.pop();
          }
          const wallPts = sampleScallopWallPoints(underlyingFrontLeft, yStart, yEnd, true);
          if (wallPts.length > 0) {
            pts.push(...wallPts);
            maxBotXAllowed = evalWallXAtY(underlyingFrontLeft, yEnd);
            i = Math.min(i, topLocalIdx + 1);
            continue;
          }
        }
      }

      const underlyingFrontRight = findLatestUnderlyingWallInList(
        frontRightByColTop.get(colIdx),
        (w) =>
          canWallUnderlieRegion(w, reg) &&
          (!w.isReentrant || w.colBot <= w.colTop) &&
          reg.startCol <= w.colBot &&
          reg.bottomYs[i] >= w.yTop - 5 &&
          reg.bottomYs[w.colBot - reg.startCol] <= w.yBot + 5 &&
          (!w.isReentrant || !hasSeparateWedgeRegion(w, reg))
      );
      if (underlyingFrontRight) {
        const botLocalIdx = underlyingFrontRight.colBot - reg.startCol;
        const yStart = Math.min(underlyingFrontRight.yTop, reg.bottomYs[i]);
        const yEnd = Math.max(underlyingFrontRight.yBot, reg.bottomYs[botLocalIdx]);
        if (yStart - yEnd > 5) {
          const xWallStart = evalWallXAtY(underlyingFrontRight, yStart);
          while (
            pts.length > 2 &&
            pts[pts.length - 1].x <= xWallStart + 0.1 &&
            Math.abs(pts[pts.length - 1].y - yStart) < 5
          ) {
            pts.pop();
          }
          const wallPts = sampleScallopWallPoints(underlyingFrontRight, yStart, yEnd, true);
          if (wallPts.length > 0) {
            pts.push(...wallPts);
            maxBotXAllowed = wallPts[wallPts.length - 1].x;
            i = Math.min(i, botLocalIdx + 1);
            continue;
          }
        }
      }

      const x = (colIdx + 0.5) * dx;
      if (x >= maxBotXAllowed - 0.1) continue;
      if (leftBottomTrimX > -Infinity && x <= leftBottomTrimX + 0.1) continue;
      maxBotXAllowed = Infinity;
      pts.push({ x, y: reg.bottomYs[i] });
      if (i > stopBotAtCol) {
        const dyPrev = reg.bottomYs[i - 1] - reg.bottomYs[i];
        const dyRight = i < botStartIdx ? reg.bottomYs[i] - reg.bottomYs[i + 1] : 0;
        const dyLeft = i - 2 >= stopBotAtCol ? reg.bottomYs[i - 2] - reg.bottomYs[i - 1] : 0;
        const seamLo = Math.min(reg.bottomYs[i], reg.bottomYs[i - 1]);
        const seamHi = Math.max(reg.topYs[i], reg.topYs[i - 1]);
        const isSeamStep =
          seamCols?.has(colIdx) &&
          Math.abs(dyPrev) > 15 &&
          hasTouchingSeamAt(reg, colIdx, seamLo, seamHi);
        const isMouthCliff =
          mouthCols.has(colIdx) &&
          Math.abs(dyPrev) > 250 &&
          ((i < botStartIdx &&
            (Math.sign(dyRight) !== Math.sign(dyPrev) ||
              Math.abs(dyPrev) > 2 * Math.abs(dyRight) + 50)) ||
            (i - 2 >= stopBotAtCol &&
              (Math.sign(dyLeft) !== Math.sign(dyPrev) ||
                Math.abs(dyPrev) > 2 * Math.abs(dyLeft) + 50)));
        const sameDirCurve =
          dyRight * dyPrev > 0 && Math.abs(dyRight) > Math.max(2, 0.04 * Math.abs(dyPrev));
        const isIsolatedVerticalCliff =
          !sameDirCurve &&
          Math.abs(dyPrev) > Math.max(50, 2.5 * dx) &&
          Math.abs(dyRight) < 0.1 * Math.abs(dyPrev) &&
          Math.abs(dyLeft) < 0.08 * Math.abs(dyPrev);
        if (isSeamStep || isMouthCliff || isIsolatedVerticalCliff) {
          const xCliff = colIdx * dx;
          if (
            xCliff < maxBotXAllowed - 0.1 &&
            (leftBottomTrimX === -Infinity || xCliff > leftBottomTrimX + 0.1)
          ) {
            pts.push({ x: xCliff, y: reg.bottomYs[i] });
            pts.push({ x: xCliff, y: reg.bottomYs[i - 1] });
          }
        }
      }

      if (stopBotAtCol > 0 && i === stopBotAtCol && reentrantInnerFrontRightOverhang) {
        const w = reentrantInnerFrontRightOverhang;
        if (w.yBot >= reg.bottomYs[stopBotAtCol] - 0.5) {
          pts.push({ x: (w.colBot + 1) * dx, y: w.yBot });
        }
        break;
      }
    }

    if (pts.length < 3) continue;

    const cleanedPts = cleanLoopPoints(pts);
    if (cleanedPts.length < 3) continue;

    polygons.push(
      finalizeRenderedPolygon(`poly_${idCounter}`, reg.materialId, reg.stepId, cleanedPts, reg.annealTag)
    );
  }

  return stitchSameStepPolygons(polygons);
}

function cleanLoopPoints(pts: { x: number; y: number }[]): { x: number; y: number }[] {
  const deduped: { x: number; y: number }[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const prev = deduped[deduped.length - 1];
    if (!prev || Math.abs(prev.x - p.x) > 0.05 || Math.abs(prev.y - p.y) > 0.05) {
      deduped.push({ x: p.x, y: p.y });
    }
  }
  while (deduped.length > 2) {
    const first = deduped[0];
    const last = deduped[deduped.length - 1];
    if (Math.abs(first.x - last.x) <= 0.05 && Math.abs(first.y - last.y) <= 0.05) {
      deduped.pop();
    } else {
      break;
    }
  }

  const n = deduped.length;
  if (n < 4) return deduped;

  // O(N) doubly-linked ring pass removes spike folds and H/V collinear intermediates
  const prev = new Int32Array(n);
  const next = new Int32Array(n);
  const alive = new Uint8Array(n);
  const inStack = new Uint8Array(n);
  const stack: number[] = new Array(n);

  for (let i = 0; i < n; i++) {
    prev[i] = i === 0 ? n - 1 : i - 1;
    next[i] = i === n - 1 ? 0 : i + 1;
    alive[i] = 1;
    inStack[i] = 1;
    stack[n - 1 - i] = i;
  }

  let remaining = n;
  while (stack.length > 0 && remaining >= 4) {
    const b = stack.pop()!;
    inStack[b] = 0;
    if (!alive[b]) continue;
    const a = prev[b];
    const c = next[b];
    const pa = deduped[a];
    const pb = deduped[b];
    const pc = deduped[c];
    const redundant =
      (Math.abs(pa.x - pc.x) <= 0.05 && Math.abs(pa.y - pc.y) <= 0.05) ||
      (Math.abs(pa.x - pb.x) <= 0.05 && Math.abs(pb.x - pc.x) <= 0.05) ||
      (Math.abs(pa.y - pb.y) <= 0.05 && Math.abs(pb.y - pc.y) <= 0.05);
    if (redundant) {
      alive[b] = 0;
      next[a] = c;
      prev[c] = a;
      remaining--;
      if (!inStack[c]) {
        inStack[c] = 1;
        stack.push(c);
      }
      if (!inStack[a]) {
        inStack[a] = 1;
        stack.push(a);
      }
    }
  }

  const out: { x: number; y: number }[] = new Array(remaining);
  let head = 0;
  while (head < n && !alive[head]) head++;
  let cur = head;
  for (let k = 0; k < remaining; k++) {
    out[k] = deduped[cur];
    cur = next[cur];
  }
  return out;
}

function finalizeRenderedPolygon(
  id: string,
  materialId: string,
  stepId: string | undefined,
  pts: { x: number; y: number }[],
  annealTag?: AnnealStateTag
): RenderedPolygon {
  let path = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    path += ` L ${pts[i].x.toFixed(1)} ${pts[i].y.toFixed(1)}`;
  }
  path += ' Z';

  let yMin = Infinity;
  let yMax = -Infinity;
  let xMin = Infinity;
  let xMax = -Infinity;

  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.y < yMin) yMin = p.y;
    if (p.y > yMax) yMax = p.y;
    if (p.x < xMin) xMin = p.x;
    if (p.x > xMax) xMax = p.x;
  }

  return {
    id,
    materialId,
    stepId,
    points: pts,
    pathData: path,
    yMin,
    yMax,
    xMin,
    xMax,
    ...(annealTag ? { annealTag } : {}),
  };
}

function stitchSameStepPolygons(polygons: RenderedPolygon[]): RenderedPolygon[] {
  const result = [...polygons];

  let mergedAny = true;
  while (mergedAny) {
    mergedAny = false;
    for (let i = 0; i < result.length && !mergedAny; i++) {
      const pA = result[i];
      if (!pA.stepId) continue;
      for (let j = i + 1; j < result.length && !mergedAny; j++) {
        const pB = result[j];
        if (
          pA.materialId !== pB.materialId ||
          pA.stepId !== pB.stepId ||
          (pA.annealTag?.label ?? '') !== (pB.annealTag?.label ?? '') ||
          (pA.annealTag?.convertedFromMaterialId ?? '') !==
            (pB.annealTag?.convertedFromMaterialId ?? '')
        ) continue;
        if (pA.xMax < pB.xMin - 1 || pB.xMax < pA.xMin - 1) continue;
        if (pA.yMax < pB.yMin - 1 || pB.yMax < pA.yMin - 1) continue;

        const ptsA = pA.points;
        const ptsB = pB.points;
        const nA = ptsA.length;
        const nB = ptsB.length;
        const seams: {
          idxA: number;
          idxB: number;
          x: number;
          yLo: number;
          yHi: number;
        }[] = [];

        for (let ia = 0; ia < nA; ia++) {
          const a0 = ptsA[ia];
          const a1 = ptsA[(ia + 1) % nA];
          if (Math.abs(a0.x - a1.x) > 0.35) continue;
          const dyA = a1.y - a0.y;
          if (Math.abs(dyA) <= 2) continue;

          for (let ib = 0; ib < nB; ib++) {
            const b0 = ptsB[ib];
            const b1 = ptsB[(ib + 1) % nB];
            if (Math.abs(b0.x - b1.x) > 0.35) continue;
            if (Math.abs(a0.x - b0.x) > 0.5) continue;
            const dyB = b1.y - b0.y;
            if (Math.abs(dyB) <= 2 || dyA * dyB >= 0) continue;

            const yLo = Math.max(Math.min(a0.y, a1.y), Math.min(b0.y, b1.y));
            const yHi = Math.min(Math.max(a0.y, a1.y), Math.max(b0.y, b1.y));
            if (yHi - yLo > 2) {
              seams.push({ idxA: ia, idxB: ib, x: 0.5 * (a0.x + b0.x), yLo, yHi });
            }
          }
        }

        // Stitch only along a single shared vertical branch edge so closed keyhole rings remain valid
        if (seams.length === 1) {
          const s = seams[0];
          const a0 = ptsA[s.idxA];
          const a1 = ptsA[(s.idxA + 1) % nA];
          const b0 = ptsB[s.idxB];
          const b1 = ptsB[(s.idxB + 1) % nB];
          const aAsc = a1.y > a0.y;
          const yStartA = aAsc ? s.yLo : s.yHi;
          const yEndA = aAsc ? s.yHi : s.yLo;

          const spliced: { x: number; y: number }[] = [];
          for (let k = 0; k <= s.idxA; k++) {
            spliced.push(ptsA[k]);
          }
          if (Math.abs(a0.y - yStartA) > 0.2) {
            spliced.push({ x: s.x, y: yStartA });
          }
          if (Math.abs(b1.y - yStartA) > 0.2) {
            spliced.push({ x: s.x, y: yStartA });
          }
          for (let step = 1; step < nB; step++) {
            spliced.push(ptsB[(s.idxB + step) % nB]);
          }
          spliced.push(b0);
          if (Math.abs(b0.y - yEndA) > 0.2) {
            spliced.push({ x: s.x, y: yEndA });
          }
          if (Math.abs(a1.y - yEndA) > 0.2) {
            spliced.push({ x: s.x, y: yEndA });
          }
          for (let k = s.idxA + 1; k < nA; k++) {
            spliced.push(ptsA[k]);
          }

          const cleaned = cleanLoopPoints(spliced);
          if (cleaned.length >= 3) {
            result[i] = finalizeRenderedPolygon(
              pA.id,
              pA.materialId,
              pA.stepId,
              cleaned,
              pA.annealTag
            );
            result.splice(j, 1);
            mergedAny = true;
          }
        }
      }
    }
  }

  return result;
}

// Helpers
function getTopY(col: ColumnProfile): number {
  if (col.segments.length === 0) return 0;
  return col.segments[col.segments.length - 1].yTop;
}

function getBottomY(col: ColumnProfile): number {
  if (col.segments.length === 0) return 0;
  return col.segments[0].yBottom;
}

/**
 * Computes laminated dry-film top/bottom elevation per column:
 * - laminationSag = 0: rigid tenting sheet resting on highest peaks (bridges all cavities flat)
 * - laminationSag > 0: morphological closing + smooth cosine S-curve drape onto wide terraces
 *   and clamped-beam sin² arch bowing across bridged cavities, preserving uniform thickness.
 */
function computeDryFilmProfile(
  columns: ColumnProfile[],
  totalWidth: number,
  targetSide: 'front' | 'back',
  thickness: number,
  laminationSag: number = 0
): { yBottom: Float64Array; yTop: Float64Array } {
  const n = columns.length;
  const yBottom = new Float64Array(n);
  const yTop = new Float64Array(n);
  if (n === 0 || thickness <= 0) return { yBottom, yTop };

  const dx = totalWidth / Math.max(1, n);
  const s = Math.max(0, Math.min(1, laminationSag / 100));

  const heights = new Float64Array(n);
  const hasCol = new Uint8Array(n);
  let maxH = -Infinity;
  for (let i = 0; i < n; i++) {
    if (columns[i].segments.length === 0) continue;
    hasCol[i] = 1;
    const h = targetSide === 'front' ? getTopY(columns[i]) : -getBottomY(columns[i]);
    heights[i] = h;
    if (h > maxH) maxH = h;
  }
  if (maxH === -Infinity) return { yBottom, yTop };

  const env = new Float64Array(n);
  if (s <= 0.005) {
    env.fill(maxH);
  } else {
    // 1. Morphological closing: bridges trenches narrower than 2*bridgeRadius
    const bridgeRadius = Math.max(thickness * 0.6, (1 - s) * totalWidth * 0.42);
    const bridgeCols = Math.max(1, Math.round(bridgeRadius / dx));

    const dilated = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let localMax = -Infinity;
      const start = Math.max(0, i - bridgeCols);
      const end = Math.min(n - 1, i + bridgeCols);
      for (let j = start; j <= end; j++) {
        if (hasCol[j] && heights[j] > localMax) localMax = heights[j];
      }
      dilated[i] = localMax > -Infinity ? localMax : maxH;
    }

    const closed = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let localMin = Infinity;
      const start = Math.max(0, i - bridgeCols);
      const end = Math.min(n - 1, i + bridgeCols);
      for (let j = start; j <= end; j++) {
        if (dilated[j] < localMin) localMin = dilated[j];
      }
      closed[i] = Math.max(heights[i], localMin < Infinity ? localMin : maxH);
    }

    // 2. Smooth cosine S-curve drape across step-downs onto wider lower terraces
    const drapeLength = Math.max(thickness * 1.5, (0.38 - 0.22 * s) * totalWidth);
    const drapeCols = Math.max(2, Math.round(drapeLength / dx));

    for (let i = 0; i < n; i++) {
      const baseH = closed[i];
      let best = baseH;
      const start = Math.max(0, i - drapeCols);
      const end = Math.min(n - 1, i + drapeCols);
      for (let j = start; j <= end; j++) {
        const diff = closed[j] - baseH;
        if (diff <= 0) continue;
        const dist = Math.abs(i - j) * dx;
        if (dist >= drapeLength) continue;
        const w = 0.5 * (1 + Math.cos((Math.PI * dist) / drapeLength));
        const candidate = baseH + diff * w;
        if (candidate > best) best = candidate;
      }
      env[i] = Math.max(heights[i], best);
    }

    // 3. Curved clamped-beam arch sag (sin²(πu)) across bridged cavities bounded on both sides
    const envBeforeSag = new Float64Array(env);
    let idx = 0;
    while (idx < n) {
      if (!hasCol[idx] || envBeforeSag[idx] <= heights[idx] + 1) {
        idx++;
        continue;
      }
      const spanStart = idx;
      while (idx < n && hasCol[idx] && envBeforeSag[idx] > heights[idx] + 1) {
        idx++;
      }
      const spanEnd = idx - 1;
      const boundedLeft = spanStart > 0 && hasCol[spanStart - 1];
      const boundedRight = spanEnd < n - 1 && hasCol[spanEnd + 1];
      if (!boundedLeft || !boundedRight) continue;

      const spanCount = spanEnd - spanStart + 1;
      if (spanCount < 3) continue;

      const leftAnchorY = envBeforeSag[spanStart - 1];
      const rightAnchorY = envBeforeSag[spanEnd + 1];
      let minFloorInSpan = Infinity;
      for (let k = spanStart; k <= spanEnd; k++) {
        if (heights[k] < minFloorInSpan) minFloorInSpan = heights[k];
      }
      // Only bow spans suspended between two raised shoulders (not one-sided step-down ramps)
      if (leftAnchorY <= minFloorInSpan + 5 || rightAnchorY <= minFloorInSpan + 5) {
        continue;
      }

      const spanWidth = spanCount * dx;
      let maxClearance = 0;
      for (let k = spanStart; k <= spanEnd; k++) {
        const t = (k - spanStart + 0.5) / spanCount;
        const lineY = leftAnchorY + (rightAnchorY - leftAnchorY) * t;
        const clear = Math.max(0, Math.min(envBeforeSag[k], lineY) - heights[k]);
        if (clear > maxClearance) maxClearance = clear;
      }
      if (maxClearance <= 1) continue;

      const sagScaleRef = Math.max(thickness * 1.5, totalWidth * 0.25);
      const spanRatio = Math.min(1.4, spanWidth / sagScaleRef);
      const sagFraction = Math.min(1, s * (0.45 + 0.75 * Math.pow(spanRatio, 1.15)));
      const sagDepth = maxClearance * sagFraction;

      for (let k = spanStart; k <= spanEnd; k++) {
        const u = (k - spanStart + 0.5) / spanCount;
        const arch = Math.pow(Math.sin(Math.PI * u), 2);
        const sagged = envBeforeSag[k] - sagDepth * arch;
        env[k] = Math.max(heights[k], sagged);
      }
    }

    // 4. Light C² flexural smoothing on suspended/curved sections while preserving surface contact
    const smoothPasses = Math.max(2, Math.round(4 * s + 2));
    const tmp = new Float64Array(n);
    for (let pass = 0; pass < smoothPasses; pass++) {
      tmp.set(env);
      for (let i = 1; i < n - 1; i++) {
        if (!hasCol[i] || env[i] <= heights[i] + 0.5) continue;
        const blended = 0.25 * env[i - 1] + 0.5 * env[i] + 0.25 * env[i + 1];
        tmp[i] = Math.max(heights[i], blended);
      }
      env.set(tmp);
    }
  }

  for (let i = 0; i < n; i++) {
    if (!hasCol[i]) continue;
    if (targetSide === 'front') {
      yBottom[i] = env[i];
      yTop[i] = env[i] + thickness;
    } else {
      yTop[i] = -env[i];
      yBottom[i] = -env[i] - thickness;
    }
  }

  return { yBottom, yTop };
}

/**
 * 1D Gaussian smooth with symmetric boundary reflection for liquid meniscus leveling.
 */
function gaussianReflectSmooth(
  values: Float64Array,
  hasCol: Uint8Array,
  dx: number,
  sigma: number
): Float64Array {
  const n = values.length;
  const out = new Float64Array(n);
  if (n === 0) return out;

  const radiusCols = Math.max(1, Math.min(n - 1, Math.ceil((2.5 * sigma) / Math.max(1e-5, dx))));
  const invTwoSigmaSq = 1 / Math.max(1e-5, 2 * sigma * sigma);
  const kernel = new Float64Array(radiusCols + 1);
  for (let d = 0; d <= radiusCols; d++) {
    const dist = d * dx;
    kernel[d] = Math.exp(-(dist * dist) * invTwoSigmaSq);
  }

  for (let i = 0; i < n; i++) {
    if (!hasCol[i]) continue;
    let sumW = 0;
    let sumV = 0;
    for (let offset = -radiusCols; offset <= radiusCols; offset++) {
      let j = i + offset;
      if (j < 0) j = -j;
      else if (j >= n) j = 2 * n - 2 - j;
      j = Math.max(0, Math.min(n - 1, j));
      if (!hasCol[j]) continue;
      const w = kernel[Math.abs(offset)];
      sumW += w;
      sumV += w * values[j];
    }
    out[i] = sumW > 0 ? sumV / sumW : values[i];
  }
  return out;
}

/**
 * Computes spin-coated surface elevation per column modeling viscosity vs topography:
 * - Reference height is the dominant flat field (median elevation), so depressions fill flush
 *   at field + thickness while localized bumps do not inflate the film thickness across the wafer.
 * - Single unified continuous model across planarization 0% → 100% (no hard branch jump):
 *   blends smoothly from conformal coating (0%) through capillary-smoothed meniscus leveling
 *   to ideal flat planarization max(terrain, field + thickness) at 100%.
 */
function computeSpinCoatSurface(
  columns: ColumnProfile[],
  totalWidth: number,
  targetSide: 'front' | 'back',
  thickness: number,
  planarizationPct: number = 100,
  customRefPlaneY?: number
): Float64Array {
  const n = columns.length;
  const result = new Float64Array(n);
  if (n === 0 || thickness <= 0) return result;

  const p = Math.max(0, Math.min(1, planarizationPct / 100));
  const dx = totalWidth / Math.max(1, n);

  const heights = new Float64Array(n);
  const hasCol = new Uint8Array(n);
  const validHeights: number[] = [];
  for (let i = 0; i < n; i++) {
    if (columns[i].segments.length === 0) continue;
    hasCol[i] = 1;
    const h = targetSide === 'front' ? getTopY(columns[i]) : -getBottomY(columns[i]);
    heights[i] = h;
    validHeights.push(h);
  }
  if (validHeights.length === 0) return result;

  // Use custom user-picked reference plane when provided; otherwise default to the
  // median elevation (dominant flat field) so bumps do not inflate resist thickness.
  let refH: number;
  if (customRefPlaneY !== undefined && Number.isFinite(customRefPlaneY)) {
    refH = targetSide === 'front' ? customRefPlaneY : -customRefPlaneY;
  } else {
    validHeights.sort((a, b) => a - b);
    const mid = validHeights.length >> 1;
    refH =
      validHeights.length % 2 === 1
        ? validHeights[mid]
        : (validHeights[mid - 1] + validHeights[mid]) * 0.5;
  }

  const targetLevel = refH + thickness;

  // Capillary leveling length grows continuously from 0 (conformal) to wide leveling at p = 1.
  const sigma = p > 0 ? p * thickness * 0.4 + Math.pow(p, 1.6) * totalWidth * 0.3 : 0;
  const smoothH = sigma > 1e-4 ? gaussianReflectSmooth(heights, hasCol, dx, sigma) : heights;

  // Smooth monotonic blend from capillary-leveled surface (0%) to ideal planarized plane (100%)
  const blend = p * p;
  for (let i = 0; i < n; i++) {
    if (!hasCol[i]) continue;
    const capTop = Math.max(heights[i], smoothH[i] + thickness);
    const idealTop = Math.max(heights[i], targetLevel);
    const finalH = capTop + (idealTop - capTop) * blend;
    result[i] = targetSide === 'front' ? finalH : -finalH;
  }

  return result;
}

/**
 * Computes normalized surface convexity [0..1.25] at each column for convex corner acceleration.
 * Returns positive values strictly at outer/convex corners protruding into the ambient/etchant.
 */
function computeConvexCornerFactors(
  columns: ColumnProfile[],
  totalWidth: number,
  targetSide: 'front' | 'back',
  processScale: number
): Float64Array {
  const n = columns.length;
  const factors = new Float64Array(n);
  if (n < 3 || processScale <= 0) return factors;

  const dx = totalWidth / n;
  const heights = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (columns[i].segments.length === 0) continue;
    heights[i] =
      targetSide === 'front' ? getTopY(columns[i]) : -getBottomY(columns[i]);
  }

  const radiusNm = Math.max(
    dx * 3,
    Math.min(totalWidth * 0.12, Math.max(processScale * 1.1, dx * 4))
  );
  const kernelCols = Math.max(2, Math.round(radiusNm / dx));

  for (let i = 0; i < n; i++) {
    if (columns[i].segments.length === 0) continue;

    let weightedSum = 0;
    let weightTotal = 0;
    let minH = heights[i];
    let maxH = heights[i];

    for (let offset = -kernelCols; offset <= kernelCols; offset++) {
      const j = Math.max(0, Math.min(n - 1, i + offset));
      if (columns[j].segments.length === 0) continue;
      const h = heights[j];
      if (h < minH) minH = h;
      if (h > maxH) maxH = h;

      const distRatio = Math.abs(offset) / (kernelCols + 1);
      const w = 1 - distRatio;
      weightedSum += h * w;
      weightTotal += w;
    }

    if (weightTotal <= 0) continue;
    const avgH = weightedSum / weightTotal;
    const delta = heights[i] - avgH;
    if (delta <= 1) continue;

    const localRelief = maxH - minH;
    const denom = Math.max(processScale * 0.5, localRelief * 0.5, 1);
    factors[i] = Math.max(0, Math.min(1.25, delta / denom));
  }

  return factors;
}
