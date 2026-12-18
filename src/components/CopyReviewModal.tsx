import React, { useEffect, useRef, useState } from 'react';
import { X, Check, Sparkles, RotateCw } from 'lucide-react';
import type {
  ExtractedTextItem,
  ImageTextExtraction,
  LanguageItem,
  LockedTranslationPlan,
  UploadedImage,
} from '../types';
import { SourceImageLightbox } from './SourceImageLightbox';

export interface CopyReviewDraft {
  translationsByLang: Record<string, Record<string, string>>;
}

export interface CopyReviewSession {
  sources: UploadedImage[];
  languages: LanguageItem[];
  extractionsBySource: Record<string, ImageTextExtraction>;
  /** translations[langCode]["sourceId::itemId"] = translatedText */
  translationsByLang: Record<string, Record<string, string>>;
}

interface CopyReviewModalProps {
  session: CopyReviewSession | null;
  onConfirm: (plansByKey: Map<string, LockedTranslationPlan>, draft: CopyReviewDraft) => void;
  onCancel: (draft: CopyReviewDraft) => void;
  /** 只重新翻译某一行（itemKey = `${sourceId}::${itemId}`）的当前语种译文。 */
  onRetranslateItem?: (
    lang: LanguageItem,
    itemKey: string,
    currentTranslation?: string
  ) => Promise<Record<string, string> | null>;
  /** 「标题单独处理」已开启时，高亮主标题行，提醒用户该译文将用于程序化标题叠加。 */
  emphasizeHeadline?: boolean;
}

