/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  ProcessFlow,
  ProcessStep,
  ProcessBlock,
  ProcessStepType,
  ProcessSide,
  DepositionConfig,
  LithographyConfig,
  EtchConfig,
  StripConfig,
  CmpConfig,
  DicingConfig,
  TapeFrameConfig,
  ToolRecipe,
} from '../types/microfab';
import { DEFAULT_MATERIALS } from './materials';
import {
  BLOCK_PALETTE,
  buildTimelineItems,
  rebuildFlowFromTimelineItems,
  TimelineItem,
} from './blockUtils';
import {
  attachNewMaskToLithoStep,
  formatMaskLevelTag,
  getNextMaskLevelNumber,
} from './maskUtils';

export type ModulePresetCategory =
  | 'patterning'
  | 'feol'
  | 'metallization'
  | 'mems-packaging';

export const MODULE_PRESET_CATEGORY_LABELS: Record<ModulePresetCategory, string> = {
  patterning: 'Patterning & Etch',
  feol: 'FEOL & Isolation',
  metallization: 'Metallization & BEOL',
  'mems-packaging': 'MEMS & Packaging',
};

export interface ModulePresetWindowFraction {
  xStartFrac: number;
  xEndFrac: number;
  fixedWidth?: boolean;
}

export interface ModulePresetStepBlueprint {
  title: string;
  type: ProcessStepType;
  side?: ProcessSide;
  materialId?: string;
  thickness?: number;
  notes?: string;
  deposition?: DepositionConfig;
  lithography?: Omit<LithographyConfig, 'windows'> & {
    windowFractions: ModulePresetWindowFraction[];
    maskShortName?: string;
  };
  etch?: EtchConfig;
  strip?: Omit<StripConfig, 'releaseRegions'> & {
    releaseRegionFractions?: {
      label?: string;
      xStartFrac: number;
      xEndFrac: number;
    }[];
  };
  cmp?: CmpConfig;
  tapeFrame?: TapeFrameConfig;
  dicing?: Omit<DicingConfig, 'streets'> & {
    streetFractions: number[];
  };
  toolRecipe?: ToolRecipe;
}

export interface ModulePreset {
  id: string;
  name: string;
  category: ModulePresetCategory;
  color: string;
  description: string;
  steps: ModulePresetStepBlueprint[];
}

