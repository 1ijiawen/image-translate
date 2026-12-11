import React, { useRef, useState, useCallback, useEffect } from 'react';
import {
  MoveHorizontal,
  ZoomIn,
  ZoomOut,
  RotateCcw,
} from 'lucide-react';

interface CompareSliderProps {
  originalSrc: string;
  translatedSrc: string;
  originalLabel?: string;
  translatedLabel?: string;
  className?: string;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;

export const CompareSlider: React.FC<CompareSliderProps> = ({
  originalSrc,
  translatedSrc,
  originalLabel = '原图',
  translatedLabel = '译图',
  className = '',
}) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  const [viewMode, setViewMode] = useState<'split' | 'translated' | 'original'>('split');
  const [percent, setPercent] = useState(50);
  const [draggingDivider, setDraggingDivider] = useState(false);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [panning, setPanning] = useState(false);
  const panOriginRef = useRef({ clientX: 0, clientY: 0, x: 0, y: 0 });

  // Reset zoom/pan when image changes
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setPercent(50);
    setViewMode('split');
  }, [originalSrc, translatedSrc]);

  const applyZoom = useCallback((nextZoom: number) => {
    const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(nextZoom.toFixed(2))));
    setZoom(clamped);
    if (clamped <= 1) {
      setPan({ x: 0, y: 0 });
    }
  }, []);

  const updateDividerFromClientX = useCallback((clientX: number) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = ((clientX - rect.left) / rect.width) * 100;
    setPercent(Math.max(1, Math.min(99, ratio)));
  }, []);

  const handleDividerPointerDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingDivider(true);
    updateDividerFromClientX(e.clientX);
  };

  const handleDividerPointerMove = (e: React.PointerEvent) => {
    if (!draggingDivider) return;
    e.stopPropagation();
    updateDividerFromClientX(e.clientX);
  };

  const handleDividerPointerUp = (e: React.PointerEvent) => {
    e.stopPropagation();
    setDraggingDivider(false);
  };

  const handleViewportPointerDown = (e: React.PointerEvent) => {
    if (draggingDivider) return;
    if (zoom > 1) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setPanning(true);
      panOriginRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        x: pan.x,
        y: pan.y,
      };
    } else if (viewMode === 'split') {
      // At 100% zoom, clicking anywhere on stage also conveniently repositions the split line
      updateDividerFromClientX(e.clientX);
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraggingDivider(true);
    }
  };

  const handleViewportPointerMove = (e: React.PointerEvent) => {
    if (draggingDivider) {
      updateDividerFromClientX(e.clientX);
      return;
    }
    if (!panning) return;
    const dx = e.clientX - panOriginRef.current.clientX;
    const dy = e.clientY - panOriginRef.current.clientY;
    setPan({
      x: panOriginRef.current.x + dx,
      y: panOriginRef.current.y + dy,
    });
  };

  const handleViewportPointerUp = () => {
    setDraggingDivider(false);
    setPanning(false);
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.25 : -0.25;
    applyZoom(zoom + delta);
  };

  const handleDoubleClick = () => {
    if (zoom > 1) {
      applyZoom(1);
    } else {
      applyZoom(2);
    }
  };

  return (
    <div className={`relative flex flex-col overflow-hidden rounded-xl checker-bg border border-[#E5E5E0] ${className}`}>
      {/* Zoomable Interactive Viewport */}
      <div
        ref={viewportRef}
        onPointerDown={handleViewportPointerDown}
        onPointerMove={handleViewportPointerMove}
        onPointerUp={handleViewportPointerUp}
        onPointerCancel={handleViewportPointerUp}
        onWheel={handleWheel}
        onDoubleClick={handleDoubleClick}
        className={`relative flex-1 overflow-hidden flex items-center justify-center select-none ${
          zoom > 1
            ? panning
              ? 'cursor-grabbing'
              : 'cursor-grab'
            : viewMode === 'split'
            ? 'cursor-ew-resize'
            : 'cursor-zoom-in'
        }`}
      >
        {/* Transformed Image Stage */}
        <div
          ref={stageRef}
          className="relative w-full h-full flex items-center justify-center"
          style={{
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
            transformOrigin: 'center center',
            transition: panning || draggingDivider ? 'none' : 'transform 0.14s ease-out',
          }}
        >
          {/* Translated Layer */}
          {viewMode !== 'original' && (
            <img
              src={translatedSrc}
              alt={translatedLabel}
              draggable={false}
              className="max-w-full max-h-full w-full h-full object-contain block pointer-events-none"
            />
          )}

          {/* Original Layer */}
          {viewMode === 'original' ? (
            <img
              src={originalSrc}
              alt={originalLabel}
              draggable={false}
              className="max-w-full max-h-full w-full h-full object-contain block pointer-events-none"
            />
          ) : viewMode === 'split' ? (
            <div
              className="absolute inset-0 overflow-hidden pointer-events-none"
              style={{ clipPath: `inset(0 ${100 - percent}% 0 0)` }}
            >
              <img
                src={originalSrc}
                alt={originalLabel}
                draggable={false}
                className="max-w-full max-h-full w-full h-full object-contain block"
              />
            </div>
          ) : null}

          {/* Dedicated Draggable Split Handle (always interactive even when zoomed!) */}
          {viewMode === 'split' && (
            <div
              onPointerDown={handleDividerPointerDown}
              onPointerMove={handleDividerPointerMove}
              onPointerUp={handleDividerPointerUp}
              onPointerCancel={handleDividerPointerUp}
              onDoubleClick={(e) => e.stopPropagation()}
              style={{ left: `${percent}%` }}
              className="absolute top-0 bottom-0 -translate-x-1/2 w-8 flex items-center justify-center cursor-ew-resize z-20"
            >
              <div className="w-0.5 h-full bg-white shadow-[0_0_8px_rgba(0,0,0,0.5)]" />
              <div
                style={{ transform: `scale(${1 / zoom})` }}
                className="absolute w-8 h-8 rounded-full bg-white shadow-md border border-[#E5E5E0] flex items-center justify-center text-[#18181B]"
              >
                <MoveHorizontal className="w-4 h-4" />
              </div>
            </div>
          )}
        </div>

        {/* Corner Labels */}
        {viewMode !== 'translated' && (
          <div className="pointer-events-none absolute top-3 left-3 px-2 py-0.5 rounded bg-[#18181B]/75 text-white text-[11px] font-medium z-10">
            {originalLabel}
          </div>
        )}
        {viewMode !== 'original' && (
          <div className="pointer-events-none absolute top-3 right-3 px-2 py-0.5 rounded bg-[#0F766E]/90 text-white text-[11px] font-medium z-10">
            {translatedLabel}
          </div>
        )}

        {/* Bottom Floating Control Pill (View Mode + Zoom) */}
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-white/95 backdrop-blur-xs shadow-lg border border-[#E5E5E0] text-[12px]"
        >
          {/* Mode Switch */}
          <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F4F4F2]">
            {(
              [
                { id: 'split' as const, label: '对比' },
                { id: 'translated' as const, label: '译图' },
                { id: 'original' as const, label: '原图' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setViewMode(m.id)}
                className={`px-2 py-0.5 rounded-md font-medium transition-colors cursor-pointer ${
                  viewMode === m.id
                    ? 'bg-white text-[#18181B] shadow-2xs'
                    : 'text-[#71717A] hover:text-[#18181B]'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="w-px h-4 bg-[#E5E5E0]" />

          {/* Zoom Controls */}
          <div className="flex items-center gap-1">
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
              title="点击切换 100% / 200%"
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
                title="重置缩放"
                className="w-6 h-6 rounded-md hover:bg-[#F4F4F2] flex items-center justify-center text-[#71717A] hover:text-[#18181B] cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            )}
          </div>

          <span className="hidden md:inline text-[11px] text-[#A1A1AA] pl-1 border-l border-[#EFEFEC]">
            滚轮缩放 · 放大后可拖拽平移
          </span>
        </div>
      </div>
    </div>
  );
};
