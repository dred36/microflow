/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { EdgeFilmSegment, WaferEdgeColumn } from "./waferEdgeSimulator";

export interface LayerBand {
  key: string;
  materialId: string;
  isResist?: boolean;
  isEdgeBead?: boolean;
  isDamaged?: boolean;
  pointsTop: { x: number; zUm: number }[];
  pointsBot: { x: number; zUm: number }[];
}

export function computeVisualSubTop(
  c: WaferEdgeColumn,
  visualHalfWaferUm: number,
  nominalHalfWaferUm: number
): number {
  const ratio = nominalHalfWaferUm > 0 ? c.subTopUm / nominalHalfWaferUm : c.bevelNormZ;
  return ratio * visualHalfWaferUm;
}

export function computeVisualSubBot(
  c: WaferEdgeColumn,
  visualHalfWaferUm: number,
  nominalHalfWaferUm: number
): number {
  const ratio = nominalHalfWaferUm > 0 ? c.subBotUm / nominalHalfWaferUm : -c.bevelNormZ;
  return ratio * visualHalfWaferUm;
}

export function computeSegThicknessVisDz(
  seg: EdgeFilmSegment,
  filmScale: number,
  waferCompressScale: number
): number {
  return seg.isMacroWaferCore
    ? (seg.thicknessNm / 1000) * waferCompressScale
    : (seg.thicknessNm / 1000) * filmScale;
}

export function computeSegAirGapVisDz(
  seg: EdgeFilmSegment,
  filmScale: number,
  waferCompressScale: number
): number {
  const gapNm = seg.airGapBelowNm || 0;
  if (gapNm <= 0) return 0;
  const macroNm =
    seg.macroAirGapBelowNm !== undefined
      ? Math.min(gapNm, seg.macroAirGapBelowNm)
      : gapNm >= 15000
      ? gapNm
      : 0;
  const microNm = gapNm - macroNm;
  return (
    (macroNm / 1000) * waferCompressScale + (microNm / 1000) * filmScale
  );
}

/**
 * Computes conservative vertical Z bounds across all stacked layers (before normal-angle deflection,
 * since |dz_normal| <= dz_vertical) so pixel aspect ratio (pxPerMm, pxPerVisUm) stays exact.
 */
export function computeStackZEnvelope(
  columns: WaferEdgeColumn[],
  filmScale: number,
  visualHalfWaferUm: number,
  nominalHalfWaferUm: number
): { peakTop: number; peakBot: number } {
  const waferCompressScale =
    nominalHalfWaferUm > 0 ? visualHalfWaferUm / nominalHalfWaferUm : filmScale;
  let peakTop = visualHalfWaferUm;
  let peakBot = -visualHalfWaferUm;

  for (const col of columns) {
    let zTop = computeVisualSubTop(col, visualHalfWaferUm, nominalHalfWaferUm);
    if (zTop > peakTop) peakTop = zTop;
    for (const seg of col.upperSubstrateLayers) {
      zTop += computeSegAirGapVisDz(seg, filmScale, waferCompressScale);
      zTop += computeSegThicknessVisDz(seg, filmScale, waferCompressScale);
      if (zTop > peakTop) peakTop = zTop;
    }
    for (const seg of col.frontLayers) {
      zTop += computeSegAirGapVisDz(seg, filmScale, waferCompressScale);
      zTop += computeSegThicknessVisDz(seg, filmScale, waferCompressScale);
      if (zTop > peakTop) peakTop = zTop;
    }

    let zBot = computeVisualSubBot(col, visualHalfWaferUm, nominalHalfWaferUm);
    if (zBot < peakBot) peakBot = zBot;
    for (const seg of col.backLayers) {
      zBot -= computeSegAirGapVisDz(seg, filmScale, waferCompressScale);
      zBot -= computeSegThicknessVisDz(seg, filmScale, waferCompressScale);
      if (zBot < peakBot) peakBot = zBot;
    }
  }

  return { peakTop, peakBot };
}

interface PolyPt {
  colIdx: number;
  px: number;
  pz: number;
  isStepWallFromPrev?: boolean;
}

function intersectInfiniteLines2D(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number
): { px: number; pz: number; t: number; u: number } | null {
  const rx = bx - ax;
  const rz = bz - az;
  const sx = dx - cx;
  const sz = dz - cz;
  const denom = rx * sz - rz * sx;
  if (Math.abs(denom) < 1e-8) return null;
  const qpx = cx - ax;
  const qpz = cz - az;
  const t = (qpx * sz - qpz * sx) / denom;
  const u = (qpx * rz - qpz * rx) / denom;
  return {
    px: ax + t * rx,
    pz: az + t * rz,
    t,
    u,
  };
}

function intersectSegments2D(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number
): { px: number; pz: number; t: number; u: number } | null {
  const hit = intersectInfiniteLines2D(ax, az, bx, bz, cx, cz, dx, dz);
  if (!hit) return null;
  if (hit.t < -1e-5 || hit.t > 1 + 1e-5 || hit.u < -1e-5 || hit.u > 1 + 1e-5) {
    return null;
  }
  return hit;
}

/**
 * Offsets an ordered 2D surface polyline outward in canonical SVG pixel coordinates,
 * producing uniform conformal thickness across vertical topography steps, convex corner arcs,
 * trimmed concave corners / narrow-trench pinch-offs, and seamless horizontal bevel apex closure.
 */
