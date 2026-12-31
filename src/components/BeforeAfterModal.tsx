import React, {useEffect, useState} from 'react';
import {Columns2, X} from 'lucide-react';
import type {ConversionJob} from '../types';
import type {TranslationKeys} from '../i18n';
import {formatBytes} from '../utils/mediaUtils';

interface CapturedStats {
  dataUrl: string | null;
  width: number;
  height: number;
  duration: number;
}

async function captureMediaFrame(blob: Blob, isGif: boolean): Promise<CapturedStats> {
  const url = URL.createObjectURL(blob);
  try {
    if (isGif || blob.type === 'image/gif' || blob.type.startsWith('image/')) {
      const img = await new Promise<HTMLImageElement | null>((resolve) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => resolve(null);
        el.src = url;
      });
      if (!img) return {dataUrl: null, width: 0, height: 0, duration: 0};
      const canvas = document.createElement('canvas');
      const maxEdge = 960;
      const scale = Math.min(1, maxEdge / Math.max(1, img.naturalWidth, img.naturalHeight));
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d');
      ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
      canvas.width = 0;
      canvas.height = 0;
      return {dataUrl, width: img.naturalWidth, height: img.naturalHeight, duration: 0};
    }

    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = url;

    const loaded = await new Promise<boolean>((resolve) => {
      const timer = window.setTimeout(() => resolve(false), 5000);
      video.onloadedmetadata = () => {
        window.clearTimeout(timer);
        resolve(true);
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        resolve(false);
      };
    });
    if (!loaded || video.videoWidth === 0) {
      return {dataUrl: null, width: 0, height: 0, duration: 0};
    }

    const targetTime =
      Number.isFinite(video.duration) && video.duration > 0.4
        ? Math.min(video.duration * 0.35, 3)
        : 0;
    if (targetTime > 0) {
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 2000);
        const onSeeked = () => {
          window.clearTimeout(timer);
          video.removeEventListener('seeked', onSeeked);
          resolve();
        };
        video.addEventListener('seeked', onSeeked);
        video.currentTime = targetTime;
      });
    }

    const canvas = document.createElement('canvas');
    const maxEdge = 960;
    const scale = Math.min(1, maxEdge / Math.max(1, video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext('2d');
    ctx?.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    const stats: CapturedStats = {
      dataUrl,
      width: video.videoWidth,
      height: video.videoHeight,
      duration: Number.isFinite(video.duration) ? video.duration : 0,
    };
    canvas.width = 0;
    canvas.height = 0;
    video.src = '';
    return stats;
  } finally {
    URL.revokeObjectURL(url);
  }
}

interface BeforeAfterModalProps {
  open: boolean;
  onClose: () => void;
  t: TranslationKeys;
  job: ConversionJob | null;
  sourceFile?: File;
}

