/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  CleanroomTool,
  DesignVariable,
  EtchRecipe,
  Material,
  ProcessFlow,
  ProcessFlowVariant,
  ProcessProject,
  ProcessSpecification,
  ProcessStep,
  ProjectSubstrate,
  SimulationProjectContext,
  SubstrateRole,
} from '../types/microfab';
import { DEFAULT_MATERIALS } from './materials';
import { ensureFlowBlocks } from './blockUtils';
import { ensureFlowMasks } from './maskUtils';
import { resolveFlowParameters } from './variableUtils';
import { sanitizeFlowVariants, sanitizeProjectFlowVariants } from './variantUtils';

export const SUBSTRATE_PALETTE = [
  '#38bdf8', // Sky
  '#a855f7', // Purple
  '#10b981', // Emerald
  '#f59e0b', // Amber
  '#ec4899', // Pink
  '#6366f1', // Indigo
];

export const SUBSTRATE_ROLE_OPTIONS: {
  value: SubstrateRole;
  label: string;
  shortLabel: string;
}[] = [
  { value: 'primary', label: 'Primary / Base Wafer', shortLabel: 'Primary' },
  { value: 'device', label: 'Device Wafer', shortLabel: 'Device' },
  { value: 'handle', label: 'Handle / Support Wafer', shortLabel: 'Handle' },
  { value: 'cap', label: 'Cap / Lid Wafer', shortLabel: 'Cap' },
  { value: 'carrier', label: 'Temporary Carrier', shortLabel: 'Carrier' },
  { value: 'interposer', label: 'Interposer', shortLabel: 'Interposer' },
];

export const SUBSTRATE_CUTOFF_INITIAL_ID = '__substrate__';

export function getSubstrateRoleLabel(role?: SubstrateRole): string {
  return (
    SUBSTRATE_ROLE_OPTIONS.find((r) => r.value === role)?.shortLabel || 'Wafer'
  );
}

export function isProcessProject(raw: unknown): raw is ProcessProject {
  if (!raw || typeof raw !== 'object') return false;
  const candidate = raw as Partial<ProcessProject>;
  return (
    candidate.kind === 'microfab-project' &&
    Array.isArray(candidate.substrates) &&
    candidate.substrates.length > 0
  );
}

function mergeDefaultAndProjectMaterials(
  primaryMats: Material[] | undefined,
  extraMats?: Material[]
): Material[] {
  const byId = new Map<string, Material>();
  for (const m of DEFAULT_MATERIALS) {
    byId.set(m.id, m);
  }
  if (extraMats) {
    for (const m of extraMats) {
      if (m?.id) byId.set(m.id, m);
    }
  }
  if (primaryMats) {
    for (const m of primaryMats) {
      if (m?.id) byId.set(m.id, m);
    }
  }
  // Preserve order of primaryMats first, then any missing defaults/extras
  const ordered: Material[] = [];
  const seen = new Set<string>();
  for (const m of primaryMats || []) {
    if (m?.id && !seen.has(m.id)) {
      seen.add(m.id);
      ordered.push(byId.get(m.id)!);
    }
  }
  for (const [id, m] of byId.entries()) {
    if (!seen.has(id)) {
      seen.add(id);
      ordered.push(m);
    }
  }
  return ordered;
}