function offsetPolyline2D(
  innerPts: PolyPt[],
  thickPerColPx: Float64Array,
  stepCov: number,
  outwardSign: 1 | -1,
  apexClosed: boolean
): PolyPt[] {
  if (innerPts.length === 0) return [];
  if (innerPts.length === 1) {
    const p = innerPts[0];
    const d = thickPerColPx[p.colIdx] ?? 0;
    return [{ colIdx: p.colIdx, px: p.px, pz: p.pz + d * outwardSign }];
  }

  let maxD = 0;
  for (const p of innerPts) {
    const d = thickPerColPx[p.colIdx] ?? 0;
    if (d > maxD) maxD = d;
  }
  if (maxD < 1e-4) {
    return innerPts.map((p) => ({ ...p }));
  }

  interface RawOffSeg {
    ax: number;
    az: number;
    bx: number;
    bz: number;
    colA: number;
    colB: number;
    tx: number;
    tz: number;
    nx: number;
    nz: number;
    dA: number;
    dB: number;
    vx: number;
    vz: number;
    isStep: boolean;
    hadZeroStepBefore: boolean;
  }

  const offSegs: RawOffSeg[] = [];
  let pendingZeroStep = false;

  for (let k = 0; k < innerPts.length - 1; k++) {
    const A = innerPts[k];
    const B = innerPts[k + 1];
    const dx = B.px - A.px;
    const dz = B.pz - A.pz;
    const len = Math.hypot(dx, dz);
    if (len < 1e-5) continue;

    const tx = dx / len;
    const tz = dz / len;
    const nx = -tz * outwardSign;
    const nz = tx * outwardSign;

    const isStep =
      Boolean(B.isStepWallFromPrev) ||
      (Math.abs(dx) < 0.08 && Math.abs(dz) > 0.25);

    if (isStep && stepCov < 0.04) {
      pendingZeroStep = true;
      continue;
    }

    const dARaw = thickPerColPx[A.colIdx] ?? 0;
    const dBRaw = thickPerColPx[B.colIdx] ?? 0;
    const dA = isStep ? 0.5 * (dARaw + dBRaw) * stepCov : dARaw;
    const dB = isStep ? 0.5 * (dARaw + dBRaw) * stepCov : dBRaw;

    offSegs.push({
      ax: A.px + nx * dA,
      az: A.pz + nz * dA,
      bx: B.px + nx * dB,
      bz: B.pz + nz * dB,
      colA: A.colIdx,
      colB: B.colIdx,
      tx,
      tz,
      nx,
      nz,
      dA,
      dB,
      vx: B.px,
      vz: B.pz,
      isStep,
      hadZeroStepBefore: pendingZeroStep,
    });
    pendingZeroStep = false;
  }

  if (offSegs.length === 0) {
    return innerPts.map((p) => ({
      colIdx: p.colIdx,
      px: p.px,
      pz: p.pz + (thickPerColPx[p.colIdx] ?? 0) * outwardSign,
      isStepWallFromPrev: p.isStepWallFromPrev,
    }));
  }

  // If film wraps cleanly around wafer bevel apex, sweep corner arc at final vertex toward (+1, 0)
  if (apexClosed) {
    const lastSeg = offSegs[offSegs.length - 1];
    const endPt = innerPts[innerPts.length - 1];
    const dEnd = thickPerColPx[endPt.colIdx] ?? 0;
    if (dEnd > 0.15 && (lastSeg.nx < 0.96 || Math.abs(lastSeg.nz) > 0.08)) {
      const a1 = Math.atan2(lastSeg.nz, lastSeg.nx);
      const a2 = 0; // (+1, 0)
      const dTheta = Math.atan2(Math.sin(a2 - a1), Math.cos(a2 - a1));
      const ARC_STEPS = 4;
      let prevAx = lastSeg.bx;
      let prevAz = lastSeg.bz;
      for (let s = 1; s <= ARC_STEPS; s++) {
        const t = s / ARC_STEPS;
        const ang = a1 + dTheta * t;
        const r = (1 - t) * lastSeg.dB + t * dEnd;
        const cx = endPt.px + r * Math.cos(ang);
        const cz = endPt.pz + r * Math.sin(ang);
        const cdx = cx - prevAx;
        const cdz = cz - prevAz;
        const clen = Math.hypot(cdx, cdz);
        if (clen > 1e-4) {
          offSegs.push({
            ax: prevAx,
            az: prevAz,
            bx: cx,
            bz: cz,
            colA: endPt.colIdx,
            colB: endPt.colIdx,
            tx: cdx / clen,
            tz: cdz / clen,
            nx: Math.cos(ang),
            nz: Math.sin(ang),
            dA: r,
            dB: r,
            vx: endPt.px,
            vz: endPt.pz,
            isStep: false,
            hadZeroStepBefore: false,
          });
          prevAx = cx;
          prevAz = cz;
        }
      }
    } else if (dEnd > 0.01) {
      lastSeg.bx = endPt.px + dEnd;
      lastSeg.bz = endPt.pz;
    }
  }

  // Stack-trimmed join pass: convex arcs + concave miter/loop removal
  const trimmed: RawOffSeg[] = [];
  for (let si = 0; si < offSegs.length; si++) {
    const nextSeg = { ...offSegs[si] };
    if (trimmed.length === 0) {
      trimmed.push(nextSeg);
      continue;
    }

    if (nextSeg.hadZeroStepBefore) {
      trimmed.push(nextSeg);
      continue;
    }

    const prevSeg = trimmed[trimmed.length - 1];
    const cross = prevSeg.tx * nextSeg.tz - prevSeg.tz * nextSeg.tx;
    const turn = cross * outwardSign;

    if (turn < -0.04) {
      // Convex outward corner: sweep circular/elliptical corner arc around inner corner vertex
      if (prevSeg.dB > 0.2 && nextSeg.dA > 0.2) {
        const a1 = Math.atan2(prevSeg.nz, prevSeg.nx);
        const a2 = Math.atan2(nextSeg.nz, nextSeg.nx);
        const dTheta = Math.atan2(Math.sin(a2 - a1), Math.cos(a2 - a1));
        if (Math.abs(dTheta) > 0.05) {
          const ARC_STEPS = Math.abs(dTheta) > 0.8 ? 4 : 2;
          let arcPrevX = prevSeg.bx;
          let arcPrevZ = prevSeg.bz;
          for (let s = 1; s < ARC_STEPS; s++) {
            const frac = s / ARC_STEPS;
            const ang = a1 + dTheta * frac;
            const r = (1 - frac) * prevSeg.dB + frac * nextSeg.dA;
            const px = prevSeg.vx + r * Math.cos(ang);
            const pz = prevSeg.vz + r * Math.sin(ang);
            const cdx = px - arcPrevX;
            const cdz = pz - arcPrevZ;
            const clen = Math.hypot(cdx, cdz);
            if (clen > 1e-4) {
              trimmed.push({
                ax: arcPrevX,
                az: arcPrevZ,
                bx: px,
                bz: pz,
                colA: prevSeg.colB,
                colB: prevSeg.colB,
                tx: cdx / clen,
                tz: cdz / clen,
                nx: Math.cos(ang),
                nz: Math.sin(ang),
                dA: r,
                dB: r,
                vx: px,
                vz: pz,
                isStep: false,
                hadZeroStepBefore: false,
              });
              arcPrevX = px;
              arcPrevZ = pz;
            }
          }
          const lastDx = nextSeg.ax - arcPrevX;
          const lastDz = nextSeg.az - arcPrevZ;
          const lastLen = Math.hypot(lastDx, lastDz);
          if (lastLen > 1e-4) {
            trimmed.push({
              ax: arcPrevX,
              az: arcPrevZ,
              bx: nextSeg.ax,
              bz: nextSeg.az,
              colA: prevSeg.colB,
              colB: prevSeg.colB,
              tx: lastDx / lastLen,
              tz: lastDz / lastLen,
              nx: nextSeg.nx,
              nz: nextSeg.nz,
              dA: nextSeg.dA,
              dB: nextSeg.dA,
              vx: nextSeg.ax,
              vz: nextSeg.az,
              isStep: false,
              hadZeroStepBefore: false,
            });
          }
        }
      }
      trimmed.push(nextSeg);
    } else if (turn > 0.04) {
      // Concave inward corner: intersect lines & trim swallowed segments cleanly
      let dropped = false;
      let guard = 0;
      while (trimmed.length > 0 && guard++ < 64) {
        const top = trimmed[trimmed.length - 1];
        if (top.hadZeroStepBefore) break;
        const c = top.tx * nextSeg.tz - top.tz * nextSeg.tx;
        if (c * outwardSign <= 0.04) break;
        const hit = intersectInfiniteLines2D(
          top.ax,
          top.az,
          top.bx,
          top.bz,
          nextSeg.ax,
          nextSeg.az,
          nextSeg.bx,
          nextSeg.bz
        );
        if (!hit) break;
        const miterDist = Math.hypot(hit.px - top.vx, hit.pz - top.vz);
        const maxAllowed = 6.0 * Math.max(top.dB, nextSeg.dA, 4);
        if (miterDist > maxAllowed) break;
        if (hit.t < -1e-4) {
          trimmed.pop();
          continue;
        }
        if (hit.u > 1 + 1e-4) {
          dropped = true;
          break;
        }
        top.bx = hit.px;
        top.bz = hit.pz;
        nextSeg.ax = hit.px;
        nextSeg.az = hit.pz;
        break;
      }
      if (!dropped) {
        trimmed.push(nextSeg);
      }
    } else {
      // Nearly collinear: blend endpoint cleanly
      const mx = 0.5 * (prevSeg.bx + nextSeg.ax);
      const mz = 0.5 * (prevSeg.bz + nextSeg.az);
      prevSeg.bx = mx;
      prevSeg.bz = mz;
      nextSeg.ax = mx;
      nextSeg.az = mz;
      trimmed.push(nextSeg);
    }
  }

  if (trimmed.length === 0) return [];

  const pts: PolyPt[] = [
    { colIdx: trimmed[0].colA, px: trimmed[0].ax, pz: trimmed[0].az },
  ];
  for (let i = 0; i < trimmed.length; i++) {
    const s = trimmed[i];
    const last = pts[pts.length - 1];
    if (Math.hypot(s.ax - last.px, s.az - last.pz) > 1e-3) {
      pts.push({
        colIdx: s.colA,
        px: s.ax,
        pz: s.az,
        isStepWallFromPrev:
          s.hadZeroStepBefore ||
          (Math.abs(s.ax - last.px) < 0.08 && Math.abs(s.az - last.pz) > 0.25),
      });
    }
    if (Math.hypot(s.bx - pts[pts.length - 1].px, s.bz - pts[pts.length - 1].pz) > 1e-4) {
      pts.push({
        colIdx: s.colB,
        px: s.bx,
        pz: s.bz,
        isStepWallFromPrev: s.isStep,
      });
    }
  }

  // Self-intersection loop cleanup (handles narrow-trench pinch-offs & shallow steps)
  let cleaned = true;
  let pass = 0;
  while (cleaned && pass++ < 16) {
    cleaned = false;
    outerLoop: for (let i = 0; i < pts.length - 3; i++) {
      const A = pts[i];
      const B = pts[i + 1];
      const minIx = Math.min(A.px, B.px);
      const maxIx = Math.max(A.px, B.px);
      const minIz = Math.min(A.pz, B.pz);
      const maxIz = Math.max(A.pz, B.pz);
      for (let j = i + 2; j < pts.length - 1; j++) {
        const C = pts[j];
        const D = pts[j + 1];
        if (
          Math.max(C.px, D.px) < minIx - 1e-3 ||
          Math.min(C.px, D.px) > maxIx + 1e-3 ||
          Math.max(C.pz, D.pz) < minIz - 1e-3 ||
          Math.min(C.pz, D.pz) > maxIz + 1e-3
        ) {
          continue;
        }
        const hit = intersectSegments2D(
          A.px,
          A.pz,
          B.px,
          B.pz,
          C.px,
          C.pz,
          D.px,
          D.pz
        );
        if (
          hit &&
          hit.t > 1e-3 &&
          hit.t < 1 - 1e-3 &&
          hit.u > 1e-3 &&
          hit.u < 1 - 1e-3
        ) {
          pts.splice(i + 1, j - i, {
            colIdx: C.colIdx,
            px: hit.px,
            pz: hit.pz,
          });
          cleaned = true;
          break outerLoop;
        }
      }
    }
  }

  return pts;
}

