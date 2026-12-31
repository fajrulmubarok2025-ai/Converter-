import {FFmpeg} from '@ffmpeg/ffmpeg';
import {fetchFile, toBlobURL} from '@ffmpeg/util';
import {Mp3Encoder} from '@breezystack/lamejs';
import type {
  AspectRatioOption,
  AudioBitrateOption,
  BgAudioMode,
  CompressionPreset,
  CropFitMode,
  EqPreset,
  MergeTransitionType,
  OutputFormat,
  ResolutionOption,
  SpeedOption,
  StabilizationLevel,
  VideoFilterId,
  VideoRotateOption,
  WatermarkConfig,
} from '../types';
import {stripExtension} from './mediaUtils';
import {computeAspectGeometry, parseAspectRatio} from './videoMeta';
import {findActiveCue, parseSrt, type SubtitleCue} from './srtParser';
import {detectSpeechSegments} from './silenceDetector';

export interface ConversionRequest {
  file: File;
  outputBaseName?: string;
  outputFormat: OutputFormat;
  compression: CompressionPreset;
  resolution: ResolutionOption;
  audioBitrate: AudioBitrateOption;
  muteAudio?: boolean;
  aspectRatio?: AspectRatioOption;
  cropMode?: CropFitMode;
  cropOffsetX?: number;
  cropOffsetY?: number;
  trimStart?: number;
  trimEnd?: number;
  speed?: SpeedOption;
  stabilization?: StabilizationLevel;
  noiseReduce?: boolean;
  normalizeAudio?: boolean;
  eqPreset?: EqPreset;
  rotate?: VideoRotateOption;
  flipH?: boolean;
  reverse?: boolean;
  videoFilter?: VideoFilterId;
  videoBrightness?: number; // -100..100
  videoContrast?: number; // -100..100
  videoSaturation?: number; // -100..100
  videoFadeInSec?: number; // 0..5
  videoFadeOutSec?: number; // 0..5
  autoCutSilence?: boolean;
  watermark?: WatermarkConfig;
  subtitleFile?: File;
  bgAudioFile?: File;
  bgAudioMode?: BgAudioMode;
  originalVolume?: number; // 0..1.5
  bgAudioVolume?: number; // 0..1.5
  fadeInSec?: number; // 0..5
  fadeOutSec?: number; // 0..5
  srcWidth?: number;
  srcHeight?: number;
  onStatus: (status: 'loading_engine' | 'converting', detail?: string) => void;
  onProgress: (progress: number) => void;
}

export interface ConversionResult {
  blob: Blob;
  outputFileName: string;
  actualFormat: OutputFormat;
  engineUsed: 'ffmpeg' | 'lamejs' | 'browser';
}

let ffmpegInstance: FFmpeg | null = null;
let ffmpegLoadingPromise: Promise<FFmpeg> | null = null;

const FFMPEG_CORE_BASE = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm';

async function getFFmpeg(): Promise<FFmpeg> {
  if (ffmpegInstance && ffmpegInstance.loaded) {
    return ffmpegInstance;
  }
  if (ffmpegLoadingPromise) {
    return ffmpegLoadingPromise;
  }

  ffmpegLoadingPromise = (async () => {
    const ff = new FFmpeg();
    const coreURL = await toBlobURL(`${FFMPEG_CORE_BASE}/ffmpeg-core.js`, 'text/javascript');
    const wasmURL = await toBlobURL(`${FFMPEG_CORE_BASE}/ffmpeg-core.wasm`, 'application/wasm');

    await ff.load({
      coreURL,
      wasmURL,
    });

    ffmpegInstance = ff;
    return ff;
  })();

  try {
    return await ffmpegLoadingPromise;
  } catch (err) {
    ffmpegLoadingPromise = null;
    throw err;
  }
}

function getMimeType(format: OutputFormat): string {
  switch (format) {
    case 'mp4':
      return 'video/mp4';
    case 'mkv':
      return 'video/x-matroska';
    case 'webm':
      return 'video/webm';
    case 'mov':
      return 'video/quicktime';
    case 'gif':
      return 'image/gif';
    case 'mp3':
      return 'audio/mpeg';
  }
}

function getCrf(preset: CompressionPreset): string {
  switch (preset) {
    case 'high':
      return '21';
    case 'balanced':
      return '26';
    case 'compact':
      return '32';
    case 'whatsapp':
      return '33';
  }
}

function floatToInt16(sample: number): number {
  const s = Math.max(-1, Math.min(1, sample));
  return s < 0 ? s * 0x8000 : s * 0x7fff;
}

function probeMediaDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const isAudio = file.type.startsWith('audio/');
    const el = document.createElement(isAudio ? 'audio' : 'video');
    const url = URL.createObjectURL(file);
    let settled = false;
    const done = (val: number) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      el.onloadedmetadata = null;
      el.onerror = null;
      el.src = '';
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(val) && val > 0 ? val : 0);
    };
    const timer = window.setTimeout(() => done(0), 4000);
    el.preload = 'metadata';
    el.muted = true;
    el.onloadedmetadata = () => done(el.duration || 0);
    el.onerror = () => done(0);
    el.src = url;
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawVideoWatermark(
  ctx: CanvasRenderingContext2D,
  outW: number,
  outH: number,
  wm?: WatermarkConfig,
  logoImg?: HTMLImageElement | null,
) {
  if (!wm?.enabled) return;
  const margin = Math.max(12, Math.round(Math.min(outW, outH) * 0.035));

  if (wm.type === 'image' && logoImg && logoImg.naturalWidth > 0) {
    const scale = Math.max(0.08, Math.min(0.35, wm.imageScale ?? 0.16));
    const maxW = Math.max(32, Math.round(Math.min(outW, outH) * scale));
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

  const fontSize = Math.max(14, Math.round(Math.min(outW, outH) * 0.042));
  const padX = Math.round(fontSize * 0.55);
  const padY = Math.round(fontSize * 0.3);

  ctx.save();
  ctx.globalAlpha = Math.max(0.2, Math.min(1, wm.opacity ?? 0.78));
  ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
  const textW = ctx.measureText(text).width;
  const pillW = Math.min(outW - margin * 2, textW + padX * 2);
  const pillH = fontSize + padY * 2;

  const x = wm.position.includes('left') ? margin : outW - margin - pillW;
  const y = wm.position.includes('top') ? margin : outH - margin - pillH;
  const r = Math.min(pillH / 2, Math.round(fontSize * 0.38));

  ctx.fillStyle = 'rgba(14, 11, 8, 0.52)';
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + pillW, y, x + pillW, y + pillH, r);
  ctx.arcTo(x + pillW, y + pillH, x, y + pillH, r);
  ctx.arcTo(x, y + pillH, x, y, r);
  ctx.arcTo(x, y, x + pillW, y, r);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#FAF4E8';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + padX, y + pillH / 2 + 1, pillW - padX * 2);
  ctx.restore();
}

function drawSubtitleCue(
  ctx: CanvasRenderingContext2D,
  outW: number,
  outH: number,
  cue: SubtitleCue | null,
) {
  if (!cue || !cue.text.trim()) return;
  const fontSize = Math.max(15, Math.round(Math.min(outW, outH) * 0.044));
  const maxTextW = Math.round(outW * 0.86);
  const lineHeight = fontSize * 1.3;
  const padX = Math.round(fontSize * 0.65);
  const padY = Math.round(fontSize * 0.34);

  ctx.save();
  ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Word-wrap each explicit line cleanly inside maxTextW
  const wrapped: string[] = [];
  for (const rawLine of cue.text.split('\n')) {
    const words = rawLine.trim().split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${current} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxTextW) {
        current = candidate;
      } else {
        wrapped.push(current);
        current = words[i];
      }
    }
    wrapped.push(current);
  }
  if (!wrapped.length) {
    ctx.restore();
    return;
  }

  const lines = wrapped.slice(-3);
  const widest = Math.min(maxTextW, Math.max(...lines.map((l) => ctx.measureText(l).width)));
  const boxW = widest + padX * 2;
  const boxH = lines.length * lineHeight + padY * 2;
  const bx = (outW - boxW) / 2;
  const by = outH - Math.max(20, Math.round(outH * 0.06)) - boxH;
  const r = Math.min(12, Math.round(fontSize * 0.35));

  ctx.fillStyle = 'rgba(10, 8, 6, 0.72)';
  ctx.beginPath();
  ctx.moveTo(bx + r, by);
  ctx.arcTo(bx + boxW, by, bx + boxW, by + boxH, r);
  ctx.arcTo(bx + boxW, by + boxH, bx, by + boxH, r);
  ctx.arcTo(bx, by + boxH, bx, by, r);
  ctx.arcTo(bx, by, bx + boxW, by, r);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#FFFDF9';
  lines.forEach((line, idx) => {
    const ly = by + padY + lineHeight * (idx + 0.5);
    ctx.fillText(line, outW / 2, ly, maxTextW);
  });
  ctx.restore();
}

