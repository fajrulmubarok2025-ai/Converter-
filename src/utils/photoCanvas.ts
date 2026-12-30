import type {ColorAdjustments, EditorLayer, FilterPresetId, PhotoEditState} from '../types';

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

  if (!maxEdge) {
    return {width: Math.round(cropW), height: Math.round(cropH)};
  }

  const longest = Math.max(cropW, cropH);
  if (longest <= maxEdge) {
    return {width: Math.round(cropW), height: Math.round(cropH)};
  }
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(cropW * scale)),
    height: Math.max(1, Math.round(cropH * scale)),
  };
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

  // Draw text & sticker layers
  if (!options?.skipLayers && !skipCrop) {
    for (const layer of state.layers) {
      drawLayer(ctx, layer, outW, outH, options?.selectedLayerId === layer.id);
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
