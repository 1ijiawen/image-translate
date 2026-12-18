import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
  CircleHelp,
} from 'lucide-react';
import type {
  CardEditConfig,
  LanguagePreset,
  RemoteModelItem,
  ResolutionTier,
  TitleFontWeight,
  TranslationMode,
  TranslationResultItem,
  UploadedImage,
} from '../types';
import { TITLE_FONT_WEIGHT_OPTIONS } from '../utils/titleOverlay';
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

const MAX_CUSTOM_PROMPT_LENGTH = 500;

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
  programmaticTitle: boolean;
  onProgrammaticTitleChange: (val: boolean) => void;
  titleFontWeight: TitleFontWeight;
  onTitleFontWeightChange: (val: TitleFontWeight) => void;
  matchSourceSize: boolean;
  onMatchSourceSizeChange: (val: boolean) => void;
  sizeFitMode: SizeFitMode;
  onSizeFitModeChange: (mode: SizeFitMode) => void;
  customPrompt: string;
  onCustomPromptChange: (val: string) => void;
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
const VLM_REVIEW_HELP_TEXT =
  '开启后，生图前会先调用视觉分析模型识别图中的全部文案并意译，弹出「核对译文」让你逐条修改、确认，再按锁定的译文重绘，减少漏译和错译。适合需要精确控制文案的多语言图片：海报、Banner、商品图、社媒图片、应用截图等。关闭后直接交给生图模型识图重绘，速度更快，但可控性较低。（需已配置视觉分析模型）';
const TITLE_OVERLAY_HELP_TEXT =
  '开启后，同一种目标语言的所有图片标题会使用同一款内置字体，并统一字号比例与行高，由程序按原图标题区域位置、原文行数与对齐方式精准叠加到最终成图上，避免套图标题字体或字号不一致。适合多图批量、且要求整套图标题风格统一的场景。默认关闭，可按需手动开启；仅在多图模式并开启「生成前 VLM 锁词与核对」时显示；若标题带彩色胶囊、描边、渐变、阴影或内嵌图标，或视觉分析模型未返回标题位置，该图会自动回退给 Seedream 重绘。关闭后标题按普通提示词方案重绘。';

const CUSTOM_PROMPT_PRESETS: Array<{ id: string; label: string; text: string }> = [
  {
    id: 'unified-set-title',
    label: '标题规范',
    text: '所有图片的标题译文必须保持原文的行数，不能减少或增多；标题需要居中显示，各行分别水平居中。',
  },
  {
    id: 'concise-copy',
    label: '文案简短',
    text: '译文尽量简短，使用目标语言里最常用、地道的短词，完整容纳在原文字区域内，不溢出、不遮挡邻近元素。',
  },
  {
    id: 'keep-brand',
    label: '品牌词保留',
    text: '品牌名、产品名、平台名、人名、网址、数字与价格保持原文不变，不要翻译或改写。',
  },
  {
    id: 'translate-all',
    label: '全部文案都翻译',
    text: '图中所有清晰可读的文字都要完整翻译，包括按钮、标签、卡片与说明小字，不要跳过或保留原文。',
  },
];

