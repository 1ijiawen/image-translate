import React, { useState } from 'react';
import {
  Trash2,
  Clock,
  FolderOpen,
  Loader2,
  ShieldCheck,
  Images,
} from 'lucide-react';
import type { HistoryTask, TranslationMode, UploadedImage } from '../types';
import {
  formatStorageBytes,
  type BrowserStorageEstimate,
} from '../utils/historyDb';

interface HistorySidebarProps {
  items: HistoryTask[];
  activeTaskId: string | null;
  mode: TranslationMode;
  sourceImages: UploadedImage[];
  storageEstimate: BrowserStorageEstimate | null;
  isGenerating: boolean;
  progressText: string;
  onSelectTask: (task: HistoryTask) => void;
  onDeleteTask: (id: string) => void;
  onClearAll: () => void;
}

function formatHistoryTime(ts: number): string {
  const date = new Date(ts);
  const now = new Date();
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (isToday) {
    return date.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const HistorySidebar: React.FC<HistorySidebarProps> = ({
  items,
  activeTaskId,
  mode,
  sourceImages,
  storageEstimate,
  isGenerating,
  progressText,
  onSelectTask,
  onDeleteTask,
  onClearAll,
}) => {
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const sourceImage = sourceImages[0] || null;
  const hasUnsavedDraft =
    sourceImages.length > 0 &&
    (!activeTaskId || !items.some((item) => item.id === activeTaskId));

  return (
    <aside className="hidden lg:flex lg:w-[252px] xl:w-[272px] bg-white border-r border-[#E5E5E0] flex-col shrink-0 h-full overflow-hidden select-none">
      {/* Panel Header - aligns with center toolbar & right panel header */}
      <div className="h-11 px-4 border-b border-[#EFEFEC] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-[3px] h-3.5 rounded-full bg-[#18181B] shrink-0" />
          <span className="text-[12.5px] font-semibold text-[#18181B] truncate">
            项目历史
          </span>
          <span className="text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded-md bg-[#F4F4F2] text-[#52524E]">
            {items.length}
          </span>
        </div>

        <button
          type="button"
          disabled={items.length === 0 || isGenerating || confirmClearAll}
          onClick={() => {
            setConfirmDeleteId(null);
            setConfirmClearAll(true);
          }}
          className="px-2 py-1 rounded-md text-[11.5px] font-medium text-[#71717A] hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer disabled:text-[#C4C4BE] disabled:hover:bg-transparent disabled:hover:text-[#C4C4BE] disabled:cursor-not-allowed shrink-0"
        >
          清空
        </button>
      </div>

      {/* Clear-All Confirmation Banner */}
      {confirmClearAll && items.length > 0 && (
        <div className="px-3.5 py-2.5 bg-rose-50 border-b border-rose-200/80 space-y-2 shrink-0">
          <p className="text-[11.5px] font-medium text-rose-800 leading-snug">
            确认清空全部 {items.length} 条本地历史？清空后无法恢复。
          </p>
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setConfirmClearAll(false)}
              className="px-2 py-1 rounded-md border border-rose-200 bg-white hover:bg-rose-100/60 text-[#3F3F46] text-[11px] font-medium cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => {
                onClearAll();
                setConfirmClearAll(false);
              }}
              className="px-2 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-medium cursor-pointer"
            >
              确认清空
            </button>
          </div>
        </div>
      )}

      {/* Scrollable Project List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {/* Active Unsaved Draft / In-Progress Indicator */}
        {hasUnsavedDraft && sourceImage && (
          <div className="p-2.5 rounded-xl border border-[#0F766E] bg-teal-50/45 shadow-2xs">
            <div className="flex items-center gap-2.5">
              <div className="w-11 h-11 rounded-lg overflow-hidden bg-white border border-[#CBE3DF] shrink-0">
                <img
                  src={sourceImage.dataUri}
                  alt={sourceImage.name}
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-[12px] font-semibold text-[#18181B] truncate">
                    {mode === 'many-to-one' && sourceImages.length > 1
                      ? `${sourceImage.name} 等 ${sourceImages.length} 张`
                      : sourceImage.name}
                  </span>
                  <span
                    className={`text-[9.5px] px-1.5 py-0.5 rounded font-medium shrink-0 ${
                      mode === 'many-to-one'
                        ? 'bg-teal-100/80 text-[#0F766E]'
                        : 'bg-white/90 border border-[#CBE3DF] text-[#52524E]'
                    }`}
                  >
                    {mode === 'many-to-one' ? '多图' : '单图'}
                  </span>
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[#0F766E] font-medium">
                  {isGenerating ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                      <span className="truncate">{progressText || '正在生成...'}</span>
                    </>
                  ) : (
                    <>
                      <span className="w-1.5 h-1.5 rounded-full bg-[#0F766E] shrink-0" />
                      <span>当前草稿 · 待翻译</span>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {items.length === 0 && !hasUnsavedDraft ? (
          <div className="mt-2 rounded-xl border border-dashed border-[#DDDCD6] bg-[#FAFAF8] px-4 py-10 text-center flex flex-col items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-white border border-[#E5E5E0] flex items-center justify-center text-[#A1A1AA] shadow-2xs">
              <FolderOpen className="w-5 h-5" />
            </div>
            <div>
              <div className="text-[12.5px] font-semibold text-[#3F3F46]">
                暂无项目历史
              </div>
              <p className="text-[11.5px] text-[#71717A] mt-1 leading-relaxed text-pretty">
                在工作区上传并完成翻译后，项目会自动保存至此
              </p>
            </div>
          </div>
        ) : (
          items.map((task) => {
            const isActive = activeTaskId === task.id;
            const isConfirmingDelete = confirmDeleteId === task.id;
            const resultCount = task.results?.length || 0;
            const successCount = (task.results || []).filter(
              (r) => !r.status || r.status === 'success'
            ).length;
            const incompleteCount = Math.max(0, resultCount - successCount);

            return (
              <div
                key={task.id}
                onClick={() => {
                  if (isGenerating || isConfirmingDelete) return;
                  onSelectTask(task);
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if ((e.key === 'Enter' || e.key === ' ') && !isGenerating && !isConfirmingDelete) {
                    e.preventDefault();
                    onSelectTask(task);
                  }
                }}
                title={
                  isGenerating
                    ? '当前有翻译任务进行中，请等待完成后切换'
                    : `打开项目：${task.sourceName}`
                }
                className={`group relative p-2.5 rounded-xl border transition-all ${
                  isGenerating ? 'cursor-not-allowed opacity-75' : 'cursor-pointer'
                } ${
                  isActive
                    ? 'border-[#0F766E] bg-teal-50/40 shadow-2xs'
                    : 'border-[#EAEAE5] bg-[#FAFAF8] hover:bg-white hover:border-[#CFCFC8]'
                }`}
              >
                {/* Active left indicator bar */}
                {isActive && (
                  <span
                    className="absolute left-0 top-3 bottom-3 w-[3px] rounded-r-full bg-[#0F766E]"
                    aria-hidden="true"
                  />
                )}

                <div className="flex items-start gap-2.5">
                  <div
                    className={`w-11 h-11 rounded-lg overflow-hidden bg-white border shrink-0 ${
                      isActive ? 'border-[#CBE3DF]' : 'border-[#E5E5E0]'
                    }`}
                  >
                    {task.sourceThumb ? (
                      <img
                        src={task.sourceThumb}
                        alt={task.sourceName}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full bg-[#F4F4F2]" />
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`text-[12.5px] font-semibold truncate leading-snug ${
                            isActive ? 'text-[#0F766E]' : 'text-[#18181B]'
                          }`}
                        >
                          {task.sourceName}
                        </span>
                        <span
                          className={`text-[9.5px] px-1.5 py-0.5 rounded font-medium shrink-0 ${
                            task.mode === 'many-to-one' || (task.sourceImages && task.sourceImages.length > 1)
                              ? 'bg-teal-50 text-[#0F766E]'
                              : 'bg-[#EFEFEC] text-[#52524E]'
                          }`}
                        >
                          {task.mode === 'many-to-one' || (task.sourceImages && task.sourceImages.length > 1)
                            ? '多图'
                            : '单图'}
                        </span>
                      </div>

                      {!isConfirmingDelete && (
                        <button
                          type="button"
                          disabled={isGenerating}
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmClearAll(false);
                            setConfirmDeleteId(task.id);
                          }}
                          title="删除项目"
                          className="p-1 -mr-1 -mt-0.5 rounded-md text-[#A1A1AA] hover:text-rose-600 hover:bg-rose-50 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer shrink-0 disabled:hidden"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {/* Language Chips */}
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {task.languages.slice(0, 3).map((lang) => (
                        <span
                          key={lang.code}
                          className={`text-[10px] px-1.5 py-0.5 rounded border leading-4 ${
                            isActive
                              ? 'bg-white/90 border-[#CBE3DF] text-[#0F766E]'
                              : 'bg-white border-[#E5E5E0] text-[#52524E]'
                          }`}
                        >
                          {lang.name.replace('（简体）', '')}
                        </span>
                      ))}
                      {task.languages.length > 3 && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#EFEFEC] text-[#71717A] leading-4 font-mono tabular-nums">
                          +{task.languages.length - 3}
                        </span>
                      )}
                    </div>

                    {/* Metadata Row */}
                    <div className="mt-1.5 flex items-center justify-between gap-1 text-[10.5px] text-[#71717A] font-mono tabular-nums">
                      {isActive && isGenerating ? (
                        <span className="inline-flex items-center gap-1 text-[#0F766E] font-sans font-medium truncate">
                          <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                          {progressText || '生成中...'}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 truncate">
                          <Clock className="w-2.5 h-2.5 shrink-0" />
                          {formatHistoryTime(task.createdAt)}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 shrink-0">
                        <Images className="w-2.5 h-2.5 shrink-0" />
                        {incompleteCount > 0 ? (
                          <span title={`成功 ${successCount} 张，失败/未完成 ${incompleteCount} 张`}>
                            {successCount}/{resultCount}张
                            <span className="text-rose-600 ml-1">({incompleteCount}未成)</span>
                          </span>
                        ) : (
                          <span>
                            {resultCount}张 · {task.resolution}
                          </span>
                        )}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Inline Delete Confirmation */}
                {isConfirmingDelete && (
                  <div
                    className="mt-2 pt-2 border-t border-rose-100 flex items-center justify-between gap-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="text-[11px] text-rose-700 font-medium">
                      删除该项目？
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2 py-0.5 rounded text-[11px] border border-[#E5E5E0] bg-white hover:bg-[#F4F4F2] text-[#52524E] cursor-pointer"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteTask(task.id);
                          setConfirmDeleteId(null);
                        }}
                        className="px-2 py-0.5 rounded text-[11px] bg-rose-600 hover:bg-rose-700 text-white font-medium cursor-pointer"
                      >
                        删除
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Subtle Local Storage Footer with Real Browser Quota */}
      <div
        className="px-4 py-2.5 border-t border-[#E5E5E0] bg-[#FAFAF8] space-y-1.5 text-[11px] text-[#71717A] shrink-0"
        title={
          storageEstimate?.supported
            ? `浏览器配额：${formatStorageBytes(storageEstimate.quotaBytes)}｜已用：${formatStorageBytes(storageEstimate.usageBytes)}｜剩余：${formatStorageBytes(storageEstimate.availableBytes)}`
            : '仅保存于当前浏览器本地'
        }
      >
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />
          <span className="truncate">仅保存于当前浏览器本地</span>
        </div>
        {storageEstimate?.supported && (
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono tabular-nums">
              <span
                className={
                  storageEstimate.availableBytes < 120 * 1024 * 1024 ||
                  storageEstimate.usageRatio >= 0.85
                    ? 'text-amber-700 font-semibold'
                    : 'text-[#52524E]'
                }
              >
                已用 {formatStorageBytes(storageEstimate.usageBytes)}
              </span>
              <span className="text-[#71717A]">
                剩余 {formatStorageBytes(storageEstimate.availableBytes)}
              </span>
            </div>
            <div className="h-1 w-full rounded-full bg-[#E5E5E0] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  storageEstimate.availableBytes < 120 * 1024 * 1024 ||
                  storageEstimate.usageRatio >= 0.85
                    ? 'bg-amber-500'
                    : 'bg-[#0F766E]'
                }`}
                style={{
                  width: `${Math.max(
                    storageEstimate.usageBytes > 0 ? 2 : 0,
                    Math.min(100, storageEstimate.usageRatio * 100)
                  )}%`,
                }}
              />
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