/**
 * Splits a base column range into continuous active wafer islands separated by dicing trenches,
 * topologically orders deposited layer signatures across columns, extrudes each contiguous layer run
 * via `offsetPolyline2D`, and splices the resulting stepped/conformal outer polyline cleanly for
 * subsequent layers.
 */
function applyLayeredSurfaceBands(
  columns: WaferEdgeColumn[],
  segListsPerCol: EdgeFilmSegment[][],
  initialPolysPerIsland: { colMin: number; colMax: number; pts: PolyPt[] }[],
  outwardSign: 1 | -1,
  filmScale: number,
  waferCompressScale: number,
  safePxPerMm: number,
  safePxPerVisUm: number,
  bandKeyPrefix: string,
  ignoreFirstSegAirGap: boolean,
  allowApexClose: boolean,
  emitBands: boolean
): { bands: LayerBand[]; endPolys: { colMin: number; colMax: number; pts: PolyPt[] }[] } {
  const nCols = columns.length;
  const bands: LayerBand[] = [];
  const endPolys: { colMin: number; colMax: number; pts: PolyPt[] }[] = [];

  for (let islandIdx = 0; islandIdx < initialPolysPerIsland.length; islandIdx++) {
    const island = initialPolysPerIsland[islandIdx];
    let surfPoly = island.pts.map((p) => ({ ...p }));
    const { colMin, colMax } = island;

    // 1. Assign column-invariant signatures across [colMin..colMax]
    const sigMapPerCol: Map<string, { seg: EdgeFilmSegment; isFirstInCol: boolean }>[] =
      new Array(nCols);
    const sigEdges = new Map<string, Set<string>>();
    const sigFirstCol = new Map<string, number>();
    const sigFirstOrder = new Map<string, number>();
    let orderCounter = 0;

    for (let ci = colMin; ci <= colMax; ci++) {
      const m = new Map<string, { seg: EdgeFilmSegment; isFirstInCol: boolean }>();
      sigMapPerCol[ci] = m;
      const seen = new Map<string, number>();
      const list = segListsPerCol[ci] || [];
      let prevSig: string | null = null;

      for (let li = 0; li < list.length; li++) {
        const seg = list[li];
        const baseKey = `${seg.stepId || 'sub'}::${seg.materialId}::${seg.bondedSubRole || 'film'}::${seg.isMacroWaferCore ? 'core' : 'film'}`;
        const occ = seen.get(baseKey) || 0;
        seen.set(baseKey, occ + 1);
        const sig = `${baseKey}::#${occ}`;

        m.set(sig, { seg, isFirstInCol: li === 0 });
        if (!sigEdges.has(sig)) sigEdges.set(sig, new Set());
        if (!sigFirstCol.has(sig)) sigFirstCol.set(sig, ci);
        if (!sigFirstOrder.has(sig)) sigFirstOrder.set(sig, orderCounter++);

        if (prevSig && prevSig !== sig) {
          sigEdges.get(prevSig)!.add(sig);
        }
        prevSig = sig;
      }
    }

    // 2. Topological sort across all signatures (deterministic tie-break by appearance order)
    const inDeg = new Map<string, number>();
    for (const s of sigEdges.keys()) inDeg.set(s, 0);
    for (const [, dests] of sigEdges) {
      for (const d of dests) {
        inDeg.set(d, (inDeg.get(d) || 0) + 1);
      }
    }

    const ready: string[] = [];
    for (const [s, deg] of inDeg) {
      if (deg === 0) ready.push(s);
    }
    const sortKey = (s: string) =>
      (sigFirstCol.get(s) ?? 0) * 100000 + (sigFirstOrder.get(s) ?? 0);
    ready.sort((a, b) => sortKey(a) - sortKey(b));

    const orderedSigs: string[] = [];
    const visited = new Set<string>();
    while (ready.length > 0) {
      const cur = ready.shift()!;
      if (visited.has(cur)) continue;
      visited.add(cur);
      orderedSigs.push(cur);
      const dests = sigEdges.get(cur);
      if (dests) {
        for (const d of dests) {
          const nd = (inDeg.get(d) || 1) - 1;
          inDeg.set(d, nd);
          if (nd === 0) {
            ready.push(d);
          }
        }
        ready.sort((a, b) => sortKey(a) - sortKey(b));
      }
    }
    if (orderedSigs.length < sigEdges.size) {
      const rem = Array.from(sigEdges.keys())
        .filter((s) => !visited.has(s))
        .sort((a, b) => sortKey(a) - sortKey(b));
      orderedSigs.push(...rem);
    }

    // 3. Extrude each signature in strict topological bottom-to-top order
    const thickPerColPx = new Float64Array(nCols);
    const gapPerColPx = new Float64Array(nCols);

    for (const sig of orderedSigs) {
      // Find contiguous column runs within [colMin..colMax] containing `sig`
      const runs: { cStart: number; cEnd: number }[] = [];
      let rStart = -1;
      for (let ci = colMin; ci <= colMax; ci++) {
        const has = sigMapPerCol[ci]?.has(sig);
        if (has && rStart < 0) rStart = ci;
        if ((!has || ci === colMax) && rStart >= 0) {
          const rEnd = has && ci === colMax ? ci : ci - 1;
          runs.push({ cStart: rStart, cEnd: rEnd });
          rStart = -1;
        }
      }

      for (const { cStart, cEnd } of runs) {
        let repSeg: EdgeFilmSegment | null = null;
        let hasGapInRun = false;
        let hasEdgeBead = false;
        let hasDamaged = false;

        for (let ci = cStart; ci <= cEnd; ci++) {
          const entry = sigMapPerCol[ci].get(sig)!;
          const seg = entry.seg;
          if (!repSeg) repSeg = seg;
          if (seg.isEdgeBead) hasEdgeBead = true;
          if (seg.isDamaged) hasDamaged = true;

          const thickPx =
            computeSegThicknessVisDz(seg, filmScale, waferCompressScale) *
            safePxPerVisUm;
          thickPerColPx[ci] = thickPx;

          const skipGap = ignoreFirstSegAirGap && entry.isFirstInCol;
          const gapPx = skipGap
            ? 0
            : computeSegAirGapVisDz(seg, filmScale, waferCompressScale) *
              safePxPerVisUm;
          gapPerColPx[ci] = gapPx;
          if (gapPx > 0.1) hasGapInRun = true;
        }
        if (!repSeg) continue;

        const stepCov =
          repSeg.stepCoverage !== undefined
            ? repSeg.stepCoverage
            : repSeg.isResist
            ? 0
            : 1.0;

        // Slice `surfPoly` into leftPart (< cStart), midPart [cStart..cEnd], rightPart (> cEnd)
        let idxStart = surfPoly.findIndex((p) => p.colIdx >= cStart);
        if (idxStart < 0) idxStart = surfPoly.length;
        let idxAfter = surfPoly.findIndex((p) => p.colIdx > cEnd);
        if (idxAfter < 0) idxAfter = surfPoly.length;

        const leftPart = surfPoly.slice(0, idxStart);
        const midPart = surfPoly.slice(idxStart, idxAfter);
        const rightPart = surfPoly.slice(idxAfter);

        if (cStart > colMin && leftPart.length > 0 && midPart.length > 0) {
          const xBoundL =
            0.5 * (columns[cStart - 1].xMm + columns[cStart].xMm) * safePxPerMm;
          const pL = leftPart[leftPart.length - 1];
          const pR = midPart[0];
          if (
            Math.abs(pL.px - xBoundL) > 0.05 &&
            Math.abs(pR.px - xBoundL) > 0.05 &&
            pL.px < xBoundL &&
            xBoundL < pR.px
          ) {
            const frac = (xBoundL - pL.px) / Math.max(1e-6, pR.px - pL.px);
            const pzMid = pL.pz + frac * (pR.pz - pL.pz);
            leftPart.push({ colIdx: cStart - 1, px: xBoundL, pz: pzMid });
            midPart.unshift({ colIdx: cStart, px: xBoundL, pz: pzMid });
          } else if (xBoundL <= pL.px + 0.05) {
            midPart.unshift({ colIdx: cStart, px: pL.px, pz: pL.pz });
          } else if (Math.abs(pR.px - xBoundL) <= 0.05 && Math.abs(pL.px - xBoundL) > 0.05) {
            leftPart.push({ colIdx: cStart - 1, px: pR.px, pz: pR.pz });
          }
        }

        if (cEnd < colMax && midPart.length > 0 && rightPart.length > 0) {
          const xBoundR =
            0.5 * (columns[cEnd].xMm + columns[cEnd + 1].xMm) * safePxPerMm;
          const pL = midPart[midPart.length - 1];
          const pR = rightPart[0];
          if (
            Math.abs(pL.px - xBoundR) > 0.05 &&
            Math.abs(pR.px - xBoundR) > 0.05 &&
            pL.px < xBoundR &&
            xBoundR < pR.px
          ) {
            const frac = (xBoundR - pL.px) / Math.max(1e-6, pR.px - pL.px);
            const pzMid = pL.pz + frac * (pR.pz - pL.pz);
            midPart.push({ colIdx: cEnd, px: xBoundR, pz: pzMid });
            rightPart.unshift({ colIdx: cEnd + 1, px: xBoundR, pz: pzMid });
          } else if (xBoundR >= pR.px - 0.05) {
            midPart.push({ colIdx: cEnd, px: pR.px, pz: pR.pz });
          } else if (Math.abs(pL.px - xBoundR) <= 0.05 && Math.abs(pR.px - xBoundR) > 0.05) {
            rightPart.unshift({ colIdx: cEnd + 1, px: pL.px, pz: pL.pz });
          }
        }

        if (midPart.length < 2) {
          surfPoly = [...leftPart, ...midPart, ...rightPart];
          continue;
        }

        const innerPts: PolyPt[] = hasGapInRun
          ? midPart.map((p) => ({
              ...p,
              pz: p.pz + (gapPerColPx[p.colIdx] || 0) * outwardSign,
            }))
          : midPart;

        const endCol = columns[cEnd];
        const apexClosed =
          allowApexClose &&
          cEnd === colMax &&
          !endCol.isDicedThrough &&
          endCol.distFromEdgeMm <= 0.002 &&
          endCol.bevelNormZ <= 0.04;

        const outerPts = offsetPolyline2D(
          innerPts,
          thickPerColPx,
          stepCov,
          outwardSign,
          apexClosed
        );

        if (emitBands && outerPts.length >= 2) {
          const innerMapped = innerPts.map((p) => ({
            x: p.px / safePxPerMm,
            zUm: p.pz / safePxPerVisUm,
          }));
          const outerMapped = outerPts.map((p) => ({
            x: p.px / safePxPerMm,
            zUm: p.pz / safePxPerVisUm,
          }));
          bands.push({
            key: `${bandKeyPrefix}_i${islandIdx}_${cStart}_${sig}`,
            materialId: repSeg.materialId,
            isResist: repSeg.isResist,
            isEdgeBead: hasEdgeBead,
            isDamaged: hasDamaged,
            pointsTop: outwardSign > 0 ? outerMapped : innerMapped,
            pointsBot: outwardSign > 0 ? innerMapped : outerMapped,
          });
        }

        // Splice `outerPts` back into `surfPoly` and tag boundary step walls
        if (leftPart.length > 0 && outerPts.length > 0) {
          const lp = leftPart[leftPart.length - 1];
          const op0 = outerPts[0];
          if (Math.abs(lp.px - op0.px) < 0.15 && Math.abs(lp.pz - op0.pz) > 0.25) {
            outerPts[0] = { ...op0, isStepWallFromPrev: true };
          }
        }
        if (rightPart.length > 0 && outerPts.length > 0) {
          const opL = outerPts[outerPts.length - 1];
          const rp0 = rightPart[0];
          if (Math.abs(opL.px - rp0.px) < 0.15 && Math.abs(opL.pz - rp0.pz) > 0.25) {
            rightPart[0] = { ...rp0, isStepWallFromPrev: true };
          }
        }
        surfPoly = [...leftPart, ...outerPts, ...rightPart];
      }
    }

    endPolys.push({ colMin, colMax, pts: surfPoly });
  }

  return { bands, endPolys };
}

