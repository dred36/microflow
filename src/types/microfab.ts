/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type ProcessStepType = 
  | 'substrate'
  | 'deposition'
  | 'lithography'
  | 'etch'
  | 'strip'
  | 'liftoff'
  | 'cmp'
  | 'anneal'
  | 'bonding'
  | 'dicing'
  | 'tape-frame'
  | 'edge-trim';

export type ProcessSide = 'front' | 'back' | 'both';

export type PatternType = 
  | 'solid'
  | 'diagonal-right'
  | 'diagonal-left'
  | 'crosshatch'
  | 'dots'
  | 'horizontal'
  | 'vertical'
  | 'stipple';

export type MaterialCategory = 
  | 'substrate'
  | 'dielectric'
  | 'metal'
  | 'semiconductor'
  | 'photoresist'
  | 'polymer'
  | 'custom';

export type CrystalOrientation = '100' | '110' | '111';

export interface Material {
  id: string;
  name: string;
  formula: string;
  color: string;
  strokeColor?: string;
  pattern: PatternType;
  category: MaterialCategory;
  density?: number; // g/cm³
  refractiveIndex?: number;
  notes?: string;
  isCustom?: boolean;
  crystallineAnisotropic?: boolean; // Etches along crystal planes in KOH / TMAH
  crystalOrientation?: CrystalOrientation; // Wafer plane orientation: <100> (54.74°), <110> (90°), <111> (70.53°)
}

export interface MaskWindow {
  id: string;
  xStart: number; // in nm
  xEnd: number;   // in nm
  fixedWidth?: boolean;
  isAlignKey?: boolean; // Flags this window/blocker shape as an alignment key feature
  paramBindings?: Record<string, string>;
}

export interface GlobalAlignmentMark {
  id: string;
  label: string; // e.g. "AM-1", "Left Key"
  xNm: number;   // Global X position on substrate in nm (0..substrateWidth)
  side?: ProcessSide; // Substrate face where fiducial mark is located (default 'front')
  color?: string; // Optional accent color
  definedByStepId?: string; // Optional lithography step ID that patterns this mark
  paramBindings?: Record<string, string>;
}

export type VariableUnit = 'nm' | 'um' | 'deg' | 'sec' | 'none';

export interface DesignVariable {
  id: string;
  name: string;
  value: number;
  unit: VariableUnit;
  expression?: string;
  description?: string;
}

export interface DepositionConfig {
  depositionType: 'conformal' | 'directional' | 'semi-conformal' | 'spin-coat' | 'bottom-up' | 'dry-film';
  method:
    | 'PECVD'
    | 'LPCVD'
    | 'ALD'
    | 'Sputter'
    | 'E-Beam Evaporation'
    | 'Thermal Oxidation'
    | 'Spin Coat'
    | 'Electroplating'
    | 'Electroless Plating'
    | 'Dry Film Lamination';
  thickness: number; // nm
  stepCoverage?: number; // 0 - 100%
  tiltAngle?: number; // Substrate tilt in degrees (-75 to +75, 0 = normal incidence)
  convexCornerEffect?: boolean; // Faster deposition around convex corners (bread-loafing)
  convexCornerStrength?: number; // 0.2 - 1.5 (default 0.6 = +60% at sharp 90° convex corners)
  platingSelective?: boolean; // Grow selectively on exposed conductive / seed surfaces
  platingSeedScope?: 'conductive' | 'metal-only'; // Conductive (metals + Si) vs metal seed only
  laminationSag?: number; // 0 - 100% (0 = rigid flat tenting, >0 = vacuum/roller drape into wide features)
  planarization?: number; // 0 - 100% (100 = ideal flat planarization, <100 = viscous non-ideal spin coat)
  spinCoatRefPlaneY?: number; // Optional user-picked world Y elevation (nm) for spin-coat thickness reference (undefined = auto median)
  edgeShadowShieldEnabled?: boolean; // PVD shadow/clip ring shielding wafer bevel & perimeter during Sputter or E-Beam Evaporation
  edgeShadowShieldMm?: number; // Radial shadow shield exclusion width inward from wafer edge in mm (default 2.0 mm)
}

