/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Material } from '../types/microfab';

export const DEFAULT_MATERIALS: Material[] = [
  // Substrates & Base Semiconductors
  {
    id: 'mat_si_sub',
    name: 'Silicon Substrate',
    formula: 'Si <100>',
    color: '#64748b', // Slate 500
    strokeColor: '#334155',
    pattern: 'diagonal-right',
    category: 'substrate',
    density: 2.33,
    refractiveIndex: 3.88,
    notes: 'Single-crystal Czochralski silicon wafer, p-type boron doped',
    crystallineAnisotropic: true,
    crystalOrientation: '100',
  },
  {
    id: 'mat_si_111',
    name: 'Silicon Substrate <111>',
    formula: 'Si <111>',
    color: '#52657d',
    strokeColor: '#1e293b',
    pattern: 'horizontal',
    category: 'substrate',
    density: 2.33,
    refractiveIndex: 3.88,
    notes: 'Single-crystal Czochralski silicon wafer, <111> orientation; slow vertical etch rate in KOH/TMAH due to densely packed {111} planes',
    crystallineAnisotropic: true,
    crystalOrientation: '111',
  },
  {
    id: 'mat_si_110',
    name: 'Silicon Substrate <110>',
    formula: 'Si <110>',
    color: '#5b7088',
    strokeColor: '#273449',
    pattern: 'vertical',
    category: 'substrate',
    density: 2.33,
    refractiveIndex: 3.88,
    notes: 'Single-crystal Czochralski silicon wafer, <110> orientation; fast vertical etch in KOH/TMAH with vertical {111} sidewalls',
    crystallineAnisotropic: true,
    crystalOrientation: '110',
  },
  {
    id: 'mat_si_n',
    name: 'Silicon (n-type)',
    formula: 'Si:P',
    color: '#475569',
    strokeColor: '#1e293b',
    pattern: 'diagonal-left',
    category: 'semiconductor',
    density: 2.33,
    refractiveIndex: 3.88,
    notes: 'Phosphorus doped n-type silicon region / well',
    crystallineAnisotropic: true,
    crystalOrientation: '100',
  },
  {
    id: 'mat_poly_si',
    name: 'Polysilicon',
    formula: 'poly-Si',
    color: '#f97316', // Orange 500
    strokeColor: '#c2410c',
    pattern: 'crosshatch',
    category: 'semiconductor',
    density: 2.32,
    refractiveIndex: 3.9,
    notes: 'LPCVD polycrystalline silicon gate material / structural MEMS layer',
  },
  {
    id: 'mat_isdp',
    name: 'In-Situ Doped Polysilicon (ISDP)',
    formula: 'n⁺ poly-Si (ISDP)',
    color: '#ea580c', // Orange 600
    strokeColor: '#9a3412',
    pattern: 'stipple',
    category: 'semiconductor',
    density: 2.32,
    refractiveIndex: 3.9,
    notes: 'Heavily phosphorus/boron in-situ doped LPCVD polysilicon for conductive electrodes, vias, and low-resistivity MEMS structures',
  },
  {
    id: 'mat_quartz',
    name: 'Quartz / Fused Silica',
    formula: 'SiO₂ (bulk)',
    color: '#e0f2fe',
    strokeColor: '#7dd3fc',
    pattern: 'dots',
    category: 'substrate',
    density: 2.2,
    refractiveIndex: 1.46,
    notes: 'Optically transparent amorphous quartz substrate',
  },
  
  // Dielectrics & Oxides
  {
    id: 'mat_sio2_thermal',
    name: 'Thermal Silicon Dioxide',
    formula: 'SiO₂ (Thermal)',
    color: '#38bdf8', // Sky 400
    strokeColor: '#0284c7',
    pattern: 'solid',
    category: 'dielectric',
    density: 2.27,
    refractiveIndex: 1.46,
    notes: 'Dry or wet furnace thermal oxide, high quality gate or isolation dielectric',
  },
  {
    id: 'mat_sio2_pecvd',
    name: 'PECVD Silicon Dioxide',
    formula: 'SiO₂ (PECVD)',
    color: '#7dd3fc', // Sky 300
    strokeColor: '#0369a1',
    pattern: 'horizontal',
    category: 'dielectric',
    density: 2.15,
    refractiveIndex: 1.47,
    notes: 'Low-temperature plasma-enhanced chemical vapor deposition oxide',
  },
  {
    id: 'mat_psg',
    name: 'Phosphosilicate Glass (PSG)',
    formula: 'PSG (P-SiO₂)',
    color: '#67e8f9', // Cyan 300
    strokeColor: '#0e7490',
    pattern: 'stipple',
    category: 'dielectric',
    density: 2.18,
    refractiveIndex: 1.46,
    notes: 'Phosphorus-doped silicate glass (4–8 wt% P) for mobile-ion gettering and thermal reflow planarization (~950–1050 °C)',
  },
  {
    id: 'mat_bpsg',
    name: 'Borophosphosilicate Glass (BPSG)',
    formula: 'BPSG (B/P-SiO₂)',
    color: '#22d3ee', // Cyan 400
    strokeColor: '#0891b2',
    pattern: 'dots',
    category: 'dielectric',
    density: 2.16,
    refractiveIndex: 1.47,
    notes: 'Boron- and phosphorus-doped silicate glass with lower thermal reflow temperature (~800–900 °C) for inter-layer dielectric smoothing',
  },
  {
    id: 'mat_si3n4',
    name: 'Silicon Nitride',
    formula: 'Si₃N₄',
    color: '#14b8a6', // Teal 500
    strokeColor: '#0f766e',
    pattern: 'diagonal-right',
    category: 'dielectric',
    density: 3.1,
    refractiveIndex: 2.01,
    notes: 'LPCVD low-stress silicon nitride, excellent etch stop and passivation barrier',
  },
  {
    id: 'mat_aln',
    name: 'Aluminum Nitride',
    formula: 'AlN',
    color: '#10b981', // Emerald 500
    strokeColor: '#047857',
    pattern: 'vertical',
    category: 'dielectric',
    density: 3.26,
    refractiveIndex: 2.15,
    notes: 'Piezoelectric wurtzite thin film (sputtered / MOCVD) for BAW/FBAR resonators, MEMS transducers, high-thermal-conductivity isolation, and hard mask applications',
  },
  {
    id: 'mat_al2o3',
    name: 'Aluminum Oxide (ALD)',
    formula: 'Al₂O₃',
    color: '#a855f7', // Purple 500
    strokeColor: '#7e22ce',
    pattern: 'dots',
    category: 'dielectric',
    density: 3.95,
    refractiveIndex: 1.76,
    notes: 'Atomic Layer Deposition high-k gate dielectric or hermetic sealing layer',
  },
  {
    id: 'mat_hafnium',
    name: 'Hafnium Oxide',
    formula: 'HfO₂',
    color: '#c084fc',
    strokeColor: '#9333ea',
    pattern: 'crosshatch',
    category: 'dielectric',
    density: 9.68,
    refractiveIndex: 2.1,
    notes: 'High-k gate dielectric for sub-45nm CMOS',
  },

  // Metals & Conductors
  {
    id: 'mat_al',
    name: 'Aluminum',
    formula: 'Al',
    color: '#94a3b8', // Slate 400
    strokeColor: '#475569',
    pattern: 'vertical',
    category: 'metal',
    density: 2.7,
    notes: 'Sputtered metal interconnect and contact pads',
  },
  {
    id: 'mat_au',
    name: 'Gold',
    formula: 'Au',
    color: '#eab308', // Yellow 500
    strokeColor: '#a16207',
    pattern: 'solid',
    category: 'metal',
    density: 19.3,
    notes: 'E-beam evaporated wire-bond pads, electrodes, and plasmonic structures',
  },
  {
    id: 'mat_cr',
    name: 'Chromium',
    formula: 'Cr',
    color: '#64748b',
    strokeColor: '#334155',
    pattern: 'crosshatch',
    category: 'metal',
    density: 7.19,
    notes: 'Hard mask material and adhesion layer for gold',
  },
  {
    id: 'mat_ti',
    name: 'Titanium',
    formula: 'Ti',
    color: '#cbd5e1',
    strokeColor: '#64748b',
    pattern: 'diagonal-left',
    category: 'metal',
    density: 4.5,
    notes: 'Adhesion promoter layer for noble metals (Au, Pt) and contact barrier',
  },
  {
    id: 'mat_tin',
    name: 'Titanium Nitride',
    formula: 'TiN',
    color: '#ca8a04', // Yellow 600 (characteristic gold-bronze TiN color)
    strokeColor: '#854d0e',
    pattern: 'diagonal-right',
    category: 'metal',
    density: 5.22,
    notes: 'Hard conductive diffusion barrier, anti-reflective coating, CMOS gate electrode, and etch hardmask',
  },
  {
    id: 'mat_cu',
    name: 'Copper',
    formula: 'Cu',
    color: '#f87171', // Red 400
    strokeColor: '#dc2626',
    pattern: 'solid',
    category: 'metal',
    density: 8.96,
    notes: 'Damascene electroplated interconnect metallization',
  },
  {
    id: 'mat_pt',
    name: 'Platinum',
    formula: 'Pt',
    color: '#e2e8f0',
    strokeColor: '#94a3b8',
    pattern: 'stipple',
    category: 'metal',
    density: 21.45,
    notes: 'Inert electrode for electrochemical and bio-MEMS sensors',
  },

  // Polymers & Photoresists
  {
    id: 'mat_pr_pos',
    name: 'Positive Photoresist',
    formula: 'AZ1518 / SPR',
    color: '#f43f5e', // Rose 500
    strokeColor: '#be123c',
    pattern: 'diagonal-right',
    category: 'photoresist',
    density: 1.2,
    refractiveIndex: 1.62,
    notes: 'Diazoquinone (DNQ) positive tone resist; UV exposed areas dissolve in developer',
  },
  {
    id: 'mat_pr_oir',
    name: 'OiR Positive Photoresist',
    formula: 'OiR 906 / 908',
    color: '#e11d48', // Rose 600
    strokeColor: '#9f1239',
    pattern: 'crosshatch',
    category: 'photoresist',
    density: 1.18,
    refractiveIndex: 1.63,
    notes: 'Fujifilm OiR series i-line (365 nm) DNQ/novolac positive tone photoresist; UV exposed areas dissolve in TMAH developer',
  },
  {
    id: 'mat_pr_oir_674',
    name: 'OiR 674 Positive Photoresist',
    formula: 'OiR 674',
    color: '#fb7185', // Rose 400
    strokeColor: '#be123c',
    pattern: 'stipple',
    category: 'photoresist',
    density: 1.18,
    refractiveIndex: 1.63,
    notes: 'Fujifilm OiR 674 series i-line (365 nm) high-resolution positive tone DNQ/novolac photoresist with strong dry-etch resistance',
  },
  {
    id: 'mat_pr_neg',
    name: 'Negative Photoresist',
    formula: 'AZ nLOF / NR9',
    color: '#f59e0b', // Amber 500
    strokeColor: '#b45309',
    pattern: 'diagonal-left',
    category: 'photoresist',
    density: 1.15,
    refractiveIndex: 1.61,
    notes: 'Negative tone photoresist; UV exposed areas crosslink and remain after development',
  },
  {
    id: 'mat_pr_lor',
    name: 'LOR Lift-Off Resist',
    formula: 'PMGI / LOR',
    color: '#8b5cf6', // Violet 500
    strokeColor: '#5b21b6',
    pattern: 'dots',
    category: 'photoresist',
    density: 1.16,
    refractiveIndex: 1.54,
    notes: 'Non-photosensitive PMGI lift-off underlayer; dissolves isotropically in developer to form re-entrant undercut beneath imaging resist',
  },
  {
    id: 'mat_pr_su8',
    name: 'SU-8 Negative Resist',
    formula: 'SU-8 Epoxy',
    color: '#d97706', // Amber 600
    strokeColor: '#b45309',
    pattern: 'crosshatch',
    category: 'polymer',
    density: 1.19,
    refractiveIndex: 1.67,
    notes: 'High-aspect-ratio negative epoxy photoresist for microfluidics and MEMS molds',
  },
  {
    id: 'mat_pr_kmpr',
    name: 'KMPR Negative Photoresist',
    formula: 'KMPR 1000',
    color: '#b45309', // Amber 700
    strokeColor: '#78350f',
    pattern: 'vertical',
    category: 'photoresist',
    density: 1.19,
    refractiveIndex: 1.6,
    notes: 'Thick-film chemically amplified i-line (365 nm) negative epoxy photoresist for electroplating molds and high-aspect-ratio MEMS; easier to strip than SU-8',
  },
  {
    id: 'mat_pr_kmpr_3000',
    name: 'KMPR 3000 Negative Photoresist',
    formula: 'KMPR 3000',
    color: '#92400e', // Amber 800
    strokeColor: '#451a03',
    pattern: 'diagonal-right',
    category: 'photoresist',
    density: 1.19,
    refractiveIndex: 1.6,
    notes: 'High-contrast thick-film i-line (365 nm) negative epoxy photoresist (3005/3010/3025/3050 series) for electroplating and MEMS molds with low stress and good strippability',
  },
  {
    id: 'mat_dfr',
    name: 'Dry Film Photoresist',
    formula: 'DFR / Ordyl',
    color: '#ec4899', // Pink 500
    strokeColor: '#be185d',
    pattern: 'horizontal',
    category: 'photoresist',
    density: 1.18,
    refractiveIndex: 1.56,
    notes: 'Laminated dry film photoresist sheet that tents across cavities and channels for 3D microfluidics and plating molds',
  },
  {
    id: 'mat_polyimide',
    name: 'Polyimide Dry Film',
    formula: 'PI (Kapton)',
    color: '#fbbf24', // Amber 400
    strokeColor: '#b45309',
    pattern: 'stipple',
    category: 'polymer',
    density: 1.42,
    refractiveIndex: 1.7,
    notes: 'Laminated permanent polyimide dielectric/capping film for MEMS sealing and flexible substrates',
  },
  {
    id: 'mat_pdms',
    name: 'PDMS Silicone',
    formula: '(C₂H₆OSi)ₙ',
    color: '#bae6fd',
    strokeColor: '#38bdf8',
    pattern: 'dots',
    category: 'polymer',
    density: 0.965,
    refractiveIndex: 1.41,
    notes: 'Polydimethylsiloxane elastomer for microfluidic channels and soft lithography',
  },
  {
    id: 'mat_parylene',
    name: 'Parylene-C',
    formula: 'PPX-C',
    color: '#a3e635', // Lime 400
    strokeColor: '#4d7c0f',
    pattern: 'horizontal',
    category: 'polymer',
    density: 1.29,
    refractiveIndex: 1.64,
    notes: 'Vapor-deposited pinhole-free conformal polymer for biocompatible encapsulation, moisture barrier, and MEMS dielectric coatings',
  },

  // Dicing Tapes, Carrier Films & Packaging Adhesives
  {
    id: 'mat_dicing_tape',
    name: 'Blue Dicing Tape (PVC/PO)',
    formula: 'Dicing Tape',
    color: '#0284c7', // Sky 600
    strokeColor: '#0369a1',
    pattern: 'diagonal-left',
    category: 'polymer',
    density: 1.15,
    notes: 'Standard cleanroom pressure-sensitive dicing carrier tape mounted on stainless steel ring frame',
  },
  {
    id: 'mat_uv_tape',
    name: 'UV-Release Dicing Tape',
    formula: 'UV Tape',
    color: '#6366f1', // Indigo 500
    strokeColor: '#4338ca',
    pattern: 'horizontal',
    category: 'polymer',
    density: 1.12,
    notes: 'High-tack acrylic adhesive tape whose tack drops sharply upon UV irradiation for easy die pick-up / demount',
  },
  {
    id: 'mat_bg_tape',
    name: 'Backgrind (BG) Tape',
    formula: 'BG Tape',
    color: '#2dd4bf', // Teal 400
    strokeColor: '#0d9488',
    pattern: 'stipple',
    category: 'polymer',
    density: 1.1,
    notes: 'Frontside protective lamination tape used during backside wafer grinding and DBG thinning',
  },
  {
    id: 'mat_daf',
    name: 'Die Attach Film (DAF)',
    formula: 'DAF Epoxy',
    color: '#a78bfa', // Violet 400
    strokeColor: '#7c3aed',
    pattern: 'dots',
    category: 'polymer',
    density: 1.25,
    notes: 'B-stage epoxy adhesive film laminated to wafer backside and diced together with individual dies',
  },
];

