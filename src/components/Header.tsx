/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { ProcessFlow } from '../types/microfab';
import { ThicknessUnit } from '../lib/units';
import {
  Layers,
  FolderOpen,
  FolderInput,
  Save,
  SaveAll,
  Check,
  LayoutGrid,
  FileText,
  Sliders,
  PanelLeft,
  PanelRight,
  Scan,
  Menu,
  X,
  FlaskConical,
  Info,
  Variable,
  GitBranch,
  Maximize,
  Minimize,
  Files,
  FileSpreadsheet,
  FileInput,
  HelpCircle,
  Wrench,
  Table2,
  Target,
  Shield,
  Settings,
  Undo2,
  Redo2,
  ChevronDown,
} from 'lucide-react';

interface HeaderProps {
  flow: ProcessFlow;
  thicknessUnit: ThicknessUnit;
  onChangeThicknessUnit: (unit: ThicknessUnit) => void;
  onUpdateTitle: (title: string) => void;
  onUpdateDescription?: (description: string) => void;
  onOpenPresets: () => void;
  onOpenImportFlow?: (initialMode?: 'steps-and-masks' | 'masks-only') => void;
  onOpenMaterials: () => void;
  onOpenEtchLibrary: () => void;
  onOpenToolLibrary?: () => void;
  onOpenMaskLevels: () => void;
  onOpenVariables?: () => void;
  variableCount?: number;
  onOpenVariantManager?: () => void;
  variantStepCount?: number;
  onOpenPropertiesManager?: () => void;
  onOpenSpecManager?: () => void;
  specCount?: number;
  onOpenEdgeSimulator?: () => void;
  onOpenRunSheet: () => void;
  onOpenMultiStepView: () => void;
  onOpenBatchExport?: () => void;
  onOpenAbout: () => void;
  onOpenHelp?: () => void;
  onSaveProcess: () => void;
  onSaveAsProcess: () => void;
  onExportCsv?: () => void;
  onLoadProcessFile: (file: File) => void;
  saveFeedback?: string | null;
  savedFilename?: string;
  leftSidebarOpen?: boolean;
  onToggleLeftSidebar?: () => void;
  rightSidebarOpen?: boolean;
  onToggleRightSidebar?: () => void;
  isFullScreen?: boolean;
  onToggleFullScreen?: () => void;
  onOpenSettings?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
}

type DesktopMenuId = 'file' | 'libraries' | 'analyze' | null;