export type MaskFieldPolarity = 'dark-field' | 'light-field';

export interface LithographyConfig {
  resistMaterialId: string;
  resistThickness: number; // nm
  polarity: 'positive' | 'negative';
  maskField?: MaskFieldPolarity; // 'dark-field' (blocks = apertures, default) vs 'light-field' (blocks = opaque chrome blockers)
  coatMethod?: 'spin-coat' | 'dry-film' | 'lor-bilayer'; // Spin Coat (single) vs LOR Double Coat (bilayer undercut) vs Dry Film Lamination
  laminationSag?: number; // 0 - 100% when coatMethod === 'dry-film'
  planarization?: number; // 0 - 100% when coatMethod === 'spin-coat' | 'lor-bilayer' (default 100)
  spinCoatRefPlaneY?: number; // Optional user-picked world Y elevation (nm) for spin-coat thickness reference (undefined = auto median)
  lorMaterialId?: string; // Bottom lift-off resist material when coatMethod === 'lor-bilayer' (default 'mat_pr_lor')
  lorThickness?: number; // Bottom LOR underlayer thickness in nm when coatMethod === 'lor-bilayer' (default 400)
  lorUndercut?: number; // Adjustable lateral LOR undercut beneath top resist in nm (default 350)
  windows: MaskWindow[];
  sidewallAngle: number; // degrees (e.g. 90 = vertical, >90 = retrograde/undercut for liftoff, <90 = tapered)
  exposureMethod: 'UV Contact (365nm)' | 'DUV Stepper (248nm)' | 'E-Beam Litho' | 'Direct Write Laser';
  maskName?: string;
  maskId?: string; // Linked PhotomaskLevel id
  maskColor?: string; // Reticle accent color
  definesAlignmentMarks?: boolean; // Marks this photolithography step as patterning alignment fiducials
  ebrEnabled?: boolean; // Edge Bead Removal (EBR) solvent rinse along wafer perimeter
  ebrWidthMm?: number; // Radial width stripped from wafer edge in mm (default 2.0 mm)
  ebrBacksideRinse?: boolean; // Backside edge bead rinse during EBR
}

export interface PhotomaskLevel {
  id: string;
  levelNumber?: number; // 1, 2, 3...
  name: string; // e.g. "MASK 01: GATE"
  layerCode?: string; // e.g. "GATE-01", "VIA-01", "MET-01"
  description?: string; // e.g. "Defines gate line features"
  polarity: 'positive' | 'negative';
  maskField?: MaskFieldPolarity; // 'dark-field' (blocks = apertures) vs 'light-field' (blocks = chrome blockers)
  color?: string; // Reticle accent color for UI tracking
  windows: MaskWindow[];
  assignedStepId?: string; // ID of assigned photolithography step
  assignedVariantId?: string; // Optional ID of assigned variant when the step is branched
  definesAlignmentMarks?: boolean; // Flags this photomask level as defining alignment key features
}

