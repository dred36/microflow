/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import {
  AppSettings,
  APP_THEMES,
  ACCENT_PALETTES,
  APP_BG_PRESETS,
  CANVAS_BG_PRESETS,
  DEFAULT_APP_SETTINGS,
  getThemeDefinition,
  resolveEffectiveAppBg,
  resolveEffectiveCanvasBg,
  isLightHexColor,
} from '../lib/appSettings';
import { Material } from '../types/microfab';
import {
  DEFAULT_MATERIALS,
  DEFAULT_RESIST_THICKNESS_NM,
  filterPhotoresistsByTone,
  getDefaultResistThicknessNm,
  getMaterialById,
  getPhotoresistTone,
} from '../lib/materials';
import {
  X,
  Palette,
  Sliders,
  Monitor,
  RotateCcw,
  Check,
  Sun,
  Moon,
} from 'lucide-react';

interface SettingsModalProps {
  settings: AppSettings;
  materials?: Material[];
  onUpdateSettings: (next: AppSettings) => void;
  onResetDefaults: () => void;
  onClose: () => void;
}

type SettingsTab = 'appearance' | 'canvas' | 'simulation';

const formatWidthUm = (nm: number): string => {
  const um = nm / 1000;
  return Number.isInteger(um) ? String(um) : String(Number(um.toFixed(3)));
};

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  materials,
  onUpdateSettings,
  onResetDefaults,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>('appearance');
  const [widthDraftUm, setWidthDraftUm] = useState<string>(() =>
    formatWidthUm(settings.defaultSubstrateWidthNm)
  );
  const [thicknessDraftUm, setThicknessDraftUm] = useState<string>(() =>
    formatWidthUm(settings.defaultSubstrateThicknessNm)
  );
  const [resistDraftsUm, setResistDraftsUm] = useState<Record<string, string>>({});

  useEffect(() => {
    setWidthDraftUm(formatWidthUm(settings.defaultSubstrateWidthNm));
  }, [settings.defaultSubstrateWidthNm]);

  useEffect(() => {
    setThicknessDraftUm(formatWidthUm(settings.defaultSubstrateThicknessNm));
  }, [settings.defaultSubstrateThicknessNm]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const patch = (partial: Partial<AppSettings>) => {
    onUpdateSettings({ ...settings, ...partial });
  };

  const activeTheme = getThemeDefinition(settings.themeId);
  const effectiveAppBg = resolveEffectiveAppBg(settings);
  const effectiveCanvasBg = resolveEffectiveCanvasBg(settings);
  const isLightCanvas = isLightHexColor(effectiveCanvasBg);

  const lightThemes = APP_THEMES.filter((t) => t.isLight);
  const darkThemes = APP_THEMES.filter((t) => !t.isLight);

  const allMaterials =
    materials && materials.length > 0 ? materials : DEFAULT_MATERIALS;
  const positiveResists = filterPhotoresistsByTone(allMaterials, 'positive');
  const negativeResists = filterPhotoresistsByTone(allMaterials, 'negative');
  const selectedPosResistId = positiveResists.some(
    (m) => m.id === settings.defaultPositiveResistId
  )
    ? settings.defaultPositiveResistId
    : positiveResists[0]?.id || 'mat_pr_pos';
  const selectedNegResistId = negativeResists.some(
    (m) => m.id === settings.defaultNegativeResistId
  )
    ? settings.defaultNegativeResistId
    : negativeResists[0]?.id || 'mat_pr_neg';
  const selectedPosResistMat = getMaterialById(allMaterials, selectedPosResistId);
  const selectedNegResistMat = getMaterialById(allMaterials, selectedNegResistId);

  const maxWidthUm = settings.defaultWaferDiameterMm * 1000;
  const maxWidthNm = maxWidthUm * 1000;

  const commitWidthUm = (raw: string) => {
    const parsed = parseFloat(raw);
    if (!Number.isFinite(parsed)) {
      setWidthDraftUm(formatWidthUm(settings.defaultSubstrateWidthNm));
      return;
    }
    const clampedNm = Math.max(1000, Math.min(maxWidthNm, Math.round(parsed * 1000)));
    setWidthDraftUm(formatWidthUm(clampedNm));
    if (clampedNm !== settings.defaultSubstrateWidthNm) {
      patch({ defaultSubstrateWidthNm: clampedNm });
    }
  };

  const commitThicknessUm = (raw: string) => {
    const parsed = parseFloat(raw);
    if (!Number.isFinite(parsed)) {
      setThicknessDraftUm(formatWidthUm(settings.defaultSubstrateThicknessNm));
      return;
    }
    const clampedNm = Math.max(100, Math.min(5000000, Math.round(parsed * 1000)));
    setThicknessDraftUm(formatWidthUm(clampedNm));
    if (clampedNm !== settings.defaultSubstrateThicknessNm) {
      patch({ defaultSubstrateThicknessNm: clampedNm });
    }
  };

  const configurableResists = allMaterials.filter(
    (m) =>
      Object.prototype.hasOwnProperty.call(DEFAULT_RESIST_THICKNESS_NM, m.id) ||
      m.category === 'photoresist'
  );

  const commitResistThicknessUm = (matId: string, raw: string) => {
    const currentNm = getDefaultResistThicknessNm(
      matId,
      settings.defaultResistThicknessesNm
    );
    const parsed = parseFloat(raw);
    if (!Number.isFinite(parsed)) {
      setResistDraftsUm((prev) => {
        const next = { ...prev };
        delete next[matId];
        return next;
      });
      return;
    }
    const clampedNm = Math.max(50, Math.min(500000, Math.round(parsed * 1000)));
    setResistDraftsUm((prev) => {
      const next = { ...prev };
      delete next[matId];
      return next;
    });
    if (clampedNm !== currentNm) {
      patch({
        defaultResistThicknessesNm: {
          ...DEFAULT_RESIST_THICKNESS_NM,
          ...settings.defaultResistThicknessesNm,
          [matId]: clampedNm,
        },
      });
    }
  };

  const renderThemeCard = (theme: (typeof APP_THEMES)[number]) => {
    const isSelected = settings.themeId === theme.id;
    const themeAccent =
      ACCENT_PALETTES.find((a) => a.id === theme.defaultAccent)?.swatch ||
      '#0ea5e9';
    return (
      <button
        key={theme.id}
        type="button"
        onClick={() => patch({ themeId: theme.id })}
        className={`text-left p-2.5 rounded-lg border transition-colors flex items-start justify-between gap-2 min-h-[58px] ${
          isSelected
            ? 'bg-slate-800 border-sky-500 ring-1 ring-sky-500/40'
            : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
        }`}
      >
        <div className="min-w-0">
          <div className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
            <span className="truncate">{theme.name}</span>
            {isSelected && (
              <Check className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            )}
          </div>
          <div className="text-[10.5px] text-slate-400 truncate mt-0.5">
            {theme.subtitle}
          </div>
        </div>

        {/* Theme palette swatch preview */}
        <div className="flex items-center gap-1 shrink-0 pt-0.5">
          <span
            className="w-3.5 h-3.5 rounded-sm border border-slate-500/35"
            style={{ backgroundColor: theme.slate[900] }}
          />
          <span
            className="w-3.5 h-3.5 rounded-sm border border-slate-500/35"
            style={{ backgroundColor: theme.defaultAppBg }}
          />
          <span
            className="w-3.5 h-3.5 rounded-sm border border-slate-500/35"
            style={{ backgroundColor: themeAccent }}
          />
        </div>
      </button>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 dark:bg-black/75 backdrop-blur-sm sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full h-dvh sm:w-[95vw] sm:max-w-[780px] sm:h-auto sm:max-h-[88vh] bg-slate-900 border-0 sm:border sm:border-slate-700/90 sm:rounded-xl shadow-2xl flex flex-col overflow-hidden text-slate-100">
        {/* Header */}
        <div className="shrink-0 px-4 py-3 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-500/40 flex items-center justify-center shrink-0">
              <Palette className="w-4 h-4 text-sky-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-50 tracking-tight">
                App Preferences &amp; Theme Settings
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                Customize light or dark interface themes, workspace &amp; canvas backgrounds, display overlays, and defaults
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-slate-50 transition-colors shrink-0"
            title="Close (Esc)"
            aria-label="Close Settings"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="shrink-0 px-3 sm:px-4 pt-2 bg-slate-950/50 border-b border-slate-800 flex items-center gap-1 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('appearance')}
            className={`min-h-[40px] flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'appearance'
                ? 'border-sky-400 text-sky-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Palette className="w-3.5 h-3.5" />
            <span>Theme &amp; Colors</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('canvas')}
            className={`min-h-[40px] flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'canvas'
                ? 'border-sky-400 text-sky-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Monitor className="w-3.5 h-3.5" />
            <span>Viewport &amp; Overlays</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('simulation')}
            className={`min-h-[40px] flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'simulation'
                ? 'border-sky-400 text-sky-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>Units &amp; Defaults</span>
          </button>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-5 min-h-0">
          {activeTab === 'appearance' && (
            <>
              {/* Interface Color Theme */}
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-50 uppercase tracking-wider">
                      Interface Color Theme
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      Choose a light or dark palette to re-tint toolbars, sidebars, borders, and modals across the workspace
                    </p>
                  </div>
                  <span className="text-[11px] font-mono text-sky-300 whitespace-nowrap shrink-0 flex items-center gap-1">
                    {activeTheme.isLight ? (
                      <Sun className="w-3.5 h-3.5 text-amber-400" />
                    ) : (
                      <Moon className="w-3.5 h-3.5 text-sky-400" />
                    )}
                    <span>{activeTheme.name}</span>
                  </span>
                </div>

                {/* Light Themes */}
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-300">
                    <Sun className="w-3.5 h-3.5 text-amber-400" />
                    <span>Light Themes</span>
                    <span className="text-slate-500 font-normal">
                      · {lightThemes.length} presets
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-2 gap-2">
                    {lightThemes.map(renderThemeCard)}
                  </div>
                </div>

                {/* Dark Themes */}
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-300">
                    <Moon className="w-3.5 h-3.5 text-sky-400" />
                    <span>Dark Themes</span>
                    <span className="text-slate-500 font-normal">
                      · {darkThemes.length} presets
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {darkThemes.map(renderThemeCard)}
                  </div>
                </div>
              </section>

              {/* Accent Highlight Hue */}
              <section className="space-y-2.5 pt-2 border-t border-slate-800/80">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-50 uppercase tracking-wider">
                      Accent Highlight Color
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      Controls primary active buttons, highlights, focus outlines, and interactive indicators
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => patch({ accentColor: 'theme' })}
                    className={`min-h-[36px] px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      settings.accentColor === 'theme'
                        ? 'bg-slate-800 border-sky-500 text-sky-300'
                        : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    Theme Default
                  </button>
                  {ACCENT_PALETTES.map((acc) => {
                    const isSelected = settings.accentColor === acc.id;
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        onClick={() => patch({ accentColor: acc.id })}
                        className={`min-h-[36px] flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                          isSelected
                            ? 'bg-slate-800 border-sky-500 text-slate-50'
                            : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        <span
                          className="w-3 h-3 rounded-full border border-slate-500/35 shrink-0"
                          style={{ backgroundColor: acc.swatch }}
                        />
                        <span>{acc.name}</span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Background Colors: Workspace Shell & Cross-Section Canvas */}
              <section className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-800/80">
                {/* Workspace App Background */}
                <div className="space-y-2 bg-slate-950/50 border border-slate-800 rounded-lg p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-50">
                      App Workspace Background
                    </span>
                    {settings.appBgColor ? (
                      <button
                        type="button"
                        onClick={() => patch({ appBgColor: '' })}
                        className="text-[10.5px] font-mono text-sky-400 hover:underline whitespace-nowrap shrink-0"
                      >
                        Follow Theme
                      </button>
                    ) : (
                      <span className="text-[10.5px] font-mono text-slate-400">
                        Theme Auto
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {APP_BG_PRESETS.map((preset) => {
                      const active =
                        effectiveAppBg.toLowerCase() ===
                        preset.color.toLowerCase();
                      return (
                        <button
                          key={preset.color}
                          type="button"
                          onClick={() => patch({ appBgColor: preset.color })}
                          className={`min-h-[34px] flex items-center gap-1.5 px-2 py-1 rounded border text-[10.5px] transition-colors ${
                            active
                              ? 'border-sky-500 bg-slate-800 text-slate-50'
                              : 'border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-700'
                          }`}
                          title={preset.color}
                        >
                          <span
                            className="w-3 h-3 rounded-sm border border-slate-500/35 shrink-0"
                            style={{ backgroundColor: preset.color }}
                          />
                          <span>{preset.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <label className="text-[11px] text-slate-400">
                      Custom Color
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={effectiveAppBg}
                        onChange={(e) => patch({ appBgColor: e.target.value })}
                        aria-label="Custom app background color"
                        className="w-8 h-7 rounded cursor-pointer bg-transparent border border-slate-700"
                      />
                      <span className="font-mono text-[11px] text-slate-300 uppercase tabular-nums">
                        {effectiveAppBg}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Cross-Section & Bevel Canvas Background */}
                <div className="space-y-2 bg-slate-950/50 border border-slate-800 rounded-lg p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-50">
                      Canvas Viewport Background
                    </span>
                    {settings.canvasBgColor ? (
                      <button
                        type="button"
                        onClick={() => patch({ canvasBgColor: '' })}
                        className="text-[10.5px] font-mono text-sky-400 hover:underline whitespace-nowrap shrink-0"
                      >
                        Follow Theme
                      </button>
                    ) : (
                      <span className="text-[10.5px] font-mono text-slate-400">
                        Theme Auto
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {CANVAS_BG_PRESETS.map((preset) => {
                      const active =
                        effectiveCanvasBg.toLowerCase() ===
                        preset.color.toLowerCase();
                      return (
                        <button
                          key={preset.color}
                          type="button"
                          onClick={() => patch({ canvasBgColor: preset.color })}
                          className={`min-h-[34px] flex items-center gap-1.5 px-2 py-1 rounded border text-[10.5px] transition-colors ${
                            active
                              ? 'border-sky-500 bg-slate-800 text-slate-50'
                              : 'border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-700'
                          }`}
                          title={`${preset.label} (${preset.color})`}
                        >
                          <span
                            className="w-3 h-3 rounded-sm border border-slate-500/40 shrink-0"
                            style={{ backgroundColor: preset.color }}
                          />
                          <span>{preset.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <label className="text-[11px] text-slate-400 flex items-center gap-1">
                      {isLightCanvas ? (
                        <Sun className="w-3.5 h-3.5 text-amber-400" />
                      ) : (
                        <Moon className="w-3.5 h-3.5 text-sky-400" />
                      )}
                      <span>
                        Custom ({isLightCanvas ? 'Dark SVG labels' : 'Light SVG labels'})
                      </span>
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={effectiveCanvasBg}
                        onChange={(e) =>
                          patch({ canvasBgColor: e.target.value })
                        }
                        aria-label="Custom canvas background color"
                        className="w-8 h-7 rounded cursor-pointer bg-transparent border border-slate-700"
                      />
                      <span className="font-mono text-[11px] text-slate-300 uppercase tabular-nums">
                        {effectiveCanvasBg}
                      </span>
                    </div>
                  </div>
                </div>
              </section>
            </>
          )}

          {activeTab === 'canvas' && (
            <div className="space-y-4">
              {/* Default Z-Scale & Render Style */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-lg bg-slate-950/50 border border-slate-800 space-y-2">
                  <label className="block text-xs font-semibold text-slate-50">
                    Material Fill Rendering
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => patch({ defaultRenderMode: 'hatch' })}
                      className={`min-h-[38px] px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors ${
                        settings.defaultRenderMode === 'hatch'
                          ? 'bg-sky-600 border-sky-500 text-white'
                          : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-slate-50'
                      }`}
                    >
                      Cleanroom Hatching
                    </button>
                    <button
                      type="button"
                      onClick={() => patch({ defaultRenderMode: 'solid' })}
                      className={`min-h-[38px] px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors ${
                        settings.defaultRenderMode === 'solid'
                          ? 'bg-sky-600 border-sky-500 text-white'
                          : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-slate-50'
                      }`}
                    >
                      Solid Material Fills
                    </button>
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-slate-950/50 border border-slate-800 space-y-2">
                  <label className="block text-xs font-semibold text-slate-50">
                    Vertical Z-Exaggeration Scale
                  </label>
                  <select
                    value={
                      settings.defaultZAspect1to1
                        ? 'aspect-1to1'
                        : settings.defaultZScale.toFixed(1)
                    }
                    onChange={(e) => {
                      if (e.target.value === 'aspect-1to1') {
                        patch({ defaultZAspect1to1: true });
                      } else {
                        patch({
                          defaultZAspect1to1: false,
                          defaultZScale: parseFloat(e.target.value),
                        });
                      }
                    }}
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-md bg-slate-900 border border-slate-700 text-slate-100 text-xs font-mono focus:outline-none focus:border-sky-500"
                  >
                    <option value="1.0">1.0× (Compact)</option>
                    <option value="1.5">1.5×</option>
                    <option value="2.0">2.0× (Default)</option>
                    <option value="3.5">3.5×</option>
                    <option value="5.0">5.0× (Thin Films)</option>
                    <option value="aspect-1to1">1:1 True Geometric Aspect</option>
                  </select>
                </div>
              </div>

              {/* Display Overlays Checkboxes */}
              <div className="p-3 rounded-lg bg-slate-950/50 border border-slate-800 space-y-2.5">
                <h3 className="text-xs font-semibold text-slate-50 uppercase tracking-wider">
                  Cross-Section Viewport Overlays &amp; Snaps
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  {(
                    [
                      {
                        key: 'showOutlines',
                        label: 'Show layer boundary outlines',
                      },
                      {
                        key: 'showAxesAndLabels',
                        label: 'Show X/Z axes, grid lines & scale bar',
                      },
                      {
                        key: 'showLegend',
                        label: 'Show material legend in viewport',
                      },
                      {
                        key: 'legendFormulaOnly',
                        label: 'Show only chemical formulas in material legends',
                      },
                      {
                        key: 'showMaskOverlay',
                        label: 'Show photomask reticle & UV rays',
                      },
                      {
                        key: 'showAlignmentOverlay',
                        label: 'Show global alignment fiducial marks',
                      },
                      {
                        key: 'lockSharedYScale',
                        label: 'Lock Y-axis scale across all process steps',
                      },
                      {
                        key: 'caliperSnap',
                        label: 'Snap ruler caliper to vertices & edges',
                      },
                      {
                        key: 'caliperAngleSnap',
                        label: 'Constrain ruler to 0°/45°/90° with Shift',
                      },
                    ] as const
                  ).map((item) => (
                    <label
                      key={item.key}
                      className="min-h-[40px] flex items-center gap-2.5 px-2.5 py-2 rounded-md bg-slate-900/70 border border-slate-800 hover:border-slate-700 cursor-pointer select-none"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(settings[item.key])}
                        onChange={(e) =>
                          patch({ [item.key]: e.target.checked })
                        }
                        className="rounded bg-slate-800 border-slate-600 text-sky-500 focus:ring-0"
                      />
                      <span className="text-slate-200">{item.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'simulation' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-lg bg-slate-950/50 border border-slate-800 space-y-2">
                  <label className="block text-xs font-semibold text-slate-50">
                    Thickness Display Unit
                  </label>
                  <p className="text-[11px] text-slate-400">
                    Controls how layer thicknesses and caliper distances are displayed across steps and tables
                  </p>
                  <div className="grid grid-cols-2 gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => patch({ defaultThicknessUnit: 'nm' })}
                      className={`min-h-[38px] px-3 py-1.5 rounded-md border font-mono text-xs font-semibold transition-colors ${
                        settings.defaultThicknessUnit === 'nm'
                          ? 'bg-sky-600 border-sky-500 text-white'
                          : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-slate-50'
                      }`}
                    >
                      Nanometers (nm)
                    </button>
                    <button
                      type="button"
                      onClick={() => patch({ defaultThicknessUnit: 'um' })}
                      className={`min-h-[38px] px-3 py-1.5 rounded-md border font-mono text-xs font-semibold transition-colors ${
                        settings.defaultThicknessUnit === 'um'
                          ? 'bg-sky-600 border-sky-500 text-white'
                          : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-slate-50'
                      }`}
                    >
                      Micrometers (µm)
                    </button>
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-slate-950/50 border border-slate-800 space-y-2">
                  <label className="block text-xs font-semibold text-slate-50">
                    Timeline Playback Speed
                  </label>
                  <p className="text-[11px] text-slate-400">
                    Default frame rate multiplier when stepping through a process flow animation
                  </p>
                  <div className="grid grid-cols-4 gap-1.5 pt-1">
                    {[0.5, 1, 2, 4].map((spd) => (
                      <button
                        key={spd}
                        type="button"
                        onClick={() => patch({ defaultPlaySpeed: spd })}
                        className={`min-h-[38px] px-2 py-1.5 rounded-md border font-mono text-xs font-semibold transition-colors tabular-nums ${
                          settings.defaultPlaySpeed === spd
                            ? 'bg-sky-600 border-sky-500 text-white'
                            : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-slate-50'
                        }`}
                      >
                        {spd}×
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* New Flow & Lithography Defaults */}
              <div className="p-3 rounded-lg bg-slate-950/50 border border-slate-800 space-y-3">
                <div>
                  <h3 className="text-xs font-semibold text-slate-50 uppercase tracking-wider">
                    New Flow &amp; Lithography Defaults
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Applied when starting a new blank flow, adding a lithography step, or switching resist tone
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="default-wafer-slice-width-um"
                      className="text-xs font-semibold text-slate-50"
                    >
                      Default Wafer Slice Width
                    </label>
                    <span className="text-[10.5px] font-mono text-slate-400 tabular-nums">
                      Range: 1–{maxWidthUm.toLocaleString()} µm ({settings.defaultWaferDiameterMm} mm)
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1.5">
                      <input
                        id="default-wafer-slice-width-um"
                        type="number"
                        min={1}
                        max={maxWidthUm}
                        step="any"
                        value={widthDraftUm}
                        onChange={(e) => {
                          setWidthDraftUm(e.target.value);
                          const parsed = parseFloat(e.target.value);
                          if (Number.isFinite(parsed) && parsed >= 1 && parsed <= maxWidthUm) {
                            patch({ defaultSubstrateWidthNm: Math.round(parsed * 1000) });
                          }
                        }}
                        onBlur={() => commitWidthUm(widthDraftUm)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.currentTarget.blur();
                          }
                        }}
                        className="w-28 min-h-[38px] px-2.5 py-1.5 rounded-md bg-slate-900 border border-slate-700 text-slate-100 text-xs font-mono tabular-nums focus:outline-none focus:border-sky-500"
                      />
                      <span className="text-xs font-mono text-slate-400">µm</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[10, 20, 50, 100].map((um) => {
                        const active = settings.defaultSubstrateWidthNm === um * 1000;
                        return (
                          <button
                            key={um}
                            type="button"
                            onClick={() => patch({ defaultSubstrateWidthNm: um * 1000 })}
                            className={`min-h-[38px] px-2.5 py-1.5 rounded-md border font-mono text-xs font-semibold transition-colors tabular-nums ${
                              active
                                ? 'bg-sky-600 border-sky-500 text-white'
                                : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-slate-50'
                            }`}
                          >
                            {um} µm
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Default Start Material Thickness */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="default-start-material-thickness-um"
                      className="text-xs font-semibold text-slate-50"
                    >
                      Default Start Material Thickness
                    </label>
                    <span className="text-[10.5px] font-mono text-slate-400 tabular-nums">
                      Range: 0.1–5000 µm
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1.5">
                      <input
                        id="default-start-material-thickness-um"
                        type="number"
                        min={0.1}
                        max={5000}
                        step="any"
                        value={thicknessDraftUm}
                        onChange={(e) => {
                          setThicknessDraftUm(e.target.value);
                          const parsed = parseFloat(e.target.value);
                          if (Number.isFinite(parsed) && parsed >= 0.1 && parsed <= 5000) {
                            patch({ defaultSubstrateThicknessNm: Math.round(parsed * 1000) });
                          }
                        }}
                        onBlur={() => commitThicknessUm(thicknessDraftUm)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.currentTarget.blur();
                          }
                        }}
                        className="w-28 min-h-[38px] px-2.5 py-1.5 rounded-md bg-slate-900 border border-slate-700 text-slate-100 text-xs font-mono tabular-nums focus:outline-none focus:border-sky-500"
                      />
                      <span className="text-xs font-mono text-slate-400">µm</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[3, 525, 675, 725, 750, 775].map((um) => {
                        const active = settings.defaultSubstrateThicknessNm === um * 1000;
                        return (
                          <button
                            key={um}
                            type="button"
                            onClick={() => patch({ defaultSubstrateThicknessNm: um * 1000 })}
                            className={`min-h-[38px] px-2.5 py-1.5 rounded-md border font-mono text-xs font-semibold transition-colors tabular-nums ${
                              active
                                ? 'bg-sky-600 border-sky-500 text-white'
                                : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-slate-50'
                            }`}
                          >
                            {um} µm
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Default Wafer Diameter */}
                <div className="space-y-1.5">
                  <span className="block text-xs font-semibold text-slate-50">
                    Default Wafer Diameter
                  </span>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[100, 150, 200, 300].map((d) => {
                      const active = settings.defaultWaferDiameterMm === d;
                      return (
                        <button
                          key={d}
                          type="button"
                          onClick={() => {
                            const nextMaxNm = d * 1_000_000;
                            patch({
                              defaultWaferDiameterMm: d,
                              ...(settings.defaultSubstrateWidthNm > nextMaxNm
                                ? { defaultSubstrateWidthNm: nextMaxNm }
                                : {}),
                            });
                          }}
                          className={`min-h-[38px] px-2.5 py-1.5 rounded-md border font-mono text-xs font-semibold transition-colors tabular-nums ${
                            active
                              ? 'bg-sky-600 border-sky-500 text-white'
                              : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-slate-50'
                          }`}
                        >
                          {d} mm
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="default-positive-resist"
                      className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-50"
                    >
                      <span className="flex items-center gap-1.5">
                        <span
                          className="w-2.5 h-2.5 rounded-xs border border-slate-500/40 shrink-0"
                          style={{ backgroundColor: selectedPosResistMat.color }}
                        />
                        <span>Default Positive Resist</span>
                      </span>
                      <span className="font-mono text-[10px] font-normal text-slate-400 truncate">
                        {selectedPosResistMat.formula}
                      </span>
                    </label>
                    <select
                      id="default-positive-resist"
                      value={selectedPosResistId}
                      onChange={(e) =>
                        patch({ defaultPositiveResistId: e.target.value })
                      }
                      className="w-full min-h-[38px] px-2.5 py-1.5 rounded-md bg-slate-900 border border-slate-700 text-slate-100 text-xs focus:outline-none focus:border-sky-500"
                    >
                      {positiveResists.map((mat) => (
                        <option key={mat.id} value={mat.id}>
                          {mat.name} ({mat.formula})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="default-negative-resist"
                      className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-50"
                    >
                      <span className="flex items-center gap-1.5">
                        <span
                          className="w-2.5 h-2.5 rounded-xs border border-slate-500/40 shrink-0"
                          style={{ backgroundColor: selectedNegResistMat.color }}
                        />
                        <span>Default Negative Resist</span>
                      </span>
                      <span className="font-mono text-[10px] font-normal text-slate-400 truncate">
                        {selectedNegResistMat.formula}
                      </span>
                    </label>
                    <select
                      id="default-negative-resist"
                      value={selectedNegResistId}
                      onChange={(e) =>
                        patch({ defaultNegativeResistId: e.target.value })
                      }
                      className="w-full min-h-[38px] px-2.5 py-1.5 rounded-md bg-slate-900 border border-slate-700 text-slate-100 text-xs focus:outline-none focus:border-sky-500"
                    >
                      {negativeResists.map((mat) => (
                        <option key={mat.id} value={mat.id}>
                          {mat.name} ({mat.formula})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Default Photoresist Thicknesses */}
                <div className="space-y-2 pt-2 border-t border-slate-800/80">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="block text-xs font-semibold text-slate-50">
                        Default Photoresist Thicknesses (µm)
                      </span>
                      <p className="text-[11px] text-slate-400">
                        Applied when adding lithography steps or selecting a resist material
                      </p>
                    </div>
                    <span className="text-[10.5px] font-mono text-slate-400 tabular-nums shrink-0">
                      0.05–500 µm
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {configurableResists.map((mat) => {
                      const effectiveNm = getDefaultResistThicknessNm(
                        mat.id,
                        settings.defaultResistThicknessesNm
                      );
                      const draft =
                        Object.prototype.hasOwnProperty.call(resistDraftsUm, mat.id)
                          ? resistDraftsUm[mat.id]
                          : formatWidthUm(effectiveNm);
                      const tone = getPhotoresistTone(mat);
                      const toneLabel =
                        mat.id === 'mat_pr_lor'
                          ? 'LOR'
                          : tone === 'positive'
                          ? 'Pos'
                          : tone === 'negative'
                          ? 'Neg'
                          : tone === 'both'
                          ? 'Pos/Neg'
                          : 'Resist';
                      return (
                        <div
                          key={mat.id}
                          className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-md bg-slate-900/70 border border-slate-800"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-xs border border-slate-500/40 shrink-0"
                              style={{ backgroundColor: mat.color }}
                            />
                            <div className="min-w-0">
                              <div className="text-[11.5px] font-medium text-slate-100 truncate">
                                {mat.name}
                              </div>
                              <div className="text-[10px] font-mono text-slate-400 truncate">
                                {mat.formula} · {toneLabel}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <input
                              type="number"
                              min={0.05}
                              max={500}
                              step="any"
                              aria-label={`Default thickness for ${mat.name} in micrometers`}
                              value={draft}
                              onChange={(e) => {
                                const val = e.target.value;
                                setResistDraftsUm((prev) => ({
                                  ...prev,
                                  [mat.id]: val,
                                }));
                                const parsed = parseFloat(val);
                                if (
                                  Number.isFinite(parsed) &&
                                  parsed >= 0.05 &&
                                  parsed <= 500
                                ) {
                                  patch({
                                    defaultResistThicknessesNm: {
                                      ...DEFAULT_RESIST_THICKNESS_NM,
                                      ...settings.defaultResistThicknessesNm,
                                      [mat.id]: Math.round(parsed * 1000),
                                    },
                                  });
                                }
                              }}
                              onBlur={() => commitResistThicknessUm(mat.id, draft)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.currentTarget.blur();
                                }
                              }}
                              className="w-20 min-h-[34px] px-2 py-1 rounded-md bg-slate-950 border border-slate-700 text-slate-100 text-xs font-mono text-right tabular-nums focus:outline-none focus:border-sky-500"
                            />
                            <span className="text-[10.5px] font-mono text-slate-400 w-5">
                              µm
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-slate-950/50 border border-slate-800 text-[11px] text-slate-400 leading-relaxed">
                All preferences and custom process flows are stored strictly locally in your browser&apos;s{' '}
                <span className="font-mono text-slate-300">localStorage</span>. No external accounts or cloud sync are required.
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 px-4 py-2.5 bg-slate-950/90 border-t border-slate-800 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setResistDraftsUm({});
              onResetDefaults();
            }}
            disabled={
              JSON.stringify(settings) === JSON.stringify(DEFAULT_APP_SETTINGS)
            }
            className="min-h-[36px] flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-slate-300 hover:text-slate-50 text-xs font-medium transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset to Defaults</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
