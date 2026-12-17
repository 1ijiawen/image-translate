import React, { useEffect, useRef, useState } from 'react';
import { X, Check, Lock, Sparkles, RotateCw } from 'lucide-react';
import type {
  ExtractedTextItem,
  ExtractedTextRole,
  ImageTextExtraction,
  LanguageItem,
  LockedTranslationPlan,
  UploadedImage,
} from '../types';

export interface CopyReviewDraft {
  translationsByLang: Record<string, Record<string, string>>;
  keepFlags: Record<string, boolean>;
}

export interface CopyReviewSession {
  sources: UploadedImage[];
  languages: LanguageItem[];
  extractionsBySource: Record<string, ImageTextExtraction>;
  /** translations[langCode]["sourceId::itemId"] = translatedText */
  translationsByLang: Record<string, Record<string, string>>;
  /** Optional saved keep-original flags from previous draft */
  initialKeepFlags?: Record<string, boolean>;
}

interface CopyReviewModalProps {
  session: CopyReviewSession | null;
  onConfirm: (plansByKey: Map<string, LockedTranslationPlan>, draft: CopyReviewDraft) => void;
  onCancel: (draft: CopyReviewDraft) => void;
  onRetranslateLang?: (lang: LanguageItem) => Promise<Record<string, string> | null>;
}

