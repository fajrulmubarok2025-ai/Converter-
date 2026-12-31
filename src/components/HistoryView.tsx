import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  Delete,
  Download,
  Eye,
  EyeOff,
  FileAudio,
  FileVideo,
  HardDrive,
  Image as ImageIcon,
  Lock,
  MessageCircle,
  Music2,
  Pause,
  Play,
  Search,
  Share2,
  SkipBack,
  SkipForward,
  Trash2,
  X,
} from 'lucide-react';
import type {AppTab, HistoryRecord, LanguageCode} from '../types';
import type {TranslationKeys} from '../i18n';
import {
  formatBytes,
  formatRelativeTime,
  formatSaveResultToast,
  hasNativeFileSaver,
  isNativeCapacitor,
  sanitizeFilename,
  saveFileToDevice,
  shareFileNative,
  shareToWhatsApp,
} from '../utils/mediaUtils';
import {
  clearAllHistoryBlobs,
  deleteHistoryBlob,
  getHistoryBlob,
  getHistoryStorageStats,
} from '../utils/historyStore';

import {verifyHistoryPin} from '../utils/pinLock';

interface HistoryViewProps {
  t: TranslationKeys;
  lang: LanguageCode;
  records: HistoryRecord[];
  pinConfigured?: boolean;
  focusAudioToken?: number | null;
  onConsumeFocusAudio?: () => void;
  onClearAll: () => void;
  onRemoveItem: (id: string) => void;
  onNavigate: (tab: AppTab) => void;
  onToast: (msg: string) => void;
}

type KindFilter = 'all' | 'video' | 'audio' | 'photo';