export const CARRIER_TAPE_IDS = new Set([
  'mat_dicing_tape',
  'mat_uv_tape',
  'mat_bg_tape',
]);

export const CRYSTALLINE_ANISOTROPIC_MATERIAL_IDS = new Set([
  'mat_si_sub',
  'mat_si_110',
  'mat_si_111',
  'mat_si_n',
]);

/**
 * Returns true if a material etches anisotropically along crystal planes (e.g. Si {111} at 54.74°)
 * in alkaline wet etches (KOH / TMAH). Amorphous dielectrics, metals, polymers, and polysilicon
 * do not have long-range crystal orientation and therefore etch isotropically when attacked.
 */
export function isCrystallineKohMaterial(mat: Material): boolean {
  if (typeof mat.crystallineAnisotropic === 'boolean') {
    return mat.crystallineAnisotropic;
  }
  return CRYSTALLINE_ANISOTROPIC_MATERIAL_IDS.has(mat.id);
}

/**
 * Resolves the silicon wafer crystal orientation (<100>, <110>, or <111>) for a crystalline material.
 * Returns null for non-crystalline/isotropic materials.
 */
export function getCrystalOrientation(mat: Material): '100' | '110' | '111' | null {
  if (!isCrystallineKohMaterial(mat)) return null;
  if (
    mat.crystalOrientation === '100' ||
    mat.crystalOrientation === '110' ||
    mat.crystalOrientation === '111'
  ) {
    return mat.crystalOrientation;
  }
  if (mat.id === 'mat_si_110') return '110';
  if (mat.id === 'mat_si_111') return '111';
  if (mat.id === 'mat_si_sub' || mat.id === 'mat_si_n') return '100';
  const text = `${mat.id} ${mat.name} ${mat.formula} ${mat.notes || ''}`;
  if (/<110>|\(110\)|\{110\}|\bsi[_-]?110\b/i.test(text)) return '110';
  if (/<111>|\(111\)|\{111\}|\bsi[_-]?111\b/i.test(text)) return '111';
  if (/<100>|\(100\)|\{100\}|\bsi[_-]?100\b/i.test(text)) return '100';
  return '100';
}

