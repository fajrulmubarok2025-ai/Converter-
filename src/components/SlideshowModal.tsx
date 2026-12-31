import React, {useEffect, useRef, useState} from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Film,
  Loader2,
  Music2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {HistoryRecord} from '../types';
import type {TranslationKeys} from '../i18n';
import {formatSaveResultToast, saveFileToDevice} from '../utils/mediaUtils';

type SlideTransition = 'fade' | 'slideleft' | 'slideright' | 'zoomin';

interface SlidePhoto {
  id: string;
  file: File;
  url: string;
}

interface SlideshowModalProps {
  open: boolean;
  onClose: () => void;
  t: TranslationKeys;
  onRecordHistory: (item: HistoryRecord, blob?: Blob) => void;
  onToast: (msg: string) => void;
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  w: number,
  h: number,
  dx = 0,
  zoom = 1,
) {
  const ir = (img.naturalWidth || 1) / Math.max(1, img.naturalHeight || 1);
  const cr = w / h;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;
  let sx = 0;
  let sy = 0;
  if (ir > cr) {
    sw = img.naturalHeight * cr;
    sx = (img.naturalWidth - sw) / 2;
  } else {
    sh = img.naturalWidth / cr;
    sy = (img.naturalHeight - sh) / 2;
  }
  const dw = w * zoom;
  const dh = h * zoom;
  const ox = dx - (dw - w) / 2;
  const oy = -(dh - h) / 2;
  ctx.drawImage(img, sx, sy, sw, sh, ox, oy, dw, dh);
}

