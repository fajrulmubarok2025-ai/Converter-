export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, exp);
  return `${val >= 10 || exp === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[exp]}`;
}

export function formatRelativeTime(timestamp: number, locale: string): string {
  const diffSec = Math.round((timestamp - Date.now()) / 1000);
  const abs = Math.abs(diffSec);
  try {
    const rtf = new Intl.RelativeTimeFormat(
      locale === 'id' ? 'id-ID' : locale === 'ms' ? 'ms-MY' : locale === 'es' ? 'es-ES' : 'en-US',
      {numeric: 'auto'},
    );
    if (abs < 60) return rtf.format(diffSec, 'second');
    if (abs < 3600) return rtf.format(Math.round(diffSec / 60), 'minute');
    if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), 'hour');
    return rtf.format(Math.round(diffSec / 86400), 'day');
  } catch {
    return new Date(timestamp).toLocaleDateString();
  }
}

export function stripExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx > 0 ? filename.slice(0, idx) : filename;
}

export function sanitizeFilename(filename: string): string {
  const cleaned = filename
    .replace(/[<>:"/\\|?*#%\x00-\x1F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || 'klipfoto-output';
}

interface NativeLocalNotificationsPlugin {
  checkPermissions: () => Promise<{display: 'granted' | 'denied' | 'prompt' | 'prompt-with-rationale'}>;
  requestPermissions: () => Promise<{display: 'granted' | 'denied' | 'prompt' | 'prompt-with-rationale'}>;
  createChannel?: (opts: {
    id: string;
    name: string;
    description?: string;
    importance?: number;
    sound?: string;
    vibration?: boolean;
    visibility?: number;
  }) => Promise<void>;
  schedule: (opts: {
    notifications: Array<{
      id: number;
      title: string;
      body: string;
      channelId?: string;
      smallIcon?: string;
      iconColor?: string;
      schedule?: {at: Date};
    }>;
  }) => Promise<void>;
}

interface NativeFilesystemPlugin {
  writeFile: (opts: {
    path: string;
    data: string;
    directory: string;
    recursive?: boolean;
  }) => Promise<{uri: string}>;
  appendFile?: (opts: {
    path: string;
    data: string;
    directory: string;
  }) => Promise<void>;
  getUri?: (opts: {path: string; directory: string}) => Promise<{uri: string}>;
  requestPermissions?: () => Promise<{publicStorage?: string}>;
}

interface NativeSharePlugin {
  share: (opts: {
    title?: string;
    text?: string;
    url?: string;
    files?: string[];
    dialogTitle?: string;
  }) => Promise<unknown>;
}

function getCapacitorObject(): {
  isNativePlatform?: () => boolean;
  Plugins?: {
    LocalNotifications?: NativeLocalNotificationsPlugin;
    Filesystem?: NativeFilesystemPlugin;
    Share?: NativeSharePlugin;
  };
} | undefined {
  if (typeof window === 'undefined') return undefined;
  return (
    window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: {
          LocalNotifications?: NativeLocalNotificationsPlugin;
          Filesystem?: NativeFilesystemPlugin;
          Share?: NativeSharePlugin;
        };
      };
    }
  ).Capacitor;
}

export function isNativeCapacitor(): boolean {
  try {
    return Boolean(getCapacitorObject()?.isNativePlatform?.());
  } catch {
    return false;
  }
}

function getNativeLocalNotifications(): NativeLocalNotificationsPlugin | null {
  if (!isNativeCapacitor()) return null;
  const plugin = getCapacitorObject()?.Plugins?.LocalNotifications;
  if (!plugin || typeof plugin.checkPermissions !== 'function' || typeof plugin.schedule !== 'function') {
    return null;
  }
  return plugin;
}

function getNativeFilesystem(): NativeFilesystemPlugin | null {
  if (!isNativeCapacitor()) return null;
  const plugin = getCapacitorObject()?.Plugins?.Filesystem;
  if (!plugin || typeof plugin.writeFile !== 'function') return null;
  return plugin;
}

function getNativeShare(): NativeSharePlugin | null {
  if (!isNativeCapacitor()) return null;
  const plugin = getCapacitorObject()?.Plugins?.Share;
  if (!plugin || typeof plugin.share !== 'function') return null;
  return plugin;
}

function arrayBufferToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, Math.min(i + step, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Writes a Blob to Capacitor native storage in 768 KB chunks (multiple of 3 bytes for clean base64)
 * so large videos do not OOM crash Android WebView.
 */
async function writeBlobToCapacitor(
  fs: NativeFilesystemPlugin,
  blob: Blob,
  relativePath: string,
  directory: 'DOCUMENTS' | 'CACHE',
): Promise<string> {
  const chunkSize = 768 * 1024; // 786,432 bytes (divisible by 3)
  const canAppend = typeof fs.appendFile === 'function' && blob.size > chunkSize;

  if (!canAppend) {
    const buf = new Uint8Array(await blob.arrayBuffer());
    const res = await fs.writeFile({
      path: relativePath,
      data: arrayBufferToBase64(buf),
      directory,
      recursive: true,
    });
    return res?.uri || '';
  }

  let offset = 0;
  let finalUri = '';
  while (offset < blob.size) {
    const slice = blob.slice(offset, Math.min(offset + chunkSize, blob.size));
    const buf = new Uint8Array(await slice.arrayBuffer());
    const b64 = arrayBufferToBase64(buf);
    if (offset === 0) {
      const res = await fs.writeFile({
        path: relativePath,
        data: b64,
        directory,
        recursive: true,
      });
      finalUri = res?.uri || '';
    } else {
      await fs.appendFile!({
        path: relativePath,
        data: b64,
        directory,
      });
    }
    offset += chunkSize;
  }

  if (!finalUri && typeof fs.getUri === 'function') {
    const uriRes = await fs.getUri({path: relativePath, directory}).catch(() => null);
    finalUri = uriRes?.uri || '';
  }
  return finalUri;
}

let nativeChannelReady = false;
let nativeNotifSeq = 1000;

async function ensureNativeChannel(plugin: NativeLocalNotificationsPlugin): Promise<void> {
  if (nativeChannelReady || typeof plugin.createChannel !== 'function') return;
  try {
    await plugin.createChannel({
      id: 'klipfoto_done',
      name: 'Konversi Selesai',
      description: 'Pemberitahuan saat konversi video atau audio selesai',
      importance: 4,
      vibration: true,
      visibility: 1,
    });
    nativeChannelReady = true;
  } catch {
    // channel creation may fail on older WebViews; schedule still proceeds
  }
}

export function downloadBlob(blob: Blob, filename: string, existingUrl?: string): boolean {
  if (!blob || blob.size === 0) return false;
  const safeName = sanitizeFilename(filename);
  const ownsUrl = !existingUrl;
  const url = existingUrl || URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  a.rel = 'noopener noreferrer';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();

  // Keep temporary blob URLs alive long enough for Android DownloadManager and large video files
  if (ownsUrl) {
    window.setTimeout(() => URL.revokeObjectURL(url), 120_000);
  }
  return true;
}

/**
 * Triggers a direct GET download using the OS browser / DownloadManager
 * (bypasses JS RAM buffering and works reliably on Android Chrome & Samsung Internet).
 */
export function triggerDirectUrlDownload(url: string, filename?: string): boolean {
  if (!url || !/^https?:\/\//i.test(url)) return false;
  const a = document.createElement('a');
  a.href = url;
  if (filename) a.download = sanitizeFilename(filename);
  a.rel = 'noopener noreferrer';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  return true;
}

/**
 * Shares or saves a file via the OS native share sheet:
 * 1) Inside Capacitor Android APK, writes temp file to Cache and launches native Share plugin.
 * 2) On mobile web browsers, uses Web Share Level 2 navigator.share({files}).
 */
export async function shareFileNative(
  blob: Blob,
  filename: string,
  title?: string,
  text?: string,
): Promise<'shared' | 'unsupported' | 'aborted'> {
  if (!blob || blob.size === 0) return 'unsupported';
  const safeName = sanitizeFilename(filename);

  const nativeFs = getNativeFilesystem();
  const nativeShare = getNativeShare();
  if (nativeFs && nativeShare) {
    try {
      const cachePath = `share/${Date.now()}_${safeName}`;
      const uri = await writeBlobToCapacitor(nativeFs, blob, cachePath, 'CACHE');
      if (uri) {
        await nativeShare.share({
          title: title || safeName,
          text,
          url: uri,
          files: [uri],
          dialogTitle: title || safeName,
        });
        return 'shared';
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      if (msg.includes('cancel') || msg.includes('abort')) {
        return 'aborted';
      }
    }
  }

  const file = new File([blob], safeName, {type: blob.type || 'application/octet-stream'});

  if (typeof navigator.share === 'function' && typeof navigator.canShare === 'function') {
    try {
      if (navigator.canShare({files: [file]})) {
        await navigator.share({
          files: [file],
          title: title || safeName,
          ...(text ? {text} : {}),
        });
        return 'shared';
      }
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') {
        return 'aborted';
      }
    }
  }
  return 'unsupported';
}

export interface SaveFileResult {
  method: 'filesystem' | 'shared' | 'downloaded' | 'aborted' | 'failed';
  location?: string;
}

/**
 * Reliable multi-platform file saver for Android APK, mobile browsers, and desktop:
 * - On Capacitor Android APK: saves directly to Documents/KlipFoto/<file> using chunked writes
 *   (falls back to Cache + native Share sheet if Documents write is restricted).
 * - On web/PWA: triggers a clean file download (returns 'downloaded').
 */
export async function saveFileToDevice(
  blob: Blob,
  filename: string,
  existingUrl?: string,
): Promise<SaveFileResult> {
  if (!blob || blob.size === 0) return {method: 'failed'};
  const safeName = sanitizeFilename(filename);

  const nativeFs = getNativeFilesystem();
  if (nativeFs) {
    try {
      if (typeof nativeFs.requestPermissions === 'function') {
        await nativeFs.requestPermissions().catch(() => {});
      }
      const uniquePath = `KlipFoto/${safeName}`;
      await writeBlobToCapacitor(nativeFs, blob, uniquePath, 'DOCUMENTS');
      return {method: 'filesystem', location: `Documents/${uniquePath}`};
    } catch {
      const shared = await shareFileNative(blob, safeName, safeName);
      if (shared === 'shared' || shared === 'aborted') {
        return {method: shared};
      }
    }
  }

  if (isNativeCapacitor()) {
    const shared = await shareFileNative(blob, safeName, safeName);
    if (shared === 'shared' || shared === 'aborted') {
      return {method: shared};
    }
  }

  const ok = downloadBlob(blob, safeName, existingUrl);
  return {method: ok ? 'downloaded' : 'failed'};
}

/**
 * Saves edited photo/media to device folder (APK), Gallery/Share sheet (mobile), or Downloads (web).
 */
export async function saveToGalleryOrDownload(
  blob: Blob,
  filename: string,
): Promise<SaveFileResult> {
  if (!blob || blob.size === 0) return {method: 'failed'};
  const safeName = sanitizeFilename(filename);

  if (isNativeCapacitor()) {
    return saveFileToDevice(blob, safeName);
  }

  const isTouchMobile = /android|iphone|ipad|ipod/i.test(navigator.userAgent);
  if (isTouchMobile) {
    const shareResult = await shareFileNative(blob, safeName, safeName);
    if (shareResult === 'shared' || shareResult === 'aborted') {
      return {method: shareResult};
    }
  }

  const ok = downloadBlob(blob, safeName);
  return {method: ok ? 'downloaded' : 'failed'};
}

/**
 * Sends a converted video/audio/photo directly to WhatsApp:
 * - On Capacitor APK & browsers supporting Web Share Level 2 files, opens native share sheet so user can tap WhatsApp directly.
 * - On desktop/fallback, saves the file and opens WhatsApp share link with caption text.
 */
export async function shareToWhatsApp(
  blob: Blob,
  filename: string,
  captionText: string,
): Promise<'native' | 'link'> {
  const safeName = sanitizeFilename(filename);
  const shared = await shareFileNative(blob, safeName, safeName, captionText);
  if (shared === 'shared' || shared === 'aborted') {
    return 'native';
  }

  await saveFileToDevice(blob, safeName);
  const waUrl = `https://wa.me/?text=${encodeURIComponent(captionText)}`;
  const a = document.createElement('a');
  a.href = waUrl;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  return 'link';
}

export type NotificationStatus =
  | 'granted'
  | 'denied'
  | 'default'
  | 'unsupported'
  | 'iframe_blocked';

export function isInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function getNotificationStatus(): NotificationStatus {
  // When running inside Capacitor Android APK with native LocalNotifications, default to 'default'
  // synchronously until getNotificationStatusAsync() resolves the real OS permission.
  if (getNativeLocalNotifications()) {
    return 'default';
  }
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  const perm = Notification.permission;
  if (perm === 'granted') return 'granted';
  if (isInIframe()) return 'iframe_blocked';
  return perm;
}

export async function getNotificationStatusAsync(): Promise<NotificationStatus> {
  const native = getNativeLocalNotifications();
  if (native) {
    try {
      const res = await native.checkPermissions();
      if (res.display === 'granted') return 'granted';
      if (res.display === 'denied') return 'denied';
      return 'default';
    } catch {
      return 'default';
    }
  }
  return getNotificationStatus();
}

export async function requestNotificationPermission(): Promise<NotificationStatus> {
  // 1. Native Android APK path via Capacitor LocalNotifications (triggers real Android 13+ permission popup)
  const native = getNativeLocalNotifications();
  if (native) {
    try {
      const check = await native.checkPermissions();
      if (check.display === 'granted') {
        await ensureNativeChannel(native);
        return 'granted';
      }
      const req = await native.requestPermissions();
      if (req.display === 'granted') {
        await ensureNativeChannel(native);
        return 'granted';
      }
      return req.display === 'denied' ? 'denied' : 'default';
    } catch {
      return 'denied';
    }
  }

  // 2. Web / PWA path
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted') {
    return 'granted';
  }
  if (isInIframe()) {
    return 'iframe_blocked';
  }
  if (Notification.permission === 'denied') {
    return 'denied';
  }

  try {
    const result = await new Promise<NotificationPermission>((resolve, reject) => {
      try {
        const maybePromise = Notification.requestPermission((cbResult) => resolve(cbResult));
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(resolve).catch(reject);
        }
      } catch (err) {
        reject(err);
      }
    });
    return result;
  } catch {
    return Notification.permission;
  }
}