export function normalizeSubstrateFlow(
  rawFlow: ProcessFlow,
  sharedLibs?: {
    materials?: Material[];
    etchLibrary?: EtchRecipe[];
    toolLibrary?: CleanroomTool[];
    variables?: DesignVariable[];
  }
): ProcessFlow {
  const cloned: ProcessFlow = {
    ...rawFlow,
    substrateWidth:
      typeof rawFlow.substrateWidth === 'number' && rawFlow.substrateWidth > 0
        ? rawFlow.substrateWidth
        : 10000,
    substrateLayers:
      rawFlow.substrateLayers && rawFlow.substrateLayers.length > 0
        ? rawFlow.substrateLayers
        : [
            {
              id: `sub_${Date.now()}_default`,
              name: 'Silicon <100> Substrate',
              materialId: rawFlow.substrateMaterialId || 'mat_si_sub',
              thickness: rawFlow.substrateThickness || 3000,
            },
          ],
    steps: Array.isArray(rawFlow.steps) ? rawFlow.steps : [],
    materials: mergeDefaultAndProjectMaterials(
      sharedLibs?.materials ?? rawFlow.materials,
      rawFlow.materials
    ),
    ...(sharedLibs?.etchLibrary !== undefined
      ? { etchLibrary: sharedLibs.etchLibrary }
      : rawFlow.etchLibrary
      ? { etchLibrary: rawFlow.etchLibrary }
      : {}),
    ...(sharedLibs?.toolLibrary !== undefined
      ? { toolLibrary: sharedLibs.toolLibrary }
      : rawFlow.toolLibrary
      ? { toolLibrary: rawFlow.toolLibrary }
      : {}),
    ...(sharedLibs?.variables !== undefined
      ? { variables: sharedLibs.variables }
      : rawFlow.variables
      ? { variables: rawFlow.variables }
      : {}),
  };

  return resolveFlowParameters(ensureFlowBlocks(ensureFlowMasks(cloned)));
}

export function wrapFlowAsProject(
  rawFlow: ProcessFlow,
  opts?: {
    projectId?: string;
    title?: string;
    substrateId?: string;
    substrateName?: string;
    role?: SubstrateRole;
  }
): ProcessProject {
  const normalizedFlow = normalizeSubstrateFlow(rawFlow);
  const subId = opts?.substrateId || `wafer_${normalizedFlow.id || Date.now()}`;
  const subName =
    opts?.substrateName ||
    (normalizedFlow.title && normalizedFlow.title.trim()) ||
    'Wafer 1';

  const substrate: ProjectSubstrate = {
    id: subId,
    name: subName,
    role: opts?.role || 'primary',
    color: SUBSTRATE_PALETTE[0],
    flow: normalizedFlow,
  };

  const specs: ProcessSpecification[] | undefined =
    normalizedFlow.specifications && normalizedFlow.specifications.length > 0
      ? normalizedFlow.specifications.map((sp) => ({
          ...sp,
          ...(sp.stepId && !sp.substrateId ? { substrateId: subId } : {}),
        }))
      : undefined;

  return {
    schemaVersion: 2,
    kind: 'microfab-project',
    id: opts?.projectId || `proj_${Date.now()}`,
    title: opts?.title || normalizedFlow.title || 'Microfabrication Project',
    description: normalizedFlow.description,
    activeSubstrateId: subId,
    substrates: [substrate],
    materials: normalizedFlow.materials,
    ...(normalizedFlow.etchLibrary
      ? { etchLibrary: normalizedFlow.etchLibrary }
      : {}),
    ...(normalizedFlow.toolLibrary
      ? { toolLibrary: normalizedFlow.toolLibrary }
      : {}),
    ...(normalizedFlow.variables
      ? { variables: normalizedFlow.variables }
      : {}),
    ...(specs ? { specifications: specs } : {}),
    ...(normalizedFlow.flowVariants && normalizedFlow.flowVariants.length > 0
      ? { flowVariants: normalizedFlow.flowVariants }
      : {}),
    ...(normalizedFlow.activeFlowVariantId
      ? { activeFlowVariantId: normalizedFlow.activeFlowVariantId }
      : {}),
    ...(normalizedFlow.docExportSettings
      ? { docExportSettings: normalizedFlow.docExportSettings }
      : {}),
    ...(normalizedFlow.flowchartDisplaySettings
      ? { flowchartDisplaySettings: normalizedFlow.flowchartDisplaySettings }
      : {}),
  };
}

export function getActiveSubstrate(project: ProcessProject): ProjectSubstrate {
  const found = project.substrates.find(
    (s) => s.id === project.activeSubstrateId
  );
  return found || project.substrates[0];
}

