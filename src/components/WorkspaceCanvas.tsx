import React, { useMemo, useState, useEffect, useRef, useCallback } from 'react';
import JSZip from 'jszip';
import {
  Download,
  RefreshCw,
  Eye,
  EyeOff,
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
  Folder,
  ShieldCheck,
  ShieldAlert,
  Sparkles,
  Languages,
} from 'lucide-react';
import type {
  TranslationMode,
  TranslationResultItem,
  UploadedImage,
} from '../types';
import { convertDataUriFormat, inferImageFormatFromSource } from '../utils/imageResize';
import { CompareSlider } from './CompareSlider';

interface WorkspaceCanvasProps {
  mode: TranslationMode;
  sourceImages: UploadedImage[];
  activeSourceImage: UploadedImage | null;
  results: TranslationResultItem[];
  isGenerating: boolean;
  onSelectPreviewImage: (id: string) => void;
  onSelectFiles: (files: FileList | File[], behavior?: 'auto' | 'append') => void;
  selectedCardId: string | null;
  onSelectCard: (item: TranslationResultItem | null) => void;
  onRetryItem: (item: TranslationResultItem) => void;
  onRetryFailed: () => void;
  onToggleExcludeItem: (item: TranslationResultItem) => void;
  onRemoveSourceImage: (id?: string) => void;
  onTriggerUpload: () => void;
  onOpenSettings: () => void;
}

type QcFilter = 'all' | 'passed' | 'failed' | 'pending' | 'error' | 'unchecked' | 'excluded';

function matchesQcFilter(item: TranslationResultItem, filter: QcFilter): boolean {
  if (filter === 'all') return true;
  if (item.status !== 'success') return false;
  if (filter === 'excluded') return Boolean(item.excluded);
  if (filter === 'unchecked') return !item.qcStatus;
  return item.qcStatus === filter;
}

