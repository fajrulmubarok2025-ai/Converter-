import type {
  BlurRegion,
  ColorAdjustments,
  EditorLayer,
  FilterPresetId,
  PhotoEditState,
  PhotoFrameId,
  WatermarkConfig,
} from '../types';

export const DEFAULT_ADJUSTMENTS: ColorAdjustments = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  warmth: 0,
  exposure: 0,
  vignette: 0,
  blur: 0,
};

export const DEFAULT_EDIT_STATE: PhotoEditState = {
  filter: 'original',
  filterIntensity: 100,
  adjustments: {...DEFAULT_ADJUSTMENTS},
  rotation90: 0,
  straighten: 0,
  flipX: false,
  flipY: false,
  crop: {x: 0, y: 0, w: 1, h: 1},
  aspectPreset: 'free',
  frame: 'none',
  pasFotoBg: '',
  watermark: {enabled: false, type: 'text', text: 'KlipFoto', imageScale: 0.16, position: 'bottom-right', opacity: 0.8},
  blurRegions: [],
  layers: [],
};

export interface FilterDefinition {
  id: FilterPresetId;
  brightness: number;
  contrast: number;
  saturate: number;
  sepia: number;
  hueRotate: number;
  grayscale: number;
}

export const FILTER_PRESETS: FilterDefinition[] = [
  {id: 'original', brightness: 100, contrast: 100, saturate: 100, sepia: 0, hueRotate: 0, grayscale: 0},
  {id: 'vivid', brightness: 106, contrast: 112, saturate: 135, sepia: 0, hueRotate: 0, grayscale: 0},
  {id: 'warm', brightness: 104, contrast: 105, saturate: 112, sepia: 24, hueRotate: -6, grayscale: 0},
  {id: 'cool', brightness: 102, contrast: 108, saturate: 95, sepia: 0, hueRotate: 12, grayscale: 0},
  {id: 'vintage', brightness: 98, contrast: 92, saturate: 78, sepia: 42, hueRotate: -4, grayscale: 0},
  {id: 'bw', brightness: 103, contrast: 118, saturate: 0, sepia: 0, hueRotate: 0, grayscale: 100},
  {id: 'dramatic', brightness: 92, contrast: 136, saturate: 88, sepia: 10, hueRotate: 0, grayscale: 0},
  {id: 'matte', brightness: 106, contrast: 84, saturate: 86, sepia: 14, hueRotate: 0, grayscale: 0},
  {id: 'golden', brightness: 108, contrast: 106, saturate: 124, sepia: 30, hueRotate: -10, grayscale: 0},
  {id: 'soft', brightness: 110, contrast: 90, saturate: 92, sepia: 6, hueRotate: 0, grayscale: 0},
];

export function buildCssFilter(state: PhotoEditState): string {
  const preset = FILTER_PRESETS.find((f) => f.id === state.filter) || FILTER_PRESETS[0];
  const mix = state.filterIntensity / 100;

  const lerp = (base: number, target: number) => base + (target - base) * mix;

  const adj = state.adjustments;
  const expFactor = 1 + adj.exposure / 200;
  const brightFactor = (1 + adj.brightness / 100) * expFactor;
  const contrastFactor = 1 + adj.contrast / 100;
  const satFactor = Math.max(0, 1 + adj.saturation / 100);
  const warmthSepia = Math.max(0, adj.warmth * 0.45);
  const coolHue = adj.warmth < 0 ? Math.abs(adj.warmth) * 0.35 : 0;

  const brightness = Math.max(10, Math.round(lerp(100, preset.brightness) * brightFactor));
  const contrast = Math.max(10, Math.round(lerp(100, preset.contrast) * contrastFactor));
  const saturate = Math.max(0, Math.round(lerp(100, preset.saturate) * satFactor));
  const sepia = Math.min(100, Math.max(0, Math.round(lerp(0, preset.sepia) + warmthSepia)));
  const hueRotate = Math.round(lerp(0, preset.hueRotate) + coolHue);
  const grayscale = Math.min(100, Math.max(0, Math.round(lerp(0, preset.grayscale))));
  const blur = adj.blur > 0 ? ` blur(${(adj.blur * 0.6).toFixed(1)}px)` : '';

  return `brightness(${brightness}%) contrast(${contrast}%) saturate(${saturate}%) sepia(${sepia}%) hue-rotate(${hueRotate}deg) grayscale(${grayscale}%)${blur}`;
}

