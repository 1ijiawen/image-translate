import React, { useState, useRef, useEffect } from 'react';
import {
  Languages,
  SlidersHorizontal,
  History,
  ChevronDown,
  Check,
  RotateCcw,
  PanelLeft,
} from 'lucide-react';
import type { ModelSettings, RemoteModelsResponse, ServerConfig } from '../types';
import { getProviderMeta, hasServerKeyForProvider } from '../utils/providers';

interface TopNavProps {
  settings: ModelSettings;
  serverConfig: ServerConfig | null;
  remoteModels: RemoteModelsResponse | null;
  onSelectQuickModel: (modelId: string) => void;
  onOpenHistory: () => void;
  historySidebarOpen: boolean;
  onToggleHistorySidebar: () => void;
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
  historySidebarOpen,
  onToggleHistorySidebar,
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
    ? settings.customImageModel.trim() || settings.imageModel
    : settings.imageModel;
  const hasKey = Boolean(
    settings.apiKey.trim() || hasServerKeyForProvider(settings.provider, serverConfig)
  );
  const providerMeta = getProviderMeta(settings.provider, serverConfig);
  const liveImageModels = remoteModels?.ok ? remoteModels.imageModels : [];
  const activeLiveModel = liveImageModels.find((m) => m.id === effectiveModel);
  const activeAvailability = activeLiveModel?.availability;
  const isActiveBlocked =
    activeAvailability === 'not_open' || activeAvailability === 'unavailable';