/**
 * Returns the crystallographic {111} sidewall angle (in degrees from horizontal wafer surface)
 * during KOH / TMAH anisotropic wet etching:
 * - Si <100>: 54.74°  (arccos(1/sqrt(3)))
 * - Si <110>: 90°     (vertical {111} trench sidewalls)
 * - Si <111>: 70.53°  (arccos(1/3), intersecting {111} planes; vertical etch is severely plane-stopped)
 */
export function getKohSidewallAngleForMaterial(
  mat: Material,
  fallbackAngle = 54.74
): number {
  const orientation = getCrystalOrientation(mat);
  if (orientation === '110') return 90;
  if (orientation === '111') return 70.53;
  if (orientation === '100') return 54.74;
  return fallbackAngle;
}

/**
 * Returns true if a material is silicon oxide (thermal SiO₂, PECVD SiO₂, quartz/fused silica,
 * or custom oxide materials) capable of triggering dielectric charging / footing notching in DRIE.
 */
export function isSiliconOxideMaterial(mat: Material): boolean {
  if (
    mat.id === 'mat_sio2_thermal' ||
    mat.id === 'mat_sio2_pecvd' ||
    mat.id === 'mat_quartz'
  ) {
    return true;
  }
  const text = `${mat.id} ${mat.name} ${mat.formula}`.toLowerCase();
  return (
    text.includes('sio2') ||
    text.includes('sio₂') ||
    text.includes('silicon dioxide') ||
    text.includes('silicon oxide') ||
    text.includes('thermal oxide') ||
    text.includes('pecvd oxide') ||
    text.includes('buried oxide') ||
    text.includes('quartz') ||
    text.includes('fused silica')
  );
}

