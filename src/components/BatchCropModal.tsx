import React, {useEffect, useRef, useState} from 'react';
import {Check, Crop, Film, RotateCcw, Scissors, X} from 'lucide-react';
import type {AspectRatioOption, CropFitMode, SelectedVideoItem} from '../types';
import type {TranslationKeys} from '../i18n';
import {computeAspectGeometry, formatDuration} from '../utils/videoMeta';

interface BatchCropModalProps {
  open: boolean;
  onClose: () => void;
  t: TranslationKeys;
  items: SelectedVideoItem[];
  initialIndex?: number;
  aspectRatio: AspectRatioOption;
  onChangeAspectRatio: (ratio: AspectRatioOption) => void;
  cropMode: CropFitMode;
  onChangeCropMode: (mode: CropFitMode) => void;
  batchOffsetX: number;
  batchOffsetY: number;
  onUpdateItem: (id: string, patch: Partial<SelectedVideoItem>) => void;
  onApplyFocusToAll: (offsetX: number, offsetY: number) => void;
}

const RATIO_OPTIONS: {value: AspectRatioOption; label: string}[] = [
  {value: 'original', label: ''},
  {value: '16:9', label: '16:9'},
  {value: '9:16', label: '9:16'},
  {value: '1:1', label: '1:1'},
  {value: '4:5', label: '4:5'},
];

