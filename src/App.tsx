/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, {Component, lazy, Suspense, useCallback, useEffect, useRef, useState} from 'react';
import {useRegisterSW} from 'virtual:pwa-register/react';
import {
  Clock,
  Download,
  Film,
  Image as ImageIcon,
  Link2,
  Loader2,
  RefreshCw,
  Settings,
  WifiOff,
} from 'lucide-react';
import type {
  AppTab,
  AspectRatioOption,
  AudioBitrateOption,
  BgAudioMode,
  CompressionPreset,
  ConversionJob,
  CropFitMode,
  CustomPreset,
  EqPreset,
  HistoryRecord,
  LanguageCode,
  MergeTransitionType,
  OutputFormat,
  ResolutionOption,
  SelectedVideoItem,
  SpeedOption,
  StabilizationLevel,
  ThemePreference,
  VideoFilterId,
  VideoRotateOption,
  WatermarkConfig,
} from './types';
import {saveHistoryBlob} from './utils/historyStore';
import {translations} from './i18n';
import {useTheme} from './hooks/useTheme';
import {useOnlineStatus, usePWAInstall} from './hooks/usePWAInstall';
import {createHighlightFromVideo, mergeVideosToMp4, runMediaConversion} from './utils/converterEngine';
import {hasHistoryPin} from './utils/pinLock';
import {
  formatSaveResultToast,
  getNotificationStatus,
  getNotificationStatusAsync,
  playCompletionChime,
  requestNotificationPermission,
  saveFileToDevice,
  showCompletionNotification,
  stripExtension,
  type NotificationStatus,
} from './utils/mediaUtils';
import {VideoConverter} from './components/VideoConverter';
import {SettingsModal} from './components/SettingsModal';
import {NotificationHelpModal} from './components/NotificationHelpModal';
import {FAMILY_PHOTO_URL, FamilyPhotoModal} from './components/FamilyPhotoModal';

const LinkDownloader = lazy(() =>
  import('./components/LinkDownloader').then((m) => ({default: m.LinkDownloader})),
);
const PhotoEditor = lazy(() =>
  import('./components/PhotoEditor').then((m) => ({default: m.PhotoEditor})),
);
const HistoryView = lazy(() =>
  import('./components/HistoryView').then((m) => ({default: m.HistoryView})),
);
const UpdatesHub = lazy(() =>
  import('./components/UpdatesHub').then((m) => ({default: m.UpdatesHub})),
);

interface TabErrorBoundaryState {
  hasError: boolean;
}

class TabErrorBoundary extends Component<
  {children: React.ReactNode; resetKey: string; fallbackLabel: string},
  TabErrorBoundaryState
> {
  state: TabErrorBoundaryState = {hasError: false};

  static getDerivedStateFromError(): TabErrorBoundaryState {
    return {hasError: true};
  }

  componentDidUpdate(prevProps: {resetKey: string}) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({hasError: false});
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="cinema-card rounded-3xl p-8 text-center space-y-3">
          <p className="text-sm text-[#5A4733] dark:text-[#DDD4C4]">{this.props.fallbackLabel}</p>
          <button
            type="button"
            onClick={() => this.setState({hasError: false})}
            className="btn-cinema min-h-[40px] px-5 rounded-xl text-sm font-semibold cursor-pointer"
          >
            Muat Ulang
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function TabLoadingFallback() {
  return (
    <div className="cinema-card rounded-3xl p-12 flex items-center justify-center">
      <Loader2 className="w-6 h-6 animate-spin text-[#8E5F1E] dark:text-[#DFB365]" />
    </div>
  );
}

const LANG_STORAGE_KEY = 'klipfoto_lang';
const HISTORY_STORAGE_KEY = 'klipfoto_history';

function detectInitialLang(): LanguageCode {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    if (saved === 'id' || saved === 'en' || saved === 'ms' || saved === 'es') return saved;
  } catch {
    // ignore
  }
  const navLang = (navigator.language || 'id').toLowerCase();
  if (navLang.startsWith('ms')) return 'ms';
  if (navLang.startsWith('es')) return 'es';
  if (navLang.startsWith('en')) return 'en';
  return 'id';
}

function extractSharedHttpUrl(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const candidates = [params.get('url'), params.get('text'), params.get('title')].filter(
      (v): v is string => Boolean(v && v.trim()),
    );
    for (const raw of candidates) {
      const match = raw.match(/https?:\/\/[^\s<>"{}|\\^`]+/i);
      if (match?.[0]) {
        const parsed = new URL(match[0]);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          return parsed.toString();
        }
      }
    }
  } catch {
    // ignore malformed URL params
  }
  return null;
}

