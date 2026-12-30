import {FFmpeg} from '@ffmpeg/ffmpeg';
import {fetchFile, toBlobURL} from '@ffmpeg/util';
import {Mp3Encoder} from '@breezystack/lamejs';
import type {
  AspectRatioOption,
  AudioBitrateOption,
  CompressionPreset,
  CropFitMode,
  OutputFormat,
  ResolutionOption,
  SpeedOption,
} from '../types';
import {stripExtension} from './mediaUtils';
import {computeAspectGeometry, parseAspectRatio} from './videoMeta';

export interface ConversionRequest {
  file: File;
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
  if (totalSamples === 0) {
    throw new Error('Audio track is empty.');
  }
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
  if (blob.size === 0) {
    throw new Error('Encoded MP3 output is empty.');
  }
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

    return {
      blob,
      outputFileName: `${stripExtension(req.file.name)}.${actualFormat}`,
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
  const isAudioInput = req.file.type.startsWith('audio/');

  try {
    req.onStatus('converting');
    await ff.writeFile(inputName, await fetchFile(req.file));

    const args: string[] = [];
    const hasTrimStart = typeof req.trimStart === 'number' && req.trimStart > 0.05;
    const hasTrimEnd =
      typeof req.trimEnd === 'number' && req.trimEnd > (hasTrimStart ? req.trimStart! : 0) + 0.1;

    if (hasTrimStart) {
      args.push('-ss', req.trimStart!.toFixed(2));
    }
    args.push('-i', inputName);
    if (hasTrimEnd) {
      const clipLen = req.trimEnd! - (hasTrimStart ? req.trimStart! : 0);
      if (clipLen > 0.1) {
        args.push('-t', clipLen.toFixed(2));
      }
    }

    const speed = req.speed && req.speed >= 0.5 && req.speed <= 2 ? req.speed : 1;
    const aspectRatio = req.aspectRatio || 'original';
    const targetRatio = parseAspectRatio(aspectRatio);
    const cropMode = req.cropMode || 'fill';
    const fx = Math.max(0, Math.min(1, req.cropOffsetX ?? 0.5)).toFixed(3);
    const fy = Math.max(0, Math.min(1, req.cropOffsetY ?? 0.5)).toFixed(3);

    if (req.outputFormat === 'mp3') {
      if (speed !== 1) {
        args.push('-af', `atempo=${speed}`);
      }
      args.push('-vn', '-acodec', 'libmp3lame', '-b:a', `${req.audioBitrate}k`, '-ar', '44100', outName);
    } else if (isAudioInput) {
      if (speed !== 1) {
        args.push('-af', `atempo=${speed}`);
      }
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
          // Fit / letterbox using precomputed even output dimensions to avoid giant padding frames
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
        // libx264 requires even width/height (e.g. odd screen-recording sizes)
        vfParts.push("scale='trunc(iw/2)*2:trunc(ih/2)*2'");
      }

      if (speed !== 1) {
        vfParts.push(`setpts=${(1 / speed).toFixed(4)}*PTS`);
      }

      if (vfParts.length > 0) {
        args.push('-vf', vfParts.join(','));
      }

      if (speed !== 1 && !req.muteAudio) {
        args.push('-af', `atempo=${speed}`);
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
        if (req.muteAudio) {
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
        if (req.muteAudio) {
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

    const exitCode = await ff.exec(args);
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
  let result: ConversionResult;
  if (req.outputFormat === 'mp3') {
    try {
      result = await extractMp3Locally(req);
    } catch {
      result = await convertWithFFmpeg(req);
    }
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