/**
 * Returns true if a material is elemental / doped / polycrystalline silicon capable of
 * reacting with O₂/H₂O during thermal oxidation (0.46 consumed Si + 0.54 added SiO₂).
 */
export function isThermalOxidizableSiliconMaterial(mat: Material): boolean {
  if (isSiliconOxideMaterial(mat)) return false;
  if (
    mat.id === 'mat_si_sub' ||
    mat.id === 'mat_si_110' ||
    mat.id === 'mat_si_111' ||
    mat.id === 'mat_si_n' ||
    mat.id === 'mat_poly_si' ||
    mat.id === 'mat_isdp'
  ) {
    return true;
  }
  const text = `${mat.id} ${mat.name} ${mat.formula}`.toLowerCase();
  if (
    text.includes('nitride') ||
    text.includes('si3n4') ||
    text.includes('si₃n₄') ||
    text.includes('carbide') ||
    text.includes('sic') ||
    text.includes('silicide')
  ) {
    return false;
  }
  return (
    text.includes('silicon') ||
    text.includes('polysilicon') ||
    text.includes('poly-si') ||
    /\bsi\b/.test(text)
  );
}

export function getPhotoresistTone(mat: Material): 'positive' | 'negative' | 'both' | null {
  // Exclude non-photosensitive lift-off underlayer from imaging resist pickers
  if (mat.id === 'mat_pr_lor') return null;
  const isResist = mat.category === 'photoresist' || mat.id === 'mat_pr_su8';
  if (!isResist) return null;
  if (
    mat.id === 'mat_pr_pos' ||
    mat.id === 'mat_pr_oir' ||
    mat.id === 'mat_pr_oir_674'
  ) {
    return 'positive';
  }
  if (
    mat.id === 'mat_pr_neg' ||
    mat.id === 'mat_pr_su8' ||
    mat.id === 'mat_pr_kmpr' ||
    mat.id === 'mat_pr_kmpr_3000'
  ) {
    return 'negative';
  }
  if (mat.id === 'mat_dfr') return 'both';
  const text = `${mat.name} ${mat.formula} ${mat.notes || ''}`.toLowerCase();
  const mentionsPos = /\bpositive\b|\bpos\b/.test(text);
  const mentionsNeg = /\bnegative\b|\bneg\b/.test(text);
  if (mentionsPos && !mentionsNeg) return 'positive';
  if (mentionsNeg && !mentionsPos) return 'negative';
  return 'both';
}

