/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Material, RenderedPolygon } from '../types/microfab';
import { getMaterialById } from './materials';

export type PiecewiseZMode = 'linear' | 'auto' | 'custom';

export interface PiecewiseZBand {
  id: string;
  index: number;
  yMin: number; // world nm
  yMax: number; // world nm
  worldSpan: number; // yMax - yMin (nm)
  visMin: number; // mapped visual nm
  visMax: number; // mapped visual nm
  visSpan: number; // visMax - visMin
  localGain: number; // visSpan / worldSpan (relative to linear)
  visualPct: number; // 0..100
  userGain?: number; // multiplier in custom mode
}

export interface CustomZZonesConfig {
  /** Interior breakpoints in nm (breakpoints strictly inside (rawMinY, rawMaxY) create zones) */
  breakpointsNm: number[];
  /** Relative Z multiplier per zone (length = breakpointsNm.length + 1) */
  zoneGains: number[];
}

export interface PiecewiseZTransform {
  mode: PiecewiseZMode;
  isActive: boolean;
  rawMinY: number;
  rawMaxY: number;
  worldSpan: number;
  visMinY: number;
  visMaxY: number;
  visSpan: number;
  bands: PiecewiseZBand[];
  /** Sorted interior breakpoints strictly inside (rawMinY, rawMaxY) */
  breakpoints: number[];
  mapY: (worldY: number) => number;
  unmapY: (visY: number) => number;
}

const EPS = 1e-6;

/**
 * Extract raw Z-landmark coordinates (polygon yMin/yMax + horizontal plateau edges)
 * from a set of rendered polygons without clamping/deduplicating to a single step's bounds.
 */
export function extractPolygonZLandmarks(
  polygons: RenderedPolygon[],
  waferWidth: number
): number[] {
  const raw: number[] = [];
  const minHorizRun = Math.max(8, waferWidth * 0.005);

  for (const poly of polygons) {
    if (Number.isFinite(poly.yMin)) raw.push(poly.yMin);
    if (Number.isFinite(poly.yMax)) raw.push(poly.yMax);

    const pts = poly.points;
    const n = pts.length;
    if (n < 2) continue;

    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      if (Math.abs(a.y - b.y) <= 2 && Math.abs(a.x - b.x) >= minHorizRun) {
        raw.push((a.y + b.y) * 0.5);
      }
    }
  }

  return raw;
}

/**
 * Clamp, sort, and deduplicate raw Z-landmarks within 2 nm while pinning exact bounds.
 */
export function dedupeZLandmarks(
  rawValues: number[],
  rawMinY: number,
  rawMaxY: number
): number[] {
  const raw: number[] = [rawMinY, rawMaxY, ...rawValues];
  raw.sort((a, b) => a - b);

  // Deduplicate landmarks within 2 nm (while pinning exact endpoints)
  const deduped: number[] = [];
  for (const y of raw) {
    if (!Number.isFinite(y) || y < rawMinY - EPS || y > rawMaxY + EPS) continue;
    const clamped = Math.max(rawMinY, Math.min(rawMaxY, y));
    if (deduped.length === 0) {
      deduped.push(clamped);
    } else if (clamped - deduped[deduped.length - 1] > 2) {
      deduped.push(clamped);
    }
  }

  if (deduped.length === 0) {
    return [rawMinY, rawMaxY];
  }
  if (deduped[0] > rawMinY + 2) {
    deduped.unshift(rawMinY);
  } else {
    deduped[0] = rawMinY;
  }
  if (rawMaxY - deduped[deduped.length - 1] > 2) {
    deduped.push(rawMaxY);
  } else {
    deduped[deduped.length - 1] = rawMaxY;
  }

  return deduped;
}

/**
 * Collect physically meaningful vertical Z-landmarks from simulated polygons:
 * - Every polygon's yMin & yMax
 * - Horizontal plateau edges (trench floors, step tops, cavity roofs)
 */
export function collectZLandmarks(
  polygons: RenderedPolygon[],
  rawMinY: number,
  rawMaxY: number,
  waferWidth: number
): number[] {
  return dedupeZLandmarks(
    extractPolygonZLandmarks(polygons, waferWidth),
    rawMinY,
    rawMaxY
  );
}

export const MIN_CUSTOM_Z_GAIN = 0.0001;
export const MAX_CUSTOM_Z_GAIN = 1_000_000;

