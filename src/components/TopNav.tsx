import React, { useState, useRef, useEffect } from 'react';
import {
  Languages,
  SlidersHorizontal,
  History,
  ChevronDown,
  Check,
  RotateCcw,
} from 'lucide-react';
import type { ModelSettings, RemoteModelsResponse, ServerConfig } from '../types';

interface TopNavProps {
  settings: ModelSettings;
  serverConfig: ServerConfig | null;
  remoteModels: RemoteModelsResponse | null;
  onSelectQuickModel: (modelId: string) => void;
  onOpenHistory: () => void;
  onOpenSettings: () => void;
  onNewTask: () => void;
  canReset: boolean;
  historyCount: number;
}

export const TopNav: React.FC<TopNavProps> = ({
  settings,
  serverConfig,
  remoteModels,
  onSelectQuickModel,
  onOpenHistory,
  onOpenSettings,
  onNewTask,
  canReset,
  historyCount,
}) => {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!dropdownOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [dropdownOpen]);

  const effectiveModel = settings.useCustomModel
    ? settings.customImageModel || settings.imageModel
    : settings.imageModel;
  const hasKey = Boolean(settings.apiKey.trim() || serverConfig?.hasServerApiKey);
  const liveImageModels = remoteModels?.ok ? remoteModels.imageModels : [];

  return (
    <header className="h-[52px] bg-white border-b border-[#E5E5E0] px-4 flex items-center justify-between shrink-0 z-30 select-none">
      {/* Minimal Brand Identity */}
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-[#18181B] text-white flex items-center justify-center">
            <Languages className="w-4 h-4" />
          </div>
          <span className="text-[15px] font-semibold tracking-tight text-[#18181B]">
            Image Translate
          </span>
          <span className="hidden sm:inline-block text-[11px] font-mono px-1.5 py-0.5 rounded bg-[#F4F4F2] text-[#6B6B66] border border-[#E5E5E0]">
            Studio
          </span>
        </div>

        {canReset && (
          <button
            type="button"
            onClick={onNewTask}
            className="ml-1 px-2.5 py-1 rounded-md text-[12px] text-[#52524E] hover:text-[#18181B] hover:bg-[#F4F4F2] flex items-center gap-1 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            新建
          </button>
        )}
      </div>

      {/* Right Utility Controls */}
      <div className="flex items-center gap-2">
        {/* Active Model Quick Picker */}
        <div className="relative" ref={dropdownRef}>
          <button
            type="button"
            onClick={() => {
              if (liveImageModels.length > 0) {
                setDropdownOpen((v) => !v);
              } else {
                onOpenSettings();
              }
            }}
            title={
              liveImageModels.length > 0
                ? '点击快速切换可用图像模型'
                : '点击配置豆包 API Key 与模型'
            }
            className="h-8 px-2.5 rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] hover:bg-[#F4F4F2] text-[12px] font-medium text-[#18181B] flex items-center gap-2 transition-colors cursor-pointer"
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                hasKey ? 'bg-[#0F766E]' : 'bg-amber-500'
              }`}
            />
            <span className="font-mono max-w-[230px] truncate">{effectiveModel}</span>
            {liveImageModels.length > 0 && (
              <>
                <span className="text-[10.5px] px-1.5 py-0.2 rounded bg-teal-50 text-[#0F766E] font-semibold shrink-0">
                  {liveImageModels.length}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
              </>
            )}
          </button>

          {dropdownOpen && liveImageModels.length > 0 && (
            <div className="absolute right-0 mt-1.5 w-80 bg-white rounded-xl shadow-lg border border-[#E5E5E0] py-1.5 z-50">
              <div className="px-3 py-1.5 border-b border-[#EFEFEC] flex items-center justify-between">
                <span className="text-[11.5px] font-semibold text-[#52524E]">
                  可用图像模型 ({liveImageModels.length})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setDropdownOpen(false);
                    onOpenSettings();
                  }}
                  className="text-[11px] text-[#0F766E] hover:underline font-medium cursor-pointer"
                >
                  全部 / 配置
                </button>
              </div>
              <div className="max-h-64 overflow-y-auto py-1">
                {liveImageModels.map((m) => {
                  const active = !settings.useCustomModel && settings.imageModel === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        onSelectQuickModel(m.id);
                        setDropdownOpen(false);
                      }}
                      className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-[12px] transition-colors cursor-pointer ${
                        active
                          ? 'bg-teal-50/80 text-[#0F766E] font-semibold'
                          : 'text-[#27272A] hover:bg-[#F7F7F5]'
                      }`}
                    >
                      <div className="min-w-0 flex flex-col">
                        <span className="font-mono truncate">{m.id}</span>
                        {m.supportedResolutions && m.supportedResolutions.length > 0 && (
                          <span className="text-[10px] font-mono text-[#71717A] font-normal">
                            支持：{m.supportedResolutions.join(' / ')}
                          </span>
                        )}
                      </div>
                      {active && <Check className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* History Trigger */}
        <button
          type="button"
          onClick={onOpenHistory}
          className="h-8 px-2.5 rounded-lg border border-[#E5E5E0] bg-white hover:bg-[#F4F4F2] text-[12.5px] font-medium text-[#3F3F46] flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <History className="w-3.5 h-3.5 text-[#71717A]" />
          <span>历史</span>
          {historyCount > 0 && (
            <span className="text-[11px] px-1.5 rounded-full bg-[#F4F4F2] text-[#52524E] font-mono">
              {historyCount}
            </span>
          )}
        </button>

        {/* API Settings Trigger */}
        <button
          type="button"
          onClick={onOpenSettings}
          className={`h-8 px-3 rounded-lg text-[12.5px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
            hasKey
              ? 'border border-[#E5E5E0] bg-white hover:bg-[#F4F4F2] text-[#18181B]'
              : 'bg-[#18181B] hover:bg-[#27272A] text-white'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>{hasKey ? '设置' : '绑定 Key'}</span>
        </button>
      </div>
    </header>
  );
};
