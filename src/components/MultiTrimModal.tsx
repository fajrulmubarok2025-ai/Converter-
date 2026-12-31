import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Film, Layers, Plus, Scissors, Trash2, X} from 'lucide-react';
import type {SelectedVideoItem, TrimSegment} from '../types';
import type {TranslationKeys} from '../i18n';

interface MultiTrimModalProps {
  open: boolean;
  item: SelectedVideoItem | null;
  t: TranslationKeys;
  onClose: () => void;
  onExportSeparate: (item: SelectedVideoItem, segments: Array<{start: number; end: number}>) => void;
  onExportMerge: (item: SelectedVideoItem, segments: Array<{start: number; end: number}>) => void;
}

function fmtSec(sec: number): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${m}:${r.toFixed(1).padStart(4, '0')}`;
}

export const MultiTrimModal: React.FC<MultiTrimModalProps> = ({
  open,
  item,
  t,
  onClose,
  onExportSeparate,
  onExportMerge,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [duration, setDuration] = useState(0);
  const [segments, setSegments] = useState<TrimSegment[]>([]);

  useEffect(() => {
    if (!open || !item) return;
    const url = URL.createObjectURL(item.file);
    setVideoUrl(url);
    const est = item.duration && item.duration > 1 ? item.duration : 10;
    setDuration(item.duration || 0);
    setSegments([
      {id: 'seg_1', start: 0, end: Math.min(est, Math.max(1, Number((est * 0.35).toFixed(1))))},
      {
        id: 'seg_2',
        start: Math.min(est - 0.5, Math.max(0.5, Number((est * 0.6).toFixed(1)))),
        end: Math.min(est, Math.max(1.5, Number((est * 0.9).toFixed(1)))),
      },
    ]);
    return () => {
      URL.revokeObjectURL(url);
      setVideoUrl(null);
    };
  }, [open, item]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const validSegments = useMemo(
    () =>
      segments
        .map((s) => ({
          start: Math.max(0, Number(s.start) || 0),
          end: Math.max(0, Number(s.end) || 0),
        }))
        .filter((s) => s.end > s.start + 0.2),
    [segments],
  );

  const totalSelected = useMemo(
    () => validSegments.reduce((sum, s) => sum + (s.end - s.start), 0),
    [validSegments],
  );

  if (!open || !item) return null;

  const updateSeg = (id: string, patch: Partial<TrimSegment>) => {
    setSegments((prev) => prev.map((s) => (s.id === id ? {...s, ...patch} : s)));
  };

  const addSeg = () => {
    const maxD = duration > 0 ? duration : 60;
    const curPos = videoRef.current?.currentTime ?? 0;
    const start = Math.max(0, Math.min(maxD - 1, Number(curPos.toFixed(1))));
    const end = Math.min(maxD, Number((start + Math.min(5, Math.max(1, maxD - start))).toFixed(1)));
    setSegments((prev) => [
      ...prev,
      {id: `seg_${Date.now()}_${prev.length}`, start, end},
    ]);
  };

  const removeSeg = (id: string) => {
    setSegments((prev) => (prev.length > 1 ? prev.filter((s) => s.id !== id) : prev));
  };

  const seekTo = (time: number) => {
    if (videoRef.current && Number.isFinite(time)) {
      videoRef.current.currentTime = Math.max(0, Math.min(duration || time, time));
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/65 backdrop-blur-sm animate-backdrop-in"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[92vh] sm:max-h-[90vh] flex flex-col rounded-t-3xl sm:rounded-3xl border border-[#8A6028]/25 dark:border-[#DFB365]/22 bg-[#FFFDF9] dark:bg-[#0E1320] shadow-2xl overflow-hidden animate-modal-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden w-10 h-1 rounded-full bg-[#8A6028]/25 dark:bg-[#DFB365]/25 mx-auto mt-2.5 shrink-0" />
        <div className="px-5 py-4 border-b border-[#8A6028]/14 dark:border-[#DFB365]/12 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-xl font-bold text-[#1E1610] dark:text-[#F6F0E4] flex items-center gap-2">
              <Scissors className="w-5 h-5 text-[#8E5F1E] dark:text-[#DFB365] shrink-0" />
              <span className="truncate">{t.multiTrimTitle}</span>
            </h2>
            <p className="mt-1 text-xs text-[#685847] dark:text-[#A89F8F]">{t.multiTrimSubtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="w-9 h-9 rounded-xl border border-[#8A6028]/18 dark:border-[#DFB365]/16 flex items-center justify-center text-[#5A4733] dark:text-[#D5C9B6] hover:bg-[#EFE8DB]/60 dark:hover:bg-[#192136] cursor-pointer shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {videoUrl && (
            <div className="rounded-2xl overflow-hidden bg-black border border-[#8A6028]/20 dark:border-[#DFB365]/18">
              <video
                ref={videoRef}
                src={videoUrl}
                controls
                playsInline
                onLoadedMetadata={(e) => {
                  const d = e.currentTarget.duration;
                  if (Number.isFinite(d) && d > 0) setDuration(d);
                }}
                className="w-full max-h-[240px] object-contain"
              />
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-mono-num text-[#685847] dark:text-[#A89F8F]">
              {t.multiTrimTotalDur}: <span className="font-semibold text-[#1E1610] dark:text-[#F6F0E4]">{fmtSec(totalSelected)}</span>
              {duration > 0 ? ` / ${fmtSec(duration)}` : ''}
            </div>
            <button
              type="button"
              onClick={addSeg}
              disabled={segments.length >= 8}
              className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-xl border border-[#8A6028]/25 dark:border-[#DFB365]/25 text-xs font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#EFE8DB]/60 dark:hover:bg-[#192136] disabled:opacity-40 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t.multiTrimAddSeg}</span>
            </button>
          </div>

          <div className="space-y-2.5">
            {segments.map((seg, idx) => {
              const len = Math.max(0, (Number(seg.end) || 0) - (Number(seg.start) || 0));
              const maxD = duration > 0 ? duration : 3600;
              return (
                <div
                  key={seg.id}
                  className="rounded-2xl border border-[#8A6028]/16 dark:border-[#DFB365]/15 bg-[#FAF5EC]/70 dark:bg-[#141A2A] p-3 flex flex-wrap items-center gap-2.5"
                >
                  <span className="text-xs font-semibold text-[#8E5F1E] dark:text-[#DFB365] w-20 shrink-0">
                    {t.multiTrimSegLabel.replace('{n}', String(idx + 1))}
                  </span>

                  <label className="flex items-center gap-1.5 text-xs text-[#685847] dark:text-[#A89F8F]">
                    <span>{t.trimStartLabel}</span>
                    <input
                      type="number"
                      min={0}
                      max={maxD}
                      step={0.1}
                      value={seg.start}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        updateSeg(seg.id, {start: val});
                        seekTo(val);
                      }}
                      className="w-20 min-h-[34px] px-2 rounded-lg border border-[#8A6028]/22 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#0D121F] text-xs font-mono-num text-[#1E1610] dark:text-[#F6F0E4]"
                    />
                    <button
                      type="button"
                      title="Set dari posisi video"
                      onClick={() => updateSeg(seg.id, {start: Number((videoRef.current?.currentTime ?? 0).toFixed(1))})}
                      className="min-h-[30px] px-2 rounded-md border border-[#8A6028]/20 dark:border-[#DFB365]/20 text-[10px] font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#EFE8DB]/70 dark:hover:bg-[#1D253B] cursor-pointer"
                    >
                      In
                    </button>
                  </label>

                  <label className="flex items-center gap-1.5 text-xs text-[#685847] dark:text-[#A89F8F]">
                    <span>{t.trimEndLabel}</span>
                    <input
                      type="number"
                      min={0}
                      max={maxD}
                      step={0.1}
                      value={seg.end}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        updateSeg(seg.id, {end: val});
                      }}
                      className="w-20 min-h-[34px] px-2 rounded-lg border border-[#8A6028]/22 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#0D121F] text-xs font-mono-num text-[#1E1610] dark:text-[#F6F0E4]"
                    />
                    <button
                      type="button"
                      title="Set dari posisi video"
                      onClick={() => updateSeg(seg.id, {end: Number((videoRef.current?.currentTime ?? 0).toFixed(1))})}
                      className="min-h-[30px] px-2 rounded-md border border-[#8A6028]/20 dark:border-[#DFB365]/20 text-[10px] font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#EFE8DB]/70 dark:hover:bg-[#1D253B] cursor-pointer"
                    >
                      Out
                    </button>
                  </label>

                  <span
                    className={`text-[11px] font-mono-num font-medium ${
                      len > 0.2 ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {len > 0.2 ? `${len.toFixed(1)}s` : `${t.trimEndLabel} > ${t.trimStartLabel}`}
                  </span>

                  <button
                    type="button"
                    onClick={() => removeSeg(seg.id)}
                    disabled={segments.length <= 1}
                    aria-label={t.delete}
                    className="ml-auto p-1.5 text-[#7A6957] hover:text-red-600 dark:hover:text-red-400 disabled:opacity-30 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        <div className="px-5 py-3.5 pb-safe border-t border-[#8A6028]/14 dark:border-[#DFB365]/12 flex flex-wrap items-center justify-end gap-2 bg-[#FAF5EC]/80 dark:bg-[#0B0F1A]">
          <button
            type="button"
            disabled={validSegments.length === 0}
            onClick={() => {
              onExportSeparate(item, validSegments);
              onClose();
            }}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl border border-[#8A6028]/24 dark:border-[#DFB365]/24 text-xs font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#EFE8DB]/60 dark:hover:bg-[#192136] disabled:opacity-40 cursor-pointer"
          >
            <Layers className="w-4 h-4" />
            <span>{t.multiTrimExportSep.replace('{count}', String(validSegments.length))}</span>
          </button>
          <button
            type="button"
            disabled={validSegments.length < 2}
            onClick={() => {
              onExportMerge(item, validSegments);
              onClose();
            }}
            className="btn-cinema inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl text-xs sm:text-sm font-semibold disabled:opacity-40 cursor-pointer"
          >
            <Film className="w-4 h-4" />
            <span>{t.multiTrimExportMerge.replace('{count}', String(validSegments.length))}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
