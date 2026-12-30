import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  Crop,
  Download,
  Eye,
  FlipHorizontal,
  FlipVertical,
  Image as ImageIcon,
  MessageCircle,
  Palette,
  Redo2,
  RotateCcw,
  RotateCw,
  Sliders,
  Smile,
  Trash2,
  Type,
  Undo2,
  Upload,
} from 'lucide-react';
import type {
  CropRect,
  EditorLayer,
  FilterPresetId,
  HistoryRecord,
  PhotoEditState,
  StickerLayer,
  TextLayer,
} from '../types';
import type {TranslationKeys} from '../i18n';
import {
  buildPreviewFilterOnly,
  computeOutputDimensions,
  DEFAULT_ADJUSTMENTS,
  DEFAULT_EDIT_STATE,
  FILTER_PRESETS,
  getRotatedBounds,
  renderPhotoToCanvas,
} from '../utils/photoCanvas';
import {
  formatBytes,
  saveToGalleryOrDownload,
  shareToWhatsApp,
  stripExtension,
} from '../utils/mediaUtils';

interface PhotoEditorProps {
  t: TranslationKeys;
  onRecordHistory: (item: HistoryRecord) => void;
  onToast: (msg: string) => void;
}

type ToolTab = 'crop' | 'rotate' | 'filter' | 'adjust' | 'text' | 'sticker' | 'export';

const SAMPLE_PHOTOS = [
  {
    id: 'coast',
    url: '/src/assets/images/sample_photo_coast_1798592316917.jpg',
    fileName: 'pantai-tropis.jpg',
  },
  {
    id: 'coffee',
    url: '/src/assets/images/sample_photo_coffee_1798592316552.jpg',
    fileName: 'kopi-kafe.jpg',
  },
];

const TEXT_COLORS = ['#FFFFFF', '#111827', '#EF4444', '#F59E0B', '#10B981', '#2563EB', '#EC4899'];
const TEXT_BG_COLORS = ['', 'rgba(17,24,39,0.78)', 'rgba(255,255,255,0.88)', '#2563EB', '#16A34A', '#DC2626', '#F59E0B'];
const FONT_FAMILIES = [
  {label: 'Modern', value: '"Plus Jakarta Sans", sans-serif'},
  {label: 'Serif', value: 'Georgia, serif'},
  {label: 'Mono', value: '"JetBrains Mono", monospace'},
  {label: 'Bold', value: 'Impact, "Arial Black", sans-serif'},
];

const EMOJI_STICKERS = ['❤️', '⭐', '🔥', '😍', '🎉', '📸', '✨', '👍', '🌴', '☕', '🚀', '💯'];
const LABEL_STICKERS = [
  {content: 'MANTAP!', bg: '#2563EB', text: '#FFFFFF'},
  {content: 'KEREN!', bg: '#16A34A', text: '#FFFFFF'},
  {content: 'PROMO', bg: '#DC2626', text: '#FFFFFF'},
  {content: 'BARU!', bg: '#F59E0B', text: '#111827'},
  {content: 'LIBURAN', bg: '#0EA5E9', text: '#FFFFFF'},
  {content: 'FAVORIT', bg: '#EC4899', text: '#FFFFFF'},
];

const ASPECT_RATIOS: {id: string; label: string; ratio: number | null}[] = [
  {id: 'free', label: 'Bebas', ratio: null},
  {id: '1:1', label: '1:1', ratio: 1},
  {id: '4:5', label: '4:5', ratio: 4 / 5},
  {id: '16:9', label: '16:9', ratio: 16 / 9},
  {id: '9:16', label: '9:16', ratio: 9 / 16},
  {id: '4:3', label: '4:3', ratio: 4 / 3},
];

type ExportResId = 'original' | '4k' | 'fhd' | 'hd' | 'social' | 'compact';