export const PRESET_MODULES: ModulePreset[] = [
  {
    id: 'mod_les_standard',
    name: 'Litho – Etch – Strip (LES)',
    category: 'patterning',
    color: '#0ea5e9',
    description:
      'Fundamental cleanroom patterning loop: spin-coat positive resist, UV exposure, anisotropic plasma RIE, and oxygen plasma resist strip.',
    steps: [
      {
        title: 'Photolithography Patterning',
        type: 'lithography',
        notes: 'Spin-coat positive photoresist and expose central pattern opening',
        lithography: {
          resistMaterialId: 'mat_pr_pos',
          resistThickness: 900,
          polarity: 'positive',
          maskField: 'dark-field',
          coatMethod: 'spin-coat',
          exposureMethod: 'UV Contact (365nm)',
          sidewallAngle: 90,
          maskShortName: 'PATTERN',
          windowFractions: [{ xStartFrac: 0.35, xEndFrac: 0.65 }],
        },
        toolRecipe: {
          toolName: 'Suss MicroTec MA6 Aligner',
          temperature: '115 °C PAB',
          pressure: 'Vacuum contact',
          power: '250 W Hg Lamp',
          gases: 'N₂ purge',
          duration: '4.5 s exposure / 60 s AZ300MIF',
        },
      },
      {
        title: 'Anisotropic Plasma RIE Etch',
        type: 'etch',
        thickness: 300,
        notes: 'Directional dry plasma etch into exposed top film',
        etch: {
          etchType: 'rie',
          depth: 300,
          targetMaterialId: 'all',
          isotropy: 0.05,
          sidewallAngle: 89,
          selectivityToMask: 15,
        },
        toolRecipe: {
          toolName: 'Plasma-Therm 790 RIE',
          temperature: '20 °C',
          pressure: '25 mTorr',
          power: '150 W RF',
          gases: 'CF₄: 35 sccm, O₂: 5 sccm',
          duration: '120 s',
        },
      },
      {
        title: 'Resist Strip (O₂ Plasma Ash)',
        type: 'strip',
        notes: 'Remove residual photoresist mask cleanly via oxygen plasma',
        strip: {
          stripType: 'resist-strip',
          solvent: 'O₂ Plasma Ashing',
        },
        toolRecipe: {
          toolName: 'Gasonics Aura Plasma Asher',
          temperature: '200 °C',
          pressure: '1.2 Torr',
          power: '800 W RF',
          gases: 'O₂: 800 sccm',
          duration: '180 s',
        },
      },
    ],
  },
  {
    id: 'mod_hardmask_drie',
    name: 'Hard-Mask Deep Silicon DRIE (Bosch)',
    category: 'patterning',
    color: '#f97316',
    description:
      'High-aspect-ratio trench or TSV etch using a PECVD SiO₂ hard mask, oxide RIE open, resist strip, and cyclic SF₆/C₄F₈ Bosch DRIE.',
    steps: [
      {
        title: 'PECVD SiO₂ Hard Mask Deposition',
        type: 'deposition',
        materialId: 'mat_sio2_pecvd',
        thickness: 450,
        notes: 'Deposit plasma oxide hard mask for high selectivity during deep silicon etch',
        deposition: {
          method: 'PECVD',
          depositionType: 'conformal',
          thickness: 450,
        },
      },
      {
        title: 'Trench Aperture Photolithography',
        type: 'lithography',
        notes: 'Pattern deep trench opening in positive photoresist',
        lithography: {
          resistMaterialId: 'mat_pr_pos',
          resistThickness: 1200,
          polarity: 'positive',
          maskField: 'dark-field',
          coatMethod: 'spin-coat',
          exposureMethod: 'UV Contact (365nm)',
          sidewallAngle: 90,
          maskShortName: 'DRIE_HM',
          windowFractions: [{ xStartFrac: 0.35, xEndFrac: 0.65 }],
        },
      },
      {
        title: 'Oxide Hard-Mask RIE Open',
        type: 'etch',
        thickness: 450,
        notes: 'Fluorocarbon RIE opens SiO₂ hard mask stopping on silicon',
        etch: {
          etchType: 'rie',
          depth: 450,
          targetMaterialId: 'mat_sio2_pecvd',
          isotropy: 0.05,
          sidewallAngle: 88,
          etchRecipeId: 'etch_rie_oxide',
        },
      },
      {
        title: 'Pre-DRIE Resist Strip',
        type: 'strip',
        notes: 'Strip organic resist before loading into DRIE chamber',
        strip: {
          stripType: 'resist-strip',
          solvent: 'O₂ Plasma Ashing',
        },
      },
      {
        title: 'Bosch DRIE Deep Silicon Etch',
        type: 'etch',
        thickness: 2000,
        notes: 'Cyclic SF₆ etch & C₄F₈ passivation for vertical deep silicon trench',
        etch: {
          etchType: 'drie-bosch',
          depth: 2000,
          targetMaterialId: 'mat_si_sub',
          isotropy: 0.02,
          sidewallAngle: 90,
          scallopEffect: true,
          scallopDepth: 45,
          scallopPitch: 200,
          ardeEnabled: true,
          ardeStrength: 0.45,
          etchRecipeId: 'etch_drie_bosch',
        },
        toolRecipe: {
          toolName: 'SPTS Pegasus DRIE',
          temperature: '15 °C (He Backside)',
          pressure: '25 mTorr',
          power: '2200 W ICP / 45 W Platen',
          gases: 'SF₆: 250 sccm / C₄F₈: 150 sccm',
          duration: '32 cycles',
        },
      },
    ],
  },
  {
    id: 'mod_cmos_gate',
    name: 'CMOS Poly-Si Gate Stack',
    category: 'feol',
    color: '#0ea5e9',
    description:
      'Classic self-aligned transistor gate module: thermal gate oxide growth, LPCVD polysilicon deposition, gate litho, selective poly-Si RIE, and resist strip.',
    steps: [
      {
        title: 'Thermal Gate Oxidation',
        type: 'deposition',
        side: 'both',
        materialId: 'mat_sio2_thermal',
        thickness: 40,
        notes: 'Dry O₂ furnace oxidation at 950 °C forming high-quality gate dielectric',
        deposition: {
          method: 'Thermal Oxidation',
          depositionType: 'conformal',
          thickness: 40,
        },
        toolRecipe: {
          toolName: 'Tystar Titan Furnace',
          temperature: '950 °C',
          pressure: 'Atmospheric',
          power: 'N/A',
          gases: 'Dry O₂: 2.0 SLM',
          duration: '25 min',
        },
      },
      {
        title: 'LPCVD Polysilicon Gate Deposition',
        type: 'deposition',
        side: 'both',
        materialId: 'mat_poly_si',
        thickness: 260,
        notes: 'Conformal LPCVD polycrystalline silicon gate electrode',
        deposition: {
          method: 'LPCVD',
          depositionType: 'conformal',
          thickness: 260,
        },
      },
      {
        title: 'Gate Electrode Photolithography',
        type: 'lithography',
        notes: 'Define central gate line protected by positive photoresist',
        lithography: {
          resistMaterialId: 'mat_pr_pos',
          resistThickness: 800,
          polarity: 'positive',
          maskField: 'dark-field',
          coatMethod: 'spin-coat',
          exposureMethod: 'DUV Stepper (248nm)',
          sidewallAngle: 90,
          maskShortName: 'GATE',
          windowFractions: [
            { xStartFrac: 0, xEndFrac: 0.41 },
            { xStartFrac: 0.59, xEndFrac: 1.0 },
          ],
        },
      },
      {
        title: 'Selective Poly-Si Gate RIE Etch',
        type: 'etch',
        thickness: 260,
        notes: 'Anisotropic HBr/Cl₂ or SF₆ RIE stopping cleanly on thermal gate SiO₂',
        etch: {
          etchType: 'rie',
          depth: 260,
          targetMaterialId: 'mat_poly_si',
          isotropy: 0.04,
          sidewallAngle: 89,
          stopLayerMaterialId: 'mat_sio2_thermal',
          selectivityToMask: 20,
          etchRecipeId: 'etch_rie_sf6_si',
        },
      },
      {
        title: 'Post-Etch Resist Strip',
        type: 'strip',
        notes: 'Oxygen plasma strip without damaging exposed gate oxide',
        strip: {
          stripType: 'resist-strip',
          solvent: 'O₂ Plasma Ashing + Piranha Clean',
        },
      },
    ],
  },
  {
    id: 'mod_sti_isolation',
    name: 'Shallow Trench Isolation (STI)',
    category: 'feol',
    color: '#14b8a6',
    description:
      'Active-area dielectric isolation: pad oxide + Si₃N₄ CMP stop stack, STI trench litho & RIE, resist strip, PECVD oxide trench fill, and CMP planarization.',
    steps: [
      {
        title: 'Thermal Pad Oxide Growth',
        type: 'deposition',
        materialId: 'mat_sio2_thermal',
        thickness: 25,
        notes: 'Stress-relief thermal pad oxide beneath nitride polish stop',
        deposition: {
          method: 'Thermal Oxidation',
          depositionType: 'conformal',
          thickness: 25,
        },
      },
      {
        title: 'LPCVD Si₃N₄ Polish-Stop Mask',
        type: 'deposition',
        materialId: 'mat_si3n4',
        thickness: 120,
        notes: 'Silicon nitride hard mask and CMP planarization stop layer',
        deposition: {
          method: 'LPCVD',
          depositionType: 'conformal',
          thickness: 120,
        },
      },
      {
        title: 'STI Trench Photolithography',
        type: 'lithography',
        notes: 'Open isolation trench regions flanking active device area',
        lithography: {
          resistMaterialId: 'mat_pr_pos',
          resistThickness: 800,
          polarity: 'positive',
          maskField: 'dark-field',
          coatMethod: 'spin-coat',
          exposureMethod: 'DUV Stepper (248nm)',
          sidewallAngle: 90,
          maskShortName: 'STI',
          windowFractions: [
            { xStartFrac: 0.14, xEndFrac: 0.32 },
            { xStartFrac: 0.68, xEndFrac: 0.86 },
          ],
        },
      },
      {
        title: 'STI Nitride / Oxide / Si Trench RIE',
        type: 'etch',
        thickness: 520,
        notes: 'Etch through Si₃N₄, pad oxide, and into silicon substrate',
        etch: {
          etchType: 'rie',
          depth: 520,
          targetMaterialId: 'all',
          isotropy: 0.04,
          sidewallAngle: 86,
        },
      },
      {
        title: 'Resist Strip (O₂ Plasma Ash)',
        type: 'strip',
        strip: {
          stripType: 'resist-strip',
          solvent: 'O₂ Plasma Ashing + SPM Clean',
        },
      },
      {
        title: 'PECVD SiO₂ Trench Gap-Fill',
        type: 'deposition',
        materialId: 'mat_sio2_pecvd',
        thickness: 650,
        notes: 'Overfill isolation trenches with dielectric oxide prior to CMP',
        deposition: {
          method: 'PECVD',
          depositionType: 'conformal',
          thickness: 650,
        },
      },
      {
        title: 'STI Oxide CMP (Stop on Si₃N₄)',
        type: 'cmp',
        notes: 'Planarize overburden oxide stopping on Si₃N₄ polish-stop layer',
        cmp: {
          operation: 'cmp',
          mode: 'stop-on-layer',
          stopMaterialId: 'mat_si3n4',
          dishing: 6,
          erosion: 3,
        },
      },
    ],
  },
  {
    id: 'mod_lor_liftoff',
    name: 'Bilayer LOR Metal Lift-Off (Ti/Au)',
    category: 'metallization',
    color: '#a855f7',
    description:
      'Cleanroom noble-metal lift-off: PMGI/LOR bilayer lithography with controlled undercut, directional Ti/Au e-beam evaporation, and solvent release.',
    steps: [
      {
        title: 'LOR Bilayer Lift-Off Lithography',
        type: 'lithography',
        notes: 'LOR underlayer + positive imaging resist creating clean re-entrant undercut',
        lithography: {
          resistMaterialId: 'mat_pr_pos',
          resistThickness: 900,
          polarity: 'positive',
          maskField: 'dark-field',
          coatMethod: 'lor-bilayer',
          lorMaterialId: 'mat_pr_lor',
          lorThickness: 400,
          lorUndercut: 350,
          exposureMethod: 'UV Contact (365nm)',
          sidewallAngle: 90,
          maskShortName: 'LIFTOFF',
          windowFractions: [
            { xStartFrac: 0.24, xEndFrac: 0.42 },
            { xStartFrac: 0.58, xEndFrac: 0.76 },
          ],
        },
      },
      {
        title: 'Titanium Adhesion Layer (E-Beam)',
        type: 'deposition',
        materialId: 'mat_ti',
        thickness: 25,
        notes: 'Thin directional Ti adhesion promoter',
        deposition: {
          method: 'E-Beam Evaporation',
          depositionType: 'directional',
          thickness: 25,
        },
      },
      {
        title: 'Gold Contact Metallization (E-Beam)',
        type: 'deposition',
        materialId: 'mat_au',
        thickness: 180,
        notes: 'Directional Au evaporation leaving clean sidewall break over LOR undercut',
        deposition: {
          method: 'E-Beam Evaporation',
          depositionType: 'directional',
          thickness: 180,
        },
      },
      {
        title: 'Solvent Metal Lift-Off Release',
        type: 'liftoff',
        notes: 'Dissolve LOR/resist underlayer in warm solvent to lift unwanted metal',
        strip: {
          stripType: 'metal-liftoff',
          solvent: 'Remover PG / Acetone Ultrasonic (60 °C)',
        },
      },
    ],
  },
  {
    id: 'mod_al_subtractive',
    name: 'Subtractive Al Interconnect',
    category: 'metallization',
    color: '#3b82f6',
    description:
      'Standard blanket aluminum sputter deposition followed by metal-line lithography, Cl₂ plasma RIE, and post-metal resist strip.',
    steps: [
      {
        title: 'Sputtered Aluminum Interconnect',
        type: 'deposition',
        materialId: 'mat_al',
        thickness: 400,
        notes: 'DC magnetron sputter deposition of blanket Al metallization',
        deposition: {
          method: 'Sputter',
          depositionType: 'semi-conformal',
          stepCoverage: 65,
          thickness: 400,
        },
      },
      {
        title: 'Metal Line Photolithography',
        type: 'lithography',
        notes: 'Mask leaves two protected aluminum interconnect traces',
        lithography: {
          resistMaterialId: 'mat_pr_pos',
          resistThickness: 1000,
          polarity: 'positive',
          maskField: 'dark-field',
          coatMethod: 'spin-coat',
          exposureMethod: 'UV Contact (365nm)',
          sidewallAngle: 90,
          maskShortName: 'METAL',
          windowFractions: [
            { xStartFrac: 0, xEndFrac: 0.22 },
            { xStartFrac: 0.42, xEndFrac: 0.58 },
            { xStartFrac: 0.78, xEndFrac: 1.0 },
          ],
        },
      },
      {
        title: 'Chlorine RIE Aluminum Etch',
        type: 'etch',
        thickness: 400,
        notes: 'Anisotropic BCl₃/Cl₂ plasma etch of exposed aluminum',
        etch: {
          etchType: 'rie',
          depth: 400,
          targetMaterialId: 'mat_al',
          isotropy: 0.05,
          sidewallAngle: 88,
          etchRecipeId: 'etch_rie_cl2_al',
        },
      },
      {
        title: 'Post-Metal Etch Resist Strip',
        type: 'strip',
        notes: 'Ash resist and rinse to prevent post-etch Cl corrosion',
        strip: {
          stripType: 'resist-strip',
          solvent: 'O₂ Plasma Ash + DI/EKC Post-Etch Rinse',
        },
      },
    ],
  },
  {
    id: 'mod_cu_damascene',
    name: 'Copper Damascene Trench & CMP',
    category: 'metallization',
    color: '#ec4899',
    description:
      'BEOL copper damascene module: ILD PECVD oxide, trench litho & oxide RIE, resist strip, bottom-up Cu electroplating, and Cu CMP stopping on ILD.',
    steps: [
      {
        title: 'PECVD SiO₂ Inter-Layer Dielectric',
        type: 'deposition',
        materialId: 'mat_sio2_pecvd',
        thickness: 500,
        notes: 'Deposit inter-layer dielectric for inlaid copper trenches',
        deposition: {
          method: 'PECVD',
          depositionType: 'conformal',
          thickness: 500,
        },
      },
      {
        title: 'Damascene Trench Photolithography',
        type: 'lithography',
        notes: 'Define inlaid interconnect trenches in positive resist',
        lithography: {
          resistMaterialId: 'mat_pr_pos',
          resistThickness: 900,
          polarity: 'positive',
          maskField: 'dark-field',
          coatMethod: 'spin-coat',
          exposureMethod: 'DUV Stepper (248nm)',
          sidewallAngle: 90,
          maskShortName: 'CU_TRENCH',
          windowFractions: [
            { xStartFrac: 0.22, xEndFrac: 0.40 },
            { xStartFrac: 0.60, xEndFrac: 0.78 },
          ],
        },
      },
      {
        title: 'Fluorocarbon Oxide Trench RIE',
        type: 'etch',
        thickness: 350,
        notes: 'Etch 350 nm inlaid damascene trenches into PECVD oxide',
        etch: {
          etchType: 'rie',
          depth: 350,
          targetMaterialId: 'mat_sio2_pecvd',
          isotropy: 0.04,
          sidewallAngle: 88,
          etchRecipeId: 'etch_rie_oxide',
        },
      },
      {
        title: 'Trench Resist Strip',
        type: 'strip',
        strip: {
          stripType: 'resist-strip',
          solvent: 'O₂ Plasma Ashing',
        },
      },
      {
        title: 'Copper Electroplating Fill',
        type: 'deposition',
        materialId: 'mat_cu',
        thickness: 500,
        notes: 'Super-conformal bottom-up Cu electroplating overfilling trenches',
        deposition: {
          method: 'Electroplating',
          depositionType: 'bottom-up',
          thickness: 500,
        },
      },
      {
        title: 'Copper Damascene CMP',
        type: 'cmp',
        notes: 'Remove Cu overburden and planarize flush with ILD oxide',
        cmp: {
          operation: 'cmp',
          mode: 'stop-on-layer',
          stopMaterialId: 'mat_sio2_pecvd',
          dishing: 8,
          erosion: 4,
        },
      },
    ],
  },
  {
    id: 'mod_via_contact',
    name: 'ILD Via Open & Contact Metallization',
    category: 'metallization',
    color: '#6366f1',
    description:
      'Inter-level dielectric passivation, contact/via lithography, oxide via RIE, resist strip, and blanket Al contact metallization.',
    steps: [
      {
        title: 'PECVD SiO₂ ILD Passivation',
        type: 'deposition',
        materialId: 'mat_sio2_pecvd',
        thickness: 450,
        notes: 'Insulating inter-level dielectric over underlying features',
        deposition: {
          method: 'PECVD',
          depositionType: 'conformal',
          thickness: 450,
        },
      },
      {
        title: 'Via / Contact Photolithography',
        type: 'lithography',
        notes: 'Pattern dual contact vias through ILD oxide',
        lithography: {
          resistMaterialId: 'mat_pr_pos',
          resistThickness: 900,
          polarity: 'positive',
          maskField: 'dark-field',
          coatMethod: 'spin-coat',
          exposureMethod: 'UV Contact (365nm)',
          sidewallAngle: 90,
          maskShortName: 'VIA',
          windowFractions: [
            { xStartFrac: 0.28, xEndFrac: 0.38 },
            { xStartFrac: 0.62, xEndFrac: 0.72 },
          ],
        },
      },
      {
        title: 'Oxide Via RIE Etch',
        type: 'etch',
        thickness: 450,
        notes: 'Anisotropic fluorocarbon RIE opening contact vias down to underlying layer',
        etch: {
          etchType: 'rie',
          depth: 450,
          targetMaterialId: 'mat_sio2_pecvd',
          isotropy: 0.05,
          sidewallAngle: 87,
          etchRecipeId: 'etch_rie_oxide',
        },
      },
      {
        title: 'Via Resist Strip',
        type: 'strip',
        strip: {
          stripType: 'resist-strip',
          solvent: 'O₂ Plasma Ashing',
        },
      },
      {
        title: 'Sputtered Al Contact Fill',
        type: 'deposition',
        materialId: 'mat_al',
        thickness: 400,
        notes: 'Conformal sputtered aluminum filling contact vias and top routing',
        deposition: {
          method: 'Sputter',
          depositionType: 'semi-conformal',
          stepCoverage: 70,
          thickness: 400,
        },
      },
    ],
  },
  {
    id: 'mod_passivation_padopen',
    name: 'Nitride Passivation & Pad Open',
    category: 'mems-packaging',
    color: '#10b981',
    description:
      'Final moisture/scratch barrier using PECVD silicon nitride, bond-pad opening lithography, nitride RIE etch, and resist strip.',
    steps: [
      {
        title: 'PECVD Si₃N₄ Passivation Deposition',
        type: 'deposition',
        materialId: 'mat_si3n4',
        thickness: 350,
        notes: 'Hermetic silicon nitride passivation barrier',
        deposition: {
          method: 'PECVD',
          depositionType: 'conformal',
          thickness: 350,
        },
      },
      {
        title: 'Bond-Pad Open Photolithography',
        type: 'lithography',
        notes: 'Open peripheral wire-bond / probe pad windows',
        lithography: {
          resistMaterialId: 'mat_pr_pos',
          resistThickness: 1000,
          polarity: 'positive',
          maskField: 'dark-field',
          coatMethod: 'spin-coat',
          exposureMethod: 'UV Contact (365nm)',
          sidewallAngle: 90,
          maskShortName: 'PAD_OPEN',
          windowFractions: [
            { xStartFrac: 0.10, xEndFrac: 0.25 },
            { xStartFrac: 0.75, xEndFrac: 0.90 },
          ],
        },
      },
      {
        title: 'Nitride Pad-Open RIE Etch',
        type: 'etch',
        thickness: 350,
        notes: 'Selective CF₄/O₂ RIE removing nitride over bond pads',
        etch: {
          etchType: 'rie',
          depth: 350,
          targetMaterialId: 'mat_si3n4',
          isotropy: 0.05,
          sidewallAngle: 88,
          etchRecipeId: 'etch_rie_nitride',
        },
      },
      {
        title: 'Pad-Open Resist Strip',
        type: 'strip',
        strip: {
          stripType: 'resist-strip',
          solvent: 'O₂ Plasma Ashing',
        },
      },
    ],
  },
  {
    id: 'mod_mems_sacrificial',
    name: 'Surface MEMS Sacrificial Release',
    category: 'mems-packaging',
    color: '#f59e0b',
    description:
      'Suspended microstructure fabrication: sacrificial PECVD SiO₂, structural poly-Si beam deposition & patterning, resist strip, and vapor HF release.',
    steps: [
      {
        title: 'Sacrificial PECVD SiO₂ Layer',
        type: 'deposition',
        materialId: 'mat_sio2_pecvd',
        thickness: 450,
        notes: 'Sacrificial oxide spacer beneath suspended MEMS structure',
        deposition: {
          method: 'PECVD',
          depositionType: 'conformal',
          thickness: 450,
        },
      },
      {
        title: 'Structural LPCVD Polysilicon',
        type: 'deposition',
        materialId: 'mat_poly_si',
        thickness: 400,
        notes: 'Structural mechanical layer for suspended bridge/cantilever',
        deposition: {
          method: 'LPCVD',
          depositionType: 'conformal',
          thickness: 400,
        },
      },
      {
        title: 'MEMS Beam Photolithography',
        type: 'lithography',
        notes: 'Pattern release slits flanking suspended polysilicon beam',
        lithography: {
          resistMaterialId: 'mat_pr_pos',
          resistThickness: 900,
          polarity: 'positive',
          maskField: 'dark-field',
          coatMethod: 'spin-coat',
          exposureMethod: 'UV Contact (365nm)',
          sidewallAngle: 90,
          maskShortName: 'MEMS_BEAM',
          windowFractions: [
            { xStartFrac: 0.16, xEndFrac: 0.28 },
            { xStartFrac: 0.72, xEndFrac: 0.84 },
          ],
        },
      },
      {
        title: 'Poly-Si Structural RIE Etch',
        type: 'etch',
        thickness: 400,
        notes: 'Etch structural polysilicon stopping on sacrificial SiO₂',
        etch: {
          etchType: 'rie',
          depth: 400,
          targetMaterialId: 'mat_poly_si',
          isotropy: 0.03,
          sidewallAngle: 89,
          stopLayerMaterialId: 'mat_sio2_pecvd',
          etchRecipeId: 'etch_rie_sf6_si',
        },
      },
      {
        title: 'Pre-Release Resist Strip',
        type: 'strip',
        strip: {
          stripType: 'resist-strip',
          solvent: 'O₂ Plasma Ashing',
        },
      },
      {
        title: 'Vapor HF Sacrificial Oxide Release',
        type: 'strip',
        notes: 'Selectively undercut sacrificial SiO₂ beneath central MEMS beam',
        strip: {
          stripType: 'sacrificial-release',
          solvent: 'Vapor HF (Anhydrous HF / EtOH)',
          targetMaterialId: 'mat_sio2_pecvd',
          releaseScope: 'regions',
          releaseRegionFractions: [
            { label: 'Central Cavity', xStartFrac: 0.25, xEndFrac: 0.75 },
          ],
        },
      },
    ],
  },
  {
    id: 'mod_backside_koh',
    name: 'Backside KOH Cavity Micromachining',
    category: 'mems-packaging',
    color: '#f59e0b',
    description:
      'Bulk micromachining module: backside aligned litho, backside hard-mask RIE open, resist strip, and 54.74° anisotropic KOH silicon cavity etch.',
    steps: [
      {
        title: 'Backside Cavity Photolithography',
        type: 'lithography',
        side: 'back',
        notes: 'Double-side aligned UV exposure defining backside KOH cavity aperture',
        lithography: {
          resistMaterialId: 'mat_pr_pos',
          resistThickness: 1000,
          polarity: 'positive',
          maskField: 'dark-field',
          coatMethod: 'spin-coat',
          exposureMethod: 'UV Contact (365nm)',
          sidewallAngle: 90,
          maskShortName: 'BACK_CAV',
          windowFractions: [{ xStartFrac: 0.25, xEndFrac: 0.75 }],
        },
      },
      {
        title: 'Backside Hard-Mask RIE Open',
        type: 'etch',
        side: 'back',
        thickness: 350,
        notes: 'Open backside dielectric hard mask prior to wet KOH etch',
        etch: {
          etchType: 'rie',
          depth: 350,
          targetMaterialId: 'mat_si3n4',
          isotropy: 0.05,
          sidewallAngle: 90,
          etchRecipeId: 'etch_rie_nitride',
        },
      },
      {
        title: 'Backside Resist Strip',
        type: 'strip',
        side: 'back',
        strip: {
          stripType: 'resist-strip',
          solvent: 'O₂ Plasma Ashing',
        },
      },
      {
        title: 'Backside Anisotropic KOH Etch',
        type: 'etch',
        side: 'back',
        thickness: 3000,
        notes: '54.74° {111} crystal-plane KOH wet etch stopping on frontside dielectric',
        etch: {
          etchType: 'wet-koh',
          depth: 3000,
          targetMaterialId: 'mat_si_sub',
          isotropy: 0.02,
          sidewallAngle: 54.74,
          stopLayerMaterialId: 'mat_si3n4',
          etchRecipeId: 'etch_koh_30',
        },
      },
    ],
  },
  {
    id: 'mod_thinning_dicing',
    name: 'Backgrind Thinning & Blade Dicing',
    category: 'mems-packaging',
    color: '#3b82f6',
    description:
      'Back-end wafer preparation: mount frontside BG tape, grind wafer backside, demount BG tape, mount onto dicing tape & ring frame, and blade singulate.',
    steps: [
      {
        title: 'Mount Frontside Backgrind (BG) Tape',
        type: 'tape-frame',
        side: 'front',
        notes: 'Protect frontside device structures during backside grinding',
        tapeFrame: {
          action: 'mount',
          tapeMaterialId: 'mat_bg_tape',
          thickness: 500,
          conformality: 'flat',
          showFrame: false,
        },
      },
      {
        title: 'Backside Wafer Grinding',
        type: 'cmp',
        side: 'back',
        notes: 'Mechanical coarse/fine wafer backside thinning',
        cmp: {
          operation: 'grind',
          mode: 'polish-depth',
          depth: 1000,
          dishing: 0,
          erosion: 0,
        },
      },
      {
        title: 'Demount Frontside BG Tape',
        type: 'tape-frame',
        side: 'front',
        notes: 'UV-release / peel protective frontside backgrind tape',
        tapeFrame: {
          action: 'demount',
          tapeMaterialId: 'mat_bg_tape',
          thickness: 500,
          conformality: 'flat',
          showFrame: false,
        },
      },
      {
        title: 'Mount Dicing Tape & Ring Frame',
        type: 'tape-frame',
        side: 'back',
        notes: 'Laminate thinned wafer onto dicing carrier tape & steel ring frame',
        tapeFrame: {
          action: 'mount',
          tapeMaterialId: 'mat_dicing_tape',
          thickness: 600,
          conformality: 'flat',
          showFrame: true,
        },
      },
      {
        title: 'Blade Wafer Singulation Dicing',
        type: 'dicing',
        side: 'front',
        notes: 'Through-wafer diamond blade cut with controlled carrier tape overcut',
        dicing: {
          method: 'blade',
          cutMode: 'through-wafer',
          kerfWidth: 400,
          sidewallAngle: 90,
          tapeOvercut: 120,
          streetFractions: [0.5],
        },
      },
    ],
  },
];

