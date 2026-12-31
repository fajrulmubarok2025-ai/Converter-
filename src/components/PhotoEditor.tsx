import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  Columns,
  Crop,
  Download,
  Eye,
  Film,
  FlipHorizontal,
  FlipVertical,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Lightbulb,
  MessageCircle,
  Palette,
  Plus,
  Redo2,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  ShieldOff,
  Sliders,
  Smile,
  SplitSquareHorizontal,
  Sticker,
  Trash2,
  Type,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import type {
  BlurRegion,
  CropRect,
  EditorLayer,
  FilterPresetId,
  HistoryRecord,
  PhotoEditState,
  PhotoFrameId,
  StickerLayer,
  TextLayer,
  WatermarkPosition,
} from '../types';
import type {TranslationKeys} from '../i18n';
import {
  buildPreviewFilterOnly,
  computeOutputDimensions,
  DEFAULT_ADJUSTMENTS,
  DEFAULT_EDIT_STATE,
  FILTER_PRESETS,
  getRotatedBounds,
  preloadWatermarkImage,
  renderPhotoToCanvas,
} from '../utils/photoCanvas';
import {loadWatermarkLogoDataUrl} from '../utils/logoLoader';
import {
  formatBytes,
  formatSaveResultToast,
  saveToGalleryOrDownload,
  shareToWhatsApp,
  stripExtension,
} from '../utils/mediaUtils';
import {BatchPhotoModal} from './BatchPhotoModal';
import {CollageModal} from './CollageModal';
import {SlideshowModal} from './SlideshowModal';
import {StickerMakerModal} from './StickerMakerModal';
import {CarouselModal} from './CarouselModal';
import {
  analyzePhotoRecommendations,
  type PhotoAnalysisResult,
  type PhotoRecommendation,
} from '../utils/smartRecommend';

interface PhotoEditorProps {
  t: TranslationKeys;
  incomingFile?: {file: File; token: number} | null;
  onConsumeIncomingFile?: () => void;
  openBatchToken?: number | null;
  onConsumeOpenBatch?: () => void;
  openCollageToken?: number | null;
  onConsumeOpenCollage?: () => void;
  onRecordHistory: (item: HistoryRecord, blob?: Blob) => void;
  onToast: (msg: string) => void;
}

type ToolTab = 'crop' | 'rotate' | 'filter' | 'adjust' | 'sensor' | 'text' | 'sticker' | 'export';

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
  {id: '2:3', label: 'Pas 2×3', ratio: 2 / 3},
  {id: '3:4', label: 'Pas 3×4', ratio: 3 / 4},
  {id: '4:6', label: 'Pas 4×6', ratio: 4 / 6},
];

type ExportResId = 'original' | '4k' | 'fhd' | 'hd' | 'social' | 'compact';
type TargetSizeId = 'auto' | '200k' | '500k' | '1m' | '2m';

function getTargetBytes(sz: TargetSizeId): number | null {
  if (sz === '200k') return 200 * 1024;
  if (sz === '500k') return 500 * 1024;
  if (sz === '1m') return 1024 * 1024;
  if (sz === '2m') return 2 * 1024 * 1024;
  return null;
}