async function renderWatermarkOverlayPng(
  wm: WatermarkConfig,
  refW: number,
  refH: number,
): Promise<Uint8Array | null> {
  if (!wm.enabled) return null;

  if (wm.type === 'image' && wm.imageDataUrl) {
    const img = await loadImageElement(wm.imageDataUrl);
    if (!img || img.naturalWidth === 0) return null;
    const scale = Math.max(0.08, Math.min(0.35, wm.imageScale ?? 0.16));
    const maxW = Math.max(32, Math.round(Math.min(refW, refH) * scale));
    const ratio = img.naturalWidth / Math.max(1, img.naturalHeight);
    const drawW = Math.max(2, ratio >= 1 ? maxW : Math.round(maxW * ratio));
    const drawH = Math.max(2, ratio >= 1 ? Math.round(maxW / ratio) : maxW);

    const canvas = document.createElement('canvas');
    canvas.width = drawW;
    canvas.height = drawH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.globalAlpha = Math.max(0.2, Math.min(1, wm.opacity ?? 0.85));
    ctx.drawImage(img, 0, 0, drawW, drawH);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png'),
    );
    canvas.width = 0;
    canvas.height = 0;
    if (!blob) return null;
    return new Uint8Array(await blob.arrayBuffer());
  }

  const text = wm.text.trim();
  if (!text) return null;

  const fontSize = Math.max(16, Math.round(Math.min(refW, refH) * 0.042));
  const padX = Math.round(fontSize * 0.55);
  const padY = Math.round(fontSize * 0.3);

  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d');
  if (!mCtx) return null;
  mCtx.font = `600 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
  const textW = Math.ceil(mCtx.measureText(text).width);
  const pillW = Math.min(Math.max(40, refW - 24), textW + padX * 2);
  const pillH = fontSize + padY * 2;

  measureCanvas.width = pillW;
  measureCanvas.height = pillH;
  const ctx = measureCanvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, pillW, pillH);
  ctx.globalAlpha = Math.max(0.2, Math.min(1, wm.opacity ?? 0.78));
  const r = Math.min(pillH / 2, Math.round(fontSize * 0.38));

  ctx.fillStyle = 'rgba(14, 11, 8, 0.52)';
  ctx.beginPath();
  ctx.moveTo(r, 0);
  ctx.arcTo(pillW, 0, pillW, pillH, r);
  ctx.arcTo(pillW, pillH, 0, pillH, r);
  ctx.arcTo(0, pillH, 0, 0, r);
  ctx.arcTo(0, 0, pillW, 0, r);
  ctx.closePath();
  ctx.fill();

  ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
  ctx.fillStyle = '#FAF4E8';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, padX, pillH / 2 + 1, pillW - padX * 2);

  const blob = await new Promise<Blob | null>((resolve) =>
    measureCanvas.toBlob((b) => resolve(b), 'image/png'),
  );
  measureCanvas.width = 0;
  measureCanvas.height = 0;
  if (!blob) return null;
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Pure local browser MP3 extraction using Web Audio API + @breezystack/lamejs.
 * Works completely offline without downloading WebAssembly cores.
 */
async function extractMp3Locally(req: ConversionRequest): Promise<ConversionResult> {
  req.onStatus('converting');
  req.onProgress(8);

  const arrayBuffer = await req.file.arrayBuffer();
  req.onProgress(20);

  const AudioCtx = window.AudioContext || (window as unknown as {webkitAudioContext: typeof AudioContext}).webkitAudioContext;
  const audioCtx = new AudioCtx();
  let audioBuffer: AudioBuffer;
  try {
    audioBuffer = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
  } finally {
    await audioCtx.close().catch(() => {});
  }

  req.onProgress(30);

  // Apply real WebAudio DSP (noise reduction highpass, EQ preset, dynamic normalization)
  const needsDsp =
    Boolean(req.noiseReduce) ||
    Boolean(req.normalizeAudio) ||
    Boolean(req.eqPreset && req.eqPreset !== 'none');
  if (needsDsp && typeof OfflineAudioContext !== 'undefined') {
    try {
      audioBuffer = await applyAudioEnhancementsViaOfflineCtx(audioBuffer, {
        noiseReduce: Boolean(req.noiseReduce),
        normalizeAudio: Boolean(req.normalizeAudio),
        eqPreset: req.eqPreset || 'none',
      });
    } catch {
      // Keep original decoded buffer if OfflineAudioContext fails
    }
  }

  req.onProgress(35);

  const channels = Math.min(2, audioBuffer.numberOfChannels);
  const sampleRate = audioBuffer.sampleRate;
  const kbps = Number(req.audioBitrate) || 192;
  const encoder = new Mp3Encoder(channels, sampleRate, kbps);

  const leftData = audioBuffer.getChannelData(0);
  const rightData = channels > 1 ? audioBuffer.getChannelData(1) : leftData;

  const fullSamples = leftData.length;
  if (fullSamples === 0) {
    throw new Error('Audio track is empty.');
  }
  const fullDuration = fullSamples / sampleRate;
  const trimStartSec = Math.max(0, Math.min(fullDuration - 0.1, req.trimStart ?? 0));
  const trimEndSec =
    typeof req.trimEnd === 'number' && req.trimEnd > trimStartSec + 0.1
      ? Math.min(fullDuration, req.trimEnd)
      : fullDuration;
  const startSample = Math.max(0, Math.min(fullSamples - 1, Math.floor(trimStartSec * sampleRate)));
  const endSample = Math.max(startSample + 1, Math.min(fullSamples, Math.floor(trimEndSec * sampleRate)));
  const totalSamples = endSample - startSample;

  const fadeInSamples = Math.min(
    Math.floor(totalSamples * 0.45),
    Math.max(0, Math.floor((req.fadeInSec ?? 0) * sampleRate)),
  );
  const fadeOutSamples = Math.min(
    Math.floor(totalSamples * 0.45),
    Math.max(0, Math.floor((req.fadeOutSec ?? 0) * sampleRate)),
  );

  const blockSize = 1152;
  const chunks: Uint8Array[] = [];

  const leftChunk = new Int16Array(blockSize);
  const rightChunk = new Int16Array(blockSize);

  for (let i = 0; i < totalSamples; i += blockSize) {
    const end = Math.min(blockSize, totalSamples - i);
    for (let j = 0; j < end; j++) {
      const localIdx = i + j;
      let gain = 1;
      if (fadeInSamples > 0 && localIdx < fadeInSamples) {
        gain *= localIdx / fadeInSamples;
      }
      if (fadeOutSamples > 0 && localIdx > totalSamples - fadeOutSamples) {
        gain *= Math.max(0, (totalSamples - localIdx) / fadeOutSamples);
      }
      const srcIdx = startSample + localIdx;
      leftChunk[j] = floatToInt16(leftData[srcIdx] * gain);
      if (channels > 1) {
        rightChunk[j] = floatToInt16(rightData[srcIdx] * gain);
      }
    }

    const leftSlice = end < blockSize ? leftChunk.subarray(0, end) : leftChunk;
    const rightSlice = end < blockSize ? rightChunk.subarray(0, end) : rightChunk;
    const mp3buf = channels > 1 ? encoder.encodeBuffer(leftSlice, rightSlice) : encoder.encodeBuffer(leftSlice);
    if (mp3buf.length > 0) {
      chunks.push(new Uint8Array(mp3buf));
    }

    // Yield periodically to keep UI responsive and update progress smoothly
    if ((i / blockSize) % 32 === 0) {
      const pct = 35 + Math.round((i / totalSamples) * 60);
      req.onProgress(Math.min(96, pct));
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  const endBuf = encoder.flush();
  if (endBuf.length > 0) {
    chunks.push(new Uint8Array(endBuf));
  }

  req.onProgress(100);
  const blobParts: BlobPart[] = chunks.map((chunk) => {
    const copy = new Uint8Array(chunk.byteLength);
    copy.set(chunk);
    return copy.buffer;
  });

  const blob = new Blob(blobParts, {type: 'audio/mpeg'});
  if (blob.size === 0) {
    throw new Error('Encoded MP3 output is empty.');
  }
  const outBase = req.outputBaseName || stripExtension(req.file.name);
  return {
    blob,
    outputFileName: `${outBase}.mp3`,
    actualFormat: 'mp3',
    engineUsed: 'lamejs',
  };
}

/**
 * Applies noise reduction (high/low-pass speech cleanup), EQ preset, and dynamic
 * loudness normalization in pure WebAudio via OfflineAudioContext.
 */
async function applyAudioEnhancementsViaOfflineCtx(
  sourceBuffer: AudioBuffer,
  opts: {noiseReduce: boolean; normalizeAudio: boolean; eqPreset: EqPreset},
): Promise<AudioBuffer> {
  const offCtx = new OfflineAudioContext(
    Math.min(2, sourceBuffer.numberOfChannels),
    sourceBuffer.length,
    sourceBuffer.sampleRate,
  );
  const src = offCtx.createBufferSource();
  src.buffer = sourceBuffer;

  let head: AudioNode = src;

  if (opts.noiseReduce) {
    const hp = offCtx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 95;
    hp.Q.value = 0.7;
    const lp = offCtx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 11500;
    lp.Q.value = 0.7;
    head.connect(hp);
    hp.connect(lp);
    head = lp;
  }

  if (opts.eqPreset === 'voice') {
    const hp = offCtx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 120;
    const presence = offCtx.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = 3000;
    presence.Q.value = 1.1;
    presence.gain.value = 4.5;
    head.connect(hp);
    hp.connect(presence);
    head = presence;
  } else if (opts.eqPreset === 'bass') {
    const low = offCtx.createBiquadFilter();
    low.type = 'lowshelf';
    low.frequency.value = 110;
    low.gain.value = 7;
    const mud = offCtx.createBiquadFilter();
    mud.type = 'peaking';
    mud.frequency.value = 350;
    mud.Q.value = 1.2;
    mud.gain.value = -2;
    head.connect(low);
    low.connect(mud);
    head = mud;
  } else if (opts.eqPreset === 'podcast') {
    const hp = offCtx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 85;
    const warmth = offCtx.createBiquadFilter();
    warmth.type = 'peaking';
    warmth.frequency.value = 220;
    warmth.Q.value = 1.0;
    warmth.gain.value = 2.5;
    const clarity = offCtx.createBiquadFilter();
    clarity.type = 'peaking';
    clarity.frequency.value = 3400;
    clarity.Q.value = 1.0;
    clarity.gain.value = 4.0;
    head.connect(hp);
    hp.connect(warmth);
    warmth.connect(clarity);
    head = clarity;
  } else if (opts.eqPreset === 'warm') {
    const low = offCtx.createBiquadFilter();
    low.type = 'lowshelf';
    low.frequency.value = 180;
    low.gain.value = 4.0;
    const high = offCtx.createBiquadFilter();
    high.type = 'highshelf';
    high.frequency.value = 6000;
    high.gain.value = -3.0;
    head.connect(low);
    low.connect(high);
    head = high;
  }

  if (opts.normalizeAudio) {
    const comp = offCtx.createDynamicsCompressor();
    comp.threshold.value = -20;
    comp.knee.value = 18;
    comp.ratio.value = 4;
    comp.attack.value = 0.005;
    comp.release.value = 0.16;
    const makeup = offCtx.createGain();
    makeup.gain.value = 1.35;
    head.connect(comp);
    comp.connect(makeup);
    head = makeup;
  }

  head.connect(offCtx.destination);
  src.start(0);
  const rendered = await offCtx.startRendering();

  // Gentle peak normalization safeguard when normalizeAudio is enabled
  if (opts.normalizeAudio) {
    let peak = 0;
    for (let c = 0; c < rendered.numberOfChannels; c++) {
      const ch = rendered.getChannelData(c);
      for (let i = 0; i < ch.length; i++) {
        const a = Math.abs(ch[i]);
        if (a > peak) peak = a;
      }
    }
    if (peak > 0.01 && peak < 0.92) {
      const factor = Math.min(2.2, 0.92 / peak);
      for (let c = 0; c < rendered.numberOfChannels; c++) {
        const ch = rendered.getChannelData(c);
        for (let i = 0; i < ch.length; i++) {
          ch[i] = Math.max(-0.98, Math.min(0.98, ch[i] * factor));
        }
      }
    }
  }

  return rendered;
}

function buildEqFilterParts(eq: EqPreset | undefined): string[] {
  switch (eq) {
    case 'voice':
      return ['highpass=f=120', 'equalizer=f=3000:t=q:w=1.1:g=4.5'];
    case 'bass':
      return ['bass=g=7:f=110:w=0.6', 'equalizer=f=350:t=q:w=1.2:g=-2'];
    case 'podcast':
      return ['highpass=f=85', 'equalizer=f=220:t=q:w=1.0:g=2.5', 'equalizer=f=3400:t=q:w=1.0:g=4'];
    case 'warm':
      return ['bass=g=4:f=180:w=0.7', 'treble=g=-3:f=6000:w=0.7'];
    default:
      return [];
  }
}

function buildVideoColorFilterParts(req: {
  videoFilter?: VideoFilterId;
  videoBrightness?: number;
  videoContrast?: number;
  videoSaturation?: number;
}): string[] {
  const parts: string[] = [];
  let b = (req.videoBrightness ?? 0) / 100; // -1..1 (eq wants -1..1)
  let c = 1 + (req.videoContrast ?? 0) / 100; // 0..2
  let s = Math.max(0, 1 + (req.videoSaturation ?? 0) / 100); // 0..3

  const f = req.videoFilter || 'none';
  if (f === 'vivid') {
    b += 0.04;
    c *= 1.14;
    s *= 1.38;
  } else if (f === 'warm') {
    b += 0.03;
    s *= 1.12;
  } else if (f === 'cool') {
    c *= 1.08;
    s *= 0.92;
  } else if (f === 'vintage') {
    b -= 0.02;
    c *= 0.92;
    s *= 0.72;
  } else if (f === 'bw') {
    c *= 1.18;
    s = 0;
  }

  const hasEq = Math.abs(b) > 0.005 || Math.abs(c - 1) > 0.005 || Math.abs(s - 1) > 0.005;
  if (hasEq) {
    parts.push(
      `eq=brightness=${Math.max(-0.6, Math.min(0.6, b)).toFixed(3)}:contrast=${Math.max(0.4, Math.min(2.0, c)).toFixed(3)}:saturation=${Math.max(0, Math.min(2.5, s)).toFixed(3)}`,
    );
  }
  if (f === 'warm') {
    parts.push('colorchannelmixer=rr=1.08:gg=1.01:bb=0.88');
  } else if (f === 'cool') {
    parts.push('colorchannelmixer=rr=0.90:gg=1.00:bb=1.12');
  } else if (f === 'vintage') {
    parts.push('colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131');
  }
  return parts;
}

function buildCanvasVideoFilterString(req: {
  videoFilter?: VideoFilterId;
  videoBrightness?: number;
  videoContrast?: number;
  videoSaturation?: number;
}): string {
  let br = 100 + (req.videoBrightness ?? 0);
  let ct = 100 + (req.videoContrast ?? 0);
  let sat = 100 + (req.videoSaturation ?? 0);
  let extra = '';
  const f = req.videoFilter || 'none';
  if (f === 'vivid') {
    br += 5;
    ct += 12;
    sat += 35;
  } else if (f === 'warm') {
    br += 4;
    sat += 12;
    extra = ' sepia(22%) hue-rotate(-6deg)';
  } else if (f === 'cool') {
    ct += 8;
    sat -= 6;
    extra = ' hue-rotate(12deg)';
  } else if (f === 'vintage') {
    br -= 2;
    ct -= 8;
    sat -= 22;
    extra = ' sepia(42%)';
  } else if (f === 'bw') {
    ct += 18;
    sat = 0;
    extra = ' grayscale(100%)';
  }
  return `brightness(${Math.max(25, Math.round(br))}%) contrast(${Math.max(25, Math.round(ct))}%) saturate(${Math.max(0, Math.round(sat))}%)${extra}`;
}

/**
 * Lightweight real-time 2D motion stabilizer using subsampled block-matching SAD
 * on a tiny 64x36 luminance buffer with exponential camera-path smoothing.
 */
class CanvasMotionStabilizer {
  private readonly gw = 64;
  private readonly gh = 36;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private prevLuma: Uint8Array | null = null;
  private camX = 0;
  private camY = 0;
  private smoothX = 0;
  private smoothY = 0;
  private readonly maxSearch: number;
  private readonly alpha: number;
  readonly zoom: number;

  constructor(level: Exclude<StabilizationLevel, 'off'>) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.gw;
    this.canvas.height = this.gh;
    this.ctx = this.canvas.getContext('2d', {willReadFrequently: true});
    this.maxSearch = level === 'strong' ? 7 : 5;
    this.alpha = level === 'strong' ? 0.9 : 0.82;
    this.zoom = level === 'strong' ? 1.09 : 1.05;
  }

  private sampleLuma(
    video: HTMLVideoElement,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
  ): Uint8Array | null {
    if (!this.ctx) return null;
    this.ctx.drawImage(video, sx, sy, sw, sh, 0, 0, this.gw, this.gh);
    const data = this.ctx.getImageData(0, 0, this.gw, this.gh).data;
    const out = new Uint8Array(this.gw * this.gh);
    for (let i = 0, p = 0; i < out.length; i++, p += 4) {
      out[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
    }
    return out;
  }

  update(
    video: HTMLVideoElement,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    outW: number,
    outH: number,
  ): {dx: number; dy: number} {
    const cur = this.sampleLuma(video, sx, sy, sw, sh);
    if (!cur) return {dx: 0, dy: 0};

    if (!this.prevLuma) {
      this.prevLuma = cur;
      return {dx: 0, dy: 0};
    }

    const prev = this.prevLuma;
    const ms = this.maxSearch;
    const gw = this.gw;
    const gh = this.gh;
    let bestDx = 0;
    let bestDy = 0;
    let bestScore = Infinity;

    for (let dy = -ms; dy <= ms; dy++) {
      for (let dx = -ms; dx <= ms; dx++) {
        let sad = 0;
        let count = 0;
        for (let y = ms; y < gh - ms; y += 2) {
          const rowCur = y * gw;
          const rowPrev = (y - dy) * gw;
          for (let x = ms; x < gw - ms; x += 2) {
            const diff = cur[rowCur + x] - prev[rowPrev + x - dx];
            sad += diff < 0 ? -diff : diff;
            count++;
          }
        }
        const avg = count > 0 ? sad / count : Infinity;
        if (avg < bestScore) {
          bestScore = avg;
          bestDx = dx;
          bestDy = dy;
        }
      }
    }

    this.prevLuma = cur;

    // Reset smoothly on hard scene cuts so video never snaps violently
    if (bestScore > 46) {
      this.camX = 0;
      this.camY = 0;
      this.smoothX = 0;
      this.smoothY = 0;
      return {dx: 0, dy: 0};
    }

    this.camX += bestDx;
    this.camY += bestDy;
    this.smoothX = this.smoothX * this.alpha + this.camX * (1 - this.alpha);
    this.smoothY = this.smoothY * this.alpha + this.camY * (1 - this.alpha);

    // Pull excess drift back toward center so camera trajectory never wanders out of bounds
    const maxCorrX = (this.zoom - 1) * outW * 0.48;
    const maxCorrY = (this.zoom - 1) * outH * 0.48;
    const corrX = ((this.smoothX - this.camX) / gw) * outW;
    const corrY = ((this.smoothY - this.camY) / gh) * outH;
    this.camX *= 0.985;
    this.camY *= 0.985;
    this.smoothX *= 0.985;
    this.smoothY *= 0.985;

    return {
      dx: Math.max(-maxCorrX, Math.min(maxCorrX, corrX)),
      dy: Math.max(-maxCorrY, Math.min(maxCorrY, corrY)),
    };
  }

  dispose(): void {
    this.prevLuma = null;
    this.canvas.width = 0;
    this.canvas.height = 0;
  }
}

/**
 * Local browser video transcode/compression fallback using HTMLVideoElement + Canvas + MediaRecorder.
 */
async function convertVideoLocally(req: ConversionRequest): Promise<ConversionResult> {
  req.onStatus('converting');
  req.onProgress(5);

  const subtitleCues: SubtitleCue[] = req.subtitleFile
    ? parseSrt(await req.subtitleFile.text())
    : [];
  const logoImg =
    req.watermark?.enabled && req.watermark.type === 'image' && req.watermark.imageDataUrl
      ? await loadImageElement(req.watermark.imageDataUrl)
      : null;

  const url = URL.createObjectURL(req.file);
  const video = document.createElement('video');
  video.src = url;
  video.playsInline = true;
  video.muted = false;
  video.crossOrigin = 'anonymous';

  let stream: MediaStream | undefined;
  let audioSourceStream: MediaStream | undefined;
  let stabilizer: CanvasMotionStabilizer | null = null;
  let rafId = 0;
  let fallbackTimer = 0;

  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('Could not decode video file in browser.'));
    });

    const rawSrcW = video.videoWidth || req.srcWidth || 640;
    const rawSrcH = video.videoHeight || req.srcHeight || 360;
    const rot = req.rotate || 0;
    const isRot90 = rot === 90 || rot === 270;
    const srcW = isRot90 ? rawSrcH : rawSrcW;
    const srcH = isRot90 ? rawSrcW : rawSrcH;
    const aspectRatio = req.aspectRatio || 'original';
    const cropMode = req.cropMode || 'fill';
    const geo = computeAspectGeometry(
      srcW,
      srcH,
      aspectRatio,
      cropMode,
      req.cropOffsetX ?? 0.5,
      req.cropOffsetY ?? 0.5,
      req.resolution,
      req.compression === 'whatsapp',
    );
    const {outW, outH} = geo;

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');

    stream = canvas.captureStream(30);
    // Try attaching audio track from the playing video element unless muted
    if (!req.muteAudio) {
      const captureVideo = video as HTMLVideoElement & {
        captureStream?: () => MediaStream;
        mozCaptureStream?: () => MediaStream;
      };
      try {
        audioSourceStream = captureVideo.captureStream?.() || captureVideo.mozCaptureStream?.();
        if (audioSourceStream) {
          audioSourceStream.getAudioTracks().forEach((track) => stream?.addTrack(track));
        }
      } catch {
        // Audio track attach optional if restricted
      }
    }

    const hasAudio = stream.getAudioTracks().length > 0;
    const mimeCandidates =
      req.outputFormat === 'mp4'
        ? hasAudio
          ? ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
          : ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
        : hasAudio
          ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
          : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
    const supportedMime = mimeCandidates.find(
      (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m),
    );
    const selectedMime = supportedMime || 'video/webm';
    const actualFormat: OutputFormat = selectedMime.includes('mp4') ? 'mp4' : 'webm';

    const videoBitsMap: Record<CompressionPreset, number> = {
      high: 4_500_000,
      balanced: 2_200_000,
      compact: 1_100_000,
      whatsapp: 900_000,
    };

    const recorderOptions: MediaRecorderOptions = {
      videoBitsPerSecond: videoBitsMap[req.compression],
      ...(hasAudio ? {audioBitsPerSecond: 128_000} : {}),
      ...(supportedMime ? {mimeType: supportedMime} : {}),
    };

    const recorder = new MediaRecorder(stream, recorderOptions);

    const recordedChunks: Blob[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) recordedChunks.push(ev.data);
    };

    const donePromise = new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => {
        const outType = (recorder.mimeType || selectedMime).split(';')[0] || getMimeType(actualFormat);
        resolve(new Blob(recordedChunks, {type: outType}));
      };
      recorder.onerror = () => reject(new Error('MediaRecorder failed during conversion.'));
    });

    const hasFiniteDuration = Number.isFinite(video.duration) && video.duration > 0;
    const totalDuration = hasFiniteDuration ? video.duration : 1;
    const trimStart = hasFiniteDuration
      ? Math.max(0, Math.min(totalDuration - 0.1, req.trimStart ?? 0))
      : 0;
    const hasExplicitTrimEnd =
      hasFiniteDuration &&
      typeof req.trimEnd === 'number' &&
      req.trimEnd > trimStart &&
      req.trimEnd <= totalDuration;
    const trimEnd = hasExplicitTrimEnd ? req.trimEnd! : totalDuration;
    const clipDuration = Math.max(0.2, trimEnd - trimStart);
    const speed = req.speed && req.speed >= 0.5 && req.speed <= 2 ? req.speed : 1;
    stabilizer =
      req.stabilization && req.stabilization !== 'off'
        ? new CanvasMotionStabilizer(req.stabilization)
        : null;

    const canvasFilterStr = buildCanvasVideoFilterString(req);
    const hasCanvasColor =
      Boolean(req.videoFilter && req.videoFilter !== 'none') ||
      Math.abs(req.videoBrightness ?? 0) > 0 ||
      Math.abs(req.videoContrast ?? 0) > 0 ||
      Math.abs(req.videoSaturation ?? 0) > 0;
    const vFadeIn = Math.max(0, Math.min(5, req.videoFadeInSec ?? 0));
    const vFadeOut = Math.max(0, Math.min(5, req.videoFadeOutSec ?? 0));

    const paintFrame = () => {
      if (cropMode === 'fit' && aspectRatio !== 'original') {
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, outW, outH);
      }

      ctx.save();
      if (hasCanvasColor) {
        ctx.filter = canvasFilterStr;
      }

      if (rot !== 0 || req.flipH) {
        ctx.translate(outW / 2, outH / 2);
        if (rot !== 0) ctx.rotate((rot * Math.PI) / 180);
        if (req.flipH) ctx.scale(-1, 1);
        const drawW = isRot90 ? outH : outW;
        const drawH = isRot90 ? outW : outH;
        ctx.drawImage(video, -drawW / 2, -drawH / 2, drawW, drawH);
      } else if (stabilizer) {
        const shift = stabilizer.update(video, geo.sx, geo.sy, geo.sw, geo.sh, geo.dw, geo.dh);
        const z = stabilizer.zoom;
        const zw = geo.dw * z;
        const zh = geo.dh * z;
        const zx = geo.dx - (zw - geo.dw) / 2 + shift.dx;
        const zy = geo.dy - (zh - geo.dh) / 2 + shift.dy;
        ctx.beginPath();
        ctx.rect(geo.dx, geo.dy, geo.dw, geo.dh);
        ctx.clip();
        ctx.drawImage(video, geo.sx, geo.sy, geo.sw, geo.sh, zx, zy, zw, zh);
      } else {
        ctx.drawImage(video, geo.sx, geo.sy, geo.sw, geo.sh, geo.dx, geo.dy, geo.dw, geo.dh);
      }
      ctx.filter = 'none';
      ctx.restore();

      // Video Fade In / Fade Out overlay
      if (vFadeIn > 0.05 || vFadeOut > 0.05) {
        const elapsed = Math.max(0, video.currentTime - trimStart);
        const rem = Math.max(0, trimEnd - video.currentTime);
        let darkAlpha = 0;
        if (vFadeIn > 0.05 && elapsed < vFadeIn) {
          darkAlpha = Math.max(darkAlpha, 1 - elapsed / vFadeIn);
        }
        if (hasFiniteDuration && vFadeOut > 0.05 && rem < vFadeOut) {
          darkAlpha = Math.max(darkAlpha, 1 - rem / vFadeOut);
        }
        if (darkAlpha > 0.01) {
          ctx.fillStyle = `rgba(0,0,0,${Math.min(1, darkAlpha).toFixed(3)})`;
          ctx.fillRect(0, 0, outW, outH);
        }
      }

      if (subtitleCues.length > 0) {
        drawSubtitleCue(ctx, outW, outH, findActiveCue(subtitleCues, video.currentTime));
      }
      drawVideoWatermark(ctx, outW, outH, req.watermark, logoImg);
    };

    const drawFrame = () => {
      if (video.ended) return;
      paintFrame();
      if (hasFiniteDuration) {
        const elapsed = Math.max(0, video.currentTime - trimStart);
        const pct = Math.min(98, Math.round((elapsed / clipDuration) * 100));
        req.onProgress(pct);
      }
    };

    const drawLoop = () => {
      if (video.paused || video.ended) return;
      drawFrame();
      rafId = requestAnimationFrame(drawLoop);
    };

    video.playbackRate = speed;
    if (trimStart > 0.05) {
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 1200);
        const onSeeked = () => {
          window.clearTimeout(timer);
          video.removeEventListener('seeked', onSeeked);
          resolve();
        };
        video.addEventListener('seeked', onSeeked);
        video.currentTime = trimStart;
      });
    } else {
      video.currentTime = 0;
    }

    recorder.start(250);
    try {
      if (req.muteAudio) video.muted = true;
      await video.play();
    } catch {
      // Mobile browsers / WebViews often block unmuted play() without a direct gesture
      video.muted = true;
      await video.play();
    }

    drawFrame();
    drawLoop();
    // Backup timer keeps frames flowing if rAF is throttled in a background tab
    fallbackTimer = window.setInterval(drawFrame, 100);

    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        video.removeEventListener('ended', onEnded);
        video.removeEventListener('error', onError);
        video.removeEventListener('timeupdate', onTimeUpdate);
      };
      const onEnded = () => {
        cleanup();
        resolve();
      };
      const onTimeUpdate = () => {
        if ((hasFiniteDuration || hasExplicitTrimEnd) && video.currentTime >= trimEnd - 0.02) {
          video.pause();
          cleanup();
          resolve();
        }
      };
      const onError = () => {
        cleanup();
        reject(new Error('Video playback failed during conversion.'));
      };
      video.addEventListener('ended', onEnded);
      video.addEventListener('error', onError);
      video.addEventListener('timeupdate', onTimeUpdate);
      if (video.ended || (hasFiniteDuration && video.currentTime >= trimEnd - 0.02)) {
        onEnded();
      }
    });

    cancelAnimationFrame(rafId);
    window.clearInterval(fallbackTimer);
    paintFrame();
    stabilizer?.dispose();
    try {
      if (recorder.state === 'recording') {
        recorder.requestData();
        recorder.stop();
      }
    } catch {
      // Ignore if recorder already stopped
    }
    const blob = await donePromise;
    if (blob.size === 0) {
      throw new Error('Converted video output is empty.');
    }
    req.onProgress(100);

    const outBase = req.outputBaseName || stripExtension(req.file.name);
    return {
      blob,
      outputFileName: `${outBase}.${actualFormat}`,
      actualFormat,
      engineUsed: 'browser',
    };
  } finally {
    stabilizer?.dispose();
    cancelAnimationFrame(rafId);
    window.clearInterval(fallbackTimer);
    stream?.getTracks().forEach((t) => t.stop());
    audioSourceStream?.getTracks().forEach((t) => t.stop());
    video.pause();
    video.src = '';
    URL.revokeObjectURL(url);
  }
}

/**
 * Primary FFmpeg WASM conversion (MP4, MKV, WebM, MOV, MP3).
 */
async function convertWithFFmpeg(req: ConversionRequest): Promise<ConversionResult> {
  req.onStatus('loading_engine');
  let activeProgress = 0;
  const ff = await getFFmpeg();

  // Update progress listener cleanly per job
  const onProgressHandler = ({progress}: {progress: number}) => {
    const clamped = Math.max(activeProgress, Math.min(99, Math.round((progress || 0) * 100)));
    activeProgress = clamped;
    req.onProgress(clamped);
  };
  ff.on('progress', onProgressHandler);

  const unique = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const rawExt = req.file.name.includes('.') ? req.file.name.slice(req.file.name.lastIndexOf('.')) : '';
  const extMatch = /^\.[a-z0-9]{1,5}$/i.test(rawExt) ? rawExt.toLowerCase() : '.mp4';
  const inputName = `in_${unique}${extMatch}`;
  const outName = `out_${unique}.${req.outputFormat}`;
  const wmName = `wm_${unique}.png`;
  const isAudioInput = req.file.type.startsWith('audio/');
  const wantsBgAudio =
    Boolean(req.bgAudioFile) &&
    req.outputFormat !== 'mp3' &&
    req.outputFormat !== 'gif' &&
    !isAudioInput;
  const rawBgExt =
    req.bgAudioFile && req.bgAudioFile.name.includes('.')
      ? req.bgAudioFile.name.slice(req.bgAudioFile.name.lastIndexOf('.'))
      : '';
  const bgExt = /^\.[a-z0-9]{1,5}$/i.test(rawBgExt) ? rawBgExt.toLowerCase() : '.mp3';
  const bgName = `bg_${unique}${bgExt}`;
  let hasWatermarkFile = false;
  let hasBgAudioFile = false;

  try {
    req.onStatus('converting');
    await ff.writeFile(inputName, await fetchFile(req.file));

    const hasTrimStart = typeof req.trimStart === 'number' && req.trimStart > 0.05;
    const hasTrimEnd =
      typeof req.trimEnd === 'number' && req.trimEnd > (hasTrimStart ? req.trimStart! : 0) + 0.1;

    const inputArgs: string[] = [];
    if (hasTrimStart) {
      inputArgs.push('-ss', req.trimStart!.toFixed(2));
    }
    inputArgs.push('-i', inputName);

    let nextInputIndex = 1;
    let wmInputIndex = -1;
    let bgInputIndex = -1;

    const wantsWm =
      req.outputFormat !== 'mp3' &&
      !isAudioInput &&
      Boolean(
        req.watermark?.enabled &&
          ((req.watermark.type === 'image' && req.watermark.imageDataUrl) ||
            (req.watermark.type !== 'image' && req.watermark.text.trim())),
      );
    if (wantsWm && req.watermark) {
      const geo = computeAspectGeometry(
        req.srcWidth || 1280,
        req.srcHeight || 720,
        req.aspectRatio || 'original',
        req.cropMode || 'fill',
        req.cropOffsetX ?? 0.5,
        req.cropOffsetY ?? 0.5,
        req.resolution,
        req.compression === 'whatsapp',
      );
      const pngBytes = await renderWatermarkOverlayPng(req.watermark, geo.outW, geo.outH);
      if (pngBytes) {
        await ff.writeFile(wmName, pngBytes);
        inputArgs.push('-i', wmName);
        wmInputIndex = nextInputIndex++;
        hasWatermarkFile = true;
      }
    }

    if (wantsBgAudio && req.bgAudioFile) {
      await ff.writeFile(bgName, await fetchFile(req.bgAudioFile));
      inputArgs.push('-stream_loop', '-1', '-i', bgName);
      bgInputIndex = nextInputIndex++;
      hasBgAudioFile = true;
    }

    const trimClipLen = hasTrimEnd ? req.trimEnd! - (hasTrimStart ? req.trimStart! : 0) : 0;
    const speed = req.speed && req.speed >= 0.5 && req.speed <= 2 ? req.speed : 1;
    const aspectRatio = req.aspectRatio || 'original';
    const targetRatio = parseAspectRatio(aspectRatio);
    const cropMode = req.cropMode || 'fill';
    const fx = Math.max(0, Math.min(1, req.cropOffsetX ?? 0.5)).toFixed(3);
    const fy = Math.max(0, Math.min(1, req.cropOffsetY ?? 0.5)).toFixed(3);

    const buildAudioEnhanceFilters = (includeAdvanced = true): string[] => {
      const af: string[] = [];
      if (includeAdvanced && req.noiseReduce) {
        af.push('afftdn=nf=-25');
      } else if (req.noiseReduce) {
        af.push('highpass=f=95');
      }
      af.push(...buildEqFilterParts(req.eqPreset));
      if (includeAdvanced && req.normalizeAudio) {
        af.push('loudnorm=I=-16:TP=-1.5:LRA=11');
      }
      return af;
    };

    const buildAudioFadeFilters = async (
      baseSpeed: number,
      includeAdvanced = true,
      includeReverse = false,
    ): Promise<string[]> => {
      const af: string[] = [...buildAudioEnhanceFilters(includeAdvanced)];
      if (baseSpeed !== 1) af.push(`atempo=${baseSpeed}`);
      const fadeIn = Math.max(0, Math.min(10, req.fadeInSec ?? 0));
      const fadeOut = Math.max(0, Math.min(10, req.fadeOutSec ?? 0));
      if (fadeIn > 0.05) {
        af.push(`afade=t=in:st=0:d=${fadeIn.toFixed(2)}`);
      }
      if (fadeOut > 0.05) {
        const rawDur = trimClipLen > 0.1 ? trimClipLen : await probeMediaDuration(req.file);
        const effDur = rawDur > 0 ? Math.max(0.2, (hasTrimStart && trimClipLen <= 0.1 ? rawDur - req.trimStart! : rawDur) / baseSpeed) : 0;
        if (effDur > fadeOut + 0.05) {
          af.push(`afade=t=out:st=${Math.max(0, effDur - fadeOut).toFixed(2)}:d=${fadeOut.toFixed(2)}`);
        }
      }
      if (includeReverse && req.reverse) {
        af.push('areverse');
      }
      return af;
    };

    // Detect speech segments up front if Auto-Cut Silence is enabled
    const silenceSegs =
      req.autoCutSilence && !hasBgAudioFile && !req.reverse && req.outputFormat !== 'gif'
        ? await detectSpeechSegments(req.file)
        : [];
    const canAutoCut = silenceSegs.length >= 2 && silenceSegs.length <= 24;

    const probedDurForFade =
      (req.videoFadeOutSec ?? 0) > 0.05
        ? trimClipLen > 0.1
          ? trimClipLen
          : await probeMediaDuration(req.file)
        : 0;

    const runWithArgs = async (
      includeOriginalAudioForMix: boolean,
      useDeshake = true,
      useAdvancedAudio = true,
      useAutoCut = canAutoCut,
    ): Promise<number> => {
      const args: string[] = [...inputArgs];
      if (trimClipLen > 0.1 && !useAutoCut) {
        args.push('-t', trimClipLen.toFixed(2));
      }

      if (req.outputFormat === 'mp3') {
        const af = await buildAudioFadeFilters(speed, useAdvancedAudio, Boolean(req.reverse));
        if (af.length > 0) args.push('-af', af.join(','));
        args.push('-vn', '-acodec', 'libmp3lame', '-b:a', `${req.audioBitrate}k`, '-ar', '44100', outName);
      } else if (isAudioInput) {
        const af = await buildAudioFadeFilters(speed, useAdvancedAudio, Boolean(req.reverse));
        if (af.length > 0) args.push('-af', af.join(','));
        args.push('-vn', '-c:a', req.outputFormat === 'webm' ? 'libvorbis' : 'aac', '-b:a', '128k', outName);
      } else {
        const crf = getCrf(req.compression);
        const scaleHeight =
          req.compression === 'whatsapp' && req.resolution === 'original'
            ? '720'
            : req.resolution !== 'original'
              ? req.resolution
              : null;

        const vfParts: string[] = [];

        // Rotation & horizontal mirror before crop/scale
        if (req.rotate === 90) vfParts.push('transpose=1');
        else if (req.rotate === 180) vfParts.push('transpose=2,transpose=2');
        else if (req.rotate === 270) vfParts.push('transpose=2');
        if (req.flipH) vfParts.push('hflip');

        if (targetRatio) {
          const ar = targetRatio.toFixed(6);
          if (cropMode === 'fill') {
            const cropW = `trunc(if(gt(iw/ih\\,${ar})\\,ih*${ar}\\,iw)/2)*2`;
            const cropH = `trunc(if(gt(iw/ih\\,${ar})\\,ih\\,iw/${ar})/2)*2`;
            const cropX = `trunc(if(gt(iw/ih\\,${ar})\\,(iw-trunc(ih*${ar}/2)*2)*${fx}\\,0))`;
            const cropY = `trunc(if(gt(iw/ih\\,${ar})\\,0\\,(ih-trunc(iw/${ar}/2)*2)*${fy}))`;
            vfParts.push(`crop=${cropW}:${cropH}:${cropX}:${cropY}`);
            if (scaleHeight) {
              vfParts.push(`scale=-2:'min(${scaleHeight},ih)'`);
            }
          } else {
            const fitGeo = computeAspectGeometry(
              req.srcWidth || 1280,
              req.srcHeight || 720,
              aspectRatio,
              'fit',
              0.5,
              0.5,
              req.resolution,
              req.compression === 'whatsapp',
            );
            vfParts.push(
              `scale=${fitGeo.outW}:${fitGeo.outH}:force_original_aspect_ratio=decrease`,
              `pad=${fitGeo.outW}:${fitGeo.outH}:(ow-iw)/2:(oh-ih)/2:black`,
            );
          }
        } else if (scaleHeight) {
          vfParts.push(`scale=-2:'min(${scaleHeight},ih)'`);
        } else if (req.outputFormat !== 'webm') {
          vfParts.push("scale='trunc(iw/2)*2:trunc(ih/2)*2'");
        }

        if (useDeshake && req.stabilization && req.stabilization !== 'off') {
          vfParts.push(
            req.stabilization === 'strong'
              ? 'deshake=rx=28:ry=28:edge=mirror:blocksize=12:contrast=100:search=less'
              : 'deshake=rx=16:ry=16:edge=mirror:blocksize=8:contrast=125:search=less',
          );
        }

        // Video color filters & manual brightness/contrast/saturation
        vfParts.push(...buildVideoColorFilterParts(req));

        if (speed !== 1) {
          vfParts.push(`setpts=${(1 / speed).toFixed(4)}*PTS`);
        }

        // Video Fade In / Out
        const vFadeIn = Math.max(0, Math.min(5, req.videoFadeInSec ?? 0));
        const vFadeOut = Math.max(0, Math.min(5, req.videoFadeOutSec ?? 0));
        if (vFadeIn > 0.05 && !useAutoCut) {
          vfParts.push(`fade=t=in:st=0:d=${vFadeIn.toFixed(2)}`);
        }
        if (vFadeOut > 0.05 && !useAutoCut && probedDurForFade > 0) {
          const effDur = Math.max(
            0.3,
            (hasTrimStart && trimClipLen <= 0.1 ? probedDurForFade - req.trimStart! : probedDurForFade) / speed,
          );
          if (effDur > vFadeOut + 0.05) {
            vfParts.push(`fade=t=out:st=${Math.max(0, effDur - vFadeOut).toFixed(2)}:d=${vFadeOut.toFixed(2)}`);
          }
        }

        if (req.reverse && !useAutoCut) {
          vfParts.push('reverse');
        }

        if (req.outputFormat === 'gif') {
          const gifParts = [...vfParts, 'fps=12', "scale='min(480,iw)':-1:flags=lanczos"];
          if (hasWatermarkFile && req.watermark && wmInputIndex >= 0) {
            const pos = req.watermark.position;
            const margin = 12;
            const ox = pos.includes('left') ? `${margin}` : `W-w-${margin}`;
            const oy = pos.includes('top') ? `${margin}` : `H-h-${margin}`;
            args.push(
              '-filter_complex',
              `[0:v]${gifParts.join(',')}[vg0];[vg0][${wmInputIndex}:v]overlay=${ox}:${oy},split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse`,
            );
          } else {
            args.push(
              '-vf',
              `${gifParts.join(',')},split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse`,
            );
          }
          args.push('-loop', '0', '-an', outName);
        } else {
          const filterChains: string[] = [];
          let videoMap = '0:v';
          let audioMap: string | null = null;
          let useShortest = false;

          const extraAudioParts = [
            ...buildAudioEnhanceFilters(useAdvancedAudio),
            ...(speed !== 1 ? [`atempo=${speed}`] : []),
            ...(req.reverse && !useAutoCut ? ['areverse'] : []),
          ];

          if (useAutoCut && silenceSegs.length >= 2) {
            const vTrimParts = silenceSegs.map(
              (seg, i) => `[0:v]trim=start=${seg.start.toFixed(2)}:end=${seg.end.toFixed(2)},setpts=PTS-STARTPTS[cv${i}]`,
            );
            const aTrimParts = !req.muteAudio
              ? silenceSegs.map(
                  (seg, i) => `[0:a]atrim=start=${seg.start.toFixed(2)}:end=${seg.end.toFixed(2)},asetpts=PTS-STARTPTS[ca${i}]`,
                )
              : [];
            if (!req.muteAudio) {
              const pairs = silenceSegs.map((_, i) => `[cv${i}][ca${i}]`).join('');
              filterChains.push(
                ...vTrimParts,
                ...aTrimParts,
                `${pairs}concat=n=${silenceSegs.length}:v=1:a=1[cutv][cuta]`,
              );
              const postV = vfParts.length > 0 ? `[cutv]${vfParts.join(',')}[vpre]` : '[cutv]null[vpre]';
              filterChains.push(postV);
              videoMap = '[vpre]';
              if (extraAudioParts.length > 0) {
                filterChains.push(`[cuta]${extraAudioParts.join(',')}[aout]`);
                audioMap = '[aout]';
              } else {
                audioMap = '[cuta]';
              }
            } else {
              const vs = silenceSegs.map((_, i) => `[cv${i}]`).join('');
              filterChains.push(...vTrimParts, `${vs}concat=n=${silenceSegs.length}:v=1:a=0[cutv]`);
              const postV = vfParts.length > 0 ? `[cutv]${vfParts.join(',')}[vpre]` : '[cutv]null[vpre]';
              filterChains.push(postV);
              videoMap = '[vpre]';
            }

            if (hasWatermarkFile && req.watermark && wmInputIndex >= 0) {
              const pos = req.watermark.position;
              const margin = 20;
              const ox = pos.includes('left') ? `${margin}` : `W-w-${margin}`;
              const oy = pos.includes('top') ? `${margin}` : `H-h-${margin}`;
              filterChains.push(`[vpre][${wmInputIndex}:v]overlay=${ox}:${oy}[vout]`);
              videoMap = '[vout]';
            }
          } else {
            if (hasWatermarkFile && req.watermark && wmInputIndex >= 0) {
              const pos = req.watermark.position;
              const margin = 20;
              const ox = pos.includes('left') ? `${margin}` : `W-w-${margin}`;
              const oy = pos.includes('top') ? `${margin}` : `H-h-${margin}`;
              const baseChain = vfParts.length > 0 ? `[0:v]${vfParts.join(',')}[v0]` : '[0:v]null[v0]';
              filterChains.push(baseChain, `[v0][${wmInputIndex}:v]overlay=${ox}:${oy}[vout]`);
              videoMap = '[vout]';
            } else if (vfParts.length > 0) {
              if (hasBgAudioFile) {
                filterChains.push(`[0:v]${vfParts.join(',')}[vout]`);
                videoMap = '[vout]';
              } else {
                args.push('-vf', vfParts.join(','));
              }
            }

            if (hasBgAudioFile && bgInputIndex >= 0) {
              const bgMode = req.bgAudioMode || 'mix';
              const bgVol = Math.max(0, Math.min(1.5, req.bgAudioVolume ?? 0.6)).toFixed(2);
              const origVol = Math.max(0, Math.min(1.5, req.originalVolume ?? 1)).toFixed(2);
              useShortest = true;

              if (bgMode === 'replace' || req.muteAudio || !includeOriginalAudioForMix) {
                filterChains.push(`[${bgInputIndex}:a]volume=${bgVol}[aout]`);
                audioMap = '[aout]';
              } else {
                const origExtras = extraAudioParts.length > 0 ? `,${extraAudioParts.join(',')}` : '';
                filterChains.push(
                  `[0:a]volume=${origVol}${origExtras}[a0]`,
                  `[${bgInputIndex}:a]volume=${bgVol}[a1]`,
                  `[a0][a1]amix=inputs=2:duration=first:dropout_transition=2[aout]`,
                );
                audioMap = '[aout]';
              }
            }
          }

          if (filterChains.length > 0) {
            args.push('-filter_complex', filterChains.join(';'), '-map', videoMap);
            if (audioMap) {
              args.push('-map', audioMap);
            } else if (!req.muteAudio) {
              args.push('-map', '0:a?');
              if (extraAudioParts.length > 0 && !useAutoCut) {
                args.push('-af', extraAudioParts.join(','));
              }
            }
          } else if (extraAudioParts.length > 0 && !req.muteAudio) {
            args.push('-af', extraAudioParts.join(','));
          }

          if (useShortest) {
            args.push('-shortest');
          }

          if (req.outputFormat === 'webm') {
            args.push(
              '-c:v',
              'libvpx',
              '-b:v',
              req.compression === 'high' ? '2500k' : req.compression === 'balanced' ? '1400k' : '750k',
              '-crf',
              crf,
            );
            if (req.muteAudio && !hasBgAudioFile) {
              args.push('-an');
            } else {
              args.push('-c:a', 'libvorbis', '-b:a', '128k');
            }
            args.push(outName);
          } else {
            args.push(
              '-c:v',
              'libx264',
              '-preset',
              'ultrafast',
              '-crf',
              crf,
              '-pix_fmt',
              'yuv420p',
            );
            if (req.muteAudio && !hasBgAudioFile) {
              args.push('-an');
            } else {
              args.push('-c:a', 'aac', '-b:a', req.compression === 'whatsapp' ? '96k' : '128k');
            }
            if (req.outputFormat === 'mp4' || req.outputFormat === 'mov') {
              args.push('-movflags', '+faststart');
            }
            args.push(outName);
          }
        }
      }

      return ff.exec(args);
    };

    let exitCode = await runWithArgs(true, true, true, canAutoCut);
    if (exitCode !== 0 && hasBgAudioFile && (req.bgAudioMode || 'mix') === 'mix') {
      // Source video may not have an audio stream; retry using background audio only
      activeProgress = 0;
      await ff.deleteFile(outName).catch(() => {});
      exitCode = await runWithArgs(false, true, true, canAutoCut);
    }
    if (exitCode !== 0 && canAutoCut) {
      // Retry without auto-cut if source container lacks audio or trim graph failed
      activeProgress = 0;
      await ff.deleteFile(outName).catch(() => {});
      exitCode = await runWithArgs(true, true, true, false);
    }
    if (exitCode !== 0 && (req.noiseReduce || req.normalizeAudio)) {
      // Retry with lightweight highpass fallback if afftdn/loudnorm isn't compiled in WASM
      activeProgress = 0;
      await ff.deleteFile(outName).catch(() => {});
      exitCode = await runWithArgs(true, true, false, false);
    }
    if (
      exitCode !== 0 &&
      req.outputFormat === 'gif' &&
      req.stabilization &&
      req.stabilization !== 'off'
    ) {
      activeProgress = 0;
      await ff.deleteFile(outName).catch(() => {});
      exitCode = await runWithArgs(false, false, false, false);
    }
    if (exitCode !== 0) {
      throw new Error(`FFmpeg exited with code ${exitCode}`);
    }

    const data = await ff.readFile(outName);
    const bytes = data instanceof Uint8Array ? data : new TextEncoder().encode(String(data));
    if (bytes.byteLength === 0) {
      throw new Error('FFmpeg produced an empty output file.');
    }
    const bufferCopy = new Uint8Array(bytes.byteLength);
    bufferCopy.set(bytes);

    const outBase = req.outputBaseName || stripExtension(req.file.name);
    req.onProgress(100);
    return {
      blob: new Blob([bufferCopy.buffer], {type: getMimeType(req.outputFormat)}),
      outputFileName: `${outBase}.${req.outputFormat}`,
      actualFormat: req.outputFormat,
      engineUsed: 'ffmpeg',
    };
  } finally {
    ff.off('progress', onProgressHandler);
    await ff.deleteFile(inputName).catch(() => {});
    await ff.deleteFile(outName).catch(() => {});
    if (hasWatermarkFile) {
      await ff.deleteFile(wmName).catch(() => {});
    }
    if (hasBgAudioFile) {
      await ff.deleteFile(bgName).catch(() => {});
    }
  }
}

export async function runMediaConversion(req: ConversionRequest): Promise<ConversionResult> {
  // For MP3 extraction, try local Web Audio + lamejs first for fast offline-ready extraction,
  // and fall back to FFmpeg WASM if container decoding isn't supported natively (e.g. MKV/AVI audio).
  let result: ConversionResult;
  if (req.outputFormat === 'mp3') {
    try {
      result = await extractMp3Locally(req);
    } catch {
      result = await convertWithFFmpeg(req);
    }
  } else if (req.subtitleFile && req.outputFormat !== 'gif') {
    // FFmpeg WASM has no bundled font files; burn .srt subtitles cleanly via browser canvas renderer.
    result = await convertVideoLocally(req);
  } else if (req.outputFormat === 'gif') {
    result = await convertWithFFmpeg(req);
  } else {
    // For video formats (MP4, MKV, WebM, MOV), run FFmpeg WASM first; fallback to browser MediaRecorder if WASM CDN fails.
    try {
      result = await convertWithFFmpeg(req);
    } catch (err) {
      console.warn('FFmpeg WASM unavailable, falling back to local browser encoder:', err);
      result = await convertVideoLocally(req);
    }
  }

  if (!result.blob || result.blob.size === 0) {
    throw new Error('Conversion produced an empty file.');
  }
  return result;
}

/**
 * Merge 2+ video files into a single MP4 via FFmpeg WASM.
 * Supports smooth xfade/acrossfade transitions with automatic duration probing and safe concat fallback.
 */
export async function mergeVideosToMp4(
  files: File[],
  opts: {
    resolution: ResolutionOption;
    compression: CompressionPreset;
    muteAudio?: boolean;
    transition?: MergeTransitionType;
    transitionDuration?: number;
    onStatus: (status: 'loading_engine' | 'converting', detail?: string) => void;
    onProgress: (progress: number) => void;
  },
): Promise<ConversionResult> {
  if (files.length < 2) {
    throw new Error('Select at least 2 videos to merge.');
  }

  opts.onStatus('loading_engine');
  let activeProgress = 0;
  const ff = await getFFmpeg();

  const onProgressHandler = ({progress}: {progress: number}) => {
    const clamped = Math.max(activeProgress, Math.min(99, Math.round((progress || 0) * 100)));
    activeProgress = clamped;
    opts.onProgress(clamped);
  };
  ff.on('progress', onProgressHandler);

  const unique = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const inputNames: string[] = [];
  const outName = `merged_${unique}.mp4`;

  try {
    opts.onStatus('converting');
    const targetH =
      opts.resolution === '1080'
        ? 1080
        : opts.resolution === '480'
          ? 480
          : 720;
    const targetW = Math.round((targetH * 16) / 9 / 2) * 2;
    const crf = getCrf(opts.compression);

    const requestedTransition: MergeTransitionType = opts.transition || 'none';
    const durations =
      requestedTransition !== 'none'
        ? await Promise.all(files.map((f) => probeMediaDuration(f)))
        : [];
    const validDurations = durations.length === files.length && durations.every((d) => d > 0.6);
    const minDur = validDurations ? Math.min(...durations) : 0;
    const transDur = validDurations
      ? Math.max(0.25, Math.min(opts.transitionDuration ?? 0.8, minDur * 0.4))
      : 0;
    const canUseXfade = requestedTransition !== 'none' && validDurations && transDur >= 0.25;

    const inputArgs: string[] = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const rawExt = f.name.includes('.') ? f.name.slice(f.name.lastIndexOf('.')) : '';
      const extMatch = /^\.[a-z0-9]{1,5}$/i.test(rawExt) ? rawExt.toLowerCase() : '.mp4';
      const inName = `m_${unique}_${i}${extMatch}`;
      inputNames.push(inName);
      await ff.writeFile(inName, await fetchFile(f));
      inputArgs.push('-i', inName);
      opts.onProgress(Math.min(18, Math.round(((i + 1) / files.length) * 18)));
    }

    const scaleChains = files
      .map(
        (_, i) =>
          `[${i}:v]scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease,pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30,format=yuv420p,settb=AVTB[v${i}]`,
      )
      .join(';');

    const runXfade = async (includeAudio: boolean): Promise<number> => {
      activeProgress = 20;
      await ff.deleteFile(outName).catch(() => {});

      const vFilters: string[] = [scaleChains];
      let prevV = 'v0';
      let cumulative = durations[0];

      for (let i = 1; i < files.length; i++) {
        const offset = Math.max(0.1, cumulative - transDur);
        const outV = i === files.length - 1 ? 'vout' : `vx${i}`;
        vFilters.push(
          `[${prevV}][v${i}]xfade=transition=${requestedTransition}:duration=${transDur.toFixed(2)}:offset=${offset.toFixed(2)}[${outV}]`,
        );
        prevV = outV;
        cumulative = offset + durations[i];
      }

      if (includeAudio) {
        const aNorm = files
          .map((_, i) => `[${i}:a]aformat=sample_rates=44100:channel_layouts=stereo[a${i}]`)
          .join(';');
        vFilters.push(aNorm);
        let prevA = 'a0';
        for (let i = 1; i < files.length; i++) {
          const outA = i === files.length - 1 ? 'aout' : `ax${i}`;
          vFilters.push(`[${prevA}][a${i}]acrossfade=d=${transDur.toFixed(2)}:c1=tri:c2=tri[${outA}]`);
          prevA = outA;
        }
        return ff.exec([
          ...inputArgs,
          '-filter_complex',
          vFilters.join(';'),
          '-map',
          '[vout]',
          '-map',
          '[aout]',
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-crf',
          crf,
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          '-movflags',
          '+faststart',
          outName,
        ]);
      }

      return ff.exec([
        ...inputArgs,
        '-filter_complex',
        vFilters.join(';'),
        '-map',
        '[vout]',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-crf',
        crf,
        '-pix_fmt',
        'yuv420p',
        '-an',
        '-movflags',
        '+faststart',
        outName,
      ]);
    };

    const runConcat = async (includeAudio: boolean): Promise<number> => {
      activeProgress = 20;
      await ff.deleteFile(outName).catch(() => {});
      if (includeAudio) {
        const audioChains = files
          .map((_, i) => `[${i}:a]aformat=sample_rates=44100:channel_layouts=stereo[a${i}]`)
          .join(';');
        const pairs = files.map((_, i) => `[v${i}][a${i}]`).join('');
        const fc = `${scaleChains};${audioChains};${pairs}concat=n=${files.length}:v=1:a=1[vout][aout]`;
        return ff.exec([
          ...inputArgs,
          '-filter_complex',
          fc,
          '-map',
          '[vout]',
          '-map',
          '[aout]',
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-crf',
          crf,
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          '-movflags',
          '+faststart',
          outName,
        ]);
      }

      const vInputs = files.map((_, i) => `[v${i}]`).join('');
      const fc = `${scaleChains};${vInputs}concat=n=${files.length}:v=1:a=0[vout]`;
      return ff.exec([
        ...inputArgs,
        '-filter_complex',
        fc,
        '-map',
        '[vout]',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-crf',
        crf,
        '-pix_fmt',
        'yuv420p',
        '-an',
        '-movflags',
        '+faststart',
        outName,
      ]);
    };

    let exitCode = -1;
    if (canUseXfade) {
      exitCode = await runXfade(!opts.muteAudio);
      if (exitCode !== 0 && !opts.muteAudio) {
        // Retry transition without audio if any source clip lacks audio
        exitCode = await runXfade(false);
      }
    }
    if (exitCode !== 0) {
      exitCode = await runConcat(!opts.muteAudio);
      if (exitCode !== 0 && !opts.muteAudio) {
        exitCode = await runConcat(false);
      }
    }
    if (exitCode !== 0) {
      throw new Error(`FFmpeg merge exited with code ${exitCode}`);
    }

    const data = await ff.readFile(outName);
    const bytes = data instanceof Uint8Array ? data : new TextEncoder().encode(String(data));
    if (bytes.byteLength === 0) {
      throw new Error('Merged output video is empty.');
    }
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    opts.onProgress(100);

    const firstBase = stripExtension(files[0].name).slice(0, 24);
    return {
      blob: new Blob([copy.buffer], {type: 'video/mp4'}),
      outputFileName: `${firstBase}-gabungan-${files.length}.mp4`,
      actualFormat: 'mp4',
      engineUsed: 'ffmpeg',
    };
  } finally {
    ff.off('progress', onProgressHandler);
    for (const n of inputNames) {
      await ff.deleteFile(n).catch(() => {});
    }
    await ff.deleteFile(outName).catch(() => {});
  }
}

/**
 * Compile 2+ time segments from a single video into one highlight MP4 clip via FFmpeg WASM.
 */
export async function createHighlightFromVideo(
  file: File,
  segments: Array<{start: number; end: number}>,
  opts: {
    resolution: ResolutionOption;
    compression: CompressionPreset;
    muteAudio?: boolean;
    onStatus: (status: 'loading_engine' | 'converting', detail?: string) => void;
    onProgress: (progress: number) => void;
  },
): Promise<ConversionResult> {
  const valid = segments.filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start + 0.15);
  if (valid.length === 0) {
    throw new Error('No valid segments selected.');
  }

  opts.onStatus('loading_engine');
  let activeProgress = 0;
  const ff = await getFFmpeg();
  const onProgressHandler = ({progress}: {progress: number}) => {
    const clamped = Math.max(activeProgress, Math.min(99, Math.round((progress || 0) * 100)));
    activeProgress = clamped;
    opts.onProgress(clamped);
  };
  ff.on('progress', onProgressHandler);

  const unique = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const rawExt = file.name.includes('.') ? file.name.slice(file.name.lastIndexOf('.')) : '';
  const extMatch = /^\.[a-z0-9]{1,5}$/i.test(rawExt) ? rawExt.toLowerCase() : '.mp4';
  const inputName = `hl_in_${unique}${extMatch}`;
  const outName = `hl_out_${unique}.mp4`;

  try {
    opts.onStatus('converting');
    await ff.writeFile(inputName, await fetchFile(file));
    const crf = getCrf(opts.compression);
    const scaleHeight =
      opts.compression === 'whatsapp' && opts.resolution === 'original'
        ? '720'
        : opts.resolution !== 'original'
          ? opts.resolution
          : null;
    const scaleFilter = scaleHeight
      ? `scale=-2:'min(${scaleHeight},ih)',format=yuv420p`
      : "scale='trunc(iw/2)*2:trunc(ih/2)*2',format=yuv420p";

    const run = async (includeAudio: boolean): Promise<number> => {
      activeProgress = 12;
      await ff.deleteFile(outName).catch(() => {});
      const vParts = valid.map(
        (s, i) => `[0:v]trim=start=${s.start.toFixed(2)}:end=${s.end.toFixed(2)},setpts=PTS-STARTPTS[v${i}]`,
      );
      if (includeAudio) {
        const aParts = valid.map(
          (s, i) => `[0:a]atrim=start=${s.start.toFixed(2)}:end=${s.end.toFixed(2)},asetpts=PTS-STARTPTS[a${i}]`,
        );
        const pairs = valid.map((_, i) => `[v${i}][a${i}]`).join('');
        const fc = `${vParts.join(';')};${aParts.join(';')};${pairs}concat=n=${valid.length}:v=1:a=1[cv][aout];[cv]${scaleFilter}[vout]`;
        return ff.exec([
          '-i',
          inputName,
          '-filter_complex',
          fc,
          '-map',
          '[vout]',
          '-map',
          '[aout]',
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-crf',
          crf,
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          '-movflags',
          '+faststart',
          outName,
        ]);
      }

      const vs = valid.map((_, i) => `[v${i}]`).join('');
      const fc = `${vParts.join(';')};${vs}concat=n=${valid.length}:v=1:a=0[cv];[cv]${scaleFilter}[vout]`;
      return ff.exec([
        '-i',
        inputName,
        '-filter_complex',
        fc,
        '-map',
        '[vout]',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-crf',
        crf,
        '-pix_fmt',
        'yuv420p',
        '-an',
        '-movflags',
        '+faststart',
        outName,
      ]);
    };

    let exitCode = await run(!opts.muteAudio);
    if (exitCode !== 0 && !opts.muteAudio) {
      exitCode = await run(false);
    }
    if (exitCode !== 0) {
      throw new Error(`Highlight compile failed with code ${exitCode}`);
    }

    const data = await ff.readFile(outName);
    const bytes = data instanceof Uint8Array ? data : new TextEncoder().encode(String(data));
    if (bytes.byteLength === 0) throw new Error('Highlight video is empty.');
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    opts.onProgress(100);
    return {
      blob: new Blob([copy.buffer], {type: 'video/mp4'}),
      outputFileName: `${stripExtension(file.name).slice(0, 24)}-highlight-${valid.length}.mp4`,
      actualFormat: 'mp4',
      engineUsed: 'ffmpeg',
    };
  } finally {
    ff.off('progress', onProgressHandler);
    await ff.deleteFile(inputName).catch(() => {});
    await ff.deleteFile(outName).catch(() => {});
  }
}