/**
 * Effective log10 decade metric with a 10 nm floor so ultra-thin films
 * (e.g. 10-50 nm metal or gate oxide) separate cleanly into their own band
 * instead of being merged linearly with 300 nm-1 um layers or thick substrates.
 */
function effectiveDecade(spanNm: number): number {
  return Math.log10(Math.max(10, spanNm));
}

/**
 * Automatically detect order-of-magnitude Z-bands by agglomeratively merging
 * adjacent elementary Z-intervals whose effective decade scales are within ~3.5x.
 */
export function detectAutoZBreakpoints(
  polygons: RenderedPolygon[],
  rawMinY: number,
  rawMaxY: number,
  waferWidth: number,
  maxBands = 8,
  sharedLandmarks?: number[]
): number[] {
  const span = rawMaxY - rawMinY;
  const hasShared = Boolean(sharedLandmarks && sharedLandmarks.length > 0);
  if (!(span > 10) || (!hasShared && polygons.length === 0)) return [];

  const landmarks = hasShared
    ? dedupeZLandmarks(sharedLandmarks!, rawMinY, rawMaxY)
    : collectZLandmarks(polygons, rawMinY, rawMaxY, waferWidth);
  if (landmarks.length <= 2) return [];

  interface RawBand {
    yMin: number;
    yMax: number;
  }

  const bands: RawBand[] = [];
  for (let i = 0; i < landmarks.length - 1; i++) {
    const h = landmarks[i + 1] - landmarks[i];
    if (h > 1) {
      bands.push({ yMin: landmarks[i], yMax: landmarks[i + 1] });
    }
  }
  if (bands.length <= 1) return [];

  // Pass 1: Merge adjacent bands within the same order-of-magnitude regime (< 0.55 decade ~= 3.55x)
  const MERGE_DECADE_THRESHOLD = 0.55;
  while (bands.length > 1) {
    let bestIdx = -1;
    let bestDiff = Infinity;

    for (let i = 0; i < bands.length - 1; i++) {
      const hA = bands[i].yMax - bands[i].yMin;
      const hB = bands[i + 1].yMax - bands[i + 1].yMin;
      const diff = Math.abs(effectiveDecade(hA) - effectiveDecade(hB));
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0 && (bestDiff < MERGE_DECADE_THRESHOLD || bands.length > maxBands)) {
      bands[bestIdx] = {
        yMin: bands[bestIdx].yMin,
        yMax: bands[bestIdx + 1].yMax,
      };
      bands.splice(bestIdx + 1, 1);
    } else {
      break;
    }
  }

  if (bands.length <= 1) return [];

  const breakpoints: number[] = [];
  for (let i = 0; i < bands.length - 1; i++) {
    const bp = bands[i].yMax;
    if (bp > rawMinY + 2 && bp < rawMaxY - 2) {
      breakpoints.push(bp);
    }
  }
  return breakpoints;
}

/**
 * Construct a strictly monotonic, invertible piecewise-linear Z-transform
 * whose total visual span equals `rawMaxY - rawMinY`.
 */
