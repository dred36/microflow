/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  ProcessFlow,
  ProcessStep,
  CrossSectionMesh,
  RenderedPolygon,
} from '../types/microfab';

export type FlowchartMode = 'vertical' | 'horizontal' | 'snake-2' | 'snake-3';

export interface FlowchartVariantNode {
  variantId: string;
  variantName: string;
  sourceStepIndex?: number;
  blockVariantSummary?: string;
  step: ProcessStep;
  mesh: CrossSectionMesh;
  polygons: RenderedPolygon[];
  reticleName?: string;
  blockStepLines?: {
    text: string;
    kind: 'header' | 'step' | 'spec' | 'note';
  }[];
}

export interface FlowchartStage {
  key: string;
  kind: 'substrate' | 'step';
  letter: string;
  flowStepIndex: number; // -1 for substrate, 0..N-1 for flow.steps index
  step: ProcessStep;
  mesh: CrossSectionMesh;
  polygons: RenderedPolygon[];
  waferWidth: number;
  customSubtitle?: string;
  blockId?: string;
  blockName?: string;
  blockColor?: string;
  blockStepsSummary?: string;
  reticleName?: string;
  activeVariantId?: string;
  activeVariantName?: string;
  variantDiffersFromBaseline?: boolean;
  totalVariantCount: number;
  altVariants: FlowchartVariantNode[];
  blockStepLines?: {
    text: string;
    kind: 'header' | 'step' | 'spec' | 'note';
  }[];
  blockStepRefs?: {
    stepIndex: number;
    title: string;
  }[];
  extraDescH: number;
  bondSourceLabel?: string;
}

export interface FlowchartLane {
  id: string;
  kind: 'single' | 'substrate' | 'flow-variant';
  substrateId?: string;
  flowVariantId?: string;
  title: string;
  badgeText?: string;
  subBadgeText?: string;
  color: string;
  isActive?: boolean;
  flow: ProcessFlow;
  waferWidth: number;
  cardH?: number;
  zBadgeText?: string;
  stages: FlowchartStage[];
  endLabel: string;
}

export interface BondLink {
  id: string;
  srcLaneIdx: number;
  srcStageIdx: number;
  dstLaneIdx: number;
  dstStageIdx: number;
  methodLabel: string;
}

export interface PlacedNode {
  x: number;
  y: number;
  laneIdx: number;
  stageIdx: number;
  variantIdx: number; // -1 for main trunk, 0..k for altVariants
}

export interface FlowConnector {
  id: string;
  d: string;
  kind: 'trunk' | 'branch' | 'rejoin';
}

export interface BondConnector {
  id: string;
  d: string;
  label: string;
  labelX: number;
  labelY: number;
}

export interface FlowDiamond {
  id: string;
  cx: number;
  cy: number;
  count: number;
}

