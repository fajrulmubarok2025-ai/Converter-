/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {useCallback, useEffect, useRef, useState} from 'react';
import {useRegisterSW} from 'virtual:pwa-register/react';
import {
  Clock,
  Download,
  Film,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Settings,
  WifiOff,
} from 'lucide-react';
import type {
  AppTab,
  AspectRatioOption,
  AudioBitrateOption,
  CompressionPreset,
  ConversionJob,
  CropFitMode,
  HistoryRecord,
  LanguageCode,
  OutputFormat,
  ResolutionOption,
  SelectedVideoItem,
  SpeedOption,
} from './types';
import {translations} from './i18n';
import {useTheme} from './hooks/useTheme';
import {useOnlineStatus, usePWAInstall} from './hooks/usePWAInstall';
import {runMediaConversion} from './utils/converterEngine';
import {
  getNotificationStatus,
  getNotificationStatusAsync,
  playCompletionChime,
  requestNotificationPermission,
  showCompletionNotification,
  stripExtension,
  type NotificationStatus,
} from './utils/mediaUtils';
import {VideoConverter} from './components/VideoConverter';
import {PhotoEditor} from './components/PhotoEditor';
import {HistoryView} from './components/HistoryView';
import {UpdatesHub} from './components/UpdatesHub';
import {SettingsModal} from './components/SettingsModal';
import {NotificationHelpModal} from './components/NotificationHelpModal';
import {FAMILY_PHOTO_URL, FamilyPhotoModal} from './components/FamilyPhotoModal';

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

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('converter');
  const [lang, setLang] = useState<LanguageCode>(detectInitialLang);
  const {preference: themePref, setPreference: setThemePref} = useTheme();
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const isOnline = useOnlineStatus();

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notifHelpOpen, setNotifHelpOpen] = useState(false);
  const [familyModalOpen, setFamilyModalOpen] = useState(false);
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

  const recordHistory = useCallback((item: HistoryRecord) => {
    setHistory((prev) => [item, ...prev.slice(0, 59)]);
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
        const file = queueFilesRef.current.get(jobId);
        if (!file) {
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
          const result = await runMediaConversion({
            file,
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
            srcWidth: nextJob.srcWidth,
            srcHeight: nextJob.srcHeight,
            onStatus: (status) => {
              setJobs((current) =>
                current.map((j) => (j.id === jobId ? {...j, status} : j)),
              );
            },
            onProgress: (progress) => {
              const now = Date.now();
              const rounded = Math.round(progress);
              if (rounded === lastPct) return;
              if (rounded < 100 && now - lastUpdateTs < 120) return;
              lastPct = rounded;
              lastUpdateTs = now;
              setJobs((current) =>
                current.map((j) => (j.id === jobId ? {...j, progress: rounded} : j)),
              );
            },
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

          recordHistory({
            id: jobId,
            kind: result.actualFormat === 'mp3' ? 'audio' : 'video',
            originalName: file.name,
            outputName: result.outputFileName,
            format: result.actualFormat.toUpperCase(),
            originalSize: file.size,
            outputSize: result.blob.size,
            timestamp: Date.now(),
          });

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
      },
    ) => {
      const newJobs: ConversionJob[] = items.map((item, idx) => {
        const id = `job_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
        queueFilesRef.current.set(id, item.file);
        return {
          id,
          fileName: item.file.name,
          sourceSize: item.file.size,
          sourceType: item.file.type,
          outputFormat: options.outputFormat,
          outputFileName: `${stripExtension(item.file.name)}.${options.outputFormat}`,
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

  const handleClearCompleted = useCallback(() => {
    setJobs((prev) => {
      prev.forEach((j) => {
        if ((j.status === 'completed' || j.status === 'error') && j.outputUrl) {
          URL.revokeObjectURL(j.outputUrl);
        }
      });
      return prev.filter((j) => j.status !== 'completed' && j.status !== 'error');
    });
  }, []);

  const handleRemoveJob = useCallback((id: string) => {
    queueFilesRef.current.delete(id);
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
    {id: 'photo', label: t.navPhoto, mobileLabel: t.mobileNavPhoto, icon: ImageIcon},
    {id: 'history', label: t.navHistory, mobileLabel: t.mobileNavHistory, icon: Clock},
    {id: 'updates', label: t.navUpdates, mobileLabel: t.mobileNavUpdates, icon: RefreshCw},
  ];

  return (
    <div className="min-h-screen flex flex-col cinema-backdrop text-slate-900 dark:text-slate-100 transition-colors duration-300">
      {/* Top Bar Contract: Zone 1 Brand — Zone 2 Nav links — Zone 3 Family Photo + Settings */}
      <header className="sticky top-0 z-30 h-14 md:h-16 bg-white/82 dark:bg-[#060910]/82 backdrop-blur-xl border-b border-slate-200/75 dark:border-white/[0.065]">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-8">
          {/* Zone 1: Single text element wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('converter')}
            className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer transition-opacity hover:opacity-80"
          >
            {t.appName}
          </button>

          {/* Zone 2: 4 clean single-line text nav links (Desktop) */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative py-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'text-slate-900 dark:text-white font-semibold'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {item.label}
                  {item.id === 'converter' && activeJobsCount > 0 ? ` (${activeJobsCount})` : ''}
                  <span
                    className={`pointer-events-none absolute left-0 right-0 -bottom-[1px] h-[2px] rounded-full bg-gradient-to-r from-blue-500 to-sky-400 transition-all duration-300 ${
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
              className="w-[38px] h-[38px] rounded-full overflow-hidden ring-2 ring-amber-400/50 dark:ring-amber-300/45 hover:ring-blue-500 dark:hover:ring-sky-400 hover:scale-105 active:scale-95 transition-all duration-200 shadow-md shrink-0 cursor-pointer"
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
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl border border-slate-200/80 dark:border-white/[0.09] bg-white/90 dark:bg-white/[0.04] text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-medium hover:bg-slate-50 dark:hover:bg-white/[0.08] active:scale-[0.97] transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Settings className="w-4 h-4" />
              <span className="hidden sm:inline">{t.settingsTitle}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Subtle in-app install bar when browser offers PWA installation */}
      {isInstallable && !isInstalled && activeTab !== 'updates' && (
        <div className="bg-blue-50/90 dark:bg-blue-950/35 border-b border-blue-200/60 dark:border-blue-500/20 px-4 py-2 backdrop-blur-md">
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-3 text-xs sm:text-sm">
            <span className="text-blue-900 dark:text-blue-200 font-medium truncate">
              {t.pwaInstallTitle}
            </span>
            <button
              type="button"
              onClick={install}
              className="btn-cinema inline-flex items-center gap-1.5 min-h-[34px] px-3.5 rounded-lg text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t.installApp}</span>
            </button>
          </div>
        </div>
      )}

      {/* Auto-update banner when a new Service Worker version is ready */}
      {needRefresh && (
        <div className="btn-cinema text-white px-4 py-2.5">
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-3 text-xs sm:text-sm">
            <span className="font-medium truncate">{t.updateStatusAvailable}</span>
            <button
              type="button"
              onClick={() => updateServiceWorker(true)}
              className="min-h-[32px] px-3.5 rounded-lg bg-white text-blue-700 font-semibold whitespace-nowrap shrink-0 cursor-pointer hover:bg-blue-50 active:scale-95 transition-all"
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
          className="w-full bg-slate-900/95 dark:bg-blue-950/70 border-b border-white/[0.06] text-white px-4 py-2 text-xs font-medium flex items-center justify-center gap-2 cursor-pointer hover:bg-slate-800 transition-colors"
        >
          <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
          <span>{t.processingCount.replace('{count}', String(activeJobsCount))}</span>
        </button>
      )}

      {/* Main Content Area with smooth entrance per tab */}
      <main
        key={activeTab}
        className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 pt-6 pb-24 md:py-9 animate-page-enter"
      >
        {activeTab === 'converter' && (
          <VideoConverter
            t={t}
            jobs={jobs}
            notificationStatus={notificationStatus}
            onEnableNotifications={handleEnableNotifications}
            onEnqueueFiles={handleEnqueueFiles}
            onClearCompleted={handleClearCompleted}
            onRemoveJob={handleRemoveJob}
            onToast={showToast}
          />
        )}

        {activeTab === 'photo' && (
          <PhotoEditor t={t} onRecordHistory={recordHistory} onToast={showToast} />
        )}

        {activeTab === 'history' && (
          <HistoryView
            t={t}
            lang={lang}
            records={history}
            onClearAll={() => setHistory([])}
            onNavigate={setActiveTab}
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
      </main>

      {/* Mobile Fixed Bottom Tab Bar (Thumb-zone glass navigation) */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/88 dark:bg-[#060910]/88 backdrop-blur-xl border-t border-slate-200/80 dark:border-white/[0.07] pb-safe">
        <div className="grid grid-cols-4 h-16 items-center">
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
                    ? 'text-blue-600 dark:text-sky-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <span
                  className={`absolute top-0 w-7 h-[2.5px] rounded-full bg-gradient-to-r from-blue-500 to-sky-400 transition-all duration-300 ${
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
        <div className="fixed bottom-20 md:bottom-5 left-4 z-50 flex items-center gap-2 rounded-xl bg-amber-600/95 backdrop-blur-md text-white px-3.5 py-2 text-xs font-medium shadow-xl animate-toast-in">
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>{t.offlineNotice}</span>
        </div>
      )}

      {/* Transient Toast */}
      {toast && (
        <div className="fixed bottom-20 md:bottom-6 right-4 left-4 sm:left-auto z-50 max-w-sm rounded-2xl bg-slate-900/95 dark:bg-white/95 backdrop-blur-md text-white dark:text-slate-900 border border-white/10 dark:border-slate-200 px-4 py-3 text-sm font-medium shadow-2xl animate-toast-in">
          {toast}
        </div>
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