export function buildBandsFromWeights(
  mode: PiecewiseZMode,
  rawMinY: number,
  rawMaxY: number,
  breakpoints: number[],
  rawWeights: number[],
  userGains?: number[]
): PiecewiseZTransform {
  const worldSpan = Math.max(1, rawMaxY - rawMinY);
  const cleanBps = breakpoints
    .filter((y) => Number.isFinite(y) && y > rawMinY + 1 && y < rawMaxY - 1)
    .sort((a, b) => a - b)
    .filter((y, idx, arr) => idx === 0 || y - arr[idx - 1] > 1);

  const boundaries = [rawMinY, ...cleanBps, rawMaxY];
  const zoneCount = boundaries.length - 1;

  if (zoneCount <= 1 || mode === 'linear') {
    const linearBand: PiecewiseZBand = {
      id: 'band_0',
      index: 0,
      yMin: rawMinY,
      yMax: rawMaxY,
      worldSpan,
      visMin: rawMinY,
      visMax: rawMaxY,
      visSpan: worldSpan,
      localGain: 1,
      visualPct: 100,
      userGain: userGains?.[0] ?? 1,
    };
    return {
      mode,
      isActive: false,
      rawMinY,
      rawMaxY,
      worldSpan,
      visMinY: rawMinY,
      visMaxY: rawMaxY,
      visSpan: worldSpan,
      bands: [linearBand],
      breakpoints: [],
      mapY: (y: number) => y,
      unmapY: (vy: number) => vy,
    };
  }

  const safeWeights = new Array<number>(zoneCount);
  let weightSum = 0;
  for (let i = 0; i < zoneCount; i++) {
    const w = Number.isFinite(rawWeights[i]) && rawWeights[i] > 0 ? rawWeights[i] : 1;
    safeWeights[i] = w;
    weightSum += w;
  }

  const bands: PiecewiseZBand[] = [];
  let visCursor = rawMinY;
  for (let i = 0; i < zoneCount; i++) {
    const yMin = boundaries[i];
    const yMax = boundaries[i + 1];
    const span = Math.max(EPS, yMax - yMin);
    const share = weightSum > 0 ? safeWeights[i] / weightSum : span / worldSpan;
    const visSpan = i === zoneCount - 1 ? Math.max(EPS, rawMaxY - visCursor) : worldSpan * share;
    const visMin = visCursor;
    const visMax = i === zoneCount - 1 ? rawMaxY : visCursor + visSpan;
    visCursor = visMax;

    bands.push({
      id: `band_${i}`,
      index: i,
      yMin,
      yMax,
      worldSpan: span,
      visMin,
      visMax,
      visSpan,
      localGain: visSpan / span,
      visualPct: share * 100,
      userGain: userGains?.[i],
    });
  }

  // Check if all gains are effectively ~1.0 (user set equal gains across custom zones)
  const maxGainRatio =
    Math.max(...bands.map((b) => b.localGain)) /
    Math.max(EPS, Math.min(...bands.map((b) => b.localGain)));
  const effectivelyLinear = maxGainRatio < 1.02;

  const mapY = (worldY: number): number => {
    if (!Number.isFinite(worldY)) return worldY;
    if (worldY <= bands[0].yMin) {
      return bands[0].visMin + (worldY - bands[0].yMin) * bands[0].localGain;
    }
    const last = bands[bands.length - 1];
    if (worldY >= last.yMax) {
      return last.visMax + (worldY - last.yMax) * last.localGain;
    }
    for (let i = 0; i < bands.length; i++) {
      const b = bands[i];
      if (worldY <= b.yMax || i === bands.length - 1) {
        const t = (worldY - b.yMin) / b.worldSpan;
        return b.visMin + t * b.visSpan;
      }
    }
    return worldY;
  };

  const unmapY = (visY: number): number => {
    if (!Number.isFinite(visY)) return visY;
    if (visY <= bands[0].visMin) {
      return bands[0].yMin + (visY - bands[0].visMin) / Math.max(EPS, bands[0].localGain);
    }
    const last = bands[bands.length - 1];
    if (visY >= last.visMax) {
      return last.yMax + (visY - last.visMax) / Math.max(EPS, last.localGain);
    }
    for (let i = 0; i < bands.length; i++) {
      const b = bands[i];
      if (visY <= b.visMax || i === bands.length - 1) {
        const t = (visY - b.visMin) / Math.max(EPS, b.visSpan);
        return b.yMin + t * b.worldSpan;
      }
    }
    return visY;
  };

  return {
    mode,
    isActive:
      cleanBps.length > 0 && (mode === 'custom' ? true : !effectivelyLinear),
    rawMinY,
    rawMaxY,
    worldSpan,
    visMinY: rawMinY,
    visMaxY: rawMaxY,
    visSpan: worldSpan,
    bands,
    breakpoints: cleanBps,
    mapY,
    unmapY,
  };
}

/**
 * Compute full PiecewiseZTransform for the given mode ('linear' | 'auto' | 'custom').
 * compressionStrength in [0, 1] controls how aggressively auto mode balances decade differences:
 *   0 -> linear (power p = 1.0)
 *   0.75 (default) -> balanced multi-decade view (power p ~ 0.114)
 *   1.0 -> maximum log-compressed balance (power p = 0.07)
 */
