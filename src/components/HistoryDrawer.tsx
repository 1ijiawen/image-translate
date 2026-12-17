import React, { useEffect, useState } from 'react';
import { X, Trash2, Clock, FolderOpen, ArrowUpRight } from 'lucide-react';
import type { HistoryTask } from '../types';

interface HistoryDrawerProps {
  open: boolean;
  items: HistoryTask[];
  onClose: () => void;
  onRestoreTask: (task: HistoryTask) => void;
  onDeleteTask: (id: string) => void;
  onClearAll: () => void;
}

export const HistoryDrawer: React.FC<HistoryDrawerProps> = ({
  open,
  items,
  onClose,
  onRestoreTask,
  onDeleteTask,
  onClearAll,
}) => {
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setConfirmClearAll(false);
      setConfirmDeleteId(null);
    }
  }, [open]);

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
          <div>
            <h3 className="text-[15px] font-semibold text-[#142B2B]">
              任务历史 ({items.length})
            </h3>
            <p className="text-[11.5px] text-[#657E7C]">
              仅保存在当前浏览器本地（不存服务器），他人不可见
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {items.length > 0 && !confirmClearAll && (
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

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {items.length === 0 ? (
            <div className="py-16 text-center flex flex-col items-center gap-2 text-[#8DA7A4]">
              <FolderOpen className="w-9 h-9 text-[#C4DBD5]" />
              <div className="text-[13px] font-medium text-[#657E7C]">
                暂无历史记录
              </div>
            </div>
          ) : (
            items.map((task) => (
              <div
                key={task.id}
                className="p-3 rounded-xl border border-[#DFECEA] hover:border-[#078463] bg-[#F8FBFA] transition-colors"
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
                      {confirmDeleteId === task.id ? (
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
                        · {task.resolution}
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
                    </div>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