export function filterPhotoresistsByTone(
  materials: Material[],
  polarity: 'positive' | 'negative' = 'positive'
): Material[] {
  return materials.filter((m) => {
    const tone = getPhotoresistTone(m);
    return tone === polarity || tone === 'both';
  });
}

export function resolveResistMaterialId(
  polarity: 'positive' | 'negative' = 'positive',
  currentMaterialId?: string,
  materials?: Material[],
  preferredDefaults?: { positive?: string; negative?: string }
): string {
  const baseFallback = polarity === 'negative' ? 'mat_pr_neg' : 'mat_pr_pos';
  const lookupList = materials && materials.length > 0 ? materials : DEFAULT_MATERIALS;
  const preferredId =
    polarity === 'negative' ? preferredDefaults?.negative : preferredDefaults?.positive;
  let fallback = baseFallback;
  if (preferredId) {
    const prefMat =
      lookupList.find((m) => m.id === preferredId) ||
      DEFAULT_MATERIALS.find((m) => m.id === preferredId);
    if (prefMat) {
      const prefTone = getPhotoresistTone(prefMat);
      if (prefTone === polarity || prefTone === 'both') {
        fallback = preferredId;
      }
    }
  }
  if (!currentMaterialId) return fallback;
  const mat = materials
    ? materials.find((m) => m.id === currentMaterialId) ||
      DEFAULT_MATERIALS.find((m) => m.id === currentMaterialId)
    : DEFAULT_MATERIALS.find((m) => m.id === currentMaterialId);
  if (!mat) {
    if (currentMaterialId === 'mat_pr_pos' || currentMaterialId === 'mat_pr_neg') {
      return fallback;
    }
    return currentMaterialId;
  }
  const tone = getPhotoresistTone(mat);
  if (tone === polarity || tone === 'both') return currentMaterialId;
  return fallback;
}