export interface BlockGroupBox {
  id: string;
  name: string;
  color: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LaneContainerBox {
  id: string;
  laneIdx: number;
  x: number;
  y: number;
  width: number;
  height: number;
  title: string;
  badgeText?: string;
  subBadgeText?: string;
  zBadgeText?: string;
  color: string;
  isActive?: boolean;
  flowVariantId?: string;
  substrateId?: string;
}

export interface EndBadgeBox {
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
}

export interface FlowchartLayoutResult {
  nodes: PlacedNode[];
  connectors: FlowConnector[];
  bondConnectors: BondConnector[];
  diamonds: FlowDiamond[];
  blockBoxes: BlockGroupBox[];
  laneBoxes: LaneContainerBox[];
  endBadges: EndBadgeBox[];
  contentWidth: number;
  contentHeight: number;
}

export const CARD_W = 420;
export const BASE_CARD_H = 190;
export const CARD_HEADER_H = 56;
export const PAD_X = 22;
export const PAD_Y = 20;
export const BASE_AVAIL_POLY_H = BASE_CARD_H - PAD_Y - CARD_HEADER_H; // 114

export function wrapSvgTextLines(text: string, maxChars: number): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  const words = cleaned.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      if (word.length <= maxChars) {
        current = word;
      } else {
        for (let i = 0; i < word.length; i += maxChars) {
          const slice = word.slice(i, i + maxChars);
          if (i + maxChars < word.length) lines.push(slice);
          else current = slice;
        }
      }
    } else if (current.length + 1 + word.length <= maxChars) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      if (word.length <= maxChars) {
        current = word;
      } else {
        current = '';
        for (let i = 0; i < word.length; i += maxChars) {
          const slice = word.slice(i, i + maxChars);
          if (i + maxChars < word.length) lines.push(slice);
          else current = slice;
        }
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function resolveBondSourceStageIdx(
  srcLane: FlowchartLane,
  sourceUpToStepId?: string
): number {
  if (srcLane.stages.length === 0) return -1;
  if (sourceUpToStepId === '__substrate__') {
    const subIdx = srcLane.stages.findIndex((s) => s.kind === 'substrate');
    return subIdx >= 0 ? subIdx : 0;
  }
  if (sourceUpToStepId) {
    const exactIdx = srcLane.stages.findIndex(
      (s) => s.kind === 'step' && s.step.id === sourceUpToStepId
    );
    if (exactIdx >= 0) return exactIdx;

    const rawStepIdx = srcLane.flow.steps.findIndex((s) => s.id === sourceUpToStepId);
    if (rawStepIdx >= 0) {
      let bestIdx = -1;
      for (let i = 0; i < srcLane.stages.length; i++) {
        if (srcLane.stages[i].flowStepIndex <= rawStepIdx) {
          bestIdx = i;
        }
      }
      if (bestIdx >= 0) return bestIdx;
    }
  }
  return srcLane.stages.length - 1;
}

export function computeFlowchartLayout(
  lanes: FlowchartLane[],
  bondLinks: BondLink[],
  flowMode: FlowchartMode,
  cardH: number,
  snakeCols?: number
): FlowchartLayoutResult {
  const nodes: PlacedNode[] = [];
  const connectors: FlowConnector[] = [];
  const bondConnectors: BondConnector[] = [];
  const diamonds: FlowDiamond[] = [];
  const blockBoxes: BlockGroupBox[] = [];
  const laneBoxes: LaneContainerBox[] = [];
  const endBadges: EndBadgeBox[] = [];

  const MARGIN_X = 36;
  const MARGIN_Y = 32;

  const nonEmptyLanes = lanes.filter((l) => l.stages.length > 0);
  if (nonEmptyLanes.length === 0) {
    return {
      nodes,
      connectors,
      bondConnectors,
      diamonds,
      blockBoxes,
      laneBoxes,
      endBadges,
      contentWidth: 760,
      contentHeight: 320,
    };
  }

  const isMultiLane = lanes.length > 1;
  let contentWidth = 760;
  let contentHeight = 320;

  if (flowMode === 'vertical') {
    const COL_GAP = 42;
    const NORMAL_ROW_GAP = 46;
    const BRANCH_HEADER_GAP = 64;
    const REJOIN_FOOTER_GAP = 26;
    const LANE_PAD_X = isMultiLane ? 22 : 0;
    const LANE_HEADER_H = isMultiLane ? 62 : 0;
    const LANE_GAP = 68;

    const laneMeta = lanes.map((lane) => {
      const laneCardH = lane.cardH ?? cardH;
      const stages = lane.stages;
      const stageHeights = stages.map((st) => laneCardH + st.extraDescH);
      const stageYs: number[] = [];
      let curY = MARGIN_Y + LANE_HEADER_H;

      for (let i = 0; i < stages.length; i++) {
        const st = stages[i];
        const hasVars = st.altVariants.length > 0;
        if (i > 0) {
          const prevHadVars = stages[i - 1].altVariants.length > 0;
          curY += prevHadVars ? REJOIN_FOOTER_GAP : 0;
          curY += hasVars ? BRANCH_HEADER_GAP : NORMAL_ROW_GAP;
        } else if (hasVars) {
          curY += 42;
        }
        stageYs.push(curY);
        curY += stageHeights[i];
      }

      const maxCols =
        stages.length > 0
          ? Math.max(1, ...stages.map((s) => 1 + s.altVariants.length))
          : 1;
      const innerWidth = maxCols * CARD_W + (maxCols - 1) * COL_GAP;
      const width = innerWidth + LANE_PAD_X * 2;

      return {
        cardH: laneCardH,
        stageHeights,
        stageYs,
        maxCols,
        innerWidth,
        width,
        laneX: 0,
        trunkX: 0,
      };
    });

    // Assign horizontal lane coordinates
    let curLaneX = MARGIN_X;
    for (let lIdx = 0; lIdx < lanes.length; lIdx++) {
      laneMeta[lIdx].laneX = curLaneX;
      laneMeta[lIdx].trunkX = curLaneX + LANE_PAD_X;
      curLaneX += laneMeta[lIdx].width + (isMultiLane ? LANE_GAP : 0);
    }

    // Topological vertical alignment push for cross-substrate bonding bridges
    if (isMultiLane && bondLinks.length > 0) {
      const maxPasses = lanes.length * 4;
      for (let pass = 0; pass < maxPasses; pass++) {
        let moved = false;
        for (const link of bondLinks) {
          const srcMeta = laneMeta[link.srcLaneIdx];
          const srcYs = srcMeta?.stageYs;
          const dstYs = laneMeta[link.dstLaneIdx]?.stageYs;
          if (!srcMeta || !srcYs || !dstYs) continue;
          if (
            link.srcStageIdx < 0 ||
            link.srcStageIdx >= srcYs.length ||
            link.dstStageIdx < 0 ||
            link.dstStageIdx >= dstYs.length
          ) {
            continue;
          }
          const srcY = srcYs[link.srcStageIdx];
          const minDstY = srcY + Math.round(srcMeta.cardH * 0.5) + 26;
          if (dstYs[link.dstStageIdx] < minDstY) {
            const delta = minDstY - dstYs[link.dstStageIdx];
            for (let k = link.dstStageIdx; k < dstYs.length; k++) {
              dstYs[k] += delta;
            }
            moved = true;
          }
        }
        if (!moved) break;
      }
    }

    let maxBottomY = 320;
    const totalW = isMultiLane
      ? curLaneX - LANE_GAP + MARGIN_X
      : laneMeta[0].width + MARGIN_X * 2;
    contentWidth = Math.max(720, totalW);

    lanes.forEach((lane, lIdx) => {
      const meta = laneMeta[lIdx];
      const stages = lane.stages;
      if (stages.length === 0) return;

      const { cardH: laneCardH, stageYs, stageHeights, trunkX } = meta;
      const trunkCenterX = trunkX + CARD_W / 2;

      stages.forEach((st, i) => {
        const y = stageYs[i];
        const nodeH = stageHeights[i];
        nodes.push({ x: trunkX, y, laneIdx: lIdx, stageIdx: i, variantIdx: -1 });

        st.altVariants.forEach((_, vIdx) => {
          const vx = trunkX + (vIdx + 1) * (CARD_W + COL_GAP);
          nodes.push({ x: vx, y, laneIdx: lIdx, stageIdx: i, variantIdx: vIdx });
        });

        const prevBottomY = i > 0 ? stageYs[i - 1] + stageHeights[i - 1] : y - 34;

        if (st.altVariants.length > 0) {
          const diamondCy = y - 32;
          const diamondTop = diamondCy - 13;
          const diamondBot = diamondCy + 13;
          const diamondRight = trunkCenterX + 15;

          diamonds.push({
            id: `dm_${lIdx}_${st.key}`,
            cx: trunkCenterX,
            cy: diamondCy,
            count: st.altVariants.length + 1,
          });

          if (i > 0) {
            connectors.push({
              id: `conn_in_${lIdx}_${i}`,
              d: `M ${trunkCenterX} ${prevBottomY} L ${trunkCenterX} ${diamondTop - 3}`,
              kind: 'trunk',
            });
          }

          connectors.push({
            id: `conn_act_${lIdx}_${i}`,
            d: `M ${trunkCenterX} ${diamondBot} L ${trunkCenterX} ${y - 4}`,
            kind: 'trunk',
          });

          st.altVariants.forEach((_, vIdx) => {
            const altCenterX = trunkX + (vIdx + 1) * (CARD_W + COL_GAP) + CARD_W / 2;
            connectors.push({
              id: `conn_br_${lIdx}_${i}_${vIdx}`,
              d: `M ${diamondRight} ${diamondCy} L ${altCenterX} ${diamondCy} L ${altCenterX} ${y - 4}`,
              kind: 'branch',
            });

            const rejoinY = y + nodeH + 18;
            connectors.push({
              id: `conn_rj_${lIdx}_${i}_${vIdx}`,
              d: `M ${altCenterX} ${y + laneCardH} L ${altCenterX} ${rejoinY} L ${trunkCenterX + 6} ${rejoinY}`,
              kind: 'rejoin',
            });
          });
        } else if (i > 0) {
          connectors.push({
            id: `conn_seq_${lIdx}_${i}`,
            d: `M ${trunkCenterX} ${prevBottomY} L ${trunkCenterX} ${y - 4}`,
            kind: 'trunk',
          });
        }
      });

      const lastHasVars = stages[stages.length - 1].altVariants.length > 0;
      const lastBottomY =
        stageYs[stages.length - 1] + stageHeights[stages.length - 1];
      const afterLastY = lastBottomY + (lastHasVars ? REJOIN_FOOTER_GAP : 0) + 34;

      const END_W = 240;
      const END_H = 30;
      endBadges.push({
        x: trunkCenterX - END_W / 2,
        y: afterLastY,
        width: END_W,
        height: END_H,
        label: lane.endLabel,
      });
      connectors.push({
        id: `conn_end_${lIdx}`,
        d: `M ${trunkCenterX} ${lastBottomY} L ${trunkCenterX} ${afterLastY - 4}`,
        kind: 'trunk',
      });

      const laneEndY = afterLastY + END_H + (isMultiLane ? 20 : 24);
      if (laneEndY > maxBottomY) maxBottomY = laneEndY;

      if (isMultiLane) {
        laneBoxes.push({
          id: `lane_box_${lane.id}`,
          laneIdx: lIdx,
          x: meta.laneX,
          y: MARGIN_Y,
          width: meta.width,
          height: laneEndY - MARGIN_Y,
          title: lane.title,
          badgeText: lane.badgeText,
          subBadgeText: lane.subBadgeText,
          zBadgeText: lane.zBadgeText,
          color: lane.color,
          isActive: lane.isActive,
          flowVariantId: lane.flowVariantId,
          substrateId: lane.substrateId,
        });
      }

      // Group consecutive steps sharing blockId inside this lane
      let runStart = -1;
      for (let i = 0; i <= stages.length; i++) {
        const curBlockId = i < stages.length ? stages[i].blockId : undefined;
        const prevBlockId = runStart >= 0 ? stages[runStart].blockId : undefined;
        if (curBlockId && curBlockId === prevBlockId) continue;

        if (runStart >= 0 && prevBlockId) {
          const runEnd = i - 1;
          const bStage = stages[runStart];
          const maxSpanCols = Math.max(
            1,
            ...stages.slice(runStart, runEnd + 1).map((s) => 1 + s.altVariants.length)
          );
          const topPad = stages[runStart].altVariants.length > 0 ? 52 : 24;
          const boxY = stageYs[runStart] - topPad;
          const boxBot =
            stageYs[runEnd] +
            stageHeights[runEnd] +
            (stages[runEnd].altVariants.length > 0 ? 24 : 12);
          blockBoxes.push({
            id: `blk_${lIdx}_${prevBlockId}_${runStart}`,
            name: bStage.blockName || 'Process Module',
            color: bStage.blockColor || '#6366f1',
            x: trunkX - 14,
            y: boxY,
            width: maxSpanCols * CARD_W + (maxSpanCols - 1) * COL_GAP + 28,
            height: boxBot - boxY,
          });
        }
        runStart = curBlockId ? i : -1;
      }
    });

    // Cross-substrate bonding bridges
    if (isMultiLane) {
      bondLinks.forEach((link, bIdx) => {
        const srcMeta = laneMeta[link.srcLaneIdx];
        const dstMeta = laneMeta[link.dstLaneIdx];
        if (!srcMeta || !dstMeta) return;
        const srcY = srcMeta.stageYs[link.srcStageIdx];
        const dstY = dstMeta.stageYs[link.dstStageIdx];
        if (srcY === undefined || dstY === undefined) return;

        const srcNodeX = srcMeta.trunkX;
        const dstNodeX = dstMeta.trunkX;
        const srcMidY = srcY + srcMeta.cardH * 0.5;
        const dstApproachY = dstY - 20;

        const srcRightToDst = link.srcLaneIdx < link.dstLaneIdx;
        const startX = srcRightToDst ? srcNodeX + CARD_W : srcNodeX;
        const gutterX = srcRightToDst
          ? srcMeta.laneX + srcMeta.width + LANE_GAP * 0.5
          : srcMeta.laneX - LANE_GAP * 0.5;
        const entryOffsetX = srcRightToDst ? CARD_W * 0.24 : CARD_W * 0.76;
        const endX = dstNodeX + entryOffsetX;
        const endY = dstY - 4;

        // Vertical drop offset slightly per link to keep parallel bond wires distinct
        const yStagger = (bIdx % 3) * 6;
        const approachY = dstApproachY - yStagger;

        const d = `M ${startX} ${srcMidY} L ${gutterX} ${srcMidY} L ${gutterX} ${approachY} L ${endX} ${approachY} L ${endX} ${endY}`;
        const labelX = Math.abs(link.srcLaneIdx - link.dstLaneIdx) === 1
          ? gutterX
          : (gutterX + endX) / 2;
        const labelY = Math.abs(link.srcLaneIdx - link.dstLaneIdx) === 1
          ? (srcMidY + approachY) / 2
          : approachY;

        bondConnectors.push({
          id: link.id,
          d,
          label: `BOND · ${link.methodLabel}`,
          labelX,
          labelY,
        });
      });
    }

    contentHeight = maxBottomY;
  } else if (flowMode === 'horizontal') {
    const ROW_GAP = 32;
    const NORMAL_COL_GAP = 54;
    const BRANCH_COL_GAP = 76;
    const REJOIN_COL_GAP = 24;
    const LANE_PAD_X = isMultiLane ? 18 : 0;
    const LANE_HEADER_H = isMultiLane ? 42 : 0;
    const LANE_PAD_BOT = isMultiLane ? 20 : 0;
    const LANE_GAP_Y = 48;

    const laneMeta = lanes.map((lane) => {
      const laneCardH = lane.cardH ?? cardH;
      const stages = lane.stages;
      const stageHeights = stages.map((st) => laneCardH + st.extraDescH);
      const stageXs: number[] = [];
      let curX = MARGIN_X + LANE_PAD_X;

      for (let i = 0; i < stages.length; i++) {
        const hasVars = stages[i].altVariants.length > 0;
        if (i > 0) {
          const prevHadVars = stages[i - 1].altVariants.length > 0;
          curX += prevHadVars ? REJOIN_COL_GAP : 0;
          curX += hasVars ? BRANCH_COL_GAP : NORMAL_COL_GAP;
        } else if (hasVars) {
          curX += 46;
        }
        stageXs.push(curX);
        curX += CARD_W;
      }

      const colTotalHeights = stages.map(
        (s, i) =>
          stageHeights[i] +
          (s.altVariants.length > 0 ? s.altVariants.length * (stageHeights[i] + ROW_GAP) : 0)
      );
      const maxColTotalH =
        stages.length > 0 ? Math.max(laneCardH, ...colTotalHeights) : laneCardH;

      return {
        cardH: laneCardH,
        stageXs,
        stageHeights,
        colTotalHeights,
        maxColTotalH,
        laneY: 0,
        trunkY: 0,
        height: LANE_HEADER_H + maxColTotalH + LANE_PAD_BOT + 24,
      };
    });

    // Horizontal alignment push for cross-substrate bonding
    if (isMultiLane && bondLinks.length > 0) {
      const maxPasses = lanes.length * 4;
      for (let pass = 0; pass < maxPasses; pass++) {
        let moved = false;
        for (const link of bondLinks) {
          const srcXs = laneMeta[link.srcLaneIdx]?.stageXs;
          const dstXs = laneMeta[link.dstLaneIdx]?.stageXs;
          if (!srcXs || !dstXs) continue;
          if (
            link.srcStageIdx < 0 ||
            link.srcStageIdx >= srcXs.length ||
            link.dstStageIdx < 0 ||
            link.dstStageIdx >= dstXs.length
          ) {
            continue;
          }
          const srcX = srcXs[link.srcStageIdx];
          const minDstX = srcX + Math.round(CARD_W * 0.5) + 32;
          if (dstXs[link.dstStageIdx] < minDstX) {
            const delta = minDstX - dstXs[link.dstStageIdx];
            for (let k = link.dstStageIdx; k < dstXs.length; k++) {
              dstXs[k] += delta;
            }
            moved = true;
          }
        }
        if (!moved) break;
      }
    }

    let curLaneY = MARGIN_Y;
    for (let lIdx = 0; lIdx < lanes.length; lIdx++) {
      laneMeta[lIdx].laneY = curLaneY;
      laneMeta[lIdx].trunkY = curLaneY + LANE_HEADER_H + 12;
      curLaneY += laneMeta[lIdx].height + (isMultiLane ? LANE_GAP_Y : 0);
    }

    let maxRightX = 760;
    const END_W = 190;
    const END_H = 38;

    lanes.forEach((lane, lIdx) => {
      const meta = laneMeta[lIdx];
      const stages = lane.stages;
      if (stages.length === 0) return;

      const {
        cardH: laneCardH,
        stageXs,
        stageHeights,
        colTotalHeights,
        trunkY,
      } = meta;
      const trunkCenterY = trunkY + laneCardH / 2;

      stages.forEach((st, i) => {
        const x = stageXs[i];
        const nodeH = stageHeights[i];
        nodes.push({ x, y: trunkY, laneIdx: lIdx, stageIdx: i, variantIdx: -1 });

        st.altVariants.forEach((_, vIdx) => {
          const vy = trunkY + nodeH + ROW_GAP + vIdx * (nodeH + ROW_GAP);
          nodes.push({ x, y: vy, laneIdx: lIdx, stageIdx: i, variantIdx: vIdx });
        });

        const prevRightX = i > 0 ? stageXs[i - 1] + CARD_W : x - 40;

        if (st.altVariants.length > 0) {
          const diamondCx = x - 34;
          const diamondLeft = diamondCx - 15;
          const diamondRight = diamondCx + 15;
          const diamondBot = trunkCenterY + 13;

          diamonds.push({
            id: `dm_h_${lIdx}_${st.key}`,
            cx: diamondCx,
            cy: trunkCenterY,
            count: st.altVariants.length + 1,
          });

          if (i > 0) {
            connectors.push({
              id: `conn_h_in_${lIdx}_${i}`,
              d: `M ${prevRightX} ${trunkCenterY} L ${diamondLeft - 3} ${trunkCenterY}`,
              kind: 'trunk',
            });
          }

          connectors.push({
            id: `conn_h_act_${lIdx}_${i}`,
            d: `M ${diamondRight} ${trunkCenterY} L ${x - 4} ${trunkCenterY}`,
            kind: 'trunk',
          });

          st.altVariants.forEach((_, vIdx) => {
            const altCenterY =
              trunkY + nodeH + ROW_GAP + vIdx * (laneCardH + ROW_GAP) + laneCardH / 2;
            connectors.push({
              id: `conn_h_br_${lIdx}_${i}_${vIdx}`,
              d: `M ${diamondCx} ${diamondBot} L ${diamondCx} ${altCenterY} L ${x - 4} ${altCenterY}`,
              kind: 'branch',
            });

            const rejoinX = x + CARD_W + 18;
            connectors.push({
              id: `conn_h_rj_${lIdx}_${i}_${vIdx}`,
              d: `M ${x + CARD_W} ${altCenterY} L ${rejoinX} ${altCenterY} L ${rejoinX} ${trunkCenterY + 6}`,
              kind: 'rejoin',
            });
          });
        } else if (i > 0) {
          connectors.push({
            id: `conn_h_seq_${lIdx}_${i}`,
            d: `M ${prevRightX} ${trunkCenterY} L ${x - 4} ${trunkCenterY}`,
            kind: 'trunk',
          });
        }
      });

      const lastHasVars = stages[stages.length - 1].altVariants.length > 0;
      const lastRightX = stageXs[stages.length - 1] + CARD_W;
      const endX = lastRightX + (lastHasVars ? REJOIN_COL_GAP : 0) + 42;
      endBadges.push({
        x: endX,
        y: trunkCenterY - END_H / 2,
        width: END_W,
        height: END_H,
        label: lane.endLabel,
      });
      connectors.push({
        id: `conn_h_end_${lIdx}`,
        d: `M ${lastRightX} ${trunkCenterY} L ${endX - 4} ${trunkCenterY}`,
        kind: 'trunk',
      });

      const laneRightEdge = endX + END_W + (isMultiLane ? 20 : MARGIN_X);
      if (laneRightEdge > maxRightX) maxRightX = laneRightEdge;

      // Block containers
      let runStart = -1;
      for (let i = 0; i <= stages.length; i++) {
        const curBlockId = i < stages.length ? stages[i].blockId : undefined;
        const prevBlockId = runStart >= 0 ? stages[runStart].blockId : undefined;
        if (curBlockId && curBlockId === prevBlockId) continue;

        if (runStart >= 0 && prevBlockId) {
          const runEnd = i - 1;
          const bStage = stages[runStart];
          const maxSpanH = Math.max(
            laneCardH,
            ...colTotalHeights.slice(runStart, runEnd + 1)
          );
          const leftPad = stages[runStart].altVariants.length > 0 ? 54 : 18;
          const boxX = stageXs[runStart] - leftPad;
          const boxRight =
            stageXs[runEnd] + CARD_W + (stages[runEnd].altVariants.length > 0 ? 24 : 14);
          blockBoxes.push({
            id: `blk_h_${lIdx}_${prevBlockId}_${runStart}`,
            name: bStage.blockName || 'Process Module',
            color: bStage.blockColor || '#6366f1',
            x: boxX,
            y: trunkY - 20,
            width: boxRight - boxX,
            height: maxSpanH + 34,
          });
        }
        runStart = curBlockId ? i : -1;
      }
    });

    if (isMultiLane) {
      lanes.forEach((lane, lIdx) => {
        const meta = laneMeta[lIdx];
        if (lane.stages.length === 0) return;
        laneBoxes.push({
          id: `lane_box_${lane.id}`,
          laneIdx: lIdx,
          x: MARGIN_X,
          y: meta.laneY,
          width: maxRightX - MARGIN_X - MARGIN_X + 12,
          height: meta.height,
          title: lane.title,
          badgeText: lane.badgeText,
          subBadgeText: lane.subBadgeText,
          zBadgeText: lane.zBadgeText,
          color: lane.color,
          isActive: lane.isActive,
          flowVariantId: lane.flowVariantId,
          substrateId: lane.substrateId,
        });
      });

      bondLinks.forEach((link, bIdx) => {
        const srcMeta = laneMeta[link.srcLaneIdx];
        const dstMeta = laneMeta[link.dstLaneIdx];
        if (!srcMeta || !dstMeta) return;
        const srcX = srcMeta.stageXs[link.srcStageIdx];
        const dstX = dstMeta.stageXs[link.dstStageIdx];
        if (srcX === undefined || dstX === undefined) return;

        const srcMidX = srcX + CARD_W * 0.5;
        const srcDownToDst = link.srcLaneIdx < link.dstLaneIdx;
        const startY = srcDownToDst
          ? srcMeta.trunkY + srcMeta.cardH
          : srcMeta.trunkY;
        const gutterY = srcDownToDst
          ? srcMeta.laneY + srcMeta.height + LANE_GAP_Y * 0.5
          : srcMeta.laneY - LANE_GAP_Y * 0.5;
        const approachX = dstX - 24 - (bIdx % 3) * 6;
        const entryY = dstMeta.trunkY + dstMeta.cardH * (srcDownToDst ? 0.28 : 0.72);
        const endX = dstX - 4;

        const d = `M ${srcMidX} ${startY} L ${srcMidX} ${gutterY} L ${approachX} ${gutterY} L ${approachX} ${entryY} L ${endX} ${entryY}`;
        const labelX = (srcMidX + approachX) / 2;
        const labelY = gutterY;

        bondConnectors.push({
          id: link.id,
          d,
          label: `BOND · ${link.methodLabel}`,
          labelX,
          labelY,
        });
      });
    }

    contentWidth = Math.max(760, maxRightX + (isMultiLane ? MARGIN_X : 0));
    contentHeight = Math.max(
      300,
      isMultiLane ? curLaneY - LANE_GAP_Y + 24 : curLaneY + 12
    );
  } else {
    // Serpentine Flowchart (configurable column count) — stacks multiple lanes sequentially
    const defaultCols = flowMode === 'snake-2' ? 2 : 3;
    const cols =
      typeof snakeCols === 'number' && Number.isFinite(snakeCols)
        ? Math.max(2, Math.min(12, Math.round(snakeCols)))
        : defaultCols;
    const COL_GAP = 54;
    const ROW_GAP = 54;
    const VAR_STACK_GAP = 24;
    const LANE_PAD_X = isMultiLane ? 18 : 0;
    const LANE_HEADER_H = isMultiLane ? 46 : 0;
    const LANE_GAP_Y = 36;

    const laneWidth = cols * CARD_W + (cols - 1) * COL_GAP + LANE_PAD_X * 2;
    contentWidth = Math.max(760, MARGIN_X * 2 + laneWidth);

    let curY = MARGIN_Y;

    lanes.forEach((lane, lIdx) => {
      const laneCardH = lane.cardH ?? cardH;
      const stages = lane.stages;
      if (stages.length === 0) return;

      const laneStartY = curY;
      curY += LANE_HEADER_H;

      const stageHeights = stages.map((st) => laneCardH + st.extraDescH);
      const stageStackHeights = stages.map(
        (st, i) => stageHeights[i] + st.altVariants.length * (stageHeights[i] + VAR_STACK_GAP)
      );

      const totalRows = Math.ceil(stages.length / cols);
      const rowYs: number[] = [];

      for (let r = 0; r < totalRows; r++) {
        rowYs.push(curY);
        const startIdx = r * cols;
        const endIdx = Math.min(stages.length, startIdx + cols);
        let maxStackHInRow = laneCardH;
        for (let idx = startIdx; idx < endIdx; idx++) {
          if (stageStackHeights[idx] > maxStackHInRow) {
            maxStackHInRow = stageStackHeights[idx];
          }
        }
        curY += maxStackHInRow + ROW_GAP;
      }

      const stageCoords: { x: number; y: number; row: number; col: number }[] = [];
      const baseLeftX = MARGIN_X + LANE_PAD_X;

      stages.forEach((st, idx) => {
        const row = Math.floor(idx / cols);
        const posInRow = idx % cols;
        const col = row % 2 === 0 ? posInRow : cols - 1 - posInRow;
        const x = baseLeftX + col * (CARD_W + COL_GAP);
        const y = rowYs[row];
        const nodeH = stageHeights[idx];
        stageCoords.push({ x, y, row, col });

        nodes.push({ x, y, laneIdx: lIdx, stageIdx: idx, variantIdx: -1 });

        if (st.altVariants.length > 0) {
          const railX = x - 14;
          const branchAnchorY = y + laneCardH / 2;
          st.altVariants.forEach((_, vIdx) => {
            const vy = y + nodeH + VAR_STACK_GAP + vIdx * (nodeH + VAR_STACK_GAP);
            nodes.push({ x, y: vy, laneIdx: lIdx, stageIdx: idx, variantIdx: vIdx });
            connectors.push({
              id: `conn_snk_br_${lIdx}_${idx}_${vIdx}`,
              d: `M ${x} ${branchAnchorY} L ${railX} ${branchAnchorY} L ${railX} ${vy + laneCardH / 2} L ${x - 4} ${vy + laneCardH / 2}`,
              kind: 'branch',
            });
          });
        }

        if (idx > 0) {
          const prev = stageCoords[idx - 1];
          const prevMidY = prev.y + laneCardH / 2;
          const curMidY = y + laneCardH / 2;
          if (prev.row === row) {
            if (col > prev.col) {
              connectors.push({
                id: `conn_snk_${lIdx}_${idx}`,
                d: `M ${prev.x + CARD_W} ${prevMidY} L ${x - 4} ${curMidY}`,
                kind: 'trunk',
              });
            } else {
              connectors.push({
                id: `conn_snk_${lIdx}_${idx}`,
                d: `M ${prev.x} ${prevMidY} L ${x + CARD_W + 4} ${curMidY}`,
                kind: 'trunk',
              });
            }
          } else {
            const turnRightSide = prev.col === cols - 1;
            const prevAltCount = stages[idx - 1].altVariants.length;
            if (prevAltCount === 0) {
              const px = prev.x + CARD_W / 2;
              const py = prev.y + stageHeights[idx - 1];
              connectors.push({
                id: `conn_snk_${lIdx}_${idx}`,
                d: `M ${px} ${py} L ${x + CARD_W / 2} ${y - 4}`,
                kind: 'trunk',
              });
            } else {
              const gutterX = turnRightSide ? prev.x + CARD_W + 22 : prev.x - 22;
              const startX = turnRightSide ? prev.x + CARD_W : prev.x;
              const endX = turnRightSide ? x + CARD_W + 4 : x - 4;
              connectors.push({
                id: `conn_snk_${lIdx}_${idx}`,
                d: `M ${startX} ${prevMidY} L ${gutterX} ${prevMidY} L ${gutterX} ${curMidY} L ${endX} ${curMidY}`,
                kind: 'trunk',
              });
            }
          }
        }
      });

      // Block containers split cleanly per serpentine row
      let runStart = -1;
      for (let i = 0; i <= stages.length; i++) {
        const curBlockId = i < stages.length ? stages[i].blockId : undefined;
        const prevBlockId = runStart >= 0 ? stages[runStart].blockId : undefined;
        if (curBlockId && curBlockId === prevBlockId) continue;

        if (runStart >= 0 && prevBlockId) {
          const runEnd = i - 1;
          const bStage = stages[runStart];
          const baseName = bStage.blockName || 'Process Module';
          const blockColor = bStage.blockColor || '#6366f1';

          let segStart = runStart;
          let segmentIndex = 0;
          for (let k = runStart + 1; k <= runEnd + 1; k++) {
            const sameRow =
              k <= runEnd && stageCoords[k].row === stageCoords[segStart].row;
            if (sameRow) continue;

            const segEnd = k - 1;
            const segRow = stageCoords[segStart].row;
            const segSlice = stages.slice(segStart, segEnd + 1);
            const segCoords = stageCoords.slice(segStart, segEnd + 1);
            const minCol = Math.min(...segCoords.map((c) => c.col));
            const maxCol = Math.max(...segCoords.map((c) => c.col));
            const hasVarsInSeg = segSlice.some((s) => s.altVariants.length > 0);
            const maxStackHInSeg = Math.max(
              laneCardH,
              ...stageStackHeights.slice(segStart, segEnd + 1)
            );
            const leftPad = hasVarsInSeg ? 22 : 12;
            const rightPad = 12;
            const boxX = baseLeftX + minCol * (CARD_W + COL_GAP) - leftPad;
            const boxRight =
              baseLeftX + maxCol * (CARD_W + COL_GAP) + CARD_W + rightPad;
            const boxY = rowYs[segRow] - 20;
            const boxBot = rowYs[segRow] + maxStackHInSeg + 12;

            blockBoxes.push({
              id: `blk_snk_${lIdx}_${prevBlockId}_${runStart}_${segmentIndex}`,
              name: segmentIndex === 0 ? baseName : `${baseName} (cont.)`,
              color: blockColor,
              x: boxX,
              y: boxY,
              width: boxRight - boxX,
              height: boxBot - boxY,
            });

            segStart = k;
            segmentIndex += 1;
          }
        }
        runStart = curBlockId ? i : -1;
      }

      const END_W = 240;
      const END_H = 30;
      const lastCoord = stageCoords[stageCoords.length - 1];
      const lastBottom = curY - ROW_GAP + 24;
      endBadges.push({
        x: lastCoord.x + CARD_W / 2 - END_W / 2,
        y: lastBottom,
        width: END_W,
        height: END_H,
        label: lane.endLabel,
      });
      const lastStackBottom =
        lastCoord.y + stageStackHeights[stages.length - 1];
      connectors.push({
        id: `conn_snk_end_${lIdx}`,
        d: `M ${lastCoord.x + CARD_W / 2} ${lastStackBottom} L ${lastCoord.x + CARD_W / 2} ${lastBottom - 4}`,
        kind: 'trunk',
      });

      const laneEndY = lastBottom + END_H + 20;
      if (isMultiLane) {
        laneBoxes.push({
          id: `lane_box_${lane.id}`,
          laneIdx: lIdx,
          x: MARGIN_X,
          y: laneStartY,
          width: laneWidth,
          height: laneEndY - laneStartY,
          title: lane.title,
          badgeText: lane.badgeText,
          subBadgeText: lane.subBadgeText,
          zBadgeText: lane.zBadgeText,
          color: lane.color,
          isActive: lane.isActive,
          flowVariantId: lane.flowVariantId,
          substrateId: lane.substrateId,
        });
      }

      curY = laneEndY + (isMultiLane ? LANE_GAP_Y : 4);
    });

    contentHeight = curY;
  }

  return {
    nodes,
    connectors,
    bondConnectors,
    diamonds,
    blockBoxes,
    laneBoxes,
    endBadges,
    contentWidth,
    contentHeight,
  };
}