export const HistoryView: React.FC<HistoryViewProps> = ({
  t,
  lang,
  records,
  pinConfigured = false,
  focusAudioToken,
  onConsumeFocusAudio,
  onClearAll,
  onRemoveItem,
  onNavigate,
  onToast,
}) => {
  const [unlocked, setUnlocked] = useState(!pinConfigured);
  const [pinDigits, setPinDigits] = useState('');
  const [pinError, setPinError] = useState('');
  const [pinChecking, setPinChecking] = useState(false);
  const prevPinCfgRef = useRef(pinConfigured);

  useEffect(() => {
    if (prevPinCfgRef.current !== pinConfigured) {
      prevPinCfgRef.current = pinConfigured;
      setUnlocked(!pinConfigured);
      setPinDigits('');
      setPinError('');
    }
  }, [pinConfigured]);

  const handlePinKey = async (digit: string) => {
    if (pinChecking || pinDigits.length >= 4) return;
    const next = pinDigits + digit;
    setPinDigits(next);
    setPinError('');
    if (next.length === 4) {
      setPinChecking(true);
      const ok = await verifyHistoryPin(next);
      setPinChecking(false);
      if (ok) {
        setUnlocked(true);
        setPinDigits('');
      } else {
        setPinError(t.pinWrong);
        setTimeout(() => setPinDigits(''), 320);
      }
    }
  };

  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [storageStats, setStorageStats] = useState<{count: number; totalBytes: number}>({
    count: 0,
    totalBytes: 0,
  });

  const [previewId, setPreviewId] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewMime, setPreviewMime] = useState<string>('');
  const previewUrlRef = useRef<string | null>(null);

  // Mini Audio Playlist state
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const trackUrlRef = useRef<string | null>(null);
  const lastFocusTokenRef = useRef<number | null>(null);
  const [playlistOpen, setPlaylistOpen] = useState(false);
  const [trackIndex, setTrackIndex] = useState(0);
  const [trackUrl, setTrackUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [trackTime, setTrackTime] = useState(0);
  const [trackDuration, setTrackDuration] = useState(0);

  const refreshStats = useCallback(() => {
    getHistoryStorageStats()
      .then((s) => setStorageStats(s))
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshStats();
  }, [records, refreshStats]);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
      if (trackUrlRef.current) {
        URL.revokeObjectURL(trackUrlRef.current);
      }
    };
  }, []);

  const audioPlaylistItems = useMemo(
    () => records.filter((r) => r.kind === 'audio' && r.hasBlob),
    [records],
  );

  const loadPlaylistTrack = useCallback(
    async (index: number, autoPlay: boolean) => {
      if (audioPlaylistItems.length === 0) return;
      const safeIdx = ((index % audioPlaylistItems.length) + audioPlaylistItems.length) % audioPlaylistItems.length;
      const item = audioPlaylistItems[safeIdx];
      const blob = await getHistoryBlob(item.id);
      if (!blob || blob.size === 0) {
        onToast(t.histBlobMissing);
        return;
      }
      if (trackUrlRef.current) URL.revokeObjectURL(trackUrlRef.current);
      const url = URL.createObjectURL(blob);
      trackUrlRef.current = url;
      setTrackIndex(safeIdx);
      setTrackUrl(url);
      setTrackTime(0);
      setTrackDuration(0);
      setPlaylistOpen(true);
      if (autoPlay) {
        setTimeout(() => {
          audioElRef.current?.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
        }, 50);
      }
    },
    [audioPlaylistItems, onToast, t.histBlobMissing],
  );

  useEffect(() => {
    if (!focusAudioToken || lastFocusTokenRef.current === focusAudioToken) return;
    lastFocusTokenRef.current = focusAudioToken;
    setKindFilter('audio');
    setPlaylistOpen(true);
    if (audioPlaylistItems.length > 0 && !trackUrl) {
      loadPlaylistTrack(0, false).catch(() => {});
    }
    onConsumeFocusAudio?.();
  }, [focusAudioToken, audioPlaylistItems.length, trackUrl, loadPlaylistTrack, onConsumeFocusAudio]);

  const handleTogglePlayPause = () => {
    const el = audioElRef.current;
    if (!trackUrl && audioPlaylistItems.length > 0) {
      loadPlaylistTrack(trackIndex, true).catch(() => {});
      return;
    }
    if (!el) return;
    if (el.paused) {
      el.play().then(() => setIsPlaying(true)).catch(() => {});
    } else {
      el.pause();
      setIsPlaying(false);
    }
  };

  const formatAudioSec = (sec: number) => {
    if (!Number.isFinite(sec) || sec < 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  };

  const closePreview = useCallback(() => {
    setPreviewId(null);
    setPreviewMime('');
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      previewUrlRef.current = null;
      return null;
    });
  }, []);

  const loadBlobOrToast = async (item: HistoryRecord): Promise<Blob | null> => {
    const blob = await getHistoryBlob(item.id);
    if (!blob || blob.size === 0) {
      onToast(t.histBlobMissing);
      return null;
    }
    return blob;
  };

  const handleTogglePreview = async (item: HistoryRecord) => {
    if (previewId === item.id) {
      closePreview();
      return;
    }
    const blob = await loadBlobOrToast(item);
    if (!blob) return;
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    const url = URL.createObjectURL(blob);
    previewUrlRef.current = url;
    setPreviewUrl(url);
    setPreviewMime(blob.type || item.mimeType || '');
    setPreviewId(item.id);
  };

  const handleRedownload = async (item: HistoryRecord) => {
    const blob = await loadBlobOrToast(item);
    if (!blob) return;
    const safeName = sanitizeFilename(item.outputName);
    const res = await saveFileToDevice(blob, safeName);
    const msg = formatSaveResultToast(res, t, safeName);
    if (msg) onToast(msg);
  };

  const handleShare = async (item: HistoryRecord) => {
    const blob = await loadBlobOrToast(item);
    if (!blob) return;
    const safeName = sanitizeFilename(item.outputName);
    const res = await shareFileNative(blob, safeName, safeName);
    if (res === 'unsupported') {
      const saveRes = await saveFileToDevice(blob, safeName);
      const msg = formatSaveResultToast(saveRes, t, safeName);
      if (msg) onToast(msg);
    }
  };

  const handleWhatsApp = async (item: HistoryRecord) => {
    const blob = await loadBlobOrToast(item);
    if (!blob) return;
    const caption = t.waTextTemplate
      .replace('{name}', sanitizeFilename(item.outputName))
      .replace('{size}', formatBytes(blob.size));
    const mode = await shareToWhatsApp(blob, item.outputName, caption);
    if (mode === 'link') onToast(t.waShareNote);
  };

  const stopPlaylist = useCallback(() => {
    if (audioElRef.current) {
      audioElRef.current.pause();
    }
    setIsPlaying(false);
    setTrackTime(0);
    setTrackDuration(0);
    setTrackIndex(0);
    setTrackUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      trackUrlRef.current = null;
      return null;
    });
  }, []);

  const handleDeleteItem = async (id: string) => {
    if (previewId === id) closePreview();
    if (audioPlaylistItems[trackIndex]?.id === id) stopPlaylist();
    await deleteHistoryBlob(id);
    onRemoveItem(id);
    refreshStats();
  };

  const handleClearMediaOnly = async () => {
    closePreview();
    stopPlaylist();
    await clearAllHistoryBlobs();
    refreshStats();
    onToast(t.histMediaCleared);
  };

  const handleClearAllEverything = async () => {
    closePreview();
    stopPlaylist();
    await clearAllHistoryBlobs();
    onClearAll();
    refreshStats();
  };

  const totalSaved = useMemo(
    () => records.reduce((sum, r) => sum + Math.max(0, r.originalSize - r.outputSize), 0),
    [records],
  );

  const counts = useMemo(() => {
    let video = 0;
    let audio = 0;
    let photo = 0;
    for (const r of records) {
      if (r.kind === 'video') video++;
      else if (r.kind === 'audio') audio++;
      else photo++;
    }
    return {all: records.length, video, audio, photo};
  }, [records]);

  const filteredRecords = useMemo(() => {
    const q = query.trim().toLowerCase();
    return records.filter((item) => {
      if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        item.outputName.toLowerCase().includes(q) ||
        item.originalName.toLowerCase().includes(q) ||
        item.format.toLowerCase().includes(q)
      );
    });
  }, [records, kindFilter, query]);

  const filterOptions: {id: KindFilter; label: string; count: number}[] = [
    {id: 'all', label: lang === 'id' ? 'Semua' : 'All', count: counts.all},
    {id: 'video', label: t.historyKindVideo, count: counts.video},
    {id: 'audio', label: t.historyKindAudio, count: counts.audio},
    {id: 'photo', label: t.historyKindPhoto, count: counts.photo},
  ];

  if (pinConfigured && !unlocked) {
    return (
      <div className="max-w-sm mx-auto py-8 sm:py-12">
        <div className="cinema-card rounded-3xl p-6 sm:p-8 text-center space-y-6">
          <div className="mx-auto w-14 h-14 rounded-2xl bg-[#8E5F1E]/14 dark:bg-[#DFB365]/16 text-[#8E5F1E] dark:text-[#DFB365] flex items-center justify-center ring-1 ring-[#C99646]/25">
            <Lock className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h1 className="font-display text-2xl font-bold text-[#1E1610] dark:text-[#F6F0E4]">
              {t.pinLockedTitle}
            </h1>
            <p className="text-xs sm:text-sm text-[#685847] dark:text-[#A89F8F]">
              {t.pinLockedSubtitle}
            </p>
          </div>

          <div className="flex items-center justify-center gap-3.5 py-1">
            {[0, 1, 2, 3].map((i) => {
              const filled = i < pinDigits.length;
              return (
                <div
                  key={i}
                  className={`w-3.5 h-3.5 rounded-full transition-all duration-150 ${
                    filled
                      ? 'bg-[#8E5F1E] dark:bg-[#DFB365] scale-110'
                      : 'border-2 border-[#8A6028]/35 dark:border-[#DFB365]/35'
                  }`}
                />
              );
            })}
          </div>

          {pinError && (
            <p className="text-xs font-semibold text-red-600 dark:text-red-400 -mt-2">
              {pinError}
            </p>
          )}

          <div className="grid grid-cols-3 gap-2.5 max-w-[264px] mx-auto">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
              <button
                key={d}
                type="button"
                disabled={pinChecking}
                onClick={() => handlePinKey(d)}
                className="min-h-[54px] rounded-2xl border border-[#8A6028]/18 dark:border-[#DFB365]/18 bg-[#FFFDF9] dark:bg-[#141A29] text-lg font-display font-bold text-[#1E1610] dark:text-[#F6F0E4] hover:bg-[#F3E9D8] dark:hover:bg-[#1D253B] active:scale-95 transition-all cursor-pointer"
              >
                {d}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setPinDigits('');
                setPinError('');
              }}
              className="min-h-[54px] rounded-2xl text-xs font-semibold text-[#685847] dark:text-[#A89F8F] hover:bg-[#EFE8DB]/60 dark:hover:bg-white/[0.06] cursor-pointer"
            >
              {t.reset}
            </button>
            <button
              type="button"
              disabled={pinChecking}
              onClick={() => handlePinKey('0')}
              className="min-h-[54px] rounded-2xl border border-[#8A6028]/18 dark:border-[#DFB365]/18 bg-[#FFFDF9] dark:bg-[#141A29] text-lg font-display font-bold text-[#1E1610] dark:text-[#F6F0E4] hover:bg-[#F3E9D8] dark:hover:bg-[#1D253B] active:scale-95 transition-all cursor-pointer"
            >
              0
            </button>
            <button
              type="button"
              aria-label={t.delete}
              onClick={() => {
                setPinDigits((prev) => prev.slice(0, -1));
                setPinError('');
              }}
              className="min-h-[54px] rounded-2xl flex items-center justify-center text-[#5A4733] dark:text-[#CFC3B0] hover:bg-[#EFE8DB]/60 dark:hover:bg-white/[0.06] cursor-pointer"
            >
              <Delete className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <h1 className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-[#1E1610] dark:text-[#F6F0E4]">
            {t.historyTitle}
          </h1>
          <p className="text-sm sm:text-[15px] text-[#685847] dark:text-[#A89F8F]">
            {t.historySubtitle}
          </p>
        </div>

        {(records.length > 0 || pinConfigured) && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {pinConfigured && (
              <button
                type="button"
                onClick={() => {
                  closePreview();
                  stopPlaylist();
                  setUnlocked(false);
                  setPinDigits('');
                  setPinError('');
                }}
                className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3.5 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FBF4E6]/80 dark:bg-[#161D2F] text-xs sm:text-sm font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#F3E9D8] dark:hover:bg-[#1D253B] transition-colors cursor-pointer whitespace-nowrap"
              >
                <Lock className="w-4 h-4" />
                <span>{t.pinLockNowBtn}</span>
              </button>
            )}
            {records.length > 0 && storageStats.count > 0 && (
              <button
                type="button"
                onClick={handleClearMediaOnly}
                className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3.5 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#101522] text-xs sm:text-sm font-medium text-[#4A3B2C] dark:text-[#DDD4C4] hover:border-[#8E5F1E] dark:hover:border-[#DFB365] transition-colors cursor-pointer whitespace-nowrap"
              >
                <HardDrive className="w-4 h-4 text-[#8E5F1E] dark:text-[#DFB365]" />
                <span>{t.histClearMediaBtn}</span>
              </button>
            )}
            {records.length > 0 && (
              <button
                type="button"
                onClick={handleClearAllEverything}
                className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#101522] text-sm font-medium text-[#4A3B2C] dark:text-[#DDD4C4] hover:text-red-600 dark:hover:text-red-400 hover:border-red-300 dark:hover:border-red-900/50 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-4 h-4" />
                <span>{t.historyClearAll}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Honest warning banner ONLY when running inside an older APK without native file saver */}
      {isNativeCapacitor() && !hasNativeFileSaver() && (
        <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 dark:bg-amber-400/10 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-0.5">
              <div className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                {t.nativeUpdateBannerTitle}
              </div>
              <p className="text-xs text-amber-800/90 dark:text-amber-200/80">
                {t.nativeUpdateBannerDesc}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('updates')}
            className="btn-cinema min-h-[38px] px-4 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            {t.nativeUpdateBannerBtn}
          </button>
        </div>
      )}

      {/* Summary metrics row */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 max-w-3xl">
        <div className="cinema-card rounded-2xl p-5">
          <div className="text-xs font-medium text-[#685847] dark:text-[#A89F8F]">
            {t.historyTotalFiles}
          </div>
          <div className="mt-1 font-display text-3xl font-bold font-mono-num text-[#1E1610] dark:text-[#F6F0E4]">
            {records.length}
          </div>
        </div>
        <div className="cinema-card rounded-2xl p-5">
          <div className="text-xs font-medium text-[#685847] dark:text-[#A89F8F]">
            {t.historyTotalSaved}
          </div>
          <div className="mt-1 font-display text-3xl font-bold font-mono-num text-emerald-700 dark:text-emerald-400">
            {formatBytes(totalSaved)}
          </div>
        </div>
        <div className="cinema-card rounded-2xl p-5 col-span-2 sm:col-span-1">
          <div className="text-xs font-medium text-[#685847] dark:text-[#A89F8F]">
            {t.histSavedMediaTitle}
          </div>
          <div className="mt-1 font-display text-2xl sm:text-3xl font-bold font-mono-num text-[#8E5F1E] dark:text-[#DFB365]">
            {formatBytes(storageStats.totalBytes)}
          </div>
          <div className="mt-0.5 text-[11px] font-mono-num text-[#685847] dark:text-[#A89F8F]">
            {storageStats.count} file
          </div>
        </div>
      </div>

      {/* Mini Audio Playlist Player */}
      {(audioPlaylistItems.length > 0 || playlistOpen) && (
        <div className="cinema-card rounded-3xl p-4 sm:p-5 space-y-3 border border-[#8A6028]/20 dark:border-[#DFB365]/18">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#8E5F1E]/14 dark:bg-[#DFB365]/16 text-[#8E5F1E] dark:text-[#DFB365] flex items-center justify-center shrink-0">
                <Music2 className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#1E1610] dark:text-[#F6F0E4] truncate">
                  {audioPlaylistItems[trackIndex]?.outputName || t.playlistTitle}
                </div>
                <div className="text-[11px] text-[#685847] dark:text-[#A89F8F] font-mono-num">
                  {audioPlaylistItems.length > 0
                    ? t.playlistTrackOf
                        .replace('{index}', String(Math.min(trackIndex + 1, audioPlaylistItems.length)))
                        .replace('{total}', String(audioPlaylistItems.length))
                    : t.playlistEmpty}
                </div>
              </div>
            </div>

            {audioPlaylistItems.length > 0 && (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  aria-label={t.playlistPrev}
                  onClick={() => loadPlaylistTrack(trackIndex - 1, true)}
                  className="w-9 h-9 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 flex items-center justify-center text-[#3E3024] dark:text-[#EAE2D3] hover:bg-[#EFE8DB]/60 dark:hover:bg-[#192136] cursor-pointer"
                >
                  <SkipBack className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  aria-label={isPlaying ? t.playlistPause : t.playlistPlay}
                  onClick={handleTogglePlayPause}
                  className="btn-cinema w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer"
                >
                  {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
                </button>
                <button
                  type="button"
                  aria-label={t.playlistNext}
                  onClick={() => loadPlaylistTrack(trackIndex + 1, true)}
                  className="w-9 h-9 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 flex items-center justify-center text-[#3E3024] dark:text-[#EAE2D3] hover:bg-[#EFE8DB]/60 dark:hover:bg-[#192136] cursor-pointer"
                >
                  <SkipForward className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          {audioPlaylistItems.length > 0 && (
            <div className="flex items-center gap-2.5 text-[11px] font-mono-num text-[#685847] dark:text-[#A89F8F]">
              <span className="w-9 text-right">{formatAudioSec(trackTime)}</span>
              <input
                type="range"
                min={0}
                max={Math.max(1, Math.floor(trackDuration))}
                value={Math.min(Math.floor(trackTime), Math.max(1, Math.floor(trackDuration)))}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (audioElRef.current) audioElRef.current.currentTime = val;
                  setTrackTime(val);
                }}
                className="studio-slider flex-1"
              />
              <span className="w-9">{formatAudioSec(trackDuration)}</span>
              <audio
                ref={audioElRef}
                src={trackUrl || undefined}
                onTimeUpdate={(e) => setTrackTime(e.currentTarget.currentTime)}
                onLoadedMetadata={(e) => setTrackDuration(e.currentTarget.duration || 0)}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onEnded={() => {
                  if (audioPlaylistItems.length > 1) {
                    loadPlaylistTrack(trackIndex + 1, true).catch(() => {});
                  } else {
                    setIsPlaying(false);
                  }
                }}
                className="hidden"
              />
            </div>
          )}
        </div>
      )}

      {records.length === 0 ? (
        <div className="cinema-card rounded-3xl px-6 py-12 text-center space-y-5">
          <p className="text-sm text-[#685847] dark:text-[#A89F8F] max-w-md mx-auto">
            {t.historyEmpty}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('converter')}
              className="btn-cinema min-h-[44px] px-5 rounded-xl text-sm font-semibold cursor-pointer"
            >
              {t.historyGoVideo}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('photo')}
              className="min-h-[44px] px-5 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 text-[#2E231A] dark:text-[#EAE2D3] text-sm font-semibold hover:bg-[#EFE8DB]/60 dark:hover:bg-[#181F31] active:scale-[0.97] transition-all cursor-pointer"
            >
              {t.historyGoPhoto}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Search & Media Filter Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-[#8E5F1E] dark:text-[#DFB365] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  lang === 'id'
                    ? 'Cari nama file atau format...'
                    : 'Search filename or format...'
                }
                aria-label={lang === 'id' ? 'Cari riwayat' : 'Search history'}
                className="w-full min-h-[42px] pl-10 pr-9 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#101522] text-sm text-[#1E1610] dark:text-[#F6F0E4] placeholder:text-[#8E7D6A] dark:placeholder:text-[#7F776A] focus:outline-none focus:border-[#8E5F1E] dark:focus:border-[#DFB365]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label={t.close}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-[#685847] hover:text-[#1E1610] dark:text-[#A89F8F] dark:hover:text-[#F6F0E4] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 p-1 rounded-xl bg-[#EFE8DB]/80 dark:bg-[#141A29] border border-[#8A6028]/12 dark:border-[#DFB365]/12 overflow-x-auto no-scrollbar">
              {filterOptions.map((opt) => {
                const active = kindFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setKindFilter(opt.id)}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 ${
                      active
                        ? 'bg-[#FFFDF9] dark:bg-[#1E2538] text-[#8E5F1E] dark:text-[#DFB365] shadow-sm'
                        : 'text-[#685847] dark:text-[#A89F8F] hover:text-[#1E1610] dark:hover:text-[#F6F0E4]'
                    }`}
                  >
                    <span>{opt.label}</span>
                    <span className="font-mono-num text-[11px] opacity-70">{opt.count}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {filteredRecords.length === 0 ? (
            <div className="cinema-card rounded-3xl px-6 py-10 text-center space-y-3">
              <p className="text-sm text-[#685847] dark:text-[#A89F8F]">
                {lang === 'id'
                  ? 'Tidak ada riwayat yang cocok dengan pencarian atau filter.'
                  : 'No history items match your search or filter.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setKindFilter('all');
                }}
                className="text-xs font-semibold text-[#8E5F1E] dark:text-[#DFB365] hover:underline cursor-pointer"
              >
                {lang === 'id' ? 'Atur ulang filter' : 'Reset filters'}
              </button>
            </div>
          ) : (
            <div className="cinema-card rounded-3xl divide-y divide-[#8A6028]/10 dark:divide-[#DFB365]/10 overflow-hidden">
              {filteredRecords.map((item) => {
                const Icon =
                  item.kind === 'photo'
                    ? ImageIcon
                    : item.kind === 'audio'
                      ? FileAudio
                      : FileVideo;
                const kindLabel =
                  item.kind === 'photo'
                    ? t.historyKindPhoto
                    : item.kind === 'audio'
                      ? t.historyKindAudio
                      : t.historyKindVideo;
                const savedPct =
                  item.originalSize > item.outputSize && item.originalSize > 0
                    ? Math.round(((item.originalSize - item.outputSize) / item.originalSize) * 100)
                    : 0;
                const isPreviewing = previewId === item.id && Boolean(previewUrl);

                return (
                  <div key={item.id} className="px-5 py-4 space-y-3">
                    <div className="flex items-center gap-3.5">
                      <div className="w-10 h-10 rounded-xl bg-[#EFE8DB]/90 dark:bg-[#1A2133] text-[#8E5F1E] dark:text-[#DFB365] flex items-center justify-center shrink-0">
                        <Icon className="w-5 h-5" />
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-[#1E1610] dark:text-[#F6F0E4] truncate">
                          {item.outputName}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#685847] dark:text-[#A89F8F]">
                          <span>{kindLabel}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-num uppercase">{item.format}</span>
                          {item.dimensions && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-num">{item.dimensions}</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span>{formatRelativeTime(item.timestamp, lang)}</span>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="text-sm font-semibold font-mono-num text-[#1E1610] dark:text-[#F6F0E4]">
                          {formatBytes(item.outputSize)}
                        </div>
                        {savedPct > 0 && (
                          <div className="text-xs font-medium font-mono-num text-emerald-700 dark:text-emerald-400">
                            -{savedPct}%
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Local Replay / Re-download / Share actions */}
                    <div className="flex flex-wrap items-center gap-2 pl-0 sm:pl-[54px]">
                      {item.hasBlob && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleTogglePreview(item)}
                            className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#101522] text-xs font-semibold text-[#4A3825] dark:text-[#EAE2D3] hover:border-[#8E5F1E] dark:hover:border-[#DFB365] cursor-pointer"
                          >
                            {isPreviewing ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                            <span>{isPreviewing ? t.histHideBtn : t.histPlayBtn}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleRedownload(item)}
                            className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#101522] text-xs font-semibold text-[#4A3825] dark:text-[#EAE2D3] hover:border-[#8E5F1E] dark:hover:border-[#DFB365] cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>{t.histRedownload}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleShare(item)}
                            className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#101522] text-xs font-semibold text-[#4A3825] dark:text-[#EAE2D3] hover:border-[#8E5F1E] dark:hover:border-[#DFB365] cursor-pointer"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                            <span>{t.shareFile}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleWhatsApp(item)}
                            className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-semibold cursor-pointer"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            <span>{t.sendWhatsApp}</span>
                          </button>
                        </>
                      )}

                      <button
                        type="button"
                        onClick={() => handleDeleteItem(item.id)}
                        aria-label={t.delete}
                        className="ml-auto inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-lg text-xs text-[#7A6957] dark:text-[#9E9586] hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{t.delete}</span>
                      </button>
                    </div>

                    {isPreviewing && previewUrl && (
                      <div className="sm:ml-[54px] rounded-2xl overflow-hidden border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-black/90">
                        {item.kind === 'audio' || previewMime.startsWith('audio/') ? (
                          <div className="p-4 bg-[#FFFDF9] dark:bg-[#101522]">
                            <audio controls src={previewUrl} className="w-full" />
                          </div>
                        ) : item.kind === 'photo' || previewMime.startsWith('image/') ? (
                          <img
                            src={previewUrl}
                            alt={item.outputName}
                            className="max-h-[360px] w-full object-contain bg-[#120E0A]"
                          />
                        ) : (
                          <video
                            controls
                            playsInline
                            src={previewUrl}
                            className="max-h-[380px] w-full mx-auto"
                          />
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
