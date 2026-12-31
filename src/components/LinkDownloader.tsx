import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileAudio,
  FileVideo,
  Film,
  Lightbulb,
  Link2,
  ListChecks,
  Loader2,
  Music,
  RefreshCw,
  Send,
  Server,
  Share2,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import type {
  AudioBitrateOption,
  DownloaderInfoResponse,
  DownloaderStatusResponse,
  HistoryRecord,
  LanguageCode,
  MediaPlatform,
} from '../types';
import type {TranslationKeys} from '../i18n';
import {
  formatBytes,
  isNativeCapacitor,
  playCompletionChime,
  sanitizeFilename,
  saveFileToDevice,
  shareFileNative,
  shareToWhatsApp,
  showCompletionNotification,
  triggerDirectUrlDownload,
} from '../utils/mediaUtils';
import {captureVideoFrameAsFile} from '../utils/videoMeta';
import {analyzeLinkRecommendation} from '../utils/smartRecommend';

interface LinkDownloaderProps {
  t: TranslationKeys;
  lang: LanguageCode;
  initialUrl?: string | null;
  onConsumeInitialUrl?: () => void;
  onRecordHistory: (item: HistoryRecord, blob?: Blob) => void;
  onSendToConverter?: (file: File) => void;
  onSendFrameToPhoto?: (file: File) => void;
  onToast: (msg: string) => void;
}

interface CompletedDownload {
  blob: Blob;
  url: string;
  fileName: string;
  title: string;
  format: 'mp4' | 'webm' | 'mp3';
  size: number;
  engine: string;
}

interface BatchItem {
  id: string;
  url: string;
  title?: string;
  status: 'pending' | 'inspecting' | 'downloading' | 'completed' | 'error';
  progress?: number;
  error?: string;
  fileName?: string;
  size?: number;
  blob?: Blob;
  format: 'mp4' | 'webm' | 'mp3';
}

const RECENT_LINKS_KEY = 'klipfoto_recent_links';
const API_BASE_KEY = 'klipfoto_api_base';
const DEFAULT_HOSTED_APP_URL =
  'https://ais-pre-6ac4yw63mmf3gs43vocud3-264151332812.asia-northeast1.run.app';
const DEFAULT_NATIVE_API_BASE = (
  (import.meta.env.VITE_API_BASE_URL as string | undefined) || DEFAULT_HOSTED_APP_URL
).replace(/\/+$/, '');

const PLATFORM_LABELS: Record<MediaPlatform, string> = {
  youtube: 'YouTube',
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  twitter: 'X / Twitter',
  threads: 'Threads',
  pinterest: 'Pinterest',
  reddit: 'Reddit',
  vimeo: 'Vimeo',
  dailymotion: 'Dailymotion',
  soundcloud: 'SoundCloud',
  twitch: 'Twitch',
  bilibili: 'Bilibili',
  douyin: 'Douyin',
  streamable: 'Streamable',
  capcut: 'CapCut',
  linkedin: 'LinkedIn',
  snackvideo: 'SnackVideo',
  direct: 'MP4 / MP3',
};

const SUPPORTED_LIST = [
  'YouTube',
  'Instagram',
  'Facebook',
  'TikTok',
  'X',
  'Threads',
  'Pinterest',
  'Reddit',
  'Vimeo',
  'SoundCloud',
  'Bilibili',
  'Twitch',
  'MP4/MP3',
];

const BITRATE_OPTIONS: AudioBitrateOption[] = ['128', '192', '256', '320'];

function isSafeHttpUrl(raw?: string | null): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function formatDuration(sec?: number): string | null {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec <= 0) return null;
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

function loadRecentLinks(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_LINKS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.filter((x): x is string => typeof x === 'string' && isSafeHttpUrl(x)).slice(0, 5);
  } catch {
    return [];
  }
}

function loadSavedApiBase(): string {
  try {
    const saved = localStorage.getItem(API_BASE_KEY)?.trim().replace(/\/+$/, '') || '';
    if (saved && isSafeHttpUrl(saved)) return saved;
  } catch {
    // ignore
  }
  return isNativeCapacitor() ? DEFAULT_NATIVE_API_BASE : '';
}

function extractFilenameFromHeader(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const utf8Match = header.match(/filename\*=UTF-8''([^;\s]+)/i);
  if (utf8Match?.[1]) {
    try {
      return sanitizeFilename(decodeURIComponent(utf8Match[1]));
    } catch {
      // fall through
    }
  }
  const asciiMatch = header.match(/filename="([^"]+)"/i);
  if (asciiMatch?.[1]) {
    return sanitizeFilename(asciiMatch[1]);
  }
  return fallback;
}

