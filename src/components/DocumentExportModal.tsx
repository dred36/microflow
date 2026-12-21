/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  FileDown,
  FileText,
  Presentation,
  ChevronLeft,
  ChevronRight,
  Save,
  Trash2,
  Upload,
  Check,
  AlertCircle,
  Loader2,
  Image as ImageIcon,
  Shapes,
  Palette,
  LayoutTemplate,
  ListChecks,
  Layers,
  Move,
  RotateCcw,
  GitBranch,
  GitMerge,
} from 'lucide-react';
import {
  ProcessFlow,
  ProcessProject,
  ProcessSpecification,
  ProjectDocExportSettings,
  SimulationProjectContext,
} from '../types/microfab';
import { ThicknessUnit } from '../lib/units';
import { CustomZZonesConfig } from '../lib/piecewiseZScale';
import { computeFixedLegendRows, renderBatchStepSvg } from '../lib/batchExportUtils';
import { renderFlowchartSvg } from '../lib/flowchartExportRenderer';
import {
  buildSimulationProjectContext,
  getSubstrateRoleLabel,
  wrapFlowAsProject,
} from '../lib/projectUtils';
import {
  doesProjectMatchFlowVariant,
  getEffectiveProjectFlowVariants,
} from '../lib/variantUtils';
import {
  BUILTIN_DOC_TEMPLATES,
  DEFAULT_DOC_TEMPLATE,
  DocExportFormat,
  DocExportProgress,
  DocGraphicMode,
  DocPage,
  DocPageSize,
  DocRect,
  DocStepsPerPage,
  DocTemplateConfig,
  buildFlowchartExportOptions,
  exportDocumentPdf,
  exportDocumentPptx,
  buildDocumentPages,
  getGridRects,
  getPageDimensionsInches,
  loadSavedDocTemplates,
  resolveDocElementRect,
  saveDocTemplates,
} from '../lib/documentExportUtils';

interface DocumentExportModalProps {
  flow: ProcessFlow;
  project?: ProcessProject;
  activeSubstrateId?: string;
  thicknessUnit: ThicknessUnit;
  projectContext?: SimulationProjectContext;
  specifications?: ProcessSpecification[];
  customZConfig?: CustomZZonesConfig;
  onSaveDocExportSettings?: (settings: ProjectDocExportSettings) => void;
  onClose: () => void;
}

const ACCENT_SWATCHES = ['#0284c7', '#2563eb', '#0d9488', '#059669', '#7c3aed', '#e11d48', '#d97706', '#334155'];

const PAGE_SIZE_OPTIONS: Array<{ value: DocPageSize; label: string }> = [
  { value: '16:9', label: 'Widescreen 16:9 (Slide)' },
  { value: '4:3', label: 'Standard 4:3 (Slide)' },
  { value: 'letter-landscape', label: 'US Letter Landscape' },
  { value: 'letter-portrait', label: 'US Letter Portrait' },
  { value: 'a4-landscape', label: 'A4 Landscape' },
  { value: 'a4-portrait', label: 'A4 Portrait' },
];

