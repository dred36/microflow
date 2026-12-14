/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  ProcessFlow,
  ProcessFlowVariant,
  ProcessProject,
  ProcessStep,
  ProcessStepVariant,
} from '../types/microfab';

function cloneDeep<T>(val: T): T {
  if (val === undefined || val === null) return val;
  return JSON.parse(JSON.stringify(val)) as T;
}

function generateVariantId(suffix?: string): string {
  const rand = Math.random().toString(36).slice(2, 6);
  return `var_${Date.now()}_${rand}${suffix ? `_${suffix}` : ''}`;
}

export function extractVariantPayloadFromStep(
  step: ProcessStep
): Omit<ProcessStepVariant, 'id' | 'name'> {
  return {
    title: step.title,
    type: step.type,
    ...(step.side !== undefined ? { side: step.side } : {}),
    ...(step.notes !== undefined ? { notes: step.notes } : {}),
    ...(step.materialId !== undefined ? { materialId: step.materialId } : {}),
    ...(step.thickness !== undefined ? { thickness: step.thickness } : {}),
    ...(step.deposition !== undefined ? { deposition: cloneDeep(step.deposition) } : {}),
    ...(step.lithography !== undefined ? { lithography: cloneDeep(step.lithography) } : {}),
    ...(step.etch !== undefined ? { etch: cloneDeep(step.etch) } : {}),
    ...(step.strip !== undefined ? { strip: cloneDeep(step.strip) } : {}),
    ...(step.cmp !== undefined ? { cmp: cloneDeep(step.cmp) } : {}),
    ...(step.anneal !== undefined ? { anneal: cloneDeep(step.anneal) } : {}),
    ...(step.bonding !== undefined ? { bonding: cloneDeep(step.bonding) } : {}),
    ...(step.dicing !== undefined ? { dicing: cloneDeep(step.dicing) } : {}),
    ...(step.tapeFrame !== undefined ? { tapeFrame: cloneDeep(step.tapeFrame) } : {}),
    ...(step.edgeTrim !== undefined ? { edgeTrim: cloneDeep(step.edgeTrim) } : {}),
    ...(step.toolRecipe !== undefined ? { toolRecipe: cloneDeep(step.toolRecipe) } : {}),
    ...(step.paramBindings !== undefined ? { paramBindings: cloneDeep(step.paramBindings) } : {}),
  };
}

function applyVariantPayloadToStep(
  step: ProcessStep,
  variant: ProcessStepVariant
): ProcessStep {
  return {
    ...step,
    title: variant.title,
    type: variant.type,
    side: variant.side,
    notes: variant.notes,
    materialId: variant.materialId,
    thickness: variant.thickness,
    deposition: variant.deposition !== undefined ? cloneDeep(variant.deposition) : undefined,
    lithography: variant.lithography !== undefined ? cloneDeep(variant.lithography) : undefined,
    etch: variant.etch !== undefined ? cloneDeep(variant.etch) : undefined,
    strip: variant.strip !== undefined ? cloneDeep(variant.strip) : undefined,
    cmp: variant.cmp !== undefined ? cloneDeep(variant.cmp) : undefined,
    anneal: variant.anneal !== undefined ? cloneDeep(variant.anneal) : undefined,
    bonding: variant.bonding !== undefined ? cloneDeep(variant.bonding) : undefined,
    dicing: variant.dicing !== undefined ? cloneDeep(variant.dicing) : undefined,
    tapeFrame: variant.tapeFrame !== undefined ? cloneDeep(variant.tapeFrame) : undefined,
    edgeTrim: variant.edgeTrim !== undefined ? cloneDeep(variant.edgeTrim) : undefined,
    toolRecipe: variant.toolRecipe !== undefined ? cloneDeep(variant.toolRecipe) : undefined,
    paramBindings:
      variant.paramBindings !== undefined ? cloneDeep(variant.paramBindings) : undefined,
    activeVariantId: variant.id,
  };
}

