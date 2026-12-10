/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  ProcessFlow,
  ProcessProject,
  ProcessZScalingSettings,
} from '../types/microfab';
import { normalizeIncomingFlow } from './flowImportUtils';
import {
  flattenFlowForStandaloneExport,
  getActiveSubstrate,
  isProcessProject,
  normalizeLoadedProjectOrFlow,
  wrapFlowAsProject,
} from './projectUtils';

export type ProcessExportScope = 'project' | 'active-flattened';

interface SaveFilePickerAcceptType {
  description?: string;
  accept: Record<string, string[]>;
}

interface FileSystemWritable {
  write: (data: Blob | string) => Promise<void>;
  close: () => Promise<void>;
}

export interface FileSystemFileHandleLike {
  name?: string;
  createWritable: () => Promise<FileSystemWritable>;
  queryPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
}

type ShowSaveFilePickerFn = (options?: {
  suggestedName?: string;
  types?: SaveFilePickerAcceptType[];
  excludeAcceptAllOption?: boolean;
}) => Promise<FileSystemFileHandleLike>;

function stripFlowGds(flow: ProcessFlow): ProcessFlow {
  const { gdsLayout: _omittedGds, ...flowWithoutGds } = flow;
  return flowWithoutGds;
}

export function getExportTargetTitle(
  target: ProcessFlow | ProcessProject,
  exportScope: ProcessExportScope = 'project'
): string {
  if (isProcessProject(target)) {
    if (exportScope === 'active-flattened') {
      return getActiveSubstrate(target).flow.title || target.title || 'process';
    }
    return target.title || getActiveSubstrate(target).flow.title || 'project';
  }
  return target.title || 'process';
}

/**
 * Returns a ProcessFlow or ProcessProject payload for JSON export/save,
 * optionally stripping 2D GDS layout data or flattening the active wafer into a standalone flow.
 */
export function buildProcessExportPayload(
  target: ProcessFlow | ProcessProject,
  options?: { omitGds?: boolean; exportScope?: ProcessExportScope }
): ProcessFlow | ProcessProject {
  const omitGds = Boolean(options?.omitGds);
  const scope: ProcessExportScope = options?.exportScope || 'project';

  if (isProcessProject(target)) {
    if (scope === 'active-flattened' || target.substrates.length <= 1) {
      const active = getActiveSubstrate(target);
      const flattened = flattenFlowForStandaloneExport(target, active.id);
      return omitGds ? stripFlowGds(flattened) : flattened;
    }

    if (omitGds) {
      return {
        ...target,
        substrates: target.substrates.map((sub) => ({
          ...sub,
          flow: stripFlowGds(sub.flow),
        })),
      };
    }
    return target;
  }

  return omitGds ? stripFlowGds(target) : target;
}

export function buildDefaultProcessFilename(
  title: string,
  omitGds: boolean
): string {
  const slug =
    (title || 'process')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'process';
  return omitGds ? `${slug}_process_no_gds.json` : `${slug}_process.json`;
}

export function normalizeProcessJsonFilename(filename: string): string {
  const trimmed = filename.trim() || 'process.json';
  return trimmed.toLowerCase().endsWith('.json') ? trimmed : `${trimmed}.json`;
}

export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function estimateProcessJsonBytes(
  target: ProcessFlow | ProcessProject,
  options?: { omitGds?: boolean; exportScope?: ProcessExportScope }
): { json: string; bytes: number } {
  const payload = buildProcessExportPayload(target, options);
  const json = JSON.stringify(payload, null, 2);
  const bytes =
    typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(json).length
      : json.length;
  return { json, bytes };
}

export function supportsSaveFilePicker(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as { showSaveFilePicker?: unknown };
  return typeof w.showSaveFilePicker === 'function';
}