export function syncProjectSharedResources(
  project: ProcessProject,
  authoritativeSubstrateId?: string
): ProcessProject {
  const sourceSub = authoritativeSubstrateId
    ? project.substrates.find((s) => s.id === authoritativeSubstrateId)
    : undefined;

  const materials = sourceSub
    ? mergeDefaultAndProjectMaterials(sourceSub.flow.materials, project.materials)
    : mergeDefaultAndProjectMaterials(project.materials);
  const variables = sourceSub
    ? sourceSub.flow.variables
    : project.variables;
  const etchLibrary = sourceSub
    ? sourceSub.flow.etchLibrary
    : project.etchLibrary;
  const toolLibrary = sourceSub
    ? sourceSub.flow.toolLibrary
    : project.toolLibrary;

  let anySubChanged = false;
  const nextSubstrates = project.substrates.map((sub) => {
    const f = sub.flow;
    const needsSync =
      f.materials !== materials ||
      f.variables !== variables ||
      f.etchLibrary !== etchLibrary ||
      f.toolLibrary !== toolLibrary;
    if (!needsSync) return sub;
    anySubChanged = true;
    const updatedFlow = resolveFlowParameters({
      ...f,
      materials,
      ...(variables !== undefined ? { variables } : {}),
      ...(etchLibrary !== undefined ? { etchLibrary } : {}),
      ...(toolLibrary !== undefined ? { toolLibrary } : {}),
    });
    return {
      ...sub,
      flow: updatedFlow,
    };
  });

  if (
    !anySubChanged &&
    project.materials === materials &&
    project.variables === variables &&
    project.etchLibrary === etchLibrary &&
    project.toolLibrary === toolLibrary
  ) {
    return project;
  }

  return {
    ...project,
    materials,
    ...(variables !== undefined ? { variables } : {}),
    ...(etchLibrary !== undefined ? { etchLibrary } : {}),
    ...(toolLibrary !== undefined ? { toolLibrary } : {}),
    substrates: nextSubstrates,
  };
}

export function buildSimulationProjectContext(
  project: ProcessProject
): SimulationProjectContext {
  const substratesById: Record<string, ProjectSubstrate> = {};
  for (const sub of project.substrates) {
    substratesById[sub.id] = sub;
  }
  return {
    substratesById,
    activeSubstrateId: project.activeSubstrateId,
  };
}

export function resolveTargetSubstrateSimIndex(
  targetFlow: ProcessFlow,
  sourceUpToStepId?: string
): number | undefined {
  if (!sourceUpToStepId) return undefined;
  if (sourceUpToStepId === SUBSTRATE_CUTOFF_INITIAL_ID) return -1;

  const targetIdx = targetFlow.steps.findIndex((s) => s.id === sourceUpToStepId);
  if (targetIdx < 0) return undefined;

  let enabledCount = 0;
  for (let i = 0; i <= targetIdx; i++) {
    if (targetFlow.steps[i].enabled !== false) {
      enabledCount++;
    }
  }
  return enabledCount - 1;
}

export function sliceFlowUpToStepId(
  flow: ProcessFlow,
  sourceUpToStepId?: string
): ProcessFlow {
  if (!sourceUpToStepId) return flow;
  if (sourceUpToStepId === SUBSTRATE_CUTOFF_INITIAL_ID) {
    return {
      ...flow,
      steps: [],
    };
  }
  const idx = flow.steps.findIndex((s) => s.id === sourceUpToStepId);
  if (idx < 0) return flow;
  return {
    ...flow,
    steps: flow.steps.slice(0, idx + 1),
  };
}

export function getEffectiveBondSourceIdsForStep(step: ProcessStep): string[] {
  const ids: string[] = [];
  if (
    step.type === 'bonding' &&
    step.bonding?.sourceType === 'project-substrate' &&
    step.bonding.sourceSubstrateId
  ) {
    ids.push(step.bonding.sourceSubstrateId);
  }
  if (step.variants && step.variants.length > 0) {
    for (const v of step.variants) {
      if (
        v.type === 'bonding' &&
        v.bonding?.sourceType === 'project-substrate' &&
        v.bonding.sourceSubstrateId &&
        !ids.includes(v.bonding.sourceSubstrateId)
      ) {
        ids.push(v.bonding.sourceSubstrateId);
      }
    }
  }
  return ids;
}

