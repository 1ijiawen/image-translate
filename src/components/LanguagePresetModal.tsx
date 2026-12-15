import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Search,
  Check,
  Plus,
  Pencil,
  Trash2,
  ArrowLeft,
  BookmarkCheck,
} from 'lucide-react';
import {
  ALL_LANGUAGES,
  MAX_SELECTED_LANGUAGES,
  findLanguageByCode,
} from '../data/languages';
import type { LanguagePreset } from '../types';
import { sanitizeLangCodes } from '../utils/languagePresets';

export type PresetModalMode = 'manage' | 'create' | 'edit';

interface LanguagePresetModalProps {
  open: boolean;
  initialMode: PresetModalMode;
  editingPreset: LanguagePreset | null;
  prefillCodes?: string[];
  currentSelectedCodes: string[];
  presets: LanguagePreset[];
  onSavePreset: (input: { id?: string; name: string; langCodes: string[] }) => void;
  onDeletePreset: (id: string) => void;
  onApplyPreset: (preset: LanguagePreset) => void;
  onClose: () => void;
}

export const LanguagePresetModal: React.FC<LanguagePresetModalProps> = ({
  open,
  initialMode,
  editingPreset,
  prefillCodes,
  currentSelectedCodes,
  presets,
  onSavePreset,
  onDeletePreset,
  onApplyPreset,
  onClose,
}) => {
  const [view, setView] = useState<PresetModalMode>(initialMode);
  const [cameFromManage, setCameFromManage] = useState(false);
  const [activePresetId, setActivePresetId] = useState<string | undefined>(undefined);
  const [name, setName] = useState('');
  const [draftCodes, setDraftCodes] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [errorText, setErrorText] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setView(initialMode);
    setCameFromManage(false);
    setQuery('');
    setErrorText('');
    setConfirmDeleteId(null);

    if (initialMode === 'edit' && editingPreset) {
      setActivePresetId(editingPreset.id);
      setName(editingPreset.name);
      setDraftCodes(sanitizeLangCodes(editingPreset.langCodes));
    } else if (initialMode === 'create') {
      setActivePresetId(undefined);
      setName('');
      setDraftCodes(sanitizeLangCodes(prefillCodes ?? []));
    } else {
      setActivePresetId(undefined);
      setName('');
      setDraftCodes([]);
    }
  }, [open, initialMode, editingPreset, prefillCodes]);

  const filteredLanguages = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ALL_LANGUAGES;
    return ALL_LANGUAGES.filter(
      (l) =>
        l.name.toLowerCase().includes(q) ||
        l.nativeName.toLowerCase().includes(q) ||
        l.enName.toLowerCase().includes(q) ||
        (l.region || '').toLowerCase().includes(q)
    );
  }, [query]);

  if (!open) return null;

  const reachedMax = draftCodes.length >= MAX_SELECTED_LANGUAGES;

  const toggleDraftLang = (code: string) => {
    setErrorText('');
    setDraftCodes((prev) => {
      if (prev.includes(code)) return prev.filter((c) => c !== code);
      if (prev.length >= MAX_SELECTED_LANGUAGES) return prev;
      return [...prev, code];
    });
  };

  const enterCreateFromManage = () => {
    setCameFromManage(true);
    setView('create');
    setActivePresetId(undefined);
    setName('');
    setDraftCodes(sanitizeLangCodes(currentSelectedCodes));
    setQuery('');
    setErrorText('');
    setConfirmDeleteId(null);
  };

  const enterEditFromManage = (preset: LanguagePreset) => {
    setCameFromManage(true);
    setView('edit');
    setActivePresetId(preset.id);
    setName(preset.name);
    setDraftCodes(sanitizeLangCodes(preset.langCodes));
    setQuery('');
    setErrorText('');
    setConfirmDeleteId(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setErrorText('请输入预设名称');
      return;
    }
    const cleanCodes = sanitizeLangCodes(draftCodes);
    if (cleanCodes.length === 0) {
      setErrorText('请至少选择 1 种目标语言');
      return;
    }
    onSavePreset({
      id: view === 'edit' ? activePresetId : undefined,
      name: trimmed,
      langCodes: cleanCodes,
    });
    if (cameFromManage) {
      setView('manage');
      setConfirmDeleteId(null);
      setErrorText('');
    } else {
      onClose();
    }
  };

  const handleDelete = (id: string) => {
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id);
      return;
    }
    onDeletePreset(id);
    setConfirmDeleteId(null);
    if (view === 'edit') {
      if (cameFromManage) {
        setView('manage');
      } else {
        onClose();
      }
    }
  };

  const formatPresetLangSummary = (codes: string[]) =>
    codes
      .map((c) => findLanguageByCode(c)?.name.replace('（简体）', '') || c)
      .join('、');

  return (
    <div
      className="fixed inset-0 z-50 bg-[#18181B]/40 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="studio-modal-enter bg-white rounded-2xl shadow-xl w-full max-w-xl max-h-[84vh] flex flex-col overflow-hidden border border-[#E2E2DC]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#EFEFEC] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {view !== 'manage' && cameFromManage && (
              <button
                type="button"
                onClick={() => {
                  setView('manage');
                  setConfirmDeleteId(null);
                  setErrorText('');
                }}
                className="w-7 h-7 rounded-lg hover:bg-[#F4F4F2] flex items-center justify-center text-[#52524E] cursor-pointer shrink-0"
                title="返回预设列表"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div className="min-w-0">
              <h3 className="text-[15px] font-semibold text-[#18181B] truncate">
                {view === 'manage'
                  ? '语言预设管理'
                  : view === 'edit'
                  ? '编辑语言预设'
                  : '新建语言预设'}
              </h3>
              <p className="text-[12px] text-[#71717A] mt-0.5 truncate">
                {view === 'manage'
                  ? `已保存 ${presets.length} 个预设，点击即可一键选中对应语言`
                  : '勾选常用语种并命名，保存后可在右侧栏一键选中'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg hover:bg-[#F4F4F2] flex items-center justify-center text-[#71717A] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Manage List View */}
        {view === 'manage' ? (
          <>
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-2.5">
              {presets.length === 0 ? (
                <div className="py-12 text-center border border-dashed border-[#E5E5E0] rounded-xl bg-[#FAFAF8]">
                  <BookmarkCheck className="w-7 h-7 text-[#A1A1AA] mx-auto mb-2" />
                  <p className="text-[13px] font-medium text-[#3F3F46]">
                    还没有保存的语言预设
                  </p>
                  <p className="text-[12px] text-[#71717A] mt-1">
                    把高频出海语种组合成预设，之后点一次就能全部选中
                  </p>
                  <button
                    type="button"
                    onClick={enterCreateFromManage}
                    className="mt-4 px-3.5 py-1.5 rounded-lg bg-[#18181B] hover:bg-[#27272A] text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    新建预设
                  </button>
                </div>
              ) : (
                presets.map((preset) => {
                  const isConfirming = confirmDeleteId === preset.id;
                  return (
                    <div
                      key={preset.id}
                      className="rounded-xl border border-[#E5E5E0] bg-[#FAFAF8] hover:border-[#CFCFC8] p-3 flex items-start justify-between gap-3 transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[13.5px] font-semibold text-[#18181B] truncate">
                            {preset.name}
                          </span>
                          <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-white border border-[#E5E5E0] text-[#52524E] shrink-0">
                            {preset.langCodes.length} 种
                          </span>
                        </div>
                        <p className="text-[12px] text-[#71717A] mt-1 leading-relaxed line-clamp-2">
                          {formatPresetLangSummary(preset.langCodes)}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            onApplyPreset(preset);
                            onClose();
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] text-white text-[12px] font-medium cursor-pointer"
                        >
                          选中
                        </button>
                        <button
                          type="button"
                          onClick={() => enterEditFromManage(preset)}
                          title="编辑预设"
                          className="w-8 h-8 rounded-lg bg-white border border-[#E5E5E0] hover:border-[#18181B] text-[#52524E] hover:text-[#18181B] flex items-center justify-center cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(preset.id)}
                          title={isConfirming ? '再次点击确认删除' : '删除预设'}
                          className={`h-8 rounded-lg border text-[12px] font-medium inline-flex items-center justify-center transition-colors cursor-pointer ${
                            isConfirming
                              ? 'px-2.5 bg-rose-600 border-rose-600 text-white'
                              : 'w-8 bg-white border-[#E5E5E0] hover:border-rose-300 text-[#71717A] hover:text-rose-600'
                          }`}
                        >
                          {isConfirming ? '确认删除' : <Trash2 className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="px-5 py-3 border-t border-[#EFEFEC] bg-[#FAFAF8] flex items-center justify-between">
              <button
                type="button"
                onClick={enterCreateFromManage}
                className="px-3.5 py-1.5 rounded-lg border border-[#D4D4CE] bg-white hover:border-[#18181B] text-[#18181B] text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                新建预设
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-1.5 rounded-lg bg-[#18181B] hover:bg-[#27272A] text-white text-[13px] font-medium cursor-pointer"
              >
                完成
              </button>
            </div>
          </>
        ) : (
          /* Create / Edit Form View */
          <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0">
            <div className="px-5 pt-4 pb-3 space-y-3 border-b border-[#EFEFEC]">
              <div>
                <label className="block text-[12px] font-semibold text-[#3F3F46] mb-1.5">
                  预设名称
                </label>
                <input
                  type="text"
                  value={name}
                  maxLength={30}
                  autoFocus
                  onChange={(e) => {
                    setName(e.target.value);
                    if (errorText) setErrorText('');
                  }}
                  placeholder="例如：欧美主流、东南亚、全量出海"
                  className="w-full px-3 py-2 text-[13px] bg-[#FAFAF8] border border-[#E5E5E0] rounded-lg focus:outline-none focus:border-[#0F766E] focus:bg-white"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12px] text-[#71717A]">
                  已选{' '}
                  <span className="text-[#0F766E] font-semibold font-mono">
                    {draftCodes.length}
                  </span>
                  /{MAX_SELECTED_LANGUAGES} 种语言
                </span>
                <div className="flex items-center gap-2 text-[12px]">
                  {currentSelectedCodes.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraftCodes(sanitizeLangCodes(currentSelectedCodes));
                        setErrorText('');
                      }}
                      className="text-[#0F766E] hover:underline font-medium cursor-pointer"
                    >
                      导入当前已选 ({currentSelectedCodes.length})
                    </button>
                  )}
                  {draftCodes.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setDraftCodes([])}
                      className="text-[#71717A] hover:text-[#18181B] cursor-pointer"
                    >
                      清空
                    </button>
                  )}
                </div>
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-[#A1A1AA] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索语言或地区..."
                  className="w-full pl-9 pr-3 py-1.5 text-[12.5px] bg-[#FAFAF8] border border-[#E5E5E0] rounded-lg focus:outline-none focus:border-[#0F766E] focus:bg-white"
                />
              </div>

              {errorText && (
                <div className="text-[12px] text-rose-600 font-medium">{errorText}</div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-3 grid grid-cols-2 sm:grid-cols-3 gap-2">
              {filteredLanguages.map((lang) => {
                const selected = draftCodes.includes(lang.code);
                const disabled = !selected && reachedMax;
                return (
                  <button
                    key={lang.code}
                    type="button"
                    disabled={disabled}
                    onClick={() => toggleDraftLang(lang.code)}
                    className={`relative text-left px-3 py-2 rounded-lg border transition-colors cursor-pointer ${
                      selected
                        ? 'border-[#0F766E] bg-teal-50/75 text-[#0F766E]'
                        : disabled
                        ? 'border-[#EFEFEC] bg-[#F7F7F5] text-[#A1A1AA] cursor-not-allowed'
                        : 'border-[#E5E5E0] bg-white hover:border-[#18181B] text-[#18181B]'
                    }`}
                  >
                    {selected && (
                      <Check className="w-3.5 h-3.5 text-[#0F766E] absolute top-2.5 right-2.5 stroke-[2.5]" />
                    )}
                    <div className="text-[12.5px] font-semibold truncate pr-5">
                      {lang.name}
                    </div>
                    <div className="text-[11px] text-[#71717A] truncate">
                      {lang.nativeName}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="px-5 py-3 border-t border-[#EFEFEC] bg-[#FAFAF8] flex items-center justify-between gap-3">
              <div>
                {view === 'edit' && activePresetId && (
                  <button
                    type="button"
                    onClick={() => handleDelete(activePresetId)}
                    className={`px-3 py-1.5 rounded-lg text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      confirmDeleteId === activePresetId
                        ? 'bg-rose-600 text-white'
                        : 'text-rose-600 hover:bg-rose-50'
                    }`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {confirmDeleteId === activePresetId ? '再次点击确认删除' : '删除预设'}
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (cameFromManage) {
                      setView('manage');
                      setConfirmDeleteId(null);
                      setErrorText('');
                    } else {
                      onClose();
                    }
                  }}
                  className="px-3.5 py-1.5 rounded-lg border border-[#D4D4CE] bg-white hover:border-[#18181B] text-[#3F3F46] text-[13px] font-medium cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-[#18181B] hover:bg-[#27272A] text-white text-[13px] font-medium cursor-pointer"
                >
                  保存预设
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