export function computePiecewiseZTransform(params: {
  mode: PiecewiseZMode;
  polygons: RenderedPolygon[];
  rawMinY: number;
  rawMaxY: number;
  waferWidth: number;
  autoCompression?: number; // 0..1, default 0.75
  customConfig?: CustomZZonesConfig;
  sharedLandmarks?: number[];
}): PiecewiseZTransform {
  const {
    mode,
    polygons,
    rawMinY,
    rawMaxY,
    waferWidth,
    autoCompression = 0.75,
    customConfig,
    sharedLandmarks,
  } = params;

  if (mode === 'linear' || rawMaxY - rawMinY <= 10) {
    return buildBandsFromWeights(mode, rawMinY, rawMaxY, [], [1]);
  }

  if (mode === 'auto') {
    const bps = detectAutoZBreakpoints(
      polygons,
      rawMinY,
      rawMaxY,
      waferWidth,
      8,
      sharedLandmarks
    );
    if (bps.length === 0) {
      return buildBandsFromWeights('auto', rawMinY, rawMaxY, [], [1]);
    }
    const boundaries = [rawMinY, ...bps, rawMaxY];
    const zoneCount = boundaries.length - 1;
    const s = Math.max(0, Math.min(1, autoCompression));
    // Smooth monotonic exponent mapping: 1.0 at s=0 down to 0.04 at s=1
    const power = 0.04 + 0.96 * Math.pow(1 - s, 2.2);
    const rawWeights: number[] = [];
    for (let i = 0; i < zoneCount; i++) {
      const span = Math.max(5, boundaries[i + 1] - boundaries[i]);
      rawWeights.push(Math.pow(span, power));
    }
    // Enforce a smooth minimum share floor proportional to compression strength
    // so ultra-thin films (e.g. 20 nm next to 725 um Si) remain clearly visible.
    const minShare = s * Math.min(0.08, 0.55 / zoneCount);
    const totalRaw = rawWeights.reduce((acc, w) => acc + w, 0) || 1;
    const shares = rawWeights.map((w) => w / totalRaw);
    if (minShare > 0) {
      let deficit = 0;
      const aboveMinIndices: number[] = [];
      let aboveMinExcess = 0;
      for (let i = 0; i < zoneCount; i++) {
        if (shares[i] < minShare) {
          deficit += minShare - shares[i];
          shares[i] = minShare;
        } else {
          aboveMinIndices.push(i);
          aboveMinExcess += shares[i] - minShare;
        }
      }
      if (deficit > 0 && aboveMinExcess > 0) {
        const scale = Math.max(0, (aboveMinExcess - deficit) / aboveMinExcess);
        for (const idx of aboveMinIndices) {
          shares[idx] = minShare + (shares[idx] - minShare) * scale;
        }
      }
    }
    return buildBandsFromWeights('auto', rawMinY, rawMaxY, bps, shares);
  }

  // mode === 'custom'
  const bps = (customConfig?.breakpointsNm ?? [])
    .filter((y) => Number.isFinite(y) && y > rawMinY + 1 && y < rawMaxY - 1)
    .sort((a, b) => a - b)
    .filter((y, idx, arr) => idx === 0 || y - arr[idx - 1] > 1);

  if (bps.length === 0) {
    return buildBandsFromWeights('custom', rawMinY, rawMaxY, [], [1], [1]);
  }

  const boundaries = [rawMinY, ...bps, rawMaxY];
  const zoneCount = boundaries.length - 1;
  const gains: number[] = [];
  const weights: number[] = [];
  for (let i = 0; i < zoneCount; i++) {
    const rawGain = customConfig?.zoneGains?.[i];
    const gain = Number.isFinite(rawGain) && (rawGain as number) > 0 ? (rawGain as number) : 1;
    gains.push(gain);
    const span = Math.max(1, boundaries[i + 1] - boundaries[i]);
    weights.push(span * gain);
  }

  return buildBandsFromWeights('custom', rawMinY, rawMaxY, bps, weights, gains);
}

/**
 * Subdivide closed polygon edges wherever an edge crosses an interior Z-breakpoint.
 * Preserves exact C^0 continuity on diagonal trench sidewalls, V-grooves, and
 * conformal depositions spanning across Z-scale band boundaries.
 */
