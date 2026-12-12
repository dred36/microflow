/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { FileText, X } from 'lucide-react';

interface ProcessNotesButtonProps {
  description?: string;
  onUpdateDescription: (description: string) => void;
  align?: 'left' | 'right';
  showLabel?: boolean;
  compact?: boolean;
  popoverWidthClass?: string;
}

export const ProcessNotesButton: React.FC<ProcessNotesButtonProps> = ({
  description = '',
  onUpdateDescription,
  align = 'left',
  showLabel = false,
  compact = false,
  popoverWidthClass,
}) => {
  const [open, setOpen] = useState<boolean>(false);
  const [draft, setDraft] = useState<string>(description);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDraft(description);
  }, [description]);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const hasNotes = description.trim().length > 0;

  const handleSave = () => {
    onUpdateDescription(draft.trim());
    setOpen(false);
  };

  const widthClass =
    popoverWidthClass ||
    (align === 'right'
      ? 'w-[min(268px,calc(100vw-2rem))]'
      : 'w-[min(360px,calc(100vw-2rem))]');

  return (
    <div
      ref={containerRef}
      onPointerDown={(e) => e.stopPropagation()}
      className="relative shrink-0"
    >
      <button
        type="button"
        onClick={() => {
          setDraft(description);
          setOpen((v) => !v);
        }}
        aria-expanded={open}
        className={`relative flex items-center gap-1 rounded-md border transition-colors ${
          compact ? 'px-1.5 py-0.5 text-[10.5px]' : 'px-1.5 py-1 text-[11px]'
        } ${
          open || hasNotes
            ? 'bg-sky-950/45 border-sky-500/45 text-sky-300 hover:bg-sky-950/70'
            : 'bg-slate-800/70 border-slate-700/70 text-slate-400 hover:text-slate-200 hover:bg-slate-800'
        }`}
        title={
          hasNotes
            ? `Process Notes: ${description}`
            : 'Add custom process notes (saved in recipe JSON & Run Sheet SOP)'
        }
        aria-label="Process Notes"
      >
        <FileText className="w-3 h-3 shrink-0" />
        {showLabel && (
          <span className="hidden sm:inline font-medium whitespace-nowrap">
            {hasNotes ? 'Notes' : 'Note'}
          </span>
        )}
        {hasNotes && !showLabel && (
          <span className="w-1.5 h-1.5 rounded-full bg-sky-400 shrink-0" />
        )}
      </button>

      {open && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className={`absolute top-full mt-1.5 ${
            align === 'right' ? 'right-0' : 'left-0'
          } ${widthClass} rounded-xl bg-slate-900 border border-slate-700 shadow-2xl p-3 z-50 space-y-2.5 text-xs`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-50">Process Notes</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="p-0.5 rounded text-slate-400 hover:text-slate-50"
              aria-label="Close process notes editor"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <textarea
            rows={4}
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                handleSave();
              } else if (e.key === 'Escape') {
                setOpen(false);
              }
            }}
            placeholder="Describe what this process flow fabricates, key targets, or module notes..."
            className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-slate-100 placeholder-slate-500 text-xs leading-relaxed focus:outline-none focus:border-sky-500 resize-y"
          />

          <p className="text-[10.5px] text-slate-400 leading-snug">
            Saved in recipe JSON and shown in Import preview and Run Sheet SOP.
          </p>

          <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setDraft('')}
              disabled={!draft}
              className="text-[11px] text-slate-400 hover:text-rose-300 disabled:opacity-35"
            >
              Clear
            </button>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSave}
                className="px-2.5 py-1 rounded-md bg-sky-600 hover:bg-sky-500 text-white font-semibold text-[11px]"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