const QC_FILTER_OPTIONS: Array<{ key: QcFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'passed', label: '质检通过' },
  { key: 'failed', label: '质检未通过' },
  { key: 'pending', label: '质检中' },
  { key: 'error', label: '质检异常' },
  { key: 'unchecked', label: '未质检' },
  { key: 'excluded', label: '已排除' },
];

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
  selectedCardId,
  onSelectCard,
  onRetryItem,
  onRetryFailed,
  onToggleExcludeItem,
  onRemoveSourceImage,
  onTriggerUpload,
  onOpenSettings,
}) => {
  const sourceImage = activeSourceImage;
  const isManyToOne = mode === 'many-to-one';
  const [selectedSourceFilter, setSelectedSourceFilter] = useState<string>('all');
  const [selectedLangFilter, setSelectedLangFilter] = useState<string>('all');
  const [selectedQcFilter, setSelectedQcFilter] = useState<QcFilter>('all');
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

  // ESC closes comparison lightbox, or clears selected card when lightbox is closed
  useEffect(() => {
    if (!lightboxItem && !selectedCardId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (lightboxItem) {
        setLightboxItem(null);
      } else if (selectedCardId) {
        onSelectCard(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxItem, selectedCardId, onSelectCard, setLightboxItem]);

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

  const successResults = useMemo(
    () => results.filter((r) => r.status === 'success' && r.outputUrl),
    [results]
  );

  // AI-QC-failed and manually excluded cards never enter the batch ZIP.
  const exportableResults = useMemo(
    () => successResults.filter((r) => !r.excluded),
    [successResults]
  );
  const excludedCount = successResults.length - exportableResults.length;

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

  // A new/changed project starts with the full QC view again.
  const firstResultId = results[0]?.id || '';
  useEffect(() => {
    setSelectedQcFilter('all');
  }, [firstResultId]);

  const scopeResults = useMemo(
    () =>
      results.filter(
        (r) =>
          (selectedSourceFilter === 'all' || r.sourceImageId === selectedSourceFilter) &&
          (selectedLangFilter === 'all' || r.language.code === selectedLangFilter)
      ),
    [results, selectedSourceFilter, selectedLangFilter]
  );

  const filteredResults = useMemo(
    () => scopeResults.filter((r) => matchesQcFilter(r, selectedQcFilter)),
    [scopeResults, selectedQcFilter]
  );

  const qcFilterCounts = useMemo(() => {
    const scopedSuccess = scopeResults.filter((r) => r.status === 'success' && r.outputUrl);
    return {
      all: scopeResults.length,
      passed: scopedSuccess.filter((r) => r.qcStatus === 'passed').length,
      failed: scopedSuccess.filter((r) => r.qcStatus === 'failed').length,
      pending: scopedSuccess.filter((r) => r.qcStatus === 'pending').length,
      error: scopedSuccess.filter((r) => r.qcStatus === 'error').length,
      unchecked: scopedSuccess.filter((r) => !r.qcStatus).length,
      excluded: scopedSuccess.filter((r) => Boolean(r.excluded)).length,
    } satisfies Record<QcFilter, number>;
  }, [scopeResults]);

  const groupedBySource = useMemo(() => {
    if (
      uniqueSources.length <= 1 ||
      selectedSourceFilter !== 'all' ||
      selectedLangFilter !== 'all' ||
      selectedQcFilter !== 'all'
    ) {
      return null;
    }
    return uniqueSources
      .map((src) => ({
        source: src,
        items: filteredResults.filter((r) => r.sourceImageId === src.id),
      }))
      .filter((g) => g.items.length > 0);
  }, [uniqueSources, selectedSourceFilter, selectedLangFilter, selectedQcFilter, filteredResults]);

  const resetCardFilters = () => {
    setSelectedSourceFilter('all');
    setSelectedLangFilter('all');
    setSelectedQcFilter('all');
  };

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

  // State 1: Airy welcome studio (empty workspace)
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
        className="relative flex-1 flex flex-col items-center p-4 sm:p-6 lg:p-7 min-w-0 lg:h-full lg:overflow-auto studio-dot-grid lg:rounded-[24px] lg:border lg:border-[#D8EBE5] lg:shadow-[0_24px_56px_-40px_rgba(12,104,85,0.32)]"
      >
        <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]" aria-hidden="true">
          <div className="studio-hero-orb studio-drift -left-20 top-10 h-64 w-64 bg-emerald-300/35" />
          <div
            className="studio-hero-orb studio-drift -right-16 top-24 h-72 w-72 bg-sky-200/45"
            style={{ animationDelay: '-3s' }}
          />
          <div className="studio-hero-orb -bottom-24 left-1/3 h-72 w-72 bg-emerald-200/30" />
          <div className="studio-hero-grid absolute inset-0 opacity-80" />
        </div>

        {/* Full-canvas drag highlight */}
        {stageDragging && (
          <div className="pointer-events-none absolute inset-4 rounded-[22px] border-2 border-dashed border-emerald-400 bg-emerald-50/70 backdrop-blur-sm z-20 flex items-center justify-center">
            <div className="px-5 py-3 rounded-2xl bg-white shadow-lg border border-[#A9E7D0] text-[13px] font-semibold text-[#078463] inline-flex items-center gap-2">
              <Upload className="w-4 h-4" />
              松开即可加载图片到工作区
            </div>
          </div>
        )}

        <div className="studio-rise studio-hero-card relative my-auto w-full max-w-[640px] rounded-[30px] px-5 py-8 sm:px-9 sm:py-10 flex flex-col items-center text-center">
          <div className="studio-eyebrow mb-5">
            <Sparkles className="w-3.5 h-3.5" />
            AI Image Translation
          </div>

          {/* Brand icon as a tactile, tappable studio tile */}
          <button
            type="button"
            onClick={onTriggerUpload}
            title="选择本地图片"
            className="studio-brand-tile group w-[78px] h-[78px] rounded-[24px] p-3.5 mb-5 cursor-pointer transition-transform duration-200 hover:-translate-y-0.5 hover:scale-[1.025] active:scale-[0.98]"
          >
            <img
              src="/brand-icon.png"
              alt="Image Translate"
              className="w-full h-full object-contain transition-transform duration-300 group-hover:rotate-[-4deg]"
            />
          </button>

          {/* Hero headline & supporting copy */}
          <h2 className="text-[26px] sm:text-[34px] font-bold tracking-[-0.035em] leading-[1.2] text-[#142B2B] text-balance">
            <span className="inline-block whitespace-nowrap">一键图片</span>
            <span className="studio-gradient-text inline-block whitespace-nowrap">多语言本地化</span>
          </h2>
          <p className="mt-3 max-w-[470px] text-[13px] sm:text-[13.5px] leading-relaxed text-[#637D79] text-pretty">
            上传商品图、海报或 App 截图，AI 自动提取图中文字并原位重绘，一键生成多种语言版本。
          </p>

          {/* Three calm, scannable workflow steps */}
          <div className="studio-steps mt-6 w-full max-w-[510px]">
            <div className="studio-step flex items-center gap-2.5 px-3 py-2.5 text-left">
              <span className="studio-step-number">1</span>
              <span className="min-w-0">
                <span className="block text-[12px] font-semibold text-[#234A44] whitespace-nowrap">上传源图片</span>
                <span className="block mt-0.5 text-[10.5px] text-[#78928D] whitespace-nowrap">点击、拖拽或粘贴</span>
              </span>
            </div>
            <div className="studio-step flex items-center gap-2.5 px-3 py-2.5 text-left">
              <span className="studio-step-number">2</span>
              <span className="min-w-0">
                <span className="block text-[12px] font-semibold text-[#234A44] whitespace-nowrap">选择语种与参数</span>
                <span className="block mt-0.5 text-[10.5px] text-[#78928D] whitespace-nowrap">单图 / 多图批量</span>
              </span>
            </div>
            <div className="studio-step flex items-center gap-2.5 px-3 py-2.5 text-left">
              <span className="studio-step-number">3</span>
              <span className="min-w-0">
                <span className="block text-[12px] font-semibold text-[#234A44] whitespace-nowrap">生成并对比下载</span>
                <span className="block mt-0.5 text-[10.5px] text-[#78928D] whitespace-nowrap">保持原尺寸与格式</span>
              </span>
            </div>
          </div>

          {/* Primary actions */}
          <div className="mt-7 flex w-full sm:w-auto flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={onTriggerUpload}
              className="btn-studio-primary h-12 px-6 rounded-[15px] text-[14px] font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ImageIcon className="w-4 h-4" />
              选择本地图片
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="h-12 px-5 rounded-[15px] bg-white/85 hover:bg-white border border-[#CFE9DF] hover:border-[#8CDDC1] text-[#284C48] text-[13.5px] font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-all cursor-pointer shadow-[0_6px_18px_-14px_rgba(8,132,99,0.35)] hover:shadow-[0_8px_20px_-14px_rgba(8,132,99,0.4)]"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#078463]" />
              配置模型与 Key
            </button>
          </div>

          {/* Quiet reassurance strip */}
          <div className="mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[10.5px] font-medium text-[#78928D]">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              项目历史本地留存
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Languages className="w-3.5 h-3.5 text-emerald-500" />
              36 种出海语言
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ImageIcon className="w-3.5 h-3.5 text-emerald-500" />
              PNG · JPG · WEBP
            </span>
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
        className="relative flex-1 flex flex-col min-w-0 lg:h-full lg:overflow-hidden studio-dot-grid lg:rounded-[24px] lg:border lg:border-[#D8EBE5] lg:shadow-[0_24px_56px_-40px_rgba(12,104,85,0.32)]"
      >
        {stageDragging && (
          <div className="pointer-events-none absolute inset-4 rounded-[20px] border-2 border-dashed border-emerald-400 bg-emerald-50/70 backdrop-blur-sm z-20 flex items-center justify-center">
            <div className="px-5 py-3 rounded-2xl bg-white shadow-lg border border-[#A9E7D0] text-[13px] font-semibold text-[#078463] inline-flex items-center gap-2">
              <Upload className="w-4 h-4" />
              {isManyToOne ? '松开即可追加到多图队列' : '松开即可加载图片（多图将自动切到多图模式）'}
            </div>
          </div>
        )}
        {isManyToOne && sourceImages.length > 1 && (
          <div className="px-4 py-2 bg-[#F8FBFA]/90 border-b border-[#E8F2F0] flex items-center gap-2 overflow-x-auto shrink-0">
            <span className="text-[11.5px] font-medium text-[#657E7C] shrink-0">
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
                      ? 'border-[#078463] bg-white text-[#078463] font-semibold shadow-2xs'
                      : 'border-[#DFECEA] bg-white/70 hover:bg-white text-[#3F605C]'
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
        <div className="min-h-[52px] py-2 px-4 bg-white/90 backdrop-blur border-b border-[#E8F2F0] flex flex-wrap items-center justify-between gap-2 text-[12.5px] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-semibold text-[#142B2B] shrink-0">待翻译原图</span>
            <span className="text-[11.5px] font-mono text-[#657E7C] truncate">
              {sourceImage.name} · {sourceImage.width}×{sourceImage.height}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="hidden lg:inline text-[11px] text-[#8DA7A4]">
              滚轮缩放{previewScale > 1 ? ' · 拖拽平移' : ''}
            </span>
            <div className="inline-flex items-center rounded-lg border border-[#DFECEA] bg-[#F8FBFA] p-0.5">
              <button
                type="button"
                disabled={previewScale <= 1}
                onClick={() => applyPreviewScale(previewScale - 0.5)}
                title="缩小"
                className="w-6 h-6 rounded-md hover:bg-[#E8F2F0] text-[#355551] flex items-center justify-center cursor-pointer disabled:opacity-40"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => applyPreviewScale(1)}
                title="重置为 100%"
                className="px-1.5 text-[11.5px] font-mono text-[#142B2B] min-w-[44px] text-center hover:text-[#078463] cursor-pointer"
              >
                {Math.round(previewScale * 100)}%
              </button>
              <button
                type="button"
                disabled={previewScale >= 5}
                onClick={() => applyPreviewScale(previewScale + 0.5)}
                title="放大"
                className="w-6 h-6 rounded-md hover:bg-[#E8F2F0] text-[#355551] flex items-center justify-center cursor-pointer disabled:opacity-40"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              {previewScale > 1 && (
                <button
                  type="button"
                  onClick={() => applyPreviewScale(1)}
                  title="恢复原比例"
                  className="w-6 h-6 rounded-md hover:bg-[#E8F2F0] text-[#657E7C] hover:text-[#142B2B] flex items-center justify-center cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => onRemoveSourceImage(sourceImage.id)}
              className="px-2.5 py-1 rounded-lg border border-[#DFECEA] bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-600 text-[#3F605C] text-[12px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer"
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

  const renderResultCard = (item: TranslationResultItem) => {
    const exportFileName = buildExportFileName(item);
    const isSelectable = item.status === 'success' || item.status === 'error';
    const isSelected = selectedCardId === item.id;
    const isExcluded = item.status === 'success' && Boolean(item.excluded);
    return (
      <div
        key={item.id}
        onClick={(e) => {
          e.stopPropagation();
          if (isSelectable) onSelectCard(item);
        }}
        title={isSelectable ? (isSelected ? '点击取消选中' : '点击选中此卡，在右侧修改配置重绘') : undefined}
        className={`rounded-2xl border overflow-hidden flex flex-col transition-all ${
          isExcluded
            ? `bg-[#F3F6F5] border-dashed border-[#B9CEC9] shadow-[0_10px_24px_-24px_rgba(12,104,85,0.18)] ${
                isSelected ? 'ring-2 ring-[#B9CEC9]/50' : ''
              } ${isSelectable ? 'cursor-pointer' : ''}`
            : isSelected
              ? 'bg-white border-[#29BE95] ring-2 ring-emerald-300/30 shadow-[0_16px_34px_-24px_rgba(8,132,99,0.45)]'
              : isSelectable
                ? 'bg-white border-[#DDEBE8] hover:border-[#69D4B5] cursor-pointer shadow-[0_12px_28px_-24px_rgba(12,104,85,0.25)] hover:shadow-[0_16px_34px_-24px_rgba(12,104,85,0.32)]'
                : 'bg-white border-[#DDEBE8] shadow-[0_12px_28px_-24px_rgba(12,104,85,0.2)]'
        }`}
      >
        {/* Card Header */}
        <div
          className={`h-10 px-3.5 border-b flex items-center justify-between gap-2 shrink-0 transition-colors ${
            isExcluded
              ? 'bg-[#EDF4F2] border-[#DFECEA]'
              : isSelected
                ? 'bg-[#F0FBF6]/80 border-[#A9E7D0]'
                : 'border-[#E8F2F0]'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {isSelected && (
              <span className="px-1.5 py-0.5 rounded bg-[#078463] text-white text-[10px] font-semibold shrink-0">
                已选中
              </span>
            )}
            <span
              className={`text-[12.5px] font-semibold shrink-0 ${
                isExcluded ? 'text-[#708985] line-through decoration-[#9CB4AE]' : 'text-[#142B2B]'
              }`}
            >
              {item.language.name}
            </span>
            {item.language.nativeName && item.language.nativeName !== item.language.name && (
              <span
                className={`text-[11px] truncate ${isExcluded ? 'text-[#8DA7A4]' : 'text-[#657E7C]'}`}
              >
                {item.language.nativeName}
              </span>
            )}
            {item.variantIndex > 1 && (
              <span className="text-[10.5px] font-mono px-1.5 rounded bg-[#F1F6F5] text-[#657E7C] shrink-0">
                #{item.variantIndex}
              </span>
            )}
            {item.status === 'success' && item.qcStatus === 'pending' && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 border border-[#A9E7D0] text-[10px] font-medium text-[#078463] shrink-0">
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
                className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-[10px] font-medium shrink-0 ${
                  isExcluded
                    ? 'bg-rose-50 border-rose-200/90 text-rose-700'
                    : 'bg-amber-50 border-amber-200/90 text-amber-800'
                }`}
              >
                <ShieldAlert className="w-2.5 h-2.5" />
                {isExcluded ? '质检未通过 · 已排除' : '质检未通过 · 已恢复'}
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
              isExcluded ? 'text-[#8DA7A4]' : 'text-[#657E7C]'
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
                  isExcluded ? 'bg-[#E4EEEA] text-[#657E7C]' : 'bg-emerald-50/80 text-[#078463]'
                }`}
              >
                {item.outputWidth}×{item.outputHeight}
              </span>
            ) : (
              <span>{item.resolution}</span>
            )}
            {item.durationMs && (
              <span className="inline-flex items-center gap-0.5">
                <Clock className="w-3 h-3" />
                {(item.durationMs / 1000).toFixed(1)}s
              </span>
            )}
            {item.status === 'success' && (
              <button
                type="button"
                disabled={isGenerating}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleExcludeItem(item);
                }}
                title={
                  isExcluded
                    ? '恢复导出，重新纳入打包下载'
                    : '排除此卡片，不纳入打包下载'
                }
                aria-label={isExcluded ? '恢复导出' : '排除导出'}
                className={`ml-0.5 h-6 rounded-md font-sans text-[11px] font-medium inline-flex items-center justify-center gap-1 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  isExcluded
                    ? 'px-2 bg-white border border-[#A9E7D0] text-[#078463] hover:bg-emerald-50'
                    : 'w-6 text-[#8DA7A4] hover:text-[#142B2B] hover:bg-[#E8F2F0]'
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
              <div className="relative z-10 bg-white/95 px-5 py-3.5 rounded-xl shadow-sm border border-[#DFECEA] flex flex-col items-center gap-2 max-w-[240px]">
                <Loader2 className="w-5 h-5 text-[#078463] animate-spin" />
                <div className="text-[13px] font-semibold text-[#142B2B]">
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
                  <div className="text-[13px] font-semibold text-[#142B2B]">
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
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenSettings();
                        }}
                        className="px-3 py-1.5 rounded-lg border border-[#DFECEA] bg-white hover:bg-[#F1F6F5] text-[#142B2B] text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <SlidersHorizontal className="w-3 h-3" />
                        切换模型
                      </button>
                    )}
                    {isRateLimit && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenSettings();
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-[#DFECEA] bg-white hover:bg-[#F1F6F5] text-[#142B2B] text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <SlidersHorizontal className="w-3 h-3" />
                        调整并发
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRetryItem(item);
                      }}
                      title="沿用该卡片原参数重试（仅读取当前设置中的模型）"
                      className="px-3 py-1.5 rounded-lg bg-[#078463] hover:bg-[#056F53] disabled:opacity-40 text-white text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      重试
                    </button>
                  </div>
                </div>
              );
            })()}

          {item.status === 'success' && item.outputUrl && (
            <div className="relative w-full h-[350px] flex items-center justify-center p-2 select-none">
              <img
                src={item.outputUrl}
                alt={item.language.name}
                loading="lazy"
                decoding="async"
                draggable={false}
                className={`max-h-full max-w-full object-contain rounded-lg transition-all ${
                  isExcluded ? 'grayscale opacity-40' : ''
                }`}
              />
              {item.qcStatus === 'pending' && !isExcluded && (
                <div className="pointer-events-none absolute top-3 left-3 px-2 py-1 rounded-md bg-white/95 border border-[#A9E7D0] shadow-xs text-[11px] font-medium text-[#078463] inline-flex items-center gap-1.5">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  AI 质检中...
                </div>
              )}
              {item.qcStatus === 'failed' && !isExcluded && (
                <div
                  title={[item.qcSummary, ...(item.qcIssues || [])].filter(Boolean).join('；')}
                  className="pointer-events-none absolute top-3 left-3 max-w-[calc(100%-24px)] px-2.5 py-1 rounded-md bg-amber-50/95 border border-amber-200 shadow-xs text-[11px] text-amber-900 flex items-center gap-1.5"
                >
                  <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span className="truncate">
                    已恢复导出 · AI 原提示：
                    {item.qcSummary || 'AI 质检提示可能存在异常'}
                  </span>
                </div>
              )}
              {isExcluded && (
                <div className="absolute inset-0 z-10 bg-[#142B2B]/20 backdrop-blur-[2px] flex items-center justify-center p-4">
                  <div className="w-full max-w-[310px] max-h-full overflow-y-auto rounded-2xl border border-[#D1E5DE] bg-white/95 shadow-[0_18px_36px_-20px_rgba(12,104,85,0.45)] px-4 py-3.5 flex flex-col items-center gap-2 text-center">
                    {item.qcStatus === 'failed' ? (
                      <>
                        <div className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-rose-700">
                          <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                          <span>AI 质检未通过 · 已排除导出</span>
                        </div>
                        {item.qcSummary && (
                          <p className="text-[11.5px] font-medium text-[#284C48] leading-snug break-words">
                            {item.qcSummary}
                          </p>
                        )}
                        {item.qcIssues && item.qcIssues.length > 0 && (
                          <ul className="w-full max-h-24 overflow-y-auto text-left text-[11px] text-rose-800 bg-rose-50/90 border border-rose-200/80 rounded-xl px-3 py-2 space-y-1 leading-snug">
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
                        <div className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#3F605C]">
                          <EyeOff className="w-4 h-4 text-[#657E7C]" />
                          <span>已排除导出</span>
                        </div>
                        <p className="text-[11px] text-[#657E7C]">打包下载时会自动跳过此卡片</p>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleExcludeItem(item);
                      }}
                      title="恢复导出，重新纳入打包下载"
                      className="mt-1 px-3.5 py-1.5 rounded-lg bg-[#078463] hover:bg-[#056F53] disabled:opacity-40 text-white text-[11.5px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:cursor-not-allowed"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>恢复导出</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Card Footer */}
        <div
          className={`h-11 px-3.5 border-t flex items-center justify-between gap-2 shrink-0 transition-colors ${
            isExcluded
              ? 'border-[#DFECEA] bg-[#EDF4F2]'
              : 'border-[#E8F2F0] bg-white'
          }`}
        >
          <div className="flex items-center min-w-0 flex-1">
            <span
              title={item.model ? `${exportFileName}（模型：${item.model}）` : exportFileName}
              className={`text-[11.5px] font-mono truncate min-w-0 ${
                isExcluded ? 'text-[#8DA7A4] line-through decoration-[#A6C0B9]' : 'text-[#3F605C]'
              }`}
            >
              {exportFileName}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {item.status === 'success' && (
              <>
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRetryItem(item);
                  }}
                  title="按原参数重新生成"
                  aria-label="按原参数重新生成"
                  className="h-7 w-7 rounded-lg border border-[#DFECEA] bg-white hover:bg-[#F0FBF6] hover:border-[#79DDBD] hover:text-[#078463] active:scale-[0.97] disabled:opacity-40 disabled:pointer-events-none text-[#3F605C] shadow-[0_1px_2px_rgba(0,0,0,0.03)] inline-flex items-center justify-center transition-all cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowPromptPanel(false);
                    setLightboxItem(item);
                  }}
                  title="大图查看与滑块对比"
                  className="h-7 px-2.5 rounded-lg border border-[#DFECEA] bg-white hover:bg-[#F1F6F5] hover:border-[#C4DBD5] active:scale-[0.97] text-[#1E4340] text-[12px] font-medium shadow-[0_1px_2px_rgba(0,0,0,0.03)] inline-flex items-center gap-1.5 transition-all cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5 text-[#3F605C]" />
                  查看
                </button>
                <button
                  type="button"
                  disabled={isExcluded}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isExcluded) return;
                    handleDownloadSingleImage(item);
                  }}
                  title={isExcluded ? '已排除导出，请先恢复导出后再下载' : '下载翻译结果图片'}
                  className={`h-7 px-2.5 rounded-lg text-[12px] font-medium inline-flex items-center gap-1.5 transition-all ${
                    isExcluded
                      ? 'bg-[#E1ECE9] text-[#8DA7A4] cursor-not-allowed shadow-none'
                      : 'bg-[#078463] hover:bg-[#056F53] active:scale-[0.97] text-white shadow-[0_3px_8px_-4px_rgba(7,132,99,0.5)] cursor-pointer'
                  }`}
                >
                  <Download className="w-3.5 h-3.5" />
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
      className="relative flex-1 flex flex-col min-w-0 lg:h-full lg:overflow-hidden studio-dot-grid lg:rounded-[24px] lg:border lg:border-[#D8EBE5] lg:shadow-[0_24px_56px_-40px_rgba(12,104,85,0.32)]"
    >
      {stageDragging && (
        <div className="pointer-events-none absolute inset-4 rounded-[20px] border-2 border-dashed border-emerald-400 bg-emerald-50/70 backdrop-blur-sm z-40 flex items-center justify-center">
          <div className="px-5 py-3 rounded-2xl bg-white shadow-lg border border-[#A9E7D0] text-[13px] font-semibold text-[#078463] inline-flex items-center gap-2">
            <Upload className="w-4 h-4" />
            松开即可载入新任务（1张=单图模式，多张=多图模式）
          </div>
        </div>
      )}
      {/* Unified Minimal Results Toolbar (Dual Source + Language Filters) */}
      {/* The toolbar owns a stacking context above the result cards so the ZIP menu is not covered. */}
      <div className="relative z-30 bg-white/90 backdrop-blur border-b border-[#E8F2F0] shrink-0">
        {uniqueSources.length > 1 && (
          <div className="px-4 py-1.5 border-b border-[#F1F6F5] flex items-center gap-1.5 overflow-x-auto bg-[#F8FBFA]">
            <span className="text-[11px] font-medium text-[#657E7C] shrink-0 pr-1">
              原图
            </span>
            <button
              type="button"
              onClick={() => setSelectedSourceFilter('all')}
              className={`px-2 py-1 rounded-lg text-[11.5px] font-medium transition-colors shrink-0 cursor-pointer ${
                selectedSourceFilter === 'all'
                  ? 'bg-[#078463] text-white'
                  : 'bg-white border border-[#DFECEA] text-[#3F605C] hover:text-[#142B2B]'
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
                      ? 'bg-[#078463] text-white'
                      : 'bg-white border border-[#DFECEA] text-[#3F605C] hover:text-[#142B2B]'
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
            <span className="text-[11px] font-medium text-[#657E7C] shrink-0 pr-1">
              语种
            </span>
            <button
              type="button"
              onClick={() => setSelectedLangFilter('all')}
              className={`px-2.5 py-1 rounded-lg text-[12.5px] font-medium transition-colors shrink-0 cursor-pointer ${
                selectedLangFilter === 'all'
                  ? 'bg-[#078463] text-white shadow-[0_4px_12px_-7px_rgba(7,132,99,0.55)]'
                  : 'bg-[#F1F6F5] text-[#3F605C] hover:text-[#078463] hover:bg-emerald-50'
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
                      ? 'bg-[#078463] text-white shadow-[0_4px_12px_-7px_rgba(7,132,99,0.55)]'
                      : 'bg-[#F1F6F5] text-[#3F605C] hover:text-[#078463] hover:bg-emerald-50'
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
                className="h-8 px-2.5 rounded-lg border border-emerald-200 bg-emerald-50/70 text-[#078463] text-[12px] font-medium flex items-center gap-1.5"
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
                    ? `将打包 ${exportableResults.length} 张，已自动跳过 ${excludedCount} 张被排除的卡片`
                    : '选择目录分类方式后打包下载'
                }
                className="h-8 px-3 rounded-lg bg-[#078463] hover:bg-[#056F53] disabled:opacity-40 text-white text-[12.5px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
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
                  className="absolute right-0 top-full mt-1.5 w-64 rounded-xl bg-white border border-[#DCEBE7] shadow-xl p-1.5 z-40"
                >
                  <div className="px-2 py-1 text-[10.5px] font-medium text-[#657E7C] flex items-center justify-between gap-2">
                    <span>选择压缩包目录结构</span>
                    {excludedCount > 0 && (
                      <span className="text-[10px] text-rose-600">
                        已排除 {excludedCount} 张
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleDownloadAllZip('language')}
                    className="w-full px-2.5 py-2 rounded-lg text-left transition-colors flex items-start gap-2 hover:bg-emerald-50/80 text-[#142B2B] hover:text-[#078463] cursor-pointer"
                  >
                    <Folder className="w-3.5 h-3.5 mt-0.5 shrink-0 opacity-80" />
                    <div className="min-w-0 flex-1">
                      <div className="text-[12.5px] font-semibold leading-tight">按语种分文件夹</div>
                      <div className="text-[11px] text-[#657E7C] font-mono mt-0.5 truncate">
                        zh-CN/ · ja/ · ko/
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleDownloadAllZip('source')}
                    className="w-full px-2.5 py-2 rounded-lg text-left transition-colors flex items-start gap-2 hover:bg-emerald-50/80 text-[#142B2B] hover:text-[#078463] cursor-pointer"
                  >
                    <Folder className="w-3.5 h-3.5 mt-0.5 shrink-0 opacity-80" />
                    <div className="min-w-0 flex-1">
                      <div className="text-[12.5px] font-semibold leading-tight">按原图分文件夹</div>
                      <div className="text-[11px] text-[#657E7C] font-mono mt-0.5 truncate">
                        1_图1/ · 2_图2/
                      </div>
                    </div>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* QC / export-status filter: view only, does not change ZIP contents */}
        <div className="px-4 py-1.5 border-t border-[#EDF5F2] bg-[#FAFDFC]/80 flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#657E7C] shrink-0 pr-1">
            <ShieldCheck className="w-3.5 h-3.5 text-[#078463]" />
            质检
          </span>
          {QC_FILTER_OPTIONS.map((opt) => {
            const active = selectedQcFilter === opt.key;
            const count = qcFilterCounts[opt.key];
            return (
              <button
                key={opt.key}
                type="button"
                aria-pressed={active}
                onClick={() => setSelectedQcFilter(opt.key)}
                title={
                  opt.key === 'excluded'
                    ? '显示已被排除导出的卡片（筛选仅影响查看，不改变打包内容）'
                    : '按 AI 质检状态筛选卡片（筛选仅影响查看，不改变打包内容）'
                }
                className={`px-2.5 py-1 rounded-lg text-[11.5px] font-medium transition-colors shrink-0 cursor-pointer inline-flex items-center gap-1 ${
                  active
                    ? opt.key === 'failed' || opt.key === 'excluded'
                      ? 'bg-rose-600 text-white shadow-[0_4px_12px_-7px_rgba(225,29,72,0.5)]'
                      : 'bg-[#078463] text-white shadow-[0_4px_12px_-7px_rgba(7,132,99,0.55)]'
                    : 'bg-[#F1F6F5] text-[#3F605C] hover:text-[#078463] hover:bg-emerald-50'
                }`}
              >
                <span>{opt.label}</span>
                <span
                  className={`font-mono text-[10.5px] tabular-nums ${
                    active ? 'text-white/80' : 'text-[#7D9691]'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
          {excludedCount > 0 && (
            <span className="ml-auto text-[10.5px] text-[#657E7C] whitespace-nowrap">
              打包下载已排除 <strong className="text-rose-600 font-semibold">{excludedCount}</strong> 张
            </span>
          )}
        </div>
      </div>

      {/* Results Grid (grouped by source image when viewing all sources & all languages in multi-image mode) */}
      <div
        onClick={() => {
          if (selectedCardId) onSelectCard(null);
        }}
        className="flex-1 overflow-y-auto p-4 xl:p-5 space-y-6"
      >
        {filteredResults.length === 0 ? (
          <div className="mx-auto mt-10 w-full max-w-md rounded-2xl border border-dashed border-[#BFE8D8] bg-white/85 px-6 py-9 text-center shadow-[0_16px_36px_-30px_rgba(8,132,99,0.35)]">
            <div className="mx-auto mb-3 w-11 h-11 rounded-2xl bg-emerald-50 border border-emerald-100 text-[#078463] flex items-center justify-center">
              <SlidersHorizontal className="w-5 h-5" />
            </div>
            <div className="text-[13px] font-semibold text-[#284C48]">当前筛选条件下没有结果</div>
            <p className="mt-1.5 text-[11.5px] leading-relaxed text-[#708985]">
              筛选只改变卡片显示，不会修改或删除已有图片与打包内容。
            </p>
            <button
              type="button"
              onClick={resetCardFilters}
              className="mt-4 h-8 px-3.5 rounded-lg border border-[#A9E7D0] bg-white hover:bg-emerald-50 text-[#078463] text-[12px] font-semibold cursor-pointer transition-colors"
            >
              重置全部筛选
            </button>
          </div>
        ) : groupedBySource ? (
          groupedBySource.map((group, gIdx) => (
            <section key={group.source.id} className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 px-1">
                <div className="flex items-center gap-2 min-w-0">
                  {group.source.dataUri && (
                    <img
                      src={group.source.dataUri}
                      alt={group.source.name}
                      className="w-6 h-6 rounded-md object-cover border border-[#DFECEA] bg-white shrink-0"
                    />
                  )}
                  <span className="text-[13px] font-semibold text-[#142B2B] truncate">
                    {gIdx + 1}. {group.source.name}
                  </span>
                  {group.source.width && group.source.height ? (
                    <span className="text-[11px] font-mono text-[#657E7C] shrink-0">
                      {group.source.width}×{group.source.height}
                    </span>
                  ) : null}
                </div>
                <span className="text-[11.5px] font-mono text-[#657E7C] shrink-0">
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
          className="fixed inset-0 z-50 bg-[#142B2B]/75 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setLightboxItem(null)}
        >
          <div
            className="studio-modal-enter bg-white rounded-2xl shadow-2xl w-[94vw] max-w-6xl h-[90vh] flex flex-col overflow-hidden border border-[#DCEBE7]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3 border-b border-[#E8F2F0] flex flex-wrap items-center justify-between gap-y-2 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="text-[13.5px] font-semibold text-[#142B2B] shrink-0">
                  {isManyToOne ? `${lightboxItem.sourceImageName} · ` : ''}
                  {lightboxItem.language.name} ({lightboxItem.language.nativeName})
                </span>
                <span className="text-[12px] font-mono tabular-nums text-[#657E7C] truncate">
                  {lightboxItem.outputWidth && lightboxItem.outputHeight
                    ? `${lightboxItem.outputWidth}×${lightboxItem.outputHeight} · `
                    : ''}
                  {lightboxItem.resolution} · {lightboxItem.model}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {lightboxItem.excluded && (
                  <button
                    type="button"
                    disabled={isGenerating}
                    onClick={() => onToggleExcludeItem(lightboxItem)}
                    title="恢复导出，重新纳入打包下载"
                    className="px-3 py-1.5 rounded-lg bg-[#078463] hover:bg-[#056F53] disabled:opacity-40 text-white text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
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
                      ? 'border-[#078463] bg-emerald-50 text-[#078463]'
                      : 'border-[#DFECEA] text-[#3F605C] hover:bg-[#F1F6F5]'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  {showPromptPanel ? '隐藏提示词' : '提示词'}
                </button>
                <button
                  type="button"
                  disabled={Boolean(lightboxItem.excluded)}
                  title={lightboxItem.excluded ? '当前图片已排除导出，请先恢复导出' : undefined}
                  onClick={() => {
                    if (lightboxItem.excluded) return;
                    handleDownloadSingleImage(lightboxItem);
                  }}
                  className={`px-3.5 py-1.5 rounded-lg text-[12px] font-medium inline-flex items-center gap-1.5 ${
                    lightboxItem.excluded
                      ? 'bg-[#E1ECE9] text-[#8DA7A4] cursor-not-allowed'
                      : 'bg-[#078463] hover:bg-[#056F53] text-white cursor-pointer shadow-[0_4px_12px_-7px_rgba(7,132,99,0.55)]'
                  }`}
                >
                  <Download className="w-3.5 h-3.5" />
                  下载原图
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxItem(null)}
                  className="w-8 h-8 rounded-lg hover:bg-[#F1F6F5] flex items-center justify-center text-[#657E7C] cursor-pointer"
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
                    <span className="font-semibold shrink-0">
                      AI 质检未通过{lightboxItem.excluded ? '（已排除导出）' : '（已恢复导出）'}：
                    </span>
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
                <div className="w-full max-h-[45%] lg:max-h-none lg:h-full lg:w-[340px] lg:shrink-0 min-h-0 min-w-0 border-t lg:border-t-0 lg:border-l border-[#E8F2F0] p-4 overflow-y-auto overflow-x-hidden bg-white space-y-4">
                  <div className="min-w-0">
                    <h4 className="text-[12.5px] font-semibold text-[#142B2B] mb-1.5">
                      模型提示词
                    </h4>
                    <pre className="w-full max-w-full text-[11.5px] text-[#3F605C] bg-[#F8FBFA] border border-[#E8F2F0] rounded-lg p-3 whitespace-pre-wrap break-words [overflow-wrap:anywhere] overflow-x-hidden leading-relaxed font-sans">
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