export const PhotoEditor: React.FC<PhotoEditorProps> = ({t, onRecordHistory, onToast}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const canvasContainerRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);

  const [photoSrc, setPhotoSrc] = useState<string | null>(null);
  const [photoName, setPhotoName] = useState<string>('foto-edit.jpg');
  const [photoNaturalSize, setPhotoNaturalSize] = useState<{w: number; h: number}>({w: 0, h: 0});
  const [originalFileSize, setOriginalFileSize] = useState<number>(0);

  // Undo / Redo history stacks
  const [past, setPast] = useState<PhotoEditState[]>([]);
  const [present, setPresent] = useState<PhotoEditState>(() => structuredClone(DEFAULT_EDIT_STATE));
  const [future, setFuture] = useState<PhotoEditState[]>([]);

  const [activeTool, setActiveTool] = useState<ToolTab>('filter');
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [compareOriginal, setCompareOriginal] = useState(false);
  const [newText, setNewText] = useState('');
  const [exportRes, setExportRes] = useState<ExportResId>('original');
  const [exportFormat, setExportFormat] = useState<'image/jpeg' | 'image/png' | 'image/webp'>('image/jpeg');
  const [exportQuality, setExportQuality] = useState<number>(92);
  const [isExporting, setIsExporting] = useState(false);

  // Drag state for layers or crop box
  const dragRef = useRef<{
    kind: 'layer' | 'crop-move' | 'crop-nw' | 'crop-ne' | 'crop-sw' | 'crop-se';
    layerId?: string;
    startX: number;
    startY: number;
    origLayerX?: number;
    origLayerY?: number;
    origCrop?: CropRect;
    snapshotBeforeDrag: PhotoEditState;
  } | null>(null);

  const prevObjectUrlRef = useRef<string | null>(null);
  const textEditSnapRef = useRef<PhotoEditState | null>(null);
  const presentRef = useRef<PhotoEditState>(present);
  useEffect(() => {
    presentRef.current = present;
  }, [present]);

  useEffect(() => {
    return () => {
      if (prevObjectUrlRef.current && prevObjectUrlRef.current.startsWith('blob:')) {
        URL.revokeObjectURL(prevObjectUrlRef.current);
      }
    };
  }, []);

  // Pure undo/redo state transitions (no nested state updater side effects)
  const commitState = useCallback(
    (updater: (prev: PhotoEditState) => PhotoEditState) => {
      const prev = presentRef.current;
      const next = updater(structuredClone(prev));
      setPast((p) => [...p.slice(-39), structuredClone(prev)]);
      setFuture([]);
      setPresent(next);
      presentRef.current = next;
    },
    [],
  );

  // Live preview update (without spamming undo stack during continuous slider drags)
  const updateLive = useCallback((updater: (prev: PhotoEditState) => PhotoEditState) => {
    setPresent((prev) => {
      const next = updater(structuredClone(prev));
      presentRef.current = next;
      return next;
    });
  }, []);

  const pushSnapshot = useCallback((snap: PhotoEditState) => {
    setPast((p) => [...p.slice(-39), structuredClone(snap)]);
    setFuture([]);
  }, []);

  const sliderSnapRef = useRef<PhotoEditState | null>(null);

  const handleUndo = useCallback(() => {
    if (past.length === 0) return;
    const previous = past[past.length - 1];
    const current = presentRef.current;
    setPast(past.slice(0, -1));
    setFuture((f) => [structuredClone(current), ...f.slice(0, 39)]);
    setPresent(previous);
    presentRef.current = previous;
  }, [past]);

  const handleRedo = useCallback(() => {
    if (future.length === 0) return;
    const next = future[0];
    const current = presentRef.current;
    setFuture(future.slice(1));
    setPast((p) => [...p.slice(-39), structuredClone(current)]);
    setPresent(next);
    presentRef.current = next;
  }, [future]);

  // Keyboard shortcuts for Undo / Redo
  useEffect(() => {
    if (!photoSrc) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [photoSrc, handleUndo, handleRedo]);

  // Load image into HTMLImageElement and revoke previous blob URL to avoid leaks
  const loadPhotoUrl = (url: string, name: string, fileSize = 0) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (
        prevObjectUrlRef.current &&
        prevObjectUrlRef.current !== url &&
        prevObjectUrlRef.current.startsWith('blob:')
      ) {
        URL.revokeObjectURL(prevObjectUrlRef.current);
      }
      prevObjectUrlRef.current = url;
      imageRef.current = img;
      setPhotoNaturalSize({w: img.naturalWidth, h: img.naturalHeight});
      setPhotoSrc(url);
      setPhotoName(name);
      setOriginalFileSize(fileSize);
      const resetState = structuredClone(DEFAULT_EDIT_STATE);
      setPresent(resetState);
      presentRef.current = resetState;
      setPast([]);
      setFuture([]);
      setSelectedLayerId(null);
      setActiveTool('filter');
    };
    img.onerror = () => {
      if (url.startsWith('blob:')) URL.revokeObjectURL(url);
      onToast(t.photoLoadError);
    };
    img.src = url;
  };

  const handleFileChange = (fileList: FileList | null) => {
    const file = fileList?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    const url = URL.createObjectURL(file);
    loadPhotoUrl(url, file.name, file.size);
  };

  const handleSampleClick = async (sample: (typeof SAMPLE_PHOTOS)[number]) => {
    try {
      const res = await fetch(sample.url);
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      loadPhotoUrl(objUrl, sample.fileName, blob.size);
    } catch {
      loadPhotoUrl(sample.url, sample.fileName, 450_000);
    }
  };

  // Re-render canvas on next animation frame whenever state/tool changes for smooth 60fps slider drags
  useEffect(() => {
    const canvas = canvasRef.current;
    const img = imageRef.current;
    if (!canvas || !img || !photoSrc) return;

    const rafId = requestAnimationFrame(() => {
      renderPhotoToCanvas(img, present, canvas, {
        maxEdge: 1400,
        skipCrop: activeTool === 'crop',
        skipLayers: activeTool === 'crop',
        selectedLayerId: activeTool === 'text' || activeTool === 'sticker' ? selectedLayerId : null,
        compareOriginal,
      });
    });
    return () => cancelAnimationFrame(rafId);
  }, [photoSrc, present, activeTool, selectedLayerId, compareOriginal]);

  // Apply crop aspect preset
  const applyAspectPreset = (presetId: string, ratio: number | null) => {
    if (!ratio || !photoNaturalSize.w) {
      commitState((prev) => ({
        ...prev,
        aspectPreset: 'free',
        crop: presetId === 'free' ? prev.crop : {x: 0, y: 0, w: 1, h: 1},
      }));
      return;
    }

    const rotated = getRotatedBounds(photoNaturalSize.w, photoNaturalSize.h, present.rotation90);
    const frameAspect = rotated.w / rotated.h;

    let w = 1;
    let h = 1;
    if (frameAspect > ratio) {
      w = ratio / frameAspect;
      h = 1;
    } else {
      w = 1;
      h = frameAspect / ratio;
    }
    const x = (1 - w) / 2;
    const y = (1 - h) / 2;
    commitState((prev) => ({...prev, aspectPreset: presetId, crop: {x, y, w, h}}));
  };

  // Pointer drag handling for crop box and text/sticker layers
  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activeTool !== 'text' && activeTool !== 'sticker') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;

    // Hit-test layers from top to bottom
    for (let i = present.layers.length - 1; i >= 0; i--) {
      const layer = present.layers[i];
      if (Math.abs(nx - layer.x) < 0.16 && Math.abs(ny - layer.y) < 0.11) {
        setSelectedLayerId(layer.id);
        canvas.setPointerCapture(e.pointerId);
        dragRef.current = {
          kind: 'layer',
          layerId: layer.id,
          startX: e.clientX,
          startY: e.clientY,
          origLayerX: layer.x,
          origLayerY: layer.y,
          snapshotBeforeDrag: structuredClone(present),
        };
        return;
      }
    }
    setSelectedLayerId(null);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.kind !== 'layer' || !drag.layerId) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dx = (e.clientX - drag.startX) / rect.width;
    const dy = (e.clientY - drag.startY) / rect.height;
    const newX = Math.max(0.05, Math.min(0.95, (drag.origLayerX ?? 0.5) + dx));
    const newY = Math.max(0.05, Math.min(0.95, (drag.origLayerY ?? 0.5) + dy));

    updateLive((prev) => ({
      ...prev,
      layers: prev.layers.map((l) => (l.id === drag.layerId ? {...l, x: newX, y: newY} : l)),
    }));
  };

  const handleCanvasPointerUp = () => {
    const drag = dragRef.current;
    if (drag) {
      pushSnapshot(drag.snapshotBeforeDrag);
      dragRef.current = null;
    }
  };

  // Crop overlay dragging
  const startCropDrag = (
    e: React.PointerEvent,
    kind: 'crop-move' | 'crop-nw' | 'crop-ne' | 'crop-sw' | 'crop-se',
  ) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      kind,
      startX: e.clientX,
      startY: e.clientY,
      origCrop: {...present.crop},
      snapshotBeforeDrag: structuredClone(present),
    };
  };

  const moveCropDrag = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || !drag.origCrop || drag.kind === 'layer') return;
    const container = canvasContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const dx = (e.clientX - drag.startX) / rect.width;
    const dy = (e.clientY - drag.startY) / rect.height;
    const c = drag.origCrop;
    const minSize = 0.14;

    let {x, y, w, h} = c;
    if (drag.kind === 'crop-move') {
      x = Math.max(0, Math.min(1 - w, c.x + dx));
      y = Math.max(0, Math.min(1 - h, c.y + dy));
    } else if (drag.kind === 'crop-nw') {
      const right = c.x + c.w;
      const bottom = c.y + c.h;
      x = Math.max(0, Math.min(right - minSize, c.x + dx));
      y = Math.max(0, Math.min(bottom - minSize, c.y + dy));
      w = right - x;
      h = bottom - y;
    } else if (drag.kind === 'crop-ne') {
      const bottom = c.y + c.h;
      w = Math.max(minSize, Math.min(1 - c.x, c.w + dx));
      y = Math.max(0, Math.min(bottom - minSize, c.y + dy));
      h = bottom - y;
    } else if (drag.kind === 'crop-sw') {
      const right = c.x + c.w;
      x = Math.max(0, Math.min(right - minSize, c.x + dx));
      w = right - x;
      h = Math.max(minSize, Math.min(1 - c.y, c.h + dy));
    } else if (drag.kind === 'crop-se') {
      w = Math.max(minSize, Math.min(1 - c.x, c.w + dx));
      h = Math.max(minSize, Math.min(1 - c.y, c.h + dy));
    }

    updateLive((prev) => ({...prev, aspectPreset: 'free', crop: {x, y, w, h}}));
  };

  const endCropDrag = () => {
    const drag = dragRef.current;
    if (drag && drag.kind !== 'layer') {
      pushSnapshot(drag.snapshotBeforeDrag);
      dragRef.current = null;
    }
  };

  const addTextLayer = () => {
    const content = newText.trim() || 'KlipFoto';
    const layer: TextLayer = {
      id: `txt_${Date.now()}`,
      type: 'text',
      text: content,
      x: 0.5,
      y: 0.5,
      fontSize: 52,
      color: '#FFFFFF',
      bgColor: 'rgba(17,24,39,0.72)',
      fontFamily: FONT_FAMILIES[0].value,
      bold: true,
      rotation: 0,
    };
    commitState((prev) => ({...prev, layers: [...prev.layers, layer]}));
    setSelectedLayerId(layer.id);
    setNewText('');
  };

  const addStickerLayer = (sticker: {content: string; label?: boolean; bgColor?: string; textColor?: string}) => {
    const layer: StickerLayer = {
      id: `stk_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      type: 'sticker',
      content: sticker.content,
      label: sticker.label,
      bgColor: sticker.bgColor,
      textColor: sticker.textColor,
      x: 0.5,
      y: 0.5,
      scale: 1.0,
      rotation: 0,
    };
    commitState((prev) => ({...prev, layers: [...prev.layers, layer]}));
    setSelectedLayerId(layer.id);
  };

  const selectedLayer: EditorLayer | undefined = present.layers.find((l) => l.id === selectedLayerId);

  const deleteSelectedLayer = () => {
    if (!selectedLayerId) return;
    commitState((prev) => ({
      ...prev,
      layers: prev.layers.filter((l) => l.id !== selectedLayerId),
    }));
    setSelectedLayerId(null);
  };

  const getMaxEdge = (res: ExportResId): number | null => {
    switch (res) {
      case 'original':
        return null;
      case '4k':
        return 3840;
      case 'fhd':
        return 1920;
      case 'hd':
        return 1280;
      case 'social':
        return 1080;
      case 'compact':
        return 720;
    }
  };

  const renderExportBlob = async (): Promise<{blob: Blob; fileName: string; dims: string}> => {
    const img = imageRef.current;
    if (!img) throw new Error('No image loaded');

    const offscreen = document.createElement('canvas');
    const maxEdge = getMaxEdge(exportRes);
    renderPhotoToCanvas(img, present, offscreen, {maxEdge});

    const outDims = `${offscreen.width} × ${offscreen.height}`;
    const q = exportFormat === 'image/png' ? undefined : exportQuality / 100;

    let blob: Blob;
    try {
      blob = await new Promise<Blob>((resolve, reject) => {
        offscreen.toBlob(
          (b) => (b && b.size > 0 ? resolve(b) : reject(new Error('Failed to export image'))),
          exportFormat,
          q,
        );
      });
    } finally {
      // Immediately release backing bitmap memory on mobile
      offscreen.width = 0;
      offscreen.height = 0;
    }

    const actualExt =
      blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg';
    const fileName = `${stripExtension(photoName)}-edited.${actualExt}`;

    return {
      blob,
      fileName,
      dims: outDims,
    };
  };

  const handleSaveGallery = async () => {
    setIsExporting(true);
    try {
      const {blob, fileName, dims} = await renderExportBlob();
      const result = await saveToGalleryOrDownload(blob, fileName);
      onRecordHistory({
        id: `photo_${Date.now()}`,
        kind: 'photo',
        originalName: photoName,
        outputName: fileName,
        format: fileName.split('.').pop()?.toUpperCase() || 'JPG',
        originalSize: originalFileSize || blob.size,
        outputSize: blob.size,
        dimensions: dims,
        timestamp: Date.now(),
      });
      if (result === 'downloaded') {
        onToast(t.gallerySavedToast);
      }
    } catch {
      onToast(t.photoExportError);
    } finally {
      setIsExporting(false);
    }
  };

  const handleShareWA = async () => {
    setIsExporting(true);
    try {
      const {blob, fileName, dims} = await renderExportBlob();
      const caption = t.waPhotoTemplate.replace('{dim}', dims);
      const mode = await shareToWhatsApp(blob, fileName, caption);
      onRecordHistory({
        id: `photo_${Date.now()}`,
        kind: 'photo',
        originalName: photoName,
        outputName: fileName,
        format: fileName.split('.').pop()?.toUpperCase() || 'JPG',
        originalSize: originalFileSize || blob.size,
        outputSize: blob.size,
        dimensions: dims,
        timestamp: Date.now(),
      });
      if (mode === 'link') {
        onToast(t.waShareNote);
      }
    } catch {
      onToast(t.photoExportError);
    } finally {
      setIsExporting(false);
    }
  };

  const outputDims = photoNaturalSize.w
    ? computeOutputDimensions(photoNaturalSize.w, photoNaturalSize.h, present, getMaxEdge(exportRes))
    : {width: 0, height: 0};

  const estExportBytes = (() => {
    const px = outputDims.width * outputDims.height;
    if (exportFormat === 'image/png') return Math.round(px * 0.85);
    const qFactor = (exportQuality / 100) * 0.42;
    const fmtFactor = exportFormat === 'image/webp' ? 0.68 : 1;
    return Math.max(25_000, Math.round(px * qFactor * fmtFactor));
  })();

  const filterLabel = (id: FilterPresetId): string => {
    const map: Record<FilterPresetId, string> = {
      original: t.filterOriginal,
      vivid: t.filterVivid,
      warm: t.filterWarm,
      cool: t.filterCool,
      vintage: t.filterVintage,
      bw: t.filterBw,
      dramatic: t.filterDramatic,
      matte: t.filterMatte,
      golden: t.filterGolden,
      soft: t.filterSoft,
    };
    return map[id];
  };

  const tools: {id: ToolTab; label: string; icon: React.ComponentType<{className?: string}>}[] = [
    {id: 'crop', label: t.toolCrop, icon: Crop},
    {id: 'rotate', label: t.toolRotate, icon: RotateCw},
    {id: 'filter', label: t.toolFilter, icon: Palette},
    {id: 'adjust', label: t.toolAdjust, icon: Sliders},
    {id: 'text', label: t.toolText, icon: Type},
    {id: 'sticker', label: t.toolSticker, icon: Smile},
    {id: 'export', label: t.toolExport, icon: Download},
  ];

  const exportResOptions: {id: ExportResId; label: string; sub: string}[] = [
    {id: 'original', label: t.exportOriginal, sub: `${photoNaturalSize.w}px`},
    {id: '4k', label: t.export4k, sub: '3840px'},
    {id: 'fhd', label: t.exportFhd, sub: '1920px'},
    {id: 'hd', label: t.exportHd, sub: '1280px'},
    {id: 'social', label: t.exportSocial, sub: '1080px'},
    {id: 'compact', label: t.exportCompact, sub: '720px'},
  ];

  // Empty state before a photo is chosen
  if (!photoSrc) {
    return (
      <div className="space-y-8">
        <div className="space-y-1.5">
          <h1 className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-[#1E1610] dark:text-[#F6F0E4] text-balance">
            {t.photoTitle}
          </h1>
          <p className="text-sm sm:text-[15px] text-[#685847] dark:text-[#A89F8F] max-w-2xl">
            {t.photoSubtitle}
          </p>
        </div>

        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            handleFileChange(e.dataTransfer.files);
          }}
          className="rounded-3xl border-2 border-dashed border-[#8A6028]/28 dark:border-[#DFB365]/22 bg-[#FFFDF9]/82 dark:bg-[#101522]/78 backdrop-blur-md p-8 sm:p-12 text-center hover:border-[#8E5F1E]/55 dark:hover:border-[#DFB365]/45 transition-all"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={(e) => {
              handleFileChange(e.target.files);
              e.target.value = '';
            }}
          />
          <div className="mx-auto w-16 h-16 rounded-2xl bg-gradient-to-br from-[#C99646]/20 to-[#8E5F1E]/10 dark:from-[#DFB365]/22 dark:to-[#9B6B25]/12 ring-1 ring-[#C99646]/30 dark:ring-[#DFB365]/28 text-[#8E5F1E] dark:text-[#DFB365] flex items-center justify-center mb-4">
            <ImageIcon className="w-7 h-7" />
          </div>
          <h2 className="font-display text-lg sm:text-xl font-semibold text-[#1E1610] dark:text-[#F6F0E4]">
            {t.uploadPhotoTitle}
          </h2>
          <p className="mt-1.5 text-sm text-[#685847] dark:text-[#A89F8F]">
            {t.uploadPhotoHint}
          </p>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="btn-cinema mt-6 inline-flex items-center justify-center gap-2 min-h-[46px] px-6 py-2.5 rounded-xl text-sm font-semibold cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            <span>{t.choosePhotoBtn}</span>
          </button>

          {/* Sample photos */}
          <div className="mt-10 pt-8 border-t border-[#8A6028]/12 dark:border-[#DFB365]/12">
            <p className="text-xs font-medium text-[#685847] dark:text-[#A89F8F] mb-4">
              {t.trySampleTitle}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-xl mx-auto">
              {SAMPLE_PHOTOS.map((sample) => (
                <button
                  key={sample.id}
                  type="button"
                  onClick={() => handleSampleClick(sample)}
                  className="group rounded-xl overflow-hidden border border-[#8A6028]/16 dark:border-[#DFB365]/14 bg-[#F7F2E8] dark:bg-[#141A29] text-left hover:border-[#8E5F1E] dark:hover:border-[#DFB365] transition-colors cursor-pointer"
                >
                  <div className="aspect-[4/3] w-full overflow-hidden bg-[#EFE8DB] dark:bg-[#1A2133]">
                    <img
                      src={sample.url}
                      alt={sample.id === 'coast' ? t.sampleCoast : t.sampleCoffee}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                  </div>
                  <div className="px-3.5 py-2.5 text-sm font-medium text-[#2E231A] dark:text-[#EAE2D3]">
                    {sample.id === 'coast' ? t.sampleCoast : t.sampleCoffee}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Compact Editor Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={(e) => {
              handleFileChange(e.target.files);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131822] text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-4 h-4" />
            <span>{t.openNewPhoto}</span>
          </button>

          <div className="flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131822] p-0.5">
            <button
              type="button"
              onClick={handleUndo}
              disabled={past.length === 0}
              title={`${t.undo} (Ctrl+Z)`}
              className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-lg text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
            >
              <Undo2 className="w-4 h-4" />
              <span className="hidden sm:inline">{t.undo}</span>
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={future.length === 0}
              title={`${t.redo} (Ctrl+Y)`}
              className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-lg text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
            >
              <Redo2 className="w-4 h-4" />
              <span className="hidden sm:inline">{t.redo}</span>
            </button>
          </div>

          <button
            type="button"
            onPointerDown={() => setCompareOriginal(true)}
            onPointerUp={() => setCompareOriginal(false)}
            onPointerLeave={() => setCompareOriginal(false)}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131822] text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap select-none"
          >
            <Eye className="w-4 h-4" />
            <span className="hidden sm:inline">{t.compareHold}</span>
          </button>

          {past.length > 0 && (
            <button
              type="button"
              onClick={() => {
                commitState(() => structuredClone(DEFAULT_EDIT_STATE));
                setSelectedLayerId(null);
              }}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131822] text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-red-600 dark:hover:text-red-400 hover:border-red-200 dark:hover:border-red-900/50 cursor-pointer whitespace-nowrap"
            >
              <span>{t.resetAllEdits}</span>
            </button>
          )}
        </div>

        {/* Quick Export & WhatsApp actions */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleSaveGallery}
            disabled={isExporting}
            className="btn-cinema inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>{t.saveToGallery}</span>
          </button>
          <button
            type="button"
            onClick={handleShareWA}
            disabled={isExporting}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <MessageCircle className="w-4 h-4" />
            <span>{t.sendWhatsApp}</span>
          </button>
        </div>
      </div>

      {/* Editor 2-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Live Canvas Viewport */}
        <div className="lg:col-span-8 rounded-3xl border border-[#8A6028]/16 dark:border-[#DFB365]/14 bg-[#EFE8DB]/55 dark:bg-[#090D18]/92 shadow-inner p-4 sm:p-6 flex flex-col items-center justify-center min-h-[320px] sm:min-h-[480px] select-none overflow-hidden">
          <div
            ref={canvasContainerRef}
            className="relative inline-block max-w-full leading-none canvas-checker rounded-lg overflow-hidden shadow-md"
          >
            <canvas
              ref={canvasRef}
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={handleCanvasPointerUp}
              onPointerCancel={handleCanvasPointerUp}
              className={`block max-w-full max-h-[60vh] w-auto h-auto touch-none ${
                activeTool === 'text' || activeTool === 'sticker' ? 'cursor-move' : 'cursor-default'
              }`}
            />

            {/* Interactive Crop Frame Overlay */}
            {activeTool === 'crop' && (
              <div className="absolute inset-0">
                <div
                  className="absolute border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.52)] cursor-move touch-none"
                  style={{
                    left: `${present.crop.x * 100}%`,
                    top: `${present.crop.y * 100}%`,
                    width: `${present.crop.w * 100}%`,
                    height: `${present.crop.h * 100}%`,
                  }}
                  onPointerDown={(e) => startCropDrag(e, 'crop-move')}
                  onPointerMove={moveCropDrag}
                  onPointerUp={endCropDrag}
                  onPointerCancel={endCropDrag}
                >
                  {/* Rule of thirds guide */}
                  <div className="absolute inset-0 pointer-events-none grid grid-cols-3 grid-rows-3">
                    <div className="border-r border-b border-white/35" />
                    <div className="border-r border-b border-white/35" />
                    <div className="border-b border-white/35" />
                    <div className="border-r border-b border-white/35" />
                    <div className="border-r border-b border-white/35" />
                    <div className="border-b border-white/35" />
                    <div className="border-r border-white/35" />
                    <div className="border-r border-white/35" />
                    <div />
                  </div>

                  {/* Corner Handles */}
                  {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                    <div
                      key={corner}
                      onPointerDown={(e) => startCropDrag(e, `crop-${corner}`)}
                      onPointerMove={moveCropDrag}
                      onPointerUp={endCropDrag}
                      onPointerCancel={endCropDrag}
                      className={`absolute w-6 h-6 rounded-full bg-[#FFFDF9] border-2 border-[#8E5F1E] shadow-md touch-none ${
                        corner === 'nw'
                          ? '-top-3 -left-3 cursor-nwse-resize'
                          : corner === 'ne'
                            ? '-top-3 -right-3 cursor-nesw-resize'
                            : corner === 'sw'
                              ? '-bottom-3 -left-3 cursor-nesw-resize'
                              : '-bottom-3 -right-3 cursor-nwse-resize'
                      }`}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 font-mono-num">
            <span>{photoName}</span>
            <span aria-hidden="true">·</span>
            <span>
              {outputDims.width} × {outputDims.height} px
            </span>
            {activeTool === 'crop' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-sans">{t.cropApplyHint}</span>
              </>
            )}
            {(activeTool === 'text' || activeTool === 'sticker') && present.layers.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-sans">{t.dragLayerHint}</span>
              </>
            )}
          </div>
        </div>

        {/* Right: Tool Tabs & Inspector */}
        <div className="lg:col-span-4 cinema-card rounded-3xl overflow-hidden">
          {/* Tool Tabs Strip */}
          <div className="flex overflow-x-auto no-scrollbar border-b border-[#8A6028]/14 dark:border-[#DFB365]/14 px-2 pt-2 gap-1">
            {tools.map((tool) => {
              const Icon = tool.icon;
              const active = activeTool === tool.id;
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => setActiveTool(tool.id)}
                  className={`flex flex-col items-center justify-center min-w-[56px] flex-1 min-h-[56px] px-2 py-2 rounded-t-xl text-[11px] font-medium transition-colors cursor-pointer shrink-0 whitespace-nowrap border-b-2 ${
                    active
                      ? 'border-[#8E5F1E] dark:border-[#DFB365] text-[#8E5F1E] dark:text-[#DFB365] bg-[#FBF4E6]/80 dark:bg-[#1C2336]/75'
                      : 'border-transparent text-[#685847] dark:text-[#A89F8F] hover:text-[#1E1610] dark:hover:text-[#F6F0E4]'
                  }`}
                >
                  <Icon className="w-4 h-4 mb-1" />
                  <span>{tool.label}</span>
                </button>
              );
            })}
          </div>

          <div className="p-5 space-y-5 max-h-[60vh] overflow-y-auto">
            {/* CROP */}
            {activeTool === 'crop' && (
              <div className="space-y-4">
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {t.cropAspect}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {ASPECT_RATIOS.map((ar) => (
                    <button
                      key={ar.id}
                      type="button"
                      onClick={() => applyAspectPreset(ar.id, ar.ratio)}
                      className={`min-h-[42px] rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                        present.aspectPreset === ar.id
                          ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#FBF4E6] dark:bg-[#1C2336] text-[#8E5F1E] dark:text-[#DFB365]'
                          : 'border-[#8A6028]/16 dark:border-[#DFB365]/14 text-[#3E3024] dark:text-[#DDD4C4] hover:bg-[#EFE8DB]/50 dark:hover:bg-[#171E2E]'
                      }`}
                    >
                      {ar.id === 'free' ? t.cropFree : ar.label}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">{t.cropApplyHint}</p>
                <button
                  type="button"
                  onClick={() => commitState((prev) => ({...prev, aspectPreset: 'free', crop: {x: 0, y: 0, w: 1, h: 1}}))}
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {t.resetCrop}
                </button>
              </div>
            )}

            {/* ROTATE */}
            {activeTool === 'rotate' && (
              <div className="space-y-5">
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => commitState((prev) => ({...prev, rotation90: (prev.rotation90 - 90 + 360) % 360}))}
                    className="flex items-center justify-center gap-2 min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>-90°</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => commitState((prev) => ({...prev, rotation90: (prev.rotation90 + 90) % 360}))}
                    className="flex items-center justify-center gap-2 min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <RotateCw className="w-4 h-4" />
                    <span>+90°</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => commitState((prev) => ({...prev, flipX: !prev.flipX}))}
                    className={`flex items-center justify-center gap-2 min-h-[46px] rounded-xl border text-sm font-medium cursor-pointer ${
                      present.flipX
                        ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#FBF4E6] dark:bg-[#1C2336] text-[#8E5F1E] dark:text-[#DFB365]'
                        : 'border-[#8A6028]/16 dark:border-[#DFB365]/14 text-[#2E231A] dark:text-[#EAE2D3] hover:bg-[#EFE8DB]/50 dark:hover:bg-[#171E2E]'
                    }`}
                  >
                    <FlipHorizontal className="w-4 h-4" />
                    <span>{t.flipH}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => commitState((prev) => ({...prev, flipY: !prev.flipY}))}
                    className={`flex items-center justify-center gap-2 min-h-[46px] rounded-xl border text-sm font-medium cursor-pointer ${
                      present.flipY
                        ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#FBF4E6] dark:bg-[#1C2336] text-[#8E5F1E] dark:text-[#DFB365]'
                        : 'border-[#8A6028]/16 dark:border-[#DFB365]/14 text-[#2E231A] dark:text-[#EAE2D3] hover:bg-[#EFE8DB]/50 dark:hover:bg-[#171E2E]'
                    }`}
                  >
                    <FlipVertical className="w-4 h-4" />
                    <span>{t.flipV}</span>
                  </button>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-medium text-slate-700 dark:text-slate-300">{t.straighten}</span>
                    <span className="font-mono-num text-xs text-slate-500">{present.straighten}°</span>
                  </div>
                  <input
                    type="range"
                    min={-45}
                    max={45}
                    step={1}
                    value={present.straighten}
                    onPointerDown={() => {
                      sliderSnapRef.current = structuredClone(present);
                    }}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      updateLive((prev) => ({...prev, straighten: val}));
                    }}
                    onPointerUp={() => {
                      if (sliderSnapRef.current) {
                        pushSnapshot(sliderSnapRef.current);
                        sliderSnapRef.current = null;
                      }
                    }}
                    className="studio-slider"
                  />
                </div>
              </div>
            )}

            {/* FILTER */}
            {activeTool === 'filter' && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 gap-2.5">
                  {FILTER_PRESETS.map((preset) => {
                    const active = present.filter === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => commitState((prev) => ({...prev, filter: preset.id}))}
                        className={`rounded-xl overflow-hidden border text-left transition-colors cursor-pointer ${
                          active
                            ? 'border-[#8E5F1E] dark:border-[#DFB365] ring-1 ring-[#C99646]/35'
                            : 'border-[#8A6028]/16 dark:border-[#DFB365]/14 hover:border-[#8E5F1E]/45 dark:hover:border-[#DFB365]/35'
                        }`}
                      >
                        <div className="aspect-[16/10] w-full overflow-hidden bg-[#EFE8DB] dark:bg-[#1A2133]">
                          <img
                            src={photoSrc}
                            alt={filterLabel(preset.id)}
                            decoding="async"
                            className="w-full h-full object-cover"
                            style={{filter: buildPreviewFilterOnly(preset.id)}}
                          />
                        </div>
                        <div
                          className={`px-2.5 py-1.5 text-xs font-semibold truncate ${
                            active
                              ? 'text-[#8E5F1E] dark:text-[#DFB365] bg-[#FBF4E6] dark:bg-[#1C2336]'
                              : 'text-[#3E3024] dark:text-[#DDD4C4]'
                          }`}
                        >
                          {filterLabel(preset.id)}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {present.filter !== 'original' && (
                  <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        {t.filterIntensity}
                      </span>
                      <span className="font-mono-num text-xs text-slate-500">
                        {present.filterIntensity}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={present.filterIntensity}
                      onPointerDown={() => {
                        sliderSnapRef.current = structuredClone(present);
                      }}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        updateLive((prev) => ({...prev, filterIntensity: val}));
                      }}
                      onPointerUp={() => {
                        if (sliderSnapRef.current) {
                          pushSnapshot(sliderSnapRef.current);
                          sliderSnapRef.current = null;
                        }
                      }}
                      className="studio-slider"
                    />
                  </div>
                )}
              </div>
            )}

            {/* COLOR ADJUSTMENTS */}
            {activeTool === 'adjust' && (
              <div className="space-y-4">
                {(
                  [
                    {key: 'brightness', label: t.adjBrightness, min: -60, max: 60},
                    {key: 'contrast', label: t.adjContrast, min: -60, max: 60},
                    {key: 'saturation', label: t.adjSaturation, min: -100, max: 100},
                    {key: 'warmth', label: t.adjWarmth, min: -100, max: 100},
                    {key: 'exposure', label: t.adjExposure, min: -60, max: 60},
                    {key: 'vignette', label: t.adjVignette, min: 0, max: 100},
                    {key: 'blur', label: t.adjBlur, min: 0, max: 10},
                  ] as const
                ).map((item) => (
                  <div key={item.key} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs sm:text-sm">
                      <span className="font-medium text-slate-700 dark:text-slate-300">{item.label}</span>
                      <span className="font-mono-num text-xs text-slate-500">
                        {present.adjustments[item.key]}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={item.min}
                      max={item.max}
                      value={present.adjustments[item.key]}
                      onPointerDown={() => {
                        sliderSnapRef.current = structuredClone(present);
                      }}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        updateLive((prev) => ({
                          ...prev,
                          adjustments: {...prev.adjustments, [item.key]: val},
                        }));
                      }}
                      onPointerUp={() => {
                        if (sliderSnapRef.current) {
                          pushSnapshot(sliderSnapRef.current);
                          sliderSnapRef.current = null;
                        }
                      }}
                      className="studio-slider"
                    />
                  </div>
                ))}

                <button
                  type="button"
                  onClick={() =>
                    commitState((prev) => ({...prev, adjustments: {...DEFAULT_ADJUSTMENTS}}))
                  }
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {t.resetAdjust}
                </button>
              </div>
            )}

            {/* TEXT */}
            {activeTool === 'text' && (
              <div className="space-y-4">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newText}
                    onChange={(e) => setNewText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') addTextLayer();
                    }}
                    placeholder={t.addTextPlaceholder}
                    className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                  />
                  <button
                    type="button"
                    onClick={addTextLayer}
                    className="btn-cinema min-h-[44px] px-4 rounded-xl text-sm font-semibold whitespace-nowrap cursor-pointer"
                  >
                    {t.addTextBtn}
                  </button>
                </div>

                {selectedLayer && selectedLayer.type === 'text' && (
                  <div className="space-y-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                        {t.selectedLayer}
                      </span>
                      <button
                        type="button"
                        onClick={deleteSelectedLayer}
                        className="inline-flex items-center gap-1 text-xs font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{t.deleteLayer}</span>
                      </button>
                    </div>

                    <input
                      type="text"
                      value={selectedLayer.text}
                      onFocus={() => {
                        textEditSnapRef.current = structuredClone(presentRef.current);
                      }}
                      onChange={(e) => {
                        const val = e.target.value;
                        updateLive((prev) => ({
                          ...prev,
                          layers: prev.layers.map((l) =>
                            l.id === selectedLayer.id && l.type === 'text' ? {...l, text: val} : l,
                          ),
                        }));
                      }}
                      onBlur={() => {
                        if (textEditSnapRef.current) {
                          const snap = textEditSnapRef.current;
                          const curr = presentRef.current;
                          if (JSON.stringify(snap.layers) !== JSON.stringify(curr.layers)) {
                            pushSnapshot(snap);
                          }
                          textEditSnapRef.current = null;
                        }
                      }}
                      className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
                    />

                    {/* Font Family */}
                    <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
                      {FONT_FAMILIES.map((ff) => (
                        <button
                          key={ff.label}
                          type="button"
                          onClick={() =>
                            commitState((prev) => ({
                              ...prev,
                              layers: prev.layers.map((l) =>
                                l.id === selectedLayer.id && l.type === 'text'
                                  ? {...l, fontFamily: ff.value}
                                  : l,
                              ),
                            }))
                          }
                          className={`min-h-[36px] rounded-lg text-xs font-medium cursor-pointer ${
                            selectedLayer.fontFamily === ff.value
                              ? 'bg-white dark:bg-[#131822] text-slate-900 dark:text-slate-100 shadow-sm'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {ff.label}
                        </button>
                      ))}
                    </div>

                    {/* Text Size */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-600 dark:text-slate-300">{t.textSize}</span>
                        <span className="font-mono-num text-slate-500">{selectedLayer.fontSize}</span>
                      </div>
                      <input
                        type="range"
                        min={20}
                        max={120}
                        value={selectedLayer.fontSize}
                        onPointerDown={() => {
                          sliderSnapRef.current = structuredClone(present);
                        }}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          updateLive((prev) => ({
                            ...prev,
                            layers: prev.layers.map((l) =>
                              l.id === selectedLayer.id && l.type === 'text' ? {...l, fontSize: val} : l,
                            ),
                          }));
                        }}
                        onPointerUp={() => {
                          if (sliderSnapRef.current) {
                            pushSnapshot(sliderSnapRef.current);
                            sliderSnapRef.current = null;
                          }
                        }}
                        onPointerCancel={() => {
                          if (sliderSnapRef.current) {
                            pushSnapshot(sliderSnapRef.current);
                            sliderSnapRef.current = null;
                          }
                        }}
                        className="studio-slider"
                      />
                    </div>

                    {/* Text Color */}
                    <div className="space-y-1.5">
                      <div className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        {t.textColor}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {TEXT_COLORS.map((col) => (
                          <button
                            key={col}
                            type="button"
                            onClick={() =>
                              commitState((prev) => ({
                                ...prev,
                                layers: prev.layers.map((l) =>
                                  l.id === selectedLayer.id && l.type === 'text' ? {...l, color: col} : l,
                                ),
                              }))
                            }
                            className={`w-8 h-8 rounded-full border-2 cursor-pointer ${
                              selectedLayer.color === col
                                ? 'border-[#8E5F1E] dark:border-[#DFB365] scale-110'
                                : 'border-slate-300 dark:border-slate-600'
                            }`}
                            style={{backgroundColor: col}}
                          />
                        ))}
                      </div>
                    </div>

                    {/* Text Background */}
                    <div className="space-y-1.5">
                      <div className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        {t.textBg}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {TEXT_BG_COLORS.map((bg) => (
                          <button
                            key={bg || 'none'}
                            type="button"
                            onClick={() =>
                              commitState((prev) => ({
                                ...prev,
                                layers: prev.layers.map((l) =>
                                  l.id === selectedLayer.id && l.type === 'text' ? {...l, bgColor: bg} : l,
                                ),
                              }))
                            }
                            className={`min-h-[32px] px-2.5 rounded-lg border text-[11px] font-medium cursor-pointer ${
                              selectedLayer.bgColor === bg
                                ? 'border-[#8E5F1E] dark:border-[#DFB365] ring-1 ring-[#C99646]/45'
                                : 'border-slate-300 dark:border-slate-600'
                            }`}
                            style={{
                              backgroundColor: bg || 'transparent',
                              color: bg === 'rgba(255,255,255,0.88)' || !bg ? undefined : '#fff',
                            }}
                          >
                            {bg ? 'Aa' : t.textBgNone}
                          </button>
                        ))}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        commitState((prev) => ({
                          ...prev,
                          layers: prev.layers.map((l) =>
                            l.id === selectedLayer.id && l.type === 'text' ? {...l, bold: !l.bold} : l,
                          ),
                        }))
                      }
                      className={`min-h-[38px] px-4 rounded-xl border text-xs font-semibold cursor-pointer ${
                        selectedLayer.bold
                          ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#FBF4E6] dark:bg-[#1C2336] text-[#8E5F1E] dark:text-[#DFB365]'
                          : 'border-[#8A6028]/16 dark:border-[#DFB365]/14 text-[#3E3024] dark:text-[#DDD4C4]'
                      }`}
                    >
                      {t.textBold}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* STICKERS */}
            {activeTool === 'sticker' && (
              <div className="space-y-5">
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    {t.stickerPackLabel}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {LABEL_STICKERS.map((s) => (
                      <button
                        key={s.content}
                        type="button"
                        onClick={() =>
                          addStickerLayer({
                            content: s.content,
                            label: true,
                            bgColor: s.bg,
                            textColor: s.text,
                          })
                        }
                        className="min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold tracking-wide transition-transform active:scale-95 cursor-pointer"
                        style={{backgroundColor: s.bg, color: s.text}}
                      >
                        {s.content}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    {t.stickerPackEmoji}
                  </div>
                  <div className="grid grid-cols-6 gap-2">
                    {EMOJI_STICKERS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => addStickerLayer({content: emoji})}
                        className="min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-2xl flex items-center justify-center transition-transform active:scale-90 cursor-pointer"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                </div>

                {selectedLayer && selectedLayer.type === 'sticker' && (
                  <div className="space-y-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                        {t.selectedLayer}
                      </span>
                      <button
                        type="button"
                        onClick={deleteSelectedLayer}
                        className="inline-flex items-center gap-1 text-xs font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{t.deleteLayer}</span>
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-600 dark:text-slate-300">{t.stickerSize}</span>
                        <span className="font-mono-num text-slate-500">{selectedLayer.scale.toFixed(1)}×</span>
                      </div>
                      <input
                        type="range"
                        min={0.5}
                        max={2.6}
                        step={0.1}
                        value={selectedLayer.scale}
                        onPointerDown={() => {
                          sliderSnapRef.current = structuredClone(present);
                        }}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          updateLive((prev) => ({
                            ...prev,
                            layers: prev.layers.map((l) =>
                              l.id === selectedLayer.id && l.type === 'sticker'
                                ? {...l, scale: val}
                                : l,
                            ),
                          }));
                        }}
                        onPointerUp={() => {
                          if (sliderSnapRef.current) {
                            pushSnapshot(sliderSnapRef.current);
                            sliderSnapRef.current = null;
                          }
                        }}
                        onPointerCancel={() => {
                          if (sliderSnapRef.current) {
                            pushSnapshot(sliderSnapRef.current);
                            sliderSnapRef.current = null;
                          }
                        }}
                        className="studio-slider"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-600 dark:text-slate-300">{t.stickerRotate}</span>
                        <span className="font-mono-num text-slate-500">{selectedLayer.rotation}°</span>
                      </div>
                      <input
                        type="range"
                        min={-45}
                        max={45}
                        value={selectedLayer.rotation}
                        onPointerDown={() => {
                          sliderSnapRef.current = structuredClone(present);
                        }}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          updateLive((prev) => ({
                            ...prev,
                            layers: prev.layers.map((l) =>
                              l.id === selectedLayer.id && l.type === 'sticker'
                                ? {...l, rotation: val}
                                : l,
                            ),
                          }));
                        }}
                        onPointerUp={() => {
                          if (sliderSnapRef.current) {
                            pushSnapshot(sliderSnapRef.current);
                            sliderSnapRef.current = null;
                          }
                        }}
                        onPointerCancel={() => {
                          if (sliderSnapRef.current) {
                            pushSnapshot(sliderSnapRef.current);
                            sliderSnapRef.current = null;
                          }
                        }}
                        className="studio-slider"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* EXPORT */}
            {activeTool === 'export' && (
              <div className="space-y-5">
                <div className="space-y-2.5">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {t.exportResolution}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {exportResOptions.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setExportRes(opt.id)}
                        className={`min-h-[50px] p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                          exportRes === opt.id
                            ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#FBF4E6] dark:bg-[#1C2336]'
                            : 'border-[#8A6028]/16 dark:border-[#DFB365]/14 hover:bg-[#EFE8DB]/50 dark:hover:bg-[#171E2E]'
                        }`}
                      >
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {opt.label}
                        </div>
                        <div className="text-[11px] font-mono-num text-slate-500 dark:text-slate-400">
                          {opt.sub}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {t.exportFormat}
                  </div>
                  <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
                    {(
                      [
                        {id: 'image/jpeg', label: 'JPG'},
                        {id: 'image/png', label: 'PNG'},
                        {id: 'image/webp', label: 'WebP'},
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setExportFormat(f.id)}
                        className={`min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer ${
                          exportFormat === f.id
                            ? 'bg-white dark:bg-[#131822] text-slate-900 dark:text-slate-100 shadow-sm'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {exportFormat !== 'image/png' && (
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs sm:text-sm">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        {t.exportQuality}
                      </span>
                      <span className="font-mono-num text-xs text-slate-500">{exportQuality}%</span>
                    </div>
                    <input
                      type="range"
                      min={50}
                      max={100}
                      value={exportQuality}
                      onChange={(e) => setExportQuality(Number(e.target.value))}
                      className="studio-slider"
                    />
                  </div>
                )}

                <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 p-3.5 space-y-1 text-xs text-slate-600 dark:text-slate-400">
                  <div className="flex justify-between">
                    <span>{t.exportDimensions}</span>
                    <span className="font-mono-num font-medium text-slate-900 dark:text-slate-100">
                      {outputDims.width} × {outputDims.height} px
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>{t.exportEstSize}</span>
                    <span className="font-mono-num font-medium text-slate-900 dark:text-slate-100">
                      ~{formatBytes(estExportBytes)}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2.5">
                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={handleSaveGallery}
                    className="btn-cinema w-full min-h-[46px] rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>{t.saveToGallery}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={handleShareWA}
                    className="w-full min-h-[46px] rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>{t.sendWhatsApp}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
