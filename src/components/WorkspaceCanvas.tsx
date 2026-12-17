import React, { useMemo, useState, useEffect, useRef, useCallback } from 'react';
import JSZip from 'jszip';
import {
  Download,
  RefreshCw,
  Maximize2,
  AlertTriangle,
  Loader2,
  X,
  FileText,
  Clock,
  Trash2,
  Archive,
  SlidersHorizontal,
  Upload,
  Image as ImageIcon,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  ChevronDown,
  Sparkles,
  Folder,
  Eye,
  EyeOff,
  ShieldCheck,
  ShieldAlert,
} from 'lucide-react';
import type {
  TranslationMode,
  TranslationResultItem,
  UploadedImage,
} from '../types';
import { convertDataUriFormat, inferImageFormatFromSource } from '../utils/imageResize';
import { CompareSlider } from './CompareSlider';
import { SAMPLE_IMAGES, type SampleImageItem } from '../data/sampleImages';

interface WorkspaceCanvasProps {
  mode: TranslationMode;
  sourceImages: UploadedImage[];
  activeSourceImage: UploadedImage | null;
  results: TranslationResultItem[];
  isGenerating: boolean;
  onSelectPreviewImage: (id: string) => void;
  onSelectFiles: (files: FileList | File[], behavior?: 'auto' | 'append') => void;
  onLoadSampleImage: (sample: SampleImageItem) => void;
  loadingSampleId: string | null;
  onRetryItem: (item: TranslationResultItem) => void;
  onRegenerateInNewProject: (item: TranslationResultItem) => void;
  onToggleExcludeItem: (item: TranslationResultItem) => void;
  onRetryFailed: () => void;
  onRemoveSourceImage: (id?: string) => void;
  onTriggerUpload: () => void;
  onOpenSettings: () => void;
}

function buildExportFileBase(item: TranslationResultItem): string {
  const safeBase =
    item.sourceImageName
      .replace(/\.[^/.]+$/, '')
      .replace(/[^\w\u4e00-\u9fa5-]+/g, '_') || 'image';
  const variantSuffix = item.variantIndex > 1 ? `_v${item.variantIndex}` : '';
  return `${safeBase}_${item.language.code}${variantSuffix}_${item.resolution}`;
}

function buildExportFileName(item: TranslationResultItem): string {
  const ext = inferImageFormatFromSource(item.sourceDataUri, item.sourceImageName);
  return `${buildExportFileBase(item)}.${ext}`;
}

