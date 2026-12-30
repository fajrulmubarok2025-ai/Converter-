import {FFmpeg} from '@ffmpeg/ffmpeg';
import {fetchFile, toBlobURL} from '@ffmpeg/util';
import {Mp3Encoder} from '@breezystack/lamejs';
import type {AudioBitrateOption, CompressionPreset, OutputFormat, ResolutionOption} from '../types';
import {stripExtension} from './mediaUtils';

export interface ConversionRequest {
  file: File;
  outputFormat: OutputFormat;
  compression: CompressionPreset;
  resolution: ResolutionOption;
  audioBitrate: AudioBitrateOption;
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

  const totalSamples = leftData.length;
  const blockSize = 1152;
  const chunks: Uint8Array[] = [];

  const leftChunk = new Int16Array(blockSize);
  const rightChunk = new Int16Array(blockSize);

  for (let i = 0; i < totalSamples; i += blockSize) {
    const end = Math.min(blockSize, totalSamples - i);
    for (let j = 0; j < end; j++) {
      leftChunk[j] = floatToInt16(leftData[i + j]);
      if (channels > 1) {
        rightChunk[j] = floatToInt16(rightData[i + j]);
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
  return {
    blob,
    outputFileName: `${stripExtension(req.file.name)}.mp3`,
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

  const url = URL.createObjectURL(req.file);
  const video = document.createElement('video');
  video.src = url;
  video.playsInline = true;
  video.muted = false;
  video.crossOrigin = 'anonymous';

  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('Could not decode video file in browser.'));
    });

    const srcW = video.videoWidth || 640;
    const srcH = video.videoHeight || 360;
    const maxHeightMap: Record<ResolutionOption, number> = {
      original: srcH,
      '1080': 1080,
      '720': 720,
      '480': 480,
    };
    const effectiveMaxH =
      req.compression === 'whatsapp' && req.resolution === 'original'
        ? Math.min(srcH, 720)
        : maxHeightMap[req.resolution];
    const scale = effectiveMaxH < srcH ? effectiveMaxH / srcH : 1;
    const outW = Math.max(2, Math.round((srcW * scale) / 2) * 2);
    const outH = Math.max(2, Math.round((srcH * scale) / 2) * 2);

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');

    const stream = canvas.captureStream(30);

    // Try attaching audio track from the playing video element
    const captureVideo = video as HTMLVideoElement & {
      captureStream?: () => MediaStream;
      mozCaptureStream?: () => MediaStream;
    };
    try {
      const videoStream = captureVideo.captureStream?.() || captureVideo.mozCaptureStream?.();
      if (videoStream) {
        videoStream.getAudioTracks().forEach((track) => stream.addTrack(track));
      }
    } catch {
      // Audio track attach optional if restricted
    }

    const mimeCandidates =
      req.outputFormat === 'mp4'
        ? ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
        : ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
    const selectedMime = mimeCandidates.find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) || 'video/webm';
    const actualFormat: OutputFormat = selectedMime.includes('mp4') ? 'mp4' : 'webm';

    const videoBitsMap: Record<CompressionPreset, number> = {
      high: 4_500_000,
      balanced: 2_200_000,
      compact: 1_100_000,
      whatsapp: 900_000,
    };

    const recorder = new MediaRecorder(stream, {
      mimeType: selectedMime,
      videoBitsPerSecond: videoBitsMap[req.compression],
      audioBitsPerSecond: 128_000,
    });