/**
 * Extracts contiguous radial polygons for front/upper/back film layers across columns.
 * Partitions bonded wafer units by `bondedGroupStepId` so each bonded wafer core retains its exact
 * original bevel shape regardless of topography on either wafer, while `applyLayeredSurfaceBands`
 * wraps conformal coatings around vertical topography steps and wafer bevels smoothly in 2D pixel space.
 */
export function buildFilmBands(
  columns: WaferEdgeColumn[],
  side: 'front' | 'upper' | 'back',
  filmScale: number,
  visualHalfWaferUm: number,
  nominalHalfWaferUm: number,
  pxPerMm: number,
  pxPerVisUm: number
): LayerBand[] {
  if (columns.length === 0) return [];
  const waferCompressScale =
    nominalHalfWaferUm > 0 ? visualHalfWaferUm / nominalHalfWaferUm : filmScale;
  const safePxPerMm = Math.max(1e-4, pxPerMm);
  const safePxPerVisUm = Math.max(1e-4, pxPerVisUm);
  const nCols = columns.length;

  // Build active column islands split across through-wafer dicing trenches
  const makeBaseIslands = (
    zFn: (col: WaferEdgeColumn) => number
  ): { colMin: number; colMax: number; pts: PolyPt[] }[] => {
    const islands: { colMin: number; colMax: number; pts: PolyPt[] }[] = [];
    let curPts: PolyPt[] = [];
    let startC = -1;
    for (let ci = 0; ci < nCols; ci++) {
      const col = columns[ci];
      if (col.isDicedThrough) {
        if (curPts.length >= 2) {
          islands.push({ colMin: startC, colMax: ci - 1, pts: curPts });
        }
        curPts = [];
        startC = -1;
      } else {
        if (startC < 0) startC = ci;
        curPts.push({
          colIdx: ci,
          px: col.xMm * safePxPerMm,
          pz: zFn(col) * safePxPerVisUm,
        });
      }
    }
    if (curPts.length >= 2) {
      islands.push({ colMin: startC, colMax: nCols - 1, pts: curPts });
    }
    return islands;
  };

  const upperPolysResult =
    side === 'upper' || side === 'front'
      ? applyLayeredSurfaceBands(
          columns,
          columns.map((c) => c.upperSubstrateLayers),
          makeBaseIslands((c) =>
            computeVisualSubTop(c, visualHalfWaferUm, nominalHalfWaferUm)
          ),
          1,
          filmScale,
          waferCompressScale,
          safePxPerMm,
          safePxPerVisUm,
          'upper',
          false,
          true,
          side === 'upper'
        )
      : null;

  if (side === 'upper') {
    return upperPolysResult?.bands ?? [];
  }

  const isBack = side === 'back';
  const outwardSign: 1 | -1 = isBack ? -1 : 1;
  const initialPolys = isBack
    ? makeBaseIslands((c) =>
        computeVisualSubBot(c, visualHalfWaferUm, nominalHalfWaferUm)
      )
    : upperPolysResult!.endPolys;

  const layersPerCol = columns.map((c) => (isBack ? c.backLayers : c.frontLayers));

  // Collect distinct bondedGroupStepIds in bottom-to-top (inner-to-outer) appearance order
  const bondedGroupOrder: string[] = [];
  const bondedGroupSeen = new Set<string>();
  for (let ci = 0; ci < nCols; ci++) {
    if (columns[ci].isDicedThrough) continue;
    for (const seg of layersPerCol[ci]) {
      if (seg.bondedGroupStepId && !bondedGroupSeen.has(seg.bondedGroupStepId)) {
        bondedGroupSeen.add(seg.bondedGroupStepId);
        bondedGroupOrder.push(seg.bondedGroupStepId);
      }
    }
  }

  // If no bonded units exist on this side, render the whole wafer stack in one 2D conformal pass
  if (bondedGroupOrder.length === 0) {
    return applyLayeredSurfaceBands(
      columns,
      layersPerCol,
      initialPolys,
      outwardSign,
      filmScale,
      waferCompressScale,
      safePxPerMm,
      safePxPerVisUm,
      side,
      false,
      true,
      true
    ).bands;
  }

  const allBands: LayerBand[] = [];

  // Unit 0: Base Wafer A native layers appearing before the first bonded unit
  const baseNativePerCol: EdgeFilmSegment[][] = layersPerCol.map((list) => {
    const firstB = list.findIndex((l) => l.bondedGroupStepId !== undefined);
    return firstB < 0 ? list : list.slice(0, firstB);
  });

  const baseRes = applyLayeredSurfaceBands(
    columns,
    baseNativePerCol,
    initialPolys,
    outwardSign,
    filmScale,
    waferCompressScale,
    safePxPerMm,
    safePxPerVisUm,
    `${side}_base`,
    false,
    true,
    true
  );
  allBands.push(...baseRes.bands);

  let curSurfPolys = baseRes.endPolys;

  // Each Bonded Unit retains its exact original macro bevel + films regardless of topography on Wafer A or Wafer B
  for (let gi = 0; gi < bondedGroupOrder.length; gi++) {
    const gid = bondedGroupOrder[gi];
    const nextGid =
      gi + 1 < bondedGroupOrder.length ? bondedGroupOrder[gi + 1] : null;

    const matingPerCol: EdgeFilmSegment[][] = columns.map(() => []);
    const corePerCol: EdgeFilmSegment[][] = columns.map(() => []);
    const outerPerCol: EdgeFilmSegment[][] = columns.map(() => []);
    const fallbackUnbondedPerCol: EdgeFilmSegment[][] = columns.map(() => []);
    const hasUnitInCol = new Uint8Array(nCols);

    for (let ci = 0; ci < nCols; ci++) {
      if (columns[ci].isDicedThrough) continue;
      const list = layersPerCol[ci];
      let firstIdx = -1;
      let lastIdx = -1;
      for (let li = 0; li < list.length; li++) {
        if (list[li].bondedGroupStepId === gid) {
          if (firstIdx < 0) firstIdx = li;
          lastIdx = li;
        }
      }
      if (firstIdx < 0) {
        // Also check unbonded segments after the previous group if this group is absent in this column
        if (gi === bondedGroupOrder.length - 1) {
          let afterPrev = 0;
          for (let li = list.length - 1; li >= 0; li--) {
            if (list[li].bondedGroupStepId !== undefined) {
              afterPrev = li + 1;
              break;
            }
          }
          fallbackUnbondedPerCol[ci] = list.slice(afterPrev);
        }
        continue;
      }

      hasUnitInCol[ci] = 1;
      for (let li = firstIdx; li <= lastIdx; li++) {
        const seg = list[li];
        if (seg.bondedGroupStepId !== gid) continue;
        if (seg.bondedSubRole === 'mating') matingPerCol[ci].push(seg);
        else if (seg.bondedSubRole === 'core') corePerCol[ci].push(seg);
        else outerPerCol[ci].push(seg);
      }

      // Include post-bonding unbonded layers immediately following this bonded group (up to next group)
      let stopIdx = list.length;
      if (nextGid) {
        const nextFirst = list.findIndex(
          (l, idx) => idx > lastIdx && l.bondedGroupStepId !== undefined
        );
        if (nextFirst >= 0) stopIdx = nextFirst;
      }
      for (let li = lastIdx + 1; li < stopIdx; li++) {
        if (!list[li].bondedGroupStepId) {
          outerPerCol[ci].push(list[li]);
        }
      }
    }

    // Build per-column max outward coordinate of `curSurfPolys`
    const belowOutUmPerCol = new Float64Array(nCols).fill(-Infinity);
    for (const poly of curSurfPolys) {
      for (const pt of poly.pts) {
        const outUm = (pt.pz / safePxPerVisUm) * outwardSign;
        if (outUm > belowOutUmPerCol[pt.colIdx]) {
          belowOutUmPerCol[pt.colIdx] = outUm;
        }
      }
    }

    // Compute rigid unit mating baseline plane across flat contact columns (independent of topography voids/steps)
    let hasFlatUnitRef = false;
    for (let ci = 0; ci < nCols; ci++) {
      if (!hasUnitInCol[ci]) continue;
      const coreSeg = corePerCol[ci][0];
      if (Math.abs(columns[ci].bevelNormZ) >= 0.99 && (coreSeg?.bondedCoreRecessNm || 0) <= 1) {
        hasFlatUnitRef = true;
        break;
      }
    }

    let maxBelowFlatOut = -Infinity;
    let maxMatingFlatVis = 0;
    for (let ci = 0; ci < nCols; ci++) {
      if (!hasUnitInCol[ci]) continue;
      const coreSeg = corePerCol[ci][0];
      const isFlatRef = hasFlatUnitRef
        ? Math.abs(columns[ci].bevelNormZ) >= 0.99 && (coreSeg?.bondedCoreRecessNm || 0) <= 1
        : true;
      if (!isFlatRef) continue;

      if (belowOutUmPerCol[ci] > maxBelowFlatOut) {
        maxBelowFlatOut = belowOutUmPerCol[ci];
      }
      let matingSum = 0;
      for (let mi = 0; mi < matingPerCol[ci].length; mi++) {
        const mSeg = matingPerCol[ci][mi];
        matingSum += computeSegThicknessVisDz(mSeg, filmScale, waferCompressScale);
        if (mi > 0) {
          matingSum += computeSegAirGapVisDz(mSeg, filmScale, waferCompressScale);
        }
      }
      if (matingSum > maxMatingFlatVis) {
        maxMatingFlatVis = matingSum;
      }
    }
    if (!Number.isFinite(maxBelowFlatOut)) maxBelowFlatOut = 0;

    const unitMatingPlaneOutUm = maxBelowFlatOut + maxMatingFlatVis;
    const hasCoreInUnit = corePerCol.some((c) => c.length > 0);

    // Split active columns containing this bonded unit into contiguous islands
    const unitIslands: { colMin: number; colMax: number }[] = [];
    let uStart = -1;
    for (let ci = 0; ci < nCols; ci++) {
      if (hasUnitInCol[ci] && uStart < 0) uStart = ci;
      if ((!hasUnitInCol[ci] || ci === nCols - 1) && uStart >= 0) {
        const uEnd = hasUnitInCol[ci] && ci === nCols - 1 ? ci : ci - 1;
        if (uEnd > uStart) unitIslands.push({ colMin: uStart, colMax: uEnd });
        uStart = -1;
      }
    }

    const coreInnerPolys: { colMin: number; colMax: number; pts: PolyPt[] }[] = [];
    const coreOuterPolys: { colMin: number; colMax: number; pts: PolyPt[] }[] = [];

    if (hasCoreInUnit) {
      for (let uIdx = 0; uIdx < unitIslands.length; uIdx++) {
        const { colMin, colMax } = unitIslands[uIdx];
        const innerPts: PolyPt[] = [];
        const outerPts: PolyPt[] = [];
        const bandBot: { x: number; zUm: number }[] = [];
        const bandTop: { x: number; zUm: number }[] = [];
        let coreMatId = '';
        let coreStepId = gid;
        let isDamaged = false;

        for (let ci = colMin; ci <= colMax; ci++) {
          const coreSeg = corePerCol[ci][0];
          if (!coreSeg) continue;
          coreMatId = coreSeg.materialId;
          coreStepId = coreSeg.stepId || gid;
          if (coreSeg.isDamaged) isDamaged = true;

          const recessVisUm =
            ((coreSeg.bondedCoreRecessNm || 0) / 1000) * waferCompressScale;
          const thickVisUm = computeSegThicknessVisDz(
            coreSeg,
            filmScale,
            waferCompressScale
          );
          const innerOutUm = unitMatingPlaneOutUm + recessVisUm;
          const outerOutUm = innerOutUm + thickVisUm;
          const zInnerUm = innerOutUm * outwardSign;
          const zOuterUm = outerOutUm * outwardSign;

          innerPts.push({
            colIdx: ci,
            px: columns[ci].xMm * safePxPerMm,
            pz: zInnerUm * safePxPerVisUm,
          });
          outerPts.push({
            colIdx: ci,
            px: columns[ci].xMm * safePxPerMm,
            pz: zOuterUm * safePxPerVisUm,
          });
          bandTop.push({
            x: columns[ci].xMm,
            zUm: outwardSign > 0 ? zOuterUm : zInnerUm,
          });
          bandBot.push({
            x: columns[ci].xMm,
            zUm: outwardSign > 0 ? zInnerUm : zOuterUm,
          });
        }

        if (bandTop.length >= 2 && coreMatId) {
          allBands.push({
            key: `${side}_bond_${gi}_core_${uIdx}_${coreStepId}_${coreMatId}`,
            materialId: coreMatId,
            isDamaged,
            pointsTop: bandTop,
            pointsBot: bandBot,
          });
        }
        if (innerPts.length >= 2) {
          coreInnerPolys.push({ colMin, colMax, pts: innerPts });
          coreOuterPolys.push({ colMin, colMax, pts: outerPts });
        }
      }

      // Render Wafer B's mating-face films growing from rigid coreInner toward Wafer A
      const matingRevPerCol = matingPerCol.map((list) => [...list].reverse());
      const matingRes = applyLayeredSurfaceBands(
        columns,
        matingRevPerCol,
        coreInnerPolys,
        (outwardSign * -1) as 1 | -1,
        filmScale,
        waferCompressScale,
        safePxPerMm,
        safePxPerVisUm,
        `${side}_bond_${gi}_mating`,
        true,
        true,
        true
      );
      allBands.push(...matingRes.bands);
    } else {
      // Non-macro custom sheet bonding (no wafer core): keep rigid flat reference plane across Wafer A voids
      for (const { colMin, colMax } of unitIslands) {
        const flatPts: PolyPt[] = [];
        for (let ci = colMin; ci <= colMax; ci++) {
          flatPts.push({
            colIdx: ci,
            px: columns[ci].xMm * safePxPerMm,
            pz: maxBelowFlatOut * outwardSign * safePxPerVisUm,
          });
        }
        coreOuterPolys.push({ colMin, colMax, pts: flatPts });
        for (let ci = colMin; ci <= colMax; ci++) {
          outerPerCol[ci] = [...matingPerCol[ci], ...outerPerCol[ci]];
        }
      }
    }

    // Render Wafer B's outer films + post-bond deposited films from rigid coreOuter outward
    const outerRes = applyLayeredSurfaceBands(
      columns,
      outerPerCol,
      coreOuterPolys,
      outwardSign,
      filmScale,
      waferCompressScale,
      safePxPerMm,
      safePxPerVisUm,
      `${side}_bond_${gi}_outer`,
      !hasCoreInUnit,
      hasCoreInUnit,
      true
    );
    allBands.push(...outerRes.bands);

    // If any columns didn't receive this bonded unit, still render trailing unbonded layers on prior surface
    if (fallbackUnbondedPerCol.some((l) => l.length > 0)) {
      const fbRes = applyLayeredSurfaceBands(
        columns,
        fallbackUnbondedPerCol,
        curSurfPolys,
        outwardSign,
        filmScale,
        waferCompressScale,
        safePxPerMm,
        safePxPerVisUm,
        `${side}_bond_${gi}_fb`,
        false,
        true,
        true
      );
      allBands.push(...fbRes.bands);
      curSurfPolys = [...outerRes.endPolys, ...fbRes.endPolys];
    } else {
      curSurfPolys = outerRes.endPolys;
    }
  }

  return allBands;
}