const ROLE_LABELS: Record<ExtractedTextRole, { label: string; cls: string }> = {
  headline: { label: '主标题', cls: 'bg-emerald-50 text-[#078463] border-[#A9E7D0]' },
  subtitle: { label: '副标题', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  callout: { label: '气泡', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  ui: { label: '界面', cls: 'bg-[#F1F6F5] text-[#3F605C] border-[#DFECEA]' },
  other: { label: '其他', cls: 'bg-[#F1F6F5] text-[#657E7C] border-[#DFECEA]' },
};

export const CopyReviewModal: React.FC<CopyReviewModalProps> = ({
  session,
  onConfirm,
  onCancel,
  onRetranslateLang,
}) => {
  const [activeLangCode, setActiveLangCode] = useState<string>('');
  const [activeSourceId, setActiveSourceId] = useState<string>('all');
  const [translations, setTranslations] = useState<Record<string, Record<string, string>>>({});
  const [keepFlags, setKeepFlags] = useState<Record<string, boolean>>({});
  const [retranslatingLang, setRetranslatingLang] = useState<string | null>(null);

  const latestDraftRef = useRef<CopyReviewDraft>({ translationsByLang: {}, keepFlags: {} });
  latestDraftRef.current = { translationsByLang: translations, keepFlags };

  useEffect(() => {
    if (!session) return;
    setActiveLangCode(session.languages[0]?.code || '');
    setActiveSourceId('all');
    setRetranslatingLang(null);
    const clonedTr: Record<string, Record<string, string>> = {};
    for (const [langCode, map] of Object.entries(session.translationsByLang)) {
      clonedTr[langCode] = { ...map };
    }
    setTranslations(clonedTr);

    const flags: Record<string, boolean> = {};
    for (const src of session.sources) {
      const ext = session.extractionsBySource[src.id];
      for (const item of ext?.textItems || []) {
        const key = `${src.id}::${item.id}`;
        flags[key] =
          session.initialKeepFlags && key in session.initialKeepFlags
            ? Boolean(session.initialKeepFlags[key])
            : Boolean(item.keepOriginal);
      }
    }
    setKeepFlags(flags);
  }, [session]);

  useEffect(() => {
    if (!session) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel(latestDraftRef.current);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [session, onCancel]);

  if (!session) return null;

  const currentLang =
    session.languages.find((l) => l.code === activeLangCode) || session.languages[0];
  const visibleSources =
    activeSourceId === 'all' || session.sources.length <= 1
      ? session.sources.map((src, idx) => ({ src, idx }))
      : session.sources
          .map((src, idx) => ({ src, idx }))
          .filter(({ src }) => src.id === activeSourceId);

  const handleCancel = () => {
    onCancel({ translationsByLang: translations, keepFlags });
  };

  const handleRetranslateCurrentLang = async () => {
    if (!onRetranslateLang || !currentLang || retranslatingLang) return;
    setRetranslatingLang(currentLang.code);
    try {
      const freshMap = await onRetranslateLang(currentLang);
      if (freshMap) {
        setTranslations((prev) => ({
          ...prev,
          [currentLang.code]: { ...freshMap },
        }));
      }
    } finally {
      setRetranslatingLang(null);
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
          const isKeep = Boolean(keepFlags[itemKey]);
          if (isKeep) {
            keepOriginalTerms.push(item.text);
          } else {
            const target = String(langMap[itemKey] || '').trim();
            if (target && target !== item.text) {
              lockedPairs.push({
                source: item.text,
                target,
                role: item.role,
                ...(item.reason && (item.role === 'headline' || item.role === 'subtitle')
                  ? { styleNote: item.reason }
                  : {}),
              });
            } else {
              keepOriginalTerms.push(item.text);
            }
          }
        }

        plansByKey.set(`${src.id}::${lang.code}`, {
          translations: lockedPairs,
          keepOriginalTerms,
        });
      }
    }
    onConfirm(plansByKey, { translationsByLang: translations, keepFlags });
  };

  return (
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
              <span>核对并锁定译文</span>
            </h3>
            <p className="text-[11.5px] text-[#657E7C] mt-0.5">
              确认各语种文案后再交给 Seedream 原生重绘；多行标题可按回车手动控制断行
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onRetranslateLang && currentLang && (
              <button
                type="button"
                onClick={handleRetranslateCurrentLang}
                disabled={Boolean(retranslatingLang)}
                title={`重新调用模型翻译「${currentLang.name}」译文`}
                className="h-8 px-2.5 rounded-lg border border-[#DFECEA] bg-white hover:bg-[#F1F6F5] text-[12px] font-medium text-[#3F605C] hover:text-[#142B2B] inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <RotateCw
                  className={`w-3.5 h-3.5 ${retranslatingLang ? 'animate-spin text-[#078463]' : ''}`}
                />
                <span>{retranslatingLang ? '重译中...' : `重译${currentLang.name}`}</span>
              </button>
            )}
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
                <span className="text-[11px] font-medium text-[#657E7C] shrink-0">原图</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setActiveSourceId('all')}
                    className={`px-2.5 py-1 rounded-lg text-[12px] font-medium shrink-0 transition-all cursor-pointer ${
                      activeSourceId === 'all'
                        ? 'bg-[#078463] text-white shadow-[0_4px_12px_-7px_rgba(7,132,99,0.5)]'
                        : 'bg-white border border-[#DFECEA] text-[#3F605C] hover:text-[#142B2B]'
                    }`}
                  >
                    全部 ({session.sources.length})
                  </button>
                  {session.sources.map((src, idx) => {
                    const active = activeSourceId === src.id;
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
                <span className="text-[11px] font-medium text-[#657E7C] shrink-0">语种</span>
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
                  <img
                    src={src.dataUri}
                    alt={src.name}
                    className="w-8 h-10 object-cover rounded border border-[#DFECEA] shrink-0"
                  />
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
                    <div className="hidden sm:grid sm:grid-cols-[54px_minmax(0,38%)_minmax(0,1fr)_82px] gap-3 px-4 py-1.5 bg-[#F2F7F6] border-b border-[#E2EFEC] text-[11px] font-medium text-[#657E7C]">
                      <span>类型</span>
                      <span>原文</span>
                      <span>{currentLang?.name || '目标'}译文</span>
                      <span className="text-center">操作</span>
                    </div>

                    <div className="divide-y divide-[#E8F2F0]">
                      {items.map((item) => {
                        const itemKey = `${src.id}::${item.id}`;
                        const isKeep = Boolean(keepFlags[itemKey]);
                        const roleMeta = ROLE_LABELS[item.role] || ROLE_LABELS.ui;
                        const currentVal =
                          (currentLang && translations[currentLang.code]?.[itemKey]) || '';
                        const isMultiLine =
                          item.role === 'headline' || item.role === 'subtitle' || item.lines > 1;

                        return (
                          <div
                            key={item.id}
                            className="px-4 py-2.5 grid grid-cols-1 sm:grid-cols-[54px_minmax(0,38%)_minmax(0,1fr)_82px] gap-2 sm:gap-3 items-start"
                          >
                            {/* Role Badge Column (always aligned on line 1 with source & target) */}
                            <div className="sm:pt-[7px] flex items-center">
                              <span
                                className={`inline-flex items-center justify-center sm:w-full text-[10.5px] font-medium px-1.5 py-0.5 rounded border whitespace-nowrap ${roleMeta.cls}`}
                              >
                                {roleMeta.label}
                              </span>
                            </div>

                            {/* Source Text + Full Unclipped Note */}
                            <div className="min-w-0 sm:pt-[7px]">
                              <div className="text-[12.5px] leading-[20px] text-[#142B2B] font-medium whitespace-pre-line break-words">
                                {item.text}
                              </div>
                              {item.reason && (
                                <div className="mt-1 text-[11px] leading-[16px] text-[#657E7C] break-words">
                                  {item.reason}
                                </div>
                              )}
                            </div>

                            {/* Target Translation Input */}
                            <div className="min-w-0">
                              {isKeep ? (
                                <div className="min-h-9 px-3 py-2 rounded-lg bg-[#E8F2F0]/70 border border-dashed border-[#C4DBD5] text-[12px] leading-[20px] text-[#657E7C] flex items-center gap-1.5 w-full">
                                  <Lock className="w-3.5 h-3.5 shrink-0" />
                                  <span className="break-words">
                                    保留原文：{item.text.replace(/\n/g, ' ')}
                                  </span>
                                </div>
                              ) : isMultiLine ? (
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
                                  className="block w-full rounded-lg bg-white border border-[#DFECEA] px-3 py-[7px] text-[12.5px] leading-[20px] text-[#142B2B] focus:outline-none focus:border-[#078463] focus:ring-2 focus:ring-[#078463]/10 resize-y"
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
                                  className="w-full h-9 rounded-lg bg-white border border-[#DFECEA] px-3 text-[12.5px] leading-[20px] text-[#142B2B] focus:outline-none focus:border-[#078463] focus:ring-2 focus:ring-[#078463]/10"
                                />
                              )}
                            </div>

                            {/* Keep Original Toggle */}
                            <button
                              type="button"
                              onClick={() =>
                                setKeepFlags((prev) => ({ ...prev, [itemKey]: !prev[itemKey] }))
                              }
                              className={`h-9 w-full rounded-lg text-[11.5px] font-medium border transition-colors cursor-pointer ${
                                isKeep
                                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                                  : 'bg-white border-[#DFECEA] text-[#657E7C] hover:text-[#142B2B]'
                              }`}
                            >
                              {isKeep ? '已保留原文' : '保留原文'}
                            </button>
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
            共 {session.sources.length} 张图 × {session.languages.length} 种语言，确认后锁定对照表送 Seedream 重绘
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
  );
};