export function wouldCreateSubstrateBondCycle(
  project: ProcessProject,
  holderSubstrateId: string,
  candidateSourceSubstrateId: string
): { hasCycle: boolean; cyclePath?: string[] } {
  if (!holderSubstrateId || !candidateSourceSubstrateId) {
    return { hasCycle: false };
  }
  const nameOf = (id: string) =>
    project.substrates.find((s) => s.id === id)?.name || id;

  if (holderSubstrateId === candidateSourceSubstrateId) {
    return {
      hasCycle: true,
      cyclePath: [nameOf(holderSubstrateId), nameOf(holderSubstrateId)],
    };
  }

  const byId = new Map(project.substrates.map((s) => [s.id, s]));
  const visited = new Set<string>();
  const path: string[] = [holderSubstrateId];

  const dfs = (curId: string): boolean => {
    if (curId === holderSubstrateId) {
      path.push(curId);
      return true;
    }
    if (visited.has(curId)) return false;
    visited.add(curId);
    path.push(curId);

    const sub = byId.get(curId);
    if (sub) {
      for (const step of sub.flow.steps) {
        if (step.enabled === false) continue;
        if (
          step.type === 'bonding' &&
          step.bonding?.sourceType === 'project-substrate' &&
          step.bonding.sourceSubstrateId
        ) {
          if (dfs(step.bonding.sourceSubstrateId)) {
            return true;
          }
        }
      }
    }
    path.pop();
    return false;
  };

  if (dfs(candidateSourceSubstrateId)) {
    return {
      hasCycle: true,
      cyclePath: path.map(nameOf),
    };
  }
  return { hasCycle: false };
}

export interface SubstrateUsageRef {
  substrateId: string;
  substrateName: string;
  substrateColor?: string;
  stepId: string;
  stepIndex: number;
  stepTitle: string;
  enabled: boolean;
}

export function getSubstrateUsageReferences(
  project: ProcessProject,
  targetSubstrateId: string
): SubstrateUsageRef[] {
  const refs: SubstrateUsageRef[] = [];
  for (const sub of project.substrates) {
    if (sub.id === targetSubstrateId) continue;
    sub.flow.steps.forEach((step, stepIndex) => {
      if (
        step.type === 'bonding' &&
        step.bonding?.sourceType === 'project-substrate' &&
        step.bonding.sourceSubstrateId === targetSubstrateId
      ) {
        refs.push({
          substrateId: sub.id,
          substrateName: sub.name,
          substrateColor: sub.color,
          stepId: step.id,
          stepIndex,
          stepTitle: step.title,
          enabled: step.enabled !== false,
        });
      }
    });
  }
  return refs;
}

function cloneFlowWithFreshIds(
  source: ProcessFlow,
  newTitle: string
): ProcessFlow {
  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const stepIdMap = new Map<string, string>();
  source.steps.forEach((s, idx) => {
    stepIdMap.set(s.id, `step_${stamp}_${idx}`);
  });
  const blockIdMap = new Map<string, string>();
  (source.blocks || []).forEach((b, idx) => {
    blockIdMap.set(b.id, `blk_${stamp}_${idx}`);
  });
  const maskIdMap = new Map<string, string>();
  (source.masks || []).forEach((m, idx) => {
    maskIdMap.set(m.id, `mask_${stamp}_${idx}`);
  });

  const clonedSteps: ProcessStep[] = source.steps.map((s) => {
    const newId = stepIdMap.get(s.id)!;
    const nextBlockId = s.blockId ? blockIdMap.get(s.blockId) ?? s.blockId : undefined;
    const nextMaskId =
      s.lithography?.maskId ? maskIdMap.get(s.lithography.maskId) ?? s.lithography.maskId : undefined;
    return JSON.parse(
      JSON.stringify({
        ...s,
        id: newId,
        ...(nextBlockId ? { blockId: nextBlockId } : {}),
        ...(s.lithography && nextMaskId
          ? {
              lithography: {
                ...s.lithography,
                maskId: nextMaskId,
              },
            }
          : {}),
      })
    ) as ProcessStep;
  });

  const clonedBlocks = (source.blocks || []).map((b) => ({
    ...b,
    id: blockIdMap.get(b.id)!,
  }));

  const clonedMasks = (source.masks || []).map((m) => ({
    ...m,
    id: maskIdMap.get(m.id)!,
    windows: m.windows.map((w) => ({ ...w })),
    assignedStepId: m.assignedStepId
      ? stepIdMap.get(m.assignedStepId) ?? m.assignedStepId
      : undefined,
  }));

  return normalizeSubstrateFlow({
    ...JSON.parse(JSON.stringify(source)),
    id: `flow_${stamp}`,
    title: newTitle,
    steps: clonedSteps,
    blocks: clonedBlocks,
    masks: clonedMasks,
    specifications: undefined,
    flowVariants: undefined,
    activeFlowVariantId: undefined,
  });
}

