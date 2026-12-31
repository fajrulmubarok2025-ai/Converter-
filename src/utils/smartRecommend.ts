import type {
  AspectRatioOption,
  AudioBitrateOption,
  ColorAdjustments,
  CompressionPreset,
  CropFitMode,
  DownloaderInfoResponse,
  OutputFormat,
  ResolutionOption,
  SelectedVideoItem,
} from '../types';
import {formatBytes} from './mediaUtils';

export interface VideoRecommendation {
  id: string;
  title: string;
  reason: string;
  actionLabel: string;
  kind: 'preset' | 'split30' | 'merge';
  itemId?: string;
  preset?: {
    outputFormat?: OutputFormat;
    compression?: CompressionPreset;
    resolution?: ResolutionOption;
    audioBitrate?: AudioBitrateOption;
    aspectRatio?: AspectRatioOption;
    cropMode?: CropFitMode;
  };
}

export interface PhotoMetrics {
  avgLuma: number;
  contrastStd: number;
  avgSat: number;
  warmthDelta: number;
  width: number;
  height: number;
  fileSize: number;
}

export interface PhotoRecommendation {
  id: string;
  title: string;
  reason: string;
  actionLabel: string;
  kind: 'adjust' | 'export' | 'crop';
  adjustments?: Partial<ColorAdjustments>;
  exportConfig?: {
    format?: 'image/jpeg' | 'image/png' | 'image/webp';
    res?: 'original' | 'fhd' | 'hd' | 'social' | 'compact';
    quality?: number;
    targetSize?: 'auto' | '500k' | '1m' | '2m';
  };
  cropPreset?: {
    id: string;
    ratio: number | null;
  };
}

export interface PhotoAnalysisResult {
  metrics: PhotoMetrics;
  summary: string;
  needsEnhance: boolean;
  enhanceAdjustments: Partial<ColorAdjustments>;
  recommendations: PhotoRecommendation[];
}

export interface LinkRecommendation {
  id: string;
  title: string;
  reason: string;
  actionLabel: string;
  mode: 'video' | 'audio';
  videoQuality?: string;
  audioBitrate?: AudioBitrateOption;
  preferDirectBrowser?: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function isAudio(file: File): boolean {
  return file.type.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|aac|flac)$/i.test(file.name);
}

/**
 * Generates automatic, deterministic editing recommendations for selected video/audio items.
 */
