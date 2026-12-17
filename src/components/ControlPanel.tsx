import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Loader2,
  ArrowRight,
  RotateCcw,
  RefreshCw,
  Pencil,
  Plus,
  ZoomIn,
  Lock,
  ChevronDown,
  Check,
} from 'lucide-react';
import type {
  CardEditConfig,
  FineTuningPreset,
  LanguagePreset,
  RemoteModelItem,
  ResolutionTier,
  TranslationMode,
  TranslationResultItem,
  UploadedImage,
} from '../types';
import {
  inferImageFormatFromSource,
  type SizeFitMode,
} from '../utils/imageResize';
import {
  formatStorageBytes,
  type BrowserStorageEstimate,
} from '../utils/historyDb';
import { estimateBatchCostCny, getModelInsight } from '../utils/providers';
import {
  PRIMARY_LANGUAGES,
  MORE_LANGUAGES,
  MAX_SELECTED_LANGUAGES,
  findLanguageByCode,
} from '../data/languages';
import { areLangCodeSetsEqual } from '../utils/languagePresets';
import {
  areCustomPromptsEqual,
  MAX_CUSTOM_PROMPT_LENGTH,
} from '../utils/fineTuningPresets';

interface ControlPanelProps {
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  mode: TranslationMode;
  onModeChange: (mode: TranslationMode) => void;
  sourceImages: UploadedImage[];
  activeSourceImage: UploadedImage | null;
  hasResults: boolean;
  hasApiKey: boolean;
  activeImageModel: string;
  availableImageModels?: RemoteModelItem[];
  onSelectImageModel: (modelId: string) => void;
  onOpenSettings: () => void;
  selectedCard?: TranslationResultItem | null;
  cardEditConfig?: CardEditConfig | null;
  cardSupportedResolutions?: ResolutionTier[];
  onUpdateCardEditConfig?: (patch: Partial<CardEditConfig>) => void;
  onClearSelectedCard?: () => void;
  onRegenerateSelectedCard?: () => void;
  storageEstimate: BrowserStorageEstimate | null;
  onSelectPreviewImage: (id: string) => void;
  onInspectSourceImage: (image: UploadedImage) => void;
  onSelectFiles: (files: FileList | File[], behavior?: 'auto' | 'append') => void;
  onRemoveImage: (id?: string) => void;
  onClearImages: () => void;
  selectedLangCodes: string[];
  generatedLangCodes: string[];
  onToggleLanguage: (code: string) => void;
  onClearLanguages: () => void;
  onOpenMoreLanguages: () => void;
  languagePresets: LanguagePreset[];
  onApplyLanguagePreset: (preset: LanguagePreset) => void;
  onOpenCreateLanguagePreset: (prefillCurrent: boolean) => void;
  onOpenEditLanguagePreset: (preset: LanguagePreset) => void;
  onOpenManageLanguagePresets: () => void;
  resolution: ResolutionTier;
  supportedResolutions: ResolutionTier[];
  onResolutionChange: (res: ResolutionTier) => void;
  reviewCopyBeforeRender: boolean;
  onReviewCopyBeforeRenderChange: (val: boolean) => void;
  autoQcAfterRender: boolean;
  onAutoQcAfterRenderChange: (val: boolean) => void;
  matchSourceSize: boolean;
  onMatchSourceSizeChange: (val: boolean) => void;
  sizeFitMode: SizeFitMode;
  onSizeFitModeChange: (mode: SizeFitMode) => void;
  countPerPair: number;
  onCountPerPairChange: (n: number) => void;
  customPrompt: string;
  onCustomPromptChange: (val: string) => void;
  fineTuningPresets: FineTuningPreset[];
  onApplyFineTuningPreset: (preset: FineTuningPreset) => void;
  onOpenCreateFineTuningPreset: (prefillCurrent: boolean) => void;
  onOpenEditFineTuningPreset: (preset: FineTuningPreset) => void;
  onOpenManageFineTuningPresets: () => void;
  isGenerating: boolean;
  progressText: string;
  onGenerate: () => void;
  onNewTask: () => void;
}

const TIER_PIXEL_CAP: Record<ResolutionTier, number> = {
  '1K': 1024 * 1024,
  '1.5K': 1536 * 1536,
  '2K': 2048 * 2048,
  '3K': 3072 * 3072,
  '4K': 4096 * 4096,
};

const CUSTOM_PROMPT_LINE_HEIGHT = 20;
const CUSTOM_PROMPT_MIN_HEIGHT = CUSTOM_PROMPT_LINE_HEIGHT * 3;
const CUSTOM_PROMPT_MAX_HEIGHT = CUSTOM_PROMPT_LINE_HEIGHT * 5;

