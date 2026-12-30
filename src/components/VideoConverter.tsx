import React, {useEffect, useRef, useState} from 'react';
import {
  Bell,
  BellOff,
  CheckCircle2,
  Crop,
  Download,
  FileAudio,
  FileVideo,
  Gauge,
  MessageCircle,
  Play,
  Plus,
  Scissors,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  VolumeX,
  X,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import type {
  AspectRatioOption,
  AudioBitrateOption,
  CompressionPreset,
  ConversionJob,
  CropFitMode,
  OutputFormat,
  ResolutionOption,
  SelectedVideoItem,
  SpeedOption,
} from '../types';
import type {TranslationKeys} from '../i18n';
import {
  downloadBlob,
  formatBytes,
  isInIframe,
  isNativeCapacitor,
  sanitizeFilename,
  shareFileNative,
  shareToWhatsApp,
  type NotificationStatus,
} from '../utils/mediaUtils';
import {computeAspectGeometry, formatDuration, probeVideoMetadata} from '../utils/videoMeta';
import {BatchCropModal} from './BatchCropModal';

interface VideoConverterProps {
  t: TranslationKeys;
  jobs: ConversionJob[];
  notificationStatus: NotificationStatus;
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
    },
  ) => void;
  onClearCompleted: () => void;
  onRemoveJob: (id: string) => void;
  onToast: (msg: string) => void;
}

const FORMAT_OPTIONS: {value: OutputFormat; label: string; kind: 'video' | 'audio'}[] = [
  {value: 'mp4', label: 'MP4', kind: 'video'},
  {value: 'mkv', label: 'MKV', kind: 'video'},
  {value: 'webm', label: 'WebM', kind: 'video'},
  {value: 'mov', label: 'MOV', kind: 'video'},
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
  onEnableNotifications,
  onEnqueueFiles,
  onClearCompleted,
  onRemoveJob,
  onToast,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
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

  const [cropModalOpen, setCropModalOpen] = useState(false);
  const [cropModalIndex, setCropModalIndex] = useState(0);
  const [previewJob, setPreviewJob] = useState<ConversionJob | null>(null);

  // Close preview modal if the job was removed/cleared
  useEffect(() => {
    if (previewJob && !jobs.some((j) => j.id === previewJob.id)) {
      setPreviewJob(null);
    }
  }, [jobs, previewJob]);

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

  const handleStart = async () => {
    if (selectedItems.length === 0) return;
    onEnqueueFiles(selectedItems, {
      outputFormat,
      compression,
      resolution,
      audioBitrate,
      muteAudio: outputFormat !== 'mp3' ? muteAudio : false,
      aspectRatio: outputFormat !== 'mp3' ? aspectRatio : 'original',
      cropMode,
      cropOffsetX: batchOffsetX,
      cropOffsetY: batchOffsetY,
      speed,
    });
    setSelectedItems([]);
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
      const res = await shareFileNative(job.outputBlob, safeName, safeName);
      if (res === 'unsupported') {
        downloadBlob(job.outputBlob, safeName, job.outputUrl);
        onToast(t.downloadStartedToast.replace('{name}', safeName));
      }
      return;
    }

    if (!job.outputUrl) {
      e?.preventDefault();
      downloadBlob(job.outputBlob, safeName);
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
      downloadBlob(job.outputBlob, safeName, job.outputUrl);
      onToast(t.downloadStartedToast.replace('{name}', safeName));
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
      const first = completedJobs[0];
      if (first?.outputBlob) {
        const safeName = sanitizeFilename(first.outputFileName);
        const res = await shareFileNative(first.outputBlob, safeName, safeName);
        if (res === 'unsupported') {
          downloadBlob(first.outputBlob, safeName, first.outputUrl);
        }
      }
      if (completedJobs.length > 1) {
        onToast(
          isId
            ? 'Bagikan satu per satu di APK agar file tersimpan aman.'
            : 'Share each file one by one on APK to save safely.',
        );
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
          downloadBlob(job.outputBlob, sanitizeFilename(job.outputFileName), job.outputUrl);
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
                <div className="flex items-center gap-3 text-xs text-[#685847] dark:text-[#A89F8F] font-mono-num">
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

                    {!isAudio && outputFormat !== 'mp3' && (
                      <button
                        type="button"
                        onClick={() => handleOpenCropModal(videoIdx)}
                        aria-label={t.openBatchCropBtn}
                        title={t.openBatchCropBtn}
                        className="min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center text-[#685847] hover:text-[#8E5F1E] hover:bg-[#FBF4E6] dark:text-[#A89F8F] dark:hover:text-[#DFB365] dark:hover:bg-[#1C2336] transition-colors cursor-pointer shrink-0"
                      >
                        <Scissors className="w-4 h-4" />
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
            <div className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-[#EFE8DB]/85 dark:bg-[#161C2C]">
              {FORMAT_OPTIONS.map((fmt) => (
                <button
                  key={fmt.value}
                  type="button"
                  onClick={() => setOutputFormat(fmt.value)}
                  className={`min-h-[40px] rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    outputFormat === fmt.value
                      ? 'bg-[#FFFDF9] dark:bg-[#222B40] text-[#8E5F1E] dark:text-[#DFB365] shadow-sm'
                      : 'text-[#685847] dark:text-[#A89F8F] hover:text-[#1E1610] dark:hover:text-[#F6F0E4]'
                  }`}
                >
                  {fmt.label}
                </button>
              ))}
            </div>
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
            </>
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
    </div>
  );
};
