import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Bell,
  BellOff,
  Bookmark,
  Camera,
  CheckCircle2,
  ChevronDown,
  Columns2,
  Crop,
  Download,
  FileAudio,
  FileText,
  FileVideo,
  Film,
  FlipHorizontal2,
  Gauge,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Lightbulb,
  Link2,
  Merge,
  MessageCircle,
  Music2,
  Palette,
  Play,
  Plus,
  RotateCw,
  Scissors,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Square,
  Sticker,
  Trash2,
  Type,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
  Wand2,
  X,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import type {
  AspectRatioOption,
  AudioBitrateOption,
  BgAudioMode,
  CompressionPreset,
  ConversionJob,
  CropFitMode,
  CustomPreset,
  EqPreset,
  HistoryRecord,
  MergeTransitionType,
  OutputFormat,
  ResolutionOption,
  SelectedVideoItem,
  SpeedOption,
  StabilizationLevel,
  VideoFilterId,
  VideoRotateOption,
  WatermarkConfig,
  WatermarkPosition,
} from '../types';
import {TransitionPreviewStage} from './TransitionPreviewStage';
import type {TranslationKeys} from '../i18n';
import {
  formatBytes,
  formatSaveResultToast,
  isInIframe,
  isNativeCapacitor,
  sanitizeFilename,
  saveFileToDevice,
  shareFileNative,
  shareToWhatsApp,
  stripExtension,
  type NotificationStatus,
} from '../utils/mediaUtils';
import {
  analyzeVideoRecommendations,
  type VideoRecommendation,
} from '../utils/smartRecommend';
import {
  captureVideoFrameAsFile,
  computeAspectGeometry,
  formatDuration,
  probeVideoMetadata,
} from '../utils/videoMeta';
import {loadWatermarkLogoDataUrl} from '../utils/logoLoader';
import {parseSrt} from '../utils/srtParser';
import {BatchCropModal} from './BatchCropModal';
import {BeforeAfterModal} from './BeforeAfterModal';
import {MultiTrimModal} from './MultiTrimModal';
import {SlideshowModal} from './SlideshowModal';
import {StickerMakerModal} from './StickerMakerModal';

const CUSTOM_PRESETS_KEY = 'klipfoto_custom_presets';

interface VideoConverterProps {
  t: TranslationKeys;
  jobs: ConversionJob[];
  notificationStatus: NotificationStatus;
  incomingFile?: {file: File; token: number} | null;
  onConsumeIncomingFile?: () => void;
  onSendFrameToPhoto?: (file: File) => void;
  onGetSourceFile?: (jobId: string) => File | undefined;
  onQuickNavigate?: (intent: 'downloader' | 'batch_photo' | 'audio_playlist' | 'collage') => void;
  onEnableNotifications: () => Promise<void>;
  onEnqueueFiles: (
    items: SelectedVideoItem[],
    options: {
      outputFormat: OutputFormat;
      compression: CompressionPreset;
      resolution: ResolutionOption;
      audioBitrate: AudioBitrateOption;
      muteAudio?: boolean;
      aspectRatio: AspectRatioOption;
      cropMode: CropFitMode;
      cropOffsetX: number;
      cropOffsetY: number;
      speed: SpeedOption;
      stabilization?: StabilizationLevel;
      noiseReduce?: boolean;
      normalizeAudio?: boolean;
      eqPreset?: EqPreset;
      rotate?: VideoRotateOption;
      flipH?: boolean;
      reverse?: boolean;
      videoFilter?: VideoFilterId;
      videoBrightness?: number;
      videoContrast?: number;
      videoSaturation?: number;
      videoFadeInSec?: number;
      videoFadeOutSec?: number;
      autoCutSilence?: boolean;
      watermark?: WatermarkConfig;
      subtitleFile?: File;
      bgAudioFile?: File;
      bgAudioMode?: BgAudioMode;
      originalVolume?: number;
      bgAudioVolume?: number;
      fadeInSec?: number;
      fadeOutSec?: number;
      outputBaseNames?: Record<string, string>;
    },
  ) => void;
  onMergeVideos?: (
    files: File[],
    options: {
      resolution: ResolutionOption;
      compression: CompressionPreset;
      muteAudio?: boolean;
      transition?: MergeTransitionType;
      transitionDuration?: number;
    },
  ) => void;
  onHighlightSegments?: (
    file: File,
    segments: Array<{start: number; end: number}>,
    options: {resolution: ResolutionOption; compression: CompressionPreset; muteAudio?: boolean},
  ) => void;
  onRecordHistory?: (item: HistoryRecord, blob?: Blob) => void;
  onClearCompleted: () => void;
  onRemoveJob: (id: string) => void;
  onToast: (msg: string) => void;
}

const FORMAT_OPTIONS: {value: OutputFormat; label: string; kind: 'video' | 'audio'}[] = [
  {value: 'mp4', label: 'MP4', kind: 'video'},
  {value: 'mkv', label: 'MKV', kind: 'video'},
  {value: 'webm', label: 'WebM', kind: 'video'},
  {value: 'mov', label: 'MOV', kind: 'video'},
  {value: 'gif', label: 'GIF', kind: 'video'},
  {value: 'mp3', label: 'MP3', kind: 'audio'},
];

const ASPECT_OPTIONS: {value: AspectRatioOption; label: string; boxW: string; boxH: string}[] = [
  {value: 'original', label: '', boxW: 'w-4', boxH: 'h-3'},
  {value: '16:9', label: '16:9', boxW: 'w-5', boxH: 'h-3'},
  {value: '9:16', label: '9:16', boxW: 'w-2.5', boxH: 'h-4'},
  {value: '1:1', label: '1:1', boxW: 'w-3.5', boxH: 'h-3.5'},
  {value: '4:5', label: '4:5', boxW: 'w-3', boxH: 'h-3.5'},
];

const RESOLUTION_OPTIONS: ResolutionOption[] = ['original', '1080', '720', '480'];
const BITRATE_OPTIONS: AudioBitrateOption[] = ['128', '192', '256', '320'];
const SPEED_OPTIONS: SpeedOption[] = [0.5, 1, 1.25, 1.5, 2];