export interface EtchConfig {
  etchType: 'rie' | 'drie-bosch' | 'wet-isotropic' | 'wet-koh' | 'ion-beam' | 'ashing';
  depth: number; // nm
  targetMaterialId: string | 'all';
  isotropy: number; // 0 = perfectly anisotropic (vertical), 1 = fully isotropic (circular undercut)
  sidewallAngle: number; // degrees, 80 to 100 for RIE/DRIE (54.74 for KOH)
  stopLayerMaterialId?: string; // stops etch when reaching this material
  scallopEffect?: boolean; // Bosch DRIE sidewall scallops
  scallopDepth?: number; // Lateral scallop amplitude in nm (default 45 nm)
  scallopPitch?: number; // Vertical Bosch cycle pitch in nm (default 200 nm)
  oxideNotchEffect?: boolean; // Lateral footing/notching when Bosch DRIE lands on silicon oxide
  oxideNotchWidth?: number; // Lateral notch width into Si sidewall at Si/SiO2 interface in nm (default 150 nm)
  oxideNotchHeight?: number; // Vertical notch height along Si sidewall from interface in nm (default 150 nm)
  selectivityToMask?: number; // e.g. 20 (mask etches 20x slower)
  ardeEnabled?: boolean; // Aspect Ratio Dependent Etching (RIE Lag) for dry etching
  ardeStrength?: number; // Lag factor k (0.1 = mild to 1.0 = strong, default 0.5)
  convexCornerEffect?: boolean; // Faster isotropic etching around convex corners
  convexCornerStrength?: number; // 0.2 - 1.5 (default 0.6 = +60% at sharp 90° convex corners)
  etchRecipeId?: string; // Linked recipe from Etch Rate Library
  rateMode?: 'manual' | 'time-rate'; // 'manual' = fixed depth budget; 'time-rate' = duration * material etch rates
  etchTimeSec?: number; // Etch duration in seconds when rateMode === 'time-rate'
  referenceMaterialId?: string; // Reference material used in Fixed Target Depth mode to derive equivalent etch time
  edgeRingEnabled?: boolean; // Hardware edge ring / clamp shield protecting wafer perimeter
  edgeRingExclusionMm?: number; // Radial shield width inward from wafer edge in mm (default 2.0 mm)
  edgeRingType?: 'focus-ring' | 'clamp-ring' | 'bevel-shield'; // Edge protection hardware style
}

export type EtchRateCategory =
  | 'dry-rie'
  | 'drie-vapor'
  | 'wet-chemical'
  | 'physical-ash'
  | 'custom';

export interface EtchRecipe {
  id: string;
  name: string;
  chemistry: string;
  category: EtchRateCategory;
  etchType: EtchConfig['etchType'];
  isotropy: number; // 0 - 1
  sidewallAngle: number; // degrees
  scallopEffect?: boolean;
  scallopDepth?: number;
  scallopPitch?: number;
  oxideNotchEffect?: boolean;
  oxideNotchWidth?: number;
  oxideNotchHeight?: number;
  ardeEnabled?: boolean;
  ardeStrength?: number;
  primaryMaterialId: string;
  rates: Record<string, number>; // nm/min keyed by materialId (0 = immune / etch stop)
  defaultRateNmMin?: number; // fallback rate for materials not explicitly listed
  toolName?: string;
  gases?: string;
  power?: string;
  pressure?: string;
  temperature?: string;
  notes?: string;
  isCustom?: boolean;
}

export interface SacrificialReleaseRegion {
  id: string;
  label?: string;
  xStart: number; // nm
  xEnd: number;   // nm
  yMin?: number;  // optional nm lower Z bound (for targeting one of multiple stacked layers)
  yMax?: number;  // optional nm upper Z bound
  paramBindings?: Record<string, string>;
}

export interface StripConfig {
  stripType: 'resist-strip' | 'metal-liftoff' | 'sacrificial-release';
  solvent: string;
  targetMaterialId?: string; // for sacrificial release
  releaseScope?: 'all' | 'regions'; // 'all' (default) or 'regions'
  releaseRegions?: SacrificialReleaseRegion[];
}

export interface CmpConfig {
  operation?: 'cmp' | 'grind' | 'polish';
  mode: 'polish-depth' | 'stop-on-layer' | 'target-height';
  depth?: number; // nm removed
  targetHeight?: number; // absolute height to level down to
  stopMaterialId?: string;
  dishing?: number; // 0 - 100 (%) concave feature-scale dishing inside softer inlaid features
  erosion?: number; // 0 - 100 (%) pattern-density-dependent erosion of surrounding field/stop layers
}

export interface AnnealStateTag {
  label: string; // e.g. 'Annealed', 'Densified', or custom label
  temperatureC?: number;
  durationMin?: number;
  ambient?: string;
  method?: 'furnace' | 'rta' | 'forming-gas' | 'laser';
  convertedFromMaterialId?: string;
  stepId?: string;
}

