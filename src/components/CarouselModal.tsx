import React, {useEffect, useRef, useState} from 'react';
import {Columns, Download, Upload, X} from 'lucide-react';
import type {HistoryRecord} from '../types';
import type {TranslationKeys} from '../i18n';
import {formatSaveResultToast, saveToGalleryOrDownload, stripExtension} from '../utils/mediaUtils';

interface CarouselModalProps {
  open: boolean;
  onClose: () => void;
  t: TranslationKeys;
  initialImageFile?: File | null;
  onRecordHistory: (item: HistoryRecord, blob?: Blob) => void;
  onToast: (msg: string) => void;
}

export const CarouselModal: React.FC<CarouselModalProps> = ({
  open,
  onClose,
  t,
  initialImageFile,
  onRecordHistory,
  onToast,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [slideCount, setSlideCount] = useState<2 | 3 | 4>(3);
  const [ratio, setRatio] = useState<'4:5' | '1:1'>('4:5');
  const [exporting, setExporting] = useState(false);

  const lastInitialRef = useRef<File | null>(null);

  useEffect(() => {
    if (!open) return;
    if (initialImageFile && initialImageFile !== lastInitialRef.current) {
      lastInitialRef.current = initialImageFile;
      setFile(initialImageFile);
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
      setImgUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setImgUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  if (!open) return null;

  const sliceCanvas = async (idx: number): Promise<{blob: Blob; name: string; dims: string}> => {
    if (!file || !imgUrl) throw new Error('No photo selected');
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Decode failed'));
      el.src = imgUrl;
    });
    const slideW = 1080;
    const slideH = ratio === '4:5' ? 1350 : 1080;
    const totalW = slideW * slideCount;
    const totalH = slideH;

    const srcRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
    const dstRatio = totalW / totalH;
    let sw = img.naturalWidth;
    let sh = img.naturalHeight;
    let sx = 0;
    let sy = 0;
    if (srcRatio > dstRatio) {
      sw = img.naturalHeight * dstRatio;
      sx = (img.naturalWidth - sw) / 2;
    } else {
      sh = img.naturalWidth / dstRatio;
      sy = (img.naturalHeight - sh) / 2;
    }
    const segSrcW = sw / slideCount;
    const canvas = document.createElement('canvas');
    canvas.width = slideW;
    canvas.height = slideH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(img, sx + segSrcW * idx, sy, segSrcW, sh, 0, 0, slideW, slideH);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b && b.size > 0 ? resolve(b) : reject(new Error('Export failed'))),
        'image/jpeg',
        0.92,
      );
    });
    return {
      blob,
      name: `${stripExtension(file.name).slice(0, 20)}-slide-${idx + 1}.jpg`,
      dims: `${slideW} × ${slideH}`,
    };
  };

  const handleDownloadOne = async (idx: number) => {
    setExporting(true);
    try {
      const s = await sliceCanvas(idx);
      const res = await saveToGalleryOrDownload(s.blob, s.name);
      onRecordHistory(
        {
          id: `car_${Date.now()}_${idx}`,
          kind: 'photo',
          originalName: file?.name || 'carousel',
          outputName: s.name,
          format: 'JPG',
          originalSize: file?.size || 0,
          outputSize: s.blob.size,
          dimensions: s.dims,
          timestamp: Date.now(),
        },
        s.blob,
      );
      const msg = formatSaveResultToast(res, t, s.name, t.gallerySavedToast);
      if (msg) onToast(msg);
    } catch {
      onToast(t.saveFailedToast);
    } finally {
      setExporting(false);
    }
  };

  const handleDownloadAll = async () => {
    if (!file || !imgUrl) return;
    setExporting(true);
    let saved = 0;
    try {
      for (let i = 0; i < slideCount; i++) {
        const s = await sliceCanvas(i);
        const res = await saveToGalleryOrDownload(s.blob, s.name);
        onRecordHistory(
          {
            id: `car_${Date.now()}_${i}`,
            kind: 'photo',
            originalName: file.name,
            outputName: s.name,
            format: 'JPG',
            originalSize: file.size,
            outputSize: s.blob.size,
            dimensions: s.dims,
            timestamp: Date.now(),
          },
          s.blob,
        );
        if (res.method === 'native_needs_update') {
          onToast(t.nativeNeedsUpdateToast);
          return;
        }
        if (res.method !== 'failed' && res.method !== 'aborted') saved++;
        await new Promise((r) => setTimeout(r, 250));
      }
      if (saved > 0) {
        onToast(t.carouselSavedToast.replace('{count}', String(saved)));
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
        className="w-full max-w-2xl max-h-[92vh] sm:max-h-[90vh] flex flex-col rounded-t-3xl sm:rounded-3xl border border-[#8A6028]/25 dark:border-[#DFB365]/22 bg-[#FFFDF9] dark:bg-[#0E1320] shadow-2xl overflow-hidden animate-modal-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden w-10 h-1 rounded-full bg-[#8A6028]/25 dark:bg-[#DFB365]/25 mx-auto mt-2.5 shrink-0" />
        <div className="px-5 py-4 border-b border-[#8A6028]/14 dark:border-[#DFB365]/12 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-xl font-bold text-[#1E1610] dark:text-[#F6F0E4] flex items-center gap-2">
              <Columns className="w-5 h-5 text-[#8E5F1E] dark:text-[#DFB365] shrink-0" />
              <span className="truncate">{t.carouselTitle}</span>
            </h2>
            <p className="mt-1 text-xs text-[#685847] dark:text-[#A89F8F]">{t.carouselSubtitle}</p>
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
            accept="image/*"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) setFile(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="w-full inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-xl border border-[#8A6028]/25 dark:border-[#DFB365]/25 text-xs font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#EFE8DB]/60 dark:hover:bg-[#192136] cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            <span>{file ? file.name : t.carouselPickPhoto}</span>
          </button>

          {imgUrl && (
            <div className="relative rounded-2xl overflow-hidden border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-black">
              <div
                className="w-full overflow-hidden relative"
                style={{aspectRatio: ratio === '4:5' ? `${slideCount * 4} / 5` : `${slideCount} / 1`}}
              >
                <img src={imgUrl} alt="" className="w-full h-full object-cover" />
                <div
                  className="pointer-events-none absolute inset-0 grid"
                  style={{gridTemplateColumns: `repeat(${slideCount}, minmax(0, 1fr))`}}
                >
                  {Array.from({length: slideCount}).map((_, i) => (
                    <div
                      key={i}
                      className={`relative ${i > 0 ? 'border-l-2 border-dashed border-[#DFB365]' : ''}`}
                    >
                      <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/65 text-[10px] font-mono-num text-[#DFB365]">
                        {i + 1}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-[#5A4733] dark:text-[#CEC2AF]">{t.carouselSlidesLabel}</div>
              <div className="flex gap-1.5">
                {([2, 3, 4] as const).map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setSlideCount(n)}
                    className={`flex-1 min-h-[34px] rounded-xl text-xs font-semibold border cursor-pointer ${
                      slideCount === n
                        ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#8E5F1E]/12 dark:bg-[#DFB365]/15 text-[#7F5318] dark:text-[#DFB365]'
                        : 'border-[#8A6028]/16 dark:border-[#DFB365]/16 text-[#685847] dark:text-[#A89F8F]'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-[#5A4733] dark:text-[#CEC2AF]">{t.carouselRatioLabel}</div>
              <div className="flex gap-1.5">
                {(['4:5', '1:1'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRatio(r)}
                    className={`flex-1 min-h-[34px] rounded-xl text-xs font-semibold border cursor-pointer ${
                      ratio === r
                        ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#8E5F1E]/12 dark:bg-[#DFB365]/15 text-[#7F5318] dark:text-[#DFB365]'
                        : 'border-[#8A6028]/16 dark:border-[#DFB365]/16 text-[#685847] dark:text-[#A89F8F]'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {file && (
            <div className="flex flex-wrap gap-2">
              {Array.from({length: slideCount}).map((_, i) => (
                <button
                  key={i}
                  type="button"
                  disabled={exporting}
                  onClick={() => handleDownloadOne(i)}
                  className="inline-flex items-center gap-1 min-h-[34px] px-3 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 text-xs font-semibold text-[#4A3825] dark:text-[#EAE2D3] hover:border-[#8E5F1E] dark:hover:border-[#DFB365] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{t.carouselDownloadOne.replace('{n}', String(i + 1))}</span>
                </button>
              ))}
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
            {t.close}
          </button>
          <button
            type="button"
            disabled={!file || exporting}
            onClick={handleDownloadAll}
            className="btn-cinema inline-flex items-center gap-1.5 min-h-[40px] px-5 rounded-xl text-xs sm:text-sm font-semibold disabled:opacity-45 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>{t.carouselDownloadAll.replace('{count}', String(slideCount))}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