function formatSec(sec: number): string {
  if (!sec || !Number.isFinite(sec)) return '-';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const BeforeAfterModal: React.FC<BeforeAfterModalProps> = ({
  open,
  onClose,
  t,
  job,
  sourceFile,
}) => {
  const [slider, setSlider] = useState(50);
  const [loading, setLoading] = useState(false);
  const [before, setBefore] = useState<CapturedStats | null>(null);
  const [after, setAfter] = useState<CapturedStats | null>(null);

  useEffect(() => {
    if (!open || !job || !job.outputBlob || !sourceFile) {
      setBefore(null);
      setAfter(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setSlider(50);
    Promise.all([
      captureMediaFrame(sourceFile, false),
      captureMediaFrame(job.outputBlob, job.outputFormat === 'gif'),
    ])
      .then(([b, a]) => {
        if (cancelled) return;
        setBefore(b);
        setAfter(a);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, job, sourceFile]);

  if (!open || !job) return null;

  const beforeSize = job.sourceSize || sourceFile?.size || 0;
  const afterSize = job.outputSize || job.outputBlob?.size || 0;
  const pctDiff =
    beforeSize > 0 ? Math.round(((beforeSize - afterSize) / beforeSize) * 100) : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label={t.compareTitle}
    >
      <div className="cinema-card w-full max-w-3xl max-h-[92vh] rounded-3xl overflow-hidden flex flex-col">
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[#8A6028]/14 dark:border-[#DFB365]/14">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#8E5F1E]/12 dark:bg-[#DFB365]/15 flex items-center justify-center text-[#8E5F1E] dark:text-[#DFB365]">
              <Columns2 className="w-4.5 h-4.5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[#201812] dark:text-[#F4ECDF]">
                {t.compareTitle}
              </h3>
              <p className="text-xs text-[#685847] dark:text-[#A89F8F] truncate max-w-[240px] sm:max-w-md">
                {job.outputFileName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-[#685847] dark:text-[#A89F8F] hover:bg-[#EFE8DB] dark:hover:bg-[#1A2133] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Stats Summary */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-2xl border border-[#8A6028]/14 dark:border-[#DFB365]/14 bg-[#FFFDF9] dark:bg-[#131927] p-3">
              <div className="text-[11px] text-[#685847] dark:text-[#A89F8F] font-medium">
                {t.compareBefore}
              </div>
              <div className="text-sm sm:text-base font-bold font-mono-num text-[#201812] dark:text-[#F4ECDF] mt-0.5">
                {formatBytes(beforeSize)}
              </div>
              {before && before.width > 0 && (
                <div className="text-[11px] font-mono-num text-[#685847] dark:text-[#A89F8F] mt-0.5">
                  {before.width}×{before.height}
                  {before.duration > 0 ? ` · ${formatSec(before.duration)}` : ''}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-[#8A6028]/14 dark:border-[#DFB365]/14 bg-[#FFFDF9] dark:bg-[#131927] p-3">
              <div className="text-[11px] text-[#685847] dark:text-[#A89F8F] font-medium">
                {t.compareAfter}
              </div>
              <div className="text-sm sm:text-base font-bold font-mono-num text-[#201812] dark:text-[#F4ECDF] mt-0.5">
                {formatBytes(afterSize)}
              </div>
              {after && after.width > 0 && (
                <div className="text-[11px] font-mono-num text-[#685847] dark:text-[#A89F8F] mt-0.5">
                  {after.width}×{after.height}
                  {after.duration > 0 ? ` · ${formatSec(after.duration)}` : ''}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-[#8A6028]/14 dark:border-[#DFB365]/14 bg-[#FBF4E6] dark:bg-[#182034] p-3">
              <div className="text-[11px] text-[#7F5318] dark:text-[#DFB365] font-medium">
                {t.compareSizeDelta}
              </div>
              <div
                className={`text-sm sm:text-base font-bold font-mono-num mt-0.5 ${
                  pctDiff >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {pctDiff >= 0
                  ? t.compareSaved.replace('{pct}', String(pctDiff))
                  : t.compareLarger.replace('{pct}', String(Math.abs(pctDiff)))}
              </div>
              <div className="text-[11px] text-[#685847] dark:text-[#A89F8F] mt-0.5 uppercase">
                {job.outputFormat}
              </div>
            </div>
          </div>

          {/* Interactive Split Frame Compare */}
          {loading ? (
            <div className="rounded-2xl border border-[#8A6028]/16 dark:border-[#DFB365]/14 bg-[#EFE8DB]/55 dark:bg-[#090D18] h-64 flex items-center justify-center text-sm text-[#685847] dark:text-[#A89F8F]">
              {t.statusConverting}...
            </div>
          ) : before?.dataUrl && after?.dataUrl ? (
            <div className="space-y-2.5">
              <div className="relative rounded-2xl overflow-hidden border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-black select-none">
                <img
                  src={after.dataUrl}
                  alt={t.compareAfter}
                  className="block w-full max-h-[52vh] object-contain mx-auto"
                  draggable={false}
                />
                <div
                  className="absolute inset-0 overflow-hidden"
                  style={{clipPath: `inset(0 ${100 - slider}% 0 0)`}}
                >
                  <img
                    src={before.dataUrl}
                    alt={t.compareBefore}
                    className="block w-full h-full max-h-[52vh] object-contain mx-auto"
                    draggable={false}
                  />
                </div>
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-[#DFB365] shadow-[0_0_8px_rgba(0,0,0,0.65)] pointer-events-none"
                  style={{left: `${slider}%`}}
                >
                  <div className="w-8 h-8 rounded-full bg-[#DFB365] text-[#140F08] border-2 border-white shadow-md flex items-center justify-center text-xs font-bold absolute top-1/2 -translate-y-1/2 -translate-x-1/2">
                    ⇄
                  </div>
                </div>
                <span className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-black/65 text-[#FAF4E8] text-xs font-semibold">
                  {t.compareBefore}
                </span>
                <span className="absolute top-2.5 right-2.5 px-2.5 py-1 rounded-lg bg-[#8E5F1E]/85 text-[#FAF4E8] text-xs font-semibold">
                  {t.compareAfter}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={slider}
                onChange={(e) => setSlider(Number(e.target.value))}
                aria-label={t.compareTitle}
                className="w-full accent-[#8E5F1E] dark:accent-[#DFB365]"
              />
              <p className="text-center text-xs text-[#685847] dark:text-[#A89F8F]">
                {t.compareSliderHint}
              </p>
            </div>
          ) : (
            <div className="rounded-2xl border border-[#8A6028]/16 dark:border-[#DFB365]/14 bg-[#F7F2E8] dark:bg-[#131927] p-6 text-center text-xs text-[#685847] dark:text-[#A89F8F]">
              {t.compareError}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
