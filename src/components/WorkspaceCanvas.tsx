import React, { useMemo, useState, useEffect, useRef } from 'react';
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
  ExternalLink,
  SlidersHorizontal,
  Upload,
  Image as ImageIcon,
  History,
  ZoomIn,
  ZoomOut,
  RotateCcw,
} from 'lucide-react';
import type {
  HistoryTask,
  SamplePreset,
  TranslationResultItem,
  UploadedImage,
} from '../types';
import { SAMPLE_PRESETS } from '../data/samples';
import { CompareSlider } from './CompareSlider';

interface WorkspaceCanvasProps {
  sourceImage: UploadedImage | null;
  results: TranslationResultItem[];
  historyItems: HistoryTask[];
  onSelectFiles: (files: FileList | File[]) => void;
  onRetryItem: (item: TranslationResultItem) => void;
  onRemoveSourceImage: () => void;
  onSelectSample: (preset: SamplePreset) => void;
  onRestoreHistoryTask: (task: HistoryTask) => void;
  onTriggerUpload: () => void;
  onOpenSettings: () => void;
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
  sourceImage,
  results,
  historyItems,
  onSelectFiles,
  onRetryItem,
  onRemoveSourceImage,
  onSelectSample,
  onRestoreHistoryTask,
  onTriggerUpload,
  onOpenSettings,
}) => {
  const [selectedLangFilter, setSelectedLangFilter] = useState<string>('all');
  const [lightboxItem, setLightboxItem] = useState<TranslationResultItem | null>(null);
  const [showPromptPanel, setShowPromptPanel] = useState(false);
  const [zipping, setZipping] = useState(false);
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

  // ESC closes comparison lightbox
  useEffect(() => {
    if (!lightboxItem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxItem(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxItem]);

  const uniqueLanguages = useMemo(() => {
    const map = new Map<string, TranslationResultItem['language']>();
    for (const r of results) {
      if (!map.has(r.language.code)) {
        map.set(r.language.code, r.language);
      }
    }
    return Array.from(map.values());
  }, [results]);

  // Keep filter valid if project changes
  useEffect(() => {
    if (
      selectedLangFilter !== 'all' &&
      !uniqueLanguages.some((l) => l.code === selectedLangFilter)
    ) {
      setSelectedLangFilter('all');
    }
  }, [uniqueLanguages, selectedLangFilter]);

  const filteredResults = useMemo(() => {
    if (selectedLangFilter === 'all') return results;
    return results.filter((r) => r.language.code === selectedLangFilter);
  }, [results, selectedLangFilter]);

  const successResults = useMemo(
    () => results.filter((r) => r.status === 'success' && r.outputUrl),
    [results]
  );

  const handleDownloadAllZip = async () => {
    if (successResults.length === 0 || zipping) return;
    setZipping(true);
    try {
      const zip = new JSZip();
      for (const item of successResults) {
        if (!item.outputUrl) continue;
        const resp = await fetch(item.outputUrl);
        if (!resp.ok) continue;
        const blob = await resp.blob();
        const ext = blob.type.includes('jpeg') ? 'jpg' : 'png';
        const safeBase = item.sourceImageName
          .replace(/\.[^/.]+$/, '')
          .replace(/[^\w\u4e00-\u9fa5-]+/g, '_');
        const filename = `${safeBase}_${item.language.code}_v${item.variantIndex}_${item.resolution}.${ext}`;
        zip.file(filename, blob);
      }
      const content = await zip.generateAsync({ type: 'blob' });
      const blobUrl = URL.createObjectURL(content);
      triggerFileDownload(blobUrl, `translated-images-${Date.now()}.zip`);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
    } finally {
      setZipping(false);
    }
  };

  // State 1: Clean Internal Tool Dropzone Canvas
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
            onSelectFiles(e.dataTransfer.files);
          }
        }}
        className="flex-1 flex flex-col items-center justify-center p-4 sm:p-6 lg:p-10 min-w-0 md:h-full md:overflow-auto studio-dot-grid"
      >
        <div className="w-full max-w-2xl space-y-6">
          {/* Centered Functional Dropzone */}
          <div
            onClick={onTriggerUpload}
            className={`rounded-2xl border-2 border-dashed transition-all p-10 sm:p-14 text-center cursor-pointer bg-white ${
              stageDragging
                ? 'border-[#0F766E] bg-teal-50/40 scale-[1.01]'
                : 'border-[#D8D8D2] hover:border-[#18181B]'
            }`}
          >
            <div className="w-12 h-12 rounded-2xl bg-[#F4F4F2] border border-[#E5E5E0] text-[#18181B] flex items-center justify-center mx-auto mb-4">
              <Upload className="w-5 h-5" />
            </div>
            <h2 className="text-[17px] font-semibold text-[#18181B]">
              拖拽图片到这里，或点击上传
            </h2>
            <p className="text-[13px] text-[#71717A] mt-1.5">
              支持上传 PNG / JPG / WEBP，也可以直接按{' '}
              <kbd className="px-1.5 py-0.5 rounded bg-[#F4F4F2] border border-[#E5E5E0] font-mono text-[11.5px] text-[#27272A]">
                Ctrl + V
              </kbd>{' '}
              粘贴截图
            </p>
            <div className="mt-5 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#18181B] text-white text-[13px] font-medium">
              <ImageIcon className="w-4 h-4" />
              选择本地图片
            </div>
          </div>

          {/* Quick Test Samples with Real Thumbnails */}
          <div className="bg-white rounded-xl border border-[#E5E5E0] p-4">
            <div className="flex items-center justify-between mb-3">
              <span className="text-[12px] font-semibold text-[#71717A]">
                快速测试样例
              </span>
              <span className="text-[11px] text-[#A1A1AA]">点击即刻加载</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {SAMPLE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onSelectSample(preset)}
                  className="p-2 rounded-lg border border-[#EFEFEC] hover:border-[#0F766E] bg-[#FAFAF8] hover:bg-teal-50/30 flex items-center gap-2.5 text-left transition-colors cursor-pointer group"
                >
                  <div className="w-11 h-14 rounded-md overflow-hidden bg-white border border-[#E5E5E0] shrink-0">
                    <img
                      src={preset.src}
                      alt={preset.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[12.5px] font-semibold text-[#18181B] truncate">
                        {preset.title}
                      </span>
                      <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-white border border-[#E5E5E0] text-[#52524E] shrink-0">
                        {preset.langTag}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#71717A] truncate mt-0.5">
                      {preset.subtitle}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Recent Tasks Shortcut (if any) */}
          {historyItems.length > 0 && (
            <div className="bg-white rounded-xl border border-[#E5E5E0] p-4">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#71717A] mb-3">
                <History className="w-3.5 h-3.5" />
                最近任务
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {historyItems.slice(0, 3).map((task) => (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => onRestoreHistoryTask(task)}
                    className="p-2 rounded-lg border border-[#EFEFEC] hover:border-[#0F766E] bg-[#FAFAF8] flex items-center gap-2.5 text-left transition-colors cursor-pointer"
                  >
                    <div className="w-10 h-10 rounded-md overflow-hidden bg-white border border-[#E5E5E0] shrink-0">
                      {task.sourceThumb && (
                        <img
                          src={task.sourceThumb}
                          alt={task.sourceName}
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-[12px] font-semibold text-[#18181B] truncate">
                        {task.sourceName}
                      </div>
                      <div className="text-[11px] text-[#71717A] truncate">
                        {task.languages.map((l) => l.name.replace('（简体）', '')).join(' / ')}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </main>
    );
  }

  // State 2: Single Uploaded Source Preview (before generation) with inline wheel zoom & pan
  if (sourceImage && results.length === 0) {
    return (
      <main className="flex-1 flex flex-col min-w-0 md:h-full md:overflow-hidden studio-dot-grid">
        <div className="min-h-11 py-2 px-4 md:px-5 bg-white border-b border-[#E5E5E0] flex flex-wrap items-center justify-between gap-2 text-[12.5px] shrink-0">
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
              onClick={onRemoveSourceImage}
              className="px-2.5 py-1 rounded-lg border border-[#E5E5E0] bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-600 text-[#52524E] text-[12px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              移除
            </button>
          </div>
        </div>

        <div className="flex-1 md:overflow-hidden p-4 md:p-5 flex items-center justify-center">
          <div className="w-full min-h-[300px] md:h-full max-w-4xl bg-white rounded-xl border border-[#E5E5E0] overflow-hidden flex flex-col">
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
              className={`relative flex-1 checker-bg flex items-center justify-center overflow-hidden p-4 select-none touch-none ${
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
          </div>
        </div>
      </main>
    );
  }

  // State 3: Translation Results Workspace
  return (
    <main className="flex-1 flex flex-col min-w-0 md:h-full md:overflow-hidden studio-dot-grid">
      {/* Unified Minimal Results Toolbar */}
      <div className="px-4 md:px-5 py-2.5 bg-white border-b border-[#E5E5E0] flex flex-wrap items-center justify-between gap-3 shrink-0">
        {/* Language Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto">
          <button
            type="button"
            onClick={() => setSelectedLangFilter('all')}
            className={`px-2.5 py-1 rounded-lg text-[12.5px] font-medium transition-colors shrink-0 cursor-pointer ${
              selectedLangFilter === 'all'
                ? 'bg-[#18181B] text-white'
                : 'bg-[#F4F4F2] text-[#52524E] hover:text-[#18181B]'
            }`}
          >
            全部 ({results.length})
          </button>
          {uniqueLanguages.map((lang) => {
            const count = results.filter((r) => r.language.code === lang.code).length;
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

        {/* Batch ZIP */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={successResults.length === 0 || zipping}
            onClick={handleDownloadAllZip}
            className="h-8 px-3 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] disabled:opacity-40 text-white text-[12.5px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            {zipping ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Archive className="w-3.5 h-3.5" />
            )}
            打包下载 ({successResults.length})
          </button>
        </div>
      </div>

      {/* Results Grid */}
      <div className="flex-1 overflow-y-auto p-5">
        <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 xl:grid-cols-3">
          {filteredResults.map((item) => {
            const safeFilename = `${item.sourceImageName.replace(/\.[^/.]+$/, '')}_${item.language.code}_${item.resolution}.png`;
            return (
              <div
                key={item.id}
                className="bg-white rounded-xl border border-[#E5E5E0] overflow-hidden flex flex-col"
              >
                {/* Card Header */}
                <div className="px-3.5 py-2 border-b border-[#EFEFEC] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[12.5px] font-semibold text-[#18181B] shrink-0">
                      {item.language.name}
                    </span>
                    <span className="text-[11px] text-[#71717A] truncate">
                      {item.language.nativeName}
                    </span>
                    {item.variantIndex > 1 && (
                      <span className="text-[10.5px] font-mono px-1.5 rounded bg-[#F4F4F2] text-[#71717A]">
                        #{item.variantIndex}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 text-[11px] font-mono text-[#71717A]">
                    <span>{item.resolution}</span>
                    {item.durationMs && (
                      <span className="inline-flex items-center gap-0.5">
                        · <Clock className="w-3 h-3" />
                        {(item.durationMs / 1000).toFixed(1)}s
                      </span>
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
                        className="absolute inset-0 w-full h-full object-cover opacity-15 blur-xs"
                      />
                      <div className="relative z-10 bg-white/95 px-5 py-3.5 rounded-xl shadow-sm border border-[#E5E5E0] flex flex-col items-center gap-2">
                        <Loader2 className="w-5 h-5 text-[#0F766E] animate-spin" />
                        <div className="text-[13px] font-semibold text-[#18181B]">
                          {item.status === 'queued'
                            ? '排队中...'
                            : `正在翻译为 ${item.language.name}`}
                        </div>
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
                        <div className="p-5 text-center flex flex-col items-center justify-center gap-2.5 max-w-sm">
                          <div className="w-10 h-10 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center">
                            <AlertTriangle className="w-5 h-5" />
                          </div>
                          <div className="text-[13px] font-semibold text-[#18181B]">
                            {isModelNotOpen
                              ? '当前账号尚未开通该模型'
                              : isRateLimit
                                ? '触发接口频率限制 (429)'
                                : '生成失败'}
                          </div>
                          <p className="text-[11.5px] text-rose-700 bg-rose-50 border border-rose-100 rounded-lg px-3 py-2 break-all leading-relaxed font-mono">
                            {item.error || '请求失败'}
                          </p>
                          <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
                            {isModelNotOpen && (
                              <>
                                <a
                                  href="https://console.volcengine.com/ark/region:ark+cn-beijing/openManagement"
                                  target="_blank"
                                  rel="noreferrer"
                                  className="px-2.5 py-1.5 rounded-lg bg-[#18181B] hover:bg-[#27272A] text-white text-[12px] font-medium inline-flex items-center gap-1"
                                >
                                  开通模型
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                                <button
                                  type="button"
                                  onClick={onOpenSettings}
                                  className="px-2.5 py-1.5 rounded-lg border border-[#E5E5E0] bg-white hover:bg-[#F4F4F2] text-[#18181B] text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <SlidersHorizontal className="w-3 h-3" />
                                  切换
                                </button>
                              </>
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
                              onClick={() => onRetryItem(item)}
                              className="px-3 py-1.5 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] text-white text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer"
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
                        onClick={() => {
                          setShowPromptPanel(false);
                          setLightboxItem(item);
                        }}
                        className="max-h-full max-w-full object-contain rounded-lg cursor-zoom-in"
                      />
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
                    </div>
                  )}
                </div>

                {/* Card Footer */}
                <div className="px-3.5 py-2 border-t border-[#EFEFEC] bg-white flex items-center justify-between gap-2">
                  <span className="text-[11.5px] text-[#71717A] truncate max-w-[130px]">
                    {item.sourceImageName}
                  </span>
                  <div className="flex items-center gap-1">
                    {item.status === 'success' && (
                      <>
                        <button
                          type="button"
                          onClick={() => onRetryItem(item)}
                          title="重新生成"
                          className="p-1.5 rounded-md hover:bg-[#F4F4F2] text-[#71717A] hover:text-[#18181B] transition-colors cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowPromptPanel(false);
                            setLightboxItem(item);
                          }}
                          className="px-2.5 py-1 rounded-md bg-[#F4F4F2] hover:bg-[#E7E7E2] text-[#27272A] text-[11.5px] font-medium cursor-pointer"
                        >
                          对比
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            item.outputUrl &&
                            triggerFileDownload(item.outputUrl, safeFilename)
                          }
                          className="px-2.5 py-1 rounded-md bg-[#18181B] hover:bg-[#27272A] text-white text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer"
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
          })}
        </div>
      </div>

      {/* Lightbox Modal with Zoomable Interactive Compare Slider */}
      {lightboxItem && lightboxItem.outputUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setLightboxItem(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl w-[94vw] max-w-6xl h-[90vh] flex flex-col overflow-hidden border border-[#E5E5E0]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3 border-b border-[#EFEFEC] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="text-[13.5px] font-semibold text-[#18181B] shrink-0">
                  {lightboxItem.language.name} ({lightboxItem.language.nativeName})
                </span>
                <span className="text-[12px] font-mono text-[#71717A] truncate">
                  {lightboxItem.resolution} · {lightboxItem.model}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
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
                  onClick={() =>
                    lightboxItem.outputUrl &&
                    triggerFileDownload(
                      lightboxItem.outputUrl,
                      `${lightboxItem.sourceImageName.replace(/\.[^/.]+$/, '')}_${lightboxItem.language.code}.png`
                    )
                  }
                  className="px-3.5 py-1.5 rounded-lg bg-[#18181B] hover:bg-[#27272A] text-white text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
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

            <div className="flex-1 min-h-0 overflow-hidden flex flex-col lg:flex-row">
              <div className="flex-1 min-h-0 p-3 bg-[#F4F4F2] flex items-center justify-center">
                <CompareSlider
                  originalSrc={lightboxItem.sourceDataUri}
                  translatedSrc={lightboxItem.outputUrl}
                  originalLabel="原图"
                  translatedLabel={lightboxItem.language.name}
                  className="w-full h-full"
                />
              </div>

              {showPromptPanel && (
                <div className="w-full lg:w-[320px] border-t lg:border-t-0 lg:border-l border-[#EFEFEC] p-4 overflow-y-auto bg-white space-y-4">
                  {lightboxItem.textPairs && lightboxItem.textPairs.length > 0 && (
                    <div>
                      <h4 className="text-[12.5px] font-semibold text-[#18181B] mb-2">
                        识别文案对照（{lightboxItem.textPairs.length} 条）
                      </h4>
                      <div className="space-y-2">
                        {lightboxItem.textPairs.map((pair, idx) => (
                          <div
                            key={idx}
                            className="p-2.5 rounded-lg bg-[#FAFAF8] border border-[#EFEFEC] text-[12px]"
                          >
                            {pair.area && (
                              <div className="text-[10.5px] text-[#0F766E] font-semibold mb-0.5">
                                {pair.area}
                              </div>
                            )}
                            <div className="text-[#71717A]">{pair.original}</div>
                            <div className="text-[#18181B] font-medium mt-1">
                              → {pair.translated}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div>
                    <h4 className="text-[12.5px] font-semibold text-[#18181B] mb-1.5">
                      模型提示词
                    </h4>
                    <pre className="text-[11.5px] text-[#52524E] bg-[#FAFAF8] border border-[#EFEFEC] rounded-lg p-3 whitespace-pre-wrap leading-relaxed font-sans">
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