export interface AnnealConfig {
  mode: 'anneal' | 'diffusion' | 'reflow';
  method?: 'furnace' | 'rta' | 'forming-gas' | 'laser';
  temperatureC?: number; // °C (e.g. 950 for PSG reflow, 1050 for diffusion, 400 for forming gas anneal)
  durationMin?: number; // minutes (e.g. 30 min furnace, 0.5 min RTA)
  ambient?: string; // e.g. 'N₂', 'O₂ / N₂', 'Forming Gas (H₂/N₂)', 'Ar', 'Steam / H₂O'
  targetMaterialId?: string | 'all'; // Target layer for densification / diffusion / reflow
  // Thermal Anneal / Densification
  shrinkagePercent?: number; // 0 - 30 (%) vertical film densification / shrinkage
  annealTagLabel?: string; // Optional custom badge label (defaults to 'Densified' if shrinkage > 0, else 'Annealed')
  // Thermal Diffusion / Drive-In (3-part conversion) & Anneal whole-layer conversion
  diffusionDepth?: number; // nm (vertical junction / drive-in depth)
  lateralFactor?: number; // 0.3 - 1.2 (lateral-to-vertical diffusion ratio, default 0.8)
  dopantSourceMaterialId?: string | 'auto' | 'surface'; // Seed source: 'auto' (surface + existing result), 'surface' (exposed gas/ambient only), or solid source material ID (e.g. PSG, BSG, existing doped Si)
  resultingMaterialId?: string; // Material target layer converts into (anneal whole-layer swap or diffused region)
  dopantMaterialId?: string; // Legacy combined dopant/result material ID (kept for backward compatibility)
  maskedByOtherLayers?: boolean; // If true, non-target/mask layers block surface dopant entry (default true)
  // Thermal Reflow (PSG / BPSG / Photoresist / Polymer)
  reflowStrength?: number; // 0 - 100 (%) surface-tension smoothing / viscous flow extent
  reflowRadiusNm?: number; // nm Gaussian lateral smoothing length (sigma) for reflow
  conserveVolume?: boolean; // Preserve cross-sectional area/volume during reflow (default true)
}

export interface BondingConfig {
  sourceType: 'custom-substrate' | 'imported-flow' | 'project-substrate';
  bondingMethod: 'fusion' | 'anodic' | 'adhesive' | 'eutectic' | 'hybrid';
  incomingFace?: 'front' | 'back';
  mirrorHorizontal?: boolean;
  widthMismatchMode?: 'rescale' | 'crop-pad';
  widthAlignment?: 'left' | 'center' | 'right' | 'custom';
  widthOffsetNm?: number;
  widthPaddingMode?: 'empty' | 'extend-edges';
  customLayers?: SubstrateLayer[];
  importedFlow?: ProcessFlow;
  importedFlowTitle?: string;
  sourceSubstrateId?: string;
  sourceUpToStepId?: string; // undefined = final enabled step; '__substrate__' = initial substrate only
  interfaceLayer?: {
    enabled: boolean;
    materialId: string;
    thickness: number; // nm
  };
}

export interface DicingStreet {
  id: string;
  xCenter: number; // nm
  paramBindings?: Record<string, string>;
}

export interface DicingConfig {
  method: 'blade' | 'laser-ablation' | 'stealth' | 'plasma';
  cutMode: 'through-wafer' | 'partial-depth';
  kerfWidth: number; // nm
  cutDepth?: number; // nm (when cutMode === 'partial-depth')
  sidewallAngle?: number; // degrees (90 = vertical, <90 = V-taper)
  tapeOvercut?: number; // nm cut depth into carrier dicing tape on through-wafer cut
  streets: DicingStreet[];
}

export interface TapeFrameConfig {
  action: 'mount' | 'demount';
  tapeMaterialId: string;
  thickness: number; // nm
  conformality: 'flat' | 'conformal';
  showFrame: boolean;
}

export interface EdgeTrimConfig {
  method: 'blade' | 'grinding' | 'laser' | 'plasma';
  trimWidthMm: number; // Radial trim width measured inward from wafer edge apex (mm)
  depthMode: 'through-core' | 'partial-depth' | 'remove-top-layers';
  trimDepthUm?: number; // Vertical trim depth into wafer (µm) when depthMode === 'partial-depth'
  targetMaterialId?: string | 'all'; // Optional restriction to a specific material
  sidewallAngle?: number; // Trim step sidewall angle in degrees (90 = vertical, <90 = tapered)
  edgeFinish?: 'sharp' | 'chamfered' | 'rounded'; // Resulting corner profile after trim
  kerfTaperMm?: number; // Optional chamfer/taper width at the inner trim step wall (mm)
  includeUpperLayers?: boolean; // Remove upper/SOI substrate layers in trim zone (default true)
}