export const BatchCropModal: React.FC<BatchCropModalProps> = ({
  open,
  onClose,
  t,
  items,
  initialIndex = 0,
  aspectRatio,
  onChangeAspectRatio,
  cropMode,
  onChangeCropMode,
  batchOffsetX,
  batchOffsetY,
  onUpdateItem,
  onApplyFocusToAll,
}) => {
  const videoItems = items.filter(
    (it) => !it.file.type.startsWith('audio/') && !/\.(mp3|wav|m4a|ogg)$/i.test(it.file.name),
  );

  const [activeIdx, setActiveIdx] = useState(0);
  const frameRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  useEffect(() => {
    if (open) {
      setActiveIdx(Math.min(Math.max(0, initialIndex), Math.max(0, videoItems.length - 1)));
    }
  }, [open, initialIndex, videoItems.length]);

  if (!open || videoItems.length === 0) return null;

  const active = videoItems[Math.min(activeIdx, videoItems.length - 1)];
  const srcW = active.width || 1280;
  const srcH = active.height || 720;
  const duration = active.duration || 0;
  const offsetX = active.cropOffsetX ?? batchOffsetX;
  const offsetY = active.cropOffsetY ?? batchOffsetY;
  const trimStart = active.trimStart ?? 0;
  const trimEnd = active.trimEnd && active.trimEnd > trimStart ? active.trimEnd : duration;

  const geo = computeAspectGeometry(srcW, srcH, aspectRatio, cropMode, offsetX, offsetY);
  const leftPct = (geo.sx / srcW) * 100;
  const topPct = (geo.sy / srcH) * 100;
  const widthPct = (geo.sw / srcW) * 100;
  const heightPct = (geo.sh / srcH) * 100;

  const canDragCrop = aspectRatio !== 'original' && cropMode === 'fill' && (geo.sw < srcW - 2 || geo.sh < srcH - 2);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canDragCrop) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: offsetX,
      origY: offsetY,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const frame = frameRef.current;
    if (!drag || !frame) return;
    const rect = frame.getBoundingClientRect();
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const slackW = Math.max(1, rect.width * (1 - geo.sw / srcW));
    const slackH = Math.max(1, rect.height * (1 - geo.sh / srcH));

    const nextX = geo.sw < srcW - 2 ? Math.max(0, Math.min(1, drag.origX + dx / slackW)) : offsetX;
    const nextY = geo.sh < srcH - 2 ? Math.max(0, Math.min(1, drag.origY + dy / slackH)) : offsetY;
    onUpdateItem(active.id, {cropOffsetX: nextX, cropOffsetY: nextY});
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-md p-0 sm:p-4 animate-backdrop-in"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-3xl max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white/95 dark:bg-[#0E131E]/95 border border-slate-200/80 dark:border-white/[0.08] shadow-2xl overflow-hidden animate-modal-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Crop className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                {t.batchCropModalTitle}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {t.cropVideoCount.replace('{count}', String(videoItems.length))} · {active.file.name}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Batch video switcher thumbnails */}
          {videoItems.length > 1 && (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {videoItems.map((vid, idx) => {
                const selected = idx === Math.min(activeIdx, videoItems.length - 1);
                const hasTrim =
                  (vid.trimStart ?? 0) > 0.05 ||
                  (vid.trimEnd && vid.duration && vid.trimEnd < vid.duration - 0.15);
                return (
                  <button
                    key={vid.id}
                    type="button"
                    onClick={() => setActiveIdx(idx)}
                    className={`flex items-center gap-2 p-1.5 pr-3 rounded-xl border shrink-0 transition-colors cursor-pointer ${
                      selected
                        ? 'border-blue-600 dark:border-blue-500 bg-blue-50/70 dark:bg-blue-950/40'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="w-10 h-10 rounded-lg bg-slate-200 dark:bg-slate-800 overflow-hidden flex items-center justify-center shrink-0">
                      {vid.thumbUrl ? (
                        <img src={vid.thumbUrl} alt="" className="w-full h-full object-cover" />
                      ) : (
                        <Film className="w-4 h-4 text-slate-500" />
                      )}
                    </div>
                    <div className="text-left max-w-[120px]">
                      <div className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                        {vid.file.name}
                      </div>
                      <div className="text-[11px] font-mono-num text-slate-500">
                        {vid.width ? `${vid.width}×${vid.height}` : formatDuration(vid.duration)}
                        {hasTrim ? ' ✂' : ''}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Ratio + Fit Mode Controls */}
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="flex-1 grid grid-cols-5 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80">
              {RATIO_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChangeAspectRatio(opt.value)}
                  className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    aspectRatio === opt.value
                      ? 'bg-white dark:bg-[#131822] text-blue-600 dark:text-blue-400 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {opt.value === 'original' ? t.cropRatioOriginal : opt.label}
                </button>
              ))}
            </div>

            {aspectRatio !== 'original' && (
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 shrink-0">
                <button
                  type="button"
                  onClick={() => onChangeCropMode('fill')}
                  className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    cropMode === 'fill'
                      ? 'bg-white dark:bg-[#131822] text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {t.cropModeFill}
                </button>
                <button
                  type="button"
                  onClick={() => onChangeCropMode('fit')}
                  className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    cropMode === 'fit'
                      ? 'bg-white dark:bg-[#131822] text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {t.cropModeFit}
                </button>
              </div>
            )}
          </div>

          {/* Interactive Crop Preview Stage */}
          <div className="rounded-2xl bg-slate-950 p-4 flex flex-col items-center justify-center min-h-[240px]">
            {cropMode === 'fit' && aspectRatio !== 'original' ? (
              <div
                className="relative bg-black rounded-lg overflow-hidden border border-slate-700 flex items-center justify-center max-h-[320px] w-full"
                style={{
                  aspectRatio: `${geo.outW} / ${geo.outH}`,
                  maxWidth: `${Math.min(520, (300 * geo.outW) / geo.outH)}px`,
                }}
              >
                {active.thumbUrl ? (
                  <img
                    src={active.thumbUrl}
                    alt={active.file.name}
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <Film className="w-12 h-12 text-slate-600" />
                )}
              </div>
            ) : (
              <div
                ref={frameRef}
                className="relative rounded-lg overflow-hidden select-none bg-slate-900"
                style={{
                  aspectRatio: `${srcW} / ${srcH}`,
                  maxHeight: '320px',
                  maxWidth: '100%',
                  width: srcW >= srcH ? '100%' : 'auto',
                  height: srcH > srcW ? '320px' : 'auto',
                }}
              >
                {active.thumbUrl ? (
                  <img
                    src={active.thumbUrl}
                    alt={active.file.name}
                    draggable={false}
                    className="w-full h-full object-cover block"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center">
                    <Film className="w-12 h-12 text-slate-600" />
                  </div>
                )}

                {aspectRatio !== 'original' && (
                  <div
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                    className={`absolute border-2 border-blue-400 shadow-[0_0_0_9999px_rgba(0,0,0,0.58)] touch-none ${
                      canDragCrop ? 'cursor-move' : 'cursor-default'
                    }`}
                    style={{
                      left: `${leftPct}%`,
                      top: `${topPct}%`,
                      width: `${widthPct}%`,
                      height: `${heightPct}%`,
                    }}
                  >
                    <div className="absolute inset-0 pointer-events-none grid grid-cols-3 grid-rows-3">
                      <div className="border-r border-b border-white/30" />
                      <div className="border-r border-b border-white/30" />
                      <div className="border-b border-white/30" />
                      <div className="border-r border-b border-white/30" />
                      <div className="border-r border-b border-white/30" />
                      <div className="border-b border-white/30" />
                      <div className="border-r border-b border-white/30" />
                      <div className="border-r border-b border-white/30" />
                      <div />
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-slate-400 font-mono-num">
              <span>
                {srcW}×{srcH} → {geo.outW}×{geo.outH}
              </span>
              {canDragCrop && <span className="font-sans text-blue-300">{t.batchCropModalHint}</span>}
            </div>
          </div>

          {/* Quick Anchor Buttons + Apply to All */}
          {aspectRatio !== 'original' && cropMode === 'fill' && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80">
                {[
                  {label: t.cropAnchorStart, val: 0},
                  {label: t.cropAnchorCenter, val: 0.5},
                  {label: t.cropAnchorEnd, val: 1},
                ].map((pos) => (
                  <button
                    key={pos.val}
                    type="button"
                    onClick={() => onUpdateItem(active.id, {cropOffsetX: pos.val, cropOffsetY: pos.val})}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
                      Math.abs(offsetX - pos.val) < 0.05 && Math.abs(offsetY - pos.val) < 0.05
                        ? 'bg-white dark:bg-[#131822] text-blue-600 dark:text-blue-400 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {pos.label}
                  </button>
                ))}
              </div>

              {videoItems.length > 1 && (
                <button
                  type="button"
                  onClick={() => onApplyFocusToAll(offsetX, offsetY)}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-xs font-semibold cursor-pointer hover:bg-blue-100/70 dark:hover:bg-blue-900/40"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{t.applyCropAllBtn}</span>
                </button>
              )}
            </div>
          )}

          {/* Duration Trim Section */}
          {duration > 0.5 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <Scissors className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>{t.trimSectionTitle}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs font-mono-num text-slate-600 dark:text-slate-300">
                    {formatDuration(trimStart)} – {formatDuration(trimEnd)} ({formatDuration(Math.max(0, trimEnd - trimStart))})
                  </span>
                  {(trimStart > 0.05 || trimEnd < duration - 0.15) && (
                    <button
                      type="button"
                      onClick={() => onUpdateItem(active.id, {trimStart: 0, trimEnd: duration})}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>{t.trimResetBtn}</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <div className="flex justify-between text-xs text-slate-600 dark:text-slate-400">
                    <span>{t.trimStartLabel}</span>
                    <span className="font-mono-num">{formatDuration(trimStart)}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0.1, duration - 0.5)}
                    step={0.1}
                    value={trimStart}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      const nextStart = Math.min(val, Math.max(0, trimEnd - 0.5));
                      onUpdateItem(active.id, {trimStart: nextStart, trimEnd});
                    }}
                    className="studio-slider"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-xs text-slate-600 dark:text-slate-400">
                    <span>{t.trimEndLabel}</span>
                    <span className="font-mono-num">{formatDuration(trimEnd)}</span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={duration}
                    step={0.1}
                    value={trimEnd}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      const nextEnd = Math.max(val, Math.min(duration, trimStart + 0.5));
                      onUpdateItem(active.id, {trimStart, trimEnd: nextEnd});
                    }}
                    className="studio-slider"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold cursor-pointer"
          >
            {t.close}
          </button>
        </div>
      </div>
    </div>
  );
};