function triggerBrowserBlobDownload(json: string, filename: string): void {
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const downloadAnchor = document.createElement('a');
  downloadAnchor.href = url;
  downloadAnchor.download = filename;
  document.body.appendChild(downloadAnchor);
  downloadAnchor.click();
  downloadAnchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Downloads the ProcessFlow or ProcessProject as a formatted .json file.
 */
export function downloadProcessJson(
  target: ProcessFlow | ProcessProject,
  options?: { omitGds?: boolean; filename?: string; exportScope?: ProcessExportScope }
): string {
  const omitGds = Boolean(options?.omitGds);
  const exportScope = options?.exportScope || 'project';
  const safeFilename = normalizeProcessJsonFilename(
    options?.filename ||
      buildDefaultProcessFilename(getExportTargetTitle(target, exportScope), omitGds)
  );
  const { json } = estimateProcessJsonBytes(target, { omitGds, exportScope });
  triggerBrowserBlobDownload(json, safeFilename);
  return safeFilename;
}

export interface ExportProcessResult {
  status: 'saved-picker' | 'downloaded' | 'cancelled';
  filename: string;
  fileHandle?: FileSystemFileHandleLike;
  fallbackNotice?: string;
}

/**
 * Saves ProcessFlow/ProcessProject JSON via "Save As", using the native file destination picker when requested
 * and supported, with graceful fallback to standard browser download if blocked.
 */
export async function exportProcessWithDestination(
  target: ProcessFlow | ProcessProject,
  options: {
    omitGds: boolean;
    filename: string;
    useDestinationPicker: boolean;
    exportScope?: ProcessExportScope;
  }
): Promise<ExportProcessResult> {
  const exportScope = options.exportScope || 'project';
  const safeFilename = normalizeProcessJsonFilename(
    options.filename ||
      buildDefaultProcessFilename(
        getExportTargetTitle(target, exportScope),
        options.omitGds
      )
  );
  const { json } = estimateProcessJsonBytes(target, {
    omitGds: options.omitGds,
    exportScope,
  });

  if (options.useDestinationPicker && supportsSaveFilePicker()) {
    try {
      const picker = (
        window as unknown as { showSaveFilePicker: ShowSaveFilePickerFn }
      ).showSaveFilePicker;
      const handle = await picker({
        suggestedName: safeFilename,
        types: [
          {
            description: 'MicroFlow Process JSON',
            accept: { 'application/json': ['.json'] },
          },
        ],
      });
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return {
        status: 'saved-picker',
        filename: handle.name || safeFilename,
        fileHandle: handle,
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return {
          status: 'cancelled',
          filename: safeFilename,
        };
      }
      // Cross-origin iframe or browser security restriction: fall back cleanly to browser download
      triggerBrowserBlobDownload(json, safeFilename);
      return {
        status: 'downloaded',
        filename: safeFilename,
        fallbackNotice:
          'Native folder picker was blocked by the browser or embedded preview, so the file was saved via standard browser download.',
      };
    }
  }

  triggerBrowserBlobDownload(json, safeFilename);
  return {
    status: 'downloaded',
    filename: safeFilename,
  };
}

export interface DirectSaveResult {
  status: 'saved-handle' | 'downloaded';
  filename: string;
  fileHandle?: FileSystemFileHandleLike;
}

/**
 * Direct "Save" without pop-up: overwrites the existing FileSystemFileHandle if available
 * and writable, otherwise triggers a direct browser download using the active filename/settings.
 */
export async function saveProcessDirect(
  target: ProcessFlow | ProcessProject,
  options?: {
    omitGds?: boolean;
    filename?: string;
    fileHandle?: FileSystemFileHandleLike;
    exportScope?: ProcessExportScope;
  }
): Promise<DirectSaveResult> {
  const omitGds = Boolean(options?.omitGds);
  const exportScope = options?.exportScope || 'project';
  const safeFilename = normalizeProcessJsonFilename(
    options?.filename ||
      buildDefaultProcessFilename(getExportTargetTitle(target, exportScope), omitGds)
  );
  const { json } = estimateProcessJsonBytes(target, { omitGds, exportScope });

  const handle = options?.fileHandle;
  if (handle) {
    try {
      if (typeof handle.queryPermission === 'function') {
        const currentPerm = await handle.queryPermission({ mode: 'readwrite' });
        if (currentPerm !== 'granted' && typeof handle.requestPermission === 'function') {
          const requestedPerm = await handle.requestPermission({ mode: 'readwrite' });
          if (requestedPerm !== 'granted') {
            throw new Error('Write permission denied');
          }
        }
      }
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return {
        status: 'saved-handle',
        filename: handle.name || safeFilename,
        fileHandle: handle,
      };
    } catch {
      // Handle may be stale or blocked; fall back cleanly to direct download
    }
  }

  triggerBrowserBlobDownload(json, safeFilename);
  return {
    status: 'downloaded',
    filename: safeFilename,
  };
}

/**
 * Validates and sanitizes saved per-flow Z-scaling settings from JSON or localStorage.
 */
export function sanitizeZScalingSettings(
  raw: unknown
): ProcessZScalingSettings | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const candidate = raw as Record<string, unknown>;
  const out: ProcessZScalingSettings = {};

  if (
    typeof candidate.zScale === 'number' &&
    Number.isFinite(candidate.zScale) &&
    candidate.zScale > 0
  ) {
    out.zScale = Math.max(0.2, Math.min(20, candidate.zScale));
  }
  if (typeof candidate.zAspect1to1 === 'boolean') {
    out.zAspect1to1 = candidate.zAspect1to1;
  }
  if (typeof candidate.lockSharedYScale === 'boolean') {
    out.lockSharedYScale = candidate.lockSharedYScale;
  }
  if (
    candidate.piecewiseMode === 'linear' ||
    candidate.piecewiseMode === 'auto' ||
    candidate.piecewiseMode === 'custom'
  ) {
    out.piecewiseMode = candidate.piecewiseMode;
  }
  if (
    typeof candidate.autoCompression === 'number' &&
    Number.isFinite(candidate.autoCompression)
  ) {
    out.autoCompression = Math.max(0, Math.min(1, candidate.autoCompression));
  }
  if (candidate.customZConfig && typeof candidate.customZConfig === 'object') {
    const cfg = candidate.customZConfig as Record<string, unknown>;
    const rawBps = Array.isArray(cfg.breakpointsNm)
      ? cfg.breakpointsNm
          .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
          .slice()
          .sort((a, b) => a - b)
      : [];
    const expectedZones = rawBps.length + 1;
    const rawGains = Array.isArray(cfg.zoneGains)
      ? cfg.zoneGains.map((g) =>
          typeof g === 'number' && Number.isFinite(g) && g > 0 ? g : 1
        )
      : [];
    const zoneGains = Array.from({ length: expectedZones }, (_, i) =>
      i < rawGains.length ? rawGains[i] : 1
    );
    out.customZConfig = {
      breakpointsNm: rawBps,
      zoneGains,
    };
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Parses and validates an uploaded .json process or multi-wafer project file before showing Load Process preview.
 */
export function parseAndNormalizeProcessFile(
  rawText: string,
  fileName?: string
): {
  flow?: ProcessFlow;
  project?: ProcessProject;
  isMultiSubstrate?: boolean;
  error?: string;
} {
  const label = fileName ? `"${fileName}"` : 'the selected file';
  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object') {
      return {
        error: `${label} does not contain a valid MicroFlow JSON object.`,
      };
    }

    if (isProcessProject(parsed)) {
      const normalizedRes = normalizeLoadedProjectOrFlow(parsed);
      if (!normalizedRes) {
        return {
          error: `${label} does not contain valid MicroFlow project substrates.`,
        };
      }
      const nextSubstrates = normalizedRes.project.substrates.map((sub, idx) => {
        const rawSubFlow = parsed.substrates[idx]?.flow;
        const sanitizedZ = sanitizeZScalingSettings(rawSubFlow?.zScaling);
        if (sanitizedZ) {
          return { ...sub, flow: { ...sub.flow, zScaling: sanitizedZ } };
        }
        const { zScaling: _removed, ...restFlow } = sub.flow;
        return { ...sub, flow: restFlow };
      });
      const finalProject: ProcessProject = {
        ...normalizedRes.project,
        substrates: nextSubstrates,
      };
      return {
        flow: getActiveSubstrate(finalProject).flow,
        project: finalProject,
        isMultiSubstrate: normalizedRes.isMultiSubstrate,
      };
    }

    const candidate = parsed as Partial<ProcessFlow>;
    if (!Array.isArray(candidate.steps)) {
      return {
        error: `${label} is missing a process steps array and cannot be loaded as a MicroFlow process.`,
      };
    }
    const normalized = normalizeIncomingFlow(parsed);
    if (!normalized) {
      return {
        error: `${label} does not match the MicroFlow process format.`,
      };
    }
    const sanitizedZ = sanitizeZScalingSettings(candidate.zScaling);
    if (sanitizedZ) {
      normalized.zScaling = sanitizedZ;
    } else {
      delete normalized.zScaling;
    }
    const wrappedProject = wrapFlowAsProject(normalized);
    return {
      flow: normalized,
      project: wrappedProject,
      isMultiSubstrate: false,
    };
  } catch {
    return {
      error: `Could not parse ${label} as valid JSON. Please choose a MicroFlow .json process file.`,
    };
  }
}
