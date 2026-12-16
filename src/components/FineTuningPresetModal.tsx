import React, { useEffect, useState } from 'react';
import {
  X,
  Plus,
  Pencil,
  Trash2,
  ArrowLeft,
  BookmarkCheck,
} from 'lucide-react';
import type { FineTuningPreset } from '../types';
import type { PresetModalMode } from './LanguagePresetModal';
import {
  MAX_CUSTOM_PROMPT_LENGTH,
  sanitizeCustomPrompt,
} from '../utils/fineTuningPresets';

interface FineTuningPresetModalProps {
  open: boolean;
  initialMode: PresetModalMode;
  editingPreset: FineTuningPreset | null;
  prefill?: { customPrompt: string };
  currentCustomPrompt: string;
  presets: FineTuningPreset[];
  onSavePreset: (input: {
    id?: string;
    name: string;
    customPrompt: string;
  }) => void;
  onDeletePreset: (id: string) => void;
  onApplyPreset: (preset: FineTuningPreset) => void;
  onClose: () => void;
}

export const FineTuningPresetModal: React.FC<FineTuningPresetModalProps> = ({
  open,
  initialMode,
  editingPreset,
  prefill,
  currentCustomPrompt,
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
  const [draftCustomPrompt, setDraftCustomPrompt] = useState('');
  const [errorText, setErrorText] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setView(initialMode);
    setCameFromManage(false);
    setErrorText('');
    setConfirmDeleteId(null);

    if (initialMode === 'edit' && editingPreset) {
      setActivePresetId(editingPreset.id);
      setName(editingPreset.name);
      setDraftCustomPrompt(editingPreset.customPrompt || '');
    } else if (initialMode === 'create') {
      setActivePresetId(undefined);
      setName('');
      setDraftCustomPrompt(prefill?.customPrompt ?? '');
    } else {
      setActivePresetId(undefined);
      setName('');
      setDraftCustomPrompt('');
    }
  }, [open, initialMode, editingPreset, prefill]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const hasCurrentInput = sanitizeCustomPrompt(currentCustomPrompt).length > 0;

  const enterCreateFromManage = () => {
    setCameFromManage(true);
    setView('create');
    setActivePresetId(undefined);
    setName('');
    setDraftCustomPrompt(currentCustomPrompt);
    setErrorText('');
    setConfirmDeleteId(null);
  };

  const enterEditFromManage = (preset: FineTuningPreset) => {
    setCameFromManage(true);
    setView('edit');
    setActivePresetId(preset.id);
    setName(preset.name);
    setDraftCustomPrompt(preset.customPrompt || '');
    setErrorText('');
    setConfirmDeleteId(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorText('请输入预设名称');
      return;
    }
    const finalPrompt = sanitizeCustomPrompt(draftCustomPrompt);
    if (!finalPrompt) {
      setErrorText('请输入补充要求内容');
      return;
    }
    onSavePreset({
      id: view === 'edit' ? activePresetId : undefined,
      name: trimmedName,
      customPrompt: finalPrompt,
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
                  ? '补充要求预设管理'
                  : view === 'edit'
                    ? '编辑补充要求预设'
                    : '新建补充要求预设'}
              </h3>
              <p className="text-[12px] text-[#71717A] mt-0.5 truncate">
                {view === 'manage'
                  ? `已保存 ${presets.length} 个预设，点击即可一键填充补充要求`
                  : '保存常用语气、风格或排版提示词，新建项目时可一键填充'}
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
                    还没有保存的补充要求预设
                  </p>
                  <p className="text-[12px] text-[#71717A] mt-1">
                    把常用的翻译口吻与排版要求存为预设，每次新建项目点一下即可复用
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
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="text-[13.5px] font-semibold text-[#18181B] truncate">
                          {preset.name}
                        </div>
                        <p className="text-[12px] text-[#71717A] leading-relaxed line-clamp-2">
                          {preset.customPrompt}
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
                          应用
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
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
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
                  placeholder="例如：App Store 简洁营销风、游戏大促口吻"
                  className="w-full px-3 py-2 text-[13px] bg-[#FAFAF8] border border-[#E5E5E0] rounded-lg focus:outline-none focus:border-[#0F766E] focus:bg-white"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="text-[12px] font-semibold text-[#3F3F46]">
                    补充要求{' '}
                    <span className="font-mono font-normal text-[#71717A]">
                      ({draftCustomPrompt.length}/{MAX_CUSTOM_PROMPT_LENGTH})
                    </span>
                  </label>
                  <div className="flex items-center gap-2 text-[11.5px]">
                    {hasCurrentInput && (
                      <button
                        type="button"
                        onClick={() => {
                          setDraftCustomPrompt(currentCustomPrompt);
                          setErrorText('');
                        }}
                        className="text-[#0F766E] hover:underline font-medium cursor-pointer"
                      >
                        导入当前已填
                      </button>
                    )}
                    {draftCustomPrompt.trim() && (
                      <button
                        type="button"
                        onClick={() => setDraftCustomPrompt('')}
                        className="text-[#71717A] hover:text-[#18181B] cursor-pointer"
                      >
                        清空
                      </button>
                    )}
                  </div>
                </div>
                <textarea
                  rows={4}
                  maxLength={MAX_CUSTOM_PROMPT_LENGTH}
                  value={draftCustomPrompt}
                  onChange={(e) => {
                    setDraftCustomPrompt(e.target.value);
                    if (errorText) setErrorText('');
                  }}
                  placeholder="如：语气符合当地营销口吻、大标题简短有力、长文本适当缩小字号防止溢出"
                  className="w-full px-3 py-2 text-[12.5px] leading-relaxed bg-[#FAFAF8] border border-[#E5E5E0] rounded-lg focus:outline-none focus:border-[#0F766E] focus:bg-white resize-y"
                />
              </div>

              {errorText && (
                <div className="text-[12px] text-rose-600 font-medium">{errorText}</div>
              )}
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
