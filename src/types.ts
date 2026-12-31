export type AppTab = 'converter' | 'downloader' | 'photo' | 'history' | 'updates';

export type LanguageCode = 'id' | 'en' | 'ms' | 'es';

export type ThemePreference = 'auto' | 'light' | 'dark';

export type OutputFormat = 'mp4' | 'mkv' | 'webm' | 'mov' | 'gif' | 'mp3';

export type CompressionPreset = 'balanced' | 'compact' | 'whatsapp' | 'high';

export type ResolutionOption = 'original' | '1080' | '720' | '480';

export type AudioBitrateOption = '128' | '192' | '256' | '320';

export type AspectRatioOption = 'original' | '16:9' | '9:16' | '1:1' | '4:5';

export type CropFitMode = 'fill' | 'fit';

export type SpeedOption = 0.5 | 1 | 1.25 | 1.5 | 2;

export type StabilizationLevel = 'off' | 'gentle' | 'strong';

export type EqPreset = 'none' | 'voice' | 'bass' | 'podcast' | 'warm';

export type VideoFilterId = 'none' | 'vivid' | 'warm' | 'cool' | 'vintage' | 'bw';

export type VideoRotateOption = 0 | 90 | 180 | 270;

export interface TrimSegment {
  id: string;
  start: number;
  end: number;
}

export type WatermarkPosition = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';

export interface WatermarkConfig {
  enabled: boolean;
  type?: 'text' | 'image';
  text: string;
  imageDataUrl?: string;
  imageScale?: number; // 0.08..0.35 relative to min(width, height)
  position: WatermarkPosition;
  opacity: number; // 0.2..1
}

export interface BlurRegion {
  id: string;
  x: number; // normalized 0..1 of rotated/cropped inner photo
  y: number;
  w: number;
  h: number;
  mode: 'blur' | 'pixelate';
  strength: number; // 1..100
}

export interface CustomPreset {
  id: string;
  name: string;
  outputFormat: OutputFormat;
  compression: CompressionPreset;
  resolution: ResolutionOption;
  aspectRatio: AspectRatioOption;
  cropMode: CropFitMode;
  speed: SpeedOption;
  muteAudio: boolean;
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
  videoFadeInSec?: number;
  videoFadeOutSec?: number;
  autoCutSilence?: boolean;
  watermark?: WatermarkConfig;
}

export type PhotoFrameId = 'none' | 'batik_gold' | 'polaroid' | 'minimal' | 'story';

export interface SelectedVideoItem {
  id: string;
  file: File;
  width?: number;
  height?: number;
  duration?: number;
  thumbUrl?: string;
  /** Optional per-file crop anchor override (0..1). Undefined uses batch default (0.5). */
  cropOffsetX?: number;
  cropOffsetY?: number;
  /** Optional trim start/end in seconds */
  trimStart?: number;
  trimEnd?: number;
}

export type MergeTransitionType =
  | 'none'
  | 'fade'
  | 'dissolve'
  | 'wipeleft'
  | 'wiperight'
  | 'slideleft'
  | 'slideright'
  | 'circleopen'
  | 'zoomin';

export type BgAudioMode = 'mix' | 'replace';

export interface ConversionJob {
  id: string;
  fileName: string;
  sourceSize: number;
  sourceType: string;
  outputFormat: OutputFormat;
  outputFileName: string;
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
  videoFadeInSec?: number;
  videoFadeOutSec?: number;
  autoCutSilence?: boolean;
  isHighlightJob?: boolean;
  highlightSegments?: Array<{start: number; end: number}>;
  watermark?: WatermarkConfig;
  subtitleFileName?: string;
  isMergeJob?: boolean;
  mergeCount?: number;
  mergeTransition?: MergeTransitionType;
  mergeTransitionDuration?: number;
  bgAudioFileName?: string;
  bgAudioMode?: BgAudioMode;
  originalVolume?: number;
  bgAudioVolume?: number;
  fadeInSec?: number;
  fadeOutSec?: number;
  srcWidth?: number;
  srcHeight?: number;
  status: 'queued' | 'loading_engine' | 'converting' | 'completed' | 'error';
  engineUsed?: 'ffmpeg' | 'lamejs' | 'browser';
  progress: number; // 0..100
  statusDetail?: string;
  outputBlob?: Blob;
  outputUrl?: string;
  outputSize?: number;
  createdAt: number;
  completedAt?: number;
  errorMessage?: string;
}

