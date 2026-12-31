import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  ArrowDown,
  ArrowUp,
  Download,
  LayoutGrid,
  MessageCircle,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type {HistoryRecord} from '../types';
import type {TranslationKeys} from '../i18n';
import {saveToGalleryOrDownload, shareToWhatsApp} from '../utils/mediaUtils';

type CollageLayout = 'grid' | 'side' | 'stack' | 'hero' | 'story';
type CollageBg = 'ivory' | 'dark' | 'batik_gold' | 'white';

interface CollagePhotoItem {
  id: string;
  file: File;
  url: string;
  img: HTMLImageElement;
}

interface CollageModalProps {
  open: boolean;
  onClose: () => void;
  t: TranslationKeys;
  onRecordHistory: (item: HistoryRecord, blob?: Blob) => void;
  onToast: (msg: string) => void;
}

interface SlotRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function drawRoundedImageCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  rect: SlotRect,
  radius: number,
) {
  const r = Math.min(radius, rect.w / 2, rect.h / 2);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(rect.x + r, rect.y);
  ctx.arcTo(rect.x + rect.w, rect.y, rect.x + rect.w, rect.y + rect.h, r);
  ctx.arcTo(rect.x + rect.w, rect.y + rect.h, rect.x, rect.y + rect.h, r);
  ctx.arcTo(rect.x, rect.y + rect.h, rect.x, rect.y, r);
  ctx.arcTo(rect.x, rect.y, rect.x + rect.w, rect.y, r);
  ctx.closePath();
  ctx.clip();

  const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
  const slotRatio = rect.w / Math.max(1, rect.h);
  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;

  if (imgRatio > slotRatio) {
    sw = img.naturalHeight * slotRatio;
    sx = (img.naturalWidth - sw) / 2;
  } else {
    sh = img.naturalWidth / slotRatio;
    sy = (img.naturalHeight - sh) / 2;
  }

  ctx.drawImage(img, sx, sy, sw, sh, rect.x, rect.y, rect.w, rect.h);
  ctx.restore();
}

function computeSlots(
  count: number,
  layout: CollageLayout,
  areaX: number,
  areaY: number,
  areaW: number,
  areaH: number,
  gap: number,
): SlotRect[] {
  const n = Math.max(1, Math.min(4, count));
  const halfW = (areaW - gap) / 2;
  const halfH = (areaH - gap) / 2;

  if (n === 1) {
    return [{x: areaX, y: areaY, w: areaW, h: areaH}];
  }

  if (layout === 'side') {
    const w = (areaW - gap * (n - 1)) / n;
    return Array.from({length: n}, (_, i) => ({
      x: areaX + i * (w + gap),
      y: areaY,
      w,
      h: areaH,
    }));
  }

  if (layout === 'stack' || layout === 'story') {
    if (layout === 'story' && n === 3) {
      return [
        {x: areaX, y: areaY, w: areaW, h: areaH * 0.56 - gap / 2},
        {x: areaX, y: areaY + areaH * 0.56 + gap / 2, w: halfW, h: areaH * 0.44 - gap / 2},
        {x: areaX + halfW + gap, y: areaY + areaH * 0.56 + gap / 2, w: halfW, h: areaH * 0.44 - gap / 2},
      ];
    }
    if (layout === 'story' && n === 4) {
      return [
        {x: areaX, y: areaY, w: halfW, h: halfH},
        {x: areaX + halfW + gap, y: areaY, w: halfW, h: halfH},
        {x: areaX, y: areaY + halfH + gap, w: halfW, h: halfH},
        {x: areaX + halfW + gap, y: areaY + halfH + gap, w: halfW, h: halfH},
      ];
    }
    const h = (areaH - gap * (n - 1)) / n;
    return Array.from({length: n}, (_, i) => ({
      x: areaX,
      y: areaY + i * (h + gap),
      w: areaW,
      h,
    }));
  }

  if (layout === 'hero') {
    const leftW = areaW * 0.58 - gap / 2;
    const rightX = areaX + leftW + gap;
    const rightW = areaW - leftW - gap;
    const rightCount = n - 1;
    const rightH = (areaH - gap * (rightCount - 1)) / rightCount;
    return [
      {x: areaX, y: areaY, w: leftW, h: areaH},
      ...Array.from({length: rightCount}, (_, i) => ({
        x: rightX,
        y: areaY + i * (rightH + gap),
        w: rightW,
        h: rightH,
      })),
    ];
  }

  // Default: 'grid'
  if (n === 2) {
    return [
      {x: areaX, y: areaY, w: halfW, h: areaH},
      {x: areaX + halfW + gap, y: areaY, w: halfW, h: areaH},
    ];
  }
  if (n === 3) {
    return [
      {x: areaX, y: areaY, w: areaW, h: halfH},
      {x: areaX, y: areaY + halfH + gap, w: halfW, h: halfH},
      {x: areaX + halfW + gap, y: areaY + halfH + gap, w: halfW, h: halfH},
    ];
  }
  return [
    {x: areaX, y: areaY, w: halfW, h: halfH},
    {x: areaX + halfW + gap, y: areaY, w: halfW, h: halfH},
    {x: areaX, y: areaY + halfH + gap, w: halfW, h: halfH},
    {x: areaX + halfW + gap, y: areaY + halfH + gap, w: halfW, h: halfH},
  ];
}

