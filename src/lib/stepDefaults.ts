/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  ProcessFlow,
  ProcessStep,
  ProcessStepType,
  ProjectSubstrate,
  StripConfig,
} from '../types/microfab';
import {
  getMaterialById,
  getCrystalOrientation,
  getKohSidewallAngleForMaterial,
} from './materials';
import { getEtchRecipeById, formatDurationCompact } from './etchRates';
import { ThicknessUnit, formatThickness, formatCleanDecimal } from './units';
import { getActiveStepVariant } from './variantUtils';

export const DEFAULT_STEP_TITLES: Record<ProcessStepType, string> = {
  deposition: 'Thin Film Deposition',
  lithography: 'Photolithography Patterning',
  etch: 'Etch',
  strip: 'Photoresist Strip',
  liftoff: 'Metal Lift-off',
  cmp: 'Grind / Polish / Planarize',
  bonding: 'Wafer Bonding',
  'tape-frame': 'Mount on Tape & Frame',
  'edge-trim': 'Wafer Edge Trimming',
  dicing: 'Wafer Dicing',
  anneal: 'Thermal Dopant Drive-in / Anneal',
  substrate: 'Substrate Initialization',
};

export const STRIP_ACTION_TITLES: Record<StripConfig['stripType'], string> = {
  'resist-strip': 'Photoresist Strip',
  'metal-liftoff': 'Metal Lift-off',
  'sacrificial-release': 'MEMS Sacrificial Release',
};

export function getStripActionTitle(stripType?: StripConfig['stripType']): string {
  return (stripType && STRIP_ACTION_TITLES[stripType]) || DEFAULT_STEP_TITLES.strip;
}

export function isDefaultStripActionTitle(title: string): boolean {
  const norm = title.trim().toLowerCase();
  return (
    !norm ||
    norm === 'generic process step' ||
    norm === 'resist strip' ||
    norm === 'sacrificial release' ||
    Object.values(STRIP_ACTION_TITLES).some((t) => t.toLowerCase() === norm)
  );
}

export function getDefaultStepTitle(type: ProcessStepType): string {
  return DEFAULT_STEP_TITLES[type] || 'Generic Process Step';
}

export interface StepScrubSummary {
  detailText: string;
  activeVariantName?: string;
}