export const SlideshowModal: React.FC<SlideshowModalProps> = ({
  open,
  onClose,
  t,
  onRecordHistory,
  onToast,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const [photos, setPhotos] = useState<SlidePhoto[]>([]);
  const photosRef = useRef<SlidePhoto[]>(photos);
  const [durationPerSlide, setDurationPerSlide] = useState(2.5);
  const [transition, setTransition] = useState<SlideTransition>('fade');
  const [aspect, setAspect] = useState<'9:16' | '1:1' | '16:9'>('9:16');
  const [musicFile, setMusicFile] = useState<File | null>(null);
  const [rendering, setRendering] = useState(false);
  const [pct, setPct] = useState(0);

  useEffect(() => {
    photosRef.current = photos;
  }, [photos]);

  useEffect(() => {
    return () => {
      photosRef.current.forEach((p) => URL.revokeObjectURL(p.url));
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !rendering) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, rendering, onClose]);

  if (!open) return null;

  const handleAddPhotos = (list: FileList | null) => {
    if (!list) return;
    const valid = Array.from(list).filter((f) => f.type.startsWith('image/'));
    if (!valid.length) return;
    const next: SlidePhoto[] = valid.map((file, i) => ({
      id: `sl_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 5)}`,
      file,
      url: URL.createObjectURL(file),
    }));
    setPhotos((prev) => [...prev, ...next].slice(0, 10));
  };

  const move = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= photos.length) return;
    setPhotos((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, moved);
      return copy;
    });
  };

  const remove = (id: string) => {
    setPhotos((prev) => {
      const found = prev.find((p) => p.id === id);
      if (found) URL.revokeObjectURL(found.url);
      return prev.filter((p) => p.id !== id);
    });
  };

  const handleRender = async () => {
    if (photos.length < 2) {
      onToast(t.slideshowNeedTwo);
      return;
    }
    setRendering(true);
    setPct(4);

    let audioCtx: AudioContext | null = null;
    let audioSrc: AudioBufferSourceNode | null = null;
    let stream: MediaStream | null = null;

    try {
      const imgs = await Promise.all(
        photos.map(
          (p) =>
            new Promise<HTMLImageElement>((resolve, reject) => {
              const el = new Image();
              el.onload = () => resolve(el);
              el.onerror = () => reject(new Error('Failed to load image'));
              el.src = p.url;
            }),
        ),
      );

      const outW = aspect === '16:9' ? 1280 : aspect === '1:1' ? 720 : 720;
      const outH = aspect === '16:9' ? 720 : aspect === '1:1' ? 720 : 1280;
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');

      stream = canvas.captureStream(30);

      // Attach optional background audio track via WebAudio MediaStreamDestination
      let gainNode: GainNode | null = null;
      if (musicFile) {
        try {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as {webkitAudioContext: typeof AudioContext}).webkitAudioContext;
          audioCtx = new AudioCtx();
          const decoded = await audioCtx.decodeAudioData((await musicFile.arrayBuffer()).slice(0));
          const dest = audioCtx.createMediaStreamDestination();
          audioSrc = audioCtx.createBufferSource();
          audioSrc.buffer = decoded;
          audioSrc.loop = true;
          gainNode = audioCtx.createGain();
          gainNode.gain.setValueAtTime(0.95, audioCtx.currentTime);
          audioSrc.connect(gainNode);
          gainNode.connect(dest);
          dest.stream.getAudioTracks().forEach((tr) => stream?.addTrack(tr));
        } catch {
          // Proceed silently if browser cannot decode optional music
        }
      }

      const hasAudio = stream.getAudioTracks().length > 0;
      const mimeCandidates = hasAudio
        ? ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm']
        : ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
      const mime = mimeCandidates.find(
        (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m),
      );
      const recorder = new MediaRecorder(stream, {
        videoBitsPerSecond: 2_600_000,
        ...(mime ? {mimeType: mime} : {}),
      });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      const done = new Promise<Blob>((resolve, reject) => {
        recorder.onstop = () => {
          const type = (recorder.mimeType || mime || 'video/webm').split(';')[0];
          resolve(new Blob(chunks, {type}));
        };
        recorder.onerror = () => reject(new Error('Recorder failed'));
      });

      const fps = 30;
      const frameMs = 1000 / fps;
      const slideSec = durationPerSlide;
      const transSec = Math.min(0.65, slideSec * 0.32);
      const totalSec = imgs.length * slideSec - (imgs.length - 1) * (transSec * 0.5);

      const drawAtTime = (timeSec: number) => {
        const step = Math.max(0.4, slideSec - transSec * 0.5);
        const idx = Math.min(imgs.length - 1, Math.floor(timeSec / step));
        const localT = timeSec - idx * step;
        const nextIdx = Math.min(imgs.length - 1, idx + 1);
        ctx.fillStyle = '#080C15';
        ctx.fillRect(0, 0, outW, outH);

        const isTransitioning = idx < imgs.length - 1 && localT > step - transSec;
        if (!isTransitioning) {
          const zoom = transition === 'zoomin' ? 1 + Math.min(1, localT / step) * 0.06 : 1;
          drawCover(ctx, imgs[idx], outW, outH, 0, zoom);
        } else {
          const p = Math.max(0, Math.min(1, (localT - (step - transSec)) / transSec));
          const ease = p * p * (3 - 2 * p);
          if (transition === 'fade') {
            drawCover(ctx, imgs[idx], outW, outH, 0, 1);
            ctx.save();
            ctx.globalAlpha = ease;
            drawCover(ctx, imgs[nextIdx], outW, outH, 0, 1);
            ctx.restore();
          } else if (transition === 'slideleft') {
            drawCover(ctx, imgs[idx], outW, outH, -outW * ease, 1);
            drawCover(ctx, imgs[nextIdx], outW, outH, outW * (1 - ease), 1);
          } else if (transition === 'slideright') {
            drawCover(ctx, imgs[idx], outW, outH, outW * ease, 1);
            drawCover(ctx, imgs[nextIdx], outW, outH, -outW * (1 - ease), 1);
          } else {
            drawCover(ctx, imgs[idx], outW, outH, 0, 1.06 + ease * 0.08);
            ctx.save();
            ctx.globalAlpha = ease;
            drawCover(ctx, imgs[nextIdx], outW, outH, 0, 1.06 - ease * 0.06);
            ctx.restore();
          }
        }
      };

      drawAtTime(0);
      recorder.start(200);
      audioSrc?.start(0);
      if (gainNode && audioCtx && totalSec > 1) {
        const fadeStart = audioCtx.currentTime + Math.max(0.2, totalSec - 0.5);
        gainNode.gain.setValueAtTime(0.95, fadeStart);
        gainNode.gain.linearRampToValueAtTime(0.01, audioCtx.currentTime + totalSec);
      }

      const startedAt = performance.now();
      while (true) {
        const elapsedSec = (performance.now() - startedAt) / 1000;
        drawAtTime(Math.min(totalSec, elapsedSec));
        setPct(Math.min(97, Math.round((elapsedSec / Math.max(0.5, totalSec)) * 95) + 3));
        if (elapsedSec >= totalSec) break;
        await new Promise((r) => setTimeout(r, Math.max(16, frameMs * 0.9)));
      }

      audioSrc?.stop();
      recorder.stop();
      const blob = await done;
      if (blob.size === 0) throw new Error('Empty slideshow video');

      const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
      const fileName = `klipfoto-slideshow-${photos.length}.${ext}`;
      const res = await saveFileToDevice(blob, fileName);
      onRecordHistory(
        {
          id: `slide_${Date.now()}`,
          kind: 'video',
          originalName: `${photos.length} foto`,
          outputName: fileName,
          format: ext.toUpperCase(),
          originalSize: photos.reduce((s, p) => s + p.file.size, 0),
          outputSize: blob.size,
          dimensions: `${outW} × ${outH}`,
          timestamp: Date.now(),
        },
        blob,
      );
      const toastMsg = formatSaveResultToast(res, t, fileName, t.slideshowDoneToast);
      if (toastMsg) onToast(toastMsg);
      setPct(100);
      onClose();
    } catch {
      onToast(t.saveFailedToast);
    } finally {
      audioSrc?.disconnect();
      await audioCtx?.close().catch(() => {});
      stream?.getTracks().forEach((tr) => tr.stop());
      setRendering(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/65 backdrop-blur-sm animate-backdrop-in"
      onClick={() => !rendering && onClose()}
    >
      <div
        className="w-full max-w-2xl max-h-[92vh] sm:max-h-[90vh] flex flex-col rounded-t-3xl sm:rounded-3xl border border-[#8A6028]/25 dark:border-[#DFB365]/22 bg-[#FFFDF9] dark:bg-[#0E1320] shadow-2xl overflow-hidden animate-modal-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden w-10 h-1 rounded-full bg-[#8A6028]/25 dark:bg-[#DFB365]/25 mx-auto mt-2.5 shrink-0" />
        <div className="px-5 py-4 border-b border-[#8A6028]/14 dark:border-[#DFB365]/12 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-xl font-bold text-[#1E1610] dark:text-[#F6F0E4] flex items-center gap-2">
              <Film className="w-5 h-5 text-[#8E5F1E] dark:text-[#DFB365] shrink-0" />
              <span className="truncate">{t.slideshowTitle}</span>
            </h2>
            <p className="mt-1 text-xs text-[#685847] dark:text-[#A89F8F]">{t.slideshowSubtitle}</p>
          </div>
          <button
            type="button"
            disabled={rendering}
            onClick={onClose}
            aria-label={t.close}
            className="w-9 h-9 rounded-xl border border-[#8A6028]/18 dark:border-[#DFB365]/16 flex items-center justify-center text-[#5A4733] dark:text-[#D5C9B6] hover:bg-[#EFE8DB]/60 dark:hover:bg-[#192136] cursor-pointer shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={inputRef}
              type="file"
              accept="image/*"
              multiple
              className="sr-only"
              onChange={(e) => {
                handleAddPhotos(e.target.files);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={rendering || photos.length >= 10}
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl border border-[#8A6028]/25 dark:border-[#DFB365]/25 text-xs font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#EFE8DB]/60 dark:hover:bg-[#192136] cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>{t.slideshowAddPhotos}</span>
            </button>

            <input
              ref={audioInputRef}
              type="file"
              accept="audio/*"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) setMusicFile(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={rendering}
              onClick={() => audioInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl border border-[#8A6028]/18 dark:border-[#DFB365]/18 text-xs font-medium text-[#4A3825] dark:text-[#DDD4C4] hover:bg-[#EFE8DB]/60 dark:hover:bg-[#192136] cursor-pointer"
            >
              <Music2 className="w-4 h-4 text-[#8E5F1E] dark:text-[#DFB365]" />
              <span className="truncate max-w-[160px]">{musicFile ? musicFile.name : t.slideshowBgMusic}</span>
            </button>
            {musicFile && (
              <button
                type="button"
                onClick={() => setMusicFile(null)}
                className="text-xs text-red-600 dark:text-red-400 cursor-pointer"
              >
                {t.delete}
              </button>
            )}
          </div>

          {photos.length === 0 ? (
            <div className="rounded-2xl border-2 border-dashed border-[#8A6028]/22 dark:border-[#DFB365]/18 py-12 px-4 text-center text-sm text-[#685847] dark:text-[#A89F8F]">
              {t.slideshowNeedTwo}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2.5">
              {photos.map((p, idx) => (
                <div
                  key={p.id}
                  className="relative rounded-xl overflow-hidden border border-[#8A6028]/18 dark:border-[#DFB365]/18 bg-black"
                >
                  <img src={p.url} alt="" className="w-full h-24 object-cover" />
                  <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-black/70 text-[10px] font-mono-num text-white">
                    {idx + 1}
                  </span>
                  <div className="flex items-center justify-between bg-[#140F08]/90 px-1 py-1">
                    <button
                      type="button"
                      disabled={idx === 0 || rendering}
                      onClick={() => move(idx, -1)}
                      className="p-1 text-white/80 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowLeft className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={rendering}
                      onClick={() => remove(p.id)}
                      className="p-1 text-red-300 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === photos.length - 1 || rendering}
                      onClick={() => move(idx, 1)}
                      className="p-1 text-white/80 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-[#5A4733] dark:text-[#CEC2AF]">{t.slideshowDurPerSlide}</div>
              <div className="flex gap-1.5">
                {[1.5, 2.5, 4].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDurationPerSlide(d)}
                    className={`flex-1 min-h-[34px] rounded-xl text-xs font-semibold border cursor-pointer ${
                      durationPerSlide === d
                        ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#8E5F1E]/12 dark:bg-[#DFB365]/15 text-[#7F5318] dark:text-[#DFB365]'
                        : 'border-[#8A6028]/16 dark:border-[#DFB365]/16 text-[#685847] dark:text-[#A89F8F]'
                    }`}
                  >
                    {d}s
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-[#5A4733] dark:text-[#CEC2AF]">{t.cropAspect}</div>
              <div className="flex gap-1.5">
                {(['9:16', '1:1', '16:9'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setAspect(r)}
                    className={`flex-1 min-h-[34px] rounded-xl text-xs font-semibold border cursor-pointer ${
                      aspect === r
                        ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#8E5F1E]/12 dark:bg-[#DFB365]/15 text-[#7F5318] dark:text-[#DFB365]'
                        : 'border-[#8A6028]/16 dark:border-[#DFB365]/16 text-[#685847] dark:text-[#A89F8F]'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-[#5A4733] dark:text-[#CEC2AF]">{t.mergeTransitionLabel}</div>
              <select
                value={transition}
                onChange={(e) => setTransition(e.target.value as SlideTransition)}
                className="w-full min-h-[34px] px-2.5 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#141A2A] text-xs font-medium text-[#1E1610] dark:text-[#F6F0E4]"
              >
                <option value="fade">{t.trFade}</option>
                <option value="slideleft">{t.trSlideLeft}</option>
                <option value="slideright">{t.trSlideRight}</option>
                <option value="zoomin">{t.trZoomIn}</option>
              </select>
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 pb-safe border-t border-[#8A6028]/14 dark:border-[#DFB365]/12 flex items-center justify-end gap-2 bg-[#FAF5EC]/80 dark:bg-[#0B0F1A]">
          <button
            type="button"
            disabled={rendering}
            onClick={onClose}
            className="min-h-[40px] px-4 rounded-xl text-xs font-semibold text-[#685847] dark:text-[#A89F8F] cursor-pointer"
          >
            {t.cancel}
          </button>
          <button
            type="button"
            disabled={rendering || photos.length < 2}
            onClick={handleRender}
            className="btn-cinema inline-flex items-center gap-1.5 min-h-[40px] px-5 rounded-xl text-xs sm:text-sm font-semibold disabled:opacity-45 cursor-pointer"
          >
            {rendering ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{t.slideshowRendering.replace('{pct}', String(pct))}</span>
              </>
            ) : (
              <span>{t.slideshowCreateBtn}</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
