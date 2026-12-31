import React, {useEffect, useRef, useState} from 'react';
import {CheckCircle2, Download, Layers, Loader2, ShieldCheck, Trash2, Upload, X} from 'lucide-react';
import type {HistoryRecord, PhotoEditState} from '../types';
import type {TranslationKeys} from '../i18n';
import {preloadWatermarkImage, renderPhotoToCanvas} from '../utils/photoCanvas';
import {
  formatBytes,
  formatSaveResultToast,
  saveToGalleryOrDownload,
  stripExtension,
} from '../utils/mediaUtils';

export interface BatchPhotoModalProps {
  open: boolean;
  onClose: () => void;
  t: TranslationKeys;
  editState: PhotoEditState;
  exportFormat: 'image/jpeg' | 'image/png' | 'image/webp';
  exportQuality: number;
  maxEdge: number | null;
  targetBytes: number | null;
  onRecordHistory: (item: HistoryRecord, blob?: Blob) => void;
  onToast: (msg: string) => void;
}

interface BatchItem {
  id: string;
  file: File;
  thumbUrl: string;
  status: 'pending' | 'processing' | 'done' | 'error';
  outputBlob?: Blob;
  outputName?: string;
  dims?: string;
}

async function renderSingleBatchBlob(
  file: File,
  state: PhotoEditState,
  exportFormat: 'image/jpeg' | 'image/png' | 'image/webp',
  exportQuality: number,
  maxEdge: number | null,
  targetBytes: number | null,
  customBaseName?: string,
): Promise<{blob: Blob; fileName: string; dims: string}> {
  if (state.watermark?.enabled && state.watermark.type === 'image' && state.watermark.imageDataUrl) {
    await preloadWatermarkImage(state.watermark.imageDataUrl);
  }

  const objUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = objUrl;
    });

    // Apply color/filter/frame/watermark cleanly across varied aspect ratios without forcing the previous image's crop box
    const batchState: PhotoEditState = {
      ...state,
      crop: {x: 0, y: 0, w: 1, h: 1},
      aspectPreset: 'free',
      blurRegions: [],
      layers: [],
    };

    const canvasToBlob = (canvas: HTMLCanvasElement, mime: string, quality?: number) =>
      new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b && b.size > 0 ? resolve(b) : reject(new Error('Export failed'))),
          mime,
          quality,
        );
      });

    const effectiveFormat = targetBytes && exportFormat === 'image/png' ? 'image/jpeg' : exportFormat;
    const scaleTries = targetBytes ? [1, 0.85, 0.7, 0.55] : [1];
    let finalBlob: Blob | null = null;
    let outDims = '';

    for (const edgeFactor of scaleTries) {
      const offscreen = document.createElement('canvas');
      const scaledEdge = maxEdge
        ? Math.round(maxEdge * edgeFactor)
        : edgeFactor < 1
          ? Math.round(Math.max(img.naturalWidth, img.naturalHeight) * edgeFactor)
          : null;
      renderPhotoToCanvas(img, batchState, offscreen, {maxEdge: scaledEdge, skipLayers: true});
      outDims = `${offscreen.width} × ${offscreen.height}`;
      try {
        if (!targetBytes) {
          finalBlob = await canvasToBlob(
            offscreen,
            effectiveFormat,
            effectiveFormat === 'image/png' ? undefined : exportQuality / 100,
          );
          break;
        }
        const initialQ = Math.min(0.92, exportQuality / 100);
        let candidate = await canvasToBlob(offscreen, effectiveFormat, initialQ);
        if (candidate.size <= targetBytes) {
          finalBlob = candidate;
          break;
        }
        let low = 0.25;
        let high = initialQ;
        let bestFit: Blob | null = null;
        for (let step = 0; step < 5; step++) {
          const mid = (low + high) / 2;
          const trial = await canvasToBlob(offscreen, effectiveFormat, mid);
          if (trial.size <= targetBytes) {
            bestFit = trial;
            low = mid;
          } else {
            high = mid;
          }
          candidate = trial;
        }
        finalBlob = bestFit || candidate;
        if (bestFit) break;
      } finally {
        offscreen.width = 0;
        offscreen.height = 0;
      }
    }

    if (!finalBlob) throw new Error('Batch export produced empty file');
    const actualExt =
      finalBlob.type === 'image/png' ? 'png' : finalBlob.type === 'image/webp' ? 'webp' : 'jpg';
    const safeBase = customBaseName?.trim()
      ? customBaseName
          .trim()
          .replace(/[^a-zA-Z0-9._-]+/g, '-')
          .replace(/^-+|-+$/g, '')
      : '';
    return {
      blob: finalBlob,
      fileName: safeBase ? `${safeBase}.${actualExt}` : `${stripExtension(file.name)}-batch.${actualExt}`,
      dims: outDims,
    };
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