export function subdividePolygonAtBreakpoints(
  points: { x: number; y: number }[],
  breakpoints: number[]
): { x: number; y: number }[] {
  if (points.length < 3 || breakpoints.length === 0) return points;

  const out: { x: number; y: number }[] = [];
  const n = points.length;

  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    out.push(a);

    const dy = b.y - a.y;
    if (Math.abs(dy) <= 1e-6) continue;

    if (dy > 0) {
      // Ascending edge: collect breakpoints in ascending order strictly between a.y and b.y
      for (let k = 0; k < breakpoints.length; k++) {
        const bp = breakpoints[k];
        if (bp > a.y + 1e-4 && bp < b.y - 1e-4) {
          const t = (bp - a.y) / dy;
          out.push({ x: a.x + t * (b.x - a.x), y: bp });
        }
      }
    } else {
      // Descending edge: collect breakpoints in descending order strictly between b.y and a.y
      for (let k = breakpoints.length - 1; k >= 0; k--) {
        const bp = breakpoints[k];
        if (bp > b.y + 1e-4 && bp < a.y - 1e-4) {
          const t = (bp - a.y) / dy;
          out.push({ x: a.x + t * (b.x - a.x), y: bp });
        }
      }
    }
  }

  return out;
}

export function formatLocalGain(gain: number): string {
  if (!Number.isFinite(gain)) return '1×';
  if (gain >= 100) return `${Math.round(gain)}×`;
  if (gain >= 10) return `${gain.toFixed(1).replace(/\.0$/, '')}×`;
  if (gain >= 1) return `${gain.toFixed(2).replace(/\.?0+$/, '')}×`;
  if (gain >= 0.01) return `${gain.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}×`;
  return `${gain.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')}×`;
}

/**
 * Return unique materials whose polygons vertically intersect [yMin, yMax],
 * ordered top-to-bottom by their highest elevation within the band.
 */
export function getMaterialsInZBand(
  polygons: RenderedPolygon[],
  materials: Material[],
  yMin: number,
  yMax: number
): Material[] {
  const tol = yMax - yMin <= 2 ? 0 : 0.5;
  const maxYByMatId = new Map<string, number>();

  for (const poly of polygons) {
    if (poly.yMax > yMin + tol && poly.yMin < yMax - tol) {
      const topInBand = Math.min(poly.yMax, yMax);
      const prev = maxYByMatId.get(poly.materialId);
      if (prev === undefined || topInBand > prev) {
        maxYByMatId.set(poly.materialId, topInBand);
      }
    }
  }

  return Array.from(maxYByMatId.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([matId]) => getMaterialById(materials, matId));
}

/**
 * Insert a new custom Z breakpoint at `newBreakpointNm`, splitting the containing zone
 * while preserving existing zone gains across both halves.
 */
export function insertCustomZBreakpoint(
  config: CustomZZonesConfig,
  rawMinY: number,
  rawMaxY: number,
  newBreakpointNm: number
): {
  nextConfig: CustomZZonesConfig;
  insertedIdx: number;
  lowerZoneIdx: number;
  upperZoneIdx: number;
} | null {
  const minEdgeGap = 5;
  if (rawMaxY - rawMinY < minEdgeGap * 2) return null;

  const sorted = [...config.breakpointsNm]
    .filter((y) => Number.isFinite(y) && y > rawMinY + 1 && y < rawMaxY - 1)
    .sort((a, b) => a - b)
    .filter((y, idx, arr) => idx === 0 || y - arr[idx - 1] > 1);

  const clampedBp = Math.round(
    Math.max(rawMinY + minEdgeGap, Math.min(rawMaxY - minEdgeGap, newBreakpointNm)) * 100
  ) / 100;

  if (sorted.some((bp) => Math.abs(bp - clampedBp) < minEdgeGap)) {
    return null;
  }

  const gains =
    config.zoneGains.length === sorted.length + 1
      ? [...config.zoneGains]
      : new Array(sorted.length + 1).fill(1);

  let insertIdx = sorted.findIndex((bp) => bp > clampedBp);
  if (insertIdx === -1) insertIdx = sorted.length;

  const nextBps = [...sorted];
  nextBps.splice(insertIdx, 0, clampedBp);

  const splitGain = gains[insertIdx] ?? 1;
  const nextGains = [...gains];
  nextGains.splice(insertIdx, 1, splitGain, splitGain);

  return {
    nextConfig: {
      breakpointsNm: nextBps,
      zoneGains: nextGains,
    },
    insertedIdx: insertIdx,
    lowerZoneIdx: insertIdx,
    upperZoneIdx: insertIdx + 1,
  };
}

/**
 * Convert a desired visual viewport share (%) for one zone into normalized custom
 * zone gains while preserving the relative proportions of all other zones.
 */
