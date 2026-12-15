import React, { useMemo, useState } from 'react';
import {
  X,
  ChevronDown,
  Loader2,
  ArrowRight,
  RotateCcw,
  Upload,
  RefreshCw,
} from 'lucide-react';
import type { ResolutionTier, UploadedImage } from '../types';
import type { SizeFitMode } from '../utils/imageResize';
import {
  PRIMARY_LANGUAGES,
  MORE_LANGUAGES,
  MAX_SELECTED_LANGUAGES,
} from '../data/languages';

interface ControlPanelProps {
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  sourceImage: UploadedImage | null;
  onSelectFiles: (files: FileList | File[]) => void;
  onRemoveImage: () => void;
  selectedLangCodes: string[];
  generatedLangCodes: string[];
  onToggleLanguage: (code: string) => void;
  onClearLanguages: () => void;
  onOpenMoreLanguages: () => void;
  resolution: ResolutionTier;
  supportedResolutions: ResolutionTier[];
  onResolutionChange: (res: ResolutionTier) => void;
  matchSourceSize: boolean;
  onMatchSourceSizeChange: (val: boolean) => void;
  sizeFitMode: SizeFitMode;
  onSizeFitModeChange: (mode: SizeFitMode) => void;
  countPerPair: number;
  onCountPerPairChange: (n: number) => void;
  keepWords: string;
  onKeepWordsChange: (val: string) => void;
  customPrompt: string;
  onCustomPromptChange: (val: string) => void;
  isGenerating: boolean;
  progressText: string;
  onGenerate: () => void;
  onNewTask: () => void;
}