export const BatchPhotoModal: React.FC<BatchPhotoModalProps> = ({
  open,
  onClose,
  t,
  editState,
  exportFormat,
  exportQuality,
  maxEdge,
  targetBytes,
  onRecordHistory,
  onToast,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<BatchItem[]>([]);
  const [running, setRunning] = useState(false);
  const [renamePrefix, setRenamePrefix] = useState('');
  const itemsRef = useRef<BatchItem[]>(items);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    return () => {
      itemsRef.current.forEach((it) => URL.revokeObjectURL(it.thumbUrl));
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !running) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, running, onClose]);

  if (!open) return null;

  const handleAddFiles = (list: FileList | null) => {
    if (!list) return;
    const valid = Array.from(list).filter((f) => f.type.startsWith('image/'));
    if (!valid.length) return;
    const next: BatchItem[] = valid.map((file, i) => ({
      id: `b_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 5)}`,
      file,
      thumbUrl: URL.createObjectURL(file),
      status: 'pending',
    }));
    setItems((prev) => [...prev, ...next].slice(0, 30));
  };

  const handleRemove = (id: string) => {
    setItems((prev) => {
      const found = prev.find((i) => i.id === id);
      if (found) URL.revokeObjectURL(found.thumbUrl);
      return prev.filter((i) => i.id !== id);
    });
  };

  const handleClear = () => {
    items.forEach((i) => URL.revokeObjectURL(i.thumbUrl));
    setItems([]);
  };

  const handleRunBatch = async () => {
    if (!items.length || running) return;
    setRunning(true);
    let doneCount = 0;

    const cleanPrefix = renamePrefix
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '');

    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      if (item.status === 'done' && item.outputBlob) {
        doneCount += 1;
        continue;
      }
      setItems((prev) => prev.map((it) => (it.id === item.id ? {...it, status: 'processing'} : it)));
      try {
        const customBase = cleanPrefix
          ? `${cleanPrefix}-${String(idx + 1).padStart(2, '0')}`
          : undefined;
        const res = await renderSingleBatchBlob(
          item.file,
          editState,
          exportFormat,
          exportQuality,
          maxEdge,
          targetBytes,
          customBase,
        );
        doneCount += 1;
        setItems((prev) =>
          prev.map((it) =>
            it.id === item.id
              ? {
                  ...it,
                  status: 'done',
                  outputBlob: res.blob,
                  outputName: res.fileName,
                  dims: res.dims,
                }
              : it,
          ),
        );
        onRecordHistory(
          {
            id: `batch_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            kind: 'photo',
            originalName: item.file.name,
            outputName: res.fileName,
            format: res.fileName.split('.').pop()?.toUpperCase() || 'JPG',
            originalSize: item.file.size,
            outputSize: res.blob.size,
            dimensions: res.dims,
            timestamp: Date.now(),
          },
          res.blob,
        );
      } catch {
        setItems((prev) => prev.map((it) => (it.id === item.id ? {...it, status: 'error'} : it)));
      }
      await new Promise((r) => setTimeout(r, 0));
    }

    setRunning(false);
    if (doneCount > 0) {
      onToast(t.batchDoneToast.replace('{count}', String(doneCount)));
    }
  };

  const handleDownloadOne = async (item: BatchItem) => {
    if (!item.outputBlob || !item.outputName) return;
    const res = await saveToGalleryOrDownload(item.outputBlob, item.outputName);
    const msg = formatSaveResultToast(res, t, item.outputName, t.gallerySavedToast);
    if (msg) onToast(msg);
  };

  const handleDownloadAll = async () => {
    const done = items.filter((i) => i.status === 'done' && i.outputBlob && i.outputName);
    let savedCount = 0;
    let needsUpdate = false;
    for (const item of done) {
      if (item.outputBlob && item.outputName) {
        const res = await saveToGalleryOrDownload(item.outputBlob, item.outputName);
        if (res.method === 'native_needs_update') {
          needsUpdate = true;
          break;
        }
        if (res.method !== 'failed' && res.method !== 'aborted') savedCount += 1;
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    if (needsUpdate) {
      onToast(t.nativeNeedsUpdateToast);
    } else if (savedCount > 0) {
      onToast(t.batchDoneToast.replace('{count}', String(savedCount)));
    }
  };

  const doneCount = items.filter((i) => i.status === 'done').length;
  const processedCount = items.filter((i) => i.status === 'done' || i.status === 'error').length;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget && !running) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/60 backdrop-blur-sm animate-backdrop-in"
    >
      <div className="w-full max-w-2xl max-h-[90vh] sm:max-h-[88vh] flex flex-col rounded-t-3xl sm:rounded-3xl border border-[#8A6028]/25 dark:border-[#DFB365]/22 bg-[#FFFDF9] dark:bg-[#0E1320] shadow-2xl overflow-hidden animate-modal-in">
        {/* Mobile grab handle */}
        <div className="flex justify-center pt-2.5 pb-0.5 sm:hidden shrink-0">
          <div className="w-10 h-1 rounded-full bg-[#8A6028]/25 dark:bg-[#DFB365]/25" />
        </div>
        {/* Header */}
        <div className="px-5 py-3.5 sm:py-4 border-b border-[#8A6028]/14 dark:border-[#DFB365]/12 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-xl font-bold text-[#1E1610] dark:text-[#F6F0E4] flex items-center gap-2">
              <Layers className="w-5 h-5 text-[#8E5F1E] dark:text-[#DFB365] shrink-0" />
              <span className="truncate">{t.batchTitle}</span>
            </h2>
            <p className="mt-1 text-xs text-[#685847] dark:text-[#A89F8F]">
              {t.batchSubtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="w-9 h-9 rounded-xl border border-[#8A6028]/18 dark:border-[#DFB365]/16 flex items-center justify-center text-[#5A4733] dark:text-[#D5C9B6] hover:bg-[#EFE8DB]/60 dark:hover:bg-[#192136] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#F7F1E5] dark:bg-[#151C2E] border border-[#8A6028]/14 dark:border-[#DFB365]/14 px-3.5 py-2.5 text-xs text-[#5A4733] dark:text-[#CEC2AF]">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
              <span>{t.batchAppliedHint}</span>
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>{t.stripMetaBadge}</span>
              </span>
            </div>
            <input
              ref={inputRef}
              type="file"
              accept="image/*"
              multiple
              className="sr-only"
              onChange={(e) => {
                handleAddFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={running}
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-xl border border-[#8A6028]/24 dark:border-[#DFB365]/24 bg-[#FFFDF9] dark:bg-[#0E1320] text-[#7F5318] dark:text-[#DFB365] font-semibold cursor-pointer hover:bg-[#F3E9D8] dark:hover:bg-[#1C253B]"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{t.batchPickBtn}</span>
            </button>
          </div>

          {items.length > 0 && (
            <div className="rounded-2xl border border-[#8A6028]/14 dark:border-[#DFB365]/14 bg-[#FAF5EC]/70 dark:bg-[#12192B] px-3.5 py-3 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="batch-photo-rename-prefix"
                  className="text-xs font-semibold text-[#3E3024] dark:text-[#EAE2D3]"
                >
                  {t.batchRenameTitle}
                </label>
                {renamePrefix.trim() && (
                  <span className="text-[11px] font-mono-num text-[#8E5F1E] dark:text-[#DFB365]">
                    {t.batchRenamePreview}:{' '}
                    {`${renamePrefix
                      .trim()
                      .replace(/[^a-zA-Z0-9._-]+/g, '-')
                      .replace(/^-+|-+$/g, '') || 'foto'}-01.${
                      exportFormat === 'image/png' ? 'png' : exportFormat === 'image/webp' ? 'webp' : 'jpg'
                    }`}
                  </span>
                )}
              </div>
              <input
                id="batch-photo-rename-prefix"
                type="text"
                value={renamePrefix}
                disabled={running}
                onChange={(e) => setRenamePrefix(e.target.value)}
                placeholder={t.batchRenamePlaceholder}
                className="w-full min-h-[38px] px-3 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#0E1320] text-xs text-[#1E1610] dark:text-[#F6F0E4] placeholder:text-[#8E7D6A] dark:placeholder:text-[#7F776A] focus:outline-none focus:border-[#8E5F1E] dark:focus:border-[#DFB365]"
              />
              <p className="text-[11px] text-[#685847] dark:text-[#A89F8F]">{t.batchRenameHint}</p>
            </div>
          )}

          {items.length === 0 ? (
            <div className="rounded-2xl border-2 border-dashed border-[#8A6028]/22 dark:border-[#DFB365]/18 py-12 px-4 text-center text-sm text-[#685847] dark:text-[#A89F8F]">
              {t.batchEmpty}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {items.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center gap-3 p-2.5 rounded-2xl border border-[#8A6028]/15 dark:border-[#DFB365]/14 bg-[#FFFDF9] dark:bg-[#111829]"
                >
                  <img
                    src={item.thumbUrl}
                    alt={item.file.name}
                    className="w-12 h-12 rounded-xl object-cover bg-[#EFE8DB] dark:bg-[#1A2236] shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-[#1E1610] dark:text-[#F6F0E4] truncate">
                      {item.file.name}
                    </div>
                    <div className="text-[11px] font-mono-num text-[#685847] dark:text-[#A89F8F] truncate">
                      {item.status === 'done' && item.outputBlob
                        ? `${formatBytes(item.outputBlob.size)} · ${item.dims}`
                        : formatBytes(item.file.size)}
                    </div>
                  </div>

                  {item.status === 'processing' && (
                    <Loader2 className="w-4 h-4 animate-spin text-[#8E5F1E] dark:text-[#DFB365] shrink-0" />
                  )}
                  {item.status === 'done' && (
                    <button
                      type="button"
                      onClick={() => handleDownloadOne(item)}
                      className="inline-flex items-center gap-1 min-h-[30px] px-2.5 rounded-lg bg-[#16A34A]/15 text-[#15803D] dark:text-[#4ADE80] text-[11px] font-semibold cursor-pointer shrink-0"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{t.download}</span>
                    </button>
                  )}
                  {item.status === 'error' && (
                    <span className="text-[11px] font-semibold text-red-600 dark:text-red-400 shrink-0">
                      {t.batchItemFailed}
                    </span>
                  )}
                  {item.status === 'pending' && !running && (
                    <button
                      type="button"
                      onClick={() => handleRemove(item.id)}
                      aria-label={t.delete}
                      className="p-1.5 text-[#7A6957] hover:text-red-600 dark:hover:text-red-400 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 pt-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))] border-t border-[#8A6028]/14 dark:border-[#DFB365]/12 flex flex-wrap items-center justify-between gap-2 bg-[#FAF5EC]/80 dark:bg-[#0B0F1A]">
          <button
            type="button"
            disabled={running || !items.length}
            onClick={handleClear}
            className="text-xs font-medium text-[#685847] dark:text-[#A89F8F] hover:text-red-600 dark:hover:text-red-400 disabled:opacity-40 cursor-pointer"
          >
            {t.batchClearBtn}
          </button>

          <div className="flex items-center gap-2">
            {doneCount > 1 && (
              <button
                type="button"
                onClick={handleDownloadAll}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl border border-[#8A6028]/24 dark:border-[#DFB365]/24 text-xs font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#EFE8DB]/60 dark:hover:bg-[#192136] cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>{t.batchDownloadAll}</span>
              </button>
            )}
            <button
              type="button"
              disabled={running || items.length === 0}
              onClick={handleRunBatch}
              className="btn-cinema inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl text-xs sm:text-sm font-semibold disabled:opacity-45 cursor-pointer"
            >
              {running ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>
                    {t.batchProcessing
                      .replace('{done}', String(processedCount))
                      .replace('{total}', String(items.length))}
                  </span>
                </>
              ) : (
                <span>{t.batchStartBtn.replace('{count}', String(items.length))}</span>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