async function triggerFileDownload(url: string, filename: string) {
  try {
    if (url.startsWith('data:')) {
      const resp = await fetch(url);
      const blob = await resp.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
      return;
    }
  } catch {
    // fallback below
  }
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export const WorkspaceCanvas: React.FC<WorkspaceCanvasProps> = ({
  mode,
  sourceImages,
  activeSourceImage,
  results,
  isGenerating,
  onSelectPreviewImage,
  onSelectFiles,
  onLoadSampleImage,
  loadingSampleId,
  onRetryItem,
  onRegenerateInNewProject,
  onToggleExcludeItem,
  onRetryFailed,
  onRemoveSourceImage,
  onTriggerUpload,
  onOpenSettings,
}) => {
  const sourceImage = activeSourceImage;
  const isManyToOne = mode === 'many-to-one';
  const [selectedSourceFilter, setSelectedSourceFilter] = useState<string>('all');
  const [selectedLangFilter, setSelectedLangFilter] = useState<string>('all');
  const [lightboxItemId, setLightboxItemId] = useState<string | null>(null);
  const lightboxItem = useMemo(
    () => (lightboxItemId ? results.find((r) => r.id === lightboxItemId) || null : null),
    [lightboxItemId, results]
  );
  const setLightboxItem = useCallback((item: TranslationResultItem | null) => {
    setLightboxItemId(item ? item.id : null);
    setShowQcDetails(false);
  }, []);
  const [showPromptPanel, setShowPromptPanel] = useState(false);
  const [showQcDetails, setShowQcDetails] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [zipMenuOpen, setZipMenuOpen] = useState(false);
  const [stageDragging, setStageDragging] = useState(false);
  const [modelMenu, setModelMenu] = useState<{
    key: string;
    left: number;
    width: number;
    top?: number;
    bottom?: number;
  } | null>(null);

  const toggleModelMenu = (
    e: React.MouseEvent<HTMLButtonElement>,
    key: string,
    preferCenter = false
  ) => {
    e.stopPropagation();
    if (modelMenu?.key === key) {
      setModelMenu(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const width = Math.min(312, window.innerWidth - 24);
    const rawLeft = preferCenter ? rect.left + rect.width / 2 - width / 2 : rect.right - width;
    const left = Math.max(12, Math.min(rawLeft, window.innerWidth - width - 12));
    const openUpward = rect.top > 260 || window.innerHeight - rect.bottom < 220;
    setModelMenu(
      openUpward
        ? { key, left, width, bottom: window.innerHeight - rect.top + 6 }
        : { key, left, width, top: rect.bottom + 6 }
    );
  };

  // Inline zoom & pan state for State 2 (pre-generation source preview)
  const [previewScale, setPreviewScale] = useState(1);
  const [previewOffset, setPreviewOffset] = useState({ x: 0, y: 0 });
  const [previewPanning, setPreviewPanning] = useState(false);
  const panStartRef = useRef({ x: 0, y: 0, ox: 0, oy: 0 });

  useEffect(() => {
    setPreviewScale(1);
    setPreviewOffset({ x: 0, y: 0 });
    setPreviewPanning(false);
  }, [sourceImage?.id]);

  const applyPreviewScale = (next: number) => {
    const clamped = Math.min(5, Math.max(1, Number(next.toFixed(2))));
    setPreviewScale(clamped);
    if (clamped <= 1) {
      setPreviewOffset({ x: 0, y: 0 });
    }
  };

  // ESC closes comparison lightbox
  useEffect(() => {
    if (!lightboxItem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxItem(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxItem]);

  // Close per-card model picker on outside click, scroll, resize, or ESC
  useEffect(() => {
    if (!modelMenu) return;
    const close = () => setModelMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModelMenu(null);
    };
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [modelMenu]);

  // Close zip grouping dropdown on outside click or ESC
  useEffect(() => {
    if (!zipMenuOpen) return;
    const close = () => setZipMenuOpen(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZipMenuOpen(false);
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [zipMenuOpen]);

  const uniqueSources = useMemo(() => {
    const thumbById = new Map(sourceImages.map((s) => [s.id, s]));
    const map = new Map<
      string,
      { id: string; name: string; dataUri: string; width?: number; height?: number }
    >();
    for (const r of results) {
      if (!map.has(r.sourceImageId)) {
        const src = thumbById.get(r.sourceImageId);
        map.set(r.sourceImageId, {
          id: r.sourceImageId,
          name: r.sourceImageName,
          dataUri: src?.dataUri || r.sourceDataUri,
          width: src?.width || r.sourceWidth,
          height: src?.height || r.sourceHeight,
        });
      }
    }
    return Array.from(map.values());
  }, [results, sourceImages]);

  const uniqueLanguages = useMemo(() => {
    const map = new Map<string, TranslationResultItem['language']>();
    for (const r of results) {
      if (!map.has(r.language.code)) {
        map.set(r.language.code, r.language);
      }
    }
    return Array.from(map.values());
  }, [results]);

  // Keep filters valid if project changes
  useEffect(() => {
    if (
      selectedSourceFilter !== 'all' &&
      !uniqueSources.some((s) => s.id === selectedSourceFilter)
    ) {
      setSelectedSourceFilter('all');
    }
  }, [uniqueSources, selectedSourceFilter]);

  useEffect(() => {
    if (
      selectedLangFilter !== 'all' &&
      !uniqueLanguages.some((l) => l.code === selectedLangFilter)
    ) {
      setSelectedLangFilter('all');
    }
  }, [uniqueLanguages, selectedLangFilter]);

  const filteredResults = useMemo(
    () =>
      results.filter(
        (r) =>
          (selectedSourceFilter === 'all' || r.sourceImageId === selectedSourceFilter) &&
          (selectedLangFilter === 'all' || r.language.code === selectedLangFilter)
      ),
    [results, selectedSourceFilter, selectedLangFilter]
  );

  const groupedBySource = useMemo(() => {
    if (
      uniqueSources.length <= 1 ||
      selectedSourceFilter !== 'all' ||
      selectedLangFilter !== 'all'
    ) {
      return null;
    }
    return uniqueSources
      .map((src) => ({
        source: src,
        items: filteredResults.filter((r) => r.sourceImageId === src.id),
      }))
      .filter((g) => g.items.length > 0);
  }, [uniqueSources, selectedSourceFilter, selectedLangFilter, filteredResults]);

  const successResults = useMemo(
    () => results.filter((r) => r.status === 'success' && r.outputUrl),
    [results]
  );

  const exportableResults = useMemo(
    () => successResults.filter((r) => !r.excluded),
    [successResults]
  );

  const excludedCount = successResults.length - exportableResults.length;

  const errorResults = useMemo(
    () => results.filter((r) => r.status === 'error'),
    [results]
  );

  const qcPendingCount = useMemo(
    () => results.filter((r) => r.status === 'success' && r.qcStatus === 'pending').length,
    [results]
  );

  const handleDownloadSingleImage = useCallback(async (item: TranslationResultItem) => {
    if (!item.outputUrl) return;
    const targetFormat = inferImageFormatFromSource(item.sourceDataUri, item.sourceImageName);
    const converted = await convertDataUriFormat(item.outputUrl, targetFormat);
    await triggerFileDownload(converted.dataUri, `${buildExportFileBase(item)}.${converted.ext}`);
  }, []);

  const handleDownloadAllZip = async (groupMode: 'language' | 'source') => {
    if (exportableResults.length === 0 || zipping) return;
    setZipMenuOpen(false);
    setZipping(true);
    try {
      const zip = new JSZip();
      const usedPaths = new Map<string, number>();

      // Precompute stable folder names per source image (prefixed with index when multiple sources)
      const sourceFolderById = new Map<string, string>();
      uniqueSources.forEach((src, idx) => {
        const cleanBase =
          src.name
            .replace(/\.[^/.]+$/, '')
            .replace(/[^\w\u4e00-\u9fa5-]+/g, '_') || `image_${idx + 1}`;
        sourceFolderById.set(
          src.id,
          uniqueSources.length > 1 ? `${idx + 1}_${cleanBase}` : cleanBase
        );
      });

      for (const item of exportableResults) {
        if (!item.outputUrl) continue;
        const targetFormat = inferImageFormatFromSource(item.sourceDataUri, item.sourceImageName);
        const converted = await convertDataUriFormat(item.outputUrl, targetFormat);
        const resp = await fetch(converted.dataUri);
        if (!resp.ok) continue;
        const blob = await resp.blob();
        const ext = converted.ext;
        const baseName = buildExportFileBase(item);
        const folderName =
          groupMode === 'source'
            ? sourceFolderById.get(item.sourceImageId) || 'image'
            : item.language.code;
        let filename = `${baseName}.${ext}`;
        let entryPath = `${folderName}/${filename}`;
        const dupCount = usedPaths.get(entryPath) || 0;
        usedPaths.set(entryPath, dupCount + 1);
        if (dupCount > 0) {
          filename = `${baseName}_${dupCount + 1}.${ext}`;
          entryPath = `${folderName}/${filename}`;
        }
        zip.file(entryPath, blob);
      }
      const content = await zip.generateAsync({ type: 'blob' });
      const blobUrl = URL.createObjectURL(content);
      const zipPrefix = groupMode === 'source' ? 'translated-by-source' : 'translated-by-lang';
      triggerFileDownload(blobUrl, `${zipPrefix}-${Date.now()}.zip`);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
    } finally {
      setZipping(false);
    }
  };

  // State 1: Studio Architectural Grid Empty Workspace
  if (!sourceImage && results.length === 0) {
    return (
      <main
        onDragOver={(e) => {
          e.preventDefault();
          setStageDragging(true);
        }}
        onDragLeave={() => setStageDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setStageDragging(false);
          if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            onSelectFiles(e.dataTransfer.files, 'auto');
          }
        }}
        className="relative flex-1 flex flex-col items-center p-5 sm:p-8 lg:p-10 min-w-0 lg:h-full lg:overflow-auto studio-dot-grid"
      >
        {/* Full-canvas drag highlight */}
        {stageDragging && (
          <div className="pointer-events-none absolute inset-4 rounded-2xl border-2 border-dashed border-[#0F766E] bg-teal-50/40 z-20 flex items-center justify-center">
            <div className="px-4 py-2 rounded-xl bg-white shadow-md border border-[#CBE3DF] text-[13px] font-semibold text-[#0F766E] inline-flex items-center gap-2">
              <Upload className="w-4 h-4" />
              松开即可加载图片到工作区
            </div>
          </div>
        )}

        <div className="w-full max-w-xl my-auto flex flex-col items-center text-center">
          {/* Top micro tagline */}
          <div className="text-[10.5px] font-mono uppercase tracking-[0.2em] text-[#71717A] mb-5">
            AI IMAGE TRANSLATION
          </div>

          {/* Centered Studio Brand Icon */}
          <img
            src="/brand-icon.png"
            alt="Image Translate"
            onClick={onTriggerUpload}
            className="w-16 h-16 object-contain cursor-pointer hover:scale-[1.03] active:scale-[0.98] transition-transform mb-6 drop-shadow-[0_6px_12px_rgba(24,24,27,0.12)]"
          />

          {/* Hero Headline & Subtitle */}
          <h2 className="text-[22px] sm:text-[25px] font-semibold tracking-tight text-[#18181B] text-balance">
            一键图片多语言本地化
          </h2>
          <p className="text-[13px] text-[#71717A] mt-2 leading-relaxed text-pretty max-w-lg">
            拖入或上传 1 张图片自动进入「单图模式」，多张图片自动进入「多图模式」
          </p>

          {/* Compact 3-Step Flow Hint */}
          <div className="mt-5 flex flex-wrap items-center justify-center gap-x-5 gap-y-1.5 text-[11.5px] text-[#71717A]">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-4 h-4 rounded-full bg-white border border-[#DCDCD6] text-[10px] font-mono font-semibold text-[#52524E] inline-flex items-center justify-center">
                1
              </span>
              上传源图片
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-4 h-4 rounded-full bg-white border border-[#DCDCD6] text-[10px] font-mono font-semibold text-[#52524E] inline-flex items-center justify-center">
                2
              </span>
              右侧选择语种与参数
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-4 h-4 rounded-full bg-white border border-[#DCDCD6] text-[10px] font-mono font-semibold text-[#52524E] inline-flex items-center justify-center">
                3
              </span>
              生成并对比下载
            </span>
          </div>

          {/* Primary Action Button Cluster */}
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={onTriggerUpload}
              className="h-10 px-5 rounded-xl btn-studio-primary text-[13.5px] font-medium inline-flex items-center gap-2 cursor-pointer"
            >
              <ImageIcon className="w-4 h-4" />
              选择本地图片
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="h-10 px-4 rounded-xl bg-white hover:bg-[#FAFAF8] border border-[#E5E5E0] hover:border-[#CFCFC8] text-[#27272A] text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#71717A]" />
              配置模型与 Key
            </button>
          </div>

          {/* Lightweight Sample Image Quick-Try Row */}
          <div className="mt-4 flex flex-wrap items-center justify-center gap-1 text-[12px] text-[#71717A]">
            <span>试试示例图片：</span>
            {SAMPLE_IMAGES.map((sample, idx) => (
              <React.Fragment key={sample.id}>
                {idx > 0 && (
                  <span className="text-[#D4D4CE] select-none" aria-hidden="true">
                    /
                  </span>
                )}
                <button
                  type="button"
                  disabled={loadingSampleId !== null}
                  onClick={() => onLoadSampleImage(sample)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[#52524E] hover:text-[#0F766E] hover:bg-white/90 border border-transparent hover:border-[#CBE3DF] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-wait"
                >
                  {loadingSampleId === sample.id && (
                    <Loader2 className="w-3 h-3 animate-spin text-[#0F766E]" />
                  )}
                  <span>{sample.label}</span>
                </button>
              </React.Fragment>
            ))}
          </div>
        </div>
      </main>
    );
  }

  // State 2: Uploaded Source Preview (before generation) with inline wheel zoom & pan
  if (sourceImage && results.length === 0) {
    return (
      <main
        onDragOver={(e) => {
          e.preventDefault();
          setStageDragging(true);
        }}
        onDragLeave={() => setStageDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setStageDragging(false);
          if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            onSelectFiles(
              e.dataTransfer.files,
              isManyToOne ? 'append' : 'auto'
            );
          }
        }}
        className="relative flex-1 flex flex-col min-w-0 lg:h-full lg:overflow-hidden studio-dot-grid"
      >
        {stageDragging && (
          <div className="pointer-events-none absolute inset-4 rounded-2xl border-2 border-dashed border-[#0F766E] bg-teal-50/40 z-20 flex items-center justify-center">
            <div className="px-4 py-2 rounded-xl bg-white shadow-md border border-[#CBE3DF] text-[13px] font-semibold text-[#0F766E] inline-flex items-center gap-2">
              <Upload className="w-4 h-4" />
              {isManyToOne ? '松开即可追加到多图队列' : '松开即可加载图片（多图将自动切到多图模式）'}
            </div>
          </div>
        )}
        {isManyToOne && sourceImages.length > 1 && (
          <div className="px-4 py-2 bg-[#FAFAF8] border-b border-[#EFEFEC] flex items-center gap-2 overflow-x-auto shrink-0">
            <span className="text-[11.5px] font-medium text-[#71717A] shrink-0">
              待翻译队列 ({sourceImages.length} 张)
            </span>
            {sourceImages.map((img, idx) => {
              const active = sourceImage.id === img.id;
              return (
                <button
                  key={img.id}
                  type="button"
                  onClick={() => onSelectPreviewImage(img.id)}
                  title={img.name}
                  className={`px-2 py-1 rounded-lg border text-[11.5px] inline-flex items-center gap-1.5 shrink-0 max-w-[180px] transition-colors cursor-pointer ${
                    active
                      ? 'border-[#0F766E] bg-white text-[#0F766E] font-semibold shadow-2xs'
                      : 'border-[#E5E5E0] bg-white/70 hover:bg-white text-[#52524E]'
                  }`}
                >
                  <img
                    src={img.dataUri}
                    alt={img.name}
                    className="w-4 h-4 rounded object-cover shrink-0 border border-black/10"
                  />
                  <span className="truncate">
                    {idx + 1}. {img.name}
                  </span>
                </button>
              );
            })}
          </div>
        )}
        <div className="min-h-11 py-1.5 px-4 bg-white border-b border-[#EFEFEC] flex flex-wrap items-center justify-between gap-2 text-[12.5px] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-semibold text-[#18181B] shrink-0">待翻译原图</span>
            <span className="text-[11.5px] font-mono text-[#71717A] truncate">
              {sourceImage.name} · {sourceImage.width}×{sourceImage.height}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="hidden lg:inline text-[11px] text-[#A1A1AA]">
              滚轮缩放{previewScale > 1 ? ' · 拖拽平移' : ''}
            </span>
            <div className="inline-flex items-center rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] p-0.5">
              <button
                type="button"
                disabled={previewScale <= 1}
                onClick={() => applyPreviewScale(previewScale - 0.5)}
                title="缩小"
                className="w-6 h-6 rounded-md hover:bg-[#EFEFEC] text-[#3F3F46] flex items-center justify-center cursor-pointer disabled:opacity-40"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => applyPreviewScale(1)}
                title="重置为 100%"
                className="px-1.5 text-[11.5px] font-mono text-[#18181B] min-w-[44px] text-center hover:text-[#0F766E] cursor-pointer"
              >
                {Math.round(previewScale * 100)}%
              </button>
              <button
                type="button"
                disabled={previewScale >= 5}
                onClick={() => applyPreviewScale(previewScale + 0.5)}
                title="放大"
                className="w-6 h-6 rounded-md hover:bg-[#EFEFEC] text-[#3F3F46] flex items-center justify-center cursor-pointer disabled:opacity-40"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              {previewScale > 1 && (
                <button
                  type="button"
                  onClick={() => applyPreviewScale(1)}
                  title="恢复原比例"
                  className="w-6 h-6 rounded-md hover:bg-[#EFEFEC] text-[#71717A] hover:text-[#18181B] flex items-center justify-center cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => onRemoveSourceImage(sourceImage.id)}
              className="px-2.5 py-1 rounded-lg border border-[#E5E5E0] bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-600 text-[#52524E] text-[12px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              移除
            </button>
          </div>
        </div>

        <div
          onWheel={(e) => {
            e.preventDefault();
            const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
            applyPreviewScale(previewScale * factor);
          }}
          onDoubleClick={() => applyPreviewScale(previewScale > 1 ? 1 : 2)}
          onPointerDown={(e) => {
            if (previewScale <= 1) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setPreviewPanning(true);
            panStartRef.current = {
              x: e.clientX,
              y: e.clientY,
              ox: previewOffset.x,
              oy: previewOffset.y,
            };
          }}
          onPointerMove={(e) => {
            if (!previewPanning) return;
            setPreviewOffset({
              x: panStartRef.current.ox + (e.clientX - panStartRef.current.x),
              y: panStartRef.current.oy + (e.clientY - panStartRef.current.y),
            });
          }}
          onPointerUp={() => setPreviewPanning(false)}
          onPointerCancel={() => setPreviewPanning(false)}
          className={`relative flex-1 min-h-[300px] w-full checker-bg flex items-center justify-center overflow-hidden select-none touch-none ${
            previewScale > 1
              ? previewPanning
                ? 'cursor-grabbing'
                : 'cursor-grab'
              : 'cursor-zoom-in'
          }`}
        >
          <img
            src={sourceImage.dataUri}
            alt={sourceImage.name}
            draggable={false}
            style={{
              transform: `translate3d(${previewOffset.x}px, ${previewOffset.y}px, 0) scale(${previewScale})`,
              transition: previewPanning ? 'none' : 'transform 120ms ease-out',
            }}
            className="max-h-full max-w-full object-contain pointer-events-none"
          />
        </div>
      </main>
    );
  }

  const renderRegenerateMenu = (item: TranslationResultItem, menuKey: string) => {
    if (!modelMenu || modelMenu.key !== menuKey) return null;
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          left: modelMenu.left,
          width: modelMenu.width,
          top: modelMenu.top,
          bottom: modelMenu.bottom,
        }}
        className="fixed rounded-xl bg-white border border-[#E2E2DC] shadow-2xl p-1.5 z-50 text-left space-y-1.5"
      >
        {/* Option 1: Immediate in-place regenerate */}
        <button
          type="button"
          disabled={isGenerating}
          onClick={() => {
            setModelMenu(null);
            onRetryItem(item);
          }}
          className="w-full px-2.5 py-2 rounded-lg bg-[#FAFAF8] hover:bg-teal-50/80 border border-[#EFEFEC] hover:border-[#CBE3DF] flex items-start gap-2 text-left transition-colors disabled:opacity-40 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5 mt-0.5 text-[#0F766E] shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="text-[12px] font-semibold text-[#18181B]">立即重新生成</div>
            <div className="text-[10.5px] text-[#71717A] mt-0.5">
              严格沿用原参数与原模型原地重绘
            </div>
          </div>
        </button>

        {/* Option 2: Open a brand-new single-image project for flexible regeneration */}
        <button
          type="button"
          disabled={isGenerating}
          onClick={() => {
            setModelMenu(null);
            onRegenerateInNewProject(item);
          }}
          className="w-full px-2.5 py-2 rounded-lg bg-white hover:bg-teal-50/80 border border-[#EFEFEC] hover:border-[#CBE3DF] flex items-start gap-2 text-left transition-colors disabled:opacity-40 cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5 mt-0.5 text-[#0F766E] shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="text-[12px] font-semibold text-[#18181B]">新建单图项目重新生成</div>
            <div className="text-[10.5px] text-[#71717A] mt-0.5">
              载入原图与语种，可自由调整模型或右侧配置后再开始
            </div>
          </div>
        </button>
      </div>
    );
  };

  const renderResultCard = (item: TranslationResultItem) => {
    const exportFileName = buildExportFileName(item);
    const isExcluded = item.status === 'success' && Boolean(item.excluded);
    return (
      <div
        key={item.id}
        className={`rounded-xl border overflow-hidden flex flex-col transition-all ${
          isExcluded
            ? 'bg-[#EFEFEA] border-dashed border-[#C7C7BF]'
            : 'bg-white border-[#E5E5E0]'
        }`}
      >
        {/* Card Header */}
        <div
          className={`h-10 px-3.5 border-b flex items-center justify-between gap-2 shrink-0 transition-colors ${
            isExcluded
              ? 'bg-[#EFEFEA] border-[#E0E0D8]'
              : 'border-[#EFEFEC]'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`text-[12.5px] font-semibold shrink-0 ${
                isExcluded ? 'text-[#8A8A84] line-through' : 'text-[#18181B]'
              }`}
            >
              {item.language.name}
            </span>
            {item.language.nativeName && item.language.nativeName !== item.language.name && (
              <span
                className={`text-[11px] truncate ${
                  isExcluded ? 'text-[#A1A1AA]' : 'text-[#71717A]'
                }`}
              >
                {item.language.nativeName}
              </span>
            )}
            {item.variantIndex > 1 && (
              <span className="text-[10.5px] font-mono px-1.5 rounded bg-[#F4F4F2] text-[#71717A] shrink-0">
                #{item.variantIndex}
              </span>
            )}
            {item.status === 'success' && item.qcStatus === 'pending' && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-teal-50 border border-[#CBE3DF] text-[10px] font-medium text-[#0F766E] shrink-0">
                <Loader2 className="w-2.5 h-2.5 animate-spin" />
                质检中
              </span>
            )}
            {item.status === 'success' && item.qcStatus === 'passed' && (
              <span
                title={item.qcSummary || 'AI 质检通过'}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200/80 text-[10px] font-medium text-emerald-700 shrink-0"
              >
                <ShieldCheck className="w-2.5 h-2.5" />
                质检通过
              </span>
            )}
            {item.status === 'success' && item.qcStatus === 'failed' && (
              <span
                title={
                  [item.qcSummary, ...(item.qcIssues || [])].filter(Boolean).join('；') ||
                  'AI 质检未通过'
                }
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-50 border border-rose-200/90 text-[10px] font-medium text-rose-700 shrink-0"
              >
                <ShieldAlert className="w-2.5 h-2.5" />
                质检未通过
              </span>
            )}
            {item.status === 'success' && item.qcStatus === 'error' && (
              <span
                title={item.qcSummary || 'AI 质检异常，未拦截导出'}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200/80 text-[10px] font-medium text-amber-700 shrink-0"
              >
                质检异常
              </span>
            )}
          </div>
          <div
            className={`flex items-center gap-1.5 shrink-0 text-[11px] font-mono tabular-nums ${
              isExcluded ? 'text-[#9A9A94]' : 'text-[#71717A]'
            }`}
          >
            {item.outputWidth && item.outputHeight ? (
              <span
                title={
                  item.rawOutputWidth &&
                  item.rawOutputHeight &&
                  (item.rawOutputWidth !== item.outputWidth ||
                    item.rawOutputHeight !== item.outputHeight)
                    ? `已对齐至原图尺寸 ${item.outputWidth}×${item.outputHeight}（模型原始输出 ${item.rawOutputWidth}×${item.rawOutputHeight}）`
                    : `输出尺寸 ${item.outputWidth}×${item.outputHeight}`
                }
                className={`px-1.5 py-0.5 rounded font-medium ${
                  isExcluded ? 'bg-[#E3E3DC] text-[#71717A]' : 'bg-teal-50/80 text-[#0F766E]'
                }`}
              >
                {item.outputWidth}×{item.outputHeight}
              </span>
            ) : (
              <span>{item.resolution}</span>
            )}
            {item.durationMs && (
              <span className="inline-flex items-center gap-0.5">
                · <Clock className="w-3 h-3" />
                {(item.durationMs / 1000).toFixed(1)}s
              </span>
            )}
            {item.status === 'success' && (
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => onToggleExcludeItem(item)}
                title={isExcluded ? '取消置灰，重新纳入打包下载' : '置灰此卡，打包下载时自动排除'}
                className={`ml-0.5 h-6 rounded-md font-sans text-[11px] font-medium inline-flex items-center justify-center gap-1 transition-colors disabled:opacity-40 cursor-pointer ${
                  isExcluded
                    ? 'px-2 bg-white border border-[#CBE3DF] text-[#0F766E] hover:bg-teal-50'
                    : 'w-6 text-[#A1A1AA] hover:text-[#18181B] hover:bg-[#F4F4F2]'
                }`}
              >
                {isExcluded ? (
                  <>
                    <Eye className="w-3 h-3" />
                    <span>恢复</span>
                  </>
                ) : (
                  <EyeOff className="w-3.5 h-3.5" />
                )}
              </button>
            )}
          </div>
        </div>

        {/* Card Body */}
        <div className="relative flex-1 min-h-[290px] checker-bg flex items-center justify-center overflow-hidden">
          {(item.status === 'queued' || item.status === 'loading') && (
            <div className="relative w-full h-full min-h-[300px] flex flex-col items-center justify-center p-6 text-center overflow-hidden">
              <img
                src={item.sourceDataUri}
                alt="processing"
                loading="lazy"
                decoding="async"
                className="absolute inset-0 w-full h-full object-cover opacity-15"
              />
              <div className="relative z-10 bg-white/95 px-5 py-3.5 rounded-xl shadow-sm border border-[#E5E5E0] flex flex-col items-center gap-2 max-w-[240px]">
                <Loader2 className="w-5 h-5 text-[#0F766E] animate-spin" />
                <div className="text-[13px] font-semibold text-[#18181B]">
                  {item.status === 'queued'
                    ? '排队中...'
                    : `正在翻译为 ${item.language.name}`}
                </div>
                {item.status === 'loading' && item.error && (
                  <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200/80 rounded-md px-2 py-0.5 leading-snug">
                    {item.error}
                  </div>
                )}
              </div>
            </div>
          )}

          {item.status === 'error' &&
            (() => {
              const isModelNotOpen = Boolean(
                item.error &&
                  (item.error.includes('ModelNotOpen') ||
                    item.error.includes('has not activated the model'))
              );
              const isRateLimit = Boolean(
                item.error &&
                  (item.error.includes('[429]') ||
                    item.error.includes('频率限制') ||
                    item.error.toLowerCase().includes('ratelimit'))
              );
              return (
                <div className="w-full max-w-sm p-5 text-center flex flex-col items-center justify-center gap-2.5 min-w-0">
                  <div className="w-10 h-10 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-5 h-5" />
                  </div>
                  <div className="text-[13px] font-semibold text-[#18181B]">
                    {isModelNotOpen
                      ? '当前账号尚未开通该模型'
                      : isRateLimit
                        ? '触发接口频率限制 (429)'
                        : '生成失败'}
                  </div>
                  <p
                    title={item.error || '请求失败'}
                    className="w-full max-h-28 overflow-y-auto text-[11.5px] text-rose-700 bg-rose-50 border border-rose-100 rounded-lg px-3 py-2 break-words leading-relaxed font-mono"
                  >
                    {item.error || '请求失败'}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
                    {isModelNotOpen && (
                      <button
                        type="button"
                        onClick={onOpenSettings}
                        className="px-3 py-1.5 rounded-lg border border-[#E5E5E0] bg-white hover:bg-[#F4F4F2] text-[#18181B] text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <SlidersHorizontal className="w-3 h-3" />
                        切换模型
                      </button>
                    )}
                    {isRateLimit && (
                      <button
                        type="button"
                        onClick={onOpenSettings}
                        className="px-2.5 py-1.5 rounded-lg border border-[#E5E5E0] bg-white hover:bg-[#F4F4F2] text-[#18181B] text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <SlidersHorizontal className="w-3 h-3" />
                        调整并发
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={() => onRetryItem(item)}
                      title="沿用该卡片原参数重试（仅读取当前设置中的模型）"
                      className="px-3 py-1.5 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] disabled:opacity-40 text-white text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      重试
                    </button>
                  </div>
                </div>
              );
            })()}

          {item.status === 'success' && item.outputUrl && (
            <div className="relative w-full h-[350px] group flex items-center justify-center p-2">
              <img
                src={item.outputUrl}
                alt={item.language.name}
                loading="lazy"
                decoding="async"
                onClick={() => {
                  setShowPromptPanel(false);
                  setLightboxItem(item);
                }}
                className={`max-h-full max-w-full object-contain rounded-lg transition-all cursor-zoom-in ${
                  isExcluded ? 'grayscale opacity-45' : ''
                }`}
              />
              {item.qcStatus === 'pending' && !isExcluded && (
                <div className="pointer-events-none absolute top-3 left-3 px-2 py-1 rounded-md bg-white/95 border border-[#CBE3DF] shadow-xs text-[11px] font-medium text-[#0F766E] inline-flex items-center gap-1.5">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  AI 质检中...
                </div>
              )}
              {!isExcluded && item.qcStatus === 'failed' && (
                <div
                  title={[item.qcSummary, ...(item.qcIssues || [])].filter(Boolean).join('；')}
                  className="pointer-events-none absolute top-3 left-3 max-w-[calc(100%-24px)] px-2.5 py-1 rounded-md bg-amber-50/95 border border-amber-200 shadow-xs text-[11px] text-amber-900 flex items-center gap-1.5"
                >
                  <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span className="truncate">
                    已恢复导出 · AI 原提示：{item.qcSummary || '存在排版或译文问题'}
                  </span>
                </div>
              )}
              {isExcluded && (
                <div className="absolute inset-0 bg-[#18181B]/[0.16] backdrop-blur-[1px] flex items-center justify-center p-4">
                  <div className="bg-white/95 border border-[#D4D4CE] shadow-md rounded-xl px-4 py-3 flex flex-col items-center gap-1.5 text-center max-w-[300px] w-full">
                    {item.qcStatus === 'failed' ? (
                      <>
                        <div className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-rose-700">
                          <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                          <span>AI 质检未通过（已自动置灰）</span>
                        </div>
                        {item.qcSummary && (
                          <p className="text-[11.5px] font-medium text-[#27272A] leading-snug break-words">
                            {item.qcSummary}
                          </p>
                        )}
                        {item.qcIssues && item.qcIssues.length > 0 && (
                          <ul className="w-full max-h-20 overflow-y-auto text-left text-[11px] text-rose-800 bg-rose-50/90 border border-rose-200/80 rounded-lg px-2.5 py-1.5 space-y-0.5 leading-snug">
                            {item.qcIssues.map((issue, idx) => (
                              <li key={idx} className="break-words">
                                • {issue}
                              </li>
                            ))}
                          </ul>
                        )}
                      </>
                    ) : (
                      <>
                        <div className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#3F3F46]">
                          <EyeOff className="w-4 h-4 text-[#71717A]" />
                          <span>已排除导出</span>
                        </div>
                        <p className="text-[11px] text-[#71717A]">打包下载时将自动跳过</p>
                        <button
                          type="button"
                          disabled={isGenerating}
                          onClick={() => onToggleExcludeItem(item)}
                          className="mt-1 px-3 py-1 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] disabled:opacity-40 text-white text-[11.5px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>恢复导出</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}
              {!isExcluded && (
                <button
                  type="button"
                  onClick={() => {
                    setShowPromptPanel(false);
                    setLightboxItem(item);
                  }}
                  className="absolute bottom-3 right-3 px-2.5 py-1 rounded-lg bg-[#18181B]/80 hover:bg-[#18181B] text-white text-[11.5px] font-medium inline-flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                >
                  <Maximize2 className="w-3 h-3" />
                  滑块对比
                </button>
              )}
            </div>
          )}
        </div>

        {/* Card Footer */}
        <div
          className={`h-11 px-3.5 border-t flex items-center justify-between gap-2 shrink-0 transition-colors ${
            isExcluded
              ? 'bg-[#EFEFEA] border-[#E0E0D8]'
              : 'bg-white border-[#EFEFEC]'
          }`}
        >
          <div className="flex items-center min-w-0 flex-1">
            <span
              title={item.model ? `${exportFileName}（模型：${item.model}）` : exportFileName}
              className={`text-[11.5px] font-mono truncate min-w-0 ${
                isExcluded ? 'text-[#9A9A94] line-through' : 'text-[#52524E]'
              }`}
            >
              {exportFileName}
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {item.status === 'success' && (
              <>
                <div className="relative">
                  <button
                    type="button"
                    disabled={isGenerating}
                    onClick={(e) => {
                      toggleModelMenu(e, `${item.id}:ok`, false);
                    }}
                    title="重新生成（立即原地重绘 / 新建单图项目重新生成）"
                    className="px-2 py-1 rounded-md border border-[#E5E5E0] bg-white hover:bg-[#F4F4F2] disabled:opacity-40 text-[#27272A] text-[11.5px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3 text-[#0F766E]" />
                    <span>重新生成</span>
                    <ChevronDown className="w-3 h-3 text-[#71717A]" />
                  </button>
                  {renderRegenerateMenu(item, `${item.id}:ok`)}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowPromptPanel(false);
                    setLightboxItem(item);
                  }}
                  className="px-2.5 py-1 rounded-md bg-[#F4F4F2] hover:bg-[#E7E7E2] text-[#27272A] text-[11.5px] font-medium transition-colors cursor-pointer"
                >
                  对比
                </button>
                <button
                  type="button"
                  disabled={isExcluded}
                  onClick={() => {
                    if (isExcluded) return;
                    handleDownloadSingleImage(item);
                  }}
                  title={isExcluded ? '已排除导出，请先恢复后再下载' : undefined}
                  className={`px-2.5 py-1 rounded-md text-[11.5px] font-medium inline-flex items-center gap-1 transition-colors ${
                    isExcluded
                      ? 'border border-[#DCDCD5] bg-white/50 text-[#A1A1AA] cursor-not-allowed'
                      : 'bg-[#18181B] hover:bg-[#27272A] text-white cursor-pointer'
                  }`}
                >
                  <Download className="w-3 h-3" />
                  下载
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  };

  // State 3: Translation Results Workspace
  return (
    <main
      onDragOver={(e) => {
        e.preventDefault();
        setStageDragging(true);
      }}
      onDragLeave={() => setStageDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setStageDragging(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          onSelectFiles(e.dataTransfer.files, 'auto');
        }
      }}
      className="relative flex-1 flex flex-col min-w-0 lg:h-full lg:overflow-hidden studio-dot-grid"
    >
      {stageDragging && (
        <div className="pointer-events-none absolute inset-4 rounded-2xl border-2 border-dashed border-[#0F766E] bg-teal-50/40 z-20 flex items-center justify-center">
          <div className="px-4 py-2 rounded-xl bg-white shadow-md border border-[#CBE3DF] text-[13px] font-semibold text-[#0F766E] inline-flex items-center gap-2">
            <Upload className="w-4 h-4" />
            松开即可载入新任务（1张=单图模式，多张=多图模式）
          </div>
        </div>
      )}
      {/* Unified Minimal Results Toolbar (Dual Source + Language Filters) */}
      <div className="bg-white border-b border-[#EFEFEC] shrink-0">
        {uniqueSources.length > 1 && (
          <div className="px-4 py-1.5 border-b border-[#F4F4F2] flex items-center gap-1.5 overflow-x-auto bg-[#FAFAF8]">
            <span className="text-[11px] font-medium text-[#71717A] shrink-0 pr-1">
              原图
            </span>
            <button
              type="button"
              onClick={() => setSelectedSourceFilter('all')}
              className={`px-2 py-1 rounded-lg text-[11.5px] font-medium transition-colors shrink-0 cursor-pointer ${
                selectedSourceFilter === 'all'
                  ? 'bg-[#0F766E] text-white'
                  : 'bg-white border border-[#E5E5E0] text-[#52524E] hover:text-[#18181B]'
              }`}
            >
              全部 ({uniqueSources.length})
            </button>
            {uniqueSources.map((src, idx) => {
              const count = results.filter(
                (r) =>
                  r.sourceImageId === src.id &&
                  (selectedLangFilter === 'all' || r.language.code === selectedLangFilter)
              ).length;
              const active = selectedSourceFilter === src.id;
              return (
                <button
                  key={src.id}
                  type="button"
                  onClick={() => setSelectedSourceFilter(src.id)}
                  title={src.name}
                  className={`px-2 py-1 rounded-lg text-[11.5px] font-medium transition-colors shrink-0 inline-flex items-center gap-1.5 max-w-[190px] cursor-pointer ${
                    active
                      ? 'bg-[#0F766E] text-white'
                      : 'bg-white border border-[#E5E5E0] text-[#52524E] hover:text-[#18181B]'
                  }`}
                >
                  {src.dataUri && (
                    <img
                      src={src.dataUri}
                      alt={src.name}
                      className="w-3.5 h-3.5 rounded object-cover shrink-0"
                    />
                  )}
                  <span className="truncate">
                    {idx + 1}. {src.name}
                  </span>
                  <span className="opacity-75 font-mono text-[10.5px] shrink-0">
                    ({count})
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <div className="min-h-11 px-4 py-1.5 flex flex-wrap items-center justify-between gap-2.5">
          {/* Language Filter Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto">
            <span className="text-[11px] font-medium text-[#71717A] shrink-0 pr-1">
              语种
            </span>
            <button
              type="button"
              onClick={() => setSelectedLangFilter('all')}
              className={`px-2.5 py-1 rounded-lg text-[12.5px] font-medium transition-colors shrink-0 cursor-pointer ${
                selectedLangFilter === 'all'
                  ? 'bg-[#18181B] text-white'
                  : 'bg-[#F4F4F2] text-[#52524E] hover:text-[#18181B]'
              }`}
            >
              全部 (
              {
                results.filter(
                  (r) => selectedSourceFilter === 'all' || r.sourceImageId === selectedSourceFilter
                ).length
              }
              )
            </button>
            {uniqueLanguages.map((lang) => {
              const count = results.filter(
                (r) =>
                  r.language.code === lang.code &&
                  (selectedSourceFilter === 'all' || r.sourceImageId === selectedSourceFilter)
              ).length;
              const active = selectedLangFilter === lang.code;
              return (
                <button
                  key={lang.code}
                  type="button"
                  onClick={() => setSelectedLangFilter(lang.code)}
                  className={`px-2.5 py-1 rounded-lg text-[12.5px] font-medium transition-colors shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[#18181B] text-white'
                      : 'bg-[#F4F4F2] text-[#52524E] hover:text-[#18181B]'
                  }`}
                >
                  {lang.name.replace('（简体）', '')} ({count})
                </button>
              );
            })}
          </div>

          {/* Batch Retry Failed + Batch ZIP */}
          <div className="flex items-center gap-2">
            {errorResults.length > 0 && (
              <button
                type="button"
                disabled={isGenerating}
                onClick={onRetryFailed}
                title="沿用各卡片原参数批量重试失败项（仅读取当前设置中的模型与并发数）"
                className="h-8 px-3 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-40 text-rose-700 text-[12.5px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                重试全部失败 ({errorResults.length})
              </button>
            )}
            {qcPendingCount > 0 && (
              <span
                title="AI 质检正在后台并发完成，不影响当前看图与对比"
                className="h-8 px-2.5 rounded-lg border border-teal-200 bg-teal-50/70 text-[#0F766E] text-[12px] font-medium flex items-center gap-1.5"
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>后台质检中 ({qcPendingCount})</span>
              </span>
            )}
            <div className="relative inline-flex items-center">
              <button
                type="button"
                disabled={exportableResults.length === 0 || zipping}
                onClick={(e) => {
                  e.stopPropagation();
                  setZipMenuOpen((v) => !v);
                }}
                aria-expanded={zipMenuOpen}
                aria-haspopup="menu"
                title={
                  excludedCount > 0
                    ? `将打包 ${exportableResults.length} 张（已排除 ${excludedCount} 张置灰卡片）`
                    : '选择目录分类方式后打包下载'
                }
                className="h-8 px-3 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] disabled:opacity-40 text-white text-[12.5px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                {zipping ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Archive className="w-3.5 h-3.5" />
                )}
                <span>打包下载 ({exportableResults.length})</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 opacity-85 transition-transform duration-150 ${
                    zipMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {zipMenuOpen && (
                <div
                  role="menu"
                  onClick={(e) => e.stopPropagation()}
                  className="absolute right-0 top-full mt-1.5 w-64 rounded-xl bg-white border border-[#E2E2DC] shadow-xl p-1.5 z-40"
                >
                  <div className="px-2 py-1 text-[10.5px] font-medium text-[#71717A] flex items-center justify-between gap-2">
                    <span>选择压缩包目录结构</span>
                    {excludedCount > 0 && (
                      <span className="text-[10px] text-[#A1A1AA]">已排除 {excludedCount} 张</span>
                    )}
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleDownloadAllZip('language')}
                    className="w-full px-2.5 py-2 rounded-lg text-left transition-colors flex items-start gap-2 hover:bg-teal-50/80 text-[#18181B] hover:text-[#0F766E] cursor-pointer"
                  >
                    <Folder className="w-3.5 h-3.5 mt-0.5 shrink-0 opacity-80" />
                    <div className="min-w-0 flex-1">
                      <div className="text-[12.5px] font-semibold leading-tight">按语种分文件夹</div>
                      <div className="text-[11px] text-[#71717A] font-mono mt-0.5 truncate">
                        zh-CN/ · ja/ · ko/
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleDownloadAllZip('source')}
                    className="w-full px-2.5 py-2 rounded-lg text-left transition-colors flex items-start gap-2 hover:bg-teal-50/80 text-[#18181B] hover:text-[#0F766E] cursor-pointer"
                  >
                    <Folder className="w-3.5 h-3.5 mt-0.5 shrink-0 opacity-80" />
                    <div className="min-w-0 flex-1">
                      <div className="text-[12.5px] font-semibold leading-tight">按原图分文件夹</div>
                      <div className="text-[11px] text-[#71717A] font-mono mt-0.5 truncate">
                        1_图1/ · 2_图2/
                      </div>
                    </div>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Results Grid (grouped by source image when viewing all sources & all languages in multi-image mode) */}
      <div className="flex-1 overflow-y-auto p-4 xl:p-5 space-y-6">
        {groupedBySource ? (
          groupedBySource.map((group, gIdx) => (
            <section key={group.source.id} className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 px-1">
                <div className="flex items-center gap-2 min-w-0">
                  {group.source.dataUri && (
                    <img
                      src={group.source.dataUri}
                      alt={group.source.name}
                      className="w-6 h-6 rounded-md object-cover border border-[#E5E5E0] bg-white shrink-0"
                    />
                  )}
                  <span className="text-[13px] font-semibold text-[#18181B] truncate">
                    {gIdx + 1}. {group.source.name}
                  </span>
                  {group.source.width && group.source.height ? (
                    <span className="text-[11px] font-mono text-[#71717A] shrink-0">
                      {group.source.width}×{group.source.height}
                    </span>
                  ) : null}
                </div>
                <span className="text-[11.5px] font-mono text-[#71717A] shrink-0">
                  {group.items.filter((i) => i.status === 'success').length}/{group.items.length} 张
                </span>
              </div>
              <div className="grid gap-4 grid-cols-1 xl:grid-cols-2 2xl:grid-cols-3">
                {group.items.map(renderResultCard)}
              </div>
            </section>
          ))
        ) : (
          <div className="grid gap-4 grid-cols-1 xl:grid-cols-2 2xl:grid-cols-3">
            {filteredResults.map(renderResultCard)}
          </div>
        )}
      </div>

      {/* Lightbox Modal with Zoomable Interactive Compare Slider */}
      {lightboxItem && lightboxItem.outputUrl && (
        <div
          className="fixed inset-0 z-50 bg-[#18181B]/75 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setLightboxItem(null)}
        >
          <div
            className="studio-modal-enter bg-white rounded-2xl shadow-2xl w-[94vw] max-w-6xl h-[90vh] flex flex-col overflow-hidden border border-[#E2E2DC]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3 border-b border-[#EFEFEC] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="text-[13.5px] font-semibold text-[#18181B] shrink-0">
                  {isManyToOne ? `${lightboxItem.sourceImageName} · ` : ''}
                  {lightboxItem.language.name} ({lightboxItem.language.nativeName})
                </span>
                <span className="text-[12px] font-mono tabular-nums text-[#71717A] truncate">
                  {lightboxItem.outputWidth && lightboxItem.outputHeight
                    ? `${lightboxItem.outputWidth}×${lightboxItem.outputHeight} · `
                    : ''}
                  {lightboxItem.resolution} · {lightboxItem.model}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {lightboxItem.excluded && (
                  <button
                    type="button"
                    disabled={isGenerating}
                    onClick={() => onToggleExcludeItem(lightboxItem)}
                    className="px-3 py-1.5 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] disabled:opacity-40 text-white text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    恢复导出
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowPromptPanel((v) => !v)}
                  className={`px-3 py-1.5 rounded-lg border text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                    showPromptPanel
                      ? 'border-[#0F766E] bg-teal-50 text-[#0F766E]'
                      : 'border-[#E5E5E0] text-[#52524E] hover:bg-[#F4F4F2]'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  {showPromptPanel ? '隐藏提示词' : '提示词'}
                </button>
                <button
                  type="button"
                  disabled={Boolean(lightboxItem.excluded)}
                  title={lightboxItem.excluded ? '当前图片已置灰排除，请先恢复导出' : undefined}
                  onClick={() => {
                    if (lightboxItem.excluded) return;
                    handleDownloadSingleImage(lightboxItem);
                  }}
                  className={`px-3.5 py-1.5 rounded-lg text-[12px] font-medium inline-flex items-center gap-1.5 ${
                    lightboxItem.excluded
                      ? 'bg-[#E5E5DF] text-[#A1A1AA] cursor-not-allowed'
                      : 'bg-[#18181B] hover:bg-[#27272A] text-white cursor-pointer'
                  }`}
                >
                  <Download className="w-3.5 h-3.5" />
                  下载原图
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxItem(null)}
                  className="w-8 h-8 rounded-lg hover:bg-[#F4F4F2] flex items-center justify-center text-[#71717A] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {lightboxItem.qcStatus === 'failed' && (
              <div className="px-5 py-2 bg-rose-50/90 border-b border-rose-200/80 text-[12px] text-rose-900 shrink-0 space-y-1.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                    <span className="font-semibold shrink-0">AI 质检未通过：</span>
                    <span
                      className="truncate"
                      title={lightboxItem.qcSummary || '检测到译文或画面异常'}
                    >
                      {lightboxItem.qcSummary || '检测到译文或画面异常'}
                    </span>
                  </div>
                  {lightboxItem.qcIssues && lightboxItem.qcIssues.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowQcDetails((v) => !v)}
                      className="px-2 py-1 rounded-md border border-rose-200 bg-white/80 hover:bg-white text-rose-700 text-[11.5px] font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <span>
                        {showQcDetails
                          ? '收起明细'
                          : `查看明细 (${lightboxItem.qcIssues.length})`}
                      </span>
                      <ChevronDown
                        className={`w-3 h-3 transition-transform ${
                          showQcDetails ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                  )}
                </div>
                {showQcDetails && lightboxItem.qcIssues && lightboxItem.qcIssues.length > 0 && (
                  <ul className="pl-6 text-[11.5px] text-rose-800 space-y-0.5 leading-relaxed">
                    {lightboxItem.qcIssues.map((issue, idx) => (
                      <li key={idx} className="break-words">
                        • {issue}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="flex-1 min-h-0 min-w-0 overflow-hidden flex flex-col lg:flex-row">
              <div className="flex-1 min-h-0 min-w-0 flex items-center justify-center">
                <CompareSlider
                  originalSrc={lightboxItem.sourceDataUri}
                  translatedSrc={lightboxItem.outputUrl}
                  originalLabel="原图"
                  translatedLabel={lightboxItem.language.name}
                  className="w-full h-full"
                />
              </div>

              {showPromptPanel && (
                <div className="w-full max-h-[45%] lg:max-h-none lg:h-full lg:w-[340px] lg:shrink-0 min-h-0 min-w-0 border-t lg:border-t-0 lg:border-l border-[#EFEFEC] p-4 overflow-y-auto overflow-x-hidden bg-white space-y-4">
                  <div className="min-w-0">
                    <h4 className="text-[12.5px] font-semibold text-[#18181B] mb-1.5">
                      模型提示词
                    </h4>
                    <pre className="w-full max-w-full text-[11.5px] text-[#52524E] bg-[#FAFAF8] border border-[#EFEFEC] rounded-lg p-3 whitespace-pre-wrap break-words [overflow-wrap:anywhere] overflow-x-hidden leading-relaxed font-sans">
                      {lightboxItem.prompt || '无记录'}
                    </pre>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </main>
  );
};