  return (
    <header className="sticky top-0 lg:static h-[52px] bg-white border-b border-[#E5E5E0] px-3 md:px-4 flex items-center justify-between gap-2 shrink-0 z-30 select-none">
      {/* Minimal Brand Identity + Sidebar Toggle */}
      <div className="flex items-center gap-2 md:gap-2.5 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          <div className="w-7 h-7 rounded-lg bg-[#18181B] text-white flex items-center justify-center">
            <Languages className="w-4 h-4" />
          </div>
          <span className="text-[14px] md:text-[15px] font-semibold tracking-tight text-[#18181B] whitespace-nowrap">
            Image Translate
          </span>
          <span className="hidden sm:inline-block text-[11px] font-mono px-1.5 py-0.5 rounded bg-[#F4F4F2] text-[#6B6B66] border border-[#E5E5E0]">
            Studio
          </span>
        </div>

        <span
          className="hidden lg:inline-block w-px h-4 bg-[#E5E5E0] mx-0.5 shrink-0"
          aria-hidden="true"
        />

        <button
          type="button"
          onClick={onToggleHistorySidebar}
          title={historySidebarOpen ? '收起项目历史栏' : '展开项目历史栏'}
          className={`hidden lg:flex w-8 h-8 rounded-lg items-center justify-center transition-colors cursor-pointer shrink-0 ${
            historySidebarOpen
              ? 'text-[#18181B] bg-[#F4F4F2] hover:bg-[#EAEAE5]'
              : 'text-[#71717A] hover:text-[#18181B] hover:bg-[#F4F4F2]'
          }`}
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        {canReset && (
          <button
            type="button"
            onClick={onNewTask}
            title="新建任务"
            className="ml-0.5 md:ml-1 px-2 md:px-2.5 py-1 rounded-md text-[12px] text-[#52524E] hover:text-[#18181B] hover:bg-[#F4F4F2] flex items-center gap-1 transition-colors cursor-pointer shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">新建</span>
          </button>
        )}
      </div>

      {/* Right Utility Controls */}
      <div className="flex items-center gap-1.5 md:gap-2 shrink-0">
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
                !hasKey || !effectiveModel
                  ? 'bg-amber-500'
                  : isActiveBlocked
                    ? 'bg-rose-500'
                    : 'bg-[#0F766E]'
              }`}
            />
            <span className="font-mono max-w-[100px] sm:max-w-[180px] md:max-w-[230px] truncate">
              {effectiveModel ||
                (!hasKey
                  ? '请先配置 API Key'
                  : liveImageModels.length > 0 &&
                      !liveImageModels.some((m) => m.availability === 'available')
                    ? '暂无已开通模型'
                    : '未选择模型')}
            </span>
            {hasKey && effectiveModel && settings.provider !== 'doubao' && (
              <span className="hidden md:inline-block text-[10px] px-1.5 py-0.2 rounded bg-[#EFEFEC] text-[#52524E] font-medium shrink-0">
                {providerMeta.shortName || providerMeta.name}
              </span>
            )}
            {isActiveBlocked && (
              <span className="text-[10px] px-1.5 py-0.2 rounded bg-rose-50 text-rose-700 border border-rose-200/80 font-semibold shrink-0">
                {activeAvailability === 'not_open' ? '未开通' : '不可用'}
              </span>
            )}
            {liveImageModels.length > 0 && (
              <>
                <span className="text-[10.5px] px-1.5 py-0.2 rounded bg-teal-50 text-[#0F766E] font-semibold shrink-0">
                  {liveImageModels.length}
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-[#71717A] shrink-0 transition-transform duration-150 ${
                    dropdownOpen ? 'rotate-180' : ''
                  }`}
                />
              </>
            )}
          </button>

          {dropdownOpen && liveImageModels.length > 0 && (
            <div
              className="absolute right-0 mt-1.5 w-[calc(100vw-1.5rem)] max-w-[336px] bg-white rounded-xl border border-[#E5E5E0] overflow-hidden z-50"
              style={{
                boxShadow:
                  '0 10px 28px -8px rgba(24,24,27,0.14), 0 2px 6px -2px rgba(24,24,27,0.06)',
              }}
            >
              <div className="px-3.5 py-2 border-b border-[#EFEFEC] bg-[#FAFAF8] flex items-center justify-between">
                <span className="text-[11.5px] font-semibold text-[#52524E] tabular-nums">
                  图像模型 ({liveImageModels.length})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setDropdownOpen(false);
                    onOpenSettings();
                  }}
                  className="text-[11.5px] text-[#0F766E] hover:underline font-medium cursor-pointer"
                >
                  全部 / 配置
                </button>
              </div>
              <div className="max-h-72 overflow-y-auto p-1.5 space-y-0.5">
                {liveImageModels.map((m) => {
                  const active = !settings.useCustomModel && settings.imageModel === m.id;
                  const blocked =
                    m.availability === 'not_open' || m.availability === 'unavailable';
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        onSelectQuickModel(m.id);
                        setDropdownOpen(false);
                      }}
                      className={`w-full px-2.5 py-2 rounded-lg text-left flex items-center justify-between gap-2.5 text-[12px] transition-colors cursor-pointer ${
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
                        <span className="w-4 h-4 mt-0.5 flex items-center justify-center shrink-0">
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
                                  className={`text-[10px] font-mono px-1.5 py-0.2 rounded font-normal ${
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
                          <span className="inline-block text-[10.5px] px-2 py-0.5 rounded-md bg-teal-50 text-[#0F766E] font-medium">
                            {providerMeta.supportsProbe ? '已开通' : '可用'}
                          </span>
                        )}
                        {m.availability === 'not_open' && (
                          <span className="inline-block text-[10.5px] px-2 py-0.5 rounded-md bg-rose-50 text-rose-600 font-medium">
                            未开通
                          </span>
                        )}
                        {m.availability === 'unavailable' && (
                          <span className="inline-block text-[10.5px] px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 font-medium">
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

        {/* Mobile/Tablet History Drawer Trigger (desktop uses docked Left Sidebar) */}
        <button
          type="button"
          onClick={onOpenHistory}
          title="项目历史"
          className="lg:hidden h-8 px-2 md:px-2.5 rounded-lg border border-[#E5E5E0] bg-white hover:bg-[#F4F4F2] text-[12.5px] font-medium text-[#3F3F46] flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <History className="w-3.5 h-3.5 text-[#71717A]" />
          <span className="hidden sm:inline">历史</span>
          {historyCount > 0 && (
            <span className="text-[11px] px-1.5 rounded-full bg-[#F4F4F2] text-[#52524E] font-mono tabular-nums">
              {historyCount}
            </span>
          )}
        </button>

        {/* API Settings Trigger */}
        <button
          type="button"
          onClick={onOpenSettings}
          title={hasKey ? 'API 与模型设置' : '绑定 Key'}
          className={`h-8 px-2.5 md:px-3 rounded-lg text-[12.5px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
            hasKey
              ? 'border border-[#E5E5E0] bg-white hover:bg-[#F4F4F2] text-[#18181B]'
              : 'bg-[#18181B] hover:bg-[#27272A] text-white'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">{hasKey ? '设置' : '绑定 Key'}</span>
        </button>
      </div>
    </header>
  );
};
