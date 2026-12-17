import React, { useEffect, useState } from 'react';
import { X, Trash2, Clock, FolderOpen, ArrowUpRight, Check } from 'lucide-react';
import type { HistoryTask } from '../types';

interface HistoryDrawerProps {
  open: boolean;
  items: HistoryTask[];
  isGenerating: boolean;
  onClose: () => void;
  onRestoreTask: (task: HistoryTask) => void;
  onDeleteTask: (id: string) => void;
  onDeleteTasks: (ids: string[]) => void | Promise<void>;
  onClearAll: () => void;
}

export const HistoryDrawer: React.FC<HistoryDrawerProps> = ({
  open,
  items,
  isGenerating,
  onClose,
  onRestoreTask,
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
    if (!open) {
      setConfirmClearAll(false);
      setConfirmDeleteId(null);
      setSelectMode(false);
      setSelectedIds(new Set());
      setConfirmBatchDelete(false);
    }
  }, [open]);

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

  const toggleSelectAll = () => {
    setSelectedIds(allSelected ? new Set() : new Set(items.map((item) => item.id)));
  };

  const handleConfirmBatchDelete = () => {
    const ids = items.filter((item) => selectedIds.has(item.id)).map((item) => item.id);
    if (ids.length === 0) return;
    onDeleteTasks(ids);
    exitSelectMode();
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#142B2B]/35 backdrop-blur-[2px] flex justify-start"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm bg-white h-full shadow-2xl flex flex-col border-r border-[#DFECEA]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-[#E8F2F0] flex items-center justify-between">
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold text-[#142B2B] whitespace-nowrap">
              任务历史 ({items.length})
            </h3>
            <p className="text-[11.5px] text-[#657E7C]">
              仅保存在当前浏览器本地（不存服务器），他人不可见
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {selectMode ? (
              <button
                type="button"
                onClick={exitSelectMode}
                className="px-2.5 py-1 rounded-md text-[12px] text-[#3F605C] hover:bg-emerald-50 font-medium cursor-pointer"
              >
                取消
              </button>
            ) : (
              items.length > 0 &&
              !confirmClearAll && (
                <>
                  <button
                    type="button"
                    disabled={isGenerating}
                    onClick={enterSelectMode}
                    title={isGenerating ? '当前有翻译任务进行中，请等待完成后操作' : '选择多个项目批量删除'}
                    className="px-2.5 py-1 rounded-md text-[12px] text-[#3F605C] hover:bg-emerald-50 font-medium cursor-pointer disabled:text-[#B1CBC5] disabled:hover:bg-transparent disabled:cursor-not-allowed"
                  >
                    批量
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDeleteId(null);
                      setConfirmClearAll(true);
                    }}
                    className="px-2.5 py-1 rounded-md text-[12px] text-rose-600 hover:bg-rose-50 font-medium cursor-pointer"
                  >
                    清空
                  </button>
                </>
              )
            )}
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-lg hover:bg-[#F1F6F5] flex items-center justify-center text-[#657E7C] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {confirmClearAll && items.length > 0 && (
          <div className="px-5 py-2.5 bg-rose-50 border-b border-rose-200 flex items-center justify-between gap-2 text-[12px] text-rose-800">
            <span className="font-medium">确认清空全部 {items.length} 条本地历史记录？清空后无法恢复。</span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmClearAll(false)}
                className="px-2.5 py-1 rounded-md border border-rose-200 bg-white hover:bg-rose-100/60 text-[#355551] font-medium cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  onClearAll();
                  setConfirmClearAll(false);
                }}
                className="px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white font-medium cursor-pointer"
              >
                确认清空
              </button>
            </div>
          </div>
        )}

        {selectMode && !confirmBatchDelete && items.length > 0 && (
          <div className="px-5 py-2 bg-[#F1FBF7] border-b border-[#B9EBDC] flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleSelectAll}
              className="text-[12px] font-medium text-[#078463] hover:underline cursor-pointer"
            >
              {allSelected ? '取消全选' : '全选'}
            </button>
            <div className="flex items-center gap-2">
              <span className="text-[12px] text-[#657E7C] tabular-nums">
                已选 {selectedCount}
              </span>
              <button
                type="button"
                disabled={selectedCount === 0}
                onClick={() => setConfirmBatchDelete(true)}
                className="px-3 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[12px] font-medium cursor-pointer transition-colors disabled:bg-[#E5BFC4] disabled:cursor-not-allowed"
              >
                删除
              </button>
            </div>
          </div>
        )}

        {selectMode && confirmBatchDelete && items.length > 0 && (
          <div className="px-5 py-2.5 bg-rose-50 border-b border-rose-200 flex items-center justify-between gap-2 text-[12px] text-rose-800">
            <span className="font-medium">
              确认删除所选 {selectedCount} 条本地历史记录？删除后无法恢复。
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmBatchDelete(false)}
                className="px-2.5 py-1 rounded-md border border-rose-200 bg-white hover:bg-rose-100/60 text-[#355551] font-medium cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                disabled={selectedCount === 0}
                onClick={handleConfirmBatchDelete}
                className="px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white font-medium cursor-pointer disabled:bg-[#E5BFC4] disabled:cursor-not-allowed"
              >
                确认删除
              </button>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {items.length === 0 ? (
            <div className="py-16 text-center flex flex-col items-center gap-2 text-[#8DA7A4]">
              <FolderOpen className="w-9 h-9 text-[#C4DBD5]" />
              <div className="text-[13px] font-medium text-[#657E7C]">
                暂无历史记录
              </div>
            </div>
          ) : (
            items.map((task) => {
              const isSelected = selectMode && selectedIds.has(task.id);
              return (
              <div
                key={task.id}
                onClick={() => {
                  if (selectMode && !confirmBatchDelete) toggleSelected(task.id);
                }}
                role={selectMode ? 'checkbox' : undefined}
                aria-checked={selectMode ? isSelected : undefined}
                aria-label={selectMode ? `${isSelected ? '取消选择' : '选择'}项目：${task.sourceName}` : undefined}
                tabIndex={selectMode ? 0 : undefined}
                onKeyDown={(e) => {
                  if (!selectMode) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (!confirmBatchDelete) toggleSelected(task.id);
                  }
                }}
                className={`p-3 rounded-xl border transition-colors ${
                  isSelected
                    ? 'border-[#4ACBA4] bg-[#ECFCF5]'
                    : 'border-[#DFECEA] bg-[#F8FBFA]'
                } ${
                  selectMode
                    ? confirmBatchDelete
                      ? 'cursor-default'
                      : 'cursor-pointer'
                    : 'hover:border-[#078463]'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="w-14 h-14 rounded-lg overflow-hidden bg-white border border-[#DFECEA] shrink-0">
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
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[13px] font-semibold text-[#142B2B] truncate">
                          {task.sourceName}
                        </span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-medium shrink-0 ${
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
                      ) : confirmDeleteId === task.id ? (
                        <div className="flex items-center gap-1 shrink-0">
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
                            确认删除
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmClearAll(false);
                            setConfirmDeleteId(task.id);
                          }}
                          title="删除"
                          className="text-[#8DA7A4] hover:text-rose-600 p-1 rounded cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="mt-1 flex flex-wrap gap-1">
                      {task.languages.slice(0, 5).map((lang) => (
                        <span
                          key={lang.code}
                          className="text-[10.5px] px-1.5 py-0.5 rounded bg-white border border-[#DFECEA] text-[#355551]"
                        >
                          {lang.name.replace('（简体）', '')}
                        </span>
                      ))}
                      {task.languages.length > 5 && (
                        <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-[#E8F2F0] text-[#657E7C]">
                          +{task.languages.length - 5}
                        </span>
                      )}
                    </div>

                    <div className="mt-2 flex items-center justify-between text-[11px] text-[#657E7C]">
                      <span className="inline-flex items-center gap-1 font-mono">
                        <Clock className="w-3 h-3" />
                        {new Date(task.createdAt).toLocaleString('zh-CN', {
                          month: '2-digit',
                          day: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                        {(() => {
                          const total = task.results?.length || 0;
                          const ok = (task.results || []).filter(
                            (r) => !r.status || r.status === 'success'
                          ).length;
                          const unfinished = Math.max(0, total - ok);
                          return unfinished > 0 ? (
                            <span className="text-rose-600">
                              · {ok}/{total} ({unfinished}未完成)
                            </span>
                          ) : null;
                        })()}
                      </span>

                      {!selectMode && (
                        <button
                          type="button"
                          onClick={() => {
                            onRestoreTask(task);
                            onClose();
                          }}
                          className="inline-flex items-center gap-0.5 text-[#078463] hover:underline font-semibold cursor-pointer"
                        >
                          打开
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