export const DocumentExportModal: React.FC<DocumentExportModalProps> = ({
  flow,
  project,
  activeSubstrateId,
  thicknessUnit,
  projectContext,
  specifications,
  customZConfig,
  onSaveDocExportSettings,
  onClose,
}) => {
  const initialSavedConfig = project?.docExportSettings;
  const [savedTemplates, setSavedTemplates] = useState<DocTemplateConfig[]>(() => loadSavedDocTemplates());
  const [template, setTemplate] = useState<DocTemplateConfig>(() => {
    const savedTpl = initialSavedConfig?.template;
    if (!savedTpl) return { ...DEFAULT_DOC_TEMPLATE };
    return {
      ...DEFAULT_DOC_TEMPLATE,
      ...savedTpl,
      layoutOverrides: savedTpl.layoutOverrides
        ? { ...savedTpl.layoutOverrides }
        : undefined,
    };
  });
  const [newTemplateName, setNewTemplateName] = useState('');
  const [showSaveTemplateInput, setShowSaveTemplateInput] = useState(false);
  const [templateSavedToast, setTemplateSavedToast] = useState<string | null>(null);

  const effectiveProject = useMemo<ProcessProject>(() => {
    if (!project || project.substrates.length === 0) {
      return wrapFlowAsProject(flow);
    }
    const targetActId = activeSubstrateId || project.activeSubstrateId;
    return {
      ...project,
      substrates: project.substrates.map((s) =>
        s.id === targetActId ? { ...s, flow } : s
      ),
    };
  }, [project, flow, activeSubstrateId]);

  const effectiveProjectContext = useMemo<SimulationProjectContext>(
    () => projectContext || buildSimulationProjectContext(effectiveProject),
    [projectContext, effectiveProject]
  );

  const [selectedSubstrateIds, setSelectedSubstrateIds] = useState<string[]>(() => {
    const allIds = effectiveProject.substrates.map((s) => s.id);
    const savedIds = initialSavedConfig?.selectedSubstrateIds;
    if (Array.isArray(savedIds) && savedIds.length > 0) {
      const validSet = new Set(allIds);
      const kept = savedIds.filter((id) => validSet.has(id));
      if (kept.length > 0) return kept;
    }
    return allIds;
  });

  useEffect(() => {
    const validIds = new Set(effectiveProject.substrates.map((s) => s.id));
    setSelectedSubstrateIds((prev) => {
      const kept = prev.filter((id) => validIds.has(id));
      if (kept.length > 0) return kept;
      return effectiveProject.substrates.map((s) => s.id);
    });
  }, [effectiveProject.substrates]);

  const selectedSubstrates = useMemo(() => {
    const picked = effectiveProject.substrates.filter((s) =>
      selectedSubstrateIds.includes(s.id)
    );
    if (picked.length > 0) return picked;
    const actId = activeSubstrateId || effectiveProject.activeSubstrateId;
    const fallback =
      effectiveProject.substrates.find((s) => s.id === actId) ||
      effectiveProject.substrates[0];
    return fallback ? [fallback] : [];
  }, [effectiveProject, selectedSubstrateIds, activeSubstrateId]);

  const flowVariants = useMemo(
    () => getEffectiveProjectFlowVariants(effectiveProject),
    [effectiveProject]
  );

  const hasStepVariants = useMemo(
    () =>
      effectiveProject.substrates.some((s) =>
        s.flow.steps.some((st) => st.enabled && (st.variants?.length || 0) > 1)
      ),
    [effectiveProject]
  );

  const liveFlowVariantId = useMemo(() => {
    if (flowVariants.length === 0) return null;
    if (effectiveProject.activeFlowVariantId) {
      const active = flowVariants.find((fv) => fv.id === effectiveProject.activeFlowVariantId);
      if (active && doesProjectMatchFlowVariant(effectiveProject, active)) {
        return active.id;
      }
    }
    const matching = flowVariants.find((fv) => doesProjectMatchFlowVariant(effectiveProject, fv));
    return matching?.id || null;
  }, [effectiveProject, flowVariants]);

  const [selectedFlowVariantIds, setSelectedFlowVariantIds] = useState<string[]>(() => {
    const initVariants = getEffectiveProjectFlowVariants(effectiveProject);
    if (initVariants.length === 0) return [];
    const savedIds = initialSavedConfig?.selectedFlowVariantIds;
    if (Array.isArray(savedIds) && savedIds.length > 0) {
      const validSet = new Set(initVariants.map((fv) => fv.id));
      const kept = savedIds.filter((id) => validSet.has(id));
      if (kept.length > 0) return kept;
    }
    const activeMatch = initVariants.find(
      (fv) =>
        fv.id === effectiveProject.activeFlowVariantId &&
        doesProjectMatchFlowVariant(effectiveProject, fv)
    );
    if (activeMatch) return [activeMatch.id];
    const anyMatch = initVariants.find((fv) => doesProjectMatchFlowVariant(effectiveProject, fv));
    return [anyMatch?.id || initVariants[0].id];
  });

  useEffect(() => {
    if (flowVariants.length === 0) {
      setSelectedFlowVariantIds((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const validIds = new Set(flowVariants.map((fv) => fv.id));
    setSelectedFlowVariantIds((prev) => {
      const kept = prev.filter((id) => validIds.has(id));
      if (kept.length > 0) return kept;
      return [liveFlowVariantId || effectiveProject.activeFlowVariantId || flowVariants[0].id].filter((id) =>
        validIds.has(id)
      );
    });
  }, [flowVariants, liveFlowVariantId, effectiveProject.activeFlowVariantId]);

  const selectedFlowVariants = useMemo(
    () => flowVariants.filter((fv) => selectedFlowVariantIds.includes(fv.id)),
    [flowVariants, selectedFlowVariantIds]
  );

  const documentTitle = useMemo(
    () =>
      selectedSubstrates.length > 1
        ? effectiveProject.title || flow.title
        : selectedSubstrates[0]?.flow.title || flow.title,
    [selectedSubstrates, effectiveProject.title, flow.title]
  );

  const [previewIndex, setPreviewIndex] = useState(0);
  const [mobileTab, setMobileTab] = useState<'settings' | 'preview'>('settings');
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<DocExportProgress | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const logoInputRef = useRef<HTMLInputElement>(null);
  const previewStageRef = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 800, h: 520 });

  const [editLayout, setEditLayout] = useState(false);
  const [syncSameSlideType, setSyncSameSlideType] = useState<boolean>(
    () => initialSavedConfig?.syncSameSlideType ?? true
  );
  const [selectedObjKey, setSelectedObjKey] = useState<string | null>(null);
  const [logoNaturalSize, setLogoNaturalSize] = useState<{ w: number; h: number } | null>(null);

  // Persist current export configuration back into the project (debounced + flushed on close)
  const onSaveDocExportSettingsRef = useRef(onSaveDocExportSettings);
  onSaveDocExportSettingsRef.current = onSaveDocExportSettings;
  const latestExportSettingsRef = useRef<ProjectDocExportSettings>({
    template,
    selectedSubstrateIds,
    selectedFlowVariantIds,
    syncSameSlideType,
  });
  latestExportSettingsRef.current = {
    template,
    selectedSubstrateIds,
    selectedFlowVariantIds,
    syncSameSlideType,
  };
  const didMountPersistRef = useRef(false);
  const hasPendingPersistRef = useRef(false);

  useEffect(() => {
    if (!didMountPersistRef.current) {
      didMountPersistRef.current = true;
      return;
    }
    if (!onSaveDocExportSettingsRef.current) return;
    hasPendingPersistRef.current = true;
    const timer = window.setTimeout(() => {
      hasPendingPersistRef.current = false;
      onSaveDocExportSettingsRef.current?.(latestExportSettingsRef.current);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [template, selectedSubstrateIds, selectedFlowVariantIds, syncSameSlideType]);

  useEffect(() => {
    return () => {
      if (hasPendingPersistRef.current && onSaveDocExportSettingsRef.current) {
        hasPendingPersistRef.current = false;
        onSaveDocExportSettingsRef.current(latestExportSettingsRef.current);
      }
    };
  }, []);

  const allTemplates = useMemo(
    () => [...BUILTIN_DOC_TEMPLATES, ...savedTemplates],
    [savedTemplates]
  );

  const isCustomSelected = useMemo(
    () => savedTemplates.some((t) => t.id === template.id),
    [savedTemplates, template.id]
  );

  const updateTemplate = <K extends keyof DocTemplateConfig>(key: K, value: DocTemplateConfig[K]) => {
    setTemplate((prev) => ({ ...prev, [key]: value }));
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const handleSelectTemplate = (id: string) => {
    const found = allTemplates.find((t) => t.id === id);
    if (found) {
      setTemplate({ ...found });
      setErrorMsg(null);
      setSuccessMsg(null);
    }
  };

  const handleSaveTemplate = () => {
    const trimmed = newTemplateName.trim();
    if (!trimmed) return;
    const custom: DocTemplateConfig = {
      ...template,
      id: `custom_${Date.now()}`,
      name: trimmed,
    };
    const next = [...savedTemplates, custom];
    setSavedTemplates(next);
    saveDocTemplates(next);
    setTemplate(custom);
    setNewTemplateName('');
    setShowSaveTemplateInput(false);
    setTemplateSavedToast(`Saved "${trimmed}"`);
    setTimeout(() => setTemplateSavedToast(null), 2200);
  };

  const handleDeleteTemplate = () => {
    if (!isCustomSelected) return;
    const next = savedTemplates.filter((t) => t.id !== template.id);
    setSavedTemplates(next);
    saveDocTemplates(next);
    setTemplate({ ...DEFAULT_DOC_TEMPLATE });
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        updateTemplate('logoDataUrl', reader.result);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const docData = useMemo(
    () =>
      buildDocumentPages(
        flow,
        template,
        thicknessUnit,
        effectiveProjectContext,
        specifications ?? effectiveProject.specifications,
        selectedSubstrates,
        {
          title: effectiveProject.title,
          description: effectiveProject.description,
        },
        {
          project: effectiveProject,
          selectedFlowVariants,
        }
      ),
    [
      flow,
      template,
      thicknessUnit,
      effectiveProjectContext,
      specifications,
      effectiveProject,
      selectedSubstrates,
      selectedFlowVariants,
    ]
  );

  const pages = docData.pages;
  const currentPage: DocPage | undefined = pages[previewIndex];

  const flowchartPreviewSvg = useMemo(() => {
    if (!currentPage || currentPage.kind !== 'flowchart' || currentPage.substrates.length === 0) {
      return null;
    }
    const fcOpts = buildFlowchartExportOptions(
      currentPage.substrates,
      template,
      thicknessUnit,
      currentPage.projectContext ?? effectiveProjectContext,
      customZConfig,
      template.graphicMode === 'svg',
      {
        includeAltVariants: currentPage.includeAltVariants,
        compareFlowVariants: currentPage.compareFlowVariants,
      }
    );
    return renderFlowchartSvg(fcOpts).svg;
  }, [currentPage, template, thicknessUnit, effectiveProjectContext, customZConfig]);

  const dims = getPageDimensionsInches(template.pageSize);

  const INCH = 96;
  const virtualW = dims.width * INCH;
  const virtualH = dims.height * INCH;
  const previewScale = useMemo(() => {
    const availW = Math.max(120, stageSize.w - 32);
    const availH = Math.max(120, stageSize.h - 32);
    return Math.min(availW / virtualW, availH / virtualH, 1.15);
  }, [stageSize.w, stageSize.h, virtualW, virtualH]);

  useEffect(() => {
    const el = previewStageRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({ w: rect.width, h: rect.height });
      }
    };
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mobileTab]);

  useEffect(() => {
    if (!template.logoDataUrl) {
      setLogoNaturalSize(null);
      return;
    }
    const img = new Image();
    img.onload = () => {
      setLogoNaturalSize({
        w: img.naturalWidth || img.width || 1,
        h: img.naturalHeight || img.height || 1,
      });
    };
    img.src = template.logoDataUrl;
  }, [template.logoDataUrl]);

  useEffect(() => {
    if (previewIndex >= pages.length) {
      setPreviewIndex(Math.max(0, pages.length - 1));
    }
    setSelectedObjKey(null);
  }, [pages.length, previewIndex]);

  const roundIn = (v: number) => Math.round(v * 100) / 100;

  const getTargetOverrideKeys = (key: string): string[] => {
    if (!syncSameSlideType) return [key];
    const stepMatch = /^step:(\d+):(\d+)$/.exec(key);
    if (!stepMatch) return [key];
    const slotIdx = Number(stepMatch[2]);
    const keys: string[] = [];
    pages.forEach((p, pIdx) => {
      if (p.kind === 'steps' && slotIdx < p.items.length) {
        keys.push(`step:${pIdx}:${slotIdx}`);
      }
    });
    return keys.length > 0 ? keys : [key];
  };

  const setElementRect = (key: string, next: DocRect) => {
    const clampedW = Math.max(0.25, Math.min(dims.width, next.w));
    const clampedH = Math.max(0.16, Math.min(dims.height, next.h));
    const clampedX = Math.max(0, Math.min(dims.width - clampedW, next.x));
    const clampedY = Math.max(0, Math.min(dims.height - clampedH, next.y));
    const rectVal: DocRect = {
      x: roundIn(clampedX),
      y: roundIn(clampedY),
      w: roundIn(clampedW),
      h: roundIn(clampedH),
    };
    const targetKeys = getTargetOverrideKeys(key);
    setTemplate((prev) => {
      const merged = { ...(prev.layoutOverrides || {}) };
      targetKeys.forEach((k) => {
        merged[k] = rectVal;
      });
      return {
        ...prev,
        layoutOverrides: merged,
      };
    });
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const resetElementRect = (key: string) => {
    const targetKeys = getTargetOverrideKeys(key);
    setTemplate((prev) => {
      if (!prev.layoutOverrides) return prev;
      const next = { ...prev.layoutOverrides };
      let changed = false;
      targetKeys.forEach((k) => {
        if (next[k]) {
          delete next[k];
          changed = true;
        }
      });
      if (!changed) return prev;
      return {
        ...prev,
        layoutOverrides: Object.keys(next).length > 0 ? next : undefined,
      };
    });
  };

  const resetAllRects = () => {
    setTemplate((prev) => ({ ...prev, layoutOverrides: undefined }));
    setSelectedObjKey(null);
  };

  const overrideCount = Object.keys(template.layoutOverrides || {}).length;

  const getHeaderLogoDefaultWidth = () => {
    if (!logoNaturalSize) return 0.38;
    const aspect = logoNaturalSize.w / Math.max(1, logoNaturalSize.h);
    return Math.min(1.15, 0.38 * aspect);
  };

  const getCoverLogoDefaultWidth = () => {
    if (!logoNaturalSize) return 0.9;
    const aspect = logoNaturalSize.w / Math.max(1, logoNaturalSize.h);
    return Math.min(2.8, 0.9 * aspect);
  };

  const startPointerEdit = (
    e: React.PointerEvent,
    key: string,
    rect: DocRect,
    mode: 'move' | 'nw' | 'ne' | 'sw' | 'se'
  ) => {
    if (!editLayout) return;
    e.stopPropagation();
    e.preventDefault();
    setSelectedObjKey(key);
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { ...rect };
    const pxPerIn = INCH * previewScale;

    const handleMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / pxPerIn;
      const dy = (ev.clientY - startY) / pxPerIn;
      if (mode === 'move') {
        setElementRect(key, { x: orig.x + dx, y: orig.y + dy, w: orig.w, h: orig.h });
        return;
      }
      let nx = orig.x;
      let ny = orig.y;
      let nw = orig.w;
      let nh = orig.h;
      if (mode.includes('e')) nw = Math.max(0.25, orig.w + dx);
      if (mode.includes('s')) nh = Math.max(0.16, orig.h + dy);
      if (mode.includes('w')) {
        const clampedDx = Math.min(dx, orig.w - 0.25);
        nx = orig.x + clampedDx;
        nw = orig.w - clampedDx;
      }
      if (mode.includes('n')) {
        const clampedDy = Math.min(dy, orig.h - 0.16);
        ny = orig.y + clampedDy;
        nh = orig.h - clampedDy;
      }
      setElementRect(key, { x: nx, y: ny, w: nw, h: nh });
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  const renderEditableBox = (
    key: string,
    label: string,
    rect: DocRect,
    children: React.ReactNode
  ) => {
    const isSelected = editLayout && selectedObjKey === key;
    const handleSize = Math.max(8, Math.round(10 / Math.max(0.25, previewScale)));
    const half = handleSize / 2;
    const outlinePx = Math.max(1.5, 2 / Math.max(0.25, previewScale));

    return (
      <div
        key={key}
        onPointerDown={(e) => startPointerEdit(e, key, rect, 'move')}
        style={{
          position: 'absolute',
          left: rect.x * INCH,
          top: rect.y * INCH,
          width: rect.w * INCH,
          height: rect.h * INCH,
          cursor: editLayout ? 'move' : 'default',
          touchAction: editLayout ? 'none' : 'auto',
          outline: isSelected
            ? `${outlinePx}px solid #0ea5e9`
            : editLayout
            ? `${Math.max(1, 1.2 / Math.max(0.25, previewScale))}px dashed rgba(14, 165, 233, 0.5)`
            : 'none',
          outlineOffset: 1,
          zIndex: isSelected ? 30 : editLayout ? 10 : undefined,
          boxSizing: 'border-box',
        }}
        className="group"
      >
        {children}
        {isSelected && (
          <>
            <div
              style={{
                position: 'absolute',
                left: 0,
                top: -Math.max(16, 18 / Math.max(0.3, previewScale)),
                fontSize: Math.max(9, 10 / Math.max(0.3, previewScale)),
                padding: '1px 5px',
                lineHeight: 1.3,
              }}
              className="bg-sky-600 text-white rounded font-sans font-medium whitespace-nowrap pointer-events-none shadow"
            >
              {label}
            </div>
            {(
              [
                { m: 'nw', style: { left: -half, top: -half, cursor: 'nwse-resize' } },
                { m: 'ne', style: { right: -half, top: -half, cursor: 'nesw-resize' } },
                { m: 'sw', style: { left: -half, bottom: -half, cursor: 'nesw-resize' } },
                { m: 'se', style: { right: -half, bottom: -half, cursor: 'nwse-resize' } },
              ] as Array<{ m: 'nw' | 'ne' | 'sw' | 'se'; style: React.CSSProperties }>
            ).map((h) => (
              <div
                key={h.m}
                onPointerDown={(e) => startPointerEdit(e, key, rect, h.m)}
                style={{
                  position: 'absolute',
                  width: handleSize,
                  height: handleSize,
                  borderRadius: 2,
                  ...h.style,
                }}
                className="bg-white border-2 border-sky-600 shadow"
              />
            ))}
          </>
        )}
      </div>
    );
  };

  const fixedLegendRows = useMemo(
    () =>
      template.showLegend ? computeFixedLegendRows(docData.stepItems) : 0,
    [template.showLegend, docData.stepItems]
  );

  const batchPreviewOpts = useMemo(
    () => ({
      format: (template.graphicMode === 'png' ? 'png' : 'svg') as 'png' | 'svg',
      theme: template.theme,
      delivery: 'individual' as const,
      pngScale: template.pngScale,
      renderMode: template.graphicMode === 'svg' ? ('solid' as const) : template.renderMode,
      showOutlines: template.showOutlines,
      showHeader: true,
      showAxes: template.showAxes,
      showLegend: template.showLegend,
      fixedLegendRows,
      sharedScale: template.sharedScale,
      zScaleMode: template.zScaleMode,
      customZConfig,
      thicknessUnit,
    }),
    [template, thicknessUnit, customZConfig, fixedLegendRows]
  );

  const handleExport = async () => {
    if (pages.length === 0) {
      setErrorMsg('Select at least one section to include in the document.');
      return;
    }
    setExporting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    setProgress({ completed: 0, total: pages.length, label: 'Starting export...' });
    try {
      const filename =
        template.format === 'pptx'
          ? await exportDocumentPptx(
              flow,
              pages,
              template,
              thicknessUnit,
              docData.globalBounds,
              setProgress,
              customZConfig,
              effectiveProjectContext,
              documentTitle
            )
          : await exportDocumentPdf(
              flow,
              pages,
              template,
              thicknessUnit,
              docData.globalBounds,
              setProgress,
              customZConfig,
              effectiveProjectContext,
              documentTitle
            );
      setSuccessMsg(`Downloaded ${filename}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Export failed unexpectedly.');
    } finally {
      setExporting(false);
      setProgress(null);
    }
  };

  const isDark = template.theme === 'dark';
  const pageBg = isDark ? 'bg-slate-900 text-slate-50 border-slate-700' : 'bg-white text-slate-900 border-slate-300';
  const cardBg = isDark ? 'bg-slate-800/90 border-slate-700' : 'bg-slate-50 border-slate-200';
  const mutedText = isDark ? 'text-slate-400' : 'text-slate-500';
  const pageBorder = isDark ? 'border-slate-700' : 'border-slate-200';

  const getPageLabel = (p: DocPage): string => {
    switch (p.kind) {
      case 'cover':
        return 'Cover';
      case 'flowchart': {
        const suffix = p.titleLabel.includes(' · ') ? p.titleLabel.split(' · ').slice(1).join(' · ') : '';
        return suffix && selectedFlowVariants.length > 1 ? `Flow Chart · ${suffix}` : 'Flow Chart';
      }
      case 'steps': {
        const subTag = p.substrateName ? `${p.substrateName} · ` : '';
        return p.items.length === 1 ? `${subTag}${p.items[0].indexLabel}` : p.pageIndexLabel;
      }
      case 'params':
        return p.chunkLabel;
      case 'specs':
        return p.chunkLabel;
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Export Report to PowerPoint or PDF"
    >
      <div className="w-full max-w-[1440px] h-[92dvh] flex flex-col rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden text-slate-100">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 bg-slate-950/60 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-sky-600/20 border border-sky-500/40 flex items-center justify-center text-sky-400 shrink-0">
              {template.format === 'pptx' ? (
                <Presentation className="w-4 h-4" />
              ) : (
                <FileText className="w-4 h-4" />
              )}
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-50 truncate">
                Export Report Studio (PPTX / PDF)
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                {documentTitle}
                {selectedSubstrates.length > 1 ? ` · ${selectedSubstrates.length} wafers` : ''}
                {selectedFlowVariants.length > 1 ? ` · ${selectedFlowVariants.length} variants` : ''} · Live preview &amp; reusable templates
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
            aria-label="Close Export Studio"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mobile Settings / Preview Tabs */}
        <div className="flex lg:hidden border-b border-slate-800 bg-slate-950/40 shrink-0 px-3 pt-2 gap-1.5">
          <button
            type="button"
            onClick={() => setMobileTab('settings')}
            className={`flex-1 py-2 text-xs font-medium rounded-t-lg border-b-2 transition-colors ${
              mobileTab === 'settings'
                ? 'border-sky-500 text-sky-300 bg-slate-900'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Export Settings
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('preview')}
            className={`flex-1 py-2 text-xs font-medium rounded-t-lg border-b-2 transition-colors ${
              mobileTab === 'preview'
                ? 'border-sky-500 text-sky-300 bg-slate-900'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Preview {pages.length > 0 ? `(${pages.length})` : ''}
          </button>
        </div>

        {/* Body Split */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {/* Left Controls Panel */}
          <aside
            className={`${
              mobileTab === 'settings' ? 'flex-1 min-h-0' : 'hidden'
            } lg:block lg:flex-none lg:w-[340px] lg:shrink-0 w-full border-b lg:border-b-0 lg:border-r border-slate-800 bg-slate-900 overflow-y-auto overscroll-contain p-3.5 pb-6 space-y-4 text-xs`}
          >
            {/* Template Selector */}
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <LayoutTemplate className="w-3.5 h-3.5 text-sky-400" />
                  Template
                </label>
                {templateSavedToast && (
                  <span className="text-[10.5px] text-emerald-400 flex items-center gap-1">
                    <Check className="w-3 h-3" /> {templateSavedToast}
                  </span>
                )}
              </div>
              <div className="flex gap-1.5">
                <select
                  value={template.id}
                  onChange={(e) => handleSelectTemplate(e.target.value)}
                  className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
                >
                  <optgroup label="Built-in Templates">
                    {BUILTIN_DOC_TEMPLATES.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </optgroup>
                  {savedTemplates.length > 0 && (
                    <optgroup label="Saved Custom Templates">
                      {savedTemplates.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {!allTemplates.some((t) => t.id === template.id) && (
                    <optgroup label="Project Saved Template">
                      <option value={template.id}>{template.name || 'Saved Template'}</option>
                    </optgroup>
                  )}
                </select>
                <button
                  type="button"
                  onClick={() => setShowSaveTemplateInput((v) => !v)}
                  className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200"
                  title="Save current settings as a reusable template"
                >
                  <Save className="w-3.5 h-3.5" />
                </button>
                {isCustomSelected && (
                  <button
                    type="button"
                    onClick={handleDeleteTemplate}
                    className="px-2 py-1.5 rounded-lg bg-rose-950/50 hover:bg-rose-900/60 border border-rose-800/60 text-rose-300"
                    title="Delete custom template"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              {showSaveTemplateInput && (
                <div className="flex gap-1.5 pt-1">
                  <input
                    type="text"
                    value={newTemplateName}
                    onChange={(e) => setNewTemplateName(e.target.value)}
                    placeholder="Template name..."
                    className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSaveTemplate();
                    }}
                  />
                  <button
                    type="button"
                    onClick={handleSaveTemplate}
                    disabled={!newTemplateName.trim()}
                    className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white text-xs font-medium"
                  >
                    Save
                  </button>
                </div>
              )}
            </section>

            {/* Format & Graphic Mode */}
            <section className="space-y-2.5 pt-3 border-t border-slate-800">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Format &amp; Cross-Section Graphics
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {(['pptx', 'pdf'] as DocExportFormat[]).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => updateTemplate('format', fmt)}
                    className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border text-xs font-medium transition-colors ${
                      template.format === fmt
                        ? 'bg-sky-600/20 border-sky-500 text-sky-200'
                        : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {fmt === 'pptx' ? (
                      <Presentation className="w-3.5 h-3.5" />
                    ) : (
                      <FileText className="w-3.5 h-3.5" />
                    )}
                    {fmt === 'pptx' ? 'PowerPoint' : 'PDF Document'}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'png', label: 'PNG (Exact Hatch)', icon: ImageIcon },
                    { id: 'svg', label: 'SVG / Vector', icon: Shapes },
                  ] as Array<{ id: DocGraphicMode; label: string; icon: React.ElementType }>
                ).map((mode) => {
                  const Icon = mode.icon;
                  const active = template.graphicMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => updateTemplate('graphicMode', mode.id)}
                      className={`flex items-center justify-center gap-1.5 px-2 py-2 rounded-lg border text-[11px] font-medium transition-colors ${
                        active
                          ? 'bg-emerald-600/20 border-emerald-500 text-emerald-200'
                          : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{mode.label}</span>
                    </button>
                  );
                })}
              </div>

              {template.graphicMode === 'png' ? (
                <div className="flex items-center justify-between bg-slate-950/70 border border-slate-800 rounded-lg px-2.5 py-1.5">
                  <span className="text-[11px] text-slate-400">PNG Resolution</span>
                  <div className="flex gap-1">
                    {([2, 3] as Array<2 | 3>).map((sc) => (
                      <button
                        key={sc}
                        type="button"
                        onClick={() => updateTemplate('pngScale', sc)}
                        className={`px-2 py-0.5 rounded text-[11px] font-mono ${
                          template.pngScale === sc
                            ? 'bg-sky-600 text-white'
                            : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {sc}× DPI
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-[11px] leading-snug text-amber-300/90 bg-amber-950/30 border border-amber-800/40 rounded-lg px-2.5 py-1.5">
                  Vector mode exports sharp solid-fill shapes ({template.format === 'pdf' ? 'native PDF vector paths' : 'embedded SVG'}). Hatch patterns are omitted because PPTX/PDF viewers drop SVG pattern tiles.
                </p>
              )}
            </section>

            {/* Page & Branding */}
            <section className="space-y-2.5 pt-3 border-t border-slate-800">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <Palette className="w-3.5 h-3.5 text-sky-400" />
                Page &amp; Branding
              </div>
              <select
                value={template.pageSize}
                onChange={(e) => updateTemplate('pageSize', e.target.value as DocPageSize)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
              >
                {PAGE_SIZE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <div className="grid grid-cols-2 gap-1.5">
                {(['paper', 'dark'] as Array<'paper' | 'dark'>).map((th) => (
                  <button
                    key={th}
                    type="button"
                    onClick={() => updateTemplate('theme', th)}
                    className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium capitalize ${
                      template.theme === th
                        ? 'bg-sky-600/20 border-sky-500 text-sky-200'
                        : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {th === 'paper' ? 'Light Paper' : 'Dark Slate'}
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-400">Accent Color</span>
                <div className="flex items-center gap-1">
                  {ACCENT_SWATCHES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => updateTemplate('accentColor', c)}
                      className={`w-4 h-4 rounded-full border ${
                        template.accentColor.toLowerCase() === c.toLowerCase()
                          ? 'border-white scale-110'
                          : 'border-slate-700'
                      }`}
                      style={{ backgroundColor: c }}
                      title={c}
                    />
                  ))}
                  <input
                    type="color"
                    value={template.accentColor}
                    onChange={(e) => updateTemplate('accentColor', e.target.value)}
                    className="w-5 h-5 rounded cursor-pointer bg-transparent border-0"
                    title="Custom accent color"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <input
                  type="text"
                  value={template.headerText}
                  onChange={(e) => updateTemplate('headerText', e.target.value)}
                  placeholder="Header text..."
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
                />
                <input
                  type="text"
                  value={template.footerText}
                  onChange={(e) => updateTemplate('footerText', e.target.value)}
                  placeholder="Footer text..."
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
                />
              </div>

              <div className="flex items-center gap-2">
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/svg+xml"
                  onChange={handleLogoUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => logoInputRef.current?.click()}
                  className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {template.logoDataUrl ? 'Replace Logo' : 'Upload Logo'}
                </button>
                {template.logoDataUrl && (
                  <button
                    type="button"
                    onClick={() => updateTemplate('logoDataUrl', undefined)}
                    className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-rose-900/50 border border-slate-700 text-slate-400 hover:text-rose-300"
                    title="Remove logo"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <label className="flex items-center justify-between cursor-pointer py-0.5">
                <span className="text-slate-300">Show page / slide numbers</span>
                <input
                  type="checkbox"
                  checked={template.showPageNumbers}
                  onChange={(e) => updateTemplate('showPageNumbers', e.target.checked)}
                  className="accent-sky-500"
                />
              </label>
            </section>

            {/* Cross-Section Layout */}
            <section className="space-y-2 pt-3 border-t border-slate-800">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <Layers className="w-3.5 h-3.5 text-sky-400" />
                Cross-Section Layout
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-300">Steps per page / slide</span>
                <div className="flex gap-1">
                  {([1, 2, 4] as DocStepsPerPage[]).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => updateTemplate('stepsPerPage', n)}
                      className={`px-2.5 py-0.5 rounded border text-xs font-mono ${
                        template.stepsPerPage === n
                          ? 'bg-sky-600/25 border-sky-500 text-sky-200'
                          : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              {template.graphicMode === 'png' && (
                <div className="flex items-center justify-between">
                  <span className="text-slate-300">Material Fill</span>
                  <div className="flex gap-1">
                    {(['hatch', 'solid'] as Array<'hatch' | 'solid'>).map((rm) => (
                      <button
                        key={rm}
                        type="button"
                        onClick={() => updateTemplate('renderMode', rm)}
                        className={`px-2 py-0.5 rounded border text-[11px] capitalize ${
                          template.renderMode === rm
                            ? 'bg-sky-600/25 border-sky-500 text-sky-200'
                            : 'bg-slate-950 border-slate-700 text-slate-400'
                        }`}
                      >
                        {rm}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 pt-1 text-[11.5px]">
                <label className="flex items-center gap-1.5 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    checked={template.showOutlines}
                    onChange={(e) => updateTemplate('showOutlines', e.target.checked)}
                    className="accent-sky-500"
                  />
                  Outlines
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    checked={template.showAxes}
                    onChange={(e) => updateTemplate('showAxes', e.target.checked)}
                    className="accent-sky-500"
                  />
                  Axes &amp; Grid
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    checked={template.showLegend}
                    onChange={(e) => updateTemplate('showLegend', e.target.checked)}
                    className="accent-sky-500"
                  />
                  Legend
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    checked={template.sharedScale}
                    onChange={(e) => updateTemplate('sharedScale', e.target.checked)}
                    className="accent-sky-500"
                  />
                  Shared Y Scale
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    checked={template.bookmarkedOnly}
                    onChange={(e) => updateTemplate('bookmarkedOnly', e.target.checked)}
                    className="accent-sky-500"
                  />
                  Bookmarked Only
                </label>
              </div>

              <div className="pt-1.5 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-slate-400">Z-Axis Scaling</span>
                  {template.zScaleMode === 'custom-piecewise' && customZConfig && (
                    <span className="text-[10px] text-sky-400 font-mono">
                      From viewport ({customZConfig.zoneGains.length}z)
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'linear', label: 'Linear' },
                      { id: 'auto-piecewise', label: 'Auto' },
                      { id: 'custom-piecewise', label: 'Custom' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateTemplate('zScaleMode', opt.id)}
                      className={`px-2 py-1 rounded border text-[11px] font-medium transition-colors ${
                        template.zScaleMode === opt.id
                          ? 'bg-sky-600/25 border-sky-500 text-sky-200'
                          : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
                      }`}
                      title={
                        opt.id === 'custom-piecewise'
                          ? 'Use the custom piecewise Z-axis zones configured in the cross-section viewport'
                          : undefined
                      }
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {/* Multi-Wafer Substrates Selection */}
            {effectiveProject.substrates.length > 1 && (
              <section className="space-y-2 pt-3 border-t border-slate-800">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    <Layers className="w-3.5 h-3.5 text-sky-400" />
                    Wafers ({selectedSubstrates.length}/{effectiveProject.substrates.length})
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSubstrateIds(effectiveProject.substrates.map((s) => s.id));
                        setErrorMsg(null);
                        setSuccessMsg(null);
                      }}
                      className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-300 border border-slate-700"
                    >
                      All
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const actId = activeSubstrateId || effectiveProject.activeSubstrateId;
                        if (actId) {
                          setSelectedSubstrateIds([actId]);
                          setErrorMsg(null);
                          setSuccessMsg(null);
                        }
                      }}
                      className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-300 border border-slate-700"
                    >
                      Active
                    </button>
                  </div>
                </div>
                <div className="space-y-1">
                  {effectiveProject.substrates.map((sub) => {
                    const checked = selectedSubstrateIds.includes(sub.id);
                    const isOnlyChecked = checked && selectedSubstrateIds.length <= 1;
                    const enabledCount = sub.flow.steps.filter((s) => s.enabled).length;
                    return (
                      <label
                        key={sub.id}
                        className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg border text-[11.5px] cursor-pointer transition-colors ${
                          checked
                            ? 'bg-slate-950/90 border-slate-700 text-slate-100'
                            : 'bg-slate-950/30 border-slate-800/70 text-slate-500'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={isOnlyChecked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedSubstrateIds((prev) =>
                                  prev.includes(sub.id) ? prev : [...prev, sub.id]
                                );
                              } else if (selectedSubstrateIds.length > 1) {
                                setSelectedSubstrateIds((prev) =>
                                  prev.filter((id) => id !== sub.id)
                                );
                              }
                              setErrorMsg(null);
                              setSuccessMsg(null);
                            }}
                            className="accent-sky-500 shrink-0"
                          />
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: sub.color || '#38bdf8' }}
                          />
                          <span className="truncate font-medium">{sub.name}</span>
                        </div>
                        <span className="text-[10px] font-mono text-slate-400 shrink-0">
                          {getSubstrateRoleLabel(sub.role)} · {enabledCount}s
                        </span>
                      </label>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Process Flow Variants Selection */}
            {flowVariants.length > 0 && (
              <section className="space-y-2 pt-3 border-t border-slate-800">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    <GitMerge className="w-3.5 h-3.5 text-purple-400" />
                    Process Variants ({selectedFlowVariants.length}/{flowVariants.length})
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedFlowVariantIds(flowVariants.map((fv) => fv.id));
                        setErrorMsg(null);
                        setSuccessMsg(null);
                      }}
                      className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-300 border border-slate-700"
                    >
                      All
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const targetId =
                          liveFlowVariantId ||
                          effectiveProject.activeFlowVariantId ||
                          flowVariants[0]?.id;
                        if (targetId) {
                          setSelectedFlowVariantIds([targetId]);
                          setErrorMsg(null);
                          setSuccessMsg(null);
                        }
                      }}
                      className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-300 border border-slate-700"
                    >
                      Active
                    </button>
                  </div>
                </div>
                <div className="space-y-1">
                  {flowVariants.map((fv) => {
                    const checked = selectedFlowVariantIds.includes(fv.id);
                    const isOnlyChecked = checked && selectedFlowVariantIds.length <= 1;
                    const isLive = fv.id === liveFlowVariantId;
                    const isActive = fv.id === effectiveProject.activeFlowVariantId;
                    return (
                      <label
                        key={fv.id}
                        className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg border text-[11.5px] cursor-pointer transition-colors ${
                          checked
                            ? 'bg-slate-950/90 border-slate-700 text-slate-100'
                            : 'bg-slate-950/30 border-slate-800/70 text-slate-500'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={isOnlyChecked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedFlowVariantIds((prev) =>
                                  prev.includes(fv.id) ? prev : [...prev, fv.id]
                                );
                              } else if (selectedFlowVariantIds.length > 1) {
                                setSelectedFlowVariantIds((prev) =>
                                  prev.filter((id) => id !== fv.id)
                                );
                              }
                              setErrorMsg(null);
                              setSuccessMsg(null);
                            }}
                            className="accent-purple-500 shrink-0"
                          />
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: fv.color || '#9333ea' }}
                          />
                          <span className="truncate font-medium">{fv.name}</span>
                        </div>
                        {(isLive || isActive) && (
                          <span
                            className={`text-[9.5px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded shrink-0 ${
                              isLive
                                ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-700/60'
                                : 'bg-purple-950/80 text-purple-300 border border-purple-700/60'
                            }`}
                          >
                            {isLive ? 'Live' : 'Active'}
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
                {selectedFlowVariants.length > 1 && (
                  <p className="text-[10.5px] leading-snug text-purple-300/90 bg-purple-950/30 border border-purple-800/40 rounded-lg px-2 py-1">
                    {selectedSubstrates.length === 1
                      ? 'Flowchart compares all selected routes side-by-side, followed by cross-sections and parameter tables per route.'
                      : 'Exports a flowchart, cross-sections, and parameter table for each selected route across your chosen wafers.'}
                  </p>
                )}
              </section>
            )}

            {/* Included Sections */}
            <section className="space-y-1.5 pt-3 border-t border-slate-800">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 pb-1">
                <ListChecks className="w-3.5 h-3.5 text-sky-400" />
                Included Sections
              </div>
              <label className="flex items-center justify-between cursor-pointer py-0.5 text-slate-300">
                <span>Cover Slide / Page</span>
                <input
                  type="checkbox"
                  checked={Boolean(template.includeCover)}
                  onChange={(e) => updateTemplate('includeCover', e.target.checked)}
                  className="accent-sky-500"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer py-0.5 text-slate-300">
                <span className="flex items-center gap-1.5">
                  <GitBranch className="w-3.5 h-3.5 text-sky-400" />
                  Process Flow Chart Overview
                </span>
                <input
                  type="checkbox"
                  checked={template.includeFlowchart !== false}
                  onChange={(e) => updateTemplate('includeFlowchart', e.target.checked)}
                  className="accent-sky-500"
                />
              </label>

              {template.includeFlowchart !== false && (() => {
                const fcMode = template.flowchartMode || 'horizontal';
                const isSnake = fcMode === 'snake-2' || fcMode === 'snake-3';
                const currentCols = Math.max(
                  2,
                  Math.min(12, template.flowchartCols ?? (fcMode === 'snake-2' ? 2 : 3))
                );
                const applySnakeCols = (raw: number) => {
                  const clamped = Math.max(2, Math.min(12, Math.round(raw)));
                  setTemplate((prev) => ({
                    ...prev,
                    flowchartMode: clamped === 2 ? 'snake-2' : 'snake-3',
                    flowchartCols: clamped,
                  }));
                  setErrorMsg(null);
                  setSuccessMsg(null);
                };
                return (
                  <div className="ml-2 pl-2.5 border-l border-slate-800 space-y-2 py-1">
                    <div className="grid grid-cols-3 gap-1">
                      <button
                        type="button"
                        onClick={() => updateTemplate('flowchartMode', 'horizontal')}
                        className={`px-2 py-1 rounded border text-[10.5px] font-medium transition-colors ${
                          fcMode === 'horizontal'
                            ? 'bg-sky-600/25 border-sky-500 text-sky-200'
                            : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Horizontal
                      </button>
                      <button
                        type="button"
                        onClick={() => updateTemplate('flowchartMode', 'vertical')}
                        className={`px-2 py-1 rounded border text-[10.5px] font-medium transition-colors ${
                          fcMode === 'vertical'
                            ? 'bg-sky-600/25 border-sky-500 text-sky-200'
                            : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Vertical
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!isSnake) {
                            applySnakeCols(currentCols);
                          }
                        }}
                        className={`px-2 py-1 rounded border text-[10.5px] font-medium transition-colors ${
                          isSnake
                            ? 'bg-sky-600/25 border-sky-500 text-sky-200'
                            : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Snake Grid
                      </button>
                    </div>

                    {isSnake && (
                      <div className="flex items-center justify-between gap-2 bg-slate-950/60 border border-slate-800 rounded-lg px-2 py-1.5">
                        <span className="text-[11px] text-slate-400 shrink-0">Columns</span>
                        <div className="flex items-center gap-1 min-w-0">
                          {[2, 3, 4, 5, 6].map((n) => (
                            <button
                              key={n}
                              type="button"
                              onClick={() => applySnakeCols(n)}
                              className={`w-5 h-5 rounded text-[10.5px] font-mono border transition-colors ${
                                currentCols === n
                                  ? 'bg-sky-600/30 border-sky-500 text-sky-200'
                                  : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200'
                              }`}
                            >
                              {n}
                            </button>
                          ))}
                          <input
                            type="number"
                            min={2}
                            max={12}
                            step={1}
                            value={currentCols}
                            onChange={(e) => {
                              const parsed = parseInt(e.target.value, 10);
                              if (Number.isFinite(parsed)) {
                                applySnakeCols(parsed);
                              }
                            }}
                            aria-label="Flowchart columns"
                            className="w-11 ml-0.5 bg-slate-900 border border-slate-700 rounded px-1 py-0.5 text-[10.5px] font-mono text-center text-slate-100 focus:outline-none focus:border-sky-500"
                          />
                        </div>
                      </div>
                    )}

                    <label className="flex items-center justify-between cursor-pointer text-[11px] text-slate-400">
                      <span>Group steps by Process Block</span>
                      <input
                        type="checkbox"
                        checked={Boolean(template.flowchartGroupByBlock)}
                        onChange={(e) => updateTemplate('flowchartGroupByBlock', e.target.checked)}
                        className="accent-sky-500"
                      />
                    </label>
                    {template.flowchartGroupByBlock && (
                      <label className="flex items-center justify-between cursor-pointer text-[11px] text-slate-400 pl-3">
                        <span>Show step list inside blocks</span>
                        <input
                          type="checkbox"
                          checked={Boolean(template.flowchartShowBlockSteps)}
                          onChange={(e) =>
                            updateTemplate('flowchartShowBlockSteps', e.target.checked)
                          }
                          className="accent-sky-500"
                        />
                      </label>
                    )}
                  </div>
                );
              })()}

              {(
                [
                  ['includeSubstrate', 'Initial Substrate Cross-Section'],
                  ['includeSteps', 'Process Step Cross-Sections'],
                  ['includeParamsTable', 'Process Parameters Table'],
                  ['includeSpecsTable', 'Process Specifications Table'],
                  ['includeNotes', 'Include Step Notes Column'],
                ] as Array<[keyof DocTemplateConfig, string]>
              ).map(([key, label]) => (
                <label key={key} className="flex items-center justify-between cursor-pointer py-0.5 text-slate-300">
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(template[key])}
                    onChange={(e) => updateTemplate(key, e.target.checked)}
                    className="accent-sky-500"
                  />
                </label>
              ))}

              <label
                className={`flex items-center justify-between py-0.5 ${
                  hasStepVariants ? 'cursor-pointer text-slate-300' : 'cursor-not-allowed text-slate-500'
                }`}
                title={
                  !hasStepVariants
                    ? 'No steps define alternate variants in this project'
                    : selectedFlowVariants.length > 1
                    ? 'When comparing multiple process variants, alternate branch expansion is disabled on individual route slides'
                    : 'Show alternate step variant branches on flowcharts, extra cross-section slides, and table rows'
                }
              >
                <span className="flex items-center gap-1.5">
                  <GitBranch className="w-3.5 h-3.5 text-purple-400" />
                  <span>Include Step Variant Branches</span>
                </span>
                <input
                  type="checkbox"
                  checked={template.includeStepVariants !== false}
                  disabled={!hasStepVariants}
                  onChange={(e) => updateTemplate('includeStepVariants', e.target.checked)}
                  className="accent-purple-500"
                />
              </label>
              {hasStepVariants && selectedFlowVariants.length > 1 && (
                <p className="text-[10.5px] leading-snug text-slate-400 pl-5">
                  Alt-step expansion is skipped while comparing multiple process variants; active variant badges remain shown.
                </p>
              )}
            </section>
          </aside>

          {/* Right Live Preview Stage */}
          <main
            className={`${
              mobileTab === 'preview' ? 'flex' : 'hidden'
            } lg:flex flex-1 min-w-0 min-h-0 flex-col bg-slate-950/70 overflow-hidden`}
          >
            {/* Preview Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-slate-800/80 bg-slate-900/60 shrink-0">
              <div className="flex items-center gap-2 text-xs text-slate-300">
                <span className="font-medium text-slate-100">Live Preview</span>
                <span className="text-slate-500">·</span>
                <span className="text-slate-400">
                  {dims.width.toFixed(1)}" × {dims.height.toFixed(1)}" ({dims.orientation})
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditLayout((v) => !v);
                    setSelectedObjKey(null);
                  }}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium transition-colors ${
                    editLayout
                      ? 'bg-sky-600 border-sky-500 text-white'
                      : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                  }`}
                  title="Drag and resize slide objects directly in the preview"
                >
                  <Move className="w-3.5 h-3.5" />
                  {editLayout ? 'Done Editing' : 'Edit Layout'}
                </button>
                {overrideCount > 0 && (
                  <button
                    type="button"
                    onClick={resetAllRects}
                    className="flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-slate-300"
                    title="Reset all custom positions & sizes to default"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset ({overrideCount})
                  </button>
                )}
                <div className="h-4 w-px bg-slate-700 mx-0.5 hidden sm:block" />
                <button
                  type="button"
                  disabled={previewIndex <= 0}
                  onClick={() => setPreviewIndex((i) => Math.max(0, i - 1))}
                  className="p-1 rounded-md bg-slate-800 hover:bg-slate-700 disabled:opacity-30 text-slate-200 border border-slate-700"
                  aria-label="Previous page"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-xs font-mono text-slate-300 min-w-[54px] text-center">
                  {pages.length > 0 ? `${previewIndex + 1} / ${pages.length}` : '0 / 0'}
                </span>
                <button
                  type="button"
                  disabled={previewIndex >= pages.length - 1}
                  onClick={() => setPreviewIndex((i) => Math.min(pages.length - 1, i + 1))}
                  className="p-1 rounded-md bg-slate-800 hover:bg-slate-700 disabled:opacity-30 text-slate-200 border border-slate-700"
                  aria-label="Next page"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Edit Layout Inspector Strip */}
            {editLayout && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-1.5 border-b border-sky-900/50 bg-sky-950/30 text-[11px] text-slate-200 shrink-0">
                <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                  {selectedObjKey ? (() => {
                    const activeRect = template.layoutOverrides?.[selectedObjKey];
                    const fallbackRect = (() => {
                      if (!currentPage) return { x: 0.45, y: 0.45, w: 2, h: 1 };
                      const ov = template.layoutOverrides;
                      const hLogoW = template.logoDataUrl ? getHeaderLogoDefaultWidth() : 0;
                      const cLogoW = template.logoDataUrl ? getCoverLogoDefaultWidth() : 0;
                      const tx = template.logoDataUrl ? 0.45 + hLogoW + 0.16 : 0.45;
                      switch (selectedObjKey) {
                        case 'cover:logo':
                          return { x: 0.8, y: 0.75, w: cLogoW, h: 0.9 };
                        case 'cover:header':
                          return { x: 0.8, y: template.logoDataUrl ? 1.85 : 1.5, w: dims.width - 1.6, h: 0.32 };
                        case 'cover:title':
                          return { x: 0.8, y: template.logoDataUrl ? 2.22 : 1.9, w: dims.width - 1.6, h: 1.0 };
                        case 'cover:subtitle':
                          return { x: 0.8, y: template.logoDataUrl ? 3.25 : 2.95, w: dims.width - 2.2, h: 0.9 };
                        case 'cover:stats':
                          return { x: 0.8, y: dims.height - 1.65, w: dims.width - 1.6, h: 0.82 };
                        case 'cover:footer':
                          return { x: 0.8, y: dims.height - 0.45, w: dims.width - 1.6, h: 0.25 };
                        case 'chrome:logo':
                          return { x: 0.45, y: 0.19, w: hLogoW, h: 0.38 };
                        case 'chrome:header':
                          return { x: tx, y: 0.18, w: dims.width - tx - 2.6, h: 0.22 };
                        case 'chrome:title':
                          return { x: tx, y: 0.36, w: dims.width - tx - 1.2, h: 0.32 };
                        case 'chrome:footer':
                          return { x: 0.45, y: dims.height - 0.36, w: dims.width - 2.2, h: 0.24 };
                        case 'chrome:pageNum':
                          return { x: dims.width - 1.35, y: dims.height - 0.36, w: 0.9, h: 0.24 };
                        case 'table:params':
                        case 'table:specs':
                          return { x: 0.45, y: 0.85, w: dims.width - 0.9, h: Math.max(1.2, dims.height - 1.4) };
                        case 'flowchart:canvas':
                          return { x: 0.45, y: 0.82, w: dims.width - 0.9, h: dims.height - 1.38 };
                        default: {
                          if (selectedObjKey.startsWith('step:') && currentPage.kind === 'steps') {
                            const idx = Number(selectedObjKey.split(':')[2]) || 0;
                            const rects = getGridRects(0.45, 0.82, dims.width - 0.9, dims.height - 1.38, currentPage.items.length, 0.22);
                            return rects[idx] || rects[0];
                          }
                          return resolveDocElementRect(ov, selectedObjKey, { x: 0.45, y: 0.45, w: 2, h: 1 });
                        }
                      }
                    })();
                    const r = activeRect || fallbackRect;
                    return (
                      <>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-sky-300">{selectedObjKey}</span>
                          {(['x', 'y', 'w', 'h'] as Array<'x' | 'y' | 'w' | 'h'>).map((axis) => (
                            <label key={axis} className="flex items-center gap-1 text-slate-400">
                              <span className="uppercase">{axis}</span>
                              <input
                                type="number"
                                step="0.05"
                                value={roundIn(r[axis])}
                                onChange={(e) => {
                                  const val = parseFloat(e.target.value);
                                  if (!Number.isFinite(val)) return;
                                  setElementRect(selectedObjKey, { ...r, [axis]: val });
                                }}
                                className="w-16 bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 font-mono text-slate-100 focus:outline-none focus:border-sky-500"
                              />
                            </label>
                          ))}
                          <span className="text-slate-500">in</span>
                        </div>
                        {activeRect && (
                          <button
                            type="button"
                            onClick={() => resetElementRect(selectedObjKey)}
                            className="flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Reset Object
                          </button>
                        )}
                      </>
                    );
                  })() : (
                    <span className="text-sky-200/90">
                      Click any dashed object to select, drag to move, or pull corners to resize.
                    </span>
                  )}
                </div>

                <label
                  className="flex items-center gap-1.5 cursor-pointer select-none px-2 py-0.5 rounded bg-slate-900/70 border border-sky-800/50 text-sky-200 whitespace-nowrap shrink-0"
                  title="When enabled, moving or resizing a cross-section applies to the same slot on all other step slides. Headers, footers, and tables are always shared."
                >
                  <input
                    type="checkbox"
                    checked={syncSameSlideType}
                    onChange={(e) => setSyncSameSlideType(e.target.checked)}
                    className="accent-sky-500"
                  />
                  <span>Sync same slide type</span>
                </label>
              </div>
            )}

            {/* Canvas Stage (true 96dpi proportional scaled preview) */}
            <div
              ref={previewStageRef}
              className="flex-1 min-h-0 flex items-center justify-center p-4 overflow-hidden"
            >
              {currentPage ? (
                <div
                  style={{
                    width: Math.round(virtualW * previewScale),
                    height: Math.round(virtualH * previewScale),
                  }}
                  className="relative shrink-0 shadow-2xl rounded-md overflow-hidden"
                >
                  <div
                    onPointerDown={() => editLayout && setSelectedObjKey(null)}
                    className={`relative rounded-md border overflow-hidden ${pageBg}`}
                    style={{
                      width: virtualW,
                      height: virtualH,
                      transform: `scale(${previewScale})`,
                      transformOrigin: 'top left',
                      fontFamily:
                        template.format === 'pptx'
                          ? 'Calibri, system-ui, sans-serif'
                          : 'Helvetica, Arial, sans-serif',
                    }}
                  >
                    {currentPage.kind === 'cover' ? (() => {
                      const ov = template.layoutOverrides;
                      const cLogoW = template.logoDataUrl ? getCoverLogoDefaultWidth() : 0.9;
                      const logoRect = resolveDocElementRect(ov, 'cover:logo', {
                        x: 0.8,
                        y: 0.75,
                        w: cLogoW,
                        h: 0.9,
                      });
                      const headerRect = resolveDocElementRect(ov, 'cover:header', {
                        x: 0.8,
                        y: template.logoDataUrl ? 1.85 : 1.5,
                        w: dims.width - 1.6,
                        h: 0.32,
                      });
                      const titleRect = resolveDocElementRect(ov, 'cover:title', {
                        x: 0.8,
                        y: template.logoDataUrl ? 2.22 : 1.9,
                        w: dims.width - 1.6,
                        h: 1.0,
                      });
                      const subRect = resolveDocElementRect(ov, 'cover:subtitle', {
                        x: 0.8,
                        y: template.logoDataUrl ? 3.25 : 2.95,
                        w: dims.width - 2.2,
                        h: 0.9,
                      });
                      const statsRect = resolveDocElementRect(ov, 'cover:stats', {
                        x: 0.8,
                        y: dims.height - 1.65,
                        w: dims.width - 1.6,
                        h: 0.82,
                      });
                      const footerRect = resolveDocElementRect(ov, 'cover:footer', {
                        x: 0.8,
                        y: dims.height - 0.45,
                        w: dims.width - 1.6,
                        h: 0.25,
                      });
                      return (
                        <>
                          <div
                            className="absolute left-0 top-0 bottom-0 pointer-events-none"
                            style={{ width: 0.22 * INCH, backgroundColor: template.accentColor }}
                          />
                          {template.logoDataUrl &&
                            renderEditableBox(
                              'cover:logo',
                              'Logo',
                              logoRect,
                              <div className="w-full h-full flex items-center justify-start">
                                <img
                                  src={template.logoDataUrl}
                                  alt="Logo"
                                  draggable={false}
                                  className="w-full h-full object-contain object-left pointer-events-none"
                                />
                              </div>
                            )}
                          {renderEditableBox(
                            'cover:header',
                            'Header',
                            headerRect,
                            <div
                              className="font-bold uppercase tracking-wider truncate pointer-events-none"
                              style={{
                                color: template.accentColor,
                                fontSize: (template.format === 'pptx' ? 12 : 11) * (96 / 72),
                              }}
                            >
                              {template.headerText || 'MicroFlow Process Report'}
                            </div>
                          )}
                          {renderEditableBox(
                            'cover:title',
                            'Title',
                            titleRect,
                            <h3
                              className="font-bold leading-tight pointer-events-none"
                              style={{
                                fontSize: (template.format === 'pptx' ? 32 : 26) * (96 / 72),
                              }}
                            >
                              {currentPage.title}
                            </h3>
                          )}
                          {renderEditableBox(
                            'cover:subtitle',
                            'Subtitle',
                            subRect,
                            <p
                              className={`${mutedText} pointer-events-none`}
                              style={{
                                fontSize: (template.format === 'pptx' ? 14 : 12) * (96 / 72),
                                lineHeight: 1.35,
                              }}
                            >
                              {currentPage.subtitle}
                            </p>
                          )}
                          {renderEditableBox(
                            'cover:stats',
                            'Summary Cards',
                            statsRect,
                            <div
                              className="w-full h-full grid grid-cols-4 pointer-events-none"
                              style={{ gap: 0.2 * INCH }}
                            >
                              {[
                                { label: currentPage.waferCardLabel || 'SUBSTRATE', value: currentPage.waferLabel },
                                { label: 'ENABLED STEPS', value: String(currentPage.stepCount) },
                                { label: 'PHOTOMASKS', value: String(currentPage.maskCount) },
                                { label: 'PROCESS SPECS', value: String(currentPage.specCount) },
                              ].map((c) => (
                                <div
                                  key={c.label}
                                  className={`border h-full overflow-hidden ${cardBg}`}
                                  style={{
                                    borderRadius: 0.08 * INCH,
                                    padding: `${0.12 * INCH}px ${0.14 * INCH}px`,
                                  }}
                                >
                                  <div
                                    className="font-bold tracking-wider truncate"
                                    style={{
                                      color: template.accentColor,
                                      fontSize: (template.format === 'pptx' ? 8 : 7.5) * (96 / 72),
                                    }}
                                  >
                                    {c.label}
                                  </div>
                                  <div
                                    className="font-semibold truncate"
                                    style={{
                                      fontSize: (template.format === 'pptx' ? 12 : 10.5) * (96 / 72),
                                      marginTop: 0.08 * INCH,
                                    }}
                                  >
                                    {c.value}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                          {template.footerText &&
                            renderEditableBox(
                              'cover:footer',
                              'Footer',
                              footerRect,
                              <div
                                className={`${mutedText} truncate pointer-events-none`}
                                style={{ fontSize: 9 * (96 / 72) }}
                              >
                                {template.footerText}
                              </div>
                            )}
                        </>
                      );
                    })() : (() => {
                      const ov = template.layoutOverrides;
                      const hLogoW = template.logoDataUrl ? getHeaderLogoDefaultWidth() : 0;
                      const titleX = template.logoDataUrl ? 0.45 + hLogoW + 0.16 : 0.45;
                      const logoRect = resolveDocElementRect(ov, 'chrome:logo', {
                        x: 0.45,
                        y: 0.19,
                        w: hLogoW || 0.38,
                        h: 0.38,
                      });
                      const headerRect = resolveDocElementRect(ov, 'chrome:header', {
                        x: titleX,
                        y: 0.18,
                        w: dims.width - titleX - 2.6,
                        h: 0.22,
                      });
                      const titleRect = resolveDocElementRect(ov, 'chrome:title', {
                        x: titleX,
                        y: 0.36,
                        w: dims.width - titleX - 1.2,
                        h: 0.32,
                      });
                      const footerRect = resolveDocElementRect(ov, 'chrome:footer', {
                        x: 0.45,
                        y: dims.height - 0.36,
                        w: dims.width - 2.2,
                        h: 0.24,
                      });
                      const pageNumRect = resolveDocElementRect(ov, 'chrome:pageNum', {
                        x: dims.width - 1.35,
                        y: dims.height - 0.36,
                        w: 0.9,
                        h: 0.24,
                      });
                      const sectionLabel =
                        currentPage.kind === 'flowchart'
                          ? currentPage.titleLabel
                          : currentPage.kind === 'steps'
                          ? currentPage.items.length === 1
                            ? `${currentPage.substrateName ? `${currentPage.substrateName} · ` : ''}${currentPage.items[0].indexLabel} · ${currentPage.items[0].title}`
                            : currentPage.pageIndexLabel
                          : currentPage.chunkLabel;

                      return (
                        <>
                          {/* Top Accent Bar */}
                          <div
                            className="absolute left-0 right-0 top-0 pointer-events-none"
                            style={{ height: 0.08 * INCH, backgroundColor: template.accentColor }}
                          />
                          {/* Header Chrome */}
                          {template.logoDataUrl &&
                            renderEditableBox(
                              'chrome:logo',
                              'Header Logo',
                              logoRect,
                              <div className="w-full h-full flex items-center justify-start">
                                <img
                                  src={template.logoDataUrl}
                                  alt="Logo"
                                  draggable={false}
                                  className="w-full h-full object-contain object-left pointer-events-none"
                                />
                              </div>
                            )}
                          {renderEditableBox(
                            'chrome:header',
                            'Header Text',
                            headerRect,
                            <div
                              className="font-bold uppercase tracking-wider truncate pointer-events-none"
                              style={{
                                color: template.accentColor,
                                fontSize: (template.format === 'pptx' ? 9 : 8.5) * (96 / 72),
                              }}
                            >
                              {template.headerText || documentTitle}
                            </div>
                          )}
                          {renderEditableBox(
                            'chrome:title',
                            'Slide Title',
                            titleRect,
                            <div
                              className="font-bold leading-tight truncate pointer-events-none"
                              style={{
                                fontSize: (template.format === 'pptx' ? 16 : 14) * (96 / 72),
                              }}
                            >
                              {sectionLabel}
                            </div>
                          )}

                          {/* Page Content */}
                          {currentPage.kind === 'flowchart' && flowchartPreviewSvg && (() => {
                            const r = resolveDocElementRect(ov, 'flowchart:canvas', {
                              x: 0.45,
                              y: 0.82,
                              w: dims.width - 0.9,
                              h: dims.height - 1.38,
                            });
                            return renderEditableBox(
                              'flowchart:canvas',
                              'Process Flow Chart',
                              r,
                              <div
                                className="w-full h-full flex items-center justify-center overflow-hidden pointer-events-none"
                                dangerouslySetInnerHTML={{
                                  __html: flowchartPreviewSvg.replace(
                                    '<svg ',
                                    '<svg style="width:100%;height:100%;object-fit:contain;" '
                                  ),
                                }}
                              />
                            );
                          })()}

                          {currentPage.kind === 'steps' && (() => {
                            const rects = getGridRects(
                              0.45,
                              0.82,
                              dims.width - 0.9,
                              dims.height - 1.38,
                              currentPage.items.length,
                              0.22
                            );
                            return currentPage.items.map((item, i) => {
                              const key = `step:${previewIndex}:${i}`;
                              const r = resolveDocElementRect(ov, key, rects[i]);
                              const rendered = renderBatchStepSvg(
                                item,
                                currentPage.flow || flow,
                                batchPreviewOpts,
                                currentPage.globalBounds ?? docData.globalBounds
                              );
                              return renderEditableBox(
                                key,
                                `${item.indexLabel}`,
                                r,
                                <div
                                  className="w-full h-full flex items-center justify-center overflow-hidden pointer-events-none"
                                  dangerouslySetInnerHTML={{
                                    __html: rendered.svg.replace(
                                      '<svg ',
                                      '<svg style="width:100%;height:100%;object-fit:contain;" '
                                    ),
                                  }}
                                />
                              );
                            });
                          })()}

                          {currentPage.kind === 'params' && (() => {
                            const tRect = resolveDocElementRect(ov, 'table:params', {
                              x: 0.45,
                              y: 0.85,
                              w: dims.width - 0.9,
                              h: Math.max(1.2, dims.height - 1.4),
                            });
                            const colPcts = template.includeNotes
                              ? [4, 21, 9, 6, 31, 14, 15]
                              : [5, 24, 10, 7, 38, 16];
                            const cellFontPx =
                              (template.format === 'pptx' ? 9 : 7.5) * (96 / 72);
                            const headFontPx =
                              (template.format === 'pptx' ? 9 : 8) * (96 / 72);
                            return renderEditableBox(
                              'table:params',
                              'Parameters Table',
                              tRect,
                              <div className={`w-full overflow-hidden border pointer-events-none ${pageBorder}`}>
                                <table
                                  className="w-full table-fixed border-collapse"
                                  style={{ fontSize: cellFontPx }}
                                >
                                  <colgroup>
                                    {colPcts.map((pct, ci) => (
                                      <col key={ci} style={{ width: `${pct}%` }} />
                                    ))}
                                  </colgroup>
                                  <thead>
                                    <tr
                                      style={{
                                        backgroundColor: template.accentColor,
                                        fontSize: headFontPx,
                                        height: 0.3 * INCH,
                                      }}
                                      className="text-white"
                                    >
                                      <th className="text-left px-2 font-semibold">#</th>
                                      <th className="text-left px-2 font-semibold">Step</th>
                                      <th className="text-left px-2 font-semibold">Type</th>
                                      <th className="text-left px-2 font-semibold">Side</th>
                                      <th className="text-left px-2 font-semibold">Key Parameters</th>
                                      <th className="text-left px-2 font-semibold">Tool</th>
                                      {template.includeNotes && (
                                        <th className="text-left px-2 font-semibold">Notes</th>
                                      )}
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {currentPage.rows.map((row, idx) => {
                                      const isAltRow = row.title.includes('[Alt:');
                                      return (
                                      <tr
                                        key={idx}
                                        className={`border-t ${pageBorder} ${
                                          isAltRow
                                            ? isDark
                                              ? 'bg-purple-950/35'
                                              : 'bg-purple-50/75'
                                            : idx % 2 === 1
                                            ? isDark
                                              ? 'bg-slate-800/60'
                                              : 'bg-slate-50'
                                            : ''
                                        }`}
                                        style={{ height: 0.42 * INCH }}
                                      >
                                        <td className="px-2 py-1 font-mono align-middle truncate">
                                          {row.stepLabel}
                                        </td>
                                        <td className="px-2 py-1 font-semibold align-middle leading-snug">
                                          {row.title}
                                        </td>
                                        <td className={`px-2 py-1 align-middle truncate ${mutedText}`}>
                                          {row.type}
                                        </td>
                                        <td className={`px-2 py-1 align-middle truncate ${mutedText}`}>
                                          {row.side}
                                        </td>
                                        <td className="px-2 py-1 align-middle leading-snug">
                                          {row.summary}
                                        </td>
                                        <td className={`px-2 py-1 align-middle leading-snug ${mutedText}`}>
                                          {row.tool}
                                        </td>
                                        {template.includeNotes && (
                                          <td className={`px-2 py-1 align-middle leading-snug ${mutedText}`}>
                                            {row.notes}
                                          </td>
                                        )}
                                      </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            );
                          })()}

                          {currentPage.kind === 'specs' && (() => {
                            const tRect = resolveDocElementRect(ov, 'table:specs', {
                              x: 0.45,
                              y: 0.85,
                              w: dims.width - 0.9,
                              h: Math.max(1.2, dims.height - 1.4),
                            });
                            const colPcts = [27, 16, 9, 9, 9, 8, 22];
                            const cellFontPx =
                              (template.format === 'pptx' ? 9.5 : 7.8) * (96 / 72);
                            const headFontPx =
                              (template.format === 'pptx' ? 9.5 : 8) * (96 / 72);
                            return renderEditableBox(
                              'table:specs',
                              'Specifications Table',
                              tRect,
                              <div className={`w-full overflow-hidden border pointer-events-none ${pageBorder}`}>
                                <table
                                  className="w-full table-fixed border-collapse"
                                  style={{ fontSize: cellFontPx }}
                                >
                                  <colgroup>
                                    {colPcts.map((pct, ci) => (
                                      <col key={ci} style={{ width: `${pct}%` }} />
                                    ))}
                                  </colgroup>
                                  <thead>
                                    <tr
                                      style={{
                                        backgroundColor: template.accentColor,
                                        fontSize: headFontPx,
                                        height: 0.3 * INCH,
                                      }}
                                      className="text-white"
                                    >
                                      <th className="text-left px-2 font-semibold">Specification</th>
                                      <th className="text-left px-2 font-semibold">Category</th>
                                      <th className="text-right px-2 font-semibold">LSL</th>
                                      <th className="text-right px-2 font-semibold">Target</th>
                                      <th className="text-right px-2 font-semibold">USL</th>
                                      <th className="text-left px-2 font-semibold">Unit</th>
                                      <th className="text-left px-2 font-semibold">Metrology</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {currentPage.rows.map((row, idx) => (
                                      <tr
                                        key={idx}
                                        className={`border-t ${pageBorder} ${
                                          idx % 2 === 1
                                            ? isDark
                                              ? 'bg-slate-800/60'
                                              : 'bg-slate-50'
                                            : ''
                                        }`}
                                        style={{ height: 0.36 * INCH }}
                                      >
                                        <td className="px-2 py-1 font-semibold align-middle truncate">
                                          {row.name}
                                        </td>
                                        <td className={`px-2 py-1 align-middle truncate ${mutedText}`}>
                                          {row.category}
                                        </td>
                                        <td className="px-2 py-1 text-right font-mono align-middle">
                                          {row.lsl}
                                        </td>
                                        <td
                                          className="px-2 py-1 text-right font-mono font-semibold align-middle"
                                          style={{ color: template.accentColor }}
                                        >
                                          {row.target}
                                        </td>
                                        <td className="px-2 py-1 text-right font-mono align-middle">
                                          {row.usl}
                                        </td>
                                        <td className={`px-2 py-1 align-middle truncate ${mutedText}`}>
                                          {row.unit}
                                        </td>
                                        <td className={`px-2 py-1 align-middle truncate ${mutedText}`}>
                                          {row.metrology}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            );
                          })()}

                          {/* Footer Divider Line */}
                          <div
                            className={`absolute border-t pointer-events-none ${pageBorder}`}
                            style={{
                              left: 0.45 * INCH,
                              right: 0.45 * INCH,
                              bottom: 0.42 * INCH,
                            }}
                          />
                          {template.footerText &&
                            renderEditableBox(
                              'chrome:footer',
                              'Footer',
                              footerRect,
                              <div
                                className={`${mutedText} truncate pointer-events-none`}
                                style={{
                                  fontSize: (template.format === 'pptx' ? 8.5 : 7.5) * (96 / 72),
                                }}
                              >
                                {template.footerText}
                              </div>
                            )}
                          {template.showPageNumbers &&
                            renderEditableBox(
                              'chrome:pageNum',
                              'Page Number',
                              pageNumRect,
                              <div
                                className={`${mutedText} font-mono text-right pointer-events-none`}
                                style={{
                                  fontSize: (template.format === 'pptx' ? 8.5 : 7.5) * (96 / 72),
                                }}
                              >
                                {previewIndex + 1} / {pages.length}
                              </div>
                            )}
                        </>
                      );
                    })()}
                  </div>
                </div>
              ) : (
                <div className="text-center text-slate-400 text-sm">
                  No sections selected. Enable at least one section on the left to preview.
                </div>
              )}
            </div>

            {/* Page Strip */}
            {pages.length > 1 && (
              <div className="flex items-center gap-1.5 px-4 py-2 border-t border-slate-800/80 bg-slate-900/50 overflow-x-auto shrink-0">
                {pages.map((p, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setPreviewIndex(idx)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap border transition-colors ${
                      idx === previewIndex
                        ? 'bg-sky-600/25 border-sky-500 text-sky-200'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {idx + 1}. {getPageLabel(p)}
                  </button>
                ))}
              </div>
            )}
          </main>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-slate-800 bg-slate-950/70 shrink-0">
          <div className="flex items-center gap-3 text-xs min-w-0">
            <span className="text-slate-300 font-medium whitespace-nowrap">
              {pages.length} {template.format === 'pptx' ? (pages.length === 1 ? 'slide' : 'slides') : (pages.length === 1 ? 'page' : 'pages')}
            </span>
            <span className="text-slate-600">·</span>
            <span className="text-slate-400 whitespace-nowrap">
              {template.graphicMode === 'png'
                ? `PNG ${template.pngScale}× (${template.renderMode})`
                : 'Vector Solid'}
            </span>
            {progress && (
              <span className="flex items-center gap-1.5 text-sky-300 truncate">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                {progress.label}
              </span>
            )}
            {errorMsg && (
              <span className="flex items-center gap-1.5 text-rose-300 truncate">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                {errorMsg}
              </span>
            )}
            {successMsg && (
              <span className="flex items-center gap-1.5 text-emerald-300 truncate">
                <Check className="w-3.5 h-3.5 shrink-0" />
                {successMsg}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 transition-colors"
            >
              Close
            </button>
            <button
              type="button"
              disabled={exporting || pages.length === 0}
              onClick={handleExport}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-xs font-semibold text-white shadow-sm transition-colors"
            >
              {exporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileDown className="w-3.5 h-3.5" />
              )}
              {exporting
                ? 'Exporting...'
                : `Download .${template.format.toUpperCase()}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