export function computeZoneGainsForTargetShare(
  bands: PiecewiseZBand[],
  zoneIdx: number,
  targetSharePct: number
): number[] {
  const n = bands.length;
  if (n <= 1 || zoneIdx < 0 || zoneIdx >= n) {
    return bands.map((b) => b.userGain ?? 1);
  }
  const minOtherTotal = (n - 1) * 0.5;
  const maxAllowedPct = Math.max(1, Math.min(96, 100 - minOtherTotal));
  const clampedPct = Math.max(1, Math.min(maxAllowedPct, targetSharePct));
  const targetShare = clampedPct / 100;
  const otherSharesSum = bands.reduce(
    (acc, b, i) => (i === zoneIdx ? acc : acc + Math.max(1e-6, b.visualPct / 100)),
    0
  );
  const remainingShare = 1 - targetShare;

  const targetShares = bands.map((b, i) => {
    if (i === zoneIdx) return targetShare;
    if (otherSharesSum <= EPS) return remainingShare / (n - 1);
    return (Math.max(1e-6, b.visualPct / 100) / otherSharesSum) * remainingShare;
  });

  // Convert target shares into raw gains (share / worldSpan), anchored around 1x for the thickest zone
  const rawGains = bands.map(
    (b, i) => targetShares[i] / Math.max(EPS, b.worldSpan)
  );
  const maxSpanIdx = bands.reduce(
    (best, b, i) => (b.worldSpan > bands[best].worldSpan ? i : best),
    0
  );
  // Keep gains clean and well within numeric precision limits
  const maxRaw = Math.max(...rawGains);
  const minRaw = Math.min(...rawGains.filter((g) => g > 0));
  let anchor = rawGains[maxSpanIdx] > 0 ? rawGains[maxSpanIdx] : minRaw || 1;
  if (maxRaw / anchor > MAX_CUSTOM_Z_GAIN) {
    anchor = maxRaw / MAX_CUSTOM_Z_GAIN;
  }

  return rawGains.map((g) => {
    const normalized = g / anchor;
    return Math.max(
      MIN_CUSTOM_Z_GAIN,
      Math.min(MAX_CUSTOM_Z_GAIN, Number(normalized.toPrecision(5)))
    );
  });
}

function gainsFromTargetShares(
  boundaries: number[],
  targetShares: number[]
): number[] {
  const zoneCount = boundaries.length - 1;
  const rawGains: number[] = [];
  let thickestIdx = 0;
  let thickestSpan = -1;
  for (let i = 0; i < zoneCount; i++) {
    const sp = Math.max(1, boundaries[i + 1] - boundaries[i]);
    if (sp > thickestSpan) {
      thickestSpan = sp;
      thickestIdx = i;
    }
    rawGains.push(targetShares[i] / sp);
  }
  const maxRaw = Math.max(...rawGains);
  let anchor = rawGains[thickestIdx] > 0 ? rawGains[thickestIdx] : 1;
  if (maxRaw / anchor > MAX_CUSTOM_Z_GAIN) {
    anchor = maxRaw / MAX_CUSTOM_Z_GAIN;
  }
  return rawGains.map((g) =>
    Math.max(
      MIN_CUSTOM_Z_GAIN,
      Math.min(MAX_CUSTOM_Z_GAIN, Number((g / anchor).toPrecision(5)))
    )
  );
}

/**
 * One-click preset: bracket the thickest bulk core (e.g. 725 um Si substrate)
 * to `coreTargetPct`% of the viewport height and allocate the remaining height
 * across front/back thin-film stacks with balanced log weights.
 */