export const ControlPanel: React.FC<ControlPanelProps> = ({
  fileInputRef,
  sourceImage,
  onSelectFiles,
  onRemoveImage,
  selectedLangCodes,
  generatedLangCodes,
  onToggleLanguage,
  onClearLanguages,
  onOpenMoreLanguages,
  resolution,
  supportedResolutions,
  onResolutionChange,
  matchSourceSize,
  onMatchSourceSizeChange,
  sizeFitMode,
  onSizeFitModeChange,
  countPerPair,
  onCountPerPairChange,
  keepWords,
  onKeepWordsChange,
  customPrompt,
  onCustomPromptChange,
  isGenerating,
  progressText,
  onGenerate,
  onNewTask,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const extraDisplayedLanguages = useMemo(
    () =>
      MORE_LANGUAGES.filter(
        (l) =>
          selectedLangCodes.includes(l.code) ||
          generatedLangCodes.includes(l.code)
      ),
    [selectedLangCodes, generatedLangCodes]
  );

  const totalGenerateCount = sourceImage
    ? selectedLangCodes.length * countPerPair
    : 0;
  const reachedMaxLang = selectedLangCodes.length >= MAX_SELECTED_LANGUAGES;

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onSelectFiles(e.dataTransfer.files);
    }
  };

  return (
    <aside className="w-full lg:w-[308px] xl:w-[332px] bg-white border-t lg:border-t-0 lg:border-l border-[#E5E5E0] flex flex-col shrink-0 lg:h-full lg:overflow-hidden">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onSelectFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* Panel Header - aligns horizontally with Left Sidebar & Center Toolbar */}
      <div className="h-11 px-4 border-b border-[#EFEFEC] flex items-center justify-between gap-2 shrink-0 select-none">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-[3px] h-3.5 rounded-full bg-[#18181B] shrink-0" />
          <span className="text-[12.5px] font-semibold text-[#18181B]">
            翻译配置
          </span>
        </div>
        <span className="text-[11px] font-mono tabular-nums text-[#71717A] truncate">
          {selectedLangCodes.length > 0
            ? `${selectedLangCodes.length} 语种 · ${resolution}`
            : resolution}
        </span>
      </div>

      <div className="lg:flex-1 lg:overflow-y-auto px-4 py-4 space-y-5">
        {/* 1. Single Source Image Card */}
        <section>
          <div className="flex items-center justify-between mb-2">
            <span className="text-[12px] font-semibold uppercase tracking-wider text-[#71717A]">
              源图片
            </span>
            {sourceImage && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="text-[12px] text-[#0F766E] hover:underline font-medium inline-flex items-center gap-1 cursor-pointer"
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
            {!sourceImage ? (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full py-3.5 px-3 flex items-center justify-center gap-2 text-[13px] font-medium text-[#3F3F46] hover:text-[#18181B] cursor-pointer"
              >
                <Upload className="w-4 h-4 text-[#71717A]" />
                <span>选择 / 拖拽图片</span>
              </button>
            ) : (
              <div className="p-2.5 flex items-center gap-3">
                <div className="w-12 h-12 rounded-lg overflow-hidden border border-[#E5E5E0] bg-white shrink-0">
                  <img
                    src={sourceImage.dataUri}
                    alt={sourceImage.name}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[12.5px] font-medium text-[#18181B] truncate">
                    {sourceImage.name}
                  </div>
                  <div className="text-[11px] font-mono text-[#71717A] mt-0.5">
                    {sourceImage.width} × {sourceImage.height}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onRemoveImage}
                  title="移除图片"
                  className="w-7 h-7 rounded-lg hover:bg-[#EFEFEC] text-[#71717A] hover:text-rose-600 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </section>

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
                gridTemplateColumns: `repeat(${Math.max(supportedResolutions.length, 1)}, minmax(0, 1fr))`,
              }}
            >
              {supportedResolutions.map((tier) => {
                const active = resolution === tier;
                return (
                  <button
                    key={tier}
                    type="button"
                    onClick={() => onResolutionChange(tier)}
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

          {/* Variants per pair */}
          <div className="flex items-center justify-between gap-3">
            <span className="text-[13px] text-[#3F3F46] font-medium shrink-0">单语种张数</span>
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
          </div>

          {/* Exact Source Dimension Lock (ideal for App Store screenshots) */}
          <div className="rounded-xl border border-[#EAEAE5] bg-[#FAFAF8] p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-[#18181B]">
                  与原图同尺寸输出
                </div>
                <div className="text-[11px] font-mono tabular-nums text-[#71717A] mt-0.5 truncate">
                  {sourceImage && sourceImage.width > 0 && sourceImage.height > 0
                    ? matchSourceSize
                      ? `精确锁定 ${sourceImage.width} × ${sourceImage.height} px`
                      : `原图 ${sourceImage.width} × ${sourceImage.height} px`
                    : '自动对齐至原图精确像素'}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={matchSourceSize}
                onClick={() => onMatchSourceSizeChange(!matchSourceSize)}
                className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer ${
                  matchSourceSize ? 'bg-[#0F766E]' : 'bg-[#D4D4CE]'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${
                    matchSourceSize ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {matchSourceSize && (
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
                    onClick={() => onSizeFitModeChange('contain-stretch')}
                    title="保留画面全部内容不裁切边缘，适合文字贴边的应用截图"
                    className={`py-1 rounded-md text-[11px] font-medium transition-all cursor-pointer ${
                      sizeFitMode === 'contain-stretch'
                        ? 'bg-white text-[#18181B] shadow-2xs'
                        : 'text-[#71717A] hover:text-[#18181B]'
                    }`}
                  >
                    完整保留
                  </button>
                  <button
                    type="button"
                    onClick={() => onSizeFitModeChange('cover')}
                    title="等比缩放后居中裁切，保证画面绝对不变形"
                    className={`py-1 rounded-md text-[11px] font-medium transition-all cursor-pointer ${
                      sizeFitMode === 'cover'
                        ? 'bg-white text-[#18181B] shadow-2xs'
                        : 'text-[#71717A] hover:text-[#18181B]'
                    }`}
                  >
                    居中裁切
                  </button>
                </div>
              </div>
            )}

            {matchSourceSize &&
              sourceImage &&
              Math.max(sourceImage.width, sourceImage.height) >= 1800 &&
              resolution === '1K' &&
              supportedResolutions.includes('2K') && (
                <div className="pt-1.5 border-t border-[#EAEAE5] flex items-center justify-between gap-2 text-[11px] text-amber-800">
                  <span>原图分辨率较高，选 2K 更清晰</span>
                  <button
                    type="button"
                    onClick={() => onResolutionChange('2K')}
                    className="px-1.5 py-0.5 rounded bg-amber-100/80 hover:bg-amber-200/80 text-amber-900 font-semibold shrink-0 cursor-pointer"
                  >
                    切到 2K
                  </button>
                </div>
              )}
          </div>
        </section>

        {/* 4. Translation Fine-tuning (Collapsible) */}
        <section className="pt-2 border-t border-[#EFEFEC]">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="w-full py-1 flex items-center justify-between text-[12.5px] font-semibold text-[#52524E] hover:text-[#18181B] cursor-pointer"
          >
            <span>翻译微调选项</span>
            <ChevronDown
              className={`w-4 h-4 text-[#71717A] transition-transform ${
                showAdvanced ? 'rotate-180' : ''
              }`}
            />
          </button>

          {showAdvanced && (
            <div className="mt-2.5 space-y-3 bg-[#FAFAF8] border border-[#E5E5E0] rounded-xl p-3">
              <div>
                <label className="block text-[11.5px] font-medium text-[#52524E] mb-1">
                  不翻译词（品牌名 / 型号）
                </label>
                <input
                  type="text"
                  value={keepWords}
                  onChange={(e) => onKeepWordsChange(e.target.value)}
                  placeholder="如：Pro、USB-C、5G，多个词用逗号隔开"
                  className="w-full px-2.5 py-1.5 text-[12.5px] bg-white border border-[#E5E5E0] rounded-lg focus:outline-none focus:border-[#0F766E]"
                />
              </div>

              <div>
                <label className="block text-[11.5px] font-medium text-[#52524E] mb-1">
                  补充要求
                </label>
                <textarea
                  rows={2}
                  value={customPrompt}
                  onChange={(e) => onCustomPromptChange(e.target.value)}
                  placeholder="如：偏本地电商简洁口吻，译文简短有力，避免超出原文本框"
                  className="w-full px-2.5 py-1.5 text-[12.5px] bg-white border border-[#E5E5E0] rounded-lg focus:outline-none focus:border-[#0F766E] resize-none"
                />
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Sticky Bottom Action Bar */}
      <div className="p-3.5 border-t border-[#E5E5E0] bg-white shrink-0 flex items-center gap-2">
        {sourceImage && (
          <button
            type="button"
            disabled={isGenerating}
            onClick={onNewTask}
            title="清空当前任务"
            className="h-10 w-10 rounded-xl border border-[#E5E5E0] hover:bg-[#F4F4F2] text-[#52524E] flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        )}
        <button
          type="button"
          disabled={isGenerating}
          onClick={onGenerate}
          className="flex-1 h-10 rounded-xl btn-studio-primary font-semibold text-[13.5px] flex items-center justify-center gap-2 cursor-pointer"
        >
          {isGenerating ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>{progressText || '翻译生成中...'}</span>
            </>
          ) : (
            <>
              <span>开始翻译</span>
              {totalGenerateCount > 0 && (
                <span className="text-[12px] font-mono px-1.5 py-0.5 rounded bg-white/15">
                  {totalGenerateCount} 张
                </span>
              )}
              <ArrowRight className="w-4 h-4 opacity-80" />
            </>
          )}
        </button>
      </div>
    </aside>
  );
};