export const Header: React.FC<HeaderProps> = ({
  flow,
  thicknessUnit,
  onChangeThicknessUnit,
  onUpdateTitle,
  onUpdateDescription,
  onOpenPresets,
  onOpenImportFlow,
  onOpenMaterials,
  onOpenEtchLibrary,
  onOpenToolLibrary,
  onOpenMaskLevels,
  onOpenVariables,
  variableCount = 0,
  onOpenVariantManager,
  variantStepCount = 0,
  onOpenPropertiesManager,
  onOpenSpecManager,
  specCount = 0,
  onOpenEdgeSimulator,
  onOpenRunSheet,
  onOpenMultiStepView,
  onOpenBatchExport,
  onOpenAbout,
  onOpenHelp,
  onSaveProcess,
  onSaveAsProcess,
  onExportCsv,
  onLoadProcessFile,
  saveFeedback,
  savedFilename,
  leftSidebarOpen = true,
  onToggleLeftSidebar,
  rightSidebarOpen = true,
  onToggleRightSidebar,
  isFullScreen = false,
  onToggleFullScreen,
  onOpenSettings,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
}) => {
  const [isEditingTitle, setIsEditingTitle] = useState<boolean>(false);
  const [titleInput, setTitleInput] = useState<string>(flow.title);
  const [descOpen, setDescOpen] = useState<boolean>(false);
  const [descDraft, setDescDraft] = useState<string>(flow.description || '');
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [openDesktopMenu, setOpenDesktopMenu] = useState<DesktopMenuId>(null);

  const menuRef = useRef<HTMLDivElement>(null);
  const desktopNavRef = useRef<HTMLDivElement>(null);
  const descRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setTitleInput(flow.title);
  }, [flow.title]);

  useEffect(() => {
    setDescDraft(flow.description || '');
  }, [flow.description]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [mobileMenuOpen]);

  useEffect(() => {
    if (!openDesktopMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (desktopNavRef.current && !desktopNavRef.current.contains(e.target as Node)) {
        setOpenDesktopMenu(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenDesktopMenu(null);
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [openDesktopMenu]);

  useEffect(() => {
    if (!descOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (descRef.current && !descRef.current.contains(e.target as Node)) {
        setDescOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [descOpen]);

  const handleTitleSubmit = () => {
    setIsEditingTitle(false);
    if (titleInput.trim()) {
      onUpdateTitle(titleInput.trim());
    }
  };

  const handleDescriptionSave = () => {
    onUpdateDescription?.(descDraft.trim());
    setDescOpen(false);
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    onLoadProcessFile(file);
    e.target.value = '';
    setMobileMenuOpen(false);
    setOpenDesktopMenu(null);
  };

  const runMenuAction = (fn: () => void) => {
    setOpenDesktopMenu(null);
    setMobileMenuOpen(false);
    fn();
  };

  const analysisBadgeCount = specCount + variantStepCount;
  const librariesBadgeCount = variableCount;

  return (
    <header className="flex items-center justify-between gap-2 px-2.5 sm:px-3.5 h-11 bg-slate-900 border-b border-slate-800 text-slate-200 select-none shrink-0 relative z-[45]">
      {/* Zone 1: Left Panel Toggle, Brand, Active Process Title & Undo/Redo */}
      <div className="flex items-center gap-2 min-w-0 flex-1 lg:flex-initial">
        {onToggleLeftSidebar && (
          <button
            type="button"
            onClick={onToggleLeftSidebar}
            className={`p-1.5 rounded-lg border transition-colors shrink-0 ${
              leftSidebarOpen
                ? 'bg-slate-800 text-sky-400 border-slate-700 hover:bg-slate-700'
                : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
            }`}
            title={leftSidebarOpen ? 'Hide Project & Flow Sidebar' : 'Show Project & Flow Sidebar'}
            aria-label="Toggle Flow Sidebar"
          >
            <PanelLeft className="w-4 h-4" />
          </button>
        )}

        <div className="flex items-center gap-2 shrink-0">
          <span className="w-7 h-7 rounded-lg bg-gradient-to-tr from-sky-600 to-indigo-500 flex items-center justify-center text-white shadow-sm">
            <Layers className="w-3.5 h-3.5" />
          </span>
          <span className="hidden sm:inline font-bold text-sm text-slate-50 tracking-tight whitespace-nowrap">
            MicroFlow
          </span>
        </div>

        <span className="text-slate-700 hidden md:inline shrink-0">|</span>

        {/* Active Wafer Process Title & Notes */}
        <div className="hidden md:flex items-center gap-1 min-w-0">
          {isEditingTitle ? (
            <input
              type="text"
              value={titleInput}
              onChange={(e) => setTitleInput(e.target.value)}
              onBlur={handleTitleSubmit}
              onKeyDown={(e) => e.key === 'Enter' && handleTitleSubmit()}
              autoFocus
              className="px-2 py-0.5 rounded bg-slate-950 border border-sky-500 text-xs font-semibold text-slate-50 focus:outline-none min-w-0 max-w-[180px] xl:max-w-[240px]"
            />
          ) : (
            <button
              type="button"
              onClick={() => setIsEditingTitle(true)}
              className="group flex items-center gap-1 px-1.5 py-1 rounded-md hover:bg-slate-800 cursor-pointer transition-colors min-w-0 text-left"
              title="Click to rename active wafer process"
            >
              <span className="text-xs font-semibold text-slate-100 group-hover:text-sky-300 transition-colors truncate max-w-[140px] lg:max-w-[180px] xl:max-w-[240px]">
                {flow.title}
              </span>
              <span className="text-[10px] text-slate-500 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                ✎
              </span>
            </button>
          )}

          {onUpdateDescription && (
            <div className="relative shrink-0" ref={descRef}>
              <button
                type="button"
                onClick={() => {
                  setDescDraft(flow.description || '');
                  setDescOpen((v) => !v);
                }}
                className={`p-1 rounded-md border transition-colors ${
                  descOpen || (flow.description && flow.description.trim().length > 0)
                    ? 'bg-sky-950/40 border-sky-500/40 text-sky-300 hover:bg-sky-950/60'
                    : 'bg-slate-800/60 border-slate-700/60 text-slate-400 hover:text-slate-200 hover:bg-slate-800'
                }`}
                title={
                  flow.description?.trim()
                    ? `Process Notes: ${flow.description}`
                    : 'Add custom process description'
                }
                aria-label="Process Notes"
              >
                <FileText className="w-3.5 h-3.5" />
              </button>

              {descOpen && (
                <div className="fixed left-3 right-3 top-12 sm:absolute sm:left-0 sm:right-auto sm:top-auto sm:mt-1.5 sm:w-96 rounded-xl bg-slate-900 border border-slate-700 shadow-2xl p-3 z-50 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-50">
                      Process Description
                    </span>
                    <button
                      type="button"
                      onClick={() => setDescOpen(false)}
                      className="p-0.5 rounded text-slate-400 hover:text-slate-50"
                      aria-label="Close description editor"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <textarea
                    rows={4}
                    autoFocus
                    value={descDraft}
                    onChange={(e) => setDescDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                        handleDescriptionSave();
                      } else if (e.key === 'Escape') {
                        setDescOpen(false);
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
                      onClick={() => setDescDraft('')}
                      disabled={!descDraft}
                      className="text-[11px] text-slate-400 hover:text-rose-300 disabled:opacity-35"
                    >
                      Clear
                    </button>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setDescOpen(false)}
                        className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleDescriptionSave}
                        className="px-2.5 py-1 rounded-md bg-sky-600 hover:bg-sky-500 text-white font-semibold text-[11px]"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {(onUndo || onRedo) && (
          <div className="flex items-center bg-slate-950/90 border border-slate-800 rounded-md p-0.5 gap-0.5 shrink-0">
            <button
              type="button"
              disabled={!canUndo}
              onClick={onUndo}
              className="p-1 rounded text-slate-300 hover:text-slate-50 hover:bg-slate-800 disabled:opacity-30 disabled:pointer-events-none transition-colors"
              title={canUndo ? 'Undo (Ctrl+Z / Cmd+Z)' : 'Nothing to Undo'}
              aria-label="Undo"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={onRedo}
              className="p-1 rounded text-slate-300 hover:text-slate-50 hover:bg-slate-800 disabled:opacity-30 disabled:pointer-events-none transition-colors"
              title={canRedo ? 'Redo (Ctrl+Y / Cmd+Shift+Z)' : 'Nothing to Redo'}
              aria-label="Redo"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Zone 2: Desktop Grouped Navigation Menus (File, Libraries, Analysis) */}
      <nav
        ref={desktopNavRef}
        aria-label="Workspace menus"
        className="hidden lg:flex items-center gap-1 shrink-0"
      >
        {/* File Menu */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setOpenDesktopMenu((m) => (m === 'file' ? null : 'file'))}
            aria-expanded={openDesktopMenu === 'file'}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
              openDesktopMenu === 'file'
                ? 'bg-slate-800 text-slate-50'
                : 'text-slate-300 hover:text-slate-50 hover:bg-slate-800/70'
            }`}
          >
            <span>File</span>
            <ChevronDown className="w-3 h-3 text-slate-400" />
          </button>

          {openDesktopMenu === 'file' && (
            <div className="absolute left-0 mt-1.5 w-56 rounded-xl bg-slate-900 border border-slate-700 shadow-2xl py-1.5 z-50 text-xs">
              <button
                type="button"
                onClick={() => runMenuAction(onOpenPresets)}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-slate-200 hover:bg-slate-800"
              >
                <FolderOpen className="w-3.5 h-3.5 text-sky-400" />
                <span>Process Presets...</span>
              </button>
              {onOpenImportFlow && (
                <button
                  type="button"
                  onClick={() => runMenuAction(() => onOpenImportFlow('steps-and-masks'))}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-slate-200 hover:bg-slate-800"
                >
                  <FileInput className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Import Steps / Masks...</span>
                </button>
              )}

              <div className="my-1 border-t border-slate-800" />

              <label className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-slate-200 hover:bg-slate-800 cursor-pointer">
                <FolderInput className="w-3.5 h-3.5 text-sky-400" />
                <span>Load Process (.json)...</span>
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={handleFileInputChange}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                onClick={() => runMenuAction(onSaveProcess)}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-slate-200 hover:bg-slate-800"
              >
                <span className="flex items-center gap-2.5">
                  <Save className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Save</span>
                </span>
                {savedFilename && (
                  <span className="text-[10px] font-mono text-slate-400 truncate max-w-[85px]">
                    {savedFilename}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => runMenuAction(onSaveAsProcess)}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-slate-200 hover:bg-slate-800"
              >
                <SaveAll className="w-3.5 h-3.5 text-sky-400" />
                <span>Save As...</span>
              </button>

              {(onExportCsv || onOpenBatchExport) && (
                <div className="my-1 border-t border-slate-800" />
              )}
              {onExportCsv && (
                <button
                  type="button"
                  onClick={() => runMenuAction(onExportCsv)}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-slate-200 hover:bg-slate-800"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Export Flow CSV</span>
                </button>
              )}
              {onOpenBatchExport && (
                <button
                  type="button"
                  onClick={() => runMenuAction(onOpenBatchExport)}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-slate-200 hover:bg-slate-800"
                >
                  <Files className="w-3.5 h-3.5 text-sky-400" />
                  <span>Batch Export (SVG / PNG)</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Libraries Menu */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setOpenDesktopMenu((m) => (m === 'libraries' ? null : 'libraries'))}
            aria-expanded={openDesktopMenu === 'libraries'}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
              openDesktopMenu === 'libraries'
                ? 'bg-slate-800 text-slate-50'
                : 'text-slate-300 hover:text-slate-50 hover:bg-slate-800/70'
            }`}
          >
            <span>Libraries</span>
            {librariesBadgeCount > 0 && (
              <span className="text-[10px] font-mono text-violet-300 tabular-nums">
                ({librariesBadgeCount})
              </span>
            )}
            <ChevronDown className="w-3 h-3 text-slate-400" />
          </button>

          {openDesktopMenu === 'libraries' && (
            <div className="absolute left-0 mt-1.5 w-56 rounded-xl bg-slate-900 border border-slate-700 shadow-2xl py-1.5 z-50 text-xs">
              <button
                type="button"
                onClick={() => runMenuAction(onOpenMaterials)}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-slate-200 hover:bg-slate-800"
              >
                <Sliders className="w-3.5 h-3.5 text-emerald-400" />
                <span>Materials Library</span>
              </button>
              <button
                type="button"
                onClick={() => runMenuAction(onOpenEtchLibrary)}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-slate-200 hover:bg-slate-800"
              >
                <FlaskConical className="w-3.5 h-3.5 text-amber-400" />
                <span>Etch Rate Library</span>
              </button>
              {onOpenToolLibrary && (
                <button
                  type="button"
                  onClick={() => runMenuAction(onOpenToolLibrary)}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-slate-200 hover:bg-slate-800"
                >
                  <Wrench className="w-3.5 h-3.5 text-sky-400" />
                  <span>Cleanroom Tool Library</span>
                </button>
              )}

              <div className="my-1 border-t border-slate-800" />

              <button
                type="button"
                onClick={() => runMenuAction(onOpenMaskLevels)}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-slate-200 hover:bg-slate-800"
              >
                <Scan className="w-3.5 h-3.5 text-sky-400" />
                <span>Mask Levels &amp; 2D GDS</span>
              </button>
              {onOpenVariables && (
                <button
                  type="button"
                  onClick={() => runMenuAction(onOpenVariables)}
                  className="w-full flex items-center justify-between gap-2.5 px-3 py-2 text-left text-slate-200 hover:bg-slate-800"
                >
                  <span className="flex items-center gap-2.5">
                    <Variable className="w-3.5 h-3.5 text-violet-400" />
                    <span>Design Variables</span>
                  </span>
                  {variableCount > 0 && (
                    <span className="text-[10.5px] font-mono text-violet-300 tabular-nums">
                      {variableCount}
                    </span>
                  )}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Analysis & Documentation Menu */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setOpenDesktopMenu((m) => (m === 'analyze' ? null : 'analyze'))}
            aria-expanded={openDesktopMenu === 'analyze'}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
              openDesktopMenu === 'analyze'
                ? 'bg-slate-800 text-slate-50'
                : 'text-slate-300 hover:text-slate-50 hover:bg-slate-800/70'
            }`}
          >
            <span>Analysis</span>
            {analysisBadgeCount > 0 && (
              <span className="text-[10px] font-mono text-teal-300 tabular-nums">
                ({analysisBadgeCount})
              </span>
            )}
            <ChevronDown className="w-3 h-3 text-slate-400" />
          </button>

          {openDesktopMenu === 'analyze' && (
            <div className="absolute left-0 mt-1.5 w-60 rounded-xl bg-slate-900 border border-slate-700 shadow-2xl py-1.5 z-50 text-xs">
              {onOpenPropertiesManager && (
                <button
                  type="button"
                  onClick={() => runMenuAction(onOpenPropertiesManager)}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-slate-200 hover:bg-slate-800"
                >
                  <Table2 className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Process Properties Table</span>
                </button>
              )}
              {onOpenSpecManager && (
                <button
                  type="button"
                  onClick={() => runMenuAction(onOpenSpecManager)}
                  className="w-full flex items-center justify-between gap-2.5 px-3 py-2 text-left text-slate-200 hover:bg-slate-800"
                >
                  <span className="flex items-center gap-2.5">
                    <Target className="w-3.5 h-3.5 text-teal-400" />
                    <span>Process Specifications</span>
                  </span>
                  {specCount > 0 && (
                    <span className="text-[10.5px] font-mono text-teal-300 tabular-nums">
                      {specCount}
                    </span>
                  )}
                </button>
              )}
              {onOpenVariantManager && (
                <button
                  type="button"
                  onClick={() => runMenuAction(onOpenVariantManager)}
                  className="w-full flex items-center justify-between gap-2.5 px-3 py-2 text-left text-slate-200 hover:bg-slate-800"
                >
                  <span className="flex items-center gap-2.5">
                    <GitBranch className="w-3.5 h-3.5 text-violet-400" />
                    <span>Variant Manager</span>
                  </span>
                  {variantStepCount > 0 && (
                    <span className="text-[10.5px] font-mono text-violet-300 tabular-nums">
                      {variantStepCount}
                    </span>
                  )}
                </button>
              )}
              {onOpenEdgeSimulator && (
                <button
                  type="button"
                  onClick={() => runMenuAction(onOpenEdgeSimulator)}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-slate-200 hover:bg-slate-800"
                >
                  <Shield className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Wafer Edge Simulator</span>
                </button>
              )}

              <div className="my-1 border-t border-slate-800" />

              <button
                type="button"
                onClick={() => runMenuAction(onOpenRunSheet)}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-slate-200 hover:bg-slate-800"
              >
                <FileText className="w-3.5 h-3.5 text-amber-400" />
                <span>Run Sheet SOP</span>
              </button>
            </div>
          )}
        </div>

        {/* Direct Masks shortcut for fast reticle access */}
        <button
          type="button"
          onClick={onOpenMaskLevels}
          className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium text-slate-300 hover:text-slate-50 hover:bg-slate-800/70 whitespace-nowrap transition-colors"
          title="Photolithography Mask Levels & 2D GDS"
        >
          <Scan className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <span>Masks</span>
        </button>
      </nav>

      {/* Zone 3: Primary Actions, Units, Utilities & Right Inspector Toggle */}
      <div className="flex items-center justify-end gap-1.5 shrink-0">
        {/* Quick Save (Desktop) */}
        <button
          type="button"
          onClick={onSaveProcess}
          className={`hidden lg:flex items-center gap-1 px-2 py-1 rounded-md border text-xs font-medium whitespace-nowrap transition-colors ${
            saveFeedback
              ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
              : 'bg-slate-800/80 hover:bg-slate-700 border-slate-700 text-slate-200'
          }`}
          title={savedFilename ? `Save (${savedFilename})` : 'Save Project (.json)'}
        >
          {saveFeedback ? (
            <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          ) : (
            <Save className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          )}
          <span>{saveFeedback ? 'Saved' : 'Save'}</span>
        </button>

        {/* Primary Output Action: Process Figure */}
        <button
          type="button"
          onClick={onOpenMultiStepView}
          className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold shadow-sm whitespace-nowrap transition-colors"
          title="Open Multi-Step Process Figure Flowchart"
        >
          <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden md:inline">Process Figure</span>
          <span className="md:hidden">Figure</span>
        </button>

        {/* Base Thickness Unit Switcher */}
        <div
          className="flex items-center bg-slate-950/90 border border-slate-800 rounded-md p-0.5 text-[10.5px] shrink-0"
          title="Base Thickness Unit (nm or µm)"
        >
          <button
            type="button"
            onClick={() => onChangeThicknessUnit('nm')}
            className={`px-1.5 py-0.5 rounded font-mono font-semibold transition-colors ${
              thicknessUnit === 'nm'
                ? 'bg-sky-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            nm
          </button>
          <button
            type="button"
            onClick={() => onChangeThicknessUnit('um')}
            className={`px-1.5 py-0.5 rounded font-mono font-semibold transition-colors ${
              thicknessUnit === 'um'
                ? 'bg-sky-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            µm
          </button>
        </div>

        {/* Utility Icons: Help, About, Settings, Fullscreen */}
        <div className="hidden sm:flex items-center gap-1 shrink-0">
          {onOpenHelp && (
            <button
              type="button"
              onClick={onOpenHelp}
              className="p-1.5 rounded-lg bg-slate-800/70 hover:bg-slate-700 border border-slate-700/70 text-slate-300 hover:text-sky-300 transition-colors"
              title="Help Guide & Shortcuts"
              aria-label="Help Guide"
            >
              <HelpCircle className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onOpenAbout}
            className="hidden xl:inline-flex p-1.5 rounded-lg bg-slate-800/70 hover:bg-slate-700 border border-slate-700/70 text-slate-300 hover:text-sky-300 transition-colors"
            title="About MicroFlow"
            aria-label="About MicroFlow"
          >
            <Info className="w-3.5 h-3.5" />
          </button>
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="p-1.5 rounded-lg bg-slate-800/70 hover:bg-slate-700 border border-slate-700/70 text-slate-300 hover:text-sky-300 transition-colors"
              title="Preferences & Theme"
              aria-label="App Settings"
            >
              <Settings className="w-3.5 h-3.5" />
            </button>
          )}
          {onToggleFullScreen && (
            <button
              type="button"
              onClick={onToggleFullScreen}
              aria-pressed={isFullScreen}
              className={`p-1.5 rounded-lg border transition-colors ${
                isFullScreen
                  ? 'bg-sky-600/25 border-sky-500/60 text-sky-200'
                  : 'bg-slate-800/70 hover:bg-slate-700 border-slate-700/70 text-slate-300 hover:text-slate-50'
              }`}
              title={isFullScreen ? 'Exit Full Screen' : 'Full Screen Display'}
              aria-label="Toggle Full Screen"
            >
              {isFullScreen ? (
                <Minimize className="w-3.5 h-3.5" />
              ) : (
                <Maximize className="w-3.5 h-3.5" />
              )}
            </button>
          )}
        </div>

        {/* Mobile & Tablet Grouped Tools Dropdown (< lg) */}
        <div className="relative lg:hidden" ref={menuRef}>
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
              mobileMenuOpen
                ? 'bg-sky-600 border-sky-500 text-white'
                : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
            }`}
            title="File, Libraries & Analysis Tools"
          >
            {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            <span className="hidden sm:inline">Menu</span>
          </button>

          {mobileMenuOpen && (
            <div className="absolute right-0 mt-1.5 w-60 max-h-[calc(100dvh-4.25rem)] overflow-y-auto overscroll-contain rounded-xl bg-slate-900 border border-slate-700 shadow-2xl py-1.5 z-50 text-xs">
              <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                File
              </div>
              <button
                type="button"
                onClick={() => runMenuAction(onOpenPresets)}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-slate-200 hover:bg-slate-800"
              >
                <FolderOpen className="w-4 h-4 text-sky-400" />
                <span>Process Presets</span>
              </button>
              {onOpenImportFlow && (
                <button
                  type="button"
                  onClick={() => runMenuAction(() => onOpenImportFlow('steps-and-masks'))}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-slate-200 hover:bg-slate-800"
                >
                  <FileInput className="w-4 h-4 text-emerald-400" />
                  <span>Import Steps / Masks</span>
                </button>
              )}
              <label className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-slate-200 hover:bg-slate-800 cursor-pointer">
                <FolderInput className="w-4 h-4 text-sky-400" />
                <span>Load Process (.json)...</span>
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={handleFileInputChange}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                onClick={() => runMenuAction(onSaveProcess)}
                className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-left text-slate-200 hover:bg-slate-800"
              >
                <span className="flex items-center gap-2.5">
                  <Save className="w-4 h-4 text-emerald-400" />
                  <span>{saveFeedback ? 'Saved' : 'Save Process'}</span>
                </span>
                {savedFilename && (
                  <span className="text-[10px] font-mono text-slate-400 truncate max-w-[85px]">
                    {savedFilename}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => runMenuAction(onSaveAsProcess)}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-slate-200 hover:bg-slate-800"
              >
                <SaveAll className="w-4 h-4 text-sky-400" />
                <span>Save As...</span>
              </button>
              {onExportCsv && (
                <button
                  type="button"
                  onClick={() => runMenuAction(onExportCsv)}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-emerald-300 hover:bg-slate-800"
                >
                  <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
                  <span>Export CSV</span>
                </button>
              )}
              {onOpenBatchExport && (
                <button
                  type="button"
                  onClick={() => runMenuAction(onOpenBatchExport)}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-sky-300 hover:bg-slate-800"
                >
                  <Files className="w-4 h-4 text-sky-400" />
                  <span>Batch Export (SVG / PNG)</span>
                </button>
              )}

              <div className="my-1 border-t border-slate-800" />
              <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Libraries
              </div>
              <button
                type="button"
                onClick={() => runMenuAction(onOpenMaterials)}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-slate-200 hover:bg-slate-800"
              >
                <Sliders className="w-4 h-4 text-emerald-400" />
                <span>Materials Library</span>
              </button>
              <button
                type="button"
                onClick={() => runMenuAction(onOpenEtchLibrary)}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-slate-200 hover:bg-slate-800"
              >
                <FlaskConical className="w-4 h-4 text-amber-400" />
                <span>Etch Rate Library</span>
              </button>
              {onOpenToolLibrary && (
                <button
                  type="button"
                  onClick={() => runMenuAction(onOpenToolLibrary)}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-slate-200 hover:bg-slate-800"
                >
                  <Wrench className="w-4 h-4 text-sky-400" />
                  <span>Tool Library</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => runMenuAction(onOpenMaskLevels)}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-slate-200 hover:bg-slate-800"
              >
                <Scan className="w-4 h-4 text-sky-400" />
                <span>Mask Levels &amp; 2D GDS</span>
              </button>
              {onOpenVariables && (
                <button
                  type="button"
                  onClick={() => runMenuAction(onOpenVariables)}
                  className="w-full flex items-center justify-between gap-2.5 px-3.5 py-2 text-left text-slate-200 hover:bg-slate-800"
                >
                  <span className="flex items-center gap-2.5">
                    <Variable className="w-4 h-4 text-violet-400" />
                    <span>Design Variables</span>
                  </span>
                  {variableCount > 0 && (
                    <span className="text-[10px] font-mono text-violet-300 tabular-nums">
                      {variableCount}
                    </span>
                  )}
                </button>
              )}

              <div className="my-1 border-t border-slate-800" />
              <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Analysis &amp; Views
              </div>
              {onOpenPropertiesManager && (
                <button
                  type="button"
                  onClick={() => runMenuAction(onOpenPropertiesManager)}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-cyan-300 hover:bg-slate-800"
                >
                  <Table2 className="w-4 h-4 text-cyan-400" />
                  <span>Process Properties Table</span>
                </button>
              )}
              {onOpenSpecManager && (
                <button
                  type="button"
                  onClick={() => runMenuAction(onOpenSpecManager)}
                  className="w-full flex items-center justify-between gap-2.5 px-3.5 py-2 text-left text-teal-300 hover:bg-slate-800"
                >
                  <span className="flex items-center gap-2.5">
                    <Target className="w-4 h-4 text-teal-400" />
                    <span>Process Specifications</span>
                  </span>
                  {specCount > 0 && (
                    <span className="text-[10px] font-mono text-teal-300 tabular-nums">
                      {specCount}
                    </span>
                  )}
                </button>
              )}
              {onOpenVariantManager && (
                <button
                  type="button"
                  onClick={() => runMenuAction(onOpenVariantManager)}
                  className="w-full flex items-center justify-between gap-2.5 px-3.5 py-2 text-left text-slate-200 hover:bg-slate-800"
                >
                  <span className="flex items-center gap-2.5">
                    <GitBranch className="w-4 h-4 text-violet-400" />
                    <span>Variant Manager</span>
                  </span>
                  {variantStepCount > 0 && (
                    <span className="text-[10px] font-mono text-violet-300 tabular-nums">
                      {variantStepCount}
                    </span>
                  )}
                </button>
              )}
              {onOpenEdgeSimulator && (
                <button
                  type="button"
                  onClick={() => runMenuAction(onOpenEdgeSimulator)}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-cyan-300 hover:bg-slate-800"
                >
                  <Shield className="w-4 h-4 text-cyan-400" />
                  <span>Wafer Edge Simulator</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => runMenuAction(onOpenRunSheet)}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-slate-200 hover:bg-slate-800"
              >
                <FileText className="w-4 h-4 text-amber-400" />
                <span>Run Sheet SOP</span>
              </button>
              <button
                type="button"
                onClick={() => runMenuAction(onOpenMultiStepView)}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-sky-300 font-semibold hover:bg-slate-800"
              >
                <LayoutGrid className="w-4 h-4 text-indigo-400" />
                <span>Process Figure</span>
              </button>

              <div className="my-1 border-t border-slate-800" />
              {onOpenSettings && (
                <button
                  type="button"
                  onClick={() => runMenuAction(onOpenSettings)}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-slate-200 hover:bg-slate-800"
                >
                  <Settings className="w-4 h-4 text-sky-400" />
                  <span>Settings &amp; Theme</span>
                </button>
              )}
              {onOpenHelp && (
                <button
                  type="button"
                  onClick={() => runMenuAction(onOpenHelp)}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-slate-200 hover:bg-slate-800"
                >
                  <HelpCircle className="w-4 h-4 text-sky-400" />
                  <span>User Guide &amp; Help</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => runMenuAction(onOpenAbout)}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-slate-200 hover:bg-slate-800"
              >
                <Info className="w-4 h-4 text-sky-400" />
                <span>About MicroFlow</span>
              </button>
            </div>
          )}
        </div>

        {/* Right Parameters Inspector Toggle */}
        {onToggleRightSidebar && (
          <button
            type="button"
            onClick={onToggleRightSidebar}
            className={`p-1.5 rounded-lg border transition-colors shrink-0 ${
              rightSidebarOpen
                ? 'bg-slate-800 text-sky-400 border-slate-700 hover:bg-slate-700'
                : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
            }`}
            title={rightSidebarOpen ? 'Hide Step Inspector' : 'Show Step Inspector'}
            aria-label="Toggle Step Inspector"
          >
            <PanelRight className="w-4 h-4" />
          </button>
        )}
      </div>
    </header>
  );
};
