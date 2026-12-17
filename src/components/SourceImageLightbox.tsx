import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import type { UploadedImage } from '../types';

interface SourceImageLightboxProps {
  image: UploadedImage | null;
  images: UploadedImage[];
  onSelectImage: (image: UploadedImage) => void;
  onClose: () => void;
}

function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const SourceImageLightbox: React.FC<SourceImageLightboxProps> = ({
  image,
  images,
  onSelectImage,
  onClose,
}) => {
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [panning, setPanning] = useState(false);
  const panStartRef = useRef({ x: 0, y: 0, ox: 0, oy: 0 });

  useEffect(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
    setPanning(false);
  }, [image?.id]);

  useEffect(() => {
    if (!image) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (images.length > 1) {
        const idx = images.findIndex((item) => item.id === image.id);
        if (idx >= 0 && e.key === 'ArrowLeft') {
          onSelectImage(images[(idx - 1 + images.length) % images.length]);
        } else if (idx >= 0 && e.key === 'ArrowRight') {
          onSelectImage(images[(idx + 1) % images.length]);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [image, images, onSelectImage, onClose]);

  if (!image) return null;

  const applyScale = (next: number) => {
    const clamped = Math.min(5, Math.max(1, Number(next.toFixed(2))));
    setScale(clamped);
    if (clamped <= 1) {
      setOffset({ x: 0, y: 0 });
    }
  };

  const currentIdx = images.findIndex((item) => item.id === image.id);
  const sizeLabel = formatFileSize(image.sizeBytes);

  return (
    <div
      className="fixed inset-0 z-50 bg-[#142B2B]/75 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="studio-modal-enter bg-white rounded-2xl shadow-2xl w-[94vw] max-w-5xl h-[88vh] flex flex-col overflow-hidden border border-[#DCEBE7]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3 border-b border-[#E8F2F0] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-[13.5px] font-semibold text-[#142B2B] shrink-0">
              原图详情
            </span>
            <span
              title={image.name}
              className="text-[12.5px] font-medium text-[#355551] truncate max-w-[240px]"
            >
              {image.name}
            </span>
            <span className="text-[11.5px] font-mono tabular-nums text-[#657E7C] shrink-0">
              {image.width}×{image.height}
              {sizeLabel ? ` · ${sizeLabel}` : ''}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {images.length > 1 && currentIdx >= 0 && (
              <div className="inline-flex items-center rounded-lg border border-[#DFECEA] bg-[#F8FBFA] p-0.5">
                <button
                  type="button"
                  onClick={() =>
                    onSelectImage(images[(currentIdx - 1 + images.length) % images.length])
                  }
                  title="上一张 (←)"
                  className="w-7 h-7 rounded-md hover:bg-[#E8F2F0] text-[#355551] flex items-center justify-center cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="px-2 text-[11.5px] font-mono tabular-nums text-[#3F605C]">
                  {currentIdx + 1}/{images.length}
                </span>
                <button
                  type="button"
                  onClick={() => onSelectImage(images[(currentIdx + 1) % images.length])}
                  title="下一张 (→)"
                  className="w-7 h-7 rounded-md hover:bg-[#E8F2F0] text-[#355551] flex items-center justify-center cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}

            <span className="hidden md:inline text-[11px] text-[#8DA7A4]">
              滚轮缩放{scale > 1 ? ' · 拖拽平移' : ''}
            </span>

            <div className="inline-flex items-center rounded-lg border border-[#DFECEA] bg-[#F8FBFA] p-0.5">
              <button
                type="button"
                disabled={scale <= 1}
                onClick={() => applyScale(scale - 0.5)}
                title="缩小"
                className="w-7 h-7 rounded-md hover:bg-[#E8F2F0] text-[#355551] flex items-center justify-center cursor-pointer disabled:opacity-40"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => applyScale(1)}
                title="重置为 100%"
                className="px-2 text-[11.5px] font-mono tabular-nums text-[#142B2B] min-w-[46px] text-center hover:text-[#078463] cursor-pointer"
              >
                {Math.round(scale * 100)}%
              </button>
              <button
                type="button"
                disabled={scale >= 5}
                onClick={() => applyScale(scale + 0.5)}
                title="放大"
                className="w-7 h-7 rounded-md hover:bg-[#E8F2F0] text-[#355551] flex items-center justify-center cursor-pointer disabled:opacity-40"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              {scale > 1 && (
                <button
                  type="button"
                  onClick={() => applyScale(1)}
                  title="恢复原比例"
                  className="w-7 h-7 rounded-md hover:bg-[#E8F2F0] text-[#657E7C] hover:text-[#142B2B] flex items-center justify-center cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              title="关闭 (ESC)"
              className="w-8 h-8 rounded-lg hover:bg-[#F1F6F5] flex items-center justify-center text-[#657E7C] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Zoomable & Pannable Image Viewport */}
        <div
          onWheel={(e) => {
            e.preventDefault();
            const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
            applyScale(scale * factor);
          }}
          onDoubleClick={() => applyScale(scale > 1 ? 1 : 2)}
          onPointerDown={(e) => {
            if (scale <= 1) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setPanning(true);
            panStartRef.current = {
              x: e.clientX,
              y: e.clientY,
              ox: offset.x,
              oy: offset.y,
            };
          }}
          onPointerMove={(e) => {
            if (!panning) return;
            setOffset({
              x: panStartRef.current.ox + (e.clientX - panStartRef.current.x),
              y: panStartRef.current.oy + (e.clientY - panStartRef.current.y),
            });
          }}
          onPointerUp={() => setPanning(false)}
          onPointerCancel={() => setPanning(false)}
          className={`relative flex-1 checker-bg flex items-center justify-center overflow-hidden p-5 select-none touch-none ${
            scale > 1 ? (panning ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-zoom-in'
          }`}
        >
          <img
            src={image.dataUri}
            alt={image.name}
            draggable={false}
            style={{
              transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
              transition: panning ? 'none' : 'transform 120ms ease-out',
            }}
            className="max-h-full max-w-full object-contain pointer-events-none"
          />
        </div>
      </div>
    </div>
  );
};
