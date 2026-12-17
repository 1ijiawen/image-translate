import React, { useState, useMemo } from 'react';
import { X, Search, Check } from 'lucide-react';
import { ALL_LANGUAGES, MAX_SELECTED_LANGUAGES } from '../data/languages';

interface MoreLanguagesModalProps {
  open: boolean;
  selectedCodes: string[];
  generatedCodes: string[];
  onToggleLanguage: (code: string) => void;
  onClose: () => void;
}

export const MoreLanguagesModal: React.FC<MoreLanguagesModalProps> = ({
  open,
  selectedCodes,
  generatedCodes,
  onToggleLanguage,
  onClose,
}) => {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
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

  const reachedMax = selectedCodes.length >= MAX_SELECTED_LANGUAGES;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#142B2B]/40 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="studio-modal-enter bg-white rounded-2xl shadow-xl w-full max-w-xl max-h-[80vh] flex flex-col overflow-hidden border border-[#DCEBE7]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-[#E8F2F0] flex items-center justify-between">
          <div>
            <h3 className="text-[15px] font-semibold text-[#142B2B]">
              全部目标语言
            </h3>
            <p className="text-[12px] text-[#657E7C] mt-0.5">
              已选 <span className="text-[#078463] font-semibold font-mono">{selectedCodes.length}</span>/{MAX_SELECTED_LANGUAGES}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg hover:bg-[#F1F6F5] flex items-center justify-center text-[#657E7C] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-3 pb-2">
          <div className="relative">
            <Search className="w-4 h-4 text-[#8DA7A4] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索语言或地区..."
              className="w-full pl-9 pr-3 py-2 text-[13px] bg-[#F8FBFA] border border-[#DFECEA] rounded-lg focus:outline-none focus:border-[#078463] focus:bg-white"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-3 grid grid-cols-2 sm:grid-cols-3 gap-2">
          {filtered.map((lang) => {
            const selected = selectedCodes.includes(lang.code);
            const generated = generatedCodes.includes(lang.code);
            const disabled = !selected && reachedMax;
            return (
              <button
                key={lang.code}
                type="button"
                disabled={disabled}
                onClick={() => onToggleLanguage(lang.code)}
                className={`relative text-left px-3 py-2 rounded-lg border transition-colors cursor-pointer ${
                  selected
                    ? 'border-[#078463] bg-emerald-50/75 text-[#078463]'
                    : disabled
                    ? 'border-[#E8F2F0] bg-[#F6FAF9] text-[#8DA7A4] cursor-not-allowed'
                    : generated
                    ? 'border-[#A9E7D0] bg-[#F0FBF6] hover:border-[#078463] text-[#142B2B]'
                    : 'border-[#DFECEA] bg-white hover:border-[#142B2B] text-[#142B2B]'
                }`}
              >
                {selected && (
                  <Check className="w-3.5 h-3.5 text-[#078463] absolute top-2.5 right-2.5 stroke-[2.5]" />
                )}
                <div className="flex items-center gap-1.5 pr-5">
                  {generated && (
                    <span className="w-1.5 h-1.5 rounded-full bg-[#078463] shrink-0" />
                  )}
                  <span className="text-[12.5px] font-semibold truncate">
                    {lang.name}
                  </span>
                </div>
                <div className="text-[11px] text-[#657E7C] truncate">
                  {lang.nativeName}
                  {generated ? ' · 已生成' : ''}
                </div>
              </button>
            );
          })}
        </div>

        <div className="px-5 py-3 border-t border-[#E8F2F0] bg-[#F8FBFA] flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="btn-studio-primary px-5 py-2 rounded-xl text-white text-[13px] font-semibold cursor-pointer"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
};