export const LinkDownloader: React.FC<LinkDownloaderProps> = ({
  t,
  initialUrl,
  onConsumeInitialUrl,
  onRecordHistory,
  onSendToConverter,
  onSendFrameToPhoto,
  onToast,
}) => {
  const isNative = useMemo(() => isNativeCapacitor(), []);
  const [apiBase, setApiBase] = useState<string>(loadSavedApiBase);
  const [apiBaseDraft, setApiBaseDraft] = useState<string>(loadSavedApiBase);

  const [inputMode, setInputMode] = useState<'single' | 'batch'>('single');
  const [urlInput, setUrlInput] = useState('');
  const [batchText, setBatchText] = useState('');
  const [batchQueue, setBatchQueue] = useState<BatchItem[]>([]);
  const [batchRunning, setBatchRunning] = useState(false);

  const [recentLinks, setRecentLinks] = useState<string[]>(loadRecentLinks);
  const [serverStatus, setServerStatus] = useState<DownloaderStatusResponse | null>(null);

  const [inspecting, setInspecting] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [info, setInfo] = useState<DownloaderInfoResponse | null>(null);

  const [mode, setMode] = useState<'video' | 'audio'>('video');
  const [videoFormat, setVideoFormat] = useState<'mp4' | 'webm'>('mp4');
  const [videoQuality, setVideoQuality] = useState<string>('720');
  const [audioBitrate, setAudioBitrate] = useState<AudioBitrateOption>('192');

  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [downloadedBytes, setDownloadedBytes] = useState(0);
  const [totalBytes, setTotalBytes] = useState<number | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [completed, setCompleted] = useState<CompletedDownload | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);
  const [grabbingFrame, setGrabbingFrame] = useState(false);

  const completedRef = useRef<CompletedDownload | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const handledSharedRef = useRef<string | null>(null);

  useEffect(() => {
    completedRef.current = completed;
  }, [completed]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (completedRef.current?.url) {
        URL.revokeObjectURL(completedRef.current.url);
      }
    };
  }, []);

  const endpoint = useCallback(
    (path: string) => {
      const base = apiBase.trim().replace(/\/+$/, '');
      return `${base}${path}`;
    },
    [apiBase],
  );

  // Check server capability once mounted or when API base changes
  useEffect(() => {
    if (isNative && !apiBase) {
      setServerStatus(null);
      return;
    }
    let cancelled = false;
    fetch(endpoint('/api/downloader/status'))
      .then((res) => (res.ok ? res.json() : null))
      .then((data: DownloaderStatusResponse | null) => {
        if (!cancelled && data?.ok) setServerStatus(data);
      })
      .catch(() => {
        if (!cancelled) setServerStatus(null);
      });
    return () => {
      cancelled = true;
    };
  }, [endpoint, isNative, apiBase]);

  const saveRecentLink = useCallback((url: string) => {
    setRecentLinks((prev) => {
      const next = [url, ...prev.filter((item) => item !== url)].slice(0, 5);
      try {
        localStorage.setItem(RECENT_LINKS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const handleSaveApiBase = () => {
    const trimmed = apiBaseDraft.trim().replace(/\/+$/, '');
    if (trimmed && !isSafeHttpUrl(trimmed)) {
      onToast(t.dlServerUrlInvalid);
      return;
    }
    setApiBase(trimmed);
    try {
      if (trimmed) localStorage.setItem(API_BASE_KEY, trimmed);
      else localStorage.removeItem(API_BASE_KEY);
    } catch {
      // ignore
    }
    onToast(t.dlServerUrlSaved);
  };

  const resetCompleted = useCallback(() => {
    setShowPreview(false);
    setCompleted((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
  }, []);

  const inspectUrl = useCallback(
    async (raw?: string) => {
      const targetUrl = (raw ?? urlInput).trim();
      if (!isSafeHttpUrl(targetUrl)) {
        setInspectError(t.dlErrorInvalid);
        return;
      }

      if (isNative && !apiBase) {
        setInspectError(t.dlServerUrlHint);
        return;
      }

      setInspecting(true);
      setInspectError(null);
      setDownloadError(null);
      setThumbFailed(false);
      resetCompleted();

      try {
        const res = await fetch(endpoint('/api/downloader/info'), {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({url: targetUrl}),
        });
        const payload = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(payload?.error || t.dlErrorNetwork);
        }
        const data = payload as DownloaderInfoResponse;
        setInfo(data);
        setUrlInput(targetUrl);
        saveRecentLink(targetUrl);

        if (data.audioOnly) {
          setMode('audio');
        } else {
          setMode('video');
          if (data.qualities.includes('720')) setVideoQuality('720');
          else setVideoQuality(data.qualities[0] || 'best');
        }
      } catch (err) {
        setInfo(null);
        setInspectError(err instanceof Error ? err.message : t.dlErrorNetwork);
      } finally {
        setInspecting(false);
      }
    },
    [urlInput, t, isNative, apiBase, endpoint, saveRecentLink, resetCompleted],
  );

  // Auto-inspect incoming link received via Web Share Target
  useEffect(() => {
    if (!initialUrl || !isSafeHttpUrl(initialUrl)) return;
    if (handledSharedRef.current === initialUrl) return;
    handledSharedRef.current = initialUrl;
    setInputMode('single');
    setUrlInput(initialUrl);
    onToast(t.dlSharedReceivedToast);
    inspectUrl(initialUrl).catch(() => {});
    onConsumeInitialUrl?.();
  }, [initialUrl, inspectUrl, onConsumeInitialUrl, onToast, t.dlSharedReceivedToast]);

  const handlePaste = async () => {
    try {
      if (!navigator.clipboard?.readText) {
        onToast(t.dlClipboardError);
        return;
      }
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) return;
      if (inputMode === 'batch') {
        setBatchText((prev) => (prev.trim() ? `${prev.trim()}\n${text}` : text));
        return;
      }
      setUrlInput(text);
      setInspectError(null);
      if (isSafeHttpUrl(text)) {
        inspectUrl(text).catch(() => {});
      }
    } catch {
      onToast(t.dlClipboardError);
    }
  };

  const handleCopyLink = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      onToast(t.dlCopiedToast);
    } catch {
      onToast(t.dlClipboardError);
    }
  };

  const streamDownloadRequest = async (
    targetUrl: string,
    chosenFormat: 'mp4' | 'webm' | 'mp3',
    chosenQuality: string,
    titleHint: string,
    signal: AbortSignal | undefined,
    onProgress: (pct: number | null, received: number, total: number | null) => void,
  ): Promise<{blob: Blob; fileName: string; engine: string}> => {
    const res = await fetch(endpoint('/api/downloader/download'), {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      signal,
      body: JSON.stringify({
        url: targetUrl,
        format: chosenFormat,
        quality: chosenQuality,
        title: titleHint,
      }),
    });

    if (!res.ok) {
      const errPayload = await res.json().catch(() => null);
      throw new Error(errPayload?.error || t.dlErrorNetwork);
    }

    const contentLength = Number(res.headers.get('content-length') || '0');
    const expectedTotal = contentLength > 0 ? contentLength : null;
    onProgress(expectedTotal ? 0 : null, 0, expectedTotal);

    let blob: Blob;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks: BlobPart[] = [];
      let received = 0;

      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          received += value.byteLength;
          onProgress(
            expectedTotal ? Math.min(99, Math.round((received / expectedTotal) * 100)) : null,
            received,
            expectedTotal,
          );
        }
      }
      const mime =
        res.headers.get('content-type') ||
        (chosenFormat === 'mp3'
          ? 'audio/mpeg'
          : chosenFormat === 'webm'
            ? 'video/webm'
            : 'video/mp4');
      blob = new Blob(chunks, {type: mime});
    } else {
      blob = await res.blob();
    }

    if (!blob || blob.size === 0) {
      throw new Error(t.downloadEmptyError);
    }

    const fallbackFileName = sanitizeFilename(`${titleHint || 'klipfoto-media'}.${chosenFormat}`);
    const fileName = extractFilenameFromHeader(
      res.headers.get('content-disposition'),
      fallbackFileName,
    );
    const engine = res.headers.get('x-media-engine') || 'ytdlp';
    return {blob, fileName, engine};
  };

  const handleDownload = async () => {
    if (!info || downloading) return;

    const chosenFormat: 'mp4' | 'webm' | 'mp3' =
      mode === 'audio' ? 'mp3' : videoFormat;
    const chosenQuality = mode === 'audio' ? audioBitrate : videoQuality;

    setDownloading(true);
    setDownloadError(null);
    setDownloadProgress(null);
    setDownloadedBytes(0);
    setTotalBytes(null);
    resetCompleted();

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const {blob, fileName, engine} = await streamDownloadRequest(
        info.url,
        chosenFormat,
        chosenQuality,
        info.title,
        controller.signal,
        (pct, received, total) => {
          setDownloadProgress(pct);
          setDownloadedBytes(received);
          setTotalBytes(total);
        },
      );

      const objectUrl = URL.createObjectURL(blob);
      setDownloadProgress(100);
      setCompleted({
        blob,
        url: objectUrl,
        fileName,
        title: info.title,
        format: chosenFormat,
        size: blob.size,
        engine,
      });

      const saveRes = await saveFileToDevice(blob, fileName, objectUrl);

      onRecordHistory(
        {
          id: `dl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          kind: chosenFormat === 'mp3' ? 'audio' : 'video',
          originalName: info.url,
          outputName: fileName,
          format: chosenFormat.toUpperCase(),
          originalSize: blob.size,
          outputSize: blob.size,
          timestamp: Date.now(),
        },
        blob,
      );

      if (saveRes.method === 'filesystem' && saveRes.location) {
        onToast(t.savedToFolderToast.replace('{path}', saveRes.location));
      } else if (saveRes.method === 'failed') {
        onToast(t.saveFailedToast);
      } else {
        onToast(t.dlSuccessToast.replace('{name}', fileName));
      }

      const notifBody = t.dlNotifDoneBody.replace('{name}', fileName);
      const delivered = await showCompletionNotification(t.dlNotifDoneTitle, notifBody);
      if (!delivered) {
        playCompletionChime();
      }
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') return;
      setDownloadError(err instanceof Error ? err.message : t.dlErrorNetwork);
    } finally {
      abortRef.current = null;
      setDownloading(false);
    }
  };

  const handleDirectBrowserDownload = async () => {
    if (!info || downloading) return;
    const chosenFormat: 'mp4' | 'webm' | 'mp3' =
      mode === 'audio' ? 'mp3' : videoFormat;
    const chosenQuality = mode === 'audio' ? audioBitrate : videoQuality;
    setDownloadError(null);
    try {
      const res = await fetch(endpoint('/api/downloader/ticket'), {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          url: info.url,
          format: chosenFormat,
          quality: chosenQuality,
          title: info.title,
        }),
      });
      const payload = (await res.json().catch(() => null)) as
        | {path?: string; error?: string}
        | null;
      if (!res.ok || !payload?.path) {
        throw new Error(payload?.error || t.dlErrorNetwork);
      }
      const streamUrl = endpoint(payload.path);
      const safeName = sanitizeFilename(`${info.title || 'klipfoto-media'}.${chosenFormat}`);
      triggerDirectUrlDownload(streamUrl, safeName);
      onToast(t.dlDirectSaveStartedToast);
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : t.dlErrorNetwork);
    }
  };

  const handleSaveBlobToPhone = async (blob: Blob, fileName: string, existingUrl?: string) => {
    const res = await saveFileToDevice(blob, fileName, existingUrl);
    if (res.method === 'filesystem' && res.location) {
      onToast(t.savedToFolderToast.replace('{path}', res.location));
    } else if (res.method === 'downloaded') {
      onToast(t.downloadStartedToast.replace('{name}', sanitizeFilename(fileName)));
    } else if (res.method === 'failed') {
      onToast(t.saveFailedToast);
    }
  };

  const handleSendToConverter = () => {
    if (!completed || !onSendToConverter) return;
    const file = new File([completed.blob], completed.fileName, {
      type:
        completed.blob.type ||
        (completed.format === 'mp3'
          ? 'audio/mpeg'
          : completed.format === 'webm'
            ? 'video/webm'
            : 'video/mp4'),
    });
    onSendToConverter(file);
  };

  const handleGrabFrameFromCompleted = async () => {
    if (!completed || completed.format === 'mp3' || !onSendFrameToPhoto || grabbingFrame) return;
    setGrabbingFrame(true);
    try {
      const frameFile = await captureVideoFrameAsFile(completed.blob, completed.fileName);
      onSendFrameToPhoto(frameFile);
      onToast(t.vcGrabFrameOk);
    } catch {
      onToast(t.vcGrabFrameErr);
    } finally {
      setGrabbingFrame(false);
    }
  };

  const processBatchItems = async (itemsToRun: BatchItem[]) => {
    if (batchRunning || itemsToRun.length === 0) return;
    setBatchRunning(true);
    const chosenFormat: 'mp4' | 'webm' | 'mp3' = mode === 'audio' ? 'mp3' : videoFormat;
    const chosenQuality = mode === 'audio' ? audioBitrate : videoQuality;

    let doneCount = 0;
    let failCount = 0;

    for (const item of itemsToRun) {
      setBatchQueue((prev) =>
        prev.map((x) =>
          x.id === item.id ? {...x, status: 'inspecting', error: undefined, progress: 0} : x,
        ),
      );
      try {
        const infoRes = await fetch(endpoint('/api/downloader/info'), {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({url: item.url}),
        });
        const infoData = await infoRes.json().catch(() => null);
        if (!infoRes.ok) {
          throw new Error(infoData?.error || t.dlErrorNetwork);
        }
        const meta = infoData as DownloaderInfoResponse;
        if (!meta.downloadReady && meta.warning) {
          throw new Error(meta.warning);
        }

        const itemFormat: 'mp4' | 'webm' | 'mp3' = meta.audioOnly ? 'mp3' : chosenFormat;
        const itemQuality = itemFormat === 'mp3' ? audioBitrate : chosenQuality;

        setBatchQueue((prev) =>
          prev.map((x) =>
            x.id === item.id
              ? {...x, title: meta.title, status: 'downloading', format: itemFormat}
              : x,
          ),
        );

        const {blob, fileName} = await streamDownloadRequest(
          meta.url,
          itemFormat,
          itemQuality,
          meta.title,
          undefined,
          (pct) => {
            setBatchQueue((prev) =>
              prev.map((x) => (x.id === item.id ? {...x, progress: pct ?? undefined} : x)),
            );
          },
        );

        await saveFileToDevice(blob, fileName);
        saveRecentLink(item.url);
        onRecordHistory(
          {
            id: `dl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            kind: itemFormat === 'mp3' ? 'audio' : 'video',
            originalName: item.url,
            outputName: fileName,
            format: itemFormat.toUpperCase(),
            originalSize: blob.size,
            outputSize: blob.size,
            timestamp: Date.now(),
          },
          blob,
        );

        doneCount += 1;
        setBatchQueue((prev) =>
          prev.map((x) =>
            x.id === item.id
              ? {
                  ...x,
                  status: 'completed',
                  progress: 100,
                  fileName,
                  size: blob.size,
                  blob,
                  format: itemFormat,
                }
              : x,
          ),
        );
      } catch (err) {
        failCount += 1;
        setBatchQueue((prev) =>
          prev.map((x) =>
            x.id === item.id
              ? {
                  ...x,
                  status: 'error',
                  error: err instanceof Error ? err.message : t.dlErrorNetwork,
                }
              : x,
          ),
        );
      }
    }

    setBatchRunning(false);
    const summary = t.dlBatchDoneSummary
      .replace('{done}', String(doneCount))
      .replace('{failed}', String(failCount))
      .replace('{total}', String(itemsToRun.length));
    onToast(summary);
    if (doneCount > 0) {
      const delivered = await showCompletionNotification(t.dlNotifDoneTitle, summary);
      if (!delivered) playCompletionChime();
    }
  };

  const handleStartBatch = () => {
    const rawLines = batchText
      .split(/[\r\n]+/)
      .map((l) => l.trim())
      .filter((l) => isSafeHttpUrl(l));
    const uniqueUrls = Array.from(new Set(rawLines)).slice(0, 10);
    if (uniqueUrls.length === 0) {
      setInspectError(t.dlErrorInvalid);
      return;
    }
    setInspectError(null);
    const chosenFormat: 'mp4' | 'webm' | 'mp3' = mode === 'audio' ? 'mp3' : videoFormat;
    const newItems: BatchItem[] = uniqueUrls.map((url, idx) => ({
      id: `batch_${Date.now()}_${idx}`,
      url,
      status: 'pending',
      format: chosenFormat,
    }));
    setBatchQueue(newItems);
    processBatchItems(newItems).catch(() => {});
  };

  const handleCancelDownload = () => {
    abortRef.current?.abort();
    setDownloading(false);
    setDownloadProgress(null);
  };

  const handleClearRecent = () => {
    setRecentLinks([]);
    try {
      localStorage.removeItem(RECENT_LINKS_KEY);
    } catch {
      // ignore
    }
  };

  const durationText = formatDuration(info?.duration);
  const safeThumb = info && !thumbFailed && isSafeHttpUrl(info.thumbnail) ? info.thumbnail : null;
  const safeOriginalUrl = info && isSafeHttpUrl(info.url) ? info.url : null;
  const availableQualities =
    info?.qualities && info.qualities.length > 0 ? info.qualities : ['best', '720', '480'];

  return (
    <div className="space-y-7 max-w-4xl mx-auto">
      {/* Header */}
      <div className="space-y-1.5">
        <h1 className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-[#1E1610] dark:text-[#F6F0E4]">
          {t.dlTitle}
        </h1>
        <p className="text-sm sm:text-[15px] text-[#685847] dark:text-[#A89F8F] max-w-2xl">
          {t.dlSubtitle}
        </p>
        {serverStatus?.ok && (
          <p className="text-xs text-[#8E5F1E] dark:text-[#DFB365]/90 pt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>
              {serverStatus.cobaltConfigured ? t.dlEngineCobaltActive : t.dlEngineActiveLabel}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-num">{serverStatus.maxSizeMB} MB max</span>
          </p>
        )}
      </div>

      {/* Standalone Android APK server URL configuration */}
      {isNative && (
        <details className="cinema-card rounded-2xl px-4 py-3 text-sm group">
          <summary className="flex items-center gap-2 font-medium text-[#4A3825] dark:text-[#EAE2D3] cursor-pointer list-none">
            <Server className="w-4 h-4 text-[#8E5F1E] dark:text-[#DFB365]" />
            <span>{t.dlServerUrlLabel}</span>
            <span className="ml-auto text-xs text-[#685847] dark:text-[#A89F8F] truncate max-w-[180px] font-mono-num">
              {apiBase || '—'}
            </span>
          </summary>
          <div className="mt-3 space-y-2.5">
            <p className="text-xs text-[#685847] dark:text-[#A89F8F]">{t.dlServerUrlHint}</p>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="url"
                value={apiBaseDraft}
                onChange={(e) => setApiBaseDraft(e.target.value)}
                placeholder={DEFAULT_HOSTED_APP_URL}
                className="flex-1 min-h-[40px] px-3.5 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#0C111D] text-sm text-[#1E1610] dark:text-[#F6F0E4] focus:outline-none focus:border-[#8E5F1E] dark:focus:border-[#DFB365]"
              />
              <button
                type="button"
                onClick={handleSaveApiBase}
                className="btn-cinema min-h-[40px] px-4 rounded-xl text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                {t.dlServerUrlSave}
              </button>
              <button
                type="button"
                onClick={() => {
                  setApiBaseDraft(DEFAULT_NATIVE_API_BASE);
                  setApiBase(DEFAULT_NATIVE_API_BASE);
                  try {
                    localStorage.removeItem(API_BASE_KEY);
                  } catch {
                    // ignore
                  }
                  onToast(t.dlServerUrlSaved);
                }}
                className="min-h-[40px] px-3.5 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 text-xs font-medium text-[#4A3825] dark:text-[#EDE4D3] cursor-pointer whitespace-nowrap"
              >
                {t.dlServerUrlReset}
              </button>
            </div>
          </div>
        </details>
      )}

      {/* URL Input Card (Single or Batch Mode) */}
      <div className="cinema-card rounded-3xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex p-1 rounded-xl bg-[#EFE8DB]/85 dark:bg-[#151C2D] border border-[#8A6028]/15 dark:border-[#DFB365]/15">
            <button
              type="button"
              onClick={() => setInputMode('single')}
              className={`inline-flex items-center gap-1.5 min-h-[34px] px-3.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                inputMode === 'single'
                  ? 'bg-[#FFFDF9] dark:bg-[#202940] text-[#8E5F1E] dark:text-[#DFB365] shadow-sm'
                  : 'text-[#685847] dark:text-[#A89F8F]'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>{t.dlBatchModeSingle}</span>
            </button>
            <button
              type="button"
              onClick={() => setInputMode('batch')}
              className={`inline-flex items-center gap-1.5 min-h-[34px] px-3.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                inputMode === 'batch'
                  ? 'bg-[#FFFDF9] dark:bg-[#202940] text-[#8E5F1E] dark:text-[#DFB365] shadow-sm'
                  : 'text-[#685847] dark:text-[#A89F8F]'
              }`}
            >
              <ListChecks className="w-3.5 h-3.5" />
              <span>{t.dlBatchModeMulti}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              handlePaste().catch(() => {});
            }}
            className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-xl bg-[#EFE8DB] dark:bg-[#192133] text-[#5C3D14] dark:text-[#E8C580] text-xs font-semibold hover:bg-[#E6DAC5] dark:hover:bg-[#222C42] active:scale-95 transition-all cursor-pointer"
          >
            <ClipboardPaste className="w-3.5 h-3.5" />
            <span>{t.dlPasteBtn}</span>
          </button>
        </div>

        {inputMode === 'single' ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              inspectUrl().catch(() => {});
            }}
            className="flex flex-col sm:flex-row gap-2.5"
          >
            <div className="relative flex-1">
              <Link2 className="w-4 h-4 text-[#8E5F1E] dark:text-[#DFB365] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="url"
                value={urlInput}
                onChange={(e) => {
                  setUrlInput(e.target.value);
                  if (inspectError) setInspectError(null);
                }}
                placeholder={t.dlUrlPlaceholder}
                aria-label={t.dlUrlPlaceholder}
                className="w-full min-h-[48px] pl-10 pr-10 rounded-2xl border border-[#8A6028]/25 dark:border-[#DFB365]/25 bg-[#FFFDF9] dark:bg-[#0B101B] text-sm text-[#1E1610] dark:text-[#F6F0E4] placeholder:text-[#8E7D6A] dark:placeholder:text-[#7D7568] focus:outline-none focus:border-[#8E5F1E] dark:focus:border-[#DFB365] transition-colors"
              />
              {urlInput && (
                <button
                  type="button"
                  onClick={() => {
                    setUrlInput('');
                    setInspectError(null);
                  }}
                  aria-label={t.close}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-[#685847] hover:text-[#1E1610] dark:text-[#A89F8F] dark:hover:text-[#F6F0E4] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <button
              type="submit"
              disabled={inspecting || !urlInput.trim()}
              className="btn-cinema inline-flex items-center justify-center gap-2 min-h-[48px] px-6 rounded-2xl text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
            >
              {inspecting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{t.dlInspecting}</span>
                </>
              ) : (
                <>
                  <RefreshCw className="w-4 h-4" />
                  <span>{t.dlInspectBtn}</span>
                </>
              )}
            </button>
          </form>
        ) : (
          <div className="space-y-3">
            <textarea
              rows={4}
              value={batchText}
              onChange={(e) => {
                setBatchText(e.target.value);
                if (inspectError) setInspectError(null);
              }}
              placeholder={t.dlBatchPlaceholder}
              className="w-full rounded-2xl border border-[#8A6028]/25 dark:border-[#DFB365]/25 bg-[#FFFDF9] dark:bg-[#0B101B] p-3.5 text-sm text-[#1E1610] dark:text-[#F6F0E4] placeholder:text-[#8E7D6A] dark:placeholder:text-[#7D7568] focus:outline-none focus:border-[#8E5F1E] dark:focus:border-[#DFB365] resize-y"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex p-0.5 rounded-lg bg-[#EFE8DB]/85 dark:bg-[#151C2D]">
                  <button
                    type="button"
                    onClick={() => setMode('video')}
                    className={`min-h-[32px] px-3 rounded-md text-xs font-semibold cursor-pointer ${
                      mode === 'video'
                        ? 'bg-[#FFFDF9] dark:bg-[#202940] text-[#8E5F1E] dark:text-[#DFB365] shadow-sm'
                        : 'text-[#685847] dark:text-[#A89F8F]'
                    }`}
                  >
                    {t.dlModeVideo} ({videoFormat.toUpperCase()})
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('audio')}
                    className={`min-h-[32px] px-3 rounded-md text-xs font-semibold cursor-pointer ${
                      mode === 'audio'
                        ? 'bg-[#FFFDF9] dark:bg-[#202940] text-[#8E5F1E] dark:text-[#DFB365] shadow-sm'
                        : 'text-[#685847] dark:text-[#A89F8F]'
                    }`}
                  >
                    MP3 ({audioBitrate}k)
                  </button>
                </div>
                {mode === 'video' && (
                  <select
                    value={videoQuality}
                    onChange={(e) => setVideoQuality(e.target.value)}
                    className="min-h-[34px] px-2.5 rounded-lg border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#0B101B] text-xs font-semibold font-mono-num text-[#1E1610] dark:text-[#F6F0E4]"
                  >
                    <option value="best">{t.dlBestQuality}</option>
                    <option value="1080">1080p</option>
                    <option value="720">720p</option>
                    <option value="480">480p</option>
                    <option value="360">360p</option>
                  </select>
                )}
              </div>

              <button
                type="button"
                disabled={batchRunning || !batchText.trim()}
                onClick={handleStartBatch}
                className="btn-cinema inline-flex items-center justify-center gap-2 min-h-[42px] px-5 rounded-xl text-sm font-semibold cursor-pointer disabled:opacity-55"
              >
                {batchRunning ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{t.dlBatchRunning}</span>
                  </>
                ) : (
                  <>
                    <Download className="w-4 h-4" />
                    <span>{t.dlBatchStart}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* Clean unboxed supported platform list */}
        <p className="text-xs text-[#685847] dark:text-[#A89F8F] leading-relaxed">
          <span className="font-semibold text-[#4A3825] dark:text-[#EAE2D3]">
            {t.dlSupportedHint}:{' '}
          </span>
          {SUPPORTED_LIST.join(' · ')}
        </p>

        {inspectError && (
          <div className="flex items-start gap-2.5 rounded-2xl bg-red-500/10 border border-red-500/25 px-4 py-3 text-xs sm:text-sm text-red-700 dark:text-red-300">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{inspectError}</span>
          </div>
        )}
      </div>

      {/* Batch Queue Results */}
      {inputMode === 'batch' && batchQueue.length > 0 && (
        <div className="cinema-card rounded-3xl overflow-hidden divide-y divide-[#8A6028]/10 dark:divide-[#DFB365]/10">
          <div className="px-5 py-3.5 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#1E1610] dark:text-[#F6F0E4]">
              {t.dlBatchQueueTitle} ({batchQueue.length})
            </h2>
            {!batchRunning && (
              <button
                type="button"
                onClick={() => setBatchQueue([])}
                className="text-xs font-medium text-[#685847] dark:text-[#A89F8F] hover:text-red-600 cursor-pointer"
              >
                {t.clearAll}
              </button>
            )}
          </div>
          {batchQueue.map((item) => (
            <div key={item.id} className="px-5 py-3.5 flex items-start gap-3">
              <div className="mt-0.5 shrink-0">
                {item.status === 'completed' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                ) : item.status === 'error' ? (
                  <AlertTriangle className="w-4 h-4 text-red-500" />
                ) : item.status === 'inspecting' || item.status === 'downloading' ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[#8E5F1E] dark:text-[#DFB365]" />
                ) : (
                  <Link2 className="w-4 h-4 text-[#8E7D6A]" />
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="text-sm font-medium text-[#1E1610] dark:text-[#F6F0E4] truncate">
                  {item.fileName || item.title || item.url}
                </div>
                <div className="text-xs text-[#685847] dark:text-[#A89F8F] font-mono-num">
                  {item.status === 'pending' && t.statusQueued}
                  {item.status === 'inspecting' && t.dlInspecting}
                  {item.status === 'downloading' &&
                    `${t.dlDownloading}${item.progress !== undefined ? ` ${item.progress}%` : ''}`}
                  {item.status === 'completed' &&
                    `${t.statusCompleted} · ${item.format.toUpperCase()}${item.size ? ` · ${formatBytes(item.size)}` : ''}`}
                  {item.status === 'error' && (
                    <span className="text-red-600 dark:text-red-400 font-sans">
                      {item.error || t.statusError}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {item.status === 'completed' && item.blob && (
                  <button
                    type="button"
                    onClick={() => {
                      handleSaveBlobToPhone(
                        item.blob!,
                        item.fileName || `media.${item.format}`,
                      ).catch(() => {});
                    }}
                    title={t.dlSaveToPhoneBtn}
                    className="btn-cinema min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold cursor-pointer inline-flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{t.download}</span>
                  </button>
                )}
                {item.status === 'completed' && item.blob && onSendToConverter && (
                  <button
                    type="button"
                    onClick={() => {
                      const f = new File([item.blob!], item.fileName || `media.${item.format}`, {
                        type: item.blob!.type || (item.format === 'mp3' ? 'audio/mpeg' : 'video/mp4'),
                      });
                      onSendToConverter(f);
                    }}
                    title={t.dlSendToConverter}
                    className="min-h-[32px] px-2.5 rounded-lg border border-[#8A6028]/20 dark:border-[#DFB365]/20 text-[11px] font-semibold text-[#8E5F1E] dark:text-[#DFB365] cursor-pointer"
                  >
                    <Film className="w-3.5 h-3.5" />
                  </button>
                )}
                {item.status === 'error' && !batchRunning && (
                  <button
                    type="button"
                    onClick={() => processBatchItems([item]).catch(() => {})}
                    className="min-h-[32px] px-2.5 rounded-lg border border-[#8A6028]/20 dark:border-[#DFB365]/20 text-[11px] font-semibold text-[#4A3825] dark:text-[#EAE2D3] cursor-pointer"
                  >
                    {t.dlRetryItem}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Preview & Download Options Card (Single mode) */}
      {inputMode === 'single' && info ? (
        <div className="cinema-card rounded-3xl overflow-hidden">
          <div className="grid grid-cols-1 md:grid-cols-[280px_1fr]">
            {/* Thumbnail Panel */}
            <div className="relative bg-[#EFE8DB] dark:bg-[#0D1320] aspect-video md:aspect-auto md:min-h-[220px] flex items-center justify-center overflow-hidden">
              {safeThumb ? (
                <img
                  src={safeThumb}
                  alt={info.title}
                  referrerPolicy="no-referrer"
                  onError={() => setThumbFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="flex flex-col items-center gap-2 text-[#8E5F1E] dark:text-[#DFB365] opacity-80">
                  {info.audioOnly ? (
                    <FileAudio className="w-10 h-10" />
                  ) : (
                    <FileVideo className="w-10 h-10" />
                  )}
                  <span className="text-xs font-medium">{PLATFORM_LABELS[info.platform]}</span>
                </div>
              )}
              {durationText && (
                <span className="absolute bottom-2.5 right-2.5 rounded-md bg-black/75 px-2 py-0.5 text-[11px] font-mono-num font-semibold text-white">
                  {durationText}
                </span>
              )}
            </div>

            {/* Metadata + Controls */}
            <div className="p-5 sm:p-6 space-y-5">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium">
                  <span className="text-[#8E5F1E] dark:text-[#DFB365]">
                    {info.isDirect ? t.dlDirectBadge : PLATFORM_LABELS[info.platform]}
                  </span>
                  {info.author && (
                    <>
                      <span className="text-[#8A6028]/40 dark:text-[#DFB365]/40" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-[#685847] dark:text-[#A89F8F] truncate max-w-[220px]">
                        {info.author}
                      </span>
                    </>
                  )}
                  {info.fileSize && info.fileSize > 0 && (
                    <>
                      <span className="text-[#8A6028]/40 dark:text-[#DFB365]/40" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono-num text-[#685847] dark:text-[#A89F8F]">
                        {formatBytes(info.fileSize)}
                      </span>
                    </>
                  )}
                  {info.downloadReady && (
                    <>
                      <span className="text-[#8A6028]/40 dark:text-[#DFB365]/40" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-emerald-700 dark:text-emerald-400">
                        {t.dlReadyBadge}
                      </span>
                    </>
                  )}
                </div>

                <h2 className="font-display text-lg sm:text-xl font-bold leading-snug text-[#1E1610] dark:text-[#F6F0E4] line-clamp-2">
                  {info.title}
                </h2>
              </div>

              {(() => {
                const linkRec = analyzeLinkRecommendation(
                  info,
                  isNative,
                  t.dlDownloadBtn.toLowerCase().includes('unduh'),
                );
                if (!linkRec) return null;
                return (
                  <div className="rounded-xl border border-[#C99646]/28 dark:border-[#DFB365]/22 bg-[#FBF4E6]/85 dark:bg-[#141B2D]/90 px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-start gap-2 min-w-0">
                      <Lightbulb className="w-4 h-4 text-[#8E5F1E] dark:text-[#DFB365] shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#5C3D12] dark:text-[#F0CF8E] truncate">
                          {linkRec.title}
                        </div>
                        <div className="text-[11px] text-[#685847] dark:text-[#A89F8F] leading-snug">
                          {linkRec.reason}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (linkRec.preferDirectBrowser) {
                          handleDirectBrowserDownload().catch(() => {});
                          return;
                        }
                        setMode(linkRec.mode);
                        if (linkRec.audioBitrate) setAudioBitrate(linkRec.audioBitrate);
                        if (linkRec.videoQuality) setVideoQuality(linkRec.videoQuality);
                        onToast(t.smartRecAppliedToast);
                      }}
                      className="min-h-[30px] px-3 rounded-lg border border-[#8A6028]/25 dark:border-[#DFB365]/25 bg-[#FFFDF9] dark:bg-[#0D1320] text-[11px] font-semibold text-[#7F5318] dark:text-[#DFB365] cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {linkRec.actionLabel}
                    </button>
                  </div>
                );
              })()}

              {!info.downloadReady && info.warning && (
                <div className="rounded-2xl bg-amber-500/10 border border-amber-500/30 p-4 space-y-3">
                  <div className="flex items-start gap-2.5 text-amber-900 dark:text-amber-200">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                    <div className="space-y-1 text-xs sm:text-sm">
                      <div className="font-semibold">{t.dlNotReadyTitle}</div>
                      <p className="text-amber-800/90 dark:text-amber-200/85 leading-relaxed">
                        {info.warning}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleCopyLink(info.url)}
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-xl border border-amber-600/30 bg-[#FFFDF9]/80 dark:bg-[#101522]/80 text-xs font-semibold text-[#1E1610] dark:text-[#F6F0E4] cursor-pointer hover:bg-[#FFFDF9] dark:hover:bg-[#182033]"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>{t.dlCopyLink}</span>
                    </button>
                    {safeOriginalUrl && (
                      <a
                        href={safeOriginalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-xl border border-amber-600/30 bg-[#FFFDF9]/80 dark:bg-[#101522]/80 text-xs font-semibold text-[#1E1610] dark:text-[#F6F0E4] hover:bg-[#FFFDF9] dark:hover:bg-[#182033]"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>{t.dlOpenOriginal}</span>
                      </a>
                    )}
                  </div>
                  <details className="text-xs text-amber-900/80 dark:text-amber-200/75 pt-0.5">
                    <summary className="cursor-pointer font-medium hover:underline">
                      Tips pengelola server
                    </summary>
                    <p className="mt-1.5 leading-relaxed">{t.dlBotCheckNote}</p>
                  </details>
                </div>
              )}

              {/* Mode Selector */}
              <div className="space-y-4">
                <div className="inline-flex p-1 rounded-xl bg-[#EFE8DB]/85 dark:bg-[#151C2D] border border-[#8A6028]/15 dark:border-[#DFB365]/15">
                  <button
                    type="button"
                    disabled={info.audioOnly}
                    onClick={() => setMode('video')}
                    className={`inline-flex items-center gap-2 min-h-[38px] px-4 rounded-lg text-xs sm:text-sm font-semibold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      mode === 'video'
                        ? 'bg-[#FFFDF9] dark:bg-[#202940] text-[#8E5F1E] dark:text-[#DFB365] shadow-sm'
                        : 'text-[#685847] dark:text-[#A89F8F] hover:text-[#1E1610] dark:hover:text-[#F6F0E4]'
                    }`}
                  >
                    <Video className="w-4 h-4" />
                    <span>{t.dlModeVideo}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('audio')}
                    className={`inline-flex items-center gap-2 min-h-[38px] px-4 rounded-lg text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
                      mode === 'audio'
                        ? 'bg-[#FFFDF9] dark:bg-[#202940] text-[#8E5F1E] dark:text-[#DFB365] shadow-sm'
                        : 'text-[#685847] dark:text-[#A89F8F] hover:text-[#1E1610] dark:hover:text-[#F6F0E4]'
                    }`}
                  >
                    <Music className="w-4 h-4" />
                    <span>{t.dlModeAudio}</span>
                  </button>
                </div>

                {info.audioOnly && (
                  <p className="text-xs text-[#685847] dark:text-[#A89F8F]">{t.dlAudioOnlyNote}</p>
                )}

                {mode === 'video' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-[#685847] dark:text-[#A89F8F]">
                        {t.dlFormatLabel}
                      </label>
                      <div className="flex gap-2">
                        {(['mp4', 'webm'] as const).map((fmt) => (
                          <button
                            key={fmt}
                            type="button"
                            onClick={() => setVideoFormat(fmt)}
                            className={`flex-1 min-h-[40px] rounded-xl text-xs font-semibold uppercase tracking-wide border transition-colors cursor-pointer ${
                              videoFormat === fmt
                                ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#8E5F1E]/10 dark:bg-[#DFB365]/15 text-[#7F5318] dark:text-[#F0CF8E]'
                                : 'border-[#8A6028]/15 dark:border-[#DFB365]/15 text-[#685847] dark:text-[#A89F8F] hover:border-[#8A6028]/40 dark:hover:border-[#DFB365]/35'
                            }`}
                          >
                            {fmt}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-[#685847] dark:text-[#A89F8F]">
                        {t.dlQualityLabel}
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {availableQualities.map((q) => (
                          <button
                            key={q}
                            type="button"
                            onClick={() => setVideoQuality(q)}
                            className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold font-mono-num border transition-colors cursor-pointer ${
                              videoQuality === q
                                ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#8E5F1E]/10 dark:bg-[#DFB365]/15 text-[#7F5318] dark:text-[#F0CF8E]'
                                : 'border-[#8A6028]/15 dark:border-[#DFB365]/15 text-[#685847] dark:text-[#A89F8F] hover:border-[#8A6028]/40 dark:hover:border-[#DFB365]/35'
                            }`}
                          >
                            {q === 'best' ? t.dlBestQuality : `${q}p`}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[#685847] dark:text-[#A89F8F]">
                      {t.dlBitrateLabel} (MP3)
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {BITRATE_OPTIONS.map((br) => (
                        <button
                          key={br}
                          type="button"
                          onClick={() => setAudioBitrate(br)}
                          className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold font-mono-num border transition-colors cursor-pointer ${
                            audioBitrate === br
                              ? 'border-[#8E5F1E] dark:border-[#DFB365] bg-[#8E5F1E]/10 dark:bg-[#DFB365]/15 text-[#7F5318] dark:text-[#F0CF8E]'
                              : 'border-[#8A6028]/15 dark:border-[#DFB365]/15 text-[#685847] dark:text-[#A89F8F] hover:border-[#8A6028]/40 dark:hover:border-[#DFB365]/35'
                          }`}
                        >
                          {br} kbps
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Action Buttons & Progress */}
              <div className="pt-1 space-y-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      handleDownload().catch(() => {});
                    }}
                    disabled={downloading}
                    className="btn-cinema inline-flex items-center justify-center gap-2 min-h-[46px] px-6 rounded-2xl text-sm font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {downloading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>
                          {downloadProgress !== null
                            ? `${t.dlDownloading} ${downloadProgress}%`
                            : t.dlDownloading}
                        </span>
                      </>
                    ) : (
                      <>
                        <Download className="w-4 h-4" />
                        <span>{info.downloadReady ? t.dlDownloadBtn : t.dlRetryDownload}</span>
                      </>
                    )}
                  </button>

                  {downloading && (
                    <button
                      type="button"
                      onClick={handleCancelDownload}
                      className="min-h-[46px] px-4 rounded-2xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 text-xs font-semibold text-[#4A3825] dark:text-[#EAE2D3] hover:bg-[#EFE8DB]/60 dark:hover:bg-[#192133] cursor-pointer"
                    >
                      {t.cancel}
                    </button>
                  )}

                  {!downloading && !isNative && (
                    <button
                      type="button"
                      onClick={() => {
                        handleDirectBrowserDownload().catch(() => {});
                      }}
                      className="inline-flex items-center justify-center gap-1.5 min-h-[46px] px-4 rounded-2xl border border-[#8A6028]/25 dark:border-[#DFB365]/25 bg-[#FFFDF9] dark:bg-[#101522] text-xs sm:text-sm font-semibold text-[#5C3D14] dark:text-[#E8C580] hover:bg-[#EFE8DB]/60 dark:hover:bg-[#192133] cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                      <span>{t.dlDirectSaveBtn}</span>
                    </button>
                  )}

                  {!downloading && safeOriginalUrl && (
                    <a
                      href={safeOriginalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 min-h-[46px] px-4 rounded-2xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 text-xs sm:text-sm font-medium text-[#4A3825] dark:text-[#EAE2D3] hover:bg-[#EFE8DB]/60 dark:hover:bg-[#192133]"
                    >
                      <ExternalLink className="w-4 h-4" />
                      <span>{t.dlOpenOriginal}</span>
                    </a>
                  )}
                </div>

                {downloading && (
                  <div className="space-y-1.5">
                    <div className="h-2 w-full rounded-full bg-[#EFE8DB] dark:bg-[#182033] overflow-hidden">
                      <div
                        className={`h-full rounded-full bg-gradient-to-r from-[#9B6B25] via-[#DFB365] to-[#9B6B25] transition-all duration-200 ${
                          downloadProgress === null ? 'w-2/5 animate-pulse' : ''
                        }`}
                        style={downloadProgress !== null ? {width: `${downloadProgress}%`} : undefined}
                      />
                    </div>
                    <div className="text-xs font-mono-num text-[#685847] dark:text-[#A89F8F]">
                      {formatBytes(downloadedBytes)}
                      {totalBytes ? ` / ${formatBytes(totalBytes)}` : ''}
                    </div>
                  </div>
                )}

                {downloadError && (
                  <div className="flex items-start gap-2.5 rounded-2xl bg-red-500/10 border border-red-500/25 px-4 py-3 text-xs sm:text-sm text-red-700 dark:text-red-300">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{downloadError}</span>
                  </div>
                )}

                <p className="text-[11px] text-[#7A6957] dark:text-[#918879]">{t.dlMaxCapNote}</p>
              </div>
            </div>
          </div>

          {/* Completed Download Result Bar */}
          {completed && (
            <div className="border-t border-[#8A6028]/15 dark:border-[#DFB365]/15 bg-[#F6F0E4]/65 dark:bg-[#141B2B]/80 p-4 sm:p-5 space-y-3.5">
              <div className="flex items-center gap-3 min-w-0">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-[#1E1610] dark:text-[#F6F0E4] truncate">
                    {completed.fileName}
                  </div>
                  <div className="text-xs text-[#685847] dark:text-[#A89F8F] font-mono-num">
                    {completed.format.toUpperCase()} · {formatBytes(completed.size)}
                  </div>
                </div>
              </div>

              <p className="text-xs text-[#685847] dark:text-[#A89F8F] sm:hidden">
                {t.dlSaveTapHint}
              </p>

              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    handleSaveBlobToPhone(
                      completed.blob,
                      completed.fileName,
                      completed.url,
                    ).catch(() => {});
                  }}
                  className="btn-cinema col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 rounded-xl text-xs sm:text-sm font-semibold cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>{t.dlSaveToPhoneBtn}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    shareFileNative(completed.blob, completed.fileName, completed.title).then(
                      (res) => {
                        if (res === 'unsupported') {
                          handleSaveBlobToPhone(
                            completed.blob,
                            completed.fileName,
                            completed.url,
                          ).catch(() => {});
                        }
                      },
                    );
                  }}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#101522] text-xs font-semibold text-[#4A3825] dark:text-[#EAE2D3] cursor-pointer"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>{t.saveShareBtn}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const caption = t.waTextTemplate
                      .replace('{name}', completed.fileName)
                      .replace('{size}', formatBytes(completed.size));
                    shareToWhatsApp(completed.blob, completed.fileName, caption).catch(() => {});
                  }}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-semibold cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{t.sendWhatsApp}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowPreview((p) => !p)}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#101522] text-xs font-semibold text-[#4A3825] dark:text-[#EAE2D3] cursor-pointer"
                >
                  {showPreview ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  <span>{showPreview ? t.dlHidePreview : t.dlPreviewBtn}</span>
                </button>

                {onSendToConverter && (
                  <button
                    type="button"
                    onClick={handleSendToConverter}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#101522] text-xs font-semibold text-[#7F5318] dark:text-[#DFB365] cursor-pointer"
                  >
                    <Film className="w-3.5 h-3.5" />
                    <span>{t.dlSendToConverter}</span>
                  </button>
                )}

                {completed.format !== 'mp3' && onSendFrameToPhoto && (
                  <button
                    type="button"
                    disabled={grabbingFrame}
                    onClick={() => {
                      handleGrabFrameFromCompleted().catch(() => {});
                    }}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#101522] text-xs font-semibold text-[#4A3825] dark:text-[#EAE2D3] cursor-pointer disabled:opacity-50"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>{t.dlGrabFrame}</span>
                  </button>
                )}
              </div>

              {showPreview && (
                <div className="rounded-2xl overflow-hidden bg-black/90 border border-[#8A6028]/20 dark:border-[#DFB365]/20">
                  {completed.format === 'mp3' ? (
                    <div className="p-4 bg-[#FFFDF9] dark:bg-[#101522]">
                      <audio controls src={completed.url} className="w-full" />
                    </div>
                  ) : (
                    <video
                      controls
                      playsInline
                      src={completed.url}
                      className="w-full max-h-[380px] mx-auto"
                    />
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        inputMode === 'single' &&
        !inspecting && (
          <div className="cinema-card rounded-3xl px-6 py-12 text-center space-y-2.5">
            <div className="w-12 h-12 rounded-2xl mx-auto bg-[#EFE8DB] dark:bg-[#171F31] text-[#8E5F1E] dark:text-[#DFB365] flex items-center justify-center">
              <Link2 className="w-6 h-6" />
            </div>
            <p className="text-sm text-[#685847] dark:text-[#A89F8F] max-w-md mx-auto">
              {t.dlEmptyState}
            </p>
          </div>
        )
      )}

      {/* Recent Links */}
      {recentLinks.length > 0 && (
        <div className="cinema-card rounded-3xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#685847] dark:text-[#A89F8F]">
              {t.dlRecentTitle}
            </h3>
            <button
              type="button"
              onClick={handleClearRecent}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#685847] dark:text-[#A89F8F] hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{t.dlClearRecent}</span>
            </button>
          </div>
          <div className="divide-y divide-[#8A6028]/10 dark:divide-[#DFB365]/10">
            {recentLinks.map((link) => (
              <button
                key={link}
                type="button"
                onClick={() => {
                  setInputMode('single');
                  setUrlInput(link);
                  inspectUrl(link).catch(() => {});
                }}
                className="w-full py-2.5 text-left text-xs sm:text-sm text-[#3E2F21] dark:text-[#E5DCCB] hover:text-[#8E5F1E] dark:hover:text-[#DFB365] truncate cursor-pointer transition-colors"
              >
                {link}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