export function addSubstrateToProject(
  project: ProcessProject,
  opts?: {
    name?: string;
    role?: SubstrateRole;
    color?: string;
    cloneFromSubstrateId?: string;
    baseFlow?: ProcessFlow;
    defaultSubstrateWidthNm?: number;
    defaultSubstrateThicknessNm?: number;
    defaultWaferDiameterMm?: number;
  }
): { project: ProcessProject; newSubstrate: ProjectSubstrate } {
  const nextNum = project.substrates.length + 1;
  const defaultName =
    opts?.role === 'cap'
      ? `Cap Wafer ${nextNum}`
      : opts?.role === 'handle'
      ? `Handle Wafer ${nextNum}`
      : opts?.role === 'carrier'
      ? `Carrier Wafer ${nextNum}`
      : opts?.role === 'device'
      ? `Device Wafer ${nextNum}`
      : `Wafer ${nextNum}`;

  const existingNames = new Set(project.substrates.map((s) => s.name.trim().toLowerCase()));
  let finalName = (opts?.name || defaultName).trim() || defaultName;
  if (existingNames.has(finalName.toLowerCase())) {
    let suffix = 2;
    while (existingNames.has(`${finalName} (${suffix})`.toLowerCase())) {
      suffix++;
    }
    finalName = `${finalName} (${suffix})`;
  }

  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const activeSub = getActiveSubstrate(project);
  let newFlow: ProcessFlow;

  if (opts?.cloneFromSubstrateId) {
    const src = project.substrates.find((s) => s.id === opts.cloneFromSubstrateId);
    if (src) {
      newFlow = cloneFlowWithFreshIds(src.flow, finalName);
    } else {
      newFlow = cloneFlowWithFreshIds(activeSub.flow, finalName);
    }
  } else if (opts?.baseFlow) {
    newFlow = normalizeSubstrateFlow(
      {
        ...JSON.parse(JSON.stringify(opts.baseFlow)),
        id: `flow_${stamp}`,
        title: finalName,
      },
      {
        materials: project.materials,
        etchLibrary: project.etchLibrary,
        toolLibrary: project.toolLibrary,
        variables: project.variables,
      }
    );
  } else {
    const newThickness = Math.max(
      100,
      Math.min(5000000, Math.round(Number(opts?.defaultSubstrateThicknessNm) || 750000))
    );
    const newDiameter = [100, 150, 200, 300].includes(Number(opts?.defaultWaferDiameterMm))
      ? Number(opts?.defaultWaferDiameterMm)
      : activeSub.flow.waferEdge?.diameterMm ?? 200;
    const newWidth = Math.max(
      1000,
      Math.min(
        newDiameter * 1_000_000,
        Math.round(
          Number(opts?.defaultSubstrateWidthNm) || activeSub.flow.substrateWidth || 10000
        )
      )
    );
    newFlow = normalizeSubstrateFlow(
      {
        id: `flow_${stamp}`,
        title: finalName,
        description: `${finalName} fabrication flow`,
        substrateWidth: newWidth,
        substrateThickness: newThickness,
        substrateMaterialId: 'mat_si_sub',
        substrateLayers: [
          {
            id: `sub_layer_${stamp}`,
            name: 'Bulk Silicon <100>',
            materialId: 'mat_si_sub',
            thickness: newThickness,
          },
        ],
        waferEdge: {
          diameterMm: newDiameter,
        },
        materials: project.materials,
        steps: [],
        blocks: [],
        masks: [],
      },
      {
        materials: project.materials,
        etchLibrary: project.etchLibrary,
        toolLibrary: project.toolLibrary,
        variables: project.variables,
      }
    );
  }

  const nextColor =
    opts?.color ||
    SUBSTRATE_PALETTE[project.substrates.length % SUBSTRATE_PALETTE.length];

  const newSubstrate: ProjectSubstrate = {
    id: `wafer_${stamp}`,
    name: finalName,
    role: opts?.role || (nextNum === 2 ? 'cap' : 'device'),
    color: nextColor,
    flow: newFlow,
  };

  const nextProject = syncProjectSharedResources({
    ...project,
    activeSubstrateId: newSubstrate.id,
    substrates: [...project.substrates, newSubstrate],
  });

  return { project: nextProject, newSubstrate };
}

