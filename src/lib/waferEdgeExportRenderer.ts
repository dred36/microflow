/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  Material,
  ProcessFlow,
  SimulationProjectContext,
} from '../types/microfab';
import {
  EdgeFilmSegment,
  WaferEdgeColumn,
  WaferEdgeSimulationResult,
  WaferEdgeStepSnapshot,
  simulateWaferEdge,
} from './waferEdgeSimulator';
import {
  LayerBand,
  buildFilmBands,
  computeSegAirGapVisDz,
  computeSegThicknessVisDz,
  computeStackZEnvelope,
  computeVisualSubBot,
  computeVisualSubTop,
} from './waferEdgeGeometry';
import { getMaterialById, getMaterialLegendLabel, DEFAULT_MATERIALS } from './materials';
import { formatThickness, ThicknessUnit } from './units';

export type WaferEdgeFocusView = 'full-bevel' | 'top-shoulder' | 'bottom-shoulder';

export interface WaferEdgeExportOptions {
  theme: 'paper' | 'dark';
  renderMode: 'hatch' | 'solid';
  showOutlines: boolean;
  showLegend: boolean;
  legendFormulaOnly?: boolean;
  focusView?: WaferEdgeFocusView;
  showHardwareOverlays?: boolean;
  showAnnotations?: boolean;
  filmMagnify?: 'auto' | number;
  thicknessUnit: ThicknessUnit;
  /** Optional step index (defaults to final step snapshot in flow). */
  stepIndex?: number;
  /** When true (or when stepIndex is omitted), subtitle prefixes "Final State". */
  isFinalSnapshot?: boolean;
  /** Optional override for the top-left subtitle line. */
  subtitleOverride?: string;
  /** Optional project context for bonded wafer geometries. */
  projectContext?: SimulationProjectContext;
  /** Optional label shown in the top-right badge (e.g. substrate name). */
  substrateLabel?: string;
  /** Optional precomputed wafer-edge simulation to avoid re-running per slide. */
  precomputedSim?: WaferEdgeSimulationResult;
  /** Optional unique ID suffix for SVG clipPath/pattern IDs. */
  idSuffix?: string;
  /** Optional font scale multiplier (default 1.0). */
  fontScale?: number;
}

export interface RenderedWaferEdgeSvg {
  svg: string;
  width: number;
  height: number;
  snapshotTitle: string;
  stepCount: number;
}