export const DEFAULT_RESIST_THICKNESS_NM: Record<string, number> = {
  mat_pr_pos: 1800,
  mat_pr_oir: 1200,
  mat_pr_oir_674: 1500,
  mat_pr_neg: 2000,
  mat_pr_lor: 500,
  mat_pr_su8: 10000,
  mat_pr_kmpr: 10000,
  mat_pr_kmpr_3000: 25000,
  mat_dfr: 30000,
};

export function getDefaultResistThicknessNm(
  materialId: string | undefined,
  overrides?: Record<string, number>
): number {
  if (materialId && overrides) {
    const override = Number(overrides[materialId]);
    if (Number.isFinite(override) && override > 0) {
      return Math.max(50, Math.min(500000, Math.round(override)));
    }
  }
  if (materialId && Object.prototype.hasOwnProperty.call(DEFAULT_RESIST_THICKNESS_NM, materialId)) {
    return DEFAULT_RESIST_THICKNESS_NM[materialId];
  }
  return 1500;
}

export function getMaterialById(materials: Material[], id: string): Material {
  const found = materials.find((m) => m.id === id);
  if (found) return found;
  const def = DEFAULT_MATERIALS.find((m) => m.id === id);
  if (def) return def;
  return {
    id,
    name: 'Unknown Material',
    formula: '?',
    color: '#94a3b8',
    pattern: 'solid',
    category: 'custom',
  };
}

export function getMaterialLegendLabel(
  mat: Pick<Material, 'id' | 'name' | 'formula'>,
  formulaOnly?: boolean
): string {
  if (formulaOnly) {
    const formula = mat.formula?.trim();
    if (formula && formula !== '?') {
      return formula;
    }
  }
  return mat.name || mat.id;
}

