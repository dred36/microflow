/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { ThicknessUnit } from './units';

export type AppThemeId =
  | 'midnight-slate'
  | 'obsidian-cyan'
  | 'graphite-cobalt'
  | 'nordic-emerald'
  | 'carbon-amber'
  | 'amethyst-night';

export type AccentColorId =
  | 'theme'
  | 'sky'
  | 'cyan'
  | 'indigo'
  | 'emerald'
  | 'amber'
  | 'violet'
  | 'rose';

export interface AppSettings {
  themeId: AppThemeId;
  accentColor: AccentColorId;
  appBgColor: string; // '' means follow theme default
  canvasBgColor: string; // '' means follow theme default
  defaultThicknessUnit: ThicknessUnit;
  defaultRenderMode: 'hatch' | 'solid';
  defaultZScale: number;
  defaultZAspect1to1: boolean;
  lockSharedYScale: boolean;
  defaultPlaySpeed: number;
  showOutlines: boolean;
  showAxesAndLabels: boolean;
  showLegend: boolean;
  showMaskOverlay: boolean;
  showAlignmentOverlay: boolean;
  caliperSnap: boolean;
  caliperAngleSnap: boolean;
}

export interface AppThemeDefinition {
  id: AppThemeId;
  name: string;
  subtitle: string;
  defaultAccent: Exclude<AccentColorId, 'theme'>;
  defaultAppBg: string;
  defaultCanvasBg: string;
  slate: {
    950: string;
    900: string;
    800: string;
    700: string;
    600: string;
    500: string;
    400: string;
    300: string;
    200: string;
    100: string;
    50: string;
  };
}

export const APP_THEMES: AppThemeDefinition[] = [
  {
    id: 'midnight-slate',
    name: 'Midnight Slate',
    subtitle: 'Cleanroom Blueprint Default',
    defaultAccent: 'sky',
    defaultAppBg: '#030712',
    defaultCanvasBg: '#060a12',
    slate: {
      950: '#020617',
      900: '#0f172a',
      800: '#1e293b',
      700: '#334155',
      600: '#475569',
      500: '#64748b',
      400: '#94a3b8',
      300: '#cbd5e1',
      200: '#e2e8f0',
      100: '#f1f5f9',
      50: '#f8fafc',
    },
  },
  {
    id: 'obsidian-cyan',
    name: 'Obsidian Cyan',
    subtitle: 'Deep Lab Console',
    defaultAccent: 'cyan',
    defaultAppBg: '#020408',
    defaultCanvasBg: '#030810',
    slate: {
      950: '#03070c',
      900: '#0a121c',
      800: '#13202e',
      700: '#23364a',
      600: '#385068',
      500: '#5c768f',
      400: '#8ea8c2',
      300: '#c3d7ea',
      200: '#ddeaf6',
      100: '#edf5fc',
      50: '#f6fafe',
    },
  },
  {
    id: 'graphite-cobalt',
    name: 'Graphite Cobalt',
    subtitle: 'Neutral Precision CAD',
    defaultAccent: 'indigo',
    defaultAppBg: '#0b0c10',
    defaultCanvasBg: '#0f1117',
    slate: {
      950: '#0d0e12',
      900: '#16181f',
      800: '#22252f',
      700: '#343947',
      600: '#4d5466',
      500: '#6e768a',
      400: '#9ca4b8',
      300: '#c8cede',
      200: '#e1e5ef',
      100: '#f0f2f7',
      50: '#f8f9fc',
    },
  },
  {
    id: 'nordic-emerald',
    name: 'Nordic Metrology',
    subtitle: 'Deep Pine & Teal Contrast',
    defaultAccent: 'emerald',
    defaultAppBg: '#030a09',
    defaultCanvasBg: '#05100e',
    slate: {
      950: '#040d0b',
      900: '#0b1815',
      800: '#142622',
      700: '#243c36',
      600: '#3a5750',
      500: '#5e7e75',
      400: '#8fb1a7',
      300: '#c1dad3',
      200: '#dcedea',
      100: '#edf6f4',
      50: '#f6fbfa',
    },
  },
  {
    id: 'carbon-amber',
    name: 'Carbon Amber',
    subtitle: 'Warm Lithography Darkroom',
    defaultAccent: 'amber',
    defaultAppBg: '#0a0908',
    defaultCanvasBg: '#0e0c0a',
    slate: {
      950: '#0c0a09',
      900: '#171412',
      800: '#24201c',
      700: '#38322c',
      600: '#524940',
      500: '#756a5f',
      400: '#a3978b',
      300: '#d0c6bc',
      200: '#e7e0d8',
      100: '#f4f0eb',
      50: '#faf8f5',
    },
  },
  {
    id: 'amethyst-night',
    name: 'Amethyst Night',
    subtitle: 'Rich Violet Charcoal',
    defaultAccent: 'violet',
    defaultAppBg: '#07050f',
    defaultCanvasBg: '#0a0816',
    slate: {
      950: '#090714',
      900: '#121024',
      800: '#1d1a35',
      700: '#302b52',
      600: '#494273',
      500: '#6a6396',
      400: '#9b95c4',
      300: '#c8c4e3',
      200: '#e2dff2',
      100: '#f1eff9',
      50: '#f8f7fc',
    },
  },
];

