import React, {useEffect, useRef, useState} from 'react';
import {Loader2, Sticker, Upload, X} from 'lucide-react';
import type {HistoryRecord} from '../types';
import type {TranslationKeys} from '../i18n';
import {formatSaveResultToast, saveFileToDevice, stripExtension} from '../utils/mediaUtils';

type StickerShape = 'square' | 'rounded' | 'circle';

interface StickerMakerModalProps {
  open: boolean;
  onClose: () => void;
  t: TranslationKeys;
  initialImageFile?: File | null;
  onRecordHistory: (item: HistoryRecord, blob?: Blob) => void;
  onToast: (msg: string) => void;
}

function applyMask(ctx: CanvasRenderingContext2D, shape: StickerShape, size: number, pad: number) {
  const inner = size - pad * 2;
  ctx.beginPath();
  if (shape === 'circle') {
    ctx.arc(size / 2, size / 2, inner / 2, 0, Math.PI * 2);
  } else if (shape === 'rounded') {
    const r = Math.round(inner * 0.22);
    ctx.moveTo(pad + r, pad);
    ctx.arcTo(pad + inner, pad, pad + inner, pad + inner, r);
    ctx.arcTo(pad + inner, pad + inner, pad, pad + inner, r);
    ctx.arcTo(pad, pad + inner, pad, pad, r);
    ctx.arcTo(pad, pad, pad + inner, pad, r);
  } else {
    ctx.rect(pad, pad, inner, inner);
  }
  ctx.closePath();
}

