/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { ThicknessUnit } from './units';
import { DEFAULT_RESIST_THICKNESS_NM } from './materials';

export type AppThemeId =
  | 'midnight-slate'
  | 'obsidian-cyan'
  | 'graphite-cobalt'
  | 'nordic-emerald'
  | 'carbon-amber'
  | 'amethyst-night'
  | 'cleanroom-daylight'
  | 'alabaster-studio'
  | 'arctic-metrology'
  | 'blueprint-paper';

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
  legendFormulaOnly: boolean;
  showMaskOverlay: boolean;
  showAlignmentOverlay: boolean;
  caliperSnap: boolean;
  caliperAngleSnap: boolean;
  defaultSubstrateWidthNm: number;
  defaultSubstrateThicknessNm: number;
  defaultWaferDiameterMm: number;
  defaultPositiveResistId: string;
  defaultNegativeResistId: string;
  defaultResistThicknessesNm: Record<string, number>;
}

export type ShadeScale = {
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

export interface AppThemeDefinition {
  id: AppThemeId;
  name: string;
  subtitle: string;
  isLight?: boolean;
  defaultAccent: Exclude<AccentColorId, 'theme'>;
  defaultAppBg: string;
  defaultCanvasBg: string;
  slate: ShadeScale & { 50: string };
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
  {
    id: 'cleanroom-daylight',
    name: 'Cleanroom Daylight',
    subtitle: 'Crisp Paper & Lab Slate',
    isLight: true,
    defaultAccent: 'sky',
    defaultAppBg: '#eef2f7',
    defaultCanvasBg: '#ffffff',
    slate: {
      950: '#f1f5f9',
      900: '#ffffff',
      800: '#e2e8f0',
      700: '#cbd5e1',
      600: '#94a3b8',
      500: '#5b6b7f',
      400: '#475569',
      300: '#334155',
      200: '#1e293b',
      100: '#0f172a',
      50: '#020617',
    },
  },
  {
    id: 'alabaster-studio',
    name: 'Alabaster Studio',
    subtitle: 'Warm Quartz & Stone',
    isLight: true,
    defaultAccent: 'amber',
    defaultAppBg: '#f0ece5',
    defaultCanvasBg: '#fcfbf8',
    slate: {
      950: '#f5f2eb',
      900: '#fcfbf8',
      800: '#e6e0d6',
      700: '#d4ccc0',
      600: '#9c9284',
      500: '#665e53',
      400: '#50493f',
      300: '#3b352d',
      200: '#26211c',
      100: '#171411',
      50: '#0c0a08',
    },
  },
  {
    id: 'arctic-metrology',
    name: 'Arctic Metrology',
    subtitle: 'Cool Mint & Teal Lab',
    isLight: true,
    defaultAccent: 'emerald',
    defaultAppBg: '#e8f1ee',
    defaultCanvasBg: '#f9fcfb',
    slate: {
      950: '#eef5f3',
      900: '#ffffff',
      800: '#d7e6e1',
      700: '#bdd2cb',
      600: '#82a097',
      500: '#4f6d64',
      400: '#3c564f',
      300: '#283e38',
      200: '#192924',
      100: '#0d1a16',
      50: '#06110e',
    },
  },
  {
    id: 'blueprint-paper',
    name: 'Blueprint Paper',
    subtitle: 'Drafting White & Cobalt',
    isLight: true,
    defaultAccent: 'indigo',
    defaultAppBg: '#e8edf7',
    defaultCanvasBg: '#ffffff',
    slate: {
      950: '#eef2fa',
      900: '#ffffff',
      800: '#dbe2f0',
      700: '#c3cde3',
      600: '#8998b5',
      500: '#556380',
      400: '#404d68',
      300: '#2d3850',
      200: '#1c2437',
      100: '#0f1626',
      50: '#080d1a',
    },
  },
];

export interface AccentPalette {
  id: Exclude<AccentColorId, 'theme'>;
  name: string;
  swatch: string;
  shades: ShadeScale;
  lightShades: ShadeScale;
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
    lightShades: {
      950: '#e0f2fe',
      900: '#bae6fd',
      800: '#7dd3fc',
      700: '#38bdf8',
      600: '#0284c7',
      500: '#0284c7',
      400: '#0284c7',
      300: '#0369a1',
      200: '#075985',
      100: '#0c4a6e',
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
    lightShades: {
      950: '#cffafe',
      900: '#a5f3fc',
      800: '#67e8f9',
      700: '#22d3ee',
      600: '#0e7490',
      500: '#0891b2',
      400: '#0891b2',
      300: '#0e7490',
      200: '#155e75',
      100: '#164e63',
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
    lightShades: {
      950: '#e0e7ff',
      900: '#c7d2fe',
      800: '#a5b4fc',
      700: '#818cf8',
      600: '#4f46e5',
      500: '#4f46e5',
      400: '#4f46e5',
      300: '#4338ca',
      200: '#3730a3',
      100: '#312e81',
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
    lightShades: {
      950: '#d1fae5',
      900: '#a7f3d0',
      800: '#6ee7b7',
      700: '#34d399',
      600: '#059669',
      500: '#059669',
      400: '#059669',
      300: '#047857',
      200: '#065f46',
      100: '#064e3b',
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
    lightShades: {
      950: '#fef3c7',
      900: '#fde68a',
      800: '#fcd34d',
      700: '#fbbf24',
      600: '#b45309',
      500: '#d97706',
      400: '#b45309',
      300: '#92400e',
      200: '#78350f',
      100: '#451a03',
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
    lightShades: {
      950: '#ede9fe',
      900: '#ddd6fe',
      800: '#c4b5fd',
      700: '#a78bfa',
      600: '#7c3aed',
      500: '#7c3aed',
      400: '#7c3aed',
      300: '#6d28d9',
      200: '#5b21b6',
      100: '#4c1d95',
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
    lightShades: {
      950: '#ffe4e6',
      900: '#fecdd3',
      800: '#fda4af',
      700: '#fb7185',
      600: '#e11d48',
      500: '#e11d48',
      400: '#e11d48',
      300: '#be123c',
      200: '#9f1239',
      100: '#881337',
    },
  },
];

// Semantic hue remapping when a light UI theme is active so status text (-200/-300/-400)
// has WCAG AA contrast on light cards and -950/-900 callouts render as subtle pastel tints.
const LIGHT_SEMANTIC_RAMPS: Record<string, ShadeScale> = {
  amber: {
    950: '#fef3c7',
    900: '#fde68a',
    800: '#fcd34d',
    700: '#fbbf24',
    600: '#b45309',
    500: '#d97706',
    400: '#b45309',
    300: '#92400e',
    200: '#78350f',
    100: '#451a03',
  },
  violet: {
    950: '#ede9fe',
    900: '#ddd6fe',
    800: '#c4b5fd',
    700: '#a78bfa',
    600: '#7c3aed',
    500: '#7c3aed',
    400: '#7c3aed',
    300: '#6d28d9',
    200: '#5b21b6',
    100: '#4c1d95',
  },
  cyan: {
    950: '#cffafe',
    900: '#a5f3fc',
    800: '#67e8f9',
    700: '#22d3ee',
    600: '#0e7490',
    500: '#0891b2',
    400: '#0891b2',
    300: '#0e7490',
    200: '#155e75',
    100: '#164e63',
  },
  emerald: {
    950: '#d1fae5',
    900: '#a7f3d0',
    800: '#6ee7b7',
    700: '#34d399',
    600: '#059669',
    500: '#059669',
    400: '#059669',
    300: '#047857',
    200: '#065f46',
    100: '#064e3b',
  },
  rose: {
    950: '#ffe4e6',
    900: '#fecdd3',
    800: '#fda4af',
    700: '#fb7185',
    600: '#e11d48',
    500: '#e11d48',
    400: '#e11d48',
    300: '#be123c',
    200: '#9f1239',
    100: '#881337',
  },
  indigo: {
    950: '#e0e7ff',
    900: '#c7d2fe',
    800: '#a5b4fc',
    700: '#818cf8',
    600: '#4f46e5',
    500: '#4f46e5',
    400: '#4f46e5',
    300: '#4338ca',
    200: '#3730a3',
    100: '#312e81',
  },
  teal: {
    950: '#ccfbf1',
    900: '#99f6e4',
    800: '#5eead4',
    700: '#2dd4bf',
    600: '#0f766e',
    500: '#0d9488',
    400: '#0d9488',
    300: '#0f766e',
    200: '#115e59',
    100: '#134e4a',
  },
  orange: {
    950: '#ffedd5',
    900: '#fed7aa',
    800: '#fdba74',
    700: '#fb923c',
    600: '#c2410c',
    500: '#ea580c',
    400: '#c2410c',
    300: '#9a3412',
    200: '#7c2d12',
    100: '#431407',
  },
  purple: {
    950: '#f3e8ff',
    900: '#e9d5ff',
    800: '#d8b4fe',
    700: '#c084fc',
    600: '#9333ea',
    500: '#9333ea',
    400: '#9333ea',
    300: '#7e22ce',
    200: '#6b21a8',
    100: '#581c87',
  },
  blue: {
    950: '#dbeafe',
    900: '#bfdbfe',
    800: '#93c5fd',
    700: '#60a5fa',
    600: '#2563eb',
    500: '#2563eb',
    400: '#2563eb',
    300: '#1d4ed8',
    200: '#1e40af',
    100: '#1e3a8a',
  },
  yellow: {
    950: '#fef9c3',
    900: '#fef08a',
    800: '#fde047',
    700: '#facc15',
    600: '#a16207',
    500: '#ca8a04',
    400: '#a16207',
    300: '#854d0e',
    200: '#713f12',
    100: '#422006',
  },
  pink: {
    950: '#fce7f3',
    900: '#fbcfe8',
    800: '#f9a8d4',
    700: '#f472b6',
    600: '#db2777',
    500: '#db2777',
    400: '#db2777',
    300: '#be185d',
    200: '#9d174d',
    100: '#831843',
  },
  fuchsia: {
    950: '#fae8ff',
    900: '#f5d0fe',
    800: '#f0abfc',
    700: '#e879f9',
    600: '#c026d3',
    500: '#c026d3',
    400: '#c026d3',
    300: '#a21caf',
    200: '#86198f',
    100: '#701a75',
  },
};

export const APP_BG_PRESETS: { label: string; color: string; isLight?: boolean }[] = [
  { label: 'Deep Space', color: '#030712' },
  { label: 'Pure Black', color: '#000000' },
  { label: 'Blueprint Dark', color: '#081020' },
  { label: 'Graphite', color: '#14161b' },
  { label: 'Dark Pine', color: '#04100d' },
  { label: 'Warm Darkroom', color: '#120f0c' },
  { label: 'Cleanroom Mist', color: '#eef2f7', isLight: true },
  { label: 'Paper White', color: '#f8fafc', isLight: true },
  { label: 'Warm Alabaster', color: '#f0ece5', isLight: true },
  { label: 'Arctic Mint', color: '#e8f1ee', isLight: true },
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
  defaultThicknessUnit: 'um',
  defaultRenderMode: 'hatch',
  defaultZScale: 2.0,
  defaultZAspect1to1: false,
  lockSharedYScale: false,
  defaultPlaySpeed: 1,
  showOutlines: true,
  showAxesAndLabels: true,
  showLegend: true,
  legendFormulaOnly: false,
  showMaskOverlay: true,
  showAlignmentOverlay: true,
  caliperSnap: true,
  caliperAngleSnap: true,
  defaultSubstrateWidthNm: 10000,
  defaultSubstrateThicknessNm: 750000,
  defaultWaferDiameterMm: 200,
  defaultPositiveResistId: 'mat_pr_pos',
  defaultNegativeResistId: 'mat_pr_neg',
  defaultResistThicknessesNm: { ...DEFAULT_RESIST_THICKNESS_NM },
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
    const merged: AppSettings = {
      ...DEFAULT_APP_SETTINGS,
      ...parsed,
    };
    const rawDiameter = Number(merged.defaultWaferDiameterMm);
    merged.defaultWaferDiameterMm = [100, 150, 200, 300].includes(rawDiameter)
      ? rawDiameter
      : DEFAULT_APP_SETTINGS.defaultWaferDiameterMm;
    const maxWidthNm = merged.defaultWaferDiameterMm * 1_000_000;
    const rawWidth = Number(merged.defaultSubstrateWidthNm);
    merged.defaultSubstrateWidthNm =
      Number.isFinite(rawWidth) && rawWidth > 0
        ? Math.max(1000, Math.min(maxWidthNm, Math.round(rawWidth)))
        : DEFAULT_APP_SETTINGS.defaultSubstrateWidthNm;
    const rawThickness = Number(merged.defaultSubstrateThicknessNm);
    merged.defaultSubstrateThicknessNm =
      Number.isFinite(rawThickness) && rawThickness > 0
        ? Math.max(100, Math.min(5000000, Math.round(rawThickness)))
        : DEFAULT_APP_SETTINGS.defaultSubstrateThicknessNm;
    merged.defaultPositiveResistId =
      typeof merged.defaultPositiveResistId === 'string' &&
      merged.defaultPositiveResistId.trim()
        ? merged.defaultPositiveResistId.trim()
        : DEFAULT_APP_SETTINGS.defaultPositiveResistId;
    merged.defaultNegativeResistId =
      typeof merged.defaultNegativeResistId === 'string' &&
      merged.defaultNegativeResistId.trim()
        ? merged.defaultNegativeResistId.trim()
        : DEFAULT_APP_SETTINGS.defaultNegativeResistId;
    const rawResistMap =
      parsed.defaultResistThicknessesNm &&
      typeof parsed.defaultResistThicknessesNm === 'object'
        ? parsed.defaultResistThicknessesNm
        : {};
    const sanitizedResistMap: Record<string, number> = {
      ...DEFAULT_RESIST_THICKNESS_NM,
    };
    for (const [matId, val] of Object.entries(rawResistMap)) {
      const n = Number(val);
      if (Number.isFinite(n) && n > 0) {
        sanitizedResistMap[matId] = Math.max(50, Math.min(500000, Math.round(n)));
      }
    }
    merged.defaultResistThicknessesNm = sanitizedResistMap;
    merged.legendFormulaOnly = Boolean(merged.legendFormulaOnly);
    return merged;
  } catch {
    return {
      ...DEFAULT_APP_SETTINGS,
      defaultResistThicknessesNm: { ...DEFAULT_RESIST_THICKNESS_NM },
    };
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
  const isLight = Boolean(theme.isLight);
  const accentId =
    settings.accentColor === 'theme' ? theme.defaultAccent : settings.accentColor;
  const accent =
    ACCENT_PALETTES.find((a) => a.id === accentId) || ACCENT_PALETTES[0];

  root.classList.toggle('dark', !isLight);
  root.setAttribute('data-theme-mode', isLight ? 'light' : 'dark');
  root.style.colorScheme = isLight ? 'light' : 'dark';

  (Object.keys(theme.slate) as unknown as (keyof typeof theme.slate)[]).forEach(
    (shade) => {
      root.style.setProperty(`--color-slate-${shade}`, theme.slate[shade]);
    }
  );

  const activeAccentShades = isLight ? accent.lightShades : accent.shades;
  (
    Object.keys(activeAccentShades) as unknown as (keyof ShadeScale)[]
  ).forEach((shade) => {
    root.style.setProperty(`--color-sky-${shade}`, activeAccentShades[shade]);
  });

  Object.entries(LIGHT_SEMANTIC_RAMPS).forEach(([hue, ramp]) => {
    (Object.keys(ramp) as unknown as (keyof ShadeScale)[]).forEach((shade) => {
      const varName = `--color-${hue}-${shade}`;
      if (isLight) {
        root.style.setProperty(varName, ramp[shade]);
      } else {
        root.style.removeProperty(varName);
      }
    });
  });

  const appBg = resolveEffectiveAppBg(settings);
  const canvasBg = resolveEffectiveCanvasBg(settings);
  root.style.setProperty('--mf-app-bg', appBg);
  root.style.setProperty('--mf-canvas-bg', canvasBg);
}