export interface MountedTapeFrame {
  side: 'front' | 'back';
  yBottom: number;
  yTop: number;
  materialId: string;
}

export interface ToolRecipe {
  toolId?: string;
  toolName: string;
  gases: string;
  power: string;
  pressure: string;
  temperature: string;
  duration: string;
  targetRate?: string;
  inspectionNotes?: string;
}

export interface ToolCapabilityLink {
  mechanism: ProcessStepType;
  /**
   * Supported sub-mechanisms for this mechanism (e.g. 'PECVD', 'rie', 'drie-bosch',
   * 'UV Contact (365nm)', 'fusion', 'blade'). Empty/omitted matches all sub-mechanisms.
   */
  subMechanisms?: string[];
}

export interface CleanroomTool {
  id: string;
  name: string;
  vendor?: string;
  category: string;
  bayLocation?: string;
  waferSize?: string;
  capabilities: ToolCapabilityLink[];
  defaultRecipe: Partial<ToolRecipe>;
  notes?: string;
  isCustom?: boolean;
}

export interface ProcessBlock {
  id: string;
  name: string; // e.g. "Module 1: Gate Dielectric & Poly Stack"
  description?: string;
  color?: string; // hex color for block visual distinction
  collapsed?: boolean;
  placeholderStepIndex?: number; // Timeline step position when block has 0 steps
}

export interface ProcessStepVariant {
  id: string;
  name: string;
  notes?: string;
  title: string;
  type: ProcessStepType;
  side?: ProcessSide;
  materialId?: string;
  thickness?: number; // in nm
  deposition?: DepositionConfig;
  lithography?: LithographyConfig;
  etch?: EtchConfig;
  strip?: StripConfig;
  cmp?: CmpConfig;
  anneal?: AnnealConfig;
  bonding?: BondingConfig;
  dicing?: DicingConfig;
  tapeFrame?: TapeFrameConfig;
  edgeTrim?: EdgeTrimConfig;
  toolRecipe?: ToolRecipe;
  paramBindings?: Record<string, string>;
}

export interface ProcessStep {
  id: string;
  title: string;
  type: ProcessStepType;
  side?: ProcessSide; // Defaults to 'front' when omitted
  enabled: boolean;
  notes?: string;
  bookmarked?: boolean;
  bookmarkLabel?: string;
  materialId?: string;
  thickness?: number; // in nm
  blockId?: string; // ID of the fabrication block this step belongs to
  
  // Specific configurations
  deposition?: DepositionConfig;
  lithography?: LithographyConfig;
  etch?: EtchConfig;
  strip?: StripConfig;
  cmp?: CmpConfig;
  anneal?: AnnealConfig;
  bonding?: BondingConfig;
  dicing?: DicingConfig;
  tapeFrame?: TapeFrameConfig;
  edgeTrim?: EdgeTrimConfig;
  toolRecipe?: ToolRecipe;
  paramBindings?: Record<string, string>;

  // Process step variants (alternative recipes/parameters for A/B exploration)
  variants?: ProcessStepVariant[];
  activeVariantId?: string;
  variantMaskEditMode?: 'branch' | 'shared'; // 'branch' = fork new mask on variant track edit (default); 'shared' = carry edit to all variants sharing the reticle
}

export interface SubstrateLayer {
  id: string;
  name?: string; // e.g. "Silicon Bulk", "Buried Oxide", "Device Layer"
  materialId: string;
  thickness: number; // in nm
  notes?: string; // Optional specifications or notes for this layer
  paramBindings?: Record<string, string>;
}

export interface GdsPoint {
  x: number; // nm
  y: number; // nm
}

export type GdsPatternType = PatternType | 'outline';