export const VideoConverter: React.FC<VideoConverterProps> = ({
  t,
  jobs,
  notificationStatus,
  incomingFile,
  onConsumeIncomingFile,
  onSendFrameToPhoto,
  onGetSourceFile,
  onQuickNavigate,
  onEnableNotifications,
  onEnqueueFiles,
  onMergeVideos,
  onHighlightSegments,
  onRecordHistory,
  onClearCompleted,
  onRemoveJob,
  onToast,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const srtInputRef = useRef<HTMLInputElement>(null);
  const bgAudioInputRef = useRef<HTMLInputElement>(null);
  const ringtoneAudioRef = useRef<HTMLAudioElement | null>(null);
  const ringtoneUrlRef = useRef<string | null>(null);
  const [selectedItems, setSelectedItems] = useState<SelectedVideoItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);

  const [outputFormat, setOutputFormat] = useState<OutputFormat>('mp4');
  const [compression, setCompression] = useState<CompressionPreset>('balanced');
  const [resolution, setResolution] = useState<ResolutionOption>('original');
  const [audioBitrate, setAudioBitrate] = useState<AudioBitrateOption>('192');
  const [muteAudio, setMuteAudio] = useState(false);

  // Batch crop, fit mode, anchor focus & speed
  const [aspectRatio, setAspectRatio] = useState<AspectRatioOption>('original');
  const [cropMode, setCropMode] = useState<CropFitMode>('fill');
  const [batchOffsetX, setBatchOffsetX] = useState(0.5);
  const [batchOffsetY, setBatchOffsetY] = useState(0.5);
  const [speed, setSpeed] = useState<SpeedOption>(1);
  const [stabilization, setStabilization] = useState<StabilizationLevel>('off');
  const [noiseReduce, setNoiseReduce] = useState(false);
  const [normalizeAudio, setNormalizeAudio] = useState(false);
  const [eqPreset, setEqPreset] = useState<EqPreset>('none');
  const [videoRotate, setVideoRotate] = useState<VideoRotateOption>(0);
  const [videoFlipH, setVideoFlipH] = useState(false);
  const [videoReverse, setVideoReverse] = useState(false);
  const [videoFilter, setVideoFilter] = useState<VideoFilterId>('none');
  const [videoBrightness, setVideoBrightness] = useState(0);
  const [videoContrast, setVideoContrast] = useState(0);
  const [videoSaturation, setVideoSaturation] = useState(0);
  const [videoFadeInSec, setVideoFadeInSec] = useState(0);
  const [videoFadeOutSec, setVideoFadeOutSec] = useState(0);
  const [autoCutSilence, setAutoCutSilence] = useState(false);
  const [batchRenamePrefix, setBatchRenamePrefix] = useState('');
  const [multiTrimItem, setMultiTrimItem] = useState<SelectedVideoItem | null>(null);
  const [slideshowOpen, setSlideshowOpen] = useState(false);
  const [stickerOpen, setStickerOpen] = useState(false);
  const [watermark, setWatermark] = useState<WatermarkConfig>({
    enabled: false,
    type: 'text',
    text: 'KlipFoto',
    imageScale: 0.16,
    position: 'bottom-right',
    opacity: 0.8,
  });
  const [subtitleFile, setSubtitleFile] = useState<File | null>(null);
  const [subtitleCount, setSubtitleCount] = useState(0);

  // User-saved custom presets
  const [customPresets, setCustomPresets] = useState<CustomPreset[]>(() => {
    try {
      const raw = localStorage.getItem(CUSTOM_PRESETS_KEY);
      if (raw) return JSON.parse(raw) as CustomPreset[];
    } catch {
      // ignore
    }
    return [];
  });
  const [presetNameDraft, setPresetNameDraft] = useState('');

  const [cropModalOpen, setCropModalOpen] = useState(false);
  const [cropModalIndex, setCropModalIndex] = useState(0);
  const [previewJob, setPreviewJob] = useState<ConversionJob | null>(null);
  const [compareJob, setCompareJob] = useState<ConversionJob | null>(null);
  const [mergeModalOpen, setMergeModalOpen] = useState(false);
  const [mergeOrderIds, setMergeOrderIds] = useState<string[]>([]);
  const [mergeTransition, setMergeTransition] = useState<MergeTransitionType>('fade');
  const [mergeTransitionDuration, setMergeTransitionDuration] = useState<number>(0.8);
  const [bgAudioFile, setBgAudioFile] = useState<File | null>(null);
  const [bgAudioMode, setBgAudioMode] = useState<BgAudioMode>('mix');
  const [originalVolume, setOriginalVolume] = useState<number>(100);
  const [bgAudioVolume, setBgAudioVolume] = useState<number>(60);
  const [fadeInSec, setFadeInSec] = useState<number>(0);
  const [fadeOutSec, setFadeOutSec] = useState<number>(0);
  const [ringtonePlaying, setRingtonePlaying] = useState(false);
  const [audioPreviewDur, setAudioPreviewDur] = useState<number>(0);
  const [recsDismissed, setRecsDismissed] = useState(false);
  const lastIncomingTokenRef = useRef<number | null>(null);
  const isIndonesian = t.clearCompleted.toLowerCase().includes('bersih');

  const selectedSig = selectedItems
    .map((it) => `${it.id}:${it.width || 0}x${it.height || 0}:${Math.round(it.duration || 0)}`)
    .join('|');
  useEffect(() => {
    setRecsDismissed(false);
  }, [selectedItems.length]);

  const videoRecs = useMemo(
    () => analyzeVideoRecommendations(selectedItems, outputFormat, isIndonesian),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedSig, outputFormat, isIndonesian],
  );

  const handleApplyVideoRec = (rec: VideoRecommendation) => {
    if (rec.kind === 'merge') {
      handleMergeSelected();
      return;
    }
    if (rec.kind === 'split30' && rec.itemId) {
      const target = selectedItems.find((it) => it.id === rec.itemId);
      if (target) handleSplitWa30s(target);
      return;
    }
    if (rec.preset) {
      if (rec.preset.outputFormat) setOutputFormat(rec.preset.outputFormat);
      if (rec.preset.compression) setCompression(rec.preset.compression);
      if (rec.preset.resolution) setResolution(rec.preset.resolution);
      if (rec.preset.audioBitrate) setAudioBitrate(rec.preset.audioBitrate);
      if (rec.preset.aspectRatio) setAspectRatio(rec.preset.aspectRatio);
      if (rec.preset.cropMode) setCropMode(rec.preset.cropMode);
      onToast(t.smartRecAppliedToast);
    }
  };

  useEffect(() => {
    try {
      localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(customPresets.slice(0, 12)));
    } catch {
      // ignore
    }
  }, [customPresets]);

  // Close preview/compare modal if the job was removed/cleared
  useEffect(() => {
    if (previewJob && !jobs.some((j) => j.id === previewJob.id)) {
      setPreviewJob(null);
    }
    if (compareJob && !jobs.some((j) => j.id === compareJob.id)) {
      setCompareJob(null);
    }
  }, [jobs, previewJob, compareJob]);

  // Clean up ringtone preview audio on unmount or when selection changes
  useEffect(() => {
    return () => {
      if (ringtoneAudioRef.current) {
        ringtoneAudioRef.current.pause();
        ringtoneAudioRef.current = null;
      }
      if (ringtoneUrlRef.current) {
        URL.revokeObjectURL(ringtoneUrlRef.current);
        ringtoneUrlRef.current = null;
      }
    };
  }, []);

  const primaryAudioItem = outputFormat === 'mp3' && selectedItems.length > 0 ? selectedItems[0] : null;
  useEffect(() => {
    if (!primaryAudioItem) {
      setAudioPreviewDur(0);
      if (ringtoneAudioRef.current) {
        ringtoneAudioRef.current.pause();
        setRingtonePlaying(false);
      }
      return;
    }
    if (primaryAudioItem.duration && primaryAudioItem.duration > 0) {
      setAudioPreviewDur(primaryAudioItem.duration);
      return;
    }
    const el = document.createElement(isAudioFile(primaryAudioItem.file) ? 'audio' : 'video');
    const url = URL.createObjectURL(primaryAudioItem.file);
    el.preload = 'metadata';
    el.onloadedmetadata = () => {
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
      setAudioPreviewDur(dur);
      URL.revokeObjectURL(url);
    };
    el.onerror = () => {
      URL.revokeObjectURL(url);
    };
    el.src = url;
  }, [primaryAudioItem?.id]);

  const compressionOptions: {value: CompressionPreset; label: string; desc: string; factor: number}[] = [
    {value: 'balanced', label: t.presetBalanced, desc: t.presetBalancedDesc, factor: 0.55},
    {value: 'compact', label: t.presetCompact, desc: t.presetCompactDesc, factor: 0.34},
    {value: 'whatsapp', label: t.presetWhatsApp, desc: t.presetWhatsAppDesc, factor: 0.25},
    {value: 'high', label: t.presetHigh, desc: t.presetHighDesc, factor: 0.8},
  ];

  const isAudioFile = (file: File) =>
    file.type.startsWith('audio/') || /\.(mp3|wav|m4a|ogg)$/i.test(file.name);

  const handleFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const valid = Array.from(fileList).filter(
      (f) =>
        f.type.startsWith('video/') ||
        f.type.startsWith('audio/') ||
        /\.(mp4|mkv|avi|mov|webm|wmv|flv|3gp|mp3|wav|m4a|ogg)$/i.test(f.name),
    );
    if (valid.length === 0) return;

    const newItems: SelectedVideoItem[] = valid.map((file, idx) => ({
      id: `sel_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      file,
    }));
    setSelectedItems((prev) => [...prev, ...newItems]);

    // Probe dimensions, duration, and thumbnail asynchronously in parallel
    newItems.forEach((item) => {
      probeVideoMetadata(item.file)
        .then((meta) => {
          setSelectedItems((prev) =>
            prev.map((it) =>
              it.id === item.id
                ? {
                    ...it,
                    width: meta.width || undefined,
                    height: meta.height || undefined,
                    duration: meta.duration || undefined,
                    thumbUrl: meta.thumbUrl,
                    trimStart: 0,
                    trimEnd: meta.duration || undefined,
                  }
                : it,
            ),
          );
        })
        .catch(() => {});
    });
  };

  useEffect(() => {
    if (!incomingFile || lastIncomingTokenRef.current === incomingFile.token) return;
    lastIncomingTokenRef.current = incomingFile.token;
    const item: SelectedVideoItem = {
      id: `dl_in_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      file: incomingFile.file,
    };
    setSelectedItems((prev) => [item, ...prev]);
    probeVideoMetadata(item.file)
      .then((meta) => {
        setSelectedItems((prev) =>
          prev.map((it) =>
            it.id === item.id
              ? {
                  ...it,
                  width: meta.width || undefined,
                  height: meta.height || undefined,
                  duration: meta.duration || undefined,
                  thumbUrl: meta.thumbUrl,
                  trimStart: 0,
                  trimEnd: meta.duration || undefined,
                }
              : it,
          ),
        );
      })
      .catch(() => {});
    onToast(t.vcImportedFromDlToast.replace('{name}', incomingFile.file.name));
    onConsumeIncomingFile?.();
  }, [incomingFile, onConsumeIncomingFile, onToast, t.vcImportedFromDlToast]);

  const handleGrabFrame = async (source: Blob, baseName: string, seekTime?: number) => {
    if (!onSendFrameToPhoto) return;
    try {
      const frameFile = await captureVideoFrameAsFile(source, baseName, seekTime);
      onSendFrameToPhoto(frameFile);
      onToast(t.vcGrabFrameOk);
    } catch {
      onToast(t.vcGrabFrameErr);
    }
  };

  const removeSelected = (id: string) => {
    setSelectedItems((prev) => prev.filter((it) => it.id !== id));
  };

  const handleUpdateSelectedItem = (id: string, patch: Partial<SelectedVideoItem>) => {
    setSelectedItems((prev) => prev.map((it) => (it.id === id ? {...it, ...patch} : it)));
  };

  const handleApplyFocusToAll = (offsetX: number, offsetY: number) => {
    setBatchOffsetX(offsetX);
    setBatchOffsetY(offsetY);
    setSelectedItems((prev) =>
      prev.map((it) => ({...it, cropOffsetX: offsetX, cropOffsetY: offsetY})),
    );
    onToast(t.appliedCropAllToast);
  };

  const applyQuickPreset = (
    name: string,
    cfg: {
      format: OutputFormat;
      comp: CompressionPreset;
      res: ResolutionOption;
      ratio: AspectRatioOption;
      mode: CropFitMode;
      mute?: boolean;
    },
  ) => {
    setOutputFormat(cfg.format);
    setCompression(cfg.comp);
    setResolution(cfg.res);
    setAspectRatio(cfg.ratio);
    setCropMode(cfg.mode);
    if (cfg.mute !== undefined) setMuteAudio(cfg.mute);
    onToast(t.presetAppliedToast.replace('{name}', name));
  };

  const hasActiveWatermark = (wm: WatermarkConfig) =>
    wm.enabled &&
    ((wm.type === 'image' && Boolean(wm.imageDataUrl)) ||
      (wm.type !== 'image' && Boolean(wm.text.trim())));

  const handleWatermarkLogoChange = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const loaded = await loadWatermarkLogoDataUrl(file);
    if (loaded.ok === false) {
      onToast(loaded.error === 'too_large' ? t.wmLogoTooLarge : t.wmLogoInvalid);
      return;
    }
    setWatermark((w) => ({
      ...w,
      enabled: true,
      type: 'image',
      imageDataUrl: loaded.dataUrl,
      imageScale: w.imageScale ?? 0.16,
    }));
    onToast(t.wmLogoLoaded);
  };

  const handleSrtPick = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const cues = parseSrt(text);
      if (cues.length === 0) {
        onToast(t.vcSrtInvalid);
        return;
      }
      setSubtitleFile(file);
      setSubtitleCount(cues.length);
      onToast(t.vcSrtLoaded.replace('{name}', file.name).replace('{count}', String(cues.length)));
    } catch {
      onToast(t.vcSrtInvalid);
    }
  };

  const handleSaveCustomPreset = () => {
    const name = presetNameDraft.trim();
    if (!name) return;
    const next: CustomPreset = {
      id: `cp_${Date.now()}`,
      name: name.slice(0, 28),
      outputFormat,
      compression,
      resolution,
      aspectRatio,
      cropMode,
      speed,
      muteAudio,
      stabilization,
      noiseReduce,
      normalizeAudio,
      eqPreset,
      rotate: videoRotate,
      flipH: videoFlipH,
      reverse: videoReverse,
      videoFilter,
      videoBrightness,
      videoContrast,
      videoSaturation,
      videoFadeInSec,
      videoFadeOutSec,
      autoCutSilence,
      watermark: watermark.enabled
        ? {
            enabled: true,
            type: watermark.type || 'text',
            text: watermark.text,
            imageScale: watermark.imageScale,
            position: watermark.position,
            opacity: watermark.opacity,
          }
        : undefined,
    };
    setCustomPresets((prev) => [next, ...prev.filter((p) => p.name !== next.name)].slice(0, 12));
    setPresetNameDraft('');
    onToast(t.vcPresetSaved.replace('{name}', next.name));
  };

  const handleApplyCustomPreset = (preset: CustomPreset) => {
    setOutputFormat(preset.outputFormat);
    setCompression(preset.compression);
    setResolution(preset.resolution);
    setAspectRatio(preset.aspectRatio);
    setCropMode(preset.cropMode);
    setSpeed(preset.speed);
    setMuteAudio(preset.muteAudio);
    setStabilization(preset.stabilization || 'off');
    setNoiseReduce(Boolean(preset.noiseReduce));
    setNormalizeAudio(Boolean(preset.normalizeAudio));
    setEqPreset(preset.eqPreset || 'none');
    setVideoRotate(preset.rotate || 0);
    setVideoFlipH(Boolean(preset.flipH));
    setVideoReverse(Boolean(preset.reverse));
    setVideoFilter(preset.videoFilter || 'none');
    setVideoBrightness(preset.videoBrightness ?? 0);
    setVideoContrast(preset.videoContrast ?? 0);
    setVideoSaturation(preset.videoSaturation ?? 0);
    setVideoFadeInSec(preset.videoFadeInSec ?? 0);
    setVideoFadeOutSec(preset.videoFadeOutSec ?? 0);
    setAutoCutSilence(Boolean(preset.autoCutSilence));
    if (preset.watermark) {
      setWatermark((w) => ({
        ...w,
        ...preset.watermark,
        // Preserve previously loaded logo image data URL if switching back
        imageDataUrl: preset.watermark?.imageDataUrl ?? w.imageDataUrl,
      }));
    }
    onToast(t.vcPresetApplied.replace('{name}', preset.name));
  };

  const handleSplitWa30s = (item: SelectedVideoItem) => {
    const duration = item.duration ?? 0;
    if (!duration || duration <= 30.2) {
      onToast(t.vcSplit30TooShort);
      return;
    }
    const chunkLen = 30;
    const parts: SelectedVideoItem[] = [];
    const outputBaseNames: Record<string, string> = {};
    const base = stripExtension(item.file.name);
    let partIdx = 1;
    for (let start = 0; start < duration - 0.5; start += chunkLen) {
      const end = Math.min(duration, start + chunkLen);
      const partId = `${item.id}_wa_${partIdx}_${Date.now()}`;
      parts.push({
        ...item,
        id: partId,
        trimStart: start,
        trimEnd: end,
      });
      outputBaseNames[partId] = `${base}-wa-${partIdx}`;
      partIdx += 1;
    }
    onEnqueueFiles(parts, {
      outputFormat: 'mp4',
      compression: 'whatsapp',
      resolution: '720',
      audioBitrate,
      muteAudio,
      aspectRatio,
      cropMode,
      cropOffsetX: item.cropOffsetX ?? batchOffsetX,
      cropOffsetY: item.cropOffsetY ?? batchOffsetY,
      speed: 1,
      watermark: hasActiveWatermark(watermark) ? watermark : undefined,
      subtitleFile: subtitleFile || undefined,
      outputBaseNames,
    });
    onToast(t.vcSplit30Enqueued.replace('{count}', String(parts.length)));
  };

  const handleMergeSelected = () => {
    if (!onMergeVideos) return;
    if (selectedVideoList.length < 2) {
      onToast(t.vcMergeNeedTwo);
      return;
    }
    setMergeOrderIds(selectedVideoList.map((v) => v.id));
    setMergeModalOpen(true);
  };

  const handleConfirmMerge = () => {
    if (!onMergeVideos) return;
    const ordered = mergeOrderIds
      .map((id) => selectedVideoList.find((v) => v.id === id))
      .filter((v): v is SelectedVideoItem => Boolean(v));
    if (ordered.length < 2) {
      onToast(t.vcMergeNeedTwo);
      return;
    }
    onMergeVideos(
      ordered.map((v) => v.file),
      {
        resolution,
        compression,
        muteAudio,
        transition: mergeTransition,
        transitionDuration: mergeTransitionDuration,
      },
    );
    onToast(t.vcMergeStarted.replace('{count}', String(ordered.length)));
    setMergeModalOpen(false);
    setSelectedItems([]);
  };

  const handleMoveMergeClip = (idx: number, delta: -1 | 1) => {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= mergeOrderIds.length) return;
    setMergeOrderIds((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, moved);
      return copy;
    });
  };

  const handleToggleRingtonePreview = () => {
    if (!primaryAudioItem) return;
    if (ringtonePlaying && ringtoneAudioRef.current) {
      ringtoneAudioRef.current.pause();
      setRingtonePlaying(false);
      return;
    }
    if (ringtoneAudioRef.current) {
      ringtoneAudioRef.current.pause();
    }
    if (ringtoneUrlRef.current) {
      URL.revokeObjectURL(ringtoneUrlRef.current);
    }
    const url = URL.createObjectURL(primaryAudioItem.file);
    ringtoneUrlRef.current = url;
    const audio = new Audio(url);
    const startSec = primaryAudioItem.trimStart ?? 0;
    const endSec =
      primaryAudioItem.trimEnd && primaryAudioItem.trimEnd > startSec
        ? primaryAudioItem.trimEnd
        : audioPreviewDur;
    audio.currentTime = startSec;
    audio.ontimeupdate = () => {
      if (endSec > startSec && audio.currentTime >= endSec) {
        audio.pause();
        setRingtonePlaying(false);
      } else {
        let vol = 1;
        const elapsed = audio.currentTime - startSec;
        const remain = endSec > startSec ? endSec - audio.currentTime : 999;
        if (fadeInSec > 0 && elapsed < fadeInSec) vol = Math.min(vol, Math.max(0.05, elapsed / fadeInSec));
        if (fadeOutSec > 0 && remain < fadeOutSec) vol = Math.min(vol, Math.max(0.05, remain / fadeOutSec));
        audio.volume = Math.max(0, Math.min(1, vol));
      }
    };
    audio.onended = () => setRingtonePlaying(false);
    ringtoneAudioRef.current = audio;
    audio.play().then(() => setRingtonePlaying(true)).catch(() => setRingtonePlaying(false));
  };

  const handleStart = async () => {
    if (selectedItems.length === 0) return;
    const isVideoOut = outputFormat !== 'mp3' && outputFormat !== 'gif';
    const cleanPrefix = batchRenamePrefix.trim().replace(/[<>:"/\\|?*]+/g, '').replace(/\s+/g, '-');
    let outputBaseNames: Record<string, string> | undefined;
    if (cleanPrefix && selectedItems.length >= 2) {
      outputBaseNames = {};
      selectedItems.forEach((it, idx) => {
        outputBaseNames![it.id] = `${cleanPrefix}-${String(idx + 1).padStart(2, '0')}`;
      });
    }
    const allowAudioEnhance = outputFormat === 'mp3' || (!muteAudio && outputFormat !== 'gif');
    onEnqueueFiles(selectedItems, {
      outputFormat,
      compression,
      resolution,
      audioBitrate,
      muteAudio: outputFormat === 'gif' ? true : outputFormat !== 'mp3' ? muteAudio : false,
      aspectRatio: outputFormat !== 'mp3' ? aspectRatio : 'original',
      cropMode,
      cropOffsetX: batchOffsetX,
      cropOffsetY: batchOffsetY,
      speed,
      stabilization: outputFormat !== 'mp3' && stabilization !== 'off' ? stabilization : undefined,
      noiseReduce: allowAudioEnhance && noiseReduce ? true : undefined,
      normalizeAudio: allowAudioEnhance && normalizeAudio ? true : undefined,
      eqPreset: allowAudioEnhance && eqPreset !== 'none' ? eqPreset : undefined,
      rotate: outputFormat !== 'mp3' && videoRotate !== 0 ? videoRotate : undefined,
      flipH: outputFormat !== 'mp3' && videoFlipH ? true : undefined,
      reverse: outputFormat !== 'mp3' && videoReverse ? true : undefined,
      videoFilter: outputFormat !== 'mp3' && videoFilter !== 'none' ? videoFilter : undefined,
      videoBrightness: outputFormat !== 'mp3' && videoBrightness !== 0 ? videoBrightness : undefined,
      videoContrast: outputFormat !== 'mp3' && videoContrast !== 0 ? videoContrast : undefined,
      videoSaturation: outputFormat !== 'mp3' && videoSaturation !== 0 ? videoSaturation : undefined,
      videoFadeInSec: isVideoOut && videoFadeInSec > 0 ? videoFadeInSec : undefined,
      videoFadeOutSec: isVideoOut && videoFadeOutSec > 0 ? videoFadeOutSec : undefined,
      autoCutSilence: isVideoOut && autoCutSilence ? true : undefined,
      watermark: outputFormat !== 'mp3' && hasActiveWatermark(watermark) ? watermark : undefined,
      subtitleFile: isVideoOut ? subtitleFile || undefined : undefined,
      bgAudioFile: isVideoOut ? bgAudioFile || undefined : undefined,
      bgAudioMode: isVideoOut && bgAudioFile ? bgAudioMode : undefined,
      originalVolume: isVideoOut && bgAudioFile ? originalVolume / 100 : undefined,
      bgAudioVolume: isVideoOut && bgAudioFile ? bgAudioVolume / 100 : undefined,
      fadeInSec: outputFormat === 'mp3' && fadeInSec > 0 ? fadeInSec : undefined,
      fadeOutSec: outputFormat === 'mp3' && fadeOutSec > 0 ? fadeOutSec : undefined,
      outputBaseNames,
    });
    setSelectedItems([]);
  };

  const handleMultiTrimSeparate = (item: SelectedVideoItem, segments: Array<{start: number; end: number}>) => {
    const base = stripExtension(item.file.name).slice(0, 22);
    const outputBaseNames: Record<string, string> = {};
    const parts: SelectedVideoItem[] = segments.map((seg, i) => {
      const partId = `${item.id}_mt_${i}_${Date.now()}`;
      outputBaseNames[partId] = `${base}-part-${String(i + 1).padStart(2, '0')}`;
      return {...item, id: partId, trimStart: seg.start, trimEnd: seg.end};
    });
    const targetFormat = outputFormat === 'gif' ? 'mp4' : outputFormat;
    const isVideoOut = targetFormat !== 'mp3';
    const allowAudioEnhance = targetFormat === 'mp3' || !muteAudio;
    onEnqueueFiles(parts, {
      outputFormat: targetFormat,
      compression,
      resolution,
      audioBitrate,
      muteAudio: isVideoOut ? muteAudio : false,
      aspectRatio: isVideoOut ? aspectRatio : 'original',
      cropMode,
      cropOffsetX: item.cropOffsetX ?? batchOffsetX,
      cropOffsetY: item.cropOffsetY ?? batchOffsetY,
      speed,
      stabilization: isVideoOut && stabilization !== 'off' ? stabilization : undefined,
      noiseReduce: allowAudioEnhance && noiseReduce ? true : undefined,
      normalizeAudio: allowAudioEnhance && normalizeAudio ? true : undefined,
      eqPreset: allowAudioEnhance && eqPreset !== 'none' ? eqPreset : undefined,
      rotate: isVideoOut && videoRotate !== 0 ? videoRotate : undefined,
      flipH: isVideoOut && videoFlipH ? true : undefined,
      reverse: isVideoOut && videoReverse ? true : undefined,
      videoFilter: isVideoOut && videoFilter !== 'none' ? videoFilter : undefined,
      videoBrightness: isVideoOut && videoBrightness !== 0 ? videoBrightness : undefined,
      videoContrast: isVideoOut && videoContrast !== 0 ? videoContrast : undefined,
      videoSaturation: isVideoOut && videoSaturation !== 0 ? videoSaturation : undefined,
      videoFadeInSec: isVideoOut && videoFadeInSec > 0 ? videoFadeInSec : undefined,
      videoFadeOutSec: isVideoOut && videoFadeOutSec > 0 ? videoFadeOutSec : undefined,
      outputBaseNames,
    });
    onToast(t.multiTrimStartedSep.replace('{count}', String(parts.length)));
  };

  const handleMultiTrimMerge = (item: SelectedVideoItem, segments: Array<{start: number; end: number}>) => {
    if (!onHighlightSegments || segments.length < 2) return;
    onHighlightSegments(item.file, segments, {resolution, compression, muteAudio});
    onToast(t.multiTrimStartedMerge.replace('{count}', String(segments.length)));
  };

  const handleOpenCropModal = (index = 0) => {
    const hasVideo = selectedItems.some((it) => !isAudioFile(it.file));
    if (!hasVideo) {
      onToast(t.noVideoInSelection);
      return;
    }
    setCropModalIndex(index);
    setCropModalOpen(true);
  };

  const handleDownloadClick = async (job: ConversionJob, e?: React.MouseEvent<HTMLAnchorElement>) => {
    if (!job.outputBlob || job.outputBlob.size === 0) {
      e?.preventDefault();
      onToast(t.downloadEmptyError);
      return;
    }

    const safeName = sanitizeFilename(job.outputFileName);
    if (isNativeCapacitor()) {
      e?.preventDefault();
      const res = await saveFileToDevice(job.outputBlob, safeName, job.outputUrl);
      const msg = formatSaveResultToast(res, t, safeName);
      if (msg) onToast(msg);
      return;
    }

    if (!job.outputUrl) {
      e?.preventDefault();
      await saveFileToDevice(job.outputBlob, safeName);
    }

    if (isInIframe()) {
      onToast(t.downloadIframeHint);
    } else {
      onToast(t.downloadStartedToast.replace('{name}', safeName));
    }
  };

  const handleShareSave = async (job: ConversionJob) => {
    if (!job.outputBlob || job.outputBlob.size === 0) {
      onToast(t.downloadEmptyError);
      return;
    }
    const safeName = sanitizeFilename(job.outputFileName);
    const res = await shareFileNative(job.outputBlob, safeName, safeName);
    if (res === 'unsupported') {
      const saveRes = await saveFileToDevice(job.outputBlob, safeName, job.outputUrl);
      const msg = formatSaveResultToast(saveRes, t, safeName);
      if (msg) onToast(msg);
    }
  };

  const handleWhatsApp = async (job: ConversionJob) => {
    if (!job.outputBlob || job.outputBlob.size === 0) {
      onToast(t.downloadEmptyError);
      return;
    }
    const caption = t.waTextTemplate
      .replace('{name}', sanitizeFilename(job.outputFileName))
      .replace('{size}', formatBytes(job.outputSize || job.outputBlob.size));
    const mode = await shareToWhatsApp(job.outputBlob, job.outputFileName, caption);
    if (mode === 'link') {
      onToast(t.waShareNote);
    }
  };

  const completedJobs = jobs.filter((j) => j.status === 'completed' && j.outputBlob);
  const hasCompleted = jobs.some((j) => j.status === 'completed' || j.status === 'error');
  const activeFactor =
    outputFormat === 'mp3'
      ? 0.08
      : compressionOptions.find((o) => o.value === compression)?.factor ?? 0.55;

  const totalSelectedSize = selectedItems.reduce((acc, it) => acc + it.file.size, 0);
  const totalSelectedDuration = selectedItems.reduce((acc, it) => {
    const start = it.trimStart ?? 0;
    const end = it.trimEnd ?? it.duration ?? 0;
    return acc + (end > start ? end - start : it.duration ?? 0);
  }, 0);
  const totalEstimatedOutput = selectedItems.reduce(
    (acc, it) => acc + Math.max(100_000, it.file.size * activeFactor),
    0,
  );
  const selectedVideoList = selectedItems.filter((it) => !isAudioFile(it.file));
  const videoIndexById = new Map<string, number>();
  selectedVideoList.forEach((v, idx) => videoIndexById.set(v.id, idx));

  const handleDownloadAll = async () => {
    if (completedJobs.length === 0) return;
    const isId = t.clearCompleted.toLowerCase().includes('bersih');
    if (isNativeCapacitor()) {
      let savedCount = 0;
      let needsUpdate = false;
      for (const job of completedJobs) {
        if (!job.outputBlob || job.outputBlob.size === 0) continue;
        const safeName = sanitizeFilename(job.outputFileName);
        const res = await saveFileToDevice(job.outputBlob, safeName, job.outputUrl);
        if (res.method === 'native_needs_update') {
          needsUpdate = true;
          break;
        }
        if (
          res.method === 'mediastore' ||
          res.method === 'filesystem' ||
          res.method === 'shared' ||
          res.method === 'downloaded'
        ) {
          savedCount += 1;
        }
      }
      if (needsUpdate) {
        onToast(t.nativeNeedsUpdateToast);
      } else if (savedCount > 0) {
        onToast(t.savedToFolderToast.replace('{path}', `KlipFoto (${savedCount} file)`));
      } else {
        onToast(t.saveFailedToast);
      }
      return;
    }

    onToast(
      isId
        ? `Mengunduh ${completedJobs.length} file secara berurutan...`
        : `Downloading ${completedJobs.length} files sequentially...`,
    );
    completedJobs.forEach((job, idx) => {
      setTimeout(() => {
        if (job.outputBlob && job.outputBlob.size > 0) {
          saveFileToDevice(job.outputBlob, sanitizeFilename(job.outputFileName), job.outputUrl).catch(() => {});
        }
      }, idx * 350);
    });
  };

  const quickPresets = [
    {
      label: t.presetWaStatus,
      cfg: {format: 'mp4' as OutputFormat, comp: 'whatsapp' as CompressionPreset, res: '720' as ResolutionOption, ratio: '9:16' as AspectRatioOption, mode: 'fill' as CropFitMode},
    },
    {
      label: t.presetReels,
      cfg: {format: 'mp4' as OutputFormat, comp: 'balanced' as CompressionPreset, res: '1080' as ResolutionOption, ratio: '9:16' as AspectRatioOption, mode: 'fill' as CropFitMode},
    },
    {
      label: t.presetYouTube,
      cfg: {format: 'mp4' as OutputFormat, comp: 'high' as CompressionPreset, res: '1080' as ResolutionOption, ratio: '16:9' as AspectRatioOption, mode: 'fill' as CropFitMode},
    },
    {
      label: t.presetSquare,
      cfg: {format: 'mp4' as OutputFormat, comp: 'balanced' as CompressionPreset, res: '720' as ResolutionOption, ratio: '1:1' as AspectRatioOption, mode: 'fill' as CropFitMode},
    },
    {
      label: t.presetExtractMp3,
      cfg: {format: 'mp3' as OutputFormat, comp: 'balanced' as CompressionPreset, res: 'original' as ResolutionOption, ratio: 'original' as AspectRatioOption, mode: 'fill' as CropFitMode},
    },
  ];

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <h1 className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-[#1E1610] dark:text-[#F6F0E4] text-balance">
            {t.converterTitle}
          </h1>
          <p className="text-sm sm:text-[15px] text-[#685847] dark:text-[#A89F8F] max-w-2xl">
            {t.converterSubtitle}
          </p>
        </div>

        {/* Notification bar toggle */}
        <button
          type="button"
          onClick={onEnableNotifications}
          disabled={notificationStatus === 'unsupported'}
          className={`inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-xl text-sm font-medium border transition-all active:scale-[0.97] whitespace-nowrap shrink-0 cursor-pointer ${
            notificationStatus === 'granted'
              ? 'border-emerald-200 dark:border-emerald-500/25 bg-emerald-50/80 dark:bg-emerald-950/35 text-emerald-700 dark:text-emerald-300'
              : notificationStatus === 'denied' || notificationStatus === 'iframe_blocked'
                ? 'border-amber-200 dark:border-amber-500/30 bg-amber-50/80 dark:bg-amber-950/35 text-amber-800 dark:text-amber-300 hover:bg-amber-100/80 dark:hover:bg-amber-900/40'
                : 'cinema-card text-[#2E231A] dark:text-[#EAE2D3] hover:border-[#8E5F1E]/45 dark:hover:border-[#DFB365]/40'
          }`}
          title={t.notificationDesc}
        >
          {notificationStatus === 'granted' ? (
            <Bell className="w-4 h-4 shrink-0" />
          ) : (
            <BellOff className="w-4 h-4 shrink-0" />
          )}
          <span>
            {notificationStatus === 'granted'
              ? t.notificationsEnabled
              : notificationStatus === 'iframe_blocked'
                ? t.notificationsIframeBlocked
                : notificationStatus === 'denied'
                  ? t.notificationsDenied
                  : notificationStatus === 'unsupported'
                    ? t.notificationsUnsupported
                    : t.notificationsEnable}
          </span>
        </button>
      </div>

      {/* Compact Home Quick Actions Strip */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 -mt-2">
        <span className="text-xs font-semibold text-[#7A6754] dark:text-[#A89F8F] whitespace-nowrap pr-1">
          {t.qaTitle}
        </span>
        {[
          {
            id: 'wa30',
            label: t.qaWaSplit,
            icon: Scissors,
            onClick: () => {
              const firstLong = selectedVideoList.find((v) => (v.duration ?? 0) > 30.2);
              if (firstLong) {
                handleSplitWa30s(firstLong);
              } else {
                applyQuickPreset(t.presetWaStatus, {
                  format: 'mp4',
                  comp: 'whatsapp',
                  res: '720',
                  ratio: '9:16',
                  mode: 'fill',
                });
                inputRef.current?.click();
              }
            },
          },
          {
            id: 'dl',
            label: t.qaDownload,
            icon: Link2,
            onClick: () => onQuickNavigate?.('downloader'),
          },
          {
            id: 'gif',
            label: t.qaGif,
            icon: ImageIcon,
            onClick: () => {
              setOutputFormat('gif');
              onToast(t.vcGifBadge);
              if (selectedVideoList.length === 0) inputRef.current?.click();
            },
          },
          {
            id: 'batch',
            label: t.qaBatchPhoto,
            icon: Layers,
            onClick: () => onQuickNavigate?.('batch_photo'),
          },
          {
            id: 'collage',
            label: t.qaCollage,
            icon: LayoutGrid,
            onClick: () => onQuickNavigate?.('collage'),
          },
          {
            id: 'slideshow',
            label: t.slideshowBtn,
            icon: Film,
            onClick: () => setSlideshowOpen(true),
          },
          {
            id: 'sticker',
            label: t.stickerBtn,
            icon: Sticker,
            onClick: () => setStickerOpen(true),
          },
          {
            id: 'mp3',
            label: t.qaMp3,
            icon: FileAudio,
            onClick: () => {
              setOutputFormat('mp3');
              if (selectedItems.length === 0) inputRef.current?.click();
            },
          },
          {
            id: 'playlist',
            label: t.qaPlaylist,
            icon: Music2,
            onClick: () => onQuickNavigate?.('audio_playlist'),
          },
        ].map((qa) => {
          const Icon = qa.icon;
          return (
            <button
              key={qa.id}
              type="button"
              onClick={qa.onClick}
              className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-xl border border-[#8A6028]/18 dark:border-[#DFB365]/18 bg-[#FFFDF9]/85 dark:bg-[#111726]/85 hover:border-[#8E5F1E] dark:hover:border-[#DFB365] text-xs font-semibold text-[#3E3024] dark:text-[#EAE2D3] hover:text-[#8E5F1E] dark:hover:text-[#DFB365] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Icon className="w-3.5 h-3.5 text-[#8E5F1E] dark:text-[#DFB365]" />
              <span>{qa.label}</span>
            </button>
          );
        })}
      </div>

      {/* Main 2-column desktop workbench */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: File Picker & Queue */}
        <div className="lg:col-span-7 space-y-6">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              handleFiles(e.dataTransfer.files);
            }}
            className={`rounded-3xl border-2 border-dashed p-7 sm:p-10 text-center transition-all duration-300 ${
              isDragging
                ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#FBF4E6] dark:bg-[#192034] scale-[1.01] shadow-[0_0_0_6px_rgba(201,150,70,0.16)]'
                : 'border-[#8A6028]/28 dark:border-[#DFB365]/22 bg-[#FFFDF9]/82 dark:bg-[#101522]/78 backdrop-blur-md hover:border-[#8E5F1E]/55 dark:hover:border-[#DFB365]/45'
            }`}
          >
            <input
              ref={inputRef}
              type="file"
              multiple
              accept="video/*,audio/*,.mkv,.avi,.mov,.flv,.wmv,.3gp"
              className="sr-only"
              onChange={(e) => {
                handleFiles(e.target.files);
                e.target.value = '';
              }}
            />

            <div className="mx-auto w-15 h-15 rounded-2xl bg-gradient-to-br from-[#C99646]/20 to-[#8E5F1E]/10 dark:from-[#DFB365]/22 dark:to-[#9B6B25]/12 ring-1 ring-[#C99646]/30 dark:ring-[#DFB365]/28 text-[#8E5F1E] dark:text-[#DFB365] flex items-center justify-center mb-4">
              <Upload className="w-6 h-6" />
            </div>

            <h2 className="font-display text-lg sm:text-xl font-semibold text-[#1E1610] dark:text-[#F6F0E4]">
              {t.dropVideoTitle}
            </h2>
            <p className="mt-1.5 text-sm text-[#685847] dark:text-[#A89F8F]">
              {t.dropVideoHint}
            </p>

            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="btn-cinema mt-6 inline-flex items-center justify-center gap-2 min-h-[46px] px-6 py-2.5 rounded-xl text-sm font-semibold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{selectedItems.length > 0 ? t.addMoreFiles : t.chooseVideoBtn}</span>
            </button>
          </div>

          {/* Selected Files Ready to Convert (with crop preview thumbnails & trim info) */}
          {selectedItems.length > 0 && (
            <div className="cinema-card rounded-2xl divide-y divide-[#8A6028]/10 dark:divide-[#DFB365]/10 overflow-hidden animate-card-enter">
              <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="text-sm font-semibold text-[#1E1610] dark:text-[#F6F0E4]">
                    {t.selectedFiles} ({selectedItems.length})
                  </div>
                  <div className="text-[11px] font-mono-num text-[#685847] dark:text-[#A89F8F]">
                    {formatBytes(totalSelectedSize)} → ~{formatBytes(totalEstimatedOutput)}
                    {totalSelectedDuration > 0 ? ` · ${formatDuration(totalSelectedDuration)}` : ''}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-[#685847] dark:text-[#A89F8F] font-mono-num">
                  {selectedVideoList.length >= 2 && onMergeVideos && (
                    <button
                      type="button"
                      onClick={handleMergeSelected}
                      className="inline-flex items-center gap-1 px-2.5 min-h-[30px] rounded-lg bg-[#8E5F1E]/12 dark:bg-[#DFB365]/14 text-[#7F5318] dark:text-[#DFB365] font-sans font-semibold hover:bg-[#8E5F1E]/20 dark:hover:bg-[#DFB365]/22 cursor-pointer"
                    >
                      <Merge className="w-3.5 h-3.5" />
                      <span>{t.vcMergeBtn}</span>
                    </button>
                  )}
                  {selectedVideoList.length > 0 && outputFormat !== 'mp3' && (
                    <button
                      type="button"
                      onClick={() => handleOpenCropModal(0)}
                      className="inline-flex items-center gap-1 text-[#8E5F1E] dark:text-[#DFB365] font-sans font-semibold hover:underline cursor-pointer"
                    >
                      <Crop className="w-3.5 h-3.5" />
                      <span>{t.openBatchCropBtn}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedItems([])}
                    className="text-[#685847] dark:text-[#A89F8F] hover:text-red-600 dark:hover:text-red-400 font-sans font-medium cursor-pointer"
                  >
                    {t.clearAll}
                  </button>
                </div>
              </div>

              {selectedItems.length >= 2 && (
                <div className="px-5 py-3 bg-[#FAF5EC]/80 dark:bg-[#131929] border-b border-[#8A6028]/10 dark:border-[#DFB365]/10 flex flex-col sm:flex-row sm:items-center gap-2.5">
                  <div className="flex-1 min-w-0">
                    <div className="text-[11px] font-semibold text-[#5A4733] dark:text-[#CEC2AF] mb-1">
                      {t.batchRenameTitle}
                    </div>
                    <input
                      type="text"
                      value={batchRenamePrefix}
                      onChange={(e) => setBatchRenamePrefix(e.target.value)}
                      placeholder={t.batchRenamePlaceholder}
                      className="w-full min-h-[34px] px-3 rounded-lg border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#0D121F] text-xs text-[#1E1610] dark:text-[#F6F0E4] placeholder:text-[#8E7D6A]"
                    />
                  </div>
                  <div className="text-[11px] font-mono-num text-[#685847] dark:text-[#A89F8F] shrink-0">
                    {batchRenamePrefix.trim()
                      ? `${t.batchRenamePreview}: ${batchRenamePrefix.trim().replace(/[<>:"/\\|?*]+/g, '').replace(/\s+/g, '-')}-01.${outputFormat}`
                      : t.batchRenameHint}
                  </div>
                </div>
              )}

              {selectedItems.map((item) => {
                const isAudio = isAudioFile(item.file);
                const videoIdx = videoIndexById.get(item.id) ?? 0;
                const hasTrim =
                  (item.trimStart ?? 0) > 0.05 ||
                  Boolean(item.trimEnd && item.duration && item.trimEnd < item.duration - 0.15);
                const showCropBox = !isAudio && outputFormat !== 'mp3' && aspectRatio !== 'original' && item.width && item.height;
                const geo = showCropBox
                  ? computeAspectGeometry(
                      item.width!,
                      item.height!,
                      aspectRatio,
                      cropMode,
                      item.cropOffsetX ?? batchOffsetX,
                      item.cropOffsetY ?? batchOffsetY,
                    )
                  : null;

                return (
                  <div key={item.id} className="px-5 py-3.5 flex items-center gap-3">
                    {/* Thumbnail with live crop indicator */}
                    <button
                      type="button"
                      disabled={isAudio || outputFormat === 'mp3'}
                      onClick={() => !isAudio && outputFormat !== 'mp3' && handleOpenCropModal(videoIdx)}
                      className={`relative w-14 h-11 rounded-lg bg-[#EFE8DB] dark:bg-[#1A2133] text-[#685847] dark:text-[#C5BBA8] flex items-center justify-center shrink-0 overflow-hidden ${
                        !isAudio && outputFormat !== 'mp3' ? 'cursor-pointer hover:ring-2 hover:ring-[#C99646]/65' : 'cursor-default'
                      }`}
                    >
                      {item.thumbUrl ? (
                        <>
                          <img src={item.thumbUrl} alt="" className="w-full h-full object-cover" />
                          {geo && cropMode === 'fill' && item.width && item.height && (
                            <div
                              className="absolute border border-[#E5BC70] shadow-[0_0_0_99px_rgba(0,0,0,0.45)] pointer-events-none"
                              style={{
                                left: `${(geo.sx / item.width) * 100}%`,
                                top: `${(geo.sy / item.height) * 100}%`,
                                width: `${(geo.sw / item.width) * 100}%`,
                                height: `${(geo.sh / item.height) * 100}%`,
                              }}
                            />
                          )}
                        </>
                      ) : isAudio ? (
                        <FileAudio className="w-5 h-5" />
                      ) : (
                        <FileVideo className="w-5 h-5" />
                      )}
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-[#1E1610] dark:text-[#F6F0E4] truncate">
                        {item.file.name}
                      </div>
                      <div className="text-xs text-[#685847] dark:text-[#A89F8F] font-mono-num flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                        <span>{formatBytes(item.file.size)}</span>
                        {item.width && item.height ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>
                              {item.width}×{item.height}
                              {geo ? ` → ${geo.outW}×${geo.outH}` : ''}
                            </span>
                          </>
                        ) : null}
                        {item.duration ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{formatDuration(item.duration)}</span>
                          </>
                        ) : null}
                        {hasTrim && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[#8E5F1E] dark:text-[#DFB365] font-sans font-medium">
                              ✂ {formatDuration(item.trimStart ?? 0)}–{formatDuration(item.trimEnd ?? item.duration)}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>
                          {t.estOutput}: ~{formatBytes(Math.max(100_000, item.file.size * activeFactor))}
                        </span>
                      </div>
                    </div>

                    {!isAudio && onSendFrameToPhoto && (
                      <button
                        type="button"
                        onClick={() => {
                          handleGrabFrame(item.file, item.file.name, item.trimStart).catch(() => {});
                        }}
                        aria-label={t.vcGrabFrame}
                        title={t.vcGrabFrame}
                        className="min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center text-[#685847] hover:text-[#8E5F1E] hover:bg-[#FBF4E6] dark:text-[#A89F8F] dark:hover:text-[#DFB365] dark:hover:bg-[#1C2336] transition-colors cursor-pointer shrink-0"
                      >
                        <Camera className="w-4 h-4" />
                      </button>
                    )}

                    {!isAudio && (
                      <button
                        type="button"
                        onClick={() => setMultiTrimItem(item)}
                        title={t.multiTrimTitle}
                        className="inline-flex items-center gap-1 min-h-[34px] px-2 rounded-lg border border-[#8A6028]/20 dark:border-[#DFB365]/20 text-[11px] font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#FBF4E6] dark:hover:bg-[#1C2336] transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                      >
                        <Scissors className="w-3 h-3" />
                        <span className="hidden sm:inline">{t.multiTrimBtn}</span>
                      </button>
                    )}

                    {!isAudio && (item.duration ?? 0) > 30.2 && (
                      <button
                        type="button"
                        onClick={() => handleSplitWa30s(item)}
                        title={t.vcSplit30Btn}
                        className="inline-flex items-center gap-1 min-h-[34px] px-2 rounded-lg border border-[#8A6028]/20 dark:border-[#DFB365]/20 text-[11px] font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#FBF4E6] dark:hover:bg-[#1C2336] transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                      >
                        <Scissors className="w-3 h-3" />
                        <span>30d</span>
                      </button>
                    )}

                    {!isAudio && outputFormat !== 'mp3' && (
                      <button
                        type="button"
                        onClick={() => handleOpenCropModal(videoIdx)}
                        aria-label={t.openBatchCropBtn}
                        title={t.openBatchCropBtn}
                        className="min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center text-[#685847] hover:text-[#8E5F1E] hover:bg-[#FBF4E6] dark:text-[#A89F8F] dark:hover:text-[#DFB365] dark:hover:bg-[#1C2336] transition-colors cursor-pointer shrink-0"
                      >
                        <Crop className="w-4 h-4" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => removeSelected(item.id)}
                      aria-label={t.removeFile}
                      className="min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center text-[#8E7D6A] hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Automatic Smart Recommendations Strip */}
          {selectedItems.length > 0 && videoRecs.length > 0 && !recsDismissed && (
            <div className="rounded-2xl border border-[#C99646]/30 dark:border-[#DFB365]/25 bg-[#FBF4E6]/85 dark:bg-[#141B2D]/90 p-3.5 sm:p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Lightbulb className="w-4 h-4 text-[#8E5F1E] dark:text-[#DFB365] shrink-0" />
                  <span className="text-xs font-semibold text-[#5C3D12] dark:text-[#F0CF8E] truncate">
                    {t.smartRecTitle}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {videoRecs.some((r) => r.kind === 'preset') && (
                    <button
                      type="button"
                      onClick={() => {
                        const firstPreset = videoRecs.find((r) => r.kind === 'preset');
                        if (firstPreset) handleApplyVideoRec(firstPreset);
                      }}
                      className="btn-cinema min-h-[28px] px-2.5 rounded-lg text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                    >
                      {t.smartRecApplyBest}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setRecsDismissed(true)}
                    aria-label={t.smartDismiss}
                    className="p-1 rounded-lg text-[#7A6957] hover:text-[#1E1610] dark:text-[#A89F8F] dark:hover:text-[#F6F0E4] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="divide-y divide-[#8A6028]/12 dark:divide-[#DFB365]/12">
                {videoRecs.map((rec) => (
                  <div
                    key={rec.id}
                    className="py-2 first:pt-0.5 last:pb-0 flex items-center justify-between gap-3"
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
                      onClick={() => handleApplyVideoRec(rec)}
                      className="min-h-[30px] px-3 rounded-lg border border-[#8A6028]/25 dark:border-[#DFB365]/25 bg-[#FFFDF9] dark:bg-[#0D1320] text-[11px] font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#F3E9D8] dark:hover:bg-[#1D263C] cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {rec.actionLabel}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Queue & Results List */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-[#1E1610] dark:text-[#F6F0E4]">
                {t.queueTitle}
              </h2>
              <div className="flex items-center gap-3">
                {completedJobs.length >= 2 && (
                  <button
                    type="button"
                    onClick={handleDownloadAll}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#8E5F1E] dark:text-[#DFB365] hover:underline cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>
                      {t.clearCompleted.toLowerCase().includes('bersih')
                        ? `Unduh Semua (${completedJobs.length})`
                        : `Download All (${completedJobs.length})`}
                    </span>
                  </button>
                )}
                {hasCompleted && (
                  <button
                    type="button"
                    onClick={onClearCompleted}
                    className="text-xs font-medium text-[#685847] hover:text-[#1E1610] dark:text-[#A89F8F] dark:hover:text-[#F6F0E4] cursor-pointer"
                  >
                    {t.clearCompleted}
                  </button>
                )}
              </div>
            </div>

            {jobs.length === 0 ? (
              <div className="cinema-card rounded-2xl px-6 py-10 text-center">
                <p className="text-sm text-[#685847] dark:text-[#A89F8F]">{t.queueEmpty}</p>
              </div>
            ) : (
              <div className="cinema-card rounded-2xl divide-y divide-[#8A6028]/10 dark:divide-[#DFB365]/10 overflow-hidden">
                {jobs.map((job) => {
                  const savedPct =
                    job.outputSize && job.sourceSize > 0
                      ? Math.round(((job.sourceSize - job.outputSize) / job.sourceSize) * 100)
                      : 0;
                  const engineLabel =
                    job.engineUsed === 'ffmpeg'
                      ? t.engineFFmpeg
                      : job.engineUsed === 'lamejs'
                        ? t.engineLame
                        : job.engineUsed === 'browser'
                          ? t.engineBrowser
                          : '';

                  return (
                    <div key={job.id} className="p-4 sm:p-5 space-y-3">
                      <div className="flex items-start gap-3">
                        <div
                          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                            job.status === 'completed'
                              ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400'
                              : job.status === 'error'
                                ? 'bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400'
                                : 'bg-[#FBF4E6] dark:bg-[#1C2336] text-[#8E5F1E] dark:text-[#DFB365]'
                          }`}
                        >
                          {job.status === 'completed' ? (
                            <CheckCircle2 className="w-5 h-5" />
                          ) : job.status === 'error' ? (
                            <AlertCircle className="w-5 h-5" />
                          ) : (
                            <Loader2 className="w-5 h-5 animate-spin" />
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold text-[#1E1610] dark:text-[#F6F0E4] truncate">
                            {job.outputFileName}
                          </div>

                          {/* Clean unboxed metadata row */}
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#685847] dark:text-[#A89F8F]">
                            <span className="font-medium text-[#3E3024] dark:text-[#DDD4C4]">
                              {job.status === 'queued'
                                ? t.statusQueued
                                : job.status === 'loading_engine'
                                  ? t.statusLoadingEngine
                                  : job.status === 'converting'
                                    ? `${t.statusConverting} ${job.progress}%`
                                    : job.status === 'completed'
                                      ? t.statusCompleted
                                      : t.statusError}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-num uppercase">{job.outputFormat}</span>
                            {job.aspectRatio && job.aspectRatio !== 'original' && job.outputFormat !== 'mp3' && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono-num">{job.aspectRatio}</span>
                              </>
                            )}
                            {job.speed && job.speed !== 1 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono-num">{job.speed}×</span>
                              </>
                            )}
                            {job.stabilization && job.stabilization !== 'off' && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-[#8E5F1E] dark:text-[#DFB365] font-medium">
                                  {t.stabBadge}
                                </span>
                              </>
                            )}
                            {(job.noiseReduce || job.normalizeAudio || (job.eqPreset && job.eqPreset !== 'none')) && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                                  {t.audioEnhanceBadge}
                                </span>
                              </>
                            )}
                            {job.autoCutSilence && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-[#8E5F1E] dark:text-[#DFB365] font-medium">
                                  {t.autoCutBadge}
                                </span>
                              </>
                            )}
                            {job.status === 'completed' && job.outputSize !== undefined ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono-num">
                                  {formatBytes(job.sourceSize)} → {formatBytes(job.outputSize)}
                                </span>
                                {savedPct > 0 && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-medium text-emerald-600 dark:text-emerald-400 font-mono-num">
                                      {t.savedSpace} {savedPct}%
                                    </span>
                                  </>
                                )}
                              </>
                            ) : (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono-num">{formatBytes(job.sourceSize)}</span>
                              </>
                            )}
                            {engineLabel && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{engineLabel}</span>
                              </>
                            )}
                          </div>

                          {job.status === 'error' && job.errorMessage && (
                            <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                              {job.errorMessage}
                            </p>
                          )}
                        </div>

                        {(job.status === 'completed' || job.status === 'error' || job.status === 'queued') && (
                          <button
                            type="button"
                            onClick={() => onRemoveJob(job.id)}
                            aria-label={job.status === 'queued' ? t.cancelJob : t.delete}
                            title={job.status === 'queued' ? t.cancelJob : t.delete}
                            className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
                          >
                            {job.status === 'queued' ? (
                              <X className="w-4 h-4" />
                            ) : (
                              <Trash2 className="w-4 h-4" />
                            )}
                          </button>
                        )}
                      </div>

                      {/* Progress bar for active jobs */}
                      {(job.status === 'queued' ||
                        job.status === 'loading_engine' ||
                        job.status === 'converting') && (
                        <div className="space-y-1.5">
                          <div className="relative h-2 w-full rounded-full bg-[#EFE8DB] dark:bg-[#1E2538] overflow-hidden">
                            <div
                              className="relative h-full rounded-full bg-gradient-to-r from-[#9B6B25] via-[#DFB365] to-[#E9C982] transition-transform duration-300 ease-out origin-left overflow-hidden progress-shimmer"
                              style={{
                                transform: `scaleX(${Math.max(0.06, job.progress / 100)})`,
                              }}
                            />
                          </div>
                        </div>
                      )}

                      {/* Completed actions */}
                      {job.status === 'completed' && job.outputBlob && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <a
                            href={job.outputUrl || '#'}
                            download={sanitizeFilename(job.outputFileName)}
                            onClick={(e) => handleDownloadClick(job, e)}
                            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-[#2A1F15] dark:bg-[#F6F0E4] text-[#FFFDF9] dark:text-[#140F08] text-xs sm:text-sm font-medium hover:bg-[#3B2C1E] dark:hover:bg-white transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Download className="w-4 h-4" />
                            <span>{t.download}</span>
                          </a>

                          <button
                            type="button"
                            onClick={() => handleShareSave(job)}
                            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 text-[#3E3024] dark:text-[#DDD4C4] text-xs sm:text-sm font-medium hover:bg-[#EFE8DB]/60 dark:hover:bg-[#1A2133] transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                            <span>{t.saveShareBtn}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleWhatsApp(job)}
                            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <MessageCircle className="w-4 h-4" />
                            <span>{t.sendWhatsApp}</span>
                          </button>

                          {job.outputFormat !== 'mp3' && job.outputBlob && onSendFrameToPhoto && (
                            <button
                              type="button"
                              onClick={() => {
                                handleGrabFrame(job.outputBlob!, job.outputFileName).catch(() => {});
                              }}
                              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 text-[#3E3024] dark:text-[#DDD4C4] text-xs sm:text-sm font-medium hover:bg-[#EFE8DB]/60 dark:hover:bg-[#1A2133] transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Camera className="w-3.5 h-3.5" />
                              <span>{t.vcGrabFrame}</span>
                            </button>
                          )}

                          {job.outputFormat !== 'mp3' &&
                            job.outputBlob &&
                            onGetSourceFile?.(job.id) && (
                              <button
                                type="button"
                                onClick={() => setCompareJob(job)}
                                className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 text-[#7F5318] dark:text-[#DFB365] text-xs sm:text-sm font-medium hover:bg-[#FBF4E6] dark:hover:bg-[#1A2133] transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <Columns2 className="w-3.5 h-3.5" />
                                <span>{t.compareBtn}</span>
                              </button>
                            )}

                          {job.outputUrl && (
                            <button
                              type="button"
                              onClick={() => setPreviewJob(job)}
                              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 text-[#3E3024] dark:text-[#DDD4C4] text-xs sm:text-sm font-medium hover:bg-[#EFE8DB]/60 dark:hover:bg-[#1A2133] transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Play className="w-3.5 h-3.5" />
                              <span>Preview</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right: Settings Panel */}
        <div className="lg:col-span-5 cinema-card rounded-3xl p-5 sm:p-6 space-y-5 lg:sticky lg:top-20">
          {/* One-Tap Scenario Presets */}
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#685847] dark:text-[#A89F8F]">
              <Sparkles className="w-3.5 h-3.5 text-[#8E5F1E] dark:text-[#DFB365]" />
              <span>{t.quickPresetsLabel}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {quickPresets.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => applyQuickPreset(p.label, p.cfg)}
                  className="min-h-[34px] px-3 rounded-lg border border-[#8A6028]/18 dark:border-[#DFB365]/18 bg-[#F7F2E8]/75 dark:bg-[#161C2C]/80 hover:border-[#8E5F1E] hover:text-[#8E5F1E] dark:hover:border-[#DFB365] dark:hover:text-[#DFB365] text-xs font-medium text-[#3E3024] dark:text-[#DDD4C4] transition-colors cursor-pointer whitespace-nowrap"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="border-t border-[#8A6028]/12 dark:border-[#DFB365]/12 pt-4 space-y-3">
            <div className="flex items-center gap-2 text-base font-semibold text-[#1E1610] dark:text-[#F6F0E4]">
              <SlidersHorizontal className="w-4 h-4 text-[#8E5F1E] dark:text-[#DFB365]" />
              <span>{t.outputFormat}</span>
            </div>

            {/* Format Segmented Control */}
            <div className="grid grid-cols-6 gap-1 p-1 rounded-xl bg-[#EFE8DB]/85 dark:bg-[#161C2C]">
              {FORMAT_OPTIONS.map((fmt) => (
                <button
                  key={fmt.value}
                  type="button"
                  onClick={() => setOutputFormat(fmt.value)}
                  className={`min-h-[40px] rounded-lg text-[11px] sm:text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    outputFormat === fmt.value
                      ? 'bg-[#FFFDF9] dark:bg-[#222B40] text-[#8E5F1E] dark:text-[#DFB365] shadow-sm'
                      : 'text-[#685847] dark:text-[#A89F8F] hover:text-[#1E1610] dark:hover:text-[#F6F0E4]'
                  }`}
                >
                  {fmt.label}
                </button>
              ))}
            </div>
            {outputFormat === 'gif' && (
              <p className="text-[11px] text-[#7F5318] dark:text-[#DFB365] bg-[#FBF4E6] dark:bg-[#171E30] border border-[#8A6028]/14 dark:border-[#DFB365]/14 rounded-lg px-3 py-2">
                {t.vcGifHint}
              </p>
            )}
          </div>

          {/* Saved Custom Presets (Preset Saya) */}
          <div className="rounded-xl border border-[#8A6028]/14 dark:border-[#DFB365]/14 p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#5A4733] dark:text-[#CEC2AF]">
              <Bookmark className="w-3.5 h-3.5 text-[#8E5F1E] dark:text-[#DFB365]" />
              <span>{t.vcPresetTitle}</span>
            </div>
            <div className="flex gap-1.5">
              <input
                type="text"
                maxLength={28}
                value={presetNameDraft}
                onChange={(e) => setPresetNameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveCustomPreset();
                }}
                placeholder={t.vcPresetPlaceholder}
                className="flex-1 min-w-0 min-h-[34px] px-2.5 rounded-lg border border-[#8A6028]/18 dark:border-[#DFB365]/18 bg-[#FFFDF9] dark:bg-[#0D1320] text-xs text-[#1E1610] dark:text-[#F6F0E4]"
              />
              <button
                type="button"
                disabled={!presetNameDraft.trim()}
                onClick={handleSaveCustomPreset}
                className="min-h-[34px] px-3 rounded-lg bg-[#8E5F1E]/14 dark:bg-[#DFB365]/16 text-[#7F5318] dark:text-[#DFB365] text-xs font-semibold disabled:opacity-40 cursor-pointer whitespace-nowrap"
              >
                {t.vcPresetSave}
              </button>
            </div>
            {customPresets.length === 0 ? (
              <p className="text-[11px] text-[#8E7D6A] dark:text-[#8E8678]">{t.vcPresetEmpty}</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {customPresets.map((cp) => (
                  <div
                    key={cp.id}
                    className="inline-flex items-center rounded-lg border border-[#8A6028]/18 dark:border-[#DFB365]/18 bg-[#F7F2E8] dark:bg-[#161D2F] overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => handleApplyCustomPreset(cp)}
                      className="px-2.5 min-h-[28px] text-[11px] font-semibold text-[#3E3024] dark:text-[#EAE2D3] hover:text-[#8E5F1E] dark:hover:text-[#DFB365] cursor-pointer"
                    >
                      {cp.name}
                    </button>
                    <button
                      type="button"
                      aria-label={t.delete}
                      onClick={() => setCustomPresets((prev) => prev.filter((p) => p.id !== cp.id))}
                      className="px-1.5 min-h-[28px] text-[#8E7D6A] hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {outputFormat === 'mp3' ? (
            <div className="space-y-3">
              <div className="text-sm font-medium text-[#3E3024] dark:text-[#DDD4C4]">
                {t.audioBitrate}
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {BITRATE_OPTIONS.map((br) => (
                  <button
                    key={br}
                    type="button"
                    onClick={() => setAudioBitrate(br)}
                    className={`min-h-[48px] px-3 py-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                      audioBitrate === br
                        ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#FBF4E6] dark:bg-[#1C2336] text-[#8E5F1E] dark:text-[#DFB365]'
                        : 'border-[#8A6028]/16 dark:border-[#DFB365]/14 text-[#3E3024] dark:text-[#DDD4C4] hover:bg-[#EFE8DB]/50 dark:hover:bg-[#171E2E]'
                    }`}
                  >
                    <div className="text-sm font-semibold font-mono-num">{br} kbps</div>
                    <div className="text-xs text-[#685847] dark:text-[#A89F8F]">
                      {br === '128'
                        ? t.presetCompact
                        : br === '192'
                          ? t.presetBalanced
                          : br === '256'
                            ? 'Studio'
                            : t.presetHigh}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {/* Batch Aspect Ratio & Cropping Tool */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-sm font-medium text-[#3E3024] dark:text-[#DDD4C4]">
                    <Crop className="w-4 h-4 text-[#8E5F1E] dark:text-[#DFB365]" />
                    <span>{t.batchCropTitle}</span>
                  </div>
                  {selectedVideoList.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleOpenCropModal(0)}
                      className="text-xs font-semibold text-[#8E5F1E] dark:text-[#DFB365] hover:underline cursor-pointer whitespace-nowrap"
                    >
                      {t.openBatchCropBtn}
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-[#EFE8DB]/85 dark:bg-[#161C2C]">
                  {ASPECT_OPTIONS.map((ar) => {
                    const active = aspectRatio === ar.value;
                    return (
                      <button
                        key={ar.value}
                        type="button"
                        onClick={() => setAspectRatio(ar.value)}
                        className={`min-h-[48px] rounded-lg flex flex-col items-center justify-center gap-1 text-[11px] font-semibold font-mono-num transition-colors cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-[#FFFDF9] dark:bg-[#222B40] text-[#8E5F1E] dark:text-[#DFB365] shadow-sm'
                            : 'text-[#685847] dark:text-[#A89F8F] hover:text-[#1E1610] dark:hover:text-[#F6F0E4]'
                        }`}
                      >
                        <span
                          className={`${ar.boxW} ${ar.boxH} rounded-[2px] border-[1.5px] ${
                            active
                              ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#C99646]/20 dark:bg-[#DFB365]/20'
                              : 'border-current opacity-70'
                          }`}
                        />
                        <span className="font-sans leading-none">
                          {ar.value === 'original' ? t.cropRatioOriginal : ar.label}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {aspectRatio !== 'original' && (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#EFE8DB]/85 dark:bg-[#161C2C]">
                      <button
                        type="button"
                        onClick={() => setCropMode('fill')}
                        className={`min-h-[36px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                          cropMode === 'fill'
                            ? 'bg-[#FFFDF9] dark:bg-[#222B40] text-[#1E1610] dark:text-[#F6F0E4] shadow-sm'
                            : 'text-[#685847] dark:text-[#A89F8F]'
                        }`}
                      >
                        {t.cropModeFill}
                      </button>
                      <button
                        type="button"
                        onClick={() => setCropMode('fit')}
                        className={`min-h-[36px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                          cropMode === 'fit'
                            ? 'bg-[#FFFDF9] dark:bg-[#222B40] text-[#1E1610] dark:text-[#F6F0E4] shadow-sm'
                            : 'text-[#685847] dark:text-[#A89F8F]'
                        }`}
                      >
                        {t.cropModeFit}
                      </button>
                    </div>

                    {cropMode === 'fill' && (
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="text-[#685847] dark:text-[#A89F8F]">{t.cropFocusLabel}</span>
                        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#EFE8DB]/85 dark:bg-[#161C2C]">
                          {[
                            {label: t.cropAnchorStart, val: 0},
                            {label: t.cropAnchorCenter, val: 0.5},
                            {label: t.cropAnchorEnd, val: 1},
                          ].map((pos) => (
                            <button
                              key={pos.val}
                              type="button"
                              onClick={() => {
                                setBatchOffsetX(pos.val);
                                setBatchOffsetY(pos.val);
                              }}
                              className={`min-h-[30px] px-2.5 rounded-md text-[11px] font-medium cursor-pointer whitespace-nowrap ${
                                batchOffsetX === pos.val && batchOffsetY === pos.val
                                  ? 'bg-[#FFFDF9] dark:bg-[#222B40] text-[#8E5F1E] dark:text-[#DFB365] shadow-sm'
                                  : 'text-[#685847] dark:text-[#A89F8F]'
                              }`}
                            >
                              {pos.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Compression presets */}
              <div className="space-y-2.5">
                <div className="text-sm font-medium text-[#3E3024] dark:text-[#DDD4C4]">
                  {t.compressionLevel}
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {compressionOptions.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setCompression(opt.value)}
                      className={`min-h-[56px] p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                        compression === opt.value
                          ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#FBF4E6] dark:bg-[#1C2336]'
                          : 'border-[#8A6028]/16 dark:border-[#DFB365]/14 hover:bg-[#EFE8DB]/50 dark:hover:bg-[#171E2E]'
                      }`}
                    >
                      <div
                        className={`text-sm font-semibold ${
                          compression === opt.value
                            ? 'text-[#8E5F1E] dark:text-[#DFB365]'
                            : 'text-[#1E1610] dark:text-[#F6F0E4]'
                        }`}
                      >
                        {opt.label}
                      </div>
                      <div className="text-xs text-[#685847] dark:text-[#A89F8F] mt-0.5 leading-snug">
                        {opt.desc}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Resolution selector */}
              <div className="space-y-2.5">
                <div className="text-sm font-medium text-[#3E3024] dark:text-[#DDD4C4]">
                  {t.resolution}
                </div>
                <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[#EFE8DB]/85 dark:bg-[#161C2C]">
                  {RESOLUTION_OPTIONS.map((res) => (
                    <button
                      key={res}
                      type="button"
                      onClick={() => setResolution(res)}
                      className={`min-h-[40px] rounded-lg text-xs font-semibold font-mono-num transition-colors cursor-pointer whitespace-nowrap ${
                        resolution === res
                          ? 'bg-[#FFFDF9] dark:bg-[#222B40] text-[#1E1610] dark:text-[#F6F0E4] shadow-sm'
                          : 'text-[#685847] dark:text-[#A89F8F] hover:text-[#1E1610] dark:hover:text-[#F6F0E4]'
                      }`}
                    >
                      {res === 'original' ? t.resOriginal : `${res}p`}
                    </button>
                  ))}
                </div>
              </div>

              {/* Playback Speed */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-sm font-medium text-[#3E3024] dark:text-[#DDD4C4]">
                  <Gauge className="w-4 h-4 text-[#8E5F1E] dark:text-[#DFB365]" />
                  <span>{t.playbackSpeedLabel}</span>
                </div>
                <div className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-[#EFE8DB]/85 dark:bg-[#161C2C]">
                  {SPEED_OPTIONS.map((sp) => (
                    <button
                      key={sp}
                      type="button"
                      onClick={() => setSpeed(sp)}
                      className={`min-h-[36px] rounded-lg text-xs font-semibold font-mono-num transition-colors cursor-pointer whitespace-nowrap ${
                        speed === sp
                          ? 'bg-[#FFFDF9] dark:bg-[#222B40] text-[#8E5F1E] dark:text-[#DFB365] shadow-sm'
                          : 'text-[#685847] dark:text-[#A89F8F] hover:text-[#1E1610] dark:hover:text-[#F6F0E4]'
                      }`}
                    >
                      {sp}×
                    </button>
                  ))}
                </div>
              </div>

              {/* Video Stabilization */}
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-1.5 text-sm font-medium text-[#3E3024] dark:text-[#DDD4C4]">
                      <Activity className="w-4 h-4 text-[#8E5F1E] dark:text-[#DFB365]" />
                      <span>{t.stabilizationTitle}</span>
                    </div>
                    <p className="text-[11px] text-[#685847] dark:text-[#A89F8F]">
                      {t.stabilizationHint}
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#EFE8DB]/85 dark:bg-[#161C2C]">
                  {(
                    [
                      ['off', t.stabOff],
                      ['gentle', t.stabGentle],
                      ['strong', t.stabStrong],
                    ] as [StabilizationLevel, string][]
                  ).map(([lvl, label]) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => setStabilization(lvl)}
                      className={`min-h-[36px] rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        stabilization === lvl
                          ? 'bg-[#FFFDF9] dark:bg-[#222B40] text-[#8E5F1E] dark:text-[#DFB365] shadow-sm'
                          : 'text-[#685847] dark:text-[#A89F8F] hover:text-[#1E1610] dark:hover:text-[#F6F0E4]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Rotate, Mirror & Reverse Video (collapsible) */}
              <details
                open={videoRotate !== 0 || videoFlipH || videoReverse || undefined}
                className="group rounded-xl border border-[#8A6028]/14 dark:border-[#DFB365]/12 bg-[#FAF6EE]/55 dark:bg-[#111726]/55 px-3.5 py-2.5"
              >
                <summary className="flex items-center justify-between gap-2 cursor-pointer list-none [&::-webkit-details-marker]:hidden select-none min-h-[28px]">
                  <span className="flex items-center gap-1.5 text-sm font-medium text-[#3E3024] dark:text-[#DDD4C4]">
                    <RotateCw className="w-4 h-4 text-[#8E5F1E] dark:text-[#DFB365] shrink-0" />
                    <span>{t.videoTransformTitle}</span>
                  </span>
                  <span className="flex items-center gap-2 shrink-0">
                    {(videoRotate !== 0 || videoFlipH || videoReverse) && (
                      <span className="text-[11px] font-semibold font-mono-num text-[#8E5F1E] dark:text-[#DFB365]">
                        {[
                          videoRotate !== 0 ? `${videoRotate}°` : '',
                          videoFlipH ? t.flipHLabel : '',
                          videoReverse ? t.reverseLabel : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    )}
                    <ChevronDown className="w-4 h-4 text-[#7A6957] dark:text-[#A89F8F] transition-transform duration-200 dev-chevron" />
                  </span>
                </summary>
                <div className="space-y-2.5 pt-3">
                  <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[#EFE8DB]/85 dark:bg-[#161C2C]">
                    {([0, 90, 180, 270] as VideoRotateOption[]).map((deg) => (
                      <button
                        key={deg}
                        type="button"
                        onClick={() => setVideoRotate(deg)}
                        className={`min-h-[34px] rounded-lg text-xs font-mono-num font-semibold cursor-pointer ${
                          videoRotate === deg
                            ? 'bg-[#FFFDF9] dark:bg-[#222B40] text-[#8E5F1E] dark:text-[#DFB365] shadow-sm'
                            : 'text-[#685847] dark:text-[#A89F8F]'
                        }`}
                      >
                        {deg}°
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setVideoFlipH((v) => !v)}
                      className={`min-h-[36px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                        videoFlipH
                          ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#8E5F1E]/12 dark:bg-[#DFB365]/15 text-[#7F5318] dark:text-[#DFB365]'
                          : 'border-[#8A6028]/16 dark:border-[#DFB365]/14 text-[#4A3825] dark:text-[#DDD4C4]'
                      }`}
                    >
                      <FlipHorizontal2 className="w-3.5 h-3.5" />
                      <span>{t.flipHLabel}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setVideoReverse((v) => !v)}
                      className={`min-h-[36px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                        videoReverse
                          ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#8E5F1E]/12 dark:bg-[#DFB365]/15 text-[#7F5318] dark:text-[#DFB365]'
                          : 'border-[#8A6028]/16 dark:border-[#DFB365]/14 text-[#4A3825] dark:text-[#DDD4C4]'
                      }`}
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                      <span>{t.reverseLabel}</span>
                    </button>
                  </div>
                  {videoReverse && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300">{t.reverseWarn}</p>
                  )}
                </div>
              </details>

              {/* Video Color Filters & Fade (collapsible) */}
              <details
                open={
                  videoFilter !== 'none' ||
                  videoBrightness !== 0 ||
                  videoContrast !== 0 ||
                  videoSaturation !== 0 ||
                  videoFadeInSec > 0 ||
                  videoFadeOutSec > 0 ||
                  undefined
                }
                className="group rounded-xl border border-[#8A6028]/14 dark:border-[#DFB365]/12 bg-[#FAF6EE]/55 dark:bg-[#111726]/55 px-3.5 py-2.5"
              >
                <summary className="flex items-center justify-between gap-2 cursor-pointer list-none [&::-webkit-details-marker]:hidden select-none min-h-[28px]">
                  <span className="flex items-center gap-1.5 text-sm font-medium text-[#3E3024] dark:text-[#DDD4C4]">
                    <Palette className="w-4 h-4 text-[#8E5F1E] dark:text-[#DFB365] shrink-0" />
                    <span>{t.videoFilterTitle}</span>
                  </span>
                  <span className="flex items-center gap-2 shrink-0">
                    {(videoFilter !== 'none' ||
                      videoBrightness !== 0 ||
                      videoContrast !== 0 ||
                      videoSaturation !== 0 ||
                      videoFadeInSec > 0 ||
                      videoFadeOutSec > 0) && (
                      <span className="text-[11px] font-semibold text-[#8E5F1E] dark:text-[#DFB365]">
                        {videoFilter !== 'none'
                          ? {
                              none: '',
                              vivid: t.vfVivid,
                              warm: t.vfWarm,
                              cool: t.vfCool,
                              vintage: t.vfVintage,
                              bw: t.vfBw,
                            }[videoFilter]
                          : 'Custom'}
                      </span>
                    )}
                    <ChevronDown className="w-4 h-4 text-[#7A6957] dark:text-[#A89F8F] transition-transform duration-200 dev-chevron" />
                  </span>
                </summary>
                <div className="space-y-2.5 pt-3">
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        ['none', t.vfNone],
                        ['vivid', t.vfVivid],
                        ['warm', t.vfWarm],
                        ['cool', t.vfCool],
                        ['vintage', t.vfVintage],
                        ['bw', t.vfBw],
                      ] as [VideoFilterId, string][]
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setVideoFilter(id)}
                        className={`min-h-[32px] rounded-xl border text-[11px] font-semibold cursor-pointer ${
                          videoFilter === id
                            ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#8E5F1E]/12 dark:bg-[#DFB365]/15 text-[#7F5318] dark:text-[#DFB365]'
                            : 'border-[#8A6028]/15 dark:border-[#DFB365]/14 text-[#685847] dark:text-[#A89F8F]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-[11px]">
                    <label className="space-y-1">
                      <span className="text-[#685847] dark:text-[#A89F8F]">{t.adjBrightness}</span>
                      <input type="range" min={-40} max={40} value={videoBrightness} onChange={(e) => setVideoBrightness(Number(e.target.value))} className="studio-slider w-full" />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[#685847] dark:text-[#A89F8F]">{t.adjContrast}</span>
                      <input type="range" min={-40} max={40} value={videoContrast} onChange={(e) => setVideoContrast(Number(e.target.value))} className="studio-slider w-full" />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[#685847] dark:text-[#A89F8F]">{t.adjSaturation}</span>
                      <input type="range" min={-60} max={60} value={videoSaturation} onChange={(e) => setVideoSaturation(Number(e.target.value))} className="studio-slider w-full" />
                    </label>
                  </div>
                  {outputFormat !== 'gif' && (
                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <label className="space-y-1">
                        <span className="text-[#685847] dark:text-[#A89F8F]">
                          {t.videoFadeIn}: {videoFadeInSec.toFixed(1)}s
                        </span>
                        <input type="range" min={0} max={4} step={0.5} value={videoFadeInSec} onChange={(e) => setVideoFadeInSec(Number(e.target.value))} className="studio-slider w-full" />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[#685847] dark:text-[#A89F8F]">
                          {t.videoFadeOut}: {videoFadeOutSec.toFixed(1)}s
                        </span>
                        <input type="range" min={0} max={4} step={0.5} value={videoFadeOutSec} onChange={(e) => setVideoFadeOutSec(Number(e.target.value))} className="studio-slider w-full" />
                      </label>
                    </div>
                  )}
                </div>
              </details>

              {/* Mute audio toggle */}
              <button
                type="button"
                onClick={() => setMuteAudio((m) => !m)}
                className={`w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                  muteAudio
                    ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#FBF4E6] dark:bg-[#1C2336] text-[#8E5F1E] dark:text-[#DFB365]'
                    : 'border-[#8A6028]/16 dark:border-[#DFB365]/14 text-[#3E3024] dark:text-[#DDD4C4] hover:bg-[#EFE8DB]/50 dark:hover:bg-[#171E2E]'
                }`}
              >
                <span className="flex items-center gap-2.5 text-left">
                  <VolumeX className="w-4 h-4 shrink-0" />
                  <span>
                    <span className="block text-sm font-medium leading-tight">{t.muteAudio}</span>
                    <span className="block text-[11px] opacity-75">{t.muteAudioHint}</span>
                  </span>
                </span>
                <span
                  className={`w-9 h-5 rounded-full transition-colors relative shrink-0 ${
                    muteAudio ? 'bg-[#8E5F1E] dark:bg-[#DFB365]' : 'bg-[#D8CCB7] dark:bg-[#2D354A]'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                      muteAudio ? 'left-4.5' : 'left-0.5'
                    }`}
                  />
                </span>
              </button>

              {/* Subtitle (.srt) Burn-In Picker */}
              {outputFormat !== 'gif' && (
                <div className="rounded-xl border border-[#8A6028]/16 dark:border-[#DFB365]/14 p-3 flex items-center justify-between gap-2">
                  <input
                    ref={srtInputRef}
                    type="file"
                    accept=".srt,text/plain"
                    className="sr-only"
                    onChange={(e) => {
                      handleSrtPick(e.target.files).catch(() => {});
                      e.target.value = '';
                    }}
                  />
                  <div className="min-w-0 flex items-center gap-2">
                    <FileText className="w-4 h-4 text-[#8E5F1E] dark:text-[#DFB365] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#3E3024] dark:text-[#DDD4C4]">
                        {t.vcSrtTitle}
                      </div>
                      {subtitleFile && (
                        <div className="text-[11px] text-[#7F5318] dark:text-[#DFB365] truncate">
                          {t.vcSrtLoaded
                            .replace('{name}', subtitleFile.name)
                            .replace('{count}', String(subtitleCount))}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {subtitleFile && (
                      <button
                        type="button"
                        onClick={() => {
                          setSubtitleFile(null);
                          setSubtitleCount(0);
                        }}
                        className="text-[11px] font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                      >
                        {t.vcSrtClear}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => srtInputRef.current?.click()}
                      className="min-h-[32px] px-2.5 rounded-lg border border-[#8A6028]/20 dark:border-[#DFB365]/20 text-[11px] font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#FBF4E6] dark:hover:bg-[#1C2336] cursor-pointer whitespace-nowrap"
                    >
                      {t.vcSrtPick}
                    </button>
                  </div>
                </div>
              )}

              {/* Background Music (video output only) */}
              {outputFormat !== 'gif' && (
                <div className="rounded-xl border border-[#8A6028]/16 dark:border-[#DFB365]/14 p-3 space-y-2.5">
                  <input
                    ref={bgAudioInputRef}
                    type="file"
                    accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac"
                    className="sr-only"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) setBgAudioFile(f);
                      e.target.value = '';
                    }}
                  />
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex items-center gap-2">
                      <Music2 className="w-4 h-4 text-[#8E5F1E] dark:text-[#DFB365] shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#3E3024] dark:text-[#DDD4C4]">
                          {t.bgMusicTitle}
                        </div>
                        {bgAudioFile && (
                          <div className="text-[11px] text-[#7F5318] dark:text-[#DFB365] truncate">
                            {bgAudioFile.name}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {bgAudioFile && (
                        <button
                          type="button"
                          onClick={() => setBgAudioFile(null)}
                          className="text-[11px] font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                        >
                          {t.bgMusicClear}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => bgAudioInputRef.current?.click()}
                        className="min-h-[32px] px-2.5 rounded-lg border border-[#8A6028]/20 dark:border-[#DFB365]/20 text-[11px] font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#FBF4E6] dark:hover:bg-[#1C2336] cursor-pointer whitespace-nowrap"
                      >
                        {t.bgMusicPick}
                      </button>
                    </div>
                  </div>
                  {bgAudioFile && (
                    <div className="space-y-2 pt-1">
                      <div className="grid grid-cols-2 gap-1.5">
                        {(['mix', 'replace'] as BgAudioMode[]).map((mode) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => setBgAudioMode(mode)}
                            className={`min-h-[32px] rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                              bgAudioMode === mode
                                ? 'bg-[#8E5F1E] text-white border-[#8E5F1E] dark:bg-[#DFB365] dark:text-[#140F08] dark:border-[#DFB365]'
                                : 'border-[#8A6028]/18 dark:border-[#DFB365]/18 text-[#4D3E2E] dark:text-[#C8BFA9]'
                            }`}
                          >
                            {mode === 'mix' ? t.bgMusicModeMix : t.bgMusicModeReplace}
                          </button>
                        ))}
                      </div>
                      {bgAudioMode === 'mix' && (
                        <div>
                          <div className="flex justify-between text-[11px] text-[#685847] dark:text-[#A89F8F] mb-0.5">
                            <span>{t.bgMusicOrigVol}</span>
                            <span className="font-mono-num">{originalVolume}%</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={150}
                            value={originalVolume}
                            onChange={(e) => setOriginalVolume(Number(e.target.value))}
                            className="studio-slider w-full"
                          />
                        </div>
                      )}
                      <div>
                        <div className="flex justify-between text-[11px] text-[#685847] dark:text-[#A89F8F] mb-0.5">
                          <span>{t.bgMusicTrackVol}</span>
                          <span className="font-mono-num">{bgAudioVolume}%</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={150}
                          value={bgAudioVolume}
                          onChange={(e) => setBgAudioVolume(Number(e.target.value))}
                          className="studio-slider w-full"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Watermark (Text or PNG Logo) */}
              <div className="rounded-xl border border-[#8A6028]/16 dark:border-[#DFB365]/14 p-3.5 space-y-3">
                <button
                  type="button"
                  onClick={() => setWatermark((w) => ({...w, enabled: !w.enabled}))}
                  className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                >
                  <span className="flex items-center gap-2 text-sm font-medium text-[#3E3024] dark:text-[#DDD4C4]">
                    <Type className="w-4 h-4 text-[#8E5F1E] dark:text-[#DFB365]" />
                    <span>{t.wmTitle}</span>
                  </span>
                  <span
                    className={`w-9 h-5 rounded-full transition-colors relative shrink-0 ${
                      watermark.enabled
                        ? 'bg-[#8E5F1E] dark:bg-[#DFB365]'
                        : 'bg-[#D8CCB7] dark:bg-[#2D354A]'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                        watermark.enabled ? 'left-4.5' : 'left-0.5'
                      }`}
                    />
                  </span>
                </button>
                {watermark.enabled && (
                  <div className="space-y-2.5 pt-1">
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
                    <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#EFE8DB]/85 dark:bg-[#161C2C]">
                      {(['text', 'image'] as const).map((wmType) => (
                        <button
                          key={wmType}
                          type="button"
                          onClick={() => setWatermark((w) => ({...w, type: wmType}))}
                          className={`min-h-[30px] rounded-md text-[11px] font-semibold cursor-pointer ${
                            (watermark.type || 'text') === wmType
                              ? 'bg-[#FFFDF9] dark:bg-[#222B40] text-[#8E5F1E] dark:text-[#DFB365] shadow-sm'
                              : 'text-[#685847] dark:text-[#A89F8F]'
                          }`}
                        >
                          {wmType === 'text' ? t.wmTypeText : t.wmTypeLogo}
                        </button>
                      ))}
                    </div>

                    {(watermark.type || 'text') === 'text' ? (
                      <input
                        type="text"
                        maxLength={40}
                        value={watermark.text}
                        onChange={(e) => setWatermark((w) => ({...w, text: e.target.value}))}
                        placeholder={t.wmPlaceholder}
                        className="w-full min-h-[38px] px-3 rounded-lg border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#0D1320] text-xs sm:text-sm text-[#1E1610] dark:text-[#F6F0E4]"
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
                          {watermark.imageDataUrl && (
                            <img
                              src={watermark.imageDataUrl}
                              alt="Logo"
                              className="w-9 h-9 rounded-lg object-contain border border-[#8A6028]/20 bg-white/80 dark:bg-black/40 p-0.5 shrink-0"
                            />
                          )}
                        </div>
                        <div className="flex items-center justify-between gap-3 text-[11px] text-[#685847] dark:text-[#A89F8F]">
                          <span>{t.wmLogoScale}</span>
                          <input
                            type="range"
                            min={8}
                            max={35}
                            value={Math.round((watermark.imageScale ?? 0.16) * 100)}
                            onChange={(e) =>
                              setWatermark((w) => ({...w, imageScale: Number(e.target.value) / 100}))
                            }
                            className="studio-slider flex-1"
                          />
                          <span className="font-mono-num w-8 text-right">
                            {Math.round((watermark.imageScale ?? 0.16) * 100)}%
                          </span>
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
                          onClick={() => setWatermark((w) => ({...w, position: pos.id}))}
                          className={`min-h-[32px] px-2 rounded-lg text-[11px] font-medium border cursor-pointer ${
                            watermark.position === pos.id
                              ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#FBF4E6] dark:bg-[#1C2336] text-[#8E5F1E] dark:text-[#DFB365]'
                              : 'border-[#8A6028]/14 dark:border-[#DFB365]/12 text-[#685847] dark:text-[#A89F8F]'
                          }`}
                        >
                          {pos.label}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center justify-between gap-3 text-[11px] text-[#685847] dark:text-[#A89F8F]">
                      <span>{t.wmOpacity}</span>
                      <input
                        type="range"
                        min={0.25}
                        max={1}
                        step={0.05}
                        value={watermark.opacity}
                        onChange={(e) =>
                          setWatermark((w) => ({...w, opacity: Number(e.target.value)}))
                        }
                        className="studio-slider flex-1"
                      />
                      <span className="font-mono-num w-8 text-right">
                        {Math.round(watermark.opacity * 100)}%
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {/* Audio Enhancer (available for both MP3 and non-muted video output) */}
          {(outputFormat === 'mp3' || (outputFormat !== 'gif' && !muteAudio)) && (
            <details
              open={
                noiseReduce ||
                normalizeAudio ||
                eqPreset !== 'none' ||
                (outputFormat !== 'mp3' && autoCutSilence) ||
                undefined
              }
              className="group rounded-xl border border-[#8A6028]/14 dark:border-[#DFB365]/12 bg-[#FAF6EE]/55 dark:bg-[#111726]/55 px-3.5 py-2.5"
            >
              <summary className="flex items-center justify-between gap-2 cursor-pointer list-none [&::-webkit-details-marker]:hidden select-none min-h-[28px]">
                <span className="flex items-center gap-1.5 text-sm font-medium text-[#3E3024] dark:text-[#DDD4C4]">
                  <Volume2 className="w-4 h-4 text-[#8E5F1E] dark:text-[#DFB365] shrink-0" />
                  <span>{t.audioEnhanceTitle}</span>
                </span>
                <span className="flex items-center gap-2 shrink-0">
                  {(noiseReduce ||
                    normalizeAudio ||
                    eqPreset !== 'none' ||
                    (outputFormat !== 'mp3' && autoCutSilence)) && (
                    <span className="text-[11px] font-semibold text-[#8E5F1E] dark:text-[#DFB365]">
                      {eqPreset !== 'none'
                        ? `EQ: ${
                            {
                              none: '',
                              voice: t.eqVoice,
                              bass: t.eqBass,
                              podcast: t.eqPodcast,
                              warm: t.eqWarm,
                            }[eqPreset]
                          }`
                        : [
                            noiseReduce ? 'NR' : '',
                            normalizeAudio ? 'Norm' : '',
                            outputFormat !== 'mp3' && autoCutSilence ? 'Auto-cut' : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                    </span>
                  )}
                  <ChevronDown className="w-4 h-4 text-[#7A6957] dark:text-[#A89F8F] transition-transform duration-200 dev-chevron" />
                </span>
              </summary>
              <div className="space-y-2.5 pt-3">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setNoiseReduce((v) => !v)}
                    className={`min-h-[36px] px-2.5 rounded-xl border text-[11px] font-semibold cursor-pointer ${
                      noiseReduce
                        ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#8E5F1E]/12 dark:bg-[#DFB365]/15 text-[#7F5318] dark:text-[#DFB365]'
                        : 'border-[#8A6028]/16 dark:border-[#DFB365]/14 text-[#4A3825] dark:text-[#DDD4C4]'
                    }`}
                  >
                    {t.noiseReduceLabel}
                  </button>
                  <button
                    type="button"
                    onClick={() => setNormalizeAudio((v) => !v)}
                    className={`min-h-[36px] px-2.5 rounded-xl border text-[11px] font-semibold cursor-pointer ${
                      normalizeAudio
                        ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#8E5F1E]/12 dark:bg-[#DFB365]/15 text-[#7F5318] dark:text-[#DFB365]'
                        : 'border-[#8A6028]/16 dark:border-[#DFB365]/14 text-[#4A3825] dark:text-[#DDD4C4]'
                    }`}
                  >
                    {t.normalizeAudioLabel}
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      ['none', t.eqNone],
                      ['voice', t.eqVoice],
                      ['bass', t.eqBass],
                      ['podcast', t.eqPodcast],
                      ['warm', t.eqWarm],
                    ] as [EqPreset, string][]
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setEqPreset(id)}
                      className={`min-h-[30px] rounded-lg border text-[11px] font-semibold cursor-pointer ${
                        eqPreset === id
                          ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#8E5F1E]/12 dark:bg-[#DFB365]/15 text-[#7F5318] dark:text-[#DFB365]'
                          : 'border-[#8A6028]/15 dark:border-[#DFB365]/14 text-[#685847] dark:text-[#A89F8F]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {outputFormat !== 'mp3' && (
                  <button
                    type="button"
                    onClick={() => setAutoCutSilence((v) => !v)}
                    className={`w-full min-h-[42px] px-3 py-2 rounded-xl border flex items-center justify-between gap-2 text-left cursor-pointer ${
                      autoCutSilence
                        ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#8E5F1E]/12 dark:bg-[#DFB365]/15 text-[#7F5318] dark:text-[#DFB365]'
                        : 'border-[#8A6028]/16 dark:border-[#DFB365]/14 text-[#3E3024] dark:text-[#DDD4C4]'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Wand2 className="w-4 h-4 shrink-0" />
                      <span>
                        <span className="block text-xs font-semibold leading-tight">{t.autoCutSilenceLabel}</span>
                        <span className="block text-[10px] opacity-75">{t.autoCutSilenceHint}</span>
                      </span>
                    </span>
                    <span className={`w-4 h-4 rounded-full border shrink-0 ${autoCutSilence ? 'bg-[#8E5F1E] dark:bg-[#DFB365] border-transparent' : 'border-[#8A6028]/35'}`} />
                  </button>
                )}
              </div>
            </details>
          )}

          {/* Audio Cutter & Ringtone Maker (when MP3 selected with a media item) */}
          {outputFormat === 'mp3' && primaryAudioItem && audioPreviewDur > 0.5 && (
            <div className="rounded-2xl border border-[#8A6028]/18 dark:border-[#DFB365]/18 bg-[#FBF4E6]/45 dark:bg-[#131927]/80 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#7F5318] dark:text-[#DFB365]">
                  <Scissors className="w-3.5 h-3.5" />
                  <span>{t.ringtoneTitle}</span>
                </div>
                <button
                  type="button"
                  onClick={handleToggleRingtonePreview}
                  className="inline-flex items-center gap-1 min-h-[28px] px-2.5 rounded-lg bg-[#8E5F1E] text-white dark:bg-[#DFB365] dark:text-[#140F08] text-[11px] font-semibold cursor-pointer"
                >
                  {ringtonePlaying ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                  <span>{ringtonePlaying ? t.ringtoneStop : t.ringtonePreview}</span>
                </button>
              </div>
              <div className="text-[11px] text-[#685847] dark:text-[#A89F8F] truncate">
                {primaryAudioItem.file.name} · {t.ringtoneDuration}:{' '}
                <span className="font-mono-num font-semibold text-[#2E231A] dark:text-[#EAE2D3]">
                  {formatDuration(
                    Math.max(
                      0,
                      (primaryAudioItem.trimEnd ?? audioPreviewDur) - (primaryAudioItem.trimStart ?? 0),
                    ),
                  )}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <div className="flex justify-between text-[11px] text-[#685847] dark:text-[#A89F8F] mb-0.5">
                    <span>{t.ringtoneStart}</span>
                    <span className="font-mono-num">{(primaryAudioItem.trimStart ?? 0).toFixed(1)}s</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0.5, (primaryAudioItem.trimEnd ?? audioPreviewDur) - 0.5)}
                    step={0.1}
                    value={primaryAudioItem.trimStart ?? 0}
                    onChange={(e) =>
                      handleUpdateSelectedItem(primaryAudioItem.id, {
                        trimStart: Number(e.target.value),
                      })
                    }
                    className="studio-slider w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[11px] text-[#685847] dark:text-[#A89F8F] mb-0.5">
                    <span>{t.ringtoneEnd}</span>
                    <span className="font-mono-num">
                      {(primaryAudioItem.trimEnd ?? audioPreviewDur).toFixed(1)}s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={Math.min(audioPreviewDur, (primaryAudioItem.trimStart ?? 0) + 0.5)}
                    max={audioPreviewDur}
                    step={0.1}
                    value={primaryAudioItem.trimEnd ?? audioPreviewDur}
                    onChange={(e) =>
                      handleUpdateSelectedItem(primaryAudioItem.id, {
                        trimEnd: Number(e.target.value),
                      })
                    }
                    className="studio-slider w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[11px] text-[#685847] dark:text-[#A89F8F] mb-0.5">
                    <span>{t.ringtoneFadeIn}</span>
                    <span className="font-mono-num">{fadeInSec.toFixed(1)}s</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={5}
                    step={0.5}
                    value={fadeInSec}
                    onChange={(e) => setFadeInSec(Number(e.target.value))}
                    className="studio-slider w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[11px] text-[#685847] dark:text-[#A89F8F] mb-0.5">
                    <span>{t.ringtoneFadeOut}</span>
                    <span className="font-mono-num">{fadeOutSec.toFixed(1)}s</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={5}
                    step={0.5}
                    value={fadeOutSec}
                    onChange={(e) => setFadeOutSec(Number(e.target.value))}
                    className="studio-slider w-full"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Start CTA */}
          <button
            type="button"
            disabled={selectedItems.length === 0}
            onClick={handleStart}
            className="w-full min-h-[48px] px-5 py-3 rounded-xl text-sm font-semibold cursor-pointer disabled:cursor-not-allowed disabled:bg-[#E7DEC9] disabled:text-[#8E7D6A] dark:disabled:bg-[#1B2234] dark:disabled:text-[#6E675A] disabled:shadow-none disabled:bg-none btn-cinema"
          >
            {t.startConvertBg}
            {selectedItems.length > 0 ? ` (${selectedItems.length})` : ''}
          </button>

          <p className="text-xs text-[#685847] dark:text-[#A89F8F] leading-relaxed">
            {t.bgHint}
          </p>
        </div>
      </div>

      {/* Interactive Batch Crop & Trim Modal */}
      <BatchCropModal
        open={cropModalOpen}
        onClose={() => setCropModalOpen(false)}
        t={t}
        items={selectedItems}
        initialIndex={cropModalIndex}
        aspectRatio={aspectRatio}
        onChangeAspectRatio={setAspectRatio}
        cropMode={cropMode}
        onChangeCropMode={setCropMode}
        batchOffsetX={batchOffsetX}
        batchOffsetY={batchOffsetY}
        onUpdateItem={handleUpdateSelectedItem}
        onApplyFocusToAll={handleApplyFocusToAll}
      />

      {/* Media Preview Modal */}
      {previewJob && previewJob.outputUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4 animate-backdrop-in"
          onClick={() => setPreviewJob(null)}
        >
          <div
            className="w-full max-w-2xl rounded-3xl bg-[#FFFDF9]/97 dark:bg-[#0F1422]/97 border border-[#8A6028]/18 dark:border-[#DFB365]/18 overflow-hidden shadow-2xl animate-modal-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-[#8A6028]/14 dark:border-[#DFB365]/14 flex items-center justify-between gap-3">
              <div className="text-sm font-semibold text-[#1E1610] dark:text-[#F6F0E4] truncate">
                {previewJob.outputFileName}
              </div>
              <button
                type="button"
                onClick={() => setPreviewJob(null)}
                className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[#685847] dark:text-[#A89F8F] hover:bg-[#EFE8DB]/70 dark:hover:bg-[#1A2133] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 bg-[#090D18] flex items-center justify-center">
              {previewJob.outputFormat === 'mp3' ? (
                <div className="w-full py-10 px-4 text-center space-y-4">
                  <FileAudio className="w-12 h-12 text-[#DFB365] mx-auto" />
                  <audio controls src={previewJob.outputUrl} className="w-full" />
                </div>
              ) : previewJob.outputFormat === 'gif' ? (
                <img
                  src={previewJob.outputUrl}
                  alt={previewJob.outputFileName}
                  className="max-h-[60vh] w-auto rounded-lg"
                />
              ) : (
                <video
                  controls
                  src={previewJob.outputUrl}
                  className="max-h-[60vh] w-full rounded-lg"
                />
              )}
            </div>

            <div className="px-5 py-3.5 flex flex-wrap items-center justify-end gap-2 border-t border-[#8A6028]/14 dark:border-[#DFB365]/14">
              <a
                href={previewJob.outputUrl || '#'}
                download={sanitizeFilename(previewJob.outputFileName)}
                onClick={(e) => handleDownloadClick(previewJob, e)}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl bg-[#2A1F15] dark:bg-[#F6F0E4] text-[#FFFDF9] dark:text-[#140F08] text-sm font-medium cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>{t.download}</span>
              </a>
              <button
                type="button"
                onClick={() => handleShareSave(previewJob)}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 text-[#3E3024] dark:text-[#DDD4C4] text-sm font-medium hover:bg-[#EFE8DB]/60 dark:hover:bg-[#1A2133] cursor-pointer"
              >
                <Share2 className="w-4 h-4" />
                <span>{t.saveShareBtn}</span>
              </button>
              <button
                type="button"
                onClick={() => handleWhatsApp(previewJob)}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-sm font-medium cursor-pointer"
              >
                <MessageCircle className="w-4 h-4" />
                <span>{t.sendWhatsApp}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Merge Videos with Transitions Modal */}
      {mergeModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-3 sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-label={t.mergeModalTitle}
          onClick={() => setMergeModalOpen(false)}
        >
          <div
            className="cinema-card w-full max-w-lg max-h-[90vh] rounded-3xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-[#8A6028]/14 dark:border-[#DFB365]/14">
              <div className="flex items-center gap-2">
                <Merge className="w-5 h-5 text-[#8E5F1E] dark:text-[#DFB365]" />
                <h3 className="text-base font-bold text-[#201812] dark:text-[#F4ECDF]">
                  {t.mergeModalTitle}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setMergeModalOpen(false)}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-[#685847] dark:text-[#A89F8F] hover:bg-[#EFE8DB] dark:hover:bg-[#1A2133] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
              <div>
                <p className="text-xs text-[#685847] dark:text-[#A89F8F] mb-2">
                  {t.mergeClipOrderHint}
                </p>
                <div className="space-y-1.5">
                  {mergeOrderIds.map((id, idx) => {
                    const clip = selectedVideoList.find((v) => v.id === id);
                    if (!clip) return null;
                    return (
                      <div
                        key={id}
                        className="flex items-center gap-2 rounded-xl border border-[#8A6028]/16 dark:border-[#DFB365]/14 bg-[#FFFDF9] dark:bg-[#131927] px-2.5 py-2"
                      >
                        <span className="w-5 h-5 rounded-full bg-[#8E5F1E]/15 dark:bg-[#DFB365]/15 text-[#7F5318] dark:text-[#DFB365] text-[11px] font-bold flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <span className="flex-1 text-xs truncate text-[#2E231A] dark:text-[#EAE2D3]">
                          {clip.file.name}
                        </span>
                        {clip.duration ? (
                          <span className="text-[11px] font-mono-num text-[#685847] dark:text-[#A89F8F]">
                            {formatDuration(clip.duration)}
                          </span>
                        ) : null}
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveMergeClip(idx, -1)}
                          className="p-1 rounded-lg hover:bg-[#EFE8DB] dark:hover:bg-[#1D2538] disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === mergeOrderIds.length - 1}
                          onClick={() => handleMoveMergeClip(idx, 1)}
                          className="p-1 rounded-lg hover:bg-[#EFE8DB] dark:hover:bg-[#1D2538] disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Live Smooth Slide / Fade Transition Preview */}
              {(() => {
                const clipA = selectedVideoList.find((v) => v.id === mergeOrderIds[0]);
                const clipB = selectedVideoList.find((v) => v.id === mergeOrderIds[1]);
                const trLabels: Record<MergeTransitionType, string> = {
                  none: t.trNone,
                  fade: t.trFade,
                  dissolve: t.trDissolve,
                  wipeleft: t.trWipeLeft,
                  wiperight: t.trWipeRight,
                  slideleft: t.trSlideLeft,
                  slideright: t.trSlideRight,
                  circleopen: t.trCircleOpen,
                  zoomin: t.trZoomIn,
                };
                return (
                  <TransitionPreviewStage
                    transition={mergeTransition}
                    durationSec={mergeTransitionDuration}
                    clipAThumb={clipA?.thumbUrl}
                    clipBThumb={clipB?.thumbUrl}
                    clipALabel={`${t.mergePreviewClip} 1`}
                    clipBLabel={`${t.mergePreviewClip} 2`}
                    transitionLabel={trLabels[mergeTransition]}
                    previewHeaderLabel={t.mergePreviewLabel}
                    replayAriaLabel={t.mergePreviewReplay}
                  />
                );
              })()}

              <div>
                <div className="text-xs font-semibold text-[#3C2F22] dark:text-[#E7DFCE] mb-2">
                  {t.mergeTransitionLabel}
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ['none', t.trNone],
                      ['fade', t.trFade],
                      ['dissolve', t.trDissolve],
                      ['wipeleft', t.trWipeLeft],
                      ['wiperight', t.trWipeRight],
                      ['slideleft', t.trSlideLeft],
                      ['slideright', t.trSlideRight],
                      ['circleopen', t.trCircleOpen],
                      ['zoomin', t.trZoomIn],
                    ] as [MergeTransitionType, string][]
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setMergeTransition(val)}
                      className={`min-h-[36px] px-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        mergeTransition === val
                          ? 'bg-[#8E5F1E] text-white border-[#8E5F1E] dark:bg-[#DFB365] dark:text-[#140F08] dark:border-[#DFB365]'
                          : 'border-[#8A6028]/18 dark:border-[#DFB365]/18 text-[#4D3E2E] dark:text-[#C8BFA9] hover:bg-[#F3E9D8] dark:hover:bg-[#1B2336]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {mergeTransition !== 'none' && (
                <div>
                  <div className="text-xs font-semibold text-[#3C2F22] dark:text-[#E7DFCE] mb-2">
                    {t.mergeDurationLabel}
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {[0.5, 0.8, 1.2].map((dur) => (
                      <button
                        key={dur}
                        type="button"
                        onClick={() => setMergeTransitionDuration(dur)}
                        className={`min-h-[34px] rounded-lg text-xs font-mono-num font-semibold border transition-colors cursor-pointer ${
                          mergeTransitionDuration === dur
                            ? 'bg-[#8E5F1E] text-white border-[#8E5F1E] dark:bg-[#DFB365] dark:text-[#140F08] dark:border-[#DFB365]'
                            : 'border-[#8A6028]/18 dark:border-[#DFB365]/18 text-[#4D3E2E] dark:text-[#C8BFA9]'
                        }`}
                      >
                        {dur}s
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={handleConfirmMerge}
                className="btn-cinema w-full min-h-[46px] rounded-xl text-sm font-semibold cursor-pointer"
              >
                {t.mergeStartBtn.replace('{count}', String(mergeOrderIds.length))}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Before / After Compare Modal */}
      <BeforeAfterModal
        open={Boolean(compareJob)}
        onClose={() => setCompareJob(null)}
        t={t}
        job={compareJob}
        sourceFile={compareJob ? onGetSourceFile?.(compareJob.id) : undefined}
      />

      {/* Multi-Trim / Highlight Modal */}
      <MultiTrimModal
        open={Boolean(multiTrimItem)}
        item={multiTrimItem}
        t={t}
        onClose={() => setMultiTrimItem(null)}
        onExportSeparate={handleMultiTrimSeparate}
        onExportMerge={handleMultiTrimMerge}
      />

      {/* Slideshow Photo-to-Video Modal */}
      <SlideshowModal
        open={slideshowOpen}
        onClose={() => setSlideshowOpen(false)}
        t={t}
        onRecordHistory={(rec, blob) => onRecordHistory?.(rec, blob)}
        onToast={onToast}
      />

      {/* WhatsApp Sticker Maker Modal */}
      <StickerMakerModal
        open={stickerOpen}
        onClose={() => setStickerOpen(false)}
        t={t}
        onRecordHistory={(rec, blob) => onRecordHistory?.(rec, blob)}
        onToast={onToast}
      />
    </div>
  );
};