export interface HistoryRecord {
  id: string;
  kind: 'video' | 'audio' | 'photo';
  originalName: string;
  outputName: string;
  format: string;
  originalSize: number;
  outputSize: number;
  dimensions?: string;
  hasBlob?: boolean;
  mimeType?: string;
  timestamp: number;
}

export type FilterPresetId =
  | 'original'
  | 'vivid'
  | 'warm'
  | 'cool'
  | 'vintage'
  | 'bw'
  | 'dramatic'
  | 'matte'
  | 'golden'
  | 'soft';

export interface ColorAdjustments {
  brightness: number; // -100 to 100
  contrast: number; // -100 to 100
  saturation: number; // -100 to 100
  warmth: number; // -100 to 100
  exposure: number; // -100 to 100
  vignette: number; // 0 to 100
  blur: number; // 0 to 10
}

export interface CropRect {
  x: number; // normalized 0..1
  y: number;
  w: number;
  h: number;
}

export interface TextLayer {
  id: string;
  type: 'text';
  text: string;
  x: number; // normalized 0..1 of output
  y: number;
  fontSize: number; // relative px at 1000px width
  color: string;
  bgColor: string; // '' for transparent
  fontFamily: string;
  bold: boolean;
  rotation: number;
}

export interface StickerLayer {
  id: string;
  type: 'sticker';
  content: string; // emoji or short label
  label?: boolean; // styled badge sticker vs emoji sticker
  bgColor?: string;
  textColor?: string;
  x: number; // normalized 0..1
  y: number;
  scale: number; // 0.5..3.0
  rotation: number;
}

export type EditorLayer = TextLayer | StickerLayer;

export interface PhotoEditState {
  filter: FilterPresetId;
  filterIntensity: number; // 0..100
  adjustments: ColorAdjustments;
  rotation90: number; // 0, 90, 180, 270
  straighten: number; // -45 to 45
  flipX: boolean;
  flipY: boolean;
  crop: CropRect;
  aspectPreset: string; // 'free' | '1:1' | '4:5' | '16:9' | '9:16' | '4:3'
  frame?: PhotoFrameId;
  pasFotoBg?: '' | '#C62828' | '#1565C0' | '#FFFFFF';
  watermark?: WatermarkConfig;
  blurRegions?: BlurRegion[];
  layers: EditorLayer[];
}

export interface GitHubReleaseAsset {
  id: number;
  name: string;
  size: number;
  download_count: number;
  browser_download_url: string;
  content_type: string;
}

export interface GitHubReleaseInfo {
  tag_name: string;
  name: string;
  published_at: string;
  body: string;
  html_url: string;
  assets: GitHubReleaseAsset[];
}

export type MediaPlatform =
  | 'youtube'
  | 'instagram'
  | 'facebook'
  | 'tiktok'
  | 'twitter'
  | 'threads'
  | 'pinterest'
  | 'reddit'
  | 'vimeo'
  | 'dailymotion'
  | 'soundcloud'
  | 'twitch'
  | 'bilibili'
  | 'douyin'
  | 'streamable'
  | 'capcut'
  | 'linkedin'
  | 'snackvideo'
  | 'direct';

export type DownloaderVideoQuality = 'best' | '1080' | '720' | '480' | '360';

export type DownloaderErrorReason =
  | 'bot_check'
  | 'login_required'
  | 'private'
  | 'unavailable'
  | 'geo_blocked'
  | 'too_large'
  | 'unknown';

export interface DownloaderStatusResponse {
  ok: boolean;
  engine: 'cobalt+ytdlp' | 'ytdlp';
  cobaltConfigured: boolean;
  cookiesConfigured: boolean;
  maxSizeMB: number;
  platforms: string[];
}

export interface DownloaderInfoResponse {
  url: string;
  platform: MediaPlatform;
  isDirect: boolean;
  title: string;
  author?: string;
  duration?: number;
  thumbnail?: string;
  directExt?: string;
  fileSize?: number;
  qualities: string[];
  audioOnly: boolean;
  downloadReady: boolean;
  engine: 'ytdlp' | 'cobalt' | 'direct';
  reason?: DownloaderErrorReason;
  warning?: string;
}