export function getActiveStepVariant(step: ProcessStep): ProcessStepVariant | null {
  if (!step.variants || step.variants.length === 0) return null;
  if (step.activeVariantId) {
    const found = step.variants.find((v) => v.id === step.activeVariantId);
    if (found) return found;
  }
  return step.variants[0];
}

/**
 * Ensures step.variants[activeVariantId] reflects the current top-level ProcessStep parameters.
 * No-op if the step does not define variants.
 */
export function syncActiveVariantSnapshot(step: ProcessStep): ProcessStep {
  if (!step.variants || step.variants.length === 0) return step;
  const active = getActiveStepVariant(step);
  if (!active) return step;

  const payload = extractVariantPayloadFromStep(step);
  const nextVariants = step.variants.map((v) =>
    v.id === active.id
      ? {
          id: v.id,
          name: v.name,
          ...payload,
        }
      : v
  );

  return {
    ...step,
    activeVariantId: active.id,
    variants: nextVariants,
  };
}

function getNextDefaultVariantName(existing: ProcessStepVariant[]): string {
  const existingLower = new Set(existing.map((v) => v.name.trim().toLowerCase()));
  const letters = 'BCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (let i = 0; i < letters.length; i++) {
    const candidate = `Variant ${letters[i]}`;
    if (!existingLower.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  let n = existing.length + 1;
  while (existingLower.has(`variant ${n}`)) {
    n++;
  }
  return `Variant ${n}`;
}

/**
 * Branches the step with a new parameter variant cloned from the currently active configuration
 * and activates it immediately.
 */
export function createStepVariant(step: ProcessStep, variantName?: string): ProcessStep {
  const synced = syncActiveVariantSnapshot(step);
  const basePayload = extractVariantPayloadFromStep(synced);

  if (!synced.variants || synced.variants.length === 0) {
    const baseline: ProcessStepVariant = {
      id: generateVariantId('base'),
      name: 'Baseline',
      ...cloneDeep(basePayload),
    };
    const nextName = variantName?.trim() || 'Variant B';
    const branched: ProcessStepVariant = {
      id: generateVariantId('b'),
      name: nextName,
      ...cloneDeep(basePayload),
    };
    return {
      ...synced,
      variants: [baseline, branched],
      activeVariantId: branched.id,
    };
  }

  const nextName = variantName?.trim() || getNextDefaultVariantName(synced.variants);
  const branched: ProcessStepVariant = {
    id: generateVariantId('v'),
    name: nextName,
    ...cloneDeep(basePayload),
  };

  return {
    ...synced,
    variants: [...synced.variants, branched],
    activeVariantId: branched.id,
  };
}

export function duplicateStepVariant(step: ProcessStep, sourceVariantId?: string): ProcessStep {
  const synced = syncActiveVariantSnapshot(step);
  if (!synced.variants || synced.variants.length === 0) {
    return createStepVariant(synced);
  }
  const source =
    (sourceVariantId && synced.variants.find((v) => v.id === sourceVariantId)) ||
    getActiveStepVariant(synced) ||
    synced.variants[0];

  const existingLower = new Set(synced.variants.map((v) => v.name.trim().toLowerCase()));
  let candidate = `${source.name} (Copy)`;
  let counter = 2;
  while (existingLower.has(candidate.toLowerCase())) {
    candidate = `${source.name} (Copy ${counter})`;
    counter++;
  }

  const cloned: ProcessStepVariant = {
    ...cloneDeep(source),
    id: generateVariantId('dup'),
    name: candidate,
  };

  const nextStep = applyVariantPayloadToStep(synced, cloned);
  return {
    ...nextStep,
    variants: [...synced.variants, cloned],
    activeVariantId: cloned.id,
  };
}

/**
 * Saves current active fields into the current variant and loads targetVariantId onto the step.
 */
export function switchStepVariant(step: ProcessStep, targetVariantId: string): ProcessStep {
  if (!step.variants || step.variants.length === 0) return step;
  const synced = syncActiveVariantSnapshot(step);
  const target = synced.variants?.find((v) => v.id === targetVariantId);
  if (!target || target.id === synced.activeVariantId) return synced;
  return applyVariantPayloadToStep(synced, target);
}

export function renameStepVariant(
  step: ProcessStep,
  variantId: string,
  name: string
): ProcessStep {
  if (!step.variants || step.variants.length === 0) return step;
  const trimmed = name.trim();
  if (!trimmed) return step;
  return {
    ...step,
    variants: step.variants.map((v) => (v.id === variantId ? { ...v, name: trimmed } : v)),
  };
}

/**
 * Deletes a variant. If only 1 variant remains afterward, applies that remaining variant
 * onto the step and collapses variants back into a standard single-configuration step.
 */
export function deleteStepVariant(step: ProcessStep, variantId: string): ProcessStep {
  const synced = syncActiveVariantSnapshot(step);
  if (!synced.variants || synced.variants.length === 0) return synced;

  const idx = synced.variants.findIndex((v) => v.id === variantId);
  if (idx < 0) return synced;

  const remaining = synced.variants.filter((v) => v.id !== variantId);
  if (remaining.length === 0) {
    return {
      ...synced,
      variants: undefined,
      activeVariantId: undefined,
      variantMaskEditMode: undefined,
    };
  }

  if (remaining.length === 1) {
    const solo = remaining[0];
    const applied = applyVariantPayloadToStep(synced, solo);
    return {
      ...applied,
      variants: undefined,
      activeVariantId: undefined,
      variantMaskEditMode: undefined,
    };
  }

  const wasActive = synced.activeVariantId === variantId;
  if (!wasActive) {
    return {
      ...synced,
      variants: remaining,
    };
  }

  const nextActive = remaining[Math.min(idx, remaining.length - 1)];
  const applied = applyVariantPayloadToStep(synced, nextActive);
  return {
    ...applied,
    variants: remaining,
    activeVariantId: nextActive.id,
  };
}

/**
 * When duplicating an entire ProcessStep, regenerate variant IDs and detach lithography maskIds
 * so the cloned step's variants never mutate the original step's reticles or variant IDs.
 */
export function detachVariantsForDuplicatedStep(
  step: ProcessStep,
  idSeed: number
): ProcessStep {
  const synced = syncActiveVariantSnapshot(step);
  if (!synced.variants || synced.variants.length === 0) return synced;

  let nextActiveId: string | undefined;
  const nextVariants: ProcessStepVariant[] = synced.variants.map((v, vIdx) => {
    const newId = `var_${idSeed}_${vIdx}_${Math.random().toString(36).slice(2, 5)}`;
    if (v.id === synced.activeVariantId) {
      nextActiveId = newId;
    }
    return {
      ...cloneDeep(v),
      id: newId,
      ...(v.lithography
        ? {
            lithography: {
              ...cloneDeep(v.lithography),
              maskId: undefined,
              maskName: undefined,
              windows: (v.lithography.windows || []).map((w, wIdx) => ({
                ...w,
                id: `w_${idSeed}_${vIdx}_${wIdx}`,
              })),
            },
          }
        : {}),
    };
  });

  return {
    ...synced,
    variants: nextVariants,
    activeVariantId: nextActiveId || nextVariants[0].id,
  };
}

export const FLOW_VARIANT_PALETTE = [
  '#8b5cf6',
  '#0ea5e9',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#06b6d4',
];

function generateFlowVariantId(): string {
  const rand = Math.random().toString(36).slice(2, 6);
  return `fv_${Date.now()}_${rand}`;
}

export function captureActiveStepVariantMap(flow: ProcessFlow): Record<string, string> {
  const map: Record<string, string> = {};
  for (const step of flow.steps) {
    if (!step.variants || step.variants.length <= 1) continue;
    const active = getActiveStepVariant(step);
    if (active) {
      map[step.id] = active.id;
    }
  }
  return map;
}

function getNextDefaultFlowVariantName(existing: ProcessFlowVariant[]): string {
  const existingLower = new Set(existing.map((fv) => fv.name.trim().toLowerCase()));
  if (existing.length === 0 && !existingLower.has('baseline flow')) {
    return 'Baseline Flow';
  }
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (let i = 0; i < letters.length; i++) {
    const candidate = `Flow Variant ${letters[i]}`;
    if (!existingLower.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  let n = existing.length + 1;
  while (existingLower.has(`flow variant ${n}`)) {
    n++;
  }
  return `Flow Variant ${n}`;
}

export function doesFlowMatchFlowVariant(
  flow: ProcessFlow,
  fv: ProcessFlowVariant
): boolean {
  let hasBranchedStep = false;
  for (const step of flow.steps) {
    if (!step.variants || step.variants.length <= 1) continue;
    hasBranchedStep = true;
    const active = getActiveStepVariant(step);
    const assignedId = fv.stepVariantIds[step.id];
    if (!assignedId) {
      return false;
    }
    if (!active || active.id !== assignedId) {
      return false;
    }
  }
  return hasBranchedStep || Object.keys(fv.stepVariantIds).length === 0;
}

export function sanitizeFlowVariants(flow: ProcessFlow): ProcessFlow {
  const existingList = flow.flowVariants;
  if (!existingList || existingList.length === 0) return flow;

  const branchedById = new Map<string, ProcessStep>();
  for (const step of flow.steps) {
    if (step.variants && step.variants.length > 1) {
      branchedById.set(step.id, step);
    }
  }

  let changed = false;
  const nextFlowVariants = existingList.map((fv) => {
    const nextMap: Record<string, string> = {};
    let mapChanged = false;
    for (const [stepId, varId] of Object.entries(fv.stepVariantIds)) {
      const step = branchedById.get(stepId);
      if (!step || !step.variants) {
        mapChanged = true;
        continue;
      }
      if (step.variants.some((v) => v.id === varId)) {
        nextMap[stepId] = varId;
      } else {
        const fallback = getActiveStepVariant(step) || step.variants[0];
        if (fallback) {
          nextMap[stepId] = fallback.id;
        }
        mapChanged = true;
      }
    }
    // Fill in any newly branched step that is missing an entry
    branchedById.forEach((step, stepId) => {
      if (!nextMap[stepId]) {
        const fallback = getActiveStepVariant(step) || step.variants![0];
        if (fallback) {
          nextMap[stepId] = fallback.id;
          mapChanged = true;
        }
      }
    });
    if (mapChanged) changed = true;
    return mapChanged ? { ...fv, stepVariantIds: nextMap } : fv;
  });

  if (!changed) return flow;
  return {
    ...flow,
    flowVariants: nextFlowVariants,
  };
}

export function createFlowVariant(
  flow: ProcessFlow,
  options?: {
    name?: string;
    description?: string;
    stepVariantIds?: Record<string, string>;
    color?: string;
    activate?: boolean;
  }
): { flow: ProcessFlow; created: ProcessFlowVariant } {
  const existing = flow.flowVariants || [];
  const name = options?.name?.trim() || getNextDefaultFlowVariantName(existing);
  const stepVariantIds = options?.stepVariantIds
    ? { ...options.stepVariantIds }
    : captureActiveStepVariantMap(flow);
  const color =
    options?.color || FLOW_VARIANT_PALETTE[existing.length % FLOW_VARIANT_PALETTE.length];

  const created: ProcessFlowVariant = {
    id: generateFlowVariantId(),
    name,
    ...(options?.description ? { description: options.description } : {}),
    stepVariantIds,
    color,
  };

  const nextFlow: ProcessFlow = {
    ...flow,
    flowVariants: [...existing, created],
    ...(options?.activate ? { activeFlowVariantId: created.id } : {}),
  };

  return { flow: nextFlow, created };
}

export function duplicateFlowVariant(
  flow: ProcessFlow,
  flowVariantId: string
): { flow: ProcessFlow; created: ProcessFlowVariant } | null {
  const existing = flow.flowVariants || [];
  const source = existing.find((fv) => fv.id === flowVariantId);
  if (!source) return null;

  const existingLower = new Set(existing.map((fv) => fv.name.trim().toLowerCase()));
  let candidate = `${source.name} (Copy)`;
  let counter = 2;
  while (existingLower.has(candidate.toLowerCase())) {
    candidate = `${source.name} (Copy ${counter})`;
    counter++;
  }

  return createFlowVariant(flow, {
    name: candidate,
    description: source.description,
    stepVariantIds: { ...source.stepVariantIds },
    color: FLOW_VARIANT_PALETTE[existing.length % FLOW_VARIANT_PALETTE.length],
  });
}

export function renameFlowVariant(
  flow: ProcessFlow,
  flowVariantId: string,
  name: string,
  description?: string
): ProcessFlow {
  const existing = flow.flowVariants || [];
  const trimmed = name.trim();
  if (!trimmed) return flow;
  return {
    ...flow,
    flowVariants: existing.map((fv) =>
      fv.id === flowVariantId
        ? {
            ...fv,
            name: trimmed,
            ...(description !== undefined ? { description } : {}),
          }
        : fv
    ),
  };
}

export function deleteFlowVariant(
  flow: ProcessFlow,
  flowVariantId: string
): ProcessFlow {
  const existing = flow.flowVariants || [];
  const nextList = existing.filter((fv) => fv.id !== flowVariantId);
  return {
    ...flow,
    flowVariants: nextList.length > 0 ? nextList : undefined,
    activeFlowVariantId:
      flow.activeFlowVariantId === flowVariantId ? undefined : flow.activeFlowVariantId,
  };
}

export function setFlowVariantStepAssignment(
  flow: ProcessFlow,
  flowVariantId: string,
  stepId: string,
  variantId: string
): ProcessFlow {
  const existing = flow.flowVariants || [];
  return {
    ...flow,
    flowVariants: existing.map((fv) =>
      fv.id === flowVariantId
        ? {
            ...fv,
            stepVariantIds: {
              ...fv.stepVariantIds,
              [stepId]: variantId,
            },
          }
        : fv
    ),
  };
}

export function cycleFlowVariantColor(
  flow: ProcessFlow,
  flowVariantId: string
): ProcessFlow {
  const existing = flow.flowVariants || [];
  return {
    ...flow,
    flowVariants: existing.map((fv) => {
      if (fv.id !== flowVariantId) return fv;
      const curIdx = fv.color ? FLOW_VARIANT_PALETTE.indexOf(fv.color) : -1;
      const nextColor = FLOW_VARIANT_PALETTE[(curIdx + 1) % FLOW_VARIANT_PALETTE.length];
      return { ...fv, color: nextColor };
    }),
  };
}

export function buildFlowWithFlowVariant(
  flow: ProcessFlow,
  fv: ProcessFlowVariant,
  stepUpdater?: (baseFlow: ProcessFlow, stepIdx: number, nextStep: ProcessStep) => ProcessFlow
): ProcessFlow {
  let nextFlow: ProcessFlow = {
    ...flow,
    activeFlowVariantId: fv.id,
  };

  for (let i = 0; i < nextFlow.steps.length; i++) {
    const step = nextFlow.steps[i];
    if (!step.variants || step.variants.length <= 1) continue;
    const targetVarId = fv.stepVariantIds[step.id];
    if (!targetVarId) continue;
    const active = getActiveStepVariant(step);
    if (active && active.id === targetVarId) continue;
    const hasTarget = step.variants.some((v) => v.id === targetVarId);
    if (!hasTarget) continue;

    const switched = switchStepVariant(step, targetVarId);
    if (stepUpdater) {
      nextFlow = stepUpdater(nextFlow, i, switched);
    } else {
      nextFlow = {
        ...nextFlow,
        steps: nextFlow.steps.map((s, sIdx) => (sIdx === i ? switched : s)),
      };
    }
  }

  return nextFlow;
}

/**
 * Project-level Flow Variants spanning all substrates in a ProcessProject
 */

export function getEffectiveProjectFlowVariants(
  project: ProcessProject
): ProcessFlowVariant[] {
  if (project.flowVariants && project.flowVariants.length > 0) {
    return project.flowVariants;
  }
  const merged: ProcessFlowVariant[] = [];
  const seenIds = new Set<string>();
  for (const sub of project.substrates) {
    for (const fv of sub.flow.flowVariants || []) {
      if (!seenIds.has(fv.id)) {
        seenIds.add(fv.id);
        merged.push(fv);
      }
    }
  }
  return merged;
}

export function captureProjectActiveStepVariantMap(
  project: ProcessProject
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const sub of project.substrates) {
    for (const step of sub.flow.steps) {
      if (!step.variants || step.variants.length <= 1) continue;
      const active = getActiveStepVariant(step);
      if (active) {
        map[step.id] = active.id;
      }
    }
  }
  return map;
}

export function doesProjectMatchFlowVariant(
  project: ProcessProject,
  fv: ProcessFlowVariant
): boolean {
  let hasBranchedStep = false;
  for (const sub of project.substrates) {
    for (const step of sub.flow.steps) {
      if (!step.variants || step.variants.length <= 1) continue;
      hasBranchedStep = true;
      const active = getActiveStepVariant(step);
      const assignedId = fv.stepVariantIds[step.id];
      if (!assignedId || !active || active.id !== assignedId) {
        return false;
      }
    }
  }
  return hasBranchedStep || Object.keys(fv.stepVariantIds).length === 0;
}

export function sanitizeProjectFlowVariants(project: ProcessProject): ProcessProject {
  const existingList = project.flowVariants;
  if (!existingList || existingList.length === 0) return project;

  const branchedById = new Map<string, ProcessStep>();
  for (const sub of project.substrates) {
    for (const step of sub.flow.steps) {
      if (step.variants && step.variants.length > 1) {
        branchedById.set(step.id, step);
      }
    }
  }

  let changed = false;
  const nextFlowVariants = existingList.map((fv) => {
    const nextMap: Record<string, string> = {};
    let mapChanged = false;
    for (const [stepId, varId] of Object.entries(fv.stepVariantIds)) {
      const step = branchedById.get(stepId);
      if (!step || !step.variants) {
        mapChanged = true;
        continue;
      }
      if (step.variants.some((v) => v.id === varId)) {
        nextMap[stepId] = varId;
      } else {
        const fallback = getActiveStepVariant(step) || step.variants[0];
        if (fallback) {
          nextMap[stepId] = fallback.id;
        }
        mapChanged = true;
      }
    }
    branchedById.forEach((step, stepId) => {
      if (!nextMap[stepId]) {
        const fallback = getActiveStepVariant(step) || step.variants![0];
        if (fallback) {
          nextMap[stepId] = fallback.id;
          mapChanged = true;
        }
      }
    });
    if (mapChanged) changed = true;
    return mapChanged ? { ...fv, stepVariantIds: nextMap } : fv;
  });

  if (!changed) return project;
  return {
    ...project,
    flowVariants: nextFlowVariants,
  };
}

export function createProjectFlowVariant(
  project: ProcessProject,
  options?: {
    name?: string;
    description?: string;
    stepVariantIds?: Record<string, string>;
    color?: string;
    activate?: boolean;
  }
): { project: ProcessProject; created: ProcessFlowVariant } {
  const existing = project.flowVariants || [];
  const name = options?.name?.trim() || getNextDefaultFlowVariantName(existing);
  const stepVariantIds = options?.stepVariantIds
    ? { ...options.stepVariantIds }
    : captureProjectActiveStepVariantMap(project);
  const color =
    options?.color || FLOW_VARIANT_PALETTE[existing.length % FLOW_VARIANT_PALETTE.length];

  const created: ProcessFlowVariant = {
    id: generateFlowVariantId(),
    name,
    ...(options?.description ? { description: options.description } : {}),
    stepVariantIds,
    color,
  };

  const nextProject: ProcessProject = {
    ...project,
    flowVariants: [...existing, created],
    ...(options?.activate ? { activeFlowVariantId: created.id } : {}),
  };

  return { project: nextProject, created };
}

export function duplicateProjectFlowVariant(
  project: ProcessProject,
  flowVariantId: string
): { project: ProcessProject; created: ProcessFlowVariant } | null {
  const existing = project.flowVariants || [];
  const source = existing.find((fv) => fv.id === flowVariantId);
  if (!source) return null;

  const existingLower = new Set(existing.map((fv) => fv.name.trim().toLowerCase()));
  let candidate = `${source.name} (Copy)`;
  let counter = 2;
  while (existingLower.has(candidate.toLowerCase())) {
    candidate = `${source.name} (Copy ${counter})`;
    counter++;
  }

  return createProjectFlowVariant(project, {
    name: candidate,
    description: source.description,
    stepVariantIds: { ...source.stepVariantIds },
    color: FLOW_VARIANT_PALETTE[existing.length % FLOW_VARIANT_PALETTE.length],
  });
}

export function renameProjectFlowVariant(
  project: ProcessProject,
  flowVariantId: string,
  name: string,
  description?: string
): ProcessProject {
  const existing = project.flowVariants || [];
  const trimmed = name.trim();
  if (!trimmed) return project;
  return {
    ...project,
    flowVariants: existing.map((fv) =>
      fv.id === flowVariantId
        ? {
            ...fv,
            name: trimmed,
            ...(description !== undefined ? { description } : {}),
          }
        : fv
    ),
  };
}

export function deleteProjectFlowVariant(
  project: ProcessProject,
  flowVariantId: string
): ProcessProject {
  const existing = project.flowVariants || [];
  const nextList = existing.filter((fv) => fv.id !== flowVariantId);
  return {
    ...project,
    flowVariants: nextList.length > 0 ? nextList : undefined,
    activeFlowVariantId:
      project.activeFlowVariantId === flowVariantId
        ? undefined
        : project.activeFlowVariantId,
  };
}

export function setProjectFlowVariantStepAssignment(
  project: ProcessProject,
  flowVariantId: string,
  stepId: string,
  variantId: string
): ProcessProject {
  const existing = project.flowVariants || [];
  return {
    ...project,
    flowVariants: existing.map((fv) =>
      fv.id === flowVariantId
        ? {
            ...fv,
            stepVariantIds: {
              ...fv.stepVariantIds,
              [stepId]: variantId,
            },
          }
        : fv
    ),
  };
}

export function cycleProjectFlowVariantColor(
  project: ProcessProject,
  flowVariantId: string
): ProcessProject {
  const existing = project.flowVariants || [];
  return {
    ...project,
    flowVariants: existing.map((fv) => {
      if (fv.id !== flowVariantId) return fv;
      const curIdx = fv.color ? FLOW_VARIANT_PALETTE.indexOf(fv.color) : -1;
      const nextColor = FLOW_VARIANT_PALETTE[(curIdx + 1) % FLOW_VARIANT_PALETTE.length];
      return { ...fv, color: nextColor };
    }),
  };
}

export function buildProjectWithFlowVariant(
  project: ProcessProject,
  fv: ProcessFlowVariant,
  stepUpdater?: (baseFlow: ProcessFlow, stepIdx: number, nextStep: ProcessStep) => ProcessFlow
): ProcessProject {
  const nextSubstrates = project.substrates.map((sub) => {
    let nextFlow: ProcessFlow = sub.flow;
    let flowModified = false;

    for (let i = 0; i < nextFlow.steps.length; i++) {
      const step = nextFlow.steps[i];
      if (!step.variants || step.variants.length <= 1) continue;
      const targetVarId = fv.stepVariantIds[step.id];
      if (!targetVarId) continue;
      const active = getActiveStepVariant(step);
      if (active && active.id === targetVarId) continue;
      const hasTarget = step.variants.some((v) => v.id === targetVarId);
      if (!hasTarget) continue;

      const switched = switchStepVariant(step, targetVarId);
      flowModified = true;
      if (stepUpdater) {
        nextFlow = stepUpdater(nextFlow, i, switched);
      } else {
        nextFlow = {
          ...nextFlow,
          steps: nextFlow.steps.map((s, sIdx) => (sIdx === i ? switched : s)),
        };
      }
    }

    return flowModified ? { ...sub, flow: nextFlow } : sub;
  });

  return {
    ...project,
    activeFlowVariantId: fv.id,
    substrates: nextSubstrates,
  };
}