export const CopyReviewModal: React.FC<CopyReviewModalProps> = ({
  session,
  onConfirm,
  onCancel,
  onRetranslateItem,
  emphasizeHeadline = false,
}) => {
  const [activeLangCode, setActiveLangCode] = useState<string>('');
  const [activeSourceId, setActiveSourceId] = useState<string>('');
  const [translations, setTranslations] = useState<Record<string, Record<string, string>>>({});
  const [retranslatingItemKey, setRetranslatingItemKey] = useState<string | null>(null);
  const [recentlyUpdatedItemKey, setRecentlyUpdatedItemKey] = useState<string | null>(null);
  const [inspectedImage, setInspectedImage] = useState<UploadedImage | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  const latestDraftRef = useRef<CopyReviewDraft>({ translationsByLang: {} });
  latestDraftRef.current = { translationsByLang: translations };

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!session) return;
    setActiveLangCode(session.languages[0]?.code || '');
    setActiveSourceId(session.sources[0]?.id || '');
    setRetranslatingItemKey(null);
    setRecentlyUpdatedItemKey(null);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
    }
    setInspectedImage(null);
    const clonedTr: Record<string, Record<string, string>> = {};
    for (const [langCode, map] of Object.entries(session.translationsByLang)) {
      clonedTr[langCode] = { ...map };
    }
    // 每个语种补齐全部文字项：没有自动译文的项（例如 VLM 判定保留原文的界面文案）
    // 默认填入原文。用户不改就按保留原文处理，直接在输入框中改写即成译文。
    for (const src of session.sources) {
      const ext = session.extractionsBySource[src.id];
      for (const item of ext?.textItems || []) {
        const key = `${src.id}::${item.id}`;
        for (const lang of session.languages) {
          if (!clonedTr[lang.code]) clonedTr[lang.code] = {};
          const current = clonedTr[lang.code][key];
          if (current === undefined || current === null || String(current).trim() === '') {
            clonedTr[lang.code][key] = item.text;
          }
        }
      }
    }
    setTranslations(clonedTr);
  }, [session]);

  useEffect(() => {
    if (!session) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !inspectedImage) onCancel(latestDraftRef.current);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [session, onCancel, inspectedImage]);

  if (!session) return null;

  const currentLang =
    session.languages.find((l) => l.code === activeLangCode) || session.languages[0];
  // 默认只展示第一张原图；若当前选中的原图已不存在，则回退到第一张。
  const effectiveSourceId =
    session.sources.find((src) => src.id === activeSourceId)?.id ||
    session.sources[0]?.id ||
    '';
  const visibleSources = session.sources
    .map((src, idx) => ({ src, idx }))
    .filter(({ src }) => src.id === effectiveSourceId);

  const handleCancel = () => {
    onCancel({ translationsByLang: translations });
  };

  const handleRetranslateItem = async (itemKey: string) => {
    if (!onRetranslateItem || !currentLang || retranslatingItemKey) return;
    const lang = currentLang;
    const prevValue = String(translations[lang.code]?.[itemKey] || '').trim();
    setRetranslatingItemKey(itemKey);
    try {
      const freshMap = await onRetranslateItem(lang, itemKey, prevValue);
      const freshValue = freshMap?.[itemKey];
      if (typeof freshValue === 'string') {
        setTranslations((prev) => {
          return {
            ...prev,
            [lang.code]: { ...(prev[lang.code] || {}), [itemKey]: freshValue },
          };
        });
        if (freshValue.trim() !== prevValue) {
          setRecentlyUpdatedItemKey(itemKey);
          if (highlightTimerRef.current !== null) {
            window.clearTimeout(highlightTimerRef.current);
          }
          highlightTimerRef.current = window.setTimeout(() => {
            setRecentlyUpdatedItemKey(null);
            highlightTimerRef.current = null;
          }, 1400);
        }
      }
    } finally {
      setRetranslatingItemKey(null);
    }
  };

  const handleConfirm = () => {
    const plansByKey = new Map<string, LockedTranslationPlan>();
    for (const src of session.sources) {
      const ext = session.extractionsBySource[src.id];
      const items: ExtractedTextItem[] = ext?.textItems || [];
      for (const lang of session.languages) {
        const langMap = translations[lang.code] || {};
        const lockedPairs: LockedTranslationPlan['translations'] = [];
        const keepOriginalTerms: string[] = [];

        for (const item of items) {
          const itemKey = `${src.id}::${item.id}`;
          const target = String(langMap[itemKey] || '').trim();
          if (target && target !== item.text) {
            lockedPairs.push({
              source: item.text,
              target,
              role: item.role,
              ...(item.reason && (item.role === 'headline' || item.role === 'subtitle')
                ? { styleNote: item.reason }
                : {}),
              ...(item.bbox ? { bbox: item.bbox } : {}),
              ...(item.textColor ? { textColor: item.textColor } : {}),
              ...(item.textAlign ? { textAlign: item.textAlign } : {}),
              ...(typeof item.decorated === 'boolean' ? { decorated: item.decorated } : {}),
            });
          } else {
            keepOriginalTerms.push(item.text);
          }
        }

        plansByKey.set(`${src.id}::${lang.code}`, {
          translations: lockedPairs,
          keepOriginalTerms,
        });
      }
    }
    onConfirm(plansByKey, { translationsByLang: translations });
  };

  return (
    <>
    <div
      className="fixed inset-0 z-50 bg-[#142B2B]/45 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5"
      onClick={handleCancel}
      role="dialog"
      aria-modal="true"
      aria-labelledby="copy-review-title"
    >
      <div
        className="studio-modal-enter bg-white rounded-2xl w-full max-w-[880px] max-h-[90vh] flex flex-col overflow-hidden border border-[#DCEBE7]"
        style={{
          boxShadow:
            '0 0 0 1px rgba(24,24,27,0.04), 0 18px 48px -12px rgba(24,24,27,0.22), 0 4px 14px -4px rgba(24,24,27,0.08)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <header className="px-5 py-3.5 border-b border-[#E8F2F0] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3
              id="copy-review-title"
              className="text-[15px] font-semibold text-[#142B2B] flex items-center gap-2"
            >
              <Sparkles className="w-4 h-4 text-[#078463]" />
              <span>核对译文</span>
            </h3>
            <p className="text-[11.5px] text-[#657E7C] mt-0.5">
              确认各语种文案后再交给 Seedream 原生重绘
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleCancel}
              aria-label="关闭弹窗"
              className="w-8 h-8 rounded-lg hover:bg-[#F1F6F5] flex items-center justify-center text-[#657E7C] hover:text-[#142B2B] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Two-Tier Filter Bar: Level 1 Source Images (multi-image only) + Level 2 Languages */}
        {(session.sources.length > 1 || session.languages.length > 1) && (
          <div className="border-b border-[#E8F2F0] bg-[#F8FBFA] shrink-0 divide-y divide-[#E8F2F0]">
            {/* Level 1: Source Image Tabs (multi-image only) */}
            {session.sources.length > 1 && (
              <div className="px-5 py-2 flex items-center gap-2 overflow-x-auto">
                <div className="flex items-center gap-1.5">
                  {session.sources.map((src, idx) => {
                    const active = effectiveSourceId === src.id;
                    const itemCount = session.extractionsBySource[src.id]?.textItems?.length || 0;
                    return (
                      <button
                        key={src.id}
                        type="button"
                        onClick={() => setActiveSourceId(src.id)}
                        title={src.name}
                        className={`pl-1.5 pr-2.5 py-1 rounded-lg text-[12px] font-medium inline-flex items-center gap-1.5 shrink-0 max-w-[200px] transition-all cursor-pointer ${
                          active
                            ? 'bg-[#078463] text-white shadow-[0_4px_12px_-7px_rgba(7,132,99,0.5)]'
                            : 'bg-white border border-[#DFECEA] text-[#3F605C] hover:text-[#142B2B]'
                        }`}
                      >
                        <img
                          src={src.dataUri}
                          alt={src.name}
                          className="w-4 h-4 rounded object-cover shrink-0 border border-black/15"
                        />
                        <span className="truncate">
                          图 {idx + 1} · {src.name}
                        </span>
                        <span
                          className={`text-[10px] font-mono shrink-0 ${
                            active ? 'text-white/75' : 'text-[#8DA7A4]'
                          }`}
                        >
                          {itemCount}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Level 2: Language Tabs */}
            {session.languages.length > 1 && (
              <div
                className={`px-5 py-2 flex items-center gap-2 overflow-x-auto ${
                  session.sources.length > 1 ? 'bg-[#F3F8F7]/70' : ''
                }`}
              >
                <div className="flex items-center gap-1.5">
                  {session.languages.map((lang) => {
                    const active = currentLang?.code === lang.code;
                    return (
                      <button
                        key={lang.code}
                        type="button"
                        onClick={() => setActiveLangCode(lang.code)}
                        className={`px-3 py-1 rounded-lg text-[11.5px] font-medium shrink-0 transition-all cursor-pointer ${
                          active
                            ? 'bg-[#078463] text-white shadow-2xs'
                            : 'bg-white border border-[#DFECEA] text-[#3F605C] hover:text-[#142B2B]'
                        }`}
                      >
                        {lang.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Body: Editable items grouped by source image */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {visibleSources.map(({ src, idx: sIdx }) => {
            const ext = session.extractionsBySource[src.id];
            const items = ext?.textItems || [];
            return (
              <div
                key={src.id}
                className="rounded-xl border border-[#E6F0EE] bg-[#F8FBFA] overflow-hidden"
              >
                <div className="px-4 py-2.5 border-b border-[#E8F2F0] bg-white flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setInspectedImage(src)}
                    title={`查看原图详情：${src.name}`}
                    aria-label={`查看原图详情：${src.name}`}
                    className="w-8 h-10 rounded border border-[#DFECEA] shrink-0 overflow-hidden cursor-zoom-in hover:border-[#4ACBA4] hover:shadow-[0_0_0_2px_rgba(74,203,164,0.25)] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#078463]/30"
                  >
                    <img
                      src={src.dataUri}
                      alt={src.name}
                      className="w-full h-full object-cover"
                    />
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="text-[12.5px] font-semibold text-[#142B2B] truncate">
                      {session.sources.length > 1 ? `图 ${sIdx + 1} · ` : ''}
                      {src.name}
                    </div>
                    {ext?.appContext && (
                      <div className="text-[11px] text-[#657E7C] leading-snug mt-0.5">
                        场景识别：{ext.appContext}
                      </div>
                    )}
                  </div>
                </div>

                {items.length === 0 ? (
                  <div className="p-4 text-[12px] text-[#657E7C]">
                    未检测到明显文字，将直接按常规模式重绘。
                  </div>
                ) : (
                  <div>
                    {/* Subtle Column Header */}
                    <div className="hidden sm:grid sm:grid-cols-[minmax(0,38%)_minmax(0,1fr)] gap-3 px-4 py-1.5 bg-[#F2F7F6] border-b border-[#E2EFEC] text-[11px] font-medium text-[#657E7C]">
                      <span>原文</span>
                      <span>{currentLang?.name || '目标'}译文</span>
                    </div>

                    <div className="divide-y divide-[#E8F2F0]">
                      {items.map((item) => {
                        const itemKey = `${src.id}::${item.id}`;
                        const currentVal =
                          (currentLang && translations[currentLang.code]?.[itemKey]) || '';
                        const isMultiLine =
                          item.role === 'headline' || item.role === 'subtitle' || item.lines > 1;
                        const isEmphasizedHeadline =
                          emphasizeHeadline && item.role === 'headline';

                        return (
                          <div
                            key={item.id}
                            className={`px-4 py-2.5 grid grid-cols-1 sm:grid-cols-[minmax(0,38%)_minmax(0,1fr)] gap-2 sm:gap-3 items-start ${
                              isEmphasizedHeadline
                                ? 'bg-gradient-to-r from-[#EAF9F3] via-[#F3FCF8] to-white shadow-[inset_3px_0_0_0_#10b981]'
                                : ''
                            }`}
                          >
                            {/* Source Text + Full Unclipped Note */}
                            <div className="min-w-0 sm:pt-[7px]">
                              <div
                                className={`whitespace-pre-line break-words ${
                                  isEmphasizedHeadline
                                    ? 'text-[14px] leading-[22px] text-[#0E3A2F] font-semibold'
                                    : 'text-[12.5px] leading-[20px] text-[#142B2B] font-medium'
                                }`}
                              >
                                {item.text}
                              </div>
                              {item.reason && (
                                <div className="mt-1 text-[11px] leading-[16px] text-[#657E7C] break-words">
                                  {item.reason}
                                </div>
                              )}
                            </div>

                            {/* Target Translation Input */}
                            <div className="min-w-0 flex items-start gap-2">
                              <div className="min-w-0 flex-1">
                              {isMultiLine ? (
                                <textarea
                                  rows={Math.max(
                                    2,
                                    Math.min(4, (currentVal || item.text).split('\n').length)
                                  )}
                                  value={currentVal}
                                  onChange={(e) => {
                                    if (!currentLang) return;
                                    const val = e.target.value;
                                    setTranslations((prev) => ({
                                      ...prev,
                                      [currentLang.code]: {
                                        ...(prev[currentLang.code] || {}),
                                        [itemKey]: val,
                                      },
                                    }));
                                  }}
                                  placeholder={`输入 ${currentLang?.name || ''} 译文...`}
                                  className={`block w-full rounded-lg border px-3 py-[7px] leading-[20px] transition-colors focus:outline-none focus:border-[#078463] focus:ring-2 focus:ring-[#078463]/10 resize-y ${
                                    recentlyUpdatedItemKey === itemKey
                                      ? 'border-[#10b981] ring-2 ring-[#10b981]/25 bg-[#F1FCF7] text-[12.5px] text-[#0E3A2F]'
                                      : isEmphasizedHeadline
                                        ? 'border-[#4ACBA4] bg-[#FCFFFD] text-[13px] font-medium text-[#0E3A2F]'
                                        : 'border-[#DFECEA] bg-white text-[12.5px] text-[#142B2B]'
                                  }`}
                                />
                              ) : (
                                <input
                                  type="text"
                                  value={currentVal}
                                  onChange={(e) => {
                                    if (!currentLang) return;
                                    const val = e.target.value;
                                    setTranslations((prev) => ({
                                      ...prev,
                                      [currentLang.code]: {
                                        ...(prev[currentLang.code] || {}),
                                        [itemKey]: val,
                                      },
                                    }));
                                  }}
                                  placeholder={`输入 ${currentLang?.name || ''} 译文...`}
                                  className={`w-full h-9 rounded-lg border px-3 leading-[20px] transition-colors focus:outline-none focus:border-[#078463] focus:ring-2 focus:ring-[#078463]/10 ${
                                    recentlyUpdatedItemKey === itemKey
                                      ? 'border-[#10b981] ring-2 ring-[#10b981]/25 bg-[#F1FCF7] text-[12.5px] text-[#0E3A2F]'
                                      : isEmphasizedHeadline
                                        ? 'border-[#4ACBA4] bg-[#FCFFFD] text-[13px] font-medium text-[#0E3A2F]'
                                        : 'border-[#DFECEA] bg-white text-[12.5px] text-[#142B2B]'
                                  }`}
                                />
                              )}
                              </div>
                              {onRetranslateItem && (
                                <button
                                  type="button"
                                  onClick={() => handleRetranslateItem(itemKey)}
                                  disabled={retranslatingItemKey !== null}
                                  title={`只重新翻译这一行（${currentLang?.name || ''}）`}
                                  aria-label={`重译这一行文案（${currentLang?.name || ''}）`}
                                  className="h-9 px-2.5 rounded-lg border border-[#DFECEA] bg-white hover:bg-[#F1F6F5] text-[11.5px] font-medium text-[#3F605C] hover:text-[#142B2B] inline-flex items-center gap-1 shrink-0 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                                >
                                  <RotateCw
                                    className={`w-3.5 h-3.5 ${
                                      retranslatingItemKey === itemKey
                                        ? 'animate-spin text-[#078463]'
                                        : ''
                                    }`}
                                  />
                                  <span>{retranslatingItemKey === itemKey ? '重译中' : '重译'}</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <footer className="px-5 py-3.5 border-t border-[#E8F2F0] bg-[#F8FBFA] flex items-center justify-between gap-3 shrink-0">
          <div className="text-[11.5px] text-[#657E7C]">
            共 {session.sources.length} 张图 × {session.languages.length} 种语言
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCancel}
              className="h-9 px-3.5 rounded-lg border border-[#DFECEA] bg-white hover:bg-[#F1F6F5] text-[#355551] text-[13px] font-medium cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              className="h-9 px-4 rounded-lg btn-studio-primary text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>确认译文并开始生图</span>
            </button>
          </div>
        </footer>
      </div>
    </div>
    {inspectedImage && (
      <SourceImageLightbox
        image={inspectedImage}
        images={session.sources}
        onSelectImage={setInspectedImage}
        onClose={() => setInspectedImage(null)}
      />
    )}
    </>
  );
};
