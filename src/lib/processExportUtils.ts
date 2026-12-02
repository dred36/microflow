/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { ProcessFlow } from '../types/microfab';

interface SaveFilePickerAcceptType {
  description?: string;
  accept: Record<string, string[]>;
}

interface FileSystemWritable {
  write: (data: Blob | string) => Promise<void>;
  close: () => Promise<void>;
}

interface FileSystemFileHandleLike {
  name?: string;
  createWritable: () => Promise<FileSystemWritable>;
}

type ShowSaveFilePickerFn = (options?: {
  suggestedName?: string;
  types?: SaveFilePickerAcceptType[];
  excludeAcceptAllOption?: boolean;
}) => Promise<FileSystemFileHandleLike>;

/**
 * Returns a ProcessFlow payload for JSON export, optionally stripping 2D GDS layout data
 * while preserving all steps, materials, variables, and sliced 1D mask levels.
 */
export function buildProcessExportPayload(
  flow: ProcessFlow,
  options?: { omitGds?: boolean }
): ProcessFlow {
  if (options?.omitGds) {
    const { gdsLayout: _omittedGds, ...flowWithoutGds } = flow;
    return flowWithoutGds;
  }
  return flow;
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
  flow: ProcessFlow,
  options?: { omitGds?: boolean }
): { json: string; bytes: number } {
  const payload = buildProcessExportPayload(flow, options);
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
 * Downloads the ProcessFlow as a formatted .json file.
 */
export function downloadProcessJson(
  flow: ProcessFlow,
  options?: { omitGds?: boolean; filename?: string }
): string {
  const omitGds = Boolean(options?.omitGds);
  const safeFilename = normalizeProcessJsonFilename(
    options?.filename || buildDefaultProcessFilename(flow.title, omitGds)
  );
  const { json } = estimateProcessJsonBytes(flow, { omitGds });
  triggerBrowserBlobDownload(json, safeFilename);
  return safeFilename;
}

export interface ExportProcessResult {
  status: 'saved-picker' | 'downloaded' | 'cancelled';
  filename: string;
  fallbackNotice?: string;
}

/**
 * Exports ProcessFlow JSON, using the native Save As file destination picker when requested
 * and supported, with graceful fallback to standard browser download if blocked.
 */
export async function exportProcessWithDestination(
  flow: ProcessFlow,
  options: {
    omitGds: boolean;
    filename: string;
    useDestinationPicker: boolean;
  }
): Promise<ExportProcessResult> {
  const safeFilename = normalizeProcessJsonFilename(
    options.filename || buildDefaultProcessFilename(flow.title, options.omitGds)
  );
  const { json } = estimateProcessJsonBytes(flow, { omitGds: options.omitGds });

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
