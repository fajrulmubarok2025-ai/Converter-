import {FFmpeg} from '@ffmpeg/ffmpeg';
import {fetchFile, toBlobURL} from '@ffmpeg/util';
import {Mp3Encoder} from '@breezystack/lamejs';
import type {
  AspectRatioOption,
  AudioBitrateOption,
  BgAudioMode,
  CompressionPreset,
  CropFitMode,
  MergeTransitionType,
  OutputFormat,
  ResolutionOption,
  SpeedOption,
  WatermarkConfig,
} from '../types';
import {stripExtension} from './mediaUtils';
import {computeAspectGeometry, parseAspectRatio} from './videoMeta';
import {findActiveCue, parseSrt, type SubtitleCue} from './srtParser';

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
  let rafId = 0;
  let fallbackTimer = 0;

  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('Could not decode video file in browser.'));
    });

    const srcW = video.videoWidth || req.srcWidth || 640;
    const srcH = video.videoHeight || req.srcHeight || 360;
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

    const totalDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
    const trimStart = Math.max(0, Math.min(totalDuration - 0.1, req.trimStart ?? 0));
    const trimEnd =
      req.trimEnd && req.trimEnd > trimStart && req.trimEnd <= totalDuration
        ? req.trimEnd
        : totalDuration;
    const clipDuration = Math.max(0.2, trimEnd - trimStart);
    const speed = req.speed && req.speed >= 0.5 && req.speed <= 2 ? req.speed : 1;

    const paintFrame = () => {
      if (cropMode === 'fit' && aspectRatio !== 'original') {
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, outW, outH);
      }
      ctx.drawImage(video, geo.sx, geo.sy, geo.sw, geo.sh, geo.dx, geo.dy, geo.dw, geo.dh);
      if (subtitleCues.length > 0) {
        drawSubtitleCue(ctx, outW, outH, findActiveCue(subtitleCues, video.currentTime));
      }
      drawVideoWatermark(ctx, outW, outH, req.watermark, logoImg);
    };

    const drawFrame = () => {
      if (video.ended) return;
      paintFrame();
      const elapsed = Math.max(0, video.currentTime - trimStart);
      const pct = Math.min(98, Math.round((elapsed / clipDuration) * 100));
      req.onProgress(pct);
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
        if (video.currentTime >= trimEnd - 0.02) {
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
      if (video.ended || video.currentTime >= trimEnd - 0.02) {
        onEnded();
      }
    });

    cancelAnimationFrame(rafId);
    window.clearInterval(fallbackTimer);
    paintFrame();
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

    const buildAudioFadeFilters = async (baseSpeed: number): Promise<string[]> => {
      const af: string[] = [];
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
      return af;
    };

    const runWithArgs = async (includeOriginalAudioForMix: boolean): Promise<number> => {
      const args: string[] = [...inputArgs];
      if (trimClipLen > 0.1) {
        args.push('-t', trimClipLen.toFixed(2));
      }

      if (req.outputFormat === 'mp3') {
        const af = await buildAudioFadeFilters(speed);
        if (af.length > 0) args.push('-af', af.join(','));
        args.push('-vn', '-acodec', 'libmp3lame', '-b:a', `${req.audioBitrate}k`, '-ar', '44100', outName);
      } else if (isAudioInput) {
        const af = await buildAudioFadeFilters(speed);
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

        if (speed !== 1) {
          vfParts.push(`setpts=${(1 / speed).toFixed(4)}*PTS`);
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
              const speedPart = speed !== 1 ? `,atempo=${speed}` : '';
              filterChains.push(
                `[0:a]volume=${origVol}${speedPart}[a0]`,
                `[${bgInputIndex}:a]volume=${bgVol}[a1]`,
                `[a0][a1]amix=inputs=2:duration=first:dropout_transition=2[aout]`,
              );
              audioMap = '[aout]';
            }
          }

          if (filterChains.length > 0) {
            args.push('-filter_complex', filterChains.join(';'), '-map', videoMap);
            if (audioMap) {
              args.push('-map', audioMap);
            } else if (!req.muteAudio) {
              args.push('-map', '0:a?');
            }
          } else if (speed !== 1 && !req.muteAudio) {
            args.push('-af', `atempo=${speed}`);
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

    let exitCode = await runWithArgs(true);
    if (exitCode !== 0 && hasBgAudioFile && (req.bgAudioMode || 'mix') === 'mix') {
      // Source video may not have an audio stream; retry using background audio only
      activeProgress = 0;
      await ff.deleteFile(outName).catch(() => {});
      exitCode = await runWithArgs(false);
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
