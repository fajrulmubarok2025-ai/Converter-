import React, {useRef, useState} from 'react';
import {
  Bell,
  BellOff,
  CheckCircle2,
  Download,
  FileAudio,
  FileVideo,
  MessageCircle,
  Play,
  Plus,
  Trash2,
  Upload,
  X,
  AlertCircle,
  Loader2,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  AudioBitrateOption,
  CompressionPreset,
  ConversionJob,
  OutputFormat,
  ResolutionOption,
} from '../types';
import type {TranslationKeys} from '../i18n';
import {
  downloadBlob,
  formatBytes,
  shareToWhatsApp,
  type NotificationStatus,
} from '../utils/mediaUtils';

interface VideoConverterProps {
  t: TranslationKeys;
  jobs: ConversionJob[];
  notificationStatus: NotificationStatus;
  onEnableNotifications: () => Promise<void>;
  onEnqueueFiles: (
    files: File[],
    options: {
      outputFormat: OutputFormat;
      compression: CompressionPreset;
      resolution: ResolutionOption;
      audioBitrate: AudioBitrateOption;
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

const RESOLUTION_OPTIONS: ResolutionOption[] = ['original', '1080', '720', '480'];
const BITRATE_OPTIONS: AudioBitrateOption[] = ['128', '192', '256', '320'];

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
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);

  const [outputFormat, setOutputFormat] = useState<OutputFormat>('mp4');
  const [compression, setCompression] = useState<CompressionPreset>('balanced');
  const [resolution, setResolution] = useState<ResolutionOption>('original');
  const [audioBitrate, setAudioBitrate] = useState<AudioBitrateOption>('192');
  const [previewJob, setPreviewJob] = useState<ConversionJob | null>(null);

  const compressionOptions: {value: CompressionPreset; label: string; desc: string; factor: number}[] = [
    {value: 'balanced', label: t.presetBalanced, desc: t.presetBalancedDesc, factor: 0.55},
    {value: 'compact', label: t.presetCompact, desc: t.presetCompactDesc, factor: 0.34},
    {value: 'whatsapp', label: t.presetWhatsApp, desc: t.presetWhatsAppDesc, factor: 0.25},
    {value: 'high', label: t.presetHigh, desc: t.presetHighDesc, factor: 0.8},
  ];

  const handleFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const valid = Array.from(fileList).filter(
      (f) => f.type.startsWith('video/') || f.type.startsWith('audio/') || /\.(mp4|mkv|avi|mov|webm|wmv|flv|3gp|mp3|wav|m4a|ogg)$/i.test(f.name),
    );
    if (valid.length === 0) return;
    setSelectedFiles((prev) => [...prev, ...valid]);
  };

