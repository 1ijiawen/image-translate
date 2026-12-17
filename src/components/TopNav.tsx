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
    <header className="sticky top-0 lg:static h-[52px] bg-white border-b border-[#E5E5E0] px-3 md:px-4 flex items-center justify-between gap-2 shrink-0 z-30 select-none">
      {/* Minimal Brand Identity + Sidebar Toggle */}
      <div className="flex items-center gap-1.5 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          <img
            src="/brand-icon.png"
            alt="Image Translate"
            className="w-7 h-7 object-contain shrink-0"
          />
          <span className="text-[14px] md:text-[15px] font-semibold tracking-tight text-[#18181B] whitespace-nowrap">
            Image Translate
          </span>
          <span className="hidden sm:inline-block text-[11px] font-mono px-1.5 py-0.5 rounded bg-[#F4F4F2] text-[#6B6B66] border border-[#E5E5E0]">
            Studio
          </span>
        </div>

        <span
          className="hidden lg:inline-block w-px h-3.5 bg-[#E5E5E0] shrink-0"
          aria-hidden="true"
        />

        <button
          type="button"
          onClick={onToggleHistorySidebar}
          title={historySidebarOpen ? '收起项目历史栏' : '展开项目历史栏'}
          className={`hidden lg:flex w-7 h-7 rounded-md items-center justify-center transition-colors cursor-pointer shrink-0 ${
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
            className="ml-0.5 px-2 py-1 rounded-md text-[12px] text-[#52524E] hover:text-[#18181B] hover:bg-[#F4F4F2] flex items-center gap-1 transition-colors cursor-pointer shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">新建</span>
          </button>
        )}
      </div>

      {/* Right Utility Controls */}
      <div className="flex items-center gap-1.5 md:gap-2 shrink-0">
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