function drawBatikGoldFrame(ctx: CanvasRenderingContext2D, w: number, h: number) {
  // Deep indigo-night batik background
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#0C1220');
  grad.addColorStop(1, '#18141E');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle Kawung diamond motif across the frame background
  ctx.save();
  ctx.strokeStyle = 'rgba(223, 179, 101, 0.14)';
  ctx.lineWidth = Math.max(1, w * 0.0014);
  const step = Math.max(36, Math.round(Math.min(w, h) * 0.06));
  for (let y = 0; y <= h + step; y += step) {
    for (let x = 0; x <= w + step; x += step) {
      ctx.beginPath();
      ctx.ellipse(x, y, step * 0.19, step * 0.34, Math.PI / 4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(x, y, step * 0.19, step * 0.34, -Math.PI / 4, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();

  // Double antique-gold border
  const outer = Math.round(Math.min(w, h) * 0.022);
  const inner = Math.round(Math.min(w, h) * 0.032);
  ctx.strokeStyle = '#DFB365';
  ctx.lineWidth = Math.max(2, Math.round(Math.min(w, h) * 0.003));
  ctx.strokeRect(outer, outer, w - outer * 2, h - outer * 2);

  ctx.strokeStyle = 'rgba(223, 179, 101, 0.55)';
  ctx.lineWidth = Math.max(1, Math.round(Math.min(w, h) * 0.0014));
  ctx.strokeRect(inner, inner, w - inner * 2, h - inner * 2);

  // Small diamond corner ornaments
  const d = Math.max(6, Math.round(Math.min(w, h) * 0.01));
  const corners = [
    [inner, inner],
    [w - inner, inner],
    [inner, h - inner],
    [w - inner, h - inner],
  ];
  ctx.fillStyle = '#DFB365';
  for (const [cx, cy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx, cy - d);
    ctx.lineTo(cx + d, cy);
    ctx.lineTo(cx, cy + d);
    ctx.lineTo(cx - d, cy);
    ctx.closePath();
    ctx.fill();
  }
}

export const CollageModal: React.FC<CollageModalProps> = ({
  open,
  onClose,
  t,
  onRecordHistory,
  onToast,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [items, setItems] = useState<CollagePhotoItem[]>([]);
  const [layout, setLayout] = useState<CollageLayout>('grid');
  const [gap, setGap] = useState(14);
  const [radius, setRadius] = useState(16);
  const [bg, setBg] = useState<CollageBg>('batik_gold');
  const [saving, setSaving] = useState(false);
  const itemsRef = useRef<CollagePhotoItem[]>([]);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const renderCollage = useCallback(
    (targetCanvas: HTMLCanvasElement, targetW: number, targetH: number) => {
      targetCanvas.width = targetW;
      targetCanvas.height = targetH;
      const ctx = targetCanvas.getContext('2d');
      if (!ctx) return;

      if (bg === 'batik_gold') {
        drawBatikGoldFrame(ctx, targetW, targetH);
      } else if (bg === 'dark') {
        ctx.fillStyle = '#0A0F1C';
        ctx.fillRect(0, 0, targetW, targetH);
      } else if (bg === 'white') {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);
      } else {
        ctx.fillStyle = '#F7F2E8';
        ctx.fillRect(0, 0, targetW, targetH);
      }

      if (items.length === 0) return;

      const scale = targetW / 1200;
      const scaledGap = Math.round(gap * scale);
      const scaledRadius = Math.round(radius * scale);
      const outerPad =
        bg === 'batik_gold'
          ? Math.round(Math.min(targetW, targetH) * 0.055)
          : Math.max(scaledGap, Math.round(24 * scale));

      const slots = computeSlots(
        items.length,
        layout,
        outerPad,
        outerPad,
        targetW - outerPad * 2,
        targetH - outerPad * 2,
        scaledGap,
      );

      slots.forEach((rect, i) => {
        const item = items[i];
        if (!item) return;
        drawRoundedImageCover(ctx, item.img, rect, scaledRadius);
        if (bg === 'batik_gold') {
          ctx.save();
          ctx.strokeStyle = 'rgba(223, 179, 101, 0.45)';
          ctx.lineWidth = Math.max(1, Math.round(2 * scale));
          const r = Math.min(scaledRadius, rect.w / 2, rect.h / 2);
          ctx.beginPath();
          ctx.moveTo(rect.x + r, rect.y);
          ctx.arcTo(rect.x + rect.w, rect.y, rect.x + rect.w, rect.y + rect.h, r);
          ctx.arcTo(rect.x + rect.w, rect.y + rect.h, rect.x, rect.y + rect.h, r);
          ctx.arcTo(rect.x, rect.y + rect.h, rect.x, rect.y, r);
          ctx.arcTo(rect.x, rect.y, rect.x + rect.w, rect.y, r);
          ctx.closePath();
          ctx.stroke();
          ctx.restore();
        }
      });
    },
    [items, layout, gap, radius, bg],
  );

  useEffect(() => {
    if (!open || !canvasRef.current) return;
    const prevW = layout === 'story' ? 540 : 640;
    const prevH = layout === 'story' ? 960 : 640;
    renderCollage(canvasRef.current, prevW, prevH);
  }, [open, layout, renderCollage]);

  useEffect(() => {
    return () => {
      itemsRef.current.forEach((it) => URL.revokeObjectURL(it.url));
    };
  }, []);

  if (!open) return null;

  const handleAddFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const remaining = Math.max(0, 4 - items.length);
    const chosen = Array.from(fileList)
      .filter((f) => f.type.startsWith('image/'))
      .slice(0, remaining);
    if (chosen.length === 0) return;

    const loaded: CollagePhotoItem[] = [];
    for (const file of chosen) {
      const url = URL.createObjectURL(file);
      const img = await new Promise<HTMLImageElement | null>((resolve) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => resolve(null);
        el.src = url;
      });
      if (img) {
        loaded.push({
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          file,
          url,
          img,
        });
      } else {
        URL.revokeObjectURL(url);
      }
    }
    setItems((prev) => [...prev, ...loaded].slice(0, 4));
  };

  const handleRemove = (id: string) => {
    setItems((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target) URL.revokeObjectURL(target.url);
      return prev.filter((i) => i.id !== id);
    });
  };

  const handleMove = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= items.length) return;
    setItems((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(nextIdx, 0, moved);
      return copy;
    });
  };

  const exportBlob = async (): Promise<{blob: Blob; fileName: string; dims: string} | null> => {
    if (items.length < 2) {
      onToast(t.collageNeedTwo);
      return null;
    }
    const outW = layout === 'story' ? 1080 : 1200;
    const outH = layout === 'story' ? 1920 : 1200;
    const offscreen = document.createElement('canvas');
    renderCollage(offscreen, outW, outH);
    const blob = await new Promise<Blob | null>((resolve) =>
      offscreen.toBlob((b) => resolve(b), 'image/jpeg', 0.92),
    );
    offscreen.width = 0;
    offscreen.height = 0;
    if (!blob) return null;
    const fileName = `kolase-klipfoto-${items.length}foto.jpg`;
    return {blob, fileName, dims: `${outW}x${outH}`};
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const result = await exportBlob();
      if (!result) return;
      const saveRes = await saveToGalleryOrDownload(result.blob, result.fileName);
      onRecordHistory(
        {
          id: `col_${Date.now()}`,
          kind: 'photo',
          originalName: `Kolase (${items.length} foto)`,
          outputName: result.fileName,
          format: 'JPG',
          originalSize: items.reduce((s, it) => s + it.file.size, 0),
          outputSize: result.blob.size,
          dimensions: result.dims,
          hasBlob: true,
          mimeType: 'image/jpeg',
          timestamp: Date.now(),
        },
        result.blob,
      );
      if (saveRes.method === 'filesystem' && saveRes.location) {
        onToast(t.savedToFolderToast.replace('{path}', saveRes.location));
      } else if (saveRes.method === 'failed') {
        onToast(t.saveFailedToast);
      } else if (saveRes.method !== 'aborted') {
        onToast(t.collageSavedToast);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleShareWa = async () => {
    setSaving(true);
    try {
      const result = await exportBlob();
      if (!result) return;
      await shareToWhatsApp(
        result.blob,
        result.fileName,
        t.waPhotoTemplate.replace('{dim}', result.dims),
      );
    } finally {
      setSaving(false);
    }
  };

  const layouts: {id: CollageLayout; label: string}[] = [
    {id: 'grid', label: t.collageGrid},
    {id: 'side', label: t.collageSide},
    {id: 'stack', label: t.collageStack},
    {id: 'hero', label: t.collageHero},
    {id: 'story', label: t.collageStory},
  ];

  const bgs: {id: CollageBg; label: string; swatch: string}[] = [
    {id: 'batik_gold', label: t.collageBgBatik, swatch: 'bg-[#0C1220] border-[#DFB365]'},
    {id: 'ivory', label: t.collageBgIvory, swatch: 'bg-[#F7F2E8] border-[#8A6028]/30'},
    {id: 'white', label: t.collageBgWhite, swatch: 'bg-white border-slate-300'},
    {id: 'dark', label: t.collageBgDark, swatch: 'bg-[#0A0F1C] border-slate-700'},
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label={t.collageTitle}
    >
      <div className="cinema-card w-full max-w-4xl max-h-[92vh] rounded-3xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[#8A6028]/14 dark:border-[#DFB365]/14">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#8E5F1E]/12 dark:bg-[#DFB365]/15 flex items-center justify-center text-[#8E5F1E] dark:text-[#DFB365]">
              <LayoutGrid className="w-4.5 h-4.5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[#201812] dark:text-[#F4ECDF]">
                {t.collageTitle}
              </h3>
              <p className="text-xs text-[#685847] dark:text-[#A89F8F]">{t.collageSubtitle}</p>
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

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Preview Canvas */}
          <div className="lg:col-span-7 flex flex-col items-center justify-center rounded-2xl border border-[#8A6028]/16 dark:border-[#DFB365]/14 bg-[#EFE8DB]/55 dark:bg-[#090D18] p-4 min-h-[280px]">
            {items.length === 0 ? (
              <div className="text-center py-10 space-y-3">
                <p className="text-sm text-[#685847] dark:text-[#A89F8F] max-w-xs mx-auto">
                  {t.collageNeedTwo}
                </p>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="btn-cinema inline-flex items-center gap-2 min-h-[42px] px-5 rounded-xl text-sm font-semibold cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>{t.collagePickBtn}</span>
                </button>
              </div>
            ) : (
              <canvas
                ref={canvasRef}
                className="max-w-full max-h-[54vh] w-auto h-auto rounded-xl shadow-md"
              />
            )}
          </div>

          {/* Controls */}
          <div className="lg:col-span-5 space-y-4">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="sr-only"
              onChange={(e) => {
                handleAddFiles(e.target.files);
                e.target.value = '';
              }}
            />

            {/* Selected photos strip */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#3C2F22] dark:text-[#E7DFCE]">
                  {t.selectedFiles} ({items.length}/4)
                </span>
                {items.length < 4 && (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#8E5F1E] dark:text-[#DFB365] hover:underline cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t.collagePickBtn}</span>
                  </button>
                )}
              </div>
              {items.length > 0 && (
                <div className="space-y-1.5">
                  {items.map((item, idx) => (
                    <div
                      key={item.id}
                      className="flex items-center gap-2 rounded-xl border border-[#8A6028]/16 dark:border-[#DFB365]/14 bg-[#FFFDF9] dark:bg-[#131927] p-1.5"
                    >
                      <img
                        src={item.url}
                        alt={item.file.name}
                        className="w-10 h-10 rounded-lg object-cover shrink-0"
                      />
                      <span className="flex-1 text-xs truncate text-[#2E231A] dark:text-[#EAE2D3]">
                        {idx + 1}. {item.file.name}
                      </span>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMove(idx, -1)}
                        className="p-1.5 rounded-lg text-[#685847] dark:text-[#A89F8F] hover:bg-[#EFE8DB] dark:hover:bg-[#1D2538] disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === items.length - 1}
                        onClick={() => handleMove(idx, 1)}
                        className="p-1.5 rounded-lg text-[#685847] dark:text-[#A89F8F] hover:bg-[#EFE8DB] dark:hover:bg-[#1D2538] disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemove(item.id)}
                        className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Layout */}
            <div>
              <span className="block text-xs font-semibold text-[#3C2F22] dark:text-[#E7DFCE] mb-2">
                {t.collageLayoutLabel}
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {layouts.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => setLayout(l.id)}
                    className={`min-h-[36px] px-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                      layout === l.id
                        ? 'bg-[#8E5F1E] text-white border-[#8E5F1E] dark:bg-[#DFB365] dark:text-[#140F08] dark:border-[#DFB365]'
                        : 'border-[#8A6028]/18 dark:border-[#DFB365]/18 text-[#4D3E2E] dark:text-[#C8BFA9] hover:bg-[#F3E9D8] dark:hover:bg-[#1B2336]'
                    }`}
                  >
                    {l.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Background / Frame */}
            <div>
              <span className="block text-xs font-semibold text-[#3C2F22] dark:text-[#E7DFCE] mb-2">
                {t.collageBgLabel}
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {bgs.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setBg(b.id)}
                    className={`flex items-center gap-2 min-h-[36px] px-2.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                      bg === b.id
                        ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#FBF4E6] dark:bg-[#192136] text-[#7F5318] dark:text-[#DFB365]'
                        : 'border-[#8A6028]/18 dark:border-[#DFB365]/18 text-[#4D3E2E] dark:text-[#C8BFA9]'
                    }`}
                  >
                    <span className={`w-4 h-4 rounded-full border-2 shrink-0 ${b.swatch}`} />
                    <span className="truncate">{b.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Spacing & Radius sliders */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="text-[#4D3E2E] dark:text-[#C8BFA9] font-medium">{t.collageGap}</span>
                  <span className="font-mono-num text-[#685847] dark:text-[#A89F8F]">{gap}px</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={40}
                  value={gap}
                  onChange={(e) => setGap(Number(e.target.value))}
                  className="w-full accent-[#8E5F1E] dark:accent-[#DFB365]"
                />
              </div>
              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="text-[#4D3E2E] dark:text-[#C8BFA9] font-medium">{t.collageRadius}</span>
                  <span className="font-mono-num text-[#685847] dark:text-[#A89F8F]">{radius}px</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={40}
                  value={radius}
                  onChange={(e) => setRadius(Number(e.target.value))}
                  className="w-full accent-[#8E5F1E] dark:accent-[#DFB365]"
                />
              </div>
            </div>

            {/* Export Buttons */}
            <div className="flex flex-col sm:flex-row gap-2 pt-2">
              <button
                type="button"
                disabled={saving || items.length < 2}
                onClick={handleSave}
                className="btn-cinema flex-1 min-h-[44px] px-4 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-45 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>{t.collageSaveBtn}</span>
              </button>
              <button
                type="button"
                disabled={saving || items.length < 2}
                onClick={handleShareWa}
                className="min-h-[44px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-45 transition-colors cursor-pointer"
              >
                <MessageCircle className="w-4 h-4" />
                <span>{t.sendWhatsApp}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