export function renameSubstrateInProject(
  project: ProcessProject,
  substrateId: string,
  patch: { name?: string; role?: SubstrateRole; color?: string }
): ProcessProject {
  const targetSub = project.substrates.find((s) => s.id === substrateId);
  const nextTargetName =
    patch.name !== undefined && targetSub
      ? patch.name.trim() || targetSub.name
      : undefined;
  const shouldSyncProjectTitle = Boolean(
    nextTargetName &&
      targetSub &&
      (project.substrates.length <= 1 ||
        project.title.trim() === targetSub.name.trim() ||
        project.title.trim() === targetSub.flow.title.trim())
  );

  const nextSubstrates = project.substrates.map((s) => {
    if (s.id !== substrateId) return s;
    const nextName = patch.name !== undefined ? patch.name.trim() || s.name : s.name;
    return {
      ...s,
      name: nextName,
      ...(patch.role !== undefined ? { role: patch.role } : {}),
      ...(patch.color !== undefined ? { color: patch.color } : {}),
      ...(patch.name !== undefined ? { flow: { ...s.flow, title: nextName } } : {}),
    };
  });
  return {
    ...project,
    ...(shouldSyncProjectTitle && nextTargetName ? { title: nextTargetName } : {}),
    substrates: nextSubstrates,
  };
}

export function flattenFlowForStandaloneExport(
  project: ProcessProject,
  substrateId: string,
  visitedIds: Set<string> = new Set()
): ProcessFlow {
  const sub =
    project.substrates.find((s) => s.id === substrateId) || project.substrates[0];
  if (visitedIds.has(sub.id)) {
    return resolveFlowParameters(sub.flow);
  }
  const nextVisited = new Set(visitedIds);
  nextVisited.add(sub.id);

  const byId = new Map(project.substrates.map((s) => [s.id, s]));

  const convertStep = (step: ProcessStep): ProcessStep => {
    if (
      step.type === 'bonding' &&
      step.bonding?.sourceType === 'project-substrate' &&
      step.bonding.sourceSubstrateId
    ) {
      const targetSub = byId.get(step.bonding.sourceSubstrateId);
      if (targetSub && !nextVisited.has(targetSub.id)) {
        const flattenedTarget = flattenFlowForStandaloneExport(
          project,
          targetSub.id,
          nextVisited
        );
        const slicedTarget = sliceFlowUpToStepId(
          flattenedTarget,
          step.bonding.sourceUpToStepId
        );
        return {
          ...step,
          bonding: {
            ...step.bonding,
            sourceType: 'imported-flow',
            importedFlow: slicedTarget,
            importedFlowTitle: targetSub.name,
            sourceSubstrateId: undefined,
            sourceUpToStepId: undefined,
          },
        };
      }
    }
    return step;
  };

  const nextSteps = sub.flow.steps.map((step) => {
    const converted = convertStep(step);
    if (converted.variants && converted.variants.length > 0) {
      return {
        ...converted,
        variants: converted.variants.map((v) =>
          v.type === 'bonding' &&
          v.bonding?.sourceType === 'project-substrate' &&
          v.bonding.sourceSubstrateId
            ? (() => {
                const targetSub = byId.get(v.bonding.sourceSubstrateId!);
                if (!targetSub || nextVisited.has(targetSub.id)) return v;
                const flattenedTarget = flattenFlowForStandaloneExport(
                  project,
                  targetSub.id,
                  nextVisited
                );
                const slicedTarget = sliceFlowUpToStepId(
                  flattenedTarget,
                  v.bonding.sourceUpToStepId
                );
                return {
                  ...v,
                  bonding: {
                    ...v.bonding,
                    sourceType: 'imported-flow' as const,
                    importedFlow: slicedTarget,
                    importedFlowTitle: targetSub.name,
                    sourceSubstrateId: undefined,
                    sourceUpToStepId: undefined,
                  },
                };
              })()
            : v
        ),
      };
    }
    return converted;
  });

  const standaloneSpecs = (project.specifications || []).filter(
    (sp) => !sp.substrateId || sp.substrateId === sub.id
  );
  const baseExportFlow = resolveFlowParameters({
    ...sub.flow,
    steps: nextSteps,
    ...(standaloneSpecs.length > 0 ? { specifications: standaloneSpecs } : {}),
    ...(project.flowVariants && project.flowVariants.length > 0
      ? { flowVariants: project.flowVariants }
      : {}),
    ...(project.activeFlowVariantId
      ? { activeFlowVariantId: project.activeFlowVariantId }
      : {}),
    ...(project.docExportSettings
      ? { docExportSettings: project.docExportSettings }
      : {}),
    ...(project.flowchartDisplaySettings
      ? { flowchartDisplaySettings: project.flowchartDisplaySettings }
      : {}),
  });
  return sanitizeFlowVariants(baseExportFlow);
}