export const PhotoEditor: React.FC<PhotoEditorProps> = ({
  t,
  incomingFile,
  onConsumeIncomingFile,
  openBatchToken,
  onConsumeOpenBatch,
  openCollageToken,
  onConsumeOpenCollage,
  onRecordHistory,
  onToast,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const origCanvasRef = useRef<HTMLCanvasElement>(null);
  const canvasContainerRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);

  const [photoSrc, setPhotoSrc] = useState<string | null>(null);
  const [photoName, setPhotoName] = useState<string>('foto-edit.jpg');
  const [activePhotoFile, setActivePhotoFile] = useState<File | null>(null);
  const [photoNaturalSize, setPhotoNaturalSize] = useState<{w: number; h: number}>({w: 0, h: 0});
  const [originalFileSize, setOriginalFileSize] = useState<number>(0);

  // Undo / Redo history stacks
  const [past, setPast] = useState<PhotoEditState[]>([]);
  const [present, setPresent] = useState<PhotoEditState>(() => structuredClone(DEFAULT_EDIT_STATE));
  const [future, setFuture] = useState<PhotoEditState[]>([]);

  const [activeTool, setActiveTool] = useState<ToolTab>('filter');
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [selectedBlurId, setSelectedBlurId] = useState<string | null>(null);
  const [compareOriginal, setCompareOriginal] = useState(false);
  const [splitCompare, setSplitCompare] = useState(false);
  const [splitPos, setSplitPos] = useState(50);
  const [stripMeta, setStripMeta] = useState(true);
  const [newText, setNewText] = useState('');
  const [exportRes, setExportRes] = useState<ExportResId>('original');
  const [exportFormat, setExportFormat] = useState<'image/jpeg' | 'image/png' | 'image/webp'>('image/jpeg');
  const [exportQuality, setExportQuality] = useState<number>(92);
  const [targetSize, setTargetSize] = useState<TargetSizeId>('auto');
  const [isExporting, setIsExporting] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [collageOpen, setCollageOpen] = useState(false);
  const [slideshowOpen, setSlideshowOpen] = useState(false);
  const [stickerOpen, setStickerOpen] = useState(false);
  const [carouselOpen, setCarouselOpen] = useState(false);
  const [photoAnalysis, setPhotoAnalysis] = useState<PhotoAnalysisResult | null>(null);
  const [photoRecsDismissed, setPhotoRecsDismissed] = useState(false);
  const [wmRenderTick, setWmRenderTick] = useState(0);
  const isIndonesian = t.saveToGallery.toLowerCase().includes('simpan');
  const lastIncomingTokenRef = useRef<number | null>(null);
  const lastBatchTokenRef = useRef<number | null>(null);
  const lastCollageTokenRef = useRef<number | null>(null);
  const splitDragRef = useRef(false);

  // Drag state for layers, blur regions, or crop box
  const dragRef = useRef<{
    kind: 'layer' | 'blur-move' | 'blur-resize' | 'crop-move' | 'crop-nw' | 'crop-ne' | 'crop-sw' | 'crop-se';
    layerId?: string;
    blurId?: string;
    origBlur?: BlurRegion;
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
      setSelectedBlurId(null);
      setActiveTool('filter');
      setPhotoRecsDismissed(false);
      setPhotoAnalysis(analyzePhotoRecommendations(img, fileSize, isIndonesian));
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
    setActivePhotoFile(file);
    const url = URL.createObjectURL(file);
    loadPhotoUrl(url, file.name, file.size);
  };

  useEffect(() => {
    if (!incomingFile || lastIncomingTokenRef.current === incomingFile.token) return;
    lastIncomingTokenRef.current = incomingFile.token;
    setActivePhotoFile(incomingFile.file);
    const url = URL.createObjectURL(incomingFile.file);
    loadPhotoUrl(url, incomingFile.file.name, incomingFile.file.size);
    onConsumeIncomingFile?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingFile]);

  const handleSampleClick = async (sample: (typeof SAMPLE_PHOTOS)[number]) => {
    try {
      const res = await fetch(sample.url);
      const blob = await res.blob();
      setActivePhotoFile(new File([blob], sample.fileName, {type: blob.type || 'image/jpeg'}));
      const objUrl = URL.createObjectURL(blob);
      loadPhotoUrl(objUrl, sample.fileName, blob.size);
    } catch {
      setActivePhotoFile(null);
      loadPhotoUrl(sample.url, sample.fileName, 450_000);
    }
  };

  useEffect(() => {
    if (!openBatchToken || lastBatchTokenRef.current === openBatchToken) return;
    lastBatchTokenRef.current = openBatchToken;
    setBatchOpen(true);
    onConsumeOpenBatch?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openBatchToken]);

  useEffect(() => {
    if (!openCollageToken || lastCollageTokenRef.current === openCollageToken) return;
    lastCollageTokenRef.current = openCollageToken;
    setCollageOpen(true);
    onConsumeOpenCollage?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openCollageToken]);

  useEffect(() => {
    const dataUrl = present.watermark?.type === 'image' ? present.watermark.imageDataUrl : undefined;
    if (!dataUrl) return;
    let cancelled = false;
    preloadWatermarkImage(dataUrl).then(() => {
      if (!cancelled) setWmRenderTick((n) => n + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [present.watermark?.type, present.watermark?.imageDataUrl]);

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
        selectedBlurId: activeTool === 'sensor' ? selectedBlurId : null,
        compareOriginal: compareOriginal && !splitCompare,
      });
      if (splitCompare && activeTool !== 'crop' && origCanvasRef.current) {
        renderPhotoToCanvas(img, present, origCanvasRef.current, {
          maxEdge: 1400,
          skipCrop: false,
          skipLayers: true,
          compareOriginal: true,
        });
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [photoSrc, present, activeTool, selectedLayerId, selectedBlurId, compareOriginal, splitCompare, wmRenderTick]);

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

  // Pointer drag handling for crop box, privacy blur boxes, and text/sticker layers
  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;

    if (activeTool === 'sensor') {
      const regions = present.blurRegions || [];
      for (let i = regions.length - 1; i >= 0; i--) {
        const reg = regions[i];
        const nearCorner = Math.abs(nx - (reg.x + reg.w)) < 0.065 && Math.abs(ny - (reg.y + reg.h)) < 0.065;
        if (nearCorner) {
          setSelectedBlurId(reg.id);
          canvas.setPointerCapture(e.pointerId);
          dragRef.current = {
            kind: 'blur-resize',
            blurId: reg.id,
            origBlur: {...reg},
            startX: e.clientX,
            startY: e.clientY,
            snapshotBeforeDrag: structuredClone(present),
          };
          return;
        }
        if (nx >= reg.x && nx <= reg.x + reg.w && ny >= reg.y && ny <= reg.y + reg.h) {
          setSelectedBlurId(reg.id);
          canvas.setPointerCapture(e.pointerId);
          dragRef.current = {
            kind: 'blur-move',
            blurId: reg.id,
            origBlur: {...reg},
            startX: e.clientX,
            startY: e.clientY,
            snapshotBeforeDrag: structuredClone(present),
          };
          return;
        }
      }
      setSelectedBlurId(null);
      return;
    }

    if (activeTool !== 'text' && activeTool !== 'sticker') return;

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
    if (!drag) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dx = (e.clientX - drag.startX) / rect.width;
    const dy = (e.clientY - drag.startY) / rect.height;

    if ((drag.kind === 'blur-move' || drag.kind === 'blur-resize') && drag.blurId && drag.origBlur) {
      const orig = drag.origBlur;
      updateLive((prev) => ({
        ...prev,
        blurRegions: (prev.blurRegions || []).map((r) => {
          if (r.id !== drag.blurId) return r;
          if (drag.kind === 'blur-move') {
            return {
              ...r,
              x: Math.max(0, Math.min(1 - orig.w, orig.x + dx)),
              y: Math.max(0, Math.min(1 - orig.h, orig.y + dy)),
            };
          }
          return {
            ...r,
            w: Math.max(0.06, Math.min(1 - orig.x, orig.w + dx)),
            h: Math.max(0.06, Math.min(1 - orig.y, orig.h + dy)),
          };
        }),
      }));
      return;
    }

    if (drag.kind !== 'layer' || !drag.layerId) return;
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
    if (!drag || !drag.origCrop || drag.kind === 'layer' || drag.kind === 'blur-move' || drag.kind === 'blur-resize') return;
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

  const addBlurRegion = () => {
    const id = `blur_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    const region: BlurRegion = {
      id,
      x: 0.32,
      y: 0.32,
      w: 0.36,
      h: 0.24,
      mode: 'blur',
      strength: 70,
    };
    commitState((prev) => ({...prev, blurRegions: [...(prev.blurRegions || []), region]}));
    setSelectedBlurId(id);
  };

  const selectedBlur: BlurRegion | undefined = (present.blurRegions || []).find(
    (r) => r.id === selectedBlurId,
  );

  const deleteSelectedBlur = () => {
    if (!selectedBlurId) return;
    commitState((prev) => ({
      ...prev,
      blurRegions: (prev.blurRegions || []).filter((r) => r.id !== selectedBlurId),
    }));
    setSelectedBlurId(null);
  };

  const handleWatermarkLogoChange = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const loaded = await loadWatermarkLogoDataUrl(file);
    if (loaded.ok === false) {
      onToast(loaded.error === 'too_large' ? t.wmLogoTooLarge : t.wmLogoInvalid);
      return;
    }
    await preloadWatermarkImage(loaded.dataUrl);
    commitState((prev) => ({
      ...prev,
      watermark: {
        enabled: true,
        type: 'image',
        text: prev.watermark?.text || 'KlipFoto',
        imageDataUrl: loaded.dataUrl,
        imageScale: prev.watermark?.imageScale ?? 0.16,
        position: prev.watermark?.position || 'bottom-right',
        opacity: prev.watermark?.opacity ?? 0.85,
      },
    }));
    setWmRenderTick((n) => n + 1);
    onToast(t.wmLogoLoaded);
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

  const renderExportBlob = async (
    overrideTargetBytes?: number | null,
  ): Promise<{blob: Blob; fileName: string; dims: string}> => {
    const img = imageRef.current;
    if (!img) throw new Error('No image loaded');

    const targetBytes =
      overrideTargetBytes !== undefined ? overrideTargetBytes : getTargetBytes(targetSize);

    const canvasToBlob = (
      canvas: HTMLCanvasElement,
      mime: string,
      quality?: number,
    ): Promise<Blob> =>
      new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b && b.size > 0 ? resolve(b) : reject(new Error('Failed to export image'))),
          mime,
          quality,
        );
      });

    // When a target file size cap is chosen and PNG is active, switch encoder to JPEG so compression works reliably
    const effectiveFormat =
      targetBytes && exportFormat === 'image/png' ? 'image/jpeg' : exportFormat;

    const maxEdgeBase = getMaxEdge(exportRes);
    const scaleTries = targetBytes ? [1, 0.85, 0.7, 0.55] : [1];
    let finalBlob: Blob | null = null;
    let outDims = '';

    for (const edgeFactor of scaleTries) {
      const offscreen = document.createElement('canvas');
      const scaledEdge = maxEdgeBase
        ? Math.round(maxEdgeBase * edgeFactor)
        : edgeFactor < 1
          ? Math.round(Math.max(photoNaturalSize.w, photoNaturalSize.h) * edgeFactor)
          : null;
      renderPhotoToCanvas(img, present, offscreen, {maxEdge: scaledEdge});
      outDims = `${offscreen.width} × ${offscreen.height}`;

      try {
        if (!targetBytes) {
          const q = effectiveFormat === 'image/png' ? undefined : exportQuality / 100;
          finalBlob = await canvasToBlob(offscreen, effectiveFormat, q);
          break;
        }

        // Fast binary search on JPEG/WebP quality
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

    if (!finalBlob) throw new Error('Failed to export image');

    const actualExt =
      finalBlob.type === 'image/png' ? 'png' : finalBlob.type === 'image/webp' ? 'webp' : 'jpg';
    const fileName = `${stripExtension(photoName)}-edited.${actualExt}`;

    return {
      blob: finalBlob,
      fileName,
      dims: outDims,
    };
  };

  const handleSaveGallery = async (overrideTargetBytes?: number | null) => {
    setIsExporting(true);
    try {
      const {blob, fileName, dims} = await renderExportBlob(overrideTargetBytes);
      const result = await saveToGalleryOrDownload(blob, fileName);
      onRecordHistory(
        {
          id: `photo_${Date.now()}`,
          kind: 'photo',
          originalName: photoName,
          outputName: fileName,
          format: fileName.split('.').pop()?.toUpperCase() || 'JPG',
          originalSize: originalFileSize || blob.size,
          outputSize: blob.size,
          dimensions: dims,
          timestamp: Date.now(),
        },
        blob,
      );
      const msg = formatSaveResultToast(result, t, fileName, t.gallerySavedToast);
      if (msg) onToast(msg);
    } catch {
      onToast(t.photoExportError);
    } finally {
      setIsExporting(false);
    }
  };

  const handleQuickExport200k = () => {
    setTargetSize('200k');
    return handleSaveGallery(200 * 1024);
  };

  const handleShareWA = async () => {
    setIsExporting(true);
    try {
      const {blob, fileName, dims} = await renderExportBlob();
      const caption = t.waPhotoTemplate.replace('{dim}', dims);
      const mode = await shareToWhatsApp(blob, fileName, caption);
      onRecordHistory(
        {
          id: `photo_${Date.now()}`,
          kind: 'photo',
          originalName: photoName,
          outputName: fileName,
          format: fileName.split('.').pop()?.toUpperCase() || 'JPG',
          originalSize: originalFileSize || blob.size,
          outputSize: blob.size,
          dimensions: dims,
          timestamp: Date.now(),
        },
        blob,
      );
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
    {id: 'sensor', label: t.toolSensor, icon: ShieldOff},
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
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="btn-cinema inline-flex items-center justify-center gap-2 min-h-[46px] px-6 py-2.5 rounded-xl text-sm font-semibold cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>{t.choosePhotoBtn}</span>
            </button>
            <button
              type="button"
              onClick={() => setBatchOpen(true)}
              className="inline-flex items-center justify-center gap-2 min-h-[46px] px-5 py-2.5 rounded-xl border border-[#8A6028]/24 dark:border-[#DFB365]/24 bg-[#FFFDF9] dark:bg-[#141A29] text-sm font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#F3E9D8] dark:hover:bg-[#1B2336] transition-colors cursor-pointer"
            >
              <Layers className="w-4 h-4" />
              <span>{t.batchPhotoBtn}</span>
            </button>
            <button
              type="button"
              onClick={() => setCollageOpen(true)}
              className="inline-flex items-center justify-center gap-2 min-h-[46px] px-5 py-2.5 rounded-xl border border-[#8A6028]/24 dark:border-[#DFB365]/24 bg-[#FFFDF9] dark:bg-[#141A29] text-sm font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#F3E9D8] dark:hover:bg-[#1B2336] transition-colors cursor-pointer"
            >
              <LayoutGrid className="w-4 h-4" />
              <span>{t.collageBtn}</span>
            </button>
            <button
              type="button"
              onClick={() => setSlideshowOpen(true)}
              className="inline-flex items-center justify-center gap-2 min-h-[46px] px-5 py-2.5 rounded-xl border border-[#8A6028]/24 dark:border-[#DFB365]/24 bg-[#FFFDF9] dark:bg-[#141A29] text-sm font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#F3E9D8] dark:hover:bg-[#1B2336] transition-colors cursor-pointer"
            >
              <Film className="w-4 h-4" />
              <span>{t.slideshowBtn}</span>
            </button>
            <button
              type="button"
              onClick={() => setStickerOpen(true)}
              className="inline-flex items-center justify-center gap-2 min-h-[46px] px-5 py-2.5 rounded-xl border border-[#8A6028]/24 dark:border-[#DFB365]/24 bg-[#FFFDF9] dark:bg-[#141A29] text-sm font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#F3E9D8] dark:hover:bg-[#1B2336] transition-colors cursor-pointer"
            >
              <Sticker className="w-4 h-4" />
              <span>{t.stickerBtn}</span>
            </button>
            <button
              type="button"
              onClick={() => setCarouselOpen(true)}
              className="inline-flex items-center justify-center gap-2 min-h-[46px] px-5 py-2.5 rounded-xl border border-[#8A6028]/24 dark:border-[#DFB365]/24 bg-[#FFFDF9] dark:bg-[#141A29] text-sm font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#F3E9D8] dark:hover:bg-[#1B2336] transition-colors cursor-pointer"
            >
              <Columns className="w-4 h-4" />
              <span>{t.carouselBtn}</span>
            </button>
          </div>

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

        <BatchPhotoModal
          open={batchOpen}
          onClose={() => setBatchOpen(false)}
          t={t}
          editState={present}
          exportFormat={exportFormat}
          exportQuality={exportQuality}
          maxEdge={getMaxEdge(exportRes)}
          targetBytes={getTargetBytes(targetSize)}
          onRecordHistory={onRecordHistory}
          onToast={onToast}
        />
        <CollageModal
          open={collageOpen}
          onClose={() => setCollageOpen(false)}
          t={t}
          onRecordHistory={onRecordHistory}
          onToast={onToast}
        />
        <SlideshowModal
          open={slideshowOpen}
          onClose={() => setSlideshowOpen(false)}
          t={t}
          onRecordHistory={onRecordHistory}
          onToast={onToast}
        />
        <StickerMakerModal
          open={stickerOpen}
          onClose={() => setStickerOpen(false)}
          t={t}
          initialImageFile={activePhotoFile}
          onRecordHistory={onRecordHistory}
          onToast={onToast}
        />
        <CarouselModal
          open={carouselOpen}
          onClose={() => setCarouselOpen(false)}
          t={t}
          initialImageFile={activePhotoFile}
          onRecordHistory={onRecordHistory}
          onToast={onToast}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Compact Editor Action Bar + Creative Tools Strip */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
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
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#131927] text-xs sm:text-sm font-medium text-[#3C2F22] dark:text-[#EAE2D3] hover:bg-[#F3E9D8] dark:hover:bg-[#1C2438] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-4 h-4 text-[#8E5F1E] dark:text-[#DFB365]" />
              <span>{t.openNewPhoto}</span>
            </button>

            <div className="flex items-center gap-1 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#131927] p-0.5">
              <button
                type="button"
                onClick={handleUndo}
                disabled={past.length === 0}
                title={`${t.undo} (Ctrl+Z)`}
                className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-lg text-xs sm:text-sm font-medium text-[#3C2F22] dark:text-[#EAE2D3] hover:bg-[#EFE8DB] dark:hover:bg-[#1C2438] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
              >
                <Undo2 className="w-4 h-4" />
                <span className="hidden sm:inline">{t.undo}</span>
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={future.length === 0}
                title={`${t.redo} (Ctrl+Y)`}
                className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-lg text-xs sm:text-sm font-medium text-[#3C2F22] dark:text-[#EAE2D3] hover:bg-[#EFE8DB] dark:hover:bg-[#1C2438] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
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
              title={t.compareHold}
              aria-label={t.compareHold}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#131927] text-xs sm:text-sm font-medium text-[#3C2F22] dark:text-[#EAE2D3] hover:bg-[#F3E9D8] dark:hover:bg-[#1C2438] cursor-pointer whitespace-nowrap select-none"
            >
              <Eye className="w-4 h-4" />
              <span className="hidden sm:inline">{t.compareHold}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSplitCompare((v) => !v);
                setSplitPos(50);
              }}
              aria-pressed={splitCompare}
              title={t.splitCompareToggle}
              aria-label={t.splitCompareToggle}
              className={`inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl border text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                splitCompare
                  ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#8E5F1E] dark:bg-[#DFB365] text-[#FFFDF9] dark:text-[#140F08]'
                  : 'border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#131927] text-[#3C2F22] dark:text-[#EAE2D3] hover:bg-[#F3E9D8] dark:hover:bg-[#1C2438]'
              }`}
            >
              <SplitSquareHorizontal className="w-4 h-4" />
              <span className="hidden sm:inline">{t.splitCompareToggle}</span>
            </button>

            {past.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  commitState(() => structuredClone(DEFAULT_EDIT_STATE));
                  setSelectedLayerId(null);
                  setSelectedBlurId(null);
                }}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#131927] text-xs sm:text-sm font-medium text-[#5A4733] dark:text-[#C8BFA9] hover:text-red-600 dark:hover:text-red-400 hover:border-red-200 dark:hover:border-red-900/50 cursor-pointer whitespace-nowrap"
              >
                <span>{t.resetAllEdits}</span>
              </button>
            )}
          </div>

          {/* Quick Export & WhatsApp actions */}
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => handleSaveGallery()}
              disabled={isExporting}
              className="btn-cinema flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 rounded-xl text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>{t.saveToGallery}</span>
            </button>
            <button
              type="button"
              onClick={handleShareWA}
              disabled={isExporting}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <MessageCircle className="w-4 h-4" />
              <span>{t.sendWhatsApp}</span>
            </button>
          </div>
        </div>

        {/* Single-line Scrollable Creative Tools Strip */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          <button
            type="button"
            onClick={() => setBatchOpen(true)}
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FBF4E6] dark:bg-[#161D2F] text-xs font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#F3E7D0] dark:hover:bg-[#1E273F] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Layers className="w-3.5 h-3.5" />
            <span>{t.batchPhotoBtn}</span>
          </button>
          <button
            type="button"
            onClick={() => setCollageOpen(true)}
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FBF4E6] dark:bg-[#161D2F] text-xs font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#F3E7D0] dark:hover:bg-[#1E273F] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>{t.collageBtn}</span>
          </button>
          <button
            type="button"
            onClick={() => setSlideshowOpen(true)}
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FBF4E6] dark:bg-[#161D2F] text-xs font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#F3E7D0] dark:hover:bg-[#1E273F] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Film className="w-3.5 h-3.5" />
            <span>{t.slideshowBtn}</span>
          </button>
          <button
            type="button"
            onClick={() => setStickerOpen(true)}
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FBF4E6] dark:bg-[#161D2F] text-xs font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#F3E7D0] dark:hover:bg-[#1E273F] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Sticker className="w-3.5 h-3.5" />
            <span>{t.stickerBtn}</span>
          </button>
          <button
            type="button"
            onClick={() => setCarouselOpen(true)}
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FBF4E6] dark:bg-[#161D2F] text-xs font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#F3E7D0] dark:hover:bg-[#1E273F] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Columns className="w-3.5 h-3.5" />
            <span>{t.carouselBtn}</span>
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
                activeTool === 'text' || activeTool === 'sticker' || activeTool === 'sensor' ? 'cursor-move' : 'cursor-default'
              }`}
            />

            {/* Persistent Before/After Split-View Comparison Overlay */}
            {splitCompare && activeTool !== 'crop' && (
              <div
                className="absolute inset-0 select-none touch-none"
                onPointerDown={(e) => {
                  splitDragRef.current = true;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const rect = e.currentTarget.getBoundingClientRect();
                  const pct = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100;
                  setSplitPos(Math.max(4, Math.min(96, pct)));
                }}
                onPointerMove={(e) => {
                  if (!splitDragRef.current) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const pct = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100;
                  setSplitPos(Math.max(4, Math.min(96, pct)));
                }}
                onPointerUp={() => {
                  splitDragRef.current = false;
                }}
                onPointerCancel={() => {
                  splitDragRef.current = false;
                }}
              >
                <canvas
                  ref={origCanvasRef}
                  className="pointer-events-none absolute inset-0 w-full h-full object-contain"
                  style={{clipPath: `inset(0 ${100 - splitPos}% 0 0)`}}
                />
                <span className="pointer-events-none absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md bg-black/65 text-white text-[10px] font-semibold">
                  {isIndonesian ? 'Sebelum' : 'Before'}
                </span>
                <span className="pointer-events-none absolute top-2.5 right-2.5 px-2 py-0.5 rounded-md bg-black/65 text-[#DFB365] text-[10px] font-semibold">
                  {isIndonesian ? 'Sesudah' : 'After'}
                </span>
                <div
                  className="pointer-events-none absolute inset-y-0 w-0.5 bg-[#DFB365] shadow-[0_0_8px_rgba(0,0,0,0.6)]"
                  style={{left: `${splitPos}%`}}
                >
                  <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-8 h-8 rounded-full bg-[#DFB365] text-[#140F08] border-2 border-white shadow-lg flex items-center justify-center">
                    <SplitSquareHorizontal className="w-4 h-4" />
                  </div>
                </div>
              </div>
            )}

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
            {activeTool === 'sensor' && (present.blurRegions?.length || 0) > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-sans">{t.sensorDragHint}</span>
              </>
            )}
            {splitCompare && activeTool !== 'crop' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-sans text-[#8E5F1E] dark:text-[#DFB365]">{t.splitCompareHint}</span>
              </>
            )}
          </div>
        </div>

        {/* Right: Smart Suggestions + Tool Tabs & Inspector */}
        <div className="lg:col-span-4 space-y-3">
          {photoAnalysis && photoAnalysis.recommendations.length > 0 && !photoRecsDismissed && (
            <div className="rounded-2xl border border-[#C99646]/30 dark:border-[#DFB365]/25 bg-[#FBF4E6]/90 dark:bg-[#141B2D]/95 p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#5C3D12] dark:text-[#F0CF8E]">
                    <Lightbulb className="w-3.5 h-3.5 text-[#8E5F1E] dark:text-[#DFB365] shrink-0" />
                    <span>{t.smartRecTitle}</span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-[#685847] dark:text-[#A89F8F]">
                    {photoAnalysis.summary}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPhotoRecsDismissed(true)}
                  aria-label={t.smartDismiss}
                  className="p-1 rounded-lg text-[#7A6957] hover:text-[#1E1610] dark:text-[#A89F8F] dark:hover:text-[#F6F0E4] cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="divide-y divide-[#8A6028]/12 dark:divide-[#DFB365]/12">
                {photoAnalysis.recommendations.map((rec: PhotoRecommendation) => (
                  <div
                    key={rec.id}
                    className="py-2 first:pt-0.5 last:pb-0 flex items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#2E231A] dark:text-[#F4ECDF] truncate">
                        {rec.title}
                      </div>
                      <div className="text-[11px] text-[#685847] dark:text-[#A89F8F] leading-snug">
                        {rec.reason}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (rec.kind === 'adjust' && rec.adjustments) {
                          commitState((prev) => ({
                            ...prev,
                            adjustments: {
                              ...prev.adjustments,
                              ...rec.adjustments,
                            },
                          }));
                          setActiveTool('adjust');
                          onToast(t.smartPhotoAppliedToast);
                        } else if (rec.kind === 'export' && rec.exportConfig) {
                          if (rec.exportConfig.format) setExportFormat(rec.exportConfig.format);
                          if (rec.exportConfig.res) setExportRes(rec.exportConfig.res);
                          if (rec.exportConfig.quality) setExportQuality(rec.exportConfig.quality);
                          if (rec.exportConfig.targetSize) setTargetSize(rec.exportConfig.targetSize);
                          setActiveTool('export');
                          onToast(t.smartPhotoExportToast);
                        } else if (rec.kind === 'crop' && rec.cropPreset) {
                          applyAspectPreset(rec.cropPreset.id, rec.cropPreset.ratio);
                          setActiveTool('crop');
                          onToast(t.smartRecAppliedToast);
                        }
                      }}
                      className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                        rec.kind === 'adjust'
                          ? 'btn-cinema'
                          : 'border border-[#8A6028]/25 dark:border-[#DFB365]/25 bg-[#FFFDF9] dark:bg-[#0D1320] text-[#7F5318] dark:text-[#DFB365]'
                      }`}
                    >
                      {rec.actionLabel}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="cinema-card rounded-3xl overflow-hidden">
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

                {/* Pas Foto Background Color Swatches */}
                <div className="pt-3 border-t border-[#8A6028]/14 dark:border-[#DFB365]/12 space-y-2">
                  <div className="text-xs font-semibold text-[#3E3024] dark:text-[#EAE2D3]">
                    {t.pasFotoBgLabel}
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(
                      [
                        {id: '', label: t.pasFotoBgNone, swatch: 'linear-gradient(135deg,#e5e7eb,#9ca3af)'},
                        {id: '#C62828', label: t.pasFotoBgRed, swatch: '#C62828'},
                        {id: '#1565C0', label: t.pasFotoBgBlue, swatch: '#1565C0'},
                        {id: '#FFFFFF', label: t.pasFotoBgWhite, swatch: '#FFFFFF'},
                      ] as const
                    ).map((bg) => {
                      const active = (present.pasFotoBg || '') === bg.id;
                      return (
                        <button
                          key={bg.label}
                          type="button"
                          onClick={() => commitState((prev) => ({...prev, pasFotoBg: bg.id}))}
                          className={`flex flex-col items-center gap-1 py-2 px-1 rounded-xl border text-[11px] font-semibold cursor-pointer transition-colors ${
                            active
                              ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#FBF4E6] dark:bg-[#1C2336] text-[#8E5F1E] dark:text-[#DFB365]'
                              : 'border-[#8A6028]/16 dark:border-[#DFB365]/14 text-[#4A3B2C] dark:text-[#D5C9B6]'
                          }`}
                        >
                          <span
                            className="w-5 h-5 rounded-full border border-black/15"
                            style={{background: bg.swatch}}
                          />
                          <span>{bg.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => commitState((prev) => ({...prev, aspectPreset: 'free', pasFotoBg: '', crop: {x: 0, y: 0, w: 1, h: 1}}))}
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

            {/* PRIVACY SENSOR / BLUR */}
            {activeTool === 'sensor' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {t.sensorTitle}
                  </div>
                  <button
                    type="button"
                    onClick={addBlurRegion}
                    className="btn-cinema inline-flex items-center gap-1 min-h-[34px] px-3 rounded-xl text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t.sensorAddBtn.replace(/^\+\s*/, '')}</span>
                  </button>
                </div>

                {(present.blurRegions?.length || 0) === 0 ? (
                  <p className="text-xs leading-relaxed text-[#685847] dark:text-[#A89F8F] rounded-xl bg-[#F7F1E5] dark:bg-[#151C2E] p-3">
                    {t.sensorEmpty}
                  </p>
                ) : (
                  <div className="space-y-3">
                    <div className="flex flex-wrap gap-1.5">
                      {(present.blurRegions || []).map((reg, idx) => (
                        <button
                          key={reg.id}
                          type="button"
                          onClick={() => setSelectedBlurId(reg.id)}
                          className={`min-h-[32px] px-2.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                            selectedBlurId === reg.id
                              ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#FBF4E6] dark:bg-[#1C2336] text-[#8E5F1E] dark:text-[#DFB365]'
                              : 'border-[#8A6028]/16 dark:border-[#DFB365]/14 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          #{idx + 1} · {reg.mode === 'pixelate' ? t.sensorModePixel : t.sensorModeBlur}
                        </button>
                      ))}
                    </div>

                    {selectedBlur && (
                      <div className="space-y-3 pt-3 border-t border-[#8A6028]/14 dark:border-[#DFB365]/12">
                        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
                          {(['blur', 'pixelate'] as const).map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() =>
                                commitState((prev) => ({
                                  ...prev,
                                  blurRegions: (prev.blurRegions || []).map((r) =>
                                    r.id === selectedBlur.id ? {...r, mode: m} : r,
                                  ),
                                }))
                              }
                              className={`min-h-[34px] rounded-lg text-xs font-semibold cursor-pointer ${
                                selectedBlur.mode === m
                                  ? 'bg-white dark:bg-[#131822] text-[#8E5F1E] dark:text-[#DFB365] shadow-sm'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {m === 'blur' ? t.sensorModeBlur : t.sensorModePixel}
                            </button>
                          ))}
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex justify-between text-xs">
                            <span className="text-slate-600 dark:text-slate-300">{t.sensorStrength}</span>
                            <span className="font-mono-num text-slate-500">{selectedBlur.strength}%</span>
                          </div>
                          <input
                            type="range"
                            min={15}
                            max={100}
                            value={selectedBlur.strength}
                            onPointerDown={() => {
                              sliderSnapRef.current = structuredClone(present);
                            }}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              updateLive((prev) => ({
                                ...prev,
                                blurRegions: (prev.blurRegions || []).map((r) =>
                                  r.id === selectedBlur.id ? {...r, strength: val} : r,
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

                        <button
                          type="button"
                          onClick={deleteSelectedBlur}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{t.sensorDeleteBtn}</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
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
                {/* Ready-made Frames */}
                <div className="space-y-2.5">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {t.photoFrameLabel}
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        {id: 'none', label: t.frameNone},
                        {id: 'batik_gold', label: t.frameBatikGold},
                        {id: 'polaroid', label: t.framePolaroid},
                        {id: 'minimal', label: t.frameMinimal},
                        {id: 'story', label: t.frameStory},
                      ] as {id: PhotoFrameId; label: string}[]
                    ).map((fr) => (
                      <button
                        key={fr.id}
                        type="button"
                        onClick={() => commitState((prev) => ({...prev, frame: fr.id}))}
                        className={`min-h-[38px] px-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                          (present.frame || 'none') === fr.id
                            ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#FBF4E6] dark:bg-[#1C2336] text-[#8E5F1E] dark:text-[#DFB365]'
                            : 'border-[#8A6028]/16 dark:border-[#DFB365]/14 text-slate-700 dark:text-slate-300 hover:bg-[#EFE8DB]/50 dark:hover:bg-[#171E2E]'
                        }`}
                      >
                        {fr.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Lightweight Watermark */}
                <div className="rounded-xl border border-[#8A6028]/16 dark:border-[#DFB365]/14 p-3 space-y-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      commitState((prev) => ({
                        ...prev,
                        watermark: {
                          enabled: !(prev.watermark?.enabled),
                          text: prev.watermark?.text || 'KlipFoto',
                          position: prev.watermark?.position || 'bottom-right',
                          opacity: prev.watermark?.opacity ?? 0.8,
                        },
                      }))
                    }
                    className="w-full flex items-center justify-between gap-2 text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 cursor-pointer"
                  >
                    <span>{t.wmTitle}</span>
                    <span
                      className={`w-9 h-5 rounded-full transition-colors relative shrink-0 ${
                        present.watermark?.enabled
                          ? 'bg-[#8E5F1E] dark:bg-[#DFB365]'
                          : 'bg-[#D8CCB7] dark:bg-[#2D354A]'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                          present.watermark?.enabled ? 'left-4.5' : 'left-0.5'
                        }`}
                      />
                    </span>
                  </button>
                  {present.watermark?.enabled && (
                    <div className="space-y-2.5">
                      <input
                        ref={logoInputRef}
                        type="file"
                        accept="image/png,image/webp,image/jpeg"
                        className="sr-only"
                        onChange={(e) => {
                          handleWatermarkLogoChange(e.target.files).catch(() => {});
                          e.target.value = '';
                        }}
                      />
                      <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                        {(['text', 'image'] as const).map((wmType) => (
                          <button
                            key={wmType}
                            type="button"
                            onClick={() =>
                              commitState((prev) => ({
                                ...prev,
                                watermark: {
                                  ...(prev.watermark || {
                                    enabled: true,
                                    text: 'KlipFoto',
                                    position: 'bottom-right',
                                    opacity: 0.85,
                                  }),
                                  type: wmType,
                                },
                              }))
                            }
                            className={`min-h-[30px] rounded-md text-[11px] font-semibold cursor-pointer ${
                              (present.watermark?.type || 'text') === wmType
                                ? 'bg-white dark:bg-[#131822] text-[#8E5F1E] dark:text-[#DFB365] shadow-sm'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {wmType === 'text' ? t.wmTypeText : t.wmTypeLogo}
                          </button>
                        ))}
                      </div>

                      {(present.watermark?.type || 'text') === 'text' ? (
                        <input
                          type="text"
                          maxLength={40}
                          value={present.watermark.text}
                          onChange={(e) =>
                            updateLive((prev) => ({
                              ...prev,
                              watermark: {
                                ...(prev.watermark || {
                                  enabled: true,
                                  type: 'text',
                                  text: 'KlipFoto',
                                  position: 'bottom-right',
                                  opacity: 0.8,
                                }),
                                text: e.target.value,
                              },
                            }))
                          }
                          placeholder={t.wmPlaceholder}
                          className="w-full min-h-[36px] px-3 rounded-lg border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#0D1320] text-xs text-slate-900 dark:text-slate-100"
                        />
                      ) : (
                        <div className="space-y-2">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => logoInputRef.current?.click()}
                              className="flex-1 min-h-[36px] px-3 rounded-lg border border-dashed border-[#8A6028]/30 dark:border-[#DFB365]/30 text-xs font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#F7F1E5] dark:hover:bg-[#182034] cursor-pointer"
                            >
                              {t.wmLogoPick}
                            </button>
                            {present.watermark.imageDataUrl && (
                              <img
                                src={present.watermark.imageDataUrl}
                                alt="Logo"
                                className="w-9 h-9 rounded-lg object-contain border border-[#8A6028]/20 bg-white/80 dark:bg-black/40 p-0.5 shrink-0"
                              />
                            )}
                          </div>
                          <div className="space-y-1">
                            <div className="flex justify-between text-[11px]">
                              <span className="text-slate-600 dark:text-slate-400">{t.wmLogoScale}</span>
                              <span className="font-mono-num text-slate-500">
                                {Math.round((present.watermark.imageScale ?? 0.16) * 100)}%
                              </span>
                            </div>
                            <input
                              type="range"
                              min={8}
                              max={35}
                              value={Math.round((present.watermark.imageScale ?? 0.16) * 100)}
                              onChange={(e) => {
                                const scale = Number(e.target.value) / 100;
                                updateLive((prev) => ({
                                  ...prev,
                                  watermark: {
                                    ...(prev.watermark || {
                                      enabled: true,
                                      type: 'image',
                                      text: 'KlipFoto',
                                      position: 'bottom-right',
                                      opacity: 0.85,
                                    }),
                                    imageScale: scale,
                                  },
                                }));
                              }}
                              className="studio-slider"
                            />
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-1.5">
                        {(
                          [
                            {id: 'top-left', label: t.wmPosTL},
                            {id: 'top-right', label: t.wmPosTR},
                            {id: 'bottom-left', label: t.wmPosBL},
                            {id: 'bottom-right', label: t.wmPosBR},
                          ] as {id: WatermarkPosition; label: string}[]
                        ).map((pos) => (
                          <button
                            key={pos.id}
                            type="button"
                            onClick={() =>
                              commitState((prev) => ({
                                ...prev,
                                watermark: {
                                  ...(prev.watermark || {
                                    enabled: true,
                                    text: 'KlipFoto',
                                    position: 'bottom-right',
                                    opacity: 0.8,
                                  }),
                                  position: pos.id,
                                },
                              }))
                            }
                            className={`min-h-[30px] rounded-lg text-[11px] font-medium border cursor-pointer ${
                              present.watermark?.position === pos.id
                                ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#FBF4E6] dark:bg-[#1C2336] text-[#8E5F1E] dark:text-[#DFB365]'
                                : 'border-[#8A6028]/14 dark:border-[#DFB365]/12 text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {pos.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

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
                    {t.exportTargetSize}
                  </div>
                  <div className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
                    {(
                      [
                        {id: 'auto', label: t.targetAuto},
                        {id: '200k', label: t.target200k},
                        {id: '500k', label: t.target500k},
                        {id: '1m', label: t.target1m},
                        {id: '2m', label: t.target2m},
                      ] as {id: TargetSizeId; label: string}[]
                    ).map((sz) => (
                      <button
                        key={sz.id}
                        type="button"
                        onClick={() => setTargetSize(sz.id)}
                        className={`min-h-[36px] rounded-lg text-[10px] sm:text-[11px] font-semibold font-mono-num cursor-pointer ${
                          targetSize === sz.id
                            ? 'bg-white dark:bg-[#131822] text-[#8E5F1E] dark:text-[#DFB365] shadow-sm'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {sz.label}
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

                {/* Privacy EXIF/GPS Metadata Strip Toggle */}
                <div className="rounded-xl border border-[#8A6028]/16 dark:border-[#DFB365]/16 bg-[#FBF4E6]/65 dark:bg-[#141A29] p-3 flex items-start justify-between gap-2.5">
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-semibold text-[#1E1610] dark:text-[#F6F0E4] flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>{t.stripMetaLabel}</span>
                    </div>
                    <p className="text-[11px] text-[#685847] dark:text-[#A89F8F]">
                      {t.stripMetaHint}
                    </p>
                    {stripMeta && (
                      <div className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                        ✓ {t.stripMetaBadge}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={stripMeta}
                    onClick={() => setStripMeta((v) => !v)}
                    className={`relative w-10 h-6 rounded-full transition-colors shrink-0 cursor-pointer ${
                      stripMeta ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`block w-4 h-4 rounded-full bg-white shadow transition-transform ${
                        stripMeta ? 'translate-x-5' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2.5">
                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={() => handleSaveGallery()}
                    className="btn-cinema w-full min-h-[46px] rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>{t.saveToGallery}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={handleQuickExport200k}
                    className="w-full min-h-[42px] rounded-xl border border-[#8A6028]/25 dark:border-[#DFB365]/25 bg-[#FBF4E6] dark:bg-[#192136] text-xs font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#F3E9D8] dark:hover:bg-[#222C46] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{t.pasFotoQuickBtn}</span>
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

      <BatchPhotoModal
        open={batchOpen}
        onClose={() => setBatchOpen(false)}
        t={t}
        editState={present}
        exportFormat={exportFormat}
        exportQuality={exportQuality}
        maxEdge={getMaxEdge(exportRes)}
        targetBytes={getTargetBytes(targetSize)}
        onRecordHistory={onRecordHistory}
        onToast={onToast}
      />
      <CollageModal
        open={collageOpen}
        onClose={() => setCollageOpen(false)}
        t={t}
        onRecordHistory={onRecordHistory}
        onToast={onToast}
      />
      <SlideshowModal
        open={slideshowOpen}
        onClose={() => setSlideshowOpen(false)}
        t={t}
        onRecordHistory={onRecordHistory}
        onToast={onToast}
      />
      <StickerMakerModal
        open={stickerOpen}
        onClose={() => setStickerOpen(false)}
        t={t}
        initialImageFile={activePhotoFile}
        onRecordHistory={onRecordHistory}
        onToast={onToast}
      />
      <CarouselModal
        open={carouselOpen}
        onClose={() => setCarouselOpen(false)}
        t={t}
        initialImageFile={activePhotoFile}
        onRecordHistory={onRecordHistory}
        onToast={onToast}
      />
    </div>
  );
};