function snapCoordNm(frac: number, waferWidth: number): number {
  const raw = Math.max(0, Math.min(1, frac)) * waferWidth;
  if (waferWidth >= 1000) {
    return Math.round(raw / 10) * 10;
  }
  return Math.round(raw);
}

export function insertPresetModuleIntoFlow(
  flow: ProcessFlow,
  preset: ModulePreset,
  options?: {
    customName?: string;
    customColor?: string;
    placement?: 'end' | 'after-selected';
    afterStepIndex?: number;
  }
): { flow: ProcessFlow; blockId: string; firstStepIndex: number } {
  const now = Date.now();
  const rand = Math.random().toString(36).slice(2, 6);
  const existingBlocks = flow.blocks || [];
  const nextBlockNum = existingBlocks.length + 1;
  const blockId = `block_${now}_${rand}`;

  const blockName =
    options?.customName?.trim() || `Module ${nextBlockNum}: ${preset.name}`;
  const blockColor =
    options?.customColor ||
    preset.color ||
    BLOCK_PALETTE[(nextBlockNum - 1) % BLOCK_PALETTE.length];

  const newBlock: ProcessBlock = {
    id: blockId,
    name: blockName,
    description: preset.description,
    color: blockColor,
    collapsed: false,
  };

  const waferWidth = flow.substrateWidth || 10000;

  // Ensure all referenced materials exist in flow.materials
  const existingMatIds = new Set(flow.materials.map((m) => m.id));
  const extraMaterials = [...flow.materials];
  const ensureMat = (matId?: string) => {
    if (!matId || matId === 'all' || existingMatIds.has(matId)) return;
    const defMat = DEFAULT_MATERIALS.find((m) => m.id === matId);
    if (defMat) {
      extraMaterials.push({ ...defMat });
      existingMatIds.add(matId);
    }
  };

  preset.steps.forEach((bp) => {
    ensureMat(bp.materialId);
    ensureMat(bp.lithography?.resistMaterialId);
    ensureMat(bp.lithography?.lorMaterialId);
    ensureMat(bp.etch?.targetMaterialId);
    ensureMat(bp.etch?.stopLayerMaterialId);
    ensureMat(bp.strip?.targetMaterialId);
    ensureMat(bp.cmp?.stopMaterialId);
    ensureMat(bp.tapeFrame?.tapeMaterialId);
  });

  const lithoMaskHints: { stepId: string; maskShortName?: string }[] = [];

  const createdSteps: ProcessStep[] = preset.steps.map((bp, sIdx) => {
    const stepId = `step_${now}_${sIdx}_${Math.random().toString(36).slice(2, 5)}`;
    const step: ProcessStep = {
      id: stepId,
      title: bp.title,
      type: bp.type,
      side: bp.side,
      enabled: true,
      blockId,
      materialId: bp.materialId,
      thickness: bp.thickness,
      notes: bp.notes,
      deposition: bp.deposition ? { ...bp.deposition } : undefined,
      etch: bp.etch ? { ...bp.etch } : undefined,
      cmp: bp.cmp ? { ...bp.cmp } : undefined,
      tapeFrame: bp.tapeFrame ? { ...bp.tapeFrame } : undefined,
      toolRecipe: bp.toolRecipe ? { ...bp.toolRecipe } : undefined,
    };

    if (bp.lithography) {
      const { windowFractions, maskShortName, ...lithoRest } = bp.lithography;
      step.lithography = {
        ...lithoRest,
        windows: windowFractions.map((wf, wIdx) => ({
          id: `w_${now}_${sIdx}_${wIdx}`,
          xStart: snapCoordNm(wf.xStartFrac, waferWidth),
          xEnd: snapCoordNm(wf.xEndFrac, waferWidth),
          ...(wf.fixedWidth ? { fixedWidth: true } : {}),
        })),
      };
      lithoMaskHints.push({ stepId, maskShortName });
    }

    if (bp.strip) {
      const { releaseRegionFractions, ...stripRest } = bp.strip;
      step.strip = {
        ...stripRest,
        ...(releaseRegionFractions
          ? {
              releaseRegions: releaseRegionFractions.map((rf, rIdx) => ({
                id: `rel_${now}_${sIdx}_${rIdx}`,
                label: rf.label,
                xStart: snapCoordNm(rf.xStartFrac, waferWidth),
                xEnd: snapCoordNm(rf.xEndFrac, waferWidth),
              })),
            }
          : {}),
      };
    }

    if (bp.dicing) {
      const { streetFractions, ...dicingRest } = bp.dicing;
      step.dicing = {
        ...dicingRest,
        streets: streetFractions.map((sf, stIdx) => ({
          id: `st_${now}_${sIdx}_${stIdx}`,
          xCenter: snapCoordNm(sf, waferWidth),
        })),
      };
    }

    return step;
  });

  // Determine timeline insertion position
  const items = buildTimelineItems({ ...flow, materials: extraMaterials });
  const newBlockItem: TimelineItem = {
    kind: 'block',
    block: newBlock,
    steps: createdSteps.map((step) => ({ step, idx: -1 })),
  };

  let insertTimelineIdx = items.length;
  if (
    options?.placement === 'after-selected' &&
    typeof options.afterStepIndex === 'number'
  ) {
    if (options.afterStepIndex < 0) {
      insertTimelineIdx = 0;
    } else if (options.afterStepIndex < flow.steps.length) {
      const anchorStep = flow.steps[options.afterStepIndex];
      const anchorTimelineIdx = items.findIndex((it) =>
        it.kind === 'step'
          ? it.step.id === anchorStep.id
          : it.steps.some((s) => s.step.id === anchorStep.id)
      );
      if (anchorTimelineIdx >= 0) {
        insertTimelineIdx = anchorTimelineIdx + 1;
      }
    }
  }

  const nextItems = [...items];
  nextItems.splice(insertTimelineIdx, 0, newBlockItem);

  let nextFlow = rebuildFlowFromTimelineItems(
    { ...flow, materials: extraMaterials },
    nextItems
  );

  // Attach dedicated PhotomaskLevel entries for any lithography steps in the module
  for (const hint of lithoMaskHints) {
    let customMaskName: string | undefined;
    if (hint.maskShortName) {
      const nextLvl = getNextMaskLevelNumber(nextFlow.masks || []);
      const tag = formatMaskLevelTag(nextLvl);
      customMaskName = `MASK ${tag}: ${hint.maskShortName.toUpperCase()}`;
    }
    nextFlow = attachNewMaskToLithoStep(
      nextFlow,
      hint.stepId,
      customMaskName ? { name: customMaskName } : undefined
    );
  }

  const firstStepIndex =
    createdSteps.length > 0
      ? nextFlow.steps.findIndex((s) => s.id === createdSteps[0].id)
      : -1;

  return {
    flow: nextFlow,
    blockId,
    firstStepIndex,
  };
}