export const ControlPanel: React.FC<ControlPanelProps> = ({
  fileInputRef,
  mode,
  onModeChange,
  sourceImages,
  activeSourceImage,
  hasResults,
  hasApiKey,
  activeImageModel,
  availableImageModels = [],
  onSelectImageModel,
  onOpenSettings,
  selectedCard = null,
  cardEditConfig = null,
  cardSupportedResolutions,
  onUpdateCardEditConfig,
  onClearSelectedCard,
  onRegenerateSelectedCard,
  storageEstimate,
  onSelectPreviewImage,
  onInspectSourceImage,
  onSelectFiles,
  onRemoveImage,
  onClearImages,
  selectedLangCodes,
  generatedLangCodes,
  onToggleLanguage,
  onClearLanguages,
  onOpenMoreLanguages,
  languagePresets,
  onApplyLanguagePreset,
  onOpenCreateLanguagePreset,
  onOpenEditLanguagePreset,
  onOpenManageLanguagePresets,
  resolution,
  supportedResolutions,
  onResolutionChange,
  reviewCopyBeforeRender,
  onReviewCopyBeforeRenderChange,
  autoQcAfterRender,
  onAutoQcAfterRenderChange,
  matchSourceSize,
  onMatchSourceSizeChange,
  sizeFitMode,
  onSizeFitModeChange,
  countPerPair,
  onCountPerPairChange,
  customPrompt,
  onCustomPromptChange,
  fineTuningPresets,
  onApplyFineTuningPreset,
  onOpenCreateFineTuningPreset,
  onOpenEditFineTuningPreset,
  onOpenManageFineTuningPresets,
  isGenerating,
  progressText,
  onGenerate,
  onNewTask,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const [modelDropdownOpen, setModelDropdownOpen] = useState(false);
  const modelDropdownRef = useRef<HTMLDivElement>(null);
  const customPromptRef = useRef<HTMLTextAreaElement>(null);

  const isCardEditMode = Boolean(selectedCard && cardEditConfig);
  const effectiveModel = isCardEditMode
    ? cardEditConfig!.imageModel || activeImageModel
    : activeImageModel;
  const activeLiveModel = availableImageModels.find((m) => m.id === effectiveModel);
  const activeModelAvailability = activeLiveModel?.availability;
  const isActiveModelBlocked =
    activeModelAvailability === 'not_open' || activeModelAvailability === 'unavailable';

  useEffect(() => {
    if (!modelDropdownOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (modelDropdownRef.current && !modelDropdownRef.current.contains(e.target as Node)) {
        setModelDropdownOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setModelDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [modelDropdownOpen]);

  useEffect(() => {
    setModelDropdownOpen(false);
  }, [selectedCard?.id, isGenerating]);

  const handleEffectiveModelChange = (modelId: string) => {
    if (isCardEditMode) {
      onUpdateCardEditConfig?.({ imageModel: modelId });
    } else {
      onSelectImageModel(modelId);
    }
    setModelDropdownOpen(false);
  };
  const effectiveResolution = isCardEditMode ? cardEditConfig!.resolution : resolution;
  const effectiveSupportedResolutions = isCardEditMode
    ? cardSupportedResolutions && cardSupportedResolutions.length > 0
      ? cardSupportedResolutions
      : supportedResolutions
    : supportedResolutions;
  const effectiveMatchSourceSize = isCardEditMode
    ? cardEditConfig!.matchSourceSize
    : matchSourceSize;
  const effectiveSizeFitMode = isCardEditMode ? cardEditConfig!.sizeFitMode : sizeFitMode;
  const effectiveCustomPrompt = isCardEditMode ? cardEditConfig!.customPrompt : customPrompt;
  const effectiveReviewCopy = isCardEditMode
    ? cardEditConfig!.reviewCopyBeforeRender
    : reviewCopyBeforeRender;
  const effectiveAutoQc = isCardEditMode ? cardEditConfig!.autoQcAfterRender : autoQcAfterRender;

  const handleEffectiveResolutionChange = (tier: ResolutionTier) => {
    if (isCardEditMode) {
      onUpdateCardEditConfig?.({ resolution: tier });
    } else {
      onResolutionChange(tier);
    }
  };
  const handleEffectiveMatchSourceSizeChange = (val: boolean) => {
    if (isCardEditMode) {
      onUpdateCardEditConfig?.({ matchSourceSize: val });
    } else {
      onMatchSourceSizeChange(val);
    }
  };
  const handleEffectiveSizeFitModeChange = (val: SizeFitMode) => {
    if (isCardEditMode) {
      onUpdateCardEditConfig?.({ sizeFitMode: val });
    } else {
      onSizeFitModeChange(val);
    }
  };
  const handleEffectiveCustomPromptChange = (val: string) => {
    if (isCardEditMode) {
      onUpdateCardEditConfig?.({ customPrompt: val });
    } else {
      onCustomPromptChange(val);
    }
  };
  const handleEffectiveReviewCopyChange = (val: boolean) => {
    if (isCardEditMode) {
      onUpdateCardEditConfig?.({ reviewCopyBeforeRender: val });
    } else {
      onReviewCopyBeforeRenderChange(val);
    }
  };
  const handleEffectiveAutoQcChange = (val: boolean) => {
    if (isCardEditMode) {
      onUpdateCardEditConfig?.({ autoQcAfterRender: val });
    } else {
      onAutoQcAfterRenderChange(val);
    }
  };

  const hasCustomPrompt = effectiveCustomPrompt.trim().length > 0;

  useLayoutEffect(() => {
    const el = customPromptRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(
      Math.max(el.scrollHeight, CUSTOM_PROMPT_MIN_HEIGHT),
      CUSTOM_PROMPT_MAX_HEIGHT
    );
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > CUSTOM_PROMPT_MAX_HEIGHT ? 'auto' : 'hidden';
  }, [effectiveCustomPrompt]);

  const handleClearCustomPrompt = () => {
    handleEffectiveCustomPromptChange('');
  };

  const extraDisplayedLanguages = useMemo(
    () =>
      MORE_LANGUAGES.filter(
        (l) =>
          selectedLangCodes.includes(l.code) ||
          generatedLangCodes.includes(l.code)
      ),
    [selectedLangCodes, generatedLangCodes]
  );

  const isManyToOne = mode === 'many-to-one';
  const cardSourceImage = useMemo<UploadedImage | null>(() => {
    if (!selectedCard) return null;
    const matched = sourceImages.find((s) => s.id === selectedCard.sourceImageId);
    if (matched) return matched;
    return {
      id: selectedCard.sourceImageId,
      name: selectedCard.sourceImageName,
      dataUri: selectedCard.sourceDataUri,
      width: selectedCard.sourceWidth || activeSourceImage?.width || 0,
      height: selectedCard.sourceHeight || activeSourceImage?.height || 0,
      sizeBytes: Math.round((selectedCard.sourceDataUri.length * 3) / 4),
    };
  }, [selectedCard, sourceImages, activeSourceImage]);
  const sourceImage = isCardEditMode ? cardSourceImage : activeSourceImage;
  const totalGenerateCount = isCardEditMode
    ? 1
    : sourceImages.length > 0 && selectedLangCodes.length > 0
      ? (isManyToOne ? sourceImages.length : 1) * selectedLangCodes.length * countPerPair
      : 0;
  const reachedMaxLang = selectedLangCodes.length >= MAX_SELECTED_LANGUAGES;
  const hasMatchingPreset = useMemo(
    () =>
      selectedLangCodes.length > 0 &&
      languagePresets.some((p) => areLangCodeSetsEqual(p.langCodes, selectedLangCodes)),
    [languagePresets, selectedLangCodes]
  );
  const hasMatchingFineTuningPreset = useMemo(
    () =>
      hasCustomPrompt &&
      fineTuningPresets.some((p) => areCustomPromptsEqual(p.customPrompt, effectiveCustomPrompt)),
    [fineTuningPresets, hasCustomPrompt, effectiveCustomPrompt]
  );
  const activeModelInsight = useMemo(
    () => (effectiveModel ? getModelInsight(effectiveModel) : null),
    [effectiveModel]
  );
  const batchCostEstimate = useMemo(
    () =>
      effectiveModel && totalGenerateCount > 0
        ? estimateBatchCostCny(effectiveModel, effectiveResolution, totalGenerateCount)
        : null,
    [effectiveModel, effectiveResolution, totalGenerateCount]
  );
  const showLowIpmWarning = Boolean(
    !isCardEditMode &&
      activeModelInsight?.ipmLimit &&
      activeModelInsight.ipmLimit <= 50 &&
      totalGenerateCount >= 25
  );

  const estimatedBatchStorageBytes = useMemo(() => {
    if (totalGenerateCount <= 0) return 0;
    const targetImages = isCardEditMode
      ? cardSourceImage
        ? [cardSourceImage]
        : []
      : isManyToOne
        ? sourceImages
        : sourceImage
          ? [sourceImage]
          : [];
    const perLangMultiplier = isCardEditMode ? 1 : selectedLangCodes.length * countPerPair;
    let totalBytes = 0;
    for (const img of targetImages) {
      const fmt = inferImageFormatFromSource(img.dataUri, img.name);
      // Conservative Data URI size estimate in IndexedDB (includes ~1.33x base64 overhead)
      const perOutputBytes =
        fmt === 'png'
          ? effectiveResolution === '3K' || effectiveResolution === '4K'
            ? 8.5 * 1024 * 1024
            : effectiveResolution === '2K'
              ? 5.0 * 1024 * 1024
              : 3.0 * 1024 * 1024
          : effectiveResolution === '3K' || effectiveResolution === '4K'
            ? 2.8 * 1024 * 1024
            : effectiveResolution === '2K'
              ? 1.6 * 1024 * 1024
              : 0.9 * 1024 * 1024;
      totalBytes += (img.dataUri?.length || img.sizeBytes || 0) + perOutputBytes * perLangMultiplier;
    }
    return totalBytes;
  }, [
    totalGenerateCount,
    isCardEditMode,
    cardSourceImage,
    isManyToOne,
    sourceImages,
    sourceImage,
    selectedLangCodes.length,
    countPerPair,
    effectiveResolution,
  ]);

  const storageWarningText = useMemo<string | null>(() => {
    if (totalGenerateCount <= 0) return null;
    if (storageEstimate?.supported) {
      const isLowSpace =
        storageEstimate.availableBytes < 120 * 1024 * 1024 ||
        estimatedBatchStorageBytes >= storageEstimate.availableBytes * 0.7;
      if (!isLowSpace) return null;
      return `本批预计需约 ${formatStorageBytes(estimatedBatchStorageBytes)}，当前浏览器剩余本地空间 ${formatStorageBytes(storageEstimate.availableBytes)}，建议生成后及时打包下载或清理旧历史。`;
    }
    if (totalGenerateCount >= 20) {
      return `本批共 ${totalGenerateCount} 张，若超出浏览器本地存储上限将自动清理最早的历史记录，建议生成后及时打包下载。`;
    }
    return null;
  }, [totalGenerateCount, storageEstimate, estimatedBatchStorageBytes]);

  const recommendedResolutionHint = useMemo<{
    tier: ResolutionTier;
    pixelsWan: number;
  } | null>(() => {
    if (!effectiveMatchSourceSize) return null;
    const targetImages = isCardEditMode
      ? cardSourceImage
        ? [cardSourceImage]
        : []
      : isManyToOne
        ? sourceImages
        : sourceImage
          ? [sourceImage]
          : [];
    if (targetImages.length === 0) return null;
    const maxArea = targetImages.reduce(
      (max, img) => Math.max(max, (img.width || 0) * (img.height || 0)),
      0
    );
    if (maxArea <= 0) return null;

    const currentCap = TIER_PIXEL_CAP[effectiveResolution] || TIER_PIXEL_CAP['1K'];
    if (maxArea <= currentCap * 1.05) return null;

    const sortedSupported = [...effectiveSupportedResolutions].sort(
      (a, b) => (TIER_PIXEL_CAP[a] || 0) - (TIER_PIXEL_CAP[b] || 0)
    );
    const higherTiers = sortedSupported.filter(
      (t) => (TIER_PIXEL_CAP[t] || 0) > currentCap
    );
    if (higherTiers.length === 0) return null;

    const minimalCovering =
      higherTiers.find((t) => (TIER_PIXEL_CAP[t] || 0) >= maxArea) ||
      higherTiers[higherTiers.length - 1];

    return {
      tier: minimalCovering,
      pixelsWan: Math.round(maxArea / 10000),
    };
  }, [
    effectiveMatchSourceSize,
    isCardEditMode,
    cardSourceImage,
    sourceImages,
    isManyToOne,
    sourceImage,
    effectiveResolution,
    effectiveSupportedResolutions,
  ]);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onSelectFiles(
        e.dataTransfer.files,
        isManyToOne && sourceImages.length > 0 ? 'append' : 'auto'
      );
    }
  };

  return (
    <aside className="w-full lg:w-[308px] xl:w-[332px] bg-white border-t lg:border-t-0 lg:border-l border-[#E5E5E0] flex flex-col shrink-0 lg:h-full lg:overflow-hidden">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onSelectFiles(
              e.target.files,
              isManyToOne && sourceImages.length > 0 ? 'append' : 'auto'
            );
            e.target.value = '';
          }
        }}
      />

      {/* Panel Header - aligns horizontally with Left Sidebar & Center Toolbar */}
      <div
        className={`h-11 px-4 border-b flex items-center justify-between gap-2 shrink-0 select-none ${
          isCardEditMode ? 'bg-[#F5FAF9] border-[#CBE3DF]' : 'border-[#EFEFEC]'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-[3px] h-3.5 rounded-full shrink-0 ${
              isCardEditMode ? 'bg-[#0F766E]' : 'bg-[#18181B]'
            }`}
          />
          <span className="text-[12.5px] font-semibold text-[#18181B] truncate">
            {isCardEditMode ? '单卡重绘配置' : '翻译配置'}
          </span>
        </div>
        {isCardEditMode ? (
          <button
            type="button"
            disabled={isGenerating}
            onClick={() => onClearSelectedCard?.()}
            title="退出单卡编辑，返回项目配置"
            className="px-2 py-1 rounded-md text-[11.5px] font-medium text-[#0F766E] hover:bg-teal-100/60 inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-40"
          >
            <X className="w-3.5 h-3.5" />
            <span>退出</span>
          </button>
        ) : (
          <span className="text-[11px] font-mono tabular-nums text-[#71717A] truncate">
            {selectedLangCodes.length > 0
              ? `${selectedLangCodes.length} 语种 · ${resolution}`
              : resolution}
          </span>
        )}
      </div>

      <div className="lg:flex-1 lg:overflow-y-auto px-4 py-4 space-y-5">
        {isCardEditMode && selectedCard ? (
          <>
            {/* Selected Card Banner */}
            <div className="rounded-xl border border-[#CBE3DF] bg-[#F5FAF9]/85 px-3 py-2.5 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-[#0F766E]">
                  单卡微调重绘
                </span>
                <span className="text-[10.5px] text-[#52524E]">重绘后覆盖原图</span>
              </div>
              <p className="text-[11px] text-[#52524E] leading-snug">
                已自动载入该卡片生成时的参数；源图、目标语言与生成张数已锁定，可调整模型、分辨率与补充要求后覆盖重绘。
              </p>
            </div>

            {/* Locked Source Image */}
            {cardSourceImage && (
              <section>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[12px] font-semibold uppercase tracking-wider text-[#71717A]">
                    源图片
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10.5px] text-[#71717A]">
                    <Lock className="w-3 h-3" />
                    已锁定
                  </span>
                </div>
                <div
                  onClick={() => onInspectSourceImage(cardSourceImage)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onInspectSourceImage(cardSourceImage);
                    }
                  }}
                  title="点击放大查看原图详情"
                  className="group p-2.5 flex items-center gap-3 rounded-xl border border-[#E5E5E0] bg-[#FAFAF8] hover:bg-white transition-colors cursor-pointer"
                >
                  <div className="relative w-11 h-11 rounded-lg overflow-hidden border border-[#E5E5E0] bg-white shrink-0">
                    <img
                      src={cardSourceImage.dataUri}
                      alt={cardSourceImage.name}
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                      <ZoomIn className="w-3.5 h-3.5" />
                    </span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[12.5px] font-medium text-[#18181B] truncate group-hover:text-[#0F766E]">
                      {cardSourceImage.name}
                    </div>
                    <div className="text-[11px] font-mono text-[#71717A] mt-0.5">
                      {cardSourceImage.width > 0 && cardSourceImage.height > 0
                        ? `${cardSourceImage.width} × ${cardSourceImage.height}`
                        : '原图'}
                    </div>
                  </div>
                </div>
              </section>
            )}

            {/* Locked Target Language */}
            <section>
              <div className="flex items-center justify-between mb-2">
                <span className="text-[12px] font-semibold uppercase tracking-wider text-[#71717A]">
                  目标语言
                </span>
                <span className="inline-flex items-center gap-1 text-[10.5px] text-[#71717A]">
                  <Lock className="w-3 h-3" />
                  仅限当前语种
                </span>
              </div>
              <div className="px-3 py-2 rounded-xl border border-[#CBE3DF] bg-[#F5FAF9]/75 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#0F766E] shrink-0" />
                  <span className="text-[12.5px] font-semibold text-[#18181B] truncate">
                    {selectedCard.language.name}
                  </span>
                  {selectedCard.language.nativeName &&
                    selectedCard.language.nativeName !== selectedCard.language.name && (
                      <span className="text-[11.5px] text-[#71717A] truncate">
                        {selectedCard.language.nativeName}
                      </span>
                    )}
                </div>
                {selectedCard.variantIndex > 1 && (
                  <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-white border border-[#E5E5E0] text-[#52524E] shrink-0">
                    #{selectedCard.variantIndex}
                  </span>
                )}
              </div>
            </section>
          </>
        ) : (
          <>
            {/* Mode Switcher: Single Image vs Multi-Image */}
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#F4F4F2] border border-[#EAEAE5]">
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => onModeChange('one-to-many')}
                className={`py-1.5 px-2 rounded-lg text-[12px] font-medium transition-all cursor-pointer disabled:cursor-not-allowed ${
                  !isManyToOne
                    ? 'bg-white text-[#18181B] shadow-2xs font-semibold'
                    : 'text-[#71717A] hover:text-[#18181B]'
                }`}
              >
                单图模式
              </button>
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => onModeChange('many-to-one')}
                className={`py-1.5 px-2 rounded-lg text-[12px] font-medium transition-all cursor-pointer disabled:cursor-not-allowed ${
                  isManyToOne
                    ? 'bg-white text-[#18181B] shadow-2xs font-semibold'
                    : 'text-[#71717A] hover:text-[#18181B]'
                }`}
              >
                多图模式
              </button>
            </div>

            {/* 1. Source Image Card / Batch List (hidden before first upload to keep focus on main canvas) */}
            {sourceImages.length > 0 && (
              <section>
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[12px] font-semibold uppercase tracking-wider text-[#71717A]">
                      源图片
                    </span>
                    {isManyToOne && sourceImages.length > 0 && (
                      <span className="text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded bg-[#F4F4F2] text-[#52524E]">
                        {sourceImages.length}
                      </span>
                    )}
                  </div>
                  {isManyToOne ? (
                    <div className="flex items-center gap-2.5 text-[12px]">
                      <button
                        type="button"
                        disabled={isGenerating}
                        onClick={() => fileInputRef.current?.click()}
                        className="text-[#0F766E] hover:underline font-medium inline-flex items-center gap-0.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <Plus className="w-3 h-3" />
                        添加图片
                      </button>
                      {sourceImages.length > 1 && (
                        <button
                          type="button"
                          disabled={isGenerating}
                          onClick={onClearImages}
                          className="text-[#71717A] hover:text-rose-600 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          清空
                        </button>
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={() => fileInputRef.current?.click()}
                      className="text-[12px] text-[#0F766E] hover:underline font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <RefreshCw className="w-3 h-3" />
                      更换图片
                    </button>
                  )}
                </div>

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={handleDrop}
                  className={`rounded-xl border transition-colors ${
                    isDragging
                      ? 'border-[#0F766E] bg-teal-50/40'
                      : 'border-[#E5E5E0] bg-[#FAFAF8]'
                  }`}
                >
                  {!isManyToOne && sourceImage ? (
                    <div
                      onClick={() => onInspectSourceImage(sourceImage)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onInspectSourceImage(sourceImage);
                        }
                      }}
                      title="点击放大查看原图详情"
                      className="group p-2.5 flex items-center gap-3 rounded-xl hover:bg-white/80 transition-colors cursor-pointer"
                    >
                      <div className="relative w-12 h-12 rounded-lg overflow-hidden border border-[#E5E5E0] bg-white shrink-0">
                        <img
                          src={sourceImage.dataUri}
                          alt={sourceImage.name}
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                          <ZoomIn className="w-4 h-4" />
                        </span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-[12.5px] font-medium text-[#18181B] truncate group-hover:text-[#0F766E] transition-colors">
                          {sourceImage.name}
                        </div>
                        <div className="text-[11px] font-mono text-[#71717A] mt-0.5">
                          {sourceImage.width} × {sourceImage.height}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={isGenerating}
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveImage(sourceImage.id);
                        }}
                        title="移除图片"
                        className="w-7 h-7 rounded-lg hover:bg-[#EFEFEC] text-[#71717A] hover:text-rose-600 flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-40"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="p-1.5 space-y-1 max-h-[200px] overflow-y-auto">
                      {sourceImages.map((img, idx) => {
                        const isFocused = !hasResults && activeSourceImage?.id === img.id;
                        return (
                          <div
                            key={img.id}
                            onClick={() =>
                              hasResults
                                ? onInspectSourceImage(img)
                                : onSelectPreviewImage(img.id)
                            }
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                if (hasResults) {
                                  onInspectSourceImage(img);
                                } else {
                                  onSelectPreviewImage(img.id);
                                }
                              }
                            }}
                            title={
                              hasResults
                                ? `点击放大查看原图「${img.name}」`
                                : `点击在工作区预览「${img.name}」`
                            }
                            className={`group p-1.5 rounded-lg border flex items-center gap-2.5 transition-colors cursor-pointer ${
                              isFocused
                                ? 'border-[#0F766E] bg-white shadow-2xs'
                                : 'border-transparent hover:bg-white hover:border-[#E5E5E0]'
                            }`}
                          >
                            <div
                              onClick={(e) => {
                                if (!hasResults) {
                                  e.stopPropagation();
                                  onInspectSourceImage(img);
                                }
                              }}
                              title="放大查看原图详情"
                              className="relative w-10 h-10 rounded-md overflow-hidden border border-[#E5E5E0] bg-white shrink-0"
                            >
                              <img
                                src={img.dataUri}
                                alt={img.name}
                                className="w-full h-full object-cover"
                              />
                              <span className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                                <ZoomIn className="w-3.5 h-3.5" />
                              </span>
                              <span className="absolute bottom-0.5 left-0.5 px-1 rounded bg-black/65 text-white text-[9.5px] font-mono leading-3.5">
                                {idx + 1}
                              </span>
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="text-[12px] font-medium text-[#18181B] truncate group-hover:text-[#0F766E] transition-colors">
                                {img.name}
                              </div>
                              <div className="text-[10.5px] font-mono text-[#71717A] mt-0.5">
                                {img.width} × {img.height}
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={isGenerating}
                              onClick={(e) => {
                                e.stopPropagation();
                                onRemoveImage(img.id);
                              }}
                              title="移除此图片"
                              className="w-6 h-6 rounded-md hover:bg-rose-50 text-[#A1A1AA] hover:text-rose-600 flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* 2. Target Languages - Compact Scannable Pill Chips */}
            <section>
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  <span className="text-[12px] font-semibold uppercase tracking-wider text-[#71717A]">
                    目标语言
                  </span>
                  {generatedLangCodes.length > 0 && (
                    <span className="inline-flex items-center gap-1 text-[10.5px] text-[#71717A]">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#0F766E]" />
                      已生成
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 text-[11.5px]">
                  <span className="font-mono text-[#71717A]">
                    <span className="text-[#0F766E] font-semibold">
                      {selectedLangCodes.length}
                    </span>
                    /{MAX_SELECTED_LANGUAGES}
                  </span>
                  {selectedLangCodes.length > 0 && (
                    <button
                      type="button"
                      onClick={onClearLanguages}
                      className="text-[#71717A] hover:text-[#18181B] cursor-pointer"
                    >
                      清空
                    </button>
                  )}
                </div>
              </div>

              {/* Language Presets Strip */}
              <div className="mb-2.5 rounded-xl border border-[#EAEAE5] bg-[#FAFAF8] p-2">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-[11px] font-medium text-[#71717A]">
                    快捷预设
                  </span>
                  <div className="flex items-center gap-2 text-[11px]">
                    {selectedLangCodes.length > 0 && !hasMatchingPreset ? (
                      <button
                        type="button"
                        onClick={() => onOpenCreateLanguagePreset(true)}
                        className="text-[#0F766E] hover:underline font-medium inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        存为预设
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onOpenCreateLanguagePreset(false)}
                        className="text-[#52524E] hover:text-[#18181B] font-medium inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        新建
                      </button>
                    )}
                    {languagePresets.length > 0 && (
                      <button
                        type="button"
                        onClick={onOpenManageLanguagePresets}
                        className="text-[#71717A] hover:text-[#18181B] cursor-pointer"
                      >
                        管理
                      </button>
                    )}
                  </div>
                </div>

                {languagePresets.length === 0 ? (
                  <div className="text-[11px] text-[#A1A1AA] leading-snug py-0.5">
                    暂无预设，勾选语种后可点「存为预设」或「新建」
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {languagePresets.map((preset) => {
                      const active =
                        selectedLangCodes.length > 0 &&
                        areLangCodeSetsEqual(preset.langCodes, selectedLangCodes);
                      const langNamesTitle = preset.langCodes
                        .map((c) => findLanguageByCode(c)?.name.replace('（简体）', '') || c)
                        .join('、');
                      return (
                        <div
                          key={preset.id}
                          className={`group inline-flex items-center rounded-lg border text-[12px] transition-all overflow-hidden ${
                            active
                              ? 'border-[#0F766E] bg-teal-50/85 text-[#0F766E]'
                              : 'border-[#E5E5E0] bg-white hover:border-[#A1A1AA] text-[#27272A]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => onApplyLanguagePreset(preset)}
                            title={`点击选中：${langNamesTitle}`}
                            className="pl-2 pr-1.5 py-1 inline-flex items-center gap-1 cursor-pointer max-w-[190px]"
                          >
                            <span className={`truncate ${active ? 'font-semibold' : 'font-medium'}`}>
                              {preset.name}
                            </span>
                            <span
                              className={`text-[10.5px] font-mono tabular-nums shrink-0 ${
                                active ? 'text-[#0F766E]/80' : 'text-[#A1A1AA]'
                              }`}
                            >
                              {preset.langCodes.length}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenEditLanguagePreset(preset)}
                            title={`编辑或删除预设「${preset.name}」`}
                            className={`pr-1.5 pl-1 py-1.5 border-l transition-colors cursor-pointer ${
                              active
                                ? 'border-[#0F766E]/20 text-[#0F766E]/75 hover:text-[#0F766E]'
                                : 'border-[#EFEFEC] text-[#A1A1AA] hover:text-[#18181B]'
                            }`}
                          >
                            <Pencil className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {PRIMARY_LANGUAGES.map((lang) => {
                  const selected = selectedLangCodes.includes(lang.code);
                  const generated = generatedLangCodes.includes(lang.code);
                  const disabled = !selected && reachedMaxLang;
                  return (
                    <button
                      key={lang.code}
                      type="button"
                      disabled={disabled}
                      onClick={() => onToggleLanguage(lang.code)}
                      title={
                        generated
                          ? `${lang.name} (${lang.nativeName}) · 已生成，点击可再次选择`
                          : `${lang.name} (${lang.nativeName})`
                      }
                      className={`px-2.5 py-1.5 rounded-lg text-[12.5px] border transition-all inline-flex items-center gap-1.5 cursor-pointer ${
                        selected
                          ? 'border-[#0F766E] bg-teal-50/85 text-[#0F766E] font-semibold'
                          : disabled
                          ? 'border-transparent bg-[#F4F4F2] text-[#A1A1AA] cursor-not-allowed'
                          : generated
                          ? 'border-[#CBE3DF] bg-[#F5FAF9] hover:border-[#0F766E] text-[#27272A]'
                          : 'border-[#E5E5E0] bg-white hover:border-[#A1A1AA] text-[#27272A]'
                      }`}
                    >
                      {generated && (
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-[#0F766E] shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <span>{lang.name.replace('（简体）', '')}</span>
                    </button>
                  );
                })}

                {extraDisplayedLanguages.map((lang) => {
                  const selected = selectedLangCodes.includes(lang.code);
                  const generated = generatedLangCodes.includes(lang.code);
                  return (
                    <button
                      key={lang.code}
                      type="button"
                      onClick={() => onToggleLanguage(lang.code)}
                      title={generated ? `${lang.name} · 已生成` : lang.name}
                      className={`px-2.5 py-1.5 rounded-lg text-[12.5px] border inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                        selected
                          ? 'border-[#0F766E] bg-teal-50/85 text-[#0F766E] font-semibold'
                          : 'border-[#CBE3DF] bg-[#F5FAF9] hover:border-[#0F766E] text-[#27272A]'
                      }`}
                    >
                      {generated && (
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-[#0F766E] shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <span>{lang.name}</span>
                      {selected && <X className="w-3 h-3 opacity-70" />}
                    </button>
                  );
                })}

                <button
                  type="button"
                  onClick={onOpenMoreLanguages}
                  className="px-2.5 py-1.5 rounded-lg text-[12.5px] border border-dashed border-[#CFCFC8] hover:border-[#18181B] text-[#52524E] hover:text-[#18181B] bg-[#FAFAF8] transition-colors cursor-pointer"
                >
                  + 更多语言
                </button>
              </div>
            </section>
          </>
        )}

        {/* Unified Image Model Selector (Global in normal mode, per-card in single-card edit mode) */}
        <section className="pt-1 border-t border-[#EFEFEC]">
          <div className="flex items-center justify-between mb-2 pt-2">
            <span className="text-[12px] font-semibold uppercase tracking-wider text-[#71717A]">
              图像模型
            </span>
            {isCardEditMode &&
            selectedCard?.model &&
            cardEditConfig &&
            cardEditConfig.imageModel !== selectedCard.model ? (
              <button
                type="button"
                onClick={() =>
                  onUpdateCardEditConfig?.({ imageModel: selectedCard.model || activeImageModel })
                }
                className="text-[11px] text-[#0F766E] hover:underline font-medium cursor-pointer"
              >
                还原原模型
              </button>
            ) : !hasApiKey ? (
              <button
                type="button"
                onClick={onOpenSettings}
                className="text-[11px] text-[#0F766E] hover:underline font-medium cursor-pointer"
              >
                去配置 Key
              </button>
            ) : null}
          </div>

          <div className="relative" ref={modelDropdownRef}>
            <button
              type="button"
              disabled={isGenerating}
              onClick={() => {
                if (availableImageModels.length > 0) {
                  setModelDropdownOpen((v) => !v);
                } else {
                  onOpenSettings();
                }
              }}
              aria-expanded={modelDropdownOpen}
              aria-haspopup="listbox"
              title={
                availableImageModels.length > 0
                  ? isCardEditMode
                    ? '点击切换当前卡片重绘所用的图像模型'
                    : '点击快速切换可用图像模型'
                  : '点击配置豆包 API Key 与模型'
              }
              className={`w-full h-9 px-3 rounded-xl border text-[12px] font-medium text-[#18181B] flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                modelDropdownOpen
                  ? 'border-[#0F766E] bg-white ring-2 ring-[#0F766E]/15'
                  : 'border-[#E5E5E0] bg-[#FAFAF8] hover:bg-white hover:border-[#CFCFC8]'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    !hasApiKey || !effectiveModel
                      ? 'bg-amber-500'
                      : isActiveModelBlocked
                        ? 'bg-rose-500'
                        : 'bg-[#0F766E]'
                  }`}
                />
                <span className="font-mono truncate text-left">
                  {effectiveModel ||
                    (!hasApiKey
                      ? '请先配置 API Key'
                      : availableImageModels.length > 0 &&
                          !availableImageModels.some((m) => m.availability === 'available')
                        ? '暂无已开通模型'
                        : '未选择模型')}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {isActiveModelBlocked && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200/80 font-semibold">
                    {activeModelAvailability === 'not_open' ? '未开通' : '不可用'}
                  </span>
                )}
                {availableImageModels.length > 0 && (
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-[#71717A] transition-transform duration-150 ${
                      modelDropdownOpen ? 'rotate-180' : ''
                    }`}
                  />
                )}
              </div>
            </button>

            {modelDropdownOpen && availableImageModels.length > 0 && (
              <div
                role="listbox"
                className="absolute left-0 right-0 mt-1.5 bg-white rounded-xl border border-[#E5E5E0] overflow-hidden z-40"
                style={{
                  boxShadow:
                    '0 10px 28px -8px rgba(24,24,27,0.14), 0 2px 6px -2px rgba(24,24,27,0.06)',
                }}
              >
                <div className="px-3 py-2 border-b border-[#EFEFEC] bg-[#FAFAF8] flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-[#52524E] tabular-nums">
                    {isCardEditMode ? '单卡重绘模型' : '图像模型'} ({availableImageModels.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setModelDropdownOpen(false);
                      onOpenSettings();
                    }}
                    className="text-[11px] text-[#0F766E] hover:underline font-medium cursor-pointer"
                  >
                    全部 / 配置
                  </button>
                </div>
                <div className="max-h-64 overflow-y-auto p-1.5 space-y-0.5">
                  {availableImageModels.map((m) => {
                    const active = effectiveModel === m.id;
                    const blocked =
                      m.availability === 'not_open' || m.availability === 'unavailable';
                    return (
                      <button
                        key={m.id}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => handleEffectiveModelChange(m.id)}
                        className={`w-full px-2.5 py-2 rounded-lg text-left flex items-center justify-between gap-2 text-[12px] transition-colors cursor-pointer ${
                          active
                            ? blocked
                              ? 'bg-rose-50/75 text-rose-700'
                              : 'bg-teal-50/75 text-[#0F766E]'
                            : blocked
                              ? 'text-[#71717A] hover:bg-[#F7F7F5]'
                              : 'text-[#18181B] hover:bg-[#F7F7F5]'
                        }`}
                      >
                        <div className="flex items-start gap-2 min-w-0 flex-1">
                          <span className="w-3.5 h-4 mt-0.5 flex items-center justify-center shrink-0">
                            {active && (
                              <Check
                                className={`w-3.5 h-3.5 stroke-[2.5] ${
                                  blocked ? 'text-rose-600' : 'text-[#0F766E]'
                                }`}
                              />
                            )}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div
                              className={`font-mono truncate leading-snug ${
                                active ? 'font-semibold' : 'font-medium'
                              }`}
                            >
                              {m.id}
                            </div>
                            {m.supportedResolutions && m.supportedResolutions.length > 0 && (
                              <div className="mt-1 flex items-center gap-1 flex-wrap">
                                {m.supportedResolutions.map((tier) => (
                                  <span
                                    key={tier}
                                    className={`text-[10px] font-mono px-1.5 py-0.5 rounded font-normal ${
                                      active
                                        ? blocked
                                          ? 'bg-rose-100/70 text-rose-700'
                                          : 'bg-white/80 text-[#0F766E]'
                                        : 'bg-[#F4F4F2] text-[#71717A]'
                                    }`}
                                  >
                                    {tier}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="shrink-0">
                          {m.availability === 'available' && (
                            <span className="inline-block text-[10px] px-1.5 py-0.5 rounded-md bg-teal-50 text-[#0F766E] font-medium">
                              已开通
                            </span>
                          )}
                          {m.availability === 'not_open' && (
                            <span className="inline-block text-[10px] px-1.5 py-0.5 rounded-md bg-rose-50 text-rose-600 font-medium">
                              未开通
                            </span>
                          )}
                          {m.availability === 'unavailable' && (
                            <span className="inline-block text-[10px] px-1.5 py-0.5 rounded-md bg-amber-50 text-amber-800 font-medium">
                              不可用
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* 3. Output Specs Grouped Cleanly */}
        <section className="space-y-3 pt-1 border-t border-[#EFEFEC]">
          <div className="text-[12px] font-semibold uppercase tracking-wider text-[#71717A] pt-2">
            输出参数
          </div>

          {/* Resolution - dynamically rendered based on active model capabilities */}
          <div className="flex items-center justify-between gap-3">
            <span className="text-[13px] text-[#3F3F46] font-medium shrink-0">分辨率</span>
            <div
              className="grid gap-1 p-1 rounded-lg bg-[#F4F4F2] flex-1 max-w-[192px]"
              style={{
                gridTemplateColumns: `repeat(${Math.max(effectiveSupportedResolutions.length, 1)}, minmax(0, 1fr))`,
              }}
            >
              {effectiveSupportedResolutions.map((tier) => {
                const active = effectiveResolution === tier;
                return (
                  <button
                    key={tier}
                    type="button"
                    onClick={() => handleEffectiveResolutionChange(tier)}
                    className={`py-1 rounded-md text-[12.5px] font-semibold transition-all cursor-pointer ${
                      active
                        ? 'bg-white text-[#18181B] shadow-2xs'
                        : 'text-[#71717A] hover:text-[#18181B]'
                    }`}
                  >
                    {tier}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Variants per pair (locked to 1 in single-card edit mode) */}
          <div className="flex items-center justify-between gap-3">
            <span className="text-[13px] text-[#3F3F46] font-medium shrink-0">
              {isCardEditMode ? '生成张数' : '单语种张数'}
            </span>
            {isCardEditMode ? (
              <div
                title="单卡重绘固定生成 1 张覆盖原图，不可修改张数"
                className="flex-1 max-w-[192px] h-8 px-2.5 rounded-lg bg-[#F4F4F2] border border-[#E5E5E0] text-[12px] text-[#71717A] flex items-center justify-between gap-1.5 select-none"
              >
                <span className="font-mono font-semibold text-[#52524E]">1 张</span>
                <span className="inline-flex items-center gap-1 text-[10.5px]">
                  <Lock className="w-3 h-3" />
                  覆盖原图
                </span>
              </div>
            ) : (
              <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-[#F4F4F2] flex-1 max-w-[192px]">
                {[1, 2, 3, 4].map((n) => {
                  const active = countPerPair === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      onClick={() => onCountPerPairChange(n)}
                      className={`py-1 rounded-md text-[12.5px] font-semibold font-mono transition-all cursor-pointer ${
                        active
                          ? 'bg-white text-[#18181B] shadow-2xs'
                          : 'text-[#71717A] hover:text-[#18181B]'
                      }`}
                    >
                      {n}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Exact Source Dimension Lock (ideal for App Store screenshots) */}
          <div className="rounded-xl border border-[#EAEAE5] bg-[#FAFAF8] p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-[#18181B]">
                  与原图同尺寸输出
                </div>
                <div
                  className={`text-[11px] mt-0.5 ${
                    effectiveMatchSourceSize
                      ? 'font-mono tabular-nums text-[#71717A] truncate'
                      : 'text-[#71717A] leading-snug'
                  }`}
                >
                  {!effectiveMatchSourceSize
                    ? '输出尺寸可能与原图不一致'
                    : !isCardEditMode && isManyToOne && sourceImages.length > 1
                      ? '各图分别精确锁定自身原尺寸'
                      : sourceImage && sourceImage.width > 0 && sourceImage.height > 0
                        ? `精确锁定 ${sourceImage.width} × ${sourceImage.height} px`
                        : '自动对齐至原图精确像素'}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={effectiveMatchSourceSize}
                onClick={() => handleEffectiveMatchSourceSizeChange(!effectiveMatchSourceSize)}
                className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer ${
                  effectiveMatchSourceSize ? 'bg-[#0F766E]' : 'bg-[#D4D4CE]'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${
                    effectiveMatchSourceSize ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {effectiveMatchSourceSize && (
              <div className="pt-2 border-t border-[#EAEAE5] flex items-center justify-between gap-2">
                <span
                  className="text-[11.5px] text-[#52524E] shrink-0"
                  title="当模型原始输出比例与原图有差异时的对齐方式"
                >
                  对齐方式
                </span>
                <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#EFEFEC] w-[156px]">
                  <button
                    type="button"
                    onClick={() => handleEffectiveSizeFitModeChange('contain-stretch')}
                    title="保留画面全部内容不裁切边缘，适合文字贴边的应用截图"
                    className={`py-1 rounded-md text-[11px] font-medium transition-all cursor-pointer ${
                      effectiveSizeFitMode === 'contain-stretch'
                        ? 'bg-white text-[#18181B] shadow-2xs'
                        : 'text-[#71717A] hover:text-[#18181B]'
                    }`}
                  >
                    完整保留
                  </button>
                  <button
                    type="button"
                    onClick={() => handleEffectiveSizeFitModeChange('cover')}
                    title="等比缩放后居中裁切，保证画面绝对不变形"
                    className={`py-1 rounded-md text-[11px] font-medium transition-all cursor-pointer ${
                      effectiveSizeFitMode === 'cover'
                        ? 'bg-white text-[#18181B] shadow-2xs'
                        : 'text-[#71717A] hover:text-[#18181B]'
                    }`}
                  >
                    居中裁切
                  </button>
                </div>
              </div>
            )}

            {recommendedResolutionHint && (
              <div className="pt-1.5 border-t border-[#EAEAE5] flex items-center justify-between gap-2 text-[11px] text-amber-800">
                <span>
                  原图约 {recommendedResolutionHint.pixelsWan} 万像素，选{' '}
                  {recommendedResolutionHint.tier} 可原像素直出
                </span>
                <button
                  type="button"
                  onClick={() => handleEffectiveResolutionChange(recommendedResolutionHint.tier)}
                  className="px-1.5 py-0.5 rounded bg-amber-100/80 hover:bg-amber-200/80 text-amber-900 font-semibold shrink-0 cursor-pointer"
                >
                  切到 {recommendedResolutionHint.tier}
                </button>
              </div>
            )}
          </div>
        </section>

        {/* 4. Generation Workflow Options (separate from Output Specs) */}
        <section className="space-y-2.5 pt-1 border-t border-[#EFEFEC]">
          <div className="text-[12px] font-semibold uppercase tracking-wider text-[#71717A] pt-2">
            生成流程
          </div>
          <div className="rounded-xl border border-[#CBE3DF]/80 bg-[#F5FAF9]/75 p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-[#18181B]">
                  生成前 VLM 锁词与核对
                </div>
                <div className="text-[11px] text-[#52524E] mt-0.5 leading-snug">
                  {effectiveReviewCopy
                    ? '开启时，先识图意译并弹窗核对'
                    : '关闭时，跳过识图直出重绘'}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={effectiveReviewCopy}
                onClick={() => handleEffectiveReviewCopyChange(!effectiveReviewCopy)}
                className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer ${
                  effectiveReviewCopy ? 'bg-[#0F766E]' : 'bg-[#D4D4CE]'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow-xs transform transition-transform ${
                    effectiveReviewCopy ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="pt-2 border-t border-[#CBE3DF]/60 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-[#18181B]">
                  生成后 AI 轻量质检
                </div>
                <div className="text-[11px] text-[#52524E] mt-0.5 leading-snug">
                  {effectiveAutoQc
                    ? '开启时，出图后自动轻检硬伤'
                    : '关闭时，出图后不进行质检'}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={effectiveAutoQc}
                onClick={() => handleEffectiveAutoQcChange(!effectiveAutoQc)}
                className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer ${
                  effectiveAutoQc ? 'bg-[#0F766E]' : 'bg-[#D4D4CE]'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow-xs transform transition-transform ${
                    effectiveAutoQc ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </div>
        </section>

        {/* 5. Custom Prompt / Supplementary Instructions (Direct, Uncollapsed) */}
        <section className="pt-2 border-t border-[#EFEFEC]">
          <div className="flex items-center justify-between mb-2">
            <label
              htmlFor="custom-prompt-textarea"
              className="text-[12px] font-semibold text-[#52524E]"
            >
              补充要求
            </label>
            <div className="flex items-center gap-2 text-[11.5px]">
              <span className="font-mono tabular-nums text-[#71717A]">
                <span
                  className={
                    effectiveCustomPrompt.length >= MAX_CUSTOM_PROMPT_LENGTH
                      ? 'text-amber-700 font-semibold'
                      : effectiveCustomPrompt.length > 0
                        ? 'text-[#0F766E] font-semibold'
                        : ''
                  }
                >
                  {effectiveCustomPrompt.length}
                </span>
                /{MAX_CUSTOM_PROMPT_LENGTH}
              </span>
              {hasCustomPrompt && (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleClearCustomPrompt}
                  className="text-[#71717A] hover:text-[#18181B] cursor-pointer"
                >
                  清空
                </button>
              )}
            </div>
          </div>

          {/* Custom Prompt Presets Strip (matches Language Presets Strip) */}
          <div className="mb-2.5 rounded-xl border border-[#EAEAE5] bg-[#FAFAF8] p-2">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-[11px] font-medium text-[#71717A]">
                快捷预设
              </span>
              <div className="flex items-center gap-2 text-[11px]">
                {hasCustomPrompt && !hasMatchingFineTuningPreset ? (
                  <button
                    type="button"
                    onClick={() => onOpenCreateFineTuningPreset(true)}
                    className="text-[#0F766E] hover:underline font-medium inline-flex items-center gap-0.5 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    存为预设
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onOpenCreateFineTuningPreset(false)}
                    className="text-[#52524E] hover:text-[#18181B] font-medium inline-flex items-center gap-0.5 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    新建
                  </button>
                )}
                {fineTuningPresets.length > 0 && (
                  <button
                    type="button"
                    onClick={onOpenManageFineTuningPresets}
                    className="text-[#71717A] hover:text-[#18181B] cursor-pointer"
                  >
                    管理
                  </button>
                )}
              </div>
            </div>

            {fineTuningPresets.length === 0 ? (
              <div className="text-[11px] text-[#A1A1AA] leading-snug py-0.5">
                暂无预设，填写补充要求后可点「存为预设」或「新建」
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {fineTuningPresets.map((preset) => {
                  const active = areCustomPromptsEqual(preset.customPrompt, effectiveCustomPrompt);
                  return (
                    <div
                      key={preset.id}
                      className={`group inline-flex items-center rounded-lg border text-[12px] transition-all overflow-hidden ${
                        active
                          ? 'border-[#0F766E] bg-teal-50/85 text-[#0F766E]'
                          : 'border-[#E5E5E0] bg-white hover:border-[#A1A1AA] text-[#27272A]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onApplyFineTuningPreset(preset)}
                        title={`点击应用：${preset.customPrompt}`}
                        className="pl-2 pr-1.5 py-1 inline-flex items-center gap-1 cursor-pointer max-w-[190px]"
                      >
                        <span className={`truncate ${active ? 'font-semibold' : 'font-medium'}`}>
                          {preset.name}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenEditFineTuningPreset(preset)}
                        title={`编辑或删除预设「${preset.name}」`}
                        className={`pr-1.5 pl-1 py-1.5 border-l transition-colors cursor-pointer ${
                          active
                            ? 'border-[#0F766E]/20 text-[#0F766E]/75 hover:text-[#0F766E]'
                            : 'border-[#EFEFEC] text-[#A1A1AA] hover:text-[#18181B]'
                        }`}
                      >
                        <Pencil className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="w-full rounded-xl bg-white border border-[#E5E5E0] pl-3 pr-2 py-2.5 transition-colors focus-within:border-[#0F766E] focus-within:ring-2 focus-within:ring-[#0F766E]/10">
            <textarea
              id="custom-prompt-textarea"
              ref={customPromptRef}
              rows={3}
              maxLength={MAX_CUSTOM_PROMPT_LENGTH}
              value={effectiveCustomPrompt}
              onChange={(e) => handleEffectiveCustomPromptChange(e.target.value)}
              placeholder="如：语气符合当地营销口吻、大标题简短有力、长文本预留排版空间（可选）"
              style={{
                minHeight: `${CUSTOM_PROMPT_MIN_HEIGHT}px`,
                maxHeight: `${CUSTOM_PROMPT_MAX_HEIGHT}px`,
              }}
              className="block w-full bg-transparent border-0 p-0 pr-1 text-[12.5px] leading-[20px] text-[#18181B] placeholder:text-[#A1A1AA] focus:outline-none resize-none"
            />
          </div>
        </section>
      </div>

      {/* Sticky Bottom Action Bar */}
      <div className="p-3.5 border-t border-[#E5E5E0] bg-white shrink-0 space-y-2">
        {batchCostEstimate && (
          <div className="px-2.5 py-1.5 rounded-lg bg-[#FAFAF8] border border-[#E5E5E0] text-[11px] text-[#52524E] flex items-center justify-between gap-2 tabular-nums">
            <span>
              参考费用：约{' '}
              <strong className="font-mono text-[#18181B]">
                ¥{batchCostEstimate.totalPrice.toFixed(2)}
              </strong>
            </span>
            <span className="font-mono text-[#71717A]">
              ¥{batchCostEstimate.unitPrice.toFixed(2)}/张 × {totalGenerateCount}
            </span>
          </div>
        )}
        {showLowIpmWarning && (
          <div className="px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200/80 text-[11px] text-amber-900 leading-snug">
            当前模型默认 {activeModelInsight?.ipmLimit} IPM 限流，大批量建议用 5-0-flash 或 1~2 路并发（如遇 429 限流可点击「重试全部失败」）。
          </div>
        )}
        {storageWarningText && (
          <div className="px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200/80 text-[11px] text-amber-800 leading-snug">
            {storageWarningText}
          </div>
        )}
        <div className="flex items-center gap-2">
          {isCardEditMode ? (
            <button
              type="button"
              disabled={isGenerating}
              onClick={() => onClearSelectedCard?.()}
              title="取消选中，返回项目配置"
              className="h-10 px-3 rounded-xl border border-[#E5E5E0] hover:bg-[#F4F4F2] text-[#52524E] text-[12.5px] font-medium flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40"
            >
              取消
            </button>
          ) : (
            sourceImages.length > 0 && (
              <button
                type="button"
                disabled={isGenerating}
                onClick={onNewTask}
                title="清空当前任务"
                className="h-10 w-10 rounded-xl border border-[#E5E5E0] hover:bg-[#F4F4F2] text-[#52524E] flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            )
          )}
          <button
            type="button"
            disabled={isGenerating}
            onClick={isCardEditMode ? () => onRegenerateSelectedCard?.() : onGenerate}
            className={`flex-1 h-10 rounded-xl font-semibold text-[13.5px] flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-50 ${
              isCardEditMode
                ? 'bg-[#0F766E] hover:bg-[#0D655E] text-white'
                : 'btn-studio-primary'
            }`}
          >
            {isGenerating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{progressText || '正在翻译生成'}</span>
              </>
            ) : isCardEditMode ? (
              <>
                <RefreshCw className="w-4 h-4" />
                <span>重新生成并覆盖</span>
                <span className="text-[12px] font-mono px-1.5 py-0.5 rounded bg-white/15">
                  1 张
                </span>
              </>
            ) : (
              <>
                <span>开始翻译</span>
                {totalGenerateCount > 0 && (
                  <span className="text-[12px] font-mono px-1.5 py-0.5 rounded bg-white/15">
                    {isManyToOne && sourceImages.length > 1
                      ? `${sourceImages.length}图×${selectedLangCodes.length}语 · ${totalGenerateCount}张`
                      : `${totalGenerateCount} 张`}
                  </span>
                )}
                <ArrowRight className="w-4 h-4 opacity-80" />
              </>
            )}
          </button>
        </div>
      </div>
    </aside>
  );
};
