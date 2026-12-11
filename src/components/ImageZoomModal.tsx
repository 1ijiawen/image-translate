import React, { useState, useRef, useEffect, useCallback } from 'react';
import { X, ZoomIn, ZoomOut, RotateCcw } from 'lucide-react';

interface ImageZoomModalProps {
  open: boolean;
  src: string;
  title: string;
  subtitle?: string;
  onClose: () => void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;

export const ImageZoomModal: React.FC<ImageZoomModalProps> = ({
  open,
  src,
  title,
  subtitle,
  onClose,
}) => {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [panning, setPanning] = useState(false);
  const panOriginRef = useRef({ clientX: 0, clientY: 0, x: 0, y: 0 });

  useEffect(() => {
    if (!open) return;
    setZoom(1);
    setPan({ x: 0, y: 0 });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, src, onClose]);

  const applyZoom = useCallback((nextZoom: number) => {
    const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(nextZoom.toFixed(2))));
    setZoom(clamped);
    if (clamped <= 1) setPan({ x: 0, y: 0 });
  }, []);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl w-[94vw] max-w-6xl h-[90vh] flex flex-col overflow-hidden border border-[#E5E5E0]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3 border-b border-[#EFEFEC] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-[13.5px] font-semibold text-[#18181B] truncate">
              {title}
            </span>
            {subtitle && (
              <span className="text-[12px] font-mono text-[#71717A] shrink-0">
                {subtitle}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg hover:bg-[#F4F4F2] flex items-center justify-center text-[#71717A] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Zoom & Pan Canvas */}
        <div
          onWheel={(e) => {
            e.preventDefault();
            applyZoom(zoom + (e.deltaY < 0 ? 0.25 : -0.25));
          }}
          onDoubleClick={() => applyZoom(zoom > 1 ? 1 : 2)}
          onPointerDown={(e) => {
            if (zoom <= 1) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setPanning(true);
            panOriginRef.current = {
              clientX: e.clientX,
              clientY: e.clientY,
              x: pan.x,
              y: pan.y,
            };
          }}
          onPointerMove={(e) => {
            if (!panning) return;
            setPan({
              x: panOriginRef.current.x + (e.clientX - panOriginRef.current.clientX),
              y: panOriginRef.current.y + (e.clientY - panOriginRef.current.clientY),
            });
          }}
          onPointerUp={() => setPanning(false)}
          onPointerCancel={() => setPanning(false)}
          className={`relative flex-1 overflow-hidden checker-bg flex items-center justify-center select-none ${
            zoom > 1
              ? panning
                ? 'cursor-grabbing'
                : 'cursor-grab'
              : 'cursor-zoom-in'
          }`}
        >
          <img
            src={src}
            alt={title}
            draggable={false}
            style={{
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
              transformOrigin: 'center center',
              transition: panning ? 'none' : 'transform 0.14s ease-out',
            }}
            className="max-w-full max-h-full object-contain pointer-events-none p-4"
          />

          {/* Floating Zoom Bar */}
          <div
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/95 shadow-lg border border-[#E5E5E0] text-[12px]"
          >
            <button
              type="button"
              disabled={zoom <= MIN_ZOOM}
              onClick={() => applyZoom(zoom - 0.5)}
              title="缩小"
              className="w-6 h-6 rounded-md hover:bg-[#F4F4F2] disabled:opacity-35 flex items-center justify-center text-[#27272A] cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => applyZoom(zoom === 1 ? 2 : 1)}
              className="min-w-[46px] px-1.5 py-0.5 rounded-md hover:bg-[#F4F4F2] font-mono text-[11.5px] font-semibold text-[#18181B] text-center cursor-pointer"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              disabled={zoom >= MAX_ZOOM}
              onClick={() => applyZoom(zoom + 0.5)}
              title="放大"
              className="w-6 h-6 rounded-md hover:bg-[#F4F4F2] disabled:opacity-35 flex items-center justify-center text-[#27272A] cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            {zoom > 1 && (
              <button
                type="button"
                onClick={() => applyZoom(1)}
                title="重置"
                className="w-6 h-6 rounded-md hover:bg-[#F4F4F2] flex items-center justify-center text-[#71717A] hover:text-[#18181B] cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            )}
            <span className="hidden sm:inline text-[11px] text-[#A1A1AA] pl-1.5 border-l border-[#EFEFEC]">
              双击或滚轮缩放 · 放大后可拖拽平移
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