export interface AccentPalette {
  id: Exclude<AccentColorId, 'theme'>;
  name: string;
  swatch: string;
  shades: {
    950: string;
    900: string;
    800: string;
    700: string;
    600: string;
    500: string;
    400: string;
    300: string;
    200: string;
    100: string;
  };
}

export const ACCENT_PALETTES: AccentPalette[] = [
  {
    id: 'sky',
    name: 'Sky Blue',
    swatch: '#0ea5e9',
    shades: {
      950: '#082f49',
      900: '#0c4a6e',
      800: '#075985',
      700: '#0369a1',
      600: '#0284c7',
      500: '#0ea5e9',
      400: '#38bdf8',
      300: '#7dd3fc',
      200: '#bae6fd',
      100: '#e0f2fe',
    },
  },
  {
    id: 'cyan',
    name: 'Cyan Laser',
    swatch: '#06b6d4',
    shades: {
      950: '#083344',
      900: '#164e63',
      800: '#155e75',
      700: '#0e7490',
      600: '#0891b2',
      500: '#06b6d4',
      400: '#22d3ee',
      300: '#67e8f9',
      200: '#a5f3fc',
      100: '#cffafe',
    },
  },
  {
    id: 'indigo',
    name: 'Indigo CAD',
    swatch: '#6366f1',
    shades: {
      950: '#1e1b4b',
      900: '#312e81',
      800: '#3730a3',
      700: '#4338ca',
      600: '#4f46e5',
      500: '#6366f1',
      400: '#818cf8',
      300: '#a5b4fc',
      200: '#c7d2fe',
      100: '#e0e7ff',
    },
  },
  {
    id: 'emerald',
    name: 'Emerald Mint',
    swatch: '#10b981',
    shades: {
      950: '#022c22',
      900: '#064e3b',
      800: '#065f46',
      700: '#047857',
      600: '#059669',
      500: '#10b981',
      400: '#34d399',
      300: '#6ee7b7',
      200: '#a7f3d0',
      100: '#d1fae5',
    },
  },
  {
    id: 'amber',
    name: 'Amber Gold',
    swatch: '#f59e0b',
    shades: {
      950: '#451a03',
      900: '#78350f',
      800: '#92400e',
      700: '#b45309',
      600: '#d97706',
      500: '#f59e0b',
      400: '#fbbf24',
      300: '#fcd34d',
      200: '#fde68a',
      100: '#fef3c7',
    },
  },
  {
    id: 'violet',
    name: 'UV Violet',
    swatch: '#8b5cf6',
    shades: {
      950: '#2e1065',
      900: '#4c1d95',
      800: '#5b21b6',
      700: '#6d28d9',
      600: '#7c3aed',
      500: '#8b5cf6',
      400: '#a78bfa',
      300: '#c4b5fd',
      200: '#ddd6fe',
      100: '#ede9fe',
    },
  },
  {
    id: 'rose',
    name: 'Crimson Photo',
    swatch: '#f43f5e',
    shades: {
      950: '#4c0519',
      900: '#881337',
      800: '#9f1239',
      700: '#be123c',
      600: '#e11d48',
      500: '#f43f5e',
      400: '#fb7185',
      300: '#fda4af',
      200: '#fecdd3',
      100: '#ffe4e6',
    },
  },
];