export function buildStepScrubSummary(options: {
  flow: ProcessFlow;
  step?: ProcessStep;
  isSubstrate: boolean;
  thicknessUnit: ThicknessUnit;
  projectSubstrates?: ProjectSubstrate[];
  includeEdgeFlags?: boolean;
}): StepScrubSummary {
  const {
    flow,
    step,
    isSubstrate,
    thicknessUnit,
    projectSubstrates,
    includeEdgeFlags = false,
  } = options;

  const getMatTag = (matId?: string): string | undefined => {
    if (!matId || matId === 'all') return undefined;
    const mat = getMaterialById(flow.materials, matId);
    const formula = mat.formula?.trim();
    if (formula && formula !== '?') return formula;
    return mat.name?.trim() || undefined;
  };

  if (isSubstrate) {
    const layers = flow.substrateLayers || [];
    const parts: string[] = [];
    if (layers.length > 0) {
      const totalNm = layers.reduce((acc, l) => acc + Math.max(1, l.thickness), 0);
      parts.push(`${layers.length}L`);
      parts.push(formatThickness(totalNm, thicknessUnit));
      const baseMat = getMaterialById(flow.materials, layers[0].materialId);
      const ori = getCrystalOrientation(baseMat);
      if (ori) parts.push(`Si <${ori}>`);
    } else if (flow.substrateThickness) {
      parts.push(formatThickness(flow.substrateThickness, thicknessUnit));
    }
    const wNm = flow.substrateWidth || 0;
    if (wNm > 0) {
      parts.push(
        wNm >= 1_000_000
          ? `W ${formatCleanDecimal(wNm / 1_000_000, 2)} mm`
          : `W ${formatCleanDecimal(wNm / 1000, 1)} µm`
      );
    }
    const diamMm = flow.waferEdge?.diameterMm;
    if (diamMm) parts.push(`Ø${diamMm}mm`);
    return { detailText: parts.join(' · ') };
  }

  if (!step) return { detailText: '' };

  const activeVar =
    step.variants && step.variants.length > 1 ? getActiveStepVariant(step) : undefined;
  const parts: string[] = [];

  if (step.type === 'deposition') {
    const d = step.deposition;
    parts.push(d?.method || 'CVD');
    const matTag = getMatTag(step.materialId);
    if (matTag) parts.push(matTag);
    parts.push(formatThickness(d?.thickness ?? step.thickness ?? 200, thicknessUnit));
    if (
      d?.depositionType === 'semi-conformal' &&
      typeof d.stepCoverage === 'number'
    ) {
      parts.push(`${Math.round(d.stepCoverage)}% SC`);
    } else if (
      d?.depositionType === 'directional' &&
      typeof d.tiltAngle === 'number' &&
      Math.abs(d.tiltAngle) > 0.1
    ) {
      parts.push(`tilt ${formatCleanDecimal(d.tiltAngle, 1)}°`);
    } else if (
      (d?.method === 'Electroplating' || d?.method === 'Electroless Plating') &&
      d.platingSelective
    ) {
      parts.push(d.platingSeedScope === 'metal-only' ? 'metal seed' : 'selective');
    }
    if (includeEdgeFlags && d?.edgeShadowShieldEnabled) {
      parts.push(`shield ${formatCleanDecimal(d.edgeShadowShieldMm ?? 2.0, 1)}mm`);
    }
  } else if (step.type === 'lithography') {
    const l = step.lithography;
    if (l?.coatMethod === 'dry-film') {
      parts.push('Dry film');
    } else if (l?.coatMethod === 'lor-bilayer') {
      parts.push(`LOR ${formatThickness(l.lorUndercut ?? 350, thicknessUnit)} UC`);
    }
    parts.push(l?.polarity === 'negative' ? 'neg' : 'pos');
    parts.push(l?.maskField === 'light-field' ? 'LF' : 'DF');
    const resistTag = getMatTag(l?.resistMaterialId);
    const resistThick = l?.resistThickness
      ? formatThickness(l.resistThickness, thicknessUnit)
      : undefined;
    if (resistTag && resistThick) parts.push(`${resistTag} ${resistThick}`);
    else if (resistThick) parts.push(resistThick);
    else if (resistTag) parts.push(resistTag);
    const expShort =
      l?.exposureMethod === 'UV Contact (365nm)'
        ? 'UV 365nm'
        : l?.exposureMethod === 'DUV Stepper (248nm)'
        ? 'DUV 248nm'
        : l?.exposureMethod === 'E-Beam Litho'
        ? 'E-Beam'
        : l?.exposureMethod === 'Direct Write Laser'
        ? 'DWL'
        : undefined;
    if (expShort) parts.push(expShort);
    if (typeof l?.sidewallAngle === 'number' && Math.abs(l.sidewallAngle - 90) > 0.1) {
      parts.push(`${formatCleanDecimal(l.sidewallAngle, 1)}°`);
    }
    parts.push(
      l?.maskName ||
        `${l?.windows?.length || 0} ${l?.maskField === 'light-field' ? 'blockers' : 'slits'}`
    );
    if (l?.definesAlignmentMarks) parts.push('Align Marks');
    if (includeEdgeFlags && l?.ebrEnabled) {
      parts.push(
        `EBR ${formatCleanDecimal(l.ebrWidthMm ?? 2.0, 1)}mm${
          l.ebrBacksideRinse ? '+back' : ''
        }`
      );
    }
  } else if (step.type === 'etch') {
    const e = step.etch;
    const typeLabel =
      e?.etchType === 'drie-bosch'
        ? 'DRIE'
        : e?.etchType === 'wet-isotropic'
        ? 'Wet Iso'
        : e?.etchType === 'wet-koh'
        ? 'KOH/TMAH'
        : e?.etchType === 'ion-beam'
        ? 'Ion Beam'
        : e?.etchType === 'ashing'
        ? 'Ashing'
        : 'RIE';
    parts.push(typeLabel);
    const targetMat =
      e?.targetMaterialId && e.targetMaterialId !== 'all'
        ? getMaterialById(flow.materials, e.targetMaterialId)
        : undefined;
    const targetTag = getMatTag(e?.targetMaterialId);
    parts.push(targetTag || 'All');
    const rec = e?.etchRecipeId
      ? getEtchRecipeById(flow.etchLibrary, e.etchRecipeId)
      : undefined;
    if (rec && e?.rateMode === 'time-rate') {
      parts.push(formatDurationCompact(e.etchTimeSec ?? 60));
    } else {
      parts.push(formatThickness(e?.depth ?? step.thickness ?? 200, thicknessUnit));
    }
    if (e?.etchType === 'wet-koh') {
      const subBase =
        flow.substrateLayers && flow.substrateLayers.length > 0
          ? getMaterialById(flow.materials, flow.substrateLayers[0].materialId)
          : undefined;
      const angleMat = targetMat ?? subBase;
      const angle = angleMat
        ? getKohSidewallAngleForMaterial(angleMat, e.sidewallAngle ?? 54.74)
        : e.sidewallAngle ?? 54.74;
      parts.push(`${formatCleanDecimal(angle, 2)}°`);
    } else if (
      typeof e?.sidewallAngle === 'number' &&
      Math.abs(e.sidewallAngle - 90) > 0.1
    ) {
      parts.push(`${formatCleanDecimal(e.sidewallAngle, 1)}°`);
    }
    if (
      e?.etchType !== 'wet-isotropic' &&
      e?.etchType !== 'wet-koh' &&
      typeof e?.isotropy === 'number' &&
      e.isotropy > 0.01
    ) {
      parts.push(`iso ${formatCleanDecimal(e.isotropy, 2)}`);
    }
    if (rec?.chemistry) parts.push(rec.chemistry);
    const stopTag = getMatTag(e?.stopLayerMaterialId);
    if (stopTag) parts.push(`stop ${stopTag}`);
    if (
      e?.ardeEnabled &&
      ['rie', 'drie-bosch', 'ion-beam', 'ashing'].includes(e.etchType || 'rie')
    ) {
      parts.push('ARDE');
    }
    if (e?.etchType === 'drie-bosch' && e.oxideNotchEffect) {
      parts.push('SiO₂ notch');
    }
    if (includeEdgeFlags && e?.edgeRingEnabled) {
      parts.push(`ring ${formatCleanDecimal(e.edgeRingExclusionMm ?? 2.0, 1)}mm`);
    }
  } else if (step.type === 'strip') {
    const s = step.strip;
    const stripLabel =
      s?.stripType === 'metal-liftoff'
        ? 'Lift-off'
        : s?.stripType === 'sacrificial-release'
        ? 'Sacrificial Release'
        : 'Resist Strip';
    parts.push(stripLabel);
    if (s?.stripType === 'sacrificial-release') {
      const targetTag = getMatTag(s.targetMaterialId);
      if (targetTag) parts.push(targetTag);
    }
    if (s?.solvent) parts.push(s.solvent);
    if (s?.releaseScope === 'regions' && s.releaseRegions?.length) {
      parts.push(
        `${s.releaseRegions.length} region${s.releaseRegions.length === 1 ? '' : 's'}`
      );
    }
  } else if (step.type === 'liftoff') {
    parts.push('Metal Lift-off');
    if (step.strip?.solvent) parts.push(step.strip.solvent);
  } else if (step.type === 'cmp') {
    const c = step.cmp;
    const opLabel =
      c?.operation === 'grind'
        ? 'Grind'
        : c?.operation === 'polish'
        ? 'Polish'
        : 'CMP';
    parts.push(opLabel);
    if (c?.mode === 'stop-on-layer') {
      const stopTag = getMatTag(c.stopMaterialId);
      parts.push(stopTag ? `stop ${stopTag}` : 'stop-on-layer');
    } else if (c?.mode === 'target-height' && typeof c.targetHeight === 'number') {
      parts.push(`to ${formatThickness(c.targetHeight, thicknessUnit)}`);
    } else {
      parts.push(formatThickness(c?.depth ?? step.thickness ?? 200, thicknessUnit));
    }
    if (c?.dishing && c.dishing > 0) parts.push(`${Math.round(c.dishing)}% dish`);
    if (c?.erosion && c.erosion > 0) parts.push(`${Math.round(c.erosion)}% eros`);
  } else if (step.type === 'anneal') {
    const a = step.anneal;
    if (!a) {
      parts.push('Thermal Anneal');
    } else {
      parts.push(
        a.mode === 'reflow'
          ? 'Reflow'
          : a.mode === 'diffusion'
          ? 'Diffusion'
          : 'Anneal'
      );
      if (a.method) {
        const methodLabel =
          a.method === 'rta'
            ? 'RTA'
            : a.method === 'forming-gas'
            ? 'FG'
            : a.method === 'laser'
            ? 'Laser'
            : 'Furnace';
        parts.push(methodLabel);
      }
      const targetTag = getMatTag(a.targetMaterialId);
      const resTag =
        a.mode === 'anneal' && a.resultingMaterialId
          ? getMatTag(a.resultingMaterialId)
          : undefined;
      if (targetTag && resTag) {
        parts.push(`${targetTag}→${resTag}`);
      } else if (targetTag) {
        parts.push(targetTag);
      } else if (resTag) {
        parts.push(`→${resTag}`);
      }
      if (a.mode === 'reflow') {
        parts.push(`${Math.round(a.reflowStrength ?? 60)}%`);
      } else if (a.mode === 'diffusion') {
        parts.push(formatThickness(a.diffusionDepth ?? 300, thicknessUnit));
      } else if (a.shrinkagePercent) {
        parts.push(`-${formatCleanDecimal(a.shrinkagePercent, 1)}%`);
      }
      if (a.mode === 'anneal' && a.annealTagLabel?.trim()) {
        parts.push(a.annealTagLabel.trim());
      }
      if (a.temperatureC) parts.push(`${a.temperatureC}°C`);
      if (a.durationMin) parts.push(`${formatCleanDecimal(a.durationMin, 1)} min`);
      if (a.ambient) parts.push(a.ambient);
    }
  } else if (step.type === 'bonding') {
    const b = step.bonding;
    parts.push(`Bond (${b?.bondingMethod || 'fusion'})`);
    const srcLabel =
      b?.sourceType === 'project-substrate'
        ? projectSubstrates?.find((s) => s.id === b.sourceSubstrateId)?.name ||
          b.importedFlowTitle ||
          'Project Wafer'
        : b?.sourceType === 'imported-flow'
        ? b?.importedFlowTitle || 'Imported Flow'
        : `${b?.customLayers?.length || 1}L Custom`;
    parts.push(srcLabel);
    if (b?.incomingFace === 'back') parts.push('back face');
    if (b?.interfaceLayer?.enabled) {
      const iTag = getMatTag(b.interfaceLayer.materialId);
      parts.push(
        `+${iTag ? `${iTag} ` : ''}${formatThickness(
          b.interfaceLayer.thickness,
          thicknessUnit
        )}`
      );
    }
  } else if (step.type === 'dicing') {
    const d = step.dicing;
    const cuts = d?.streets?.length || 1;
    parts.push(`Dice (${d?.method || 'blade'})`);
    parts.push(
      d?.cutMode === 'partial-depth' && typeof d.cutDepth === 'number'
        ? `depth ${formatThickness(d.cutDepth, thicknessUnit)}`
        : 'through'
    );
    parts.push(`${cuts} cut${cuts === 1 ? '' : 's'}`);
    parts.push(`kerf ${formatThickness(d?.kerfWidth || 400, thicknessUnit)}`);
    if (typeof d?.sidewallAngle === 'number' && Math.abs(d.sidewallAngle - 90) > 0.1) {
      parts.push(`${formatCleanDecimal(d.sidewallAngle, 1)}°`);
    }
  } else if (step.type === 'tape-frame') {
    const t = step.tapeFrame;
    if (t?.action === 'demount') {
      parts.push('UV Release / Demount');
    } else {
      parts.push('Mount');
      const tTag = getMatTag(t?.tapeMaterialId);
      if (tTag) parts.push(tTag);
      parts.push(formatThickness(t?.thickness || 600, thicknessUnit));
      if (t?.conformality) parts.push(t.conformality);
    }
  } else if (step.type === 'edge-trim') {
    const et = step.edgeTrim;
    parts.push(`Edge Trim (${et?.method || 'blade'})`);
    parts.push(`${(et?.trimWidthMm ?? 1.5).toFixed(2)} mm`);
    parts.push(
      et?.depthMode === 'through-core'
        ? 'through-wafer'
        : et?.depthMode === 'remove-top-layers'
        ? 'top layers'
        : `${et?.trimDepthUm ?? 100} µm deep`
    );
    if (et?.edgeFinish && et.edgeFinish !== 'sharp') parts.push(et.edgeFinish);
  }

  return {
    detailText: parts.join(' · '),
    activeVariantName: activeVar?.name,
  };
}
