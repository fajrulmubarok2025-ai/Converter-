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
    const rtf = new Intl.RelativeTimeFormat(locale === 'id' ? 'id-ID' : locale === 'ms' ? 'ms-MY' : locale === 'es' ? 'es-ES' : 'en-US', {
      numeric: 'auto',
    });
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

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Saves edited photo/media to Gallery via native share sheet when supported on mobile,
 * otherwise triggers a standard local file download.
 */
export async function saveToGalleryOrDownload(blob: Blob, filename: string): Promise<'shared' | 'downloaded'> {
  const isTouchMobile = /android|iphone|ipad|ipod/i.test(navigator.userAgent);
  const file = new File([blob], filename, {type: blob.type || 'application/octet-stream'});

  if (isTouchMobile && typeof navigator.canShare === 'function' && navigator.canShare({files: [file]})) {
    try {
      await navigator.share({
        files: [file],
        title: filename,
      });
      return 'shared';
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') {
        return 'shared';
      }
    }
  }

  downloadBlob(blob, filename);
  return 'downloaded';
}

/**
 * Sends a converted video/audio/photo directly to WhatsApp:
 * - On mobile/browsers supporting Web Share Level 2 files, opens native share sheet so user can tap WhatsApp directly.
 * - On desktop/fallback, downloads the file and opens WhatsApp share link with caption text.
 */
export async function shareToWhatsApp(blob: Blob, filename: string, captionText: string): Promise<'native' | 'link'> {
  const file = new File([blob], filename, {type: blob.type || 'application/octet-stream'});

  if (typeof navigator.share === 'function' && typeof navigator.canShare === 'function') {
    try {
      if (navigator.canShare({files: [file]})) {
        await navigator.share({
          files: [file],
          title: filename,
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

  // Fallback for desktop browsers: download the file first & open wa.me compose link in a new anchor tab
  downloadBlob(blob, filename);
  const waUrl = `https://wa.me/?text=${encodeURIComponent(captionText)}`;
  const a = document.createElement('a');
  a.href = waUrl;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  a.remove();
  return 'link';
}

export type NotificationStatus = 'granted' | 'denied' | 'default' | 'unsupported';

export function getNotificationStatus(): NotificationStatus {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestNotificationPermission(): Promise<NotificationStatus> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    const result = await Notification.requestPermission();
    return result;
  } catch {
    return Notification.permission;
  }
}

export async function showCompletionNotification(title: string, body: string): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag: `klipfoto-${Date.now()}`,
          renotify: true,
        } as NotificationOptions);
        return;
      }
    }
    new Notification(title, {
      body,
      icon: '/pwa-192x192.png',
    });
  } catch {
    // Notification silently skipped if OS blocks it
  }
}
