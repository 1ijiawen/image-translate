import React, { useEffect, useState } from 'react';
import {
  Trash2,
  Clock,
  FolderOpen,
  Loader2,
  ShieldCheck,
  Images,
  Check,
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
  onDeleteTasks: (ids: string[]) => void | Promise<void>;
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
  onDeleteTasks,
  onClearAll,
}) => {
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);

  useEffect(() => {
    if (isGenerating || items.length === 0) {
      setSelectMode(false);
      setSelectedIds(new Set());
      setConfirmBatchDelete(false);
    }
  }, [isGenerating, items.length]);

  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set<string>();
      for (const id of prev) {
        if (items.some((item) => item.id === id)) next.add(id);
      }
      return next.size === prev.size ? prev : next;
    });
  }, [items]);

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedIds(new Set());
    setConfirmBatchDelete(false);
    setConfirmDeleteId(null);
  };

  const enterSelectMode = () => {
    setConfirmDeleteId(null);
    setConfirmClearAll(false);
    setConfirmBatchDelete(false);
    setSelectedIds(new Set());
    setSelectMode(true);
  };

  const toggleSelected = (id: string) => {
    if (confirmBatchDelete) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allSelected = items.length > 0 && items.every((item) => selectedIds.has(item.id));
  const selectedCount = items.reduce(
    (count, item) => count + (selectedIds.has(item.id) ? 1 : 0),
    0
  );
  const selectedIncludesActive = Boolean(activeTaskId && selectedIds.has(activeTaskId));

  const toggleSelectAll = () => {
    setSelectedIds(allSelected ? new Set() : new Set(items.map((item) => item.id)));
  };

  const handleConfirmBatchDelete = () => {
    const ids = items.filter((item) => selectedIds.has(item.id)).map((item) => item.id);
    if (ids.length === 0) return;
    onDeleteTasks(ids);
    exitSelectMode();
  };

  const sourceImage = sourceImages[0] || null;
  const hasUnsavedDraft =
    sourceImages.length > 0 &&
    (!activeTaskId || !items.some((item) => item.id === activeTaskId));

  return (
    <aside className="hidden lg:flex lg:w-[236px] xl:w-[256px] bg-white/95 lg:rounded-[22px] lg:border lg:border-[#DCECE8] lg:shadow-[0_20px_48px_-34px_rgba(12,104,85,0.4)] flex-col shrink-0 h-full overflow-hidden select-none">
      {/* Panel Header - aligns with center toolbar & right panel header */}
      <div className="h-[52px] px-4 border-b border-[#E8F2F0] bg-gradient-to-r from-white to-[#F8FCFA] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-1.5 h-4 rounded-full bg-gradient-to-b from-emerald-400 to-emerald-500 shrink-0 shadow-[0_2px_6px_rgba(20,184,139,0.35)]" />
          <span className="text-[13px] font-semibold text-[#1E4340] truncate">
            项目历史
          </span>
          <span className="text-[10.5px] font-mono tabular-nums px-1.5 py-0.5 rounded-full bg-emerald-50 text-[#078463] border border-emerald-100 font-semibold">
            {items.length}
          </span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {selectMode ? (
            <button
              type="button"
              onClick={exitSelectMode}
              className="px-2 py-1 rounded-md text-[11.5px] font-medium text-[#3F605C] hover:text-[#078463] hover:bg-emerald-50 transition-colors cursor-pointer"
            >
              取消
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={items.length === 0 || isGenerating || confirmClearAll}
                onClick={enterSelectMode}
                title={isGenerating ? '当前有翻译任务进行中，请等待完成后操作' : '选择多个项目批量删除'}
                className="px-2 py-1 rounded-md text-[11.5px] font-medium text-[#3F605C] hover:text-[#078463] hover:bg-emerald-50 transition-colors cursor-pointer disabled:text-[#B1CBC5] disabled:hover:bg-transparent disabled:hover:text-[#B1CBC5] disabled:cursor-not-allowed shrink-0"
              >
                批量
              </button>
              <button
                type="button"
                disabled={items.length === 0 || isGenerating || confirmClearAll}
                onClick={() => {
                  setConfirmDeleteId(null);
                  setConfirmClearAll(true);
                }}
                className="px-2 py-1 rounded-md text-[11.5px] font-medium text-[#657E7C] hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer disabled:text-[#B1CBC5] disabled:hover:bg-transparent disabled:hover:text-[#B1CBC5] disabled:cursor-not-allowed shrink-0"
              >
                清空
              </button>
            </>
          )}
        </div>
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
              className="px-2 py-1 rounded-md border border-rose-200 bg-white hover:bg-rose-100/60 text-[#355551] text-[11px] font-medium cursor-pointer"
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

      {/* Batch Selection Toolbar */}
      {selectMode && !confirmBatchDelete && items.length > 0 && (
        <div className="px-3.5 py-2 bg-[#F1FBF7] border-b border-[#B9EBDC] flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={toggleSelectAll}
            className="text-[11px] font-medium text-[#078463] hover:underline cursor-pointer"
          >
            {allSelected ? '取消全选' : '全选'}
          </button>
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-[#657E7C] tabular-nums">已选 {selectedCount}</span>
            <button
              type="button"
              disabled={selectedCount === 0}
              onClick={() => setConfirmBatchDelete(true)}
              className="px-2 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-medium cursor-pointer transition-colors disabled:bg-[#E5BFC4] disabled:cursor-not-allowed"
            >
              删除
            </button>
          </div>
        </div>
      )}

      {/* Batch Delete Confirmation Banner */}
      {selectMode && confirmBatchDelete && items.length > 0 && (
        <div className="px-3.5 py-2.5 bg-rose-50 border-b border-rose-200/80 space-y-2 shrink-0">
          <p className="text-[11.5px] font-medium text-rose-800 leading-snug">
            确认删除所选 {selectedCount} 条本地历史？删除后无法恢复。
            {selectedIncludesActive && '其中包含当前打开的项目，删除后工作区会同时清空。'}
          </p>
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setConfirmBatchDelete(false)}
              className="px-2 py-1 rounded-md border border-rose-200 bg-white hover:bg-rose-100/60 text-[#355551] text-[11px] font-medium cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              disabled={selectedCount === 0}
              onClick={handleConfirmBatchDelete}
              className="px-2 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-medium cursor-pointer disabled:bg-[#E5BFC4] disabled:cursor-not-allowed"
            >
              确认删除
            </button>
          </div>
        </div>
      )}

      {/* Scrollable Project List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {/* Active Unsaved Draft / In-Progress Indicator */}
        {hasUnsavedDraft && sourceImage && (
          <div className="p-2.5 rounded-2xl border border-[#92DFC4] bg-gradient-to-br from-emerald-50 to-white shadow-[0_10px_24px_-20px_rgba(8,132,99,0.45)]">
            <div className="flex items-center gap-2.5">
              <div className="w-11 h-11 rounded-lg overflow-hidden bg-white border border-[#A9E7D0] shrink-0">
                <img
                  src={sourceImage.dataUri}
                  alt={sourceImage.name}
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-[12px] font-semibold text-[#142B2B] truncate">
                    {mode === 'many-to-one' && sourceImages.length > 1
                      ? `${sourceImage.name} 等 ${sourceImages.length} 张`
                      : sourceImage.name}
                  </span>
                  <span
                    className={`text-[9.5px] px-1.5 py-0.5 rounded font-medium shrink-0 ${
                      mode === 'many-to-one'
                        ? 'bg-emerald-100/80 text-[#078463]'
                        : 'bg-white/90 border border-[#A9E7D0] text-[#3F605C]'
                    }`}
                  >
                    {mode === 'many-to-one' ? '多图' : '单图'}
                  </span>
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[#078463] font-medium">
                  {isGenerating ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                      <span className="truncate">{progressText || '正在生成'}</span>
                    </>
                  ) : (
                    <>
                      <span className="w-1.5 h-1.5 rounded-full bg-[#078463] shrink-0" />
                      <span>当前草稿 · 待翻译</span>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {items.length === 0 && !hasUnsavedDraft ? (
          <div className="mt-2 rounded-2xl border border-dashed border-[#B8E8D7] bg-gradient-to-b from-emerald-50/70 via-white to-white px-4 py-11 text-center flex flex-col items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-emerald-50 to-white border border-emerald-100 flex items-center justify-center text-[#078463] shadow-[0_10px_22px_-16px_rgba(8,132,99,0.42)]">
              <FolderOpen className="w-5 h-5" />
            </div>
            <div>
              <div className="text-[13px] font-semibold text-[#284C48]">
                暂无项目历史
              </div>
              <p className="text-[11.5px] text-[#708985] mt-1.5 leading-relaxed text-pretty">
                在工作区上传并完成翻译后，项目会自动保存至此
              </p>
            </div>
          </div>
        ) : (
          items.map((task) => {
            const isActive = activeTaskId === task.id;
            const isConfirmingDelete = confirmDeleteId === task.id;
            const isSelected = selectMode && selectedIds.has(task.id);
            const resultCount = task.results?.length || 0;
            const successCount = (task.results || []).filter(
              (r) => !r.status || r.status === 'success'
            ).length;
            const incompleteCount = Math.max(0, resultCount - successCount);

            return (
              <div
                key={task.id}
                onClick={() => {
                  if (isGenerating) return;
                  if (selectMode) {
                    if (!confirmBatchDelete) toggleSelected(task.id);
                    return;
                  }
                  if (isConfirmingDelete) return;
                  onSelectTask(task);
                }}
                role={selectMode ? 'checkbox' : 'button'}
                aria-checked={selectMode ? isSelected : undefined}
                aria-label={selectMode ? `${isSelected ? '取消选择' : '选择'}项目：${task.sourceName}` : undefined}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' && e.key !== ' ') return;
                  if (isGenerating) return;
                  if (selectMode) {
                    e.preventDefault();
                    if (!confirmBatchDelete) toggleSelected(task.id);
                    return;
                  }
                  if (isConfirmingDelete) return;
                  e.preventDefault();
                  onSelectTask(task);
                }}
                title={
                  isGenerating
                    ? '当前有翻译任务进行中，请等待完成后切换'
                    : selectMode
                      ? isSelected
                        ? '点击取消选择'
                        : '点击选择该项目'
                      : `打开项目：${task.sourceName}`
                }
                className={`group relative p-2.5 rounded-xl border transition-all ${
                  selectMode
                    ? confirmBatchDelete
                      ? 'cursor-default'
                      : 'cursor-pointer'
                    : isGenerating
                      ? 'cursor-not-allowed opacity-75'
                      : 'cursor-pointer'
                } ${
                  isSelected
                    ? 'border-[#4ACBA4] bg-[#ECFCF5] shadow-[0_10px_24px_-20px_rgba(8,132,99,0.45)]'
                    : isActive
                      ? 'border-[#88DFC3] bg-gradient-to-br from-[#ECFCF5] to-white shadow-[0_10px_24px_-20px_rgba(8,132,99,0.45)]'
                      : 'border-[#E3F0EC] bg-[#F9FCFB] hover:bg-white hover:border-[#B9DED4] hover:shadow-[0_8px_20px_-18px_rgba(8,132,99,0.35)]'
                }`}
              >
                {/* Active left indicator bar */}
                {isActive && (
                  <span
                    className="absolute left-0 top-3 bottom-3 w-[3px] rounded-r-full bg-gradient-to-b from-emerald-400 to-emerald-500"
                    aria-hidden="true"
                  />
                )}

                <div className="flex items-start gap-2.5">
                  <div
                    className={`w-11 h-11 rounded-lg overflow-hidden bg-white border shrink-0 ${
                      isActive ? 'border-[#A9E7D0]' : 'border-[#DFECEA]'
                    }`}
                  >
                    {task.sourceThumb ? (
                      <img
                        src={task.sourceThumb}
                        alt={task.sourceName}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full bg-[#F1F6F5]" />
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`text-[12.5px] font-semibold truncate leading-snug ${
                            isActive ? 'text-[#078463]' : 'text-[#142B2B]'
                          }`}
                        >
                          {task.sourceName}
                        </span>
                        <span
                          className={`text-[9.5px] px-1.5 py-0.5 rounded font-medium shrink-0 ${
                            task.mode === 'many-to-one' || (task.sourceImages && task.sourceImages.length > 1)
                              ? 'bg-emerald-50 text-[#078463]'
                              : 'bg-[#E8F2F0] text-[#3F605C]'
                          }`}
                        >
                          {task.mode === 'many-to-one' || (task.sourceImages && task.sourceImages.length > 1)
                            ? '多图'
                            : '单图'}
                        </span>
                      </div>

                      {selectMode ? (
                        <span
                          aria-hidden="true"
                          className={`mt-0.5 w-4 h-4 rounded-[5px] border flex items-center justify-center shrink-0 transition-colors ${
                            isSelected
                              ? 'bg-[#078463] border-[#078463] text-white'
                              : 'bg-white border-[#A9CDD2] text-transparent'
                          }`}
                        >
                          <Check className="w-3 h-3" strokeWidth={3} />
                        </span>
                      ) : (
                        !isConfirmingDelete && (
                          <button
                            type="button"
                            disabled={isGenerating}
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmClearAll(false);
                              setConfirmDeleteId(task.id);
                            }}
                            title="删除项目"
                            className="p-1 -mr-1 -mt-0.5 rounded-md text-[#8DA7A4] hover:text-rose-600 hover:bg-rose-50 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer shrink-0 disabled:hidden"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )
                      )}
                    </div>

                    {/* Language Chips */}
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {task.languages.slice(0, 3).map((lang) => (
                        <span
                          key={lang.code}
                          className={`text-[10px] px-1.5 py-0.5 rounded border leading-4 ${
                            isActive
                              ? 'bg-white/90 border-[#A9E7D0] text-[#078463]'
                              : 'bg-white border-[#DFECEA] text-[#3F605C]'
                          }`}
                        >
                          {lang.name.replace('（简体）', '')}
                        </span>
                      ))}
                      {task.languages.length > 3 && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#E8F2F0] text-[#657E7C] leading-4 font-mono tabular-nums">
                          +{task.languages.length - 3}
                        </span>
                      )}
                    </div>

                    {/* Metadata Row */}
                    <div className="mt-1.5 flex items-center justify-between gap-1 text-[10.5px] text-[#657E7C] font-mono tabular-nums">
                      {isActive && isGenerating ? (
                        <span className="inline-flex items-center gap-1 text-[#078463] font-sans font-medium truncate">
                          <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                          {progressText || '正在生成'}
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
                          <span>{resultCount}张</span>
                        )}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Inline Delete Confirmation */}
                {!selectMode && isConfirmingDelete && (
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
                        className="px-2 py-0.5 rounded text-[11px] border border-[#DFECEA] bg-white hover:bg-[#F1F6F5] text-[#3F605C] cursor-pointer"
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
        className="px-4 py-3 border-t border-[#E2EFEC] bg-gradient-to-b from-[#F8FCFA] to-[#F1FBF6] space-y-1.5 text-[11px] text-[#657E7C] shrink-0"
        title={
          storageEstimate?.supported
            ? `浏览器配额：${formatStorageBytes(storageEstimate.quotaBytes)}｜已用：${formatStorageBytes(storageEstimate.usageBytes)}｜剩余：${formatStorageBytes(storageEstimate.availableBytes)}`
            : '仅保存于当前浏览器本地'
        }
      >
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-3.5 h-3.5 text-[#078463] shrink-0" />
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
                    : 'text-[#3F605C]'
                }
              >
                已用 {formatStorageBytes(storageEstimate.usageBytes)}
              </span>
              <span className="text-[#657E7C]">
                剩余 {formatStorageBytes(storageEstimate.availableBytes)}
              </span>
            </div>
            <div className="h-1 w-full rounded-full bg-[#DFECEA] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  storageEstimate.availableBytes < 120 * 1024 * 1024 ||
                  storageEstimate.usageRatio >= 0.85
                    ? 'bg-amber-500'
                    : 'bg-gradient-to-r from-emerald-400 to-emerald-500'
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