export interface GdsShape {
  id: string;
  type: 'rect' | 'polygon' | 'path' | 'circle';
  layer: number;
  datatype?: number;
  pattern?: GdsPatternType;
  // rect
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  // polygon & path
  points?: GdsPoint[];
  holes?: GdsPoint[][]; // interior cutouts for boolean XOR / merged polygons
  pathWidth?: number; // nm
  // circle
  cx?: number;
  cy?: number;
  radius?: number;
  paramBindings?: Record<string, string>;
}

export interface GdsLayerInfo {
  layer: number;
  datatype: number;
  name: string;
  color: string;
  visible: boolean;
  pattern?: GdsPatternType;
  assignedMaskId?: string;
}

export interface GdsSectionLine {
  id: string;
  label: string;
  x1: number; // nm (start X, kept synced with points[0].x)
  y1: number; // nm (start Y, kept synced with points[0].y)
  x2: number; // nm (end X, kept synced with points[last].x)
  y2: number; // nm (end Y, kept synced with points[last].y)
  points?: GdsPoint[]; // Optional multi-point polyline vertices (>= 2 points)
  color?: string;
  resizeWaferToCut?: boolean;
  paramBindings?: Record<string, string>;
}

export interface GdsConcatConfig {
  enabled: boolean;
  sectionIds: string[]; // Ordered list of section cut IDs to concatenate
  gapNm: number; // Separation space between adjacent cuts in nm
}

export interface GdsLayoutData {
  name?: string;
  layers: GdsLayerInfo[];
  shapes: GdsShape[];
  sectionLine?: GdsSectionLine; // Legacy single section line (kept synced to active cut)
  sectionLines?: GdsSectionLine[]; // Multiple section lines (A-A', B-B', C-C', ...)
  activeSectionId?: string;
  concat?: GdsConcatConfig;
}

export type ProcessSpecCategory =
  | 'film-thickness'
  | 'etch-depth'
  | 'critical-dimension'
  | 'overlay-alignment'
  | 'uniformity'
  | 'step-coverage'
  | 'selectivity'
  | 'surface-roughness'
  | 'stress-bow'
  | 'electrical'
  | 'inspection-metrology'
  | 'custom';

export interface ProcessSpecification {
  id: string;
  name: string;
  category: ProcessSpecCategory;
  customCategory?: string;
  target?: number;
  usl?: number; // Upper Spec Limit
  lsl?: number; // Lower Spec Limit
  unit: string;
  substrateId?: string; // Optional link to a specific substrate in multi-substrate projects (undefined = project-level)
  stepId?: string; // Optional link to a process step
  metrologyMethod?: string;
  notes?: string;
  enabled: boolean;
}

export type WaferEdgeBevelProfile = 'rounded' | 'chamfered' | 'square';

export interface WaferEdgeConfig {
  diameterMm?: number; // Wafer diameter: 100, 150, 200, 300 mm (default 200)
  waferThicknessUm?: number; // Explicit wafer core thickness in µm; undefined = auto from substrate core or SEMI default
  matchSubstrateThickness?: boolean; // When true, always sync wafer thickness with substrate core thickness; when false, use SEMI default or custom thickness
  coreLayerId?: string; // Explicit substrate layer ID treated as the wafer core; undefined = auto-detect
  bevelProfile?: WaferEdgeBevelProfile; // Wafer edge bevel shape (default 'rounded')
  bevelWidthMm?: number; // Bevel transition width from edge apex (default 0.45 mm)
  upperEdgeInsetMm?: number; // Starting upper/SOI substrate layer inset from edge apex (mm)
  upperEdgeTaperMm?: number; // Starting upper/SOI substrate layer edge taper width (mm)
  lowerEdgeInsetMm?: number; // Starting lower/backside substrate layer inset from edge apex (mm)
  lowerEdgeTaperMm?: number; // Starting lower/backside substrate layer edge taper width (mm)
  viewSpanMm?: number; // Simulated radial perimeter span in mm (default 5.5 mm)
}

export interface ProcessZScalingSettings {
  zScale?: number;
  zAspect1to1?: boolean;
  lockSharedYScale?: boolean;
  piecewiseMode?: 'linear' | 'auto' | 'custom';
  autoCompression?: number;
  customZConfig?: {
    breakpointsNm: number[];
    zoneGains: number[];
  };
}