    const recordedChunks: Blob[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) recordedChunks.push(ev.data);
    };

    const donePromise = new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => resolve(new Blob(recordedChunks, {type: selectedMime.split(';')[0]}));
      recorder.onerror = () => reject(new Error('MediaRecorder failed during conversion.'));
    });

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
    let rafId = 0;

    const drawLoop = () => {
      if (video.paused || video.ended) return;
      ctx.drawImage(video, 0, 0, outW, outH);
      const pct = Math.min(98, Math.round((video.currentTime / duration) * 100));
      req.onProgress(pct);
      rafId = requestAnimationFrame(drawLoop);
    };

    recorder.start(250);
    video.currentTime = 0;
    await video.play();
    drawLoop();

    await new Promise<void>((resolve) => {
      video.onended = () => resolve();
    });

    cancelAnimationFrame(rafId);
    ctx.drawImage(video, 0, 0, outW, outH);
    recorder.stop();
    const blob = await donePromise;
    req.onProgress(100);

    return {
      blob,
      outputFileName: `${stripExtension(req.file.name)}.${actualFormat}`,
      actualFormat,
      engineUsed: 'browser',
    };
  } finally {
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
  const extMatch = req.file.name.includes('.') ? req.file.name.slice(req.file.name.lastIndexOf('.')) : '.mp4';
  const inputName = `in_${unique}${extMatch}`;
  const outName = `out_${unique}.${req.outputFormat}`;

  try {
    req.onStatus('converting');
    await ff.writeFile(inputName, await fetchFile(req.file));

    const args: string[] = ['-i', inputName];

    if (req.outputFormat === 'mp3') {
      args.push('-vn', '-acodec', 'libmp3lame', '-b:a', `${req.audioBitrate}k`, '-ar', '44100', outName);
    } else {
      const crf = getCrf(req.compression);
      const scaleHeight =
        req.compression === 'whatsapp' && req.resolution === 'original'
          ? '720'
          : req.resolution !== 'original'
            ? req.resolution
            : null;

      if (scaleHeight) {
        args.push('-vf', `scale=-2:'min(${scaleHeight},ih)'`);
      }

      if (req.outputFormat === 'webm') {
        args.push('-c:v', 'libvpx', '-b:v', req.compression === 'high' ? '2500k' : req.compression === 'balanced' ? '1400k' : '750k', '-crf', crf, '-c:a', 'libvorbis', '-b:a', '128k', outName);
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
          '-c:a',
          'aac',
          '-b:a',
          req.compression === 'whatsapp' ? '96k' : '128k',
        );
        if (req.outputFormat === 'mp4' || req.outputFormat === 'mov') {
          args.push('-movflags', '+faststart');
        }
        args.push(outName);
      }
    }

    const exitCode = await ff.exec(args);
    if (exitCode !== 0) {
      throw new Error(`FFmpeg exited with code ${exitCode}`);
    }

    const data = await ff.readFile(outName);
    const bytes = data instanceof Uint8Array ? data : new TextEncoder().encode(String(data));
    const bufferCopy = new Uint8Array(bytes.byteLength);
    bufferCopy.set(bytes);

    req.onProgress(100);
    return {
      blob: new Blob([bufferCopy.buffer], {type: getMimeType(req.outputFormat)}),
      outputFileName: `${stripExtension(req.file.name)}.${req.outputFormat}`,
      actualFormat: req.outputFormat,
      engineUsed: 'ffmpeg',
    };
  } finally {
    ff.off('progress', onProgressHandler);
    await ff.deleteFile(inputName).catch(() => {});
    await ff.deleteFile(outName).catch(() => {});
  }
}

export async function runMediaConversion(req: ConversionRequest): Promise<ConversionResult> {
  // For MP3 extraction, try local Web Audio + lamejs first for fast offline-ready extraction,
  // and fall back to FFmpeg WASM if container decoding isn't supported natively (e.g. MKV/AVI audio).
  if (req.outputFormat === 'mp3') {
    try {
      return await extractMp3Locally(req);
    } catch {
      return await convertWithFFmpeg(req);
    }
  }

  // For video formats (MP4, MKV, WebM, MOV), run FFmpeg WASM first; fallback to browser MediaRecorder if WASM CDN fails.
  try {
    return await convertWithFFmpeg(req);
  } catch (err) {
    console.warn('FFmpeg WASM unavailable, falling back to local browser encoder:', err);
    return await convertVideoLocally(req);
  }
}
