import type {AspectRatioOption, CropFitMode, ResolutionOption} from '../types';

export interface VideoMetaResult {
  width: number;
  height: number;
  duration: number;
  thumbUrl?: string;
}

export function parseAspectRatio(option: AspectRatioOption): number | null {
  switch (option) {
    case '16:9':
      return 16 / 9;
    case '9:16':
      return 9 / 16;
    case '1:1':
      return 1;
    case '4:5':
      return 4 / 5;
    case 'original':
    default:
      return null;
  }
}

export function formatDuration(seconds: number | undefined): string {
  if (!Number.isFinite(seconds) || !seconds || seconds <= 0) return '0:00';
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function makeEven(n: number): number {
  return Math.max(2, Math.floor(n / 2) * 2);
}

export interface CropSourceRect {
  /** Source crop rectangle in pixels relative to srcW x srcH */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  /** Output canvas dimensions (even integers) */
  outW: number;
  outH: number;
  /** Where to draw source inside output canvas (differs in 'fit' letterbox mode) */
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

/**
 * Computes exact even-pixel crop & output dimensions for both Canvas MediaRecorder
 * and FFmpeg preview overlays so previews always match exported videos pixel-for-pixel.
 */
export function computeAspectGeometry(
  srcW: number,
  srcH: number,
  aspectRatio: AspectRatioOption,
  cropMode: CropFitMode,
  offsetX = 0.5,
  offsetY = 0.5,
  maxResolution: ResolutionOption = 'original',
  isWhatsAppPreset = false,
): CropSourceRect {
  const safeW = Math.max(2, srcW || 640);
  const safeH = Math.max(2, srcH || 360);
  const clampedX = Math.max(0, Math.min(1, offsetX));
  const clampedY = Math.max(0, Math.min(1, offsetY));
  const targetRatio = parseAspectRatio(aspectRatio);

  const maxH =
    maxResolution === 'original'
      ? isWhatsAppPreset
        ? Math.min(safeH, 720)
        : safeH
      : Number(maxResolution);

  if (!targetRatio) {
    const scale = maxH < safeH ? maxH / safeH : 1;
    const outW = makeEven(safeW * scale);
    const outH = makeEven(safeH * scale);
    return {
      sx: 0,
      sy: 0,
      sw: safeW,
      sh: safeH,
      outW,
      outH,
      dx: 0,
      dy: 0,
      dw: outW,
      dh: outH,
    };
  }

  const srcRatio = safeW / safeH;

  if (cropMode === 'fill') {
    let sw = safeW;
    let sh = safeH;
    let sx = 0;
    let sy = 0;

    if (srcRatio > targetRatio) {
      sh = safeH;
      sw = Math.min(safeW, makeEven(safeH * targetRatio));
      sx = makeEven((safeW - sw) * clampedX);
      if (sx + sw > safeW) sx = Math.max(0, safeW - sw);
    } else if (srcRatio < targetRatio) {
      sw = safeW;
      sh = Math.min(safeH, makeEven(safeW / targetRatio));
      sy = makeEven((safeH - sh) * clampedY);
      if (sy + sh > safeH) sy = Math.max(0, safeH - sh);
    }

    const scale = maxH < sh ? maxH / sh : 1;
    const outW = makeEven(sw * scale);
    const outH = makeEven(sh * scale);

    return {
      sx,
      sy,
      sw,
      sh,
      outW,
      outH,
      dx: 0,
      dy: 0,
      dw: outW,
      dh: outH,
    };
  }

  // Fit / letterbox mode: keep entire source visible inside target aspect ratio canvas
  const baseLong = Math.min(Math.max(safeW, safeH), maxResolution === 'original' ? 1280 : Math.max(maxH, 1280));
  let outW: number;
  let outH: number;
  if (targetRatio >= 1) {
    outW = makeEven(baseLong);
    outH = makeEven(baseLong / targetRatio);
    if (maxResolution !== 'original' && outH > maxH) {
      const s = maxH / outH;
      outW = makeEven(outW * s);
      outH = makeEven(maxH);
    }
  } else {
    outH = makeEven(Math.min(baseLong, maxResolution === 'original' ? 1280 : maxH));
    outW = makeEven(outH * targetRatio);
  }

  const fitScale = Math.min(outW / safeW, outH / safeH);
  const dw = makeEven(safeW * fitScale);
  const dh = makeEven(safeH * fitScale);
  const dx = Math.round((outW - dw) / 2);
  const dy = Math.round((outH - dh) / 2);

  return {
    sx: 0,
    sy: 0,
    sw: safeW,
    sh: safeH,
    outW,
    outH,
    dx,
    dy,
    dw,
    dh,
  };
}

/**
 * Probes a video/audio file for dimensions, duration, and a small preview thumbnail.
 */
export async function probeVideoMetadata(file: File): Promise<VideoMetaResult> {
  const isAudio = file.type.startsWith('audio/') || /\.(mp3|wav|m4a|ogg)$/i.test(file.name);
  const url = URL.createObjectURL(file);

  if (isAudio) {
    const audio = document.createElement('audio');
    audio.preload = 'metadata';
    audio.src = url;
    try {
      const duration = await new Promise<number>((resolve) => {
        const timer = window.setTimeout(() => resolve(0), 3500);
        audio.onloadedmetadata = () => {
          window.clearTimeout(timer);
          resolve(Number.isFinite(audio.duration) ? audio.duration : 0);
        };
        audio.onerror = () => {
          window.clearTimeout(timer);
          resolve(0);
        };
      });
      return {width: 0, height: 0, duration};
    } finally {
      audio.src = '';
      URL.revokeObjectURL(url);
    }
  }

  const video = document.createElement('video');
  video.preload = 'metadata';
  video.muted = true;
  video.playsInline = true;
  video.src = url;

  try {
    const meta = await new Promise<{width: number; height: number; duration: number}>((resolve) => {
      const timer = window.setTimeout(() => resolve({width: 0, height: 0, duration: 0}), 4500);
      video.onloadedmetadata = () => {
        window.clearTimeout(timer);
        resolve({
          width: video.videoWidth || 0,
          height: video.videoHeight || 0,
          duration: Number.isFinite(video.duration) ? video.duration : 0,
        });
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        resolve({width: 0, height: 0, duration: 0});
      };
    });

    let thumbUrl: string | undefined;
    if (meta.width > 0 && meta.height > 0) {
      try {
        const seekTime = meta.duration > 1 ? Math.min(1, meta.duration * 0.12) : 0;
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(resolve, 1800);
          video.onseeked = () => {
            window.clearTimeout(timer);
            resolve();
          };
          video.onerror = () => {
            window.clearTimeout(timer);
            resolve();
          };
          try {
            video.currentTime = seekTime;
          } catch {
            window.clearTimeout(timer);
            resolve();
          }
        });

        const canvas = document.createElement('canvas');
        const maxSide = 480;
        const scale = Math.min(1, maxSide / Math.max(meta.width, meta.height));
        canvas.width = Math.max(1, Math.round(meta.width * scale));
        canvas.height = Math.max(1, Math.round(meta.height * scale));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          thumbUrl = canvas.toDataURL('image/jpeg', 0.78);
        }
        canvas.width = 0;
        canvas.height = 0;
      } catch {
        // Thumbnail optional if codec restricted
      }
    }

    return {...meta, thumbUrl};
  } finally {
    video.pause();
    video.src = '';
    URL.revokeObjectURL(url);
  }
}