export interface ProcessFlowVariant {
  id: string;
  name: string;
  description?: string;
  /** Maps branched ProcessStep.id -> selected ProcessStepVariant.id */
  stepVariantIds: Record<string, string>;
  color?: string;
}

export interface ProcessFlow {
  id: string;
  title: string;
  description: string;
  substrateWidth: number; // in nm (e.g. 10000 nm = 10 µm)
  substrateThickness?: number; // legacy fallback in nm
  substrateMaterialId?: string; // legacy fallback
  substrateLayers: SubstrateLayer[]; // multi-layer starting substrate
  steps: ProcessStep[];
  materials: Material[];
  masks?: PhotomaskLevel[]; // Central mask set library
  alignmentMarks?: GlobalAlignmentMark[]; // Global substrate alignment fiducial marks
  blocks?: ProcessBlock[]; // Fabrication blocks / modules hierarchy
  gdsLayout?: GdsLayoutData; // Optional 2D GDS-style layout & section cut line
  etchLibrary?: EtchRecipe[]; // Custom & saved etch rate recipes
  toolLibrary?: CleanroomTool[]; // Custom & saved cleanroom tools linked to mechanisms
  variables?: DesignVariable[]; // Parametric design variables
  paramBindings?: Record<string, string>; // Flow-level parameter bindings (e.g. substrateWidth)
  specifications?: ProcessSpecification[]; // Process control specs (Target, USL, LSL & category)
  substrateNotes?: string; // Optional specifications or notes for the starting substrate stack
  waferEdge?: WaferEdgeConfig; // Wafer edge condition & bevel simulation configuration
  zScaling?: ProcessZScalingSettings; // Saved Z-scaling, aspect, shared Y, and piecewise Z-map settings
  flowVariants?: ProcessFlowVariant[]; // Named process flow variants assigning specific combinations of step variants
  activeFlowVariantId?: string; // Currently activated ProcessFlowVariant id
  docExportSettings?: ProjectDocExportSettings; // Saved PPTX/PDF export studio configuration
  flowchartDisplaySettings?: ProjectFlowchartDisplaySettings; // Saved process flow chart modal display configuration
}

export interface ProjectFlowchartDisplaySettings {
  flowMode?: 'vertical' | 'horizontal' | 'snake-2' | 'snake-3';
  snakeCols?: number;
  viewScaleMode?: 'fit' | 'fit-width' | 'manual';
  manualScale?: number;
  theme?: 'dark' | 'paper';
  showParallelFlows?: boolean;
  flowVariantView?: string;
  showVariants?: boolean;
  showToolInfo?: boolean;
  includeSubstrateFrame?: boolean;
  milestonesOnly?: boolean;
  blockLastStepOnly?: boolean;
  includeBlockStepsDesc?: boolean;
  renderMode?: 'hatch' | 'solid';
  showOutlines?: boolean;
  chartSource?: 'slice' | 'bevel';
  showBevelWarnings?: boolean;
  fontScale?: number;
}

export interface ProjectDocExportSettings {
  template: {
    id: string;
    name: string;
    format: 'pptx' | 'pdf';
    graphicMode: 'png' | 'svg';
    pngScale: 2 | 3;
    theme: 'paper' | 'dark';
    accentColor: string;
    pageSize:
      | '16:9'
      | '4:3'
      | 'letter-landscape'
      | 'letter-portrait'
      | 'a4-landscape'
      | 'a4-portrait';
    headerText: string;
    footerText: string;
    logoDataUrl?: string;
    showPageNumbers: boolean;
    renderMode: 'hatch' | 'solid';
    showOutlines: boolean;
    showAxes: boolean;
    showLegend: boolean;
    sharedScale: boolean;
    zScaleMode: 'linear' | 'auto-piecewise' | 'custom-piecewise';
    includeCover: boolean;
    includeFlowchart?: boolean;
    flowchartMode?: 'vertical' | 'horizontal' | 'snake-2' | 'snake-3';
    flowchartCols?: number;
    flowchartGroupByBlock?: boolean;
    flowchartShowBlockSteps?: boolean;
    includeStepVariants?: boolean;
    includeSubstrate: boolean;
    includeSteps: boolean;
    includeParamsTable: boolean;
    includeSpecsTable: boolean;
    includeNotes: boolean;
    bookmarkedOnly: boolean;
    stepsPerPage: 1 | 2 | 4;
    fontScale?: number;
    layoutOverrides?: Record<string, { x: number; y: number; w: number; h: number }>;
  };
  selectedSubstrateIds?: string[];
  selectedFlowVariantIds?: string[];
  syncSameSlideType?: boolean;
}

