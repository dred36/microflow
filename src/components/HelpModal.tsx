/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useEffect } from 'react';
import {
  X,
  HelpCircle,
  Search,
  Layers,
  ListOrdered,
  Sliders,
  Scan,
  Maximize2,
  Variable,
  FileInput,
  Download,
  Keyboard,
  Info,
  GitBranch,
} from 'lucide-react';

export type HelpTopicId =
  | 'overview'
  | 'timeline'
  | 'steps'
  | 'masks'
  | 'viewport'
  | 'variables'
  | 'import'
  | 'flowchart'
  | 'exports';

interface HelpEntry {
  title: string;
  where?: string;
  description: string;
}

interface HelpTopic {
  id: HelpTopicId;
  order: string;
  label: string;
  summary: string;
  entries: HelpEntry[];
  tips: string[];
}

const HELP_TOPICS: HelpTopic[] = [
  {
    id: 'overview',
    order: '01',
    label: 'Workspace Overview',
    summary:
      'MicroFlow CAD models wafer fabrication step-by-step from starting substrate layers through deposition, patterning, etching, bonding, and dicing—100% locally in your browser.',
    entries: [
      {
        title: 'Three-Column CAD Layout',
        where: 'Left · Center · Right',
        description:
          'Browse wafers, blocks, and steps in the Process Flow Timeline on the left; inspect the simulated wafer cross-section (plus the contextual photomask track on lithography steps) in the center viewport; and edit parameters for the selected substrate or step in the inspector on the right. On smaller screens, both sidebars become slide-over drawers controlled by the bottom navigation bar.',
      },
      {
        title: 'Step Playback & Transport',
        where: 'Bottom of Cross-Section Viewport',
        description:
          'Use Play/Pause, First, Previous, and Next controls—or click any step directly in the timeline—to animate fabrication progress at 0.5×, 1×, 1.5×, 2×, 3×, or 5× speed.',
      },
      {
        title: 'Base Unit Switching (nm / µm)',
        where: 'Top Toolbar',
        description:
          'Switch displayed film thicknesses, depths, and wafer dimensions between nanometers (nm) and micrometers (µm) at any time without losing precision.',
      },
      {
        title: 'Preferences, Theme & Full Screen',
        where: 'Top Toolbar → Settings · Full Screen',
        description:
          'Open Settings to configure workspace theme and display preferences (including default playback speed), or expand the workspace or cross-section viewport into Full Screen focus mode. Press Esc to exit.',
      },
    ],
    tips: [
      'Use the rename button next to the project or wafer name in the left Process Flow Timeline sidebar to rename it.',
      'Your active flow, unit preference, and custom libraries are saved automatically in browser localStorage.',
      'Top-bar actions are organized into File, Libraries, and Analysis menus alongside quick buttons for Masks, Presets, Save, and Flow Chart.',
    ],
  },
  {
    id: 'timeline',
    order: '02',
    label: 'Timeline, Blocks & Variants',
    summary:
      'Manage multiple wafers in one project, organize complex fabrication flows into reusable blocks, reorder steps individually or in bulk, bookmark milestones, and branch alternative step variants.',
    entries: [
      {
        title: 'Project & Multi-Wafer Switcher',
        where: 'Top of Left Timeline Sidebar',
        description:
          'Keep multiple starting wafers/processes inside one project—add, rename, switch, or remove substrates, and link any wafer into a Bonding step.',
      },
      {
        title: 'Process Modules (Blocks)',
        where: 'Timeline Sidebar → + Block',
        description:
          'Group related steps (e.g., Gate Stack, STI Isolation, Backside Via) into color-coded collapsible blocks. Drag blocks or steps to reorder the sequence.',
      },
      {
        title: 'Bulk Edit Mode',
        where: 'Process Traveller → Bulk Edit',
        description:
          'Select multiple steps at once to move them together, assign or unassign them to a block, or delete them cleanly.',
      },
      {
        title: 'Step Variants (A/B Branching)',
        where: 'Step Config → Variants · Analysis → Variant Manager',
        description:
          'Attach alternative parameter variants to any step (such as different etch chemistries, thicknesses, or forked photomask levels) and switch between them globally in the Variant Manager.',
      },
      {
        title: 'Bookmarks & Timeline Filter',
        where: 'Step Config → Bookmark · Traveller Search',
        description:
          'Mark key process milestones with a bookmark tag and filter the Process Traveller by keyword or bookmarked steps only.',
      },
    ],
    tips: [
      'Temporarily uncheck Enabled on any step to skip it in the simulation without deleting its recipe parameters.',
      'Duplicate any existing step from its card action menu to iterate quickly.',
      'Both the main Process Traveller and the Bevel Simulator timeline automatically scroll to keep the active step in view.',
    ],
  },
  {
    id: 'steps',
    order: '03',
    label: 'Substrate & Process Steps',
    summary:
      'Configure front-side and back-side wafer operations across eleven deterministic physical process models plus multi-layer starting substrates.',
    entries: [
      {
        title: 'Multi-Layer Starting Substrate',
        where: 'Top of Process Traveller → Substrate Stack',
        description:
          'Define wafer width and build multi-layer starting substrates such as SOI, oxidized Si, or metallized wafers. Multi-layer stacks mark the Bulk Handle core and Bottom Surface, and support expandable notes per layer as well as overall substrate notes.',
      },
      {
        title: 'Deposition (Conformal & Directional)',
        where: 'Add Step → Deposition',
        description:
          'Model conformal films (with bread-loafing controls), semi-conformal coatings (with step coverage), or directional line-of-sight PVD/sputter/evaporation depositions (with tilt angle).',
      },
      {
        title: 'Photolithography, EBR & Backside Rinse',
        where: 'Add Step → Lithography',
        description:
          'Coat positive or negative photoresist, choose Dark-Field or Light-Field reticles, optionally add a lift-off resist (LOR) underlayer with controlled undercut, and configure frontside Edge Bead Removal (EBR) width and independent Backside Rinse (BS Rinse).',
      },
      {
        title: 'Etching (RIE, Wet, Bosch DRIE, KOH)',
        where: 'Add Step → Etch',
        description:
          'Simulate anisotropic plasma RIE with tunable sidewall angle, isotropic wet undercutting, Bosch DRIE cyclic scalloping, or crystalline KOH 54.7° facets, with target material, etch-stop layer, or relative reference surface.',
      },
      {
        title: 'Strip, Sacrificial Release & Lift-Off',
        where: 'Add Step → Strip / Lift-off',
        description:
          'Strip photoresist cleanly, perform sacrificial release etching across the whole wafer or locally dragged release regions, or lift off over-coated films resting on resist/LOR.',
      },
      {
        title: 'CMP, Anneal, Bonding, Dicing, Tape & Edge Trim',
        where: 'Add Step → Advanced Steps',
        description:
          'Planarize topography via CMP/Grind/Polish, reflow/anneal layers, bond custom or other-flow wafers with X-alignment shift, dice along defined kerf streets, mount/UV-demount tape frames for double-sided processing, and perform wafer edge trimming.',
      },
      {
        title: 'Wafer Edge Simulator (Bevel View)',
        where: 'Analysis → Wafer Edge Simulator',
        description:
          'Inspect millimeter-scale wafer edge films, EBR, independent backside solvent rinse (BS Rinse), edge trimming, bonded stacks, and edge-risk diagnostics. When multiple wafers exist, use the top wafer/process switcher bar to jump between them quickly.',
      },
      {
        title: 'Process Properties Table',
        where: 'Analysis → Process Properties Table',
        description:
          'Review and edit steps in a wide spreadsheet table with operation-matched key parameters—including inline EBR, EBR width, and BS Rinse for lithography, plus Step Coverage, Tilt Angle, and Bread-loafing controls where applicable.',
      },
      {
        title: 'Process Specifications',
        where: 'Analysis → Process Specifications',
        description:
          'Track and verify target engineering specifications, stack/film targets, and process constraints across your fabrication flow.',
      },
    ],
    tips: [
      'Toggle Front / Back Side on any step to deposit, pattern, etch, or release from the wafer backside.',
      'For Sacrificial Release steps with Local Regions enabled, click Pick Release on the canvas toolbar and drag directly across the target region.',
    ],
  },
  {
    id: 'masks',
    order: '04',
    label: 'Masks, Aligned Stack & 2D GDS',
    summary:
      'Edit single aperture tracks inline, align every reticle layer vertically in one shared workspace, or slice 1D cross-sections from 2D GDSII layouts.',
    entries: [
      {
        title: 'Inline Aperture Track Editor',
        where: 'Above Cross-Section Canvas (Litho Step Active)',
        description:
          'Drag apertures to move, drag left/right edges to resize, click + Aperture or + Blocker to add openings, and switch Dark-Field vs Light-Field directly above the wafer.',
      },
      {
        title: 'Mask Levels Manager & Unassigned Reticles',
        where: 'Libraries → Mask Levels & 2D GDS · Masks Button',
        description:
          'Manage all Assigned and Unassigned photomask levels, generate periodic aperture arrays, inspect clear-area metrics, reassign or swap reticles between steps, and preview both the step and final cross-sections side-by-side.',
      },
      {
        title: 'Aligned Stack View',
        where: 'Mask Levels → Aligned Stack Tab',
        description:
          'View every photomask level stacked vertically over a shared X-axis ruler with a composite overlay strip, live alignment guidelines, and a hover crosshair. Quickly edit aperture width, duplicate shapes, or toggle the inline Array generator with live dashed ghost previews on the selected track.',
      },
      {
        title: '2D GDS Layout & Cutline Slicing',
        where: 'Mask Levels → 2D GDS Tab',
        description:
          'Load local .gds / .gds2 files (parsed strictly in browser memory) or draw 2D polygons, choose target GDS layer/datatype pairs, and drag the A–A′ cross-section cutline to project 2D features onto the 1D mask track.',
      },
    ],
    tips: [
      'On 1D aperture tracks, ← / → nudges selected apertures by a fine step and Shift + ← / → nudges by a coarse step. Drag empty track space to marquee-select, or Shift / Ctrl / Cmd + Click to multi-select.',
      'Use Ctrl/Cmd + Z and Ctrl/Cmd + Y (or Ctrl/Cmd + Shift + Z) to undo or redo aperture track and 2D GDS edits.',
      'In the 2D GDS tab, use ← / → / ↑ / ↓ to move selected shapes, Del / Backspace to delete them, Ctrl/Cmd + A to select visible shapes, and F to zoom-fit.',
    ],
  },
  {
    id: 'viewport',
    order: '05',
    label: 'Cross-Section Viewport',
    summary:
      'Inspect nanoscale thin films alongside multi-micron substrates using Z-exaggeration, piecewise compression, calipers, stack probes, and ghost overlays.',
    entries: [
      {
        title: 'Pan, Zoom, Fit & Region Zoom',
        where: 'Canvas Scroll / Drag · Zoom Controls (+ / - / F)',
        description:
          'Scroll to zoom toward the cursor, drag to pan, press F to fit the wafer to the viewport, or activate Region Zoom to draw a marquee box to zoom in (hold Ctrl while dragging to zoom out).',
      },
      {
        title: 'Z-Scale & Piecewise Z-Axis Scaling',
        where: 'Viewport Toolbar → Z-Scale · Lin / Auto / Cust',
        description:
          'Exaggerate vertical scale (1.0×, 1.5×, 2.0×, 3.5×, 5.0×, or true 1:1 aspect) to inspect thin films, or switch Piecewise Z-Axis Scaling between Linear (Lin), Automatic (Auto), and Custom (Cust) bands to compress thick substrate depths while keeping surface device layers expanded.',
      },
      {
        title: 'Measurement Caliper Tool',
        where: 'Viewport Toolbar → Measure',
        description:
          'Click two points on the cross-section to measure ΔX, ΔZ, and Euclidean distance. Use Snap to lock onto polygon vertices/edges and Ortho (or Shift) for horizontal/vertical locking.',
      },
      {
        title: 'Stack Thickness Probe',
        where: 'Viewport Toolbar → Stack',
        description:
          'Click anywhere across the wafer to pin vertical stack probes showing exact layer-by-layer materials and thicknesses at multiple X positions.',
      },
      {
        title: 'Final Step Inset',
        where: 'Viewport Toolbar → Inset',
        description:
          'Pin the Final (or another selected) step in a corner preview window so you can compare the active step against the end state of the flow. During Sacrificial Release picking, pre-release ghost pockets also appear directly on the canvas so you can click or drag regions to keep unetched.',
      },
    ],
    tips: [
      'Lock the shared Y scale across steps when stepping through playback so the wafer does not jump vertically as layers grow or etch away.',
      'Switch between Hatch (standard engineering material patterns) and Solid fill, or toggle outlines and axis labels cleanly for screenshots.',
    ],
  },
  {
    id: 'variables',
    order: '06',
    label: 'Parametric Design Variables',
    summary:
      'Define reusable dimensional variables and bind film thicknesses, etch depths, and mask aperture coordinates so geometry updates everywhere in one edit.',
    entries: [
      {
        title: 'Creating & Editing Variables',
        where: 'Libraries → Design Variables',
        description:
          'Add named variables in nm, µm, deg, sec, or scalar units (or start from built-in variable presets) with live sliders and usage tracking across the flow.',
      },
      {
        title: 'Binding Step & Mask Dimensions',
        where: 'Bind Icons Next to Inputs',
        description:
          'Bind substrate layer thicknesses, deposition thicknesses, etch depths, sacrificial release windows, and mask aperture xStart / xEnd / width directly to variables or expressions.',
      },
    ],
    tips: [
      'Updating a variable value immediately recalculates every bound step, mask level, and cross-section in real time.',
      'Renaming a variable automatically updates every binding expression referencing it across steps and masks.',
    ],
  },
  {
    id: 'import',
    order: '07',
    label: 'Importing Flows & Presets',
    summary:
      'Load complete starter presets or selectively preview and merge steps and photomasks from another MicroFlow recipe without overwriting your current wafer.',
    entries: [
      {
        title: 'Process Presets vs. Import Flow',
        where: 'File → Process Presets... · Import Steps / Masks...',
        description:
          'Process Presets replaces the active workspace with one of six complete reference flows (CMOS Poly-Si Gate, Ti/Au Lift-Off, MEMS Cantilever, SOI Photonic Waveguide, DRIE TSV, or MEMS Pressure Diaphragm with backside KOH). Import Steps / Masks inspects another .json recipe or template and merges only what you select into your current flow.',
      },
      {
        title: 'Semiconductor Preset Library',
        where: 'Libraries → Semiconductor Preset Library · Presets Button',
        description:
          'Browse, search, and preview standard Unit Modules, Full Flows, and starting Substrates in one modal. In the Substrates tab, inspect a scaled top-to-bottom stack preview and click Apply Substrate Stack to swap your starting wafer while keeping all process steps.',
      },
      {
        title: 'Pre-Import Analysis & Live Preview',
        where: 'Import Flow Modal → Right Pane',
        description:
          'Before importing, inspect what the incoming flow does—its starting substrate, operation counts, materials, masks, step-by-step simulated cross-sections, and the Projected Merge Result inside your active wafer.',
      },
      {
        title: 'Steps + Masks, Steps Only, or Masks Only',
        where: 'Import Flow Modal → Top Mode Switch',
        description:
          'Import checked steps together with their masks (either Linked to steps or Kept Unassigned), import Steps Only with blank lithography tracks, or choose Masks Only to add unassigned reticles without adding steps.',
      },
      {
        title: 'Process Block & Wafer Width Handling',
        where: 'Import Flow Modal → Merge Options',
        description:
          'Imported steps preserve their source process blocks by default (Keep Assigned), or you can group them into a Single Block or import with No Blocks. If wafer widths differ, choose Scale Proportionally or Keep Dimensions.',
      },
    ],
    tips: [
      'Click any step row in the Import Flow checklist to immediately simulate its cross-section in the preview pane.',
      'Inside Mask Levels Manager, click Import at the bottom of the reticle sidebar to open the importer directly in Masks Only mode.',
    ],
  },
  {
    id: 'flowchart',
    order: '08',
    label: 'Process Flow Chart',
    summary:
      'Generate publication-ready multi-step fabrication diagrams showing either wafer slice cross-sections or bevel simulator results across parallel substrates and process variants.',
    entries: [
      {
        title: 'Layout Modes',
        where: 'Flow Chart Toolbar → Vertical · Horizontal · 2-Col · 3-Col',
        description:
          'Switch between top-to-bottom (Vertical), left-to-right pipeline (Horizontal), and compact 2-column or 3-column serpentine layouts to fit slides, papers, or wide screens.',
      },
      {
        title: 'Parallel Substrates, Bonding & Variants',
        where: 'Flow Chart Toolbar → Parallel Flows · Variants',
        description:
          'View multiple wafers side-by-side in parallel swimlanes connected by wafer-bonding links, or quickly switch between substrates when parallel view is off. Use Variants to preview saved flow variants, compare branches in parallel, or apply a variant to your active project.',
      },
      {
        title: 'Step Filters & Block Grouping',
        where: 'Flow Chart Toolbar → Start (a) · By Block · Block Steps · Milestones',
        description:
          'Show or hide the starting substrate card, filter to bookmarked Milestones, or activate By Block to collapse each process block into its final cross-section titled by block name. Enable Block Steps alongside By Block to list descriptions of every step inside the block card.',
      },
      {
        title: 'Slice vs. Bevel Mode & Risk Warnings',
        where: 'Flow Chart Toolbar → Slice · Bevel · Warnings',
        description:
          'Toggle between standard wafer Slice cross-sections and Wafer Edge & Bevel Simulator results for every card. In Bevel mode, each card displays a NOMINAL, CAUTION, or CRITICAL risk badge with warning count. Turn on Warnings to expand cards with warning titles and full details (nominal cards show a clear status message). When By Block is active, Bevel risk badges and warnings aggregate across all enabled steps inside the block and tag affected steps (e.g., [S2,4]).',
      },
      {
        title: 'Card Click Navigation',
        where: 'Click Any Step or Block Card',
        description:
          'In Slice mode, clicking a card selects that wafer and step in the main cross-section viewport and closes the chart. In Bevel mode, clicking a card jumps straight into the Wafer Edge Simulator at that wafer and step.',
      },
      {
        title: 'Appearance, Z-Scaling & Exports',
        where: 'Flow Chart Toolbar → Appearance · Z-Scale · Export',
        description:
          'Switch between Light Paper (publications/slides) and Dark Cleanroom backgrounds, toggle hatching, outlines, and recipe subtitles, and configure per-substrate Z-Scale (including 1:1 aspect), Shared Y vs. Per-Step Fit, and Piecewise Z-Axis Scaling. Export the finished figure with Copy, SVG, or PNG.',
      },
    ],
    tips: [
      'Use Light Paper mode with clean hatching or solid fills before exporting SVG or PNG for papers and presentations.',
      'When inspecting multi-wafer projects, use the target substrate selector next to Z-Scale to tune vertical exaggeration independently for each lane.',
    ],
  },
  {
    id: 'exports',
    order: '09',
    label: 'Libraries, SOP & Exports',
    summary:
      'Customize material optics and etch rates, generate fabrication run sheets and batch figures, and export vector/raster graphics or machine-readable recipes.',
    entries: [
      {
        title: 'Materials & Etch Rate Libraries',
        where: 'Libraries → Materials Library · Etch Rate Library',
        description:
          'Add custom materials with hatch patterns and colors, and define tool etch chemistries with per-material etch rates to calculate selectivity ratios and process durations automatically.',
      },
      {
        title: 'Cleanroom Tool Library',
        where: 'Libraries → Cleanroom Tool Library',
        description:
          'Maintain reusable cleanroom equipment definitions and standard recipe baselines that can be linked across fabrication steps and surfaced in your Run Sheet SOP.',
      },
      {
        title: 'Run Sheet SOP & CSV Export',
        where: 'Analysis → Run Sheet SOP · File → Export Flow CSV',
        description:
          'Generate printable Standard Operating Procedure run sheets containing tool recipes, temperatures, gases, pressures, and inspection notes, or export structured CSVs for Excel/PLM/MES.',
      },
      {
        title: 'Batch Step Export (SVG / PNG)',
        where: 'File → Batch Export (SVG / PNG)',
        description:
          'Export every step cross-section as individual SVG or PNG images for reports, slide decks, and archival documentation.',
      },
      {
        title: 'Save, Save As & Load Process (with Preview)',
        where: 'File → Load Process (.json)... · Save · Save As...',
        description:
          'Save your complete process flow directly as a .json file, use Save As to customize filename, destination, or 2D GDS inclusion, and preview any saved .json process before loading it into the workspace.',
      },
    ],
    tips: [
      'For clean academic figures, toggle off axis labels or switch to Solid fill in the Cross-Section Viewport before clicking SVG or Batch Export.',
    ],
  },
];