export function analyzeVideoRecommendations(
  items: SelectedVideoItem[],
  currentFormat: OutputFormat,
  isIndonesian: boolean,
): VideoRecommendation[] {
  if (items.length === 0) return [];
  const recs: VideoRecommendation[] = [];

  const videos = items.filter((it) => !isAudio(it.file));
  const audios = items.filter((it) => isAudio(it.file));
  const totalSize = items.reduce((s, it) => s + it.file.size, 0);

  // 1) Multiple videos -> recommend merging with transitions
  if (videos.length >= 2) {
    recs.push({
      id: 'merge',
      title: isIndonesian ? `Gabung ${videos.length} video` : `Merge ${videos.length} videos`,
      reason: isIndonesian
        ? 'Satukan jadi satu MP4 mulus dengan transisi otomatis.'
        : 'Combine into one smooth MP4 with transitions.',
      actionLabel: isIndonesian ? 'Atur Gabung' : 'Open Merge',
      kind: 'merge',
    });
  }

  // 2) Heavy video (> 15 MB) -> recommend WhatsApp compression
  const heavyVideo = videos.find((v) => v.file.size > 15 * 1024 * 1024);
  if (heavyVideo || totalSize > 25 * 1024 * 1024) {
    const refSize = heavyVideo ? heavyVideo.file.size : totalSize;
    recs.push({
      id: 'wa-compress',
      title: isIndonesian ? 'Kompres untuk WhatsApp' : 'Compress for WhatsApp',
      reason: isIndonesian
        ? `Ukuran ${formatBytes(refSize)} cukup besar — perkecil ke MP4 720p agar cepat dikirim.`
        : `File is ${formatBytes(refSize)} — shrink to 720p MP4 for fast sharing.`,
      actionLabel: isIndonesian ? 'Terapkan' : 'Apply',
      kind: 'preset',
      preset: {
        outputFormat: 'mp4',
        compression: 'whatsapp',
        resolution: '720',
      },
    });
  }

  // 3) High resolution (1440p / 4K) -> suggest 1080p balanced
  const highRes = videos.find((v) => Math.max(v.width || 0, v.height || 0) >= 1400);
  if (highRes && !heavyVideo) {
    recs.push({
      id: 'downscale-1080',
      title: isIndonesian ? 'Optimalkan ke 1080p' : 'Optimize to 1080p',
      reason: isIndonesian
        ? `Resolusi tinggi (${highRes.width}×${highRes.height}) — 1080p tetap tajam & lebih ringan.`
        : `High resolution (${highRes.width}×${highRes.height}) — 1080p keeps sharpness and saves space.`,
      actionLabel: isIndonesian ? 'Terapkan' : 'Apply',
      kind: 'preset',
      preset: {
        outputFormat: 'mp4',
        compression: 'balanced',
        resolution: '1080',
      },
    });
  }

  // 4) Video > 30s -> recommend WhatsApp Status 30s split
  const longVideo = videos.find((v) => (v.duration ?? 0) > 30.5);
  if (longVideo) {
    recs.push({
      id: 'split-30s',
      title: isIndonesian ? 'Potong untuk Status WA (30d)' : 'Split for WA Status (30s)',
      reason: isIndonesian
        ? `Durasi ${Math.round(longVideo.duration || 0)} detik melebihi batas 30 detik Status.`
        : `Duration ${Math.round(longVideo.duration || 0)}s exceeds the 30s Status limit.`,
      actionLabel: isIndonesian ? 'Potong' : 'Split',
      kind: 'split30',
      itemId: longVideo.id,
    });
  }

  // 5) Portrait or Landscape smart ratio preset
  if (videos.length > 0 && currentFormat !== 'mp3') {
    const first = videos[0];
    const w = first.width || 0;
    const h = first.height || 0;
    if (w > 0 && h > 0) {
      if (h > w * 1.15) {
        recs.push({
          id: 'ratio-9-16',
          title: isIndonesian ? 'Preset Reels / Status 9:16' : 'Reels / Status 9:16 Preset',
          reason: isIndonesian
            ? 'Video terdeteksi vertikal — pas untuk TikTok, Reels & Status.'
            : 'Portrait video detected — fits TikTok, Reels & Status.',
          actionLabel: isIndonesian ? 'Terapkan' : 'Apply',
          kind: 'preset',
          preset: {
            outputFormat: 'mp4',
            aspectRatio: '9:16',
            cropMode: 'fill',
            resolution: '720',
          },
        });
      } else if (w > h * 1.15) {
        recs.push({
          id: 'ratio-16-9',
          title: isIndonesian ? 'Preset YouTube 16:9' : 'YouTube 16:9 Preset',
          reason: isIndonesian
            ? 'Video terdeteksi mendatar — cocok untuk layar penuh 16:9.'
            : 'Landscape video detected — ideal for 16:9 playback.',
          actionLabel: isIndonesian ? 'Terapkan' : 'Apply',
          kind: 'preset',
          preset: {
            outputFormat: 'mp4',
            aspectRatio: '16:9',
            cropMode: 'fit',
            compression: 'balanced',
          },
        });
      }
    }
  }

  // 6) Audio files or long video -> suggest MP3 extraction
  if (audios.length > 0 && currentFormat !== 'mp3') {
    recs.push({
      id: 'audio-mp3',
      title: isIndonesian ? 'Ubah ke MP3 192 kbps' : 'Convert to MP3 192 kbps',
      reason: isIndonesian
        ? 'File audio terdeteksi — MP3 kompatibel di semua HP & pemutar.'
        : 'Audio file detected — MP3 plays cleanly on every device.',
      actionLabel: isIndonesian ? 'Pilih MP3' : 'Use MP3',
      kind: 'preset',
      preset: {
        outputFormat: 'mp3',
        audioBitrate: '192',
      },
    });
  }

  return recs.slice(0, 4);
}

/**
 * Samples pixel luminance, contrast, saturation, and warmth from an HTMLImageElement
 * on a tiny offscreen canvas (<160px edge) and produces real auto-enhance adjustments.
 */