function escapeXml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapEdgeLines(
  text: string,
  maxWidthPx: number,
  fontSizePx: number,
  charFactor: number,
  maxLines: number
): string[] {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const estCharW = Math.max(2.5, fontSizePx * charFactor);
  const maxChars = Math.max(6, Math.floor(maxWidthPx / estCharW));
  if (clean.length <= maxChars) return [clean];
  const words = clean.split(' ');
  const lines: string[] = [];
  let i = 0;
  while (i < words.length && lines.length < maxLines) {
    const isLast = lines.length === maxLines - 1;
    let line = words[i];
    i++;
    while (i < words.length) {
      const candidate = `${line} ${words[i]}`;
      if (candidate.length <= maxChars) {
        line = candidate;
        i++;
      } else {
        break;
      }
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

function buildEdgePatternDefs(materials: Material[], prefix: string): string {
  const materialIds = new Set(materials.map((m) => m.id));
  const patternMaterials = [
    ...materials,
    ...DEFAULT_MATERIALS.filter((m) => !materialIds.has(m.id)),
  ];

  const entries = patternMaterials.map((mat) => {
    const pid = `${prefix}${escapeXml(mat.id)}`;
    const baseColor = escapeXml(mat.color || '#64748b');
    let overlay = '';
    switch (mat.pattern) {
      case 'diagonal-right':
        overlay = `<line x1="0" y1="0" x2="12" y2="12" stroke="#000" stroke-width="1.2" stroke-opacity="0.22" />`;
        break;
      case 'diagonal-left':
        overlay = `<line x1="12" y1="0" x2="0" y2="12" stroke="#000" stroke-width="1.2" stroke-opacity="0.22" />`;
        break;
      case 'crosshatch':
        overlay = `<path d="M 0 0 L 12 12 M 12 0 L 0 12" stroke="#000" stroke-width="1" stroke-opacity="0.24" />`;
        break;
      case 'dots':
        overlay = `<circle cx="6" cy="6" r="1.5" fill="#000" fill-opacity="0.25" />`;
        break;
      case 'horizontal':
        overlay = `<line x1="0" y1="6" x2="12" y2="6" stroke="#000" stroke-width="1" stroke-opacity="0.22" />`;
        break;
      case 'vertical':
        overlay = `<line x1="6" y1="0" x2="6" y2="12" stroke="#000" stroke-width="1" stroke-opacity="0.22" />`;
        break;
      case 'stipple':
        overlay = `<circle cx="3" cy="3" r="1" fill="#000" fill-opacity="0.25" /><circle cx="9" cy="9" r="1" fill="#000" fill-opacity="0.25" />`;
        break;
      default:
        break;
    }
    return `<pattern id="${pid}" width="12" height="12" patternUnits="userSpaceOnUse"><rect width="12" height="12" fill="${baseColor}" />${overlay}</pattern>`;
  });

  return entries.join('');
}

function bandToPath(
  band: LayerBand,
  mapX: (xMm: number) => number,
  mapZ: (zUm: number) => number
): string {
  const topStr = band.pointsTop
    .map((p) => `${mapX(p.x).toFixed(1)},${mapZ(p.zUm).toFixed(1)}`)
    .join(' L ');
  const botStr = [...band.pointsBot]
    .reverse()
    .map((p) => `${mapX(p.x).toFixed(1)},${mapZ(p.zUm).toFixed(1)}`)
    .join(' L ');
  return `M ${topStr} L ${botStr} Z`;
}

export function getWaferEdgeLegendMaterials(
  flow: ProcessFlow,
  stepIndex?: number,
  projectContext?: SimulationProjectContext,
  precomputedSim?: WaferEdgeSimulationResult
): Material[] {
  const simResult =
    precomputedSim ?? simulateWaferEdge(flow, undefined, projectContext);
  const snapshots = simResult.snapshots;
  let activeSnapshot: WaferEdgeStepSnapshot = snapshots[snapshots.length - 1];
  if (stepIndex !== undefined) {
    const exact = snapshots.find((s) => s.stepIndex === stepIndex);
    if (exact) {
      activeSnapshot = exact;
    } else if (stepIndex < 0 && snapshots[0]) {
      activeSnapshot = snapshots[0];
    }
  }
  if (!activeSnapshot) return [];

  const seen = new Set<string>();
  const out: Material[] = [];
  const addMat = (matId: string) => {
    if (!matId || seen.has(matId)) return;
    seen.add(matId);
    out.push(getMaterialById(flow.materials, matId));
  };

  const hasSub = activeSnapshot.columns.some(
    (c) => (c.subTopUm ?? 0) > (c.subBotUm ?? 0)
  );
  if (hasSub) addMat(simResult.baseSubMaterialId);
  for (const c of activeSnapshot.columns) {
    for (const l of c.upperSubstrateLayers) {
      if (l.thicknessNm > 0) addMat(l.materialId);
    }
    for (const l of c.backLayers) {
      if (l.thicknessNm > 0) addMat(l.materialId);
    }
    for (const l of c.frontLayers) {
      if (l.thicknessNm > 0) addMat(l.materialId);
    }
  }
  return out;
}

export function renderWaferEdgeSvg(
  flow: ProcessFlow,
  options: WaferEdgeExportOptions
): RenderedWaferEdgeSvg {
  const simResult =
    options.precomputedSim ?? simulateWaferEdge(flow, undefined, options.projectContext);
  const snapshots = simResult.snapshots;
  const fallbackSnap = snapshots[snapshots.length - 1];
  let activeSnapshot: WaferEdgeStepSnapshot = fallbackSnap;
  if (options.stepIndex !== undefined) {
    const exact = snapshots.find((s) => s.stepIndex === options.stepIndex);
    if (exact) {
      activeSnapshot = exact;
    } else if (options.stepIndex < 0 && snapshots[0]) {
      activeSnapshot = snapshots[0];
    }
  }

  const isPaper = options.theme === 'paper';
  const focusView: WaferEdgeFocusView = options.focusView || 'full-bevel';
  const showHardware = options.showHardwareOverlays !== false;
  const showAnnotations = options.showAnnotations !== false;
  const filmMagnify = options.filmMagnify ?? 'auto';
  const renderMode = options.renderMode;
  const showOutlines = options.showOutlines;

  // Fixed literal hex palettes (100% independent of app UI theme)
  const bg = isPaper ? '#FFFFFF' : '#060A12';
  const plotBg = isPaper ? '#F8FAFC' : '#050B18';
  const plotBorder = isPaper ? '#CBD5E1' : '#1E293B';
  const gridMinor = isPaper ? '#E2E8F0' : '#0F172A';
  const gridMajor = isPaper ? '#64748B' : '#475569';
  const textPrimary = isPaper ? '#0F172A' : '#F1F5F9';
  const textSecondary = isPaper ? '#334155' : '#CBD5E1';
  const textMuted = isPaper ? '#475569' : '#94A3B8';
  const bevelDash = isPaper ? '#94A3B8' : '#334155';
  const ebrText = isPaper ? '#0E7490' : '#A5F3FC';
  const ebrFill = isPaper ? '#ECFEFF' : '#083344';
  const ebrStroke = isPaper ? '#0891B2' : '#22D3EE';
  const ringText = isPaper ? '#B45309' : '#FDE68A';
  const ringFill = isPaper ? '#FEF3C7' : '#451A03';
  const ringStroke = isPaper ? '#D97706' : '#F59E0B';
  const shieldText = isPaper ? '#6D28D9' : '#DDD6FE';
  const shieldFill = isPaper ? '#EDE9FE' : '#2E1065';
  const shieldStroke = isPaper ? '#7C3AED' : '#A78BFA';
  const defectRed = isPaper ? '#E11D48' : '#FB7185';
  const defectAmber = isPaper ? '#D97706' : '#FBBF24';

  const fs = Math.max(0.7, Math.min(1.6, options.fontScale ?? 1));
  const fsz = (base: number) => +(base * fs).toFixed(2);

  const SVG_W = 960;
  const PAD_L = 56;
  const PAD_R = 76;
  const titleFont = fsz(14);
  const subFont = fsz(10.5);
  const badgeFont = fsz(10.5);
  const metaRightFont = fsz(10);
  const focusLabel =
    focusView === 'bottom-shoulder'
      ? 'Bottom Shoulder'
      : focusView === 'top-shoulder'
      ? 'Top Shoulder'
      : 'Full Bevel';

  const headerTitleRaw = options.substrateLabel
    ? `${options.substrateLabel} · Wafer Edge & Bevel`
    : 'Wafer Edge & Bevel Profile';
  const baseSubMatPre = getMaterialById(flow.materials, simResult.baseSubMaterialId);
  const showFinalPrefix = options.isFinalSnapshot ?? options.stepIndex === undefined;
  const snapSubtitleRaw = options.subtitleOverride
    ? options.subtitleOverride
    : activeSnapshot.stepIndex >= 0
    ? `${showFinalPrefix ? 'Final State · ' : ''}Step ${activeSnapshot.stepIndex + 1}: ${activeSnapshot.title}`
    : `Starting Substrate (${baseSubMatPre.name})`;
  // Compute film scale early so right-hand badge text is exact
  const badgeTextPreview = `${focusLabel} · Film ${
    filmMagnify === 'auto' ? '99.9' : filmMagnify.toFixed(1)
  }× · Bevel ${simResult.config.bevelWidthMm.toFixed(2)} mm`;
  const metaRightRaw = `Wafer Ø ${simResult.config.diameterMm} mm · ${simResult.config.bevelProfile} bevel · ${+simResult.nominalWaferThicknessUm.toFixed(1)} µm thick`;

  const innerHeaderW = SVG_W - PAD_L - 18;
  const leftHeaderW = Math.floor(innerHeaderW * 0.54);
  const rightHeaderW = innerHeaderW - leftHeaderW - 18;
  const titleLines = wrapEdgeLines(headerTitleRaw, leftHeaderW, titleFont, 0.56, 2);
  const subLines = wrapEdgeLines(snapSubtitleRaw, leftHeaderW, subFont, 0.61, 4);
  const rightBadgeLines = wrapEdgeLines(badgeTextPreview, rightHeaderW, badgeFont, 0.61, 2);
  const rightMetaLines = wrapEdgeLines(metaRightRaw, rightHeaderW, metaRightFont, 0.61, 2);

  const titleLineH = Math.ceil(titleFont * 1.24);
  const subLineH = Math.ceil(subFont * 1.26);
  const rightBadgeLineH = Math.ceil(badgeFont * 1.26);
  const rightMetaLineH = Math.ceil(metaRightFont * 1.26);
  const leftBlockH =
    12 + titleLines.length * titleLineH + 4 + subLines.length * subLineH;
  const rightBlockH =
    12 + rightBadgeLines.length * rightBadgeLineH + 4 + rightMetaLines.length * rightMetaLineH;
  const hwPillH = Math.max(17, Math.ceil(fsz(9) * 1.65));
  const hwPillReserve = showHardware ? hwPillH + 10 : 12;
  const PAD_T = Math.max(74, Math.max(leftBlockH, rightBlockH) + hwPillReserve + 4);
  const xTickFont = fsz(10);
  const xCapLines = wrapEdgeLines(
    'Radial Distance Inward from Wafer Apex (mm) · Interior Die Field ← → Wafer Bevel Apex',
    SVG_W - PAD_L - 18,
    xTickFont,
    0.61,
    2
  );
  const xCapLineH = Math.ceil(xTickFont * 1.28);
  const PAD_B = Math.max(46, Math.ceil(xTickFont * 1.6) + 12 + xCapLines.length * xCapLineH + 6);
  const PLOT_H = 340;
  const legendCols = fs >= 1.35 ? 2 : fs >= 1.12 ? 3 : 4;

  const baseSubMat = getMaterialById(flow.materials, simResult.baseSubMaterialId);
  const cols = activeSnapshot.columns;
  const spanMm = simResult.config.viewSpanMm;
  const plotW = SVG_W - PAD_L - PAD_R;
  const mapX = (xMm: number) => PAD_L + (xMm / Math.max(0.05, spanMm)) * plotW;

  const nominalHalfUm = simResult.nominalWaferThicknessUm / 2;
  const thicknessRatio = Math.max(
    0.12,
    Math.min(2.2, simResult.nominalWaferThicknessUm / 725)
  );
  const visualHalfWaferUm = Math.max(
    10,
    Math.min(44, 30 * Math.pow(thicknessRatio, 0.52))
  );

  // Max thin-film thickness across snapshots for consistent auto scale
  let maxFrontNm = 400;
  let maxBackNm = 400;
  const microGapNm = (l: EdgeFilmSegment) => {
    const g = l.airGapBelowNm || 0;
    if (g <= 0) return 0;
    if (l.macroAirGapBelowNm !== undefined) {
      return Math.max(0, g - l.macroAirGapBelowNm);
    }
    return g < 15000 ? g : 0;
  };
  for (const snap of snapshots) {
    for (const col of snap.columns) {
      const fSum =
        col.frontLayers.reduce(
          (a, l) => a + (l.isMacroWaferCore ? 0 : l.thicknessNm) + microGapNm(l),
          0
        ) + col.upperSubstrateLayers.reduce((a, l) => a + l.thicknessNm, 0);
      const bSum = col.backLayers.reduce(
        (a, l) => a + (l.isMacroWaferCore ? 0 : l.thicknessNm) + microGapNm(l),
        0
      );
      if (fSum > maxFrontNm) maxFrontNm = fSum;
      if (bSum > maxBackNm) maxBackNm = bSum;
    }
  }
  const effectiveFilmScale =
    filmMagnify === 'auto'
      ? Math.max(1.5, Math.min(28, 16 / Math.max(0.25, Math.max(maxFrontNm, maxBackNm) / 1000)))
      : filmMagnify;

  const { peakTop, peakBot } = computeStackZEnvelope(
    cols,
    effectiveFilmScale,
    visualHalfWaferUm,
    nominalHalfUm
  );
  const baseMin =
    focusView === 'top-shoulder'
      ? -4
      : focusView === 'bottom-shoulder'
      ? -visualHalfWaferUm - 26
      : -visualHalfWaferUm - 18;
  const baseMax =
    focusView === 'bottom-shoulder'
      ? 4
      : focusView === 'top-shoulder'
      ? visualHalfWaferUm + 26
      : visualHalfWaferUm + 24;
  const zMinVis = focusView === 'top-shoulder' ? baseMin : Math.min(baseMin, peakBot - 5);
  const zMaxVis = focusView === 'bottom-shoulder' ? baseMax : Math.max(baseMax, peakTop + 6);
  const mapZ = (zUm: number) => {
    const t = (zUm - zMinVis) / Math.max(1, zMaxVis - zMinVis);
    return PAD_T + PLOT_H * (1 - t);
  };

  const pxPerMm = plotW / Math.max(0.1, spanMm);
  const pxPerVisUm = PLOT_H / Math.max(1, zMaxVis - zMinVis);

  const upperBands = buildFilmBands(
    cols,
    'upper',
    effectiveFilmScale,
    visualHalfWaferUm,
    nominalHalfUm,
    pxPerMm,
    pxPerVisUm
  );
  const frontBands = buildFilmBands(
    cols,
    'front',
    effectiveFilmScale,
    visualHalfWaferUm,
    nominalHalfUm,
    pxPerMm,
    pxPerVisUm
  );
  const backBands = buildFilmBands(
    cols,
    'back',
    effectiveFilmScale,
    visualHalfWaferUm,
    nominalHalfUm,
    pxPerMm,
    pxPerVisUm
  );

  // Substrate bevel paths (split at through-wafer dicing kerfs)
  const substratePaths: string[] = [];
  let run: WaferEdgeColumn[] = [];
  const flushSub = () => {
    if (run.length >= 2) {
      const topPts = run.map((c) => {
        const r = nominalHalfUm > 0 ? c.subTopUm / nominalHalfUm : c.bevelNormZ;
        return `${mapX(c.xMm).toFixed(1)},${mapZ(r * visualHalfWaferUm).toFixed(1)}`;
      });
      const botPts = [...run].reverse().map((c) => {
        const r = nominalHalfUm > 0 ? c.subBotUm / nominalHalfUm : -c.bevelNormZ;
        return `${mapX(c.xMm).toFixed(1)},${mapZ(r * visualHalfWaferUm).toFixed(1)}`;
      });
      substratePaths.push(`M ${topPts.join(' L ')} L ${botPts.join(' L ')} Z`);
    }
    run = [];
  };
  for (const c of cols) {
    if (c.isDicedThrough || c.subTopUm - c.subBotUm <= 0.02) {
      flushSub();
    } else {
      run.push(c);
    }
  }
  flushSub();

  // Deduplicated visible materials for legend
  const legendMaterials: Material[] = [];
  if (options.showLegend) {
    const seen = new Set<string>();
    const addMat = (matId: string) => {
      if (!seen.has(matId)) {
        seen.add(matId);
        legendMaterials.push(getMaterialById(flow.materials, matId));
      }
    };
    if (substratePaths.length > 0) addMat(baseSubMat.id);
    for (const b of upperBands) addMat(b.materialId);
    for (const b of backBands) addMat(b.materialId);
    for (const b of frontBands) addMat(b.materialId);
  }

  const legendFont = fsz(10);
  const legColW = (SVG_W - PAD_L - 18) / legendCols;
  const legLineH = Math.ceil(legendFont * 1.26);
  const legendWrapped = legendMaterials.map((mat) =>
    wrapEdgeLines(
      getMaterialLegendLabel(mat, options.legendFormulaOnly),
      Math.max(80, legColW - 26),
      legendFont,
      0.56,
      2
    )
  );
  const legendRows =
    options.showLegend && legendMaterials.length > 0
      ? Math.ceil(legendMaterials.length / legendCols)
      : 0;
  const legendRowHeights: number[] = [];
  for (let r = 0; r < legendRows; r++) {
    let maxLines = 1;
    for (let c = 0; c < legendCols; c++) {
      const idx = r * legendCols + c;
      if (idx < legendWrapped.length && legendWrapped[idx].length > maxLines) {
        maxLines = legendWrapped[idx].length;
      }
    }
    legendRowHeights.push(Math.max(20, Math.ceil(maxLines * legLineH + 8)));
  }
  const legendH =
    legendRows > 0 ? 18 + legendRowHeights.reduce((sum, h) => sum + h, 0) : 0;
  const SVG_H = PAD_T + PLOT_H + PAD_B + legendH;

  const patPrefix = `edge_mat_${options.idSuffix ? `${options.idSuffix}_` : ''}`;
  const clipId = `we_clip_${Math.round(flow.substrateWidth)}_${Math.max(0, activeSnapshot.stepIndex + 1)}_${focusView}${options.idSuffix ? `_${options.idSuffix}` : ''}`;
  const hw = activeSnapshot.hardware;
  const apexX = mapX(spanMm);
  const ebrCutX =
    hw.ebrActive && hw.ebrWidthMm !== undefined ? mapX(spanMm - hw.ebrWidthMm) : null;
  const ringCutX =
    hw.edgeRingActive && hw.edgeRingExclusionMm !== undefined
      ? mapX(spanMm - hw.edgeRingExclusionMm)
      : null;
  const shadowCutX =
    hw.shadowShieldActive && hw.shadowShieldWidthMm !== undefined
      ? mapX(spanMm - hw.shadowShieldWidthMm)
      : null;

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SVG_W} ${SVG_H}" width="${SVG_W}" height="${SVG_H}" font-family="'Plus Jakarta Sans', 'Segoe UI', Arial, sans-serif">`
  );
  parts.push(`<defs>`);
  parts.push(buildEdgePatternDefs(flow.materials, patPrefix));
  parts.push(
    `<clipPath id="${clipId}"><rect x="${PAD_L}" y="${PAD_T}" width="${plotW + PAD_R - 14}" height="${PLOT_H}" /></clipPath>`
  );
  parts.push(`</defs>`);

  // Outer card background
  parts.push(`<rect x="0" y="0" width="${SVG_W}" height="${SVG_H}" rx="8" fill="${bg}" />`);

  // Title header bar above plot (word-wrapped into non-overlapping left/right columns)
  const titleTspans = titleLines
    .map(
      (ln, i) =>
        `<tspan x="${PAD_L}" y="${(12 + titleFont + i * titleLineH).toFixed(1)}">${escapeXml(ln)}</tspan>`
    )
    .join('');
  parts.push(
    `<text fill="${textPrimary}" font-size="${titleFont}" font-weight="700">${titleTspans}</text>`
  );
  const subStartY = 12 + titleLines.length * titleLineH + 4;
  const subTspans = subLines
    .map(
      (ln, i) =>
        `<tspan x="${PAD_L}" y="${(subStartY + subFont + i * subLineH).toFixed(1)}">${escapeXml(ln)}</tspan>`
    )
    .join('');
  parts.push(
    `<text fill="${textMuted}" font-size="${subFont}" font-family="'JetBrains Mono', ui-monospace, monospace">${subTspans}</text>`
  );
  const badgeText = `${focusLabel} · Film ${effectiveFilmScale.toFixed(1)}× · Bevel ${simResult.config.bevelWidthMm.toFixed(2)} mm`;
  const badgeLinesFinal = wrapEdgeLines(badgeText, rightHeaderW, badgeFont, 0.61, 2);
  const rBadgeTspans = badgeLinesFinal
    .map(
      (ln, i) =>
        `<tspan x="${SVG_W - 18}" y="${(12 + badgeFont + i * rightBadgeLineH).toFixed(1)}">${escapeXml(ln)}</tspan>`
    )
    .join('');
  parts.push(
    `<text text-anchor="end" fill="${textSecondary}" font-size="${badgeFont}" font-family="'JetBrains Mono', ui-monospace, monospace" font-weight="600">${rBadgeTspans}</text>`
  );
  const rMetaStartY = 12 + badgeLinesFinal.length * rightBadgeLineH + 4;
  const rMetaTspans = rightMetaLines
    .map(
      (ln, i) =>
        `<tspan x="${SVG_W - 18}" y="${(rMetaStartY + metaRightFont + i * rightMetaLineH).toFixed(1)}">${escapeXml(ln)}</tspan>`
    )
    .join('');
  parts.push(
    `<text text-anchor="end" fill="${textMuted}" font-size="${metaRightFont}" font-family="'JetBrains Mono', ui-monospace, monospace">${rMetaTspans}</text>`
  );

  // Blueprint plot background
  parts.push(
    `<rect x="${PAD_L}" y="${PAD_T}" width="${plotW + PAD_R - 14}" height="${PLOT_H}" fill="${plotBg}" stroke="${plotBorder}" stroke-width="1" />`
  );

  // Radial ruler grid & ticks
  const tickStep = fs >= 1.35 && spanMm >= 4 ? 2 : 1;
  for (let dMm = 0; dMm <= Math.floor(spanMm); dMm += 1) {
    const gx = mapX(spanMm - dMm);
    const stroke = dMm === 0 ? gridMajor : gridMinor;
    const dash = dMm === 0 ? ' stroke-dasharray="4 3"' : '';
    parts.push(
      `<line x1="${gx.toFixed(1)}" y1="${PAD_T}" x2="${gx.toFixed(1)}" y2="${PAD_T + PLOT_H}" stroke="${stroke}" stroke-width="${dMm === 0 ? 1.2 : 1}"${dash} />`
    );
    if (dMm % tickStep === 0 || dMm === 0) {
      parts.push(
        `<text x="${gx.toFixed(1)}" y="${(PAD_T + PLOT_H + 6 + xTickFont).toFixed(1)}" text-anchor="middle" fill="${textMuted}" font-size="${xTickFont}" font-family="'JetBrains Mono', ui-monospace, monospace">${dMm} mm</text>`
      );
    }
  }

  const xCapStartY = PAD_T + PLOT_H + Math.ceil(xTickFont * 1.6) + 8;
  const xCapTspans = xCapLines
    .map(
      (ln, i) =>
        `<tspan x="${(PAD_L + plotW / 2).toFixed(1)}" y="${(xCapStartY + xTickFont + i * xCapLineH).toFixed(1)}">${escapeXml(ln)}</tspan>`
    )
    .join('');
  parts.push(
    `<text text-anchor="middle" fill="${textMuted}" font-size="${xTickFont}" font-family="'JetBrains Mono', ui-monospace, monospace">${xCapTspans}</text>`
  );

  // Bevel shoulder dashed marker
  const bevelX = mapX(spanMm - simResult.config.bevelWidthMm);
  parts.push(
    `<line x1="${bevelX.toFixed(1)}" y1="${PAD_T}" x2="${bevelX.toFixed(1)}" y2="${PAD_T + PLOT_H}" stroke="${bevelDash}" stroke-width="1" stroke-dasharray="2 3" />`
  );
  const bevelNoteFont = fsz(9);
  const bevelNoteTop = PAD_T + Math.max(14, Math.ceil(fsz(9.5) * 1.5) + 14);
  parts.push(
    `<text x="${(bevelX - 4).toFixed(1)}" y="${bevelNoteTop.toFixed(1)}" text-anchor="end" fill="${textMuted}" font-size="${bevelNoteFont}" font-family="'JetBrains Mono', ui-monospace, monospace">Bevel (${simResult.config.bevelWidthMm.toFixed(2)} mm) →</text>`
  );

  // Hardware overlays (scaled pill widths & clamped inside SVG bounds)
  const clampPillCenter = (cx: number, w: number) =>
    Math.max(PAD_L + w / 2 + 2, Math.min(SVG_W - 18 - w / 2, cx));
  const hwFont = fsz(8.8);
  const hwPillY = PAD_T - hwPillH - 3;

  if (showHardware && hw.ebrActive && ebrCutX !== null) {
    parts.push(
      `<rect x="${ebrCutX.toFixed(1)}" y="${PAD_T}" width="${Math.max(4, apexX - ebrCutX).toFixed(1)}" height="${PLOT_H}" fill="#06B6D4" fill-opacity="0.08" />`
    );
    parts.push(
      `<line x1="${ebrCutX.toFixed(1)}" y1="${PAD_T}" x2="${ebrCutX.toFixed(1)}" y2="${PAD_T + PLOT_H}" stroke="${ebrStroke}" stroke-width="1.5" stroke-dasharray="5 3" />`
    );
    const ebrTxt = `EBR ${hw.ebrWidthMm?.toFixed(2)} mm`;
    const ebrW = Math.max(76, Math.ceil(ebrTxt.length * hwFont * 0.64 + 16));
    const midX = clampPillCenter((ebrCutX + apexX) / 2, ebrW);
    parts.push(
      `<g transform="translate(${midX.toFixed(1)}, ${hwPillY})"><rect x="${(-ebrW / 2).toFixed(1)}" y="0" width="${ebrW}" height="${hwPillH}" rx="3" fill="${ebrFill}" stroke="${ebrStroke}" stroke-width="1" /><text x="0" y="${(hwPillH / 2 + hwFont * 0.34).toFixed(1)}" text-anchor="middle" fill="${ebrText}" font-size="${hwFont}" font-family="'JetBrains Mono', ui-monospace, monospace" font-weight="600">${escapeXml(ebrTxt)}</text></g>`
    );
  }

  if (showHardware && hw.edgeRingActive && ringCutX !== null) {
    parts.push(
      `<rect x="${ringCutX.toFixed(1)}" y="${PAD_T}" width="${Math.max(4, apexX - ringCutX + 26).toFixed(1)}" height="${PLOT_H}" fill="#F59E0B" fill-opacity="0.07" />`
    );
    parts.push(
      `<line x1="${ringCutX.toFixed(1)}" y1="${PAD_T}" x2="${ringCutX.toFixed(1)}" y2="${PAD_T + PLOT_H}" stroke="${ringStroke}" stroke-width="1.5" stroke-dasharray="4 3" />`
    );
    const ringLabel =
      hw.edgeRingType === 'clamp-ring'
        ? 'Clamp Ring'
        : hw.edgeRingType === 'bevel-shield'
        ? 'Bevel Shield'
        : 'Focus Ring';
    const ringTxt = `${ringLabel} (${hw.edgeRingExclusionMm?.toFixed(2)} mm)`;
    const ringW = Math.max(112, Math.ceil(ringTxt.length * hwFont * 0.64 + 16));
    const midX = clampPillCenter((ringCutX + apexX + 24) / 2, ringW);
    parts.push(
      `<g transform="translate(${midX.toFixed(1)}, ${hwPillY})"><rect x="${(-ringW / 2).toFixed(1)}" y="0" width="${ringW}" height="${hwPillH}" rx="3" fill="${ringFill}" fill-opacity="0.9" stroke="${ringStroke}" stroke-width="1" /><text x="0" y="${(hwPillH / 2 + hwFont * 0.34).toFixed(1)}" text-anchor="middle" fill="${ringText}" font-size="${hwFont}" font-family="'JetBrains Mono', ui-monospace, monospace" font-weight="600">${escapeXml(ringTxt)}</text></g>`
    );
  }

  if (showHardware && hw.shadowShieldActive && shadowCutX !== null) {
    parts.push(
      `<rect x="${shadowCutX.toFixed(1)}" y="${PAD_T}" width="${Math.max(4, apexX - shadowCutX + 26).toFixed(1)}" height="${PLOT_H}" fill="#8B5CF6" fill-opacity="0.08" />`
    );
    parts.push(
      `<line x1="${shadowCutX.toFixed(1)}" y1="${PAD_T}" x2="${shadowCutX.toFixed(1)}" y2="${PAD_T + PLOT_H}" stroke="${shieldStroke}" stroke-width="1.5" stroke-dasharray="4 3" />`
    );
    const shieldTxt = `Shadow Shield (${hw.shadowShieldWidthMm?.toFixed(2)} mm)`;
    const shieldW = Math.max(116, Math.ceil(shieldTxt.length * hwFont * 0.64 + 16));
    const midX = clampPillCenter((shadowCutX + apexX + 24) / 2, shieldW);
    parts.push(
      `<g transform="translate(${midX.toFixed(1)}, ${hwPillY})"><rect x="${(-shieldW / 2).toFixed(1)}" y="0" width="${shieldW}" height="${hwPillH}" rx="3" fill="${shieldFill}" fill-opacity="0.9" stroke="${shieldStroke}" stroke-width="1" /><text x="0" y="${(hwPillH / 2 + hwFont * 0.34).toFixed(1)}" text-anchor="middle" fill="${shieldText}" font-size="${hwFont}" font-family="'JetBrains Mono', ui-monospace, monospace" font-weight="600">${escapeXml(shieldTxt)}</text></g>`
    );
  }

  // Clipped wafer & film geometry
  parts.push(`<g clip-path="url(#${clipId})">`);

  // Base wafer substrate
  const subFill =
    renderMode === 'hatch' ? `url(#${patPrefix}${escapeXml(baseSubMat.id)})` : escapeXml(baseSubMat.color);
  const subStroke = showOutlines ? escapeXml(baseSubMat.strokeColor || '#475569') : 'none';
  for (const d of substratePaths) {
    parts.push(
      `<path d="${d}" fill="${subFill}" stroke="${subStroke}" stroke-width="${showOutlines ? 1.4 : 0}" />`
    );
  }

  // Wafer core break label
  if (focusView === 'full-bevel') {
    const midZ = mapZ(0);
    const coreFont = fsz(9.5);
    const coreLines = wrapEdgeLines(
      `Wafer Core · ${baseSubMat.formula} (${+simResult.nominalWaferThicknessUm.toFixed(1)} µm total, vertical scale compressed)`,
      Math.max(160, plotW - 140),
      coreFont,
      0.6,
      2
    );
    const coreLineH = Math.ceil(coreFont * 1.24);
    const coreStartY = midZ - 5 - (coreLines.length - 1) * coreLineH;
    const coreTspans = coreLines
      .map(
        (ln, i) =>
          `<tspan x="${PAD_L + 22}" y="${(coreStartY + i * coreLineH).toFixed(1)}">${escapeXml(ln)}</tspan>`
      )
      .join('');
    parts.push(
      `<g opacity="0.78"><line x1="${PAD_L + 18}" y1="${midZ.toFixed(1)}" x2="${PAD_L + 125}" y2="${midZ.toFixed(1)}" stroke="#94A3B8" stroke-width="0.9" stroke-dasharray="6 4" /><text fill="${textSecondary}" font-size="${coreFont}" font-family="'JetBrains Mono', ui-monospace, monospace">${coreTspans}</text></g>`
    );
  }

  // Helper to emit bands
  const emitBands = (bands: LayerBand[], baseStrokeW: number) => {
    for (const band of bands) {
      const mat = getMaterialById(flow.materials, band.materialId);
      const fill =
        renderMode === 'hatch'
          ? `url(#${patPrefix}${escapeXml(mat.id)})`
          : escapeXml(mat.color);
      const stroke = band.isDamaged
        ? '#F43F5E'
        : showOutlines
        ? escapeXml(mat.strokeColor || '#334155')
        : 'none';
      const sw = band.isDamaged ? 1.6 : showOutlines ? baseStrokeW : 0;
      const dash = band.isDamaged ? ' stroke-dasharray="4 2"' : '';
      parts.push(
        `<path d="${bandToPath(band, mapX, mapZ)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${dash} />`
      );
    }
  };

  emitBands(upperBands, 0.9);
  emitBands(backBands, 0.9);
  emitBands(frontBands, 1.0);

  // Defect & contamination markers
  if (showAnnotations) {
    for (let ci = 0; ci < cols.length; ci += 4) {
      const col = cols[ci];
      const topHasFlag =
        col.hasExposedGapEtch ||
        col.hasBevelAttack ||
        col.hasClampOnResist ||
        col.hasFrontBevelMetal;
      const botHasFlag = col.hasBackBevelAttack || col.hasBackBevelMetal;
      if (!topHasFlag && !botHasFlag) continue;

      const cx = mapX(col.xMm);
      const rTop = nominalHalfUm > 0 ? col.subTopUm / nominalHalfUm : col.bevelNormZ;
      const cyTop = mapZ(rTop * visualHalfWaferUm);
      const rBot = nominalHalfUm > 0 ? col.subBotUm / nominalHalfUm : -col.bevelNormZ;
      const cyBot = mapZ(rBot * visualHalfWaferUm);

      if (topHasFlag && focusView !== 'bottom-shoulder') {
        const fill =
          col.hasExposedGapEtch || col.hasClampOnResist || col.hasFrontBevelMetal
            ? defectRed
            : defectAmber;
        parts.push(
          `<circle cx="${cx.toFixed(1)}" cy="${(cyTop - 3).toFixed(1)}" r="${col.hasFrontBevelMetal ? 2.8 : 2.4}" fill="${fill}" />`
        );
      }
      if (botHasFlag && focusView !== 'top-shoulder') {
        const fill = col.hasBackBevelMetal ? defectRed : defectAmber;
        parts.push(
          `<circle cx="${cx.toFixed(1)}" cy="${(cyBot + 3).toFixed(1)}" r="${col.hasBackBevelMetal ? 2.8 : 2.4}" fill="${fill}" />`
        );
      }
    }

    if (activeSnapshot.metrics.exposedBevelMetals.length > 0) {
      const bevelApexY = mapZ(0);
      const downLeader = focusView === 'bottom-shoulder';
      parts.push(
        `<line x1="${(apexX - 4).toFixed(1)}" y1="${(downLeader ? bevelApexY + 4 : bevelApexY - 4).toFixed(1)}" x2="${(apexX - 24).toFixed(1)}" y2="${(downLeader ? bevelApexY + 26 : bevelApexY - 26).toFixed(1)}" stroke="${defectRed}" stroke-width="1.2" />`
      );
      const bevelLblFont = fsz(10);
      const bevelLblText = `Bevel Metal Exposed (${activeSnapshot.metrics.exposedBevelMetals.join(', ')})`;
      const bevelLblLines = wrapEdgeLines(bevelLblText, Math.max(140, apexX - PAD_L - 44), bevelLblFont, 0.61, 2);
      const bLblLineH = Math.ceil(bevelLblFont * 1.24);
      const bLblY = downLeader
        ? bevelApexY + 26 + bevelLblFont
        : bevelApexY - 28 - (bevelLblLines.length - 1) * bLblLineH;
      const bLblTspans = bevelLblLines
        .map(
          (ln, i) =>
            `<tspan x="${(apexX - 28).toFixed(1)}" y="${(bLblY + i * bLblLineH).toFixed(1)}">${escapeXml(ln)}</tspan>`
        )
        .join('');
      parts.push(
        `<text text-anchor="end" fill="${defectRed}" font-size="${bevelLblFont}" font-family="'JetBrains Mono', ui-monospace, monospace" font-weight="600">${bLblTspans}</text>`
      );
    }

    if (focusView !== 'bottom-shoulder' && activeSnapshot.metrics.peakEdgeBeadNm > 0) {
      const beadCol = cols.find(
        (c) => c.hasEdgeBead && c.distFromEdgeMm >= 0.7 && c.distFromEdgeMm <= 1.25
      );
      if (beadCol) {
        const waferCompressScale =
          nominalHalfUm > 0 ? visualHalfWaferUm / nominalHalfUm : effectiveFilmScale;
        let topFilmUm = computeVisualSubTop(beadCol, visualHalfWaferUm, nominalHalfUm);
        for (const l of beadCol.upperSubstrateLayers) {
          topFilmUm +=
            computeSegAirGapVisDz(l, effectiveFilmScale, waferCompressScale) +
            computeSegThicknessVisDz(l, effectiveFilmScale, waferCompressScale);
        }
        for (const l of beadCol.frontLayers) {
          topFilmUm +=
            computeSegAirGapVisDz(l, effectiveFilmScale, waferCompressScale) +
            computeSegThicknessVisDz(l, effectiveFilmScale, waferCompressScale);
        }
        const bx = mapX(beadCol.xMm);
        const by = mapZ(topFilmUm);
        parts.push(
          `<line x1="${bx.toFixed(1)}" y1="${(by - 2).toFixed(1)}" x2="${(bx - 16).toFixed(1)}" y2="${(by - 22).toFixed(1)}" stroke="${defectRed}" stroke-width="1.2" />`
        );
        parts.push(
          `<text x="${(bx - 18).toFixed(1)}" y="${(by - 26).toFixed(1)}" text-anchor="end" fill="${defectRed}" font-size="${fsz(10)}" font-family="'JetBrains Mono', ui-monospace, monospace" font-weight="600">Edge Bead (${escapeXml(formatThickness(activeSnapshot.metrics.peakEdgeBeadNm, options.thicknessUnit))})</text>`
        );
      }
    }
  }

  parts.push(`</g>`);

  // Legend label inside plot top-left
  const innerLegFont = fsz(9.5);
  const innerLegText = wrapEdgeLines(
    `Apex = 0.00 mm · Bevel Wrap: ${activeSnapshot.metrics.bevelFilmNm} nm avg · Interior: ${activeSnapshot.metrics.interiorFilmNm} nm`,
    plotW + PAD_R - 36,
    innerLegFont,
    0.61,
    1
  )[0];
  parts.push(
    `<text x="${PAD_L + 10}" y="${(PAD_T + 5 + innerLegFont).toFixed(1)}" fill="${textSecondary}" font-size="${innerLegFont}" font-family="'JetBrains Mono', ui-monospace, monospace" font-weight="600">${escapeXml(innerLegText || '')}</text>`
  );

  // Material legend strip at bottom (with automatic wrapping)
  if (options.showLegend && legendMaterials.length > 0) {
    const legTop = PAD_T + PLOT_H + PAD_B;
    parts.push(
      `<line x1="${PAD_L}" y1="${legTop}" x2="${SVG_W - 18}" y2="${legTop}" stroke="${plotBorder}" stroke-width="1" />`
    );
    const rowOffsets: number[] = [];
    let accY = legTop + 10;
    for (let r = 0; r < legendRowHeights.length; r++) {
      rowOffsets.push(accY);
      accY += legendRowHeights[r];
    }
    legendMaterials.forEach((mat, i) => {
      const r = Math.floor(i / legendCols);
      const c = i % legendCols;
      const lx = PAD_L + c * legColW;
      const ly = rowOffsets[r] ?? legTop + 10 + r * 22;
      const swFill =
        renderMode === 'hatch'
          ? `url(#${patPrefix}${escapeXml(mat.id)})`
          : escapeXml(mat.color);
      const lines = legendWrapped[i] || [getMaterialLegendLabel(mat, options.legendFormulaOnly)];
      const tspans = lines
        .map(
          (ln, li) =>
            `<tspan x="${(lx + 19).toFixed(1)}" y="${(ly + legendFont * 0.95 + li * legLineH).toFixed(1)}">${escapeXml(ln)}</tspan>`
        )
        .join('');
      parts.push(
        `<rect x="${lx.toFixed(1)}" y="${(ly + Math.max(0, legendFont * 0.95 - 9)).toFixed(1)}" width="14" height="10" rx="2" fill="${swFill}" stroke="${escapeXml(mat.strokeColor || plotBorder)}" stroke-width="0.9" />`
      );
      parts.push(
        `<text fill="${textSecondary}" font-size="${legendFont}">${tspans}</text>`
      );
    });
  }

  parts.push(`</svg>`);

  return {
    svg: parts.join(''),
    width: SVG_W,
    height: SVG_H,
    snapshotTitle: activeSnapshot.title,
    stepCount: snapshots.length,
  };
}