export function playCompletionChime(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([120, 60, 120]);
    }
  } catch {
    // ignore vibration restriction
  }

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(587.33, now);
    gain1.gain.setValueAtTime(0.06, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.18);

    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(880, now + 0.11);
    gain2.gain.setValueAtTime(0.001, now);
    gain2.gain.setValueAtTime(0.06, now + 0.11);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.11);
    osc2.stop(now + 0.35);

    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 500);
  } catch {
    // Web Audio may be suspended until user gesture
  }
}

export async function showCompletionNotification(title: string, body: string): Promise<boolean> {
  // 1. Native Android APK status-bar notification via Capacitor LocalNotifications
  const native = getNativeLocalNotifications();
  if (native) {
    try {
      const status = await native.checkPermissions();
      if (status.display !== 'granted') return false;
      await ensureNativeChannel(native);
      nativeNotifSeq += 1;
      await native.schedule({
        notifications: [
          {
            id: nativeNotifSeq,
            title,
            body,
            channelId: 'klipfoto_done',
            smallIcon: 'ic_stat_klipfoto',
            iconColor: '#C89340',
            schedule: {at: new Date(Date.now() + 180)},
          },
        ],
      });
      return true;
    } catch {
      return false;
    }
  }

  // 2. Web / PWA notification path
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  try {
    if ('serviceWorker' in navigator) {
      let reg = await navigator.serviceWorker.getRegistration();
      if (!reg) {
        reg = await Promise.race([
          navigator.serviceWorker.ready,
          new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), 1200)),
        ]);
      }
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag: `klipfoto-${Date.now()}`,
          renotify: true,
        } as NotificationOptions);
        return true;
      }
    }
    new Notification(title, {
      body,
      icon: '/pwa-192x192.png',
    });
    return true;
  } catch {
    return false;
  }
}