  const removeSelected = (index: number) => {
    setSelectedFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const handleStart = async () => {
    if (selectedFiles.length === 0) return;
    if (notificationStatus === 'default') {
      await onEnableNotifications();
    }
    onEnqueueFiles(selectedFiles, {
      outputFormat,
      compression,
      resolution,
      audioBitrate,
    });
    setSelectedFiles([]);
  };

  const handleWhatsApp = async (job: ConversionJob) => {
    if (!job.outputBlob) return;
    const caption = t.waTextTemplate
      .replace('{name}', job.outputFileName)
      .replace('{size}', formatBytes(job.outputSize || job.outputBlob.size));
    const mode = await shareToWhatsApp(job.outputBlob, job.outputFileName, caption);
    if (mode === 'link') {
      onToast(t.waShareNote);
    }
  };

  const hasCompleted = jobs.some((j) => j.status === 'completed' || j.status === 'error');
  const activeFactor =
    outputFormat === 'mp3'
      ? 0.08
      : compressionOptions.find((o) => o.value === compression)?.factor ?? 0.55;

  const totalSelectedSize = selectedFiles.reduce((acc, f) => acc + f.size, 0);

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50 text-balance">
            {t.converterTitle}
          </h1>
          <p className="text-sm sm:text-[15px] text-slate-600 dark:text-slate-400 max-w-2xl">
            {t.converterSubtitle}
          </p>
        </div>

        {/* Notification bar toggle */}
        <button
          type="button"
          onClick={onEnableNotifications}
          disabled={notificationStatus === 'unsupported'}
          className={`inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-xl text-sm font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            notificationStatus === 'granted'
              ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
              : notificationStatus === 'denied'
                ? 'border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131822] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70'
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
            className={`rounded-2xl border-2 border-dashed p-6 sm:p-8 text-center transition-colors ${
              isDragging
                ? 'border-blue-500 bg-blue-50/60 dark:bg-blue-950/30'
                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131822]'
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

            <div className="mx-auto w-14 h-14 rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mb-4">
              <Upload className="w-6 h-6" />
            </div>

            <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100">
              {t.dropVideoTitle}
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {t.dropVideoHint}
            </p>

            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="mt-5 inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-[0.98] text-white text-sm font-medium transition-all cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{selectedFiles.length > 0 ? t.addMoreFiles : t.chooseVideoBtn}</span>
            </button>
          </div>

          {/* Selected Files Ready to Convert */}
          {selectedFiles.length > 0 && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131822] divide-y divide-slate-100 dark:divide-slate-800/80 overflow-hidden">
              <div className="px-5 py-3.5 flex items-center justify-between">
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {t.selectedFiles} ({selectedFiles.length})
                </div>
                <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                  <span>{formatBytes(totalSelectedSize)}</span>
                  <button
                    type="button"
                    onClick={() => setSelectedFiles([])}
                    className="text-slate-500 hover:text-red-600 dark:hover:text-red-400 font-sans font-medium cursor-pointer"
                  >
                    {t.clearAll}
                  </button>
                </div>
              </div>

              {selectedFiles.map((file, idx) => (
                <div
                  key={`${file.name}-${idx}-${file.size}`}
                  className="px-5 py-3.5 flex items-center gap-3"
                >
                  <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                    {file.type.startsWith('audio/') ? (
                      <FileAudio className="w-5 h-5" />
                    ) : (
                      <FileVideo className="w-5 h-5" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {file.name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-num flex items-center gap-1.5">
                      <span>{formatBytes(file.size)}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {t.estOutput}: ~{formatBytes(Math.max(100_000, file.size * activeFactor))}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeSelected(idx)}
                    aria-label={t.removeFile}
                    className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Queue & Results List */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {t.queueTitle}
              </h2>
              {hasCompleted && (
                <button
                  type="button"
                  onClick={onClearCompleted}
                  className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 cursor-pointer"
                >
                  {t.clearCompleted}
                </button>
              )}
            </div>

            {jobs.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131822] px-6 py-10 text-center">
                <p className="text-sm text-slate-500 dark:text-slate-400">{t.queueEmpty}</p>
                <p className="mt-2 text-xs text-slate-400 dark:text-slate-500">{t.bgHint}</p>
              </div>
            ) : (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131822] divide-y divide-slate-100 dark:divide-slate-800/80 overflow-hidden">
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
                              ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400'
                              : job.status === 'error'
                                ? 'bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400'
                                : 'bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400'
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
                          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {job.outputFileName}
                          </div>

                          {/* Clean unboxed metadata row */}
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                            <span className="font-medium text-slate-700 dark:text-slate-300">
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

                        {(job.status === 'completed' || job.status === 'error') && (
                          <button
                            type="button"
                            onClick={() => onRemoveJob(job.id)}
                            aria-label={t.delete}
                            className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      {/* Progress bar for active jobs */}
                      {(job.status === 'queued' ||
                        job.status === 'loading_engine' ||
                        job.status === 'converting') && (
                        <div className="space-y-1.5">
                          <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-blue-600 dark:bg-blue-500 transition-transform duration-200 origin-left"
                              style={{
                                transform: `scaleX(${Math.max(0.05, job.progress / 100)})`,
                              }}
                            />
                          </div>
                        </div>
                      )}

                      {/* Completed actions */}
                      {job.status === 'completed' && job.outputBlob && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => downloadBlob(job.outputBlob!, job.outputFileName)}
                            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs sm:text-sm font-medium hover:bg-slate-800 dark:hover:bg-white transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Download className="w-4 h-4" />
                            <span>{t.download}</span>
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
                              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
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
        <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131822] p-5 sm:p-6 space-y-6 lg:sticky lg:top-20">
          <div className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
            <SlidersHorizontal className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span>{t.outputFormat}</span>
          </div>

          {/* Format Segmented Control */}
          <div className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80">
            {FORMAT_OPTIONS.map((fmt) => (
              <button
                key={fmt.value}
                type="button"
                onClick={() => setOutputFormat(fmt.value)}
                className={`min-h-[40px] rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  outputFormat === fmt.value
                    ? 'bg-white dark:bg-[#131822] text-blue-600 dark:text-blue-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {fmt.label}
              </button>
            ))}
          </div>

          {outputFormat === 'mp3' ? (
            <div className="space-y-3">
              <div className="text-sm font-medium text-slate-700 dark:text-slate-300">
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
                        ? 'border-blue-600 dark:border-blue-500 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="text-sm font-semibold font-mono-num">{br} kbps</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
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
              {/* Compression presets */}
              <div className="space-y-2.5">
                <div className="text-sm font-medium text-slate-700 dark:text-slate-300">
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
                          ? 'border-blue-600 dark:border-blue-500 bg-blue-50/70 dark:bg-blue-950/40'
                          : 'border-slate-200 dark:border-slate-700/80 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <div
                        className={`text-sm font-semibold ${
                          compression === opt.value
                            ? 'text-blue-700 dark:text-blue-300'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {opt.label}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                        {opt.desc}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Resolution selector */}
              <div className="space-y-2.5">
                <div className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  {t.resolution}
                </div>
                <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80">
                  {RESOLUTION_OPTIONS.map((res) => (
                    <button
                      key={res}
                      type="button"
                      onClick={() => setResolution(res)}
                      className={`min-h-[40px] rounded-lg text-xs font-semibold font-mono-num transition-colors cursor-pointer whitespace-nowrap ${
                        resolution === res
                          ? 'bg-white dark:bg-[#131822] text-slate-900 dark:text-slate-100 shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {res === 'original' ? t.resOriginal : `${res}p`}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {/* Start CTA */}
          <button
            type="button"
            disabled={selectedFiles.length === 0}
            onClick={handleStart}
            className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 dark:disabled:bg-slate-800 dark:disabled:text-slate-500 text-white text-sm font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed"
          >
            {t.startConvertBg}
            {selectedFiles.length > 0 ? ` (${selectedFiles.length})` : ''}
          </button>

          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            {t.bgHint}
          </p>
        </div>
      </div>

      {/* Media Preview Modal */}
      {previewJob && previewJob.outputUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          onClick={() => setPreviewJob(null)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl bg-white dark:bg-[#131822] border border-slate-200 dark:border-slate-800 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                {previewJob.outputFileName}
              </div>
              <button
                type="button"
                onClick={() => setPreviewJob(null)}
                className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 bg-slate-950 flex items-center justify-center">
              {previewJob.outputFormat === 'mp3' ? (
                <div className="w-full py-10 px-4 text-center space-y-4">
                  <FileAudio className="w-12 h-12 text-blue-400 mx-auto" />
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

            <div className="px-5 py-3.5 flex items-center justify-end gap-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => previewJob.outputBlob && downloadBlob(previewJob.outputBlob, previewJob.outputFileName)}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-medium cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>{t.download}</span>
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
