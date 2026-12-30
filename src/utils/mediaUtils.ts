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

function getCapacitorObject(): {
  isNativePlatform?: () => boolean;
  Plugins?: {LocalNotifications?: NativeLocalNotificationsPlugin};
} | undefined {
  if (typeof window === 'undefined') return undefined;
  return (
    window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: {LocalNotifications?: NativeLocalNotificationsPlugin};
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
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  return true;
}

/**
 * Shares or saves a file via the OS native share sheet (works reliably on Android WebView/Capacitor & iOS
 * where synthetic blob <a download> clicks may be ignored).
 */
export async function shareFileNative(
  blob: Blob,
  filename: string,
  title?: string,
): Promise<'shared' | 'unsupported' | 'aborted'> {
  if (!blob || blob.size === 0) return 'unsupported';
  const safeName = sanitizeFilename(filename);
  const file = new File([blob], safeName, {type: blob.type || 'application/octet-stream'});

  if (typeof navigator.share === 'function' && typeof navigator.canShare === 'function') {
    try {
      if (navigator.canShare({files: [file]})) {
        await navigator.share({
          files: [file],
          title: title || safeName,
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

/**
 * Saves edited photo/media to Gallery via native share sheet when supported on mobile,
 * otherwise triggers a standard local file download.
 */
export async function saveToGalleryOrDownload(
  blob: Blob,
  filename: string,
): Promise<'shared' | 'downloaded'> {
  const isTouchMobile = /android|iphone|ipad|ipod/i.test(navigator.userAgent);
  const safeName = sanitizeFilename(filename);

  if (isTouchMobile || isNativeCapacitor()) {
    const shareResult = await shareFileNative(blob, safeName, safeName);
    if (shareResult === 'shared' || shareResult === 'aborted') {
      return 'shared';
    }
  }

  downloadBlob(blob, safeName);
  return 'downloaded';
}

/**
 * Sends a converted video/audio/photo directly to WhatsApp:
 * - On mobile/browsers supporting Web Share Level 2 files, opens native share sheet so user can tap WhatsApp directly.
 * - On desktop/fallback, downloads the file and opens WhatsApp share link with caption text.
 */
export async function shareToWhatsApp(
  blob: Blob,
  filename: string,
  captionText: string,
): Promise<'native' | 'link'> {
  const safeName = sanitizeFilename(filename);
  const file = new File([blob], safeName, {type: blob.type || 'application/octet-stream'});

  if (typeof navigator.share === 'function' && typeof navigator.canShare === 'function') {
    try {
      if (navigator.canShare({files: [file]})) {
        await navigator.share({
          files: [file],
          title: safeName,
          text: captionText,
        });
        return 'native';
      }
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') {
        return 'native';
      }
    }
  }

  downloadBlob(blob, safeName);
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
            iconColor: '#2563EB',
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