export function buildCompressedSubstrateConfig(
  polygons: RenderedPolygon[],
  rawMinY: number,
  rawMaxY: number,
  waferWidth: number,
  coreTargetPct = 18
): CustomZZonesConfig | null {
  const landmarks = collectZLandmarks(polygons, rawMinY, rawMaxY, waferWidth);
  if (landmarks.length <= 2) return null;

  // Locate thickest elementary vertical interval (the bulk wafer core)
  let coreIdx = 0;
  let coreSpan = -1;
  for (let i = 0; i < landmarks.length - 1; i++) {
    const h = landmarks[i + 1] - landmarks[i];
    if (h > coreSpan) {
      coreSpan = h;
      coreIdx = i;
    }
  }
  const coreMin = landmarks[coreIdx];
  const coreMax = landmarks[coreIdx + 1];

  const autoBps = detectAutoZBreakpoints(polygons, rawMinY, rawMaxY, waferWidth, 8);
  const bpSet = dedupeZLandmarks([coreMin, coreMax, ...autoBps], rawMinY, rawMaxY);
  const cleanBps = bpSet.filter((y) => y > rawMinY + 2 && y < rawMaxY - 2);
  if (cleanBps.length === 0) return null;

  const boundaries = [rawMinY, ...cleanBps, rawMaxY];
  const zoneCount = boundaries.length - 1;

  let coreZoneIdx = 0;
  let maxCoreOverlap = -1;
  for (let i = 0; i < zoneCount; i++) {
    const overlap = Math.min(boundaries[i + 1], coreMax) - Math.max(boundaries[i], coreMin);
    if (overlap > maxCoreOverlap) {
      maxCoreOverlap = overlap;
      coreZoneIdx = i;
    }
  }

  const coreShare = Math.max(0.08, Math.min(0.4, coreTargetPct / 100));
  const remShare = 1 - coreShare;

  const nonCoreWeights: number[] = [];
  for (let i = 0; i < zoneCount; i++) {
    if (i === coreZoneIdx) {
      nonCoreWeights.push(0);
    } else {
      const sp = Math.max(5, boundaries[i + 1] - boundaries[i]);
      nonCoreWeights.push(Math.pow(sp, 0.08));
    }
  }
  const nonCoreSum = nonCoreWeights.reduce((a, b) => a + b, 0) || 1;
  const targetShares = boundaries.slice(0, -1).map((_, i) =>
    i === coreZoneIdx ? coreShare : (nonCoreWeights[i] / nonCoreSum) * remShare
  );

  return {
    breakpointsNm: cleanBps.map((y) => Math.round(y * 100) / 100),
    zoneGains: gainsFromTargetShares(boundaries, targetShares),
  };
}

/**
 * One-click preset: snap custom Z breakpoints directly onto exact material
 * layer interfaces (preserving the thinnest films if capping zone count)
 * and distribute readable visual shares across all resulting zones.
 */
export function buildLayerInterfaceZConfig(
  polygons: RenderedPolygon[],
  rawMinY: number,
  rawMaxY: number,
  waferWidth: number,
  maxZones = 10
): CustomZZonesConfig | null {
  const landmarks = collectZLandmarks(polygons, rawMinY, rawMaxY, waferWidth);
  if (landmarks.length <= 2) return null;

  // Start with all elementary intervals between material interfaces
  interface Interval {
    yMin: number;
    yMax: number;
  }
  let intervals: Interval[] = [];
  for (let i = 0; i < landmarks.length - 1; i++) {
    if (landmarks[i + 1] - landmarks[i] > 1) {
      intervals.push({ yMin: landmarks[i], yMax: landmarks[i + 1] });
    }
  }
  if (intervals.length <= 1) return null;

  // If too many tiny intervals exist, merge adjacent intervals of similar scale
  // (keeping extreme ultra-thin layers isolated as long as possible)
  while (intervals.length > maxZones) {
    let bestIdx = 0;
    let bestScore = Infinity;
    for (let i = 0; i < intervals.length - 1; i++) {
      const hA = intervals[i].yMax - intervals[i].yMin;
      const hB = intervals[i + 1].yMax - intervals[i + 1].yMin;
      const diff = Math.abs(effectiveDecade(hA) - effectiveDecade(hB));
      if (diff < bestScore) {
        bestScore = diff;
        bestIdx = i;
      }
    }
    intervals[bestIdx] = {
      yMin: intervals[bestIdx].yMin,
      yMax: intervals[bestIdx + 1].yMax,
    };
    intervals.splice(bestIdx + 1, 1);
  }

  const cleanBps = intervals
    .slice(0, -1)
    .map((iv) => Math.round(iv.yMax * 100) / 100)
    .filter((y) => y > rawMinY + 2 && y < rawMaxY - 2);
  if (cleanBps.length === 0) return null;

  const boundaries = [rawMinY, ...cleanBps, rawMaxY];
  const zoneCount = boundaries.length - 1;

  // Give every distinct interface-bounded layer a well-balanced readable share
  const weights = boundaries.slice(0, -1).map((_, i) => {
    const sp = Math.max(5, boundaries[i + 1] - boundaries[i]);
    return Math.pow(sp, 0.06);
  });
  const wSum = weights.reduce((a, b) => a + b, 0) || 1;
  const targetShares = weights.map((w) => w / wSum);

  return {
    breakpointsNm: cleanBps,
    zoneGains: gainsFromTargetShares(boundaries, targetShares),
  };
}