/**
 * Captures a crisp JPEG frame from a video File or Blob so it can be edited directly in PhotoEditor.
 */
export async function captureVideoFrameAsFile(
  source: Blob,
  baseName: string,
  seekTimeSec?: number,
): Promise<File> {
  const url = URL.createObjectURL(source);
  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  video.src = url;

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('Video frame load timeout')), 6000);
      video.onloadedmetadata = () => {
        window.clearTimeout(timer);
        if (!video.videoWidth || !video.videoHeight) {
          reject(new Error('Video frame dimensions unavailable'));
          return;
        }
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('Could not decode video'));
      };
    });

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const target =
      typeof seekTimeSec === 'number' && seekTimeSec >= 0 && seekTimeSec <= duration
        ? seekTimeSec
        : duration > 0.8
          ? Math.min(1.0, duration * 0.15)
          : 0;

    if (target > 0.02) {
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 2000);
        const onSeeked = () => {
          window.clearTimeout(timer);
          video.removeEventListener('seeked', onSeeked);
          resolve();
        };
        video.addEventListener('seeked', onSeeked);
        try {
          video.currentTime = target;
        } catch {
          window.clearTimeout(timer);
          resolve();
        }
      });
    }

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas context unavailable');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b && b.size > 0 ? resolve(b) : reject(new Error('Empty frame'))),
        'image/jpeg',
        0.92,
      );
    });
    canvas.width = 0;
    canvas.height = 0;

    const cleanBase = baseName.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 50) || 'frame';
    return new File([blob], `${cleanBase}-frame.jpg`, {type: 'image/jpeg'});
  } finally {
    video.pause();
    video.src = '';
    URL.revokeObjectURL(url);
  }
}