export function removeSubstrateFromProject(
  project: ProcessProject,
  substrateId: string
): ProcessProject {
  if (project.substrates.length <= 1) return project;
  const removedSub = project.substrates.find((s) => s.id === substrateId);
  if (!removedSub) return project;

  // Snapshot the removed substrate into any bonding step that referenced it
  // so existing downstream geometry remains intact as a self-contained imported flow
  const frozenFlow = flattenFlowForStandaloneExport(project, removedSub.id);

  const freezeBondingStep = (step: ProcessStep): ProcessStep => {
    if (
      step.type === 'bonding' &&
      step.bonding?.sourceType === 'project-substrate' &&
      step.bonding.sourceSubstrateId === removedSub.id
    ) {
      return {
        ...step,
        bonding: {
          ...step.bonding,
          sourceType: 'imported-flow',
          importedFlow: sliceFlowUpToStepId(frozenFlow, step.bonding.sourceUpToStepId),
          importedFlowTitle: removedSub.name,
          sourceSubstrateId: undefined,
          sourceUpToStepId: undefined,
        },
      };
    }
    return step;
  };

  const remaining = project.substrates
    .filter((s) => s.id !== substrateId)
    .map((s) => ({
      ...s,
      flow: resolveFlowParameters({
        ...s.flow,
        steps: s.flow.steps.map(freezeBondingStep),
      }),
    }));

  const nextActiveId =
    project.activeSubstrateId === substrateId
      ? remaining[0].id
      : project.activeSubstrateId;

  const nextSpecifications = project.specifications
    ? project.specifications.map((sp) =>
        sp.substrateId === substrateId
          ? { ...sp, substrateId: undefined, stepId: undefined }
          : sp
      )
    : undefined;

  return sanitizeProjectFlowVariants({
    ...project,
    activeSubstrateId: nextActiveId,
    substrates: remaining,
    ...(nextSpecifications ? { specifications: nextSpecifications } : {}),
  });
}

export function reorderSubstratesInProject(
  project: ProcessProject,
  fromIndex: number,
  toIndex: number
): ProcessProject {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= project.substrates.length ||
    toIndex >= project.substrates.length
  ) {
    return project;
  }
  const next = [...project.substrates];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return {
    ...project,
    substrates: next,
  };
}