export function analyzePhotoRecommendations(
  img: HTMLImageElement,
  fileSize: number,
  isIndonesian: boolean,
): PhotoAnalysisResult | null {
  const nw = img.naturalWidth;
  const nh = img.naturalHeight;
  if (!nw || !nh) return null;

  const maxSample = 140;
  const scale = Math.min(1, maxSample / Math.max(nw, nh));
  const sw = Math.max(8, Math.round(nw * scale));
  const sh = Math.max(8, Math.round(nh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  if (!ctx) return null;

  try {
    ctx.drawImage(img, 0, 0, sw, sh);
    const data = ctx.getImageData(0, 0, sw, sh).data;
    const totalPixels = sw * sh;

    let sumLuma = 0;
    let sumLumaSq = 0;
    let sumSat = 0;
    let sumRB = 0;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      sumLuma += luma;
      sumLumaSq += luma * luma;
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      sumSat += mx > 0 ? (mx - mn) / mx : 0;
      sumRB += r - b;
    }

    const avgLuma = sumLuma / totalPixels;
    const variance = Math.max(0, sumLumaSq / totalPixels - avgLuma * avgLuma);
    const contrastStd = Math.sqrt(variance);
    const avgSat = sumSat / totalPixels;
    const warmthDelta = sumRB / totalPixels;

    const enhance: Partial<ColorAdjustments> = {};
    const conditions: string[] = [];

    // Brightness / exposure tuning
    if (avgLuma < 92) {
      enhance.brightness = Math.round(clamp((118 - avgLuma) * 0.45, 8, 28));
      enhance.exposure = Math.round(clamp((105 - avgLuma) * 0.28, 4, 18));
      conditions.push(isIndonesian ? 'agak gelap' : 'underexposed');
    } else if (avgLuma > 182) {
      enhance.brightness = -Math.round(clamp((avgLuma - 165) * 0.42, 6, 22));
      conditions.push(isIndonesian ? 'terlalu terang' : 'overexposed');
    }

    // Contrast tuning
    if (contrastStd < 46) {
      enhance.contrast = Math.round(clamp((54 - contrastStd) * 0.72, 10, 26));
      conditions.push(isIndonesian ? 'kontras rendah' : 'low contrast');
    }

    // Saturation tuning
    if (avgSat < 0.22) {
      enhance.saturation = Math.round(clamp((0.3 - avgSat) * 95, 8, 24));
      conditions.push(isIndonesian ? 'warna lembut/pucat' : 'muted colors');
    }

    // Subtle color cast correction
    if (warmthDelta < -18) {
      enhance.warmth = Math.round(clamp((-warmthDelta - 10) * 0.35, 6, 16));
      conditions.push(isIndonesian ? 'agak kebiruan' : 'cool tint');
    } else if (warmthDelta > 38) {
      enhance.warmth = -Math.round(clamp((warmthDelta - 28) * 0.3, 6, 14));
      conditions.push(isIndonesian ? 'terlalu hangat' : 'warm tint');
    }

    const needsEnhance = Object.keys(enhance).length > 0;
    const summary =
      conditions.length > 0
        ? isIndonesian
          ? `Terdeteksi: ${conditions.join(', ')}`
          : `Detected: ${conditions.join(', ')}`
        : isIndonesian
          ? 'Pencahayaan & warna sudah seimbang'
          : 'Lighting & color look well balanced';

    const recommendations: PhotoRecommendation[] = [];

    if (needsEnhance) {
      recommendations.push({
        id: 'auto-enhance',
        title: isIndonesian ? 'Tingkatkan Otomatis' : 'Auto Enhance',
        reason: summary,
        actionLabel: isIndonesian ? 'Terapkan' : 'Apply',
        kind: 'adjust',
        adjustments: enhance,
      });
    } else {
      recommendations.push({
        id: 'gentle-pop',
        title: isIndonesian ? 'Sentuhan Cerah Alami' : 'Natural Crisp Pop',
        reason: isIndonesian
          ? 'Foto sudah seimbang — sedikit ketajaman kontras & warna membuatnya lebih hidup.'
          : 'Balanced photo — a subtle contrast and color boost adds crispness.',
        actionLabel: isIndonesian ? 'Coba' : 'Try',
        kind: 'adjust',
        adjustments: {contrast: 8, saturation: 8},
      });
    }

    // Size / Resolution optimization suggestion
    if (fileSize > 1.6 * 1024 * 1024 || Math.max(nw, nh) > 2560) {
      recommendations.push({
        id: 'optimize-size',
        title: isIndonesian ? 'Hemat Ukuran (WebP / FHD)' : 'Optimize Size (WebP / FHD)',
        reason: isIndonesian
          ? `${nw}×${nh} px${fileSize ? ` · ${formatBytes(fileSize)}` : ''} — ideal diperkecil ke Full HD agar ringan.`
          : `${nw}×${nh} px${fileSize ? ` · ${formatBytes(fileSize)}` : ''} — ideal to resize to Full HD.`,
        actionLabel: isIndonesian ? 'Atur Ekspor' : 'Set Export',
        kind: 'export',
        exportConfig: {
          format: 'image/webp',
          res: 'fhd',
          quality: 86,
          targetSize: 'auto',
        },
      });
    }

    // Social crop suggestion
    const ratio = nw / nh;
    if (ratio > 1.55) {
      recommendations.push({
        id: 'crop-4-5',
        title: isIndonesian ? 'Crop IG Feed 4:5' : 'IG Feed 4:5 Crop',
        reason: isIndonesian
          ? 'Foto lebar — crop 4:5 tampil lebih besar di feed Instagram.'
          : 'Wide photo — 4:5 crop looks larger in Instagram feed.',
        actionLabel: '4:5',
        kind: 'crop',
        cropPreset: {id: '4:5', ratio: 4 / 5},
      });
    } else if (ratio < 0.72) {
      recommendations.push({
        id: 'crop-9-16',
        title: isIndonesian ? 'Pas Story / Status 9:16' : 'Story / Status 9:16',
        reason: isIndonesian
          ? 'Foto vertikal — pas untuk layar penuh Story & Status WA.'
          : 'Tall photo — great for full-screen Story & WA Status.',
        actionLabel: '9:16',
        kind: 'crop',
        cropPreset: {id: '9:16', ratio: 9 / 16},
      });
    }

    return {
      metrics: {
        avgLuma: Math.round(avgLuma),
        contrastStd: Math.round(contrastStd),
        avgSat: Math.round(avgSat * 100),
        warmthDelta: Math.round(warmthDelta),
        width: nw,
        height: nh,
        fileSize,
      },
      summary,
      needsEnhance,
      enhanceAdjustments: enhance,
      recommendations: recommendations.slice(0, 3),
    };
  } catch {
    return null;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Suggests the best download format & quality based on inspected link metadata.
 */
export function analyzeLinkRecommendation(
  info: DownloaderInfoResponse,
  isNative: boolean,
  isIndonesian: boolean,
): LinkRecommendation | null {
  if (!info.downloadReady) return null;

  if (info.audioOnly || info.platform === 'soundcloud') {
    return {
      id: 'dl-audio-best',
      title: isIndonesian ? 'Saran: MP3 192 kbps' : 'Tip: MP3 192 kbps',
      reason: isIndonesian
        ? 'Suara jernih dengan ukuran file ringan di HP.'
        : 'Clear audio with a compact mobile file size.',
      actionLabel: isIndonesian ? 'Pakai' : 'Use',
      mode: 'audio',
      audioBitrate: '192',
    };
  }

  if (info.isDirect && (info.fileSize ?? 0) > 45 * 1024 * 1024 && !isNative) {
    return {
      id: 'dl-direct-browser',
      title: isIndonesian ? 'Saran: Unduh via Browser' : 'Tip: Browser Download',
      reason: isIndonesian
        ? `File besar (${formatBytes(info.fileSize || 0)}) — lebih stabil lewat pengelola unduhan browser.`
        : `Large file (${formatBytes(info.fileSize || 0)}) — smoother via browser download manager.`,
      actionLabel: isIndonesian ? 'Unduh' : 'Download',
      mode: 'video',
      preferDirectBrowser: true,
    };
  }

  if ((info.duration ?? 0) > 600) {
    return {
      id: 'dl-long-video',
      title: isIndonesian ? 'Saran: 720p atau MP3' : 'Tip: 720p or MP3',
      reason: isIndonesian
        ? `Video panjang (${Math.round((info.duration || 0) / 60)} menit) — 720p lebih cepat diunduh & hemat memori.`
        : `Long video (${Math.round((info.duration || 0) / 60)} min) — 720p downloads faster & saves storage.`,
      actionLabel: '720p',
      mode: 'video',
      videoQuality: info.qualities.includes('720') ? '720' : info.qualities[0] || 'best',
    };
  }

  if ((info.duration ?? 0) > 0 && (info.duration ?? 0) <= 65) {
    const bestQ = info.qualities.includes('1080')
      ? '1080'
      : info.qualities.includes('720')
        ? '720'
        : 'best';
    return {
      id: 'dl-short-clip',
      title: isIndonesian
        ? `Saran: MP4 ${bestQ === 'best' ? 'Terbaik' : `${bestQ}p`}`
        : `Tip: MP4 ${bestQ === 'best' ? 'Best' : `${bestQ}p`}`,
      reason: isIndonesian
        ? 'Klip singkat — kualitas tinggi tetap ringan untuk Status & Reels.'
        : 'Short clip — high quality stays compact for Status & Reels.',
      actionLabel: isIndonesian ? 'Pakai' : 'Use',
      mode: 'video',
      videoQuality: bestQ,
    };
  }

  return null;
}
