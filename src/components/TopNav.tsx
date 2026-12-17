import React from 'react';
import {
  SlidersHorizontal,
  History,
  RotateCcw,
  PanelLeft,
} from 'lucide-react';
import type { ModelSettings, ServerConfig } from '../types';
import { hasServerApiKey } from '../utils/providers';

interface TopNavProps {
  settings: ModelSettings;
  serverConfig: ServerConfig | null;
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
  onOpenHistory,
  historySidebarOpen,
  onToggleHistorySidebar,
  onOpenSettings,
  onNewTask,
  canReset,
  historyCount,
}) => {
  const hasKey = Boolean(
    settings.apiKey.trim() || hasServerApiKey(serverConfig)
  );

  return (
    <header className="sticky top-0 lg:static relative h-16 bg-white/90 backdrop-blur-xl border-b border-[#DCECE8] px-3.5 md:px-5 flex items-center justify-between gap-2 shrink-0 z-30 select-none shadow-[0_10px_28px_-28px_rgba(12,104,85,0.42)]">
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#39d7ae] via-[#10b88b] to-[#67c9ef] opacity-80"
        aria-hidden="true"
      />
      {/* Brand identity + workspace controls */}
      <div className="flex items-center gap-1.5 md:gap-2.5 min-w-0">
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="w-9 h-9 rounded-[12px] bg-white flex items-center justify-center shrink-0 ring-1 ring-[#D6EFE5] shadow-[0_8px_18px_-12px_rgba(8,122,94,0.4)] overflow-hidden">
            <img
              src="/brand-icon.png"
              alt="Image Translate"
              className="w-8 h-8 object-contain shrink-0"
            />
          </div>
          <div className="flex flex-col justify-center leading-none">
            <span className="text-[15px] md:text-[16px] font-bold tracking-[-0.02em] text-[#142B2B] whitespace-nowrap">
              Image Translate
            </span>
            <span className="hidden md:block mt-1 text-[9.5px] font-semibold tracking-[0.14em] text-[#7C9994] whitespace-nowrap">
              AI 视觉本地化工作台
            </span>
          </div>
          <span className="hidden sm:inline-flex items-center text-[10px] font-semibold tracking-[0.08em] px-2 py-1 rounded-full bg-emerald-50 text-[#078463] border border-emerald-200/70">
            Studio
          </span>
        </div>

        <span
          className="hidden lg:inline-block w-px h-5 bg-[#E2EFEC] shrink-0 mx-0.5"
          aria-hidden="true"
        />

        <button
          type="button"
          onClick={onToggleHistorySidebar}
          title={historySidebarOpen ? '收起项目历史栏' : '展开项目历史栏'}
          className={`hidden lg:flex w-8 h-8 rounded-[10px] items-center justify-center transition-all cursor-pointer shrink-0 ${
            historySidebarOpen
              ? 'text-[#078463] bg-emerald-50 ring-1 ring-emerald-100 hover:bg-emerald-100/70'
              : 'text-[#657E7C] hover:text-[#078463] hover:bg-emerald-50'
          }`}
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        {canReset && (
          <button
            type="button"
            onClick={onNewTask}
            title="新建任务"
            className="ml-0.5 px-2.5 py-1.5 rounded-full text-[12px] font-medium text-[#3F605C] border border-[#DCEBE7] bg-[#F8FBFA] hover:text-[#078463] hover:bg-emerald-50 hover:border-emerald-200 flex items-center gap-1 transition-colors cursor-pointer shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">新建</span>
          </button>
        )}
      </div>

      {/* Right utilities */}
      <div className="flex items-center gap-1.5 md:gap-2 shrink-0">
        {/* Mobile/tablet history drawer trigger */}
        <button
          type="button"
          onClick={onOpenHistory}
          title="项目历史"
          className="lg:hidden h-9 px-2 md:px-2.5 rounded-xl border border-[#DCEBE7] bg-[#F8FBFA] hover:bg-emerald-50 hover:border-emerald-200 text-[12.5px] font-medium text-[#355551] flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <History className="w-3.5 h-3.5 text-[#078463]" />
          <span className="hidden sm:inline">历史</span>
          {historyCount > 0 && (
            <span className="text-[11px] px-1.5 rounded-full bg-emerald-100/70 text-[#078463] font-mono tabular-nums">
              {historyCount}
            </span>
          )}
        </button>

        {/* API settings trigger */}
        <button
          type="button"
          onClick={onOpenSettings}
          title={hasKey ? 'API 与模型设置' : '绑定 Key'}
          className={`h-9 px-2.5 md:px-3.5 rounded-xl text-[12.5px] font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
            hasKey
              ? 'border border-[#D6EBE5] bg-[#F8FBFA] hover:bg-emerald-50 hover:border-emerald-200 text-[#1E4340] shadow-[0_2px_8px_-6px_rgba(12,104,85,0.26)]'
              : 'btn-studio-primary'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">{hasKey ? '设置' : '绑定 Key'}</span>
        </button>
      </div>
    </header>
  );
};