export function buildPreviewFilterOnly(id: FilterPresetId): string {
  const p = FILTER_PRESETS.find((f) => f.id === id) || FILTER_PRESETS[0];
  return `brightness(${p.brightness}%) contrast(${p.contrast}%) saturate(${p.saturate}%) sepia(${p.sepia}%) hue-rotate(${p.hueRotate}deg) grayscale(${p.grayscale}%)`;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export function getRotatedBounds(imgW: number, imgH: number, rotation90: number) {
  const r = ((rotation90 % 360) + 360) % 360;
  if (r === 90 || r === 270) {
    return {w: imgH, h: imgW};
  }
  return {w: imgW, h: imgH};
}

export function computeOutputDimensions(
  imgW: number,
  imgH: number,
  state: PhotoEditState,
  maxEdge: number | null,
): {width: number; height: number} {
  const rotated = getRotatedBounds(imgW, imgH, state.rotation90);
  const cropW = Math.max(1, rotated.w * state.crop.w);
  const cropH = Math.max(1, rotated.h * state.crop.h);

  const longest = Math.max(cropW, cropH);
  const scale = maxEdge && longest > maxEdge ? maxEdge / longest : 1;
  const baseW = Math.max(1, Math.round(cropW * scale));
  const baseH = Math.max(1, Math.round(cropH * scale));
  return computeFramedCanvasSize(baseW, baseH, state.frame || 'none');
}

function computeFramedCanvasSize(
  innerW: number,
  innerH: number,
  frame: PhotoFrameId,
): {width: number; height: number} {
  if (frame === 'none') return {width: innerW, height: innerH};
  const base = Math.max(innerW, innerH);
  if (frame === 'batik_gold' || frame === 'minimal') {
    const pad = Math.max(18, Math.round(base * 0.055));
    return {width: innerW + pad * 2, height: innerH + pad * 2};
  }
  if (frame === 'polaroid') {
    const padSide = Math.max(18, Math.round(base * 0.05));
    const padBottom = Math.max(52, Math.round(base * 0.16));
    return {width: innerW + padSide * 2, height: innerH + padSide + padBottom};
  }
  if (frame === 'story') {
    const storyH = Math.max(innerH, Math.round((innerW * 16) / 9));
    const storyW = Math.round((storyH * 9) / 16);
    return {width: Math.max(innerW, storyW), height: storyH};
  }
  return {width: innerW, height: innerH};
}

function drawBatikCornerOrnament(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  rotRad: number,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotRad);
  ctx.strokeStyle = '#C99646';
  ctx.fillStyle = '#DFB365';
  ctx.lineWidth = Math.max(1.5, size * 0.07);

  // Corner L-brackets
  ctx.beginPath();
  ctx.moveTo(0, size * 0.95);
  ctx.lineTo(0, 0);
  ctx.lineTo(size * 0.95, 0);
  ctx.stroke();

  // Inner Kawung petal diamond
  ctx.beginPath();
  ctx.moveTo(size * 0.28, size * 0.08);
  ctx.lineTo(size * 0.48, size * 0.28);
  ctx.lineTo(size * 0.28, size * 0.48);
  ctx.lineTo(size * 0.08, size * 0.28);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.arc(size * 0.65, size * 0.2, size * 0.06, 0, Math.PI * 2);
  ctx.arc(size * 0.2, size * 0.65, size * 0.06, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

const watermarkImageCache = new Map<string, HTMLImageElement>();

export function getCachedWatermarkImage(dataUrl?: string): HTMLImageElement | null {
  if (!dataUrl) return null;
  const cached = watermarkImageCache.get(dataUrl);
  if (cached && cached.complete && cached.naturalWidth > 0) return cached;
  return null;
}

export function preloadWatermarkImage(dataUrl: string): Promise<HTMLImageElement | null> {
  const cached = getCachedWatermarkImage(dataUrl);
  if (cached) return Promise.resolve(cached);

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      watermarkImageCache.set(dataUrl, img);
      resolve(img);
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

function drawBlurRegion(
  ctx: CanvasRenderingContext2D,
  sourceCanvas: HTMLCanvasElement,
  region: BlurRegion,
  outW: number,
  outH: number,
  isSelected: boolean,
) {
  const rx = Math.max(0, Math.round(region.x * outW));
  const ry = Math.max(0, Math.round(region.y * outH));
  const rw = Math.max(8, Math.min(outW - rx, Math.round(region.w * outW)));
  const rh = Math.max(8, Math.min(outH - ry, Math.round(region.h * outH)));
  const strength = Math.max(10, Math.min(100, region.strength ?? 65));

  if (region.mode === 'pixelate') {
    const block = Math.max(4, Math.round((Math.min(outW, outH) / 260) * (strength * 0.42)));
    const smallW = Math.max(2, Math.round(rw / block));
    const smallH = Math.max(2, Math.round(rh / block));
    const tmp = document.createElement('canvas');
    tmp.width = smallW;
    tmp.height = smallH;
    const tCtx = tmp.getContext('2d');
    if (tCtx) {
      tCtx.drawImage(sourceCanvas, rx, ry, rw, rh, 0, 0, smallW, smallH);
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(tmp, 0, 0, smallW, smallH, rx, ry, rw, rh);
      ctx.restore();
    }
    tmp.width = 0;
    tmp.height = 0;
  } else {
    const blurPx = Math.max(4, Math.round((Math.min(outW, outH) / 480) * (strength * 0.36)));
    ctx.save();
    ctx.beginPath();
    ctx.rect(rx, ry, rw, rh);
    ctx.clip();
    ctx.filter = `blur(${blurPx}px)`;
    // Slightly overdraw so edges don't bleed clear pixels inward
    ctx.drawImage(sourceCanvas, rx - blurPx, ry - blurPx, rw + blurPx * 2, rh + blurPx * 2, rx - blurPx, ry - blurPx, rw + blurPx * 2, rh + blurPx * 2);
    ctx.filter = 'none';
    ctx.restore();
  }

  if (isSelected) {
    const unit = Math.max(1, Math.max(outW, outH) / 600);
    ctx.save();
    ctx.strokeStyle = '#DFB365';
    ctx.lineWidth = Math.max(2, 2.2 * unit);
    ctx.setLineDash([6 * unit, 4 * unit]);
    ctx.strokeRect(rx, ry, rw, rh);
    ctx.setLineDash([]);
    // Bottom-right resize handle
    const hs = Math.max(12, Math.round(14 * unit));
    ctx.fillStyle = '#DFB365';
    ctx.beginPath();
    ctx.arc(rx + rw, ry + rh, hs / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#140F08';
    ctx.lineWidth = Math.max(1.5, 1.5 * unit);
    ctx.stroke();
    ctx.restore();
  }
}

function drawPhotoWatermark(
  ctx: CanvasRenderingContext2D,
  outW: number,
  outH: number,
  wm?: WatermarkConfig,
) {
  if (!wm?.enabled) return;
  const margin = Math.max(12, Math.round(Math.min(outW, outH) * 0.032));

  if (wm.type === 'image' && wm.imageDataUrl) {
    const logoImg = getCachedWatermarkImage(wm.imageDataUrl);
    if (!logoImg) {
      void preloadWatermarkImage(wm.imageDataUrl);
      return;
    }
    const scale = Math.max(0.08, Math.min(0.35, wm.imageScale ?? 0.16));
    const maxW = Math.max(28, Math.round(Math.min(outW, outH) * scale));
    const ratio = logoImg.naturalWidth / Math.max(1, logoImg.naturalHeight);
    const drawW = ratio >= 1 ? maxW : Math.round(maxW * ratio);
    const drawH = ratio >= 1 ? Math.round(maxW / ratio) : maxW;
    const x = wm.position.includes('left') ? margin : outW - margin - drawW;
    const y = wm.position.includes('top') ? margin : outH - margin - drawH;
    ctx.save();
    ctx.globalAlpha = Math.max(0.2, Math.min(1, wm.opacity ?? 0.85));
    ctx.drawImage(logoImg, x, y, drawW, drawH);
    ctx.restore();
    return;
  }

  const text = wm.text.trim();
  if (!text) return;

  const fontSize = Math.max(12, Math.round(Math.min(outW, outH) * 0.036));
  const padX = Math.round(fontSize * 0.55);
  const padY = Math.round(fontSize * 0.28);

  ctx.save();
  ctx.globalAlpha = Math.max(0.2, Math.min(1, wm.opacity ?? 0.8));
  ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
  const textW = ctx.measureText(text).width;
  const pillW = Math.min(outW - margin * 2, textW + padX * 2);
  const pillH = fontSize + padY * 2;
  const x = wm.position.includes('left') ? margin : outW - margin - pillW;
  const y = wm.position.includes('top') ? margin : outH - margin - pillH;

  ctx.fillStyle = 'rgba(18, 13, 8, 0.55)';
  drawRoundedRect(ctx, x, y, pillW, pillH, Math.min(pillH / 2, fontSize * 0.36));
  ctx.fill();

  ctx.fillStyle = '#FAF3E6';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + padX, y + pillH / 2 + 1, pillW - padX * 2);
  ctx.restore();
}

export function renderPhotoToCanvas(
  img: HTMLImageElement,
  state: PhotoEditState,
  canvas: HTMLCanvasElement,
  options?: {
    maxEdge?: number | null;
    skipCrop?: boolean;
    skipLayers?: boolean;
    selectedLayerId?: string | null;
    selectedBlurId?: string | null;
    compareOriginal?: boolean;
  },
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const imgW = img.naturalWidth || img.width;
  const imgH = img.naturalHeight || img.height;
  if (!imgW || !imgH) return;

  const rotated = getRotatedBounds(imgW, imgH, state.rotation90);
  const skipCrop = options?.skipCrop ?? false;
  const compareOriginal = options?.compareOriginal ?? false;

  // Step 1: draw rotated + flipped + filtered full frame onto an offscreen canvas
  const offW = rotated.w;
  const offH = rotated.h;

  // Determine target scale so previews stay fast and exports keep full crispness
  const maxDim = options?.maxEdge ?? null;
  const effectiveCrop = skipCrop ? {x: 0, y: 0, w: 1, h: 1} : state.crop;

  const cropSrcX = effectiveCrop.x * offW;
  const cropSrcY = effectiveCrop.y * offH;
  const cropSrcW = Math.max(1, effectiveCrop.w * offW);
  const cropSrcH = Math.max(1, effectiveCrop.h * offH);

  const longestOut = Math.max(cropSrcW, cropSrcH);
  const scale = maxDim && longestOut > maxDim ? maxDim / longestOut : 1;

  const outW = Math.max(1, Math.round(cropSrcW * scale));
  const outH = Math.max(1, Math.round(cropSrcH * scale));

  canvas.width = outW;
  canvas.height = outH;

  ctx.clearRect(0, 0, outW, outH);
  if (!compareOriginal && state.pasFotoBg) {
    ctx.fillStyle = state.pasFotoBg;
    ctx.fillRect(0, 0, outW, outH);
  }
  ctx.save();

  if (compareOriginal) {
    // Draw untouched image fitted inside the output dimensions
    ctx.drawImage(img, 0, 0, imgW, imgH, 0, 0, outW, outH);
    ctx.restore();
    return;
  }

  // Transform relative to output canvas
  ctx.scale(scale, scale);
  ctx.translate(-cropSrcX, -cropSrcY);

  // Move to center of rotated full frame
  ctx.translate(offW / 2, offH / 2);

  // Apply 90° rotation + straighten angle
  const totalRad = ((state.rotation90 + state.straighten) * Math.PI) / 180;
  ctx.rotate(totalRad);

  // Slight zoom when straightening so corners stay filled
  if (Math.abs(state.straighten) > 0.1) {
    const absRad = (Math.abs(state.straighten) * Math.PI) / 180;
    const zoom = Math.cos(absRad) + Math.sin(absRad) * Math.max(imgW / imgH, imgH / imgW);
    ctx.scale(zoom, zoom);
  }

  // Flip
  ctx.scale(state.flipX ? -1 : 1, state.flipY ? -1 : 1);

  // Apply color filter & adjustments
  ctx.filter = buildCssFilter(state);
  ctx.drawImage(img, -imgW / 2, -imgH / 2, imgW, imgH);
  ctx.filter = 'none';
  ctx.restore();

  // Subtle vignette
  if (state.adjustments.vignette > 0) {
    const strength = state.adjustments.vignette / 100;
    const cx = outW / 2;
    const cy = outH / 2;
    const outerR = Math.hypot(cx, cy);
    const grad = ctx.createRadialGradient(cx, cy, outerR * 0.35, cx, cy, outerR);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, `rgba(0,0,0,${(strength * 0.72).toFixed(3)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, outW, outH);
  }

  // Draw privacy blur/pixelate regions BEFORE text/sticker layers
  const blurRegions = state.blurRegions || [];
  if (!skipCrop && !compareOriginal && blurRegions.length > 0) {
    const snap = document.createElement('canvas');
    snap.width = outW;
    snap.height = outH;
    const sCtx = snap.getContext('2d');
    if (sCtx) {
      sCtx.drawImage(canvas, 0, 0);
      for (const region of blurRegions) {
        drawBlurRegion(ctx, snap, region, outW, outH, options?.selectedBlurId === region.id);
      }
    }
    snap.width = 0;
    snap.height = 0;
  }

  // Draw text & sticker layers
  if (!options?.skipLayers && !skipCrop) {
    for (const layer of state.layers) {
      drawLayer(ctx, layer, outW, outH, options?.selectedLayerId === layer.id);
    }
  }

  // Draw optional watermark on inner photo
  if (!skipCrop && !compareOriginal) {
    drawPhotoWatermark(ctx, outW, outH, state.watermark);
  }

  // Wrap inside ready-made frame (Batik Gold, Polaroid, Minimal, Story 9:16)
  const frame: PhotoFrameId = !skipCrop && !compareOriginal ? state.frame || 'none' : 'none';
  if (frame !== 'none') {
    const inner = document.createElement('canvas');
    inner.width = outW;
    inner.height = outH;
    const innerCtx = inner.getContext('2d');
    if (innerCtx) {
      innerCtx.drawImage(canvas, 0, 0);
      const {width: finalW, height: finalH} = computeFramedCanvasSize(outW, outH, frame);
      canvas.width = finalW;
      canvas.height = finalH;

      if (frame === 'story') {
        // Blurred ambient backdrop
        ctx.save();
        ctx.fillStyle = '#0D111A';
        ctx.fillRect(0, 0, finalW, finalH);
        const bgScale = Math.max(finalW / outW, finalH / outH) * 1.12;
        const bw = outW * bgScale;
        const bh = outH * bgScale;
        ctx.filter = 'blur(28px) brightness(0.55)';
        ctx.drawImage(inner, (finalW - bw) / 2, (finalH - bh) / 2, bw, bh);
        ctx.filter = 'none';
        ctx.restore();

        const fitScale = Math.min((finalW * 0.92) / outW, (finalH * 0.86) / outH);
        const dw = outW * fitScale;
        const dh = outH * fitScale;
        const dx = (finalW - dw) / 2;
        const dy = (finalH - dh) / 2;

        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.45)';
        ctx.shadowBlur = Math.max(16, Math.round(finalW * 0.03));
        ctx.fillStyle = '#000';
        drawRoundedRect(ctx, dx, dy, dw, dh, Math.round(finalW * 0.022));
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.clip();
        ctx.drawImage(inner, dx, dy, dw, dh);
        ctx.restore();

        ctx.save();
        ctx.strokeStyle = 'rgba(223, 179, 101, 0.5)';
        ctx.lineWidth = Math.max(2, Math.round(finalW * 0.004));
        drawRoundedRect(ctx, dx, dy, dw, dh, Math.round(finalW * 0.022));
        ctx.stroke();
        ctx.restore();
      } else if (frame === 'polaroid') {
        const padSide = Math.round((finalW - outW) / 2);
        ctx.fillStyle = '#FAF5EC';
        ctx.fillRect(0, 0, finalW, finalH);
        ctx.save();
        ctx.shadowColor = 'rgba(30,22,16,0.14)';
        ctx.shadowBlur = Math.max(10, Math.round(padSide * 0.35));
        ctx.drawImage(inner, padSide, padSide, outW, outH);
        ctx.restore();
        ctx.strokeStyle = 'rgba(138, 96, 40, 0.16)';
        ctx.lineWidth = 2;
        ctx.strokeRect(padSide, padSide, outW, outH);
      } else if (frame === 'minimal') {
        const pad = Math.round((finalW - outW) / 2);
        ctx.fillStyle = '#FFFDF9';
        ctx.fillRect(0, 0, finalW, finalH);
        ctx.drawImage(inner, pad, pad, outW, outH);
        ctx.strokeStyle = 'rgba(138, 96, 40, 0.18)';
        ctx.lineWidth = Math.max(1.5, Math.round(pad * 0.05));
        ctx.strokeRect(pad - 2, pad - 2, outW + 4, outH + 4);
      } else if (frame === 'batik_gold') {
        const pad = Math.round((finalW - outW) / 2);
        ctx.fillStyle = '#120E0A';
        ctx.fillRect(0, 0, finalW, finalH);

        // Subtle Kawung-inspired border dots along the dark frame
        const step = Math.max(24, Math.round(pad * 0.95));
        ctx.save();
        ctx.fillStyle = 'rgba(223, 179, 101, 0.16)';
        for (let x = step / 2; x < finalW; x += step) {
          ctx.beginPath();
          ctx.arc(x, pad / 2, Math.max(2, pad * 0.07), 0, Math.PI * 2);
          ctx.arc(x, finalH - pad / 2, Math.max(2, pad * 0.07), 0, Math.PI * 2);
          ctx.fill();
        }
        for (let y = step / 2; y < finalH; y += step) {
          ctx.beginPath();
          ctx.arc(pad / 2, y, Math.max(2, pad * 0.07), 0, Math.PI * 2);
          ctx.arc(finalW - pad / 2, y, Math.max(2, pad * 0.07), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();

        // Photo center
        ctx.drawImage(inner, pad, pad, outW, outH);

        // Double antique gold border
        ctx.strokeStyle = '#C99646';
        ctx.lineWidth = Math.max(2, Math.round(pad * 0.065));
        ctx.strokeRect(pad * 0.35, pad * 0.35, finalW - pad * 0.7, finalH - pad * 0.7);
        ctx.lineWidth = Math.max(1.2, Math.round(pad * 0.035));
        ctx.strokeRect(pad - 3, pad - 3, outW + 6, outH + 6);

        // Four Javanese diamond corner ornaments
        const cSize = Math.max(18, Math.round(pad * 0.55));
        const off = Math.round(pad * 0.18);
        drawBatikCornerOrnament(ctx, off, off, cSize, 0);
        drawBatikCornerOrnament(ctx, finalW - off, off, cSize, Math.PI / 2);
        drawBatikCornerOrnament(ctx, finalW - off, finalH - off, cSize, Math.PI);
        drawBatikCornerOrnament(ctx, off, finalH - off, cSize, -Math.PI / 2);
      }

      inner.width = 0;
      inner.height = 0;
    }
  }
}

function drawLayer(
  ctx: CanvasRenderingContext2D,
  layer: EditorLayer,
  outW: number,
  outH: number,
  isSelected: boolean,
) {
  const px = layer.x * outW;
  const py = layer.y * outH;
  const unit = Math.max(outW, outH) / 1000;

  ctx.save();
  ctx.translate(px, py);
  ctx.rotate((layer.rotation * Math.PI) / 180);

  let boxW = 80;
  let boxH = 40;

  if (layer.type === 'text') {
    const fontSize = Math.max(12, layer.fontSize * unit);
    ctx.font = `${layer.bold ? '700' : '500'} ${fontSize}px ${layer.fontFamily}, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const lines = layer.text.split('\n');
    const lineHeight = fontSize * 1.24;
    const maxLineW = Math.max(...lines.map((l) => ctx.measureText(l || ' ').width));
    const padX = fontSize * 0.42;
    const padY = fontSize * 0.25;
    boxW = maxLineW + padX * 2;
    boxH = lines.length * lineHeight + padY * 2;

    if (layer.bgColor) {
      ctx.fillStyle = layer.bgColor;
      drawRoundedRect(ctx, -boxW / 2, -boxH / 2, boxW, boxH, fontSize * 0.3);
      ctx.fill();
    } else {
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = fontSize * 0.18;
      ctx.shadowOffsetY = fontSize * 0.05;
    }

    ctx.fillStyle = layer.color;
    lines.forEach((line, idx) => {
      const ly = (idx - (lines.length - 1) / 2) * lineHeight;
      ctx.fillText(line, 0, ly);
    });
    ctx.shadowColor = 'transparent';
  } else {
    // Sticker layer
    if (layer.label) {
      const fontSize = Math.max(14, 34 * layer.scale * unit);
      ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const tw = ctx.measureText(layer.content).width;
      const padX = fontSize * 0.55;
      const padY = fontSize * 0.32;
      boxW = tw + padX * 2;
      boxH = fontSize + padY * 2;

      ctx.shadowColor = 'rgba(0,0,0,0.22)';
      ctx.shadowBlur = 12 * unit;
      ctx.fillStyle = layer.bgColor || '#2563EB';
      drawRoundedRect(ctx, -boxW / 2, -boxH / 2, boxW, boxH, boxH / 2);
      ctx.fill();
      ctx.shadowColor = 'transparent';

      ctx.fillStyle = layer.textColor || '#FFFFFF';
      ctx.fillText(layer.content, 0, fontSize * 0.04);
    } else {
      const fontSize = Math.max(20, 82 * layer.scale * unit);
      ctx.font = `${fontSize}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(layer.content, 0, 0);
      boxW = fontSize * 1.15;
      boxH = fontSize * 1.15;
    }
  }

  if (isSelected) {
    ctx.strokeStyle = '#3B82F6';
    ctx.lineWidth = Math.max(2, 3 * unit);
    ctx.setLineDash([8 * unit, 6 * unit]);
    ctx.strokeRect(-boxW / 2 - 6 * unit, -boxH / 2 - 6 * unit, boxW + 12 * unit, boxH + 12 * unit);
    ctx.setLineDash([]);
  }

  ctx.restore();
}