const SHORTCUTS: { keys: string; action: string }[] = [
  { keys: 'Scroll / Drag', action: 'Zoom & pan cross-section canvas' },
  { keys: '+ / - / F', action: 'Zoom in, zoom out, or fit wafer to viewport' },
  { keys: 'Ctrl + Drag (Zoom)', action: 'Zoom out with Region Zoom tool' },
  { keys: 'Shift (Measure)', action: 'Lock caliper angle (when Ortho is on)' },
  { keys: '← / →', action: 'Nudge selected 1D mask aperture' },
  { keys: 'Shift + ← / →', action: 'Coarse nudge 1D mask aperture' },
  { keys: 'Ctrl/Cmd + Z / Y', action: 'Undo / Redo process step, mask, or 2D GDS edit' },
  { keys: 'Arrows / Del (GDS)', action: 'Nudge or delete selected 2D GDS shapes' },
  { keys: 'Ctrl/Cmd + A / F (GDS)', action: 'Select visible / Zoom-fit 2D GDS' },
  { keys: 'Esc', action: 'Clear selection, exit Full Screen, or close dialog' },
];

interface HelpModalProps {
  initialTopic?: HelpTopicId;
  onClose: () => void;
  onOpenAbout?: () => void;
}

export const HelpModal: React.FC<HelpModalProps> = ({
  initialTopic = 'overview',
  onClose,
  onOpenAbout,
}) => {
  const [activeTopicId, setActiveTopicId] = useState<HelpTopicId>(initialTopic);
  const [searchQuery, setSearchQuery] = useState<string>('');

  useEffect(() => {
    setActiveTopicId(initialTopic);
  }, [initialTopic]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const trimmedQuery = searchQuery.trim().toLowerCase();

  const searchResults = useMemo(() => {
    if (!trimmedQuery) return null;
    const matches: {
      topic: HelpTopic;
      matchingEntries: HelpEntry[];
      matchingTips: string[];
    }[] = [];

    for (const topic of HELP_TOPICS) {
      const topicMatch =
        topic.label.toLowerCase().includes(trimmedQuery) ||
        topic.summary.toLowerCase().includes(trimmedQuery);
      const matchingEntries = topic.entries.filter(
        (e) =>
          topicMatch ||
          e.title.toLowerCase().includes(trimmedQuery) ||
          e.description.toLowerCase().includes(trimmedQuery) ||
          (e.where && e.where.toLowerCase().includes(trimmedQuery))
      );
      const matchingTips = topic.tips.filter(
        (t) => topicMatch || t.toLowerCase().includes(trimmedQuery)
      );
      if (matchingEntries.length > 0 || matchingTips.length > 0 || topicMatch) {
        matches.push({
          topic,
          matchingEntries:
            matchingEntries.length > 0 ? matchingEntries : topic.entries,
          matchingTips,
        });
      }
    }
    return matches;
  }, [trimmedQuery]);

  const activeTopic = useMemo(
    () => HELP_TOPICS.find((t) => t.id === activeTopicId) || HELP_TOPICS[0],
    [activeTopicId]
  );

  const getTopicIcon = (id: HelpTopicId) => {
    switch (id) {
      case 'overview':
        return <Layers className="w-3.5 h-3.5 shrink-0" />;
      case 'timeline':
        return <ListOrdered className="w-3.5 h-3.5 shrink-0" />;
      case 'steps':
        return <Sliders className="w-3.5 h-3.5 shrink-0" />;
      case 'masks':
        return <Scan className="w-3.5 h-3.5 shrink-0" />;
      case 'viewport':
        return <Maximize2 className="w-3.5 h-3.5 shrink-0" />;
      case 'variables':
        return <Variable className="w-3.5 h-3.5 shrink-0" />;
      case 'import':
        return <FileInput className="w-3.5 h-3.5 shrink-0" />;
      case 'flowchart':
        return <GitBranch className="w-3.5 h-3.5 shrink-0" />;
      case 'exports':
        return <Download className="w-3.5 h-3.5 shrink-0" />;
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-0 sm:p-4 bg-slate-950/80 backdrop-blur-md">
      <div className="relative flex flex-col w-full max-w-5xl h-[100dvh] sm:h-[88vh] sm:max-h-[780px] bg-slate-950 border-0 sm:border sm:border-slate-800 rounded-none sm:rounded-2xl shadow-2xl overflow-hidden text-slate-100 animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="px-4 py-3 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-sky-600/20 border border-sky-500/40 flex items-center justify-center text-sky-400 shrink-0">
              <HelpCircle className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-50 tracking-tight truncate">
                MicroFlow CAD User Guide
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                Feature reference, workflow guide &amp; keyboard shortcuts
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end min-w-[220px]">
            <div className="relative flex-1 sm:w-64 max-w-xs">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search tools, etch, GDS, import..."
                className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-sky-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200"
                  aria-label="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-50 hover:bg-slate-800 transition-colors shrink-0"
              aria-label="Close help guide"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Mobile Topic Strip */}
        {!trimmedQuery && (
          <div className="md:hidden px-3 py-2 bg-slate-900/70 border-b border-slate-800 flex items-center gap-1.5 overflow-x-auto shrink-0">
            {HELP_TOPICS.map((topic) => (
              <button
                key={topic.id}
                type="button"
                onClick={() => setActiveTopicId(topic.id)}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium whitespace-nowrap transition-colors shrink-0 ${
                  activeTopicId === topic.id
                    ? 'bg-sky-600 text-white'
                    : 'bg-slate-950 text-slate-400 hover:text-slate-200 border border-slate-800'
                }`}
              >
                {getTopicIcon(topic.id)}
                <span>{topic.label}</span>
              </button>
            ))}
          </div>
        )}

        {/* Main Two-Column Guide Body */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Desktop Topic Sidebar */}
          <aside className="hidden md:flex flex-col w-60 lg:w-64 border-r border-slate-800 bg-slate-900/50 p-2.5 space-y-1 overflow-y-auto shrink-0">
            {HELP_TOPICS.map((topic) => {
              const isActive = !trimmedQuery && activeTopicId === topic.id;
              return (
                <button
                  key={topic.id}
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setActiveTopicId(topic.id);
                  }}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-xs transition-colors ${
                    isActive
                      ? 'bg-sky-600/20 text-sky-200 border border-sky-500/40 font-semibold'
                      : 'text-slate-300 hover:bg-slate-800/70 hover:text-slate-50 border border-transparent'
                  }`}
                >
                  <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                    {topic.order}
                  </span>
                  <span className={isActive ? 'text-sky-400' : 'text-slate-400'}>
                    {getTopicIcon(topic.id)}
                  </span>
                  <span className="truncate">{topic.label}</span>
                </button>
              );
            })}

            {/* Compact Shortcuts Quick Card */}
            <div className="pt-3 mt-3 border-t border-slate-800 px-1.5 space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-300">
                <Keyboard className="w-3.5 h-3.5 text-sky-400" />
                <span>Quick Shortcuts</span>
              </div>
              <div className="space-y-1.5 text-[10.5px]">
                {SHORTCUTS.map((sc) => (
                  <div key={sc.keys} className="space-y-0.5">
                    <kbd className="inline-block font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-sky-300">
                      {sc.keys}
                    </kbd>
                    <div className="text-slate-400 leading-snug">{sc.action}</div>
                  </div>
                ))}
              </div>
            </div>
          </aside>

          {/* Content Reading Pane */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
            {searchResults ? (
              <div className="space-y-5">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
                  <h3 className="text-sm font-bold text-slate-50">
                    Search results for &ldquo;{searchQuery.trim()}&rdquo;
                  </h3>
                  <span className="text-xs font-mono tabular-nums text-slate-400">
                    {searchResults.length} topic{searchResults.length === 1 ? '' : 's'}
                  </span>
                </div>

                {searchResults.length === 0 ? (
                  <div className="p-6 rounded-xl border border-dashed border-slate-800 text-center space-y-2">
                    <p className="text-sm text-slate-300">No help entries matched your query.</p>
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="text-xs text-sky-400 hover:text-sky-300 hover:underline"
                    >
                      Clear filter and browse all topics
                    </button>
                  </div>
                ) : (
                  searchResults.map(({ topic, matchingEntries, matchingTips }) => (
                    <div key={topic.id} className="space-y-2.5 pb-4 border-b border-slate-800/80 last:border-b-0">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-xs font-bold text-sky-300">
                          {topic.order}. {topic.label}
                        </h4>
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery('');
                            setActiveTopicId(topic.id);
                          }}
                          className="text-[11px] text-slate-400 hover:text-sky-300 hover:underline"
                        >
                          Open full topic
                        </button>
                      </div>

                      <div className="space-y-2">
                        {matchingEntries.map((entry) => (
                          <div
                            key={entry.title}
                            className="p-3 rounded-xl bg-slate-900/60 border border-slate-800 space-y-1"
                          >
                            <div className="flex flex-wrap items-baseline justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-50">
                                {entry.title}
                              </span>
                              {entry.where && (
                                <span className="text-[10.5px] font-mono text-slate-400">
                                  {entry.where}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-300 leading-relaxed">
                              {entry.description}
                            </p>
                          </div>
                        ))}
                      </div>

                      {matchingTips.length > 0 && (
                        <ul className="space-y-1 pl-4 list-disc text-[11.5px] text-slate-400">
                          {matchingTips.map((tip) => (
                            <li key={tip}>{tip}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))
                )}
              </div>
            ) : (
              <div className="space-y-6">
                {/* Topic Heading */}
                <div className="space-y-1.5 border-b border-slate-800 pb-4">
                  <div className="text-[11px] font-mono text-sky-400 tabular-nums">
                    Topic {activeTopic.order} of {String(HELP_TOPICS.length).padStart(2, '0')}
                  </div>
                  <h3 className="text-base sm:text-lg font-bold text-slate-50 tracking-tight">
                    {activeTopic.label}
                  </h3>
                  <p className="text-xs sm:text-[13px] text-slate-300 leading-relaxed max-w-3xl">
                    {activeTopic.summary}
                  </p>
                </div>

                {/* Entries */}
                <div className="space-y-3">
                  <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                    Capabilities &amp; Controls
                  </h4>
                  <div className="grid grid-cols-1 gap-2.5">
                    {activeTopic.entries.map((entry) => (
                      <div
                        key={entry.title}
                        className="p-3.5 rounded-xl bg-slate-900/55 border border-slate-800 space-y-1"
                      >
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="text-xs sm:text-[13px] font-semibold text-slate-100">
                            {entry.title}
                          </span>
                          {entry.where && (
                            <span className="text-[11px] font-mono text-sky-300/90">
                              {entry.where}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          {entry.description}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Practical Tips */}
                {activeTopic.tips.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-slate-800/80">
                    <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                      Workflow Tips
                    </h4>
                    <ul className="space-y-1.5 pl-4 list-disc text-xs text-slate-300 leading-relaxed">
                      {activeTopic.tips.map((tip) => (
                        <li key={tip}>{tip}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Mobile Shortcuts Section (since desktop shows in sidebar) */}
                <div className="md:hidden pt-3 border-t border-slate-800 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                    <Keyboard className="w-3.5 h-3.5 text-sky-400" />
                    <span>Keyboard &amp; Mouse Shortcuts</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                    {SHORTCUTS.map((sc) => (
                      <div
                        key={sc.keys}
                        className="p-2 rounded-lg bg-slate-900/60 border border-slate-800 flex items-center justify-between gap-2"
                      >
                        <span className="text-slate-300">{sc.action}</span>
                        <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700 text-sky-300 shrink-0">
                          {sc.keys}
                        </kbd>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 bg-slate-900 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
          <div className="text-[11px] text-slate-400">
            All cross-section physics, mask alignments, and GDSII parsing run deterministically in your browser.
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onOpenAbout && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAbout();
                }}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-slate-50 text-xs font-medium transition-colors"
              >
                <Info className="w-3.5 h-3.5 text-sky-400" />
                <span>About &amp; Privacy</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold transition-colors"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