export const StickerMakerModal: React.FC<StickerMakerModalProps> = ({
  open,
  onClose,
  t,
  initialImageFile,
  onRecordHistory,
  onToast,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [shape, setShape] = useState<StickerShape>('rounded');
  const [fitMode, setFitMode] = useState<'cover' | 'contain'>('cover');
  const [whiteBorder, setWhiteBorder] = useState(true);
  const [clipStart, setClipStart] = useState(0);
  const [clipLen, setClipLen] = useState(3.5);
  const [videoDur, setVideoDur] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [pct, setPct] = useState(0);

  const lastInitialRef = useRef<File | null>(null);
  const isVideo = Boolean(file && file.type.startsWith('video/'));

  useEffect(() => {
    if (!open) return;
    if (initialImageFile && initialImageFile !== lastInitialRef.current) {
      lastInitialRef.current = initialImageFile;
      setFile(initialImageFile);
      setClipStart(0);
    }
  }, [open, initialImageFile]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !exporting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, exporting, onClose]);

  useEffect(() => {
    if (!file) {
      setMediaUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setMediaUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // Render live 512x512 static preview for image files
  useEffect(() => {
    if (!open || !mediaUrl || isVideo || !previewCanvasRef.current) return;
    const canvas = previewCanvasRef.current;
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = new Image();
    img.onload = () => {
      paintStickerFrame(ctx, img, img.naturalWidth, img.naturalHeight, shape, fitMode, whiteBorder);
    };
    img.src = mediaUrl;
  }, [open, mediaUrl, isVideo, shape, fitMode, whiteBorder]);

  const paintStickerFrame = (
    ctx: CanvasRenderingContext2D,
    source: CanvasImageSource,
    srcW: number,
    srcH: number,
    sShape: StickerShape,
    sFit: 'cover' | 'contain',
    sBorder: boolean,
  ) => {
    const size = 512;
    const pad = sBorder ? 20 : 6;
    const inner = size - pad * 2;
    ctx.clearRect(0, 0, size, size);

    if (sBorder) {
      ctx.save();
      applyMask(ctx, sShape, size, pad - 10);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    applyMask(ctx, sShape, size, pad);
    ctx.clip();

    const sr = srcW / Math.max(1, srcH);
    if (sFit === 'cover') {
      let sw = srcW;
      let sh = srcH;
      let sx = 0;
      let sy = 0;
      if (sr > 1) {
        sw = srcH;
        sx = (srcW - sw) / 2;
      } else {
        sh = srcW;
        sy = (srcH - sh) / 2;
      }
      ctx.drawImage(source, sx, sy, sw, sh, pad, pad, inner, inner);
    } else {
      const scale = Math.min(inner / Math.max(1, srcW), inner / Math.max(1, srcH));
      const dw = srcW * scale;
      const dh = srcH * scale;
      ctx.drawImage(source, pad + (inner - dw) / 2, pad + (inner - dh) / 2, dw, dh);
    }
    ctx.restore();
  };

  if (!open) return null;

  const handleExport = async () => {
    if (!file || !mediaUrl) return;
    setExporting(true);
    setPct(10);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 512;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');

      if (!isVideo) {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Image load failed'));
          el.src = mediaUrl;
        });
        paintStickerFrame(ctx, img, img.naturalWidth, img.naturalHeight, shape, fitMode, whiteBorder);
        const blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) => (b && b.size > 0 ? resolve(b) : reject(new Error('WebP encode failed'))),
            'image/webp',
            0.88,
          );
        });
        const ext = blob.type.includes('webp') ? 'webp' : 'png';
        const outName = `${stripExtension(file.name).slice(0, 24)}-stiker-wa.${ext}`;
        const res = await saveFileToDevice(blob, outName);
        onRecordHistory(
          {
            id: `stk_${Date.now()}`,
            kind: 'photo',
            originalName: file.name,
            outputName: outName,
            format: ext.toUpperCase(),
            originalSize: file.size,
            outputSize: blob.size,
            dimensions: '512 × 512',
            timestamp: Date.now(),
          },
          blob,
        );
        const msg = formatSaveResultToast(res, t, outName, t.stickerDoneToast);
        if (msg) onToast(msg);
        onClose();
      } else {
        const video = document.createElement('video');
        video.src = mediaUrl;
        video.muted = true;
        video.playsInline = true;
        await new Promise<void>((resolve, reject) => {
          video.onloadedmetadata = () => resolve();
          video.onerror = () => reject(new Error('Video load failed'));
        });
        const maxDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : clipLen;
        const start = Math.max(0, Math.min(maxDur - 0.5, clipStart));
        const end = Math.min(maxDur, start + Math.max(1, Math.min(6, clipLen)));
        video.currentTime = start;
        await new Promise<void>((r) => {
          video.onseeked = () => r();
          setTimeout(r, 400);
        });

        const stream = canvas.captureStream(15);
        const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find(
          (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m),
        );
        const rec = new MediaRecorder(stream, {
          videoBitsPerSecond: 650_000,
          ...(mime ? {mimeType: mime} : {}),
        });
        const chunks: Blob[] = [];
        rec.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) chunks.push(e.data);
        };
        const done = new Promise<Blob>((resolve) => {
          rec.onstop = () => resolve(new Blob(chunks, {type: (rec.mimeType || 'video/webm').split(';')[0]}));
        });

        paintStickerFrame(ctx, video, video.videoWidth || 512, video.videoHeight || 512, shape, fitMode, whiteBorder);
        rec.start(200);
        await video.play().catch(() => {});
        const timer = window.setInterval(() => {
          paintStickerFrame(ctx, video, video.videoWidth || 512, video.videoHeight || 512, shape, fitMode, whiteBorder);
          const prog = ((video.currentTime - start) / Math.max(0.5, end - start)) * 90;
          setPct(Math.max(10, Math.min(95, Math.round(prog))));
        }, 65);

        await new Promise<void>((resolve) => {
          const check = () => {
            if (video.ended || video.currentTime >= end) {
              video.pause();
              resolve();
            }
          };
          video.ontimeupdate = check;
          video.onended = () => resolve();
          setTimeout(resolve, (end - start + 1) * 1000);
        });
        window.clearInterval(timer);
        video.pause();
        video.ontimeupdate = null;
        video.onended = null;
        video.removeAttribute('src');
        video.load();
        rec.stop();
        const blob = await done;
        stream.getTracks().forEach((tr) => tr.stop());
        const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
        const outName = `${stripExtension(file.name).slice(0, 24)}-stiker-anim.${ext}`;
        const res = await saveFileToDevice(blob, outName);
        onRecordHistory(
          {
            id: `stkv_${Date.now()}`,
            kind: 'video',
            originalName: file.name,
            outputName: outName,
            format: ext.toUpperCase(),
            originalSize: file.size,
            outputSize: blob.size,
            dimensions: '512 × 512',
            timestamp: Date.now(),
          },
          blob,
        );
        const msg = formatSaveResultToast(res, t, outName, t.stickerDoneToast);
        if (msg) onToast(msg);
        onClose();
      }
    } catch {
      onToast(t.saveFailedToast);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/65 backdrop-blur-sm animate-backdrop-in"
      onClick={() => !exporting && onClose()}
    >
      <div
        className="w-full max-w-lg max-h-[92vh] sm:max-h-[90vh] flex flex-col rounded-t-3xl sm:rounded-3xl border border-[#8A6028]/25 dark:border-[#DFB365]/22 bg-[#FFFDF9] dark:bg-[#0E1320] shadow-2xl overflow-hidden animate-modal-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden w-10 h-1 rounded-full bg-[#8A6028]/25 dark:bg-[#DFB365]/25 mx-auto mt-2.5 shrink-0" />
        <div className="px-5 py-4 border-b border-[#8A6028]/14 dark:border-[#DFB365]/12 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-xl font-bold text-[#1E1610] dark:text-[#F6F0E4] flex items-center gap-2">
              <Sticker className="w-5 h-5 text-[#8E5F1E] dark:text-[#DFB365] shrink-0" />
              <span className="truncate">{t.stickerTitle}</span>
            </h2>
            <p className="mt-1 text-xs text-[#685847] dark:text-[#A89F8F]">{t.stickerSubtitle}</p>
          </div>
          <button
            type="button"
            disabled={exporting}
            onClick={onClose}
            aria-label={t.close}
            className="w-9 h-9 rounded-xl border border-[#8A6028]/18 dark:border-[#DFB365]/16 flex items-center justify-center text-[#5A4733] dark:text-[#D5C9B6] hover:bg-[#EFE8DB]/60 dark:hover:bg-[#192136] cursor-pointer shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <input
            ref={inputRef}
            type="file"
            accept="image/*,video/*"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) {
                setFile(f);
                setClipStart(0);
              }
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="w-full inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-xl border border-[#8A6028]/25 dark:border-[#DFB365]/25 text-xs font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#EFE8DB]/60 dark:hover:bg-[#192136] cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            <span>{file ? file.name : t.stickerPickMedia}</span>
          </button>

          {mediaUrl && (
            <div className="flex justify-center py-2">
              <div className="w-48 h-48 rounded-2xl bg-[repeating-conic-gradient(#d8d2c5_0%_25%,#f5f0e6_0%_50%)] dark:bg-[repeating-conic-gradient(#232a3d_0%_25%,#141926_0%_50%)] bg-[length:18px_18px] flex items-center justify-center overflow-hidden border border-[#8A6028]/18 dark:border-[#DFB365]/18 p-2">
                {isVideo ? (
                  <video
                    src={mediaUrl}
                    controls
                    muted
                    playsInline
                    onLoadedMetadata={(e) => setVideoDur(e.currentTarget.duration || 0)}
                    className={`w-full h-full ${fitMode === 'cover' ? 'object-cover' : 'object-contain'} ${
                      shape === 'circle' ? 'rounded-full' : shape === 'rounded' ? 'rounded-3xl' : 'rounded-none'
                    } ${whiteBorder ? 'ring-4 ring-white' : ''}`}
                  />
                ) : (
                  <canvas ref={previewCanvasRef} className="w-full h-full object-contain" />
                )}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-[#5A4733] dark:text-[#CEC2AF]">{t.stickerShapeLabel}</div>
              <div className="flex gap-1">
                {(['square', 'rounded', 'circle'] as StickerShape[]).map((sh) => (
                  <button
                    key={sh}
                    type="button"
                    onClick={() => setShape(sh)}
                    className={`flex-1 min-h-[34px] rounded-xl text-[11px] font-semibold border cursor-pointer ${
                      shape === sh
                        ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#8E5F1E]/12 dark:bg-[#DFB365]/15 text-[#7F5318] dark:text-[#DFB365]'
                        : 'border-[#8A6028]/16 dark:border-[#DFB365]/16 text-[#685847] dark:text-[#A89F8F]'
                    }`}
                  >
                    {sh === 'square' ? t.stickerShapeSquare : sh === 'rounded' ? t.stickerShapeRounded : t.stickerShapeCircle}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-[#5A4733] dark:text-[#CEC2AF]">{t.stickerFitLabel}</div>
              <div className="flex gap-1">
                {(['cover', 'contain'] as const).map((fm) => (
                  <button
                    key={fm}
                    type="button"
                    onClick={() => setFitMode(fm)}
                    className={`flex-1 min-h-[34px] rounded-xl text-[11px] font-semibold border cursor-pointer ${
                      fitMode === fm
                        ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#8E5F1E]/12 dark:bg-[#DFB365]/15 text-[#7F5318] dark:text-[#DFB365]'
                        : 'border-[#8A6028]/16 dark:border-[#DFB365]/16 text-[#685847] dark:text-[#A89F8F]'
                    }`}
                  >
                    {fm === 'cover' ? t.stickerFitCover : t.stickerFitContain}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <label className="flex items-center justify-between gap-2 rounded-2xl border border-[#8A6028]/15 dark:border-[#DFB365]/14 px-3.5 py-2.5 text-xs font-semibold text-[#3E3024] dark:text-[#EAE2D3] cursor-pointer">
            <span>{t.stickerBorderLabel}</span>
            <input
              type="checkbox"
              checked={whiteBorder}
              onChange={(e) => setWhiteBorder(e.target.checked)}
              className="accent-[#8E5F1E] dark:accent-[#DFB365] w-4 h-4"
            />
          </label>

          {isVideo && (
            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span className="font-medium text-[#685847] dark:text-[#A89F8F]">
                  {t.stickerClipStart}: {clipStart.toFixed(1)}s
                </span>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, videoDur - 1)}
                  step={0.1}
                  value={clipStart}
                  onChange={(e) => setClipStart(Number(e.target.value))}
                  className="studio-slider w-full"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-[#685847] dark:text-[#A89F8F]">
                  {t.stickerClipLen}: {clipLen.toFixed(1)}s
                </span>
                <input
                  type="range"
                  min={1.5}
                  max={6}
                  step={0.5}
                  value={clipLen}
                  onChange={(e) => setClipLen(Number(e.target.value))}
                  className="studio-slider w-full"
                />
              </label>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 pb-safe border-t border-[#8A6028]/14 dark:border-[#DFB365]/12 flex items-center justify-end gap-2 bg-[#FAF5EC]/80 dark:bg-[#0B0F1A]">
          <button
            type="button"
            disabled={exporting}
            onClick={onClose}
            className="min-h-[40px] px-4 rounded-xl text-xs font-semibold text-[#685847] dark:text-[#A89F8F] cursor-pointer"
          >
            {t.cancel}
          </button>
          <button
            type="button"
            disabled={!file || exporting}
            onClick={handleExport}
            className="btn-cinema inline-flex items-center gap-1.5 min-h-[40px] px-5 rounded-xl text-xs sm:text-sm font-semibold disabled:opacity-45 cursor-pointer"
          >
            {exporting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{t.stickerRendering.replace('{pct}', String(pct))}</span>
              </>
            ) : (
              <span>{t.stickerExportBtn}</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