export const APP_BG_PRESETS: { label: string; color: string }[] = [
  { label: 'Deep Space', color: '#030712' },
  { label: 'Pure Black', color: '#000000' },
  { label: 'Blueprint Dark', color: '#081020' },
  { label: 'Graphite', color: '#14161b' },
  { label: 'Dark Pine', color: '#04100d' },
  { label: 'Warm Darkroom', color: '#120f0c' },
];

export const CANVAS_BG_PRESETS: { label: string; color: string; isLight?: boolean }[] = [
  { label: 'Blueprint Void', color: '#060a12' },
  { label: 'Pure Black', color: '#000000' },
  { label: 'Navy Lab', color: '#0a1628' },
  { label: 'Neutral Charcoal', color: '#181a20' },
  { label: 'Paper White (Pub)', color: '#ffffff', isLight: true },
  { label: 'Soft Slate (Pub)', color: '#f1f5f9', isLight: true },
];

export const DEFAULT_APP_SETTINGS: AppSettings = {
  themeId: 'midnight-slate',
  accentColor: 'theme',
  appBgColor: '',
  canvasBgColor: '',
  defaultThicknessUnit: 'nm',
  defaultRenderMode: 'hatch',
  defaultZScale: 2.0,
  defaultZAspect1to1: false,
  lockSharedYScale: false,
  defaultPlaySpeed: 1,
  showOutlines: true,
  showAxesAndLabels: true,
  showLegend: true,
  showMaskOverlay: true,
  showAlignmentOverlay: true,
  caliperSnap: true,
  caliperAngleSnap: true,
};

const STORAGE_KEY = 'microflow_app_settings';

export function getThemeDefinition(themeId: AppThemeId): AppThemeDefinition {
  return APP_THEMES.find((t) => t.id === themeId) || APP_THEMES[0];
}

export function resolveEffectiveAppBg(settings: AppSettings): string {
  const custom = settings.appBgColor?.trim();
  if (custom && /^#[0-9a-fA-F]{6}$/.test(custom)) return custom;
  return getThemeDefinition(settings.themeId).defaultAppBg;
}

export function resolveEffectiveCanvasBg(settings: AppSettings): string {
  const custom = settings.canvasBgColor?.trim();
  if (custom && /^#[0-9a-fA-F]{6}$/.test(custom)) return custom;
  return getThemeDefinition(settings.themeId).defaultCanvasBg;
}

export function isLightHexColor(hex: string): boolean {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.45;
}

export function loadAppSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    let parsed: Partial<AppSettings> = {};
    if (raw) {
      parsed = JSON.parse(raw);
    } else {
      // Backwards compatibility with previously stored standalone preferences
      const legacyUnit = localStorage.getItem('microflow_thickness_unit');
      const legacyLockY = localStorage.getItem('microflow_lock_shared_y_scale');
      if (legacyUnit === 'nm' || legacyUnit === 'um') {
        parsed.defaultThicknessUnit = legacyUnit;
      }
      if (legacyLockY === 'true' || legacyLockY === 'false') {
        parsed.lockSharedYScale = legacyLockY === 'true';
      }
    }
    return {
      ...DEFAULT_APP_SETTINGS,
      ...parsed,
    };
  } catch {
    return { ...DEFAULT_APP_SETTINGS };
  }
}

export function saveAppSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    localStorage.setItem('microflow_thickness_unit', settings.defaultThicknessUnit);
    localStorage.setItem('microflow_lock_shared_y_scale', String(settings.lockSharedYScale));
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

export function applyAppThemeCssVars(settings: AppSettings): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const theme = getThemeDefinition(settings.themeId);
  const accentId =
    settings.accentColor === 'theme' ? theme.defaultAccent : settings.accentColor;
  const accent =
    ACCENT_PALETTES.find((a) => a.id === accentId) || ACCENT_PALETTES[0];

  (Object.keys(theme.slate) as unknown as (keyof typeof theme.slate)[]).forEach(
    (shade) => {
      root.style.setProperty(`--color-slate-${shade}`, theme.slate[shade]);
    }
  );

  (
    Object.keys(accent.shades) as unknown as (keyof typeof accent.shades)[]
  ).forEach((shade) => {
    root.style.setProperty(`--color-sky-${shade}`, accent.shades[shade]);
  });

  const appBg = resolveEffectiveAppBg(settings);
  const canvasBg = resolveEffectiveCanvasBg(settings);
  root.style.setProperty('--mf-app-bg', appBg);
  root.style.setProperty('--mf-canvas-bg', canvasBg);
}