export type SubstrateRole =
  | 'primary'
  | 'device'
  | 'handle'
  | 'cap'
  | 'carrier'
  | 'interposer';

export interface ProjectSubstrate {
  id: string;
  name: string;
  role?: SubstrateRole;
  color?: string;
  flow: ProcessFlow;
}

export interface ProcessProject {
  schemaVersion: 2;
  kind: 'microfab-project';
  id: string;
  title: string;
  description?: string;
  activeSubstrateId: string;
  substrates: ProjectSubstrate[];
  materials: Material[];
  etchLibrary?: EtchRecipe[];
  toolLibrary?: CleanroomTool[];
  variables?: DesignVariable[];
  specifications?: ProcessSpecification[]; // Project-level process control specs across all substrates
  flowVariants?: ProcessFlowVariant[]; // Project-level process flow variants spanning all substrates
  activeFlowVariantId?: string; // Currently activated project-level ProcessFlowVariant id
  docExportSettings?: ProjectDocExportSettings; // Saved PPTX/PDF export studio configuration for this project
  flowchartDisplaySettings?: ProjectFlowchartDisplaySettings; // Saved process flow chart modal display configuration for this project
}

export interface SimulationProjectContext {
  substratesById: Record<string, ProjectSubstrate>;
  activeSubstrateId?: string;
  visitingSubstrateIds?: string[];
}

/**
 * 2D Cross Section representation
 * Each vertical column at X coordinate contains an array of segments:
 * [yBottom, yTop, materialId, stepId]
 */
export interface MaterialSegment {
  yBottom: number; // nm
  yTop: number;    // nm
  materialId: string;
  stepId?: string;
  side?: 'front' | 'back';
  isOverhang?: boolean;
  originSubstrateId?: string;
  annealTag?: AnnealStateTag;
}

export interface ColumnProfile {
  x: number; // nm
  segments: MaterialSegment[];
}

export interface ScallopWall {
  stepId: string;
  targetSide: 'front' | 'back';
  wallSide: 'left' | 'right';
  colTop: number;
  colBot: number;
  xTop: number; // nm
  xBot: number; // nm
  yTop: number; // nm
  yBot: number; // nm
  scallopDepth: number; // nm
  scallopPitch: number; // nm
  scallopBottomDepth?: number; // nm (Knudsen F* radical attenuation at trench bottom)
  isReentrant?: boolean;
  isDepositionWall?: boolean;
  cornerRx?: number; // nm (outer rounded corner horizontal radius on conformal deposition walls)
  cornerBaseX?: number; // nm (underlying shoulder corner X coordinate)
  subColNotchWidth?: number; // nm (sub-column footing notch width when width < 0.6*dx)
  subColNotchHeight?: number; // nm
  subColNotchY?: number; // nm (Si/SiO2 interface elevation)
}

export interface CrossSectionMesh {
  width: number; // nm
  minY: number;  // nm
  maxY: number;  // nm
  columns: ColumnProfile[];
  stepSummaries: {
    stepId: string;
    stepIndex: number;
    title: string;
  }[];
  scallopWalls?: ScallopWall[];
  mountedFrames?: MountedTapeFrame[];
}

export interface RenderedPolygon {
  id: string;
  materialId: string;
  stepId?: string;
  points: { x: number; y: number }[];
  pathData: string;
  yMin: number;
  yMax: number;
  xMin: number;
  xMax: number;
  annealTag?: AnnealStateTag;
}