/** 小问号 + 悬浮/聚焦提示（渲染到 body，避免被面板的滚动/裁剪区域截断）。 */
const HelpTooltip: React.FC<{ text: string; label: string }> = ({ text, label }) => {
  const [position, setPosition] = useState<{
    left: number;
    top: number;
    width: number;
  } | null>(null);

  const show = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    const width = Math.min(300, window.innerWidth - 16);
    setPosition({
      left: Math.max(8, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - 8)),
      top: rect.bottom + 8,
      width,
    });
  };

  useEffect(() => {
    if (!position) return;
    const hide = () => setPosition(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide();
    };
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [position]);

  return (
    <>
      <button
        type="button"
        aria-label={label}
        onMouseEnter={(e) => show(e.currentTarget)}
        onMouseLeave={() => setPosition(null)}
        onFocus={(e) => show(e.currentTarget)}
        onBlur={() => setPosition(null)}
        onClick={(e) => {
          e.stopPropagation();
          show(e.currentTarget);
        }}
        className="inline-flex items-center justify-center shrink-0 rounded-full text-[#8DA7A4] hover:text-[#078463] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4ACBA4]/50 cursor-help transition-colors"
      >
        <CircleHelp className="w-3.5 h-3.5" />
      </button>
      {position &&
        createPortal(
          <div
            role="tooltip"
            style={{ left: position.left, top: position.top, width: position.width }}
            className="pointer-events-none fixed z-[100] rounded-xl border border-[#2F5E55] bg-[#142B2B] px-3 py-2.5 text-[11.5px] leading-relaxed text-white shadow-2xl"
          >
            {text}
          </div>,
          document.body
        )}
    </>
  );
};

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
  programmaticTitle,
  onProgrammaticTitleChange,
  titleFontWeight,
  onTitleFontWeightChange,
  matchSourceSize,
  onMatchSourceSizeChange,
  sizeFitMode,
  onSizeFitModeChange,
  customPrompt,
  onCustomPromptChange,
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

  const handleToggleCustomPromptPreset = (presetText: string) => {
    const current = effectiveCustomPrompt;
    if (current.includes(presetText)) {
      const next = current
        .split(presetText)
        .join('')
        .replace(/\n{2,}/g, '\n')
        .replace(/^\n+|\n+$/g, '')
        .trimEnd();
      handleEffectiveCustomPromptChange(next);
      return;
    }
    const trimmed = current.trimEnd();
    const next = trimmed ? `${trimmed}\n${presetText}` : presetText;
    if (next.length > MAX_CUSTOM_PROMPT_LENGTH) return;
    handleEffectiveCustomPromptChange(next);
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
      ? (isManyToOne ? sourceImages.length : 1) * selectedLangCodes.length
      : 0;
  const reachedMaxLang = selectedLangCodes.length >= MAX_SELECTED_LANGUAGES;
  const hasMatchingPreset = useMemo(
    () =>
      selectedLangCodes.length > 0 &&
      languagePresets.some((p) => areLangCodeSetsEqual(p.langCodes, selectedLangCodes)),
    [languagePresets, selectedLangCodes]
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
    const perLangMultiplier = isCardEditMode ? 1 : selectedLangCodes.length;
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
    <aside className="w-full lg:w-[316px] xl:w-[336px] bg-white/95 border-t border-[#DFECEA] lg:rounded-[22px] lg:border lg:border-[#DCECE8] lg:shadow-[0_20px_48px_-34px_rgba(12,104,85,0.4)] flex flex-col shrink-0 lg:h-full lg:overflow-hidden">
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
        className={`h-[52px] px-4 border-b flex items-center justify-between gap-2 shrink-0 select-none ${
          isCardEditMode
            ? 'bg-gradient-to-r from-emerald-50 to-white border-[#A9E7D0]'
            : 'bg-gradient-to-r from-white to-[#F8FCFA] border-[#E8F2F0]'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-1.5 h-4 rounded-full bg-gradient-to-b from-emerald-400 to-emerald-500 shrink-0 shadow-[0_2px_6px_rgba(20,184,139,0.35)]" />
          <span className="text-[13px] font-semibold text-[#1E4340] truncate">
            {isCardEditMode ? '单卡重绘配置' : '翻译配置'}
          </span>
        </div>
        {isCardEditMode ? (
          <button
            type="button"
            disabled={isGenerating}
            onClick={() => onClearSelectedCard?.()}
            title="退出单卡编辑，返回项目配置"
            className="px-2 py-1 rounded-lg text-[11.5px] font-medium text-[#078463] hover:bg-emerald-100/60 inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-40"
          >
            <X className="w-3.5 h-3.5" />
            <span>退出</span>
          </button>
        ) : (
          <span className="text-[10.5px] font-mono font-semibold tabular-nums text-[#078463] bg-emerald-50 border border-emerald-100 rounded-full px-2 py-0.5 truncate">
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
            <div className="rounded-2xl border border-[#A9E7D0] bg-gradient-to-br from-emerald-50 to-white px-3.5 py-3 space-y-1 shadow-[0_10px_24px_-22px_rgba(8,132,99,0.42)]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-[#078463]">
                  单卡微调重绘
                </span>
                <span className="text-[10.5px] text-[#3F605C]">重绘后覆盖原图</span>
              </div>
              <p className="text-[11px] text-[#3F605C] leading-snug">
                已自动载入该卡片生成时的参数；源图、目标语言与生成张数已锁定，可调整模型、分辨率与补充要求后覆盖重绘。
              </p>
            </div>

            {/* Locked Source Image */}
            {cardSourceImage && (
              <section>
                <div className="flex items-center justify-between mb-2">
                  <span className="studio-section-title">
                    源图片
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10.5px] text-[#657E7C]">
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
                  className="group p-2.5 flex items-center gap-3 rounded-xl border border-[#DFECEA] bg-[#F8FBFA] hover:bg-white transition-colors cursor-pointer"
                >
                  <div className="relative w-11 h-11 rounded-lg overflow-hidden border border-[#DFECEA] bg-white shrink-0">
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
                    <div className="text-[12.5px] font-medium text-[#142B2B] truncate group-hover:text-[#078463]">
                      {cardSourceImage.name}
                    </div>
                    <div className="text-[11px] font-mono text-[#657E7C] mt-0.5">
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
                <span className="studio-section-title">
                  目标语言
                </span>
                <span className="inline-flex items-center gap-1 text-[10.5px] text-[#657E7C]">
                  <Lock className="w-3 h-3" />
                  仅限当前语种
                </span>
              </div>
              <div className="px-3 py-2 rounded-xl border border-[#A9E7D0] bg-[#F0FBF6]/75 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#078463] shrink-0" />
                  <span className="text-[12.5px] font-semibold text-[#142B2B] truncate">
                    {selectedCard.language.name}
                  </span>
                  {selectedCard.language.nativeName &&
                    selectedCard.language.nativeName !== selectedCard.language.name && (
                      <span className="text-[11.5px] text-[#657E7C] truncate">
                        {selectedCard.language.nativeName}
                      </span>
                    )}
                </div>
                {selectedCard.variantIndex > 1 && (
                  <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-white border border-[#DFECEA] text-[#3F605C] shrink-0">
                    #{selectedCard.variantIndex}
                  </span>
                )}
              </div>
            </section>
          </>
        ) : (
          <>
            {/* Mode Switcher: Single Image vs Multi-Image */}
            <div className="grid grid-cols-2 gap-1.5 p-1.5 rounded-2xl bg-gradient-to-r from-[#F1F6F5] to-[#EEF8F4] border border-[#DCEEE8]">
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => onModeChange('one-to-many')}
                className={`py-2 px-2 rounded-xl text-[12.5px] font-medium transition-all cursor-pointer disabled:cursor-not-allowed ${
                  !isManyToOne
                    ? 'bg-white text-[#078463] shadow-[0_5px_14px_-10px_rgba(8,132,99,0.4)] ring-1 ring-[#D8EEE7] font-semibold'
                    : 'text-[#657E7C] hover:text-[#1E4340] hover:bg-white/50'
                }`}
              >
                单图模式
              </button>
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => onModeChange('many-to-one')}
                className={`py-2 px-2 rounded-xl text-[12.5px] font-medium transition-all cursor-pointer disabled:cursor-not-allowed ${
                  isManyToOne
                    ? 'bg-white text-[#078463] shadow-[0_5px_14px_-10px_rgba(8,132,99,0.4)] ring-1 ring-[#D8EEE7] font-semibold'
                    : 'text-[#657E7C] hover:text-[#1E4340] hover:bg-white/50'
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
                    <span className="studio-section-title">
                      源图片
                    </span>
                    {isManyToOne && sourceImages.length > 0 && (
                      <span className="text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded bg-[#F1F6F5] text-[#3F605C]">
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
                        className="text-[#078463] hover:underline font-medium inline-flex items-center gap-0.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <Plus className="w-3 h-3" />
                        添加图片
                      </button>
                      {sourceImages.length > 1 && (
                        <button
                          type="button"
                          disabled={isGenerating}
                          onClick={onClearImages}
                          className="text-[#657E7C] hover:text-rose-600 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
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
                      className="text-[12px] text-[#078463] hover:underline font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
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
                      ? 'border-[#078463] bg-emerald-50/40'
                      : 'border-[#DFECEA] bg-[#F8FBFA]'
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
                      <div className="relative w-12 h-12 rounded-lg overflow-hidden border border-[#DFECEA] bg-white shrink-0">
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
                        <div className="text-[12.5px] font-medium text-[#142B2B] truncate group-hover:text-[#078463] transition-colors">
                          {sourceImage.name}
                        </div>
                        <div className="text-[11px] font-mono text-[#657E7C] mt-0.5">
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
                        className="w-7 h-7 rounded-lg hover:bg-[#E8F2F0] text-[#657E7C] hover:text-rose-600 flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-40"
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
                                ? 'border-[#078463] bg-white shadow-2xs'
                                : 'border-transparent hover:bg-white hover:border-[#DFECEA]'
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
                              className="relative w-10 h-10 rounded-md overflow-hidden border border-[#DFECEA] bg-white shrink-0"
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
                              <div className="text-[12px] font-medium text-[#142B2B] truncate group-hover:text-[#078463] transition-colors">
                                {img.name}
                              </div>
                              <div className="text-[10.5px] font-mono text-[#657E7C] mt-0.5">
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
                              className="w-6 h-6 rounded-md hover:bg-rose-50 text-[#8DA7A4] hover:text-rose-600 flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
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
                  <span className="studio-section-title">
                    目标语言
                  </span>
                  {generatedLangCodes.length > 0 && (
                    <span className="inline-flex items-center gap-1 text-[10.5px] text-[#657E7C]">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#078463]" />
                      已生成
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 text-[11.5px]">
                  <span className="font-mono text-[#657E7C]">
                    <span className="text-[#078463] font-semibold">
                      {selectedLangCodes.length}
                    </span>
                    /{MAX_SELECTED_LANGUAGES}
                  </span>
                  {selectedLangCodes.length > 0 && (
                    <button
                      type="button"
                      onClick={onClearLanguages}
                      className="text-[#657E7C] hover:text-[#142B2B] cursor-pointer"
                    >
                      清空
                    </button>
                  )}
                </div>
              </div>

              {/* Language Presets Strip */}
              <div className="mb-3 rounded-2xl border border-[#D8EEE7] bg-gradient-to-br from-[#F4FCF9] to-white p-2.5 shadow-[0_8px_20px_-20px_rgba(8,132,99,0.3)]">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-[11px] font-semibold text-[#4B6B65]">
                    快捷预设
                  </span>
                  <div className="flex items-center gap-2 text-[11px]">
                    {selectedLangCodes.length > 0 && !hasMatchingPreset ? (
                      <button
                        type="button"
                        onClick={() => onOpenCreateLanguagePreset(true)}
                        className="text-[#078463] hover:underline font-medium inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        存为预设
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onOpenCreateLanguagePreset(false)}
                        className="text-[#3F605C] hover:text-[#142B2B] font-medium inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        新建
                      </button>
                    )}
                    {languagePresets.length > 0 && (
                      <button
                        type="button"
                        onClick={onOpenManageLanguagePresets}
                        className="text-[#657E7C] hover:text-[#142B2B] cursor-pointer"
                      >
                        管理
                      </button>
                    )}
                  </div>
                </div>

                {languagePresets.length === 0 ? (
                  <div className="text-[11px] text-[#8DA7A4] leading-snug py-0.5">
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
                          className={`group inline-flex items-center rounded-[10px] border text-[12px] transition-all overflow-hidden ${
                            active
                              ? 'border-[#078463] bg-emerald-50/85 text-[#078463]'
                              : 'border-[#DFECEA] bg-white hover:border-[#8DA7A4] text-[#1E4340]'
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
                                active ? 'text-[#078463]/80' : 'text-[#8DA7A4]'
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
                                ? 'border-[#078463]/20 text-[#078463]/75 hover:text-[#078463]'
                                : 'border-[#E8F2F0] text-[#8DA7A4] hover:text-[#142B2B]'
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

              <div className="flex flex-wrap items-center gap-1.5">
                {PRIMARY_LANGUAGES.map((lang) => {
                  const selected = selectedLangCodes.includes(lang.code);
                  const generated = generatedLangCodes.includes(lang.code);
                  const disabled = !selected && reachedMaxLang;
                  const label = lang.name.replace('（简体）', '');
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
                      className={`relative shrink-0 px-2.5 py-2 rounded-[10px] text-[12px] border transition-all inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                        selected
                          ? 'border-[#29BE95] bg-[#E9FAF2] text-[#078463] font-semibold shadow-[0_4px_10px_-8px_rgba(8,132,99,0.38)]'
                          : disabled
                          ? 'border-transparent bg-[#EDF4F2] text-[#9CB4AE] cursor-not-allowed'
                          : generated
                          ? 'border-[#A9E7D0] bg-[#F0FBF6] hover:border-[#39C59C] text-[#1E4340]'
                          : 'border-[#DFECEA] bg-[#F8FBFA] hover:border-[#8CDDC1] hover:bg-white text-[#284C48]'
                      }`}
                    >
                      {generated && (
                        <span
                          className="pointer-events-none absolute right-1.5 top-1 w-1 h-1 rounded-full bg-emerald-500 ring-2 ring-white/90"
                          aria-hidden="true"
                        />
                      )}
                      <span>{label}</span>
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
                      className={`relative shrink-0 px-2.5 py-2 rounded-[10px] text-[12px] border inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                        selected
                          ? 'border-[#29BE95] bg-[#E9FAF2] text-[#078463] font-semibold shadow-[0_4px_10px_-8px_rgba(8,132,99,0.38)]'
                          : 'border-[#A9E7D0] bg-[#F0FBF6] hover:border-[#39C59C] text-[#1E4340]'
                      }`}
                    >
                      {generated && (
                        <span
                          className="pointer-events-none absolute right-1.5 top-1 w-1 h-1 rounded-full bg-emerald-500 ring-2 ring-white/90"
                          aria-hidden="true"
                        />
                      )}
                      <span>{lang.name}</span>
                      {selected && <X className="w-3 h-3 opacity-70 shrink-0" />}
                    </button>
                  );
                })}

                <button
                  type="button"
                  onClick={onOpenMoreLanguages}
                  className="shrink-0 px-2.5 py-2 rounded-[10px] text-[11.5px] font-medium border border-dashed border-[#A9E7D0] hover:border-[#14B88B] text-[#078463] hover:text-[#056F53] bg-[#F3FCF8] hover:bg-[#E9FAF2] transition-colors cursor-pointer whitespace-nowrap inline-flex items-center justify-center"
                >
                  + 更多语言
                </button>
              </div>
            </section>
          </>
        )}

        {/* Unified Image Model Selector (Global in normal mode, per-card in single-card edit mode) */}
        <section className="pt-1 border-t border-[#E8F2F0]">
          <div className="flex items-center justify-between mb-2 pt-2">
            <span className="studio-section-title">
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
                className="text-[11px] text-[#078463] hover:underline font-medium cursor-pointer"
              >
                还原原模型
              </button>
            ) : !hasApiKey ? (
              <button
                type="button"
                onClick={onOpenSettings}
                className="text-[11px] text-[#078463] hover:underline font-medium cursor-pointer"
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
              className={`w-full h-11 px-3.5 rounded-xl border text-[12px] font-medium text-[#142B2B] flex items-center justify-between gap-2 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-[0_5px_16px_-14px_rgba(8,132,99,0.36)] ${
                modelDropdownOpen
                  ? 'border-[#29BE95] bg-white ring-2 ring-emerald-200/50'
                  : 'border-[#D8E9E4] bg-[#F7FBFA] hover:bg-white hover:border-[#8CDDC1]'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    !hasApiKey || !effectiveModel
                      ? 'bg-amber-500'
                      : isActiveModelBlocked
                        ? 'bg-rose-500'
                        : 'bg-emerald-500 shadow-[0_0_0_3px_rgba(52,211,153,0.15)]'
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
                    className={`w-3.5 h-3.5 text-[#657E7C] transition-transform duration-150 ${
                      modelDropdownOpen ? 'rotate-180' : ''
                    }`}
                  />
                )}
              </div>
            </button>

            {modelDropdownOpen && availableImageModels.length > 0 && (
              <div
                role="listbox"
                className="absolute left-0 right-0 mt-1.5 bg-white rounded-xl border border-[#DFECEA] overflow-hidden z-40"
                style={{
                  boxShadow:
                    '0 10px 28px -8px rgba(24,24,27,0.14), 0 2px 6px -2px rgba(24,24,27,0.06)',
                }}
              >
                <div className="px-3 py-2 border-b border-[#E8F2F0] bg-[#F8FBFA] flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-[#3F605C] tabular-nums">
                    {isCardEditMode ? '单卡重绘模型' : '图像模型'} ({availableImageModels.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setModelDropdownOpen(false);
                      onOpenSettings();
                    }}
                    className="text-[11px] text-[#078463] hover:underline font-medium cursor-pointer"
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
                              : 'bg-emerald-50/75 text-[#078463]'
                            : blocked
                              ? 'text-[#657E7C] hover:bg-[#F6FAF9]'
                              : 'text-[#142B2B] hover:bg-[#F6FAF9]'
                        }`}
                      >
                        <div className="flex items-start gap-2 min-w-0 flex-1">
                          <span className="w-3.5 h-4 mt-0.5 flex items-center justify-center shrink-0">
                            {active && (
                              <Check
                                className={`w-3.5 h-3.5 stroke-[2.5] ${
                                  blocked ? 'text-rose-600' : 'text-[#078463]'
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
                                          : 'bg-white/80 text-[#078463]'
                                        : 'bg-[#F1F6F5] text-[#657E7C]'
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
                            <span className="inline-block text-[10px] px-1.5 py-0.5 rounded-md bg-emerald-50 text-[#078463] font-medium">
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
        <section className="space-y-3 pt-1 border-t border-[#E8F2F0]">
          <div className="studio-section-title pt-2">
            输出参数
          </div>

          {/* Resolution - dynamically rendered based on active model capabilities */}
          <div className="flex items-center justify-between gap-3">
            <span className="text-[13px] text-[#355551] font-medium shrink-0">分辨率</span>
            <div
              className="grid gap-1 p-1.5 rounded-xl bg-[#EEF5F3] flex-1 max-w-[192px]"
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
                    className={`py-1 rounded-lg text-[12.5px] font-semibold transition-all cursor-pointer ${
                      active
                        ? 'bg-white text-[#078463] shadow-[0_3px_10px_-7px_rgba(8,132,99,0.4)] ring-1 ring-[#E1F1EB]'
                        : 'text-[#657E7C] hover:text-[#1E4340]'
                    }`}
                  >
                    {tier}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Single-card edits always regenerate one image in place */}
          {isCardEditMode && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-[13px] text-[#355551] font-medium shrink-0">生成张数</span>
              <div
                title="单卡重绘固定生成 1 张覆盖原图，不可修改张数"
                className="flex-1 max-w-[192px] h-8 px-2.5 rounded-lg bg-[#F1F6F5] border border-[#DFECEA] text-[12px] text-[#657E7C] flex items-center justify-between gap-1.5 select-none"
              >
                <span className="font-mono font-semibold text-[#3F605C]">1 张</span>
                <span className="inline-flex items-center gap-1 text-[10.5px]">
                  <Lock className="w-3 h-3" />
                  覆盖原图
                </span>
              </div>
            </div>
          )}

          {/* Exact Source Dimension Lock (ideal for App Store screenshots) */}
          <div className="rounded-2xl border border-[#D8EEE7] bg-gradient-to-br from-[#F7FCFA] to-white p-3 space-y-2.5 shadow-[0_10px_24px_-24px_rgba(8,132,99,0.3)]">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-[#142B2B]">
                  与原图同尺寸输出
                </div>
                <div className="text-[11px] mt-0.5 text-[#657E7C] leading-snug">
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
                  effectiveMatchSourceSize ? 'bg-gradient-to-r from-emerald-400 to-emerald-500 shadow-[0_3px_8px_-4px_rgba(16,185,129,0.55)]' : 'bg-[#C4DBD5]'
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
              <div className="pt-2 border-t border-[#E2EFEC] flex items-center justify-between gap-2">
                <span
                  className="text-[11.5px] text-[#3F605C] shrink-0"
                  title="当模型原始输出比例与原图有差异时的对齐方式"
                >
                  对齐方式
                </span>
                <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#EAF3F0] w-[156px]">
                  <button
                    type="button"
                    onClick={() => handleEffectiveSizeFitModeChange('contain-stretch')}
                    title="保留画面全部内容不裁切边缘，适合文字贴边的应用截图"
                    className={`py-1 rounded-lg text-[11px] font-medium transition-all cursor-pointer ${
                      effectiveSizeFitMode === 'contain-stretch'
                        ? 'bg-white text-[#078463] shadow-[0_3px_8px_-6px_rgba(8,132,99,0.35)]'
                        : 'text-[#657E7C] hover:text-[#1E4340]'
                    }`}
                  >
                    完整保留
                  </button>
                  <button
                    type="button"
                    onClick={() => handleEffectiveSizeFitModeChange('cover')}
                    title="等比缩放后居中裁切，保证画面绝对不变形"
                    className={`py-1 rounded-lg text-[11px] font-medium transition-all cursor-pointer ${
                      effectiveSizeFitMode === 'cover'
                        ? 'bg-white text-[#078463] shadow-[0_3px_8px_-6px_rgba(8,132,99,0.35)]'
                        : 'text-[#657E7C] hover:text-[#1E4340]'
                    }`}
                  >
                    居中裁切
                  </button>
                </div>
              </div>
            )}

            {recommendedResolutionHint && (
              <div className="pt-1.5 border-t border-[#E2EFEC] flex items-center justify-between gap-2 text-[11px] text-amber-800">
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
        <section className="space-y-2.5 pt-1 border-t border-[#E8F2F0]">
          <div className="studio-section-title pt-2">
            生成流程
          </div>
          <div className="rounded-2xl border border-[#C5ECDE] bg-gradient-to-br from-[#F1FCF7] via-[#F7FCFA] to-white p-3 space-y-2.5 shadow-[0_10px_24px_-24px_rgba(8,132,99,0.3)]">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1">
                  <span className="text-[12.5px] font-medium text-[#142B2B]">
                    生成前 VLM 锁词与核对
                  </span>
                  <HelpTooltip
                    text={VLM_REVIEW_HELP_TEXT}
                    label="查看「生成前 VLM 锁词与核对」功能说明"
                  />
                </div>
                <div className="text-[11px] text-[#3F605C] mt-0.5 leading-snug">
                  {effectiveReviewCopy
                    ? '先识图意译并弹窗核对'
                    : '跳过识图直出重绘'}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={effectiveReviewCopy}
                onClick={() => handleEffectiveReviewCopyChange(!effectiveReviewCopy)}
                className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer ${
                  effectiveReviewCopy ? 'bg-gradient-to-r from-emerald-400 to-emerald-500 shadow-[0_3px_8px_-4px_rgba(16,185,129,0.55)]' : 'bg-[#C4DBD5]'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow-xs transform transition-transform ${
                    effectiveReviewCopy ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {isManyToOne && sourceImages.length > 1 && effectiveReviewCopy && (
              <div className="ml-1 pl-3 border-l-2 border-[#A9E7D0] space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1">
                      <span className="text-[12px] font-medium text-[#142B2B]">
                        标题单独处理
                      </span>
                      <HelpTooltip
                        text={TITLE_OVERLAY_HELP_TEXT}
                        label="查看「标题单独处理」功能说明"
                      />
                    </div>
                    <div className="text-[11px] text-[#3F605C] mt-0.5 leading-snug">
                      同语种共用一款字体与一个字号
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={programmaticTitle}
                    aria-label="标题单独处理"
                    onClick={() => onProgrammaticTitleChange(!programmaticTitle)}
                    className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer ${
                      programmaticTitle
                        ? 'bg-gradient-to-r from-emerald-400 to-emerald-500 shadow-[0_3px_8px_-4px_rgba(16,185,129,0.55)]'
                        : 'bg-[#C4DBD5]'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow-xs transform transition-transform ${
                        programmaticTitle ? 'translate-x-4' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {programmaticTitle && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11.5px] text-[#3F605C] shrink-0">
                      标题字重
                    </span>
                    <div
                      role="radiogroup"
                      aria-label="标题字重"
                      className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[#EAF3F0] w-[168px]"
                    >
                      {TITLE_FONT_WEIGHT_OPTIONS.map((w) => (
                        <button
                          key={w}
                          type="button"
                          role="radio"
                          aria-checked={titleFontWeight === w}
                          onClick={() => onTitleFontWeightChange(w)}
                          className={`py-1 rounded-lg text-[11px] font-medium transition-all cursor-pointer ${
                            titleFontWeight === w
                              ? 'bg-white text-[#078463] shadow-[0_3px_8px_-6px_rgba(8,132,99,0.35)]'
                              : 'text-[#657E7C] hover:text-[#1E4340]'
                          }`}
                        >
                          {w}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="pt-2 border-t border-[#A9E7D0]/60 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-[#142B2B]">
                  生成后 AI 轻量质检
                </div>
                <div className="text-[11px] text-[#3F605C] mt-0.5 leading-snug">
                  {effectiveAutoQc
                    ? '出图后自动进行轻量检测'
                    : '出图后不进行质检'}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={effectiveAutoQc}
                onClick={() => handleEffectiveAutoQcChange(!effectiveAutoQc)}
                className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer ${
                  effectiveAutoQc ? 'bg-gradient-to-r from-emerald-400 to-emerald-500 shadow-[0_3px_8px_-4px_rgba(16,185,129,0.55)]' : 'bg-[#C4DBD5]'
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
        <section className="pt-2 border-t border-[#E8F2F0]">
          <div className="flex items-center justify-between mb-2">
            <label
              htmlFor="custom-prompt-textarea"
              className="studio-section-title"
            >
              补充要求
            </label>
            <div className="flex items-center gap-2 text-[11.5px]">
              <span className="font-mono tabular-nums text-[#657E7C]">
                <span
                  className={
                    effectiveCustomPrompt.length >= MAX_CUSTOM_PROMPT_LENGTH
                      ? 'text-amber-700 font-semibold'
                      : effectiveCustomPrompt.length > 0
                        ? 'text-[#078463] font-semibold'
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
                  className="text-[#657E7C] hover:text-[#142B2B] cursor-pointer"
                >
                  清空
                </button>
              )}
            </div>
          </div>

          <div className="mb-2">
            <div className="mb-1.5 flex items-center gap-1.5 text-[10.5px] font-medium text-[#657E7C]">
              <span>快捷增强</span>
              <span className="font-normal text-[#8DA7A4]">点击填入补充要求，可叠加；再次点击取消</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {CUSTOM_PROMPT_PRESETS.map((preset) => {
                const active = effectiveCustomPrompt.includes(preset.text);
                const trimmedLength = effectiveCustomPrompt.trimEnd().length;
                const overflow =
                  !active &&
                  (trimmedLength ? trimmedLength + 1 : 0) + preset.text.length >
                    MAX_CUSTOM_PROMPT_LENGTH;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={active}
                    disabled={overflow}
                    onClick={() => handleToggleCustomPromptPreset(preset.text)}
                    title={
                      overflow
                        ? `已达到 ${MAX_CUSTOM_PROMPT_LENGTH} 字上限，请先删减补充要求`
                        : preset.text
                    }
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-medium transition-colors ${
                      active
                        ? 'border-[#4ACBA4] bg-[#E9FBF5] text-[#078463] cursor-pointer'
                        : overflow
                          ? 'border-[#E5EEEC] bg-[#F5F9F8] text-[#9DB3AF] cursor-not-allowed'
                          : 'border-[#DCECE8] bg-white text-[#3F605C] hover:border-[#79DDBD] hover:bg-[#F1FCF7] hover:text-[#078463] cursor-pointer'
                    }`}
                  >
                    {active ? <Check className="w-3 h-3 shrink-0" /> : <Plus className="w-3 h-3 shrink-0" />}
                    <span>{preset.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="w-full rounded-2xl bg-[#F8FBFA] border border-[#D8E9E4] pl-3.5 pr-2.5 py-3 transition-all focus-within:bg-white focus-within:border-[#4ACBA4] focus-within:ring-4 focus-within:ring-emerald-100/60 focus-within:shadow-[0_10px_24px_-22px_rgba(8,132,99,0.4)]">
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
              className="block w-full bg-transparent border-0 p-0 pr-1 text-[12.5px] leading-[20px] text-[#142B2B] placeholder:text-[#8DA7A4] focus:outline-none resize-none"
            />
          </div>
        </section>
      </div>

      {/* Sticky Bottom Action Bar */}
      <div className="p-4 border-t border-[#E2EFEC] bg-gradient-to-t from-white via-white to-[#FAFDFC] shrink-0 space-y-2.5">
        {batchCostEstimate && (
          <div className="px-3 py-2 rounded-xl bg-gradient-to-r from-emerald-50/80 to-[#F7FCFA] border border-[#D4EFE5] text-[11px] text-[#3F605C] flex items-center justify-between gap-2 tabular-nums">
            <span>
              参考费用：约{' '}
              <strong className="font-mono text-[#142B2B]">
                ¥{batchCostEstimate.totalPrice.toFixed(2)}
              </strong>
            </span>
            <span className="font-mono text-[#657E7C]">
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
              className="h-11 px-3.5 rounded-[14px] border border-[#D8E9E4] bg-[#F8FBFA] hover:bg-emerald-50 hover:border-emerald-200 text-[#3F605C] text-[12.5px] font-medium flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40"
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
                className="h-11 w-11 rounded-[14px] border border-[#D8E9E4] bg-[#F8FBFA] hover:bg-emerald-50 hover:border-emerald-200 hover:text-[#078463] text-[#3F605C] flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            )
          )}
          <button
            type="button"
            disabled={isGenerating}
            onClick={isCardEditMode ? () => onRegenerateSelectedCard?.() : onGenerate}
            className="btn-studio-primary flex-1 h-11 rounded-[14px] font-semibold text-[14px] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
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