export function normalizeLoadedProjectOrFlow(
  raw: unknown
): { project: ProcessProject; isMultiSubstrate: boolean } | null {
  if (!raw || typeof raw !== 'object') return null;

  if (isProcessProject(raw)) {
    const rawProj = raw as ProcessProject;
    const sharedLibs = {
      materials: mergeDefaultAndProjectMaterials(
        rawProj.materials,
        rawProj.substrates[0]?.flow?.materials
      ),
      etchLibrary: rawProj.etchLibrary,
      toolLibrary: rawProj.toolLibrary,
      variables: rawProj.variables,
    };

    const substrates: ProjectSubstrate[] = rawProj.substrates
      .filter((s) => s && s.flow && Array.isArray(s.flow.steps))
      .map((s, idx) => ({
        id: s.id || `wafer_${idx + 1}`,
        name: s.name || s.flow.title || `Wafer ${idx + 1}`,
        role: s.role || (idx === 0 ? 'primary' : 'device'),
        color: s.color || SUBSTRATE_PALETTE[idx % SUBSTRATE_PALETTE.length],
        flow: normalizeSubstrateFlow(s.flow, sharedLibs),
      }));

    if (substrates.length === 0) return null;

    const activeId = substrates.some((s) => s.id === rawProj.activeSubstrateId)
      ? rawProj.activeSubstrateId
      : substrates[0].id;

    // Merge legacy per-substrate specifications into project-level specifications
    const mergedSpecs: ProcessSpecification[] = [];
    const seenSpecIds = new Set<string>();
    const stepOwnerById = new Map<string, string>();
    for (const s of substrates) {
      for (const st of s.flow.steps) {
        stepOwnerById.set(st.id, s.id);
      }
    }
    const pushSpec = (sp: ProcessSpecification, fallbackSubId?: string) => {
      if (!sp || !sp.id || seenSpecIds.has(sp.id)) return;
      seenSpecIds.add(sp.id);
      const inferredSubId =
        sp.substrateId ||
        (sp.stepId ? stepOwnerById.get(sp.stepId) : undefined) ||
        fallbackSubId;
      mergedSpecs.push(
        inferredSubId ? { ...sp, substrateId: inferredSubId } : { ...sp }
      );
    };
    for (const sp of rawProj.specifications || []) {
      pushSpec(sp);
    }
    for (const s of substrates) {
      for (const sp of s.flow.specifications || []) {
        pushSpec(sp, s.id);
      }
    }

    // Merge legacy per-substrate flowVariants into project-level flowVariants
    const mergedFlowVariants: ProcessFlowVariant[] = [];
    const seenFvIds = new Set<string>();
    const pushFv = (fv: ProcessFlowVariant) => {
      if (!fv || !fv.id || seenFvIds.has(fv.id)) return;
      seenFvIds.add(fv.id);
      mergedFlowVariants.push({
        ...fv,
        stepVariantIds: { ...(fv.stepVariantIds || {}) },
      });
    };
    for (const fv of rawProj.flowVariants || []) {
      pushFv(fv);
    }
    for (const s of substrates) {
      for (const fv of s.flow.flowVariants || []) {
        pushFv(fv);
      }
    }
    const resolvedActiveFvId =
      rawProj.activeFlowVariantId ||
      substrates.find((s) => s.id === activeId)?.flow.activeFlowVariantId ||
      substrates.find((s) => Boolean(s.flow.activeFlowVariantId))?.flow.activeFlowVariantId;

    const project = sanitizeProjectFlowVariants(
      syncProjectSharedResources({
        schemaVersion: 2,
        kind: 'microfab-project',
        id: rawProj.id || `proj_${Date.now()}`,
        title: rawProj.title || substrates[0].flow.title || 'Microfabrication Project',
        description: rawProj.description,
        activeSubstrateId: activeId,
        substrates,
        materials: sharedLibs.materials,
        ...(sharedLibs.etchLibrary ? { etchLibrary: sharedLibs.etchLibrary } : {}),
        ...(sharedLibs.toolLibrary ? { toolLibrary: sharedLibs.toolLibrary } : {}),
        ...(sharedLibs.variables ? { variables: sharedLibs.variables } : {}),
        ...(mergedSpecs.length > 0 ? { specifications: mergedSpecs } : {}),
        ...(mergedFlowVariants.length > 0 ? { flowVariants: mergedFlowVariants } : {}),
        ...(resolvedActiveFvId ? { activeFlowVariantId: resolvedActiveFvId } : {}),
        ...(rawProj.docExportSettings && typeof rawProj.docExportSettings === 'object'
          ? { docExportSettings: rawProj.docExportSettings }
          : {}),
        ...(rawProj.flowchartDisplaySettings && typeof rawProj.flowchartDisplaySettings === 'object'
          ? { flowchartDisplaySettings: rawProj.flowchartDisplaySettings }
          : {}),
      })
    );

    return {
      project,
      isMultiSubstrate: project.substrates.length > 1,
    };
  }

  const candidate = raw as Partial<ProcessFlow>;
  if (Array.isArray(candidate.steps)) {
    const project = wrapFlowAsProject(candidate as ProcessFlow);
    return {
      project,
      isMultiSubstrate: false,
    };
  }

  return null;
}