export default function App() {
  const [sharedUrl, setSharedUrl] = useState<string | null>(() => extractSharedHttpUrl());
  const [activeTab, setActiveTab] = useState<AppTab>(() =>
    extractSharedHttpUrl() ? 'downloader' : 'converter',
  );
  const [incomingConverterFile, setIncomingConverterFile] = useState<{
    file: File;
    token: number;
  } | null>(null);
  const [incomingPhotoFile, setIncomingPhotoFile] = useState<{
    file: File;
    token: number;
  } | null>(null);
  const [openBatchPhotoToken, setOpenBatchPhotoToken] = useState<number | null>(null);
  const [openCollagePhotoToken, setOpenCollagePhotoToken] = useState<number | null>(null);
  const [focusAudioToken, setFocusAudioToken] = useState<number | null>(null);
  const [lang, setLang] = useState<LanguageCode>(detectInitialLang);
  const {preference: themePref, setPreference: setThemePref} = useTheme();
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const isOnline = useOnlineStatus();

  useEffect(() => {
    if (sharedUrl && typeof window !== 'undefined' && window.location.search) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }, [sharedUrl]);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notifHelpOpen, setNotifHelpOpen] = useState(false);
  const [familyModalOpen, setFamilyModalOpen] = useState(false);
  const [pinConfigured, setPinConfigured] = useState<boolean>(() => hasHistoryPin());
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const unreadDoneRef = useRef(0);
  const baseTitleRef = useRef(typeof document !== 'undefined' ? document.title : 'KlipFoto');

  const [notificationStatus, setNotificationStatus] = useState<NotificationStatus>(
    getNotificationStatus,
  );

  // Persistent local processing history
  const [history, setHistory] = useState<HistoryRecord[]>(() => {
    try {
      const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
      if (raw) return JSON.parse(raw) as HistoryRecord[];
    } catch {
      // ignore
    }
    return [];
  });

  // Root-level background conversion queue (keeps running while switching tabs)
  const [jobs, setJobs] = useState<ConversionJob[]>([]);
  const jobsRef = useRef<ConversionJob[]>(jobs);
  useEffect(() => {
    jobsRef.current = jobs;
  }, [jobs]);
  useEffect(() => {
    return () => {
      jobsRef.current.forEach((j) => {
        if (j.outputUrl) URL.revokeObjectURL(j.outputUrl);
      });
    };
  }, []);
  const queueFilesRef = useRef<Map<string, File>>(new Map());
  const queueSubtitlesRef = useRef<Map<string, File>>(new Map());
  const queueBgAudioRef = useRef<Map<string, File>>(new Map());
  const queueMergeFilesRef = useRef<Map<string, File[]>>(new Map());
  const queueOutputBasesRef = useRef<Map<string, string>>(new Map());
  const sourceFilesByJobRef = useRef<Map<string, File>>(new Map());
  const processingRef = useRef(false);
  const langRef = useRef<LanguageCode>(lang);
  useEffect(() => {
    langRef.current = lang;
  }, [lang]);

  const t = translations[lang];

  // Service Worker Auto-Update Registration
  const swRegRef = useRef<ServiceWorkerRegistration | undefined>(undefined);
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_swUrl, registration) {
      swRegRef.current = registration;
      // Check periodically for silent background updates
      if (registration) {
        setInterval(() => {
          registration.update().catch(() => {});
        }, 60 * 60 * 1000);
      }
    },
  });

  const handleCheckUpdate = useCallback(async () => {
    if (swRegRef.current) {
      await swRegRef.current.update().catch(() => {});
    } else if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      await reg?.update().catch(() => {});
    }
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3600);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(LANG_STORAGE_KEY, lang);
      document.documentElement.lang = lang;
    } catch {
      // ignore
    }
  }, [lang]);

  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history.slice(0, 60)));
    } catch {
      // ignore
    }
  }, [history]);

  const recordHistory = useCallback((item: HistoryRecord, blob?: Blob) => {
    setHistory((prev) => [item, ...prev.slice(0, 59)]);
    if (blob && blob.size > 0) {
      saveHistoryBlob(item.id, blob)
        .then((saved) => {
          if (!saved) return;
          setHistory((prev) =>
            prev.map((rec) =>
              rec.id === item.id
                ? {...rec, hasBlob: true, mimeType: blob.type || rec.mimeType}
                : rec,
            ),
          );
        })
        .catch(() => {});
    }
  }, []);

  const handleSendToConverter = useCallback((file: File) => {
    setIncomingConverterFile({file, token: Date.now()});
    setActiveTab('converter');
  }, []);

  const handleSendFrameToPhoto = useCallback((file: File) => {
    setIncomingPhotoFile({file, token: Date.now()});
    setActiveTab('photo');
  }, []);

  // Sync notification permission automatically (supports both native Android Capacitor & Web browsers)
  useEffect(() => {
    let cancelled = false;
    const syncPermission = async () => {
      const next = await getNotificationStatusAsync();
      if (cancelled) return;
      setNotificationStatus((prev) => {
        if (prev !== 'granted' && next === 'granted') {
          setNotifHelpOpen(false);
          showToast(translations[langRef.current].notifHelpNowActive);
        }
        return next;
      });
    };

    syncPermission().catch(() => {});

    const handleVisibility = () => {
      if (!document.hidden) {
        unreadDoneRef.current = 0;
        document.title = baseTitleRef.current;
        syncPermission().catch(() => {});
      }
    };

    const handleFocus = () => {
      unreadDoneRef.current = 0;
      document.title = baseTitleRef.current;
      syncPermission().catch(() => {});
    };

    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);

    let permStatus: PermissionStatus | null = null;
    const onPermChange = () => {
      syncPermission().catch(() => {});
    };
    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions
        .query({name: 'notifications' as PermissionName})
        .then((status) => {
          if (cancelled) return;
          permStatus = status;
          permStatus.addEventListener('change', onPermChange);
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
      permStatus?.removeEventListener('change', onPermChange);
    };
  }, [showToast]);

  const handleEnableNotifications = useCallback(async () => {
    const current = await getNotificationStatusAsync();
    if (current === 'granted') {
      setNotificationStatus('granted');
      const activeT = translations[langRef.current];
      const sent = await showCompletionNotification(activeT.notifTestTitle, activeT.notifTestBody);
      showToast(sent ? activeT.notifEnabledToast : activeT.notifInAppFallbackBadge);
      return;
    }
    if (current === 'denied' || current === 'iframe_blocked') {
      setNotificationStatus(current);
      setSettingsOpen(false);
      setNotifHelpOpen(true);
      return;
    }
    if (current === 'unsupported') {
      setNotificationStatus('unsupported');
      return;
    }

    const status = await requestNotificationPermission();
    setNotificationStatus(status);
    const activeT = translations[langRef.current];
    if (status === 'granted') {
      showToast(activeT.notifEnabledToast);
      await showCompletionNotification(activeT.notifTestTitle, activeT.notifTestBody);
    } else if (status === 'denied' || status === 'iframe_blocked') {
      setSettingsOpen(false);
      setNotifHelpOpen(true);
    }
  }, [showToast]);

  const handleRecheckNotifications = useCallback(async () => {
    const status = await getNotificationStatusAsync();
    setNotificationStatus(status);
    const activeT = translations[langRef.current];
    if (status === 'granted') {
      setNotifHelpOpen(false);
      showToast(activeT.notifHelpNowActive);
      showCompletionNotification(activeT.notifTestTitle, activeT.notifTestBody).catch(() => {});
    } else {
      showToast(activeT.notifHelpStillBlocked);
    }
  }, [showToast]);

  // Process queued conversions sequentially in the background with optional Wake Lock
  const processQueue = useCallback(async () => {
    if (processingRef.current) return;
    processingRef.current = true;

    let wakeLock: {release?: () => Promise<void>} | null = null;
    try {
      if ('wakeLock' in navigator) {
        wakeLock = await (navigator as unknown as {
          wakeLock: {request: (t: string) => Promise<{release: () => Promise<void>}>};
        }).wakeLock
          .request('screen')
          .catch(() => null);
      }

      while (true) {
        let nextJob: ConversionJob | undefined;
        await new Promise<void>((resolve) => {
          setJobs((current) => {
            nextJob = current.find((j) => j.status === 'queued');
            resolve();
            return current;
          });
        });

        if (!nextJob) break;
        const jobId = nextJob.id;
        const mergeFiles = queueMergeFilesRef.current.get(jobId);
        const file = queueFilesRef.current.get(jobId);
        const subtitleFile = queueSubtitlesRef.current.get(jobId);
        const bgAudioFile = queueBgAudioRef.current.get(jobId);
        const outputBaseName = queueOutputBasesRef.current.get(jobId);
        if (!mergeFiles && !file) {
          setJobs((current) =>
            current.map((j) =>
              j.id === jobId ? {...j, status: 'error', errorMessage: 'Missing source file'} : j,
            ),
          );
          continue;
        }

        try {
          let lastPct = -1;
          let lastUpdateTs = 0;
          const onStatus = (status: 'loading_engine' | 'converting') => {
            setJobs((current) =>
              current.map((j) => (j.id === jobId ? {...j, status} : j)),
            );
          };
          const onProgress = (progress: number) => {
            const now = Date.now();
            const rounded = Math.round(progress);
            if (rounded === lastPct) return;
            if (rounded < 100 && now - lastUpdateTs < 120) return;
            lastPct = rounded;
            lastUpdateTs = now;
            setJobs((current) =>
              current.map((j) => (j.id === jobId ? {...j, progress: rounded} : j)),
            );
          };

          const result = nextJob.isHighlightJob && nextJob.highlightSegments && file
            ? await createHighlightFromVideo(file, nextJob.highlightSegments, {
                resolution: nextJob.resolution,
                compression: nextJob.compression,
                muteAudio: nextJob.muteAudio,
                onStatus,
                onProgress,
              })
            : mergeFiles
            ? await mergeVideosToMp4(mergeFiles, {
                resolution: nextJob.resolution,
                compression: nextJob.compression,
                muteAudio: nextJob.muteAudio,
                transition: nextJob.mergeTransition,
                transitionDuration: nextJob.mergeTransitionDuration,
                onStatus,
                onProgress,
              })
            : await runMediaConversion({
                file: file!,
                outputBaseName,
                outputFormat: nextJob.outputFormat,
                compression: nextJob.compression,
                resolution: nextJob.resolution,
                audioBitrate: nextJob.audioBitrate,
                muteAudio: nextJob.muteAudio,
                aspectRatio: nextJob.aspectRatio,
                cropMode: nextJob.cropMode,
                cropOffsetX: nextJob.cropOffsetX,
                cropOffsetY: nextJob.cropOffsetY,
                trimStart: nextJob.trimStart,
                trimEnd: nextJob.trimEnd,
                speed: nextJob.speed,
                stabilization: nextJob.stabilization,
                noiseReduce: nextJob.noiseReduce,
                normalizeAudio: nextJob.normalizeAudio,
                eqPreset: nextJob.eqPreset,
                rotate: nextJob.rotate,
                flipH: nextJob.flipH,
                reverse: nextJob.reverse,
                videoFilter: nextJob.videoFilter,
                videoBrightness: nextJob.videoBrightness,
                videoContrast: nextJob.videoContrast,
                videoSaturation: nextJob.videoSaturation,
                videoFadeInSec: nextJob.videoFadeInSec,
                videoFadeOutSec: nextJob.videoFadeOutSec,
                autoCutSilence: nextJob.autoCutSilence,
                watermark: nextJob.watermark,
                subtitleFile,
                bgAudioFile,
                bgAudioMode: nextJob.bgAudioMode,
                originalVolume: nextJob.originalVolume,
                bgAudioVolume: nextJob.bgAudioVolume,
                fadeInSec: nextJob.fadeInSec,
                fadeOutSec: nextJob.fadeOutSec,
                srcWidth: nextJob.srcWidth,
                srcHeight: nextJob.srcHeight,
                onStatus,
                onProgress,
              });

          const outputUrl = URL.createObjectURL(result.blob);
          setJobs((current) =>
            current.map((j) =>
              j.id === jobId
                ? {
                    ...j,
                    status: 'completed',
                    progress: 100,
                    outputFormat: result.actualFormat,
                    outputFileName: result.outputFileName,
                    outputBlob: result.blob,
                    outputUrl,
                    outputSize: result.blob.size,
                    engineUsed: result.engineUsed,
                    completedAt: Date.now(),
                  }
                : j,
            ),
          );

          const origName = mergeFiles
            ? `${mergeFiles.length} video`
            : file?.name || nextJob.fileName;
          const origSize = mergeFiles
            ? mergeFiles.reduce((sum, f) => sum + f.size, 0)
            : file?.size || nextJob.sourceSize;

          recordHistory(
            {
              id: jobId,
              kind: result.actualFormat === 'mp3' ? 'audio' : result.actualFormat === 'gif' ? 'photo' : 'video',
              originalName: origName,
              outputName: result.outputFileName,
              format: result.actualFormat.toUpperCase(),
              originalSize: origSize,
              outputSize: result.blob.size,
              timestamp: Date.now(),
            },
            result.blob,
          );

          // Send OS/Android notification bar alert when conversion finishes, with in-app/chime/title fallback
          const activeT = translations[langRef.current];
          const body = activeT.notifDoneBody.replace('{name}', result.outputFileName);
          const delivered = await showCompletionNotification(activeT.notifDoneTitle, body);
          if (!delivered) {
            playCompletionChime();
          }
          if (document.hidden) {
            unreadDoneRef.current += 1;
            document.title = activeT.notifTitleDone.replace('{count}', String(unreadDoneRef.current));
          }
          showToast(body);
        } catch (err) {
          setJobs((current) =>
            current.map((j) =>
              j.id === jobId
                ? {
                    ...j,
                    status: 'error',
                    errorMessage: err instanceof Error ? err.message : 'Conversion failed',
                  }
                : j,
            ),
          );
        } finally {
          queueFilesRef.current.delete(jobId);
          queueSubtitlesRef.current.delete(jobId);
          queueBgAudioRef.current.delete(jobId);
          queueMergeFilesRef.current.delete(jobId);
          queueOutputBasesRef.current.delete(jobId);
        }
      }
    } finally {
      await wakeLock?.release?.().catch(() => {});
      processingRef.current = false;
    }
  }, [recordHistory, showToast]);

  const handleEnqueueFiles = useCallback(
    (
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
    ) => {
      const newJobs: ConversionJob[] = items.map((item, idx) => {
        const id = `job_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
        queueFilesRef.current.set(id, item.file);
        sourceFilesByJobRef.current.set(id, item.file);
        if (options.subtitleFile) {
          queueSubtitlesRef.current.set(id, options.subtitleFile);
        }
        if (options.bgAudioFile) {
          queueBgAudioRef.current.set(id, options.bgAudioFile);
        }
        const customBase = options.outputBaseNames?.[item.id];
        if (customBase) {
          queueOutputBasesRef.current.set(id, customBase);
        }
        return {
          id,
          fileName: item.file.name,
          sourceSize: item.file.size,
          sourceType: item.file.type,
          outputFormat: options.outputFormat,
          outputFileName: `${customBase || stripExtension(item.file.name)}.${options.outputFormat}`,
          compression: options.compression,
          resolution: options.resolution,
          audioBitrate: options.audioBitrate,
          muteAudio: options.muteAudio,
          aspectRatio: options.aspectRatio,
          cropMode: options.cropMode,
          cropOffsetX: item.cropOffsetX ?? options.cropOffsetX,
          cropOffsetY: item.cropOffsetY ?? options.cropOffsetY,
          trimStart: item.trimStart,
          trimEnd: item.trimEnd,
          speed: options.speed,
          stabilization: options.stabilization,
          noiseReduce: options.noiseReduce,
          normalizeAudio: options.normalizeAudio,
          eqPreset: options.eqPreset,
          rotate: options.rotate,
          flipH: options.flipH,
          reverse: options.reverse,
          videoFilter: options.videoFilter,
          videoBrightness: options.videoBrightness,
          videoContrast: options.videoContrast,
          videoSaturation: options.videoSaturation,
          videoFadeInSec: options.videoFadeInSec,
          videoFadeOutSec: options.videoFadeOutSec,
          autoCutSilence: options.autoCutSilence,
          watermark: options.watermark,
          subtitleFileName: options.subtitleFile?.name,
          bgAudioFileName: options.bgAudioFile?.name,
          bgAudioMode: options.bgAudioMode,
          originalVolume: options.originalVolume,
          bgAudioVolume: options.bgAudioVolume,
          fadeInSec: options.fadeInSec,
          fadeOutSec: options.fadeOutSec,
          srcWidth: item.width,
          srcHeight: item.height,
          status: 'queued',
          progress: 0,
          createdAt: Date.now(),
        };
      });

      setJobs((prev) => [...newJobs, ...prev]);
      setTimeout(() => {
        processQueue().catch(() => {});
      }, 0);
    },
    [processQueue],
  );

  const handleMergeVideos = useCallback(
    (
      files: File[],
      options: {
        resolution: ResolutionOption;
        compression: CompressionPreset;
        muteAudio?: boolean;
        transition?: MergeTransitionType;
        transitionDuration?: number;
      },
    ) => {
      if (files.length < 2) return;
      const id = `merge_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      queueMergeFilesRef.current.set(id, files);
      const firstBase = stripExtension(files[0].name).slice(0, 24);
      const job: ConversionJob = {
        id,
        fileName: `${files[0].name} + ${files.length - 1}`,
        sourceSize: files.reduce((sum, f) => sum + f.size, 0),
        sourceType: 'video/mp4',
        outputFormat: 'mp4',
        outputFileName: `${firstBase}-gabungan-${files.length}.mp4`,
        compression: options.compression,
        resolution: options.resolution,
        audioBitrate: '192',
        muteAudio: options.muteAudio,
        isMergeJob: true,
        mergeCount: files.length,
        mergeTransition: options.transition,
        mergeTransitionDuration: options.transitionDuration,
        status: 'queued',
        progress: 0,
        createdAt: Date.now(),
      };
      setJobs((prev) => [job, ...prev]);
      setTimeout(() => {
        processQueue().catch(() => {});
      }, 0);
    },
    [processQueue],
  );

  const handleHighlightSegments = useCallback(
    (
      file: File,
      segments: Array<{start: number; end: number}>,
      options: {resolution: ResolutionOption; compression: CompressionPreset; muteAudio?: boolean},
    ) => {
      if (segments.length < 2) return;
      const id = `hl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      queueFilesRef.current.set(id, file);
      sourceFilesByJobRef.current.set(id, file);
      const base = stripExtension(file.name).slice(0, 24);
      const job: ConversionJob = {
        id,
        fileName: `${file.name} (${segments.length})`,
        sourceSize: file.size,
        sourceType: file.type,
        outputFormat: 'mp4',
        outputFileName: `${base}-highlight-${segments.length}.mp4`,
        compression: options.compression,
        resolution: options.resolution,
        audioBitrate: '192',
        muteAudio: options.muteAudio,
        isHighlightJob: true,
        highlightSegments: segments,
        status: 'queued',
        progress: 0,
        createdAt: Date.now(),
      };
      setJobs((prev) => [job, ...prev]);
      setTimeout(() => {
        processQueue().catch(() => {});
      }, 0);
    },
    [processQueue],
  );

  const handleGetSourceFile = useCallback((jobId: string) => {
    return sourceFilesByJobRef.current.get(jobId);
  }, []);

  const handleQuickNavigate = useCallback(
    (intent: 'downloader' | 'batch_photo' | 'audio_playlist' | 'collage') => {
      if (intent === 'downloader') {
        setActiveTab('downloader');
      } else if (intent === 'batch_photo') {
        setOpenBatchPhotoToken(Date.now());
        setActiveTab('photo');
      } else if (intent === 'collage') {
        setOpenCollagePhotoToken(Date.now());
        setActiveTab('photo');
      } else if (intent === 'audio_playlist') {
        setFocusAudioToken(Date.now());
        setActiveTab('history');
      }
    },
    [],
  );

  const handleExportBackup = useCallback(() => {
    let customPresets: CustomPreset[] = [];
    try {
      const raw = localStorage.getItem('klipfoto_custom_presets');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) customPresets = parsed.slice(0, 20);
      }
    } catch {
      // ignore
    }
    const payload = {
      app: 'KlipFoto',
      version: 1,
      exportedAt: new Date().toISOString(),
      lang,
      theme: themePref,
      customPresets,
      history: history.slice(0, 60).map((h) => ({
        id: h.id,
        kind: h.kind,
        originalName: h.originalName,
        outputName: h.outputName,
        format: h.format,
        originalSize: h.originalSize,
        outputSize: h.outputSize,
        dimensions: h.dimensions,
        timestamp: h.timestamp,
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {type: 'application/json'});
    const dateTag = new Date().toISOString().slice(0, 10);
    const activeT = translations[langRef.current];
    const backupName = `klipfoto-backup-${dateTag}.json`;
    saveFileToDevice(blob, backupName)
      .then((res) => {
        const msg = formatSaveResultToast(res, activeT, backupName, activeT.backupExportedToast);
        if (msg) showToast(msg);
      })
      .catch(() => {
        showToast(activeT.saveFailedToast);
      });
  }, [history, lang, themePref, showToast]);

  const handleImportBackup = useCallback(
    async (file: File) => {
      const activeT = translations[langRef.current];
      if (file.size > 2 * 1024 * 1024) {
        showToast(activeT.backupInvalidToast);
        return;
      }
      try {
        const parsed = JSON.parse(await file.text()) as Record<string, unknown>;
        if (!parsed || typeof parsed !== 'object' || parsed.app !== 'KlipFoto') {
          showToast(activeT.backupInvalidToast);
          return;
        }
        const rawLang = parsed.lang;
        if (rawLang === 'id' || rawLang === 'en' || rawLang === 'ms' || rawLang === 'es') {
          setLang(rawLang);
        }
        const rawTheme = parsed.theme;
        if (rawTheme === 'auto' || rawTheme === 'light' || rawTheme === 'dark') {
          setThemePref(rawTheme as ThemePreference);
        }
        if (Array.isArray(parsed.customPresets)) {
          const validPresets = parsed.customPresets
            .filter(
              (p): p is CustomPreset =>
                Boolean(p) &&
                typeof p === 'object' &&
                typeof (p as CustomPreset).id === 'string' &&
                typeof (p as CustomPreset).name === 'string' &&
                typeof (p as CustomPreset).outputFormat === 'string',
            )
            .slice(0, 12);
          localStorage.setItem('klipfoto_custom_presets', JSON.stringify(validPresets));
        }
        if (Array.isArray(parsed.history)) {
          const validHistory = parsed.history
            .filter(
              (h): h is HistoryRecord =>
                Boolean(h) &&
                typeof h === 'object' &&
                typeof (h as HistoryRecord).id === 'string' &&
                ((h as HistoryRecord).kind === 'video' ||
                  (h as HistoryRecord).kind === 'audio' ||
                  (h as HistoryRecord).kind === 'photo') &&
                typeof (h as HistoryRecord).outputName === 'string' &&
                typeof (h as HistoryRecord).outputSize === 'number',
            )
            .slice(0, 60)
            .map((h) => ({...h, hasBlob: false}));
          setHistory(validHistory);
        }
        showToast(activeT.backupImportedToast);
      } catch {
        showToast(activeT.backupInvalidToast);
      }
    },
    [setThemePref, showToast],
  );

  const handleClearCompleted = useCallback(() => {
    setJobs((prev) => {
      prev.forEach((j) => {
        if (j.status === 'completed' || j.status === 'error') {
          if (j.outputUrl) URL.revokeObjectURL(j.outputUrl);
          sourceFilesByJobRef.current.delete(j.id);
        }
      });
      return prev.filter((j) => j.status !== 'completed' && j.status !== 'error');
    });
  }, []);

  const handleRemoveJob = useCallback((id: string) => {
    queueFilesRef.current.delete(id);
    queueSubtitlesRef.current.delete(id);
    queueBgAudioRef.current.delete(id);
    queueMergeFilesRef.current.delete(id);
    queueOutputBasesRef.current.delete(id);
    sourceFilesByJobRef.current.delete(id);
    setJobs((prev) => {
      const found = prev.find((j) => j.id === id);
      if (found?.outputUrl) URL.revokeObjectURL(found.outputUrl);
      return prev.filter((j) => j.id !== id);
    });
  }, []);

  const activeJobsCount = jobs.filter(
    (j) => j.status === 'queued' || j.status === 'loading_engine' || j.status === 'converting',
  ).length;

  const navItems: {
    id: AppTab;
    label: string;
    mobileLabel: string;
    icon: React.ComponentType<{className?: string}>;
  }[] = [
    {id: 'converter', label: t.navConverter, mobileLabel: t.mobileNavVideo, icon: Film},
    {id: 'downloader', label: t.navDownloader, mobileLabel: t.mobileNavDownload, icon: Link2},
    {id: 'photo', label: t.navPhoto, mobileLabel: t.mobileNavPhoto, icon: ImageIcon},
    {id: 'history', label: t.navHistory, mobileLabel: t.mobileNavHistory, icon: Clock},
    {id: 'updates', label: t.navUpdates, mobileLabel: t.mobileNavUpdates, icon: RefreshCw},
  ];

  return (
    <div className="min-h-screen flex flex-col cinema-backdrop text-[#1E1610] dark:text-[#F6F0E4] transition-colors duration-300">
      {/* Top Bar Contract: Zone 1 Brand — Zone 2 Nav links — Zone 3 Family Photo + Settings */}
      <header className="sticky top-0 z-30 pt-safe bg-[#FFFDF9]/86 dark:bg-[#080C15]/86 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto h-14 md:h-16 px-4 sm:px-6 flex items-center justify-between gap-8">
          {/* Zone 1: Brand mark + Playfair Display wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('converter')}
            className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer transition-opacity hover:opacity-85"
          >
            <img
              src="/pwa-192x192.png"
              alt=""
              className="w-7 h-7 rounded-lg ring-1 ring-[#C99646]/40 shadow-sm shrink-0"
            />
            <span className="font-display text-xl font-bold tracking-tight text-[#1E1610] dark:text-[#FAF4E8]">
              {t.appName}
            </span>
          </button>

          {/* Zone 2: 5 clean single-line text nav links (Desktop) */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative py-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'text-[#7F5318] dark:text-[#E5BC70] font-semibold'
                      : 'text-[#685847] dark:text-[#A89F8F] hover:text-[#1E1610] dark:hover:text-[#FAF4E8]'
                  }`}
                >
                  {item.label}
                  {item.id === 'converter' && activeJobsCount > 0 ? ` (${activeJobsCount})` : ''}
                  <span
                    className={`pointer-events-none absolute left-0 right-0 -bottom-[1px] h-[2px] rounded-full bg-gradient-to-r from-[#9B6B25] via-[#DFB365] to-[#9B6B25] transition-all duration-300 ${
                      active ? 'opacity-100 scale-x-100' : 'opacity-0 scale-x-50'
                    }`}
                  />
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Permanent Family Photo Icon + Settings */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setFamilyModalOpen(true)}
              aria-label={t.familyIconLabel}
              title={t.familyIconLabel}
              className="w-[38px] h-[38px] rounded-full overflow-hidden ring-2 ring-[#C99646]/65 dark:ring-[#DFB365]/55 hover:ring-[#8E5F1E] dark:hover:ring-[#F3D18E] hover:scale-105 active:scale-95 transition-all duration-200 shadow-md shrink-0 cursor-pointer"
            >
              <img
                src={FAMILY_PHOTO_URL}
                alt={t.familyDefaultTitle}
                className="w-full h-full object-cover"
              />
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label={t.settingsTitle}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9]/90 dark:bg-white/[0.04] text-[#4A3825] dark:text-[#EDE4D3] text-xs sm:text-sm font-medium hover:bg-[#F5EFE3] dark:hover:bg-white/[0.08] active:scale-[0.97] transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Settings className="w-4 h-4" />
              <span className="hidden sm:inline">{t.settingsTitle}</span>
            </button>
          </div>
        </div>
        <div className="batik-rule w-full" />
      </header>

      {/* Subtle in-app install bar when browser offers PWA installation */}
      {isInstallable && !isInstalled && activeTab !== 'updates' && (
        <div className="bg-[#EFE7D8]/90 dark:bg-[#171E30]/75 border-b border-[#C99646]/25 px-4 py-2 backdrop-blur-md">
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-3 text-xs sm:text-sm">
            <span className="text-[#4A3519] dark:text-[#F0DFBE] font-medium truncate">
              {t.pwaInstallTitle}
            </span>
            <button
              type="button"
              onClick={install}
              className="btn-cinema inline-flex items-center gap-1.5 min-h-[34px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t.installApp}</span>
            </button>
          </div>
        </div>
      )}

      {/* Auto-update banner when a new Service Worker version is ready */}
      {needRefresh && (
        <div className="btn-cinema px-4 py-2.5">
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-3 text-xs sm:text-sm">
            <span className="font-medium truncate">{t.updateStatusAvailable}</span>
            <button
              type="button"
              onClick={() => updateServiceWorker(true)}
              className="min-h-[32px] px-3.5 rounded-lg bg-[#FFFDF9] text-[#7F5318] font-semibold whitespace-nowrap shrink-0 cursor-pointer hover:bg-[#F7EFE2] active:scale-95 transition-all"
            >
              {t.applyUpdateBtn}
            </button>
          </div>
        </div>
      )}

      {/* Background progress strip when user switches away from Converter */}
      {activeJobsCount > 0 && activeTab !== 'converter' && (
        <button
          type="button"
          onClick={() => setActiveTab('converter')}
          className="w-full bg-[#1F1710]/95 dark:bg-[#172033]/95 border-b border-[#C99646]/25 text-[#FAF3E6] px-4 py-2 text-xs font-medium flex items-center justify-center gap-2 cursor-pointer hover:opacity-90 transition-opacity"
        >
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E5BC70]" />
          <span>{t.processingCount.replace('{count}', String(activeJobsCount))}</span>
        </button>
      )}

      {/* Main Content Area with smooth entrance per tab */}
      <main
        key={activeTab}
        className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 pt-6 pb-24 md:py-9 animate-page-enter"
      >
        <TabErrorBoundary resetKey={activeTab} fallbackLabel={t.dlErrorNetwork}>
          <Suspense fallback={<TabLoadingFallback />}>
            {activeTab === 'converter' && (
              <VideoConverter
                t={t}
                jobs={jobs}
                notificationStatus={notificationStatus}
                incomingFile={incomingConverterFile}
                onConsumeIncomingFile={() => setIncomingConverterFile(null)}
                onSendFrameToPhoto={handleSendFrameToPhoto}
                onGetSourceFile={handleGetSourceFile}
                onQuickNavigate={handleQuickNavigate}
                onEnableNotifications={handleEnableNotifications}
                onEnqueueFiles={handleEnqueueFiles}
                onMergeVideos={handleMergeVideos}
                onHighlightSegments={handleHighlightSegments}
                onRecordHistory={recordHistory}
                onClearCompleted={handleClearCompleted}
                onRemoveJob={handleRemoveJob}
                onToast={showToast}
              />
            )}

            {activeTab === 'downloader' && (
              <LinkDownloader
                t={t}
                lang={lang}
                initialUrl={sharedUrl}
                onConsumeInitialUrl={() => setSharedUrl(null)}
                onRecordHistory={recordHistory}
                onSendToConverter={handleSendToConverter}
                onSendFrameToPhoto={handleSendFrameToPhoto}
                onToast={showToast}
              />
            )}

            {activeTab === 'photo' && (
              <PhotoEditor
                t={t}
                incomingFile={incomingPhotoFile}
                onConsumeIncomingFile={() => setIncomingPhotoFile(null)}
                openBatchToken={openBatchPhotoToken}
                onConsumeOpenBatch={() => setOpenBatchPhotoToken(null)}
                openCollageToken={openCollagePhotoToken}
                onConsumeOpenCollage={() => setOpenCollagePhotoToken(null)}
                onRecordHistory={recordHistory}
                onToast={showToast}
              />
            )}

            {activeTab === 'history' && (
              <HistoryView
                t={t}
                lang={lang}
                records={history}
                pinConfigured={pinConfigured}
                focusAudioToken={focusAudioToken}
                onConsumeFocusAudio={() => setFocusAudioToken(null)}
                onClearAll={() => setHistory([])}
                onRemoveItem={(id) => setHistory((prev) => prev.filter((item) => item.id !== id))}
                onNavigate={setActiveTab}
                onToast={showToast}
              />
            )}

            {activeTab === 'updates' && (
              <UpdatesHub
                t={t}
                isInstallable={isInstallable}
                isInstalled={isInstalled}
                isIOS={isIOS}
                onInstallApp={install}
                needRefresh={needRefresh}
                onApplyUpdate={() => updateServiceWorker(true)}
                onCheckUpdate={handleCheckUpdate}
                onToast={showToast}
              />
            )}
          </Suspense>
        </TabErrorBoundary>
      </main>

      {/* Mobile Fixed Bottom Tab Bar (Thumb-zone glass navigation) */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#FFFDF9]/90 dark:bg-[#080C15]/90 backdrop-blur-xl border-t border-[#8A6028]/15 dark:border-[#DFB365]/15 pb-safe">
        <div className="grid grid-cols-5 h-16 items-center">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative flex flex-col items-center justify-center min-h-[48px] transition-all active:scale-95 cursor-pointer ${
                  active
                    ? 'text-[#8E5F1E] dark:text-[#E5BC70]'
                    : 'text-[#7A6957] dark:text-[#9E9586]'
                }`}
              >
                <span
                  className={`absolute top-0 w-8 h-[2.5px] rounded-full bg-gradient-to-r from-[#9B6B25] via-[#DFB365] to-[#9B6B25] transition-all duration-300 ${
                    active ? 'opacity-100 scale-x-100' : 'opacity-0 scale-x-0'
                  }`}
                />
                <Icon className="w-[21px] h-[21px]" />
                <span className="text-[11px] font-medium mt-1 leading-none">
                  {item.mobileLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Offline Banner */}
      {!isOnline && (
        <div className="fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))] md:bottom-5 left-4 z-50 flex items-center gap-2 rounded-xl bg-amber-700/95 backdrop-blur-md text-amber-50 px-3.5 py-2 text-xs font-medium shadow-xl animate-toast-in">
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>{t.offlineNotice}</span>
        </div>
      )}

      {/* Transient Toast (tap to dismiss) */}
      {toast && (
        <button
          type="button"
          onClick={() => setToast(null)}
          className="fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))] md:bottom-6 right-4 left-4 sm:left-auto z-50 max-w-sm text-left rounded-2xl bg-[#1F1710]/95 dark:bg-[#F7F1E4]/95 backdrop-blur-md text-[#FAF3E6] dark:text-[#1A130B] border border-[#C99646]/35 px-4 py-2.5 text-xs sm:text-sm font-medium shadow-2xl animate-toast-in cursor-pointer"
        >
          {toast}
        </button>
      )}

      {/* Settings Modal */}
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        t={t}
        themePref={themePref}
        onChangeTheme={setThemePref}
        lang={lang}
        onChangeLang={setLang}
        notificationStatus={notificationStatus}
        onEnableNotifications={handleEnableNotifications}
        onExportBackup={handleExportBackup}
        onImportBackup={handleImportBackup}
        pinConfigured={pinConfigured}
        onPinChanged={(enabled) => setPinConfigured(enabled)}
        onToast={showToast}
      />

      {/* Notification Permission Recovery Modal */}
      <NotificationHelpModal
        open={notifHelpOpen}
        onClose={() => setNotifHelpOpen(false)}
        t={t}
        status={notificationStatus}
        onRecheck={handleRecheckNotifications}
      />

      {/* Family Photo Enlarged Modal */}
      <FamilyPhotoModal
        open={familyModalOpen}
        onClose={() => setFamilyModalOpen(false)}
        t={t}
      />
    </div>
  );
}
