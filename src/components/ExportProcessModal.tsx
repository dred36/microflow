/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState, useEffect } from 'react';
import { ProcessFlow } from '../types/microfab';
import {
  buildDefaultProcessFilename,
  estimateProcessJsonBytes,
  exportProcessWithDestination,
  FileSystemFileHandleLike,
  formatByteSize,
  supportsSaveFilePicker,
} from '../lib/processExportUtils';
import {
  X,
  SaveAll,
  FolderOutput,
  Layers,
  FileCode2,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';

interface ExportProcessModalProps {
  flow: ProcessFlow;
  initialOmitGds?: boolean;
  initialFilename?: string;
  onSaveComplete?: (meta: {
    filename: string;
    omitGds: boolean;
    fileHandle?: FileSystemFileHandleLike;
  }) => void;
  onClose: () => void;
}

export const ExportProcessModal: React.FC<ExportProcessModalProps> = ({
  flow,
  initialOmitGds = false,
  initialFilename,
  onSaveComplete,
  onClose,
}) => {
  const hasGdsData = Boolean(
    flow.gdsLayout &&
      (flow.gdsLayout.shapes.length > 0 ||
        flow.gdsLayout.layers.length > 0 ||
        (flow.gdsLayout.sectionLines && flow.gdsLayout.sectionLines.length > 0))
  );
  const gdsShapeCount = flow.gdsLayout?.shapes.length ?? 0;
  const gdsLayerCount = flow.gdsLayout?.layers.length ?? 0;

  const pickerSupported = useMemo(() => supportsSaveFilePicker(), []);

  const [omitGds, setOmitGds] = useState<boolean>(initialOmitGds);
  const [customFilenameEdited, setCustomFilenameEdited] = useState<boolean>(
    Boolean(initialFilename && initialFilename.trim().length > 0)
  );
  const [filename, setFilename] = useState<string>(() =>
    initialFilename && initialFilename.trim().length > 0
      ? initialFilename
      : buildDefaultProcessFilename(flow.title, initialOmitGds)
  );
  const [useDestinationPicker, setUseDestinationPicker] = useState<boolean>(
    pickerSupported
  );
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    kind: 'info' | 'warn';
    message: string;
  } | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const { fullBytes, noGdsBytes } = useMemo(() => {
    const full = estimateProcessJsonBytes(flow, { omitGds: false });
    const noGds = estimateProcessJsonBytes(flow, { omitGds: true });
    return { fullBytes: full.bytes, noGdsBytes: noGds.bytes };
  }, [flow]);

  const handleToggleOmitGds = (nextOmitGds: boolean) => {
    setOmitGds(nextOmitGds);
    if (!customFilenameEdited) {
      setFilename(buildDefaultProcessFilename(flow.title, nextOmitGds));
    }
  };

  const handleExport = async () => {
    setIsExporting(true);
    setFeedback(null);
    try {
      const result = await exportProcessWithDestination(flow, {
        omitGds,
        filename,
        useDestinationPicker,
      });
      if (result.status === 'cancelled') {
        setIsExporting(false);
        return;
      }
      onSaveComplete?.({
        filename: result.filename,
        omitGds,
        fileHandle: result.fileHandle,
      });
      if (result.fallbackNotice) {
        setFeedback({
          kind: 'warn',
          message: `${result.filename}: ${result.fallbackNotice}`,
        });
        setIsExporting(false);
        return;
      }
      onClose();
    } catch {
      setFeedback({
        kind: 'warn',
        message: 'Failed to save process file. Please try again.',
      });
      setIsExporting(false);
    }
  };

  const savingsBytes = Math.max(0, fullBytes - noGdsBytes);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 dark:bg-black/75 backdrop-blur-sm p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg bg-slate-900 border border-slate-700/90 rounded-2xl shadow-2xl overflow-hidden text-slate-100">
        {/* Header */}
        <div className="px-4 py-3 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-500/40 flex items-center justify-center shrink-0">
              <SaveAll className="w-4 h-4 text-sky-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-50 tracking-tight truncate">
                Save Process As
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                {flow.title} · {flow.steps.length} steps
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-slate-50 transition-colors shrink-0"
            title="Close (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-4">
          {/* Export Payload Scope (With or Without 2D GDS) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-200">
                2D GDS Layout Data
              </span>
              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                {hasGdsData
                  ? `${gdsShapeCount} shapes · ${gdsLayerCount} layers`
                  : 'No 2D GDS shapes'}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={() => handleToggleOmitGds(false)}
                className={`w-full text-left p-3 rounded-xl border transition-colors ${
                  !omitGds
                    ? 'bg-sky-950/35 border-sky-500/60 text-slate-100'
                    : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Layers className="w-4 h-4 text-sky-400 shrink-0" />
                    <span className="text-xs font-semibold text-slate-50">
                      Full Process (Include 2D GDS Data)
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-sky-300 tabular-nums shrink-0">
                    {formatByteSize(fullBytes)}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1 pl-6 leading-snug">
                  Saves all process steps, materials, 1D mask levels, and 2D GDS shapes, layers, and section cuts.
                </p>
              </button>

              <button
                type="button"
                onClick={() => handleToggleOmitGds(true)}
                className={`w-full text-left p-3 rounded-xl border transition-colors ${
                  omitGds
                    ? 'bg-emerald-950/30 border-emerald-500/60 text-slate-100'
                    : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FileCode2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span className="text-xs font-semibold text-slate-50">
                      Process Only (Exclude 2D GDS Data)
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-emerald-300 tabular-nums shrink-0">
                    {formatByteSize(noGdsBytes)}
                    {savingsBytes > 1024
                      ? ` (−${formatByteSize(savingsBytes)})`
                      : ''}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1 pl-6 leading-snug">
                  Omits 2D GDS layout geometry for a lightweight file while keeping all steps, variables, and sliced 1D mask apertures.
                </p>
              </button>
            </div>
          </div>

          {/* File Name */}
          <div className="space-y-1.5">
            <label
              htmlFor="export-process-filename"
              className="block text-xs font-semibold text-slate-200"
            >
              File Name
            </label>
            <input
              id="export-process-filename"
              type="text"
              value={filename}
              onChange={(e) => {
                setFilename(e.target.value);
                setCustomFilenameEdited(true);
              }}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-slate-100 font-mono text-xs focus:outline-none focus:border-sky-500"
              placeholder="process.json"
            />
          </div>

          {/* File Destination Selection */}
          <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-1.5">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={useDestinationPicker}
                disabled={!pickerSupported}
                onChange={(e) => setUseDestinationPicker(e.target.checked)}
                className="mt-0.5 rounded bg-slate-800 border-slate-600 text-sky-500 focus:ring-0 disabled:opacity-40"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
                  <FolderOutput className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span>Select file destination (Save As dialog)</span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                  {pickerSupported
                    ? 'Prompts you to choose the destination folder and filename before writing. Uncheck to save directly to your browser Downloads folder.'
                    : 'This browser does not support folder selection; the file will download directly to your default Downloads folder.'}
                </p>
              </div>
            </label>
          </div>

          {/* Feedback banner (e.g. if iframe restricted Save As picker and fell back to download) */}
          {feedback && (
            <div
              className={`px-3 py-2 rounded-lg border text-[11px] flex items-start gap-2 ${
                feedback.kind === 'warn'
                  ? 'bg-amber-950/30 border-amber-500/40 text-amber-200'
                  : 'bg-emerald-950/30 border-emerald-500/40 text-emerald-200'
              }`}
            >
              {feedback.kind === 'warn' ? (
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              )}
              <span className="leading-snug">{feedback.message}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 bg-slate-950/90 border-t border-slate-800 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-slate-50 text-xs font-medium whitespace-nowrap shrink-0 transition-colors"
          >
            {feedback ? 'Done' : 'Cancel'}
          </button>
          <button
            type="button"
            disabled={isExporting}
            onClick={handleExport}
            className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors shadow-sm"
          >
            <SaveAll className="w-3.5 h-3.5 shrink-0" />
            <span>
              {isExporting
                ? 'Saving...'
                : useDestinationPicker && pickerSupported
                ? 'Choose Destination & Save As'
                : 'Save Process As'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
